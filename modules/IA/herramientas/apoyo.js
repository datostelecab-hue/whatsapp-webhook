// ============================================================
// LO COMÚN A TODAS LAS HERRAMIENTAS DE LA IA (MCP, etapa 1)
// ============================================================
// Cada familia (personas.js, vacaciones.js…) exporta una lista de herramientas
// con esta forma, y el núcleo (modules/IA/mcp.service.js) hace el resto:
//
//   {
//     nombre: 'buscar_persona',        // snake_case, único en todo el servidor
//     titulo: 'Buscar a una persona',  // corto, lo enseña el programa
//     descripcion: '…',                // lo lee el modelo: qué hace, cuándo usarla y qué NO
//     ruta: ['GET', '/plantilla/api/lista'],
//     coste: 'bajo' | 'alto',          // 'alto' = recorre toda la plantilla o la flota
//     entrada: { type: 'object', properties: {…}, required: […], additionalProperties: false },
//     async ejecutar(args, quien) { … return { … } }
//   }
//
// EL PERMISO ES EL DE LA PANTALLA. `ruta` es la petición que haría la pantalla
// equivalente: el núcleo saca su llave con permisos.claveDeRuta(path, método) y
// solo enseña y deja usar la herramienta a quien la tiene (o a los de acceso
// total). Así una herramienta no abre nada que su pantalla no abra. Si la
// pantalla además esconde algo según OTRA llave (los partes de baja según
// '/ticketera/salud', por ejemplo), la herramienta lo comprueba dentro con
// `quien.puede(path)`.
//
// LO QUE RECIBE `ejecutar`:
//   · args  — ya validados contra `entrada` (tipos, obligatorios, enum, topes).
//   · quien — { usuarioId, nombre, rol, accesoTotal, puede(path, metodo='GET'),
//     programa, conexionId, confirmaEnElChat, base, herramientas }.
//     La IA actúa COMO esta persona: «lo mío» es lo de `quien.usuarioId`.
//
// SOLO LECTURA. `ejecutar` de una herramienta de leer corre con el contexto en
// soloLectura: services/db.js rechaza cualquier escritura que no sea de las
// tablas que una lectura rehace sola (ver PERMITIDAS_EN_LECTURA en
// services/soloLectura.js, que es donde vive la guarda, la misma en los tests).
//
// LAS QUE CAMBIAN ALGO (etapa 2, db/328): `escribe: true`, `ruta` con la
// petición POST de su pantalla, y dos funciones en vez de una:
//   · preparar(args, quien) — corre en soloLectura: lo comprueba TODO (lo que
//     comprueban el controlador y el servicio de la pantalla) sin tocar nada, y
//     devuelve { resumen, detalle?, datos }. El núcleo lo guarda como una
//     propuesta (propuestas.service) y la IA solo recibe su número y el resumen.
//   · ejecutar(datos, quien) — SOLO cuando la persona lo ha confirmado (en el
//     chat de Claude Code o en /ia/cambios), FUERA del soloLectura y firmado con
//     ella en el libro («ia · <herramienta>»). Llama a la MISMA función de
//     servicio que la pantalla. Aquí `quien` trae además `propuestaId` (para
//     ficheros.service.tomar). El permiso se vuelve a mirar antes de llamarla.
//   · puedeUsar(quien) (opcional) — lo que el catálogo de llaves no expresa y
//     el controlador sí comprueba; si dice que no, ni se ofrece.
// El contrato entero, en la especificación de la etapa 2 y en mcp.service.js.
//
// LO QUE DEVUELVE: un objeto plano que se pueda pasar a JSON. Pocas filas
// (recortar con `recortar`) y solo los campos que hacen falta: lista blanca,
// nunca «todo menos». Fechas en ISO (AAAA-MM-DD), que el modelo no confunde;
// él las enseña en dd/mm/aaaa. Para fechas de PostgreSQL, las funciones de la
// casa (un DATE con toISOString da el día anterior: ver Trampas conocidas).
//
// LOS ERRORES QUE VE LA IA. Lo que se lanza con `fallo('…')` le llega al modelo
// tal cual (p. ej. «No hay ninguna ficha con el id 9999»). Cualquier otro error
// se apunta en el log y al modelo le llega uno genérico: los mensajes internos
// pueden llevar SQL o datos.
'use strict';

/** Un error que se le puede enseñar a la IA tal cual. */
function fallo(mensaje) {
  const e = new Error(String(mensaje || 'No se pudo hacer'));
  e.paraLaIA = true;
  return e;
}

/**
 * Corta una lista a `max` elementos y dice si quedó algo fuera, para que el
 * modelo sepa que tiene que afinar la pregunta en vez de dar la lista por
 * completa. → { filas, total, recortada }
 */
function recortar(lista, max) {
  const arr = Array.isArray(lista) ? lista : [];
  const n = Math.max(1, Number(max) || 1);
  return { filas: arr.slice(0, n), total: arr.length, recortada: arr.length > n };
}

const RE_DIA = /^\d{4}-\d{2}-\d{2}$/;
const RE_MES = /^\d{4}-\d{2}$/;

/** ¿Es una fecha AAAA-MM-DD que existe de verdad (no 2026-02-30)? */
function esDia(s) {
  if (!RE_DIA.test(String(s || ''))) return false;
  const [a, m, d] = String(s).split('-').map(Number);
  const f = new Date(Date.UTC(a, m - 1, d));
  return f.getUTCFullYear() === a && f.getUTCMonth() === m - 1 && f.getUTCDate() === d;
}

/** Comprueba una fecha de los argumentos; lanza un fallo legible si no vale. */
function dia(s, campo = 'fecha') {
  if (!esDia(s)) throw fallo(`«${campo}» tiene que ser una fecha AAAA-MM-DD que exista (llegó «${s}»)`);
  return String(s);
}

/** Días entre dos fechas AAAA-MM-DD (hasta − desde), sin husos. */
function diasEntre(desde, hasta) {
  const a = Date.UTC(...String(desde).split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x))));
  const b = Date.UTC(...String(hasta).split('-').map((x, i) => (i === 1 ? Number(x) - 1 : Number(x))));
  return Math.round((b - a) / 86400000);
}

/** Un rango de fechas válido y con tope de días. → { desde, hasta } */
function rango(desde, hasta, maxDias, campos = ['desde', 'hasta']) {
  const d = dia(desde, campos[0]);
  const h = dia(hasta, campos[1]);
  const n = diasEntre(d, h);
  if (n < 0) throw fallo(`«${campos[1]}» no puede ser anterior a «${campos[0]}»`);
  if (maxDias && n + 1 > maxDias) throw fallo(`El rango es de ${n + 1} días: como mucho ${maxDias}. Pregunta por un tramo más corto.`);
  return { desde: d, hasta: h };
}

/** El mes AAAA-MM → { desde: día 1, hasta: último día }. */
function mesARango(mes) {
  if (!RE_MES.test(String(mes || ''))) throw fallo(`«mes» tiene que ser AAAA-MM (llegó «${mes}»)`);
  const [a, m] = String(mes).split('-').map(Number);
  if (m < 1 || m > 12) throw fallo(`«mes» tiene que ser AAAA-MM (llegó «${mes}»)`);
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return { desde: `${mes}-01`, hasta: `${mes}-${String(ultimo).padStart(2, '0')}` };
}

/** Hoy en Madrid, AAAA-MM-DD (el servidor de Render va en UTC). */
function hoyMadrid(ahora = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(ahora);
}

/** Texto sin tildes, en minúsculas y con los espacios juntos: para comparar nombres. */
function normalizar(s) {
  return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

module.exports = { fallo, recortar, esDia, dia, diasEntre, rango, mesARango, hoyMadrid, normalizar };
