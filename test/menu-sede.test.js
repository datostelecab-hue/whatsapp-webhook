// ============================================================
// EL MENÚ LATERAL ES EL DE LA PÁGINA, NO EL DE LA SESIÓN (11/12/2026)
// ============================================================
// Camilo: «a veces si estoy en Barcelona, me sigue mostrando el menú de Madrid,
// y en Madrid a veces cuando le doy en volver a Madrid, sigue apareciendo el
// menú lateral de Barcelona». La sede de la sesión es una para todas las
// pestañas; el menú tiene que salir de la página que se está viendo.
'use strict';

process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'secreto-de-las-pruebas';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const ejs = require('ejs');
const sesion = require('../services/sesion');

const VISTAS = path.join(__dirname, '..', 'views');

/** El layout de la oficina, pintado para una página con la sesión en una sede. */
const pintar = (ruta, sedeSesion) => ejs.renderFile(path.join(VISTAS, 'layout-gestion.ejs'), {
  body: '<p>contenido</p>', titulo: 'Prueba', seccion: '', nonce: 'n', v: '1', tema: '', ayudas: true, sesionHuella: '',
  usuario: { nombre: 'Prueba', email: 'prueba@ejemplo.test', rol: 'desarrollador' }, rol: 'desarrollador', permisos: null,
  sede: sedeSesion, sedeMenu: sesion.sedeDeLaPagina(ruta),
}, { views: [VISTAS] });

test('la sede de una página: lo que cuelga de /barcelona es de Barcelona, y lo demás de Madrid', () => {
  const s = sesion.sedeDeLaPagina;
  assert.equal(s('/barcelona'), 'barcelona');
  assert.equal(s('/barcelona/plantilla'), 'barcelona');
  assert.equal(s('/barcelona/seleccion/api/lista'), 'barcelona');
  assert.equal(s('/plantilla'), 'madrid');
  assert.equal(s('/inicio'), 'madrid');
  assert.equal(s('/chat'), 'madrid');
  assert.equal(s('/barcelonas'), 'madrid', 'solo la carpeta /barcelona, no lo que empiece igual');
  assert.equal(s(''), 'madrid');
});

test('una página de Barcelona lleva su menú aunque la sesión esté en Madrid', async () => {
  const html = await pintar('/barcelona/plantilla', 'madrid');
  assert.ok(html.includes('href="/barcelona/plantilla"'), 'el menú de Barcelona');
  assert.ok(!html.includes('href="/chat"'), 'y no el de Madrid');
  assert.match(html, /Ir a Madrid/);
});

test('una página de Madrid lleva su menú aunque la sesión esté en Barcelona', async () => {
  for (const ruta of ['/plantilla', '/inicio']) {
    const html = await pintar(ruta, 'barcelona');
    assert.ok(html.includes('href="/chat"'), `${ruta}: el menú de Madrid`);
    assert.ok(!html.includes('href="/barcelona/plantilla"'), `${ruta}: y no el de Barcelona`);
    assert.match(html, /Ir a Barcelona/);
  }
});
