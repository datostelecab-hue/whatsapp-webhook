// ============================================================
// LA TARJETA «ASISTENTES DE IA» DE CONFIGURACIÓN (14/12/2026)
// ============================================================
// Cada uno ve y desconecta SOLO lo suyo, y la dirección que se le da a Claude
// Code o a Codex es la de /mcp de este ERP (en local, localhost: los programas
// de Node no encuentran los *.localhost en Windows).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const express = require('express');

const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
const sha = t => crypto.createHash('sha256').update(t).digest('hex');

/** Una conexión abierta con un pase de acceso vivo, como la deja el «Permitir». */
async function conexion(consulta, usuarioId) {
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Claude Code', ARRAY['http://localhost/callback'])
                  ON CONFLICT (id) DO NOTHING`, [CLAUDE]);
  const id = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost:3100/mcp') RETURNING id`,
    [usuarioId, CLAUDE])).rows[0].id;
  await consulta(`INSERT INTO ia_token (huella, conexion_id, tipo, caduca_en) VALUES ($1, $2, 'acceso', now() + interval '1 hour')`,
    [sha('pase-' + id), id]);
  return Number(id);
}

/** Un express pequeño con el router de Configuración y la persona que se le diga. */
function servidor(usuario) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => { req.usuario = usuario; res.locals.permisos = ['/ia']; next(); });
  app.use('/configuracion', require('../routes/configuracion'));
  return app.listen(0);
}

/** Una petición con el Host que se quiera (fetch no deja cambiarlo). */
function pedir(puerto, { metodo = 'GET', ruta, host, cuerpo }) {
  return new Promise((ok, mal) => {
    const datos = cuerpo ? JSON.stringify(cuerpo) : null;
    const r = http.request({ host: '127.0.0.1', port: puerto, method: metodo, path: ruta,
      headers: { Host: host, 'Content-Type': 'application/json', ...(datos ? { 'Content-Length': Buffer.byteLength(datos) } : {}) } }, res => {
      let t = '';
      res.on('data', c => { t += c; });
      res.on('end', () => ok({ estado: res.statusCode, json: JSON.parse(t) }));
    });
    r.on('error', mal);
    if (datos) r.write(datos);
    r.end();
  });
}

test('cada uno ve sus asistentes, desconecta los suyos y nunca los de otro', () => conBase(async ({ consulta, fabrica }) => {
  const ana = await fabrica.usuario({ nombre: 'Ana' });
  const otro = await fabrica.usuario({ nombre: 'Otro' });
  const suya = await conexion(consulta, ana.id);
  const ajena = await conexion(consulta, otro.id);
  const srv = servidor({ id: ana.id, email: ana.email, rol: 'oficina' });
  const puerto = srv.address().port;
  try {
    const r = await pedir(puerto, { ruta: '/configuracion/mis-asistentes', host: `erptelecab.localhost:${puerto}` });
    assert.equal(r.estado, 200);
    assert.deepEqual(r.json.conexiones.map(c => [c.id, c.programa]), [[suya, 'Claude Code']]);
    assert.equal(r.json.direccion, `http://localhost:${puerto}/mcp`, 'en local, localhost: Node no encuentra *.localhost en Windows');

    const mal = await pedir(puerto, { metodo: 'POST', ruta: '/configuracion/mis-asistentes/desconectar', host: `localhost:${puerto}`, cuerpo: { id: ajena } });
    assert.equal(mal.estado, 403);
    assert.match(mal.json.msg, /no es tuya/);
    assert.equal((await consulta('SELECT cerrada_en FROM ia_conexion WHERE id = $1', [ajena])).rows[0].cerrada_en, null, 'la de otro sigue abierta');

    const bien = await pedir(puerto, { metodo: 'POST', ruta: '/configuracion/mis-asistentes/desconectar', host: `localhost:${puerto}`, cuerpo: { id: suya } });
    assert.equal(bien.estado, 200);
    assert.equal(bien.json.cerrada, true);
    assert.deepEqual(bien.json.conexiones, []);
    const fila = (await consulta('SELECT cerrada_por, motivo_cierre FROM ia_conexion WHERE id = $1', [suya])).rows[0];
    assert.equal(fila.cerrada_por, ana.id);
    assert.equal(fila.motivo_cierre, 'desconectado en Configuración');
    const vivos = (await consulta('SELECT count(*)::int AS n FROM ia_token WHERE conexion_id = $1 AND anulado_en IS NULL', [suya])).rows[0].n;
    assert.equal(vivos, 0, 'sus pases quedan anulados');
  } finally { srv.close(); }
}));

test('la dirección para los programas: la del ERP con /mcp; en local, localhost', () => {
  const ia = require('../modules/IA/oauth.service');
  const conHost = host => ({ headers: { host }, get: k => (k.toLowerCase() === 'host' ? host : undefined) });
  assert.equal(ia.direccionParaProgramas(conHost('erptelecab.localhost:3100')), 'http://localhost:3100/mcp');
  assert.equal(ia.direccionParaProgramas(conHost('localhost:3100')), 'http://localhost:3100/mcp');
  assert.equal(ia.direccionParaProgramas(conHost('ataque.example.com')), null, 'un Host de fuera no da dirección');
});
