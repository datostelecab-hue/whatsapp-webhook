// ============================================================
// PORTAL — TU MES (DEL 26 AL 25) Y TUS VACACIONES (02/12/2026)
// ============================================================
// Camilo: «editar la fecha de facturación, que no sea del 1 al 30, sino del 26
// al 25. De ahora en adelante, las variables se van a pagar a mes en curso (…)
// cuánto llevan en su facturación del 26 al 25 y además las propinas y peajes.
// También su plus de nocturnidad. Las horas justificadas con su respectiva
// revisión. Las vacaciones con el simulador de vacaciones y el número de días
// que llevan generadas desde su fecha de alta».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');

const nominas = require('../modules/Nominas/nominas.service');
const portal = require('../modules/Portal/portal.service');
const repo = require('../modules/Portal/portal.repo');
const f = require('../modules/Portal/formato');

const VISTAS = path.join(__dirname, '..', 'modules', 'Portal', 'vistas');
const pintar = (vista, datos) => ejs.renderFile(path.join(VISTAS, `${vista}.ejs`),
  { f, conductor: { nombre: 'Prueba', pila: 'Prueba' }, pagina: vista, telTrafico: '', ...datos }, { views: [VISTAS] });

test('el periodo de las variables: del 26 al 25, y se cobra en la nómina del mes en que acaba', () => {
  const p = nominas.periodoDeVariables;
  assert.deepEqual(p('2026-12-02'), { desde: '2026-11-26', hasta: '2026-12-25', pago: { mes: 12, ano: 2026 } });
  assert.deepEqual(p('2026-12-25'), { desde: '2026-11-26', hasta: '2026-12-25', pago: { mes: 12, ano: 2026 } });
  assert.deepEqual(p('2026-12-26'), { desde: '2026-12-26', hasta: '2027-01-25', pago: { mes: 1, ano: 2027 } });
  assert.deepEqual(p('2027-01-10'), { desde: '2026-12-26', hasta: '2027-01-25', pago: { mes: 1, ano: 2027 } });
});

/** Su cuenta de BOLT con un rato de viaje y uno de espera la noche del 27/11 (hora de Madrid, UTC+1). */
async function conTramos(consulta, cid, uuid) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [`veh-${uuid}`, `${uuid.slice(-4)}MES`]);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [uuid]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now())`, [cid, uuid]);
  // 21:00–23:00 de viaje (una hora nocturna) y 23:00–03:00 de espera (todo nocturno):
  // utilización 2/6 = 33 %, por debajo del 75 %.
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES
    ($1, $2, 'viaje',  '2026-11-27T20:00:00Z', '2026-11-27T22:00:00Z'),
    ($1, $2, 'espera', '2026-11-27T22:00:00Z', '2026-11-28T02:00:00Z')`, [`veh-${uuid}`, uuid]);
}

async function jota(consulta, cid, dia, horas, { aprobada = false, rechazada = false, motivo = null, tipo = 'trafico' } = {}) {
  await consulta(
    `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, aprobado_at, anulado_at, anulado_motivo)
     VALUES ($1, $2, $3, 'nota interna de la oficina', $4, $5, $6, $7)`,
    [cid, dia, Math.round(horas * 3600), tipo, aprobada ? '2026-12-01T10:00:00Z' : null, rechazada ? '2026-12-01T11:00:00Z' : null, motivo]);
}

test('la fila de una persona es la misma que en la nómina de todos, con la nocturnidad recortada al 75 %', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  const b = await fabrica.conductor({ alta: '2026-01-01' });
  await conTramos(consulta, a.id, 'cuenta-mes-a');
  await conTramos(consulta, b.id, 'cuenta-mes-b');
  await jota(consulta, a.id, '2026-11-28', 2, { aprobada: true });
  const ventana = { desde: '2026-11-26', hasta: '2026-12-02' };
  const todos = await nominas.calcular(12, 2026, { ventana });
  const uno = await nominas.calcular(12, 2026, { ventana, conductorId: a.id });
  const deTodos = todos.filas.find(x => Number(x.conductorId) === Number(a.id));
  assert.equal(uno.filas.length, 1, 'solo ella');
  assert.deepEqual(uno.filas[0], deTodos);
  // 5 h nocturnas (1 de viaje y 4 de espera); se quitan 6 − 2/exigida de espera (con 0,75: 3,33 h),
  // todas nocturnas. La exigida, la que tenga guardada la base.
  const quitadas = 6 - 2 / uno.config.utilExigida;
  assert.equal(uno.filas[0].nocturnasHorasQuitadas, Math.round(quitadas * 100) / 100);
  assert.equal(uno.filas[0].nocturnasHoras, Math.round((5 - quitadas) * 100) / 100);
  assert.equal(uno.filas[0].horasJustificadas, 2);

  const v = await nominas.variablesDe(a.id, { hoy: '2026-12-02' });
  assert.deepEqual(v.periodo, { desde: '2026-11-26', hasta: '2026-12-25', pago: { mes: 12, ano: 2026 }, hastaHoy: '2026-12-02' });
  assert.equal(v.fila.nocturnas, deTodos.nocturnas);
}));

test('sus J, una por día, con su revisión; la de un día con marca no cuenta', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await jota(consulta, a.id, '2026-11-27', 2, { aprobada: true });
  await jota(consulta, a.id, '2026-11-28', 3);
  await jota(consulta, a.id, '2026-11-29', 4, { rechazada: true, motivo: 'Sin justificante' });
  await jota(consulta, a.id, '2026-11-29', 5);                                    // rehecha: vuelve a revisión
  await jota(consulta, a.id, '2026-11-30', 1, { rechazada: true, motivo: 'No consta en el cuadrante', tipo: 'bolt' });
  await jota(consulta, a.id, '2026-12-01', 8, { aprobada: true, tipo: 'rrhh' });
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, 'baja_medica', '2026-12-01', '2026-12-01')`, [a.id]);
  await jota(consulta, a.id, '2026-11-20', 6, { aprobada: true });               // fuera del periodo

  const js = await repo.justificantesDe(a.id, '2026-11-26', '2026-12-02');
  assert.deepEqual(js.map(j => [j.dia, j.estado, j.horas]), [
    ['2026-11-27', 'aprobada', 2], ['2026-11-28', 'pendiente', 3], ['2026-11-29', 'pendiente', 5],
    ['2026-11-30', 'rechazada', 1], ['2026-12-01', 'aprobada', 8]]);
  assert.equal(js[3].motivo, 'No consta en el cuadrante');
  assert.equal(js[4].marca, 'Baja médica');
  assert.ok(js.every(j => !('observacion' in j)), 'la nota de la oficina no sale');

  const m = await portal.mes({ id: a.id }, '2026-12-02');
  assert.equal(m.justificadas.horasQueCuentan, 2, 'cuenta la aprobada; la del día de baja, no');
  assert.deepEqual([m.justificadas.aprobadas, m.justificadas.pendientes, m.justificadas.rechazadas], [1, 2, 1]);
  assert.equal(m.justificadas.lista[0].dia, '2026-12-01', 'lo más nuevo arriba');
  assert.equal(m.justificadas.lista[0].area, 'RR. HH.');

  const html = await pintar('portalMes', { mes: m });
  assert.match(html, /Del 26\/11 al 25\/12/);
  assert.match(html, /se cobra en la nómina de diciembre/);
  assert.match(html, /No cuenta: ese día tenías baja médica\./);
  assert.match(html, /En revisión/);
  assert.match(html, /Motivo: No consta en el cuadrante/);
  assert.doesNotMatch(html, /nota interna/);
}));

test('la portada: la tarjeta de tu mes lleva a /mes; la ETT ve la nocturnidad en horas y sin barra', async () => {
  const base = { hoy: '2026-12-02', hasta: '2026-12-09', proximo: null, hayPlan: false, evento: null, ultima: null, anterior: null, efectivo: null, coche: null };
  const mes = { ett: false, objetivo: 4750, neto: 1200, propinas: 10, peajes: 5,
    periodo: { desde: '2026-11-26', hasta: '2026-12-25', hastaHoy: '2026-12-02', cobro: 'diciembre' },
    nocturnas: { horas: 12.5, quitadas: 0, euros: 12.38, exigida: 75 },
    justificadas: { lista: [{ dia: '2026-11-28', estado: 'pendiente', horas: 3 }], horasQueCuentan: 0, aprobadas: 0, pendientes: 1, rechazadas: 0 } };
  const propia = await pintar('portalInicio', { ...base, mes });
  assert.match(propia, /href="\/mes"/);
  assert.match(propia, /Tu facturación del 26\/11 al 25\/12/);
  assert.match(propia, /role="progressbar"/);
  assert.match(propia, /12,38 €/);
  assert.match(propia, /1 en revisión/);
  assert.match(propia, /Va a mes en curso: se cobra en la nómina de diciembre\./);
  assert.doesNotMatch(propia, /mes vencido/);
  const ett = await pintar('portalInicio', { ...base, mes: { ...mes, ett: true, objetivo: null, nocturnas: { ...mes.nocturnas, euros: null } } });
  assert.match(ett, /Tus propinas y peajes del 26\/11 al 25\/12/);
  assert.doesNotMatch(ett, /role="progressbar"/);
  assert.match(ett, /12,5 h/);
});

test('sus vacaciones: lo generado desde su alta, el simulador con sus dos días, y a la ETT nada', () => conBase(async ({ fabrica }) => {
  const c = await fabrica.conductor({ alta: '2026-11-01' });
  let v = await portal.vacacionesPagina({ id: c.id }, {}, '2026-12-02');
  assert.equal(v.saldo.inicio, '2026-11-01');
  assert.equal(v.saldo.desdeElAlta, true);
  assert.ok(Number.isFinite(v.saldo.generadas));
  assert.equal(v.simulador.resultado, null);

  v = await portal.vacacionesPagina({ id: c.id }, { desde: '2026-11-10', hasta: '2026-11-20', libra: ['6', '7'] }, '2026-12-02');
  assert.equal(v.simulador.error, 'Elige días desde hoy.');
  v = await portal.vacacionesPagina({ id: c.id }, { desde: '2026-12-14', hasta: '2026-12-20' }, '2026-12-02');
  assert.equal(v.simulador.error, 'Marca los días que libras durante las vacaciones: de 2 a 6.');
  v = await portal.vacacionesPagina({ id: c.id }, { desde: '2026-12-14', hasta: '2026-12-20', libra: ['6', '7'] }, '2026-12-02');
  const r = v.simulador.resultado;
  assert.deepEqual([r.naturales, r.libranzas, r.nuevos], [7, 2, 5], 'del lunes al domingo, librando sábado y domingo: gasta 5');
  assert.equal(r.diasQueLibra, 'sábado y domingo');
  assert.deepEqual(v.simulador.marcados, [6, 7]);
  const html = await pintar('portalVacaciones', { vac: v });
  assert.match(html, /Desde tu alta, el 01\/11\/2026/);
  assert.match(html, /Gastarías/);
  assert.match(html, /cal-dia cal-libra/);

  const ett = await fabrica.conductor({ alta: '2026-11-01', tipo: 'ett' });
  v = await portal.vacacionesPagina({ id: ett.id }, {}, '2026-12-02');
  assert.equal(v.saldo, null);
  assert.equal(v.ett, true);
  assert.match(await pintar('portalVacaciones', { vac: v }), /te las da la agencia/);
}));
