'use strict';
// Los importes en euros como se escriben en una casilla (services/importe.js).
// Nació de un fallo real: en Recaudación → «Descuento de nómina», un importe
// con «€» o con un espacio salía como «el importe tiene que ser mayor que cero»,
// y «620.54,» se guardaba como 62.054 €.
const test = require('node:test');
const assert = require('node:assert');
const importe = require('../services/importe');

const c = v => importe.aCentimos(v);

test('lo de siempre: coma decimal, punto de miles y el número sin más', () => {
  assert.strictEqual(c('620,54'), 62054);
  assert.strictEqual(c('620,5'), 62050);
  assert.strictEqual(c('620'), 62000);
  assert.strictEqual(c('1.620,54'), 162054);
  assert.strictEqual(c('1.234.567,89'), 123456789);
  assert.strictEqual(c('1.620'), 162000, 'un punto con tres cifras detrás separa miles');
  assert.strictEqual(c('0,54'), 54);
});

test('lo que antes fallaba: el euro, los espacios, el apóstrofo y el punto decimal', () => {
  assert.strictEqual(c('620,54 €'), 62054);
  assert.strictEqual(c('€620,54'), 62054);
  assert.strictEqual(c('620,54 EUR'), 62054);
  assert.strictEqual(c('620, 54'), 62054);
  assert.strictEqual(c('1 620,54'), 162054);
  assert.strictEqual(c('1 620,54'), 162054, 'el espacio fijo que pega Excel');
  assert.strictEqual(c("620'54"), 62054);
  assert.strictEqual(c('620.54'), 62054);
  assert.strictEqual(c('1,620.54'), 162054, 'el formato inglés, si es inequívoco');
});

test('lo que antes se leía mal sin avisar ya no se cuela', () => {
  assert.strictEqual(c('620.54,'), 62054, 'la coma que sobra al final no multiplica por cien');
  assert.strictEqual(c('620,54.'), 62054);
  assert.throws(() => c('6,20.54'), /no se entiende/, 'antes daba 6,21 €');
  assert.throws(() => c('6.20,54'), /no se entiende/);
  assert.throws(() => c('1,620'), /dos decimales/, 'una coma con tres cifras no se adivina');
});

test('lo que no se entiende dice qué se esperaba, como error de usuario (400)', () => {
  for (const malo of ['abc', '6,2,0', '12a', ',54', '620,543']) {
    assert.throws(() => c(malo), e => e.status === 400 && /620,54/.test(e.message), malo);
  }
  assert.throws(() => importe.aCentimos('x', { nombre: 'El precio' }), /^Error: El precio «x»/);
});

test('vacío es null; los números se redondean al céntimo; el signo, solo si se pide', () => {
  assert.strictEqual(c(''), null);
  assert.strictEqual(c('   '), null);
  assert.strictEqual(c(null), null);
  assert.strictEqual(c(undefined), null);
  assert.strictEqual(c(10.14), 1014);
  assert.strictEqual(c(0.1 + 0.2), 30);
  assert.throws(() => c('-12,50'), /negativo/);
  assert.throws(() => c(-3), /negativo/);
  assert.strictEqual(importe.aCentimos('-12,50', { negativo: true }), -1250);
  assert.strictEqual(importe.aEuros('1.620,54 €'), 1620.54);
  assert.strictEqual(importe.aEuros(''), null);
});
