// ============================================================
// EL SIMULADOR DE NÓMINA DEL PORTAL Y LA BAJA MÉDICA (11/12/2026)
// ============================================================
// Camilo: «Necesito que creemos un simulador de nómina (…) que ellos vean cuánto
// han generado hasta el momento (…) los días de baja médica cuentan como 8 horas,
// las J también sumarán, las horas de BOLT (ajustadas al 75%), PERO sin mostrar
// horas (…) solo euros». Eligió que dijera lo mismo que la nómina real, que la
// baja cuente los días que le tocaba trabajar, vacaciones y permisos como en la
// nómina, y en bruto.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');

const nominas = require('../modules/Nominas/nominas.service');
const repo = require('../modules/Nominas/nominas.repo');
const portal = require('../modules/Portal/portal.service');
const f = require('../modules/Portal/formato');

const VISTAS = path.join(__dirname, '..', 'modules', 'Portal', 'vistas');
const pintar = (vista, datos) => ejs.renderFile(path.join(VISTAS, `${vista}.ejs`),
  { f, conductor: { nombre: 'Prueba', pila: 'Prueba' }, pagina: vista, telTrafico: '', ...datos }, { views: [VISTAS] });

const CFG = { ...nominas.DEFAULTS };

/** Fijo de día de un coche que descansa los miércoles y los jueves. */
async function conPlaza(consulta, fabrica, cid, matricula) {
  const v = await fabrica.vehiculo({ matricula });
  const p = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  await consulta(`INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, '2026-01-01')`, [p.id, cid]);
  const vd = (await consulta(`INSERT INTO vehiculo_descanso (vehiculo_id, desde) VALUES ($1, '2026-01-01') RETURNING id`, [v.id])).rows[0];
  await consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, 3), ($1, 4)', [vd.id]);
}
const estado = (consulta, cid, e, desde, hasta) => consulta(
  `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, $2, $3, $4)`, [cid, e, desde, hasta]);

/** Su cuenta de BOLT con unos ratos de viaje: [desde, hasta] en UTC. */
async function conViajes(consulta, cid, uuid, ratos) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ($1, $2)`, [`veh-${uuid}`, `${uuid.slice(-4)}SIM`]);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [uuid]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now())`, [cid, uuid]);
  for (const [d, h] of ratos) {
    await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ($1, $2, 'viaje', $3, $4)`, [`veh-${uuid}`, uuid, d, h]);
  }
}

test('la baja médica suma 8 h a la base y a la diferencia contra el objetivo', () => {
  const v = { desde: '2026-11-26', cierre: '2026-12-25', hasta: '2026-12-10', diasPeriodo: 30 };
  const b = nominas._filaBase({ jornada: 40, alta: '2026-01-01', horas: 10, viajeH: 10, esperaH: 0, bajaMedica: ['2026-12-01', '2026-12-04'] }, CFG, v);
  assert.equal(b.horasBajaMedica, 16);
  assert.equal(b.horasBase, 26, '10 de BOLT + 2 días de baja × 8');
  assert.equal(b.base, Math.round(26 * 8.16 * 100) / 100);
  const fila = nominas._calcularFila({ conductorId: 1, nombre: 'X', alta: '2026-01-01', jornada: 40, horas: 10, viajeH: 10, esperaH: 0,
    bajaDias: ['2026-12-01', '2026-12-04'], utilPct: 100, neto: 0, propinas: 0, peajes: 0 }, 15, CFG, 12, 2026,
  { desde: '2026-11-26', hasta: '2026-12-10', indice: iso => Math.round((Date.parse(iso) - Date.parse('2026-11-26')) / 864e5) + 1 });
  assert.equal(fila.horasBaja, 16);
  assert.equal(fila.deltaHoras, Math.round((26 - 172) * 100) / 100, 'la baja entra en la diferencia, como las vacaciones');
});

test('la baja médica cuenta los días que le tocaba trabajar, desde el 26/11', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  const sinPlaza = await fabrica.conductor({ alta: '2026-01-01' });
  await conPlaza(consulta, fabrica, a.id, '1111SIM');
  // Del lunes 30/11 al domingo 06/12: el coche descansa el miércoles 2 y el jueves 3.
  await estado(consulta, a.id, 'baja_medica', '2026-11-30', '2026-12-06');
  // Una baja de antes del 26/11 (ya pagada): no suma.
  await estado(consulta, a.id, 'baja_medica', '2026-11-16', '2026-11-18');
  // Unas vacaciones después (la base no deja que se pisen con la baja): van aparte.
  await estado(consulta, a.id, 'vacaciones', '2026-12-08', '2026-12-08');
  await estado(consulta, sinPlaza.id, 'baja_medica', '2026-12-01', '2026-12-03');

  const r = await repo.ausenciasDelPeriodo('2026-11-10', '2026-12-10');
  assert.deepEqual(r.get(Number(a.id)).baja, ['2026-11-30', '2026-12-01', '2026-12-04', '2026-12-05', '2026-12-06']);
  assert.deepEqual(r.get(Number(a.id)).vacaciones, ['2026-12-08']);
  assert.deepEqual((r.get(Number(sinPlaza.id)) || { baja: [] }).baja, [], 'sin plaza en el cuadrante no le tocaba trabajar');
}));

test('el simulador: su nómina real hasta hoy, en euros; la ETT no lo tiene', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  const e = await fabrica.conductor({ alta: '2026-01-01', tipo: 'ett' });
  await conPlaza(consulta, fabrica, a.id, '2222SIM');
  // 3 h de viaje el 27/11 y 2 h el 08/12; baja el martes 01/12 (le tocaba) y el miércoles 02/12 (libra).
  await conViajes(consulta, a.id, 'sim-a', [['2026-11-27T10:00:00Z', '2026-11-27T13:00:00Z'], ['2026-12-08T09:00:00Z', '2026-12-08T11:00:00Z']]);
  await estado(consulta, a.id, 'baja_medica', '2026-12-01', '2026-12-02');
  // Una J aprobada de 1,5 h el 09/12.
  await consulta(`INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, aprobado_at) VALUES ($1, '2026-12-09', 5400, 'taller', 'trafico', now())`, [a.id]);

  const s = await nominas.simuladorDe(a.id, { hoy: '2026-12-10' });
  assert.deepEqual([s.periodo.desde, s.periodo.hasta, s.periodo.hastaHoy], ['2026-11-26', '2026-12-25', '2026-12-10']);
  // 5 h de BOLT + 1,5 h de J + 1 día de baja × 8 = 14,5 h × 8,16.
  assert.equal(s.base.base, Math.round(14.5 * 8.16 * 100) / 100);
  assert.equal(s.base.llegaAlTope, false);
  assert.deepEqual(s.variables, { horasExtra: 0, fas: 0, nocturnidad: 0, propinas: 0, peajes: 0 }, 'sin pasar del objetivo ni del umbral, nada de MBO');
  assert.equal(s.total, s.base.base);

  // Es la misma cuenta que la nómina base de todos.
  const todos = await nominas.nominaBase(12, 2026, { hoy: '2026-12-11' });
  assert.equal(todos.filas.find(x => Number(x.conductorId) === Number(a.id)).base, s.base.base);

  assert.equal(await nominas.simuladorDe(e.id, { hoy: '2026-12-10' }), null, 'a la ETT la paga la agencia');
}));

test('en «Tu mes» del portal: la tarjeta de la nómina en euros y sin horas, solo para la plantilla propia', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await conViajes(consulta, a.id, 'sim-p', [['2026-11-27T10:00:00Z', '2026-11-27T13:00:00Z']]);
  const mes = await portal.mes({ id: a.id }, '2026-12-10');
  assert.ok(mes.nomina, 'propia: tiene simulador');
  const html = await pintar('portalMes', { mes });
  const tarjeta = html.slice(html.indexOf('Tu nómina hasta hoy'), html.indexOf('t-fact'));
  assert.ok(tarjeta.includes('Por tus horas') && tarjeta.includes('Participación en la facturación') && tarjeta.includes('Total'));
  assert.ok(tarjeta.includes(f.euros(mes.nomina.total)));
  assert.ok(!/\d+\s?h\b|\d+:\d{2}\s?h/.test(tarjeta.replace(/<[^>]+>/g, ' ')), 'ninguna cifra en horas dentro de la tarjeta');

  const e = await fabrica.conductor({ alta: '2026-01-01', tipo: 'ett' });
  const mesE = await portal.mes({ id: e.id }, '2026-12-10');
  assert.equal(mesE.nomina, null);
  assert.ok(!(await pintar('portalMes', { mes: mesE })).includes('Tu nómina hasta hoy'));
}));
