-- ============================================================
-- 334 — LAS J PASAN DOS APROBACIONES
-- ============================================================
-- Camilo, 18/12/2026: las J que ponen los controladores (desde la bitácora o
-- desde Control, da igual) las aprueba el jefe de control; las que pone él
-- nacen aprobadas por él; y después se reaprueban por encima: la dirección de
-- operaciones o el jefe de planificación. En el chat, ese día:
--   · las de Taller y las de RR. HH. también las aprueba el jefe de control;
--   · las de RR. HH. las reaprueba administración de personal y nómina; las
--     demás, la dirección de operaciones o el jefe de planificación;
--   · la J cuenta en la bitácora y en la nómina con la primera aprobación;
--   · diciembre entra en el flujo nuevo: lo que ya aprobó quien ahora
--     reaprueba cuenta como reaprobado, y lo demás espera la reaprobación.
--
-- Lo que decide quién hace qué está en services/aprobacionJ.js; aquí, lo que
-- guarda la base y el reparto de hoy:
--
--   1. LA REAPROBACIÓN en `justificante`: reaprobado_at y reaprobado_por. La
--      primera aprobación sigue siendo aprobado_at, la de siempre: con ella la J
--      cuenta, así que la bitácora, la nómina y el portal no cambian.
--   2. EL LIBRO DE LAS J (db/228) aprende la acción «reaprobar».
--   3. LAS FUNCIONES DE ORGANIZACIÓN. Las cinco «j_<tipo>» eran las colas del
--      tablero, que las J dejaron el 17/11 (db/261); ahora dicen quién da la
--      primera aprobación de cada tipo. Se quitan a los puestos que las tenían
--      (jefe de planificación, responsable de taller y RR. HH. laboral) y se dan
--      A MANO al jefe de control usuario 31: el puesto lo comparten dos
--      personas y la decisión es solo para él. Y dos funciones nuevas, en los
--      puestos: «j_reaprueba» (Tráfico, BOLT, Por compañero y Taller) a la
--      dirección de operaciones y al jefe de planificación, y
--      «j_reaprueba_rrhh» a administración de personal y nómina.
--   4. DICIEMBRE. Las J del 01/12/2026 en adelante, aprobadas por quien ahora
--      las reaprueba, quedan reaprobadas por él a la misma hora. Las demás
--      aprobadas esperan la reaprobación; las pendientes van a la primera.
--      Las de antes del 01/12 no se reaprueban (REAPROBAR_DESDE).
--
-- Si el usuario 31 no es hoy jefe de control y activo, el punto 3 no le da
-- nada a nadie: las J se quedan sin quien las apruebe hasta dárselo en
-- Organización.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/334', true),
       set_config('telecab.usuario_id', '7', true);

-- ── 1. La reaprobación ──────────────────────────────────────────────────────
ALTER TABLE justificante
  ADD COLUMN IF NOT EXISTS reaprobado_at  timestamptz,
  ADD COLUMN IF NOT EXISTS reaprobado_por bigint REFERENCES usuario(id) ON DELETE SET NULL;

-- Reaprobada sin estar aprobada no tiene sentido: editarla las quita juntas.
ALTER TABLE justificante DROP CONSTRAINT IF EXISTS ck_just_reaprobada_aprobada;
ALTER TABLE justificante ADD CONSTRAINT ck_just_reaprobada_aprobada
  CHECK (reaprobado_at IS NULL OR aprobado_at IS NOT NULL);

COMMENT ON COLUMN justificante.reaprobado_at IS
  'La segunda aprobación (db/334): la de encima. La J ya cuenta desde aprobado_at; esto la confirma';

-- La cola «por reaprobar».
CREATE INDEX IF NOT EXISTS idx_just_por_reaprobar ON justificante (dia_operativo)
  WHERE aprobado_at IS NOT NULL AND anulado_at IS NULL AND reaprobado_at IS NULL;

-- ── 2. El libro de las J: la acción «reaprobar» ─────────────────────────────
ALTER TABLE justificante_auditoria DROP CONSTRAINT IF EXISTS ck_jaud_accion;
ALTER TABLE justificante_auditoria ADD CONSTRAINT ck_jaud_accion
  CHECK (accion IN ('poner', 'editar', 'aprobar', 'reaprobar', 'rechazar', 'anular',
                    'cerrar', 'reabrir', 'borrar', 'cambio'));

-- El de db/228, con la reaprobación: la deduce y, sin usuario dicho, la firma
-- quien firmó la columna (reaprobado_por). Las −J no tienen esa columna.
CREATE OR REPLACE FUNCTION auditar_justificante() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  ent      text  := TG_ARGV[0];
  viejo    jsonb := CASE WHEN TG_OP <> 'INSERT' THEN to_jsonb(OLD) END;
  nuevo    jsonb := CASE WHEN TG_OP <> 'DELETE' THEN to_jsonb(NEW) END;
  fila     jsonb := COALESCE(nuevo, viejo);
  difs     jsonb;
  acc      text  := NULLIF(current_setting('telecab.accion', true), '');
  quien    int   := NULLIF(current_setting('telecab.usuario_id', true), '')::int;
  donde    text  := NULLIF(current_setting('telecab.origen', true), '');
BEGIN
  IF TG_OP = 'UPDATE' THEN
    SELECT jsonb_object_agg(k, jsonb_build_array(viejo -> k, nuevo -> k)) INTO difs
      FROM jsonb_object_keys(nuevo) k
     WHERE (viejo -> k) IS DISTINCT FROM (nuevo -> k);
    IF difs IS NULL THEN RETURN NULL; END IF;   -- nada cambió: nada que apuntar
  END IF;

  IF acc IS NULL THEN
    acc := CASE
      WHEN TG_OP = 'INSERT' THEN 'poner'
      WHEN TG_OP = 'DELETE' THEN 'borrar'
      WHEN difs ? 'anulado_at' AND (nuevo ->> 'anulado_at') IS NOT NULL THEN
        CASE WHEN (nuevo ->> 'anulado_motivo') IS NULL THEN 'anular' ELSE 'rechazar' END
      WHEN difs ? 'cerrada_at' AND (nuevo ->> 'cerrada_at') IS NOT NULL THEN 'cerrar'
      WHEN difs ? 'cerrada_at' THEN 'reabrir'
      WHEN difs ? 'aprobado_at' AND (nuevo ->> 'aprobado_at') IS NOT NULL THEN 'aprobar'
      WHEN difs ? 'reaprobado_at' AND (nuevo ->> 'reaprobado_at') IS NOT NULL THEN 'reaprobar'
      WHEN difs ? 'anulado_at' THEN 'cambio'
      ELSE 'editar' END;
  END IF;

  -- Sin usuario dicho por el código, quien firmó la columna, si la hay.
  IF quien IS NULL THEN
    quien := CASE acc
      WHEN 'poner'     THEN (fila ->> 'usuario_id')::int
      WHEN 'aprobar'   THEN (fila ->> 'aprobado_por')::int
      WHEN 'reaprobar' THEN (fila ->> 'reaprobado_por')::int
      WHEN 'rechazar'  THEN (fila ->> 'anulado_por')::int
      WHEN 'anular'    THEN (fila ->> 'anulado_por')::int
      WHEN 'cerrar'    THEN (fila ->> 'cerrada_por')::int
      ELSE NULL END;
  END IF;

  INSERT INTO justificante_auditoria (entidad, registro_id, conductor_id, dia_operativo, accion,
                                      usuario_id, origen, cambios, antes, despues)
  VALUES (ent, (fila ->> 'id')::bigint, (fila ->> 'conductor_id')::bigint, (fila ->> 'dia_operativo')::date, acc,
          quien, COALESCE(donde, 'sin decir (SQL a mano o migración)'), difs, viejo, nuevo);
  RETURN NULL;
END $$;

-- ── 3. Quién aprueba y quién reaprueba ──────────────────────────────────────
-- 3a. La primera aprobación deja de venir de los puestos que la tenían.
UPDATE puesto_funcion
   SET anulado_at = now(), anulado_por = (SELECT id FROM usuario WHERE id = 7),
       anulado_motivo = 'La primera aprobación de las J es del jefe de control (db/334, 18/12/2026)'
 WHERE anulado_at IS NULL
   AND (puesto_codigo, funcion) IN (('jefe_planificacion', 'j_trafico'), ('jefe_planificacion', 'j_bolt'),
                                    ('jefe_planificacion', 'j_companero'), ('responsable_taller', 'j_taller'),
                                    ('rrhh_laboral', 'j_rrhh'));

-- 3b. Al jefe de control usuario 31, a mano, las cinco.
INSERT INTO usuario_funcion (usuario_id, funcion, suplente, nota, creado_por)
SELECT u.id, f.funcion, FALSE, 'Primera aprobación de las J: decisión del 18/12/2026 (db/334)',
       (SELECT id FROM usuario WHERE id = 7)
  FROM usuario u
  CROSS JOIN (VALUES ('j_trafico'), ('j_bolt'), ('j_companero'), ('j_taller'), ('j_rrhh')) AS f (funcion)
 WHERE u.id = 31 AND u.puesto_codigo = 'jefe_control' AND u.estado = 'activo'
   AND NOT EXISTS (SELECT 1 FROM usuario_funcion x
                    WHERE x.usuario_id = u.id AND x.funcion = f.funcion AND x.anulado_at IS NULL);

-- 3c. La reaprobación, en los puestos.
INSERT INTO puesto_funcion (puesto_codigo, funcion, suplente, creado_por)
SELECT x.puesto, x.funcion, FALSE, (SELECT id FROM usuario WHERE id = 7)
  FROM (VALUES ('direccion_operaciones',   'j_reaprueba'),
               ('jefe_planificacion',      'j_reaprueba'),
               ('administracion_personal', 'j_reaprueba_rrhh')) AS x (puesto, funcion)
  JOIN puesto p ON p.codigo = x.puesto
 WHERE NOT EXISTS (SELECT 1 FROM puesto_funcion y
                    WHERE y.puesto_codigo = x.puesto AND y.funcion = x.funcion AND y.anulado_at IS NULL);

-- ── 4. Diciembre: lo que ya aprobó quien ahora reaprueba ───────────────────
-- Sin usuario dicho: el libro apunta la reaprobación a quien la aprobó.
SELECT set_config('telecab.usuario_id', '', true),
       set_config('telecab.accion', 'reaprobar', true);

UPDATE justificante j
   SET reaprobado_at = j.aprobado_at, reaprobado_por = j.aprobado_por
 WHERE j.dia_operativo >= DATE '2026-12-01'
   AND j.aprobado_at IS NOT NULL AND j.anulado_at IS NULL AND j.reaprobado_at IS NULL
   AND j.aprobado_por IS NOT NULL
   AND EXISTS (
     SELECT 1 FROM usuario u
      WHERE u.id = j.aprobado_por AND u.estado <> 'bloqueado'
        AND (EXISTS (SELECT 1 FROM puesto_funcion pf JOIN puesto pz ON pz.codigo = pf.puesto_codigo AND pz.activo
                      WHERE pf.puesto_codigo = u.puesto_codigo AND pf.anulado_at IS NULL
                        AND pf.funcion = CASE WHEN j.tipo = 'rrhh' THEN 'j_reaprueba_rrhh' ELSE 'j_reaprueba' END)
          OR EXISTS (SELECT 1 FROM usuario_funcion uf
                      WHERE uf.usuario_id = u.id AND uf.anulado_at IS NULL
                        AND uf.funcion = CASE WHEN j.tipo = 'rrhh' THEN 'j_reaprueba_rrhh' ELSE 'j_reaprueba' END)));

SELECT set_config('telecab.accion', '', true);

COMMIT;
