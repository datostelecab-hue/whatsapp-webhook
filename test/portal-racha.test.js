// ============================================================
// PORTAL — LAS FECHAS DEBAJO DE LA RACHA (01/12/2026)
// ============================================================
// Con diez semanas en un móvil, «12/10» no cabía en su décima parte de la tarjeta y se cortaba («12/1(»). Ahora
// cada barra lleva el día de su lunes y el mes va debajo solo en la primera semana y cuando cambia.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const f = require('../modules/Portal/formato');

const semana = desde => ({ desde });

test('el día de cada lunes, y el mes en la primera y cuando cambia', () => {
  const racha = ['2026-09-07', '2026-09-14', '2026-09-21', '2026-09-28', '2026-10-05', '2026-10-12',
    '2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09'].map(semana);
  assert.deepEqual(f.pieRacha(racha).map(p => p.mes ? `${p.dia} ${p.mes}` : p.dia),
    ['7 sep', '14', '21', '28', '5 oct', '12', '19', '26', '2 nov', '9']);
});

test('cambia de año: diciembre y enero llevan su mes', () => {
  assert.deepEqual(f.pieRacha(['2026-12-28', '2027-01-04', '2027-01-11'].map(semana)),
    [{ dia: '28', mes: 'dic' }, { dia: '4', mes: 'ene' }, { dia: '11', mes: '' }]);
});

test('sin semanas, nada', () => {
  assert.deepEqual(f.pieRacha([]), []);
  assert.deepEqual(f.pieRacha(null), []);
});

test('ninguna etiqueta pasa de dos cifras ni de tres letras (caben en la décima parte de la tarjeta)', () => {
  const racha = Array.from({ length: 52 }, (_, i) => semana(new Date(Date.UTC(2026, 0, 5 + 7 * i)).toISOString().slice(0, 10)));
  for (const p of f.pieRacha(racha)) {
    assert.ok(p.dia.length <= 2, p.dia);
    assert.ok(p.mes.length <= 3, p.mes);
  }
});
