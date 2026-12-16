// ============================================================
// LA INSPECCIÓN DE VEHÍCULOS DE BARCELONA (db/331, 16/12/2026)
// ============================================================
// El primer módulo de Madrid que se monta en Barcelona con la receta del plan
// «Barcelona con los módulos de Madrid»: la misma pantalla, con la sede puesta
// por el montaje y las mismas llaves. Barcelona ve y toca SOLO sus coches; Madrid
// sigue igual (sus coches y los de cualquier sede con inspección).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const http = require('http');

const svc = require('../modules/Vehiculos/inspeccion.service');
const permisos = require('../services/permisos');
const sedes = require('../services/sedes');

const BCN = { sede: 'barcelona' };

/** Un Excel del taller con esas matrículas y la columna «Ruedas» en «Correcto». */
async function excelTaller(matriculas) {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Inspecciones');
  ws.addRow(['Matrícula del vehículo', 'Ruedas']);
  matriculas.forEach(m => ws.addRow([m, '✅ Correcto']));
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}

async function coches(fabrica) {
  const madrid = await fabrica.vehiculo({ matricula: '1111MAD', sede: 'madrid' });
  const bcn = await fabrica.vehiculo({ matricula: '2222BCN', estado: 'B', sede: 'barcelona' });
  const bcnSin = await fabrica.vehiculo({ matricula: '3333BCN', estado: 'B', sede: 'barcelona' });
  return { madrid, bcn, bcnSin };
}

const unaInspeccion = { fecha: '2026-12-10', elementos: { ruedas: 'correcto' } };

test('las llaves: /barcelona/inspecciones es el módulo de Madrid, con la de mirar y la de apuntar', () => {
  assert.equal(permisos.claveDeRuta('/barcelona/inspecciones', 'GET'), '/inspecciones');
  assert.equal(permisos.claveDeRuta('/barcelona/inspecciones/api/lista', 'GET'), '/inspecciones');
  assert.equal(permisos.claveDeRuta('/barcelona/inspecciones/api/importar', 'POST'), '/inspecciones/apuntar');
  assert.equal(permisos.claveDeRuta('/inspecciones/api/importar', 'POST'), '/inspecciones/apuntar', 'Madrid, igual');
  assert.equal(permisos.claveDeRuta('/barcelona/reportes', 'GET'), null, 'lo demás de Barcelona no cambia');
  assert.equal(sedes.rutaDeMadrid('/barcelona/inspeccionesx'), null);
});

test('la lista: Barcelona, solo sus coches; Madrid, como siempre (los suyos y los de otra sede con inspección)', () => conBase(async ({ fabrica }) => {
  const c = await coches(fabrica);
  await svc.crear(c.bcn.id, unaInspeccion, {});
  const ids = filas => filas.map(f => Number(f.id));

  const deBcn = ids((await svc.lista(BCN)).filas);
  assert.ok(deBcn.includes(Number(c.bcn.id)) && deBcn.includes(Number(c.bcnSin.id)));
  assert.ok(!deBcn.includes(Number(c.madrid.id)), 'un coche de Madrid no sale en Barcelona');

  const deMadrid = ids((await svc.lista()).filas);
  assert.ok(deMadrid.includes(Number(c.madrid.id)));
  assert.ok(deMadrid.includes(Number(c.bcn.id)), 'el de Barcelona con inspección sigue saliendo en Madrid');
  assert.ok(!deMadrid.includes(Number(c.bcnSin.id)));
}));

test('ficha, apuntar y anular: desde Barcelona, un coche de Madrid no se toca', () => conBase(async ({ fabrica }) => {
  const c = await coches(fabrica);
  await assert.rejects(svc.ficha(c.madrid.id, BCN), /no es de Barcelona/);
  assert.equal((await svc.ficha(c.bcn.id, BCN)).matricula, '2222BCN');
  assert.equal((await svc.ficha(c.bcn.id)).matricula, '2222BCN', 'Madrid la sigue abriendo');

  await assert.rejects(svc.crear(c.madrid.id, unaInspeccion, {}, BCN), /no es de Barcelona/);
  const enMadrid = await svc.crear(c.madrid.id, unaInspeccion, {});
  const enBcn = await svc.crear(c.bcn.id, unaInspeccion, {}, BCN);

  await assert.rejects(svc.anular(enMadrid.id, 'mal apuntada', {}, BCN), /no es de un coche de Barcelona/);
  await svc.anular(enBcn.id, 'mal apuntada', {}, BCN);
  await svc.anular(enMadrid.id, 'mal apuntada', {});
}));

test('el Excel en Barcelona: solo sus coches, avisa de los de Madrid, y el «todo en Falta» solo a los suyos', () => conBase(async ({ consulta, fabrica }) => {
  const c = await coches(fabrica);
  const r = await svc.importar({ base64: await excelTaller(['1111MAD', '2222BCN', '9999XXX']) }, {}, BCN);
  assert.equal(r.apuntadas, 1);
  assert.deepEqual(r.ignoradas, ['9999XXX']);
  assert.match(r.avisos.join(' '), /no son de Barcelona.*1111MAD/);
  // La base de pruebas ya trae coches de Barcelona de las migraciones: se mira
  // que esté el suyo sin inspección y que no se cuele ninguno de Madrid.
  assert.ok(r.enFalta.includes('3333BCN'), 'el suyo sin inspección, en «Falta» (sin la etiqueta de su propia sede)');
  assert.ok(!r.enFalta.includes('1111MAD'));
  const sedesEnFalta = (await consulta(`SELECT DISTINCT sede FROM vehiculo WHERE matricula = ANY($1::varchar[])`, [r.enFalta])).rows.map(x => x.sede);
  assert.deepEqual(sedesEnFalta, ['barcelona']);
  const n = async id => (await consulta(`SELECT count(*)::int AS n FROM inspeccion_vehiculo WHERE vehiculo_id = $1`, [id])).rows[0].n;
  assert.equal(await n(c.madrid.id), 0, 'el coche de Madrid no se apunta desde Barcelona');
  assert.equal(await n(c.bcn.id), 1);
  assert.equal(await n(c.bcnSin.id), 1);
}));

test('por HTTP: /barcelona/inspecciones solo enseña y abre los de Barcelona', () => conBase(async ({ fabrica }) => {
  const c = await coches(fabrica);
  const app = express();
  app.use(express.json());
  app.use('/barcelona/inspecciones', require('../modules/Vehiculos/inspeccion.controller').crear(BCN));
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}/barcelona/inspecciones`;
  try {
    const lista = await (await fetch(url + '/api/lista')).json();
    const ids = lista.filas.map(f => Number(f.id));
    assert.ok(ids.includes(Number(c.bcn.id)) && !ids.includes(Number(c.madrid.id)));
    const ajena = await fetch(`${url}/api/ficha/${c.madrid.id}`);
    assert.equal(ajena.status, 400);
    assert.match((await ajena.json()).msg, /no es de Barcelona/);
  } finally {
    await new Promise(ok => srv.close(ok));
  }
}));
