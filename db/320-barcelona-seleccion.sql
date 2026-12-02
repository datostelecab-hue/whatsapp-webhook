-- ============================================================
-- 320 · SELECCIÓN Y ETT DE BARCELONA (02/12/2026)
-- ============================================================
-- Camilo: «Vamos a crear el módulo de selección para Barcelona. Que sea igual
-- al de Madrid, allá también hay ETT». La fase 1 (db/319) les dio fichas y
-- contratos aparte; esta es la fase 2: las mismas pantallas de Selección y de
-- la ETT, en /barcelona/seleccion y /barcelona/ett, sobre las MISMAS tablas.
--
-- Un candidato de Barcelona es una ficha con `conductor.sede = 'barcelona'` y
-- su candidatura, como en Madrid: la sede de la candidatura es la de su ficha.
-- Lo que hace falta además:
--
--   · `candidatura.sede_zona_id`: la zona de Barcelona (sede_zona, db/234). La
--     de Madrid (`base_zona_id`) apunta a base_zona, que es solo de Madrid.
--   · `solicitud_ett.sede`: de qué sede es cada tanda de la agencia. Madrid ve
--     las suyas y Barcelona las suyas, y a cada agencia se le contesta lo suyo.
--   · `sede_conductor_bolt.origen` admite 'seleccion': la cuenta de BOLT que
--     se enlaza sola al darle de alta desde Selección.
--   · Las dos vistas llevan la sede (y la zona de Barcelona) AL FINAL: lo de
--     antes no cambia de sitio ni de tipo, y Madrid las sigue leyendo igual.
--
-- LA BASE LO GARANTIZA: una candidatura de Barcelona no lleva zona de Madrid, ni
-- una de Madrid zona de Barcelona, y nadie entra en una tanda de la agencia de
-- la otra sede.
--
-- No trae datos de nadie: el repositorio es público.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/320', true),
       set_config('telecab.usuario_id', '7', true);

-- ── 1 · Las columnas ────────────────────────────────────────────────────────
ALTER TABLE candidatura ADD COLUMN IF NOT EXISTS sede_zona_id bigint
  REFERENCES sede_zona(id) ON DELETE SET NULL;
COMMENT ON COLUMN candidatura.sede_zona_id IS
  'La zona de una candidatura de otra sede (Barcelona), de sede_zona (db/320). La de Madrid va en base_zona_id.';

ALTER TABLE solicitud_ett ADD COLUMN IF NOT EXISTS sede varchar(16) NOT NULL DEFAULT 'madrid'
  REFERENCES cat_sede(codigo);
COMMENT ON COLUMN solicitud_ett.sede IS
  'De qué sede es la tanda de la agencia (db/320). Las de antes, de Madrid.';

ALTER TABLE sede_conductor_bolt DROP CONSTRAINT IF EXISTS ck_sede_cbolt_origen;
ALTER TABLE sede_conductor_bolt ADD CONSTRAINT ck_sede_cbolt_origen
  CHECK (origen IN ('migracion', 'manual', 'excel', 'seleccion'));

-- ── 2 · Lo que la base no deja ──────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_candidatura_de_su_sede() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  v_sede  varchar(16);
  v_otra  varchar(16);
BEGIN
  SELECT sede INTO v_sede FROM conductor WHERE id = NEW.conductor_id;
  IF NEW.base_zona_id IS NOT NULL AND v_sede IS DISTINCT FROM 'madrid' THEN
    RAISE EXCEPTION 'Esa candidatura es de %: no lleva una zona de Madrid', initcap(v_sede)
      USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.sede_zona_id IS NOT NULL THEN
    SELECT sede INTO v_otra FROM sede_zona WHERE id = NEW.sede_zona_id;
    IF v_otra IS DISTINCT FROM v_sede THEN
      RAISE EXCEPTION 'Esa zona es de %, y la candidatura de %', initcap(COALESCE(v_otra, '?')), initcap(COALESCE(v_sede, '?'))
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  IF NEW.solicitud_id IS NOT NULL THEN
    SELECT sede INTO v_otra FROM solicitud_ett WHERE id = NEW.solicitud_id;
    IF v_otra IS DISTINCT FROM v_sede THEN
      RAISE EXCEPTION 'Esa tanda de la agencia es de %, y la candidatura de %', initcap(COALESCE(v_otra, '?')), initcap(COALESCE(v_sede, '?'))
        USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS tg_candidatura_de_su_sede ON candidatura;
CREATE TRIGGER tg_candidatura_de_su_sede
  BEFORE INSERT OR UPDATE OF conductor_id, base_zona_id, sede_zona_id, solicitud_id ON candidatura
  FOR EACH ROW EXECUTE FUNCTION fn_candidatura_de_su_sede();

-- ── 3 · Las vistas, con la sede al final ────────────────────────────────────
-- Lo de antes, tal cual (comprobado igual en producción el 02/12/2026); lo
-- nuevo, detrás: CREATE OR REPLACE VIEW solo deja añadir columnas al final.
CREATE OR REPLACE VIEW v_candidatura AS
 SELECT k.id,
    k.conductor_id,
    btrim(COALESCE(c.apellidos::text || ', '::text, ''::text) || c.nombre::text) AS quien,
    c.nombre,
    c.apellidos,
    c.dni_nie,
    c.dni_tipo,
    c.email,
    c.fecha_nacimiento,
    c.sexo,
    c.estado_civil,
    c.nacionalidad,
    c.naf,
    c.centro_codigo,
    c.via_tipo,
    c.via_nombre,
    c.via_numero,
    c.escalera,
    c.piso,
    c.puerta,
    c.direccion,
    c.codigo_postal,
    c.localidad,
    c.provincia,
    c.tel_emergencia,
    c.observaciones,
        CASE
            WHEN c.lat IS NOT NULL AND c.lng IS NOT NULL THEN (c.lat::text || ','::text) || c.lng::text
            ELSE NULL::text
        END AS coordenadas,
    c.iban_cifrado IS NOT NULL AS tiene_iban,
    tel.e164 AS telefono,
    k.estado,
    e.etiqueta AS estado_etiqueta,
    e.etiqueta_ett,
    e.etapa,
    ep.etiqueta AS etapa_etiqueta,
    e.en_funnel,
    e.es_salida,
    e.orden AS estado_orden,
    k.canal,
    ca.etiqueta AS canal_etiqueta,
    k.experiencia,
    k.carne_vtc,
    k.prueba_conduccion,
    k.apto_medico,
    k.vacante_ref,
    k.turno_id,
    t.etiqueta AS turno,
    k.base_zona_id,
    bz.nombre AS zona,
    k.inicio_previsto,
    k.jornada_horas,
    k.tipo_contrato,
    k.entrevista_at,
    k.jornada_ett,
    k.turno_ett,
    k.solicitud_id,
    sol.referencia AS solicitud_referencia,
    sol.recibida_at AS solicitud_recibida,
    k.responsable,
    k.notas,
    k.motivo,
    k.num_hijos,
    k.tipo_carnet,
    k.creado_at,
    k.apto_at,
    k.alta_at,
    k.habilitado_at,
    k.asignado_at,
    k.cerrado_at,
    k.deteccion_at,
    k.excel_alta,
    c.pin_ballenoil,
    c.obs_ballenoil,
    c.empleo_vigente,
    -- db/320: la sede (la de su ficha) y la zona de Barcelona.
    c.sede,
    k.sede_zona_id,
    sz.nombre AS sede_zona
   FROM candidatura k
     JOIN conductor c ON c.id = k.conductor_id
     JOIN cat_estado_candidatura e ON e.codigo::text = k.estado::text
     JOIN cat_etapa_candidatura ep ON ep.codigo::text = e.etapa::text
     LEFT JOIN cat_canal_candidatura ca ON ca.codigo::text = k.canal::text
     LEFT JOIN turno t ON t.id = k.turno_id
     LEFT JOIN base_zona bz ON bz.id = k.base_zona_id
     LEFT JOIN sede_zona sz ON sz.id = k.sede_zona_id
     LEFT JOIN solicitud_ett sol ON sol.id = k.solicitud_id
     LEFT JOIN LATERAL ( SELECT conductor_telefono.e164
           FROM conductor_telefono
          WHERE conductor_telefono.conductor_id = c.id AND conductor_telefono.vigente_hasta IS NULL
          ORDER BY conductor_telefono.principal DESC, conductor_telefono.id
         LIMIT 1) tel ON true;

CREATE OR REPLACE VIEW v_solicitud_ett AS
 SELECT id,
    recibida_at,
    referencia,
    notas,
    cerrada_at,
    creado_at,
    candidatos,
    contratados,
    pendientes,
    sin_decidir,
    descartados,
    primera_cita,
    ultima_cita,
    envios,
    ultimo_envio_at,
    ('Tanda '::text || to_char(recibida_at::timestamp with time zone, 'DD/MM/YYYY'::text)) || COALESCE(' · '::text || referencia::text, ''::text) AS etiqueta,
        CASE
            WHEN cerrada_at IS NOT NULL THEN 'cerrada'::text
            WHEN sin_decidir > 0 THEN 'sin_decidir'::text
            WHEN envios = 0 THEN 'lista'::text
            WHEN pendientes > 0 THEN 'falta_asignar'::text
            ELSE 'lista_cierre'::text
        END AS fase,
    cerrada_at IS NULL AND sin_decidir = 0 AND (envios = 0 OR pendientes = 0) AS puede_enviar,
    -- db/320: de qué sede es la tanda.
    sede
   FROM ( SELECT s.id,
            s.recibida_at,
            s.referencia,
            s.notas,
            s.cerrada_at,
            s.creado_at,
            count(k.id)::integer AS candidatos,
            count(*) FILTER (WHERE k.inicio_previsto IS NOT NULL)::integer AS contratados,
            count(*) FILTER (WHERE k.inicio_previsto IS NULL AND e.etiqueta_ett::text = 'Pendiente'::text)::integer AS pendientes,
            count(*) FILTER (WHERE k.inicio_previsto IS NULL AND e.etiqueta_ett IS NULL)::integer AS sin_decidir,
            count(*) FILTER (WHERE k.inicio_previsto IS NULL AND (e.etiqueta_ett::text = ANY (ARRAY['No pasa'::character varying, 'No se presentó'::character varying]::text[])))::integer AS descartados,
            min(k.entrevista_at) AS primera_cita,
            max(k.entrevista_at) AS ultima_cita,
            (( SELECT count(*) AS count
                   FROM solicitud_ett_envio v
                  WHERE v.solicitud_id = s.id))::integer AS envios,
            ( SELECT max(v.enviado_at) AS max
                   FROM solicitud_ett_envio v
                  WHERE v.solicitud_id = s.id) AS ultimo_envio_at,
            s.sede
           FROM solicitud_ett s
             LEFT JOIN candidatura k ON k.solicitud_id = s.id
             LEFT JOIN cat_estado_candidatura e ON e.codigo::text = k.estado::text
          GROUP BY s.id, s.recibida_at, s.referencia, s.notas, s.cerrada_at, s.creado_at, s.sede) q;

COMMIT;
