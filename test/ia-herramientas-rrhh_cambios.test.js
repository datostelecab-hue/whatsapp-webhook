// ============================================================
// LAS HERRAMIENTAS DE LA IA · RR. HH. DE PERSONAS (MCP, etapa 2: escribe)
// ============================================================
// Lo que tiene que cumplir la familia (modules/IA/herramientas/rrhh_cambios.js):
//   · cada herramienta lleva la llave de su pantalla, y las de UNA persona
//     (aprobar vacaciones, aprobar fichajes) se esconden a quien no las tiene y
//     se vuelven a mirar al preparar (el superadmin no aprueba por su rol);
//   · `preparar` corre en solo lectura (la guarda de services/db pillaría
//     cualquier escritura escondida) y NO escribe nada: lo comprueba todo con las
//     mismas funciones que la pantalla y devuelve un resumen de una frase, sin
//     motivos de baja, observaciones ni notas;
//   · `ejecutar`, sin solo lectura, hace el cambio con la función de la pantalla
//     y lo que escribe queda en el libro firmado con la persona;
//   · los errores de negocio le llegan a la IA legibles (con lo que piden);
//   · nada sale fuera: los avisos al móvil se cazan y Drive es de mentira.
// Todo con datos inventados: nombres de prueba, teléfonos de mentira, correos .invalid.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const calendario = require('../services/calendario');
const push = require('../services/notificacionesPush');
const drive = require('../services/drive');
const familia = require('../modules/IA/herramientas/rrhh_cambios');
// El finiquito nace en segundo plano al dar la baja (plantilla.darDeBaja) y se
// cruzaría con la prueba siguiente en la misma conexión: aquí no se calcula
// (lo prueba test/finiquitos.test.js), como en test/baja-voluntaria.test.js.
let finiquitosPedidos = [];
require('../modules/RRHH/finiquitos.service').alDarLaBaja = async id => { finiquitosPedidos.push(Number(id)); return null; };
const { validar, comprobarEsquema } = require('../modules/IA/validarEntrada');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

// ── Nada sale fuera: los avisos al móvil, cazados ──────────────────────────
const enviar = push.enviar;
let avisos = [];
beforeEach(() => { avisos = []; push.enviar = async (ids, a) => { avisos.push({ ids: [...ids], titulo: a.titulo }); return {}; }; });
afterEach(() => { push.enviar = enviar; });

// ── Ayudas ──────────────────────────────────────────────────────────────────

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `falta la herramienta ${nombre}`);
  return h;
};

/** Un `quien` como el que monta el núcleo: sus llaves y la misma regla que la pantalla. */
function quienDe(u, claves = [], { rol = 'oficina', accesoTotal = false } = {}) {
  const tiene = new Set(claves);
  return Object.freeze({
    usuarioId: u.id, nombre: `${u.nombre} ${u.apellidos || ''}`.trim(), rol, accesoTotal, programa: 'Claude Code',
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const c = permisos.claveDeRuta(path, metodo);
      return !c || tiene.has(c);
    },
  });
}

/** Una persona de fábrica con sus llaves en la base (las de UNA persona, quitadas antes a quien las tuviera). */
async function persona({ consulta, fabrica }, nombre, claves = [], { rol = 'oficina' } = {}) {
  const u = await fabrica.usuario({ rol, nombre });
  for (const k of claves) {
    if (['/vacaciones/aprobar', '/fichaje/revisar'].includes(k)) await consulta('DELETE FROM usuario_permiso WHERE clave = $1', [k]);
    await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  }
  permisos.invalidar(u.id);
  return { u, quien: quienDe(u, claves, { rol }) };
}

/** Los argumentos como los deja el núcleo (validados, con sus valores por defecto). */
function argumentos(h, args) {
  const v = validar(h.entrada, args);
  assert.ok(v.ok, `${h.nombre}: argumentos que no valen (${v.error})`);
  return v.valor;
}

/** PREPARAR como el núcleo: en solo lectura. */
const preparar = (nombre, args, quien) => contexto.correr(
  { usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
  () => herramienta(nombre).preparar(argumentos(herramienta(nombre), args), quien));

/** EJECUTAR como el núcleo tras confirmar: sin solo lectura, con los datos tal como se guardan (JSON). */
const ejecutar = (nombre, datos, quien) => contexto.correr(
  { usuarioId: quien.usuarioId, origen: 'ia · prueba' },
  () => herramienta(nombre).ejecutar(JSON.parse(JSON.stringify(datos)), quien));

/** LEER (las de solo lectura de la familia), como el núcleo. */
const leer = (nombre, args, quien) => contexto.correr(
  { usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
  () => herramienta(nombre).ejecutar(argumentos(herramienta(nombre), args), quien));

/** Prepara y comprueba la forma: resumen de una frase (≤ 300) y datos que caben en JSON. */
async function preparado(nombre, args, quien) {
  const p = await preparar(nombre, args, quien);
  assert.equal(typeof p.resumen, 'string');
  assert.ok(p.resumen.length > 10 && p.resumen.length <= 300, `${nombre}: resumen de ${p.resumen.length} caracteres`);
  assert.ok(p.datos !== undefined, `${nombre}: sin datos`);
  assert.doesNotThrow(() => JSON.stringify(p.datos));
  return p;
}

/** Un fallo de los que ve la IA (con `paraLaIA`) y su texto. */
const falloIA = re => e => (e && e.paraLaIA === true && re.test(e.message)) || assert.fail(`se esperaba un fallo para la IA ${re}, llegó: ${e && e.stack}`);

const cuenta = async (consulta, sql, params) => (await consulta(sql, params)).rows[0].n;

/** Le da a una persona una función de Organización, a mano (las dos aprobaciones de las J, db/334). */
const conFuncion = (consulta, u, funcion) =>
  consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, nota) VALUES ($1, $2, 'prueba')`, [u.id, funcion]);
const mas = (d, n) => calendario.sumarDias(d, n);
/** El primer lunes desde `d + n` días. */
function lunesDesde(d, n) {
  let x = mas(d, n);
  while (calendario.diaSemana(x) !== 1) x = mas(x, 1);
  return x;
}
const dmy = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** El último apunte del libro de auditoría de una tabla y registro. */
const libro = async (consulta, tabla, registro) => (await consulta(
  `SELECT usuario_id, origen FROM auditoria WHERE tabla = $1 AND registro = $2 ORDER BY id DESC LIMIT 1`, [tabla, String(registro)])).rows[0];

const situacion = (consulta, cid, estado, desde, hasta, extra = {}) => consulta(
  `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, hasta_previsto, motivo, libra_dias)
   VALUES ($1, $2, $3, $4, $5, $6, $7::smallint[]) RETURNING id`,
  [cid, estado, desde, hasta, extra.previsto || null, extra.motivo || null, extra.libra || null]).then(r => Number(r.rows[0].id));

const MOTIVO_SENSIBLE = 'Operación de menisco (texto de prueba)';

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: bien formada, con la llave de su pantalla y las de una persona escondidas', () => {
  const nombres = familia.map(h => h.nombre);
  assert.equal(new Set(nombres).size, nombres.length, 'sin nombres repetidos');
  for (const h of familia) {
    comprobarEsquema(h.entrada, h.nombre);
    assert.equal(h.entrada.additionalProperties, false, `${h.nombre}: no admite argumentos de más`);
    assert.ok(h.titulo && h.descripcion.length > 80, `${h.nombre}: título y descripción`);
    assert.equal(typeof h.ejecutar, 'function');
    if (h.escribe) {
      assert.equal(typeof h.preparar, 'function', `${h.nombre}: preparar`);
      assert.match(h.descripcion, /Prepara el cambio: no se hace hasta que la persona lo confirma\./, `${h.nombre}: lo dice`);
      assert.notEqual(h.ruta[0], 'GET', `${h.nombre}: la ruta de escribir de su pantalla`);
    } else {
      assert.equal(h.preparar, undefined);
    }
  }
  const llave = n => permisos.claveDeRuta(herramienta(n).ruta[1], herramienta(n).ruta[0]);
  assert.equal(llave('aplicar_ticket_ausencia'), '/ticketera');
  for (const n of ['poner_ausencia', 'cambiar_situacion', 'corregir_ausencia', 'quitar_ausencia', 'dar_de_baja', 'cancelar_baja_programada', 'cambiar_telefono', 'subir_documento_conductor']) {
    assert.equal(llave(n), '/plantilla', n);
  }
  assert.equal(llave('cambiar_vacaciones'), '/vacaciones');
  assert.equal(llave('decidir_ausencias'), '/ausencias');
  for (const n of ['poner_j', 'anular_j', 'poner_menos_j']) assert.equal(llave(n), '/bitacora/justificar', n);
  for (const n of ['j_por_aprobar', 'resolver_j', 'resolver_menos_j']) assert.equal(llave(n), '/justificantes', n);
  assert.equal(llave('resolver_correccion_fichaje'), '/fichaje/revisar');
  for (const n of ['mis_fichajes', 'pedir_correccion_fichaje', 'pedir_vacaciones_oficina', 'peticiones_oficina']) assert.equal(llave(n), null, `${n}: cada uno lo suyo`);

  // Las llaves de una sola persona esconden la herramienta a quien no las tiene.
  const sin = quienDe({ id: 1, nombre: 'X' }, ['/plantilla', '/vacaciones']);
  const con = quienDe({ id: 2, nombre: 'Y' }, ['/plantilla', '/vacaciones', '/vacaciones/aprobar', '/fichaje/revisar']);
  for (const n of ['poner_vacaciones', 'cambiar_vacaciones', 'corregir_vacaciones', 'decidir_solape_vacaciones', 'resolver_correccion_fichaje', 'correcciones_fichaje_pendientes']) {
    assert.equal(herramienta(n).puedeUsar(sin), false, `${n}: sin la llave, ni se ofrece`);
    assert.equal(herramienta(n).puedeUsar(con), true, `${n}: con ella, sí`);
  }
  assert.equal(herramienta('resolver_peticion_oficina').puedeUsar(quienDe({ id: 3, nombre: 'Z' }, ['/usuarios'])), true);
  assert.equal(herramienta('resolver_peticion_oficina').puedeUsar(sin), false);
  assert.equal(herramienta('resolver_peticion_oficina').puedeUsar(quienDe({ id: 4, nombre: 'D' }, [], { rol: 'desarrollador' })), true);

  // Las ayudas: una frase de como mucho 300, y el tipo de permiso solo si no dice nada de la salud.
  const { frase, textoPermiso, esDeDentro } = familia._apoyo;
  assert.ok(frase('x'.repeat(400)).length <= 300);
  assert.match(textoPermiso('PR_MATRIMONIO'), /matrimonio/);
  for (const t of ['PR_ENF_GRAVE', 'PR_FALLECIMIENTO', 'PR_VIOLENCIA_GENERO', 'PR_ACOMP_MEDICO', 'PR_LACTANCIA']) assert.equal(textoPermiso(t), 'un permiso retribuido del convenio', t);
  assert.equal(esDeDentro(Object.assign(new Error('x'), { code: '23505' })), true, 'un error de PostgreSQL no se enseña');
  assert.equal(esDeDentro(new Error('Solo lectura: INSERT')), true);
  assert.equal(esDeDentro(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', syscall: 'connect' })), true);
  assert.equal(esDeDentro(new Error('Esa persona no está de alta')), false);
});

// ── Situaciones y ausencias ─────────────────────────────────────────────────

test('poner_ausencia: prepara sin escribir, la pone firmada con la persona, y sin el motivo en el resumen', () => conBase(async h => {
  const { u, quien } = await persona(h, 'Ruth', ['/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'AUSENCIA', apellidos: 'PRUEBA' });
  const hoy = hoyMadrid();
  const desde = mas(hoy, 3);
  const args = { conductor_id: c.id, situacion: 'baja_medica', desde, hasta: mas(desde, 4), motivo: MOTIVO_SENSIBLE };
  const p = await preparado('poner_ausencia', args, quien);
  assert.match(p.resumen, /AUSENCIA PRUEBA \(ficha \d+\)/);
  assert.match(p.resumen, new RegExp(`baja médica del ${dmy(desde)} al ${dmy(mas(desde, 4))}`));
  assert.doesNotMatch(p.resumen + JSON.stringify(p.detalle), /menisco/, 'el motivo no va en el resumen ni en el detalle');
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'baja_medica'`, [c.id]), 0, 'preparar no escribe');

  const r = await ejecutar('poner_ausencia', p.datos, quien);
  assert.match(r.hecho, /baja médica/);
  const fila = (await h.consulta(`SELECT id, motivo, to_char(desde, 'YYYY-MM-DD') AS desde FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'baja_medica'`, [c.id])).rows[0];
  assert.deepEqual([fila.desde, fila.motivo], [desde, MOTIVO_SENSIBLE], 'el motivo se guarda, como en la pantalla');
  const l = await libro(h.consulta, 'conductor_estado_hist', fila.id);
  assert.deepEqual([Number(l.usuario_id), l.origen], [u.id, 'ia · prueba'], 'el libro lo firma la persona');

  // Encima de lo que ya tiene: el error de la pantalla, legible.
  await assert.rejects(preparar('poner_ausencia', { ...args, situacion: 'libranza_excepcional', desde: mas(desde, 1), hasta: mas(desde, 2) }, quien), falloIA(/pisa|tramo/i));
  // Lo que tiene vuelta la necesita.
  await assert.rejects(preparar('poner_ausencia', { conductor_id: c.id, situacion: 'libranza_excepcional', desde: mas(desde, 20) }, quien), falloIA(/vuelta|hasta|fecha/i));
  // Una ficha que no existe.
  await assert.rejects(preparar('poner_ausencia', { ...args, conductor_id: 999999 }, quien), falloIA(/No hay ninguna ficha/));
}));

test('poner_ausencia: un permiso pide la llave de validar permisos, y su tipo de salud no sale en el resumen', () => conBase(async h => {
  const sinLlave = await persona(h, 'Sin', ['/plantilla']);
  const valida = await persona(h, 'Valida', ['/plantilla', '/permisos/aprobar']);
  const c = await h.fabrica.conductor({ nombre: 'PERMISO', apellidos: 'PRUEBA' });
  const desde = lunesDesde(hoyMadrid(), 10);
  const args = { conductor_id: c.id, situacion: 'permiso', tipo_permiso: 'PR_FALLECIMIENTO', desde, hasta: mas(desde, 1) };
  await assert.rejects(preparar('poner_ausencia', args, sinLlave.quien), falloIA(/Validar permisos/));
  const p = await preparado('poner_ausencia', args, valida.quien);
  assert.match(p.resumen, /un permiso retribuido del convenio/);
  assert.doesNotMatch(p.resumen, /fallec/i, 'el tipo (dice que murió un familiar) no va en el resumen');
  await ejecutar('poner_ausencia', p.datos, valida.quien);
  const f = (await h.consulta(`SELECT leave_type_code FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'permiso'`, [c.id])).rows[0];
  assert.equal(f.leave_type_code, 'PR_FALLECIMIENTO');
  // Una ficha de Barcelona no se toca desde aquí.
  const bcn = (await h.consulta(`INSERT INTO conductor (nombre, apellidos, sede) VALUES ('BARCELONA', 'PRUEBA', 'barcelona') RETURNING id`)).rows[0];
  await assert.rejects(preparar('poner_ausencia', { ...args, conductor_id: Number(bcn.id) }, valida.quien), falloIA(/Barcelona/));
}));

test('cambiar_situacion: «ha vuelto» cierra la baja la víspera y lo dice; situaciones_de_persona da los tramos sin motivos', () => conBase(async h => {
  const { u, quien } = await persona(h, 'Rocio', ['/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'VUELVE', apellidos: 'PRUEBA' });
  const hoy = hoyMadrid();
  const baja = await situacion(h.consulta, c.id, 'baja_medica', mas(hoy, -10), null, { motivo: MOTIVO_SENSIBLE });

  const vistos = await leer('situaciones_de_persona', { conductor_id: c.id }, quien);
  assert.ok(vistos.tramos.some(t => t.id === String(baja) && t.situacion === 'baja_medica' && t.hasta === null));
  assert.doesNotMatch(JSON.stringify(vistos), /menisco/, 'sin el motivo');

  const p = await preparado('cambiar_situacion', { conductor_id: c.id, situacion: 'activo', desde: hoy }, quien);
  assert.match(p.resumen, new RegExp(`a Activo desde el ${dmy(hoy)}: cierra el ${dmy(mas(hoy, -1))} «Baja médica»`));
  assert.equal((await h.consulta('SELECT hasta FROM conductor_estado_hist WHERE id = $1', [baja])).rows[0].hasta, null, 'preparar no cierra nada');
  await ejecutar('cambiar_situacion', p.datos, quien);
  const cerrada = (await h.consulta(`SELECT to_char(hasta, 'YYYY-MM-DD') AS hasta FROM conductor_estado_hist WHERE id = $1`, [baja])).rows[0];
  assert.equal(cerrada.hasta, mas(hoy, -1));
  const activo = (await h.consulta(`SELECT id FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'activo' AND desde = $2`, [c.id, hoy])).rows[0];
  assert.ok(activo, 'y desde hoy, activo');
  assert.equal(Number((await libro(h.consulta, 'conductor_estado_hist', activo.id)).usuario_id), u.id);

  // Irse de la empresa no va por aquí.
  assert.equal(validar(herramienta('cambiar_situacion').entrada, { conductor_id: c.id, situacion: 'baja_empresa' }).ok, false);
}));

test('corregir_ausencia y quitar_ausencia: la misma fila, sin vacaciones, y lo que no es una ausencia no se toca', () => conBase(async h => {
  const { quien } = await persona(h, 'Rosa', ['/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'CORRIGE', apellidos: 'PRUEBA' });
  const desde = mas(hoyMadrid(), 5);
  const baja = await situacion(h.consulta, c.id, 'baja_medica', desde, mas(desde, 6), { previsto: mas(desde, 6) });
  const vac = await situacion(h.consulta, c.id, 'vacaciones', mas(desde, 30), mas(desde, 36), { libra: [6, 7] });

  await assert.rejects(preparar('corregir_ausencia', { conductor_id: c.id, tramo_id: baja }, quien), falloIA(/Di qué se corrige/));
  await assert.rejects(preparar('corregir_ausencia', { conductor_id: c.id, tramo_id: vac, hasta: mas(desde, 40) }, quien), falloIA(/cambiar_vacaciones/));
  const p = await preparado('corregir_ausencia', { conductor_id: c.id, tramo_id: baja, hasta: mas(desde, 2) }, quien);
  assert.match(p.resumen, new RegExp(`pasa a ir del ${dmy(desde)} al ${dmy(mas(desde, 2))}`));
  await ejecutar('corregir_ausencia', p.datos, quien);
  assert.equal((await h.consulta(`SELECT to_char(hasta, 'YYYY-MM-DD') AS h FROM conductor_estado_hist WHERE id = $1`, [baja])).rows[0].h, mas(desde, 2));

  const q = await preparado('quitar_ausencia', { conductor_id: c.id, tramo_id: baja }, quien);
  assert.match(q.resumen, /como si no hubiera pasado/);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_estado_hist WHERE id = $1', [baja]), 1, 'preparar no borra');
  await ejecutar('quitar_ausencia', q.datos, quien);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_estado_hist WHERE id = $1', [baja]), 0);

  // Unas vacaciones las quita solo quien las aprueba.
  await assert.rejects(preparar('quitar_ausencia', { conductor_id: c.id, tramo_id: vac }, quien), falloIA(/vacaciones solo las aprueba|llave de aprobar/));
  const activo = await situacion(h.consulta, c.id, 'activo', mas(desde, 60), null);
  await assert.rejects(preparar('quitar_ausencia', { conductor_id: c.id, tramo_id: activo }, quien), falloIA(/no una ausencia/));
  await assert.rejects(preparar('quitar_ausencia', { conductor_id: c.id, tramo_id: 99999999 }, quien), falloIA(/ningún tramo/));
}));

test('dar_de_baja programada y cancelar_baja_programada; y la baja de hoy cierra el contrato', () => conBase(async h => {
  const { u, quien } = await persona(h, 'Rebeca', ['/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'SEVA', apellidos: 'PRUEBA', alta: '2026-01-01' });
  const futura = mas(hoyMadrid(), 20);

  await assert.rejects(preparar('dar_de_baja', { conductor_id: c.id, causa: 'voluntaria', fecha: futura }, quien), falloIA(/qué día comunicó/));
  const vol = await preparado('dar_de_baja', { conductor_id: c.id, causa: 'voluntaria', fecha: futura, comunicada: hoyMadrid() }, quien);
  assert.match(vol.resumen, /su carta de baja voluntaria entra en la cola de Firmas\.$/, 'una voluntaria de plantilla propia lo dice');
  assert.equal(validar(herramienta('dar_de_baja').entrada, { conductor_id: c.id }).ok, false, 'la causa, de la lista, siempre');
  const p = await preparado('dar_de_baja', { conductor_id: c.id, causa: 'otra', fecha: futura, motivo: 'Cambio de ciudad' }, quien);
  assert.match(p.resumen, new RegExp(`Programar la baja de SEVA PRUEBA \\(ficha ${c.id}\\).*${dmy(futura)}`));
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_baja_programada WHERE conductor_id = $1', [c.id]), 0, 'preparar no programa');
  const r = await ejecutar('dar_de_baja', p.datos, quien);
  assert.equal(r.programada, futura);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_baja_programada WHERE conductor_id = $1', [c.id]), 1);

  assert.equal(validar(herramienta('cancelar_baja_programada').entrada, { conductor_id: c.id, motivo: '' }).ok, false, 'el porqué, siempre');
  const q = await preparado('cancelar_baja_programada', { conductor_id: c.id, motivo: 'Se queda' }, quien);
  assert.match(q.resumen, new RegExp(`programada para el ${dmy(futura)}`));
  await ejecutar('cancelar_baja_programada', q.datos, quien);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_baja_programada WHERE conductor_id = $1', [c.id]), 0);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_baja_cancelada WHERE conductor_id = $1', [c.id]), 1, 'queda en su expediente');
  await assert.rejects(preparar('cancelar_baja_programada', { conductor_id: c.id, motivo: 'Otra vez' }, quien), falloIA(/No tiene ninguna baja programada/));

  // Hoy: se da ya.
  const hoy = hoyMadrid();
  const b = await preparado('dar_de_baja', { conductor_id: c.id, causa: 'fin_contrato' }, quien);
  assert.match(b.resumen, new RegExp(`Dar de baja a SEVA PRUEBA .*último día el ${dmy(hoy)}`));
  await ejecutar('dar_de_baja', b.datos, quien);
  const e = (await h.consulta(`SELECT id, to_char(baja, 'YYYY-MM-DD') AS baja FROM conductor_periodo_empleo WHERE conductor_id = $1`, [c.id])).rows[0];
  assert.equal(e.baja, hoy);
  assert.equal(Number((await libro(h.consulta, 'conductor_periodo_empleo', e.id)).usuario_id), u.id);
  await assert.rejects(preparar('dar_de_baja', { conductor_id: c.id, causa: 'otra' }, quien), falloIA(/no está de alta/));
  await new Promise(r => setImmediate(r));
  assert.deepEqual(finiquitosPedidos, [c.id], 'y se pide su finiquito');
}));

// ── Vacaciones de los conductores ───────────────────────────────────────────

test('poner, cambiar y corregir vacaciones: solo quien tiene la llave (ni el superadmin), con lo que gasta', () => conBase(async h => {
  const laura = await persona(h, 'Laura', ['/plantilla', '/vacaciones', '/vacaciones/aprobar']);
  const otra = await persona(h, 'Otra', ['/plantilla', '/vacaciones']);
  const jefe = await h.fabrica.usuario({ rol: 'superadmin', nombre: 'Jefa' });
  const superadmin = quienDe(jefe, [], { rol: 'superadmin', accesoTotal: true });
  const c = await h.fabrica.conductor({ nombre: 'VACA', apellidos: 'PRUEBA', alta: '2026-01-01' });
  const lunes = lunesDesde(hoyMadrid(), 21);
  const args = { conductor_id: c.id, desde: lunes, hasta: mas(lunes, 6), libra: [6, 7], motivo_exceso: 'Prueba: sin flota en la base de pruebas' };

  assert.equal(herramienta('poner_vacaciones').puedeUsar(otra.quien), false);
  assert.equal(herramienta('poner_vacaciones').puedeUsar(superadmin), true, 'el filtro no distingue el acceso total…');
  await assert.rejects(preparar('poner_vacaciones', args, superadmin), falloIA(/solo las aprueba Laura/), '…pero preparar sí');

  const p = await preparado('poner_vacaciones', args, laura.quien);
  assert.match(p.resumen, new RegExp(`Poner vacaciones a VACA PRUEBA \\(ficha ${c.id}\\) del ${dmy(lunes)} al ${dmy(mas(lunes, 6))}, librando sábado y domingo: gasta 5 días`));
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'vacaciones'`, [c.id]), 0);
  await ejecutar('poner_vacaciones', p.datos, laura.quien);
  const v = (await h.consulta(`SELECT id, libra_dias FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'vacaciones'`, [c.id])).rows[0];
  assert.deepEqual(v.libra_dias.map(Number), [6, 7]);
  assert.equal(Number((await libro(h.consulta, 'conductor_estado_hist', v.id)).usuario_id), laura.u.id);

  // Cambiarlas a futuro.
  await assert.rejects(preparar('cambiar_vacaciones', { conductor_id: c.id, tramo_id: Number(v.id) }, laura.quien), falloIA(/No has cambiado nada/));
  const m = await preparado('cambiar_vacaciones', { conductor_id: c.id, tramo_id: Number(v.id), hasta: mas(lunes, 4) }, laura.quien);
  assert.match(m.resumen, new RegExp(`pasan a ser del ${dmy(lunes)} al ${dmy(mas(lunes, 4))}`));
  await ejecutar('cambiar_vacaciones', m.datos, laura.quien);
  assert.equal((await h.consulta(`SELECT to_char(hasta, 'YYYY-MM-DD') AS h FROM conductor_estado_hist WHERE id = $1`, [v.id])).rows[0].h, mas(lunes, 4));

  // Corregirlas (borrarlas) pide por qué; otra persona, no.
  await assert.rejects(preparar('corregir_vacaciones', { conductor_id: c.id, tramo_id: Number(v.id), por_que: 'Error', borrar: true }, otra.quien), falloIA(/solo las aprueba Laura/));
  const b = await preparado('corregir_vacaciones', { conductor_id: c.id, tramo_id: Number(v.id), por_que: 'Se pusieron por error', borrar: true }, laura.quien);
  assert.match(b.resumen, /Borrar las vacaciones de VACA PRUEBA/);
  await ejecutar('corregir_vacaciones', b.datos, laura.quien);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM conductor_estado_hist WHERE id = $1', [v.id]), 0);
  const l = (await h.consulta(`SELECT usuario_id, motivo FROM auditoria WHERE tabla = 'conductor_estado_hist' AND registro = $1 ORDER BY id DESC LIMIT 1`, [String(v.id)])).rows[0];
  assert.equal(Number(l.usuario_id), laura.u.id);
  assert.match(l.motivo || '', /Se pusieron por error/, 'el motivo de la corrección, en el libro');
}));

test('una baja que pisa unas vacaciones: poner_ausencia lo dice, y decidir_solape_vacaciones las devuelve', () => conBase(async h => {
  const laura = await persona(h, 'Laura', ['/plantilla', '/vacaciones', '/vacaciones/aprobar']);
  const rrhh = await persona(h, 'Rrhh', ['/plantilla', '/vacaciones']);
  const c = await h.fabrica.conductor({ nombre: 'SOLAPE', apellidos: 'PRUEBA', alta: '2026-01-01' });
  const lunes = lunesDesde(hoyMadrid(), 14);
  await situacion(h.consulta, c.id, 'vacaciones', lunes, mas(lunes, 6), { libra: [6, 7], previsto: mas(lunes, 6) });

  const p = await preparado('poner_ausencia', { conductor_id: c.id, situacion: 'baja_medica', desde: mas(lunes, 2), hasta: mas(lunes, 3) }, rrhh.quien);
  assert.match(p.resumen, /recorta 1 tramo\(s\) de vacaciones/);
  await ejecutar('poner_ausencia', p.datos, rrhh.quien);

  const vistos = await leer('situaciones_de_persona', { conductor_id: c.id }, rrhh.quien);
  assert.equal(vistos.solapesPorDecidir.length, 1, 'quien ve Vacaciones ve lo que espera decisión');
  const s = vistos.solapesPorDecidir[0];
  await assert.rejects(preparar('decidir_solape_vacaciones', { solape_id: Number(s.id), decision: 'devueltos' }, rrhh.quien), falloIA(/solo las aprueba Laura/));
  const d = await preparado('decidir_solape_vacaciones', { solape_id: Number(s.id), decision: 'devueltos', nota: 'Prueba' }, laura.quien);
  assert.match(d.resumen, /se devuelven a su saldo/);
  await ejecutar('decidir_solape_vacaciones', d.datos, laura.quien);
  assert.equal((await h.consulta('SELECT estado FROM vacaciones_solape WHERE id = $1', [s.id])).rows[0].estado, 'devueltos');
  await assert.rejects(preparar('decidir_solape_vacaciones', { solape_id: Number(s.id), decision: 'mantenidos' }, laura.quien), falloIA(/ya está decidido/));
}));

test('aplicar_ticket_ausencia: aprobar unas vacaciones pedidas por el formulario; los de salud, solo con su llave', () => conBase(async h => {
  const laura = await persona(h, 'Laura', ['/ticketera', '/plantilla', '/vacaciones', '/vacaciones/aprobar']);
  const otra = await persona(h, 'Otra', ['/ticketera', '/plantilla']);
  const salud = await persona(h, 'Salud', ['/ticketera', '/plantilla', '/ticketera/salud']);
  const c = await h.fabrica.conductor({ nombre: 'TICKET', apellidos: 'PRUEBA', alta: '2026-01-01' });
  const lunes = lunesDesde(hoyMadrid(), 28);
  const ticket = (codigo, subtipo, ini, fin, conductor = c.id) => h.consulta(
    `INSERT INTO ticket (codigo, origen, area_codigo, subtipo_codigo, nombre, descripcion, estado, conductor_id, fecha_ini, fecha_fin)
     VALUES ($1, 'interno', 'RRHH', $2, 'Ticket de prueba', $3, 'pendiente', $4, $5, $6) RETURNING id`,
    [codigo, subtipo, MOTIVO_SENSIBLE, conductor, ini, fin]).then(r => Number(r.rows[0].id));
  const vac = await ticket('RH-PRUEBA-V', 'VACACIONES', lunes, mas(lunes, 6));
  await ticket('RH-PRUEBA-B', 'BAJA_AUSENCIA', mas(lunes, 20), mas(lunes, 22));
  await ticket('RH-PRUEBA-S', 'VACACIONES', lunes, mas(lunes, 6), null);

  await assert.rejects(preparar('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-V', libra: [6, 7] }, otra.quien), falloIA(/solo las aprueba Laura/));
  await assert.rejects(preparar('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-S', libra: [6, 7] }, laura.quien), falloIA(/no está enlazado/));
  await assert.rejects(preparar('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-V' }, laura.quien), falloIA(/d[ií]as|libra/i), 'unas vacaciones llevan los dos días que libra');
  const p = await preparado('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-V', libra: [6, 7], motivo_exceso: 'Prueba: sin flota en la base de pruebas' }, laura.quien);
  assert.match(p.resumen, new RegExp(`Aplicar el ticket RH-PRUEBA-V de TICKET PRUEBA \\(ficha ${c.id}\\): vacaciones del ${dmy(lunes)} al ${dmy(mas(lunes, 6))}, librando sábado y domingo: gasta 5 días`));
  assert.doesNotMatch(p.resumen + JSON.stringify(p.detalle), /menisco/, 'lo que escribió el conductor no sale');
  assert.equal((await h.consulta('SELECT estado FROM ticket WHERE id = $1', [vac])).rows[0].estado, 'pendiente', 'preparar no toca el ticket');
  await ejecutar('aplicar_ticket_ausencia', p.datos, laura.quien);
  assert.equal((await h.consulta('SELECT estado FROM ticket WHERE id = $1', [vac])).rows[0].estado, 'ejecutado');
  const t = (await h.consulta(`SELECT ticket_id, libra_dias, usuario_id FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'vacaciones'`, [c.id])).rows[0];
  assert.deepEqual([Number(t.ticket_id), t.libra_dias.map(Number), Number(t.usuario_id)], [vac, [6, 7], laura.u.id], 'el tramo viaja con su ticket');

  // Un ticket de baja médica: sin la llave de salud no existe; con ella, se aplica.
  await assert.rejects(preparar('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-B' }, otra.quien), falloIA(/No hay ningún ticket/));
  const b = await preparado('aplicar_ticket_ausencia', { codigo: 'RH-PRUEBA-B' }, salud.quien);
  assert.match(b.resumen, /Aplicar el ticket RH-PRUEBA-B de TICKET PRUEBA .*: baja médica del/);
  await assert.rejects(preparar('aplicar_ticket_ausencia', { codigo: 'RH-NO-EXISTE' }, salud.quien), falloIA(/No hay ningún ticket/));
}));

// ── Ausencias de /ausencias ─────────────────────────────────────────────────

test('ausencias_por_validar y decidir_ausencias: cada uno lo suyo, la J de Tráfico con sus horas', () => conBase(async h => {
  const william = await persona(h, 'William', ['/ausencias', '/ausencias/trafico']);
  // Su J nace aprobada porque le toca aprobarla (db/334): reaprueba las de Tráfico.
  await conFuncion(h.consulta, william.u, 'j_reaprueba');
  const diana = await persona(h, 'Diana', ['/ausencias', '/ausencias/validar', '/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'AUSENTE', apellidos: 'PRUEBA' });
  const ins = dia => h.consulta(`INSERT INTO ausencia_rrhh (conductor_id, dia, estado, detectada_el, nota) VALUES ($1, $2, 'pendiente', $2, $3) RETURNING id`,
    [c.id, dia, MOTIVO_SENSIBLE]).then(r => Number(r.rows[0].id));
  const antes = await ins('2026-11-20');
  const despues = await ins('2026-11-27');
  const otra = await ins('2026-11-28');

  const l = await leer('ausencias_por_validar', { conductor_id: c.id }, william.quien);
  assert.deepEqual(l.filas.map(f => [f.id, f.decide]).sort(), [[String(antes), 'rrhh'], [String(despues), 'trafico'], [String(otra), 'trafico']].sort());
  assert.doesNotMatch(JSON.stringify(l), /menisco/, 'sin las notas');

  await assert.rejects(preparar('decidir_ausencias', { ausencia_ids: [antes], decision: 'injustificada' }, william.quien), falloIA(/las decide RR\. HH\./));
  await assert.rejects(preparar('decidir_ausencias', { ausencia_ids: [despues], decision: 'justificada', nota: 'Avisó' }, william.quien), falloIA(/cuántas horas/));
  const p = await preparado('decidir_ausencias', { ausencia_ids: [despues, otra], decision: 'justificada', nota: 'Avisó por la mañana', horas: 7.5 }, william.quien);
  assert.match(p.resumen, /Dar por justificadas 2 ausencia\(s\): AUSENTE PRUEBA .* con una J de Tráfico ya aprobada de 7,5 h/);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM justificante WHERE conductor_id = $1', [c.id]), 0, 'preparar no pone J');
  const r = await ejecutar('decidir_ausencias', p.datos, william.quien);
  assert.equal(r.decididas, 2);
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM justificante WHERE conductor_id = $1 AND aprobado_at IS NOT NULL AND horas_seg_momento = 27000`, [c.id]), 2);
  assert.equal(Number((await libro(h.consulta, 'ausencia_rrhh', despues)).usuario_id), william.u.id);

  // La baja médica desde una ausencia es de RR. HH. y abre el tramo.
  await assert.rejects(preparar('decidir_ausencias', { ausencia_ids: [antes], decision: 'baja_medica' }, william.quien), falloIA(/es de RR\. HH\./));
  const b = await preparado('decidir_ausencias', { ausencia_ids: [antes], decision: 'baja_medica', hasta: null }, diana.quien);
  assert.match(b.resumen, /Abrir baja médica a AUSENTE PRUEBA .* desde el 20\/11\/2026, sin fecha de vuelta/);
  await ejecutar('decidir_ausencias', b.datos, diana.quien);
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'baja_medica' AND hasta IS NULL`, [c.id]), 1);
}));

// ── J y −J ──────────────────────────────────────────────────────────────────

test('poner_j, j_por_aprobar, resolver_j y anular_j: sin la observación fuera, y un día de libranza manual no se justifica', () => conBase(async h => {
  const trafico = await persona(h, 'Tomas', ['/bitacora', '/bitacora/justificar']);
  const aprueba = await persona(h, 'Aurora', ['/justificantes']);
  const c = await h.fabrica.conductor({ nombre: 'JOTA', apellidos: 'PRUEBA' });
  const dia = mas(hoyMadrid(), -3);
  const obs = 'Fue al médico (texto de prueba)';

  const p = await preparado('poner_j', { conductor_id: c.id, dia, horas: 7.5, observacion: obs }, trafico.quien);
  assert.equal(p.resumen, `Poner una J de 7,5 h a JOTA PRUEBA (ficha ${c.id}) el ${dmy(dia)}, para que la apruebe Tráfico.`);
  assert.doesNotMatch(p.resumen + JSON.stringify(p.detalle), /médico/);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM justificante WHERE conductor_id = $1', [c.id]), 0);
  const r = await ejecutar('poner_j', p.datos, trafico.quien);
  const j = (await h.consulta('SELECT id, horas_seg_momento, tipo, usuario_id FROM justificante WHERE conductor_id = $1', [c.id])).rows[0];
  assert.deepEqual([String(j.id), Number(j.horas_seg_momento), j.tipo, Number(j.usuario_id)], [r.jId, 27000, 'trafico', trafico.u.id]);

  // Otra vez el mismo día: la sustituye.
  const otra = await preparado('poner_j', { conductor_id: c.id, dia, horas: 8, observacion: obs, destino: 'rrhh' }, trafico.quien);
  assert.match(otra.resumen, /sustituye la que tenía, de 7,5 h/);

  // La cola: sin la observación.
  const cola = await leer('j_por_aprobar', {}, aprueba.quien);
  const fila = cola.filas.find(f => f.id === String(j.id));
  assert.deepEqual([fila.conductor, fila.dia, fila.horas, fila.aprueba], ['JOTA PRUEBA', dia, 7.5, 'Tráfico']);
  assert.doesNotMatch(JSON.stringify(cola), /médico/);

  await assert.rejects(preparar('resolver_j', { j_ids: [Number(j.id)], decision: 'rechazar' }, aprueba.quien), falloIA(/motivo del rechazo/));
  // Con la llave de la pantalla y sin la función, no la aprueba (db/334).
  await assert.rejects(preparar('resolver_j', { j_ids: [Number(j.id)], decision: 'aprobar' }, aprueba.quien), falloIA(/no le toca/));
  await conFuncion(h.consulta, aprueba.u, 'j_trafico');
  const a = await preparado('resolver_j', { j_ids: [Number(j.id)], decision: 'aprobar' }, aprueba.quien);
  assert.match(a.resumen, /Aprobar 1 J: JOTA PRUEBA el \d\d\/\d\d \(7,5 h\)/);
  const hecho = await ejecutar('resolver_j', a.datos, aprueba.quien);
  assert.deepEqual(hecho.hechas, [String(j.id)]);
  assert.ok((await h.consulta('SELECT aprobado_por FROM justificante WHERE id = $1', [j.id])).rows[0].aprobado_por);
  await assert.rejects(preparar('resolver_j', { j_ids: [Number(j.id)], decision: 'aprobar' }, aprueba.quien), falloIA(/no está pendiente/));
  // Si entre preparar y confirmar ya la aprobó otro, lo dice.
  await assert.rejects(ejecutar('resolver_j', a.datos, aprueba.quien), falloIA(/No se ha hecho ninguna/));

  // La reaprobación (db/334): ya cuenta y espera a quien la reaprueba.
  const porRe = await leer('j_por_aprobar', { estado: 'reaprobar' }, aprueba.quien);
  assert.ok(porRe.filas.some(f => f.id === String(j.id)), 'aprobada, espera la reaprobación');
  assert.deepEqual(porRe.puedes, { aprueba: ['trafico'], reaprueba: [] });
  await assert.rejects(preparar('resolver_j', { j_ids: [Number(j.id)], decision: 'reaprobar' }, aprueba.quien), falloIA(/no le toca/));
  await assert.rejects(preparar('resolver_j', { j_ids: [Number(j.id)], decision: 'rechazar', motivo: 'No procede' }, aprueba.quien), falloIA(/es de quien la reaprueba/));
  const encima = await persona(h, 'Encima', ['/justificantes']);
  await conFuncion(h.consulta, encima.u, 'j_reaprueba');
  const re = await preparado('resolver_j', { j_ids: [Number(j.id)], decision: 'reaprobar' }, encima.quien);
  assert.match(re.resumen, /Reaprobar 1 J: JOTA PRUEBA .*ya contaban y quedan confirmadas/);
  await ejecutar('resolver_j', re.datos, encima.quien);
  assert.equal(Number((await h.consulta('SELECT reaprobado_por FROM justificante WHERE id = $1', [j.id])).rows[0].reaprobado_por), encima.u.id);

  // Anularla.
  const n = await preparado('anular_j', { conductor_id: c.id, dia, motivo: 'Se metió por error' }, trafico.quien);
  assert.match(n.resumen, /Quitar la J de JOTA PRUEBA .*7,5 h, aprobada/);
  await ejecutar('anular_j', n.datos, trafico.quien);
  assert.ok((await h.consulta('SELECT anulado_at FROM justificante WHERE id = $1', [j.id])).rows[0].anulado_at);
  await assert.rejects(preparar('anular_j', { conductor_id: c.id, dia, motivo: 'Otra vez' }, trafico.quien), falloIA(/no tiene ninguna J/));

  // Un día marcado a mano como libranza.
  const dl = mas(dia, -1);
  await h.consulta(`INSERT INTO bitacora_dia (conductor_id, dia_operativo, marca, marca_manual) VALUES ($1, $2, 'L', TRUE)`, [c.id, dl]);
  await assert.rejects(preparar('poner_j', { conductor_id: c.id, dia: dl, horas: 2, observacion: obs }, trafico.quien), falloIA(/libranza \(L\)/));
}));

test('poner_menos_j y resolver_menos_j: constancia, con el perjudicado y sin el motivo en la cola', () => conBase(async h => {
  const trafico = await persona(h, 'Tania', ['/bitacora', '/bitacora/justificar']);
  const aprueba = await persona(h, 'Amparo', ['/justificantes']);
  const c = await h.fabrica.conductor({ nombre: 'CAUSA', apellidos: 'PRUEBA' });
  const comp = await h.fabrica.conductor({ nombre: 'PERJUDICADO', apellidos: 'PRUEBA' });
  const dia = mas(hoyMadrid(), -2);
  await assert.rejects(preparar('poner_menos_j', { conductor_id: c.id, dia, casuistica: 'perjuicio_empresa', motivo: 'No avisó', companero_id: c.id }, trafico.quien),
    falloIA(/no puede ser la misma persona/));
  const p = await preparado('poner_menos_j', { conductor_id: c.id, dia, casuistica: 'perjuicio_empresa', motivo: 'No avisó (texto de prueba)', companero_id: comp.id, horas: 1.5 }, trafico.quien);
  assert.match(p.resumen, /Poner una −J a CAUSA PRUEBA .*perjudicado PERJUDICADO PRUEBA .*1,5 h/);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM menos_j WHERE conductor_id = $1', [c.id]), 0);
  const r = await ejecutar('poner_menos_j', p.datos, trafico.quien);

  const cola = await leer('j_por_aprobar', { tipo: 'menos_j' }, aprueba.quien);
  assert.ok(cola.filas.some(f => f.id === r.menosJId && f.horas === 1.5));
  assert.doesNotMatch(JSON.stringify(cola), /No avisó/);
  const a = await preparado('resolver_menos_j', { menos_j_id: Number(r.menosJId), decision: 'rechazar', motivo: 'No procede' }, aprueba.quien);
  assert.match(a.resumen, /Rechazar la −J de CAUSA PRUEBA/);
  await ejecutar('resolver_menos_j', a.datos, aprueba.quien);
  assert.ok((await h.consulta('SELECT anulado_at FROM menos_j WHERE id = $1', [r.menosJId])).rows[0].anulado_at);
}));

// ── Fichaje de la oficina ───────────────────────────────────────────────────

test('fichaje: cada uno pide lo suyo, lo retira, y lo aprueba solo quien tiene la llave', () => conBase(async h => {
  const ana = await persona(h, 'Ana', []);
  const otro = await persona(h, 'Otro', []);
  const lleva = await persona(h, 'Lleva', ['/fichaje/revisar']);
  const jefe = await h.fabrica.usuario({ rol: 'superadmin', nombre: 'Jefe' });
  const superadmin = quienDe(jefe, [], { rol: 'superadmin', accesoTotal: true });
  await h.consulta('UPDATE usuario SET ficha_obligatorio = TRUE WHERE id = ANY($1::int[])', [[ana.u.id, otro.u.id]]);
  const ayer = mas(hoyMadrid(), -1);
  const f = (await h.consulta(`INSERT INTO fichaje (usuario_id, dia, entrada, salida)
    VALUES ($1, $2::date, $3::timestamp AT TIME ZONE 'Europe/Madrid', $4::timestamp AT TIME ZONE 'Europe/Madrid') RETURNING id`,
  [ana.u.id, ayer, `${ayer} 09:00`, `${ayer} 14:00`])).rows[0];

  const semana = await leer('mis_fichajes', { dia: ayer }, ana.quien);
  const d = semana.dias.find(x => x.dia === ayer);
  assert.deepEqual(d.jornadas.map(j => [j.id, j.entrada, j.salida]), [[Number(f.id), '09:00', '14:00']]);

  await assert.rejects(preparar('pedir_correccion_fichaje', { fichaje_id: Number(f.id), salida: `${ayer}T15:00`, motivo: 'Me olvidé' }, otro.quien), falloIA(/no es tuya/));
  const p = await preparado('pedir_correccion_fichaje', { fichaje_id: Number(f.id), salida: `${ayer}T15:00`, motivo: 'Me olvidé de fichar la salida' }, ana.quien);
  assert.equal(p.resumen, `Pedir que se corrija tu jornada del ${dmy(ayer)} (ahora de 09:00 a 14:00): quedaría de 09:00 a 15:00. La aprueba quien lleva el registro.`);
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM fichaje_correccion WHERE usuario_id = $1', [ana.u.id]), 0);
  const r = await ejecutar('pedir_correccion_fichaje', p.datos, ana.quien);
  await assert.rejects(preparar('pedir_correccion_fichaje', { fichaje_id: Number(f.id), salida: `${ayer}T14:00`, motivo: 'Lo mismo' }, ana.quien), falloIA(/ya hay|no cambia/));

  // Retirarla: solo la suya.
  await assert.rejects(preparar('retirar_correccion_fichaje', { correccion_id: r.correccionId }, otro.quien), falloIA(/no es tuya/));
  const t = await preparado('retirar_correccion_fichaje', { correccion_id: r.correccionId }, ana.quien);
  await ejecutar('retirar_correccion_fichaje', t.datos, ana.quien);
  assert.equal((await h.consulta('SELECT estado FROM fichaje_correccion WHERE id = $1', [r.correccionId])).rows[0].estado, 'retirada');

  // Otra vez, y la aprueba quien lleva el registro (el superadmin no).
  const r2 = await ejecutar('pedir_correccion_fichaje', p.datos, ana.quien);
  const pend = await leer('correcciones_fichaje_pendientes', {}, lleva.quien);
  assert.ok(pend.filas.some(x => x.id === r2.correccionId && x.pide.salida === '15:00'));
  assert.doesNotMatch(JSON.stringify(pend), /olvidé/, 'sin el motivo');
  await assert.rejects(preparar('resolver_correccion_fichaje', { correccion_id: r2.correccionId, decision: 'aprobar' }, superadmin), falloIA(/una sola persona/));
  await assert.rejects(preparar('resolver_correccion_fichaje', { correccion_id: r2.correccionId, decision: 'rechazar', respuesta: 'no' }, lleva.quien), falloIA(/por qué la rechazas/));
  const a = await preparado('resolver_correccion_fichaje', { correccion_id: r2.correccionId, decision: 'aprobar' }, lleva.quien);
  assert.match(a.resumen, /Aprobar la corrección de fichaje de Ana .* queda de 09:00 a 15:00 \(ahora de 09:00 a 14:00\)/);
  await ejecutar('resolver_correccion_fichaje', a.datos, lleva.quien);
  const fin = (await h.consulta(`SELECT to_char(salida AT TIME ZONE 'Europe/Madrid', 'HH24:MI') AS s, aprobado_at FROM fichaje WHERE id = $1`, [f.id])).rows[0];
  assert.equal(fin.s, '15:00');
  assert.ok(fin.aprobado_at, 'y queda confirmada');
}));

// ── Vacaciones y permisos de la oficina ─────────────────────────────────────

test('oficina: pedir vacaciones y un permiso, verlos, retirarlos y que los resuelva quien aprueba; avisa sin datos de salud', () => conBase(async h => {
  const jefe = await persona(h, 'Ignacia', ['/usuarios']);
  const ana = await persona(h, 'Ana', []);
  const luis = await persona(h, 'Luis', []);
  await h.consulta(`UPDATE usuario SET fecha_alta = '2026-01-01' WHERE id = ANY($1::int[])`, [[ana.u.id, luis.u.id]]);
  const a = lunesDesde(hoyMadrid(), 20), b = mas(a, 4);

  const p = await preparado('pedir_vacaciones_oficina', { desde: a, hasta: b, nota: 'Viaje (texto de prueba)' }, ana.quien);
  // De lunes a viernes: 5 días, menos los festivos de la oficina que caigan (el 6 de enero, Reyes).
  assert.ok(p.detalle.gastan >= 3 && p.detalle.gastan <= 5);
  assert.match(p.resumen, new RegExp(`Pedir tus vacaciones del ${dmy(a)} al ${dmy(b)} \\(libras sábado y domingo\\): gastan ${p.detalle.gastan} días`));
  assert.equal(await cuenta(h.consulta, 'SELECT count(*)::int AS n FROM oficina_vacacion WHERE usuario_id = $1', [ana.u.id]), 0);
  assert.equal(avisos.length, 0, 'preparar no avisa a nadie');
  const r = await ejecutar('pedir_vacaciones_oficina', p.datos, ana.quien);
  assert.deepEqual(avisos.map(x => [x.ids, x.titulo]), [[[jefe.u.id], 'Vacaciones por aprobar']]);
  assert.equal(Number((await libro(h.consulta, 'oficina_vacacion', r.id)).usuario_id), ana.u.id);
  await assert.rejects(preparar('pedir_vacaciones_oficina', { desde: a, hasta: b }, ana.quien), falloIA(/Ya tienes vacaciones/));

  // Las mías y las que espera quien aprueba.
  const mias = await leer('peticiones_oficina', {}, ana.quien);
  assert.ok(mias.mias.vacaciones.some(v => v.id === r.id && v.estado === 'pedida'));
  assert.equal(mias.apruebas, false);
  assert.equal(mias.porAprobar, undefined);
  const suyas = await leer('peticiones_oficina', {}, jefe.quien);
  assert.ok(suyas.porAprobar.vacaciones.some(v => v.id === r.id && v.gasta === p.detalle.gastan));
  assert.doesNotMatch(JSON.stringify(suyas), /Viaje/, 'sin las notas');

  // Un permiso de asuntos propios: Luis no puede retirarlo ni resolverlo.
  const per = await preparado('pedir_permiso_oficina', { tipo: 'asuntos_propios', desde: mas(b, 7) }, ana.quien);
  assert.match(per.resumen, /Pedir asuntos propios \(día completo\) el .*: 1 día\(s\); de tu banco te quedarían/);
  const g = await ejecutar('pedir_permiso_oficina', per.datos, ana.quien);
  await assert.rejects(preparar('retirar_peticion_oficina', { que: 'permiso', id: g.id }, luis.quien), falloIA(/Solo ves tus permisos/));
  assert.equal(herramienta('resolver_peticion_oficina').puedeUsar(luis.quien), false);
  await assert.rejects(preparar('resolver_peticion_oficina', { que: 'permiso', id: g.id, decision: 'aprobar' }, luis.quien), falloIA(/Las aprueba quien lleva Usuarios/));
  const t = await preparado('retirar_peticion_oficina', { que: 'permiso', id: g.id }, ana.quien);
  await ejecutar('retirar_peticion_oficina', t.datos, ana.quien);
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM oficina_permiso WHERE grupo = $1 AND estado = 'retirado'`, [g.id]), 1);

  // Quien aprueba: rechazar pide motivo; aprobar avisa a quien las pidió.
  await assert.rejects(preparar('resolver_peticion_oficina', { que: 'vacaciones', id: r.id, decision: 'rechazar' }, jefe.quien), falloIA(/Di por qué/));
  avisos = [];
  const ap = await preparado('resolver_peticion_oficina', { que: 'vacaciones', id: r.id, decision: 'aprobar' }, jefe.quien);
  assert.match(ap.resumen, new RegExp(`Aprobar las vacaciones de Ana .*: gastan ${p.detalle.gastan} días y al volver le quedarían`));
  await ejecutar('resolver_peticion_oficina', ap.datos, jefe.quien);
  assert.equal((await h.consulta('SELECT estado FROM oficina_vacacion WHERE id = $1', [r.id])).rows[0].estado, 'aprobada');
  assert.deepEqual(avisos.map(x => [x.ids, x.titulo]), [[[ana.u.id], 'Vacaciones aprobadas']]);
  await assert.rejects(preparar('retirar_peticion_oficina', { que: 'vacaciones', id: r.id }, ana.quien), falloIA(/Ya no se puede/));
}));

// ── Datos y papeles ─────────────────────────────────────────────────────────

test('cambiar_telefono: el resumen solo enseña el final, y el de otra persona no se pisa', () => conBase(async h => {
  const { u, quien } = await persona(h, 'Raquel', ['/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'TELEFONO', apellidos: 'PRUEBA' });
  const otro = await h.fabrica.conductor({ nombre: 'DUENO', apellidos: 'PRUEBA' });
  await h.consulta(`INSERT INTO conductor_telefono (conductor_id, e164, principal, origen) VALUES ($1, '+34600000111', TRUE, 'manual')`, [otro.id]);

  await assert.rejects(preparar('cambiar_telefono', { conductor_id: c.id, telefono: '600 000 111' }, quien), falloIA(/ya es de PRUEBA, DUENO/));
  await assert.rejects(preparar('cambiar_telefono', { conductor_id: c.id, telefono: '12345678a' }, quien), falloIA(/no parece válido/));
  const p = await preparado('cambiar_telefono', { conductor_id: c.id, telefono: '+34 600 000 222' }, quien);
  assert.equal(p.resumen, `Cambiar el teléfono de TELEFONO PRUEBA (ficha ${c.id}) al que acaba en …222 (antes no tenía).`);
  await ejecutar('cambiar_telefono', p.datos, quien);
  const t = (await h.consulta('SELECT id, e164 FROM conductor_telefono WHERE conductor_id = $1 AND vigente_hasta IS NULL', [c.id])).rows[0];
  assert.equal(t.e164, '+34600000222');
  assert.equal(Number((await libro(h.consulta, 'conductor_telefono', t.id)).usuario_id), u.id);
  await assert.rejects(preparar('cambiar_telefono', { conductor_id: c.id, telefono: '+34600000222' }, quien), falloIA(/ya es su teléfono/));
}));

test('cambiar_contacto_conductor: el correo y el de emergencia, enmascarados en el resumen; Tráfico no', () => conBase(async h => {
  const { u, quien } = await persona(h, 'Rut', ['/plantilla']);
  const trafico = await persona(h, 'Tito', ['/plantilla'], { rol: 'trafico' });
  const c = await h.fabrica.conductor({ nombre: 'CONTACTO', apellidos: 'PRUEBA' });
  await assert.rejects(preparar('cambiar_contacto_conductor', { conductor_id: c.id }, quien), falloIA(/Di qué se cambia/));
  assert.equal(validar(herramienta('cambiar_contacto_conductor').entrada, { conductor_id: c.id, correo: 'no-es-un-correo' }).ok, false);
  await assert.rejects(preparar('cambiar_contacto_conductor', { conductor_id: c.id, correo: 'nuevo@prueba.invalid' }, trafico.quien), falloIA(/Tu rol no puede cambiar: email/));
  const p = await preparado('cambiar_contacto_conductor', { conductor_id: c.id, correo: 'nuevo@prueba.invalid', telefono_emergencia: '+34 600 000 333' }, quien);
  assert.equal(p.resumen, `Cambiar el correo a uno de …@prueba.invalid y el teléfono de emergencia al que acaba en …333 en la ficha de CONTACTO PRUEBA (ficha ${c.id}).`);
  assert.equal((await h.consulta('SELECT email FROM conductor WHERE id = $1', [c.id])).rows[0].email, null, 'preparar no escribe');
  await ejecutar('cambiar_contacto_conductor', p.datos, quien);
  const f = (await h.consulta('SELECT email, tel_emergencia FROM conductor WHERE id = $1', [c.id])).rows[0];
  assert.deepEqual([f.email, f.tel_emergencia], ['nuevo@prueba.invalid', '+34 600 000 333']);
  assert.equal(Number((await libro(h.consulta, 'conductor', c.id)).usuario_id), u.id);
}));

test('subir_documento_conductor: del fichero subido a su ficha, sin salir a Drive de verdad; un fichero ajeno no vale', async t => {
  const fs = require('fs');
  const path = require('path');
  if (!fs.existsSync(path.join(__dirname, '..', 'modules', 'IA', 'ficheros.service.js'))) {
    t.skip('modules/IA/ficheros.service.js aún no existe (lo hace la parte de subidas)');
    return;
  }
  // Drive de mentira: se guarda en memoria y se comprueba que no se llama a Google.
  const orig = { subir: drive.subir, borrar: drive.borrar };
  const guardados = [];
  drive.subir = async (carpeta, { nombre, mime, base64 }) => { guardados.push({ carpeta, nombre, mime, bytes: Buffer.from(base64, 'base64') }); return { id: `prueba-${guardados.length}`, size: 4, mimeType: mime }; };
  drive.borrar = async () => {};
  t.after(() => Object.assign(drive, orig));

  await conBase(async h => {
    const { u, quien } = await persona(h, 'Reme', ['/plantilla']);
    const ajeno = await persona(h, 'Ajeno', ['/plantilla']);
    const c = await h.fabrica.conductor({ nombre: 'PAPELES', apellidos: 'PRUEBA' });
    const CLIENTE = 'https://claude.ai/oauth/claude-code-client-metadata';
    await h.consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Claude Code', ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`, [CLIENTE]);
    const con = (await h.consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`, [u.id, CLIENTE])).rows[0];
    const pdf = Buffer.from('%PDF-1.4 prueba');
    const fich = (await h.consulta(`INSERT INTO ia_fichero (conexion_id, usuario_id, huella_enlace, nombre, mime, tamano, contenido, subido_en, caduca_en)
      VALUES ($1, $2, 'huella-de-prueba-rrhh', 'dni-prueba.pdf', 'application/pdf', $3, $4, now(), now() + interval '1 day') RETURNING id`,
    [con.id, u.id, pdf.length, pdf])).rows[0];

    await assert.rejects(preparar('subir_documento_conductor', { conductor_id: c.id, fichero_id: Number(fich.id), tipo: 'no_existe' }, quien), falloIA(/no es un tipo de documento/));
    await assert.rejects(preparar('subir_documento_conductor', { conductor_id: c.id, fichero_id: Number(fich.id), tipo: 'dni' }, ajeno.quien), falloIA(/No tienes ningún fichero/));
    const p = await preparado('subir_documento_conductor', { conductor_id: c.id, fichero_id: Number(fich.id), tipo: 'dni', fecha_caducidad: '2031-01-01' }, quien);
    assert.match(p.resumen, /Guardar «dni-prueba\.pdf» como .* en la ficha de PAPELES PRUEBA .* caducidad el 01\/01\/2031/);
    assert.equal(guardados.length, 0, 'preparar no sube nada');
    await ejecutar('subir_documento_conductor', p.datos, quien);
    assert.equal(guardados.length, 1);
    assert.deepEqual(guardados[0].bytes, pdf, 'los mismos bytes que se subieron');
    const d = (await h.consulta(`SELECT id, tipo, to_char(fecha_caduca, 'YYYY-MM-DD') AS cad, subido_por FROM documento WHERE conductor_id = $1`, [c.id])).rows[0];
    assert.deepEqual([d.tipo, d.cad, Number(d.subido_por)], ['dni', '2031-01-01', u.id]);
    assert.ok((await h.consulta('SELECT usado_en FROM ia_fichero WHERE id = $1', [fich.id])).rows[0].usado_en, 'el fichero queda usado');
    await assert.rejects(preparar('subir_documento_conductor', { conductor_id: c.id, fichero_id: Number(fich.id), tipo: 'dni' }, quien), falloIA(/ya se usó/));
  });
});

// ── De punta a punta, por el núcleo de la confirmación ──────────────────────

test('por el núcleo: preparar crea la propuesta sin tocar nada, y confirmarla en el ERP la hace firmada con la persona y la propuesta', () => conBase(async h => {
  const propuestas = require('../modules/IA/propuestas.service');
  const { u, quien } = await persona(h, 'Rafaela', ['/ia', '/plantilla']);
  const c = await h.fabrica.conductor({ nombre: 'NUCLEO', apellidos: 'PRUEBA' });
  const CODEX = 'https://chatgpt.com/oauth/codex/client.json';
  await h.consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Codex', ARRAY['http://127.0.0.1/callback']) ON CONFLICT (id) DO NOTHING`, [CODEX]);
  const con = (await h.consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`, [u.id, CODEX])).rows[0];
  const desde = mas(hoyMadrid(), 2);
  const args = { conductor_id: c.id, situacion: 'baja_medica', desde, hasta: null };

  const listo = await preparado('poner_ausencia', args, quien);
  const p = await propuestas.crear({ quien, conexion: { id: Number(con.id), clienteId: CODEX, clienteNombre: 'Codex' }, herramienta: 'poner_ausencia', argumentos: args, preparado: listo });
  assert.equal(p.resumen, listo.resumen);
  assert.equal(await cuenta(h.consulta, `SELECT count(*)::int AS n FROM conductor_estado_hist WHERE conductor_id = $1`, [c.id]), 0, 'la propuesta no toca la ficha');

  const r = await propuestas.confirmar({ propuestaId: p.id, canal: 'erp', usuarioId: u.id });
  assert.equal(r.estado, 'hecha');
  const fila = (await h.consulta(`SELECT id FROM conductor_estado_hist WHERE conductor_id = $1 AND estado = 'baja_medica' AND hasta IS NULL`, [c.id])).rows[0];
  assert.ok(fila, 'la baja, abierta');
  const l = (await h.consulta(`SELECT usuario_id, origen, motivo FROM auditoria WHERE tabla = 'conductor_estado_hist' AND registro = $1 ORDER BY id DESC LIMIT 1`, [String(fila.id)])).rows[0];
  assert.equal(Number(l.usuario_id), u.id);
  assert.equal(l.origen, 'ia · poner_ausencia');
  await assert.rejects(propuestas.confirmar({ propuestaId: p.id, canal: 'erp', usuarioId: u.id }), e => e.paraLaIA === true, 'dos veces, no');

  // Un cambio (no un alta) lleva además el motivo de la IA en el libro (el
  // disparador solo guarda el motivo en cambios y borrados).
  const corr = await preparado('corregir_ausencia', { conductor_id: c.id, tramo_id: Number(fila.id), hasta: mas(desde, 9) }, quien);
  const pc = await propuestas.crear({ quien, conexion: { id: Number(con.id), clienteId: CODEX, clienteNombre: 'Codex' }, herramienta: 'corregir_ausencia', argumentos: {}, preparado: corr });
  await propuestas.confirmar({ propuestaId: pc.id, canal: 'erp', usuarioId: u.id });
  const lc = (await h.consulta(`SELECT usuario_id, origen, motivo FROM auditoria WHERE tabla = 'conductor_estado_hist' AND registro = $1 AND accion = 'cambio' ORDER BY id DESC LIMIT 1`, [String(fila.id)])).rows[0];
  assert.deepEqual([Number(lc.usuario_id), lc.origen], [u.id, 'ia · corregir_ausencia']);
  assert.match(lc.motivo, new RegExp(`Pedido a la IA \\(Codex\\) y confirmado por la persona \\(erp\\) · propuesta ${pc.id}`));

  // Si entre preparar y confirmar el estado cambió, el error del servicio llega legible y la propuesta queda fallida.
  const otra = await preparado('poner_ausencia', { conductor_id: c.id, situacion: 'libranza_excepcional', desde: mas(desde, 30), hasta: mas(desde, 31) }, quien);
  const p2 = await propuestas.crear({ quien, conexion: { id: Number(con.id), clienteId: CODEX, clienteNombre: 'Codex' }, herramienta: 'poner_ausencia', argumentos: {}, preparado: otra });
  await situacion(h.consulta, c.id, 'asuntos_propios', mas(desde, 30), mas(desde, 30), { previsto: mas(desde, 30) });   // alguien lo puso entre medias
  await assert.rejects(propuestas.confirmar({ propuestaId: p2.id, canal: 'erp', usuarioId: u.id }), e => e.paraLaIA === true && /pisa|tramo/i.test(e.message));
  assert.equal((await h.consulta('SELECT estado FROM ia_propuesta WHERE id = $1', [p2.id])).rows[0].estado, 'fallida');
}));
