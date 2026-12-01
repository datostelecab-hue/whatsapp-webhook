-- ============================================================
-- 316 · LAS CARGAS RARAS DE COMBUSTIBLE (ítem 13 de la hoja de ruta, 01/12/2026)
-- ============================================================
-- Ignacio: «Revisar solo las cargas raras, no todas. El ERP cruza cada carga
-- con el turno y el servicio del coche a esa hora. Las que no coinciden (coche
-- en servicio en otro lugar, fuera de turno, conductor dado de baja) le llegan
-- a Ignacio como aviso. Una carga con el PIN de un conductor dado de baja
-- genera aviso urgente».
--
-- Decidido por Camilo (01/12/2026), con los datos de noviembre delante:
--   · Solo MADRID, Petroprix y Ballenoil (Madrid reposta casi todo en
--     Petroprix: 2.235 cargas contra 21 de Ballenoil). Barcelona fuera.
--   · Es RARA, y avisa a Ignacio una a una y al momento:
--       - conductor DADO DE BAJA ese día (la persona de la tarjeta sin contrato
--         ese día): URGENTE;
--       - coche LEJOS de la gasolinera: el GPS a 1.600 m o más;
--       - FALTAN LITROS: falta el 65 % o más de lo pagado en el depósito;
--       - FUERA DE TURNO: a esa hora (±2 h) nadie estaba planificado con ese
--         coche ni esa persona en el cuadrante, y nadie trabajaba con el coche
--         en BOLT ni lo tenía en el bot.
--     Los umbrales van en Parámetros. «La tarjeta es de otra persona que la de
--     BOLT» se queda en la pantalla, sin aviso.
--   · Ignacio la REVISA: justificada, a investigar o para descontar, con nota.
--
-- El juicio lo hace la pasada de cada 10 minutos (combustible.raras.js) y se
-- guarda en el repostaje (`rara_*`); la revisión, aparte y con su libro.

BEGIN;

SELECT set_config('telecab.origen', 'migración db/316', true),
       set_config('telecab.usuario_id', '7', true);

ALTER TABLE repostaje ADD COLUMN IF NOT EXISTS rara_motivos    TEXT[];
ALTER TABLE repostaje ADD COLUMN IF NOT EXISTS rara_urgente    BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE repostaje ADD COLUMN IF NOT EXISTS rara_detalle    JSONB;
ALTER TABLE repostaje ADD COLUMN IF NOT EXISTS rara_juzgada_at TIMESTAMPTZ;
ALTER TABLE repostaje ADD COLUMN IF NOT EXISTS rara_avisada_at TIMESTAMPTZ;

COMMENT ON COLUMN repostaje.rara_motivos IS
  'Por qué es una carga rara (db/316): de_baja, gps_lejos, faltan_litros, fuera_turno. NULL: aún sin juzgar; vacío: normal.';
COMMENT ON COLUMN repostaje.rara_detalle IS
  'Lo que se miró para juzgarla (db/316): los umbrales, el turno, el contrato, a quién se avisó.';

CREATE INDEX IF NOT EXISTS ix_repostaje_raras ON repostaje (repostaje_at DESC)
  WHERE rara_motivos IS NOT NULL AND cardinality(rara_motivos) > 0;

CREATE TABLE IF NOT EXISTS repostaje_revision (
  repostaje_id  BIGINT      PRIMARY KEY REFERENCES repostaje(id) ON DELETE CASCADE,
  resultado     VARCHAR(12) NOT NULL CHECK (resultado IN ('justificada', 'investigar', 'descontar')),
  nota          TEXT        NOT NULL,
  revisado_por  INTEGER     REFERENCES usuario(id) ON DELETE SET NULL,
  revisado_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
COMMENT ON TABLE repostaje_revision IS
  'La revisión de una carga rara de combustible (db/316): qué fue (justificada, a investigar o para descontar), por qué y quién.';
SELECT auditoria_vigilar('repostaje_revision', 'repostaje_id');

-- La llave de revisar: Ignacio (también recibe los avisos, la función
-- avisos_combustible de db/248 y db/255).
INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod)
SELECT u.id, c.clave, NULL
  FROM usuario u
  JOIN (VALUES (1, 'Ignacio', '/combustible'), (1, 'Ignacio', '/combustible/revisar')) AS c (id, nombre, clave)
    ON c.id = u.id AND c.nombre = u.nombre
 WHERE NOT EXISTS (SELECT 1 FROM usuario_permiso p WHERE p.usuario_id = u.id AND p.clave = c.clave);

COMMIT;
