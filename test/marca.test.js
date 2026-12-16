'use strict';
// La marca de la casa (services/marca.js): el logo real, con gorro del 1/12 al
// 6/1 en hora de MADRID (el servidor va en UTC).
const test = require('node:test');
const assert = require('node:assert');
const marca = require('../services/marca');

test('Navidad: del 1 de diciembre al 6 de enero, los dos incluidos', () => {
  assert.strictEqual(marca.esNavidad(new Date('2026-11-30T12:00:00Z')), false);
  assert.strictEqual(marca.esNavidad(new Date('2026-12-01T12:00:00Z')), true);
  assert.strictEqual(marca.esNavidad(new Date('2026-12-25T12:00:00Z')), true);
  assert.strictEqual(marca.esNavidad(new Date('2027-01-06T12:00:00Z')), true);
  assert.strictEqual(marca.esNavidad(new Date('2027-01-07T12:00:00Z')), false);
  assert.strictEqual(marca.esNavidad(new Date('2027-07-15T12:00:00Z')), false);
});

test('Navidad: cuenta la fecha de Madrid, no la del servidor en UTC', () => {
  // 30/11 a las 23:30 UTC ya es 1/12 a las 00:30 en Madrid.
  assert.strictEqual(marca.esNavidad(new Date('2026-11-30T23:30:00Z')), true);
  // 6/1 a las 23:30 UTC ya es 7/1 a las 00:30 en Madrid.
  assert.strictEqual(marca.esNavidad(new Date('2027-01-06T23:30:00Z')), false);
});

test('El logo y el favicon cambian con la temporada', () => {
  const navidad = new Date('2026-12-16T10:00:00Z');
  const verano = new Date('2027-07-16T10:00:00Z');
  assert.match(marca.logo(navidad), /navidad/);
  assert.doesNotMatch(marca.logo(verano), /navidad/);
  assert.match(marca.favicon(navidad), /navidad/);
  assert.doesNotMatch(marca.favicon(verano), /navidad/);
});
