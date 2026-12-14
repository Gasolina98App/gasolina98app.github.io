// Descarga el listado nacional de precios de MITECO con respaldo:
//   1. Servicio REST oficial (energia.serviciosmin.gob.es), 2 intentos.
//   2. Fichero Excel del Geoportal de Gasolineras (geoportalgasolineras.es), también oficial
//      y actualizado varias veces al día; se convierte al mismo formato que el REST.
//      Necesita el paquete npm "xlsx" (el workflow lo instala antes de ejecutar los scripts).
// Devuelve { Fecha, ListaEESSPrecio } igual que el REST. Ojo: el Excel no trae IDEESS,
// así que en ese caso IDEESS va vacío (no usar para identificar estaciones entre días).
const fs = require('fs');

const API = 'https://energia.serviciosmin.gob.es/ServiciosRestCarburantes/PreciosCarburantes/EstacionesTerrestres/';
const GEOPORTAL_XLS = 'https://geoportalgasolineras.es/resources/files/preciosEESS_es.xls';

// Nombre de provincia tal como viene en el Excel del Geoportal -> IDProvincia de MITECO
const PROVINCIA_POR_NOMBRE = {
  'ARABA/ÁLAVA': '01', 'ALBACETE': '02', 'ALICANTE': '03', 'ALMERÍA': '04', 'ÁVILA': '05',
  'BADAJOZ': '06', 'BALEARS (ILLES)': '07', 'BARCELONA': '08', 'BURGOS': '09', 'CÁCERES': '10',
  'CÁDIZ': '11', 'CASTELLÓN / CASTELLÓ': '12', 'CIUDAD REAL': '13', 'CÓRDOBA': '14',
  'CORUÑA (A)': '15', 'CUENCA': '16', 'GIRONA': '17', 'GRANADA': '18', 'GUADALAJARA': '19',
  'GIPUZKOA': '20', 'HUELVA': '21', 'HUESCA': '22', 'JAÉN': '23', 'LEÓN': '24', 'LLEIDA': '25',
  'RIOJA (LA)': '26', 'LUGO': '27', 'MADRID': '28', 'MÁLAGA': '29', 'MURCIA': '30',
  'NAVARRA': '31', 'OURENSE': '32', 'ASTURIAS': '33', 'PALENCIA': '34', 'PALMAS (LAS)': '35',
  'PONTEVEDRA': '36', 'SALAMANCA': '37', 'SANTA CRUZ DE TENERIFE': '38', 'CANTABRIA': '39',
  'SEGOVIA': '40', 'SEVILLA': '41', 'SORIA': '42', 'TARRAGONA': '43', 'TERUEL': '44',
  'TOLEDO': '45', 'VALENCIA / VALÈNCIA': '46', 'VALLADOLID': '47', 'BIZKAIA': '48',
  'ZAMORA': '49', 'ZARAGOZA': '50', 'CEUTA': '51', 'MELILLA': '52'
};

async function descargarPrecios() {
  let ultimoError;
  for (let i = 1; i <= 2; i++) {
    try {
      const res = await fetch(API, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(30000) });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const data = await res.json();
      if (!data.ListaEESSPrecio || !data.ListaEESSPrecio.length) throw new Error('Listado vacío');
      return data;
    } catch (e) {
      ultimoError = e;
      console.log('Intento ' + i + ' al REST de MITECO fallido: ' + e.message);
    }
  }
  let errorGeoportal;
  for (let i = 1; i <= 3; i++) {
    try {
      const data = await descargarGeoportal();
      console.log('AVISO: REST de MITECO no disponible; usando el fichero del Geoportal (' + data.Fecha + ').');
      return data;
    } catch (e) {
      errorGeoportal = e;
      const causa = e.cause && (e.cause.code || e.cause.message);
      console.log('Intento ' + i + ' al Geoportal fallido: ' + e.message + (causa ? ' (' + causa + ')' : ''));
      if (i < 3) await new Promise(r => setTimeout(r, 15000 * i));
    }
  }
  console.log('Geoportal tampoco disponible tras 3 intentos.');
  throw errorGeoportal || ultimoError;
}

// Para pruebas sin red: GEOPORTAL_XLS_LOCAL=ruta/al/fichero.xls
async function descargarGeoportal() {
  const XLSX = require('xlsx');
  let buf;
  if (process.env.GEOPORTAL_XLS_LOCAL) {
    buf = fs.readFileSync(process.env.GEOPORTAL_XLS_LOCAL);
  } else {
    const res = await fetch(GEOPORTAL_XLS, { signal: AbortSignal.timeout(60000) });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    buf = Buffer.from(await res.arrayBuffer());
  }
  const wb = XLSX.read(buf, { type: 'buffer' });
  const filas = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, raw: false, defval: '' });
  // Fila 0: "Fecha:" | "12/12/2026 17:00"; fila 3: cabeceras; desde la 4: estaciones
  const fecha = String((filas[0] || [])[1] || '').trim();
  const cab = filas[3] || [];
  const col = {};
  cab.forEach((c, i) => { col[String(c).trim()] = i; });
  const necesarias = ['Provincia', 'Municipio', 'Localidad', 'Dirección', 'Longitud', 'Latitud', 'Rótulo', 'Horario',
    'Precio gasolina 95 E5', 'Precio gasolina 95 E5 Premium', 'Precio gasolina 98 E5',
    'Precio gasóleo A', 'Precio gasóleo Premium', 'Precio gases licuados del petróleo'];
  necesarias.forEach(c => { if (!(c in col)) throw new Error('Falta la columna "' + c + '" en el Excel del Geoportal'); });
  const lista = [];
  for (let r = 4; r < filas.length; r++) {
    const f = filas[r];
    const idProv = PROVINCIA_POR_NOMBRE[String(f[col.Provincia] || '').trim().toUpperCase()];
    if (!idProv) continue;
    lista.push({
      IDEESS: '', 'Rótulo': f[col['Rótulo']], 'Dirección': f[col['Dirección']],
      Localidad: f[col.Localidad], Municipio: f[col.Municipio], Provincia: f[col.Provincia],
      Horario: f[col.Horario], Latitud: f[col.Latitud], 'Longitud (WGS84)': f[col.Longitud],
      IDProvincia: idProv, IDMunicipio: '',
      'Precio Gasolina 95 E5': f[col['Precio gasolina 95 E5']],
      'Precio Gasolina 95 E5 Premium': f[col['Precio gasolina 95 E5 Premium']],
      'Precio Gasolina 98 E5': f[col['Precio gasolina 98 E5']],
      'Precio Gasoleo A': f[col['Precio gasóleo A']],
      'Precio Gasoleo Premium': f[col['Precio gasóleo Premium']],
      'Precio Gases licuados del petróleo': f[col['Precio gases licuados del petróleo']]
    });
  }
  if (lista.length < 1000) throw new Error('Excel del Geoportal con solo ' + lista.length + ' estaciones');
  return { Fecha: fecha, ListaEESSPrecio: lista };
}

module.exports = { descargarPrecios };
