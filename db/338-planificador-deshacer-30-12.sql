-- ============================================================
-- 338 · DESHACER EL CAMBIO DEL PLANIFICADOR DEL 30/12/2026 A LAS 17:38
-- ============================================================
-- El 30/12/2026 a las 17:38 se escribió en el planificador con SQL directo a la
-- base, fuera del ERP. Se pidió deshacerlo entero. Es de datos: no cambia tablas.
--
-- ── QUÉ DEJA, DESDE EL 31/12/2026 ──────────────────────────────────────────
--   · Cuadrante 1: sus dos bloques de la víspera. El de miércoles y jueves iba
--     en el 6287LBG, que ese día salió del servicio; lo lleva el 1204MJY, que lo
--     había heredado con «Intercambiar» a las 19:17. El de lunes y martes vuelve
--     al 8026LTT.
--   · 2350LHP, 2264KZW, 0870MMZ y 5886LBZ: como estaban antes de las 17:38.
--   · Barcelona, C6: vuelve la casilla vacía del correturnos de día, quitada
--     desde la pantalla a las 14:47.
-- El 30/12 no se toca: ese día ya se trabajó.
--
-- ── LO QUE SE PISA A PROPÓSITO ─────────────────────────────────────────────
-- Lo que se escribió en la pantalla entre las 22:28 y las 22:37 encima de aquel
-- cambio: el fijo de día y el descanso del 1204MJY. El resto de lo hecho ese día
-- en la pantalla se queda.
--
-- ── SI ALGO HA CAMBIADO, NO HACE NADA ──────────────────────────────────────
-- Compara cada fila con la foto de esa noche. Con una sola distinta, falla y no
-- escribe nada: habría que mirarlo otra vez. También falla después del 31/12,
-- porque ya estaría reescribiendo días trabajados.
--
-- Se puede pasar dos veces, y en una base sin esas filas no hace nada. Todo queda
-- en el libro de auditoría, con su antes y su después.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/338', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'Deshacer el cambio por SQL del 30/12/2026 a las 17:38', true);

DO $$
DECLARE
  -- Lo que se dio de alta en aquel cambio comparte su hora exacta.
  c_alta CONSTANT timestamptz := timestamptz '2026-12-30 17:38:53.098445 Europe/Madrid';
  v_mal  text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM asignacion WHERE creado_at = c_alta) THEN
    RAISE NOTICE 'db/338: no hay nada que deshacer';
    RETURN;
  END IF;

  IF (now() AT TIME ZONE 'Europe/Madrid')::date > date '2026-12-31' THEN
    RAISE EXCEPTION 'db/338 era para aplicarla antes del 01/01/2027: ya cambiaría días trabajados. No se ha tocado nada.';
  END IF;

  -- Nadie escribe en el planificador mientras se compara y se deshace.
  LOCK TABLE asignacion, asignacion_dia, vehiculo_descanso, vehiculo_descanso_dia IN SHARE ROW EXCLUSIVE MODE;

  -- ── La foto: cada fila, como se vio esa noche ─────────────────────────────
  WITH foto (id, plaza_id, conductor_id, desde, hasta, dias) AS (VALUES
    -- las altas de aquel cambio
    (3652, 415, 525, date '2026-12-31', NULL::date,        ''),
    (3653, 416, 602, date '2026-12-31', NULL,              ''),
    (3654, 417, 568, date '2026-12-31', date '2027-01-03', '3,4'),
    (3655, 418, 527, date '2026-12-31', NULL,              '3,4'),
    (3659, 232, 527, date '2027-01-08', NULL,              '1,2'),
    (3660,  99,  37, date '2026-12-31', NULL,              '3,4'),
    -- las que cortó o movió
    (3579, 415, 137, date '2026-12-28', date '2026-12-30', ''),
    (3581, 417, 568, date '2026-12-28', date '2026-12-30', '1,2'),
    (3582, 418, 527, date '2026-12-28', date '2026-12-30', '1,2'),
    (3564, 229,  37, date '2026-12-28', date '2026-12-30', ''),
    (3618, 231,  37, date '2026-12-30', date '2026-12-30', '3,4'),
    (3616, 230, 141, date '2027-01-06', NULL,              ''),
    (3624, 225,  37, date '2027-01-04', NULL,              '1,2'),
    (3623, 339, 535, date '2027-01-02', date '2027-01-03', '6,7'),
    (3625, 339, 535, date '2027-01-09', date '2027-01-10', '6,7'),
    (3626, 339, 535, date '2027-01-16', date '2027-01-17', '6,7'),
    -- el 1204MJY, que heredó el bloque ya cortado
    (3666, 163, 137, date '2026-12-30', NULL,              ''),
    (3662, 164, 602, date '2026-12-30', date '2026-12-30', ''),
    (3663, 165, 568, date '2026-12-30', date '2026-12-30', '3,4'),
    (3664, 166, 527, date '2026-12-30', date '2026-12-30', '3,4')
  )
  SELECT string_agg(f.id::text, ', ' ORDER BY f.id) INTO v_mal
    FROM foto f
    LEFT JOIN asignacion a ON a.id = f.id
   WHERE a.id IS NULL OR a.retirada_at IS NOT NULL
      OR (a.plaza_id, a.conductor_id, a.desde) IS DISTINCT FROM (f.plaza_id::bigint, f.conductor_id::bigint, f.desde)
      OR a.hasta IS DISTINCT FROM f.hasta
      OR COALESCE((SELECT string_agg(d.dia_semana::text, ',' ORDER BY d.dia_semana)
                     FROM asignacion_dia d WHERE d.asignacion_id = a.id), '') <> f.dias;
  IF v_mal IS NOT NULL THEN
    RAISE EXCEPTION 'El planificador ha cambiado desde que se preparó db/338 (asignaciones %). No se ha tocado nada: hay que mirarlo otra vez.', v_mal;
  END IF;

  WITH foto (id, vehiculo_id, desde, hasta, dias) AS (VALUES
    (731, 70, date '2026-12-31', NULL::date,        '3,4'),
    (721, 70, date '2026-12-28', date '2026-12-30', '1,2'),
    (732, 39, date '2026-12-31', NULL,              '1,2'),
    (690, 39, date '2026-12-28', date '2026-12-30', '3,4'),
    (737, 28, date '2026-12-31', NULL,              '1,2'),
    (734, 28, date '2026-12-30', date '2026-12-30', '3,4')
  )
  SELECT string_agg(f.id::text, ', ' ORDER BY f.id) INTO v_mal
    FROM foto f
    LEFT JOIN vehiculo_descanso v ON v.id = f.id
   WHERE v.id IS NULL
      OR (v.vehiculo_id, v.desde) IS DISTINCT FROM (f.vehiculo_id::bigint, f.desde)
      OR v.hasta IS DISTINCT FROM f.hasta
      OR COALESCE((SELECT string_agg(d.dia_semana::text, ',' ORDER BY d.dia_semana)
                     FROM vehiculo_descanso_dia d WHERE d.descanso_id = v.id), '') <> f.dias;
  IF v_mal IS NOT NULL THEN
    RAISE EXCEPTION 'El planificador ha cambiado desde que se preparó db/338 (descansos %). No se ha tocado nada: hay que mirarlo otra vez.', v_mal;
  END IF;

  IF (SELECT count(*) FROM vehiculo WHERE id IN (28, 70) AND cuadrante_id = 3) <> 2 THEN
    RAISE EXCEPTION 'El 1204MJY o el 8026LTT ya no están en su cuadrante. No se ha tocado nada: hay que mirarlo otra vez.';
  END IF;

  -- ── Fuera lo que se añadió ────────────────────────────────────────────────
  DELETE FROM asignacion WHERE id IN (3652, 3653, 3654, 3655, 3659, 3660);
  DELETE FROM vehiculo_descanso WHERE id IN (731, 732, 737);

  -- ── 2350LHP: cada uno a su plaza y con sus fechas ─────────────────────────
  -- Un fijo no lleva días escritos: los que ganaron al pasar a correturnos, fuera.
  DELETE FROM asignacion_dia WHERE asignacion_id IN (3623, 3624, 3625, 3626);
  UPDATE asignacion SET hasta = date '2026-12-31' WHERE id = 3564;
  UPDATE asignacion SET hasta = NULL WHERE id = 3618;
  UPDATE asignacion SET plaza_id = 229 WHERE id IN (3623, 3625, 3626);
  UPDATE asignacion SET plaza_id = 229, hasta = date '2027-01-05' WHERE id = 3624;
  UPDATE vehiculo_descanso SET hasta = NULL WHERE id = 690;

  -- ── Cuadrante 1, bloque de lunes y martes: 8026LTT ────────────────────────
  UPDATE asignacion SET hasta = date '2026-12-30' WHERE id = 3666;
  UPDATE asignacion SET hasta = NULL WHERE id IN (3579, 3581, 3582);
  UPDATE asignacion SET plaza_id = 416 WHERE id = 3616;
  UPDATE vehiculo_descanso SET hasta = NULL WHERE id = 721;

  -- ── Cuadrante 1, bloque de miércoles y jueves: 1204MJY ────────────────────
  INSERT INTO asignacion (plaza_id, conductor_id, desde, usuario_id)
  VALUES (163, 525, date '2026-12-31', 7);
  UPDATE asignacion SET hasta = NULL WHERE id IN (3662, 3663, 3664);
  UPDATE vehiculo_descanso SET hasta = NULL WHERE id = 734;

  -- ── Barcelona: la casilla vacía ───────────────────────────────────────────
  UPDATE sede_cuadrante_ct SET hasta = NULL, cerrado_por = NULL, cerrado_at = NULL
   WHERE id = 13 AND driver_uuid IS NULL AND hasta = date '2026-12-29';
END $$;

COMMIT;
