// ============================================================
// LA IA · EL CUADRANTE DE MADRID — los cambios que prepara (MCP, etapa 2)
// ============================================================
// Cada herramienta, llamada como la llama el núcleo: `preparar` dentro del
// contexto de SOLO LECTURA (la guarda de services/db, y además un espía que
// apunta cualquier INSERT/UPDATE/DELETE o transacción que se cuele), y
// `ejecutar` con los `datos` ya pasados por JSON (como salen de ia_propuesta)
// dentro del contexto firmado con la persona, el origen «ia · <herramienta>» y
// el motivo de la propuesta, como hace propuestas.service al confirmar.
//
// Lo que se prueba es lo que Tráfico tiene que poder creerse:
//   · el resumen dice lo que va a pasar de verdad (quién deja la plaza, desde
//     cuándo, qué suelta, a quién se aparta, cuándo vuelve el titular);
//   · lo que la pantalla no deja, la IA tampoco (dos coches el mismo día, el
//     coche ocupado sin motivo, el bloque de días repetido en el cuadrante, la
//     plaza de refuerzo sin evento…), con un error legible;
//   · lo que se hace al confirmar es lo que se preparó, en la base, y queda en
//     el libro de auditoría a nombre de la persona;
//   · si el coche cambió entre preparar y confirmar, no se hace nada;
//   · la llave es la de EDITAR el planificador;
//   · nada sale fuera (ninguna petición de red).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const express = require('express');

// ── Para el camino entero (MCP → propuesta → confirmar_cambio): oauth.service
// de mentira ANTES de cargar el controlador, como test/ia-cambios.test.js. ──
const pases = new Map();
const OAUTH = path.join(__dirname, '..', 'modules', 'IA', 'oauth.service.js');
require.cache[OAUTH] = {
  id: OAUTH, filename: OAUTH, loaded: true,
  exports: {
    baseDe: req => (/^(localhost|127\.0\.0\.1)(:\d+)?$/.test(String(req.headers.host || '')) ? 'http://' + req.headers.host : null),
    verificarPase: async (token, recurso) => { const x = pases.get(token); return x && recurso === x.recurso ? x : null; },
  },
};

const db = require('../services/db');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const familia = require('../modules/IA/herramientas/planificador_cambios');

const herramienta = nombre => familia.find(h => h.nombre === nombre);

// ── Fechas: la semana que viene ──────────────────────────────────────────────
const hoyMadrid = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
function sumar(iso, n) {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
}
const isodow = iso => ((new Date(iso + 'T12:00:00Z').getUTCDay() + 6) % 7) + 1;
const lunesQueViene = () => sumar(hoyMadrid(), 8 - isodow(hoyMadrid()));
const dd = iso => iso.split('-').reverse().join('/');

// ── Quién pide el cambio y cómo lo corre el núcleo ───────────────────────────

/** Un `quien` como el del núcleo: con sus llaves, la misma lógica que controlAcceso. */
function quienCon(u, claves = ['/planificador', '/planificador/editar'], { accesoTotal = false } = {}) {
  return {
    usuarioId: u.id, nombre: u.nombre, rol: 'trafico', accesoTotal,
    puede: (path, metodo = 'GET') => {
      if (accesoTotal) return true;
      const k = permisos.claveDeRuta(path, metodo);
      return !k || claves.includes(k);
    },
  };
}

const ESCRIBE = /\b(INSERT\s+INTO|UPDATE\s+[\w."]+\s+SET|DELETE\s+FROM|MERGE\s+INTO|TRUNCATE|nextval\s*\()/i;

/** Espía de la red: ningún cambio del cuadrante sale del ERP. */
function sinRed() {
  const llamadas = [];
  const original = global.fetch;
  global.fetch = async (url) => { llamadas.push(String(url)); throw new Error('Sin red en las pruebas'); };
  return () => { global.fetch = original; return llamadas; };
}

/**
 * PREPARAR como el núcleo: con la llave de su ruta, en soloLectura y con un
 * espía que apunta cualquier escritura o transacción. Devuelve lo preparado con
 * los `datos` pasados por JSON, que es como salen de ia_propuesta.
 */
async function preparar(nombre, args, quien) {
  const h = herramienta(nombre);
  assert.ok(h.escribe, `${nombre} es de las que escriben`);
  assert.ok(quien.puede(h.ruta[1], h.ruta[0]), `quien prepara tiene la llave de ${nombre}`);
  const escrituras = [];
  const consulta0 = db.consulta;
  const transaccion0 = db.transaccion;
  db.consulta = (sql, p) => {
    if (ESCRIBE.test(String(sql))) escrituras.push(String(sql).trim().slice(0, 80));
    return consulta0(sql, p);
  };
  db.transaccion = fn => { escrituras.push('transaccion()'); return transaccion0(fn); };
  const red = sinRed();
  try {
    const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
      () => h.preparar(args, quien));
    assert.equal(typeof r.resumen, 'string');
    assert.ok(r.resumen.length > 20 && r.resumen.length <= 300, `el resumen es una frase de ≤ 300 (tiene ${r.resumen.length})`);
    assert.ok(!/\d{4}-\d{2}-\d{2}/.test(r.resumen), 'las fechas del resumen van en dd/mm/aaaa');
    return { ...r, datos: JSON.parse(JSON.stringify(r.datos)) };
  } finally {
    db.consulta = consulta0;
    db.transaccion = transaccion0;
    assert.deepEqual(red(), [], `${nombre}: preparar no sale a la red`);
    assert.deepEqual(escrituras, [], `${nombre}: preparar no escribe nada`);
  }
}

const MOTIVO = 'Pedido a la IA (Claude Code) y confirmado por la persona (chat) · propuesta 1';

/** EJECUTAR como propuestas.service al confirmar: firmado, sin soloLectura y sin red. */
async function ejecutar(nombre, datos, quien) {
  const h = herramienta(nombre);
  const red = sinRed();
  try {
    return await contexto.correr({ usuarioId: quien.usuarioId, origen: `ia · ${nombre}`.slice(0, 40), motivo: MOTIVO },
      () => h.ejecutar(datos, quien));
  } finally {
    assert.deepEqual(red(), [], `${nombre}: ejecutar no sale a la red`);
  }
}

/** Un error para la IA (fallo de apoyo.js), con ese texto. */
const paraLaIA = re => e => e.paraLaIA === true && re.test(e.message);

/** Lo último apuntado en el libro de auditoría. */
const ultimoLibro = async consulta => Number((await consulta('SELECT COALESCE(max(id), 0) AS n FROM auditoria')).rows[0].n);
/** Lo que el libro apuntó de una tabla después de `desde`. */
async function libro(consulta, tabla, desde) {
  return (await consulta('SELECT accion, usuario_id, origen, motivo FROM auditoria WHERE tabla = $1 AND id > $2 ORDER BY id', [tabla, desde])).rows;
}
function firmadoPor(filas, u, nombre) {
  assert.ok(filas.length > 0, 'el libro lo apunta');
  for (const f of filas) {
    assert.equal(Number(f.usuario_id), Number(u.id), 'a nombre de quien lo confirmó');
    assert.equal(f.origen, `ia · ${nombre}`.slice(0, 40), 'desde la IA, con la herramienta');
    // El libro guarda el porqué en los cambios y los borrados; un alta no lo lleva (db/247).
    if (f.accion !== 'alta') assert.equal(f.motivo, MOTIVO, 'con el motivo de la propuesta');
  }
}

// ── El cuadrante de Madrid, inventado ────────────────────────────────────────
//
//   Cuadrante 1 · Getafe Prueba Cambios
//     CAM1PRB  descansa L M   fijo día Ana · fijo noche Bea · CT1 día Carla (L M)
//     CAM2PRB  descansa X J   fijo día Eva (de vacaciones X-V de la semana que viene)
//   Sin cuadrante
//     CAM3PRB  vacío, sin descanso
//   Dani y Gil, sin plaza. Futura, con el alta dentro de dos semanas (en proceso).
//   Berta es una ficha de Barcelona; Ido se fue (sin contrato abierto).
async function montar({ consulta, fabrica }) {
  const L = lunesQueViene();
  const desde = sumar(L, -14);
  const una = async (sql, p) => (await consulta(sql, p)).rows[0];
  const z = (await una(`INSERT INTO base_zona (nombre, lat, lng) VALUES ('Getafe Prueba Cambios', 40.3, -3.7) RETURNING id`)).id;
  const c1 = (await una(`INSERT INTO cuadrante (nombre, base_zona_id) VALUES ('Cuadrante de prueba', $1) RETURNING id`, [z])).id;

  async function coche(matricula, cu, descanso = []) {
    const v = await fabrica.vehiculo({ matricula });
    if (cu) await consulta('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [v.id, cu]);
    const plaza = {};
    for (const slot of [0, 1, 2, 3, 4, 5]) {
      plaza[slot] = (await una('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, $2) RETURNING id', [v.id, slot])).id;
    }
    if (descanso.length) {
      const d = await una('INSERT INTO vehiculo_descanso (vehiculo_id, desde) VALUES ($1, $2) RETURNING id', [v.id, desde]);
      for (const x of descanso) await consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, $2)', [d.id, x]);
    }
    return { id: v.id, matricula, plaza };
  }
  const A = await coche('CAM1PRB', c1, [1, 2]);
  const B = await coche('CAM2PRB', c1, [3, 4]);
  const C = await coche('CAM3PRB', null);

  const persona = async (nombre, extra = {}) => (await fabrica.conductor({ nombre, apellidos: 'Cambios Prueba', ...extra })).id;
  const ana = await persona('Ana');
  const bea = await persona('Bea');
  const carla = await persona('Carla');
  const dani = await persona('Dani');
  const eva = await persona('Eva');
  const gil = await persona('Gil');
  const futura = await persona('Futura', { alta: sumar(L, 7) });
  const ido = await persona('Ido', { alta: '2025-01-01', baja: '2025-06-30' });
  // Una ficha de Barcelona no tiene contrato de Madrid (db/319): se crea a mano.
  const berta = Number((await una(`INSERT INTO conductor (nombre, apellidos, sede) VALUES ('Berta', 'Cambios Prueba', 'barcelona') RETURNING id`)).id);
  // Un teléfono que nunca tiene que salir.
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                  VALUES ($1, '+34600111222', 'manual', TRUE, '2026-01-01')`, [ana]);

  async function poner(plazaId, conductorId, dias = null) {
    const a = await una('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3) RETURNING id', [plazaId, conductorId, desde]);
    for (const d of dias || []) await consulta('INSERT INTO asignacion_dia (asignacion_id, dia_semana) VALUES ($1, $2)', [a.id, d]);
    return a.id;
  }
  await poner(A.plaza[0], ana);
  await poner(A.plaza[1], bea);
  await poner(A.plaza[2], carla, [1, 2]);
  await poner(B.plaza[0], eva);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, motivo)
                  VALUES ($1, 'vacaciones', $2, $3, 'Texto libre de prueba')`, [eva, sumar(L, 2), sumar(L, 4)]);

  return { L, A, B, C, una, ids: { ana, bea, carla, dani, eva, gil, futura, ido, berta } };
}

/** La asignación de una persona en una plaza (la más reciente). */
async function asignaciones(consulta, plazaId) {
  return (await consulta(
    `SELECT conductor_id::int AS conductor_id, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta, evento_id
       FROM asignacion WHERE plaza_id = $1 ORDER BY desde, id`, [plazaId])).rows;
}

// ── El catálogo ─────────────────────────────────────────────────────────────

test('las herramientas del cuadrante: bien formadas, con la llave de EDITAR el planificador y diciendo que se confirman', () => {
  const nombres = require('../modules/IA/herramientas').todas().map(h => h.nombre);
  const escriben = familia.filter(h => h.escribe);
  assert.ok(escriben.length >= 10, 'diez cambios de cada día');
  for (const h of escriben) {
    assert.ok(nombres.includes(h.nombre), `el catálogo carga ${h.nombre}`);
    assert.equal(typeof h.preparar, 'function');
    assert.equal(permisos.claveDeRuta(h.ruta[1], h.ruta[0]), '/planificador/editar', `${h.nombre}: la llave de editar`);
    assert.ok(/Prepara el cambio: no se hace hasta que la persona lo confirma\./.test(h.descripcion), `${h.nombre} lo dice`);
    assert.equal(h.entrada.additionalProperties, false);
    assert.ok(!/^\s*$/.test(h.titulo));
  }
  const lectura = herramienta('plazas_del_coche');
  assert.ok(!lectura.escribe && !lectura.preparar);
  assert.equal(permisos.claveDeRuta(lectura.ruta[1], lectura.ruta[0]), '/planificador', 'mirar pide la de mirar');
  // Quien solo MIRA el planificador no puede preparar cambios; quien edita, sí.
  const mira = quienCon({ id: 1 }, ['/planificador']);
  const edita = quienCon({ id: 1 });
  for (const h of escriben) {
    assert.equal(mira.puede(h.ruta[1], h.ruta[0]), false, `${h.nombre}: sin la llave de editar, no`);
    assert.equal(edita.puede(h.ruta[1], h.ruta[0]), true);
  }
  assert.equal(quienCon({ id: 1 }, [], { accesoTotal: true }).puede(...herramienta('planificar_conductor').ruta.slice().reverse()), true);
});

// ── plazas_del_coche ────────────────────────────────────────────────────────

test('plazas_del_coche: las plazas de un coche y quién las lleva, sin ids ni teléfonos', () => conBase(async h => {
  const { L, ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const h0 = herramienta('plazas_del_coche');
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
    () => h0.ejecutar({ matricula: 'cam1 prb', dia: L }, quien));
  assert.equal(r.matricula, 'CAM1PRB');
  assert.equal(r.cuadrante, 1);
  assert.equal(r.zona, 'Getafe Prueba Cambios');
  assert.deepEqual(r.descanso, { coche: 'L M' });
  assert.deepEqual(r.plazas.map(p => p.puesto), ['fijo_dia', 'fijo_noche', 'ct1_dia', 'ct1_noche'], 'sin evento, sin las de refuerzo');
  assert.deepEqual(r.plazas[0].lleva, { conductor_id: ids.ana, nombre: 'Ana Cambios Prueba', desde: sumar(L, -14), hasta: null });
  assert.equal(r.plazas[2].lleva.dias, 'L M', 'el correturnos, con sus días');
  assert.equal(r.plazas[3].lleva, undefined, 'la CT1 de noche, vacía');
  const txt = JSON.stringify(r);
  for (const no of ['plazaId', 'asignacion', 'vehiculoId', '600111222']) assert.ok(!txt.includes(no), `no sale «${no}»`);
  await assert.rejects(contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
    () => h0.ejecutar({ matricula: 'NOEXISTE' }, quien)), paraLaIA(/No hay ningún coche con la matrícula NOEXISTE/));
}));

// ── planificar_conductor ────────────────────────────────────────────────────

test('planificar_conductor: poner a alguien en un hueco; lo que se confirma es lo que se hace, firmado en el libro', () => conBase(async h => {
  const { L, C, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);

  const p = await preparar('planificar_conductor', { conductor_id: ids.dani, matricula: 'CAM3PRB', puesto: 'fijo_noche', desde: L }, quien);
  assert.equal(p.resumen, `Poner a Dani Cambios Prueba (ficha ${ids.dani}) de Fijo de noche en el CAM3PRB desde el ${dd(L)}.`);
  assert.equal(p.detalle.desde, L);
  assert.equal(p.detalle.hasta, null);
  assert.deepEqual(await asignaciones(h.consulta, C.plaza[1]), [], 'preparar no ha puesto a nadie');

  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('planificar_conductor', p.datos, quien);
  assert.match(r.hecho, /Planificado: Dani Cambios Prueba/);
  assert.deepEqual(await asignaciones(h.consulta, C.plaza[1]), [{ conductor_id: ids.dani, desde: L, hasta: null, evento_id: null }]);
  firmadoPor(await libro(h.consulta, 'asignacion', antes), u, 'planificar_conductor');
}));

test('planificar_conductor: en una plaza ocupada, quien la llevaba la deja la víspera y el resumen lo dice', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const p = await preparar('planificar_conductor', { conductor_id: ids.dani, matricula: 'CAM1PRB', puesto: 'fijo_dia', desde: L }, quien);
  assert.match(p.resumen, new RegExp(`Ana Cambios Prueba \\(ficha ${ids.ana}\\) deja esa plaza`));
  assert.deepEqual(p.detalle.deja_la_plaza, { conductor_id: ids.ana, nombre: 'Ana Cambios Prueba', ultimo_dia: sumar(L, -1), no_habia_empezado: false });
  await ejecutar('planificar_conductor', p.datos, quien);
  const filas = await asignaciones(h.consulta, A.plaza[0]);
  assert.deepEqual(filas.map(f => [f.conductor_id, f.desde, f.hasta]), [[ids.ana, sumar(L, -14), sumar(L, -1)], [ids.dani, L, null]]);
}));

test('planificar_conductor: nadie lleva dos coches; con mover: true suelta el suyo en el mismo movimiento', () => conBase(async h => {
  const { L, A, C, ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  await assert.rejects(preparar('planificar_conductor', { conductor_id: ids.ana, matricula: 'CAM3PRB', puesto: 'fijo_dia', desde: L }, quien),
    paraLaIA(/ya lleva el CAM1PRB \(día\).*nadie lleva dos coches.*mover: true/));

  const p = await preparar('planificar_conductor', { conductor_id: ids.ana, matricula: 'CAM3PRB', puesto: 'fijo_dia', desde: L, mover: true }, quien);
  assert.match(p.resumen, /suelta el CAM1PRB desde ese día/);
  assert.deepEqual(p.detalle.suelta, [{ matricula: 'CAM1PRB', puesto: 'Fijo de día' }]);
  await ejecutar('planificar_conductor', p.datos, quien);
  assert.deepEqual((await asignaciones(h.consulta, A.plaza[0])).map(f => f.hasta), [sumar(L, -1)], 'deja el CAM1PRB la víspera');
  assert.deepEqual((await asignaciones(h.consulta, C.plaza[0])).map(f => [f.conductor_id, f.desde]), [[ids.ana, L]]);
}));

test('planificar_conductor: el fijo libra el descanso de ESA semana, no el de hoy (el coche cambia de L M a S D el lunes)', () => conBase(async h => {
  // 17/12/2026, 1210MJY: el descanso pasaba de L M a S D el lunes y el correturnos
  // ya cubría S D desde ese lunes. Al poner al fijo desde el lunes, la comprobación
  // leía el descanso de HOY (L M), le contaba el sábado y decía que el coche ya lo
  // llevaba el correturnos.
  const { L, C, ids, una } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const descanso = async (desde, hasta, dias) => {
    const d = await una('INSERT INTO vehiculo_descanso (vehiculo_id, desde, hasta) VALUES ($1, $2, $3) RETURNING id', [C.id, desde, hasta]);
    for (const x of dias) await h.consulta('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, $2)', [d.id, x]);
  };
  await descanso(sumar(L, -14), sumar(L, -1), [1, 2]);
  await descanso(L, null, [6, 7]);
  const ct = await una('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3) RETURNING id', [C.plaza[2], ids.gil, L]);
  for (const x of [6, 7]) await h.consulta('INSERT INTO asignacion_dia (asignacion_id, dia_semana) VALUES ($1, $2)', [ct.id, x]);

  const p = await preparar('planificar_conductor', { conductor_id: ids.dani, matricula: 'CAM3PRB', puesto: 'fijo_dia', desde: L }, quien);
  assert.doesNotMatch(p.resumen, /a la fuerza|aparta/, 'nadie a quien apartar: el sábado y el domingo los libra');
  await ejecutar('planificar_conductor', p.datos, quien);
  assert.deepEqual((await asignaciones(h.consulta, C.plaza[0])).map(f => [f.conductor_id, f.desde, f.hasta]), [[ids.dani, L, null]]);

  // Y lo que sale de verdad esa semana: Dani de lunes a viernes, Gil el fin de semana.
  const cob = (await h.consulta(
    `SELECT to_char(dia, 'YYYY-MM-DD') AS dia, conductor_id::int AS c FROM f_cobertura($1::date, $2::date, TRUE)
      WHERE vehiculo_id = $3 AND turno_id = 1 ORDER BY dia`, [L, sumar(L, 6), C.id])).rows;
  assert.deepEqual(cob.map(r => [r.dia, r.c]), [0, 1, 2, 3, 4, 5, 6].map(n => [sumar(L, n), n < 5 ? ids.dani : ids.gil]));
}));

test('planificar_conductor: el coche ocupado desde otra plaza solo A LA FUERZA, con motivo; queda el relevo', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  // CT1 de noche del CAM1PRB el miércoles: ese día lo lleva Bea (fija de noche).
  const args = { conductor_id: ids.dani, matricula: 'CAM1PRB', puesto: 'ct1_noche', desde: L, dias: ['X'] };
  await assert.rejects(preparar('planificar_conductor', args, quien), paraLaIA(/ya lo lleva Bea Cambios Prueba 1 día\(s\).*A LA FUERZA.*apartar_codigo/));
  const p = await preparar('planificar_conductor', { ...args, apartar_codigo: 'no_sale', apartar_motivo: 'Dice que el miércoles no puede' }, quien);
  assert.match(p.resumen, /a la fuerza: aparta 1 día\(s\) a Bea Cambios Prueba \(no_sale\)/);
  assert.match(p.resumen, /\(días X\)/);
  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('planificar_conductor', p.datos, quien);
  assert.equal(r.apartados, 1);
  const rel = (await h.consulta('SELECT conductor_sale::int AS sale, conductor_entra::int AS entra, motivo_codigo, to_char(dia, \'YYYY-MM-DD\') AS dia FROM plan_relevo WHERE vehiculo_id = $1', [A.id])).rows;
  assert.deepEqual(rel, [{ sale: ids.bea, entra: ids.dani, motivo_codigo: 'no_sale', dia: sumar(L, 2) }]);
  firmadoPor(await libro(h.consulta, 'plan_relevo', antes), u, 'planificar_conductor');
  // Sin nadie a quien apartar, el motivo sobra.
  await assert.rejects(preparar('planificar_conductor', { conductor_id: ids.gil, matricula: 'CAM3PRB', puesto: 'fijo_dia', apartar_motivo: 'Por si acaso' }, quien),
    paraLaIA(/no hay a quién apartar/));
}));

test('planificar_conductor: lo que la pantalla no deja, la IA tampoco (y se dice por qué)', () => conBase(async h => {
  const { L, ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const prep = args => preparar('planificar_conductor', { matricula: 'CAM3PRB', puesto: 'fijo_dia', desde: L, ...args }, quien);
  await assert.rejects(prep({ conductor_id: ids.dani, dias: ['L'] }), paraLaIA(/Un fijo no elige días/));
  await assert.rejects(prep({ conductor_id: ids.dani, puesto: 'ct2_dia' }), paraLaIA(/refuerzo \(CT2\) solo se abren con un evento/));
  await assert.rejects(prep({ conductor_id: ids.berta }), paraLaIA(/ficha de Barcelona/));
  await assert.rejects(prep({ conductor_id: ids.ido }), paraLaIA(/no tiene un contrato abierto/));
  await assert.rejects(prep({ conductor_id: 987654321 }), paraLaIA(/No hay ninguna ficha de conductor con el id 987654321/));
  await assert.rejects(prep({ conductor_id: ids.dani, matricula: 'NOEXISTE' }), paraLaIA(/No hay ningún coche/));
  await assert.rejects(prep({ conductor_id: ids.dani, desde: sumar(hoyMadrid(), -40) }), paraLaIA(/más de un mes/));
  await assert.rejects(prep({ conductor_id: ids.dani, hasta: sumar(L, -1) }), paraLaIA(/no puede ser anterior/));
  await assert.rejects(prep({ conductor_id: ids.ana, matricula: 'CAM1PRB' }), paraLaIA(/ya lleva la plaza Fijo de día del CAM1PRB así.*nada que cambiar/));
  // Ajustar la suya (ponerle fin) sí es un cambio, y se dice como tal.
  const fin = await prep({ conductor_id: ids.ana, matricula: 'CAM1PRB', hasta: sumar(L, 20) });
  assert.match(fin.resumen, new RegExp(`^Ajustar la plaza de Ana Cambios Prueba .* hasta el ${dd(sumar(L, 20))}`));
  // Quien aún no ha entrado empieza el día de su alta, y se dice.
  const f = await prep({ conductor_id: ids.futura });
  assert.equal(f.detalle.desde, sumar(L, 7));
  assert.match(f.resumen, new RegExp(`desde el ${dd(sumar(L, 7))}`));
  assert.ok(f.detalle.avisos.some(a => /su alta/.test(a)));
}));

test('planificar_conductor: con un evento abierto se pregunta; solo durante el evento, el apaño caduca con él', () => conBase(async h => {
  const { L, A, ids, una } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const ev = (await una(`INSERT INTO evento_operativo (nombre, desde, hasta) VALUES ('Evento de prueba cambios', $1, $2) RETURNING id`, [L, sumar(L, 2)])).id;
  const args = { conductor_id: ids.dani, matricula: 'CAM1PRB', puesto: 'ct2_dia', desde: L, dias: ['L', 'M', 'X'] };
  await assert.rejects(preparar('planificar_conductor', args, quien), paraLaIA(/cae en el evento «Evento de prueba cambios».*solo_evento/));
  const p = await preparar('planificar_conductor', { ...args, solo_evento: true, apartar_codigo: 'refuerzo', apartar_motivo: 'Refuerzo del evento' }, quien);
  assert.match(p.resumen, /solo durante el evento «Evento de prueba cambios»/);
  assert.match(p.resumen, new RegExp(`hasta el ${dd(sumar(L, 2))}`));
  await ejecutar('planificar_conductor', p.datos, quien);
  const filas = await asignaciones(h.consulta, A.plaza[4]);
  assert.equal(filas.length, 1);
  assert.deepEqual([filas[0].conductor_id, filas[0].desde, filas[0].hasta, String(filas[0].evento_id)], [ids.dani, L, sumar(L, 2), String(ev)]);
}));

test('planificar_conductor: si el coche cambió entre preparar y confirmar, no se hace nada', () => conBase(async h => {
  const { L, C, ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  const p = await preparar('planificar_conductor', { conductor_id: ids.dani, matricula: 'CAM3PRB', puesto: 'fijo_noche', desde: L }, quien);
  // Mientras tanto, otro pone a Gil en esa plaza desde la pantalla.
  await h.consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [C.plaza[1], ids.gil, sumar(L, -1)]);
  await assert.rejects(ejecutar('planificar_conductor', p.datos, quien), paraLaIA(/ha cambiado desde que se preparó/));
  assert.deepEqual((await asignaciones(h.consulta, C.plaza[1])).map(f => f.conductor_id), [ids.gil], 'Gil sigue ahí y Dani no entró');
}));

// ── quitar_de_plaza ─────────────────────────────────────────────────────────

test('quitar_de_plaza: deja la plaza desde un día (último día, la víspera); vacía o de otro, no', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await assert.rejects(preparar('quitar_de_plaza', { matricula: 'CAM1PRB', puesto: 'ct1_noche', desde: L }, quien), paraLaIA(/está libre/));
  await assert.rejects(preparar('quitar_de_plaza', { matricula: 'CAM1PRB', puesto: 'fijo_noche', desde: L, conductor_id: ids.ana }, quien),
    paraLaIA(/la lleva Bea Cambios Prueba/));
  const p = await preparar('quitar_de_plaza', { matricula: 'CAM1PRB', puesto: 'fijo_noche', desde: L }, quien);
  assert.equal(p.resumen, `Quitar a Bea Cambios Prueba (ficha ${ids.bea}) de Fijo de noche en el CAM1PRB (cuadrante 1) desde el ${dd(L)}: su último día es el ${dd(sumar(L, -1))}.`);
  const antes = await ultimoLibro(h.consulta);
  await ejecutar('quitar_de_plaza', p.datos, quien);
  assert.deepEqual((await asignaciones(h.consulta, A.plaza[1])).map(f => f.hasta), [sumar(L, -1)]);
  firmadoPor(await libro(h.consulta, 'asignacion', antes), u, 'quitar_de_plaza');
}));

// ── cubrir_ausencia ─────────────────────────────────────────────────────────

test('cubrir_ausencia: cubre las vacaciones con sus fechas y la plaza vuelve sola a su dueña', () => conBase(async h => {
  const { L, B, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  const p = await preparar('cubrir_ausencia', { titular_id: ids.eva, conductor_id: ids.dani }, quien);
  assert.equal(p.resumen, `Que Dani Cambios Prueba (ficha ${ids.dani}) cubra a Eva Cambios Prueba (ficha ${ids.eva}) (vacaciones) en el CAM2PRB ` +
    `(Fijo de día) del ${dd(sumar(L, 2))} al ${dd(sumar(L, 4))}; Eva Cambios Prueba recupera su plaza el ${dd(sumar(L, 5))}.`);
  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('cubrir_ausencia', p.datos, quien);
  assert.equal(r.recupera_su_plaza_el, sumar(L, 5));
  assert.deepEqual((await asignaciones(h.consulta, B.plaza[0])).map(f => [f.conductor_id, f.desde, f.hasta]), [
    [ids.eva, sumar(L, -14), sumar(L, 1)], [ids.dani, sumar(L, 2), sumar(L, 4)], [ids.eva, sumar(L, 5), null]]);
  firmadoPor(await libro(h.consulta, 'asignacion', antes), u, 'cubrir_ausencia');
}));

test('cubrir_ausencia: quien ya lleva otro coche esos días no cubre; sin plaza no hay nada que cubrir', () => conBase(async h => {
  const { ids } = await montar(h);
  const quien = quienCon(await h.fabrica.usuario());
  await assert.rejects(preparar('cubrir_ausencia', { titular_id: ids.eva, conductor_id: ids.ana }, quien),
    paraLaIA(/Ana Cambios Prueba.*ya lleva el CAM1PRB.*nadie lleva dos coches/));
  await assert.rejects(preparar('cubrir_ausencia', { titular_id: ids.gil, conductor_id: ids.dani }, quien), paraLaIA(/no tiene ninguna plaza/));
  await assert.rejects(preparar('cubrir_ausencia', { titular_id: ids.ana, conductor_id: ids.dani }, quien), paraLaIA(/ninguna ausencia apuntada/));
  await assert.rejects(preparar('cubrir_ausencia', { titular_id: ids.dani, conductor_id: ids.dani }, quien), paraLaIA(/la misma persona/));
}));

// ── fijar_descanso ──────────────────────────────────────────────────────────

test('fijar_descanso: el bloque no se repite en el cuadrante; se cambia, se avisa del CT y queda en el libro', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await assert.rejects(preparar('fijar_descanso', { matricula: 'CAM1PRB', dias: ['X', 'J'], desde: L }, quien), paraLaIA(/chocan con CAM2PRB/));
  await assert.rejects(preparar('fijar_descanso', { matricula: 'CAM1PRB', dias: ['L', 'M'], desde: L }, quien), paraLaIA(/ya descansa L M/));
  await assert.rejects(preparar('fijar_descanso', { matricula: 'CAM1PRB', dias: ['V'], turno: 'noche', desde: L }, quien), paraLaIA(/Solo un coche sin correturnos/));
  const p = await preparar('fijar_descanso', { matricula: 'CAM1PRB', dias: ['S', 'V'], desde: L }, quien);
  assert.equal(p.resumen, `Cambiar el descanso del CAM1PRB a V S desde el ${dd(L)} (antes: L M): sus fijos librarán V S.`);
  assert.ok(p.detalle.avisos.some(a => /Carla Cambios Prueba.*L M.*no cambian solos/.test(a)), 'avisa de los días del correturnos');
  const antes = await ultimoLibro(h.consulta);
  await ejecutar('fijar_descanso', p.datos, quien);
  const d = (await h.consulta(
    `SELECT to_char(vd.desde, 'YYYY-MM-DD') AS desde, array_agg(vdd.dia_semana::int ORDER BY vdd.dia_semana) AS dias
       FROM vehiculo_descanso vd JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
      WHERE vd.vehiculo_id = $1 AND vd.hasta IS NULL GROUP BY vd.id, vd.desde`, [A.id])).rows;
  assert.deepEqual(d, [{ desde: L, dias: [5, 6] }]);
  firmadoPor(await libro(h.consulta, 'vehiculo_descanso', antes), u, 'fijar_descanso');
  assert.ok(ids.carla);
}));

// ── libranza excepcional ────────────────────────────────────────────────────

test('poner_libranza_excepcional y quitar_libranza_excepcional: el cambio de un día, una sola vez, y se deshace', () => conBase(async h => {
  const { L, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  // Ana (fija de día del CAM1PRB, que descansa L M): trabaja el lunes y libra el miércoles.
  const p = await preparar('poner_libranza_excepcional', { conductor_id: ids.ana, dia_trabaja: L, dia_libra: sumar(L, 2), motivo: 'Cambio pedido' }, quien);
  assert.equal(p.resumen, `Libranza excepcional de Ana Cambios Prueba (ficha ${ids.ana}): trabaja el lunes ${dd(L)}, que libraba, y libra el miércoles ${dd(sumar(L, 2))}.`);
  assert.deepEqual([p.detalle.trabaja.antes, p.detalle.libra.antes], ['libra', 'trabaja']);
  const antes = await ultimoLibro(h.consulta);
  await ejecutar('poner_libranza_excepcional', p.datos, quien);
  const filas = (await h.consulta(`SELECT to_char(dia_trabaja, 'YYYY-MM-DD') AS t, to_char(dia_libra, 'YYYY-MM-DD') AS l, autorizado_por FROM libranza_excepcional WHERE conductor_id = $1`, [ids.ana])).rows;
  assert.deepEqual(filas, [{ t: L, l: sumar(L, 2), autorizado_por: u.id }]);
  firmadoPor(await libro(h.consulta, 'libranza_excepcional', antes), u, 'poner_libranza_excepcional');

  await assert.rejects(preparar('poner_libranza_excepcional', { conductor_id: ids.ana, dia_trabaja: L, dia_libra: sumar(L, 3) }, quien), paraLaIA(/ya tiene una libranza excepcional/));
  await assert.rejects(preparar('poner_libranza_excepcional', { conductor_id: ids.ana, dia_trabaja: L, dia_libra: L }, quien), paraLaIA(/no pueden ser el mismo/));

  const q = await preparar('quitar_libranza_excepcional', { conductor_id: ids.ana, fecha: sumar(L, 2) }, quien);
  assert.match(q.resumen, /Quitar la libranza excepcional de Ana Cambios Prueba.*vuelve a su descanso de siempre/);
  await ejecutar('quitar_libranza_excepcional', q.datos, quien);
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM libranza_excepcional WHERE conductor_id = $1', [ids.ana])).rows[0].n, 0);
  await assert.rejects(ejecutar('quitar_libranza_excepcional', q.datos, quien), paraLaIA(/ya no está/), 'dos veces, no');
  await assert.rejects(preparar('quitar_libranza_excepcional', { conductor_id: ids.ana, fecha: L }, quien), paraLaIA(/no tiene ninguna libranza excepcional/));
}));

// ── cambiar_coche ───────────────────────────────────────────────────────────

test('cambiar_coche: la tripulación pasa entera a otro coche; el destino ocupado solo quitándoles la plaza', () => conBase(async h => {
  const { L, A, C, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await assert.rejects(preparar('cambiar_coche', { de_matricula: 'CAM1PRB', a_matricula: 'CAM2PRB', desde: L }, quien),
    paraLaIA(/El CAM2PRB ya lleva gente: Eva Cambios Prueba \(Fijo de día\).*quitar_a_los_del_destino/));
  await assert.rejects(preparar('cambiar_coche', { de_matricula: 'CAM3PRB', a_matricula: 'CAM1PRB', desde: L }, quien), paraLaIA(/no tiene a nadie colocado/));
  const p = await preparar('cambiar_coche', { de_matricula: 'CAM1PRB', a_matricula: 'CAM3PRB', desde: L }, quien);
  assert.match(p.resumen, new RegExp(`^Pasar a la gente del CAM1PRB al CAM3PRB desde el ${dd(L)}: Ana Cambios Prueba \\(Fijo de día\\), Bea Cambios Prueba \\(Fijo de noche\\) y Carla Cambios Prueba \\(CT1 de día\\)`));
  assert.ok(p.detalle.avisos.some(a => /descanso es de cada coche/.test(a)), 'avisa de que el descanso no viaja');
  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('cambiar_coche', p.datos, quien);
  assert.equal(r.movidos, 3);
  assert.deepEqual((await asignaciones(h.consulta, C.plaza[2])).map(f => [f.conductor_id, f.desde]), [[ids.carla, L]]);
  assert.deepEqual((await asignaciones(h.consulta, A.plaza[0])).map(f => f.hasta), [sumar(L, -1)]);
  firmadoPor(await libro(h.consulta, 'asignacion', antes), u, 'cambiar_coche');

  // Con el destino ocupado y el permiso de quitarles la plaza.
  const q = await preparar('cambiar_coche', { de_matricula: 'CAM3PRB', a_matricula: 'CAM2PRB', desde: sumar(L, 7), turno: 'noche', quitar_a_los_del_destino: true }, quien);
  assert.match(q.resumen, /Eva Cambios Prueba pierde su plaza en el CAM2PRB/);
  assert.match(q.resumen, /solo la noche/);
}));

// ── reservar_plaza / quitar_reserva ─────────────────────────────────────────

test('reservar_plaza y quitar_reserva: para quien llega se planifica desde su alta; quitarla lo deshace', () => conBase(async h => {
  const { L, C, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await assert.rejects(preparar('reservar_plaza', { matricula: 'CAM3PRB', puesto: 'fijo_dia' }, quien), paraLaIA(/para quién/));
  await assert.rejects(preparar('reservar_plaza', { matricula: 'CAM3PRB', puesto: 'fijo_dia', conductor_id: ids.dani }, quien), paraLaIA(/no está en proceso de alta/));

  const p = await preparar('reservar_plaza', { matricula: 'CAM3PRB', puesto: 'fijo_dia', conductor_id: ids.futura }, quien);
  assert.equal(p.resumen, `Reservar la plaza Fijo de día del CAM3PRB para Futura Cambios Prueba (ficha ${ids.futura}), que llega el ${dd(sumar(L, 7))}: se le planifica desde el ${dd(sumar(L, 7))}.`);
  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('reservar_plaza', p.datos, quien);
  assert.equal(r.planificada_desde, sumar(L, 7));
  assert.deepEqual((await asignaciones(h.consulta, C.plaza[0])).map(f => [f.conductor_id, f.desde]), [[ids.futura, sumar(L, 7)]]);
  const reservas = (await h.consulta('SELECT conductor_id::int AS c, creado_por FROM plaza_reserva WHERE plaza_id = $1 AND cerrada_at IS NULL', [C.plaza[0]])).rows;
  assert.deepEqual(reservas, [{ c: ids.futura, creado_por: u.id }]);
  assert.ok((await libro(h.consulta, 'plaza_reserva', antes)).length > 0, 'la reserva va al libro');
  await assert.rejects(preparar('reservar_plaza', { matricula: 'CAM3PRB', puesto: 'fijo_dia', sin_nombre: true }, quien), paraLaIA(/ya está reservada para Futura/));

  const q = await preparar('quitar_reserva', { matricula: 'CAM3PRB', puesto: 'fijo_dia' }, quien);
  assert.match(q.resumen, new RegExp(`se le quita también su planificación desde el ${dd(sumar(L, 7))}`));
  await ejecutar('quitar_reserva', q.datos, quien);
  assert.deepEqual(await asignaciones(h.consulta, C.plaza[0]), [], 'su planificación, que no había empezado, se va');
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM plaza_reserva WHERE plaza_id = $1 AND cerrada_at IS NULL', [C.plaza[0]])).rows[0].n, 0);
  await assert.rejects(preparar('quitar_reserva', { matricula: 'CAM3PRB', puesto: 'fijo_dia' }, quien), paraLaIA(/no está reservada/));

  const s = await preparar('reservar_plaza', { matricula: 'CAM3PRB', puesto: 'fijo_noche', sin_nombre: true, nota: 'Para la próxima tanda' }, quien);
  assert.match(s.resumen, /«Sin nombre»: solo el cartel/);
}));

// ── quitar_relevo ───────────────────────────────────────────────────────────

test('quitar_relevo: deshace el relevo de un día y turno; sin relevo, se dice', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await h.consulta(`INSERT INTO plan_relevo (dia, turno_id, vehiculo_id, conductor_sale, conductor_entra, motivo_codigo, motivo)
                    VALUES ($1, 2, $2, $3, $4, 'otro', 'Motivo libre de prueba')`, [sumar(L, 3), A.id, ids.bea, ids.carla]);
  await assert.rejects(preparar('quitar_relevo', { matricula: 'CAM1PRB', fecha: sumar(L, 3), turno: 'dia' }, quien), paraLaIA(/No hay ningún relevo vivo/));
  const p = await preparar('quitar_relevo', { matricula: 'CAM1PRB', fecha: sumar(L, 3), turno: 'noche' }, quien);
  assert.match(p.resumen, new RegExp(`Deshacer el relevo del CAM1PRB \\(noche\\) el jueves ${dd(sumar(L, 3))}: Bea Cambios Prueba \\(ficha ${ids.bea}\\) vuelve a contar`));
  assert.ok(!JSON.stringify(p).includes('Motivo libre'), 'el texto libre del relevo no sale');
  const antes = await ultimoLibro(h.consulta);
  await ejecutar('quitar_relevo', p.datos, quien);
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM plan_relevo WHERE vehiculo_id = $1 AND anulado_at IS NULL', [A.id])).rows[0].n, 0);
  firmadoPor(await libro(h.consulta, 'plan_relevo', antes), u, 'quitar_relevo');
}));

// ── Barcelona ───────────────────────────────────────────────────────────────
//
//   Zona Hospitalet Prueba Cambios · cuadrante 73, con una casilla de CT de día (Hugo)
//     TUC1PRB  fijo día Fede (libra el lunes) · fijo noche Gema (cuenta sin ficha)
//   TUC2PRB    sin cuadrante y sin nadie
//   Fede: ficha de Barcelona. Hugo: ficha de Madrid con cuenta en Barcelona (db/319).
//   Ivo: ficha de Barcelona con la cuenta desactivada en BOLT. Ana: de Madrid, sin cuenta allí.
const BCN = 329430;   // la flota de Barcelona de la base de pruebas

async function montarBarcelona({ consulta, fabrica }) {
  const L = lunesQueViene();
  const desde = sumar(L, -14);
  const una = async (sql, p) => (await consulta(sql, p)).rows[0];
  const cuenta = (uuid, nombre, estado = 'active') => consulta(
    `INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
     VALUES ('bolt', $1, $2, $3, '+34600777000', $4)`, [uuid, nombre, estado, BCN]);
  await cuenta('U-CAMBIOS-FEDE', 'Fede Bcn Prueba');
  await cuenta('U-CAMBIOS-GEMA', 'Gema Bcn Prueba');
  await cuenta('U-CAMBIOS-HUGO', 'Hugo Bcn Prueba');
  await cuenta('U-CAMBIOS-IVO', 'Ivo Bcn Prueba', 'inactive');
  const fichaBcn = async nombre => Number((await una(
    `INSERT INTO conductor (nombre, nombre_bolt, sede) VALUES ($1, $1, 'barcelona') RETURNING id`, [nombre])).id);
  const fede = await fichaBcn('Fede Bcn Prueba');
  const ivo = await fichaBcn('Ivo Bcn Prueba');
  const sinCuenta = await fichaBcn('Sin Cuenta Bcn Prueba');
  const hugo = (await fabrica.conductor({ nombre: 'Hugo', apellidos: 'De Madrid A Barcelona' })).id;
  const ana = (await fabrica.conductor({ nombre: 'Ana', apellidos: 'Solo De Madrid' })).id;
  await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen)
                  VALUES ('U-CAMBIOS-FEDE', 'barcelona', $1, 'manual'), ('U-CAMBIOS-HUGO', 'barcelona', $2, 'manual'),
                         ('U-CAMBIOS-IVO', 'barcelona', $3, 'manual')`, [fede, hugo, ivo]);
  for (const [uuid, mat] of [['V-CAMBIOS-1', 'TUC1PRB'], ['V-CAMBIOS-2', 'TUC2PRB']]) {
    await consulta(`INSERT INTO sede_bolt_vehiculo (uuid, sede, company_id, matricula, modelo, estado_bolt)
                    VALUES ($1, 'barcelona', $2, $3, 'Toyota Corolla', 'active')`, [uuid, BCN, mat]);
  }
  const zona = (await una(`INSERT INTO sede_zona (sede, nombre) VALUES ('barcelona', 'Hospitalet Prueba Cambios') RETURNING id`)).id;
  const q = (await una(`INSERT INTO sede_cuadrante (sede, numero, zona_id) VALUES ('barcelona', 73, $1) RETURNING id`, [zona])).id;
  await consulta(`INSERT INTO sede_coche_cuadrante (sede, matricula, cuadrante_id, desde) VALUES ('barcelona', 'TUC1PRB', $1, $2)`, [q, desde]);
  await consulta(`INSERT INTO sede_coche (sede, matricula, cuadrante_id) VALUES ('barcelona', 'TUC1PRB', $1)`, [q]);
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
                  VALUES ('barcelona', 'TUC1PRB', 'dia', 'U-CAMBIOS-FEDE', $1, 'fijo'),
                         ('barcelona', 'TUC1PRB', 'noche', 'U-CAMBIOS-GEMA', $1, 'fijo')`, [desde]);
  await consulta(`INSERT INTO sede_descanso (sede, matricula, turno, dias, desde) VALUES ('barcelona', 'TUC1PRB', 'dia', '{1}', $1)`, [desde]);
  await consulta(`INSERT INTO sede_cuadrante_ct (sede, cuadrante_id, jornada, driver_uuid, desde)
                  VALUES ('barcelona', $1, 'dia', 'U-CAMBIOS-HUGO', $2)`, [q, desde]);
  return { L, ids: { fede, hugo, ivo, ana, sinCuenta } };
}

const asignacionesBcn = async (consulta, matricula, turno) => (await consulta(
  `SELECT driver_uuid AS uuid, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
     FROM sede_asignacion WHERE sede = 'barcelona' AND matricula = $1 AND turno = $2 ORDER BY desde, id`, [matricula, turno])).rows;

test('planificar_barcelona: el fijo de una plaza por su ficha; si ya era fijo de otra, se le mueve; sin uuid hacia la IA', () => conBase(async h => {
  const { L, ids } = await montarBarcelona(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  const p = await preparar('planificar_barcelona', { matricula: 'TUC2PRB', turno: 'dia', conductor_id: ids.fede, desde: L }, quien);
  assert.equal(p.resumen, `Poner a Fede Bcn Prueba (ficha ${ids.fede}) de fijo de día en el TUC2PRB (Barcelona) desde el ${dd(L)}; deja el TUC1PRB (de día).`);
  for (const no of ['U-CAMBIOS', 'V-CAMBIOS', '600777000']) assert.ok(!JSON.stringify([p.resumen, p.detalle]).includes(no), `no sale «${no}»`);
  const antes = await ultimoLibro(h.consulta);
  const r = await ejecutar('planificar_barcelona', p.datos, quien);
  assert.match(r.hecho, /Fede Bcn Prueba/);
  assert.deepEqual((await asignacionesBcn(h.consulta, 'TUC2PRB', 'dia')).map(x => [x.uuid, x.desde, x.hasta]), [['U-CAMBIOS-FEDE', L, null]]);
  assert.deepEqual((await asignacionesBcn(h.consulta, 'TUC1PRB', 'dia')).map(x => x.hasta), [sumar(L, -1)], 'deja el TUC1PRB la víspera');
  firmadoPor(await libro(h.consulta, 'sede_asignacion', antes), u, 'planificar_barcelona');

  // Dejar libre: Gema (cuenta sin ficha) deja la noche del TUC1PRB.
  const q = await preparar('planificar_barcelona', { matricula: 'TUC1PRB', turno: 'noche', dejar_libre: true, desde: L }, quien);
  assert.equal(q.resumen, `Dejar sin fijo la plaza de noche del TUC1PRB (Barcelona, cuadrante 73) desde el ${dd(L)}: Gema Bcn Prueba la deja.`);
  await ejecutar('planificar_barcelona', q.datos, quien);
  assert.deepEqual((await asignacionesBcn(h.consulta, 'TUC1PRB', 'noche')).map(x => x.hasta), [sumar(L, -1)]);
}));

test('planificar_barcelona: lo que su pantalla no deja, tampoco; y si la plaza cambió entre medias, no se hace', () => conBase(async h => {
  const { L, ids } = await montarBarcelona(h);
  const quien = quienCon(await h.fabrica.usuario());
  const prep = args => preparar('planificar_barcelona', { matricula: 'TUC2PRB', turno: 'dia', desde: L, ...args }, quien);
  await assert.rejects(prep({}), paraLaIA(/una de las dos/));
  await assert.rejects(prep({ conductor_id: ids.sinCuenta }), paraLaIA(/ninguna cuenta de BOLT de Barcelona enlazada/));
  await assert.rejects(prep({ conductor_id: ids.ana }), paraLaIA(/ninguna cuenta de BOLT de Barcelona enlazada/));
  await assert.rejects(prep({ conductor_id: ids.ivo }), paraLaIA(/no está activa/));
  await assert.rejects(prep({ conductor_id: ids.fede, matricula: 'NOESDEBCN' }), paraLaIA(/no es de un coche de Barcelona/));
  await assert.rejects(prep({ conductor_id: ids.fede, desde: sumar(hoyMadrid(), 90) }), paraLaIA(/entre un mes atrás y dos meses adelante/));
  // Hugo, en la casilla de CT de día, coge el TUC1PRB los lunes (libra Fede): no puede ser fijo de día de otro coche.
  await assert.rejects(prep({ conductor_id: ids.hugo }), paraLaIA(/ya lleva el TUC1PRB \(de CT\)/));
  await assert.rejects(prep({ conductor_id: ids.fede, matricula: 'TUC1PRB' }), paraLaIA(/ya es el fijo de día del TUC1PRB/));

  const p = await prep({ conductor_id: ids.fede, matricula: 'TUC1PRB', turno: 'noche' });
  await h.consulta(`UPDATE sede_asignacion SET hasta = $1 WHERE matricula = 'TUC1PRB' AND turno = 'noche'`, [sumar(L, -1)]);
  await assert.rejects(ejecutar('planificar_barcelona', p.datos, quien), paraLaIA(/ha cambiado desde que se preparó/));
}));

test('libranza_barcelona: lo que libra el fijo de una plaza, con el antes y el después', () => conBase(async h => {
  const { L } = await montarBarcelona(h);
  const u = await h.fabrica.usuario();
  const quien = quienCon(u);
  await assert.rejects(preparar('libranza_barcelona', { matricula: 'TUC1PRB', turno: 'dia', dias: ['L'], desde: L }, quien), paraLaIA(/ya libra L/));
  const p = await preparar('libranza_barcelona', { matricula: 'TUC1PRB', turno: 'dia', dias: ['X'], desde: L }, quien);
  assert.equal(p.resumen, `Cambiar la libranza del fijo de día del TUC1PRB (Barcelona) a X desde el ${dd(L)} (antes: L) (el fijo es Fede Bcn Prueba).`);
  const antes = await ultimoLibro(h.consulta);
  await ejecutar('libranza_barcelona', p.datos, quien);
  const d = (await h.consulta(`SELECT dias, to_char(desde, 'YYYY-MM-DD') AS desde FROM sede_descanso
                                WHERE sede = 'barcelona' AND matricula = 'TUC1PRB' AND turno = 'dia' AND hasta IS NULL`)).rows;
  assert.deepEqual(d.map(x => [x.dias.map(Number), x.desde]), [[[3], L]]);
  firmadoPor(await libro(h.consulta, 'sede_descanso', antes), u, 'libranza_barcelona');
}));

// ── El camino entero, por el MCP de verdad ──────────────────────────────────
// tools/call de planificar_conductor (el núcleo lo prepara en solo lectura y
// guarda la propuesta) → confirmar_cambio con el resumen exacto (Claude Code) →
// el cambio hecho, firmado en el libro con la persona, «ia · planificar_conductor»
// y el motivo de la propuesta.
const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
const { StreamableHTTPClientTransport } = require('@modelcontextprotocol/sdk/client/streamableHttp.js');
const mcpService = require('../modules/IA/mcp.service');
const mcp = require('../modules/IA/mcp.controller');
const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
mcpService._conHerramientas([...require('../modules/IA/herramientas/nucleo'), ...require('../modules/IA/herramientas/cambios'), ...familia]);
const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(contexto.middleware);
app.use(mcp.router, mcp.cuerpoRoto);
const srv = app.listen(0);
const RECURSO = `http://127.0.0.1:${srv.address().port}/mcp`;
after(() => srv.close());

async function llamarMcp(pase, name, args) {
  const c = new Client({ name: 'prueba-planificador', version: '1.0.0' });
  await c.connect(new StreamableHTTPClientTransport(new URL(RECURSO), { requestInit: { headers: { Authorization: 'Bearer ' + pase } } }));
  try { return await c.callTool({ name, arguments: args }); } finally { await c.close(); }
}

test('el camino entero: la IA lo prepara por el MCP, la persona lo confirma en Claude Code y queda hecho y firmado', () => conBase(async h => {
  const { L, A, ids } = await montar(h);
  const u = await h.fabrica.usuario({ rol: 'oficina', nombre: 'Gestora' });
  for (const k of ['/ia', '/planificador', '/planificador/editar']) {
    await h.consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  }
  await h.consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Claude Code', ARRAY['http://localhost/callback'])
                    ON CONFLICT (id) DO NOTHING`, [CLAUDE]);
  const con = (await h.consulta('INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, $3) RETURNING id', [u.id, CLAUDE, RECURSO])).rows[0];
  const pase = 'tcia_at_planificador1';
  pases.set(pase, {
    recurso: RECURSO, conexion: { id: Number(con.id), clienteId: CLAUDE, clienteNombre: 'Claude Code' },
    usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol: 'oficina', accesoTotal: false },
    expiraEn: Math.floor(Date.now() / 1000) + 3600,
  });

  const r = await llamarMcp(pase, 'planificar_conductor', { conductor_id: ids.dani, matricula: 'CAM1PRB', puesto: 'fijo_dia', desde: L });
  assert.ok(!r.isError, r.content[0].text);
  const prop = JSON.parse(r.content[0].text);
  assert.match(prop.resumen, /Poner a Dani Cambios Prueba .* deja esa plaza/);
  assert.deepEqual((await asignaciones(h.consulta, A.plaza[0])).map(f => f.conductor_id), [ids.ana], 'preparar no ha tocado el cuadrante');

  const antes = await ultimoLibro(h.consulta);
  const ok = await llamarMcp(pase, 'confirmar_cambio', { propuesta_id: prop.propuesta_id, resumen: prop.resumen });
  assert.ok(!ok.isError, ok.content[0].text);
  assert.deepEqual((await asignaciones(h.consulta, A.plaza[0])).map(f => [f.conductor_id, f.hasta]), [[ids.ana, sumar(L, -1)], [ids.dani, null]]);
  const filas = await libro(h.consulta, 'asignacion', antes);
  assert.ok(filas.length >= 2);
  for (const f of filas) {
    assert.equal(Number(f.usuario_id), u.id);
    assert.equal(f.origen, 'ia · planificar_conductor');
  }
  const cambio = filas.find(f => f.accion !== 'alta');
  assert.match(cambio.motivo, new RegExp(`Pedido a la IA \\(Claude Code\\) y confirmado por la persona \\(chat\\) · propuesta ${prop.propuesta_id}`));

  // Sin la llave de editar el planificador, la herramienta ni se ofrece ni se deja llamar.
  // (Las llaves se guardan un rato en memoria: quitarlas desde /usuarios las olvida, aquí se olvidan a mano.)
  await h.consulta(`DELETE FROM usuario_permiso WHERE usuario_id = $1 AND clave = '/planificador/editar'`, [u.id]);
  permisos.invalidar(u.id);
  const sin = await llamarMcp(pase, 'planificar_conductor', { conductor_id: ids.gil, matricula: 'CAM3PRB', puesto: 'fijo_dia', desde: L });
  assert.equal(sin.isError, true, 'sin la llave de editar, no');
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM ia_propuesta WHERE usuario_id = $1', [u.id])).rows[0].n, 1, 'y no deja propuesta');
}));

test('MODO_PRUEBAS está puesto: nada de lo de aquí podría salir aunque lo intentara', () => {
  assert.equal(process.env.MODO_PRUEBAS, '1');
});
