// ============================================================
// EL REQUERIMIENTO POR SMS CERTIFICADO: PARA QUÉ Y HASTA CUÁNDO (01/12/2026)
// ============================================================
// Un requerimiento llegó al móvil con «le requiere para que [qué se le pide] antes del [fecha]». Camilo: «que en el
// mensaje de requerimiento me ponga opciones de para qué (…) como regularización de nómina, regularización de horas,
// etc. Y la fecha también puesta antes de mandar». La pantalla pregunta las dos cosas y rellena los huecos; el
// servidor no guarda ni manda un texto con un hueco entre corchetes.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const mensatek = require('../services/mensatek');
const parametros = require('../services/parametros');
const sms = require('../modules/RRHH/sms.service');

async function diana({ consulta, fabrica }) {
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
  for (const k of ['/sms', '/sms/enviar']) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
  const c = await fabrica.conductor({ nombre: 'REQ' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600111010', 'manual', TRUE)`, [c.id]);
  return { D: { usuarioId: u.id, rol: 'oficina' }, c };
}

test('la plantilla trae sus motivos, y sus dos huecos', () => conBase(async (h) => {
  const { D } = await diana(h);
  const p = (await sms.lista(D)).plantillas.requerimiento;
  assert.match(p.texto, /le requiere para \[para qué\] antes del \[fecha límite\]\./);
  assert.ok(p.motivos.length >= 2);
  assert.deepEqual(p.motivos.slice(0, 2).map(m => m.etiqueta), ['Regularización de nómina', 'Regularización de horas']);
  for (const m of p.motivos) assert.ok(m.clave && m.etiqueta && /^la /.test(m.frase), m.clave);
  assert.deepEqual(sms._huecosDe(p.texto), ['[para qué]', '[fecha límite]']);
}));

test('con un hueco sin rellenar no se guarda; relleno, sí', () => conBase(async (h) => {
  const { D, c } = await diana(h);
  const p = (await sms.lista(D)).plantillas.requerimiento;
  const base = { asunto: 'Requerimiento', plantilla: 'requerimiento', alcance: 'personas', personas: [c.id] };
  await assert.rejects(sms.crear({ ...base, mensaje: p.texto }, D),
    e => e.status === 400 && /huecos sin rellenar: \[para qué\], \[fecha límite\]/.test(e.message));
  await assert.rejects(sms.crear({ ...base, mensaje: '{nombre}: le requiere para que [qué se le pide] antes del 05/12/2026.' }, D), /un hueco sin rellenar/);
  const relleno = p.texto.replace('[para qué]', p.motivos[0].frase).replace('[fecha límite]', '05/12/2026');
  const { id } = await sms.crear({ ...base, asunto: 'Requerimiento: regularización de nómina', mensaje: relleno }, D);
  assert.match((await sms.ficha(id, D)).mensaje, /le requiere para la regularización de su nómina antes del 05\/12\/2026\./);
}));

test('un borrador de antes con los huecos sin cambiar no sale', () => conBase(async (h) => {
  const reales = { configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, valor: parametros.valor };
  const mandados = [];
  mensatek.configurado = () => true;
  mensatek.enviarCertificado = async x => { mandados.push(x); return { idMensaje: 4300, creditos: 12 }; };
  parametros.valor = async k => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 }[k] ?? reales.valor(k));
  try {
    const { D, c } = await diana(h);
    const { id } = await sms.crear({ asunto: 'Req', mensaje: '{nombre}: se le requiere, sin huecos.', plantilla: 'requerimiento', alcance: 'personas', personas: [c.id] }, D);
    // Como los que se guardaron antes de esta regla.
    await h.consulta(`UPDATE sms_envio SET mensaje = '{nombre}: le requiere para que [qué se le pide] antes del [fecha].' WHERE id = $1`, [id]);
    await assert.rejects(sms.enviar(id, D, { esperar: true }), e => e.status === 409 && /antes de mandarlo/.test(e.message));
    assert.equal(mandados.length, 0);
  } finally {
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar });
    parametros.valor = reales.valor;
  }
}));
