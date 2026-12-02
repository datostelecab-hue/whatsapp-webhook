-- ============================================================
-- 319 · LA PLANTILLA DE BARCELONA: FICHAS Y CONTRATOS (02/12/2026)
-- ============================================================
-- Camilo: «Vamos a crear el módulo de selección para Barcelona. Que sea igual
-- al de Madrid, allá también hay ETT, la cual es Ggroup (…) El resto están
-- dados de alta como propia en Barcelona. Los que no están planificados están
-- despedidos. Entonces, esos son los de baja empresa.»
--
-- Hasta hoy en Barcelona no había fichas: una persona era su cuenta de BOLT (el
-- planificador y los reportes van por driver_uuid). Esta migración les da
-- ficha, con el contrato APARTE del de Madrid (Camilo eligió «Contrato aparte»):
--
--   · `conductor.sede`: de qué sede es la ficha; 'madrid' todas las de siempre.
--     Madrid lista y busca solo las suyas: las de Barcelona no salen en su
--     Plantilla, ni en Selección, ni en la gestoría.
--   · `sede_contrato`: el contrato en Barcelona (propia o ETT, alta, baja y su
--     causa, con las causas de Madrid, db/297). NO va en
--     conductor_periodo_empleo: todo lo que cuenta «los de alta» en Madrid
--     (nóminas, gestoría, portal, vacaciones, el bot) lee esa tabla, y así sigue
--     siendo solo Madrid. `conductor.empleo_vigente` sigue siendo de Madrid.
--   · `sede_conductor_bolt`: qué cuenta de BOLT de Barcelona es de qué ficha.
--     Aparte de conductor_externo.conductor_id a propósito: lo que Madrid hace
--     con las cuentas enlazadas (horas, bitácora, alertas, velocidad, multas)
--     no debe ver las de Barcelona.
--
-- LA BASE LO GARANTIZA: una ficha de Barcelona no puede tener un contrato de
-- Madrid; nadie tiene dos contratos de Barcelona que se pisen, ni uno de Madrid
-- y otro de Barcelona en fechas que se pisen; y una ficha con contratos de
-- Madrid no pasa a ser de Barcelona.
--
-- LAS FICHAS QUE SE CREAN, una por cuenta de BOLT de Barcelona:
--   · PLANIFICADA (un fijo en sede_asignacion o una casilla de CT en
--     sede_cuadrante_ct, vigente hoy o que empieza más adelante): DE ALTA,
--     plantilla propia, desde su primer día en BOLT o en el planificador (lo
--     que sea antes).
--   · SIN PLANIFICAR: DE BAJA, causa «otra» («sin plaza al pasar a fichas»,
--     Camilo), con baja el último día que se la vio en BOLT o en el
--     planificador. Sin rastro en ninguno (los datos de Barcelona empiezan el
--     30/09/2026): alta y baja el 30/09/2026.
--   · Esas fechas salen de BOLT y del planificador, no de un contrato:
--     `fechas_de_bolt` lo marca, y la pantalla lo dice hasta que se corrijan
--     (con el Excel de altas de RRHH o a mano).
--   · El nombre es el de BOLT, y el teléfono de la cuenta va a la ficha
--     (conductor_telefono, origen 'bolt').
--   · Si el teléfono de la cuenta YA ES DE UNA FICHA (gente que pasó de Madrid
--     a Barcelona: hay cuatro), no se crea otra: la cuenta se enlaza a la suya
--     y el contrato de Barcelona empieza el día después de su baja en Madrid.
--     Si de esa cuenta no hay rastro en Barcelona, solo se enlaza: no se
--     inventa un contrato.
--
-- Quién va por Gi Group, quién no llegó a entrar, las altas nuevas y los datos
-- personales (DNI, NSS, dirección, IBAN, fechas reales) NO van aquí: el
-- repositorio es público. Los sube RRHH con «Importar Excel» en la Plantilla
-- de Barcelona.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/319', true),
       set_config('telecab.usuario_id', '7', true);

-- ── 1 · La sede de la ficha ─────────────────────────────────────────────────
ALTER TABLE conductor ADD COLUMN IF NOT EXISTS sede varchar(16) NOT NULL DEFAULT 'madrid'
  REFERENCES cat_sede(codigo);
CREATE INDEX IF NOT EXISTS ix_conductor_sede ON conductor (sede) WHERE sede <> 'madrid';

COMMENT ON COLUMN conductor.sede IS
  'De qué sede es la ficha (db/319). Madrid solo lista y busca las suyas. Una ficha de Madrid puede tener además contratos de Barcelona (gente que pasó de una a otra); una de Barcelona no puede tener contratos de Madrid.';

-- ── 2 · El contrato en Barcelona ────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sede_contrato (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  sede            varchar(16)  NOT NULL REFERENCES cat_sede(codigo),
  -- Una ficha con contratos no se borra (sin ON DELETE).
  conductor_id    bigint       NOT NULL REFERENCES conductor(id),
  tipo            varchar(10)  NOT NULL DEFAULT 'propia',
  ett_nombre      varchar(120),
  alta            date         NOT NULL,
  baja            date,                      -- último día de contrato; NULL = sigue
  causa_baja      varchar(24),
  motivo_baja     varchar(255),
  jornada_horas   numeric(4,1),
  -- Las fechas salen de BOLT y del planificador (la carga de db/319), no de un
  -- contrato: hay que confirmarlas.
  fechas_de_bolt  boolean      NOT NULL DEFAULT false,
  origen          varchar(12)  NOT NULL DEFAULT 'manual',
  creado_por      integer      REFERENCES usuario(id) ON DELETE SET NULL,
  creado_at       timestamptz  NOT NULL DEFAULT now(),
  actualizado_por integer      REFERENCES usuario(id) ON DELETE SET NULL,
  actualizado_at  timestamptz,
  CONSTRAINT ck_sede_contrato_sede   CHECK (sede <> 'madrid'),
  CONSTRAINT ck_sede_contrato_tipo   CHECK (tipo IN ('propia', 'ett')),
  CONSTRAINT ck_sede_contrato_ett    CHECK (tipo = 'propia' OR btrim(COALESCE(ett_nombre, '')) <> ''),
  CONSTRAINT ck_sede_contrato_rango  CHECK (baja IS NULL OR baja >= alta),
  CONSTRAINT ck_sede_contrato_causa  CHECK (causa_baja IS NULL OR causa_baja IN
    ('voluntaria', 'prueba', 'no_incorpora', 'despido_disciplinario', 'despido_objetivo', 'fin_contrato', 'otra')),
  CONSTRAINT ck_sede_contrato_baja_con_causa CHECK (baja IS NULL OR causa_baja IS NOT NULL),
  CONSTRAINT ck_sede_contrato_origen CHECK (origen IN ('migracion', 'manual', 'excel', 'seleccion')),
  CONSTRAINT ck_sede_contrato_jornada CHECK (jornada_horas IS NULL OR (jornada_horas > 0 AND jornada_horas <= 40)),
  -- Dos contratos de la misma persona no se pisan.
  CONSTRAINT ex_sede_contrato_solape EXCLUDE USING gist (
    conductor_id WITH =, daterange(alta, baja, '[]') WITH &&)
);
CREATE INDEX IF NOT EXISTS ix_sede_contrato_sede ON sede_contrato (sede, baja);

COMMENT ON TABLE sede_contrato IS
  'El contrato de una persona en OTRA sede (Barcelona), aparte de conductor_periodo_empleo para que Madrid no lo cuente (db/319). De alta hoy: alta <= hoy y (baja IS NULL o baja >= hoy).';
COMMENT ON COLUMN sede_contrato.fechas_de_bolt IS
  'Alta y baja sacadas de BOLT y del planificador al crear las fichas (db/319), no de un contrato: por confirmar.';

SELECT auditoria_vigilar('sede_contrato');

-- ── 3 · La cuenta de BOLT de Barcelona de cada ficha ────────────────────────
CREATE TABLE IF NOT EXISTS sede_conductor_bolt (
  driver_uuid   varchar(64)  PRIMARY KEY,
  sede          varchar(16)  NOT NULL REFERENCES cat_sede(codigo),
  conductor_id  bigint       NOT NULL REFERENCES conductor(id),
  origen        varchar(12)  NOT NULL DEFAULT 'manual',
  creado_por    integer      REFERENCES usuario(id) ON DELETE SET NULL,
  creado_at     timestamptz  NOT NULL DEFAULT now(),
  CONSTRAINT ck_sede_cbolt_sede   CHECK (sede <> 'madrid'),
  CONSTRAINT ck_sede_cbolt_origen CHECK (origen IN ('migracion', 'manual', 'excel'))
);
CREATE INDEX IF NOT EXISTS ix_sede_cbolt_conductor ON sede_conductor_bolt (conductor_id);

COMMENT ON TABLE sede_conductor_bolt IS
  'Qué cuenta de BOLT de otra sede (Barcelona) es de qué ficha (db/319). Aparte de conductor_externo.conductor_id para que lo que Madrid hace con las cuentas enlazadas no vea las de Barcelona.';

SELECT auditoria_vigilar('sede_conductor_bolt', 'driver_uuid');

-- ── 4 · Lo que la base no deja ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_contratos_de_sede() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_sede varchar(16);
BEGIN
  IF TG_TABLE_NAME = 'conductor_periodo_empleo' THEN
    SELECT sede INTO v_sede FROM conductor WHERE id = NEW.conductor_id;
    IF v_sede IS DISTINCT FROM 'madrid' THEN
      RAISE EXCEPTION 'Esa ficha es de la plantilla de %: su contrato se lleva allí, no en Madrid', initcap(v_sede)
        USING ERRCODE = 'check_violation';
    END IF;
    IF EXISTS (SELECT 1 FROM sede_contrato s
                WHERE s.conductor_id = NEW.conductor_id
                  AND daterange(s.alta, s.baja, '[]') && daterange(NEW.alta, NEW.baja, '[]')) THEN
      RAISE EXCEPTION 'Esa persona tiene un contrato en Barcelona en esas fechas: no puede estar de alta en las dos sedes a la vez'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'sede_contrato' THEN
    IF EXISTS (SELECT 1 FROM conductor_periodo_empleo p
                WHERE p.conductor_id = NEW.conductor_id
                  AND daterange(p.alta, p.baja, '[]') && daterange(NEW.alta, NEW.baja, '[]')) THEN
      RAISE EXCEPTION 'Esa persona tiene un contrato en Madrid en esas fechas: no puede estar de alta en las dos sedes a la vez'
        USING ERRCODE = 'check_violation';
    END IF;
  ELSIF TG_TABLE_NAME = 'conductor' THEN
    IF NEW.sede <> 'madrid' AND NEW.sede IS DISTINCT FROM OLD.sede
       AND EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = NEW.id) THEN
      RAISE EXCEPTION 'Esa ficha tiene contratos en Madrid: no pasa a ser de %. El contrato de allí se le pone sin cambiarle la sede', initcap(NEW.sede)
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tg_periodo_solo_madrid ON conductor_periodo_empleo;
CREATE TRIGGER tg_periodo_solo_madrid
  BEFORE INSERT OR UPDATE OF conductor_id, alta, baja ON conductor_periodo_empleo
  FOR EACH ROW EXECUTE FUNCTION fn_contratos_de_sede();

DROP TRIGGER IF EXISTS tg_sede_contrato_sin_madrid ON sede_contrato;
CREATE TRIGGER tg_sede_contrato_sin_madrid
  BEFORE INSERT OR UPDATE OF conductor_id, alta, baja ON sede_contrato
  FOR EACH ROW EXECUTE FUNCTION fn_contratos_de_sede();

DROP TRIGGER IF EXISTS tg_conductor_sede ON conductor;
CREATE TRIGGER tg_conductor_sede
  BEFORE UPDATE OF sede ON conductor
  FOR EACH ROW EXECUTE FUNCTION fn_contratos_de_sede();

-- ── 5 · Las fichas de Barcelona, desde sus cuentas de BOLT ──────────────────
DO $$
DECLARE
  r        record;
  v_id     bigint;
  v_alta   date;
  v_baja   date;
  v_madrid date;
  v_hoy    date := (now() AT TIME ZONE 'Europe/Madrid')::date;
  v_usu    integer := NULLIF(current_setting('telecab.usuario_id', true), '')::integer;
  -- Los datos de Barcelona (sede_bolt_state_log) empiezan el 30/09/2026.
  c_suelo  CONSTANT date := DATE '2026-09-30';
  c_motivo CONSTANT text := 'Barcelona: sin plaza en el planificador al pasar a fichas (db/319)';
  n_fichas int := 0; n_alta int := 0; n_baja int := 0; n_suyas int := 0;
BEGIN
  FOR r IN
    WITH cuentas AS (
      SELECT ce.externo_id AS uuid,
             left(COALESCE(NULLIF(btrim(ce.externo_nombre), ''), 'Sin nombre en BOLT'), 80) AS nombre,
             left(NULLIF(btrim(ce.externo_nombre), ''), 200) AS nombre_bolt,
             NULLIF(btrim(ce.externo_telefono), '') AS tel,
             ce.externo_sufijo9 AS t9
        FROM conductor_externo ce
        JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = 'barcelona'
       WHERE ce.sistema = 'bolt'
         AND NOT EXISTS (SELECT 1 FROM sede_conductor_bolt l WHERE l.driver_uuid = ce.externo_id)),
    plazas AS (
      SELECT driver_uuid, desde, hasta FROM sede_asignacion WHERE sede = 'barcelona'
      UNION ALL
      SELECT driver_uuid, desde, hasta FROM sede_cuadrante_ct WHERE sede = 'barcelona' AND driver_uuid IS NOT NULL),
    act AS (
      SELECT driver_uuid,
             min((ocurrido_at AT TIME ZONE 'Europe/Madrid')::date) AS pri,
             max((ocurrido_at AT TIME ZONE 'Europe/Madrid')::date) AS ult
        FROM sede_bolt_state_log WHERE sede = 'barcelona' GROUP BY driver_uuid)
    SELECT c.*, a.pri, a.ult,
           (SELECT min(p.desde) FROM plazas p WHERE p.driver_uuid = c.uuid) AS pri_plaza,
           (SELECT max(LEAST(COALESCE(p.hasta, v_hoy), v_hoy)) FROM plazas p
             WHERE p.driver_uuid = c.uuid AND p.desde <= v_hoy) AS ult_plaza,
           -- Planificada: una plaza vigente hoy o que empieza más adelante.
           EXISTS (SELECT 1 FROM plazas p WHERE p.driver_uuid = c.uuid
                     AND (p.hasta IS NULL OR p.hasta >= v_hoy)) AS planificada,
           (SELECT t.conductor_id FROM conductor_telefono t
              JOIN conductor x ON x.id = t.conductor_id AND NOT x.es_centinela AND NOT x.es_prueba
             WHERE t.vigente_hasta IS NULL AND t.sufijo9 = c.t9 AND c.t9 ~ '^[0-9]{9}$'
             LIMIT 1) AS ficha
      FROM cuentas c LEFT JOIN act a ON a.driver_uuid = c.uuid
     ORDER BY c.uuid
  LOOP
    v_alta := LEAST(r.pri, r.pri_plaza);   -- LEAST no mira los NULL
    IF r.ficha IS NOT NULL THEN
      -- Ya tiene ficha (de Madrid): se le enlaza la cuenta, sin crear otra.
      v_id := r.ficha;
      n_suyas := n_suyas + 1;
      INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen, creado_por)
      VALUES (r.uuid, 'barcelona', v_id, 'migracion', v_usu);
      -- Sin rastro en Barcelona, o de alta en Madrid: solo el enlace.
      CONTINUE WHEN v_alta IS NULL AND NOT r.planificada;
      CONTINUE WHEN EXISTS (SELECT 1 FROM conductor_periodo_empleo p
                             WHERE p.conductor_id = v_id AND (p.baja IS NULL OR p.baja >= v_hoy));
      CONTINUE WHEN EXISTS (SELECT 1 FROM sede_contrato s WHERE s.conductor_id = v_id);
      SELECT max(p.baja) INTO v_madrid FROM conductor_periodo_empleo p WHERE p.conductor_id = v_id;
      v_alta := GREATEST(COALESCE(v_alta, c_suelo), v_madrid + 1);
    ELSE
      INSERT INTO conductor (nombre, nombre_bolt, sede)
      VALUES (r.nombre, r.nombre_bolt, 'barcelona') RETURNING id INTO v_id;
      n_fichas := n_fichas + 1;
      IF r.tel IS NOT NULL AND r.t9 ~ '^[0-9]{9}$'
         AND NOT EXISTS (SELECT 1 FROM conductor_telefono t WHERE t.vigente_hasta IS NULL AND t.sufijo9 = r.t9) THEN
        INSERT INTO conductor_telefono (conductor_id, e164, origen, principal)
        VALUES (v_id, left(r.tel, 20), 'bolt', TRUE);
      END IF;
      INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen, creado_por)
      VALUES (r.uuid, 'barcelona', v_id, 'migracion', v_usu);
      v_alta := COALESCE(v_alta, c_suelo);
    END IF;

    IF r.planificada THEN
      INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, fechas_de_bolt, origen, creado_por)
      VALUES ('barcelona', v_id, 'propia', v_alta, TRUE, 'migracion', v_usu);
      n_alta := n_alta + 1;
    ELSE
      v_baja := LEAST(GREATEST(v_alta, r.ult, r.ult_plaza), GREATEST(v_alta, v_hoy));
      INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, motivo_baja, fechas_de_bolt, origen, creado_por)
      VALUES ('barcelona', v_id, 'propia', v_alta, v_baja, 'otra', c_motivo, TRUE, 'migracion', v_usu);
      n_baja := n_baja + 1;
    END IF;
  END LOOP;
  RAISE NOTICE 'db/319: % fichas nuevas, % cuentas a fichas que ya había; contratos: % de alta, % de baja',
    n_fichas, n_suyas, n_alta, n_baja;
END $$;

COMMIT;
