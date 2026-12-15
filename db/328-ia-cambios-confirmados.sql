-- ============================================================
-- 328 — LA IA HACE CAMBIOS, PERO SOLO LOS QUE LA PERSONA CONFIRMA
-- ============================================================
-- Camilo, 14/12/2026, sobre los asistentes de IA (db/327): «Empiece a hacer
-- todas las herramientas necesarias para todos los usuarios. Todos los usuarios
-- pueden hacer algo. Que el MCP también los deje hacer algo por medio de la
-- IA». Y antes, la regla: «que permita todas esas cosas si el usuario tiene los
-- permisos, pero siempre preguntando antes de hacerlo».
--
-- CÓMO ESCRIBE LA IA. Nunca de un golpe. Toda herramienta que cambia algo va en
-- dos pasos:
--   1. PREPARAR: la IA pide el cambio. El ERP lo comprueba entero (permiso de la
--      persona, datos, reglas del módulo) SIN tocar nada, y lo guarda aquí como
--      una PROPUESTA con un resumen legible («Poner de vacaciones a … del … al
--      …»).
--   2. CONFIRMAR: la persona dice que sí. En Claude Code, aprobando la llamada a
--      «confirmar_cambio», que el programa le enseña siempre con ese resumen; en
--      cualquier programa, pulsando «Confirmar» en el ERP (/ia/cambios). Solo
--      entonces se ejecuta, con la misma función que usa la pantalla, y queda en
--      el libro de auditoría firmado con la persona y «ia · <herramienta>».
--
-- LAS TABLAS
--   · ia_propuesta — cada cambio que la IA prepara: quién, qué herramienta, el
--     resumen que se confirmó, cómo y cuándo se confirmó, y cómo acabó. Lo que
--     hace falta para ejecutarlo (`datos`) se borra al terminar: puede llevar
--     datos personales y ya no sirve.
--   · ia_fichero  — los ficheros que la IA sube para un cambio (el DNI de un
--     candidato, un parte, una factura). Los programas de la IA no pueden meter
--     un fichero en la conversación (serían cientos de miles de letras), así que
--     el ERP les da un enlace de un solo uso y el programa lo sube desde el disco
--     (curl). Se quedan aquí hasta que un cambio confirmado los usa, y caducan a
--     las 24 h. El enlace se guarda solo por su huella.
--
-- Fuera del libro de auditoría, como las de db/327: lo que importa ya está aquí
-- y lo que la IA cambia de verdad sí va al libro, en la tabla de su módulo.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/328', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'La IA hace cambios confirmados por la persona (db/328)', true);

CREATE TABLE ia_propuesta (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conexion_id     BIGINT NOT NULL REFERENCES ia_conexion(id),
  usuario_id      INTEGER NOT NULL REFERENCES usuario(id),
  herramienta     TEXT NOT NULL,
  argumentos      JSONB,                           -- lo que pidió la IA (recortado)
  resumen         TEXT NOT NULL,                   -- lo que la persona ve y confirma
  detalle         JSONB,                           -- lo que se enseña además del resumen
  datos           JSONB,                           -- lo que hace falta para ejecutar; se borra al acabar
  estado          TEXT NOT NULL DEFAULT 'pendiente'
                  CHECK (estado IN ('pendiente', 'ejecutando', 'hecha', 'fallida', 'rechazada', 'caducada')),
  canal           TEXT CHECK (canal IN ('chat', 'erp')),   -- dónde se confirmó (o rechazó)
  creada_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  caduca_en       TIMESTAMPTZ NOT NULL,
  resuelta_en     TIMESTAMPTZ,
  resultado       JSONB,                           -- lo que devolvió el cambio
  error           TEXT
);
CREATE INDEX ix_ia_propuesta_usuario ON ia_propuesta (usuario_id, creada_en DESC);
CREATE INDEX ix_ia_propuesta_pendiente ON ia_propuesta (usuario_id) WHERE estado = 'pendiente';

CREATE TABLE ia_fichero (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conexion_id     BIGINT NOT NULL REFERENCES ia_conexion(id),
  usuario_id      INTEGER NOT NULL REFERENCES usuario(id),
  huella_enlace   TEXT NOT NULL UNIQUE,            -- SHA-256 del enlace de subida
  nombre          TEXT NOT NULL,
  mime            TEXT,
  tamano          INTEGER,
  huella          TEXT,                            -- SHA-256 del contenido, al subirlo
  contenido       BYTEA,                           -- NULL hasta que se sube
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  subido_en       TIMESTAMPTZ,
  caduca_en       TIMESTAMPTZ NOT NULL,
  usado_en        TIMESTAMPTZ,
  propuesta_id    BIGINT REFERENCES ia_propuesta(id),
  CONSTRAINT ck_ia_fichero_tamano CHECK (tamano IS NULL OR tamano BETWEEN 1 AND 15728640)
);
CREATE INDEX ix_ia_fichero_usuario ON ia_fichero (usuario_id, creado_en DESC);

COMMIT;
