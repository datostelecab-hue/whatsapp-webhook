-- ============================================================
-- 336 · UN COMUNICADO CON VÍDEO, FIJO EN EL INICIO UNOS DÍAS (28/12/2026)
-- ============================================================
-- Camilo: «déjales ese vídeo como comunicado, que no sean solamente cosas de
-- lectura sino el vídeo, que se quede ahí 5 días seguidos para todos; si
-- alguien entra nuevo, que se le quede 5 días también».
--
-- El vídeo no necesita tabla: es un adjunto más del comunicado (db/249 y
-- db/310). Lo que falta es cuánto se queda en el inicio del portal y para quién.
--
--   · `comunicado.dias_fijo`: cuántos días se queda fijo arriba en el inicio,
--     lo haya confirmado o no. NULL, como siempre: sale hasta que lo lee.
--   · `comunicado.a_nuevos`: le sale también a quien entra DESPUÉS de mandarlo.
--   · `comunicado_destinatario.mostrado_at`: la primera vez que lo tuvo en su
--     inicio. Los días se cuentan por persona, desde ahí: así son los mismos
--     para quien entra hoy, para quien entra la semana que viene y para el nuevo.
--   · `comunicado_destinatario.nuevo_at`: cuándo se le sumó por entrar después.
--     A esos no les sale correo: lo ven en su portal.
--   · `comunicado_destinatario.video_at`: la primera vez que puso el vídeo.
--
-- El código se sube ANTES que esta migración y pregunta si las columnas existen
-- (services/repo/columnas.js): hasta entonces, los comunicados van como siempre
-- y uno fijo no se puede guardar.
--
-- Se puede pasar dos veces: todo va con IF NOT EXISTS.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/336', true),
       set_config('telecab.usuario_id', '7', true);

ALTER TABLE comunicado ADD COLUMN IF NOT EXISTS dias_fijo SMALLINT
  CONSTRAINT ck_comunicado_dias_fijo CHECK (dias_fijo BETWEEN 1 AND 60);
COMMENT ON COLUMN comunicado.dias_fijo IS
  'Días que se queda fijo en el inicio del portal, lo confirme o no, contados por persona desde que lo ve por primera vez (db/336). NULL: hasta que lo lee';

ALTER TABLE comunicado ADD COLUMN IF NOT EXISTS a_nuevos BOOLEAN NOT NULL DEFAULT false;
COMMENT ON COLUMN comunicado.a_nuevos IS
  'Le sale también a quien entra en la empresa después de mandarlo (db/336)';

ALTER TABLE comunicado_destinatario ADD COLUMN IF NOT EXISTS mostrado_at TIMESTAMPTZ;
COMMENT ON COLUMN comunicado_destinatario.mostrado_at IS
  'La primera vez que lo tuvo en el inicio de su portal: desde ahí se cuentan los días de uno fijo (db/336)';

ALTER TABLE comunicado_destinatario ADD COLUMN IF NOT EXISTS nuevo_at TIMESTAMPTZ;
COMMENT ON COLUMN comunicado_destinatario.nuevo_at IS
  'Cuándo se le sumó por entrar después de mandarlo (comunicado.a_nuevos, db/336). NULL: estaba al mandarlo';

ALTER TABLE comunicado_destinatario ADD COLUMN IF NOT EXISTS video_at TIMESTAMPTZ;
COMMENT ON COLUMN comunicado_destinatario.video_at IS
  'La primera vez que puso el vídeo del comunicado en su portal (db/336)';

COMMIT;
