// ============================================================
// LA PANTALLA DE CARGA NO TAPA EL AVISO DE ERROR (11/12/2026)
// ============================================================
// Camilo, con /firmas#181: «Cuando Diana le da en "Aprobar" se queda cargando
// el ERP y no pasa nada». El servidor contestaba al momento con un 409 (le
// faltaba el móvil en la ficha), pero `Api.pedir` abría el aviso con la
// pantalla de carga aún puesta, por encima (z-[200] contra z-[120]), y solo la
// quitaba al cerrar un aviso que nadie veía. Se carga public/assets/js/api.js
// tal cual, con una ventana de mentira.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const FUENTE = fs.readFileSync(path.join(__dirname, '..', 'public', 'assets', 'js', 'api.js'), 'utf8');

/** Una ventana con la pantalla de carga, el Dialogo y un servidor que contesta `respuesta`. */
function ventana(respuesta) {
  const carga = { abiertas: 0, abrir() { this.abiertas++; }, cerrar() { this.abiertas = Math.max(0, this.abiertas - 1); } };
  const avisos = [];
  const w = {
    telecabCarga: carga,
    location: { href: 'https://erp.ejemplo.test/firmas', pathname: '/firmas' },
    URL,
    addEventListener() {},
    Dialogo: { aviso: async a => { avisos.push({ ...a, cargaAbierta: carga.abiertas > 0 }); } },
    fetch: async () => ({
      status: respuesta.status, ok: respuesta.status < 400, redirected: false, url: 'https://erp.ejemplo.test/x',
      headers: { get: () => 'application/json' }, json: async () => respuesta.cuerpo,
    }),
  };
  w.window = w;
  vm.runInNewContext(FUENTE, { window: w, globalThis: w, self: w, console, URL, setTimeout, clearTimeout });
  return { Api: w.Api, carga, avisos };
}

test('un error con «bloquea» y «aviso»: la pantalla de carga se quita ANTES de enseñar el aviso', async () => {
  const { Api, carga, avisos } = ventana({ status: 409, cuerpo: { status: 'error', msg: 'Falta su móvil en la ficha: la firma lleva un código por SMS' } });
  const r = await Api.post('/firmas/api/envio/181/aprobar', {}, { aviso: 'No se ha podido hacer', bloquea: true });
  assert.equal(r, null);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].cargaAbierta, false, 'el aviso no puede salir debajo de la pantalla de carga');
  assert.match(avisos[0].texto, /Falta su móvil/);
  assert.equal(carga.abiertas, 0, 'y no se queda puesta');
});

test('sin error, la pantalla de carga se abre y se cierra una sola vez', async () => {
  const { Api, carga, avisos } = ventana({ status: 200, cuerpo: { status: 'ok', estado: 'aprobado' } });
  const r = await Api.post('/firmas/api/envio/181/aprobar', {}, { aviso: 'No se ha podido hacer', bloquea: true });
  assert.equal(r.estado, 'aprobado');
  assert.equal(avisos.length, 0);
  assert.equal(carga.abiertas, 0);
});

test('un error sin «aviso» se lanza, y la pantalla de carga tampoco se queda', async () => {
  const { Api, carga } = ventana({ status: 500, cuerpo: { status: 'error', msg: 'Se rompió algo' } });
  await assert.rejects(Api.post('/x', {}, { bloquea: true }), /Se rompió algo/);
  assert.equal(carga.abiertas, 0);
});
