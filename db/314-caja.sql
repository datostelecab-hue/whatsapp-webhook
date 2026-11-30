-- ============================================================
-- 314 · LA CAJA (ítem 12 de la hoja de ruta, fase 2, 30/11/2026)
-- ============================================================
-- Ignacio: «Saber siempre cuánto efectivo hay, quién lo recibió y que coincide
-- con el ERP».
--   · Reciben efectivo Daiane, Ignacio y, solo como suplente, Fernando (la
--     función 'caja_receptor', db/248). Cada cobro registra QUIÉN LO RECIBIÓ
--     (Camilo, 30/11/2026: se elige; lo puede apuntar otra persona) y emite un
--     comprobante para el conductor (PDF y portal).
--   · Cada lunes Daiane cuenta la caja y la compara con el ERP: RECAUDADO (lo
--     cobrado en mano desde el último conteo), ATESORADO (lo que debería haber
--     en el cajón) y DISPONIBLE (lo atesorado menos el fondo fijo de cambio, en
--     Parámetros). Firman ella e Ignacio; si Ignacio recibió efectivo esa
--     semana, firma también un testigo (Fernando, o Angie, que no tiene usuario).
--   · Arqueo mensual de Ignacio con Angie, con la validación de Angie registrada.
--   · Una diferencia (cualquier céntimo, Camilo) crea una tarea de
--     investigación para Daiane y un aviso urgente a Ignacio.
-- Solo Madrid: Barcelona tiene su caja aparte (db/230).
--
-- Llaves: '/caja' (ver), '/caja/contar' (contar: Daiane; Ignacio, el mensual),
-- '/caja/firmar' (firmar el del lunes: Ignacio). El testigo, por la función
-- 'caja_testigo' (Fernando).

BEGIN;

SELECT set_config('telecab.origen', 'migración db/314', true),
       set_config('telecab.usuario_id', '7', true);

-- ── 1. Quién recibió cada cobro ──────────────────────────────────────────────
-- `usuario_id` es quien lo apuntó; esto es quien tuvo el dinero en la mano.
ALTER TABLE recaudacion_movimiento ADD COLUMN IF NOT EXISTS recibido_por INTEGER REFERENCES usuario(id) ON DELETE SET NULL;
COMMENT ON COLUMN recaudacion_movimiento.recibido_por IS
  'Quién recibió el efectivo (un cobro en mano), de entre quienes tienen la función «Recibe efectivo». usuario_id es quien lo apuntó. db/314';
-- Barcelona copia la tabla de Madrid (LIKE): la columna, para que sigan iguales.
ALTER TABLE sede_recaudacion_movimiento ADD COLUMN IF NOT EXISTS recibido_por INTEGER;

-- ── 2. Los arqueos ───────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS caja_arqueo (
  id                 BIGSERIAL PRIMARY KEY,
  tipo               VARCHAR(8)   NOT NULL,                  -- semanal (el lunes) | mensual (Ignacio con Angie)
  fecha              DATE         NOT NULL,
  -- Lo contado, billete a billete (el mismo recuento que el recibo).
  contado            NUMERIC(10,2) NOT NULL,
  desglose           JSONB,
  -- Lo que decía el ERP en ese momento.
  recaudado          NUMERIC(10,2) NOT NULL,                 -- cobrado en mano desde el conteo anterior
  atesorado          NUMERIC(10,2) NOT NULL,                 -- lo que debería haber en el cajón
  fondo              NUMERIC(10,2) NOT NULL DEFAULT 0,       -- el fondo fijo de cambio (Parámetros)
  disponible         NUMERIC(10,2) NOT NULL,                 -- atesorado − fondo
  diferencia         NUMERIC(10,2) NOT NULL,                 -- contado − atesorado
  nota               TEXT,
  contado_por        INTEGER      REFERENCES usuario(id),
  contado_at         TIMESTAMPTZ  NOT NULL DEFAULT now(),
  -- El lunes firma Ignacio; el mensual lo valida Angie (sin usuario: lo apunta quien firma).
  firmado_por        INTEGER      REFERENCES usuario(id),
  firmado_at         TIMESTAMPTZ,
  requiere_testigo   BOOLEAN      NOT NULL DEFAULT FALSE,    -- quien firma recibió efectivo esa semana
  testigo_por        INTEGER      REFERENCES usuario(id),    -- Fernando (función caja_testigo)
  testigo_externo    VARCHAR(80),                            -- o Angie, sin usuario
  testigo_at         TIMESTAMPTZ,
  testigo_apuntado_por INTEGER    REFERENCES usuario(id),
  validado_externo   VARCHAR(80),                            -- el mensual: quién lo validó (Angie)
  validado_at        TIMESTAMPTZ,
  validado_apuntado_por INTEGER   REFERENCES usuario(id),
  estado             VARCHAR(10)  NOT NULL DEFAULT 'contado',
  anulado_at         TIMESTAMPTZ,
  anulado_por        INTEGER      REFERENCES usuario(id),
  anulado_motivo     TEXT,
  CONSTRAINT ck_arqueo_tipo CHECK (tipo IN ('semanal', 'mensual')),
  CONSTRAINT ck_arqueo_estado CHECK (estado IN ('contado', 'firmado', 'anulado')),
  CONSTRAINT ck_arqueo_contado CHECK (contado >= 0),
  CONSTRAINT ck_arqueo_testigo CHECK (testigo_por IS NULL OR testigo_externo IS NULL),
  CONSTRAINT ck_arqueo_anulado CHECK (estado <> 'anulado' OR anulado_at IS NOT NULL)
);
-- Un conteo de cada tipo por día (salvo que se anulara).
CREATE UNIQUE INDEX IF NOT EXISTS uq_caja_arqueo ON caja_arqueo (tipo, fecha) WHERE estado <> 'anulado';
CREATE INDEX IF NOT EXISTS ix_caja_arqueo_fecha ON caja_arqueo (contado_at DESC);

COMMENT ON TABLE caja_arqueo IS
  'Ítem 12 (db/314): los conteos de la caja de Madrid. El del lunes (Daiane, firma Ignacio, testigo si Ignacio recibió efectivo esa semana) y el mensual (Ignacio con Angie). Lo que decía el ERP queda congelado con el conteo.';

SELECT auditoria_vigilar('caja_arqueo');

-- ── 3. Las funciones y las llaves ────────────────────────────────────────────
-- Quién cuenta el lunes (administración: Daiane) y quién firma (dirección de
-- operaciones: Ignacio). Las de recibir y testigo ya estaban (db/248, db/255).
INSERT INTO puesto_funcion (puesto_codigo, funcion, suplente)
SELECT x.puesto, x.funcion, FALSE
  FROM (VALUES ('administracion', 'caja_arqueo'), ('direccion_operaciones', 'caja_firma')) AS x (puesto, funcion)
 WHERE EXISTS (SELECT 1 FROM puesto WHERE codigo = x.puesto)
   AND NOT EXISTS (SELECT 1 FROM puesto_funcion f WHERE f.puesto_codigo = x.puesto AND f.funcion = x.funcion AND f.anulado_at IS NULL);

INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod)
SELECT u.id, c.clave, NULL
  FROM usuario u
  JOIN (VALUES (9, 'Daiane', '/caja'), (9, 'Daiane', '/caja/contar'),
               (1, 'Ignacio', '/caja'), (1, 'Ignacio', '/caja/contar'), (1, 'Ignacio', '/caja/firmar'),
               (10, 'Fernando', '/caja'))
       AS c (id, nombre, clave)
    ON c.id = u.id AND c.nombre = u.nombre
 WHERE NOT EXISTS (SELECT 1 FROM usuario_permiso p WHERE p.usuario_id = u.id AND p.clave = c.clave);

COMMIT;
