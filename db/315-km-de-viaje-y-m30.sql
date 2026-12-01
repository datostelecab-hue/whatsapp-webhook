-- ============================================================
-- 315 · LOS KM DE CADA VIAJE (BOLT) Y SI SE ESPERA DENTRO O FUERA DE LA M-30
-- (01/12/2026)
-- ============================================================
-- Camilo: «que las tarjetas de tiempo sean de la siguiente forma: de viaje
-- mostrando KM, lo podríamos sacar de BOLT para que no sea la consulta tan larga
-- cruzando tiempos con Mapon; de espera (en la M-30) y de espera (fuera de la
-- M-30), un desplegable con KM y viajes rechazados o no contestados;
-- descanso/desconectado, KM por fuera». Son las tarjetas de «Mis horas» del
-- portal de conductores.
--
-- ── 1. Lo que ya manda BOLT en cada pedido y no se guardaba ────────────────────
-- La API v1 (getFleetOrders) trae en cada pedido:
--   · ride_distance            los metros CON el cliente (de recogerle a dejarle)
--   · road_distance_at_matching los metros que tenía hasta recogerle al aceptar
--   · order_accepted_timestamp y order_pickup_timestamp
--   · la parada de recogida, con sus coordenadas
-- Comprobado con el 30/11: la suma de ride_distance (18.925 km) es lo que BOLT
-- da como «km en viaje» en su resumen de la v2 (18.766 km, el 0,8 %), y lo de
-- ir a recoger (5.117 km) es justo lo que nuestro «viaje» llevaba de más contra
-- BOLT (nuestro viaje va desde que acepta). La ingesta los guarda desde aquí; lo
-- de las últimas 48 h se rellena solo en la siguiente pasada completa de pedidos
-- (cada hora), así que no hace falta copiar nada del crudo.
--
-- ── 2. Dentro o fuera de la M-30, cada rato ──────────────────────────────────
-- Hasta hoy no se guardaba ninguna posición con su hora (fv_posicion es solo la
-- última de cada coche). Camilo: guardarla desde ya. El directo de la API v2
-- (getOnlineDrivers, cada 5 s) trae la posición de cada conductor conectado;
-- con el polígono de la M-30 (modules/Mapa/m30.js) se sabe si está dentro.
-- En vez de un punto por minuto (~78.000 filas al día) se guarda cada RATO
-- seguido dentro o fuera: una fila cuando entra o sale, o cuando se desconecta.
-- Es lo que hace falta para partir la espera, y ocupa mil veces menos.

BEGIN;

ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS distancia_m  INTEGER;
ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS recogida_m   INTEGER;
ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS aceptado_ts  TIMESTAMPTZ;
ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS recogido_ts  TIMESTAMPTZ;
ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS origen_lat   DOUBLE PRECISION;
ALTER TABLE bolt_order ADD COLUMN IF NOT EXISTS origen_lng   DOUBLE PRECISION;

COMMENT ON COLUMN bolt_order.distancia_m IS
  'ride_distance de BOLT: los metros con el cliente (de recogerle a dejarle). Su suma es el «km en viaje» de BOLT (db/315).';
COMMENT ON COLUMN bolt_order.recogida_m IS
  'road_distance_at_matching de BOLT: los metros hasta el cliente al aceptar el viaje (db/315).';
COMMENT ON COLUMN bolt_order.aceptado_ts IS 'order_accepted_timestamp (db/315).';
COMMENT ON COLUMN bolt_order.recogido_ts IS 'order_pickup_timestamp: cuando recogió al cliente (db/315).';
COMMENT ON COLUMN bolt_order.origen_lat IS
  'La parada de recogida (la real si BOLT la da). En una oferta rechazada o sin contestar dice por dónde andaba el conductor (db/315).';

CREATE TABLE IF NOT EXISTS conductor_m30 (
  id              BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  -- La cuenta de BOLT (el uuid del conductor en BOLT), como en fv_tramo.
  conductor_uuid  VARCHAR(64) NOT NULL,
  dentro          BOOLEAN     NOT NULL,
  desde           TIMESTAMPTZ NOT NULL,
  -- NULL mientras sigue así. Al salir (o entrar) se cierra y empieza otro.
  hasta           TIMESTAMPTZ,
  -- La última vez que BOLT le vio así. Si deja de verle (se desconecta), el rato
  -- se cierra ahí y no se estira hasta que vuelva.
  visto_at        TIMESTAMPTZ NOT NULL,
  CONSTRAINT ck_cm30_rango CHECK (hasta IS NULL OR hasta >= desde)
);
-- Un solo rato abierto por cuenta: lo garantiza la base, también si en un
-- despliegue conviven un momento dos instancias.
CREATE UNIQUE INDEX IF NOT EXISTS uq_cm30_abierto ON conductor_m30 (conductor_uuid) WHERE hasta IS NULL;
CREATE INDEX IF NOT EXISTS idx_cm30_conductor ON conductor_m30 (conductor_uuid, desde);

COMMENT ON TABLE conductor_m30 IS
  'Cada rato seguido de un conductor conectado a BOLT dentro o fuera de la M-30, con la posición del directo de la API v2 (db/315). Parte la espera de «Mis horas» del portal.';

COMMIT;
