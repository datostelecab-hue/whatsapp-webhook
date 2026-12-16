// ============================================================
// LAS SEDES: la puerta (services/sedes.js) y las vistas comunes (db/331)
// ============================================================
// Los cimientos del plan «Barcelona con los módulos de Madrid» (16/12/2026): las
// vistas juntan lo de Madrid y lo de Barcelona con su sede, sin que lo de una se
// cuele en la otra; y la condición «el coche es de esta sede» es, para Madrid,
// exactamente la de siempre.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const sedes = require('../services/sedes');
const nucleo = require('../services/nucleo');

const EMPRESA_BCN = 329430;

test('la puerta: sedes conocidas, sus nombres y sus rutas; lo demás no pasa', () => {
  assert.equal(sedes.validar('Barcelona'), 'barcelona');
  assert.throws(() => sedes.validar("madrid' OR 1=1 --"), /Sede desconocida/);
  assert.throws(() => sedes.validar(''), /Sede desconocida/);
  assert.equal(sedes.nombre('barcelona'), 'Barcelona');
  assert.equal(sedes.ruta('madrid', '/inspecciones'), '/inspecciones');
  assert.equal(sedes.ruta('barcelona', '/inspecciones'), '/barcelona/inspecciones');
  assert.equal(sedes.rutaDeMadrid('/barcelona/inspecciones/api/lista'), '/inspecciones/api/lista');
  assert.equal(sedes.rutaDeMadrid('/barcelona/planificador'), null, 'un módulo que no está en las dos sedes');
  assert.equal(sedes.rutaDeMadrid('/inspecciones'), null, 'una ruta de Madrid ya es de Madrid');
  assert.equal(sedes.cocheDeLaSede('a.matricula'), nucleo.deLaFlotaVigilada('a.matricula'), 'Madrid: la de siempre');
  assert.throws(() => sedes.cocheDeLaSede('a.matricula', 'valencia'), /Sede desconocida/);
});

test('el coche de la sede: Barcelona solo los suyos; Madrid, como siempre, también lo que no casa con ningún coche', () => conBase(async ({ consulta, fabrica }) => {
  await fabrica.vehiculo({ matricula: '1111MAD', sede: 'madrid' });
  await fabrica.vehiculo({ matricula: '2222BCN', estado: 'B', sede: 'barcelona' });
  const de = async sede => (await consulta(
    `SELECT m FROM unnest(ARRAY['1111MAD', '2222BCN', '9999XXX']) AS m WHERE ${sedes.cocheDeLaSede('m', sede)} ORDER BY m`)).rows.map(x => x.m);
  assert.deepEqual(await de('madrid'), ['1111MAD', '9999XXX']);
  assert.deepEqual(await de('barcelona'), ['2222BCN']);
}));

test('v_empleo: los contratos de las dos sedes, cada uno con la suya', () => conBase(async ({ consulta, fabrica }) => {
  const m = await fabrica.conductor({ alta: '2026-01-01' });
  const b = Number((await consulta(`INSERT INTO conductor (nombre, sede) VALUES ('Sede Barcelona', 'barcelona') RETURNING id`)).rows[0].id);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, ett_nombre, alta, origen) VALUES ('barcelona', $1, 'ett', 'GiGroup', '2026-11-01', 'manual')`, [b]);
  const r = (await consulta(
    `SELECT conductor_id::int AS id, sede, tipo, to_char(alta, 'YYYY-MM-DD') AS alta FROM v_empleo WHERE conductor_id = ANY($1::bigint[]) ORDER BY sede`,
    [[m.id, b]])).rows;
  assert.deepEqual(r, [
    { id: b, sede: 'barcelona', tipo: 'ett', alta: '2026-11-01' },
    { id: Number(m.id), sede: 'madrid', tipo: 'propia', alta: '2026-01-01' },
  ]);
}));

test('v_cuenta_persona: la cuenta de Madrid con su ficha de conductor_externo; la de Barcelona, con la de sede_conductor_bolt', () => conBase(async ({ consulta, fabrica }) => {
  const m = await fabrica.conductor({ alta: '2026-01-01' });
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, conductor_id, enlazado_at)
                  VALUES ('bolt', 'uuid-sede-madrid', 'Cuenta Madrid', 'active', $1, now())`, [m.id]);
  const b = Number((await consulta(`INSERT INTO conductor (nombre, sede) VALUES ('Cuenta Barcelona', 'barcelona') RETURNING id`)).rows[0].id);
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, bolt_company_id)
                  VALUES ('bolt', 'uuid-sede-bcn', 'Cuenta Barcelona', 'active', $1)`, [EMPRESA_BCN]);
  await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id) VALUES ('uuid-sede-bcn', 'barcelona', $1)`, [b]);
  const r = (await consulta(
    `SELECT driver_uuid, sede, conductor_id::int AS id FROM v_cuenta_persona WHERE driver_uuid LIKE 'uuid-sede-%' ORDER BY sede`)).rows;
  assert.deepEqual(r, [
    { driver_uuid: 'uuid-sede-bcn', sede: 'barcelona', id: b },
    { driver_uuid: 'uuid-sede-madrid', sede: 'madrid', id: Number(m.id) },
  ]);
}));

test('v_state_log y v_pedido: lo de cada sede, con la suya', () => conBase(async ({ consulta }) => {
  await consulta(`INSERT INTO bolt_state_log (driver_uuid, estado, ocurrido_at) VALUES ('uuid-log-mad', 'waiting_orders', '2026-12-16 08:00+01')`);
  await consulta(`INSERT INTO sede_bolt_state_log (sede, company_id, driver_uuid, estado, ocurrido_at)
                  VALUES ('barcelona', $1, 'uuid-log-bcn', 'waiting_orders', '2026-12-16 08:00+01')`, [EMPRESA_BCN]);
  const logs = (await consulta(`SELECT sede, driver_uuid FROM v_state_log WHERE driver_uuid LIKE 'uuid-log-%' ORDER BY sede`)).rows;
  assert.deepEqual(logs, [{ sede: 'barcelona', driver_uuid: 'uuid-log-bcn' }, { sede: 'madrid', driver_uuid: 'uuid-log-mad' }]);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM v_state_log WHERE sede = 'barcelona' AND driver_uuid = 'uuid-log-mad'`)).rows[0].n, 0);

  await consulta(`INSERT INTO sede_bolt_order (sede, company_id, order_ref, driver_uuid, matricula, estado, creado_ts, neto)
                  VALUES ('barcelona', $1, 'ref-bcn', 'uuid-log-bcn', '2222 bcn', 'finished', '2026-12-16 09:00+01', 12.5)`, [EMPRESA_BCN]);
  const p = (await consulta(`SELECT sede, matricula_norm, neto::float AS neto FROM v_pedido WHERE order_ref = 'ref-bcn'`)).rows;
  assert.deepEqual(p, [{ sede: 'barcelona', matricula_norm: '2222BCN', neto: 12.5 }]);
}));
