-- ============================================================
-- 313 · LAS MULTAS (ítems 10 y 11 de la hoja de ruta, fase 2, 30/11/2026)
-- ============================================================
-- Ignacio: «Registrar cada multa, atribuirla a un conductor dentro de plazo y
-- dejar el historial». Las manda Angie (Formentera) por correo y Daiane las sube
-- a mano (Camilo, 30/11/2026). El ERP propone el conductor cruzando BOLT, el
-- cuadrante y el fichaje del turno (ítem 11); si no sale uno solo, o la multa cae
-- en un cambio de turno, queda «dudosa». Si Daiane no puede identificarla, la
-- escala a Ignacio (Angie no tiene usuario), y el responsable por descarte es el
-- planificado en ese turno, con la evidencia guardada.
--
-- Solo constancia (Camilo): la multa sale en el historial del conductor (ítem 9)
-- con su número e importe; no se descuenta nada desde aquí.
--
-- Llaves:
--   '/multas'           ver el listado (Daiane, Ignacio y Diana: «Diana ve el
--                       listado completo con su estado hasta el cierre»)
--   '/multas/gestionar' subir, identificar, escalar y anular (Daiane)
--   '/multas/escalado'  resolver las escaladas (Ignacio)
-- Las funciones de la organización ya existen (db/248 y db/255): 'multas'
-- (Daiane, administración) y 'multas_escalado' (Ignacio, dirección).

BEGIN;

SELECT set_config('telecab.origen', 'migración db/313', true),
       set_config('telecab.usuario_id', '7', true);

CREATE TABLE IF NOT EXISTS multa (
  id                 BIGSERIAL PRIMARY KEY,
  organismo          VARCHAR(120) NOT NULL,                 -- DGT, Ayuntamiento de Madrid…
  expediente         VARCHAR(60)  NOT NULL,                 -- el número de expediente de la denuncia
  matricula          VARCHAR(15)  NOT NULL,
  matricula_norm     VARCHAR(15)  GENERATED ALWAYS AS (upper(regexp_replace(matricula, '[^A-Za-z0-9]', '', 'g'))) STORED,
  vehiculo_id        BIGINT       REFERENCES vehiculo(id),
  infraccion_at      TIMESTAMPTZ  NOT NULL,                 -- fecha y hora de la infracción
  importe            NUMERIC(9,2) NOT NULL,
  limite             DATE         NOT NULL,                 -- fecha límite de identificación del conductor
  hecho              TEXT,                                  -- lo que dice la denuncia (opcional)

  -- LOS PLAZOS, calculados al subirla con el calendario laboral y los parámetros.
  urgente            BOOLEAN      NOT NULL DEFAULT FALSE,   -- quedaban menos de N días hábiles al subirla
  responder_antes    TIMESTAMPTZ,                           -- urgente: N horas hábiles desde que se subió
  identificar_antes  DATE         NOT NULL,                 -- el plazo de Daiane
  avisar_desde       DATE,                                  -- el aviso a Daiane (N días hábiles antes del límite)
  avisada_at         TIMESTAMPTZ,

  -- LA SUGERENCIA DEL ERP (ítem 11): los candidatos con su evidencia, el
  -- titular del turno y si es dudosa. Se guarda: es la evidencia.
  sugerencia         JSONB,
  dudosa             BOOLEAN,

  estado             VARCHAR(12)  NOT NULL DEFAULT 'pendiente',
  conductor_id       BIGINT       REFERENCES conductor(id),
  resultado          VARCHAR(12),                           -- identificada | descarte
  evidencia          TEXT,                                  -- por qué es esa persona
  atribuida_at       TIMESTAMPTZ,
  atribuida_por      INTEGER      REFERENCES usuario(id),

  escalada_at        TIMESTAMPTZ,
  escalada_por       INTEGER      REFERENCES usuario(id),
  escalada_motivo    TEXT,

  -- LO QUE SE MIDE (Ignacio): si Daiane la resolvió (identificada o escalada)
  -- dentro de su plazo, no cuántas se identifican.
  gestionada_at      TIMESTAMPTZ,
  en_plazo           BOOLEAN,

  anulada_at         TIMESTAMPTZ,
  anulada_por        INTEGER      REFERENCES usuario(id),
  anulada_motivo     TEXT,

  subida_por         INTEGER      REFERENCES usuario(id),
  creado_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),

  CONSTRAINT ck_multa_estado CHECK (estado IN ('pendiente', 'escalada', 'atribuida', 'anulada')),
  CONSTRAINT ck_multa_resultado CHECK (resultado IS NULL OR resultado IN ('identificada', 'descarte')),
  CONSTRAINT ck_multa_importe CHECK (importe >= 0),
  CONSTRAINT ck_multa_atribuida CHECK (estado <> 'atribuida' OR (conductor_id IS NOT NULL AND resultado IS NOT NULL AND atribuida_at IS NOT NULL)),
  CONSTRAINT ck_multa_escalada CHECK (estado <> 'escalada' OR escalada_at IS NOT NULL),
  CONSTRAINT ck_multa_anulada CHECK (estado <> 'anulada' OR anulada_at IS NOT NULL)
);

-- La misma denuncia no entra dos veces (salvo que la anterior se anulara).
CREATE UNIQUE INDEX IF NOT EXISTS uq_multa_expediente
  ON multa (lower(btrim(organismo)), upper(btrim(expediente))) WHERE estado <> 'anulada';
CREATE INDEX IF NOT EXISTS ix_multa_estado ON multa (estado, identificar_antes);
CREATE INDEX IF NOT EXISTS ix_multa_conductor ON multa (conductor_id, infraccion_at) WHERE conductor_id IS NOT NULL;

COMMENT ON TABLE multa IS
  'Ítems 10 y 11 (db/313): las multas. Daiane las sube y las identifica en plazo; el ERP propone el conductor con BOLT, el cuadrante y el fichaje; si no puede, la escala a Ignacio. Solo constancia: no descuenta nada.';
COMMENT ON COLUMN multa.limite IS 'La fecha límite de identificación del conductor ante el organismo.';
COMMENT ON COLUMN multa.sugerencia IS 'Lo que propuso el ERP al subirla o al recalcular: candidatos con su evidencia (BOLT, cuadrante, fichaje), el titular del turno y si es dudosa.';
COMMENT ON COLUMN multa.en_plazo IS 'Si Daiane la identificó o la escaló dentro de su plazo (lo que mide el ítem).';

SELECT auditoria_vigilar('multa');

-- LAS LLAVES: Daiane (9) gestiona; Ignacio (1) resuelve las escaladas; Diana (20) mira.
INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod)
SELECT u.id, c.clave, NULL
  FROM usuario u
  JOIN (VALUES (9, 'Daiane', '/multas'), (9, 'Daiane', '/multas/gestionar'),
               (1, 'Ignacio', '/multas'), (1, 'Ignacio', '/multas/escalado'),
               (20, 'Diana', '/multas'))
       AS c (id, nombre, clave)
    ON c.id = u.id AND c.nombre = u.nombre
 WHERE NOT EXISTS (SELECT 1 FROM usuario_permiso p WHERE p.usuario_id = u.id AND p.clave = c.clave);

COMMIT;
