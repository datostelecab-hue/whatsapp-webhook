// ============================================================
// LA PLANTILLA DE BARCELONA (db/319, 02/12/2026)
// ============================================================
// Las fichas de Barcelona, con su contrato aparte (`sede_contrato`): lo que la
// base no deja, que Madrid no las vea, el alta y la baja, corregir y confirmar
// las fechas que salieron de BOLT, y el Excel de altas de RR. HH.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-barcelona';

const svc = require('../modules/Barcelona/plantilla.service');
const con = require('../modules/Conductores/conductores.repo');
const alta = require('../services/repo/alta');
const permisos = require('../services/permisos');
const db = require('../services/db');

/** Una escritura que la base tiene que rechazar, en su SAVEPOINT: así el test puede seguir. */
const rechaza = (sql, params, comprueba) => assert.rejects(db.transaccion(cli => cli.query(sql, params)), comprueba);

const EMPRESA_BCN = 329430;   // la flota de Barcelona de la base de pruebas
const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/** Una ficha de Barcelona como las que crea db/319: su contrato, su teléfono y su cuenta. */
async function deBarcelona(consulta, { nombre = 'Bcn Prueba', tel = null, alta: a = '2026-10-01', baja = null, causa = null,
  fechasDeBolt = true, uuid = null } = {}) {
  const id = Number((await consulta(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ($1, $1, 'barcelona') RETURNING id`, [nombre])).rows[0].id);
  if (tel) {
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                    VALUES ($1, $2, 'bolt', true, '2026-09-30')`, [id, tel]);
  }
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, fechas_de_bolt, origen)
                  VALUES ('barcelona', $1, 'propia', $2, $3, $4, $5, 'migracion')`, [id, a, baja, causa, fechasDeBolt]);
  if (uuid) {
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
                    VALUES ('bolt', $1, $2, 'active', $3, $4)`, [uuid, nombre, tel, EMPRESA_BCN]);
    await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen) VALUES ($1, 'barcelona', $2, 'migracion')`, [uuid, id]);
  }
  return id;
}

async function rrhh(fabrica) {
  const u = await fabrica.usuario({ rol: 'oficina' });
  return { usuarioId: u.id, rol: 'oficina' };
}

/** Un Excel en base64 con esa cabecera y esas filas. */
async function excel(cabecera, filas, hoja = 'Hoja1') {
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(hoja);
  ws.addRow(cabecera);
  filas.forEach(f => ws.addRow(f));
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
// Las columnas del Excel de altas de RR. HH. de Barcelona, tal cual.
const CAB_RRHH = ['Nombre y apellidos', 'Empresa', 'Fecha de alta', 'Motivo de alta', 'Modalidad contrato', 'DNI NIE', 'Fecha nacimiento',
  'Dirección completa', 'Código postal', 'Correo electrónico', 'Teléfono', 'Iban bancario', 'NºSS', 'Nacionalidad'];

// ── Lo que la base no deja ─────────────────────────────────────────────────

test('la base: una ficha de Barcelona no tiene contrato de Madrid', () => conBase(async ({ consulta }) => {
  const id = await deBarcelona(consulta);
  await rechaza(`INSERT INTO conductor_periodo_empleo (conductor_id, alta, tipo) VALUES ($1, '2026-11-01', 'propia')`, [id],
    /plantilla de Barcelona/);
}));

test('la base: un contrato de Barcelona no se pisa con uno de Madrid ni con otro de Barcelona', () => conBase(async ({ consulta, fabrica }) => {
  const madrid = await fabrica.conductor({ alta: '2026-01-01' });
  await rechaza(`INSERT INTO sede_contrato (sede, conductor_id, alta) VALUES ('barcelona', $1, '2026-11-01')`, [madrid.id]);
  const id = await deBarcelona(consulta, { alta: '2026-10-01' });
  await rechaza(`INSERT INTO sede_contrato (sede, conductor_id, alta) VALUES ('barcelona', $1, '2026-11-01')`, [id],
    e => e.code === '23P01');
}));

test('la base: una ficha con contratos de Madrid no pasa a ser de Barcelona', () => conBase(async ({ consulta, fabrica }) => {
  const madrid = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-03-01' });
  await rechaza(`UPDATE conductor SET sede = 'barcelona' WHERE id = $1`, [madrid.id]);
}));

// ── Madrid no las ve ───────────────────────────────────────────────────────

test('Madrid no ve las fichas de Barcelona: ni en su Plantilla, ni al buscar, ni al dar de alta', () => conBase(async ({ consulta, fabrica }) => {
  const id = await deBarcelona(consulta, { nombre: 'Solo En Barcelona', tel: '+34600111001' });
  const madrid = await fabrica.conductor({ nombre: 'Solo En Madrid' });
  const lista = await con.listar();
  assert.ok(lista.some(c => Number(c.id) === madrid.id), 'la de Madrid sí sale');
  assert.ok(!lista.some(c => Number(c.id) === id), 'la de Barcelona no sale en la Plantilla de Madrid');
  assert.equal(await con.buscarPersona({ telefono: '600111001' }), null);
  const caso = await alta.porTelefono('600111001');
  assert.equal(caso.caso, 'otra_sede');
}));

test('la Plantilla de Barcelona tiene la llave de la de Madrid', () => {
  assert.equal(permisos.claveDeRuta('/barcelona/plantilla', 'GET'), '/plantilla');
  assert.equal(permisos.claveDeRuta('/barcelona/plantilla/api/conductor/5/baja', 'POST'), '/plantilla');
});

// ── La lista y la ficha ────────────────────────────────────────────────────

test('la lista: de alta, de baja, fechas por confirmar y su plaza en el planificador', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const a = await deBarcelona(consulta, { nombre: 'Bcn Alta', tel: '+34600111002', uuid: 'U-BCN-ALTA' });
  const b = await deBarcelona(consulta, { nombre: 'Bcn Baja', alta: '2026-10-01', baja: '2026-10-20', causa: 'otra' });
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol) VALUES ('barcelona', '1234BCN', 'dia', 'U-BCN-ALTA', '2026-10-01', 'fijo')`);
  const { filas } = await svc.lista(q);
  const fa = filas.find(f => Number(f.id) === a);
  const fb = filas.find(f => Number(f.id) === b);
  assert.equal(fa.situacion, 'alta');
  assert.equal(fa.fechas_de_bolt, true);
  assert.equal(fa.plaza_matricula, '1234BCN');
  assert.equal(fa.driver_uuid, 'U-BCN-ALTA');
  assert.equal(fb.situacion, 'baja');
  assert.equal(fb.causa_baja, 'otra');
  const { ficha } = await svc.ficha(a, q);
  assert.equal(ficha.situacion, 'alta');
  assert.equal(ficha.cuentas.length, 1);
  assert.equal(ficha.plazas.length, 1);
  assert.equal(ficha.iban_cifrado, undefined, 'el IBAN cifrado no viaja a la pantalla');
  assert.equal(ficha.puede.datos, true);
}));

// ── Altas, bajas y contratos ───────────────────────────────────────────────

test('persona nueva: ficha de Barcelona y contrato; si el teléfono ya es de alguien, se dice de quién', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const { id } = await svc.crear({ nombre: 'Nueva', apellidos: 'De Barcelona', telefono: '600111003', dni: '12345678Z', tipo: 'ett', alta: '2026-12-02' }, q);
  const c = (await consulta(`SELECT sede FROM conductor WHERE id = $1`, [id])).rows[0];
  assert.equal(c.sede, 'barcelona');
  const k = (await consulta(`SELECT tipo, ett_nombre, to_char(alta, 'YYYY-MM-DD') AS alta, fechas_de_bolt FROM sede_contrato WHERE conductor_id = $1`, [id])).rows[0];
  assert.deepEqual(k, { tipo: 'ett', ett_nombre: 'GiGroup', alta: '2026-12-02', fechas_de_bolt: false });
  await assert.rejects(svc.crear({ nombre: 'Otra', telefono: '+34 600 111 003', dni: 'Y1234567X', alta: '2026-12-02' }, q), /ya es de De Barcelona, Nueva/);
}));

test('la baja pide su causa; con fecha futura queda programada y se puede cancelar', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const id = await deBarcelona(consulta, { alta: '2026-10-01' });
  await assert.rejects(svc.darDeBaja(id, { fecha: HOY() }, q), /causa/);
  await assert.rejects(svc.darDeBaja(id, { fecha: '2026-09-01', causa: 'otra' }, q), /antes de su alta/);
  const futura = masDias(HOY(), 10);
  const r = await svc.darDeBaja(id, { fecha: futura, causa: 'voluntaria' }, q);
  assert.equal(r.programada, true);
  assert.equal((await svc.ficha(id, q)).ficha.baja_programada, true);
  await svc.cancelarBaja(id, q);
  const k = (await consulta(`SELECT baja, causa_baja FROM sede_contrato WHERE conductor_id = $1`, [id])).rows[0];
  assert.deepEqual(k, { baja: null, causa_baja: null });
  await assert.rejects(svc.darDeAlta(id, { alta: HOY() }, q), /Ya tiene un contrato abierto/);
}));

test('corregir o confirmar un contrato le quita el «por confirmar»; Tráfico no puede', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const id = await deBarcelona(consulta, { alta: '2026-10-01' });
  const k = Number((await consulta(`SELECT id FROM sede_contrato WHERE conductor_id = $1`, [id])).rows[0].id);
  await assert.rejects(svc.corregirContrato(k, {}, { usuarioId: q.usuarioId, rol: 'trafico' }), /RR\. HH\./);
  await svc.corregirContrato(k, {}, q);
  let fila = (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS alta, fechas_de_bolt FROM sede_contrato WHERE id = $1`, [k])).rows[0];
  assert.deepEqual(fila, { alta: '2026-10-01', fechas_de_bolt: false });
  await svc.corregirContrato(k, { alta: '2026-10-05', tipo: 'ett', ettNombre: '' }, q);
  fila = (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS alta, tipo, ett_nombre FROM sede_contrato WHERE id = $1`, [k])).rows[0];
  assert.deepEqual(fila, { alta: '2026-10-05', tipo: 'ett', ett_nombre: 'GiGroup' });
}));

test('los datos de una ficha de Madrid no se cambian desde Barcelona', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const madrid = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-09-30' });
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, alta) VALUES ('barcelona', $1, '2026-10-01')`, [madrid.id]);
  const { ficha } = await svc.ficha(madrid.id, q);
  assert.equal(ficha.de_madrid, true);
  assert.equal(ficha.puede.datos, false);
  await assert.rejects(svc.actualizar(madrid.id, { email: 'x@y.es' }, q), /Plantilla de Madrid/);
}));

// ── El Excel de altas de RR. HH. ───────────────────────────────────────────

test('el Excel de RR. HH.: casa por teléfono, confirma el alta, entiende sus formatos y crea a los nuevos', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const id = await deBarcelona(consulta, { nombre: 'Andrei Bolt', tel: '+34600111004', alta: '2026-09-30' });
  const base64 = await excel(CAB_RRHH, [
    // Fecha de alta como número de serie de Excel (45658 = 01/01/2025), el
    // código postal y el NSS sin su cero de delante, como los guarda Excel.
    ['ANDREI LEGAL', 'TIBUS LUXURY', 45658, 'CONDUCTOR VTC', 'INDEFINIDO', 'x1234567l', 33610, 'Calle Falsa 1', 8014, 'andrei@ejemplo.es',
      600111004, 'ES91 2100 0418 4502 0005 1332', 81234567890, 'Rumana'],
    ['PERSONA NUEVA GI', 'GI GROUP', '02/12/2026', 'CONDUCTOR VTC', 'INDEFINIDO', '12345678Z', '', '', '', '', '600111005', '', '', ''],
    ['FECHA MAL', 'TIBUS LUXURY', '170/06/2026', '', '', '', '', '', '', '', '600111006', '', '', ''],
  ]);
  const previa = await svc.previaExcel({ base64 }, q);
  assert.deepEqual(previa.resumen, { leidas: 3, nuevas: 1, cambian: 1, iguales: 0, errores: 1 });
  const f1 = previa.filas[0];
  assert.equal(f1.accion, 'cambia');
  assert.equal(f1.como, 'el teléfono');
  const cambio = c => (f1.cambios.find(x => x.campo === c) || {}).ahora;
  assert.equal(cambio('Código postal'), '08014');
  assert.equal(cambio('NAF · provincia'), '08');
  assert.equal(cambio('IBAN'), '•••• 1332');
  assert.match(cambio('Contrato'), /alta 01\/01\/2025/);
  assert.equal(previa.filas[2].accion, 'error');
  assert.match(previa.filas[2].errores.join(' '), /170\/06\/2026/);
  assert.ok(!JSON.stringify(previa).includes('ES9121000418450200051332'), 'el IBAN entero no viaja a la pantalla');

  const hecho = await svc.aplicarExcel({ base64 }, q);
  assert.equal(hecho.resumen.hechas, 2);
  const c = (await consulta(`SELECT dni_nie, dni_tipo, codigo_postal, naf_provincia, naf_numero, naf_control, email, nacionalidad,
                                    to_char(fecha_nacimiento, 'YYYY-MM-DD') AS nacimiento, iban_cifrado FROM conductor WHERE id = $1`, [id])).rows[0];
  assert.equal(c.dni_nie, 'X1234567L');
  assert.equal(c.dni_tipo, 'NIE');
  assert.equal(c.codigo_postal, '08014');
  assert.deepEqual([c.naf_provincia, c.naf_numero, c.naf_control], ['08', '12345678', '90']);
  assert.equal(c.nacimiento, '1992-01-07');
  assert.equal(con.ibanEnmascarado(c.iban_cifrado), '•••• 1332');
  const k = (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS alta, fechas_de_bolt FROM sede_contrato WHERE conductor_id = $1`, [id])).rows[0];
  assert.deepEqual(k, { alta: '2025-01-01', fechas_de_bolt: false });
  const nueva = (await consulta(`SELECT c.sede, s.tipo, s.ett_nombre, to_char(s.alta, 'YYYY-MM-DD') AS alta, s.origen
                                   FROM conductor c JOIN sede_contrato s ON s.conductor_id = c.id
                                   JOIN conductor_telefono t ON t.conductor_id = c.id WHERE t.sufijo9 = '600111005'`)).rows[0];
  assert.deepEqual(nueva, { sede: 'barcelona', tipo: 'ett', ett_nombre: 'GiGroup', alta: '2026-12-02', origen: 'excel' });

  // Otra vez el mismo fichero: ya está todo puesto.
  const otra = await svc.previaExcel({ base64 }, q);
  assert.deepEqual(otra.resumen, { leidas: 3, nuevas: 0, cambian: 0, iguales: 2, errores: 1 });
}));

test('el Excel: la baja con su causa, y quien está de alta en Madrid no se toca', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const id = await deBarcelona(consulta, { nombre: 'No Entro', tel: '+34600111007', alta: '2026-10-15' });
  const madrid = await fabrica.conductor({ alta: '2026-01-01' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, '+34600111008', 'manual', true, '2026-01-01')`, [madrid.id]);
  const base64 = await excel(['Nombre', 'Apellidos', 'Teléfono', 'Fecha de alta', 'Fecha de baja', 'Causa de baja'], [
    ['No', 'Entro', '600111007', '01/12/2026', '01/12/2026', 'No se incorpora'],
    ['De', 'Madrid', '600111008', '01/11/2026', '', ''],
  ]);
  const previa = await svc.previaExcel({ base64 }, q);
  assert.equal(previa.filas[0].accion, 'cambia');
  assert.equal(previa.filas[1].accion, 'error');
  assert.match(previa.filas[1].errores.join(' '), /de alta en Madrid/);
  await svc.aplicarExcel({ base64 }, q);
  const k = (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS alta, to_char(baja, 'YYYY-MM-DD') AS baja, causa_baja FROM sede_contrato WHERE conductor_id = $1`, [id])).rows[0];
  assert.deepEqual(k, { alta: '2026-12-01', baja: '2026-12-01', causa_baja: 'no_incorpora' });
  const c = (await consulta(`SELECT nombre, apellidos, nombre_bolt FROM conductor WHERE id = $1`, [id])).rows[0];
  assert.deepEqual(c, { nombre: 'No', apellidos: 'Entro', nombre_bolt: 'No Entro' });
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM sede_contrato WHERE conductor_id = $1`, [madrid.id])).rows[0].n, 0);
}));

test('el Excel: el contrato que salió de BOLT se corrige (no se abre otro), y su baja sigue por confirmar si el fichero no la trae', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  // Sin rastro en BOLT: db/319 le puso 30/09 → 30/09; RR. HH. dice que no se incorporó el 01/12.
  const sinRastro = await deBarcelona(consulta, { nombre: 'Sin Rastro', tel: '+34600111009', alta: '2026-09-30', baja: '2026-09-30', causa: 'otra' });
  // Se fue: BOLT dice 01/10 → 04/11; RR. HH. solo trae el alta de verdad (26/06).
  const seFue = await deBarcelona(consulta, { nombre: 'Se Fue', tel: '+34600111010', alta: '2026-10-01', baja: '2026-11-04', causa: 'otra' });
  const base64 = await excel(['Nombre', 'Apellidos', 'Teléfono', 'Fecha de alta', 'Fecha de baja', 'Causa de baja', 'Iban bancario'], [
    ['Sin', 'Rastro', '600111009', '01/12/2026', '01/12/2026', 'No se incorpora', ''],
    ['Se', 'Fue', '600111010', '26/06/2026', '', '', 'ES91-2100-0418-4502-0005-1332'],
  ]);
  const previa = await svc.previaExcel({ base64 }, q);
  assert.match(previa.filas[1].cambios.find(c => c.campo === 'Contrato').ahora, /la baja sigue por confirmar/);
  assert.equal(previa.filas[1].cambios.find(c => c.campo === 'IBAN').ahora, '•••• 1332', 'el IBAN con guiones también vale');
  await svc.aplicarExcel({ base64 }, q);
  const contratos = async id => (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS alta, to_char(baja, 'YYYY-MM-DD') AS baja, causa_baja, fechas_de_bolt
                                                   FROM sede_contrato WHERE conductor_id = $1 ORDER BY alta`, [id])).rows;
  assert.deepEqual(await contratos(sinRastro), [{ alta: '2026-12-01', baja: '2026-12-01', causa_baja: 'no_incorpora', fechas_de_bolt: false }]);
  assert.deepEqual(await contratos(seFue), [{ alta: '2026-06-26', baja: '2026-11-04', causa_baja: 'otra', fechas_de_bolt: true }]);
  assert.equal((await svc.previaExcel({ base64 }, q)).resumen.iguales, 2);
}));

test('el Excel: lo que no se entiende no se pone y lo dice', () => {
  assert.equal(svc._fechaDe(45658), '2025-01-01');
  assert.equal(svc._fechaDe('7/7/26'), '2026-07-07');
  assert.equal(svc._fechaDe('2026-12-02'), '2026-12-02');
  assert.equal(svc._fechaDe('31/02/2026'), null);
  assert.equal(svc._fechaDe(new Date('2000-06-26T22:00:00Z')), '2000-06-27');
  assert.equal(svc._ibanDe('ES91 2100 0418 4502 0005 1332'), 'ES9121000418450200051332');
  assert.equal(svc._ibanDe('ES91 2100 0418 4502 0005 1333'), null);
  assert.equal(svc._telefonoDe('611 22 33 44'), '+34611223344');
  assert.equal(svc._telefonoDe('0034611223344'), '+34611223344');
  assert.equal(svc._telefonoDe('1234'), null);
  assert.ok(svc._casanNombres(svc._palabras('GARCIA JUAN'), svc._palabras('Juan Garcia')));
  assert.ok(!svc._casanNombres(svc._palabras('Juan'), svc._palabras('Juan Garcia')), 'una sola palabra no basta');
  const f = svc._limpiarFila({ nombre_completo: 'X', sexo: 'M', iban: 'ES00', codigo_postal: '123' });
  assert.equal(f.avisos.length, 3);
  assert.deepEqual(f.personales, {});
});
