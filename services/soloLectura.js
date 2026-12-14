// ============================================================
// SOLO LECTURA: LA GUARDA DE LAS ESCRITURAS (14/12/2026, db/327)
// ============================================================
// En la etapa 1 la IA del ERP (el servidor MCP, modules/IA) solo MIRA. Que sea
// así no puede depender de que cada herramienta esté bien escrita: las
// herramientas llaman a los servicios de siempre, y un servicio que hoy solo lee
// puede escribir mañana sin que nadie se acuerde de la IA. Por eso la última
// palabra la tiene la puerta de la base: si el contexto de la petición
// (services/contexto.js) lleva `soloLectura`, services/db.js y el pool de Flota
// viva rechazan cualquier sentencia que escriba ANTES de mandarla.
//
// Vive aquí y no dentro de services/db.js porque test/apoyo/base.js SUSTITUYE
// services/db en las pruebas: si la guarda estuviera solo allí, las pruebas no
// la verían nunca. Así las dos puertas (la de verdad y la de los tests) llaman a
// la MISMA función.
//
// NO ES UN ANALIZADOR DE SQL: son expresiones regulares sobre el texto sin
// comentarios ni cadenas, y se equivocan hacia el lado bueno (ante la duda, no
// pasa). Lo que no puede ver: una función de PostgreSQL que escriba por dentro
// (`SELECT f_algo()`). Hoy ninguna lectura llama a una así.
//
// LO QUE UNA LECTURA REHACE SOLA (PERMITIDAS_EN_LECTURA). Hay pantallas que al
// leer guardan lo que calculan para no repetirlo. Son cachés en tablas, no datos
// de nadie: si se borran, se rehacen igual. Bloquearlas rompería la lectura sin
// proteger nada. Solo estas, mirado en el código el 14/12/2026:
//   · bitacora_horas y bitacora_sello: bitacora.repo.horasDeLaRejilla, cuando
//     encuentra jornadas cerradas sin sello, llama a sellarHoras, que borra y
//     reescribe las horas de esos días (bitacora_horas) y apunta su sello
//     (bitacora_sello). Lo pide la rejilla de la bitácora, o sea, las horas
//     del mes de una persona.
//   · visibilidad_dia: services/visibilidad.capturarDia, la foto del día de la
//     flota, que serieMes y el rango de visibilidadTendencia rellenan al vuelo
//     cuando falta.
// Una sentencia que escriba en una de estas Y en otra cualquiera se rechaza
// entera. Añadir una tabla aquí es una decisión: va con su porqué.
'use strict';

const contexto = require('./contexto');

const PERMITIDAS_EN_LECTURA = new Set(['bitacora_horas', 'bitacora_sello', 'visibilidad_dia']);

// Todo lo que cambia algo y no es INSERT, UPDATE ni DELETE (esos tres se miran
// tabla a tabla, abajo). Nunca se permiten en una lectura, sea la tabla que sea.
const SIEMPRE_VETADAS = [
  [/\bMERGE\s+INTO\b/i, 'MERGE'],
  [/\bTRUNCATE\b/i, 'TRUNCATE'],
  [/\bALTER\s+\w/i, 'ALTER'],
  [/\bDROP\s+\w/i, 'DROP'],
  [/\bCREATE\s+\w/i, 'CREATE'],
  [/\bCOPY\s+(?:"[^"]+"|[\w$.]+)\s*(?:\([^)]*\)\s*)?FROM\b/i, 'COPY … FROM'],
  [/\bGRANT\b/i, 'GRANT'],
  [/\bREVOKE\b/i, 'REVOKE'],
  [/\bREFRESH\s+MATERIALIZED\s+VIEW\b/i, 'REFRESH MATERIALIZED VIEW'],
  [/\bnextval\s*\(/i, 'nextval('],
  [/\bsetval\s*\(/i, 'setval('],
  // SELECT … INTO crea una tabla (en SQL suelto, no en PL/pgSQL).
  [/\bSELECT\b(?:(?!\bFROM\b)[\s\S])*?\bINTO\b/i, 'SELECT … INTO'],
  [/\b(?:VACUUM|REINDEX|CLUSTER)\b/i, 'mantenimiento de tablas'],
  [/\bLOCK\s+(?:TABLE\s+)?(?:"[^"]+"|[\w$.]+)/i, 'LOCK'],
  [/\bCOMMENT\s+ON\b/i, 'COMMENT ON'],
  [/\bSECURITY\s+LABEL\b/i, 'SECURITY LABEL'],
  [/\bNOTIFY\b|\bpg_notify\s*\(/i, 'NOTIFY'],
  [/\bCALL\s+\w/i, 'CALL'],
  [/\bDO\s+(?:\$|LANGUAGE\b)/i, 'DO'],
];

const NOMBRE = '((?:"[^"]+"|[\\w$]+)(?:\\s*\\.\\s*(?:"[^"]+"|[\\w$]+))?)';
const RE_INSERT = new RegExp(`\\bINSERT\\s+INTO\\s+${NOMBRE}`, 'gi');
const RE_DELETE = new RegExp(`\\bDELETE\\s+FROM\\s+(?:ONLY\\s+)?${NOMBRE}`, 'gi');
// El UPDATE de verdad es `UPDATE tabla [alias] SET`. Los que no escriben una
// tabla por sí solos: `ON CONFLICT … DO UPDATE` (va con su INSERT, que ya se
// mira), `FOR UPDATE` / `FOR NO KEY UPDATE` (bloquear filas al leer) y
// `ON UPDATE` (DDL, que ya cae en CREATE/ALTER).
const RE_UPDATE = /\bUPDATE\b/gi;
const ANTES_DE_UPDATE_SIN_TABLA = /\b(?:DO|FOR|KEY|ON)\s+$/i;
const RE_TABLA_DEL_UPDATE = new RegExp(`^\\s+(?:ONLY\\s+)?${NOMBRE}`, 'i');

/** El texto sin comentarios de SQL ni cadenas '…': lo que se ejecuta de verdad. */
function limpiar(sql) {
  return String(sql || '')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/--[^\n]*/g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/** «"public"."Usuario"» → «usuario»: la tabla, sin esquema ni comillas. */
function tablaDe(nombre) {
  const partes = String(nombre).split('.').map(p => p.trim().replace(/^"|"$/g, ''));
  return partes[partes.length - 1].toLowerCase();
}

/**
 * ¿Escribe esta SQL algo que una lectura no puede escribir? Pura: no mira el
 * contexto. → null si se puede (lee, o solo escribe en PERMITIDAS_EN_LECTURA),
 * o el motivo corto si no («UPDATE usuario», «TRUNCATE»…).
 * Acepta el texto o el objeto de pg ({ text, values }).
 */
function escrituraVetada(sql) {
  const texto = limpiar(sql && typeof sql === 'object' ? sql.text : sql);
  for (const [re, que] of SIEMPRE_VETADAS) if (re.test(texto)) return que;

  const escritas = [];
  for (const m of texto.matchAll(RE_INSERT)) escritas.push(['INSERT INTO', tablaDe(m[1])]);
  for (const m of texto.matchAll(RE_DELETE)) escritas.push(['DELETE FROM', tablaDe(m[1])]);
  for (const m of texto.matchAll(RE_UPDATE)) {
    if (ANTES_DE_UPDATE_SIN_TABLA.test(texto.slice(Math.max(0, m.index - 20), m.index))) continue;
    const t = RE_TABLA_DEL_UPDATE.exec(texto.slice(m.index + m[0].length));
    // Un UPDATE del que no se sabe qué tabla toca, no pasa.
    if (!t || /^set$/i.test(t[1])) return 'UPDATE';
    escritas.push(['UPDATE', tablaDe(t[1])]);
  }
  const fuera = escritas.find(([, t]) => !PERMITIDAS_EN_LECTURA.has(t));
  return fuera ? `${fuera[0]} ${fuera[1]}` : null;
}

/**
 * La guarda: si el contexto de ahora es de solo lectura y la SQL escribe lo que
 * no debe, lanza «Solo lectura: …» sin mandarla a la base. Fuera de un contexto
 * de solo lectura no hace nada.
 */
function vigilar(sql) {
  const c = contexto.actual();
  if (!c || !c.soloLectura) return;
  const vetada = escrituraVetada(sql);
  if (!vetada) return;
  const e = new Error(`Solo lectura: ${vetada} no se puede hacer desde una consulta de solo lectura`);
  e.soloLectura = true;
  throw e;
}

/**
 * El cliente de una transacción, con la guarda en cada `query`. Lo usan
 * services/db.js, el pool de Flota viva y los tests solo cuando la transacción
 * empieza en un contexto de solo lectura: el resto va con el cliente de siempre.
 */
function conGuarda(cli) {
  // Como promesa rechazada y no como excepción suelta: quien hace
  // `cli.query(…).then(…)` sin await la recibe igual que un error de la base.
  const query = (sql, ...resto) => {
    try { vigilar(sql); } catch (e) { return Promise.reject(e); }
    return cli.query(sql, ...resto);
  };
  return new Proxy(cli, {
    get(objetivo, clave) {
      if (clave === 'query') return query;
      const v = objetivo[clave];
      return typeof v === 'function' ? v.bind(objetivo) : v;
    },
  });
}

/** ¿Va esta parte del código en solo lectura? (para decidir si se envuelve el cliente) */
const enSoloLectura = () => { const c = contexto.actual(); return !!(c && c.soloLectura); };

module.exports = { PERMITIDAS_EN_LECTURA, escrituraVetada, vigilar, conGuarda, enSoloLectura };
