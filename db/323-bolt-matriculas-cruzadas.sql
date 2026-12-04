-- ============================================================
-- 323 — LAS DOS MATRÍCULAS QUE BOLT CRUZÓ EL 26/11/2026
-- ============================================================
-- El 26/11/2026 hacia las 09:35, BOLT dejó de dar cinco coches y le cambió la
-- matrícula a dos identificadores que ya existían:
--
--   a289d30a…  era el 5646MDM  →  desde entonces BOLT lo llama «5631LBW»
--   3d49b7f0…  era el 2903LZH  →  desde entonces BOLT lo llama «9753LNT»
--
-- El padrón pisaba la matrícula en `fv_vehiculo`, así que TODO el pasado de esos
-- dos identificadores pasó a leerse con la matrícula nueva. Y del 26/11 al 01-02/12
-- los conductores del 5646MDM y del 2903LZH siguieron eligiendo esos coches en la
-- app: sus viajes caían en el 5631LBW y en el 9753LNT. Lo vio Camilo el 04/12 en
-- el banco de KM: un conductor con 1.013 km fuera de BOLT (eran unos 190) y otro
-- con 1,6 (eran unos 210). Afectaba a 9 de los 63 descuentos por km pendientes
-- (2.081,30 €). Comprobado en solo lectura contra producción: en toda la flota,
-- del 12/11 al 03/12, solo estos dos identificadores tienen la matrícula cruzada.
--
-- Desde este cambio, el padrón ya no pisa el pasado (services/flotaViva/
-- matriculas.js): guarda lo de antes en un coche ARCHIVO, `<uuid>@<minuto UTC>`,
-- con la matrícula y el equipo de Mapon de antes. Esta migración hace eso mismo
-- para los dos coches de entonces y, además, arregla lo de DESPUÉS del cambio:
--
--   1. Los tramos cerrados de antes del 26/11 09:35 → al archivo (la matrícula
--      de antes). Con las incidencias y los cortes de los días anteriores.
--   2. Los de después, tramo a tramo, al coche en el que iba de verdad quien lo
--      hizo:
--        · por su FICHAJE: el de un turno suyo (de la persona de esa cuenta de
--          BOLT, o de quien la usaba ese día si era prestada) con una de las dos
--          matrículas, el que cubre el tramo o, si no, el más cercano a menos de
--          16 h;
--        · sin fichaje, por MAPON: de los dos coches, el que rodó claramente más
--          (al menos 1 km y un 20 % más) mientras esa cuenta estaba de viaje ese
--          día;
--        · si nada lo dice, se queda donde está.
--      Probado contra producción el 04/12/2026, en solo lectura: cuadra con lo
--      que dice Mapon en todos los casos en los que Mapon lo dice claro.
--   3. Se apunta en `fv_vehiculo_cambio` con origen 'correccion'. Al verlo, el
--      banco de KM rehace solo las jornadas desde el 23/11 (versión 4,
--      modules/Operaciones/bancoKm.service.js) y la tarea de las 11:00 pone al
--      día los descuentos por km que siguen por aprobar, o los anula si la
--      persona ya no se pasa de su límite.
--
-- Solo si los dos coches siguen como se vieron el 04/12 (con la matrícula
-- nueva) y sin archivo: si no, no hace nada. La primera parte (las columnas y la
-- tabla) es la misma que services/flotaViva/esquema.sql, por si la aplicación aún
-- no la ha puesto.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/323', true),
       set_config('telecab.usuario_id', '7', true);

-- ── Lo que necesita (igual que services/flotaViva/esquema.sql) ──────────────
ALTER TABLE fv_vehiculo ADD COLUMN IF NOT EXISTS archivo_de    VARCHAR(64);
ALTER TABLE fv_vehiculo ADD COLUMN IF NOT EXISTS archivo_hasta TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS idx_fv_veh_archivo ON fv_vehiculo (archivo_de) WHERE archivo_de IS NOT NULL;

CREATE TABLE IF NOT EXISTS fv_vehiculo_cambio (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  uuid          VARCHAR(64) NOT NULL,
  de_matricula  VARCHAR(15) NOT NULL,
  a_matricula   VARCHAR(15) NOT NULL,
  cuando        TIMESTAMPTZ NOT NULL,
  archivo       VARCHAR(64) NOT NULL REFERENCES fv_vehiculo(uuid),
  tramos        INTEGER     NOT NULL DEFAULT 0,
  origen        VARCHAR(12) NOT NULL DEFAULT 'padron',
  creado_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT ck_fv_vehiculo_cambio_origen CHECK (origen IN ('padron', 'correccion'))
);
CREATE INDEX IF NOT EXISTS idx_fv_vehiculo_cambio_uuid ON fv_vehiculo_cambio (uuid, cuando);

-- ── Los dos coches ──────────────────────────────────────────────────────────
CREATE TEMP TABLE cruce ON COMMIT DROP AS
SELECT x.uuid, x.uuid || '@202611260835' AS archivo, x.viejo, x.u_viejo, x.nuevo, x.u_nuevo,
       timestamptz '2026-11-26 09:35:00+01' AS cuando, v.flota_id
  FROM (VALUES ('a289d30a-d8d3-481f-9cfc-dbb48c33aec3', '5646MDM', 885390::bigint, '5631LBW', 885393::bigint),
               ('3d49b7f0-ca3c-402d-9b31-cbe023727b91', '2903LZH', 893939::bigint, '9753LNT', 893914::bigint))
       AS x (uuid, viejo, u_viejo, nuevo, u_nuevo)
  JOIN fv_vehiculo v ON v.uuid = x.uuid AND v.archivo_de IS NULL
                    AND upper(regexp_replace(COALESCE(v.matricula, ''), '[^A-Za-z0-9]', '', 'g')) = x.nuevo
 WHERE NOT EXISTS (SELECT 1 FROM fv_vehiculo a WHERE a.uuid = x.uuid || '@202611260835');

INSERT INTO fv_vehiculo (uuid, matricula, flota_id, mapon_unit, visto_at, archivo_de, archivo_hasta)
SELECT c.archivo, c.viejo, c.flota_id, c.u_viejo, c.cuando, c.uuid, c.cuando FROM cruce c;

-- ── 1. Lo de antes del cambio, al archivo ───────────────────────────────────
UPDATE fv_tramo t SET vehiculo_uuid = c.archivo
  FROM cruce c
 WHERE t.vehiculo_uuid = c.uuid AND t.hasta IS NOT NULL AND t.desde < c.cuando;

UPDATE fv_incidencia i SET vehiculo_uuid = c.archivo
  FROM cruce c
 WHERE i.vehiculo_uuid = c.uuid AND i.dia_operativo < (c.cuando AT TIME ZONE 'Europe/Madrid')::date;

UPDATE fv_corte k SET vehiculo_uuid = c.archivo
  FROM cruce c
 WHERE k.vehiculo_uuid = c.uuid AND k.dia_operativo < (c.cuando AT TIME ZONE 'Europe/Madrid')::date;

-- ── 2. Lo de después, al coche en el que iba de verdad ──────────────────────
CREATE TEMP TABLE decision ON COMMIT DROP AS
WITH t AS (
  SELECT t.id, c.archivo, c.viejo, c.nuevo, c.u_viejo, c.u_nuevo, t.conductor_uuid, t.situacion, t.desde, t.hasta,
         (t.desde AT TIME ZONE 'Europe/Madrid')::date AS dia,
         COALESCE(fa.conductor_id, ce.conductor_id) AS cid
    FROM fv_tramo t
    JOIN cruce c ON c.uuid = t.vehiculo_uuid
    LEFT JOIN LATERAL (
      SELECT e.id, e.conductor_id FROM conductor_externo e
       WHERE e.sistema = 'bolt' AND e.externo_id = t.conductor_uuid
       ORDER BY e.id LIMIT 1) ce ON TRUE
    -- La cuenta prestada: ese día es de quien la usaba.
    LEFT JOIN LATERAL (
      SELECT f.conductor_id FROM cuenta_fantasma f
       WHERE f.cuenta_id = ce.id AND f.anulado_at IS NULL
         AND f.desde <= (t.desde AT TIME ZONE 'Europe/Madrid')::date
         AND (f.hasta IS NULL OR f.hasta >= (t.desde AT TIME ZONE 'Europe/Madrid')::date)
       ORDER BY f.desde DESC LIMIT 1) fa ON TRUE
   WHERE t.desde >= c.cuando AND t.hasta IS NOT NULL AND t.conductor_uuid IS NOT NULL
),
fich AS (
  SELECT t.id,
         (SELECT upper(regexp_replace(f.matricula, '[^A-Za-z0-9]', '', 'g'))
            FROM fichaje_turno f
           WHERE f.conductor_id = t.cid AND f.tipo = 'turno'
             AND upper(regexp_replace(f.matricula, '[^A-Za-z0-9]', '', 'g')) IN (t.viejo, t.nuevo)
             AND f.inicio < t.desde + interval '16 hours'
             AND COALESCE(f.fin, now()) > t.desde - interval '16 hours'
           ORDER BY GREATEST(f.inicio - t.desde, t.desde - COALESCE(f.fin, now()), interval '0'), f.inicio DESC
           LIMIT 1) AS placa
    FROM t
),
mapon AS (
  SELECT t.conductor_uuid, t.dia, t.archivo,
         sum((SELECT COALESCE(sum(r.metros * GREATEST(0, EXTRACT(EPOCH FROM (LEAST(r.fin, t.hasta) - GREATEST(r.inicio, t.desde))))
                                  / NULLIF(EXTRACT(EPOCH FROM (r.fin - r.inicio)), 0)), 0)
                FROM fv_ruta r
               WHERE r.unit_id = t.u_viejo AND r.fin IS NOT NULL AND r.inicio < t.hasta AND r.fin > t.desde)) AS m_viejo,
         sum((SELECT COALESCE(sum(r.metros * GREATEST(0, EXTRACT(EPOCH FROM (LEAST(r.fin, t.hasta) - GREATEST(r.inicio, t.desde))))
                                  / NULLIF(EXTRACT(EPOCH FROM (r.fin - r.inicio)), 0)), 0)
                FROM fv_ruta r
               WHERE r.unit_id = t.u_nuevo AND r.fin IS NOT NULL AND r.inicio < t.hasta AND r.fin > t.desde)) AS m_nuevo
    FROM t
   WHERE t.situacion = 'viaje'
   GROUP BY 1, 2, 3
)
SELECT t.id, t.archivo,
       CASE WHEN f.placa IS NOT NULL THEN f.placa = t.viejo
            WHEN m.m_viejo >= 1000 AND m.m_viejo >= 1.2 * COALESCE(m.m_nuevo, 0) THEN TRUE
            ELSE FALSE
       END AS al_archivo
  FROM t
  JOIN fich f ON f.id = t.id
  LEFT JOIN mapon m ON m.conductor_uuid = t.conductor_uuid AND m.dia = t.dia AND m.archivo = t.archivo;

UPDATE fv_tramo t SET vehiculo_uuid = d.archivo
  FROM decision d
 WHERE d.id = t.id AND d.al_archivo;

-- ── 3. Apuntado (y, con eso, el banco de KM rehace sus jornadas) ────────────
INSERT INTO fv_vehiculo_cambio (uuid, de_matricula, a_matricula, cuando, archivo, tramos, origen)
SELECT c.uuid, c.viejo, c.nuevo, c.cuando, c.archivo,
       (SELECT count(*) FROM fv_tramo t WHERE t.vehiculo_uuid = c.archivo), 'correccion'
  FROM cruce c;

COMMIT;
