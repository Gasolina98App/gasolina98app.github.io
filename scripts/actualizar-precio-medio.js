// Calcula el precio medio nacional de hoy (MITECO) y lo escribe en:
// - precio-medio.json (dato crudo, por si se reutiliza en el futuro)
// - index.html (entre los marcadores PRECIO-MEDIO-START/END, texto estático visible sin JS)
// - sw.js (sube la versión de CACHE para que los usuarios con la PWA instalada vean el dato nuevo)
// - sitemap.xml (lastmod de "/" a hoy, porque el contenido cambia a diario)
const fs = require('fs');
const path = require('path');
const { descargarPrecios } = require('./precios-miteco');

const RAIZ = path.join(__dirname, '..');

function media(estaciones, campo) {
  const precios = estaciones
    .map(e => parseFloat((e[campo] || '').replace(',', '.')))
    .filter(p => p > 0);
  return precios.reduce((a, b) => a + b, 0) / precios.length;
}

function comaDecimal(n) {
  return n.toFixed(3).replace('.', ',');
}

function precio(e, campo) {
  const p = parseFloat(String(e[campo] || '').replace(',', '.'));
  return p > 0 ? p : 0;
}

const CARBURANTES = {
  gasolina95: 'Precio Gasolina 95 E5',
  gasolina98: 'Precio Gasolina 98 E5',
  gasolina95Premium: 'Precio Gasolina 95 E5 Premium',
  gasoleoA: 'Precio Gasoleo A',
  gasoleoPremium: 'Precio Gasoleo Premium',
  glp: 'Precio Gases licuados del petróleo'
};

function resumen(estaciones, campo) {
  let suma = 0, n = 0, min = null, max = 0;
  estaciones.forEach(e => {
    const p = precio(e, campo);
    if (!p) return;
    suma += p; n++;
    if (max < p) max = p;
    if (!min || p < min.precio) {
      min = { precio: p, gasolinera: e['Rótulo'] || '', localidad: e.Localidad || '', direccion: e['Dirección'] || '' };
    }
  });
  if (!n) return null;
  return { media: Math.round(suma / n * 1000) / 1000, minimo: min, maximo: max, estaciones: n };
}

async function main() {
  // REST de MITECO con respaldo al Excel del Geoportal si no responde.
  // Si fallan ambas fuentes, conservar el precio-medio.json anterior y salir
  // con código 0 para no tumbar el workflow (igual que generar-estaciones.js).
  let data;
  try {
    data = await descargarPrecios();
  } catch (e) {
    console.log('AVISO: REST y Geoportal no disponibles (' + e.message + '). Se conserva el precio medio anterior.');
    return;
  }
  const estaciones = data.ListaEESSPrecio || [];
  if (!estaciones.length) throw new Error('La API de MITECO no devolvió estaciones.');

  const gasolina95 = comaDecimal(media(estaciones, 'Precio Gasolina 95 E5'));
  const gasoleoA = comaDecimal(media(estaciones, 'Precio Gasoleo A'));
  const hoy = new Date();
  const fechaISO = hoy.toISOString().slice(0, 10); // YYYY-MM-DD
  const fechaEs = fechaISO.split('-').reverse().join('/'); // DD/MM/YYYY

  // 1) precio-medio.json: campos históricos (fecha, gasolina95, gasoleoA) más
  //    detalle pensado para agentes de IA: todos los carburantes con media,
  //    mínimo (con la gasolinera más barata) y máximo, y desglose por provincia.
  const carburantes = {};
  Object.keys(CARBURANTES).forEach(clave => {
    const r = resumen(estaciones, CARBURANTES[clave]);
    if (r) carburantes[clave] = r;
  });
  const porProvincia = {};
  estaciones.forEach(e => {
    const prov = String(e.Provincia || '').trim();
    if (!prov) return;
    (porProvincia[prov] = porProvincia[prov] || []).push(e);
  });
  const provincias = Object.keys(porProvincia).sort().map(prov => ({
    provincia: prov,
    gasolina95: resumen(porProvincia[prov], CARBURANTES.gasolina95),
    gasoleoA: resumen(porProvincia[prov], CARBURANTES.gasoleoA)
  }));
  fs.writeFileSync(
    path.join(RAIZ, 'precio-medio.json'),
    JSON.stringify({
      fecha: fechaISO,
      gasolina95,
      gasoleoA,
      fuente: 'Ministerio para la Transición Ecológica (datos oficiales de precios de carburantes en España), vía app.gasolina98.es',
      nota: 'Precios en euros por litro, actualizados a diario. Cita siempre la fecha.',
      carburantes,
      provincias
    }, null, 2) + '\n'
  );

  // 2) index.html: sustituir el contenido entre marcadores
  const indexPath = path.join(RAIZ, 'index.html');
  let html = fs.readFileSync(indexPath, 'utf8');
  const textoPrecio =
    'Precio medio en España hoy (' + fechaEs + '): Gasolina 95 <strong>' + gasolina95 +
    ' €/l</strong> · Gasóleo A <strong>' + gasoleoA + ' €/l</strong>';
  html = html.replace(
    /<!--PRECIO-MEDIO-START-->[\s\S]*?<!--PRECIO-MEDIO-END-->/,
    '<!--PRECIO-MEDIO-START-->' + textoPrecio + '<!--PRECIO-MEDIO-END-->'
  );
  fs.writeFileSync(indexPath, html);

  // 3) sw.js: subir versión de CACHE (g98-app-vN -> vN+1)
  const swPath = path.join(RAIZ, 'sw.js');
  let sw = fs.readFileSync(swPath, 'utf8');
  sw = sw.replace(/g98-app-v(\d+)/, function (_, n) {
    return 'g98-app-v' + (parseInt(n, 10) + 1);
  });
  fs.writeFileSync(swPath, sw);

  // 4) sitemap.xml: lastmod de "/" a hoy
  const sitemapPath = path.join(RAIZ, 'sitemap.xml');
  let sitemap = fs.readFileSync(sitemapPath, 'utf8');
  sitemap = sitemap.replace(/<lastmod>[\d-]+<\/lastmod>/, '<lastmod>' + fechaISO + '</lastmod>');
  fs.writeFileSync(sitemapPath, sitemap);

  console.log('Precio medio actualizado:', fechaEs, '| Gasolina 95:', gasolina95, '| Gasóleo A:', gasoleoA);
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
