// ============================================================
// SIN DNI O NIE NO HAY ALTA (16/12/2026)
// ============================================================
// El número del documento (el campo que se escribe a mano, no la foto) es
// obligatorio para abrir un contrato, en Madrid y en Barcelona, por cualquier
// camino: el alta nueva, la vuelta desde la ficha y el Excel de Barcelona. Y
// mientras alguien esté de alta, no se puede vaciar.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-alta-sin-dni';

const con = require('../modules/Conductores/conductores.repo');
const bcn = require('../modules/Barcelona/plantilla.service');

const SIN_DNI = /DNI o NIE/;

async function rrhh(fabrica) {
  const u = await fabrica.usuario({ rol: 'oficina' });
  return { usuarioId: u.id, rol: 'oficina' };
}

test('Madrid: el alta nueva sin DNI o NIE no crea nada; con él, sí', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const antes = (await consulta(`SELECT count(*)::int AS n FROM conductor`)).rows[0].n;
  await assert.rejects(con.crear({ nombre: 'Sin', apellidos: 'Documento', telefono: '600222001', alta: '2026-12-16' }, q), SIN_DNI);
  await assert.rejects(con.crear({ nombre: 'Sin', apellidos: 'Documento', telefono: '600222001', dni_nie: '   ', alta: '2026-12-16' }, q), SIN_DNI);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor`)).rows[0].n, antes, 'no deja una ficha a medias');
  const { id } = await con.crear({ nombre: 'Con', apellidos: 'Documento', telefono: '600222002', dni_nie: '12345678Z', alta: '2026-12-16' }, q);
  assert.equal((await consulta(`SELECT empleo_vigente FROM conductor WHERE id = $1`, [id])).rows[0].empleo_vigente, true);
}));

test('Madrid: volver a dar de alta pide el DNI o NIE de la ficha', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const c = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-06-30' });
  await assert.rejects(con.darDeAlta(c.id, { alta: '2026-12-16' }, q), /Escríbelo en su ficha/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_periodo_empleo WHERE conductor_id = $1`, [c.id])).rows[0].n, 1);
  await con.actualizar(c.id, { dni_nie: 'Y1234567X' }, q);
  await con.darDeAlta(c.id, { alta: '2026-12-16' }, q);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [c.id])).rows[0].n, 1);
}));

test('Madrid: de alta, el DNI o NIE no se vacía; de baja, o sin él desde antes, se edita igual', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  const deAlta = await fabrica.conductor({ alta: '2026-01-01' });
  await con.actualizar(deAlta.id, { dni_nie: '12345678Z' }, q);
  await assert.rejects(con.actualizar(deAlta.id, { dni_nie: '' }, q), /no se puede dejar vacío/);
  await con.actualizar(deAlta.id, { dni_nie: 'Y1234567X' }, q);   // corregirlo sí

  // Quien entró sin él (el Alta rápida de antes) se sigue pudiendo editar.
  const sinEl = await fabrica.conductor({ alta: '2026-01-01' });
  await con.actualizar(sinEl.id, { email: 'sin.dni@ejemplo.es', dni_nie: '' }, q);

  const deBaja = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-06-30' });
  await con.actualizar(deBaja.id, { dni_nie: 'Z1234567R' }, q);
  await con.actualizar(deBaja.id, { dni_nie: '' }, q);
  assert.equal((await consulta(`SELECT dni_nie FROM conductor WHERE id = $1`, [deBaja.id])).rows[0].dni_nie, null);
}));

test('Barcelona: persona nueva y vuelta sin DNI o NIE, no; y de alta no se vacía', () => conBase(async ({ consulta, fabrica }) => {
  const q = await rrhh(fabrica);
  await assert.rejects(bcn.crear({ nombre: 'Sin', apellidos: 'Documento', telefono: '600222011', alta: '2026-12-16' }, q), SIN_DNI);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_telefono WHERE sufijo9 = '600222011'`)).rows[0].n, 0);

  const vuelve = Number((await consulta(
    `INSERT INTO conductor (nombre, sede) VALUES ('Vuelve Sin Documento', 'barcelona') RETURNING id`)).rows[0].id);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, origen)
                  VALUES ('barcelona', $1, 'propia', '2026-10-01', '2026-11-01', 'voluntaria', 'manual')`, [vuelve]);
  await assert.rejects(bcn.darDeAlta(vuelve, { tipo: 'propia', alta: '2026-12-16' }, q), /Escríbelo en su ficha/);

  const { id } = await bcn.crear({ nombre: 'Con', apellidos: 'Documento', telefono: '600222012', dni: '12345678Z', alta: '2026-12-16' }, q);
  await assert.rejects(bcn.actualizar(id, { dni_nie: '' }, q), /no se puede dejar vacío/);
  await bcn.actualizar(id, { dni_nie: 'Y1234567X' }, q);
}));

test('Barcelona: en el Excel, quien queda de alta sin DNI o NIE es un error de su fila; el que ya se fue, no', () => conBase(async ({ fabrica }) => {
  const q = await rrhh(fabrica);
  const ExcelJS = require('exceljs');
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Hoja1');
  ws.addRow(['Nombre', 'Apellidos', 'Teléfono', 'DNI NIE', 'Fecha de alta', 'Fecha de baja', 'Causa de baja']);
  ws.addRow(['Queda', 'De Alta', '600222021', '', '01/12/2026', '', '']);
  ws.addRow(['Ya Se', 'Fue', '600222022', '', '01/10/2026', '01/11/2026', 'Voluntaria']);
  ws.addRow(['Con', 'Documento', '600222023', '12345678Z', '01/12/2026', '', '']);
  const base64 = Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
  const previa = await bcn.previaExcel({ base64 }, q);
  assert.deepEqual(previa.filas.map(f => f.accion), ['error', 'nueva', 'nueva']);
  assert.match(previa.filas[0].errores.join(' '), SIN_DNI);
}));
