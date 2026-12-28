// ============================================================
// BITÁCORA: EL MODO NÓMINA (28/12/2026)
// ============================================================
// Camilo: «en Bitácora que haya dos modos, el modo mensual y el modo nómina (…)
// del 26 al 25 del otro mes. Y en el modo nómina, las horas calculadas ya al 75 %».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const nomina = require('../modules/Operaciones/bitacora.nomina');
const nominas = require('../modules/Nominas/nominas.service');

const CFG = { ...nominas.DEFAULTS, utilUmbral: 0.75, utilExigida: 0.75 };
const INICIO = { y: 2026, m: 5, d: 1 };
const suma = a => Math.round(a.reduce((t, x) => t + x, 0) * 100) / 100;
const dia = (y, m, d) => Math.round((Date.UTC(y, m - 1, d) - Date.UTC(2026, 5, 1)) / 86400000);
const recortar = (horas, partes, hasta) => nomina.recortar({
  horas, hasta, cfg: CFG, quitar: nominas.esperaQuitada,
  viajes: partes.map((p, i) => (p == null ? null : { seg: horas[i] * 3600, viaje: horas[i] * 3600 * p })),
});

test('los meses de nómina van del 26 al 25 y se llaman como el mes en que cierran', () => {
  const P = nomina.periodos(INICIO, 365, 25);
  const dic = P.find(p => p.mes === '2026-12');
  assert.equal(dic.start, dia(2026, 11, 26));
  assert.equal(dic.start + dic.len - 1, dia(2026, 12, 25));
  const ene = P.find(p => p.mes === '2027-01');
  assert.equal(ene.start, dia(2026, 12, 26));
  assert.deepEqual([ene.y, ene.mo], [2027, 0], 'el del 26 de diciembre ya es de enero, del año siguiente');
  // Los de los extremos salen recortados por la rejilla, y no falta ni sobra un día.
  assert.deepEqual([P[0].mes, P[0].start, P[0].len], ['2026-06', 0, 25]);
  assert.deepEqual([P[P.length - 1].mes, P[P.length - 1].len], ['2027-06', 6]);
  assert.equal(P.reduce((t, p) => t + p.len, 0), 365);
  P.slice(1).forEach((p, i) => assert.equal(p.start, P[i].start + P[i].len, 'seguidos'));
});

test('el corte sale de Parámetros: con otro día, otros periodos', () => {
  const P = nomina.periodos(INICIO, 365, 31);
  assert.deepEqual([P[0].mes, P[0].len, P[1].mes, P[1].start], ['2026-06', 30, '2026-07', 30], 'con el 31, el mes natural');
  const Q = nomina.periodos(INICIO, 365, 30);
  assert.equal(Q.find(p => p.mes === '2027-02').len, 29, 'del 31 de enero al 28 de febrero');
});

test('el recorte es el de la nómina, y los días suman el total', () => {
  // 4 días de 10 h con el 50 % de viaje: 20 de viaje, que dan para 26,67.
  const r = recortar([10, 10, 10, 10], [0.5, 0.5, 0.5, 0.5]);
  const total = 40 - nominas.esperaQuitada(20, 20, 40, CFG);
  assert.ok(Math.abs(suma(r.horas) - total) < 0.05, `${suma(r.horas)} ≠ ${total}`);
  assert.ok(Math.abs(total - 26.67) < 0.01);
  assert.equal(r.utilizacion, 0.5);
});

test('se mira el periodo entero: quien llega al 75 % no pierde nada, ni el día flojo', () => {
  const r = recortar([10, 10], [0.95, 0.6]);
  assert.deepEqual(r.horas, [10, 10]);
  assert.equal(r.quitadas, 0);
});

test('el viaje no se toca nunca y un día sin espera se queda igual', () => {
  const r = recortar([8, 8, 8], [1, 0.2, 0.2]);
  assert.equal(r.horas[0], 8);
  r.horas.slice(1).forEach(h => assert.ok(h >= 1.6 && h < 8, `${h}: menos espera, nunca por debajo del viaje`));
});

test('un día sellado del que no se sabe el viaje se deja como está, y no cuenta', () => {
  const r = recortar([10, 10, 0], [0.5, null, null]);
  assert.equal(r.horas[1], 10);
  assert.equal(r.horas[2], 0);
  assert.ok(Math.abs(r.horas[0] - 6.67) < 0.01, 'el otro, con lo suyo solo');
});

test('hoy no cuenta para la utilización, salvo que sea el único día', () => {
  // Hoy lleva 5 h de pura espera: los días cerrados están al 80 % y no pierden nada.
  assert.deepEqual(recortar([10, 5], [0.8, 0], 1).horas, [10, 5]);
  assert.ok(recortar([10], [0.5], 0).horas[0] < 10, 'el primer día del periodo, con lo que lleve');
});

// ── El navegador: la pieza que comparten las dos pantallas ──────────────────
function navegador({ modo, respuesta }) {
  const guardado = modo ? { 'telecab-bitacora-modo': modo } : {};
  const pedidas = [];
  const win = {
    localStorage: { getItem: k => guardado[k] ?? null, setItem: (k, v) => { guardado[k] = v; } },
    fetch: async url => { pedidas.push(url); return { json: async () => respuesta(url) }; },
  };
  win.window = win;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'js', 'bitacoraModo.js'), 'utf8'), win);
  return { M: win.BitacoraModo, guardado, pedidas };
}
const datosDe = () => {
  const dias = new Array(240).fill(null), i = dia(2026, 11, 26);
  dias[i] = 10; dias[i + 1] = 'J';
  return {
    inicio: INICIO, hoyIdx: dia(2026, 12, 28), nomina: { corte: 25, exigida: 0.75, periodos: nomina.periodos(INICIO, 365, 25) },
    conductores: [{ conductorId: 1, dias, horasBolt: { '2026-11-27': 4 } }],
  };
};
const enMayo = r => JSON.parse(JSON.stringify(r));   // los objetos de la vm son de otro mundo

test('en mensual no cambia nada: los meses naturales, las horas de BOLT y ninguna petición', () => {
  const { M, pedidas } = navegador({ respuesta: () => assert.fail('no se pide') });
  const d = datosDe(), antes = d.conductores[0].dias;
  M.usar(d);
  assert.equal(M.esNomina(), false);
  assert.equal(d.conductores[0].dias, antes);
  const m = enMayo(M.meses());
  assert.equal(m.length, 12);
  assert.deepEqual([m[0].label, m[0].corto, m[0].len, m[11].label], ['junio 2026', 'jun 26', 30, 'mayo 2027']);
  assert.equal(M.faltan(0, 364).length, 0);
  assert.equal(pedidas.length, 0);
});

test('en nómina se piden las horas de ese mes una vez, y al volver a mensual están las de BOLT', async () => {
  const i = dia(2026, 11, 26);
  const { M, guardado, pedidas } = navegador({ modo: 'nomina', respuesta: () => ({ status: 'ok', mes: '2026-12', desde: i, horas: { 1: [7.5, 3] } }) });
  const d = datosDe(), c = d.conductores[0];
  M.usar(d);
  const p = M.meses()[M.indiceDe(i)];
  assert.deepEqual([p.label, p.rango], ['nómina de diciembre 2026', '26/11 – 25/12']);
  assert.equal(M.faltan(i, i + 29).length, 1);
  await Promise.all([M.asegurar(i, i + 29), M.asegurar(i, i + 29)]);
  assert.deepEqual(enMayo(pedidas), ['/bitacora/api/nomina?mes=2026-12'], 'dos a la vez, una petición');
  assert.equal(c.dias[i], 7.5);
  assert.equal(c.dias[i + 1], 'J', 'la J sigue siendo J');
  assert.equal(c.horasBolt['2026-11-27'], 3, 'y lo de BOLT de ese día, recortado');
  assert.equal(M.bolt(c, i), 10);
  assert.equal(M.bolt(c, i + 1), 4);
  assert.equal(M.quitadas(c, i, i + 29), 3.5);

  // De vuelta a mensual: el selector cambia el input y avisa.
  const input = { value: '', oyentes: [], addEventListener(e, fn) { this.oyentes.push(fn); } };
  let avisos = 0;
  M.montar(input, () => { avisos++; });
  assert.equal(input.value, 'nomina', 'recuerda el modo en este navegador');
  input.value = 'mensual'; input.oyentes.forEach(fn => fn());
  assert.equal(avisos, 1);
  assert.equal(c.dias[i], 10);
  assert.equal(c.horasBolt['2026-11-27'], 4);
  assert.equal(guardado['telecab-bitacora-modo'], 'mensual');
});

test('si el cálculo falla se dice y se puede volver a pedir', async () => {
  let bien = false;
  const { M } = navegador({ modo: 'nomina', respuesta: () => (bien ? { status: 'ok', desde: 0, horas: {} } : { status: 'error', msg: 'la base no contesta' }) });
  M.usar(datosDe());
  const i = dia(2026, 11, 26);
  await assert.rejects(M.asegurar(i, i), /la base no contesta/);
  bien = true;
  await M.asegurar(i, i);
  assert.equal(M.faltan(i, i).length, 0);
});

// ── Con la base ─────────────────────────────────────────────────────────────
test('el servidor da los periodos en la rejilla y las horas de un mes; con uno que no es, lo dice', () => conBase(async () => {
  const bitacora = require('../modules/Operaciones/bitacora.service');
  const d = await bitacora.datos();
  assert.equal(d.nomina.corte, 25);
  const actual = d.nomina.periodos.find(p => d.hoyIdx >= p.start && d.hoyIdx < p.start + p.len);
  const r = await bitacora.horasDeNomina(actual.mes);
  assert.equal(r.desde, actual.start);
  Object.entries(r.horas).forEach(([cid, horas]) => {
    const c = d.conductores.find(x => String(x.conductorId) === cid);
    horas.forEach((h, k) => {
      const v = c.dias[actual.start + k];
      if (typeof v === 'number') assert.ok(h <= v + 0.05, 'nunca más que en BOLT');
    });
  });
  await assert.rejects(bitacora.horasDeNomina('2026-13'), /AAAA-MM/);
  await assert.rejects(bitacora.horasDeNomina('2020-01'), /no está en la bitácora/);
}));
