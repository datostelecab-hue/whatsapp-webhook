// ============================================================
// LA IA DEL DESARROLLADOR (15/12/2026): migraciones, libro, SQL, cuentas de BOLT
// ============================================================
// Solo el rol desarrollador. Y la consulta SQL, con sus frenos probados de
// verdad contra la base: una sentencia que escribe, dos sentencias, una
// consulta cara, una que tarda, las funciones que actúan fuera de la
// transacción, una a la vez, el tope de filas y de caracteres, los secretos.
// Todo corre como lo corre el núcleo: en solo lectura (contexto.soloLectura).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── oauth.service de mentira (como test/ia-mcp.test.js), ANTES del controlador ──
const pases = new Map();
const RE_LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const OAUTH = path.join(__dirname, '..', 'modules', 'IA', 'oauth.service.js');
require.cache[OAUTH] = {
  id: OAUTH, filename: OAUTH, loaded: true,
  exports: {
    baseDe: req => (RE_LOCAL.test(String(req.headers.host || '')) ? 'http://' + req.headers.host : null),
    verificarPase: async (token, recurso) => {
      const p = pases.get(token);
      return p && recurso === p.recurso ? p : null;
    },
  },
};

const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const contexto = require('../services/contexto');
const parametros = require('../services/parametros');
const migraciones = require('../services/migraciones');
const desarrollo = require('../modules/IA/desarrollo.service');
const desarrolloRepo = require('../modules/IA/desarrollo.repo');
const familia = require('../modules/IA/herramientas/desarrollo');
const mcp = require('../modules/IA/mcp.controller');
const mcpService = require('../modules/IA/mcp.service');

// Solo esta familia en el catálogo: las demás las escriben otros a la vez.
mcpService._conHerramientas([...familia]);

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(contexto.middleware);
app.use(mcp.router, mcp.cuerpoRoto);
const srv = app.listen(0);
const RECURSO = `http://127.0.0.1:${srv.address().port}/mcp`;
after(() => srv.close());

const DEV = { usuarioId: 1, rol: 'desarrollador', nombre: 'Dev de prueba', puede: () => true };
/** Como corre una herramienta de leer en el núcleo: en solo lectura. */
const comoLaIA = (quien, fn) => contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, fn);
const sql = (texto, extra = {}) => comoLaIA(DEV, () => desarrollo.consulta({ quien: DEV, sql: texto, ...extra }));
const rechaza = (texto, re) => assert.rejects(sql(texto), e => {
  assert.ok(e.paraLaIA, `tiene que ser un fallo legible: ${e.message}`);
  assert.match(e.message, re);
  return true;
});

let nPase = 0;
async function conectada({ consulta, fabrica }, rol) {
  const u = await fabrica.usuario({ rol });
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ('https://programa.invalid/cliente', 'Programa de prueba',
                  ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`);
  const con = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, 'https://programa.invalid/cliente', $2)
                               RETURNING id`, [u.id, RECURSO])).rows[0];
  const accesoTotal = (await consulta('SELECT acceso_total FROM rol WHERE codigo = $1', [rol])).rows[0].acceso_total;
  const pase = `tcia_at_dev${++nPase}`;
  pases.set(pase, {
    recurso: RECURSO,
    conexion: { id: Number(con.id), clienteId: 'https://programa.invalid/cliente', clienteNombre: 'Programa de prueba' },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol, accesoTotal: !!accesoTotal },
    expiraEn: Math.floor(Date.now() / 1000) + 3600,
  });
  const c = new Client({ name: 'cliente-de-prueba', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(RECURSO), { requestInit: { headers: { Authorization: 'Bearer ' + pase } } }));
  return { u, c };
}

// ── Quién ───────────────────────────────────────────────────────────────────

test('solo el desarrollador: ni el superadmin ni la oficina las ven ni las pueden usar', () => conBase(async h => {
  mcpService._ajustar(null);
  const dev = await conectada(h, 'desarrollador');
  const sa = await conectada(h, 'superadmin');
  const of = await conectada(h, 'oficina');
  try {
    assert.deepEqual((await dev.c.listTools()).tools.map(t => t.name).sort(),
      ['consulta_sql', 'cuentas_bolt', 'estado_migraciones', 'libro_auditoria']);
    assert.deepEqual((await sa.c.listTools()).tools, [], 'el superadmin no (como /migraciones y /explorador)');
    assert.deepEqual((await of.c.listTools()).tools, []);
    const r = await sa.c.callTool({ name: 'consulta_sql', arguments: { sql: 'SELECT 1' } });
    assert.ok(r.isError);
    assert.match(r.content[0].text, /no puede usar/);
    // Por el servidor, el desarrollador sí, y en solo lectura.
    const ok = await dev.c.callTool({ name: 'consulta_sql', arguments: { sql: 'SELECT 41 + 1 AS respuesta' } });
    assert.ok(!ok.isError, ok.content[0].text);
    const j = JSON.parse(ok.content[0].text);
    assert.deepEqual([j.columnas, j.filas], [['respuesta'], [[42]]]);
  } finally { await Promise.all([dev.c.close(), sa.c.close(), of.c.close()]); }
  // Y el servicio, por si alguien la llamara sin pasar por el núcleo.
  for (const rol of ['superadmin', 'oficina', '']) {
    const q = { usuarioId: 2, rol };
    await assert.rejects(desarrollo.consulta({ quien: q, sql: 'SELECT 1' }), /solo lo puede usar el desarrollador/);
    await assert.rejects(desarrollo.estadoMigraciones({ quien: q }), /solo lo puede usar el desarrollador/);
    await assert.rejects(desarrollo.libro({ quien: q }), /solo lo puede usar el desarrollador/);
    await assert.rejects(desarrollo.cuentasBolt({ quien: q }), /solo lo puede usar el desarrollador/);
  }
}));

// ── La consulta SQL y sus frenos ────────────────────────────────────────────

test('consulta: lee de verdad, oculta los secretos, fechas en texto de Madrid, bytea solo su tamaño', () => conBase(async ({ fabrica }) => {
  desarrollo._ajustar(null);
  const u = await fabrica.usuario({ nombre: 'Leída' });
  const r = await sql(`SELECT id, nombre, pass_hash FROM usuario WHERE id = ${u.id}`);
  assert.deepEqual(r.columnas, ['id', 'nombre', 'pass_hash']);
  assert.deepEqual(r.filas, [[u.id, 'Leída', '«oculto»']]);
  assert.deepEqual(r.columnas_ocultas, ['pass_hash']);
  assert.equal(r.recortada, false);
  assert.ok(Number.isFinite(r.coste_estimado) && r.coste_maximo === 2000000, 'el tope de serie es el parámetro');

  const f = await sql(`SELECT DATE '2026-12-15' AS d, TIMESTAMPTZ '2026-12-15 00:30:00+00' AS t, '\\x01020304'::bytea AS b,
                              '{"pass_hash":"x","ok":1}'::jsonb AS j, 'a;b' AS con_punto_y_coma`);
  assert.deepEqual(f.filas[0], ['2026-12-15', '2026-12-15 01:30:00+01', '«bytea de 4 bytes»', { pass_hash: '«oculto»', ok: 1 }, 'a;b']);
}));

test('consulta: una sentencia que escribe no pasa, ni por el texto ni por la base (READ ONLY)', () => conBase(async ({ consulta, fabrica }) => {
  desarrollo._ajustar(null);
  const u = await fabrica.usuario({ nombre: 'Intocable' });
  await rechaza(`DELETE FROM usuario WHERE id = ${u.id}`, /Solo se admiten consultas de lectura \(SELECT o WITH\)/);
  await rechaza(`UPDATE usuario SET nombre = 'X' WHERE id = ${u.id}`, /Solo se admiten consultas de lectura/);
  await rechaza('INSERT INTO usuario (email) VALUES (1)', /Solo se admiten/);
  await rechaza('CREATE TABLE ia_mala (x int)', /Solo se admiten/);
  await rechaza(`WITH x AS (DELETE FROM usuario WHERE id = ${u.id} RETURNING id) SELECT * FROM x`, /escribe en la base/);
  await rechaza('SELECT * INTO ia_copia FROM usuario', /INTO/);
  await rechaza(`SELECT * FROM usuario WHERE id = ${u.id} FOR UPDATE`, /escribe en la base|FOR UPDATE/);
  await rechaza(`SELECT * FROM usuario FOR SHARE`, /FOR SHARE/);
  await rechaza(`SELECT nextval('usuario_id_seq')`, /nextval/);
  await rechaza('EXPLAIN ANALYZE SELECT 1', /EXPLAIN no se admite/);
  // Lo que el texto no ve (una función que escribe por dentro) lo para la base:
  // la transacción es READ ONLY. auditoria_vigilar crea disparadores.
  await rechaza(`SELECT auditoria_vigilar('tarea'::regclass, 'id', ARRAY[]::text[])`, /no deja escribir|read-only/);
  assert.equal((await consulta('SELECT nombre FROM usuario WHERE id = $1', [u.id])).rows[0].nombre, 'Intocable', 'nada cambió');
}));

test('consulta: dos sentencias no pasan (y la base tampoco las ejecutaría: protocolo extendido)', () => conBase(async () => {
  desarrollo._ajustar(null);
  await rechaza('SELECT 1; DELETE FROM usuario', /UNA sentencia/);
  await rechaza('SELECT 1; SELECT 2', /UNA sentencia/);
  await rechaza("SELECT ';'; DELETE FROM usuario", /UNA sentencia/);
  await rechaza('SELECT 1 /* sin cerrar', /sin cerrar/);
  await rechaza("SELECT 'sin cerrar", /sin cerrar/);
  // Lo que parece un «;» pero no lo es, sí pasa.
  assert.deepEqual((await sql("SELECT ';' AS a, $$;$$ AS b, E'\\';' AS c, \"x;y\".z FROM (SELECT 1 AS z) \"x;y\" /* ; */ -- ;\n")).filas,
    [[';', ';', "';", 1]]);
  assert.deepEqual((await sql('SELECT 7;')).filas, [[7]], 'un «;» al final se perdona');
  assert.deepEqual((await sql('SELECT 8; -- y un comentario')).filas, [[8]]);
  // El segundo freno, solo: aunque el texto se colara, la base no admite dos.
  await assert.rejects(comoLaIA(DEV, () => desarrolloRepo.filas('SELECT 1; SELECT 2', 10, { tiempoMs: 5000, candadoMs: 1000 })),
    /cannot insert multiple commands/);
}));

test('consulta: una cara no se ejecuta (EXPLAIN con tope, ajustable en /parametros)', () => conBase(async ({ fabrica }) => {
  desarrollo._ajustar(null);
  const t0 = Date.now();
  // 10.000 millones de filas: ejecutarla tardaría muchísimo. Se para antes.
  await rechaza('SELECT count(*) FROM generate_series(1, 100000) a, generate_series(1, 100000) b', /No se ejecuta: PostgreSQL estima un coste de/);
  assert.ok(Date.now() - t0 < 3000, 'no llegó a ejecutarse');
  // El tope es un parámetro: bajándolo, una consulta pequeña también se para.
  const yo = await fabrica.usuario({ rol: 'desarrollador' });
  assert.ok((await sql('SELECT * FROM generate_series(1, 5000) g')).filas.length > 0);
  await parametros.cambiar('ia.sql_coste_max', '1000', { usuarioId: yo.id, motivo: 'Prueba del tope de la consulta SQL de la IA' });
  parametros.invalidar();
  await rechaza('SELECT * FROM generate_series(1, 1000000) g', /el tope es 1\.?000 /);
}));

test('consulta: una que tarda la corta la base (statement_timeout), y van de una en una', () => conBase(async ({ consulta, fabrica }) => {
  desarrollo._ajustar({ tiempoMs: 300 });
  try {
    const t0 = Date.now();
    await rechaza('SELECT pg_sleep(3)', /tardó más de 0\.3 s y la base la cortó/);
    assert.ok(Date.now() - t0 < 2000, `se cortó a tiempo (${Date.now() - t0} ms)`);

    desarrollo._ajustar({ tiempoMs: 2000 });
    const lenta = sql('SELECT pg_sleep(0.4) AS s');
    await rechaza('SELECT 1', /otra consulta SQL de la IA en marcha/);
    await lenta;
    assert.deepEqual((await sql('SELECT 2')).filas, [[2]], 'al acabar, la siguiente entra');
  } finally { desarrollo._ajustar(null); }
  // La transacción de la consulta se deshizo entera: la de la prueba sigue
  // pudiendo escribir y sin los topes de la consulta.
  assert.equal((await consulta('SHOW transaction_read_only')).rows[0].transaction_read_only, 'off');
  assert.notEqual((await consulta('SHOW statement_timeout')).rows[0].statement_timeout, '300ms');
  assert.ok((await fabrica.usuario()).id);
}));

test('consulta: las funciones que actúan fuera de la transacción no pasan', () => conBase(async () => {
  desarrollo._ajustar(null);
  await rechaza('SELECT pg_terminate_backend(pg_backend_pid())', /otras conexiones/);
  await rechaza('SELECT pg_cancel_backend(1)', /otras conexiones/);
  await rechaza("SELECT set_config('telecab.usuario_id', '7', false)", /set_config/);
  await rechaza('SELECT pg_advisory_lock(1)', /candados de sesión/);
  await rechaza('SELECT pg_try_advisory_lock(1)', /candados de sesión/);
  await rechaza("SELECT query_to_xml('select 1', true, true, '')", /SQL escondido/);
  await rechaza("SELECT pg_read_file('postgresql.conf')", /sale de la base/);
  await rechaza("SELECT * FROM dblink('x', 'select 1') AS t(a int)", /sale de la base/);
}));

test('consulta: como mucho las filas pedidas (y 500), y unos 38.000 caracteres; errores de PostgreSQL legibles', () => conBase(async () => {
  desarrollo._ajustar(null);
  const r = await sql('SELECT g FROM generate_series(1, 10) g', { maxFilas: 3 });
  assert.deepEqual(r.filas, [[1], [2], [3]]);
  assert.equal(r.recortada, true);
  assert.match(r.por_que, /más de 3 filas/);
  const tope = await sql('SELECT g FROM generate_series(1, 2000) g', { maxFilas: 9999 });
  assert.equal(tope.filas.length, 500);

  desarrollo._ajustar({ maxCaracteres: 300 });
  try {
    const c = await sql("SELECT repeat('x', 50) FROM generate_series(1, 50)");
    assert.ok(c.filas.length < 50 && c.recortada);
    assert.match(c.por_que, /caracteres/);
  } finally { desarrollo._ajustar(null); }
  const larga = await sql("SELECT repeat('y', 5000) AS t");
  assert.equal(larga.filas[0][0].length, 1001, 'una celda larga se corta a 1.000 (+ «…»)');

  await rechaza('SELECT no_existe FROM usuario', /PostgreSQL: column "no_existe" does not exist/);
  await rechaza('SELEC 1', /empieza por «SELEC»/);
  await rechaza('', /Falta la consulta/);
}));

// ── Las migraciones ─────────────────────────────────────────────────────────

test('estado de las migraciones: en solo lectura, con la huella del corredor y lo modificado', () => conBase(async ({ consulta }) => {
  const r = await comoLaIA(DEV, () => desarrollo.estadoMigraciones({ quien: DEV, ultimas: 3 }));
  assert.equal(r.registro, 'ok');
  assert.equal(r.ultimas_aplicadas.length, 3);
  assert.ok(r.aplicadas_total > 300);
  assert.match(r.ultima_en_el_codigo, /^\d+-.*\.sql$/);
  for (const a of r.ultimas_aplicadas) assert.match(a.aplicada_en, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  // La misma huella que el corredor: si un .sql aplicado cambia, sale aquí.
  const uno = migraciones.ficheros()[0];
  await consulta(`UPDATE _migracion SET huella = '0000000000000000' WHERE fichero = $1`, [uno]);
  const r2 = await comoLaIA(DEV, () => desarrollo.estadoMigraciones({ quien: DEV }));
  assert.deepEqual(r2.modificadas.find(m => m.fichero === uno).huella_al_aplicarla, '0000000000000000');
  // Y una que falta en el registro sale pendiente.
  await consulta('DELETE FROM _migracion WHERE fichero = $1', [uno]);
  const r3 = await comoLaIA(DEV, () => desarrollo.estadoMigraciones({ quien: DEV }));
  assert.ok(r3.pendientes.includes(uno));
  // El corredor de siempre sigue igual (sin la opción, crea su tabla si falta).
  const deSiempre = await migraciones.estado();
  assert.ok(deSiempre.pendientes.some(p => p.fichero === uno));
}));

// ── El libro de auditoría ───────────────────────────────────────────────────

test('libro de auditoría: por registro, por persona, por origen; sin secretos; con tope', () => conBase(async ({ consulta, fabrica }) => {
  desarrollo._ajustar(null);
  const dev = await fabrica.usuario({ rol: 'desarrollador', nombre: 'Camila' });
  const u = await fabrica.usuario({ nombre: 'Antes' });
  await contexto.correr({ usuarioId: dev.id, origen: 'ia · prueba_libro', motivo: 'Pedido a la IA (prueba)' },
    () => require('../services/db').transaccion(cli => cli.query(`UPDATE usuario SET nombre = 'Después' WHERE id = $1`, [u.id])));
  await consulta(`INSERT INTO auditoria (tabla, registro, accion, usuario_id, origen, detalle)
                  VALUES ('ia_prueba', '1', 'lectura', $1, 'ia · prueba_libro', '{"pass_hash":"secreto","visto":true}')`, [dev.id]);
  const quien = { ...DEV, usuarioId: dev.id };
  const libro = args => comoLaIA(quien, () => desarrollo.libro({ quien, ...args }));

  const porRegistro = await libro({ tabla: 'usuario', registro: String(u.id) });
  const cambio = porRegistro.filas.find(f => f.accion === 'cambio');
  assert.ok(cambio, JSON.stringify(porRegistro.filas));
  assert.deepEqual(cambio.cambios.nombre, ['Antes', 'Después']);
  assert.deepEqual([cambio.usuario_id, cambio.quien, cambio.origen], [dev.id, 'Camila De Prueba', 'ia · prueba_libro']);
  assert.equal(cambio.antes, undefined, 'la fila entera solo con con_filas');
  assert.equal(porRegistro.filtros.desde, null, 'con registro, sin rango por defecto');

  const conFilas = await libro({ tabla: 'usuario', registro: String(u.id), conFilas: true });
  const c2 = conFilas.filas.find(f => f.accion === 'cambio');
  assert.equal(c2.despues.nombre, 'Después');
  assert.ok(!JSON.stringify(c2).includes('sin-contrasena'), 'la contraseña no está (ni en el libro ni aquí)');

  const porOrigen = await libro({ origen: 'ia · prueba_' });
  assert.ok(porOrigen.filas.length >= 2 && porOrigen.filas.every(f => f.origen.startsWith('ia · prueba_')));
  assert.match(porOrigen.filtros.desde, /^\d{4}-\d{2}-\d{2}$/, 'sin registro ni persona, los últimos 30 días');
  const apunte = porOrigen.filas.find(f => f.tabla === 'ia_prueba');
  assert.deepEqual(apunte.detalle, { pass_hash: '«oculto»', visto: true });

  const porPersona = await libro({ usuarioId: dev.id, limite: 1 });
  assert.equal(porPersona.filas.length, 1);
  assert.equal(porPersona.recortada, true);

  await assert.rejects(libro({ registro: '5' }), /hace falta su tabla/);
  await assert.rejects(libro({ desde: '2025-01-01', hasta: '2026-12-31' }), /como mucho 366/);
}));

// ── Las cuentas de BOLT ─────────────────────────────────────────────────────

test('cuentas de BOLT: por sede y estado, con su ficha y su última actividad; sin uuid ni teléfono', () => conBase(async ({ consulta, fabrica }) => {
  const madrid = await fabrica.conductor({ nombre: 'Marta', apellidos: 'Cuentaprueba' });
  const bcn = await fabrica.conductor({ nombre: 'Jordi', apellidos: 'Cuentaprueba' });
  const cuenta = async (uuid, nombre, estado, companyId, conductorId = null) => consulta(
    `INSERT INTO conductor_externo (conductor_id, enlazado_at, sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
     VALUES ($1, CASE WHEN $1::bigint IS NULL THEN NULL ELSE now() END, 'bolt', $2, $3, $4, '+34600000000', $5)`,
    [conductorId, uuid, nombre, estado, companyId]);
  await cuenta('uuid-prb-m1', 'Zzprueba Madrid Activa', 'active', 143626, madrid.id);
  await cuenta('uuid-prb-m2', 'Zzprueba Madrid Baja', 'deactivated', null);
  await cuenta('uuid-prb-b1', 'Zzprueba Bcn Activa', 'active', 329430);
  await cuenta('uuid-prb-b2', 'Zzprueba Bcn Suspendida', 'suspended', 329430);
  await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id) VALUES ('uuid-prb-b1', 'barcelona', $1)`, [bcn.id]);
  await consulta(`INSERT INTO bolt_state_log (driver_uuid, estado, ocurrido_at) VALUES ('uuid-prb-m1', 'waiting_orders', '2026-12-14 08:00+01')`);
  await consulta(`INSERT INTO sede_bolt_state_log (sede, company_id, driver_uuid, estado, ocurrido_at)
                  VALUES ('barcelona', 329430, 'uuid-prb-b1', 'has_order', '2026-12-13 21:15+01')`);

  const r = await comoLaIA(DEV, () => desarrollo.cuentasBolt({ quien: DEV, buscar: 'zzprueba' }));
  const [m, b] = r.sedes;
  assert.equal(m.sede, 'madrid');
  assert.deepEqual(m.cuentas.map(c => [c.nombre_en_bolt, c.estado, c.ficha && c.ficha.id, c.ultima_actividad]),
    [['Zzprueba Madrid Activa', 'activa', Number(madrid.id), '2026-12-14 08:00'], ['Zzprueba Madrid Baja', 'desactivada', null, null]],
    'sin empresa cuenta como de Madrid; la más activa primero');
  assert.ok(m.resumen.activa >= 1 && m.resumen.desactivada >= 1 && m.resumen.total >= 2);
  assert.equal(b.sede, 'barcelona');
  assert.deepEqual(b.cuentas.map(c => [c.nombre_en_bolt, c.estado, c.ficha && c.ficha.nombre, c.ultima_actividad]),
    [['Zzprueba Bcn Activa', 'activa', 'Cuentaprueba, Jordi', '2026-12-13 21:15'], ['Zzprueba Bcn Suspendida', 'suspendida', null, null]]);
  const texto = JSON.stringify(r);
  assert.ok(!texto.includes('uuid-prb') && !texto.includes('600000000'), 'ni uuid ni teléfono');

  const suspendidas = await comoLaIA(DEV, () => desarrollo.cuentasBolt({ quien: DEV, sede: 'barcelona', estado: 'suspendida', buscar: 'zzprueba' }));
  assert.deepEqual(suspendidas.sedes.map(s => s.cuentas.map(c => c.nombre_en_bolt)), [['Zzprueba Bcn Suspendida']]);
  const libres = await comoLaIA(DEV, () => desarrollo.cuentasBolt({ quien: DEV, sede: 'madrid', enlazada: false, buscar: 'zzprueba' }));
  assert.deepEqual(libres.sedes[0].cuentas.map(c => c.nombre_en_bolt), ['Zzprueba Madrid Baja']);
  await assert.rejects(desarrollo.cuentasBolt({ quien: DEV, estado: 'rara' }), /Estado desconocido/);
}));
