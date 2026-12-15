// ============================================================
// LOS FICHEROS QUE SUBE LA IA — enlace, subida, ver y tomar (etapa 2, db/328)
// ============================================================
// Camilo, 14/12/2026: la IA tiene que poder hacer lo que hace la oficina, y
// mucho de lo que hace la oficina lleva un papel: el DNI de un candidato, un
// parte, una factura, la foto de un golpe. Un programa de IA no puede meter un
// fichero en la conversación (un PDF de un mega son más de un millón de letras
// en base64, y además pasaría por el modelo), así que el fichero va APARTE:
//
//   1. La IA pide un enlace (pedir_enlace_subida). El ERP guarda una fila en
//      ia_fichero con la HUELLA de un enlace de un solo uso (15 min) y le
//      devuelve el enlace y el comando para subirlo desde el disco (curl).
//   2. El programa sube el fichero (PUT /ia/subida/<enlace>, subidas.controller).
//      El enlace es la llave: sin cookie ni pase. Se comprueba el TIPO POR LOS
//      BYTES (PDF, JPEG, PNG, WEBP o HEIC; nada más: ni Word, ni HTML, ni un
//      ejecutable con otro nombre) y se guarda con su tamaño y su huella.
//   3. La IA prepara el cambio que lo usa (p. ej. «sube el DNI de este
//      candidato») con el `fichero_id`. Las familias, en su `preparar`, lo
//      miran con `ver` (solo lee) y, en su `ejecutar` —cuando la persona ya lo
//      ha confirmado—, lo cogen con `tomar` y se lo dan a la MISMA función de
//      subida que usa la pantalla.
//
// LAS FIRMAS DE LAS FAMILIAS (no cambiarlas: las usan F2, F3, F4 y F5):
//   ver(ficheroId, quien)               → { id, nombre, mime, tamano, subido }
//   tomar(ficheroId, quien, propuestaId) → { nombre, mime, contenido: Buffer }
//
// LO QUE SE CUIDA
//   · Solo la persona que lo pidió puede usarlo (lo de otro «no existe»).
//   · Un fichero, un cambio: `tomar` lo marca usado por esa propuesta.
//   · El ENLACE caduca a los 15 min y es de un solo uso; el FICHERO, a las 24 h
//     (lo que tarde la persona en confirmar). Se guarda solo la huella del
//     enlace: quien lea la base no puede subir nada.
//   · Topes por persona: 15 MB por fichero, como mucho 10 a medias a la vez y
//     60 MB guardados sin usar (la base de Render tiene 2 GB para todo).
//   · Limpieza perezosa, sin tarea programada: al pedir un enlace, al subir y al
//     tomar, el contenido de lo caducado y de lo ya usado se borra (la fila se
//     queda: quién subió qué y para qué cambio).
'use strict';

const crypto = require('crypto');
const repo = require('./ficheros.repo');
const iaRepo = require('./ia.repo');
const adjuntos = require('../../services/adjuntos');
const { fallo } = require('./herramientas/apoyo');

const AJUSTES_DE_CASA = Object.freeze({
  enlaceMin: 15,                       // lo que vive un enlace de subida sin usar
  vidaHoras: 24,                       // lo que vive un fichero subido sin usar (db/328)
  maxBytes: 15 * 1024 * 1024,          // por fichero (el CHECK de ia_fichero dice lo mismo)
  maxVivos: 10,                        // a medias a la vez, por persona
  maxBytesVivos: 60 * 1024 * 1024,     // guardados sin usar, por persona
});
let ajustes = { ...AJUSTES_DE_CASA };

// Los únicos tipos que se admiten: los papeles que de verdad maneja la oficina
// (un PDF, una foto). Por los BYTES, no por el nombre ni por lo que diga el
// programa: un Word con «.pdf» detrás no pasa.
const TIPOS = Object.freeze({
  'application/pdf': 'PDF',
  'image/jpeg': 'JPEG',
  'image/png': 'PNG',
  'image/webp': 'WEBP',
  'image/heic': 'HEIC',
  'image/heif': 'HEIC',
});
const LOS_TIPOS = 'PDF, JPEG, PNG, WEBP o HEIC';
const POR_EXTENSION = Object.freeze({
  pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', jfif: 'image/jpeg', png: 'image/png',
  webp: 'image/webp', heic: 'image/heic', heif: 'image/heif',
});
// Las marcas de un HEIC/HEIF (ISO BMFF: «ftyp» en el byte 4 y la marca detrás).
// Las de AVIF (avif, avis) no: no es lo que hacen los móviles, y lo que no se
// reconoce no entra.
const MARCAS_HEIC = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1']);

/** El tipo de un fichero por sus primeros bytes, o null si no es de los admitidos. */
function tipoPorBytes(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  const ascii = (a, b) => buf.toString('latin1', a, b);
  if (ascii(0, 5) === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]))) return 'image/png';
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp';
  if (ascii(4, 8) === 'ftyp' && MARCAS_HEIC.has(ascii(8, 12))) return ascii(8, 12).startsWith('he') ? 'image/heic' : 'image/heif';
  return null;
}

// El enlace: 32 bytes al azar con prefijo, como los pases de db/327
// (tcia_cod_, tcia_at_, tcia_rt_), para reconocerlo en un log.
const PREFIJO = 'tcia_sub_';
const FORMA_ENLACE = /^tcia_sub_[A-Za-z0-9_-]{43}$/;
const huella = t => crypto.createHash('sha256').update(String(t)).digest('hex');

/** «2026-12-15 10:32» en Madrid: así lo lee la IA sin confundir husos. */
function horaMadrid(msFecha) {
  if (!msFecha) return null;
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(msFecha));
  const v = t => (p.find(x => x.type === t) || {}).value;
  return `${v('year')}-${v('month')}-${v('day')} ${v('hour')}:${v('minute')}`;
}

const mb = n => `${Math.round(n / 1048576)} MB`;

function idDe(v) {
  const n = Number(v);
  if (!Number.isSafeInteger(n) || n <= 0) throw fallo(`«${String(v).slice(0, 30)}» no es el número de un fichero subido`);
  return n;
}

/** La limpieza perezosa. Nunca rompe lo que se está haciendo: si falla, se apunta y sigue. */
async function limpiar() {
  try { await repo.limpiar(); } catch (e) { console.error('❌ [IA] No se pudieron limpiar los ficheros subidos:', e.message); }
}

// ── 1. El enlace ────────────────────────────────────────────────────────────
/**
 * El tipo que se pone en el comando: el que diga el programa (si es de los
 * admitidos) o el de la extensión. Lo que se sabe que no vale se dice YA, antes
 * de que la persona suba nada. El servidor decide de todas formas por los bytes.
 */
function tipoDelComando(nombre, tipoMime) {
  if (tipoMime) {
    const m = String(tipoMime).toLowerCase().split(';')[0].trim();
    if (!TIPOS[m]) throw fallo(`Solo se pueden subir ficheros ${LOS_TIPOS} (llegó «${String(tipoMime).slice(0, 60)}»).`);
    return m;
  }
  const ext = (/\.([a-z0-9]{1,8})$/i.exec(nombre) || [])[1];
  if (!ext) return 'application/octet-stream';
  const m = POR_EXTENSION[ext.toLowerCase()];
  if (!m) throw fallo(`«${nombre}» no es un ${LOS_TIPOS}: solo se pueden subir esos tipos. Guárdalo como PDF (o haz una foto) y pide el enlace otra vez.`);
  return m;
}

/**
 * La dirección del ERP a la que se sube: la misma por la que habla el programa.
 * La de esta petición de /mcp (`quien.base`) o, si no viene, la del recurso de
 * su conexión (que es <base>/mcp: el pase solo vale para esa). La conexión
 * tiene que ser suya y seguir abierta.
 */
async function baseDeLaConexion(quien) {
  const c = await iaRepo.conexion(Number(quien.conexionId));
  if (!c || c.usuarioId !== Number(quien.usuarioId) || c.cerrada) throw fallo('La conexión del programa ya no vale: vuelve a conectarlo con el ERP.');
  const base = String(quien.base || String(c.recurso || '').replace(/\/mcp$/, '')).replace(/\/+$/, '');
  if (!/^https?:\/\/[^/]+$/.test(base)) throw new Error(`ia_conexion ${c.id}: no se sabe la dirección del ERP («${base}»)`);
  return base;
}

/**
 * Pide un enlace de un solo uso para subir un fichero desde el disco.
 * `quien` es el de la petición de /mcp (lleva `conexionId`).
 *   → { fichero_id, nombre, url, caduca_en, fichero_dura_hasta, tipo, comando, comando_powershell, como }
 */
async function pedirEnlace({ quien, nombre, tipoMime }) {
  if (!quien || !Number(quien.usuarioId)) throw new Error('pedirEnlace: falta la persona');
  if (!Number(quien.conexionId)) throw new Error('pedirEnlace: falta la conexión del programa (quien.conexionId)');
  const limpio = adjuntos.nombreLimpio(nombre);
  const tipo = tipoDelComando(limpio, tipoMime);

  await limpiar();
  const v = await repo.vivos(quien.usuarioId, ajustes.enlaceMin);
  if (v.n >= ajustes.maxVivos) {
    throw fallo(`Ya tienes ${v.n} ficheros subidos (o enlaces abiertos) sin usar en ningún cambio, y el tope es ${ajustes.maxVivos}: `
      + `úsalos o espera a que caduquen (los enlaces a los ${ajustes.enlaceMin} min, los ficheros a las ${ajustes.vidaHoras} h).`);
  }
  const base = await baseDeLaConexion(quien);

  const enlace = PREFIJO + crypto.randomBytes(32).toString('base64url');
  const f = await repo.crear({
    conexionId: Number(quien.conexionId), usuarioId: Number(quien.usuarioId), huellaEnlace: huella(enlace),
    nombre: limpio, mime: tipo === 'application/octet-stream' ? null : tipo, horas: ajustes.vidaHoras,
  });
  const url = `${base}/ia/subida/${enlace}`;
  const caduca = f.creadoEn + ajustes.enlaceMin * 60000;
  console.log(`📎 [IA] Enlace de subida ${f.id} para el usuario ${quien.usuarioId}`);
  return {
    fichero_id: f.id,
    nombre: limpio,
    url,
    caduca_en: horaMadrid(caduca),
    fichero_dura_hasta: horaMadrid(f.caducaEn),
    tipo,
    comando: `curl -sS --fail -X PUT -H "Content-Type: ${tipo}" --data-binary @"<ruta del fichero>" "${url}"`,
    comando_powershell: `curl.exe -sS --fail -X PUT -H "Content-Type: ${tipo}" --data-binary "@<ruta del fichero>" "${url}"`,
    como: `Súbelo desde el disco con este comando (cambia <ruta del fichero> por la ruta de «${limpio}»): el fichero no pasa por la conversación. `
      + `En PowerShell, usa comando_powershell (allí «curl» a secas no es curl). El enlace sirve UNA vez y dura ${ajustes.enlaceMin} min. `
      + `Si sale bien, contesta con el fichero_id; si curl falla: 413 = pasa de ${mb(ajustes.maxBytes)}, 415 = no es ${LOS_TIPOS}, `
      + `404 o 410 = el enlace no vale, caducó o ya se usó (pide otro), 429 = demasiados intentos (espera 15 min). `
      + `Después, usa fichero_id ${f.id} en la herramienta del cambio (la persona lo confirmará).`,
  };
}

// ── 2. La subida (PUT /ia/subida/<enlace>) ──────────────────────────────────
// Devuelven { estado, json } (como oauth.canjear): el controlador solo traduce.
// `fallido: true` = un enlace que no vale, que cuenta en el límite por IP.

const respuesta = (estado, error, extra) => ({ estado, json: { ok: false, error, ...(extra || {}) } });

/**
 * ¿Sirve este enlace para subir? Se mira ANTES de leer el cuerpo: con un
 * enlace que no vale no se leen 15 MB para nada.
 *   → { ok: true, fichero } o { ok: false, estado, json, fallido }
 */
async function comprobarEnlace(enlace) {
  if (FORMA_ENLACE.test(String(enlace || ''))) await limpiar();
  return revisarEnlace(enlace);
}

/** Lo mismo que comprobarEnlace, sin la limpieza (guardar ya la tuvo al mirarlo antes). */
async function revisarEnlace(enlace) {
  const e = String(enlace || '');
  if (!FORMA_ENLACE.test(e)) return { ok: false, fallido: true, ...respuesta(404, 'Ese enlace de subida no existe.') };
  const f = await repo.porEnlace(huella(e), ajustes.enlaceMin);
  if (!f) return { ok: false, fallido: true, ...respuesta(404, 'Ese enlace de subida no existe.') };
  if (f.subidoEn || f.usadoEn) return { ok: false, fallido: true, ...respuesta(410, 'Ese enlace ya se usó: cada enlace sirve para subir UN fichero. Pide otro.') };
  if (f.enlaceCaducado || f.caducado) {
    return { ok: false, fallido: true, ...respuesta(410, `Ese enlace caducó (duran ${ajustes.enlaceMin} min): pide otro.`) };
  }
  return { ok: true, fichero: f };
}

/**
 * Guarda lo subido, si es de un tipo admitido (por sus bytes) y cabe.
 *   → { estado, json, fallido? }
 */
async function guardar(enlace, contenido) {
  const c = await revisarEnlace(enlace);
  if (!c.ok) return c;
  if (!Buffer.isBuffer(contenido) || !contenido.length) {
    return respuesta(400, 'No ha llegado ningún fichero: súbelo con --data-binary @"<ruta del fichero>".');
  }
  if (contenido.length > ajustes.maxBytes) {
    return respuesta(413, `El fichero pasa de ${mb(ajustes.maxBytes)}, que es lo máximo que se puede subir.`);
  }
  const mime = tipoPorBytes(contenido);
  if (!mime) return respuesta(415, `Ese fichero no es un ${LOS_TIPOS}: solo se pueden subir esos tipos (se mira el contenido, no el nombre).`);
  const v = await repo.vivos(c.fichero.usuarioId, ajustes.enlaceMin);
  if (v.bytes + contenido.length > ajustes.maxBytesVivos) {
    return respuesta(413, `Tienes ${mb(v.bytes)} subidos sin usar en ningún cambio y el tope es ${mb(ajustes.maxBytesVivos)}: `
      + 'úsalos o espera a que caduquen.');
  }
  const g = await repo.guardarContenido({
    huellaEnlace: huella(enlace), enlaceMin: ajustes.enlaceMin, contenido,
    tamano: contenido.length, mime, huella: crypto.createHash('sha256').update(contenido).digest('hex'),
  });
  // Entre mirarlo y guardarlo, otra subida con el mismo enlace se lo llevó.
  if (!g) return { fallido: true, ...respuesta(410, 'Ese enlace ya se usó: cada enlace sirve para subir UN fichero. Pide otro.') };
  console.log(`📎 [IA] Fichero ${g.id} subido (${g.mime}, ${g.tamano} bytes) por el usuario ${g.usuarioId}`);
  return {
    estado: 200,
    json: {
      ok: true, fichero_id: g.id, nombre: g.nombre, tipo: TIPOS[g.mime] || g.mime, mime: g.mime, tamano: g.tamano,
      mensaje: `Subido. Usa fichero_id ${g.id} en la herramienta del cambio.`,
    },
  };
}

// ── 3. Lo que usan las familias ─────────────────────────────────────────────
/**
 * El fichero de esa persona, listo para usarse. Lanza un fallo legible si no.
 * (Lo comparten `ver` y `tomar`: los dos dicen lo mismo de lo que no vale.)
 */
async function exigirUsable(ficheroId, quien, propuestaId) {
  const id = idDe(ficheroId);
  if (!quien || !Number(quien.usuarioId)) throw new Error('ficheros: falta la persona');
  const f = await repo.uno(id, ajustes.enlaceMin);
  // Lo de otra persona no existe: ni siquiera se dice que lo hay.
  if (!f || f.usuarioId !== Number(quien.usuarioId)) throw fallo(`No tienes ningún fichero subido con el número ${id}.`);
  if (f.usadoEn && !(propuestaId != null && f.propuestaId === Number(propuestaId))) {
    throw fallo(`El fichero ${id} («${f.nombre}») ya se usó${f.propuestaId ? ` en el cambio ${f.propuestaId}` : ''}: `
      + 'cada fichero sirve para un cambio. Para otro, súbelo otra vez (pedir_enlace_subida).');
  }
  if (f.caducado) {
    throw fallo(`El fichero ${id} («${f.nombre}») caducó (duran ${ajustes.vidaHoras} h sin usarse): súbelo otra vez (pedir_enlace_subida).`);
  }
  if (!f.subidoEn) {
    throw fallo(f.enlaceCaducado
      ? `El fichero ${id} nunca llegó a subirse y su enlace ya caducó: pide otro con pedir_enlace_subida y súbelo.`
      : `El fichero ${id} todavía no se ha subido: ejecuta el comando que dio pedir_enlace_subida (el enlace dura ${ajustes.enlaceMin} min).`);
  }
  if (!f.conContenido) throw fallo(`El fichero ${id} ya no está guardado: súbelo otra vez (pedir_enlace_subida).`);
  return f;
}

/**
 * Para `preparar` (SOLO LEE: corre en solo lectura). El fichero de esa persona,
 * subido, sin caducar y sin usar. → { id, nombre, mime, tamano, subido }
 * (`subido`: cuándo, «AAAA-MM-DD HH:MM» en Madrid).
 */
async function ver(ficheroId, quien) {
  const f = await exigirUsable(ficheroId, quien, null);
  return { id: f.id, nombre: f.nombre, mime: f.mime, tamano: f.tamano, subido: horaMadrid(f.subidoEn) };
}

/**
 * Para `ejecutar` (la persona ya lo confirmó): lo marca usado por ese cambio y
 * devuelve el contenido, para dárselo a la MISMA función de subida que usa la
 * pantalla. `propuestaId`, el del cambio (si no se da, el de `quien`).
 * → { nombre, mime, contenido: Buffer }
 */
async function tomar(ficheroId, quien, propuestaId) {
  const prop = propuestaId != null ? Number(propuestaId) : (quien && quien.propuestaId != null ? Number(quien.propuestaId) : null);
  await limpiar();
  await exigirUsable(ficheroId, quien, prop);
  const t = await repo.tomar({ id: idDe(ficheroId), usuarioId: Number(quien.usuarioId), propuestaId: prop });
  // Entre mirarlo y tomarlo, otro cambio se lo llevó (o caducó justo).
  if (!t) throw fallo(`El fichero ${ficheroId} ya no se puede usar (lo usó otro cambio o acaba de caducar): súbelo otra vez.`);
  return { nombre: t.nombre, mime: t.mime, contenido: t.contenido };
}

// ── Ganchos de prueba (solo test/) ──────────────────────────────────────────
/** Cambia los topes (null = los de la casa). */
function _ajustar(cambios) {
  ajustes = cambios ? { ...AJUSTES_DE_CASA, ...cambios } : { ...AJUSTES_DE_CASA };
}

module.exports = {
  TIPOS, tipoPorBytes,
  pedirEnlace, comprobarEnlace, guardar,
  ver, tomar,
  ajustes: () => ({ ...ajustes }),
  _ajustar,
};
