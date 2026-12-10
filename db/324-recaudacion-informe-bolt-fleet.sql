-- ============================================================
-- 324 — RECAUDACIÓN: LA QUINCENA SE CIERRA CON EL INFORME DE BOLT FLEET
-- ============================================================
-- El efectivo que calcula el ERP con los viajes de la API (Σ ride_price −
-- cash_discount + booking_fee de los pedidos en efectivo terminados) NO es el
-- «Efectivo recaudado» de Bolt Fleet, que es lo que BOLT le descuenta a la
-- empresa en cada pago. Comprobado el 10/12/2026 con el informe «Ingresos por
-- conductor» del 1 al 10/12 de las dos empresas, conductor a conductor:
--
--   · Barcelona: cuadran 6 de 20; el ERP pedía 44,50 € de más en total. Bolt
--     Fleet da a veces menos bruto en efectivo que la suma de los precios, y a
--     algunos les resta 8,59 € más de descuento.
--   · Madrid: cuadran 7 de 22; en total casi igual, pero de −31,12 a +10,71 €
--     por persona.
--
-- La API v2 tampoco lo da: no tiene «efectivo recaudado», y el efectivo de
-- getDriverActivitySummary es nuestra fórmula MÁS las tasas de cancelación
-- cobradas en efectivo (32 de 33 conductores), aún más lejos de Bolt Fleet.
--
-- Camilo eligió la opción 1: cuando una quincena termina, se sube en Recaudación
-- el CSV «Ingresos por conductor» de Bolt Fleet de esa quincena y la deuda de
-- cada persona pasa a ser su «Efectivo recaudado», al céntimo. Mientras no se
-- sube, el ERP sigue con su cálculo como estimación. Ver
-- modules/Administracion/recaudacion.repo.js (importarInforme).
--
--   1. Los cierres aceptan un origen nuevo, 'informe': la cifra la puso el
--      informe de Bolt Fleet. El recálculo desde BOLT no toca esas quincenas.
--   2. `recaudacion_informe`: cada informe subido, de las dos sedes. Una fila
--      por subida (si se vuelve a subir, la nueva manda y la vieja queda como
--      rastro). `detalle` guarda `filas` —por cuenta de BOLT, lo que dijo el
--      informe: bruto en efectivo, descuento y efectivo recaudado— y `cambios`
--      —por persona, lo que había antes y lo que quedó—. Sin correos ni
--      teléfonos: del CSV solo se guarda eso.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/324', true),
       set_config('telecab.usuario_id', '7', true);

-- 1. El origen 'informe', en Madrid y en Barcelona (sede_recaudacion_cierre es
--    un LIKE de la de Madrid y su CHECK se llama igual).
ALTER TABLE recaudacion_cierre DROP CONSTRAINT IF EXISTS recaudacion_cierre_origen_check;
ALTER TABLE recaudacion_cierre ADD CONSTRAINT recaudacion_cierre_origen_check
  CHECK (origen IN ('bolt', 'manual', 'importado', 'informe'));

ALTER TABLE sede_recaudacion_cierre DROP CONSTRAINT IF EXISTS recaudacion_cierre_origen_check;
ALTER TABLE sede_recaudacion_cierre ADD CONSTRAINT recaudacion_cierre_origen_check
  CHECK (origen IN ('bolt', 'manual', 'importado', 'informe'));

-- 2. Los informes subidos.
CREATE TABLE IF NOT EXISTS recaudacion_informe (
  id          BIGSERIAL     PRIMARY KEY,
  sede        VARCHAR(16)   NOT NULL CHECK (sede ~ '^[a-z]+$'),
  anio        SMALLINT      NOT NULL CHECK (anio BETWEEN 2020 AND 2100),
  mes         SMALLINT      NOT NULL CHECK (mes BETWEEN 1 AND 12),
  quincena    SMALLINT      NOT NULL CHECK (quincena IN (1, 2)),
  fichero     VARCHAR(255),
  personas    INTEGER       NOT NULL CHECK (personas >= 0),
  total       NUMERIC(12,2) NOT NULL,
  total_erp   NUMERIC(12,2) NOT NULL,
  detalle     JSONB         NOT NULL DEFAULT '{}'::jsonb,
  usuario_id  INTEGER       REFERENCES usuario(id) ON DELETE SET NULL,
  hecho_at    TIMESTAMPTZ   NOT NULL DEFAULT now()
);

-- La que manda de cada quincena es la última subida.
CREATE INDEX IF NOT EXISTS idx_recaud_informe_q
  ON recaudacion_informe (sede, anio, mes, quincena, hecho_at DESC);

COMMIT;
