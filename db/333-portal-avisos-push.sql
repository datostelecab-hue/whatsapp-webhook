-- ============================================================
-- 333 · LOS AVISOS DEL PORTAL DE CONDUCTORES (Web Push)
-- ============================================================
-- 18/12/2026. Camilo: los turnos dejan de ir solo por WhatsApp y llegan también
-- como notificación al móvil desde el portal (conductorestelecab.es). Por ahora
-- por las dos vías; quien entra en la empresa desde el 18/12/2026, SOLO por el
-- portal (modules/Portal/canal.service.js).
--
--   · portal_push_suscripcion — los navegadores en que cada conductor activó los
--     avisos. Como push_suscripcion (db/250, la de la oficina), pero cuelga del
--     conductor y de su sesión del PORTAL (portal_sesion), no de un usuario del
--     ERP: solo se le avisa mientras esa sesión siga abierta («Salir» la cierra).
--
--   · aviso_turnos.resultado admite 'sin-portal': a quien solo recibe por el
--     portal y no tiene los avisos activados no le llega nada, y se apunta (como
--     'sin-telefono') para que Tráfico sepa a quién llamar.
--
-- Solo añade: una tabla nueva y un CHECK más ancho. Nada que mover.

BEGIN;

CREATE TABLE IF NOT EXISTS portal_push_suscripcion (
  id            BIGINT        GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conductor_id  BIGINT        NOT NULL REFERENCES conductor(id) ON DELETE CASCADE,
  -- La dirección del servicio de avisos del navegador (Google, Mozilla, Apple,
  -- Microsoft) y sus dos claves; las da PushSubscription.toJSON().
  endpoint      VARCHAR(1000) NOT NULL,
  p256dh        VARCHAR(200)  NOT NULL,
  auth          VARCHAR(100)  NOT NULL,
  -- La sesión del portal de la última vez que la pantalla la confirmó.
  sesion_id     BIGINT        REFERENCES portal_sesion(id) ON DELETE SET NULL,
  dispositivo   VARCHAR(120),
  creado_at     TIMESTAMPTZ   NOT NULL DEFAULT now(),
  visto_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  enviado_at    TIMESTAMPTZ,
  fallos        SMALLINT      NOT NULL DEFAULT 0,
  baja_at       TIMESTAMPTZ,
  baja_motivo   VARCHAR(60),
  CONSTRAINT ux_ppush_endpoint UNIQUE (endpoint)
);

CREATE INDEX IF NOT EXISTS ix_ppush_conductor ON portal_push_suscripcion (conductor_id) WHERE baja_at IS NULL;

COMMENT ON TABLE portal_push_suscripcion IS
  'Los navegadores en que cada conductor activó los avisos del portal (db/333). Solo se avisa mientras su sesión del portal (sesion_id) siga abierta. Ver services/notificacionesPush.js.';
COMMENT ON COLUMN portal_push_suscripcion.sesion_id IS
  'La sesión del portal (portal_sesion) de la última vez que la pantalla la confirmó. Cerrada o caducada, no se avisa a este navegador hasta que vuelva a entrar.';

ALTER TABLE aviso_turnos DROP CONSTRAINT IF EXISTS aviso_turnos_resultado_check;
ALTER TABLE aviso_turnos ADD CONSTRAINT aviso_turnos_resultado_check
  CHECK (resultado IN ('ok', 'error', 'sin-telefono', 'sin-portal'));

COMMIT;
