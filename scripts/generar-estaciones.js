// Genera un listado nacional compacto de estaciones para el mapa de la app (estaciones.json).
// El listado completo de MITECO (EstacionesTerrestres/ sin filtro) pesa ~12 MB y trae un
// campo de precio distinto por cada carburante, así que aquí se recorta a solo lo que
// necesita el mapa y se normaliza a las mismas claves de producto que usa el <select> de la app.
const fs = require('fs');
const path = require('path');
const { descargarPrecios } = require('./precios-miteco');

const RAIZ = path.join(__dirname, '..');

// clave interna (id del <select id="g98prod"> de index.html) -> campo del listado nacional de MITECO
const CAMPOS_PRECIO = {
  p1: 'Precio Gasolina 95 E5',
  p3: 'Precio Gasolina 98 E5',
  p20: 'Precio Gasolina 95 E5 Premium',
  p4: 'Precio Gasoleo A',
  p5: 'Precio Gasoleo Premium',
  p6: 'Precio Gases licuados del petróleo'
};

function num(s) {
  var n = parseFloat(String(s || '').replace(',', '.'));
  return isFinite(n) ? n : 0;
}

// El Excel del Geoportal no trae IDEESS: se sintetiza un id estable a partir de
// coordenadas y rótulo para que la app siga funcionando. Las alertas de bajada
// comparan por IDEESS, así que ese día simplemente no saltan (sin falsos avisos).
function idSintetico(e) {
  const s = e.Latitud + '|' + e['Longitud (WGS84)'] + '|' + (e['Rótulo'] || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h << 5) - h + s.charCodeAt(i)) | 0;
  return 'geo' + (h >>> 0).toString(36);
}

async function main() {
  // REST de MITECO con respaldo al Excel del Geoportal si no responde.
  // Si tampoco responde el Geoportal, se conserva el estaciones.json anterior
  // (con su fecha) en vez de tumbar todo el workflow: mejor precios de ayer
  // que ningún precio medio ni publicación ese día.
  let data;
  try {
    data = await descargarPrecios();
  } catch (e) {
    const anterior = path.join(RAIZ, 'estaciones.json');
    if (fs.existsSync(anterior)) {
      try {
        const previo = JSON.parse(fs.readFileSync(anterior, 'utf8'));
        if (previo.estaciones && previo.estaciones.length) {
          console.log('AVISO: no se pudieron descargar precios nuevos (' + e.message + ').');
          console.log('Se conserva estaciones.json anterior, de fecha ' + previo.fecha + ', con ' + previo.estaciones.length + ' estaciones.');
          return;
        }
      } catch (_) { /* si el anterior está corrupto, se propaga el error original */ }
    }
    throw e;
  }
  const estaciones = data.ListaEESSPrecio || [];
  if (!estaciones.length) throw new Error('La API de MITECO no devolvió estaciones.');

  const compactas = [];
  estaciones.forEach(function (e) {
    const lat = num(e.Latitud);
    const lon = num(e['Longitud (WGS84)']);
    if (!lat || !lon) return;

    const precios = {};
    let tieneAlgunPrecio = false;
    Object.keys(CAMPOS_PRECIO).forEach(function (clave) {
      const p = num(e[CAMPOS_PRECIO[clave]]);
      if (p > 0) { precios[clave] = p; tieneAlgunPrecio = true; }
    });
    if (!tieneAlgunPrecio) return;

    compactas.push(Object.assign({
      i: e.IDEESS || idSintetico(e),
      r: e['Rótulo'],
      d: e['Dirección'],
      l: e.Localidad,
      h: e.Horario,
      x: lat,
      y: lon
    }, precios));
  });

  fs.writeFileSync(
    path.join(RAIZ, 'estaciones.json'),
    JSON.stringify({ fecha: new Date().toISOString().slice(0, 10), estaciones: compactas })
  );

  console.log('Estaciones generadas:', compactas.length, 'de', estaciones.length, 'totales.');
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
