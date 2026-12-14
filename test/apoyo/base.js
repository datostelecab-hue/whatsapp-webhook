// ============================================================
// LA BASE DE LOS TESTS — cada test en su transacción, y se deshace al acabar
// ============================================================
// Convención 11 de la hoja de ruta: «Cada criterio de aceptación es un test
// automático. Nunca se prueba con datos reales de conductores». Los tests van
// contra `telecab_pruebas`, la base vacía y sintética que hace
// scripts/pruebas/crear-base.js, nunca contra la copia de producción.
//
// Uso, en un fichero de test/:
//
//   const { conBase } = require('./apoyo/base');   // PRIMERO: antes que el código a probar
//   const { test } = require('node:test');
//   const assert = require('node:assert/strict');
//
//   test('el ticket sin captura no se envía', () => conBase(async ({ consulta, fabrica }) => {
//     const c = await fabrica.conductor();
//     const sanciones = require('../modules/…/….service');
//     await assert.rejects(sanciones.enviar({ conductorId: c.id }), /captura/);
//   }));
//
// Lo que hace al cargarse:
//   · Fija MODO_PRUEBAS=1 (no sale ningún WhatsApp, correo ni orden a Mapon) y
//     apunta DATABASE_URL a la base de pruebas, por si algo abre su propia
//     conexión.
//   · SUSTITUYE services/db y services/flotaViva/db por una versión que habla con
//     UNA conexión de este fichero. Por eso hay que pedirlo antes que el código a
//     probar: lo que ya se cargó con la base de verdad no se puede cambiar.
//
// conBase(fn) abre una transacción, le pasa a fn { consulta, fabrica } y la
// DESHACE siempre al acabar: ningún test ve lo de otro y la base queda como
// estaba. El `transaccion()` del código probado se hace con un SAVEPOINT dentro
// de esa transacción, así que su «si falla, se deshace todo» se sigue cumpliendo.
// Una consulta fuera de conBase falla: así no se cuela nada que se quede.
//
// SOLO 127.0.0.1:5433/telecab_pruebas, y solo si tiene la marca
// `base_de_pruebas`. La dirección va escrita aquí: no se lee de ninguna variable.
'use strict';

const path = require('path');
const { Client } = require('pg');

const URL_PRUEBAS = 'postgresql://telecab:pruebas@127.0.0.1:5433/telecab_pruebas';
const RAIZ = path.join(__dirname, '..', '..');

process.env.MODO_PRUEBAS = '1';
process.env.DATABASE_URL = URL_PRUEBAS;
process.env.FLOTA_VIVA_DB_URL = URL_PRUEBAS;

let cliente = null;        // una conexión por fichero (node --test corre cada fichero en su proceso)
let enCurso = false;       // hay una transacción de test abierta
let puntos = 0;            // contador de SAVEPOINT
let profundidad = 0;       // transacciones del código abiertas ahora mismo

async function conectar() {
  if (cliente) return cliente;
  const c = new Client({ connectionString: URL_PRUEBAS, options: '-c jit=off' });
  try {
    await c.connect();
  } catch (e) {
    throw new Error(`No hay base de pruebas (${e.message}). Abre Docker Desktop y créala: npm run pruebas:base`);
  }
  try {
    await c.query('SELECT 1 FROM base_de_pruebas LIMIT 1');
  } catch (e) {
    await c.end();
    throw new Error('Esa base no es la de pruebas: le falta la marca base_de_pruebas. Créala: npm run pruebas:base');
  }
  cliente = c;
  return c;
}

function actual() {
  if (!enCurso || !cliente) {
    throw new Error('Consulta a la base fuera de conBase(): cada test abre la suya y se deshace al acabar');
  }
  return cliente;
}

// QUIÉN ESCRIBE (24/11/2026): lo mismo que services/db.js en producción. Una
// escritura con una persona detrás va firmada con el contexto de la petición
// (services/contexto.js: usuario, ruta y, si lo hay, el motivo), y así el libro
// de auditoría dice quién y por qué también en los tests.
const ES_ESCRITURA = /\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM)\b/i;
const MANEJA_TRANSACCION = /\b(BEGIN|COMMIT|ROLLBACK|START\s+TRANSACTION)\b/i;
const contextoDe = () => require(path.join(RAIZ, 'services', 'contexto')).actual();
async function firmarDelContexto(c) {
  const ctx = contextoDe();
  if (!ctx || (!ctx.usuarioId && !ctx.origen)) return;
  await c.query(
    `SELECT set_config('telecab.usuario_id', $1, true), set_config('telecab.origen', $2, true),
            set_config('telecab.libro_motivo', $3, true)`,
    [ctx.usuarioId ? String(ctx.usuarioId) : '', String(ctx.origen || '').slice(0, 60), String(ctx.motivo || '').slice(0, 2000)]);
}

// SOLO LECTURA (14/12/2026): la MISMA guarda que services/db.js (la IA en la
// etapa 1 no escribe). Sin esto, la guarda no se probaría nunca.
const soloLectura = require(path.join(RAIZ, 'services', 'soloLectura'));

const consulta = (sql, params) => {
  try { soloLectura.vigilar(sql); } catch (e) { return Promise.reject(e); }
  const ctx = contextoDe();
  // Dentro de una transacción del código ya va firmada (en producción sería otra
  // conexión; aquí es la misma, y firmar otra vez borraría la firma de fuera).
  if (!profundidad && ctx && ctx.usuarioId && ES_ESCRITURA.test(String(sql)) && !MANEJA_TRANSACCION.test(String(sql))) {
    return transaccion(c => c.query(sql, params));
  }
  return actual().query(sql, params);
};

// Lo que `set_config(…, true)` deja puesto hasta el final de una transacción:
// la firma de los libros de auditoría (db/228 y db/245). En producción muere al
// acabar la transacción del código; aquí esa transacción es un SAVEPOINT dentro
// de la del test y seguiría viva, así que se borra a mano al acabar. Sin esto,
// un servicio que firma en una transacción y escribe en otra pasaría los tests.
const VARIABLES_DE_TRANSACCION = ['telecab.usuario_id', 'telecab.origen', 'telecab.accion',
  'telecab.libro_accion', 'telecab.libro_motivo', 'telecab.libro_firmado'];
const BORRAR_FIRMA = 'SELECT ' + VARIABLES_DE_TRANSACCION.map(v => `set_config('${v}', '', true)`).join(', ');

/** El transaccion() del código probado: un SAVEPOINT dentro del test. */
async function transaccion(fn) {
  const c = actual();
  const p = `t${++puntos}`;
  await c.query(`SAVEPOINT ${p}`);
  profundidad++;
  try {
    await firmarDelContexto(c);
    const r = await fn(soloLectura.enSoloLectura() ? soloLectura.conGuarda(c) : c);
    await c.query(`RELEASE SAVEPOINT ${p}`);
    await c.query(BORRAR_FIRMA);
    return r;
  } catch (e) {
    await c.query(`ROLLBACK TO SAVEPOINT ${p}`);
    await c.query(BORRAR_FIRMA);
    throw e;
  } finally {
    profundidad--;
  }
}

function sustituir(rel, exportaciones) {
  const f = require.resolve(path.join(RAIZ, rel));
  if (require.cache[f] && require.cache[f].exports !== exportaciones && !require.cache[f]._deLosTests) {
    throw new Error(`${rel} ya estaba cargado con la base de verdad: pide test/apoyo/base.js ANTES que el código a probar`);
  }
  require.cache[f] = { id: f, filename: f, loaded: true, exports: exportaciones, _deLosTests: true };
}

const sinPool = () => { throw new Error('En los tests no hay pool: se usa consulta() o transaccion()'); };

sustituir('services/db', {
  HAY_BD: true,
  consulta,
  transaccion,
  pool: sinPool,
  estado: async () => ({ configurada: true, pruebas: true }),
  cerrar: async () => {},
});

sustituir('services/flotaViva/db', {
  HAY_BD: true,
  consulta,
  transaccion,
  preparar: async () => {},                       // el esquema fv_* ya lo puso crear-base.js
  conEsquema: funciones => ({ ...funciones }),
  huellaDe: () => 'pruebas',
  _olvidar: () => {},
});

/**
 * Un servicio con caché (parámetros, calendario) guardaría lo que vio un test
 * y se lo enseñaría al siguiente, aunque la base ya lo haya deshecho. La
 * convención: un servicio de services/ con caché exporta `invalidar()`; aquí se
 * llama a todos los que estén cargados antes de cada test.
 */
const DIR_SERVICIOS = path.join(RAIZ, 'services') + path.sep;
function tirarCaches() {
  for (const [f, m] of Object.entries(require.cache)) {
    if (f.startsWith(DIR_SERVICIOS) && m && m.exports && typeof m.exports.invalidar === 'function') {
      m.exports.invalidar();
    }
  }
}

/**
 * Ejecuta fn dentro de una transacción que se deshace siempre al acabar.
 * @param {(h: { consulta: Function, fabrica: object }) => Promise<any>} fn
 */
async function conBase(fn) {
  await conectar();
  if (enCurso) throw new Error('conBase() no se anida: cada test abre la suya');
  tirarCaches();
  enCurso = true;
  await cliente.query('BEGIN');
  try {
    const { crearFabrica } = require('./fabrica');
    return await fn({ consulta, fabrica: crearFabrica(consulta) });
  } finally {
    await cliente.query('ROLLBACK');
    enCurso = false;
  }
}

/** Cierra la conexión. */
async function cerrar() {
  if (cliente) { await cliente.end(); cliente = null; }
}

// Con la conexión abierta, el proceso del fichero no acabaría nunca y
// `node --test` se quedaría esperando: se cierra al terminar sus tests.
require('node:test').after(cerrar);

module.exports = { conBase, cerrar, URL_PRUEBAS };
