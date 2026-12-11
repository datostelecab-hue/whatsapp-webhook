// ============================================================
// EL EFECTIVO DE BOLT DE UN PEDIDO — la fórmula, en UN sitio (11/12/2026)
// ============================================================
// Lo que el conductor debe a la empresa por un pedido en efectivo, tal como lo
// cuenta Bolt Fleet en su informe «Ingresos por conductor». La usan Recaudación
// (modules/Administracion/recaudacion.repo.js: el cierre de cada quincena, «¿Cuadra?»
// y «Por fechas») y la relectura de pedidos (services/repo/relecturaPedidos.js), que
// así no pueden separarse.
//
// Comprobado el 11/12/2026 contra la plataforma, persona a persona y quincena a
// quincena (Barcelona 1/11–10/12, Madrid 1/10–10/12; Scripts de análisis/
// recaudacion-bolt-fleet). Antes era Σ (precio − descuento + reserva) de los
// terminados, por la hora del pedido, y le faltaban dos cosas:
//
//   1. EL DESCUENTO DE LOS PEDIDOS QUE CANCELÓ EL PASAJERO. Si al pasajero que iba
//      a pagar en efectivo se le cobra una tasa de cancelación (o de «no se
//      presentó») por la app, BOLT le pone a ese pedido un descuento en efectivo
//      (8,59 € en Barcelona, 5 € en Madrid) y se lo RESTA al conductor de lo que
//      debe. Con eso el descuento del informe cuadra en 66 de 66 y 124 de 124.
//   2. LA FECHA. El informe cuenta cada viaje cuando su tarifa queda FINAL, no
//      cuando se pidió. La hora de fin que guarda el ERP cae el mismo día que la
//      tarifa final en 6.680 de 6.685 viajes terminados. Los cancelados no tienen
//      hora de fin: van por la del pedido (la tasa se cobra a los pocos minutos).
//
// Lo que sigue sin cuadrar es BOLT: en algunas personas cuenta como efectivo algo
// menos que la suma de los precios (y lo mismo de más en «pagos en la app») sin
// que ningún campo de la API diga por qué. Por eso, al terminar la quincena, la
// deuda la pone el informe de Bolt Fleet (db/324, recaudacion.repo.importarInforme).
'use strict';

/** Los estados de un pedido que canceló el PASAJERO (la API v1 dice client_; la v2, rider_). */
const CANCELA_PASAJERO = ['client_cancelled', 'client_did_not_show', 'rider_cancelled', 'rider_did_not_show'];
const LISTA = CANCELA_PASAJERO.map(s => `'${s}'`).join(', ');

/**
 * SQL: el efectivo de UNA fila de pedidos (alias `a`): lo que suma o resta a la deuda.
 *   terminado en efectivo          precio − descuento + reserva
 *   cancelado por el pasajero      − descuento (la tasa que se le cobró por la app)
 *   lo demás                       0
 */
const efectivoDe = a => `(CASE
    WHEN ${a}.metodo_pago = 'cash' AND ${a}.estado = 'finished'
      THEN COALESCE(${a}.precio, 0) - COALESCE(${a}.dto_efectivo, 0) + COALESCE(${a}.tarifa_reserva, 0)
    WHEN ${a}.metodo_pago = 'cash' AND ${a}.estado IN (${LISTA})
      THEN - COALESCE(${a}.dto_efectivo, 0)
    ELSE 0 END)`;

/** SQL: si la fila cuenta para el efectivo (terminada o cancelada por el pasajero, en efectivo). */
const cuentaDe = a => `(${a}.metodo_pago = 'cash' AND (${a}.estado = 'finished' OR ${a}.estado IN (${LISTA})))`;

/** SQL: el día (Madrid) en que cuenta: el de su hora de fin si terminó; si no, el del pedido. */
const diaDe = a => `((CASE WHEN ${a}.estado = 'finished' THEN COALESCE(${a}.finalizado_ts, ${a}.creado_ts)
                          ELSE ${a}.creado_ts END) AT TIME ZONE 'Europe/Madrid')::date`;

module.exports = { CANCELA_PASAJERO, efectivoDe, cuentaDe, diaDe };
