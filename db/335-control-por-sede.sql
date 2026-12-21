-- ============================================================
-- 335 · LAS LLAMADAS Y EL «NO SALDRÁ» LLEVAN SU SEDE (21/12/2026)
-- ============================================================
-- Barcelona tiene ya su Control «En directo», y desde él se apunta la llamada
-- a una persona y su «No saldrá», en las mismas tablas que Madrid. Esas tablas
-- identifican a la persona por su ficha, y la ficha no dice de qué Control es
-- lo apuntado: hay fichas de Madrid con cuenta de BOLT de Barcelona. Sin
-- separarlas, una llamada de Barcelona saldría en el Call Center, el Histórico
-- y las campañas de Madrid.
--
-- Se separan como las demás tablas propias de un módulo (db/320): una columna
-- `sede`, 'madrid' por defecto, que es lo de siempre.
--
--   · `llamada_seguimiento.sede`: de qué Control es la llamada. Sus respuestas
--     por alerta (`llamada_alerta`) van colgadas de su llamada: no la llevan.
--   · `control_no_sale.sede`: de qué Control es el «No saldrá».
--   · Un índice por (sede, dia_operativo) en las llamadas, que es como las lee
--     cada Control. `control_no_sale` es pequeña y ya tiene el suyo por día.
--   · El «No saldrá» vigente pasa a ser UNO por persona, jornada Y SEDE
--     (uq_no_sale_vigente_sede en lugar de uq_no_sale_vigente, de db/170). Con
--     el índice viejo, una ficha de Madrid con cuenta en Barcelona tenía uno
--     solo: lo que apuntaba un Control anulaba lo del otro.
--
-- Añadir una columna con un valor por defecto constante no reescribe la tabla.
-- El código se sube ANTES que esta migración y pregunta si la columna existe
-- (services/repo/columnas.js): hasta entonces Madrid sigue como siempre y otra
-- sede no puede apuntar.
--
-- Se puede pasar dos veces: todo va con IF NOT EXISTS.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/335', true),
       set_config('telecab.usuario_id', '7', true);

ALTER TABLE llamada_seguimiento ADD COLUMN IF NOT EXISTS sede varchar(16) NOT NULL DEFAULT 'madrid'
  REFERENCES cat_sede(codigo);
COMMENT ON COLUMN llamada_seguimiento.sede IS
  'De qué Control es la llamada (db/335). Las de antes, de Madrid. Las lecturas de cada Control filtran por ella; la historia de una persona, no.';

CREATE INDEX IF NOT EXISTS idx_llamada_seg_sede_dia ON llamada_seguimiento (sede, dia_operativo);

ALTER TABLE control_no_sale ADD COLUMN IF NOT EXISTS sede varchar(16) NOT NULL DEFAULT 'madrid'
  REFERENCES cat_sede(codigo);
COMMENT ON COLUMN control_no_sale.sede IS
  'De qué Control es el «No saldrá» (db/335). Los de antes, de Madrid.';

-- Uno vigente por persona, jornada y sede. Los de antes son todos de Madrid,
-- así que el índice nuevo los admite tal cual. Primero el nuevo y después se
-- quita el viejo: en ningún momento queda la tabla sin su índice único.
CREATE UNIQUE INDEX IF NOT EXISTS uq_no_sale_vigente_sede
  ON control_no_sale (conductor_id, dia_operativo, sede) WHERE anulado_at IS NULL;
DROP INDEX IF EXISTS uq_no_sale_vigente;

COMMIT;
