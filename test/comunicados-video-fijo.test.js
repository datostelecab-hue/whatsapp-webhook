// ============================================================
// UN COMUNICADO CON VÍDEO, FIJO 5 DÍAS Y TAMBIÉN PARA LOS NUEVOS (db/336, 28/12/2026)
// ============================================================
// Camilo: «que no sean solamente cosas de lectura sino el vídeo, que se quede
// ahí 5 días seguidos para todos; si alguien entra nuevo, que se le quede 5
// días también». Los días se cuentan por persona, desde la primera vez que lo
// tiene en el inicio de su portal, lo confirme o no.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const http = require('http');
const path = require('path');
const { Readable } = require('stream');

const correo = require('../services/correo');
const adjuntos = require('../services/adjuntos');
const columnas = require('../services/repo/columnas');
const com = require('../modules/RRHH/comunicados.service');

const conLlaves = async (consulta, fabrica, nombre, claves) => {
  const u = await fabrica.usuario({ rol: 'oficina', nombre });
  for (const k of claves) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
  return { usuarioId: u.id, rol: 'oficina' };
};
const VIDEO = crypto.randomBytes(300000);
const FOTO = crypto.randomBytes(2000);
const PDF = Buffer.from('%PDF-1.4\n% de prueba\n%%EOF\n');

/** Dos de la oficina, el correo apuntado en `enviados`, y `mandar`: crea, adjunta y aprueba. */
async function montar({ consulta, fabrica }, fn) {
  const enviados = [];
  const real = correo.enviarCorreo;
  correo.enviarCorreo = async m => { enviados.push(m); return { enviado: true }; };
  try {
    const D = await conLlaves(consulta, fabrica, 'Prepara', ['/comunicados', '/comunicados/preparar']);
    const I = await conLlaves(consulta, fabrica, 'Aprueba', ['/comunicados', '/comunicados/aprobar']);
    const subir = async (id, nombre, mime, bytes) => (await adjuntos.subirDelSistema({ tipo: com.DUENO_PDF, duenoId: String(id), nombre, mime,
      cuerpo: Readable.from(bytes), firmante: null, creadoPor: D.usuarioId, origen: 'prueba' })).id;
    const mandar = async (b, ficheros = []) => {
      const { id } = await com.crear({ titulo: 'Tu portal, en vídeo', cuerpo: 'Un vídeo de cuatro minutos con lo del portal.', alcance: 'propia', ...b }, D);
      const ids = [];
      for (const [nombre, mime, bytes] of ficheros) ids.push(await subir(id, nombre, mime, bytes));
      await com.pedir(id, D);
      await com.aprobar(id, I, { esperar: true });
      return { id, ids };
    };
    await fn({ D, I, mandar, enviados });
  } finally { correo.enviarCorreo = real; }
}
const persona = c => ({ id: String(c.id) });
const enSuInicio = async (c, id) => (await com.enInicio(persona(c))).fijos.some(x => x.id === String(id));

test('fijo 5 días para todos: sigue en el inicio después de confirmarlo y se va a los 5 días de verlo por primera vez', () => conBase(async base => {
  const { consulta, fabrica } = base;
  await montar(base, async ({ D, mandar, enviados }) => {
    const pronto = await fabrica.conductor({ nombre: 'PRONTO' });
    const tarde = await fabrica.conductor({ nombre: 'TARDE' });
    await consulta(`UPDATE conductor SET email = 'pronto@prueba.invalid' WHERE id = $1`, [pronto.id]);
    const { id } = await mandar({ dias_fijo: 5, a_nuevos: 'si' }, [['portal.mp4', 'video/mp4', VIDEO], ['portada.jpg', 'image/jpeg', FOTO]]);
    const { id: normal } = await mandar({ titulo: 'Uno de siempre' });
    const pasan = (c, cuanto) => consulta(
      `UPDATE comunicado_destinatario SET mostrado_at = mostrado_at - $3::interval WHERE comunicado_id = $1 AND conductor_id = $2`, [id, c.id, cuanto]);

    // El correo dice que es un vídeo.
    const m = enviados.find(x => x.to === 'pronto@prueba.invalid' && /en vídeo/.test(x.subject));
    assert.match(m.text, /Lleva un vídeo.*«Lo he visto»/);
    assert.match(m.html, />Ver el vídeo</);

    // En su inicio, aparte del de siempre, con su portada.
    const i1 = await com.enInicio(persona(pronto));
    assert.deepEqual(i1.fijos.map(c => [c.id, c.lleva_video, !!c.portada, c.leido]), [[String(id), true, true, false]]);
    assert.deepEqual(i1.sinLeer.map(c => c.id), [String(normal)], 'el de siempre, en la tarjeta de los sin leer');

    // Los confirma los dos: el de siempre se va y el fijo se queda.
    await com.acusar(persona(pronto), id, {});
    await com.acusar(persona(pronto), normal, {});
    const i2 = await com.enInicio(persona(pronto));
    assert.deepEqual([i2.fijos.map(c => c.leido), i2.sinLeer.length], [[true], 0]);

    // Cinco días seguidos desde la primera vez que lo vio, y se va; en la lista sigue.
    await pasan(pronto, '4 days 23 hours');
    assert.equal(await enSuInicio(pronto, id), true, 'a los 4 días y 23 horas, ahí');
    await pasan(pronto, '2 hours');
    assert.equal(await enSuInicio(pronto, id), false, 'a los 5 días, fuera');
    assert.ok((await com.delConductor(persona(pronto))).some(c => c.id === String(id)), 'en «Comunicados» sigue');

    // Quien entra cuando a otros ya se les fue tiene los suyos enteros; sin confirmarlo, también se va a los 5 días.
    await consulta(`UPDATE comunicado SET aprobado_at = aprobado_at - interval '20 days' WHERE id = $1`, [id]);
    assert.equal(await enSuInicio(tarde, id), true);
    await pasan(tarde, '5 days');
    assert.equal(await enSuInicio(tarde, id), false);

    const f = await com.ficha(id, D);
    assert.deepEqual([f.dias_fijo, f.a_nuevos, f.lleva_video], [5, true, true]);
  });
}));

test('quien entra nuevo lo tiene también, sus 5 días y sin correo; solo si es de su grupo y sigue de alta', () => conBase(async base => {
  const { consulta, fabrica } = base;
  await montar(base, async ({ D, mandar, enviados }) => {
    await fabrica.conductor({ nombre: 'DEANTES' });
    const { id } = await mandar({ dias_fijo: 5, a_nuevos: true });
    const { id: soloAntes } = await mandar({ titulo: 'Solo a los de entonces', dias_fijo: 5 });
    const antes = await com.ficha(id, D);

    const nuevo = await fabrica.conductor({ nombre: 'NUEVO' });
    await consulta(`UPDATE conductor SET email = 'nuevo@prueba.invalid' WHERE id = $1`, [nuevo.id]);
    const deEtt = await fabrica.conductor({ nombre: 'NUEVOETT', tipo: 'ett' });
    const seFue = await fabrica.conductor({ nombre: 'SEFUE' });
    await consulta(`UPDATE conductor_periodo_empleo SET baja = alta + 1 WHERE conductor_id = $1`, [seFue.id]);

    assert.equal(await enSuInicio(nuevo, id), true);
    assert.equal(await enSuInicio(nuevo, soloAntes), false, 'el que no es para los nuevos, no');
    assert.equal(await enSuInicio(deEtt, id), false, 'es de la plantilla propia');
    assert.equal(await enSuInicio(seFue, id), false, 'ya no está de alta');
    assert.equal(await enSuInicio(nuevo, id), true, 'la segunda vez no se repite');

    const f = await com.ficha(id, D);
    assert.deepEqual([f.total, f.nuevos, f.sin_correo], [antes.total + 1, 1, antes.sin_correo], 'suma uno, y no cuenta como «sin correo»');
    assert.ok(f.personas.find(p => p.conductor_id === String(nuevo.id)).nuevo);
    await com.mandarCorreos(id);
    assert.ok(!enviados.some(m => m.to === 'nuevo@prueba.invalid'), 'sin correo: lo ve en su portal');
    assert.equal((await com.recordar({ hoy: '2030-01-08' })).recordatorios >= 0, true);
    assert.ok(!enviados.some(m => m.to === 'nuevo@prueba.invalid'), 'ni recordatorios');

    // Un segundo nuevo que llega por el enlace de un compañero, sin pasar por su inicio.
    const otro = await fabrica.conductor({ nombre: 'OTRONUEVO' });
    assert.equal((await com.abrirEnPortal(persona(otro), id)).id, String(id));
    assert.equal(await com.abrirEnPortal(persona(deEtt), id), null);

    // «Unas personas» es una lista cerrada; y los días, de 1 a 60.
    const { id: cerrado } = await com.crear({ titulo: 'A una', cuerpo: 'Solo para esta persona.', alcance: 'personas', personas: [nuevo.id], a_nuevos: true }, D);
    assert.equal((await com.ficha(cerrado, D)).a_nuevos, false);
    for (const dias_fijo of [61, -1, 2.5, 'x']) {
      await assert.rejects(com.crear({ titulo: 'Mal', cuerpo: 'Con días que no valen.', alcance: 'propia', dias_fijo }, D), /de 1 a 60/);
    }
    // Se corrige en el borrador: de fijo a como siempre.
    const { id: b } = await com.crear({ titulo: 'Borrador', cuerpo: 'Primero fijo, luego no.', alcance: 'propia', dias_fijo: '7', a_nuevos: 'si' }, D);
    await com.editar(b, { titulo: 'Borrador', cuerpo: 'Primero fijo, luego no.', alcance: 'propia', dias_fijo: '0', a_nuevos: 'no' }, D);
    const fb = await com.ficha(b, D);
    assert.deepEqual([fb.dias_fijo, fb.a_nuevos], [null, false]);
  });
}));

/** El portal de verdad en un puerto suelto, con la sesión de `quien.es`. */
async function portalDePrueba(quien) {
  const express = require('express');
  const portal = require('../modules/Portal/portal.service');
  const real = portal.quienEs;
  portal.quienEs = async () => (quien.es ? { ...persona(quien.es), nombre: 'De Prueba', pila: 'De' } : null);
  const app = express();
  app.set('view engine', 'ejs');
  app.set('views', [path.join(__dirname, '../modules/Portal/vistas'), path.join(__dirname, '../views')]);
  app.use(require('express-ejs-layouts'));
  app.locals.est = x => x;
  app.use(require('../modules/Portal/portal.controller').porDominio);
  const s = await new Promise(ok => { const x = app.listen(0, '127.0.0.1', () => ok(x)); });
  const pide = (ruta, { method = 'GET', headers = {} } = {}) => new Promise((ok, mal) => {
    http.request({ host: '127.0.0.1', port: s.address().port, path: ruta, method, headers: { Host: 'conductorestelecab.localhost', ...headers } }, res => {
      const t = [];
      res.on('data', c => t.push(c));
      res.on('end', () => ok({ estado: res.statusCode, cabeceras: res.headers, cuerpo: Buffer.concat(t) }));
    }).on('error', mal).end();
  });
  return { pide, cerrar: async () => { portal.quienEs = real; s.closeAllConnections(); await new Promise(ok => s.close(ok)); } };
}

test('el vídeo en el portal: por trozos (el iPhone), solo a quien le llegó, y queda cuándo lo puso', () => conBase(async base => {
  const { consulta, fabrica } = base;
  await montar(base, async ({ D, mandar }) => {
    const suyo = await fabrica.conductor({ nombre: 'SUYO' });
    const ajeno = await fabrica.conductor({ nombre: 'AJENO', tipo: 'ett' });
    const { id, ids: [video, foto, pdf] } = await mandar({ dias_fijo: 5 },
      [['portal.mp4', 'video/mp4', VIDEO], ['portada.jpg', 'image/jpeg', FOTO], ['norma.pdf', 'application/pdf', PDF]]);
    const de = adj => `/comunicados/${id}/documento/${adj}`;
    const como = async () => (await com.ficha(id, D)).personas.find(p => p.conductor_id === String(suyo.id));
    const quien = { es: suyo };
    const p = await portalDePrueba(quien);
    try {
      // La página: el vídeo dentro, con su portada, sin bajar nada hasta que se pone; el PDF, aparte.
      const pag = await p.pide(`/comunicados/${id}`);
      const html = pag.cuerpo.toString();
      assert.equal(pag.estado, 200, html.slice(0, 300));
      const etiqueta = html.match(/<video[^>]*>/)[0];
      assert.ok(etiqueta.includes(`src="${de(video)}"`) && etiqueta.includes(`poster="${de(foto)}"`), etiqueta);
      assert.match(etiqueta, /playsinline/);
      assert.match(etiqueta, /preload="none"/);
      assert.match(html, /Abrir norma\.pdf/);
      assert.ok(!/Abrir portal\.mp4|Abrir portada\.jpg/.test(html), 'ni el vídeo ni su portada, como documentos');
      assert.match(html, />Lo he visto<\/button>/);

      // Mirar la portada o preguntar el tamaño no es ponerlo.
      assert.equal((await p.pide(de(foto))).estado, 200);
      const cabeza = await p.pide(de(video), { method: 'HEAD' });
      assert.deepEqual([cabeza.estado, cabeza.cabeceras['content-length']], [200, String(VIDEO.length)]);
      assert.equal((await como()).video, null);

      // Lo primero que pide un iPhone: los bytes 0 y 1.
      const sonda = await p.pide(de(video), { headers: { Range: 'bytes=0-1' } });
      assert.deepEqual([sonda.estado, sonda.cabeceras['content-range'], sonda.cabeceras['content-type']], [206, `bytes 0-1/${VIDEO.length}`, 'video/mp4']);
      assert.ok(sonda.cuerpo.equals(VIDEO.subarray(0, 2)));
      assert.ok((await como()).video, 'queda cuándo lo puso');
      const medio = await p.pide(de(video), { headers: { Range: 'bytes=100000-' } });
      assert.ok(medio.estado === 206 && medio.cuerpo.equals(VIDEO.subarray(100000)));
      assert.equal((await p.pide(de(video), { headers: { Range: 'bytes=999999999-' } })).estado, 416);
      assert.ok((await p.pide(de(video))).cuerpo.equals(VIDEO), 'y entero');

      // El PDF, como siempre: no se guarda en el móvil y queda que lo abrió.
      const doc = await p.pide(de(pdf));
      assert.ok(doc.cuerpo.equals(PDF));
      assert.match(doc.cabeceras['cache-control'], /no-store/);
      assert.ok((await como()).pdf);

      // El inicio y la lista lo enseñan como vídeo.
      const lista = (await p.pide('/comunicados')).cuerpo.toString();
      assert.match(lista, /Vídeo · sin ver/);

      // A quien no le llegó no existe; ni con otro número, ni sin entrar.
      quien.es = ajeno;
      assert.equal((await p.pide(de(video))).estado, 404);
      assert.equal((await p.pide(`/comunicados/${id}`)).estado, 404);
      quien.es = suyo;
      assert.equal((await p.pide(de(999999))).estado, 404);
      quien.es = null;
      const fuera = await p.pide(de(video));
      assert.ok(fuera.estado >= 300 && !fuera.cuerpo.equals(VIDEO), `sin sesión no se sirve (${fuera.estado})`);
    } finally { await p.cerrar(); }
    // Un comunicado anulado se lleva su vídeo.
    await consulta(`UPDATE comunicado SET estado = 'anulado' WHERE id = $1`, [id]);
    assert.equal(await com.documentoEnPortal(persona(suyo), id, video), null);
  });
}));

test('antes de aplicar db/336: los de siempre van igual y uno fijo no se puede guardar', () => conBase(async base => {
  const { fabrica } = base;
  const real = columnas.hay;
  columnas.hay = async () => false;
  try {
    await montar(base, async ({ D, mandar }) => {
      const c = await fabrica.conductor({ nombre: 'DESIEMPRE' });
      await assert.rejects(com.crear({ titulo: 'Fijo', cuerpo: 'Con cinco días en el inicio.', alcance: 'propia', dias_fijo: 5 }, D), /db\/336/);
      const { id } = await mandar({ titulo: 'De siempre' }, [['portal.mp4', 'video/mp4', VIDEO]]);
      assert.equal((await com.lista(D)).conFijos, false);
      const i = await com.enInicio(persona(c));
      assert.deepEqual([i.fijos.length, i.sinLeer.map(x => x.id)], [0, [String(id)]]);
      const m = await com.abrirEnPortal(persona(c), id);
      assert.ok((await com.documentoEnPortal(persona(c), id, m.video.id)).cuerpo, 'el vídeo se ve igual');
      await com.acusar(persona(c), id, {});
      assert.equal((await com.enInicio(persona(c))).sinLeer.length, 0);
      const f = await com.ficha(id, D);
      assert.deepEqual([f.dias_fijo, f.a_nuevos, f.nuevos], [null, false, 0]);
    });
  } finally { columnas.hay = real; }
}));
