// ============================================================
// LOS AVISOS DEL PORTAL Y QUIÉN VA SOLO POR EL PORTAL (db/333, 18/12/2026)
// ============================================================
// Camilo: los turnos llegan también como aviso del portal; por ahora por las dos
// vías, y quien entra desde el 18/12/2026, SOLO por el portal (ni turnos por
// WhatsApp ni bot). Se prueba:
//   · quién va solo por el portal (pasar de la ETT a propia no es entrar);
//   · cómo está cada uno con el portal, para Plantilla;
//   · los avisos de un conductor: con su sesión del portal, y solo mientras siga abierta;
//   · el aviso de turnos por sus canales: al de solo portal no le sale WhatsApp,
//     y si no tiene los avisos activados queda «sin-portal».
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

const webpush = require('web-push');
const push = require('../services/notificacionesPush');
const canal = require('../modules/Portal/canal.service');

const VAPID = webpush.generateVAPIDKeys();
async function conClaves(fn) {
  const antes = { p: process.env.VAPID_PUBLICA, s: process.env.VAPID_PRIVADA };
  process.env.VAPID_PUBLICA = VAPID.publicKey;
  process.env.VAPID_PRIVADA = VAPID.privateKey;
  try { return await fn(); } finally {
    if (antes.p === undefined) delete process.env.VAPID_PUBLICA; else process.env.VAPID_PUBLICA = antes.p;
    if (antes.s === undefined) delete process.env.VAPID_PRIVADA; else process.env.VAPID_PRIVADA = antes.s;
  }
}

/** Un «navegador» con su suscripción. */
function navegador() {
  const ecdh = crypto.createECDH('prime256v1');
  ecdh.generateKeys();
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/${crypto.randomBytes(12).toString('hex')}`,
    keys: { p256dh: ecdh.getPublicKey().toString('base64url'), auth: crypto.randomBytes(16).toString('base64url') },
  };
}

/** Una sesión del portal para ese conductor. → su id */
async function sesionPortal(consulta, conductorId, { cerrada = false } = {}) {
  const r = await consulta(
    `INSERT INTO portal_sesion (conductor_id, huella, caduca_at, cerrada_at)
     VALUES ($1, $2, now() + interval '30 days', ${cerrada ? 'now()' : 'NULL'}) RETURNING id`,
    [conductorId, crypto.randomBytes(32).toString('hex')]);
  return String(r.rows[0].id);
}

/** Lo que se manda a los servicios de avisos, sin salir de aquí. */
async function conPushDeMentira(fn) {
  const enviadas = [];
  const send = webpush.sendNotification;
  webpush.sendNotification = async (sub, cuerpo) => { enviadas.push({ endpoint: sub.endpoint, aviso: JSON.parse(cuerpo) }); return { statusCode: 201 }; };
  try { return await conClaves(() => fn(enviadas)); } finally { webpush.sendNotification = send; }
}

/** Meta de mentira: apunta lo que se le pide y dice que sí. */
async function conMetaDeMentira(fn) {
  const llamadas = [];
  const original = global.fetch;
  global.fetch = async (url, op) => {
    llamadas.push({ url: String(url), cuerpo: op && op.body ? JSON.parse(op.body) : null });
    return { ok: true, status: 200, json: async () => ({ messages: [{ id: 'wamid.PRUEBA' + llamadas.length }] }) };
  };
  try { return await fn(llamadas); } finally { global.fetch = original; }
}

// ── Quién va solo por el portal ─────────────────────────────────────────────

test('desde cuándo trabaja sin cortes: pasar de la ETT a propia no es entrar; volver tras irse, sí', () => {
  const ini = canal.inicioSinCortes;
  assert.equal(ini([{ alta: '2026-12-20', baja: null }], '2026-12-18'), '2026-12-20', 'entra el 20 (aún no ha empezado)');
  assert.equal(ini([{ alta: '2026-11-01', baja: '2026-12-19' }, { alta: '2026-12-20', baja: null }], '2026-12-21'), '2026-11-01',
    'de la ETT a propia sin hueco: desde la ETT');
  assert.equal(ini([{ alta: '2026-11-01', baja: '2026-12-20' }, { alta: '2026-12-20', baja: null }], '2026-12-21'), '2026-11-01',
    'cierra y abre el mismo día');
  assert.equal(ini([{ alta: '2025-01-01', baja: '2025-06-30' }, { alta: '2026-12-21', baja: null }], '2026-12-21'), '2026-12-21',
    'se fue y vuelve: desde la vuelta');
  assert.equal(ini([{ alta: '2026-12-19', baja: '2027-01-31' }], '2026-12-21'), '2026-12-19', 'con la baja programada sigue de alta');
  assert.equal(ini([{ alta: '2025-01-01', baja: '2025-06-30' }], '2026-12-21'), null, 'sin contrato abierto');
  assert.equal(ini([], '2026-12-21'), null);

  assert.equal(canal.SOLO_PORTAL_DESDE, '2026-12-18');
  assert.equal(canal.esSoloPortal('2026-12-18'), true);
  assert.equal(canal.esSoloPortal('2026-12-17'), false);
  assert.equal(canal.esSoloPortal(null), false);
});

test('soloPortal y soloPortalPorTelefono, con los contratos de la base', () => conBase(async ({ fabrica, consulta }) => {
  const viejo = await fabrica.conductor({ nombre: 'Viejo', alta: '2025-03-01' });
  const nuevo = await fabrica.conductor({ nombre: 'Nuevo Nuevísimo', alta: '2026-12-20' });
  const pasa = await fabrica.conductor({ nombre: 'Pasa', alta: '2026-10-01', baja: '2026-12-19', tipo: 'ett' });
  await consulta(`INSERT INTO conductor_periodo_empleo (conductor_id, alta, tipo, jornada_horas, jornada_dias)
                  VALUES ($1, '2026-12-20', 'propia', 40, 5)`, [pasa.id]);

  const solo = await canal.soloPortal([viejo.id, nuevo.id, pasa.id, 'basura', null]);
  assert.deepEqual([...solo], [String(nuevo.id)]);
  assert.deepEqual([...(await canal.soloPortal([]))], []);

  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                  VALUES ($1, '+34600111333', 'manual', TRUE, '2026-01-01'), ($2, '+34600111444', 'manual', TRUE, '2026-01-01')`,
  [nuevo.id, viejo.id]);
  assert.deepEqual(await canal.soloPortalPorTelefono('34600111333'), { id: String(nuevo.id), pila: 'Nuevo' });
  assert.equal(await canal.soloPortalPorTelefono('34600111444'), null, 'el de siempre sigue con el bot');
  assert.equal(await canal.soloPortalPorTelefono('34699999999'), null, 'un teléfono que no es de nadie');
}));

test('cómo está cada uno con el portal: con avisos, sin avisos, sin entrar o no puede entrar', () => conBase(async ({ fabrica, consulta }) => {
  const conAvisos = await fabrica.conductor({ nombre: 'Avisos', alta: '2025-01-01' });
  const entra = await fabrica.conductor({ nombre: 'Entra', alta: '2025-01-01' });
  const nunca = await fabrica.conductor({ nombre: 'Nunca', alta: '2025-01-01' });
  const sinDni = await fabrica.conductor({ nombre: 'SinDni', alta: '2026-12-20' });
  await consulta(`UPDATE conductor SET dni_nie = 'X' || lpad(id::text, 7, '0') || 'P', email = 'prueba@example.com' WHERE id = ANY($1::bigint[])`,
    [[conAvisos.id, entra.id, nunca.id]]);
  await consulta(`UPDATE conductor SET email = 'prueba@example.com' WHERE id = $1`, [sinDni.id]);

  const s1 = await sesionPortal(consulta, conAvisos.id);
  await push.activarConductor({ id: String(conAvisos.id), sesionId: s1 }, navegador(), 'Chrome en Android');
  await sesionPortal(consulta, entra.id);
  await sesionPortal(consulta, nunca.id, { cerrada: true });

  const e = await canal.estadoPortal([conAvisos.id, entra.id, nunca.id, sinDni.id]);
  const resumen = id => { const x = e.get(String(id)); return [x.estado, x.falta, x.soloPortal]; };
  assert.deepEqual(resumen(conAvisos.id), ['avisos', null, false]);
  assert.deepEqual(resumen(entra.id), ['sin_avisos', null, false]);
  assert.deepEqual(resumen(nunca.id), ['sin_entrar', null, false], 'entró, pero cerró la sesión');
  assert.deepEqual(resumen(sinDni.id), ['no_puede', 'DNI', true]);
}));

// ── Los avisos de un conductor ──────────────────────────────────────────────

test('los avisos del conductor van con su sesión del portal: sin sesión no se activan; cerrada, no le llegan', () => conBase(async ({ fabrica, consulta }) => {
  const ana = await fabrica.conductor({ nombre: 'Ana', alta: '2025-01-01' });
  const id = String(ana.id);
  const sesion = await sesionPortal(consulta, ana.id);
  const movil = navegador();

  await assert.rejects(push.activarConductor({ id }, movil, null), e => e.status === 409);
  await assert.rejects(push.activarConductor(null, movil, null), e => e.status === 401);
  await assert.rejects(push.activarConductor({ id, sesionId: sesion }, { ...movil, endpoint: 'https://127.0.0.1/x' }, null), e => e.status === 400);
  const { id: subId } = await push.activarConductor({ id, sesionId: sesion }, movil, 'Chrome en Android');
  assert.deepEqual([...(await push.conductoresConAvisos([id]))], [id]);
  assert.deepEqual(await push.confirmarConductor({ id, sesionId: sesion }, movil), { estado: 'ok', id: subId });

  await conPushDeMentira(async enviadas => {
    const r = await push.enviarAConductores([id, id], { titulo: 'Tus turnos', cuerpo: 'Toca para verlos.', url: '/turnos', etiqueta: 'turnos' });
    assert.deepEqual([r.dispositivos, r.enviados, r.porConductor.get(id)], [1, 1, 1]);
    assert.deepEqual([enviadas[0].endpoint, enviadas[0].aviso.titulo, enviadas[0].aviso.url], [movil.endpoint, 'Tus turnos', '/turnos']);

    // «Salir» cierra la sesión: ese móvil deja de recibir.
    await consulta('UPDATE portal_sesion SET cerrada_at = now() WHERE id = $1', [sesion]);
    const r2 = await push.enviarAConductores([id], { titulo: 'Tus turnos' });
    assert.deepEqual([r2.dispositivos, r2.enviados, r2.porConductor.has(id)], [0, 0, false]);
    assert.deepEqual([...(await push.conductoresConAvisos([id]))], []);
  });

  // Quitarlos: confirmar ya no los resucita.
  const otra = await sesionPortal(consulta, ana.id);
  assert.deepEqual(await push.quitarConductor({ id }, { endpoint: movil.endpoint }), { quitadas: 1 });
  assert.deepEqual(await push.confirmarConductor({ id, sesionId: otra }, movil), { estado: 'no-esta' });
}));

// ── El aviso de turnos por sus canales ──────────────────────────────────────

test('el aviso de turnos: al de solo portal le llega por el portal y no por WhatsApp; sin avisos activados, «sin-portal»', () => conBase(async ({ fabrica, consulta }) => {
  const cobertura = require('../modules/Planificacion/cobertura.service');
  const avisos = require('../modules/Planificacion/avisos.repo');
  const nuevo = await fabrica.conductor({ nombre: 'Nuevo', alta: '2026-12-20' });
  const viejo = await fabrica.conductor({ nombre: 'Viejo', alta: '2025-01-01' });
  const lunes = '2026-12-21';
  const entrada = (c, telefono) => ({ id: String(c.id), nombre: c.nombre, telefono });

  await conMetaDeMentira(async meta => {
    await conPushDeMentira(async enviadas => {
      // Solo portal y sin avisos: nada sale, y queda apuntado.
      const r0 = await cobertura.avisarPorSusCanales(entrada(nuevo, '+34600222111'), { lunes, huella: 'h1', semana: 0, soloPortal: true });
      assert.deepEqual([r0.ok, r0.resultado, r0.portal], [false, 'sin-portal', false]);
      assert.match(r0.error, /solo recibe los turnos por el portal/);
      assert.equal(meta.length, 0, 'a quien va solo por el portal no se le manda WhatsApp');

      // Activa los avisos: le llega por el portal, y sigue sin WhatsApp.
      await push.activarConductor({ id: String(nuevo.id), sesionId: await sesionPortal(consulta, nuevo.id) }, navegador(), null);
      const r1 = await cobertura.avisarPorSusCanales(entrada(nuevo, '+34600222111'), { lunes, huella: 'h1', semana: 0, soloPortal: true });
      assert.deepEqual([r1.ok, r1.resultado, r1.via, r1.detalle, r1.portal], [true, 'ok', 'portal', 'solo portal', true]);
      assert.deepEqual([enviadas.length, enviadas[0].aviso.titulo, enviadas[0].aviso.url], [1, 'Tus turnos', '/turnos']);
      assert.equal(meta.length, 0);

      // Si ya se le avisó esa semana con otra huella: «Cambios en tus turnos».
      await avisos.registrar({ conductorId: nuevo.id, semanaLunes: lunes, huella: 'h1', resultado: 'ok', detalle: 'solo portal' });
      await cobertura.avisarPorSusCanales(entrada(nuevo, '+34600222111'), { lunes, huella: 'h2', semana: 0, soloPortal: true });
      assert.equal(enviadas[1].aviso.titulo, 'Cambios en tus turnos');

      // El de siempre: su WhatsApp, y el portal si lo tiene.
      const r2 = await cobertura.avisarPorSusCanales(entrada(viejo, '+34600222333'), { lunes, huella: 'x', semana: 1, soloPortal: false });
      assert.deepEqual([r2.ok, r2.resultado, r2.via, r2.portal, r2.detalle], [true, 'ok', 'plantilla', false, 'plantilla']);
      assert.equal(meta.filter(m => /graph\.facebook\.com/.test(m.url)).length, 1, 'su plantilla de turnos');
      await push.activarConductor({ id: String(viejo.id), sesionId: await sesionPortal(consulta, viejo.id) }, navegador(), null);
      const r3 = await cobertura.avisarPorSusCanales(entrada(viejo, '+34600222333'), { lunes, huella: 'x', semana: 1, soloPortal: false });
      assert.deepEqual([r3.ok, r3.portal, r3.detalle], [true, true, 'plantilla · portal']);
      assert.match(enviadas[enviadas.length - 1].aviso.cuerpo, /semana del 21\/12/);

      // Sin teléfono pero con el portal: le llega por el portal.
      const r4 = await cobertura.avisarPorSusCanales(entrada(viejo, null), { lunes, huella: 'x', semana: 1, soloPortal: false });
      assert.deepEqual([r4.ok, r4.resultado, r4.detalle], [true, 'ok', 'portal (sin teléfono)']);
    });
  });

  // El libro de avisos guarda el «sin-portal» (db/333).
  await avisos.registrar({ conductorId: nuevo.id, semanaLunes: lunes, huella: 'h3', resultado: 'sin-portal', detalle: 'solo portal: no tiene los avisos activados' });
  const ult = (await consulta(`SELECT resultado FROM aviso_turnos WHERE conductor_id = $1 ORDER BY id DESC LIMIT 1`, [nuevo.id])).rows[0];
  assert.equal(ult.resultado, 'sin-portal');
}));
