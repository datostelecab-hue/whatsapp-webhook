// ============================================================
// PORTAL — LA NÓMINA DEL MES PASADO, Y SOLO ESA (28/12/2026)
// ============================================================
// Camilo: «En la nómina del portal de conductores, que se pueda ver la del mes
// pasado, pero solo un mes anterior».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');

const nominas = require('../modules/Nominas/nominas.service');
const portal = require('../modules/Portal/portal.service');
const f = require('../modules/Portal/formato');

const VISTAS = path.join(__dirname, '..', 'modules', 'Portal', 'vistas');
const pintar = mes => ejs.renderFile(path.join(VISTAS, 'portalMes.ejs'),
  { f, mes, conductor: { nombre: 'Prueba', pila: 'Prueba' }, pagina: 'portalMes', telTrafico: '' }, { views: [VISTAS] });
const HOY = '2026-12-28';

async function conViajes(consulta, cid, uuid, tramos) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ($1, $2) ON CONFLICT DO NOTHING`, [`veh-${uuid}`, `${uuid.slice(-4)}PAS`]);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [uuid]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now())`, [cid, uuid]);
  for (const [a, b] of tramos) {
    await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ($1, $2, 'viaje', $3, $4)`, [`veh-${uuid}`, uuid, a, b]);
  }
}
const jota = (consulta, cid, dia, horas) => consulta(
  `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, aprobado_at) VALUES ($1, $2, $3, 'nota', 'trafico', now())`,
  [cid, dia, Math.round(horas * 3600)]);

test('el periodo pasado es el que acabó el último 25, también a cambio de año', () => {
  const p = nominas.periodoPasado;
  assert.deepEqual(p('2026-12-28'), { desde: '2026-11-26', hasta: '2026-12-25', pago: { mes: 12, ano: 2026 } });
  assert.deepEqual(p('2027-01-25'), { desde: '2026-11-26', hasta: '2026-12-25', pago: { mes: 12, ano: 2026 } });
  assert.deepEqual(p('2027-01-26'), { desde: '2026-12-26', hasta: '2027-01-25', pago: { mes: 1, ano: 2027 } });
});

test('el mes pasado, entero y con las cifras de la nómina; el que corre no cambia', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await conViajes(consulta, a.id, 'pas-a', [
    ['2026-11-25T10:00:00Z', '2026-11-25T17:00:00Z'],    // dos periodos atrás: no sale en ninguno
    ['2026-12-01T10:00:00Z', '2026-12-01T13:00:00Z'], ['2026-12-25T09:00:00Z', '2026-12-25T13:00:00Z'],   // 7 h, el último día incluido
    ['2026-12-27T10:00:00Z', '2026-12-27T11:00:00Z']]);  // el que corre
  await jota(consulta, a.id, '2026-12-10', 2);
  await jota(consulta, a.id, '2026-12-27', 5);

  const m = await portal.mes({ id: a.id }, HOY, { anterior: true });
  assert.deepEqual(m.periodo, { desde: '2026-11-26', hasta: '2026-12-25', hastaHoy: '2026-12-25', cobro: 'diciembre' });
  assert.equal(m.nomina.base.base, Math.round(9 * 8.16 * 100) / 100, '7 h de viaje y 2 de J');
  assert.deepEqual(m.justificadas.lista.map(j => j.dia), ['2026-12-10']);
  // La misma cifra que la nómina de todos de ese mes.
  const deTodos = (await nominas.nominaBase(12, 2026, { hoy: HOY })).filas.find(x => Number(x.conductorId) === Number(a.id));
  assert.deepEqual([m.nomina.base.base, m.nomina.total], [deTodos.base, deTodos.total]);

  const este = await portal.mes({ id: a.id }, HOY);
  assert.deepEqual([este.periodo.desde, este.periodo.hastaHoy, este.periodo.cobro, este.anterior], ['2026-12-26', HOY, 'enero', false]);
  assert.equal(este.nomina.base.base, Math.round(6 * 8.16 * 100) / 100);

  const html = await pintar(m);
  assert.match(html, /Tu nómina de diciembre/);
  assert.match(html, /Del 26\/11 al 25\/12, el periodo entero\. Es la nómina de diciembre\./);
  assert.match(html, /href="\/mes\/pasado" aria-current="page"/);
  assert.match(html, /<a href="\/mes">Este mes/);
  assert.doesNotMatch(html, /hasta hoy|a hoy|Te faltan |llevas|en curso/, 'todo en pasado');
  const htmlEste = await pintar(este);
  assert.match(htmlEste, /Tu nómina hasta hoy/);
  assert.match(htmlEste, /<a href="\/mes\/pasado">Mes pasado<span>26\/11 al 25\/12/);
  assert.equal((html + htmlEste).match(/href="\/mes[^"]*"/g).filter(x => !/"\/mes(\/pasado)?"/.test(x)).length, 0, 'ni un mes más atrás');
}));

test('con la nómina congelada, la que se guardó: lo que entre después no la mueve', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await conViajes(consulta, a.id, 'pas-c', [['2026-12-01T00:00:00Z', '2026-12-01T04:00:00Z']]);   // de noche: tiene plus
  const antes = await portal.mes({ id: a.id }, HOY, { anterior: true });
  assert.ok(antes.nomina.variables.nocturnidad > 0);
  await nominas.congelar(12, 2026, null);
  await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ('veh-pas-c', 'pas-c', 'viaje', '2026-12-02T00:00:00Z', '2026-12-02T04:00:00Z')`);
  const m = await portal.mes({ id: a.id }, HOY, { anterior: true });
  assert.equal(m.nomina.variables.nocturnidad, antes.nomina.variables.nocturnidad);
  assert.equal(m.nocturnas.euros, antes.nocturnas.euros);
  const deTodos = (await nominas.nominaBase(12, 2026, { hoy: HOY })).filas.find(x => Number(x.conductorId) === Number(a.id));
  assert.equal(m.nomina.total, deTodos.total, 'lo mismo que enseña Nóminas');
}));

test('quien entró después no tiene mes pasado; quien era de ETT lo ve como ETT', () => conBase(async ({ consulta, fabrica }) => {
  const nuevo = await fabrica.conductor({ alta: '2026-12-26' });
  const m = await portal.mes({ id: nuevo.id }, HOY, { anterior: true });
  assert.deepEqual([m.anterior, m.meses, m.periodo.desde], [false, null, '2026-12-26'], 'se queda en el que corre');
  assert.doesNotMatch(await pintar(m), /Mes pasado/);

  const paso = await fabrica.conductor({ alta: '2026-10-01', baja: '2026-12-25', tipo: 'ett' });
  await consulta(`INSERT INTO conductor_periodo_empleo (conductor_id, alta, tipo, jornada_horas, jornada_dias) VALUES ($1, '2026-12-26', 'propia', 40, 5)`, [paso.id]);
  const antes = await portal.mes({ id: paso.id }, HOY, { anterior: true });
  assert.deepEqual([antes.ett, antes.nomina, antes.objetivo], [true, null, null]);
  assert.equal((await portal.mes({ id: paso.id }, HOY)).ett, false);
}));
