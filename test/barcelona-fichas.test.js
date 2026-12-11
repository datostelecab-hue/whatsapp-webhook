// ============================================================
// LAS FICHAS DE BARCELONA, COMO LAS DE MADRID (02/12/2026)
// ============================================================
// Camilo: «prosigamos con todas las fichas, ¿ya están hechas para recibir datos
// como en Madrid?». Lo que les faltaba: qué le falta a cada una (la regla de
// Madrid), las fechas del carné en «Datos personales», corregir un documento,
// la foto, la ficha de alta en PDF, «Pasar a propia» y el historial de cambios.
// Drive es de mentira: aquí se prueba el ERP, no Google.
'use strict';

process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-las-pruebas';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../modules/Barcelona/plantilla.service');
const con = require('../modules/Conductores/conductores.repo');
const drive = require('../services/drive');
const seleccion = require('../modules/Seleccion/seleccion.service');

// Una imagen de verdad (1×1 PNG): la ficha de alta mete los papeles en el PDF.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

function driveDeMentira(t) {
  const orig = { subir: drive.subir, borrar: drive.borrar, descargar: drive.descargar };
  const guardados = new Map();
  let n = 0;
  drive.subir = async (carpeta, { nombre, mime, base64 }) => {
    const id = `falso-${++n}`;
    guardados.set(id, { nombre, mime, bytes: Buffer.from(base64, 'base64') });
    return { id, webViewLink: null, size: guardados.get(id).bytes.length, mimeType: mime };
  };
  drive.borrar = async id => { guardados.delete(id); };
  drive.descargar = async id => ({ bytes: guardados.get(id).bytes, mime: guardados.get(id).mime });
  t.after(() => Object.assign(drive, orig));
  return guardados;
}

const rrhh = async fabrica => ({ usuarioId: (await fabrica.usuario({ rol: 'oficina' })).id, rol: 'oficina' });

/** Una ficha de Barcelona con su contrato (por defecto, de BOLT «por confirmar»). */
async function deBarcelona(consulta, { nombre = 'Ana Bcn', dni = 'X1234567L', tipo = 'propia', alta = '2026-10-01', baja = null } = {}) {
  const id = Number((await consulta(`INSERT INTO conductor (nombre, nombre_bolt, sede, dni_nie) VALUES ($1, $1, 'barcelona', $2) RETURNING id`, [nombre, dni])).rows[0].id);
  const k = Number((await consulta(
    `INSERT INTO sede_contrato (sede, conductor_id, tipo, ett_nombre, alta, baja, causa_baja, fechas_de_bolt, origen)
     VALUES ('barcelona', $1, $2, $3, $4, $5, $6, true, 'migracion') RETURNING id`,
    [id, tipo, tipo === 'ett' ? 'GiGroup' : null, alta, baja, baja ? 'voluntaria' : null])).rows[0].id);
  return { id, contratoId: k };
}

/** Todo lo que piden la ficha de alta y el paso a propia: datos, teléfono, IBAN y papeles. */
async function completar(consulta, id, q, { sinPenales = false } = {}) {
  await consulta(
    `UPDATE conductor SET apellidos = 'Pruebas Bcn', estado_civil = 'Soltera', fecha_nacimiento = '1990-05-04', sexo = 'Mujer',
            email = 'ana@ejemplo.test', nombre_ss = 'ANA PRUEBAS BCN', via_tipo = 'C', via_nombre = 'Inventada', via_numero = '1',
            codigo_postal = '08001', localidad = 'Barcelona', provincia = 'Barcelona',
            naf_provincia = '08', naf_numero = '12345678', naf_control = '90'
      WHERE id = $1`, [id]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, '+34600000001', 'manual', true, CURRENT_DATE)`, [id]);
  await con.guardarIban(id, 'ES9121000418450200051332', q);
  for (const tipo of ['dni', 'permiso', 'cuenta', 'vida_laboral', ...(sinPenales ? [] : ['penales'])]) {
    await svc.subirDocumento({ conductorId: id, tipo, nombre: `${tipo}.png`, mime: 'image/png', base64: PNG,
      ...(tipo === 'permiso' ? { fechaEmision: '2019-10-07', fechaCaduca: '2029-10-07' } : {}) }, q);
  }
}

test('qué le falta a cada ficha: la regla de Madrid, sin el legajo, y nada a quien ya no está', () => {
  const h = svc._huecosDe;
  const base = { situacion: 'alta', driver_uuid: null, telefono: null, dni_nie: null, tipo: 'propia', nombre_ss: null, email: null, docs_faltan: ['DNI'] };
  assert.deepEqual(h(base), ['cuenta de BOLT', 'teléfono', 'DNI', 'nombre de la Seguridad Social', 'correo', 'DNI']);
  assert.deepEqual(h({ ...base, tipo: 'ett', docs_faltan: [] }), ['cuenta de BOLT', 'teléfono', 'DNI'], 'a la ETT no se le pide la ficha legal');
  assert.deepEqual(h({ ...base, driver_uuid: 'u', bolt_estado: 'blocked', telefono: '+34', dni_nie: 'X', nombre_ss: 'A', email: 'a@b', docs_faltan: [] }),
    ['cuenta de BOLT bloqueada']);
  assert.deepEqual(h({ ...base, situacion: 'baja' }), [], 'de baja: no se le exige nada');
  assert.deepEqual(h({ ...base, situacion: 'por_empezar', driver_uuid: 'u', bolt_estado: 'active', telefono: '+34', dni_nie: 'X', nombre_ss: 'A', email: 'a@b', docs_faltan: [], plazas_hoy: 2 }),
    ['2 plazas a la vez']);
});

test('la lista y la ficha dicen qué le falta; la ficha, también lo de su ficha de alta', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id } = await deBarcelona(consulta);
  const { id: ida } = await deBarcelona(consulta, { nombre: 'Ido Bcn', dni: 'Y7654321G', alta: '2026-10-01', baja: '2026-10-20' });
  const { filas } = await svc.lista(q);
  const ana = filas.find(f => Number(f.id) === id);
  assert.ok(ana.faltan.includes('cuenta de BOLT') && ana.faltan.includes('correo'));
  assert.deepEqual(filas.find(f => Number(f.id) === ida).faltan, []);
  assert.equal(ana.dni_nie, 'X1234567L', 'el Excel de la lista lleva los datos personales');
  assert.equal(ana.iban_cifrado, undefined, 'y nunca el IBAN');

  const { ficha } = await svc.ficha(id, q);
  assert.ok(ficha.faltan.includes('teléfono'));
  assert.ok(ficha.para_ficha_alta.includes('Nº de cuenta bancaria'));
  assert.ok(ficha.para_ficha_alta.includes('Documento: Carné de conducir (frente)'));
  assert.equal(ficha.tiene_ficha_alta, false);
  assert.equal(ficha.foto_id, null);
}));

test('datos personales: las fechas del carné van a su documento, y sin carné no se guarda nada', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id } = await deBarcelona(consulta);
  const { campos, editables } = await svc.campos('oficina');
  assert.ok(campos.carnet_expedicion && editables.includes('carnet_caducidad') && editables.includes('iban'));
  assert.ok(!(await svc.campos('trafico')).editables.includes('carnet_expedicion'));

  await assert.rejects(svc.actualizar(id, { email: 'nuevo@ejemplo.test', carnet_caducidad: '2030-01-01' }, q), /documento del carné/);
  assert.equal((await consulta('SELECT email FROM conductor WHERE id = $1', [id])).rows[0].email, null, 'el formulario entero se queda sin guardar');

  await svc.subirDocumento({ conductorId: id, tipo: 'permiso', nombre: 'carne.png', mime: 'image/png', base64: PNG }, q);
  await assert.rejects(svc.actualizar(id, { carnet_expedicion: '2030-01-01', carnet_caducidad: '2020-01-01' }, q), /anterior a su expedición/);
  await svc.actualizar(id, { email: 'nuevo@ejemplo.test', carnet_expedicion: '2019-10-07', carnet_caducidad: '2029-10-07' }, q);
  const { ficha } = await svc.ficha(id, q);
  assert.equal(ficha.carnet_expedicion, '2019-10-07');
  assert.equal(ficha.carnet_caducidad, '2029-10-07');
  assert.equal(ficha.email, 'nuevo@ejemplo.test');
}));

test('corregir un documento: otro tipo (el que había pasa al historial) y sus fechas', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id } = await deBarcelona(consulta);
  const dni = (await svc.subirDocumento({ conductorId: id, tipo: 'dni', nombre: 'dni-viejo.png', mime: 'image/png', base64: PNG }, q)).documento.id;
  const mal = (await svc.subirDocumento({ conductorId: id, tipo: 'permiso', nombre: 'permiso-de-residencia.png', mime: 'image/png', base64: PNG }, q)).documento.id;

  const r = await svc.corregirDocumento(mal, { tipo: 'dni', fechaEmision: '2023-05-26', fechaCaduca: '2028-04-26' }, q);
  assert.equal(r.sustituido, dni);
  const filas = (await consulta(`SELECT id, tipo, vigente, to_char(fecha_caduca, 'YYYY-MM-DD') AS cad FROM documento WHERE conductor_id = $1 ORDER BY id`, [id])).rows;
  assert.deepEqual(filas.map(f => [Number(f.id), f.tipo, f.vigente, f.cad]), [[dni, 'dni', false, null], [mal, 'dni', true, '2028-04-26']]);
  const { documentos } = await svc.documentos(id);
  assert.equal(documentos[0].fecha_caduca, '2028-04-26', 'las fechas viajan en texto, sin el desfase de UTC');
  assert.equal(documentos[0].externo_id, undefined);

  await assert.rejects(svc.corregirDocumento(mal, { fechaCaduca: '2020-01-01' }, q), /anterior a la expedición/);
  await assert.rejects(svc.corregirDocumento(mal, { tipo: 'inventado' }, q), /no existe/);
  await assert.rejects(svc.corregirDocumento(mal, { fechaCaduca: '2030-01-01' }, { ...q, rol: 'trafico' }), e => e.estado === 403);
  const madrid = await fabrica.conductor({});
  const suyo = (await consulta(`INSERT INTO documento (conductor_id, tipo, almacen, externo_id, nombre_archivo) VALUES ($1, 'dni', 'drive', 'x', 'x.png') RETURNING id`, [madrid.id])).rows[0].id;
  await assert.rejects(svc.corregirDocumento(suyo, { fechaCaduca: '2030-01-01' }, q), e => e.estado === 404);
}));

test('la foto: de RR. HH. y solo en las fichas de Barcelona', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id } = await deBarcelona(consulta);
  await assert.rejects(svc.subirFoto(id, { base64: PNG, mime: 'image/png' }, { ...q, rol: 'trafico' }), e => e.estado === 403);
  const { fotoId } = await svc.subirFoto(id, { base64: PNG, mime: 'image/png' }, q);
  assert.equal((await svc.ficha(id, q)).ficha.foto_id, fotoId);
  assert.ok((await svc.foto(id)).bytes.length > 0);
}));

test('la ficha de alta: no sale a medias, y sale la de Barcelona con la fecha elegida en su contrato', t => conBase(async ({ consulta, fabrica }) => {
  const guardados = driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id, contratoId } = await deBarcelona(consulta);
  await assert.rejects(svc.fichaDeAlta(id, { fechaInicio: '2026-10-02' }, q), /no está completa: falta .*Apellidos/);
  assert.equal((await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS a FROM sede_contrato WHERE id = $1`, [contratoId])).rows[0].a, '2026-10-01',
    'si no se puede generar, el contrato no se toca');

  await completar(consulta, id, q);
  const { ficha } = await svc.ficha(id, q);
  assert.deepEqual(ficha.para_ficha_alta, []);
  const r = await svc.fichaDeAlta(id, { fechaInicio: '2026-10-02' }, q);
  assert.deepEqual(r.altaCambiada, { antes: '2026-10-01', ahora: '2026-10-02' });
  const k = (await consulta(`SELECT to_char(alta, 'YYYY-MM-DD') AS a, fechas_de_bolt FROM sede_contrato WHERE id = $1`, [contratoId])).rows[0];
  assert.deepEqual(k, { a: '2026-10-02', fechas_de_bolt: false }, 'la fecha elegida queda en su contrato, confirmada');
  const doc = (await consulta(`SELECT tipo, externo_id FROM documento WHERE id = $1`, [r.docId])).rows[0];
  assert.equal(doc.tipo, 'ficha_alta');
  assert.equal(guardados.get(doc.externo_id).bytes.slice(0, 5).toString(), '%PDF-');
  assert.equal((await svc.ficha(id, q)).ficha.tiene_ficha_alta, true);
}));

test('pasar a propia: la ETT acaba la víspera, con el expediente entero, y no a quien ya es propia', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id, contratoId } = await deBarcelona(consulta, { tipo: 'ett', alta: '2026-09-01' });
  assert.equal((await svc.ficha(id, q)).ficha.puede.aPropia, true);
  await assert.rejects(svc.aPropia(id, { desde: '2026-11-01' }, q), /falta: .*Fecha de nacimiento/);
  await completar(consulta, id, q);
  await assert.rejects(svc.aPropia(id, { desde: '2026-09-01' }, q), /después del alta en la ETT/);
  const r = await svc.aPropia(id, { desde: '2026-11-01', jornadaHoras: '32' }, q);
  const ks = (await consulta(
    `SELECT tipo, to_char(alta, 'YYYY-MM-DD') AS alta, to_char(baja, 'YYYY-MM-DD') AS baja, causa_baja, motivo_baja, jornada_horas::float AS j
       FROM sede_contrato WHERE conductor_id = $1 ORDER BY alta`, [id])).rows;
  assert.deepEqual(ks, [
    { tipo: 'ett', alta: '2026-09-01', baja: '2026-10-31', causa_baja: 'fin_contrato', motivo_baja: 'Pasa a plantilla propia', j: null },
    { tipo: 'propia', alta: '2026-11-01', baja: null, causa_baja: null, motivo_baja: null, j: 32 },
  ]);
  assert.equal(r.ettHasta, '2026-10-31');
  assert.ok(Number(r.contratoId) !== contratoId);
  await assert.rejects(svc.aPropia(id, { desde: '2026-11-05' }, q), /ya es de plantilla propia/);
  assert.equal((await svc.ficha(id, q)).ficha.puede.aPropia, false);
}));

test('el certificado de delitos sexuales es opcional en Barcelona, y en Madrid se sigue exigiendo', t => conBase(async ({ consulta, fabrica }) => {
  // Camilo, 11/12/2026: «Lo de delitos sexuales en Barcelona es opcional. No lo ponga obligatorio».
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const DELITOS = 'Certificado de delitos sexuales';
  const { id } = await deBarcelona(consulta, { tipo: 'ett', alta: '2026-09-01' });
  await completar(consulta, id, q, { sinPenales: true });

  const { filas } = await svc.lista(q);
  assert.ok(!filas.find(f => Number(f.id) === id).faltan.some(x => x.includes(DELITOS)), 'la lista no lo da por que falta');
  const { ficha } = await svc.ficha(id, q);
  assert.ok(!ficha.faltan.some(x => x.includes(DELITOS)), 'su ficha tampoco');
  assert.deepEqual(ficha.para_ficha_alta, [], 'la ficha de alta sale sin él');
  assert.deepEqual(await seleccion.faltaPara(id, 'propia'), [], 'ni lo pide el paso a propia');
  await svc.aPropia(id, { desde: '2026-11-01' }, q);
  assert.ok((await svc.fichaDeAlta(id, {}, q)).docId);

  // Madrid, igual que siempre.
  const mad = Number((await consulta(`INSERT INTO conductor (nombre, sede) VALUES ('Mia Mad', 'madrid') RETURNING id`)).rows[0].id);
  assert.ok((await seleccion.faltaPara(mad, 'propia')).includes('Documento: ' + DELITOS));
  assert.ok(seleccion.faltaParaLaFicha({ sede: 'madrid' }, { documentos: [] }).includes('Documento: ' + DELITOS));
  assert.ok(!seleccion.faltaParaLaFicha({ sede: 'barcelona' }, { documentos: [] }).includes('Documento: ' + DELITOS));
}));

test('el historial cuenta lo que se le ha cambiado: datos, contrato y papeles', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const q = await rrhh(fabrica);
  const { id, contratoId } = await deBarcelona(consulta);
  await svc.actualizar(id, { email: 'nuevo@ejemplo.test' }, q);
  await svc.corregirContrato(contratoId, { alta: '2026-10-03' }, q);
  await svc.subirDocumento({ conductorId: id, tipo: 'dni', nombre: 'dni.png', mime: 'image/png', base64: PNG }, q);
  const { cambios } = await svc.historial(id);
  const datos = cambios.find(c => c.que === 'Datos personales');
  assert.deepEqual(datos.cambios.find(c => c.campo === 'Correo'), { campo: 'Correo', antes: '', despues: 'nuevo@ejemplo.test' });
  const contrato = cambios.find(c => /^Contrato plantilla propia/.test(c.que));
  assert.ok(contrato.cambios.some(c => c.campo === 'Alta' && c.antes === '2026-10-01' && c.despues === '2026-10-03'));
  assert.ok(contrato.cambios.some(c => c.campo === 'Fechas por confirmar' && c.antes === 'sí' && c.despues === 'no'));
  assert.ok(cambios.some(c => /^Documento subido: /.test(c.que)));
  assert.ok(cambios.every(c => !c.cambios.some(x => /iban_cifrado|actualizado/.test(x.campo))), 'lo técnico no se enseña');
}));
