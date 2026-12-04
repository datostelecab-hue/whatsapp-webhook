// ============================================================
// LA MATRÍCULA DE CADA COCHE DE BOLT, CON FECHAS (04/12/2026)
// ============================================================
// El 26/11/2026 BOLT le cambió la matrícula a dos coches y el padrón la pisaba:
// todo el pasado de esos coches pasó a leerse con la matrícula nueva, y el banco
// de KM le cargó a un conductor 1.013 km de un coche que en BOLT «no tenía a
// nadie». Ahora lo de antes queda en un archivo con la matrícula de antes
// (services/flotaViva/matriculas.js), y lo que cruza los km de Mapon por equipo
// cuenta cada coche una vez aunque tenga varios identificadores.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const matriculas = require('../services/flotaViva/matriculas');
const fv = require('../services/flotaViva/db');
const rutas = require('../services/flotaViva/rutas');
const banco = require('../modules/Operaciones/bancoKm.service');

const H = 3600000;
const hace = h => new Date(Date.now() - h * H).toISOString();

test('los cambios de un padrón: solo los de verdad, y el nombre del archivo', () => {
  assert.deepEqual(matriculas.cambiosDe(
    [{ uuid: 'a', matricula: '5646MDM' }, { uuid: 'b', matricula: '2903LZH' }, { uuid: 'c', matricula: '1111AAA' }],
    [{ uuid: 'a', matricula: '5631LBW' }, { uuid: 'b', matricula: '2903 lzh' }, { uuid: 'c', matricula: null },
      { uuid: 'd', matricula: '9999ZZZ' }, { uuid: 'a', matricula: '5631LBW' }]),
  [{ uuid: 'a', de: '5646MDM', a: '5631LBW' }], 'la misma escrita de otra forma, sin matrícula o un coche nuevo no son cambios');
  assert.equal(matriculas.idArchivo('a289', '2026-11-26T09:35:00+01:00'), 'a289@202611260835', 'el minuto del cambio, en UTC');
  const t = matriculas.textoTarjeta({ de: '5646 MDM', a: '5631LBW', cuando: '2026-11-26T08:35:00Z', tramos: 3 });
  assert.match(t.titulo, /era 5646MDM y ahora dice 5631LBW/);
  assert.match(t.descripcion, /26\/11\/2026.*09:35/);
  assert.match(t.descripcion, /3 tramos/);
});

test('con la base: lo de antes del cambio va a un archivo con la matrícula y el equipo de antes', () => conBase(async ({ consulta }) => {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit, visto_at) VALUES ('veh-x', '5646MDM', 885390, now())`);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ('cond-1', 'Uno')`);
  const tramo = (desdeH, hastaH) => consulta(
    `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, km_m) VALUES ('veh-x', 'cond-1', 'viaje', $1, $2, 0) RETURNING id`,
    [hace(desdeH), hastaH == null ? null : hace(hastaH)]).then(r => r.rows[0].id);
  const antes = await tramo(5, 4);
  const despues = await tramo(1, 0.5);
  const abierto = await tramo(3, null);
  const cuando = new Date(Date.now() - 2 * H);

  const c = await fv.transaccion(cli => matriculas.partir(cli, { uuid: 'veh-x', de: '5646MDM', a: '5631LBW', cuando }));
  assert.equal(c.archivo, matriculas.idArchivo('veh-x', cuando));
  assert.equal(c.tramos, 1);
  const a = (await consulta(`SELECT matricula, mapon_unit::int AS unit, archivo_de FROM fv_vehiculo WHERE uuid = $1`, [c.archivo])).rows[0];
  assert.deepEqual(a, { matricula: '5646MDM', unit: 885390, archivo_de: 'veh-x' });
  const donde = async id => (await consulta(`SELECT vehiculo_uuid FROM fv_tramo WHERE id = $1`, [id])).rows[0].vehiculo_uuid;
  assert.equal(await donde(antes), c.archivo, 'el de antes, al archivo');
  assert.equal(await donde(despues), 'veh-x', 'el de después se queda');
  assert.equal(await donde(abierto), 'veh-x', 'el abierto no se parte');
  const k = (await consulta(`SELECT de_matricula, a_matricula, origen, tramos FROM fv_vehiculo_cambio WHERE id = $1`, [c.id])).rows[0];
  assert.deepEqual(k, { de_matricula: '5646MDM', a_matricula: '5631LBW', origen: 'padron', tramos: 1 });

  // Lo que reconstruye el backfill entra con el identificador: vuelve a su archivo.
  const rehecho = await tramo(6, 5.5);
  assert.equal(await matriculas.reaplicar(), 1);
  assert.equal(await donde(rehecho), c.archivo);
  assert.equal(await fv.transaccion(cli => matriculas.partir(cli, { uuid: c.archivo, de: 'x', a: 'y' })), null, 'un archivo no se parte');
}));

test('con la base: km por coche cuenta cada equipo una vez aunque el coche tenga varios identificadores', () => conBase(async ({ consulta }) => {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit, visto_at) VALUES
      ('v-1', '7777GGG', 777001, now()), ('v-2', '7777GGG', 777001, now() - interval '1 day'),
      ('v-1@202611260835', '7777GGG', 777001, now() - interval '9 days')`);
  await consulta(`UPDATE fv_vehiculo SET archivo_de = 'v-1', archivo_hasta = now() - interval '9 days' WHERE uuid = 'v-1@202611260835'`);
  await consulta(`INSERT INTO fv_ruta (unit_id, route_id, inicio, fin, metros) VALUES
      (777001, 'r1', '2026-11-27 10:00+01', '2026-11-27 11:00+01', 30000),
      (777001, 'r2', '2026-11-27 12:00+01', '2026-11-27 13:00+01', 20000)`);
  const m = await rutas.kmPorCoche('2026-11-27');
  assert.deepEqual(m.get('7777GGG'), { km: 50, viajes: 2 }, 'antes salían 150 km y 6 viajes: uno por fila');
}));

test('el desglose del banco mira todos los identificadores de la matrícula', () => {
  const T0 = Date.parse('2026-11-27T17:00:00+01:00');
  const crudo = {
    vehiculos: [{ uuid: 'nuevo', matricula: '5646MDM', unit: '1' }, { uuid: 'nuevo@202611260835', matricula: '5646MDM', unit: '1' }],
    tramos: [
      // La primera hora, de viaje con un identificador; la segunda, en descanso con el otro.
      { id: 1, vehiculo: 'nuevo', cuenta: 'A', situacion: 'viaje', desde: T0, hasta: T0 + H },
      { id: 2, vehiculo: 'nuevo@202611260835', cuenta: 'A', situacion: 'descanso', desde: T0 + H, hasta: T0 + 2 * H },
    ],
    odometro: [],
    rutas: [{ unit: '1', inicio: T0, fin: T0 + 2 * H, metros: 60000 }],
    fichajes: [{ id: 9, unit: '1', matricula: '5646MDM', dueno: 'c1', inicio: T0 - H, fin: T0 + 3 * H, estado: 'cerrado' }],
    cuentas: [{ cuenta: 'A', conductorId: 1, nombre: 'Uno' }],
    fantasmas: [],
  };
  const [causas] = banco._repartir([{ dia: '2026-11-27', persona: 'c1', matricula: '5646MDM', km: 30, turno: 'Noche' }], crudo, T0 + 5 * H);
  assert.deepEqual(causas.map(x => [x.causa, x.km]), [['descanso', 30]],
    'la hora de viaje no es de fuera aunque vaya en otro identificador, y la de descanso es suya');
});

test('el banco rehace las semanas desde el 23/11 solo cuando la corrección de las matrículas está hecha', () => {
  assert.equal(banco._versionDe('2026-11-27', false), 3);
  assert.equal(banco._versionDe('2026-11-27', true), 4);
  assert.equal(banco._versionDe('2026-11-20', true), 3, 'las de antes se hicieron con la matrícula buena');
});
