// ============================================================
// SELECCIÓN Y ETT DE BARCELONA (db/320, 02/12/2026)
// ============================================================
// Las pantallas de Madrid con la sede de Barcelona, sobre las mismas tablas: lo
// que la base no deja, que cada sede vea solo lo suyo (también por el id), el
// alta de un candidato de Barcelona (su contrato de allí y su cuenta de BOLT,
// sin aviso al planificador de Madrid), la tanda de la agencia con sus zonas, y
// la ficha de alta de Barcelona.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const express = require('express');

process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-barcelona';

const seleccion = require('../modules/Seleccion/seleccion.service');
const ett = require('../modules/Seleccion/ett.service');
const cand = require('../modules/Seleccion/candidaturas.service');
const plantillaBcn = require('../modules/Barcelona/plantilla.service');
const permisos = require('../services/permisos');
const db = require('../services/db');

const EMPRESA_BCN = 329430;   // la flota de Barcelona de la base de pruebas
const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const ddmm = iso => iso.split('-').reverse().join('/');

/** Una escritura que la base tiene que rechazar, en su SAVEPOINT: así el test puede seguir. */
const rechaza = (sql, params, comprueba) => assert.rejects(db.transaccion(cli => cli.query(sql, params)), comprueba);

async function rrhh(fabrica) {
  const u = await fabrica.usuario({ rol: 'oficina' });
  return { usuarioId: u.id, rol: 'oficina' };
}

/** Un candidato de Barcelona por la puerta de Selección, con su DNI (lo mínimo para la ETT). */
async function candidatoBcn(q, { tel, nombre = 'Bcn Candidato', dni = null, canal = 'infojobs' }) {
  const r = await seleccion.abrir(tel, { nombre, canal }, q, 'barcelona');
  if (dni) await seleccion.guardar(r.id, { dni_nie: dni }, q);
  return r;
}

/** Una ficha de Madrid con su teléfono. */
async function deMadrid(consulta, fabrica, tel) {
  const m = await fabrica.conductor({ alta: '2026-01-01' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                  VALUES ($1, $2, 'manual', true, '2026-01-01')`, [m.id, tel]);
  return m;
}

// ── Lo que la base no deja ─────────────────────────────────────────────────

test('la base: una candidatura de Barcelona no lleva zona de Madrid ni entra en una tanda de la agencia de Madrid', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const r = await candidatoBcn(q, { tel: '+34600333001' });
  const bz = (await consulta(`SELECT id FROM base_zona LIMIT 1`)).rows[0];
  if (bz) {
    await rechaza(`UPDATE candidatura SET base_zona_id = $2 WHERE id = $1`, [r.id, bz.id], /no lleva una zona de Madrid/);
  }
  const tandaMadrid = (await consulta(`INSERT INTO solicitud_ett (recibida_at) VALUES (CURRENT_DATE) RETURNING id`)).rows[0].id;
  await rechaza(`UPDATE candidatura SET solicitud_id = $2 WHERE id = $1`, [r.id, tandaMadrid], /tanda de la agencia es de Madrid/);
  const zonaBcn = (await consulta(`INSERT INTO sede_zona (sede, nombre) VALUES ('barcelona', 'Zona de prueba') RETURNING id`)).rows[0].id;
  await consulta(`UPDATE candidatura SET sede_zona_id = $2 WHERE id = $1`, [r.id, zonaBcn]);
  // Y al revés: una de Madrid no lleva zona de Barcelona.
  const m = await seleccion.abrir('+34600333002', { nombre: 'Madrid Candidato' }, q);
  await rechaza(`UPDATE candidatura SET sede_zona_id = $2 WHERE id = $1`, [m.id, zonaBcn], /zona es de Barcelona/);
}));

// ── Cada sede, lo suyo ─────────────────────────────────────────────────────

test('Selección: el candidato de Barcelona nace con ficha de allí y Madrid no lo ve (ni Barcelona a los de Madrid)', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333011', nombre: 'Uno Barcelona' });
  const m = await seleccion.abrir('+34600333012', { nombre: 'Uno Madrid' }, q);
  assert.equal((await consulta(`SELECT sede FROM conductor WHERE id = $1`, [b.conductorId])).rows[0].sede, 'barcelona');
  assert.equal((await consulta(`SELECT sede FROM conductor WHERE id = $1`, [m.conductorId])).rows[0].sede, 'madrid');

  const ids = filas => filas.map(f => Number(f.id));
  const enMadrid = ids((await seleccion.lista({}, 'madrid')).filas);
  const enBarcelona = ids((await seleccion.lista({}, 'barcelona')).filas);
  assert.ok(enMadrid.includes(Number(m.id)) && !enMadrid.includes(Number(b.id)), 'Madrid ve solo lo suyo');
  assert.ok(enBarcelona.includes(Number(b.id)) && !enBarcelona.includes(Number(m.id)), 'Barcelona ve solo lo suyo');
  assert.equal(await seleccion.sedeDe(b.id), 'barcelona');
  assert.equal(await seleccion.sedeDe(m.id), 'madrid');

  // El mismo teléfono por la otra puerta: no se abre nada.
  await assert.rejects(seleccion.abrir('+34600333011', { nombre: 'X' }, q, 'madrid'), /plantilla de Barcelona: no se le abre un proceso de Madrid/);
  // Buscar su teléfono desde la otra sede dice de quién es, sin traer su candidatura.
  const desdeMadrid = await seleccion.porTelefono('600333011', 'madrid');
  assert.equal(desdeMadrid.situacion.caso, 'otra_sede');
  assert.equal(desdeMadrid.candidatura, null);
  const desdeBarcelona = await seleccion.porTelefono('600333012', 'barcelona');
  assert.equal(desdeBarcelona.situacion.caso, 'otra_sede');
  assert.equal(desdeBarcelona.candidatura, null);
  const ficha = await deMadrid(consulta, fabrica, '+34600333013');
  const t = await seleccion.porTelefono('600333013', 'barcelona');
  assert.equal(t.situacion.caso, 'otra_sede');
  assert.equal(Number(t.situacion.ficha.id), Number(ficha.id));
  await assert.rejects(seleccion.abrir('+34600333013', { nombre: 'X' }, q, 'barcelona'), /plantilla de Madrid: no se le abre un proceso de Barcelona/);

  // Mientras es candidato no está en la Plantilla de Barcelona.
  const plantilla = (await plantillaBcn.lista(q)).filas.map(f => Number(f.id));
  assert.ok(!plantilla.includes(Number(b.conductorId)), 'un candidato todavía no es de la plantilla');
}));

test('por el id tampoco: la ruta de una sede dice que no existe lo de la otra', () => conBase(async ({ fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333021' });
  const m = await seleccion.abrir('+34600333022', { nombre: 'Dos Madrid' }, q);
  const app = express();
  app.use('/seleccion', require('../modules/Seleccion/seleccion.controller').crear({ sede: 'madrid' }));
  app.use('/barcelona/seleccion', require('../modules/Seleccion/seleccion.controller').crear({ sede: 'barcelona' }));
  const srv = http.createServer(app);
  await new Promise(ok => srv.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${srv.address().port}`;
  try {
    const pide = async ruta => { const r = await fetch(url + ruta); return { estado: r.status, cuerpo: await r.json() }; };
    assert.equal((await pide(`/seleccion/api/ficha/${b.id}`)).estado, 404);
    // Escrito de otra forma tampoco: Number() se los tragaría (revisión, 02/12/2026).
    for (const raro of [`${b.id}.0`, `%2B${b.id}`, `%20${b.id}`, `0x${Number(b.id).toString(16)}`]) {
      assert.equal((await pide(`/seleccion/api/ficha/${raro}`)).estado, 404, raro);
    }
    assert.equal((await pide(`/barcelona/seleccion/api/ficha/${m.id}`)).estado, 404);
    const suya = await pide(`/barcelona/seleccion/api/ficha/${b.id}`);
    assert.equal(suya.estado, 200);
    assert.equal(Number(suya.cuerpo.id), Number(b.id));
  } finally {
    await new Promise(ok => srv.close(ok));
  }
  // Y las dos llaves son las de Madrid (lo eligió Camilo).
  assert.equal(permisos.claveDeRuta('/barcelona/seleccion/api/candidatura/1/rrhh', 'POST'), '/seleccion');
  assert.equal(permisos.claveDeRuta('/barcelona/ett/api/importar', 'POST'), '/ett');
}));

// ── El alta ────────────────────────────────────────────────────────────────

test('dar de alta a un candidato de Barcelona: su contrato de allí, su cuenta de BOLT, y nada en Madrid', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333031', nombre: 'Tres Barcelona', dni: 'X1234567L', canal: 'bolsa_ett' });
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
                  VALUES ('bolt', 'uuid-bcn-tres', 'Tres Barcelona', 'active', '+34600333031', $1)`, [EMPRESA_BCN]);
  const hoy = HOY();
  const r = await ett.pasarARRHH(b.id, { alta: hoy, jornadaHoras: '40x5', ettNombre: '' }, q);
  assert.equal(r.sede, 'barcelona');
  assert.equal(r.boltEnlazada, true);
  assert.equal(r.faltaBolt, false);
  assert.equal(r.incorporacion || null, null, 'el planificador de Madrid no se entera');

  const k = (await consulta(`SELECT tipo, ett_nombre, to_char(alta, 'YYYY-MM-DD') AS alta, jornada_horas::int AS jornada, origen, fechas_de_bolt
                               FROM sede_contrato WHERE conductor_id = $1`, [b.conductorId])).rows;
  assert.deepEqual(k, [{ tipo: 'ett', ett_nombre: 'GiGroup', alta: hoy, jornada: 40, origen: 'seleccion', fechas_de_bolt: false }]);
  const enlace = (await consulta(`SELECT driver_uuid, origen FROM sede_conductor_bolt WHERE conductor_id = $1`, [b.conductorId])).rows;
  assert.deepEqual(enlace, [{ driver_uuid: 'uuid-bcn-tres', origen: 'seleccion' }]);
  const enMadrid = async (tabla) => (await consulta(`SELECT count(*)::int AS n FROM ${tabla} WHERE conductor_id = $1`, [b.conductorId])).rows[0].n;
  assert.equal(await enMadrid('conductor_periodo_empleo'), 0);
  assert.equal(await enMadrid('incorporacion'), 0);
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [b.id])).rows[0].estado, 'alta');

  // Ya es de la plantilla de Barcelona, de alta.
  const fila = (await plantillaBcn.lista(q)).filas.find(f => Number(f.id) === Number(b.conductorId));
  assert.ok(fila, 'sale en la Plantilla de Barcelona');
  assert.equal(fila.situacion, 'alta');
  // Y dos veces no: ya tiene contrato.
  await assert.rejects(ett.pasarARRHH(b.id, { alta: hoy, jornadaHoras: '40x5' }, q), /Ya tiene un contrato abierto/);
  // Tráfico no da de alta en Barcelona.
  const b2 = await candidatoBcn(q, { tel: '+34600333032', dni: '12345678Z', canal: 'bolsa_ett' });
  await assert.rejects(ett.pasarARRHH(b2.id, { alta: hoy, jornadaHoras: '32' }, { ...q, rol: 'trafico' }), /RR\. ?HH\.|Tráfico|rol/i);
}));

// ── La agencia ─────────────────────────────────────────────────────────────

test('la ETT de Barcelona: su tanda, su zona, su Excel; Madrid no la ve ni la manda', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  await consulta(`INSERT INTO sede_zona (sede, nombre) VALUES ('barcelona', 'Zona Franca')`);
  const alta = '09/12/2026';
  const texto = [
    'FECHA\tHORA\tJORNADA\tTURNO\tNOMBRE\tDNI\tTELEFONO\tDIRECCION\tCP\tCORREO\tALTA\tJORNADA\tTURNO\tZONA',
    `05/12/2026\t10:00h\t40\tDía\tAgencia Bcn Uno\tX1234567L\t600333041\tCalle Uno 1\t08014\tuno@ejemplo.es\t${alta}\t40\tDía\tZona Franca`,
    '05/12/2026\t11:00h\t40\tNoche\tAgencia Bcn Dos\t12345678Z\t600333042\tCalle Dos 2\t08015\tdos@ejemplo.es\t\t\t\t',
  ].join('\n');
  const r = await ett.importar({ texto, referencia: 'Prueba' }, q, 'barcelona');
  assert.equal(r.creados, 2);
  const tanda = (await consulta(`SELECT sede FROM solicitud_ett WHERE id = $1`, [r.solicitudId])).rows[0];
  assert.equal(tanda.sede, 'barcelona');

  const lb = await ett.lista('barcelona');
  const uno = lb.filas.find(f => f.quien.includes('Agencia Bcn Uno') || f.nombre === 'Agencia Bcn Uno');
  assert.ok(uno, 'el candidato está en la ETT de Barcelona');
  assert.equal(uno.zona, 'Zona Franca');
  assert.ok(uno.base_zona_id, 'la zona viaja como en Madrid');
  const k = (await consulta(`SELECT base_zona_id, sede_zona_id FROM candidatura WHERE id = $1`, [uno.id])).rows[0];
  assert.equal(k.base_zona_id, null);
  assert.equal(Number(k.sede_zona_id), Number(uno.base_zona_id));
  assert.ok(lb.solicitudes.some(s => Number(s.id) === Number(r.solicitudId)));

  const lm = await ett.lista('madrid');
  assert.ok(!lm.filas.some(f => Number(f.id) === Number(uno.id)), 'Madrid no ve sus candidatos');
  assert.ok(!lm.solicitudes.some(s => Number(s.id) === Number(r.solicitudId)), 'ni su tanda');

  // A la agencia, desde su sede: con uno sin decidir, no se manda; desde Madrid, la tanda no existe.
  await assert.rejects(ett.comprobar(r.solicitudId, 'barcelona'), /Faltan 1 por decidir[\s\S]*Agencia Bcn Dos/);
  await assert.rejects(ett.comprobar(r.solicitudId, 'madrid'), /No existe esa solicitud/);
  await assert.rejects(ett.registrarEnvio(r.solicitudId, 'excel', q, 'madrid'), /No existe esa solicitud/);
  await assert.rejects(ett.importar({ texto, solicitudId: r.solicitudId }, q, 'madrid'), /No existe esa tanda/);
  const elegidos = await cand.paraETTElegidos([uno.id], 'barcelona');
  assert.equal(elegidos[0].zona, 'Zona Franca');
  assert.equal(elegidos[0].fecha_alta, alta);
  await assert.rejects(cand.paraETTElegidos([uno.id], 'madrid'), /ya no estan en la bolsa/);

  // El alta a mano, también con su sede.
  const am = await ett.altaAMano({ nombre: 'Mano', apellidos: 'Barcelona', dni: 'Y1234567X', telefono: '600333043', correo: 'mano@ejemplo.es',
    direccion: 'Calle Tres 3', cp: '08016', nacimiento: '1990-05-05' }, q, 'barcelona');
  assert.equal(am.que, 'creada');
  assert.equal((await consulta(`SELECT sede FROM solicitud_ett WHERE id = $1`, [am.solicitudId])).rows[0].sede, 'barcelona');
}));

// ── La ficha de alta ───────────────────────────────────────────────────────

test('la ficha de alta de Barcelona: TIBUS S.A, sin centro, la localidad de la persona y 1.500 € (proporcional con menos horas)', () => conBase(async ({ consulta, fabrica }) => {
  // La empresa, «TIBUS S.A» solo en Barcelona (11/12/2026): la de Madrid sigue siendo «TIBUS LUXURY».
  assert.deepEqual(seleccion._fijosDe({ sede: 'barcelona', persona_localidad: 'Badalona', persona_provincia: 'Barcelona' }),
    { empresa: 'TIBUS S.A', centro: '', localidad: 'Badalona', provincia: 'Barcelona', salario: '1.500,00' });
  assert.equal(require('../services/fichaAlta').FIJOS.empresa, 'TIBUS LUXURY');
  assert.equal(seleccion._fijosDe({ sede: 'barcelona', jornada: '32 HORAS' }).salario, '1.200,00');
  assert.equal(seleccion._fijosDe({ sede: 'madrid' }), null, 'la de Madrid, la de siempre');

  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333051', dni: 'X1234567L', canal: 'bolsa_ett' });
  await consulta(`UPDATE conductor SET localidad = 'Badalona', provincia = 'Barcelona' WHERE id = $1`, [b.conductorId]);
  await ett.pasarARRHH(b.id, { alta: '2026-12-09', jornadaHoras: '32' }, q);
  const d = await cand.paraFicha(b.id);
  assert.equal(d.sede, 'barcelona');
  assert.equal(d.persona_localidad, 'Badalona');
  assert.equal(d.fecha_inicio, ddmm('2026-12-09'), 'la fecha de inicio, la de su contrato de Barcelona');
  assert.equal(d.jornada, '32 HORAS');
  assert.equal(seleccion._fijosDe(d).salario, '1.200,00');
  // El PDF se genera con eso (sin documentos: solo la primera página).
  const pdf = await require('../services/fichaAlta').generarFichaPDF(d, [], { fijos: seleccion._fijosDe(d) });
  assert.ok(pdf.length > 1000);
}));

// ── Madrid no cambia ───────────────────────────────────────────────────────

test('Madrid no cambia: su tramo final no lleva a los de Barcelona', () => conBase(async ({ fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333061', dni: 'X1234567L', canal: 'bolsa_ett' });
  await ett.pasarARRHH(b.id, { alta: HOY(), jornadaHoras: '40x5' }, q);
  const t = await seleccion.tramoFinal();
  const todos = [...t.porTramitar, ...t.hechas, ...t.noAlta].map(x => Number(x.id));
  assert.ok(!todos.includes(Number(b.id)), 'la gestoría de Barcelona no está en el ERP');
  assert.deepEqual((await seleccion.paraLaPantalla('madrid')).catalogos.zonas.length >= 0, true);
}));

// ── Lo que encontró la revisión (02/12/2026) ───────────────────────────────

test('«Reservar plaza» del planificador de Madrid no ofrece candidatos de Barcelona', () => conBase(async ({ fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333071' });
  const m = await seleccion.abrir('+34600333072', { nombre: 'Siete Madrid' }, q);
  const ids = (await require('../modules/Planificacion/reservas.repo').enProceso()).map(x => Number(x.id));
  assert.ok(ids.includes(Number(m.conductorId)));
  assert.ok(!ids.includes(Number(b.conductorId)));
}));

test('la Plantilla de Barcelona y los candidatos: el Excel no los contrata, y quien vuelve deja su candidatura en «alta»', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333081', nombre: 'Ocho Candidato' });
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja1');
  ws.addRow(['Nombre', 'Apellidos', 'Teléfono', 'Fecha de alta']);
  ws.addRow(['Ocho', 'Candidato', '600333081', '02/12/2026']);
  const base64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const previa = await plantillaBcn.previaExcel({ base64 }, q);
  assert.equal(previa.filas[0].accion, 'error');
  assert.match(previa.filas[0].errores.join(' '), /candidato de Selección/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM sede_contrato WHERE conductor_id = $1`, [b.conductorId])).rows[0].n, 0);

  // Quien trabajó en Barcelona, se fue y vuelve a presentarse: al darle de alta
  // desde la Plantilla, su candidatura queda en «alta».
  const id = Number((await consulta(`INSERT INTO conductor (nombre, sede, dni_nie) VALUES ('Vuelve Barcelona', 'barcelona', 'Z1234567R') RETURNING id`)).rows[0].id);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, '+34600333082', 'manual', true, '2026-09-30')`, [id]);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, origen) VALUES ('barcelona', $1, 'propia', '2026-10-01', '2026-11-01', 'voluntaria', 'manual')`, [id]);
  const k = await seleccion.abrir('+34600333082', { nombre: 'Vuelve Barcelona' }, q, 'barcelona');
  assert.equal(Number(k.conductorId), id, 'sobre su misma ficha');
  await plantillaBcn.darDeAlta(id, { tipo: 'propia', alta: HOY() }, q);
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [k.id])).rows[0].estado, 'alta');
}));

test('borrar a un candidato de Barcelona con un contrato que aún no empieza: se va entero', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333091', dni: 'X1234567L', canal: 'bolsa_ett' });
  const futuro = new Date(Date.now() + 20 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  await ett.pasarARRHH(b.id, { alta: futuro, jornadaHoras: '40x5' }, q);
  const r = await seleccion.eliminar(b.id, q);
  assert.equal(r.personaBorrada, true);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor WHERE id = $1`, [b.conductorId])).rows[0].n, 0);
}));

test('en Barcelona la candidatura y el contrato dicen el mismo tipo: si cambia, se pregunta y se corrige el de allí', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const b = await candidatoBcn(q, { tel: '+34600333101', dni: 'X1234567L', canal: 'bolsa_ett' });
  await ett.pasarARRHH(b.id, { alta: HOY(), jornadaHoras: '40x5' }, q);
  await assert.rejects(seleccion.guardar(b.id, { canal: 'infojobs', tipo_contrato: 'Propia' }, q),
    e => e.conflicto && e.conflicto.puedeCorregir === true && e.conflicto.nuevo === 'propia');
  await seleccion.guardar(b.id, { canal: 'infojobs', tipo_contrato: 'Propia', corregirContrato: true }, q);
  const k = (await consulta(`SELECT tipo, ett_nombre FROM sede_contrato WHERE conductor_id = $1`, [b.conductorId])).rows;
  assert.deepEqual(k, [{ tipo: 'propia', ett_nombre: null }]);
}));
