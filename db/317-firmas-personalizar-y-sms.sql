-- ============================================================
-- 317 — FIRMAS: LA CARTA DE HORAS SE PERSONALIZA Y PUEDE SALIR POR SMS CERTIFICADO
-- ============================================================
-- Camilo, 01/12/2026, con el caso de un conductor suspendido de empleo y
-- sueldo unos días y sin plaza otros: su carta de horas solo pedía 8 h por los
-- días que el cuadrante le dio. «Que se pueda personalizar la carta: si fue
-- suspendido, cuántos días quiero cobrarle, o cuántas horas de X día». Lo que
-- se cambia va en `detalle` (JSONB, db/294): no hace falta columna.
--
-- Y: «que me deje escoger si lo apruebo para la gente [la firma por YouTrust,
-- que la manda el agente] o enviarlo directamente por Mensatek con el adjunto
-- por PDF». Al aprobar, se elige el CANAL:
--   · youtrust  lo de siempre: queda aprobado y lo manda el agente.
--   · sms       sale ya, como SMS certificado de Mensatek (db/306) con el PDF:
--               el que se subió o, la carta de horas, el que hace el ERP. El
--               envío de SMS queda enlazado (`sms_envio_id`) y, cuando Mensatek
--               lo certifica, el de firma queda «notificado».
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/317', true),
       set_config('telecab.usuario_id', '7', true);

ALTER TABLE firma_envio ADD COLUMN IF NOT EXISTS canal VARCHAR(10) NOT NULL DEFAULT 'youtrust';
ALTER TABLE firma_envio ADD COLUMN IF NOT EXISTS sms_envio_id BIGINT REFERENCES sms_envio(id);

ALTER TABLE firma_envio DROP CONSTRAINT IF EXISTS ck_firma_canal;
ALTER TABLE firma_envio ADD CONSTRAINT ck_firma_canal CHECK (canal IN ('youtrust', 'sms'));

ALTER TABLE firma_envio DROP CONSTRAINT IF EXISTS ck_firma_estado;
ALTER TABLE firma_envio ADD CONSTRAINT ck_firma_estado
  CHECK (estado IN ('borrador', 'aprobado', 'enviado', 'firmado', 'notificado', 'rechazado', 'caducado', 'descartado', 'error'));

-- El SMS que sale de Firmas lleva su origen.
ALTER TABLE sms_envio DROP CONSTRAINT IF EXISTS ck_sms_envio_origen;
ALTER TABLE sms_envio ADD CONSTRAINT ck_sms_envio_origen
  CHECK (origen IN ('manual', 'sancion', 'finiquito', 'comunicado', 'firma'));

COMMENT ON COLUMN firma_envio.canal IS
  'Por dónde sale (db/317): youtrust (firma; la manda el agente) o sms (SMS certificado de Mensatek con el PDF, sale al aprobar).';
COMMENT ON COLUMN firma_envio.sms_envio_id IS
  'El SMS certificado con el que salió, si fue por SMS (db/317).';

COMMIT;
