// ============================================================
// LAS SITUACIONES EN BARCELONA (23/12/2026)
// ============================================================
// Camilo: «Agrega las situaciones en Barcelona de los conductores en su ficha,
// los mismos que hay en Madrid, vacaciones, bajas médicas, etc». Son la misma
// tabla y el mismo servicio que en Madrid. Lo que se prueba: que se ponen, se
// corrigen y se quitan desde la ficha de Barcelona; que no se les aplica el
// convenio de Madrid; las llaves; lo que no se toca desde aquí; que el tablero
// las respeta, y que Madrid no cuenta a esta gente. Datos inventados.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const svc = require('../modules/Barcelona/plantilla.service');
const bcn = require('../modules/Barcelona/barcelona.service');
const madrid = require('../modules/Conductores/plantilla.service');
const bajas = require('../modules/RRHH/bajas.repo');
const vacaciones = require('../modules/Vacaciones/vacaciones.repo');
const nominas = require('../modules/Nominas/nominas.repo');

const BCN = 329430;   // la flota de Barcelona de la base de pruebas
const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const mas = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

let serie = 0;
/** Una ficha de Barcelona con su contrato y su cuenta de BOLT. */
async function deBarcelona(consulta, { nombre = 'Sit Bcn Prueba', alta = '2026-10-01', baja = null, uuid = null, tipo = 'propia', sede = 'barcelona' } = {}) {
  const id = Number((await consulta(`INSERT INTO conductor (nombre, nombre_bolt, sede, dni_nie) VALUES ($1, $1, $2, $3) RETURNING id`, [nombre, sede, `PRB-SIT-${++serie}`])).rows[0].id);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, ett_nombre, alta, baja, causa_baja, origen)
                  VALUES ('barcelona', $1, $2, $3, $4, $5::date, CASE WHEN $5::date IS NULL THEN NULL ELSE 'voluntaria' END, 'manual')`,
  [id, tipo, tipo === 'ett' ? 'ETT de prueba' : null, alta, baja]);
  if (uuid) await cuenta(consulta, uuid, nombre, id);
  return id;
}
async function cuenta(consulta, uuid, nombre, id) {
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, bolt_company_id)
                  VALUES ('bolt', $1, $2, 'active', $3)`, [uuid, nombre, BCN]);
  if (id) await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen) VALUES ($1, 'barcelona', $2, 'manual')`, [uuid, id]);
}

/** Alguien de oficina, con las llaves que se le den (y nadie más con ellas). */
async function oficina({ consulta, fabrica }, llaves = []) {
  const u = await fabrica.usuario({ rol: 'oficina' });
  for (const k of llaves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  return { usuarioId: u.id, rol: 'oficina' };
}
const tramos = async (consulta, id) => (await consulta(
  `SELECT estado, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
     FROM conductor_estado_hist WHERE conductor_id = $1 ORDER BY desde`, [id])).rows.map(t => [t.estado, t.desde, t.hasta]);

test('se pone una baja médica, se ve en la ficha y en la lista, se corrige y se quita', () => conBase(async h => {
  const { consulta } = h;
  const quien = await oficina(h);
  const id = await deBarcelona(consulta);
  const hoy = HOY();

  let f = (await svc.ficha(id, quien)).ficha;
  assert.deepEqual([f.situacion_hoy, f.ausencia, f.situaciones.length, f.puede.situacion], ['activo', null, 0, true]);

  await svc.cambiarSituacion(id, { estado: 'baja_medica', desde: mas(hoy, -2), motivo: 'Parte de prueba' }, quien);
  f = (await svc.ficha(id, quien)).ficha;
  assert.equal(f.situacion_hoy, 'baja_medica');
  assert.deepEqual(f.ausencia, { estado: 'baja_medica', etiqueta: 'Baja médica', desde: mas(hoy, -2), hasta: null });
  const enLista = async () => (await svc.lista(quien)).filas.find(x => Number(x.id) === id);
  const l = await enLista();
  assert.deepEqual([l.ausencia, l.ausencia_etiqueta, l.ausencia_desde, l.ausencia_hasta], ['baja_medica', 'Baja médica', mas(hoy, -2), null]);

  const fila = f.situaciones.find(s => s.estado === 'baja_medica');
  assert.deepEqual(await svc.editarAusencia(id, fila.id, { hasta: mas(hoy, 3) }, quien), { sinCambios: false });
  assert.deepEqual((await svc.ficha(id, quien)).ficha.ausencia.hasta, mas(hoy, 3));

  // Queda en «Lo que se le ha cambiado», sin el motivo (puede llevar un diagnóstico).
  const libro = JSON.stringify(await svc.historial(id));
  assert.match(libro, /Situación puesta: Baja médica/);
  assert.match(libro, /Situación corregida: Baja médica/);
  assert.doesNotMatch(libro, /Parte de prueba/);

  await svc.borrarAusencia(id, fila.id, quien);
  assert.equal((await svc.ficha(id, quien)).ficha.situacion_hoy, 'activo');
  assert.equal((await enLista()).ausencia, null);
}));

test('la que viene se dice aparte: hoy trabaja y la lista enseña la próxima', () => conBase(async h => {
  const quien = await oficina(h);
  const id = await deBarcelona(h.consulta);
  const d = mas(HOY(), 5);
  await svc.anadirAusencia(id, { estado: 'baja_medica', desde: d, hasta: mas(d, 4) }, quien);
  const l = (await svc.lista(quien)).filas.find(x => Number(x.id) === id);
  assert.deepEqual([l.ausencia, l.proxima_etiqueta, l.proxima_desde, l.proxima_hasta], [null, 'Baja médica', d, mas(d, 4)]);
}));

test('vacaciones: con la llave de Madrid, sin pedir los días que libra ni la capacidad de la flota', () => conBase(async h => {
  const id = await deBarcelona(h.consulta);
  const d = mas(HOY(), 10);
  const datos = { estado: 'vacaciones', desde: d, hasta: mas(d, 6) };
  await assert.rejects(svc.anadirAusencia(id, datos, await oficina(h)), /aprueba|aprobar/i);
  const con = await oficina(h, ['/vacaciones/aprobar']);
  await svc.anadirAusencia(id, datos, con);
  assert.deepEqual(await tramos(h.consulta, id), [['vacaciones', d, mas(d, 6)]]);

  // En Madrid, lo de siempre: la capacidad de la flota (en la base de pruebas no
  // hay horas: no cabe nadie) y los días que libra. Y la sede no la dice la pantalla.
  const m = await h.fabrica.conductor();
  await assert.rejects(madrid.anadirAusencia(m.id, datos, con), /No se pueden aprobar más vacaciones/);
  await assert.rejects(madrid.anadirAusencia(m.id, { ...datos, sede: 'barcelona', libraOpcional: true }, con), /No se pueden aprobar más vacaciones/);
  await assert.rejects(require('../modules/Conductores/conductores.repo').anadirAusencia(m.id, datos, con), /libra/i);
}));

test('permisos: con su llave; no se les aplica lo que da el convenio de Madrid', () => conBase(async h => {
  const id = await deBarcelona(h.consulta);
  const d = mas(HOY(), 10);
  // 40 días de matrimonio: en Madrid pide un motivo para pasarse; aquí no se mira.
  const datos = { estado: 'permiso', tipoPermiso: 'PR_MATRIMONIO', desde: d, hasta: mas(d, 39) };
  await assert.rejects(svc.anadirAusencia(id, datos, await oficina(h)), e => /permiso/i.test(e.message));
  const LLAVE = require('../services/aprobarPermisos').LLAVE;
  const con = await oficina(h, [LLAVE]);
  await svc.anadirAusencia(id, datos, con);
  assert.equal((await tramos(h.consulta, id)).length, 1);
  const m = await h.fabrica.conductor();
  await assert.rejects(madrid.anadirAusencia(m.id, datos, con), e => e.pide === 'motivoExceso' || /convenio|días/i.test(e.message));

  // La pantalla no recibe los días que da cada permiso en Madrid.
  const cat = await svc.situacionesParaLaPantalla(con);
  assert.ok(cat.tiposPermiso.length && cat.tiposPermiso.every(t => Object.keys(t).sort().join() === 'codigo,etiqueta'));
  assert.ok(['vacaciones', 'baja_medica', 'permiso', 'asuntos_propios', 'nacimiento', 'suspendido'].every(x => cat.situaciones.some(s => s.codigo === x)));
}));

test('lo que no se hace desde aquí: la baja en la empresa, quien está de baja y lo de otra persona', () => conBase(async h => {
  const quien = await oficina(h);
  const id = await deBarcelona(h.consulta);
  const otra = await deBarcelona(h.consulta, { nombre: 'Otra Bcn Prueba' });
  const hoy = HOY();
  await assert.rejects(svc.cambiarSituacion(id, { estado: 'baja_empresa', desde: hoy }, quien), /Dar de baja/);
  await assert.rejects(svc.cambiarSituacion(id, { estado: 'baja_medica', desde: '31/12/2026' }, quien), /fecha/);
  await svc.cambiarSituacion(id, { estado: 'baja_medica', desde: hoy }, quien);
  const fila = (await svc.ficha(id, quien)).ficha.situaciones[0].id;
  await assert.rejects(svc.borrarAusencia(otra, fila, quien), /no existe/);
  await assert.rejects(svc.editarAusencia(otra, fila, { hasta: hoy }, quien), /no existe/);

  const fuera = await deBarcelona(h.consulta, { nombre: 'Ya Se Fue Prueba', alta: '2026-10-01', baja: mas(hoy, -10) });
  await assert.rejects(svc.cambiarSituacion(fuera, { estado: 'baja_medica', desde: hoy }, quien), /No está de alta en Barcelona/);
  assert.equal((await svc.ficha(fuera, quien)).ficha.puede.situacion, false);
}));

test('quien pasó de Madrid: los días de allí no se tocan, y lo de aquí no le cuenta en Madrid', () => conBase(async h => {
  const { consulta, fabrica } = h;
  const quien = await oficina(h, ['/vacaciones/aprobar']);
  const c = await fabrica.conductor({ alta: '2026-01-01', baja: '2026-10-31' });
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, origen) VALUES ('barcelona', $1, 'propia', '2026-11-02', 'manual')`, [c.id]);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, libra_dias) VALUES ($1, 'vacaciones', '2026-08-03', '2026-08-16', '{6,7}')`, [c.id]);
  await assert.rejects(svc.anadirAusencia(c.id, { estado: 'baja_medica', desde: '2026-10-20', hasta: '2026-10-25' }, quien), /cuando estaba en Madrid/);
  await svc.anadirAusencia(c.id, { estado: 'baja_medica', desde: '2026-11-10', hasta: null }, quien);

  // Sus vacaciones de Madrid siguen siendo de Madrid; la baja de aquí, no.
  const t = await vacaciones.tramos([String(c.id)], '2026-01-01');
  assert.deepEqual(t.map(x => [x.estado, x.desde]), [['vacaciones', '2026-08-03']]);
  assert.equal((await bajas.lista()).some(b => Number(b.conductor_id) === c.id), false);
}));

test('Madrid no cuenta a Barcelona: ni la lista de bajas médicas, ni los solapes, ni la nómina', () => conBase(async h => {
  const { consulta, fabrica } = h;
  const quien = await oficina(h, ['/vacaciones/aprobar']);
  const hoy = HOY();
  const id = await deBarcelona(consulta);
  const m = await fabrica.conductor({ nombre: 'DE MADRID' });
  // Unas vacaciones en marcha (metidas a mano) y encima una baja: las recorta y apunta los días.
  for (const x of [id, m.id]) {
    await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, libra_dias) VALUES ($1, 'vacaciones', $2, $3, '{6,7}')`,
      [x, mas(hoy, -5), mas(hoy, 5)]);
  }
  await svc.cambiarSituacion(id, { estado: 'baja_medica', desde: hoy }, quien);
  await madrid.cambiarSituacion(m.id, { estado: 'baja_medica', desde: hoy }, quien);
  assert.deepEqual((await tramos(consulta, id)).map(t => [t[0], t[2]]), [['vacaciones', mas(hoy, -1)], ['baja_medica', null]]);

  const deQuien = filas => [id, m.id].map(x => filas.some(f => Number(f.conductor_id) === x));
  assert.deepEqual(deQuien(await bajas.lista()), [false, true]);
  assert.deepEqual(deQuien(await vacaciones.solapes()), [false, true]);
  const aus = await nominas.ausenciasDelPeriodo(mas(hoy, -10), hoy);
  assert.deepEqual([aus.has(id), aus.has(m.id)], [false, true]);
}));

test('al acabar el contrato acaban sus ausencias; de ETT a propia, no', () => conBase(async h => {
  const { consulta } = h;
  const quien = await oficina(h);
  const hoy = HOY();
  const id = await deBarcelona(consulta);
  await svc.cambiarSituacion(id, { estado: 'baja_medica', desde: mas(hoy, -20) }, quien);
  await svc.darDeBaja(id, { fecha: mas(hoy, -3), causa: 'voluntaria' }, quien);
  assert.deepEqual(await tramos(consulta, id), [['baja_medica', mas(hoy, -20), mas(hoy, -3)]]);
  // Vuelve: empieza trabajando, no de baja.
  await svc.darDeAlta(id, { tipo: 'propia', alta: hoy }, quien);
  assert.equal((await svc.ficha(id, quien)).ficha.situacion_hoy, 'activo');

  // Una baja programada no le quita nada: se puede cancelar.
  const p = await deBarcelona(consulta, { nombre: 'Programada Prueba' });
  await svc.cambiarSituacion(p, { estado: 'baja_medica', desde: mas(hoy, -2) }, quien);
  await svc.darDeBaja(p, { fecha: mas(hoy, 10), causa: 'voluntaria' }, quien);
  assert.deepEqual(await tramos(consulta, p), [['baja_medica', mas(hoy, -2), null]]);

  // De la ETT a propia al día siguiente, con la baja médica abierta: sigue de baja.
  const e = await deBarcelona(consulta, { nombre: 'De Ett Prueba', tipo: 'ett', baja: mas(hoy, -5) });
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, origen) VALUES ('barcelona', $1, 'propia', $2, 'manual')`, [e, mas(hoy, -4)]);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde) VALUES ($1, 'baja_medica', $2)`, [e, mas(hoy, -8)]);
  await require('../services/db').transaccion(cli => require('../modules/Barcelona/plantilla.repo').cerrarSituaciones(cli, e));
  assert.deepEqual(await tramos(consulta, e), [['baja_medica', mas(hoy, -8), null]]);
}));

test('el tablero de Barcelona: quien está fuera conserva la plaza, su turno es un hueco y se avisa', () => conBase(async h => {
  const { consulta } = h;
  const quien = await oficina(h);
  const hoy = HOY();
  const id = await deBarcelona(consulta, { nombre: 'Fijo Fuera Prueba', uuid: 'U-SIT-FIJO' });
  await consulta(`INSERT INTO sede_bolt_vehiculo (uuid, sede, company_id, matricula, modelo, estado_bolt)
                  VALUES ('V-SIT-1', 'barcelona', $1, 'SIT1PRB', 'Toyota Corolla', 'active')`, [BCN]);
  await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
                  VALUES ('barcelona', 'SIT1PRB', 'dia', 'U-SIT-FIJO', $1, 'fijo')`, [mas(hoy, -30)]);
  const mira = async dia => { const t = await bcn.tablero({ fecha: dia }); return { t, c: t.coches.find(x => x.matricula === 'SIT1PRB') }; };

  let { t, c } = await mira(hoy);
  const antes = t.resumen;
  assert.deepEqual([c.turnos.dia, c.plazas.fijoDia.trabajaHoy, c.plazas.fijoDia.ausencia], ['trabaja', true, null]);
  assert.equal(t.cambios.some(x => x.uuid === 'U-SIT-FIJO'), false);

  await svc.cambiarSituacion(id, { estado: 'baja_medica', desde: hoy }, quien);
  ({ t, c } = await mira(hoy));
  assert.deepEqual([c.turnos.dia, c.plazas.fijoDia.trabajaHoy, c.plazas.fijoDia.ausencia.etiqueta], ['hueco', false, 'Baja médica']);
  assert.equal(t.resumen.huecos, antes.huecos + 1);
  const a = t.cambios.find(x => x.uuid === 'U-SIT-FIJO');
  assert.deepEqual([a.motivo, a.matricula, a.turno, a.rol, a.nombre, a.por.etiqueta], ['persona', 'SIT1PRB', 'dia', 'fijo', 'Fijo Fuera Prueba', 'Baja médica']);
  // Ayer trabajaba.
  assert.equal((await mira(mas(hoy, -1))).c.turnos.dia, 'trabaja');
  // Y en sus turnos, para el asistente: ausente, no «libra».
  const turnos = await bcn.turnosDe({ conductorId: id, desde: mas(hoy, -1), hasta: hoy });
  assert.deepEqual(turnos.dias.map(x => [x.estado, x.motivo || null]), [['trabaja', null], ['ausente', 'Baja médica']]);

  // Sin contrato y con la plaza a su nombre: un solo aviso, el de la baja.
  await svc.darDeBaja(id, { fecha: mas(hoy, -1), causa: 'voluntaria' }, quien);
  ({ t, c } = await mira(hoy));
  assert.equal(c.plazas.fijoDia.bajaEl, mas(hoy, -1));
  assert.deepEqual(t.cambios.filter(x => x.uuid === 'U-SIT-FIJO').map(x => [x.motivo, x.por.desde]), [['baja', hoy]]);
}));
