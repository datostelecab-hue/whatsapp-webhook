-- ============================================================
-- 331 — LAS VISTAS DE LAS SEDES: Madrid y Barcelona, juntas para leer
-- ============================================================
-- Camilo, 16/12/2026: «Hagamos un plan para que Barcelona quede también con
-- muchos módulos como Madrid». Eligió las VISTAS COMUNES: las tablas de
-- Barcelona siguen aparte (su contrato en `sede_contrato`, db/319; sus horas en
-- `sede_bolt_state_log`, db/181; sus pedidos en `sede_bolt_order`, db/182), y lo
-- de Madrid no las ve. Por encima, estas vistas juntan las dos con una columna
-- `sede`, para que un módulo de Madrid pueda servir a Barcelona leyendo de aquí
-- y filtrando por su sede.
--
-- SOLO LEEN. No mueven ni cambian ningún dato, y ninguna pantalla de Madrid las
-- usa todavía: cada módulo pasa a leerlas cuando se monta en Barcelona, con su
-- prueba de que Madrid da lo mismo que antes.
--
--   · v_empleo          los contratos: `conductor_periodo_empleo` (Madrid) y
--                       `sede_contrato` (Barcelona). (sede, contrato_id) es
--                       único; contrato_id solo, no (son dos tablas).
--   · v_cuenta_persona  cada cuenta de BOLT, su sede (la de su empresa, `flota`;
--                       sin empresa, Madrid, como `cuentaDeLaSedeVigilada`) y
--                       su ficha: en Madrid, `conductor_externo.conductor_id`;
--                       en Barcelona, `sede_conductor_bolt`. Es el dueño de HOY,
--                       no el histórico.
--   · v_state_log       los cambios de estado de BOLT de las dos sedes.
--   · v_pedido          los pedidos de BOLT de las dos sedes.
--
-- RÁPIDAS CON LA SEDE. En v_empleo, v_state_log y v_pedido la sede de Madrid
-- es una constante: al filtrar por `sede = 'barcelona'` Postgres ni lee la
-- tabla de Madrid (y al revés con la de Barcelona, por su columna).
--
-- OJO AL CAMBIAR EL TIPO de una columna de estas tablas: con una vista encima,
-- hay que soltarla antes (scripts/comprobar-migraciones.js lo caza).
-- ============================================================

BEGIN;

CREATE OR REPLACE VIEW v_empleo AS
SELECT 'madrid'::varchar(16)        AS sede,
       e.id                         AS contrato_id,
       e.conductor_id,
       e.tipo,
       e.ett_nombre,
       e.alta,
       e.baja,
       e.causa_baja,
       e.motivo_baja,
       e.jornada_horas::numeric     AS jornada_horas,
       e.jornada_dias,
       e.fecha_antiguedad,
       e.fin_periodo_prueba
  FROM conductor_periodo_empleo e
UNION ALL
SELECT s.sede,
       s.id,
       s.conductor_id,
       s.tipo,
       s.ett_nombre,
       s.alta,
       s.baja,
       s.causa_baja,
       s.motivo_baja,
       s.jornada_horas,
       NULL::smallint,
       NULL::date,
       NULL::date
  FROM sede_contrato s;

COMMENT ON VIEW v_empleo IS
  'Los contratos de las dos sedes (db/331): conductor_periodo_empleo (Madrid) y sede_contrato (Barcelona), con su sede. Solo lee.';

CREATE OR REPLACE VIEW v_cuenta_persona AS
SELECT ce.externo_id                                        AS driver_uuid,
       COALESCE(f.sede, 'madrid')::varchar(16)              AS sede,
       CASE WHEN COALESCE(f.sede, 'madrid') = 'madrid'
            THEN ce.conductor_id ELSE scb.conductor_id END  AS conductor_id,
       ce.externo_nombre                                    AS nombre_bolt,
       ce.estado_externo,
       ce.externo_sufijo9
  FROM conductor_externo ce
  LEFT JOIN flota f ON f.company_id = ce.bolt_company_id
  LEFT JOIN sede_conductor_bolt scb ON scb.driver_uuid = ce.externo_id
 WHERE ce.sistema = 'bolt';

COMMENT ON VIEW v_cuenta_persona IS
  'Cada cuenta de BOLT con su sede (la de su empresa; sin empresa, Madrid) y su ficha de hoy: conductor_externo en Madrid, sede_conductor_bolt en Barcelona (db/331). Solo lee.';

CREATE OR REPLACE VIEW v_state_log AS
SELECT 'madrid'::varchar(16) AS sede, l.driver_uuid, l.vehiculo_uuid, l.estado, l.ocurrido_at
  FROM bolt_state_log l
UNION ALL
SELECT s.sede, s.driver_uuid, s.vehiculo_uuid, s.estado, s.ocurrido_at
  FROM sede_bolt_state_log s;

COMMENT ON VIEW v_state_log IS
  'Los cambios de estado de BOLT de las dos sedes: bolt_state_log (Madrid) y sede_bolt_state_log (db/331). Solo lee.';

CREATE OR REPLACE VIEW v_pedido AS
SELECT 'madrid'::varchar(16) AS sede, o.order_ref, o.driver_uuid, o.estado::text AS estado,
       o.creado_ts, o.finalizado_ts, o.neto, o.propina, o.peaje,
       o.metodo_pago, o.precio, o.dto_efectivo, o.tarifa_reserva,
       o.matricula_norm::varchar AS matricula_norm
  FROM bolt_order o
UNION ALL
SELECT s.sede, s.order_ref, s.driver_uuid, s.estado::text,
       s.creado_ts, s.finalizado_ts, s.neto, s.propina, s.peaje,
       s.metodo_pago, s.precio, s.dto_efectivo, s.tarifa_reserva,
       upper(regexp_replace(s.matricula, '[^A-Za-z0-9]', '', 'g'))::varchar
  FROM sede_bolt_order s;

COMMENT ON VIEW v_pedido IS
  'Los pedidos de BOLT de las dos sedes: bolt_order (Madrid) y sede_bolt_order (db/331). Solo lee.';

COMMIT;
