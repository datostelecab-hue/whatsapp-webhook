// ============================================================
// QUIÉN LLEVABA EL COCHE EN UN INSTANTE (velocidad.repo.quienConducia)
// ============================================================
// 02/12/2026: la consulta pasa a ir coche a coche (LATERAL) por el índice
// (vehiculo_uuid, desde); antes recorría hacia atrás los tramos de toda la flota.
// Lo que contesta no cambia: el último tramo de ESE coche que empezó antes del
// instante y, si varios empiezan en el mismo segundo, el que llega más lejos.
// Los excesos de velocidad, la propuesta de Multas y «¿Quién tenía el coche?»
// dependen de esto.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const repo = require('../modules/Operaciones/velocidad.repo');

const MIN = 60000;
const en = (iso, min = 0) => new Date(Date.parse(iso) + min * MIN).toISOString();

async function coche(consulta, uuid, matricula) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, visto_at) VALUES ($1, $2, now())`, [uuid, matricula]);
}
async function conductores(consulta, ...uuids) {
  for (const u of uuids) await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [u]);
}
const tramo = (consulta, veh, cond, situacion, desde, hasta) => consulta(
  `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, km_m)
   VALUES ($1, $2, $3, $4, $5, 0) RETURNING id`, [veh, cond, situacion, desde, hasta]).then(r => r.rows[0].id);

test('ocho tramos en el mismo segundo: gana el que llega más lejos, aunque sea el último que entró', () => conBase(async ({ consulta }) => {
  await coche(consulta, 'veh-qc-8', '1234 QCA');
  await coche(consulta, 'veh-qc-otro', '9999QCZ');
  await conductores(consulta, 'cond-qc-a', 'cond-qc-z');
  const T0 = '2026-09-19T00:41:29Z';
  // Como el 19/09/2026 en producción: siete de 0 segundos y el largo (2 h 07 min)
  // el ÚLTIMO, todos en el mismo instante y de la misma persona. Con un LIMIT 5
  // solo por «desde» dentro del LATERAL, el índice daba los cinco primeros que
  // entraron y el largo se quedaba fuera.
  for (let i = 0; i < 7; i++) await tramo(consulta, 'veh-qc-8', 'cond-qc-a', i % 2 ? 'descanso' : 'espera', T0, T0);
  await tramo(consulta, 'veh-qc-8', 'cond-qc-a', 'descanso', T0, en(T0, 127));
  // Otro coche con alguien dentro a esa hora: no se mezcla.
  await tramo(consulta, 'veh-qc-otro', 'cond-qc-z', 'viaje', en(T0, 30), en(T0, 90));

  const m = await repo.quienConducia('1234-qca', en(T0, 60));
  assert.equal(m.driverUuid, 'cond-qc-a');
  assert.equal(m.dentro, true, 'el instante cae dentro del de 2 h, no después de uno de 0 s');
  assert.equal(m.antiguedadSeg, 0);
  assert.equal(m.desconectado, false);
  assert.equal(m.situacion, 'descanso');
}));

test('coche parado días: el último tramo que tuvo, con su antigüedad; y el desconectado cuenta desde que empezó', () => conBase(async ({ consulta }) => {
  await coche(consulta, 'veh-qc-parado', '5678QCB');
  await coche(consulta, 'veh-qc-ruido', '1111QCR');
  await conductores(consulta, 'cond-qc-b', 'cond-qc-r');
  const T = '2026-09-01T08:00:00Z';
  await tramo(consulta, 'veh-qc-parado', 'cond-qc-b', 'viaje', T, en(T, 60));
  await tramo(consulta, 'veh-qc-parado', 'cond-qc-b', 'desconectado', en(T, 60), en(T, 180));
  // Mucho movimiento de OTRO coche después: la consulta vieja lo recorría entero.
  for (let i = 0; i < 40; i++) await tramo(consulta, 'veh-qc-ruido', 'cond-qc-r', 'viaje', en(T, 240 + i * 60), en(T, 270 + i * 60));

  // Dos días después: fuera de todo tramo, desde que acabó el último.
  const lejos = await repo.quienConducia('5678QCB', en(T, 180 + 48 * 60));
  assert.equal(lejos.driverUuid, 'cond-qc-b');
  assert.equal(lejos.dentro, false);
  assert.equal(lejos.desconectado, false);
  assert.equal(lejos.antiguedadSeg, 48 * 3600);

  // Dentro del tramo desconectado: desde que se desconectó.
  const desc = await repo.quienConducia('5678QCB', en(T, 150));
  assert.equal(desc.driverUuid, 'cond-qc-b');
  assert.equal(desc.dentro, false);
  assert.equal(desc.desconectado, true);
  assert.equal(desc.antiguedadSeg, 90 * 60);

  // Dentro del viaje: certeza.
  const viaje = await repo.quienConducia('5678QCB', en(T, 30));
  assert.deepEqual([viaje.dentro, viaje.antiguedadSeg, viaje.situacion], [true, 0, 'viaje']);
}));

test('antes del primer tramo, o una matrícula que BOLT no conoce: nadie', () => conBase(async ({ consulta }) => {
  await coche(consulta, 'veh-qc-nuevo', '2468QCN');
  await conductores(consulta, 'cond-qc-n');
  await tramo(consulta, 'veh-qc-nuevo', 'cond-qc-n', 'viaje', '2026-10-01T10:00:00Z', '2026-10-01T11:00:00Z');
  assert.equal(await repo.quienConducia('2468QCN', '2026-10-01T09:59:59Z'), null);
  assert.equal(await repo.quienConducia('0000XXX', '2026-10-01T10:30:00Z'), null);
  assert.equal(await repo.quienConducia('', '2026-10-01T10:30:00Z'), null);
}));
