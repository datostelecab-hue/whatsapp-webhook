// ============================================================
// LAS VARIABLES, A MES EN CURSO DESDE LA NÓMINA DE NOVIEMBRE (02/12/2026)
// ============================================================
// Camilo: «Sí, pasa /nominas y A3 al 26–25 desde diciembre. Vamos a pagar así
// desde el 26 de noviembre», y «Noviembre se pagó del 26/10 al 25/11». La
// nómina de noviembre de 2026 paga las variables del 26/10 al 25/11, la de
// diciembre del 26/11 al 25/12, y la de octubre sigue a mes vencido
// (septiembre). El parte de la ETT sigue por mes trabajado, y el finiquito de
// quien se va desde el 26/10 paga el periodo en que cae su baja.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const ExcelJS = require('exceljs');

const nominas = require('../modules/Nominas/nominas.service');
const excel = require('../modules/Nominas/nominas.excel');

/** Su cuenta de BOLT con unos ratos de viaje: [desde, hasta] en UTC. */
async function conViajes(consulta, cid, uuid, ratos) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ($1, $2)`, [`veh-${uuid}`, `${uuid.slice(-4)}NOM`]);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [uuid]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now())`, [cid, uuid]);
  for (const [d, h] of ratos) {
    await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ($1, $2, 'viaje', $3, $4)`, [`veh-${uuid}`, uuid, d, h]);
  }
}
// 2 h el 10/11, 3 h el 27/11, 1 h el 05/12 y 4 h el 20/12.
const RATOS = [
  ['2026-11-10T10:00:00Z', '2026-11-10T12:00:00Z'], ['2026-11-27T10:00:00Z', '2026-11-27T13:00:00Z'],
  ['2026-12-05T09:00:00Z', '2026-12-05T10:00:00Z'], ['2026-12-20T09:00:00Z', '2026-12-20T13:00:00Z']];
const suya = (r, id) => [...(r.filas || []), ...(r.filasETT || [])].find(f => Number(f.conductorId) === Number(id));

test('el periodo de cada nómina de pago: hasta octubre a mes vencido, desde noviembre del 26 al 25', () => {
  assert.equal(nominas.ventanaDePago(10, 2026), null);
  assert.deepEqual(nominas.ventanaDePago(11, 2026), { desde: '2026-10-26', hasta: '2026-11-25' });
  assert.deepEqual(nominas.ventanaDePago(12, 2026), { desde: '2026-11-26', hasta: '2026-12-25' });
  assert.deepEqual(nominas.ventanaDePago(1, 2027), { desde: '2026-12-26', hasta: '2027-01-25' });
  assert.equal(nominas.INICIO_MES_EN_CURSO, '2026-10-26');
});

test('la nómina de diciembre paga del 26/11 al 25/12, la de noviembre del 26/10 al 25/11, la de octubre septiembre; el parte de la ETT, el mes trabajado', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  const e = await fabrica.conductor({ alta: '2026-01-01', tipo: 'ett' });
  await conViajes(consulta, a.id, 'nom-a', RATOS);
  await conViajes(consulta, e.id, 'nom-e', RATOS);

  const dic = await nominas.calcular(12, 2026);
  assert.deepEqual([dic.desde, dic.hasta, dic.aMesEnCurso, dic.periodoTexto], ['2026-11-26', '2026-12-25', true, 'del 26/11/2026 al 25/12/2026']);
  assert.equal(suya(dic, a.id).horas, 8, 'el 27/11, el 05/12 y el 20/12; el 10/11 no');

  const nov = await nominas.calcular(11, 2026);
  assert.deepEqual([nov.desde, nov.hasta, nov.aMesEnCurso, nov.periodoTexto], ['2026-10-26', '2026-11-25', true, 'del 26/10/2026 al 25/11/2026']);
  assert.equal(suya(nov, a.id).horas, 2, 'el 10/11, como se pagó');
  const oct = await nominas.calcular(10, 2026);
  assert.deepEqual([oct.desde, oct.hasta, oct.aMesEnCurso, oct.periodoTexto], ['2026-09-01', '2026-09-30', false, 'de septiembre de 2026']);

  const ett = await nominas.paraETT(11, 2026);
  assert.deepEqual([ett.desde, ett.hasta], ['2026-11-01', '2026-11-30'], 'el parte, del 1 al 30 de noviembre');
  assert.equal(ett.filas.find(f => Number(f.conductorId) === Number(e.id)).horas, 5, 'el 10/11 y el 27/11');

  // Congelada, dice lo mismo.
  await nominas.congelar(12, 2026, null);
  const { fuente, resultado } = await nominas.cargar(12, 2026);
  assert.equal(fuente, 'congelada');
  assert.deepEqual([resultado.desde, resultado.hasta, resultado.aMesEnCurso, resultado.periodoTexto],
    ['2026-11-26', '2026-12-25', true, 'del 26/11/2026 al 25/12/2026']);

  // Y el Excel lo dice en su cabecera, con «Desde día» como fecha.
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await excel.generarExcelNomina(resultado)));
  const textos = [];
  wb.worksheets[0].eachRow(r => r.eachCell(c => textos.push(String(c.value))));
  assert.ok(textos.some(t => /a mes en curso: del 26\/11\/2026 al 25\/12\/2026/.test(t)));
  assert.ok(textos.includes('26/11'), '«Desde día» del que ya estaba de alta: el 26/11');
}));

test('el finiquito de quien se va desde el 26/10: el periodo de su baja, del 26 a su baja; antes, los dos meses', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-12-10' });
  await conViajes(consulta, a.id, 'fin-a', RATOS.slice(0, 3));
  const f = await nominas.finiquito(a.id);
  assert.equal(f.meses.length, 1);
  const m = f.meses[0];
  assert.equal(m.etiqueta, 'Nómina de diciembre 2026 (del 26/11 al 25/12)');
  assert.deepEqual([m.esMesDeLaBaja, m.diasDelMes, m.diasDeAlta, m.dias.length], [true, 30, 15, 30]);
  assert.equal(m.dias[0].fecha, '2026-11-26');
  assert.equal(m.fila.horas, 4, 'el 27/11 y el 05/12; el 10/11 ya se pagó');
  assert.equal(Math.round(m.dias.reduce((s, d) => s + d.horas, 0) * 100) / 100, m.fila.horas, 'el día a día cuadra con su fila');
  assert.equal(m.dias.find(d => d.fecha === '2026-11-27').horas, 3);
  // El Excel del finiquito sale (la pestaña no puede llevar barras).
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(Buffer.from(await excel.generarExcelFiniquito(f)));
  assert.ok(wb.worksheets.some(w => w.name === 'Día a día · Nómina dic 2026'));

  const b = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-11-20' });
  await conViajes(consulta, b.id, 'fin-b', RATOS.slice(0, 1));
  const g = await nominas.finiquito(b.id);
  assert.deepEqual(g.meses.map(x => [x.etiqueta, x.diasDeAlta, x.fila.horas]), [['Nómina de noviembre 2026 (del 26/10 al 25/11)', 26, 2]]);

  const c = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-10-20' });
  await conViajes(consulta, c.id, 'fin-c', [['2026-10-10T10:00:00Z', '2026-10-10T12:30:00Z']]);
  const h = await nominas.finiquito(c.id);
  assert.deepEqual(h.meses.map(x => x.etiqueta), ['Septiembre 2026', 'Octubre 2026'], 'antes del 26/10, a mes vencido');
  assert.equal(h.meses[1].diasDeAlta, 20);
  assert.equal(h.meses[1].fila.horas, 2.5);
}));

test('las extras: desde la nómina de noviembre, por periodo del 26 al 25; antes, por mes natural', () => conBase(async ({ consulta, fabrica }) => {
  const a = await fabrica.conductor({ alta: '2026-01-01' });
  await conViajes(consulta, a.id, 'ext-a', RATOS);
  const r = await nominas.extras(a.id, '2026-10,2026-11,2026-12');
  assert.deepEqual(r.meses.map(m => [m.etiqueta, m.desde, m.hasta]), [
    ['Octubre 2026', '2026-10-01', '2026-10-31'],
    ['Nómina de noviembre 2026 (del 26/10 al 25/11)', '2026-10-26', '2026-11-25'],
    ['Nómina de diciembre 2026 (del 26/11 al 25/12)', '2026-11-26', '2026-12-25']]);
  assert.deepEqual(r.meses.map(m => m.fila.horas), [0, 2, 8]);
  assert.ok(nominas.mesesDeExtras().some(m => m.clave === '2026-12' && /del 26\/11 al 25\/12/.test(m.etiqueta)));
}));
