// ============================================================
// EL BOT DE WHATSAPP, A QUIEN YA USA EL PORTAL (17/12/2026)
// ============================================================
// Camilo: «si el conductor ha entrado al portal de conductores, ya no puede volver
// a vincular vehículos o desvincular por medio de WhatsApp. El WhatsApp le va a
// decir que se vaya a su portal y allá haga todas las gestiones». Lo único que el
// bot le sigue atendiendo es «Sigo en el coche», la respuesta a la pregunta de las
// 14 h (el portal no lo tiene). Aquí la lógica del coche (services/fichaje.js) es
// de mentira; lo que se prueba es qué se le contesta a cada uno.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

// Lo que el bot «manda» por WhatsApp se queda aquí. Va ANTES de cargar el bot,
// que se queda con las funciones al cargar.
const whatsapp = require('../services/whatsapp');
let enviados;
whatsapp.enviarTexto = async (telefono, texto) => { enviados.push({ telefono, texto, botones: null }); return { ok: true }; };
whatsapp.enviarBotones = async (telefono, texto, botones) => { enviados.push({ telefono, texto, botones }); return { ok: true }; };

const fichaje = require('../services/fichaje');
const bot = require('../services/fichajeBot');

const TEL_PORTAL = '34600555001';
const TEL_SIN = '34600555002';
const TEL_OFI = '34600555003';
const FUNCIONES = ['participa', 'estado', 'iniciar', 'terminar', 'confirmarSigue', 'revisarTurnosLargos'];
const reales = {};
let personas, tocado;
const turnoDe = (telefono, nombre) => ({ telefono, nombre, matricula: '1234PRB', tipo: 'turno', inicio: 1795000000, unitId: null });

beforeEach(() => {
  enviados = []; tocado = []; personas = {};
  FUNCIONES.forEach(n => { reales[n] = fichaje[n]; });
  fichaje.participa = async tel => personas[tel] || null;
  fichaje.estado = async () => ({ abierto: false, turno: null });
  fichaje.iniciar = async () => { tocado.push('iniciar'); return { ok: false, motivo: 'sin-matricula' }; };
  fichaje.terminar = async () => { tocado.push('terminar'); return { ok: false, motivo: 'nada' }; };
});
afterEach(() => { FUNCIONES.forEach(n => { fichaje[n] = reales[n]; }); });

/** Dos conductores de alta, con su teléfono: uno ha entrado al portal y el otro no. */
async function dosConductores({ consulta, fabrica }) {
  const ana = await fabrica.conductor({ nombre: 'ANA' });
  const beto = await fabrica.conductor({ nombre: 'BETO' });
  for (const [c, tel] of [[ana, TEL_PORTAL], [beto, TEL_SIN]]) {
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, $2, 'manual', TRUE)`, [c.id, '+' + tel]);
  }
  await consulta(`INSERT INTO portal_sesion (conductor_id, huella, caduca_at, cerrada_at)
                  VALUES ($1, repeat('a', 64), now() - interval '1 day', now() - interval '2 days')`, [ana.id]);
  personas[TEL_PORTAL] = { tipo: 'turno', nombre: 'ANA', pila: 'Ana', conductorId: ana.id, sede: 'madrid' };
  personas[TEL_SIN] = { tipo: 'turno', nombre: 'BETO', pila: 'Beto', conductorId: beto.id, sede: 'madrid' };
  return { ana, beto };
}
const alPortal = m => m && m.botones === null && m.texto.includes(bot.PORTAL) && /no tienes nada habilitado/.test(m.texto);

test('quien ya entró al portal (aunque su sesión esté cerrada): la matrícula no vincula, se le manda al portal', () => conBase(async base => {
  await dosConductores(base);
  assert.equal(await bot.manejarTexto(TEL_PORTAL, '1234PRB'), true);
  assert.equal(enviados.length, 1);
  assert.ok(alPortal(enviados[0]), enviados[0].texto);
  assert.match(enviados[0].texto, /Ana/);
  assert.deepEqual(tocado, [], 'no se vincula nada');

  // Cualquier otra cosa que escriba, lo mismo.
  enviados = [];
  await bot.manejarTexto(TEL_PORTAL, 'ver mis turnos');
  assert.ok(alPortal(enviados[0]));
}));

test('y los botones del bot (desvincular, puertas, turnos, lavado…), lo mismo', () => conBase(async base => {
  await dosConductores(base);
  for (const id of ['turno_terminar', 'abrir_puertas', 'cerrar_puertas', 'ver_turnos', 'codigo_lavado', 'turno_relevo', 'turno_nolotengo:1234PRB', 'turno_iniciar']) {
    enviados = [];
    assert.equal(await bot.manejarBoton(TEL_PORTAL, id), true, id);
    assert.equal(enviados.length, 1, id);
    assert.ok(alPortal(enviados[0]), id);
  }
  assert.deepEqual(tocado, [], 'ni se desvincula ni se toca nada');
  assert.equal(await bot.manejarBoton(TEL_PORTAL, 'otra_cosa'), false, 'lo que no es del coche sigue su camino');
}));

test('quien no ha entrado al portal: el bot como siempre', () => conBase(async base => {
  await dosConductores(base);
  await bot.manejarTexto(TEL_SIN, 'hola');
  assert.equal(enviados.length, 1);
  assert.ok(!alPortal(enviados[0]));
  assert.match(enviados[0].texto, /Hola, Beto/);
  await bot.manejarTexto(TEL_SIN, '1234PRB');
  assert.deepEqual(tocado, ['iniciar'], 'su matrícula sí vincula');
}));

test('quien entra en la empresa desde el 18/12/2026 va solo por el portal aunque no haya entrado nunca (db/333)', () => conBase(async base => {
  const { consulta, fabrica } = base;
  const nuevo = await fabrica.conductor({ nombre: 'NURIA', alta: '2026-12-20' });
  const TEL_NUEVO = '34600555004';
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, $2, 'manual', TRUE)`, [nuevo.id, '+' + TEL_NUEVO]);
  personas[TEL_NUEVO] = { tipo: 'turno', nombre: 'NURIA', pila: 'Nuria', conductorId: nuevo.id, sede: 'madrid' };

  assert.equal(await bot.manejarTexto(TEL_NUEVO, '1234PRB'), true);
  assert.equal(enviados.length, 1);
  assert.ok(alPortal(enviados[0]), enviados[0].texto);
  assert.match(enviados[0].texto, /Hola, Nuria/);
  assert.match(enviados[0].texto, /Tú trabajas con el \*portal de conductores\*/, 'su texto, no el de «ya usas»');
  assert.match(enviados[0].texto, /activa los avisos/);
  assert.deepEqual(tocado, [], 'no se vincula nada');

  // Quien pasa de la ETT a propia después del 18/12 no es nuevo: el bot como siempre.
  const pasa = await fabrica.conductor({ nombre: 'PACO', alta: '2026-10-01', baja: '2026-12-19', tipo: 'ett' });
  await consulta(`INSERT INTO conductor_periodo_empleo (conductor_id, alta, tipo, jornada_horas, jornada_dias) VALUES ($1, '2026-12-20', 'propia', 40, 5)`, [pasa.id]);
  const TEL_PASA = '34600555005';
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, $2, 'manual', TRUE)`, [pasa.id, '+' + TEL_PASA]);
  personas[TEL_PASA] = { tipo: 'turno', nombre: 'PACO', pila: 'Paco', conductorId: pasa.id, sede: 'madrid' };
  enviados = [];
  await bot.manejarTexto(TEL_PASA, 'hola');
  assert.ok(!alPortal(enviados[0]), enviados[0] && enviados[0].texto);
}));

test('la oficina sin ficha y quien solo tiene que cerrar algo (ya de baja) siguen con el bot', () => conBase(async base => {
  const { ana } = await dosConductores(base);
  personas[TEL_PORTAL] = { tipo: 'turno', nombre: 'ANA', pila: 'Ana', conductorId: ana.id, soloCerrar: true };
  await bot.manejarTexto(TEL_PORTAL, 'hola');
  assert.ok(!alPortal(enviados[0]), 'de baja no entra al portal: el bot le deja cerrar');
  enviados = [];
  personas[TEL_OFI] = { tipo: 'viaje', nombre: 'Oficina', pila: 'Ofi', conductorId: null, usuarioId: 1 };
  await bot.manejarTexto(TEL_OFI, 'hola');
  assert.ok(!enviados.some(alPortal), 'la oficina, sin ficha de conductor, no tiene portal');
}));

test('va por el teléfono: si es de un conductor que ya entró al portal, al portal aunque también sea de la oficina', () => conBase(async base => {
  // Como Camilo: su número es el de su usuario («coge coches») y el de la ficha de pruebas, que ya entró.
  await dosConductores(base);
  personas[TEL_PORTAL] = { tipo: 'viaje', nombre: 'Camilo', pila: 'Camilo', conductorId: null, usuarioId: 7 };
  assert.equal(await bot.manejarTexto(TEL_PORTAL, '1234PRB'), true);
  assert.equal(enviados.length, 1);
  assert.ok(alPortal(enviados[0]), enviados[0].texto);
  assert.deepEqual(tocado, [], 'no empieza ningún viaje');

  // Si su contrato ya acabó, el portal no le deja entrar: el bot como siempre.
  enviados = [];
  await base.consulta(`UPDATE conductor_periodo_empleo SET baja = current_date - 1
                        WHERE conductor_id = (SELECT conductor_id FROM conductor_telefono WHERE sufijo9 = right($1, 9))`, [TEL_PORTAL]);
  await bot.manejarTexto(TEL_PORTAL, 'hola');
  assert.ok(!enviados.some(alPortal));
}));

test('14 h: a quien usa el portal, solo «Sigo en el coche»; lo demás, en el portal', () => conBase(async base => {
  await dosConductores(base);
  fichaje.revisarTurnosLargos = async () => [
    { tipo: 'preguntar', turno: turnoDe(TEL_PORTAL, 'ANA'), porque: 'parado-poco' },
    { tipo: 'preguntar', turno: turnoDe(TEL_SIN, 'BETO'), porque: 'parado-poco' },
    { tipo: 'cerrar', turno: turnoDe(TEL_PORTAL, 'ANA'), sinSaber: true },
  ];
  await bot.repasarTurnosLargos();
  const [a, b, cerrado] = enviados;
  assert.deepEqual(a.botones.map(x => x.id), ['turno_sigo']);
  assert.ok(a.texto.includes(bot.PORTAL));
  assert.ok(!/No tengo yo el coche/.test(a.texto));
  assert.deepEqual(b.botones.map(x => x.id).slice(0, 2), ['turno_sigo', 'turno_terminar'], 'al que no usa el portal, como siempre');
  assert.ok(!b.texto.includes(bot.PORTAL));
  assert.match(cerrado.texto, /vuelve a vincularlo en tu portal/);
  assert.ok(!/escríbeme la matrícula/.test(cerrado.texto));
}));

test('«Sigo en el coche» sí se le atiende, y se le contesta sin los botones del bot', () => conBase(async base => {
  await dosConductores(base);
  fichaje.confirmarSigue = async () => { tocado.push('sigue'); return { ok: true, horas: 2, turno: turnoDe(TEL_PORTAL, 'ANA') }; };
  assert.equal(await bot.manejarBoton(TEL_PORTAL, 'turno_sigo'), true);
  assert.deepEqual(tocado, ['sigue']);
  assert.equal(enviados.length, 1);
  assert.equal(enviados[0].botones, null, 'sin botones del bot');
  assert.match(enviados[0].texto, /Perfecto/);
  assert.ok(enviados[0].texto.includes(`desvincúlalo en tu portal: ${bot.PORTAL}`));
}));
