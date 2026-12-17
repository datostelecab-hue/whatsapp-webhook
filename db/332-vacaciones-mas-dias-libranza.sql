-- ============================================================
-- 332 — LOS DÍAS QUE LIBRA EN UNAS VACACIONES: DE 2 A 6
-- ============================================================
-- Camilo, 17/12/2026: «que se puedan agregar más días de libranza en las
-- vacaciones de los conductores, ya que muchos libran más de 2, y que se pueda
-- simular y aprobar».
--
-- db/233 (06/11/2026) dejó que unas vacaciones llevaran a mano los días de la
-- semana que libra en ellas, y exigía DOS, distintos. Ahora valen de 2 a 6:
-- siempre queda al menos un día de la semana que gasta vacaciones. Lo demás no
-- cambia: solo en vacaciones, de 1 (lunes) a 7 (domingo) y sin repetir.
--
-- No mueve ni cambia ningún dato: todas las que hay llevan dos días o ninguno,
-- y las dos cosas siguen valiendo. Las vacaciones de la oficina van en su tabla
-- (db/263) y siguen con dos.
--
-- La comprobación de «sin repetir» necesita una función, porque un CHECK no
-- admite subconsultas. Es IMMUTABLE: solo mira el array que le pasan.

BEGIN;

CREATE OR REPLACE FUNCTION f_dias_sin_repetir(dias SMALLINT[]) RETURNS BOOLEAN
  LANGUAGE sql IMMUTABLE STRICT AS
$$ SELECT count(DISTINCT d) = count(d) FROM unnest(dias) AS d $$;

COMMENT ON FUNCTION f_dias_sin_repetir(SMALLINT[]) IS
  'db/332: true si el array no repite ningún valor. La usa ck_estado_libra_dias (los días que libra en unas vacaciones).';

ALTER TABLE conductor_estado_hist DROP CONSTRAINT IF EXISTS ck_estado_libra_dias;
ALTER TABLE conductor_estado_hist ADD CONSTRAINT ck_estado_libra_dias CHECK (
  libra_dias IS NULL OR (
    estado = 'vacaciones'
    AND cardinality(libra_dias) BETWEEN 2 AND 6
    AND f_dias_sin_repetir(libra_dias)
    AND libra_dias <@ ARRAY[1, 2, 3, 4, 5, 6, 7]::smallint[]
  ));

COMMENT ON COLUMN conductor_estado_hist.libra_dias IS
  'Solo en vacaciones (db/233; de 2 a 6 desde db/332): los días de la semana que libra durante ese tramo (1 = lunes … 7 = domingo), distintos, elegidos a mano por quien las aprueba. Esos días no cuentan como vacaciones. NULL en las de antes: cuentan con las libranzas del planificador';

COMMIT;
