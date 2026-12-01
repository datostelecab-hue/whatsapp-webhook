// ============================================================
// EL SMS CERTIFICADO SE ABRE CON EL DNI SOLO SI ES UN DNI DE VERDAD (01/12/2026)
// ============================================================
// La ficha de pruebas lleva su teléfono como documento («640…49», nueve cifras). El SMS salió pidiendo ese «DNI» y
// la página de Mensatek no dejaba entrar: no es un DNI. Ahora, con un documento que no es un DNI o NIE válido (con su
// letra de control), el SMS se abre con el móvil, como el de quien no tiene DNI. Lo mismo para un pasaporte.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const { dniValido } = require('../services/dni');
const mensatek = require('../services/mensatek');
const parametros = require('../services/parametros');
const sms = require('../modules/RRHH/sms.service');

test('dniValido: DNI y NIE con su letra; ni teléfonos, ni pasaportes, ni letras que no tocan', () => {
  assert.equal(dniValido('12345678-z'), '12345678Z');
  assert.equal(dniValido('x1234567l'), 'X1234567L');
  assert.equal(dniValido('12345678A'), null, 'letra que no toca');
  assert.equal(dniValido('640389649'), null, 'nueve cifras: un teléfono');
  assert.equal(dniValido('PAB123456'), null, 'un pasaporte');
  assert.equal(dniValido(''), null);
  assert.equal(dniValido(null), null);
});

test('con un documento que no es un DNI, el SMS se abre con el móvil; con uno válido, con el DNI', () => conBase(async ({ consulta, fabrica }) => {
  const reales = { configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, valor: parametros.valor };
  const mandados = [];
  mensatek.configurado = () => true;
  mensatek.enviarCertificado = async x => { mandados.push(x); return { idMensaje: 4400 + mandados.length, creditos: 9 }; };
  parametros.valor = async k => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 }[k] ?? reales.valor(k));
  try {
    const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
    for (const k of ['/sms', '/sms/enviar']) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
    const D = { usuarioId: u.id, rol: 'oficina' };
    const telefono = await fabrica.conductor({ nombre: 'TELEFONO' });
    const bueno = await fabrica.conductor({ nombre: 'BUENO' });
    await consulta(`UPDATE conductor SET dni_nie = '640000049' WHERE id = $1`, [telefono.id]);
    await consulta(`UPDATE conductor SET dni_nie = '12345678-Z' WHERE id = $1`, [bueno.id]);
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34640000049', 'manual', TRUE), ($2, '+34600111020', 'manual', TRUE)`,
      [telefono.id, bueno.id]);
    const { id } = await sms.crear({ asunto: 'Prueba', mensaje: '{nombre}: aviso de prueba.', alcance: 'personas', personas: [telefono.id, bueno.id] }, D);
    assert.equal((await sms.ficha(id, D)).previa.sinDni, 1, 'la previa cuenta el que no tiene un DNI válido');
    await sms.enviar(id, D, { esperar: true });
    const de = m => mandados.find(x => x.movil === m);
    assert.equal(de('34640000049').identificar, 'MOVIL', 'el teléfono como documento: se abre con el móvil');
    assert.equal(de('34600111020').identificar, 'DNI-12345678Z');
    const destinos = (await consulta(`SELECT identificar FROM sms_destinatario WHERE envio_id = $1 ORDER BY conductor_id`, [id])).rows.map(x => x.identificar);
    assert.deepEqual(destinos.sort(), ['DNI', 'MOVIL']);
  } finally {
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar });
    parametros.valor = reales.valor;
  }
}));
