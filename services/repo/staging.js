// ============================================================
// STAGING — aterrizar lo que dice BOLT, sin interpretarlo
// ============================================================
// La cara de escritura de la puerta unica. Coge lo que contesto un endpoint de
// BOLT y lo guarda: el crudo en ingesta_descarga (para auditar y reprocesar) y
// los eventos ya en columnas en bolt_state_log (la fuente de la jornada).
//
// AQUI NO SE DECIDE NADA. No se dice que es trabajo ni que supuesto es: eso es
// services/repo/jornada.js, que lee de bolt_state_log. Aqui solo se guarda lo
// que paso, tal como llego. Esa separacion es la que deja reprocesar el pasado
// sin volver a llamar a BOLT.

const db = require('../db');

/**
 * Registra una descarga y devuelve su id, para colgar de el los eventos.
 * El payload es lo que contesto la API, entero; se podara luego.
 */
async function registrarDescarga({ fuente, endpoint, params, payload, filas, ms, error }) {
  const r = await db.consulta(
    `INSERT INTO ingesta_descarga (fuente, endpoint, params, payload, filas, ms, error)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [fuente, endpoint,
     params ? JSON.stringify(params) : null,
     payload ? JSON.stringify(payload) : null,
     filas ?? null, ms ?? null, error || null]);
  return r.rows[0].id;
}

/**
 * Aterriza los eventos de estado de BOLT en bolt_state_log, sin duplicar.
 *
 * `logs` es lo que da getFleetStateLogs: [{ driver_uuid, vehicle_uuid, state,
 * created }] con `created` en epoch de segundos. Idempotente por (driver,
 * hora, estado): reingerir una ventana solapada no crea nada nuevo.
 *
 * Devuelve cuantos eventos NUEVOS entraron.
 */
async function guardarStateLogs(logs, descargaId = null) {
  // DE UNA VEZ, NO UNO A UNO. Esto era un INSERT por apunte: con la ventana de
  // dos horas son ~270 idas y vueltas a Frankfurt cada pasada, y casi todas
  // para no hacer nada (el apunte ya estaba). A diez minutos se aguantaba; para
  // pedirlo cada minuto -que es lo que hace que el panel este de verdad en
  // directo- no.
  //
  // Y DEDUPLICADO antes de mandarlo: la misma clave repetida dentro de un mismo
  // INSERT no es lenta, es un error -"cannot affect row a second time"-, y una
  // ventana solapada trae repetidos de sobra. El bucle de antes lo absorbia.
  const vistos = new Map();
  for (const l of logs || []) {
    const driver = l.driver_uuid || null;
    const t = Number(l.created);
    const estado = l.state || null;
    if (!driver || !t || !estado) continue;      // sin driver no hay jornada que derivar
    vistos.set(driver + '|' + t + '|' + estado,
      { driver, veh: l.vehicle_uuid || null, estado, t });
  }
  const filas = [...vistos.values()];
  if (!filas.length) return 0;

  const r = await db.consulta(
    `INSERT INTO bolt_state_log (driver_uuid, vehiculo_uuid, estado, ocurrido_at, descarga_id)
     SELECT x.driver, x.veh, x.estado, to_timestamp(x.t), $5
       FROM unnest($1::text[], $2::text[], $3::text[], $4::bigint[]) AS x(driver, veh, estado, t)
     ON CONFLICT (driver_uuid, ocurrido_at, estado) WHERE driver_uuid IS NOT NULL
     DO NOTHING
     RETURNING id`,
    [filas.map(x => x.driver), filas.map(x => x.veh), filas.map(x => x.estado),
     filas.map(x => x.t), descargaId]);
  return r.rowCount;
}

// LOS KM Y LAS HORAS DE CADA VIAJE (db/315, 01/12/2026): la distancia con el
// cliente (ride_distance), lo que había hasta recogerle (road_distance_at_matching),
// cuándo aceptó y cuándo recogió, y la parada de recogida. Mientras la migración
// no esté aplicada se guarda como antes: desplegar sin ella no rompe la ingesta.
// Se vuelve a mirar cada diez minutos hasta que esté.
let con315 = null, mirado315 = 0;
async function hay315() {
  if (con315 === true) return true;
  if (con315 === false && Date.now() - mirado315 < 10 * 60 * 1000) return false;
  mirado315 = Date.now();
  try {
    const r = await db.consulta(
      `SELECT 1 FROM information_schema.columns WHERE table_name = 'bolt_order' AND column_name = 'distancia_m'`);
    con315 = r.rowCount > 0;
  } catch (_) { con315 = false; }
  return con315;
}

/**
 * Aterriza las ordenes de BOLT en bolt_order, con maduracion.
 *
 * `ordenes` es lo que da getFleetOrders. A diferencia de los state logs, una
 * orden que vuelve mas tarde ACTUALIZA su estado y su precio (nace pendiente y
 * termina): por eso es ON CONFLICT DO UPDATE, no DO NOTHING. Los timestamps de
 * BOLT vienen en epoch de segundos.
 *
 * Devuelve cuantas ordenes se tocaron (nuevas o actualizadas).
 */
async function guardarOrders(ordenes, descargaId = null) {
  let tocadas = 0;
  const v315 = await hay315();
  for (const o of ordenes || []) {
    const driver = o.driver_uuid || null;
    const creado = Number(o.order_created_timestamp);
    if (!driver || !creado) continue;
    const p = o.order_price || {};
    // El método de pago y el precio desglosado se guardan desde el principio:
    // sin ellos no hay forma de saber qué se cobró EN EFECTIVO, que es la deuda
    // que el conductor tiene con la empresa (ver services/repo/recaudacion.js).
    // En los pedidos cancelados BOLT manda todo el precio a NULL; se deja NULL
    // y no cero, que "no cobró" y "cobró cero" no son lo mismo.
    const num = v => (v === null || v === undefined ? null : Number(v));
    // DÓNDE DEJÓ AL PASAJERO (db/156): la dirección, las coordenadas de la
    // parada de bajada —la real si BOLT la da, si no la pedida— y la matrícula.
    // Es lo que deja al mapa decir si un coche que espera fuera de la M-30 está
    // volviendo o dando vueltas.
    const paradas = Array.isArray(o.order_stops) ? o.order_stops : [];
    const bajada = paradas.filter(s => s && s.type === 'dropoff').pop() || {};
    const coord = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
    const destLat = coord(bajada.real_lat) != null ? coord(bajada.real_lat) : coord(bajada.lat);
    const destLng = coord(bajada.real_lng) != null ? coord(bajada.real_lng) : coord(bajada.lng);
    const placa = String(o.vehicle_license_plate || '').toUpperCase().replace(/[^A-Z0-9]/g, '') || null;
    const params = [o.id || o.order_id || o.order_reference || null, driver, o.order_status || null,
      creado, Number(o.order_finished_timestamp) || 0,
      Number(p.tip) || 0, Number(p.toll_fee) || 0, Number(p.net_earnings) || 0, descargaId,
      o.payment_method || null, num(p.ride_price), num(p.cash_discount), num(p.booking_fee),
      placa, Number(o.order_drop_off_timestamp) || 0,
      o.destination_address ? String(o.destination_address).slice(0, 300) : null, destLat, destLng];
    // db/315: los metros (enteros, o NULL si BOLT no los da), las dos horas y la recogida.
    let extra = { cols: '', vals: '', upd: '' };
    if (v315) {
      const subida = paradas.find(s => s && s.type === 'pickup') || {};
      const metros = v => (coord(v) == null || coord(v) < 0 ? null : Math.round(coord(v)));
      params.push(metros(o.ride_distance), metros(o.road_distance_at_matching),
        Number(o.order_accepted_timestamp) || 0, Number(o.order_pickup_timestamp) || 0,
        coord(subida.real_lat) != null ? coord(subida.real_lat) : coord(subida.lat),
        coord(subida.real_lng) != null ? coord(subida.real_lng) : coord(subida.lng));
      extra = {
        cols: ', distancia_m, recogida_m, aceptado_ts, recogido_ts, origen_lat, origen_lng',
        vals: `, $19, $20, CASE WHEN $21 > 0 THEN to_timestamp($21) END, CASE WHEN $22 > 0 THEN to_timestamp($22) END, $23, $24`,
        upd: `,
         distancia_m = COALESCE(EXCLUDED.distancia_m, bolt_order.distancia_m),
         recogida_m = COALESCE(EXCLUDED.recogida_m, bolt_order.recogida_m),
         aceptado_ts = COALESCE(EXCLUDED.aceptado_ts, bolt_order.aceptado_ts),
         recogido_ts = COALESCE(EXCLUDED.recogido_ts, bolt_order.recogido_ts),
         origen_lat = COALESCE(EXCLUDED.origen_lat, bolt_order.origen_lat),
         origen_lng = COALESCE(EXCLUDED.origen_lng, bolt_order.origen_lng)`,
      };
    }
    const r = await db.consulta(
      `INSERT INTO bolt_order
         (order_ref, driver_uuid, estado, creado_ts, finalizado_ts, propina, peaje, neto, descarga_id,
          metodo_pago, precio, dto_efectivo, tarifa_reserva,
          matricula_norm, dejado_ts, destino, destino_lat, destino_lng${extra.cols})
       VALUES ($1, $2, $3, to_timestamp($4),
               CASE WHEN $5 > 0 THEN to_timestamp($5) END,
               $6, $7, $8, $9, $10, $11, $12, $13,
               $14, CASE WHEN $15 > 0 THEN to_timestamp($15) END, $16, $17, $18${extra.vals})
       ON CONFLICT (driver_uuid, creado_ts) WHERE driver_uuid IS NOT NULL
       DO UPDATE SET
         estado = EXCLUDED.estado,
         finalizado_ts = COALESCE(EXCLUDED.finalizado_ts, bolt_order.finalizado_ts),
         propina = EXCLUDED.propina, peaje = EXCLUDED.peaje, neto = EXCLUDED.neto,
         descarga_id = EXCLUDED.descarga_id, actualizado_at = now(),
         metodo_pago = COALESCE(EXCLUDED.metodo_pago, bolt_order.metodo_pago),
         precio = COALESCE(EXCLUDED.precio, bolt_order.precio),
         dto_efectivo = COALESCE(EXCLUDED.dto_efectivo, bolt_order.dto_efectivo),
         tarifa_reserva = COALESCE(EXCLUDED.tarifa_reserva, bolt_order.tarifa_reserva),
         matricula_norm = COALESCE(EXCLUDED.matricula_norm, bolt_order.matricula_norm),
         dejado_ts = COALESCE(EXCLUDED.dejado_ts, bolt_order.dejado_ts),
         destino = COALESCE(EXCLUDED.destino, bolt_order.destino),
         destino_lat = COALESCE(EXCLUDED.destino_lat, bolt_order.destino_lat),
         destino_lng = COALESCE(EXCLUDED.destino_lng, bolt_order.destino_lng)${extra.upd}
       RETURNING id`,
      params);
    if (r.rowCount) tocadas++;
  }
  return tocadas;
}

/**
 * Aterriza los eventos de zona de Mapon (in_object) en mapon_zona_evento.
 *
 * `eventos` es lo que da la alerta ya normalizada: [{ unitId, zona, sentido,
 * iso }]. Idempotente por (unidad, instante, sentido).
 */
async function guardarZonas(eventos, descargaId = null) {
  let nuevos = 0;
  for (const e of eventos || []) {
    const unit = e.unitId != null ? String(e.unitId) : null;
    const cuando = e.iso || e.time || null;
    if (!unit || !cuando) continue;
    const r = await db.consulta(
      `INSERT INTO mapon_zona_evento (unit_id, zona, sentido, ocurrido_at, descarga_id)
       VALUES ($1, $2, $3, $4::timestamptz, $5)
       ON CONFLICT (unit_id, ocurrido_at, sentido) DO NOTHING
       RETURNING id`,
      [unit, e.zona || null, e.sentido || null, cuando, descargaId]);
    if (r.rowCount) nuevos++;
  }
  return nuevos;
}

/**
 * Los eventos de un conductor NUESTRO en un dia, listos para derivar la jornada.
 *
 * Cruza el driver_uuid de BOLT con nuestro conductor por conductor_externo, que
 * es el enlace duro por id (no por nombre). Devuelve [{ t, estado, veh }] en
 * epoch de segundos; `veh` es el vehicle_uuid de BOLT, para que la derivacion
 * pueda preguntar por la zona de ese coche (el area de TE_A1).
 *
 * Se pide un poco antes del dia para poder cerrar el primer tramo con el estado
 * en que se venia: el dia no empieza en el vacio.
 */
async function logsDeConductorDia(conductorId, dia) {
  const r = await db.consulta(
    `SELECT EXTRACT(EPOCH FROM b.ocurrido_at)::bigint AS t, b.estado, b.vehiculo_uuid AS veh
       FROM bolt_state_log b
       JOIN conductor_externo ce
         ON ce.sistema = 'bolt' AND ce.externo_id = b.driver_uuid
      WHERE ce.conductor_id = $1
        AND b.ocurrido_at >= ($2::date - INTERVAL '1 day')
        AND b.ocurrido_at <  ($2::date + INTERVAL '1 day')
      ORDER BY b.ocurrido_at`,
    [conductorId, dia]);
  return r.rows.map(x => ({ t: Number(x.t), estado: x.estado, veh: x.veh }));
}

/**
 * Si cada coche de BOLT estaba dentro de una zona de Mapon en su momento, todos
 * DE UNA VEZ. Devuelve un Map de índice → dentro. (Hubo una versión de uno en
 * uno, `enArea`, que se quitó el 01/10/2026: ya no la llamaba nadie.)
 *
 * No es una optimización prematura: la derivación de la jornada del convenio
 * pregunta esto por CADA tramo de espera, y hay ~1.700 al día. De uno en uno
 * contra una base que está en Frankfurt son veinte minutos por día derivado; en
 * una sola ida y vuelta, segundos. El cálculo no cambia: es la misma función de
 * la base, llamada una vez por fila en vez de una vez por petición.
 */
async function enAreaVarios(pares) {
  const m = new Map();
  const utiles = (pares || []).map((p, i) => ({ ...p, i })).filter(p => p.veh);
  if (!utiles.length) return m;
  const r = await db.consulta(
    `SELECT x.i::int AS i, f_en_area(x.veh, to_timestamp(x.t)) AS dentro
       FROM unnest($1::text[], $2::bigint[]) WITH ORDINALITY AS x(veh, t, i)`,
    [utiles.map(p => p.veh), utiles.map(p => p.t)]);
  // `WITH ORDINALITY` numera desde 1 en el orden del array, no en el de `pares`:
  // se traduce de vuelta al índice original para no depender de ese detalle.
  r.rows.forEach(f => m.set(utiles[f.i - 1].i, !!f.dentro));
  return m;
}

/** Los conductores con eventos en un dia. Para saber a quien derivar. */
async function conductoresConLogs(dia) {
  const r = await db.consulta(
    `SELECT DISTINCT ce.conductor_id
       FROM bolt_state_log b
       JOIN conductor_externo ce
         ON ce.sistema = 'bolt' AND ce.externo_id = b.driver_uuid
      WHERE b.ocurrido_at >= $1::date AND b.ocurrido_at < ($1::date + INTERVAL '1 day')`,
    [dia]);
  return r.rows.map(x => x.conductor_id);
}

module.exports = {
  registrarDescarga, guardarStateLogs, guardarOrders, guardarZonas,
  logsDeConductorDia, conductoresConLogs, enAreaVarios,
};
