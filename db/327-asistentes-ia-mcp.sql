-- ============================================================
-- 327 — LOS ASISTENTES DE IA ENTRAN AL ERP CON EL USUARIO DE CADA UNO (MCP)
-- ============================================================
-- Camilo, 14/12/2026: en la oficina varios van a empezar a usar Claude Code y
-- Codex, y quiere que Telecab tenga su propio servidor MCP para que la IA les
-- ayude (buscar a una persona, ver su ficha, sus vacaciones, sus turnos…).
--
-- CÓMO ENTRA LA IA. No hay una cuenta «de la IA» ni se guarda la contraseña de
-- nadie. Cada persona conecta su programa (Claude Code, Codex, la app de
-- Claude) con SU usuario del ERP por OAuth 2.1: el programa abre en el
-- navegador la pantalla del ERP, la persona entra con lo suyo y pulsa
-- «Permitir», y el programa recibe un pase que solo vale para /mcp. Desde ahí
-- la IA puede lo mismo que esa persona en pantalla, con sus permisos de
-- /usuarios, y nada más.
--
-- LAS TABLAS
--   · ia_cliente   — cada programa que se ha dado de alta él solo (registro
--     dinámico de clientes, RFC 7591): su nombre y adónde devolver el código.
--   · ia_conexion  — cada «Permitir» de una persona a un programa. Es lo que
--     se ve y se desconecta en Configuración. Si la persona se bloquea, se le
--     cortan las sesiones o pierde la llave '/ia', la conexión deja de valer.
--   · ia_codigo    — el código de un solo uso que va del «Permitir» al
--     programa (10 minutos, con el reto PKCE).
--   · ia_token     — los pases: de acceso (1 hora) y de renovar (sin caducidad,
--     que cambian en cada uso: la conexión dura hasta que se desconecta). De ninguno se guarda el texto, solo su huella
--     SHA-256: quien lea la base no puede usarlos.
--   · ia_llamada   — cada herramienta que usa la IA: quién, cuál, con qué y
--     cómo acabó. Es el rastro de lo que se consultó en nombre de cada uno.
--
-- FUERA DEL LIBRO DE AUDITORÍA, A PROPÓSITO. auditoria_vigilar() copiaría las
-- huellas de los pases al libro, que no se borra nunca; y lo que importa (quién
-- conectó qué y qué consultó) ya está aquí con sus fechas. Las escrituras que
-- haga la IA en la etapa 2 sí irán al libro, firmadas con la persona.
--
-- La llave '/ia' (services/permisos.js, grupo Sistema) decide quién puede
-- conectar un asistente. Es `manual`: no la reparte ningún rol; el
-- desarrollador y el superadmin la tienen por su acceso total.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/327', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'Asistentes de IA con el usuario de cada uno (db/327)', true);

CREATE TABLE ia_cliente (
  id              TEXT PRIMARY KEY,                -- el client_id que se le da al programa
  nombre          TEXT NOT NULL,                   -- client_name: «Claude Code», «Codex»…
  redirect_uris   TEXT[] NOT NULL,
  -- 'none' para los programas del ordenador de cada uno (Claude Code, Codex):
  -- no pueden guardar un secreto y se protegen con PKCE. Los que viven en un
  -- servidor (la web de Claude o de ChatGPT) pueden registrarse con secreto.
  autenticacion   TEXT NOT NULL DEFAULT 'none'
                  CHECK (autenticacion IN ('none', 'client_secret_post', 'client_secret_basic')),
  secreto_hash    TEXT,
  web             TEXT,                            -- client_uri / software_id, si los manda
  creado_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  creado_ip       TEXT,
  CONSTRAINT ck_ia_cliente_secreto CHECK ((autenticacion = 'none') = (secreto_hash IS NULL)),
  CONSTRAINT ck_ia_cliente_redirect CHECK (cardinality(redirect_uris) BETWEEN 1 AND 10)
);

CREATE TABLE ia_conexion (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  usuario_id      INTEGER NOT NULL REFERENCES usuario(id),
  cliente_id      TEXT NOT NULL REFERENCES ia_cliente(id),
  recurso         TEXT NOT NULL,                   -- la dirección de /mcp para la que vale
  creada_en       TIMESTAMPTZ NOT NULL DEFAULT now(),
  creada_ip       TEXT,
  ultimo_uso      TIMESTAMPTZ,
  cerrada_en      TIMESTAMPTZ,
  cerrada_por     INTEGER REFERENCES usuario(id),
  motivo_cierre   TEXT
);
CREATE INDEX ix_ia_conexion_usuario ON ia_conexion (usuario_id) WHERE cerrada_en IS NULL;

CREATE TABLE ia_codigo (
  huella          TEXT PRIMARY KEY,                -- SHA-256 del código
  conexion_id     BIGINT NOT NULL REFERENCES ia_conexion(id),
  redirect_uri    TEXT NOT NULL,
  reto            TEXT NOT NULL,                   -- code_challenge (S256)
  caduca_en       TIMESTAMPTZ NOT NULL,
  usado_en        TIMESTAMPTZ
);

CREATE TABLE ia_token (
  huella          TEXT PRIMARY KEY,                -- SHA-256 del pase
  conexion_id     BIGINT NOT NULL REFERENCES ia_conexion(id),
  tipo            TEXT NOT NULL CHECK (tipo IN ('acceso', 'renovar')),
  emitido_en      TIMESTAMPTZ NOT NULL DEFAULT now(),
  caduca_en       TIMESTAMPTZ NOT NULL,
  -- Un pase de renovar se usa UNA vez y se cambia por otro. Si vuelve a
  -- aparecer uno ya usado, alguien lo ha copiado: se cierra la conexión entera.
  usado_en        TIMESTAMPTZ,
  anulado_en      TIMESTAMPTZ
);
CREATE INDEX ix_ia_token_conexion ON ia_token (conexion_id);

CREATE TABLE ia_llamada (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  en              TIMESTAMPTZ NOT NULL DEFAULT now(),
  conexion_id     BIGINT NOT NULL REFERENCES ia_conexion(id),
  usuario_id      INTEGER NOT NULL REFERENCES usuario(id),
  herramienta     TEXT NOT NULL,
  argumentos      JSONB,
  resultado       TEXT NOT NULL CHECK (resultado IN ('ok', 'error', 'sin_permiso', 'limite')),
  ms              INTEGER,
  detalle         TEXT
);
CREATE INDEX ix_ia_llamada_usuario ON ia_llamada (usuario_id, en DESC);
CREATE INDEX ix_ia_llamada_conexion ON ia_llamada (conexion_id, en DESC);

COMMIT;
