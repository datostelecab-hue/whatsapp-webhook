// ============================================================
// LAS TARJETAS DE «MIS HORAS» (01/12/2026)
// ============================================================
// Camilo: «que las tarjetas de tiempo sean de la siguiente forma:
//   · De viaje: mostrando KM, lo podríamos sacar de BOLT para que no sea la
//     consulta tan larga cruzando tiempos con Mapon.
//   · De espera (en la M-30): desplegable con KM y viajes rechazados o no
//     contestados.
//   · De espera (fuera de la M-30): lo mismo.
//   · Descanso/Desconectado: KM por fuera.
// Que cada tarjeta se pueda desplegar con los detalles».
//
// Todo es del TURNO EN CURSO (repartoTurnos.enCursoDe: el de día de 00:00 a
// 24:00, el de noche de 12:00 a 12:00), con sus mismos trozos de viaje y espera:
//   · VIAJE — de BOLT (bolt_order, db/315): cada viaje terminado cuenta sus km
//     con el cliente (ride_distance) y los de ir a recogerle
//     (road_distance_at_matching), por la parte de su hora que cae en sus trozos
//     de viaje del turno. Sin Mapon.
//   · ESPERA, DENTRO O FUERA DE LA M-30 — sus trozos de espera cruzados con los
//     ratos dentro/fuera que guarda el directo de la v2 (conductor_m30, db/315).
//     Lo que no tiene posición guardada (antes de db/315) va aparte. Los km, del
//     coche con la cuenta de la casa (rutas.kmDeCocheEnGrupos). Las ofertas
//     RECHAZADAS y SIN CONTESTAR (bolt_order) van por dónde estaba al llegar la
//     oferta; si aún no se guardaba, por dónde estaba el cliente, que le llega
//     cerca.
//   · DESCANSO / DESCONECTADO — los km del coche en su descanso, y los que hizo
//     con el coche vinculado sin estar en BOLT (ni en viaje, ni en espera, ni en
//     descanso). El coche: el que tenía vinculado en ese momento y, si no, el
//     suyo en BOLT.
'use strict';

const R = require('../../services/flotaViva/ratos');
const { dentroDeM30 } = require('../Mapa/m30');

const HOLGURA_MS = 2 * 60 * 1000;    // el pedido y el tramo de BOLT no siempre casan al segundo
const RECHAZOS = new Set(['driver_rejected', 'driver_did_not_respond']);
const kmDe = m => (m == null ? null : Math.round(m / 100) / 10);

/** El coche de un momento: el vinculado si lo tenía, si no el de BOLT. Parte los ratos por vínculo. */
function porCoche(ratos, vinculos) {
  const out = [];
  (ratos || []).forEach(r => {
    let resto = [{ ini: r.ini, fin: r.fin }];
    (vinculos || []).forEach(v => {
      R.cruzar(resto, [v]).forEach(x => out.push({ ...x, matricula: v.matricula }));
      resto = R.restar(resto, [v]);
    });
    resto.forEach(x => out.push({ ...x, matricula: r.matricula || null }));
  });
  return out.filter(x => x.fin > x.ini);
}

/**
 * LA CUENTA, pura. Devuelve las tarjetas y, en `pedirKm`, qué km hay que pedir a
 * Mapon: { matrícula: { grupo: [ratos] } }. `km` (opcional) son esos km ya
 * pedidos: { matrícula: { grupo: km } }.
 *   enCurso   repartoTurnos.enCursoDe (piezas, descansos, conectado, iniMs, finMs)
 *   m30       [{ ini, fin, dentro }] sus ratos dentro/fuera de la M-30
 *   pedidos   [{ estado, creado, aceptado, recogido, dejado, distancia_m, recogida_m, origen_lat, origen_lng }] (ms)
 *   vinculos  [{ ini, fin, matricula }] sus coches vinculados que tocan la ventana
 */
function calcular({ enCurso, m30 = [], pedidos = [], vinculos = [], ahoraMs, km = null, conDistancias = true }) {
  const tope = Math.min(enCurso.finMs, ahoraMs);
  const piezas = enCurso.piezas || [];
  const viaje = piezas.filter(p => p.situacion === 'viaje');
  const espera = piezas.filter(p => p.situacion !== 'viaje');
  const holgado = xs => R.fundir(xs.map(x => ({ ini: x.ini - HOLGURA_MS, fin: x.fin + HOLGURA_MS })));
  const seg = xs => Math.round(R.largo(xs) / 1000);

  // ── Viaje: los pedidos terminados, por la parte de su hora que cae en sus trozos de viaje ──
  const viajeH = holgado(viaje);
  let viajes = 0, mCliente = 0, mRecoger = 0, sinDistancia = 0;
  pedidos.filter(p => p.estado === 'finished' && p.dejado).forEach(p => {
    const desde = p.aceptado || p.recogido || p.creado;
    if (!(R.solape(desde, p.dejado, viajeH) > 0)) return;
    viajes++;
    const parte = (a, b) => (b > a ? R.solape(a, b, viajeH) / (b - a) : 0);
    if (p.distancia_m == null) sinDistancia++;
    else mCliente += p.distancia_m * (p.recogido ? parte(p.recogido, p.dejado) : 1);
    if (p.recogida_m != null && p.aceptado && p.recogido) mRecoger += p.recogida_m * parte(p.aceptado, p.recogido);
  });

  // ── Espera: dentro y fuera de la M-30, y lo que no tiene posición ──
  const dentro = m30.filter(x => x.dentro), fuera = m30.filter(x => !x.dentro);
  const grupos = { dentro: [], fuera: [], sinPosicion: [] };
  espera.forEach(p => {
    R.cruzar([p], dentro).forEach(x => grupos.dentro.push({ ...x, matricula: p.matricula }));
    R.cruzar([p], fuera).forEach(x => grupos.fuera.push({ ...x, matricula: p.matricula }));
    R.restar([p], m30).forEach(x => grupos.sinPosicion.push({ ...x, matricula: p.matricula }));
  });

  // ── Las ofertas que no cogió: por dónde estaba al llegar (o, si no, por el cliente) ──
  const trabajando = holgado(piezas);
  const ofertas = { dentro: { rechazados: 0, sinContestar: 0 }, fuera: { rechazados: 0, sinContestar: 0 }, sinPosicion: { rechazados: 0, sinContestar: 0 } };
  pedidos.filter(p => RECHAZOS.has(p.estado) && p.creado >= enCurso.iniMs && p.creado < tope
    && R.solape(p.creado, p.creado + 1, trabajando) > 0).forEach(p => {
    const rato = m30.find(x => x.ini <= p.creado && p.creado < x.fin);
    const d = rato ? rato.dentro : dentroDeM30(p.origen_lat, p.origen_lng);
    const g = d === true ? 'dentro' : d === false ? 'fuera' : 'sinPosicion';
    ofertas[g][p.estado === 'driver_rejected' ? 'rechazados' : 'sinContestar']++;
  });

  // ── Descanso y desconectado con el coche ──
  const vin = (vinculos || []).map(v => ({ ini: Math.max(v.ini, enCurso.iniMs), fin: Math.min(v.fin, tope), matricula: v.matricula }))
    .filter(v => v.fin > v.ini);
  const descanso = porCoche(enCurso.descansos || [], vin);
  const desconectado = [];
  vin.forEach(v => R.restar([v], enCurso.conectado || []).forEach(x => desconectado.push({ ...x, matricula: v.matricula })));

  // Qué km hay que pedir, coche a coche.
  const pedirKm = {};
  const apunta = (grupo, xs) => porCoche(xs, vin).forEach(x => {
    if (!x.matricula) return;
    pedirKm[x.matricula] = pedirKm[x.matricula] || {};
    (pedirKm[x.matricula][grupo] = pedirKm[x.matricula][grupo] || []).push({ ini: x.ini, fin: x.fin });
  });
  apunta('dentro', grupos.dentro); apunta('fuera', grupos.fuera); apunta('sinPosicion', grupos.sinPosicion);
  descanso.forEach(x => { if (x.matricula) { pedirKm[x.matricula] = pedirKm[x.matricula] || {}; (pedirKm[x.matricula].descanso = pedirKm[x.matricula].descanso || []).push({ ini: x.ini, fin: x.fin }); } });
  desconectado.forEach(x => { pedirKm[x.matricula] = pedirKm[x.matricula] || {}; (pedirKm[x.matricula].desconectado = pedirKm[x.matricula].desconectado || []).push({ ini: x.ini, fin: x.fin }); });

  // Los km ya pedidos, sumados por grupo (null si algún coche no se conoce y no hay ningún dato).
  const kmGrupo = g => {
    if (!km) return null;
    let total = 0, alguno = false;
    Object.entries(pedirKm).forEach(([mat, gs]) => {
      if (!gs[g]) return;
      const v = km[mat] && km[mat][g];
      if (v != null) { total += v; alguno = true; }
    });
    const hace = Object.values(pedirKm).some(gs => gs[g]);
    return hace ? (alguno ? Math.round(total * 10) / 10 : null) : 0;
  };

  const tarjetas = {
    viaje: { seg: seg(viaje), viajes, kmCliente: conDistancias ? kmDe(mCliente) : null,
      kmRecoger: conDistancias ? kmDe(mRecoger) : null, sinDistancia },
    esperaDentro: { seg: seg(grupos.dentro), km: kmGrupo('dentro'), ...ofertas.dentro },
    esperaFuera: { seg: seg(grupos.fuera), km: kmGrupo('fuera'), ...ofertas.fuera },
    esperaSinPosicion: { seg: seg(grupos.sinPosicion), km: kmGrupo('sinPosicion'), ...ofertas.sinPosicion },
    descanso: { seg: seg(enCurso.descansos || []), kmDescanso: kmGrupo('descanso'), kmDesconectado: kmGrupo('desconectado'),
      vinculado: vin.length > 0 },
  };
  const kd = tarjetas.descanso.kmDescanso, kx = tarjetas.descanso.kmDesconectado;
  tarjetas.descanso.kmFuera = kd == null && kx == null ? null : Math.round(((kd || 0) + (kx || 0)) * 10) / 10;
  return { tarjetas, pedirKm };
}

// ── De la base ──────────────────────────────────────────────────────────────
let con315 = null, mirado315 = 0;
async function hay315(db) {
  if (con315 === true) return true;
  if (con315 === false && Date.now() - mirado315 < 10 * 60 * 1000) return false;
  mirado315 = Date.now();
  try {
    con315 = (await db.consulta(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'bolt_order' AND column_name = 'distancia_m'`)).rowCount > 0;
  } catch (_) { con315 = false; }
  return con315;
}

/** Sus pedidos del turno (y un poco antes: un viaje que empezó antes de la ventana). */
async function pedidosDe(db, cuentas, iniMs, finMs) {
  if (!cuentas.length) return { pedidos: [], conDistancias: false };
  const con = await hay315(db);
  const ms = c => `extract(epoch FROM ${c}) * 1000`;
  const r = await db.consulta(
    `SELECT estado, ${ms('creado_ts')} AS creado, ${ms('COALESCE(dejado_ts, finalizado_ts)')} AS dejado
            ${con ? `, ${ms('aceptado_ts')} AS aceptado, ${ms('recogido_ts')} AS recogido, distancia_m, recogida_m, origen_lat, origen_lng` : ''}
       FROM bolt_order
      WHERE driver_uuid = ANY($1::text[])
        AND creado_ts >= to_timestamp($2 / 1000.0) - interval '3 hours' AND creado_ts < to_timestamp($3 / 1000.0)`,
    [cuentas.map(String), iniMs, finMs]);
  const n = v => (v == null ? null : Number(v));
  return {
    conDistancias: con,
    pedidos: r.rows.map(x => ({
      estado: x.estado, creado: n(x.creado), dejado: n(x.dejado), aceptado: n(x.aceptado), recogido: n(x.recogido),
      distancia_m: n(x.distancia_m), recogida_m: n(x.recogida_m), origen_lat: n(x.origen_lat), origen_lng: n(x.origen_lng),
    })),
  };
}

/** Sus coches vinculados (fichaje_turno) que tocan la ventana. */
async function vinculosDe(db, conductorId, iniMs, finMs) {
  if (!conductorId) return [];
  const r = await db.consulta(
    `SELECT matricula, extract(epoch FROM inicio) * 1000 AS a, extract(epoch FROM COALESCE(fin, now())) * 1000 AS b
       FROM fichaje_turno
      WHERE conductor_id = $1::bigint AND inicio < to_timestamp($3 / 1000.0)
        AND COALESCE(fin, now()) > to_timestamp($2 / 1000.0)`, [conductorId, iniMs, finMs]);
  return r.rows.map(x => ({ ini: Number(x.a), fin: Number(x.b), matricula: String(x.matricula || '').toUpperCase().replace(/[^0-9A-Z]/g, '') || null }))
    .filter(x => x.matricula);
}

// Lo mismo dos veces en el mismo rato (la página y su primer refresco, el inicio)
// no se recalcula: 20 s por persona.
const CACHE_MS = 20000;
const cache = new Map();

/**
 * Las tarjetas de una persona, con su turno en curso ya calculado (`enCurso`).
 * → { viaje, esperaDentro, esperaFuera, esperaSinPosicion, descanso } o null.
 */
async function tarjetasDe(persona, enCurso, { ahoraMs = Date.now() } = {}) {
  if (!enCurso) return null;
  const k = String(persona.id);
  const c = cache.get(k);
  if (c && c.clave === enCurso.clave && ahoraMs - c.at < CACHE_MS) return c.valor;
  const db = require('../../services/db');
  const tope = Math.min(enCurso.finMs, ahoraMs);
  const cuentas = enCurso.cuentas || [];
  const [{ pedidos, conDistancias }, m30, vinculos] = await Promise.all([
    pedidosDe(db, cuentas, enCurso.iniMs, tope),
    require('../../services/flotaViva/m30Conductor').ratosDe(cuentas, enCurso.iniMs, tope),
    vinculosDe(db, persona.id, enCurso.iniMs, tope),
  ]);
  const base = { enCurso, m30, pedidos, vinculos, ahoraMs, conDistancias };
  const { pedirKm } = calcular(base);
  // Los km de Mapon: un coche, una lectura, con todos sus grupos.
  const rutas = require('../../services/flotaViva/rutas');
  const km = {};
  await Promise.all(Object.entries(pedirKm).map(async ([mat, grupos]) => {
    const r = await rutas.kmDeCocheEnGrupos({ matricula: mat, iniMs: enCurso.iniMs, finMs: tope, grupos })
      .catch(e => { console.error('❌ [Portal] km de las tarjetas:', e.message); return { km: {} }; });
    km[mat] = r.km;
  }));
  const valor = calcular({ ...base, km }).tarjetas;
  cache.set(k, { clave: enCurso.clave, at: ahoraMs, valor });
  if (cache.size > 500) cache.delete(cache.keys().next().value);
  return valor;
}

module.exports = { calcular, tarjetasDe, porCoche };
