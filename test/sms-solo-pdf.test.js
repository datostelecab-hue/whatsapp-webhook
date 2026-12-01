// ============================================================
// EL SMS CERTIFICADO, SOLO CON PDF (01/12/2026)
// ============================================================
// Camilo: «que sea obligatorio enviar solo PDFs (…) si no es PDF nunca podrá mandarlo». Un .docx se subía al SMS, el
// envío lo ignoraba en silencio y el SMS llegaba diciendo «tiene el documento en el enlace» sin enlace. Ahora:
//   · el almacén rechaza al subir lo que no es PDF (por el nombre y por el contenido: un Word renombrado tampoco);
//   · lo que no es PDF no deja mandar el SMS, y tampoco dos PDF (va uno solo);
//   · la ficha solo cuenta los PDF y dice cuáles no lo son.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Readable } = require('stream');

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'telecab-sms-pdf-test-'));
process.env.ALMACEN = 'disco';
process.env.ALMACEN_DIR = DIR;

const adjuntos = require('../services/adjuntos');
const mensatek = require('../services/mensatek');
const parametros = require('../services/parametros');
const sms = require('../modules/RRHH/sms.service');

const PDF = Buffer.from('%PDF-1.4\n% de prueba\n1 0 obj << >> endobj\ntrailer << >>\n%%EOF\n');
const WORD = Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(200, 7)]);   // un .docx es un ZIP
const ficheros = () => (fs.existsSync(DIR) ? fs.readdirSync(DIR, { recursive: true }).filter(f => fs.statSync(path.join(DIR, f)).isFile()) : []);

async function preparar({ consulta, fabrica }) {
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
  for (const k of ['/sms', '/sms/enviar']) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [u.id, k]);
  const c = await fabrica.conductor({ nombre: 'PDF' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600111009', 'manual', TRUE)`, [c.id]);
  const D = { usuarioId: u.id, rol: 'oficina' };
  const { id } = await sms.crear({ asunto: 'Sanción', mensaje: '{nombre}: tiene el documento en el enlace de este mensaje.', plantilla: 'sancion',
    alcance: 'personas', personas: [c.id] }, D);
  return { D, quien: { id: u.id, usuarioId: u.id, rol: 'oficina' }, id };
}
const sube = (quien, id, nombre, mime, buf) => adjuntos.subir({ tipo: 'sms_envio', duenoId: String(id), nombre, mime, cuerpo: Readable.from([buf]), quien });

test('al subir: un Word no entra, ni con nombre de PDF; un PDF de verdad, sí', () => conBase(async (h) => {
  const { quien, id } = await preparar(h);
  const antes = ficheros().length;
  await assert.rejects(sube(quien, id, 'Formato_Baja.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', WORD),
    e => e.status === 415 && /«Formato_Baja\.docx» no es un PDF: aquí solo se puede adjuntar PDF/.test(e.message));
  await assert.rejects(sube(quien, id, 'renombrado.pdf', 'application/pdf', WORD), e => e.status === 415, 'por el contenido');
  await assert.rejects(sube(quien, id, 'corto.pdf', 'application/pdf', Buffer.from('%P')), e => e.status === 415, 'más corto que «%PDF-»');
  assert.equal(ficheros().length, antes, 'no se ha guardado nada en el almacén');
  assert.equal((await h.consulta(`SELECT count(*)::int AS n FROM adjunto WHERE dueno_tipo = 'sms_envio' AND dueno_id = $1`, [String(id)])).rows[0].n, 0);
  const a = await sube(quien, id, 'carta.pdf', 'application/pdf', PDF);
  assert.ok(a.id);
  // La pantalla sabe qué admite.
  assert.deepEqual(adjuntos.tiposDe('sms_envio'), { mimes: ['application/pdf'], texto: 'PDF' });
  assert.equal(adjuntos.tiposDe('comunicado'), null, 'los demás dueños, como siempre');
}));

test('al mandar: lo que no es PDF (de antes) no deja mandarlo, ni dos PDF; con uno, sale con él', () => conBase(async (h) => {
  const reales = { configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, cargar: mensatek.cargarPdf, valor: parametros.valor };
  const mandados = [];
  const subidos = [];
  mensatek.configurado = () => true;
  mensatek.enviarCertificado = async x => { mandados.push(x); return { idMensaje: 4242, creditos: 12 }; };
  mensatek.cargarPdf = async x => { subidos.push(x); return x.nombre; };
  parametros.valor = async k => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 }[k] ?? reales.valor(k));
  try {
    const { D, quien, id } = await preparar(h);
    // Un Word que se subió antes de esta regla: entra a mano, como estaría en la base.
    const w = (await h.consulta(`INSERT INTO adjunto (dueno_tipo, dueno_id, almacen, ruta, nombre, mime, bytes, sha256)
       VALUES ('sms_envio', $1, 'disco', 'pruebas/word.docx', 'Formato_Baja.docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 10, repeat('a', 64))
       RETURNING id`, [String(id)])).rows[0].id;
    let f = await sms.ficha(id, D);
    assert.deepEqual([f.pdfs, f.noPdf], [0, ['Formato_Baja.docx']], 'no cuenta como PDF, y se dice');
    await assert.rejects(sms.enviar(id, D, { esperar: true }), e => e.status === 409 && /«Formato_Baja\.docx» no es un PDF/.test(e.message));
    assert.equal(mandados.length, 0, 'no ha salido nada');

    // Fuera el Word; dos PDF tampoco (va uno solo).
    await adjuntos.anular(w, 'No es un PDF: fuera', quien);
    await sube(quien, id, 'carta.pdf', 'application/pdf', PDF);
    const otro = await sube(quien, id, 'otra.pdf', 'application/pdf', PDF);
    await assert.rejects(sms.enviar(id, D, { esperar: true }), e => e.status === 409 && /Hay 2 PDF/.test(e.message));

    // Con uno solo, sale: el PDF, antes, a la biblioteca de Mensatek, y el SMS lo cita.
    await adjuntos.anular(otro.id, 'Sobra: va uno solo', quien);
    f = await sms.ficha(id, D);
    assert.deepEqual([f.pdfs, f.noPdf], [1, []]);
    await sms.enviar(id, D, { esperar: true });
    assert.equal(mandados.length, 1);
    assert.equal(subidos.length, 1);
    assert.equal(Buffer.from(subidos[0].base64, 'base64').subarray(0, 5).toString('latin1'), '%PDF-', 'se sube el PDF');
    assert.match(subidos[0].nombre, /^Telecab\d{1,4}\.pdf$/);
    assert.equal(mandados[0].fichero, subidos[0].nombre, 'y el SMS lo cita por su nombre');
  } finally {
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar, cargarPdf: reales.cargar });
    parametros.valor = reales.valor;
  }
}));

test('sin documento, el SMS de solo texto se sigue pudiendo mandar', () => conBase(async (h) => {
  const reales = { configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, valor: parametros.valor };
  const mandados = [];
  mensatek.configurado = () => true;
  mensatek.enviarCertificado = async x => { mandados.push(x); return { idMensaje: 4243, creditos: 9 }; };
  parametros.valor = async k => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 }[k] ?? reales.valor(k));
  try {
    const { D, id } = await preparar(h);
    await sms.enviar(id, D, { esperar: true });
    assert.equal(mandados.length, 1);
    assert.equal(mandados[0].fichero, null, 'sin PDF, nada que citar');
  } finally {
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar });
    parametros.valor = reales.valor;
  }
}));
