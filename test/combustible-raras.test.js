// ============================================================
// LAS CARGAS RARAS DE COMBUSTIBLE (ítem 13, db/316, 01/12/2026)
// ============================================================
// Los criterios de Ignacio, con lo que decidió Camilo:
//   · una carga con la tarjeta de un conductor dado de baja genera aviso URGENTE;
//   · las que no cuadran (coche lejos de la gasolinera, faltan litros, fuera de
//     turno ±2 h) le llegan como aviso, una a una;
//   · revisarla (justificada, a investigar, para descontar) cierra el aviso.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const raras = require('../modules/Combustible/combustible.raras');
const { instante } = require('../services/flotaViva/repartoTurnos');

const U = { gpsM: 1600, boyaPct: 65, margenH: 2 };
const D = '2026-12-02';
const base = over => ({
  id: '1', dia: D, ms: instante(D, 10), vehiculo_id: '50', conductor_id: null, tarjeta_provisional: false,
  bolt_conductor_id: null, bot_conductor_id: null, bolt_estado: 'nadie', bolt_situacion: 'nadie', bot_estado: 'nadie',
  auditoria_estado: 'hecha', gps_distancia_m: 120, boya_error_pct: 5, boya_tipo: 'litros', boya_corregida: null, ...over,
});
const enCoche50 = [{ dia: D, conductor_id: '7', vehiculo_id: '50', turno: 'dia' }];

test('el juicio: cada motivo, y nada si todo cuadra', () => {
  assert.deepEqual(raras.juzgar(base(), { u: U, plan: enCoche50 }).motivos, [], 'el coche tenía turno de día: todo cuadra');
  assert.deepEqual(raras.juzgar(base({ gps_distancia_m: 1600 }), { u: U, plan: enCoche50 }).motivos, ['gps_lejos'], 'desde 1.600 m');
  assert.deepEqual(raras.juzgar(base({ gps_distancia_m: 1599 }), { u: U, plan: enCoche50 }).motivos, []);
  assert.deepEqual(raras.juzgar(base({ boya_error_pct: 70 }), { u: U, plan: enCoche50 }).motivos, ['faltan_litros']);
  // Con el aforador en su techo el salto es un mínimo: no se juzga.
  const minimo = base({ boya_error_pct: 70, boya_corregida: false, boya_techo: 45, boya_despues: 45 });
  assert.deepEqual(raras.juzgar(minimo, { u: U, plan: enCoche50 }).motivos, []);
  // Sin la auditoría acabada, ni GPS ni boya.
  assert.deepEqual(raras.juzgar(base({ gps_distancia_m: 5000, auditoria_estado: 'pendiente' }), { u: U, plan: enCoche50 }).motivos, []);
});

test('fuera de turno: ni el coche ni la persona planificados (±2 h), y nadie trabajando con él', () => {
  const fuera = base({ ms: instante(D, 20) });            // turno de día hasta las 17:00; a las 20:00 ya no
  assert.deepEqual(raras.juzgar(fuera, { u: U, plan: enCoche50 }).motivos, ['fuera_turno']);
  assert.equal(raras.teniaTurno(base({ ms: instante(D, 18.9) }), enCoche50, 2), true, 'dentro del margen de 2 h');
  assert.equal(raras.teniaTurno(base({ ms: instante(D, 3.5) }), enCoche50, 2), true, 'antes de las 05:00, dentro del margen');
  assert.equal(raras.teniaTurno(base({ ms: instante(D, 2.9) }), enCoche50, 2), false);
  assert.equal(raras.teniaTurno({ ...fuera, bolt_situacion: 'espera' }, enCoche50, 2), true, 'trabajando en BOLT con el coche');
  assert.equal(raras.teniaTurno({ ...fuera, bot_estado: 'en_turno' }, enCoche50, 2), true, 'con el coche abierto en el bot');
  // La persona (la de BOLT o la del bot) tenía turno, aunque fuera con otro coche.
  const otroCoche = [{ dia: D, conductor_id: '9', vehiculo_id: '77', turno: 'noche' }];
  assert.equal(raras.teniaTurno({ ...fuera, bolt_conductor_id: '9' }, otroCoche, 2), true, 'su noche empieza a las 17:00');
  // La noche de ayer sigue hasta las 05:00 de hoy (más el margen).
  const anoche = [{ dia: '2026-12-01', conductor_id: '7', vehiculo_id: '50', turno: 'noche' }];
  assert.equal(raras.teniaTurno(base({ ms: instante(D, 6.5) }), anoche, 2), true);
  // Sin BOLT mirado aún, no se juzga el turno.
  assert.deepEqual(raras.juzgar({ ...fuera, bolt_estado: 'pendiente' }, { u: U, plan: [] }).motivos, []);
  // Sin coche conocido ni persona: no se sabe.
  assert.equal(raras.teniaTurno(base({ vehiculo_id: null }), [], 2), null);
});

test('de baja: la tarjeta de alguien sin contrato ese día es urgente; una provisional no es de nadie', () => {
  const contratos = [{ conductor_id: '3', alta: '2026-01-01', baja: '2026-11-30' }];
  const j = raras.juzgar(base({ conductor_id: '3' }), { u: U, plan: enCoche50, contratos });
  assert.deepEqual([j.motivos, j.urgente], [['de_baja'], true]);
  assert.equal(raras.juzgar(base({ conductor_id: '3', dia: '2026-11-30' }), { u: U, plan: [], contratos }).urgente, false, 'el último día aún tenía contrato');
  assert.equal(raras.deBaja(base({ conductor_id: '3', tarjeta_provisional: true }), contratos), null);
  // La urgente se juzga aunque falte la auditoría.
  assert.deepEqual(raras.juzgar(base({ conductor_id: '3', auditoria_estado: 'pendiente', bolt_estado: 'pendiente' }), { u: U, contratos }).motivos, ['de_baja']);
});

test('con la base: la pasada avisa a quien revisa (urgente si es de baja) y revisar cierra el aviso', () => conBase(async ({ consulta, fabrica }) => {
  const ignacio = await fabrica.usuario({ rol: 'oficina', nombre: 'Ignacio' });
  await consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, 'avisos_combustible', false, $1)`, [ignacio.id]);
  await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/combustible'), ($1, '/combustible/revisar')`, [ignacio.id]);
  const deBaja = await fabrica.conductor({ nombre: 'YA', apellidos: 'NO ESTA', alta: '2026-01-01', baja: '2026-11-15' });
  const ahora = Date.now();
  let n = 0;   // cada carga, un minuto aparte (una carga por coche y minuto)
  const repostaje = async (extra) => (await consulta(
    `INSERT INTO repostaje (proveedor, buzon, recibido_at, estado, matricula, repostaje_at, importe, litros, sede,
                            conductor_id, bolt_estado, bolt_situacion, bot_estado, auditoria_estado, gps_distancia_m, boya_error_pct, auditoria_at)
     VALUES ('ballenoil', 'datos@prueba', now(), 'leido', '1234 PRB', $1, 50, 30, 'madrid', $2, $3, $4, $5, 'hecha', $6, $7, now())
     RETURNING id::text AS id`,
    [new Date(ahora - 3 * 3600000 + (n++) * 60000).toISOString(), extra.conductor || null, extra.bolt || 'conectado', extra.sit || 'espera', extra.bot || 'nadie', extra.gps, extra.boya || 3])).rows[0].id;
  const lejos = await repostaje({ gps: 2400 });                                    // trabajando en BOLT, pero lejos
  const urgente = await repostaje({ gps: 100, conductor: deBaja.id });            // la tarjeta de alguien de baja
  const normal = await repostaje({ gps: 100 });

  const r = await raras.juzgarPendientes({ ahoraMs: ahora });
  assert.equal(r.avisadas, 2);
  const avisos = (await consulta(`SELECT origen_id, urgente, usuario_id FROM aviso WHERE tipo = $1 ORDER BY origen_id`, [raras.T_AVISO])).rows;
  assert.deepEqual(avisos.map(a => [a.origen_id.split('|')[0], a.urgente, Number(a.usuario_id)]).sort(),
    [[lejos, false, ignacio.id], [urgente, true, ignacio.id]].sort());
  const fila = id => consulta(`SELECT rara_motivos FROM repostaje WHERE id = $1`, [id]).then(x => x.rows[0].rara_motivos);
  assert.deepEqual(await fila(lejos), ['gps_lejos']);
  assert.deepEqual(await fila(normal), [], 'juzgada y normal');
  assert.equal((await raras.juzgarPendientes({ ahoraMs: ahora })).juzgadas, 0, 'nada nuevo que juzgar');

  // Revisar: sin la llave no; con ella, cierra el aviso.
  await assert.rejects(raras.revisar(lejos, { resultado: 'justificada', nota: 'Vale' }, { usuarioId: deBaja.id, rol: 'oficina' }), e => e.status === 403);
  await assert.rejects(raras.revisar(lejos, { resultado: 'otra', nota: 'x' }, { usuarioId: ignacio.id, rol: 'oficina' }), /qué fue/);
  await assert.rejects(raras.revisar(normal, { resultado: 'justificada', nota: 'Vale' }, { usuarioId: ignacio.id, rol: 'oficina' }), e => e.status === 409);
  await raras.revisar(lejos, { resultado: 'investigar', nota: 'Llamar al conductor' }, { usuarioId: ignacio.id, rol: 'oficina' });
  const a = (await consulta(`SELECT estado FROM aviso WHERE tipo = $1 AND origen_id LIKE $2`, [raras.T_AVISO, `${lejos}|%`])).rows[0];
  assert.equal(a.estado, 'resuelto');
  const rv = (await consulta(`SELECT resultado, nota FROM repostaje_revision WHERE repostaje_id = $1`, [lejos])).rows[0];
  assert.deepEqual([rv.resultado, rv.nota], ['investigar', 'Llamar al conductor']);
}));
