// ============================================================
// MENSATEK: EL PDF VA A SU BIBLIOTECA Y EL SMS SOLO LO CITA (01/12/2026)
// ============================================================
// El PDF iba entero dentro del texto del SMS, «(BASE64:2:…)», y con uno de 1 MB Mensatek contestó «The message
// length exceeds the maximum allowed for SMS». Ahora se sube antes con CargarFichero (con Autoborrado) y el SMS lo
// cita con «(FILE:2:nombre.pdf)», como dice su documentación. Sin base de datos ni modo pruebas: se mira qué se le
// manda a Mensatek, con su fetch sustituido.
'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.MENSATEK_USUARIO = 'u'.repeat(32);
process.env.MENSATEK_API_KEY = 'k'.repeat(32);
delete process.env.MODO_PRUEBAS;
const mensatek = require('../services/mensatek');

const PDF64 = Buffer.from('%PDF-1.4\n' + 'x'.repeat(5000)).toString('base64');
const EMISOR = { contacto: 'EMPRESA', telContacto: '910000000', cif: 'B00000000', remitente: 'PRUEBAS' };

function conFetch(respuestas, fn) {
  const real = global.fetch;
  const pedidas = [];
  global.fetch = async (url, op) => {
    const funcion = String(url).split('/').pop();
    pedidas.push({ funcion, cuerpo: JSON.parse(op.body) });
    const r = respuestas[funcion];
    return new Response(JSON.stringify([typeof r === 'function' ? r() : r]), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return Promise.resolve(fn(pedidas)).finally(() => { global.fetch = real; });
}

test('el PDF se sube a la biblioteca y el SMS lo cita: el texto se queda corto', () => conFetch({
  CargarFichero: { Res: 1, Nombre: 'Telecab7.pdf', Cred: 100 },
  EnviarSMSCERTIFICADO: { Res: 1, idMensaje: 555, CreditosUsados: 12 },
}, async (pedidas) => {
  const nombre = await mensatek.cargarPdf({ nombre: 'Telecab7.pdf', base64: PDF64 });
  assert.equal(nombre, 'Telecab7.pdf');
  const r = await mensatek.enviarCertificado({ movil: '600111222', mensaje: 'Hola: tiene el documento en el enlace.', referencia: 'tc-7',
    identificar: 'DNI-12345678Z', fichero: nombre, ...EMISOR });
  assert.equal(r.idMensaje, 555);
  const [carga, envio] = pedidas;
  assert.equal(carga.funcion, 'CargarFichero');
  assert.deepEqual([carga.cuerpo.Nombre, carga.cuerpo.Tipo, carga.cuerpo.Autoborrado, carga.cuerpo.Contenido], ['Telecab7.pdf', 'BASE64', 'Si', PDF64]);
  assert.equal(envio.funcion, 'EnviarSMSCERTIFICADO');
  assert.equal(envio.cuerpo.Mensaje, 'Hola: tiene el documento en el enlace. (FILE:2:Telecab7.pdf)');
  assert.ok(!/BASE64/.test(envio.cuerpo.Mensaje), 'el PDF ya no va dentro del texto');
  assert.equal(envio.cuerpo.Links, 1);
}));

test('sin PDF, el SMS va solo con su texto', () => conFetch({ EnviarSMSCERTIFICADO: { Res: 1, idMensaje: 556 } }, async (pedidas) => {
  await mensatek.enviarCertificado({ movil: '600111222', mensaje: 'Solo texto.', referencia: 'tc-8', ...EMISOR });
  assert.equal(pedidas.length, 1);
  assert.equal(pedidas[0].cuerpo.Mensaje, 'Solo texto.');
  assert.equal(pedidas[0].cuerpo.Links, undefined);
}));

test('el nombre de la biblioteca: letras y números, y como mucho 15 con «.pdf»', async () => {
  for (const malo of ['Telecab1234567.pdf', 'con espacio.pdf', 'doc.docx', '']) {
    await assert.rejects(mensatek.cargarPdf({ nombre: malo, base64: PDF64 }), /no válido/, malo);
  }
});

test('los errores, en español: los de subir no son los de enviar, y los que pasarían con todos lo dicen', async () => {
  await conFetch({ CargarFichero: { Res: -16 } }, () => assert.rejects(mensatek.cargarPdf({ nombre: 'Telecab9.pdf', base64: PDF64 }),
    e => /demasiado grande/.test(e.message) && e.paraTodos === true));
  await conFetch({ CargarFichero: { Res: -18 } }, () => assert.rejects(mensatek.cargarPdf({ nombre: 'Telecab9.pdf', base64: PDF64 }),
    e => /cuenta de Mensatek es de pruebas/.test(e.message) && e.paraTodos === true));
  await conFetch({ EnviarSMSCERTIFICADO: { Res: -16 } }, () => assert.rejects(
    mensatek.enviarCertificado({ movil: '600111222', mensaje: 'x', referencia: 'r', fichero: 'Telecab9.pdf', ...EMISOR }),
    e => /no está en la biblioteca/.test(e.message) && !e.paraTodos));
  await conFetch({ EnviarSMSCERTIFICADO: { Res: -3, Error: 'The message length exceeds the maximum allowed for SMS.' } }, () => assert.rejects(
    mensatek.enviarCertificado({ movil: '600111222', mensaje: 'x', referencia: 'r', ...EMISOR }),
    e => /^El mensaje es demasiado largo para Mensatek/.test(e.message)));
});
