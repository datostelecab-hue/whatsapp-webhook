// ============================================================
// LA RELECTURA DE LOS PEDIDOS DE LAS QUINCENAS VIVAS (10/12/2026)
// ============================================================
// Camilo vio que un conductor de Barcelona debía 250,30 € según el ERP y
// 246,33 € según Bolt Fleet. Los 13 viajes en efectivo eran los mismos; la
// diferencia es que la ingesta relee cada pedido solo durante 48 horas
// (`orders_bolt`, `pedidos_otras_sedes`) y BOLT puede corregir el precio de un
// viaje DESPUÉS: Bolt Fleet registra los ingresos «cuando la tarifa es final», y
// «las revisiones de precios, los ajustes o las propinas pueden cambiar». Lo
// corregido más tarde se quedaba con la cifra vieja, y la deuda con él.
//
// LO QUE HACE AHORA:
//
//   · Cada pasada de la ingesta relee en BOLT UN día de las quincenas vivas (la
//     de hoy y la anterior, las mismas que la recaudación recalcula cada media
//     hora): el que lleve más tiempo sin releerse, y cada día como mucho una vez
//     cada 20 horas. Los dos últimos días ya los relee cada hora la ventana de
//     48 h. Un día de Madrid son unas 25.000 órdenes (25 páginas, ~1 minuto):
//     de uno en uno no se para el latido.
//   · Solo escribe lo que CAMBIÓ de dinero (estado, precio, descuento en
//     efectivo, tarifa de reserva, propina, peaje, neto, forma de pago): releer
//     un día que no cambió no toca ni una fila. Lo que no estaba, lo guarda por
//     la puerta de siempre.
//   · «Recalcular desde BOLT» (Recaudación) lanza además la relectura de TODOS
//     los días vivos de su sede, en segundo plano, y al acabar pone la deuda al
//     día; la pasada de la ingesta espera mientras tanto.
//
// La recaudación no cambia: suma lo que haya en `bolt_order` / `sede_bolt_order`
// cada media hora (recalcularReciente). Con esto, lo que suma es la tarifa final.
'use strict';

const db = require('../db');

/** Dónde se guarda cada sede y por qué puerta entra lo que no estaba. */
const DESTINOS = {
  madrid: {
    // `estado` es TEXT en Madrid (db/60: «driver_cancelled_after_accept» no cabía) y VARCHAR(24) en Barcelona.
    tabla: 'bolt_order', filtro: '', estadoMax: null,
    flotas: () => require('../bolt').CONFIG_BOLT.flotas,
    guardar: async (_f, pedidos) => require('./staging').guardarOrders(pedidos),
  },
  barcelona: {
    tabla: 'sede_bolt_order', filtro: `AND o.sede = 'barcelona'`, estadoMax: 24,
    flotas: () => (require('../bolt').CONFIG_BOLT.flotasOtrasSedes || []).filter(f => f.sede === 'barcelona'),
    guardar: async (f, pedidos) => require('./otrasSedes').guardarPedidos(f.sede, f.id, pedidos),
  },
};

const DIA_MS = 86400000;
/** Cada día, como mucho una vez cada tanto (horas). */
const CADA_H = Number(process.env.RELECTURA_PEDIDOS_CADA_H) || 20;
/** Los días más nuevos que esto ya los relee la ventana de 48 h de cada hora. */
const DIAS_RECIENTES = 2;

const hoyMadrid = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(d);
const mas = (dia, n) => new Date(Date.parse(dia + 'T12:00:00Z') + n * DIA_MS).toISOString().slice(0, 10);
/** Las 00:00 de un día de Madrid, en segundos. */
async function inicioDe(dia) {
  const r = await db.consulta(`SELECT extract(epoch FROM ($1::date)::timestamp AT TIME ZONE 'Europe/Madrid')::bigint AS t`, [dia]);
  return Number(r.rows[0].t);
}

const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/**
 * Lo de dinero de un pedido de BOLT, como lo guarda la tabla de su sede. Puro.
 * `estadoMax`: el largo de su columna `estado`, como lo corta su puerta de
 * siempre (Barcelona, 24; Madrid, sin cortar). Cortarlo donde no se corta daría
 * por cambiado un pedido que no cambió, y lo dejaría cortado.
 */
function dineroDe(o, { estadoMax = null } = {}) {
  const driver = o && o.driver_uuid ? String(o.driver_uuid) : null;
  const creado = Number(o && o.order_created_timestamp);
  if (!driver || !creado) return null;
  const p = o.order_price || {};
  return {
    driver, creado,
    estado: o.order_status ? (estadoMax ? String(o.order_status).slice(0, estadoMax) : String(o.order_status)) : null,
    fin: Number(o.order_finished_timestamp) || 0,
    neto: Number(p.net_earnings) || 0, propina: Number(p.tip) || 0, peaje: Number(p.toll_fee) || 0,
    pago: o.payment_method ? String(o.payment_method).slice(0, 16) : null,
    precio: num(p.ride_price), dto: num(p.cash_discount), reserva: num(p.booking_fee),
  };
}

/**
 * PONE AL DÍA el dinero de unos pedidos ya leídos de BOLT, en la tabla de su
 * sede: solo las filas en las que algo cambió, y guarda por la puerta de
 * siempre los que no estaban. → { traidos, cambiados, nuevos, efectivo: { pedidos, antes, ahora } }
 *   `efectivo` es lo que cambió del dinero en mano (pedidos en efectivo
 *   terminados), antes y después: es lo que mueve la deuda de Recaudación.
 */
async function ponerAlDia(sede, flota, pedidos) {
  const d = DESTINOS[sede];
  if (!d) throw new Error(`Sede desconocida: «${sede}»`);
  const porClave = new Map();
  for (const o of pedidos || []) { const x = dineroDe(o, d); if (x) porClave.set(`${x.driver}|${x.creado}`, { x, o }); }
  const filas = [...porClave.values()].map(v => v.x);
  const salida = { traidos: filas.length, cambiados: 0, nuevos: 0, efectivo: { pedidos: 0, antes: 0, ahora: 0 } };
  if (!filas.length) return salida;
  const col = k => filas.map(x => x[k]);
  const desde = Math.min(...col('creado')), hasta = Math.max(...col('creado'));
  // EFECTIVO de una fila: (precio − descuento + reserva) si es en efectivo y terminado.
  const EF = a => `CASE WHEN ${a}.metodo_pago = 'cash' AND ${a}.estado = 'finished'
                        THEN COALESCE(${a}.precio, 0) - COALESCE(${a}.dto_efectivo, 0) + COALESCE(${a}.tarifa_reserva, 0) ELSE 0 END`;
  const r = await db.consulta(
    `WITH x AS (
       SELECT * FROM unnest($1::text[], $2::bigint[], $3::text[], $4::bigint[], $5::numeric[], $6::numeric[], $7::numeric[],
                            $8::text[], $9::numeric[], $10::numeric[], $11::numeric[])
              AS t(driver, creado, estado, fin, neto, propina, peaje, pago, precio, dto, reserva)
     ),
     antes AS (
       SELECT o.id, ${EF('o')} AS ef FROM ${d.tabla} o
         JOIN x ON o.driver_uuid = x.driver AND o.creado_ts = to_timestamp(x.creado)
        WHERE o.creado_ts >= to_timestamp($12) AND o.creado_ts <= to_timestamp($13) ${d.filtro}
     ),
     cambiados AS (
       UPDATE ${d.tabla} o SET
         estado = COALESCE(x.estado, o.estado),
         finalizado_ts = COALESCE(CASE WHEN x.fin > 0 THEN to_timestamp(x.fin) END, o.finalizado_ts),
         neto = round(x.neto, 2), propina = round(x.propina, 2), peaje = round(x.peaje, 2),
         metodo_pago = COALESCE(NULLIF(x.pago, ''), o.metodo_pago),
         precio = COALESCE(round(x.precio, 2), o.precio),
         dto_efectivo = COALESCE(round(x.dto, 2), o.dto_efectivo),
         tarifa_reserva = COALESCE(round(x.reserva, 2), o.tarifa_reserva),
         actualizado_at = now()
         FROM x
        WHERE o.driver_uuid = x.driver AND o.creado_ts = to_timestamp(x.creado)
          AND o.creado_ts >= to_timestamp($12) AND o.creado_ts <= to_timestamp($13) ${d.filtro}
          AND (o.estado IS DISTINCT FROM COALESCE(x.estado, o.estado)
               OR o.neto IS DISTINCT FROM round(x.neto, 2) OR o.propina IS DISTINCT FROM round(x.propina, 2)
               OR o.peaje IS DISTINCT FROM round(x.peaje, 2)
               OR o.metodo_pago IS DISTINCT FROM COALESCE(NULLIF(x.pago, ''), o.metodo_pago)
               OR o.precio IS DISTINCT FROM COALESCE(round(x.precio, 2), o.precio)
               OR o.dto_efectivo IS DISTINCT FROM COALESCE(round(x.dto, 2), o.dto_efectivo)
               OR o.tarifa_reserva IS DISTINCT FROM COALESCE(round(x.reserva, 2), o.tarifa_reserva))
       RETURNING o.id, ${EF('o')} AS ef
     )
     SELECT (SELECT count(*) FROM cambiados)::int AS cambiados,
            (SELECT count(*) FROM cambiados c JOIN antes a ON a.id = c.id WHERE c.ef <> a.ef)::int AS ef_pedidos,
            (SELECT COALESCE(sum(a.ef), 0) FROM cambiados c JOIN antes a ON a.id = c.id WHERE c.ef <> a.ef)::float AS ef_antes,
            (SELECT COALESCE(sum(c.ef), 0) FROM cambiados c JOIN antes a ON a.id = c.id WHERE c.ef <> a.ef)::float AS ef_ahora,
            (SELECT count(*) FROM x)::int - (SELECT count(*) FROM antes)::int AS faltan`,
    [col('driver'), col('creado'), col('estado'), col('fin'), col('neto'), col('propina'), col('peaje'),
      col('pago'), col('precio'), col('dto'), col('reserva'), desde, hasta]);
  const z = r.rows[0];
  salida.cambiados = z.cambiados;
  salida.efectivo = { pedidos: z.ef_pedidos, antes: Math.round(z.ef_antes * 100) / 100, ahora: Math.round(z.ef_ahora * 100) / 100 };
  // Lo que no estaba (la ingesta estuvo parada más de 48 h): por la puerta de siempre.
  if (z.faltan > 0) {
    const hay = new Set((await db.consulta(
      `SELECT o.driver_uuid || '|' || extract(epoch FROM o.creado_ts)::bigint AS k FROM ${d.tabla} o
        WHERE o.creado_ts >= to_timestamp($1) AND o.creado_ts <= to_timestamp($2) AND o.driver_uuid = ANY($3::text[]) ${d.filtro}`,
      [desde, hasta, [...new Set(col('driver'))]])).rows.map(x => x.k));
    const faltan = [...porClave.entries()].filter(([k]) => !hay.has(k)).map(([, v]) => v.o);
    if (faltan.length) salida.nuevos = Number(await d.guardar(flota, faltan)) || 0;
  }
  return salida;
}

/** Un día entero de una sede, de BOLT a la base. → { dia, sede, traidos, cambiados, nuevos, efectivo } */
async function releerDia(sede, dia) {
  const { fetchAllPaginated } = require('../bolt');
  const d = DESTINOS[sede];
  const start = await inicioDe(dia), end = await inicioDe(mas(dia, 1));
  const total = { dia, sede, traidos: 0, cambiados: 0, nuevos: 0, efectivo: { pedidos: 0, antes: 0, ahora: 0 } };
  for (const f of d.flotas()) {
    const pedidos = await fetchAllPaginated('/fleetIntegration/v1/getFleetOrders',
      { company_ids: [f.id], company_id: f.id, time_range_filter_type: 'created', start_ts: start, end_ts: end },
      'orders', 1000, `relectura ${sede} ${dia}`);
    const r = await ponerAlDia(sede, f, pedidos);
    total.traidos += r.traidos; total.cambiados += r.cambiados; total.nuevos += r.nuevos;
    total.efectivo.pedidos += r.efectivo.pedidos;
    total.efectivo.antes = Math.round((total.efectivo.antes + r.efectivo.antes) * 100) / 100;
    total.efectivo.ahora = Math.round((total.efectivo.ahora + r.efectivo.ahora) * 100) / 100;
  }
  return total;
}

/** Los días de las quincenas vivas (la de hoy y la anterior), del primero a hoy. Puro con `vivas` y `hoy`. */
function diasVivos(vivas, rango, hoy) {
  if (!vivas.length) return [];
  const out = [];
  for (let d = rango(vivas[0]).desde; d <= hoy; d = mas(d, 1)) out.push(d);
  return out;
}

const TAREA = 'relectura_pedidos_bolt';
let enMarcha = null;   // { sede, hechos, total } mientras «Recalcular desde BOLT» relee

/** Cuándo se releyó por última vez cada (sede, día), de lo que apunta la ingesta. */
async function ultimas() {
  const r = await db.consulta(
    `SELECT e.detalle->>'sede' AS sede, e.detalle->>'dia' AS dia, max(e.empezada_at) AS at
       FROM ingesta_ejecucion e
      WHERE e.tarea = $1 AND e.ok AND e.detalle ? 'dia' AND e.empezada_at > now() - interval '40 days'
      GROUP BY 1, 2`, [TAREA]);
  return new Map(r.rows.map(x => [`${x.sede}|${x.dia}`, new Date(x.at).getTime()]));
}

/**
 * LA PASADA DE LA INGESTA: un día, el que lleve más tiempo sin releerse, de la
 * sede que toque (Madrid primero en el empate). Nada si todos se releyeron hace
 * menos de CADA_H horas o si «Recalcular desde BOLT» está releyendo.
 */
async function pasada({ ahora = new Date() } = {}) {
  if (enMarcha) return { registros: 0, detalle: { espera: `relectura de ${enMarcha.sede} en marcha` } };
  const rec = require('../../modules/Administracion/recaudacion.repo');
  const hoy = hoyMadrid(ahora);
  const tope = mas(hoy, -DIAS_RECIENTES);
  const dias = diasVivos(rec.quincenasVivas(), rec.rangoQuincena, hoy).filter(d => d <= tope);
  const vistas = await ultimas();
  const limite = +ahora - CADA_H * 3600000;
  const candidatos = [];
  for (const sede of Object.keys(DESTINOS)) {
    if (!DESTINOS[sede].flotas().length) continue;
    for (const dia of dias) {
      const at = vistas.get(`${sede}|${dia}`) || 0;
      if (at < limite) candidatos.push({ sede, dia, at });
    }
  }
  if (!candidatos.length) return { registros: 0, detalle: { nada: true, dias: dias.length } };
  candidatos.sort((a, b) => a.at - b.at || (a.sede === 'madrid' ? -1 : 1) || a.dia.localeCompare(b.dia));
  const r = await releerDia(candidatos[0].sede, candidatos[0].dia);
  if (r.efectivo.pedidos) {
    console.log(`💶 [Relectura BOLT] ${r.sede} ${r.dia}: ${r.efectivo.pedidos} viaje(s) en efectivo cambiaron, ` +
      `${r.efectivo.antes.toFixed(2)} € → ${r.efectivo.ahora.toFixed(2)} €`);
  }
  return { registros: r.cambiados + r.nuevos, detalle: { ...r, pendientes: candidatos.length - 1 } };
}

/**
 * «RECALCULAR DESDE BOLT»: relee en BOLT TODOS los días vivos de una sede, en
 * segundo plano y de uno en uno, y al acabar pone la deuda al día
 * (recalcularReciente de esa sede). Cada día queda apuntado en la ingesta como
 * una pasada más, así la del latido no lo repite. Uno cada vez.
 *   → { enMarcha: true, dias, desde } o { yaEnMarcha }
 */
function releerYa(sede, { alAcabar = null } = {}) {
  if (!DESTINOS[sede] || !DESTINOS[sede].flotas().length) return { sinFlota: true };
  if (enMarcha) return { yaEnMarcha: true, sede: enMarcha.sede, hechos: enMarcha.hechos, total: enMarcha.total };
  const rec = require('../../modules/Administracion/recaudacion.repo');
  const dias = diasVivos(rec.quincenasVivas(), rec.rangoQuincena, hoyMadrid());
  if (!dias.length) return { sinDias: true };
  enMarcha = { sede, hechos: 0, total: dias.length, efectivo: { pedidos: 0, antes: 0, ahora: 0 } };
  (async () => {
    for (const dia of dias) {
      const t0 = Date.now();
      try {
        const r = await releerDia(sede, dia);
        enMarcha.efectivo.pedidos += r.efectivo.pedidos;
        enMarcha.efectivo.antes = Math.round((enMarcha.efectivo.antes + r.efectivo.antes) * 100) / 100;
        enMarcha.efectivo.ahora = Math.round((enMarcha.efectivo.ahora + r.efectivo.ahora) * 100) / 100;
        await db.consulta(
          `INSERT INTO ingesta_ejecucion (fuente, tarea, ok, duracion_ms, registros, detalle) VALUES ('bolt', $1, TRUE, $2, $3, $4)`,
          [TAREA, Date.now() - t0, r.cambiados + r.nuevos, JSON.stringify({ ...r, aMano: true })]);
      } catch (e) {
        console.error(`❌ [Relectura BOLT] ${sede} ${dia}:`, e.message);
      }
      enMarcha.hechos++;
    }
    const ef = enMarcha.efectivo;
    console.log(`💶 [Relectura BOLT] ${sede}: ${dias.length} día(s) releídos; ${ef.pedidos} viaje(s) en efectivo cambiaron ` +
      `(${ef.antes.toFixed(2)} € → ${ef.ahora.toFixed(2)} €)`);
    if (alAcabar) await alAcabar();
  })().catch(e => console.error(`❌ [Relectura BOLT] ${sede}:`, e.message))
    .finally(() => { enMarcha = null; });
  return { enMarcha: true, dias: dias.length, desde: dias[0] };
}

const estado = () => (enMarcha ? { sede: enMarcha.sede, hechos: enMarcha.hechos, total: enMarcha.total } : null);

module.exports = { pasada, releerYa, releerDia, ponerAlDia, estado, TAREA, _dineroDe: dineroDe, _diasVivos: diasVivos };
