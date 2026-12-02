// ============================================================
// LOS DOCUMENTOS DE LA PLANTILLA DE BARCELONA (02/12/2026)
// ============================================================
// Camilo: «los documentos que encuentres en el fichero que nos compartieron
// súbelos». La ficha de Barcelona tiene su bloque de documentos (ver, subir,
// retirar) y «Subir documentos» para muchos de una vez: cada fichero dice en
// su nombre el DNI o NIE de su dueño y qué es. Drive se sustituye por un
// almacén de mentira: aquí se prueba el ERP, no Google.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../modules/Barcelona/plantilla.service');
const drive = require('../services/drive');

/** Drive de mentira, en memoria, para lo que dure el test. */
function driveDeMentira(t) {
  const orig = { subir: drive.subir, borrar: drive.borrar, descargar: drive.descargar };
  const guardados = new Map();
  let n = 0;
  drive.subir = async (carpeta, { nombre, mime, base64 }) => {
    const id = `falso-${++n}`;
    guardados.set(id, { carpeta, nombre, mime, bytes: Buffer.from(base64, 'base64') });
    return { id, webViewLink: null, size: guardados.get(id).bytes.length, mimeType: mime };
  };
  drive.borrar = async id => { guardados.delete(id); };
  drive.descargar = async id => ({ bytes: guardados.get(id).bytes, mime: guardados.get(id).mime });
  t.after(() => Object.assign(drive, orig));
  return guardados;
}

const rrhh = async fabrica => ({ usuarioId: (await fabrica.usuario({ rol: 'oficina' })).id, rol: 'oficina' });
const PNG = Buffer.from('89504e470d0a1a0a', 'hex').toString('base64');

/** Una ficha de Barcelona con su contrato y su DNI. */
async function deBarcelona(consulta, nombre, dni) {
  const id = Number((await consulta(`INSERT INTO conductor (nombre, nombre_bolt, sede, dni_nie) VALUES ($1, $1, 'barcelona', $2) RETURNING id`, [nombre, dni])).rows[0].id);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, fechas_de_bolt, origen) VALUES ('barcelona', $1, 'propia', '2026-10-01', true, 'migracion')`, [id]);
  return id;
}

test('el nombre del fichero dice de quién es y qué es (y sus fechas)', () => {
  const l = svc._leerNombreDocumento;
  assert.deepEqual(l('X1234567L - carné - exp 07-10-2019 - cad 07-10-2029.jpeg'),
    { dni: 'X1234567L', tipo: 'permiso', fechaEmision: '2019-10-07', fechaCaduca: '2029-10-07' });
  assert.equal(l('X1234567L - dni reverso.jpeg').tipo, 'dni_reverso');
  assert.equal(l('X1234567L - carnet reverso.jpeg').tipo, 'permiso_reverso');
  assert.equal(l('12345678Z - cuenta - BBVA.pdf').tipo, 'cuenta');
  assert.equal(l('12345678Z - vida laboral.pdf').tipo, 'vida_laboral');
  assert.equal(l('12345678Z - delitos sexuales.jpeg').tipo, 'penales');
  assert.equal(l('12345678Z - ficha de alta.docx').tipo, 'ficha_alta');
  assert.equal(l('12345678Z - foto.jpeg').tipo, 'foto');
  assert.equal(l('X1234567L - dni - cad 26-04-2028 - permiso de residencia.jpeg').tipo, 'dni', 'manda el primer trozo');
  assert.equal(l('X1234567L - permiso de residencia.jpeg').tipo, 'dni', 'el permiso de residencia no es el carné');
  assert.equal(l('X1234567L - cuenta - carta del banco con el carné.pdf').tipo, 'cuenta');
  assert.equal(l('DNI X1234567L.jpeg').tipo, 'dni', 'sin guiones, todo es un trozo');
  assert.equal(l('foto.jpeg').dni, null);
  assert.equal(l('X1234567L - dni - cad 31-02-2034.jpeg').fechaCaduca, null, 'un día que no existe no se pone');
});

test('subir muchos: casa cada fichero con su ficha por el DNI, y se ven y se retiran desde la ficha', t => conBase(async ({ consulta, fabrica }) => {
  const guardados = driveDeMentira(t);
  const q = await rrhh(fabrica);
  const ana = await deBarcelona(consulta, 'Ana Bcn', 'X1234567L');
  const madrid = await fabrica.conductor({});
  await consulta(`UPDATE conductor SET dni_nie = '12345678Z' WHERE id = $1`, [madrid.id]);

  const { filas } = await svc.casarDocumentos({ ficheros: [
    'X1234567L - dni.jpeg', 'X1234567L - carne - exp 07-10-2019 - cad 07-10-2029.jpeg',
    '12345678Z - dni.jpeg', 'sin dni.jpeg', 'X1234567L - lo que sea.jpeg', 'X1234567L - dni - otra.jpeg',
  ] }, q);
  assert.equal(filas[0].conductorId, ana);
  assert.equal(filas[1].fechaCaduca, '2029-10-07');
  assert.match(filas[2].error, /Nadie en la plantilla de Barcelona/, 'una ficha de Madrid no es de aquí');
  assert.match(filas[3].error, /DNI o NIE/);
  assert.match(filas[4].error, /qué documento es/);
  assert.match(filas[5].aviso, /Ya va otro/, 'dos del mismo tipo: avisa');
  await assert.rejects(svc.casarDocumentos({ ficheros: ['X1234567L - dni.jpeg'] }, { ...q, rol: 'trafico' }), /RR\. HH\.|Tráfico|rol/i);

  // Se sube a su ficha, con sus fechas; sale en su bloque y se descarga.
  const r = await svc.subirDocumento({ conductorId: ana, tipo: 'permiso', nombre: 'carne.jpeg', mime: 'image/jpeg', base64: PNG,
    fechaEmision: '2019-10-07', fechaCaduca: '2029-10-07' }, q);
  const { documentos } = await svc.documentos(ana);
  assert.equal(documentos.length, 1);
  assert.equal(documentos[0].tipo, 'permiso');
  const fechas = (await consulta(`SELECT to_char(fecha_emision, 'YYYY-MM-DD') AS e, to_char(fecha_caduca, 'YYYY-MM-DD') AS c FROM documento WHERE id = $1`, [r.documento.id])).rows[0];
  assert.deepEqual(fechas, { e: '2019-10-07', c: '2029-10-07' });
  assert.equal(guardados.size, 1);
  const bajado = await svc.descargarDocumento(r.documento.id);
  assert.equal(bajado.bytes.toString('base64'), PNG);

  // A una ficha de Madrid, no; ni ver ni retirar uno que no es de aquí.
  await assert.rejects(svc.subirDocumento({ conductorId: madrid.id, tipo: 'dni', nombre: 'x.jpeg', base64: PNG }, q), /plantilla de Barcelona/);
  const deMadrid = (await consulta(`INSERT INTO documento (conductor_id, tipo, almacen, externo_id, nombre_archivo) VALUES ($1, 'dni', 'drive', 'x', 'x.jpeg') RETURNING id`, [madrid.id])).rows[0].id;
  await assert.rejects(svc.descargarDocumento(deMadrid), e => e.estado === 404);
  await assert.rejects(svc.retirarDocumento(deMadrid, q), e => e.estado === 404);

  // Retirar: deja de estar vigente y el archivo se queda.
  await svc.retirarDocumento(r.documento.id, q);
  assert.equal((await svc.documentos(ana)).documentos.length, 0);
  assert.equal(guardados.size, 1, 'el archivo no se borra');
  await assert.rejects(svc.subirDocumento({ conductorId: ana, tipo: 'inventado', nombre: 'x.jpeg', base64: PNG }, q), /tipo de documento/);
}));
