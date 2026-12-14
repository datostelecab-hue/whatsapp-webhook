// ============================================================
// LA GUARDA DE SOLO LECTURA (14/12/2026, db/327)
// ============================================================
// En la etapa 1 la IA solo mira. Con el contexto en `soloLectura`, la puerta de
// la base (services/db.js, la de Flota viva y la de los tests, que comparten
// services/soloLectura.js) no deja pasar ninguna escritura salvo las cachés que
// una lectura rehace sola: el sellado de la bitácora y la foto del día.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Module = require('module');
const contexto = require('../services/contexto');
const soloLectura = require('../services/soloLectura');
const db = require('../services/db');
const dbFlota = require('../services/flotaViva/db');

const enLectura = fn => contexto.correr({ usuarioId: null, origen: 'ia · prueba', soloLectura: true }, fn);

test('la regla, pura: lo que lee pasa; lo que escribe, no; las cachés de la lectura, sí', () => {
  const pasan = [
    'SELECT 1',
    'SELECT id, nombre FROM usuario WHERE id = $1',
    "SELECT set_config('telecab.usuario_id', $1, true), set_config('telecab.origen', $2, true)",
    'SELECT * FROM tarea WHERE id = $1 FOR UPDATE SKIP LOCKED',
    'SELECT * FROM plaza FOR NO KEY UPDATE',
    "SELECT * FROM auditoria WHERE accion IN ('INSERT', 'UPDATE', 'DELETE')",   // dentro de una cadena no escribe
    'SELECT 1 -- DELETE FROM usuario',                                       // ni en un comentario
    'SELECT EXTRACT(EPOCH FROM now()), date_trunc(\'day\', now())',
    'SELECT pg_advisory_xact_lock(1)',
    // Lo que hacen bitacora.repo.sellarHoras y visibilidad.capturarDia:
    'DELETE FROM bitacora_horas WHERE dia_operativo BETWEEN $1::date AND $2::date',
    'INSERT INTO bitacora_horas (conductor_id, dia_operativo, horas_seg) VALUES ($1,$2::date,$3)',
    `INSERT INTO bitacora_sello (dia_operativo, filas, capturado_at)
       SELECT g.dia::date, (SELECT count(*) FROM bitacora_horas b WHERE b.dia_operativo = g.dia::date), now()
         FROM generate_series($1::date, $2::date, interval '1 day') g(dia)
       ON CONFLICT (dia_operativo) DO UPDATE SET filas = EXCLUDED.filas, capturado_at = now()`,
    `INSERT INTO "public"."visibilidad_dia" (dia, viaje_seg) VALUES ($1::date, $2)
       ON CONFLICT (dia) DO UPDATE SET viaje_seg = EXCLUDED.viaje_seg, capturado_at = now()`,
    { text: 'SELECT 1', values: [] },
  ];
  for (const sql of pasan) assert.equal(soloLectura.escrituraVetada(sql), null, JSON.stringify(sql));

  const noPasan = [
    ['INSERT INTO usuario (email) VALUES ($1)', 'INSERT INTO usuario'],
    ['insert into  conductor(nombre) values (1)', 'INSERT INTO conductor'],
    ['UPDATE usuario SET nombre = $1 WHERE id = $2', 'UPDATE usuario'],
    ['UPDATE ONLY usuario u SET nombre = $1', 'UPDATE usuario'],
    ['UPDATE "public"."Conductor" AS c SET nombre = 1', 'UPDATE conductor'],
    ['DELETE FROM usuario_permiso WHERE usuario_id = $1', 'DELETE FROM usuario_permiso'],
    ['WITH x AS (UPDATE conductor SET nombre = 1 RETURNING id) SELECT * FROM x', 'UPDATE conductor'],
    // Una permitida Y otra que no: no pasa entera.
    ['WITH b AS (DELETE FROM bitacora_horas RETURNING 1) INSERT INTO usuario (email) SELECT 1 FROM b', 'INSERT INTO usuario'],
    ['MERGE INTO usuario u USING x ON true WHEN MATCHED THEN DO NOTHING', 'MERGE'],
    ['TRUNCATE visibilidad_dia', 'TRUNCATE'],
    ['ALTER TABLE usuario ADD COLUMN x int', 'ALTER'],
    ['DROP TABLE bitacora_sello', 'DROP'],
    ['CREATE TEMP TABLE t AS SELECT 1', 'CREATE'],
    ['COPY usuario (email) FROM STDIN', 'COPY … FROM'],
    ['GRANT SELECT ON usuario TO x', 'GRANT'],
    ['REFRESH MATERIALIZED VIEW bi_algo', 'REFRESH MATERIALIZED VIEW'],
    ["SELECT nextval('usuario_id_seq')", 'nextval('],
    ['SELECT email INTO copia FROM usuario', 'SELECT … INTO'],
    ["SELECT pg_notify('canal', 'x')", 'NOTIFY'],
    ['LOCK TABLE usuario', 'LOCK'],
    ['DO $$ BEGIN DELETE FROM usuario; END $$', 'DO'],
  ];
  for (const [sql, motivo] of noPasan) assert.equal(soloLectura.escrituraVetada(sql), motivo, sql);
  assert.deepEqual([...soloLectura.PERMITIDAS_EN_LECTURA].sort(), ['bitacora_horas', 'bitacora_sello', 'visibilidad_dia']);
});

test('en solo lectura, consulta y transaccion rechazan la escritura y la base no cambia; fuera, como siempre', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ nombre: 'Lector' });
  await enLectura(async () => {
    assert.equal((await db.consulta('SELECT nombre FROM usuario WHERE id = $1', [u.id])).rows[0].nombre, 'Lector');
    await assert.rejects(db.consulta('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Cambiado', u.id]), /^Error: Solo lectura: UPDATE usuario/);
    await assert.rejects(db.transaccion(async cli => {
      await cli.query('SELECT 1');   // leer dentro de una transacción, sí
      await cli.query('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Cambiado', u.id]);
    }), /Solo lectura: UPDATE usuario/);
    // El pool de Flota viva lleva la misma guarda.
    await assert.rejects(dbFlota.consulta('DELETE FROM fv_tramo WHERE false'), /Solo lectura: DELETE FROM fv_tramo/);
    // Una tarea que abre su propio contexto DENTRO de la lectura sigue en solo
    // lectura si lo hereda (conMotivo copia el de fuera).
    await assert.rejects(contexto.conMotivo('prueba', () => db.consulta('DELETE FROM usuario WHERE id = $1', [u.id])), /Solo lectura/);
  });
  assert.equal((await consulta('SELECT nombre FROM usuario WHERE id = $1', [u.id])).rows[0].nombre, 'Lector', 'no se cambió nada');

  // Fuera de la lectura, la misma escritura va como siempre.
  await contexto.correr({ usuarioId: u.id, origen: 'prueba' }, () =>
    db.consulta('UPDATE usuario SET nombre = $1 WHERE id = $2', ['Cambiado', u.id]));
  assert.equal((await consulta('SELECT nombre FROM usuario WHERE id = $1', [u.id])).rows[0].nombre, 'Cambiado');
}));

test('las cachés que rehace una lectura sí se escriben: el sellado de la bitácora y la foto del día', () => conBase(async ({ consulta }) => {
  const bitacoraRepo = require('../modules/Operaciones/bitacora.repo');
  const visibilidad = require('../services/visibilidad');
  await enLectura(async () => {
    const r = await bitacoraRepo.sellarHoras('2026-11-02', '2026-11-03');
    assert.equal(r.filas, 0);
    await visibilidad.capturarDia('2026-11-02');
  });
  const sellos = await consulta(`SELECT count(*)::int AS n FROM bitacora_sello WHERE dia_operativo BETWEEN '2026-11-02' AND '2026-11-03'`);
  assert.equal(sellos.rows[0].n, 2);
  const foto = await consulta(`SELECT count(*)::int AS n FROM visibilidad_dia WHERE dia = '2026-11-02'`);
  assert.equal(foto.rows[0].n, 1);
}));

test('la rejilla entera de la bitácora se lee en solo lectura (sella sola lo que falte)', () => conBase(async () => {
  const bitacoraRepo = require('../modules/Operaciones/bitacora.repo');
  const r = await enLectura(() => bitacoraRepo.leerBitacora());
  assert.ok(r && typeof r === 'object');
}));

test('el cliente de una transacción con guarda: lo que lee llega a la base; lo que escribe, no', async () => {
  const mandadas = [];
  const falso = { query: async sql => { mandadas.push(sql); return { rows: [] }; }, release() { return 'suelto'; } };
  const cli = soloLectura.conGuarda(falso);
  await enLectura(async () => {
    await cli.query('SELECT 1');
    await assert.rejects(cli.query('INSERT INTO usuario (email) VALUES (1)'), /Solo lectura/);
    await assert.rejects(cli.query({ text: 'DELETE FROM usuario' }), /Solo lectura/);
  });
  assert.deepEqual(mandadas, ['SELECT 1']);
  assert.equal(cli.release(), 'suelto', 'lo demás del cliente sigue igual');
  // Fuera de la lectura, la guarda no se mete.
  await cli.query('INSERT INTO usuario (email) VALUES (1)');
  assert.equal(mandadas.length, 2);
});

// services/db.js de verdad (los tests lo sustituyen): se carga aparte, sin tocar
// el que usan los demás. La guarda corta ANTES de pedir conexión al pool.
function cargarDeVerdad(rel) {
  const f = path.join(__dirname, '..', rel);
  const m = new Module(f, module);
  m.filename = f;
  m.paths = Module._nodeModulePaths(path.dirname(f));
  m._compile(fs.readFileSync(f, 'utf8'), f);
  return m.exports;
}

test('services/db.js y el pool de Flota viva de verdad llevan la guarda', async () => {
  const dbReal = cargarDeVerdad('services/db.js');
  const flotaReal = cargarDeVerdad('services/flotaViva/db.js');
  assert.notEqual(dbReal.consulta, db.consulta, 'es el de verdad, no el de los tests');
  try {
    await enLectura(async () => {
      // Sentencias que no cambiarían nada aunque llegaran (WHERE false).
      await assert.rejects(dbReal.consulta('UPDATE usuario SET nombre = nombre WHERE false'), /Solo lectura: UPDATE usuario/);
      await assert.rejects(dbReal.consulta('TRUNCATE usuario'), /Solo lectura: TRUNCATE/);
      await assert.rejects(flotaReal.consulta('DELETE FROM fv_tramo WHERE false'), /Solo lectura: DELETE FROM fv_tramo/);
    });
  } finally {
    await dbReal.cerrar();
  }
});
