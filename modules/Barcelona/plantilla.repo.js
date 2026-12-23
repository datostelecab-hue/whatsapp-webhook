// ============================================================
// LA PLANTILLA DE BARCELONA — los datos (02/12/2026, db/319)
// ============================================================
// Solo SQL: lo que se puede y lo que no, en plantilla.service.js.
//
// Quién sale aquí: las fichas de Barcelona (`conductor.sede`), más las de
// Madrid que tienen un contrato o una cuenta de BOLT de Barcelona (gente que
// pasó de una sede a otra). Su contrato está en `sede_contrato`, su cuenta de
// BOLT en `sede_conductor_bolt`, y su plaza en el planificador de Barcelona
// (`sede_asignacion` y `sede_cuadrante_ct`, por driver_uuid).
//
// «De alta hoy» = un contrato con alta <= hoy y (baja NULL o baja >= hoy). La
// baja es el ÚLTIMO día de contrato, como en Madrid.
'use strict';

const db = require('../../services/db');
const { opcionalesDe } = require('../Seleccion/exigencia.repo');

const SEDE = 'barcelona';
// Lo que la sede no exige (en Barcelona, el certificado de delitos sexuales,
// 11/12/2026) no le falta a quien tiene la ficha en ella: la misma regla que
// la ficha de alta y el paso a propia (Seleccion/exigencia.repo). $1 es la
// sede y $2 su lista de tipos que no exige.
const NO_EXIGIDOS = `NOT (f.tipo = ANY($2::text[])
      AND EXISTS (SELECT 1 FROM conductor cs WHERE cs.id = f.conductor_id AND cs.sede = $1))`;
const HOY = `(now() AT TIME ZONE 'Europe/Madrid')::date`;
// El nombre que se ve: el de BOLT si lo hay (como en Madrid: «el nombre no
// identifica»), y si no, «Apellidos, Nombre».
const NOMBRE = `btrim(COALESCE(NULLIF(btrim(c.nombre_bolt), ''), COALESCE(c.apellidos || ', ', '') || c.nombre))`;
const NOMBRE_LEGAL = `NULLIF(btrim(COALESCE(c.apellidos || ', ', '') || COALESCE(c.nombre, '')), '')`;
const FECHA = col => `to_char(${col}, 'YYYY-MM-DD')`;
const TURNO = col => `CASE ${col} WHEN 'dia' THEN 'día' WHEN 'noche' THEN 'noche' WHEN 'todoturno' THEN 'todo turno' ELSE ${col} END`;

/** ¿Está db/319? Sin ella la pantalla dice que falta la migración, no un error de PostgreSQL. */
async function hayTablas() {
  const r = await db.consulta(`SELECT to_regclass('sede_contrato') IS NOT NULL AND to_regclass('sede_conductor_bolt') IS NOT NULL AS hay`);
  return !!r.rows[0].hay;
}

// Las personas de la sede: su ficha es de allí, o tienen allí contrato o cuenta.
// Un CANDIDATO de Selección (db/320: ficha de la sede con candidatura y sin
// contrato) todavía no es de la plantilla: entra en cuanto se le da de alta,
// con su contrato. Igual que en Madrid.
const GENTE = `
  SELECT c.id FROM conductor c WHERE c.sede = $1 AND NOT c.es_centinela
     AND NOT EXISTS (SELECT 1 FROM candidatura k WHERE k.conductor_id = c.id)
  UNION SELECT conductor_id FROM sede_contrato WHERE sede = $1
  UNION SELECT conductor_id FROM sede_conductor_bolt WHERE sede = $1`;

// El contrato que manda de cada persona: el de hoy; si no, el que empieza más
// adelante; si no, el último.
const CONTRATO_QUE_MANDA = `
  SELECT DISTINCT ON (s.conductor_id) s.*
    FROM sede_contrato s
   WHERE s.sede = $1
   ORDER BY s.conductor_id,
            (s.alta <= ${HOY} AND (s.baja IS NULL OR s.baja >= ${HOY})) DESC,
            (s.alta > ${HOY}) DESC, s.alta DESC`;

// Las plazas del planificador de cada cuenta que siguen o empiezan: un fijo
// (coche y turno) o una casilla de CT de un cuadrante (día, noche o todo turno).
const PLAZAS = `
  SELECT a.driver_uuid, 'fijo' AS clase, a.matricula, ${TURNO('a.turno')} AS turno, NULL::varchar AS cuadrante, a.desde, a.hasta
    FROM sede_asignacion a WHERE a.sede = $1 AND a.rol = 'fijo'
  UNION ALL
  SELECT t.driver_uuid, 'ct', NULL, ${TURNO('t.jornada')}, COALESCE(q.nombre, 'cuadrante ' || q.numero::text), t.desde, t.hasta
    FROM sede_cuadrante_ct t LEFT JOIN sede_cuadrante q ON q.id = t.cuadrante_id
   WHERE t.sede = $1 AND t.driver_uuid IS NOT NULL`;

// LA SITUACIÓN DE HOY (23/12/2026): vacaciones, baja médica, un permiso… Es el
// historial de siempre (`conductor_estado_hist`, el de Madrid), una tabla para
// las dos sedes. Sin fila que cubra hoy, o con una que no es ausencia, está
// trabajando. La que viene (la primera que empieza más adelante) se dice aparte.
const AUSENCIA_HOY = `
  SELECT DISTINCT ON (h.conductor_id) h.conductor_id, h.estado, e.etiqueta, h.desde, h.hasta
    FROM conductor_estado_hist h
    JOIN cat_estado_conductor e ON e.codigo = h.estado AND e.es_ausencia AND NOT e.es_fin_contrato
   WHERE h.desde <= ${HOY} AND (h.hasta IS NULL OR h.hasta >= ${HOY})
   ORDER BY h.conductor_id, h.desde DESC`;
const AUSENCIA_PROXIMA = `
  SELECT DISTINCT ON (h.conductor_id) h.conductor_id, h.estado, e.etiqueta, h.desde, h.hasta
    FROM conductor_estado_hist h
    JOIN cat_estado_conductor e ON e.codigo = h.estado AND e.es_ausencia AND NOT e.es_fin_contrato
   WHERE h.desde > ${HOY}
   ORDER BY h.conductor_id, h.desde`;

/**
 * La lista: una fila por persona, con su contrato que manda, su cuenta de BOLT,
 * su plaza de hoy (o la próxima), su teléfono y su situación de hoy.
 */
async function lista(sede = SEDE) {
  const r = await db.consulta(
    `WITH gente AS (${GENTE}),
          con AS (${CONTRATO_QUE_MANDA}),
          ncon AS (SELECT conductor_id, count(*)::int AS n FROM sede_contrato WHERE sede = $1 GROUP BY 1),
          cuentas AS (
            SELECT l.conductor_id, l.driver_uuid, ce.externo_nombre, ce.estado_externo,
                   (SELECT max(x.ocurrido_at) FROM sede_bolt_state_log x WHERE x.driver_uuid = l.driver_uuid) AS ultimo
              FROM sede_conductor_bolt l
              LEFT JOIN conductor_externo ce ON ce.sistema = 'bolt' AND ce.externo_id = l.driver_uuid
             WHERE l.sede = $1),
          cuenta AS (
            SELECT DISTINCT ON (conductor_id) conductor_id, driver_uuid, externo_nombre, estado_externo, ultimo,
                   count(*) OVER (PARTITION BY conductor_id)::int AS n
              FROM cuentas ORDER BY conductor_id, ultimo DESC NULLS LAST),
          plaza AS (
            SELECT DISTINCT ON (l.conductor_id) l.conductor_id, p.clase, p.matricula, p.turno, p.cuadrante, p.desde
              FROM (${PLAZAS}) p JOIN sede_conductor_bolt l ON l.driver_uuid = p.driver_uuid AND l.sede = $1
             WHERE p.hasta IS NULL OR p.hasta >= ${HOY}
             ORDER BY l.conductor_id, (p.desde <= ${HOY}) DESC, p.desde),
          -- Las plazas de HOY (dos a la vez casi siempre es un error, como en Madrid).
          nplazas AS (
            SELECT l.conductor_id, count(*)::int AS n
              FROM (${PLAZAS}) p JOIN sede_conductor_bolt l ON l.driver_uuid = p.driver_uuid AND l.sede = $1
             WHERE p.desde <= ${HOY} AND (p.hasta IS NULL OR p.hasta >= ${HOY})
             GROUP BY 1),
          -- Los papeles obligatorios que le faltan: la definición de siempre
          -- (v_documento_falta_persona), que vale para cualquier persona,
          -- menos los que la sede de su ficha no exige (NO_EXIGIDOS).
          docs AS (
            SELECT f.conductor_id, array_agg(f.etiqueta ORDER BY f.etiqueta) AS faltan
              FROM v_documento_falta_persona f WHERE f.conductor_id IN (SELECT id FROM gente)
               AND ${NO_EXIGIDOS}
             GROUP BY 1),
          fuera AS (${AUSENCIA_HOY}),
          viene AS (${AUSENCIA_PROXIMA})
     SELECT c.id, ${NOMBRE} AS nombre, ${NOMBRE_LEGAL} AS nombre_legal, c.sede AS sede_ficha, c.dni_nie,
            fu.estado AS ausencia, fu.etiqueta AS ausencia_etiqueta, ${FECHA('fu.desde')} AS ausencia_desde, ${FECHA('fu.hasta')} AS ausencia_hasta,
            vi.etiqueta AS proxima_etiqueta, ${FECHA('vi.desde')} AS proxima_desde, ${FECHA('vi.hasta')} AS proxima_hasta,
            t.e164 AS telefono,
            k.id AS contrato_id, k.tipo, k.ett_nombre, ${FECHA('k.alta')} AS alta, ${FECHA('k.baja')} AS baja,
            k.causa_baja, k.motivo_baja, k.jornada_horas::float AS jornada_horas, COALESCE(k.fechas_de_bolt, false) AS fechas_de_bolt,
            COALESCE(nc.n, 0) AS contratos,
            CASE WHEN k.id IS NULL THEN 'sin_contrato'
                 WHEN k.alta > ${HOY} THEN 'por_empezar'
                 WHEN k.baja IS NOT NULL AND k.baja < ${HOY} THEN 'baja'
                 ELSE 'alta' END AS situacion,
            (k.baja IS NOT NULL AND k.baja >= ${HOY}) AS baja_programada,
            cu.driver_uuid, cu.externo_nombre AS bolt_nombre, cu.estado_externo AS bolt_estado,
            to_char(cu.ultimo AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') AS bolt_ultimo, COALESCE(cu.n, 0) AS cuentas,
            p.clase AS plaza_clase, p.matricula AS plaza_matricula, p.turno AS plaza_turno, p.cuadrante AS plaza_cuadrante,
            ${FECHA('p.desde')} AS plaza_desde, COALESCE(np.n, 0) AS plazas_hoy,
            -- Lo que pide la ficha (para «Qué le falta») y lo que lleva el Excel
            -- de la lista. Como en Madrid: el DNI, el NAF y la dirección viajan
            -- a quien ve la Plantilla; el ámbito «sensible» decide quién los
            -- CAMBIA, no quién los ve. El IBAN no viaja nunca.
            c.nombre_ss, c.email, c.dni_tipo, ${FECHA('c.fecha_nacimiento')} AS fecha_nacimiento, c.sexo, c.nacionalidad,
            c.naf, c.direccion, c.codigo_postal, c.localidad, c.provincia, c.tel_emergencia,
            d.faltan AS docs_faltan
       FROM gente g
       JOIN conductor c ON c.id = g.id
       LEFT JOIN con k ON k.conductor_id = c.id
       LEFT JOIN ncon nc ON nc.conductor_id = c.id
       LEFT JOIN cuenta cu ON cu.conductor_id = c.id
       LEFT JOIN plaza p ON p.conductor_id = c.id
       LEFT JOIN nplazas np ON np.conductor_id = c.id
       LEFT JOIN docs d ON d.conductor_id = c.id
       LEFT JOIN fuera fu ON fu.conductor_id = c.id
       LEFT JOIN viene vi ON vi.conductor_id = c.id
       LEFT JOIN conductor_telefono t ON t.conductor_id = c.id AND t.principal AND t.vigente_hasta IS NULL
      ORDER BY (k.id IS NOT NULL AND (k.baja IS NULL OR k.baja >= ${HOY})) DESC, ${NOMBRE}`, [sede, opcionalesDe(sede)]);
  return r.rows;
}

/** La ficha de una persona (con todas las columnas de `conductor`), o null si no es de la sede. */
async function persona(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT c.*, ${NOMBRE} AS nombre_completo, ${NOMBRE_LEGAL} AS nombre_legal,
            ${FECHA('c.fecha_nacimiento')} AS fecha_nacimiento,
            t.e164 AS telefono,
            EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id) AS tuvo_madrid,
            EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id
                       AND p.alta <= ${HOY} AND (p.baja IS NULL OR p.baja >= ${HOY})) AS alta_en_madrid
       FROM conductor c
       LEFT JOIN conductor_telefono t ON t.conductor_id = c.id AND t.principal AND t.vigente_hasta IS NULL
      WHERE c.id = $2 AND NOT c.es_centinela AND c.id IN (${GENTE})`, [sede, Number(id)]);
  return r.rows[0] || null;
}

/** Sus contratos en la sede, del más nuevo al más viejo. */
async function contratos(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT s.id, s.tipo, s.ett_nombre, ${FECHA('s.alta')} AS alta, ${FECHA('s.baja')} AS baja, s.causa_baja, s.motivo_baja,
            s.jornada_horas::float AS jornada_horas, s.fechas_de_bolt, s.origen,
            to_char(s.creado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS creado,
            btrim(COALESCE(uc.nombre, '') || ' ' || COALESCE(uc.apellidos, '')) AS creado_por_nombre,
            to_char(s.actualizado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS actualizado,
            btrim(COALESCE(ua.nombre, '') || ' ' || COALESCE(ua.apellidos, '')) AS actualizado_por_nombre,
            (s.alta <= ${HOY} AND (s.baja IS NULL OR s.baja >= ${HOY})) AS vigente
       FROM sede_contrato s
       LEFT JOIN usuario uc ON uc.id = s.creado_por
       LEFT JOIN usuario ua ON ua.id = s.actualizado_por
      WHERE s.sede = $1 AND s.conductor_id = $2
      ORDER BY s.alta DESC`, [sede, Number(id)]);
  return r.rows;
}

/** Un contrato de la sede (para corregirlo). */
async function contrato(contratoId, sede = SEDE) {
  const r = await db.consulta(
    `SELECT s.id, s.conductor_id, s.tipo, s.ett_nombre, ${FECHA('s.alta')} AS alta, ${FECHA('s.baja')} AS baja,
            s.causa_baja, s.motivo_baja, s.jornada_horas::float AS jornada_horas, s.fechas_de_bolt
       FROM sede_contrato s WHERE s.id = $2 AND s.sede = $1`, [sede, Number(contratoId)]);
  return r.rows[0] || null;
}

/** El contrato que sigue abierto (sin baja, o con baja que aún no ha llegado), o null. */
async function contratoAbierto(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT s.id, ${FECHA('s.alta')} AS alta, ${FECHA('s.baja')} AS baja, s.tipo, s.ett_nombre
       FROM sede_contrato s
      WHERE s.sede = $1 AND s.conductor_id = $2 AND (s.baja IS NULL OR s.baja >= ${HOY})
      ORDER BY s.alta DESC LIMIT 1`, [sede, Number(id)]);
  return r.rows[0] || null;
}

/** Sus contratos de Madrid, para enseñarlos (de quien pasó de una sede a otra). */
async function periodosMadrid(id) {
  const r = await db.consulta(
    `SELECT p.tipo, p.ett_nombre, ${FECHA('p.alta')} AS alta, ${FECHA('p.baja')} AS baja, p.causa_baja
       FROM conductor_periodo_empleo p WHERE p.conductor_id = $1 ORDER BY p.alta DESC`, [Number(id)]);
  return r.rows;
}

/** Sus cuentas de BOLT de la sede, con su estado y la última vez que se la vio. */
async function cuentasDe(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT l.driver_uuid, l.origen, ce.externo_nombre AS nombre, ce.estado_externo AS estado, ce.externo_telefono AS telefono,
            to_char(l.creado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS enlazada,
            (SELECT to_char(min(x.ocurrido_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') FROM sede_bolt_state_log x WHERE x.driver_uuid = l.driver_uuid) AS primero,
            (SELECT to_char(max(x.ocurrido_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') FROM sede_bolt_state_log x WHERE x.driver_uuid = l.driver_uuid) AS ultimo
       FROM sede_conductor_bolt l
       LEFT JOIN conductor_externo ce ON ce.sistema = 'bolt' AND ce.externo_id = l.driver_uuid
      WHERE l.sede = $1 AND l.conductor_id = $2
      ORDER BY l.creado_at`, [sede, Number(id)]);
  return r.rows;
}

/** Sus plazas del planificador que siguen o empiezan. */
async function plazasDe(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT p.clase, p.matricula, p.turno, p.cuadrante, ${FECHA('p.desde')} AS desde, ${FECHA('p.hasta')} AS hasta
       FROM (${PLAZAS}) p JOIN sede_conductor_bolt l ON l.driver_uuid = p.driver_uuid AND l.sede = $1
      WHERE l.conductor_id = $2 AND (p.hasta IS NULL OR p.hasta >= ${HOY})
      ORDER BY p.desde`, [sede, Number(id)]);
  return r.rows;
}

/**
 * Las cuentas de BOLT de la sede sin ficha, para enlazar. Con `q`, las que
 * casan por nombre o teléfono.
 */
async function cuentasLibres(q, sede = SEDE) {
  const texto = String(q || '').trim();
  const r = await db.consulta(
    `SELECT ce.externo_id AS driver_uuid, ce.externo_nombre AS nombre, ce.estado_externo AS estado, ce.externo_telefono AS telefono,
            (SELECT to_char(max(x.ocurrido_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD') FROM sede_bolt_state_log x WHERE x.driver_uuid = ce.externo_id) AS ultimo
       FROM conductor_externo ce
       JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = $1
      WHERE ce.sistema = 'bolt'
        AND NOT EXISTS (SELECT 1 FROM sede_conductor_bolt l WHERE l.driver_uuid = ce.externo_id)
        AND ($2 = '' OR ce.externo_nombre ILIKE '%' || $2 || '%'
             OR right(regexp_replace(COALESCE(ce.externo_telefono, ''), '[^0-9]', '', 'g'), 9) LIKE '%' || regexp_replace($2, '[^0-9]', '', 'g') || '%' AND regexp_replace($2, '[^0-9]', '', 'g') <> '')
      ORDER BY ce.estado_externo = 'active' DESC, ce.externo_nombre
      LIMIT 60`, [sede, texto]);
  return r.rows;
}

/** Una cuenta de BOLT de la sede (exista o no su enlace). */
async function cuentaDeLaSede(driverUuid, sede = SEDE) {
  const r = await db.consulta(
    `SELECT ce.externo_id AS driver_uuid, ce.externo_nombre AS nombre, ce.externo_telefono AS telefono,
            l.conductor_id
       FROM conductor_externo ce
       JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = $1
       LEFT JOIN sede_conductor_bolt l ON l.driver_uuid = ce.externo_id
      WHERE ce.sistema = 'bolt' AND ce.externo_id = $2`, [sede, String(driverUuid || '')]);
  return r.rows[0] || null;
}

// Solo candidato de Selección: tiene candidatura y nunca tuvo contrato en ninguna sede.
const ES_CANDIDATO = `(EXISTS (SELECT 1 FROM candidatura k WHERE k.conductor_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM sede_contrato s WHERE s.conductor_id = c.id)
  AND NOT EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = c.id))`;

/**
 * Quién tiene ya ese DNI o ese teléfono (en cualquier sede), para decirlo con
 * nombre en vez del error de PostgreSQL. `excluir`: la propia ficha.
 */
async function choques({ dni, telefono }, excluir = null) {
  const out = [];
  const dniLimpio = String(dni || '').replace(/[\s.-]/g, '').toUpperCase();
  if (dniLimpio) {
    const r = await db.consulta(
      `SELECT c.id, ${NOMBRE} AS nombre, c.sede, ${ES_CANDIDATO} AS candidato FROM conductor c
        WHERE NOT c.es_centinela AND upper(regexp_replace(COALESCE(c.dni_nie, ''), '[\\s.-]', '', 'g')) = $1
          AND ($2::bigint IS NULL OR c.id <> $2) LIMIT 1`, [dniLimpio, excluir]);
    if (r.rows[0]) out.push({ campo: 'DNI', ...r.rows[0] });
  }
  const t9 = String(telefono || '').replace(/\D/g, '').slice(-9);
  if (t9.length === 9) {
    const r = await db.consulta(
      `SELECT c.id, ${NOMBRE} AS nombre, c.sede, ${ES_CANDIDATO} AS candidato FROM conductor_telefono t JOIN conductor c ON c.id = t.conductor_id
        WHERE t.vigente_hasta IS NULL AND t.sufijo9 = $1 AND ($2::bigint IS NULL OR c.id <> $2) LIMIT 1`, [t9, excluir]);
    if (r.rows[0]) out.push({ campo: 'teléfono', ...r.rows[0] });
  }
  return out;
}

/**
 * QUÉ HAY DETRÁS DE UN TELÉFONO, para la Selección de la sede (db/320). Lo mismo
 * que mira `services/repo/alta.porTelefono` en Madrid: la ficha (de cualquier
 * sede, para poder decir de cuál es), si está de alta AQUÍ, su última baja de
 * aquí, y la cuenta de BOLT de la sede con ese número y de quién es.
 */
async function porTelefono(s9, sede = SEDE) {
  const r = await db.consulta(
    `SELECT f.conductor_id, f.quien, f.dni_nie, f.sede, f.tel_vigente, f.tel_e164, f.vigente,
            ${FECHA('f.baja')} AS baja, f.motivo_baja,
            b.driver_uuid, b.nombre_bolt, b.telefono_bolt, b.estado_bolt, b.enlazada_con, b.enlazada_quien
       FROM (SELECT $1::text AS s9) t
       LEFT JOIN LATERAL (
         SELECT c.id AS conductor_id, ${NOMBRE} AS quien, c.dni_nie, c.sede,
                ct.vigente_hasta IS NULL AS tel_vigente, ct.e164 AS tel_e164,
                EXISTS (SELECT 1 FROM sede_contrato s
                         WHERE s.conductor_id = c.id AND s.sede = $2
                           AND s.alta <= ${HOY} AND (s.baja IS NULL OR s.baja >= ${HOY})) AS vigente,
                ult.baja, ult.motivo_baja
           FROM conductor_telefono ct
           JOIN conductor c ON c.id = ct.conductor_id AND NOT c.es_centinela
           LEFT JOIN LATERAL (
             SELECT baja, motivo_baja FROM sede_contrato
              WHERE conductor_id = c.id AND sede = $2 AND baja IS NOT NULL
              ORDER BY baja DESC LIMIT 1) ult ON TRUE
          WHERE ct.sufijo9 = t.s9
          ORDER BY (ct.vigente_hasta IS NULL) DESC, ct.id DESC
          LIMIT 1) f ON TRUE
       LEFT JOIN LATERAL (
         SELECT ce.externo_id AS driver_uuid, ce.externo_nombre AS nombre_bolt, ce.externo_telefono AS telefono_bolt,
                ce.estado_externo AS estado_bolt, l.conductor_id AS enlazada_con,
                (SELECT ${NOMBRE} FROM conductor c WHERE c.id = l.conductor_id) AS enlazada_quien
           FROM conductor_externo ce
           JOIN flota fl ON fl.company_id = ce.bolt_company_id AND fl.sede = $2
           LEFT JOIN sede_conductor_bolt l ON l.driver_uuid = ce.externo_id
          WHERE ce.sistema = 'bolt' AND ce.externo_sufijo9 = t.s9
          ORDER BY (ce.estado_externo = 'active') DESC, ce.visto_desde DESC NULLS LAST
          LIMIT 1) b ON TRUE`, [String(s9), sede]);
  return r.rows[0] || {};
}

/**
 * De quién es un documento y si esa persona es de la plantilla de la sede
 * (02/12/2026): desde Barcelona solo se ven y se retiran los de su gente.
 */
async function duenoDocumento(docId, sede = SEDE) {
  if (!/^\d+$/.test(String(docId || ''))) return null;
  const r = await db.consulta(
    `SELECT d.id, d.conductor_id, d.tipo, d.vigente,
            ${FECHA('d.fecha_emision')} AS fecha_emision, ${FECHA('d.fecha_caduca')} AS fecha_caduca,
            (d.conductor_id IN (${GENTE})) AS de_la_sede
       FROM documento d WHERE d.id = $2`, [sede, Number(docId)]);
  return r.rows[0] || null;
}

/** Las fichas de la plantilla con ese DNI o NIE (comparado sin espacios, puntos ni guiones). */
async function fichasPorDni(dni, sede = SEDE) {
  const limpio = String(dni || '').replace(/[\s.-]/g, '').toUpperCase();
  if (!limpio) return [];
  const r = await db.consulta(
    `SELECT c.id, ${NOMBRE} AS nombre FROM conductor c
      WHERE c.id IN (${GENTE}) AND upper(regexp_replace(COALESCE(c.dni_nie, ''), '[\\s.-]', '', 'g')) = $2`, [sede, limpio]);
  return r.rows;
}

/** Los papeles obligatorios que le faltan a una persona (la misma vista y la misma regla que la lista). */
async function docsQueFaltan(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT f.etiqueta FROM v_documento_falta_persona f
      WHERE f.conductor_id = $3 AND ${NO_EXIGIDOS} ORDER BY f.etiqueta`, [sede, opcionalesDe(sede), Number(id)]);
  return r.rows.map(x => x.etiqueta);
}

/** Cuántas plazas tiene HOY en el planificador de la sede. */
async function plazasDeHoy(id, sede = SEDE) {
  const r = await db.consulta(
    `SELECT count(*)::int AS n
       FROM (${PLAZAS}) p JOIN sede_conductor_bolt l ON l.driver_uuid = p.driver_uuid AND l.sede = $1
      WHERE l.conductor_id = $2 AND p.desde <= ${HOY} AND (p.hasta IS NULL OR p.hasta >= ${HOY})`, [sede, Number(id)]);
  return r.rows[0].n;
}

/**
 * LO QUE SE HA CAMBIADO DE UNA PERSONA (02/12/2026): lo que el libro de
 * auditoría (db/245, db/278 y db/319) apuntó de su ficha, sus teléfonos, sus
 * documentos, sus contratos de la sede, sus cuentas de BOLT y sus situaciones,
 * de lo más nuevo a lo más viejo. Las filas de los contratos, los papeles y los
 * teléfonos se buscan por su clave (el índice de `auditoria`); las cuentas de
 * BOLT y las situaciones, por la persona que llevaban, porque una cuenta soltada
 * o un tramo borrado ya no tienen fila. Y el IBAN,
 * que el libro no guarda (va cifrado), de `cambio_campo`: solo sus cuatro
 * últimas cifras.
 */
async function historial(id, sede = SEDE, limite = 300) {
  const n = Number(id);
  const [libro, iban] = await Promise.all([
    db.consulta(
      `SELECT a.id, a.tabla, a.registro, a.accion, a.cambios, a.antes, a.despues, a.motivo,
              to_char(a.en AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS en,
              NULLIF(btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')), '') AS quien,
              ce.externo_nombre AS bolt_nombre
         FROM auditoria a
         LEFT JOIN usuario u ON u.id = a.usuario_id
         LEFT JOIN conductor_externo ce ON a.tabla = 'sede_conductor_bolt' AND ce.sistema = 'bolt' AND ce.externo_id = a.registro
        WHERE (a.tabla = 'conductor' AND a.registro = $4)
           OR (a.tabla = 'conductor_telefono' AND a.registro IN (SELECT id::text FROM conductor_telefono WHERE conductor_id = $1))
           OR (a.tabla = 'documento' AND a.registro IN (SELECT id::text FROM documento WHERE conductor_id = $1))
           OR (a.tabla = 'sede_contrato' AND a.registro IN (SELECT id::text FROM sede_contrato WHERE conductor_id = $1 AND sede = $2))
           OR (a.tabla IN ('sede_conductor_bolt', 'conductor_estado_hist') AND COALESCE(a.despues, a.antes) ->> 'conductor_id' = $4)
        ORDER BY a.en DESC, a.id DESC
        LIMIT $3`, [n, sede, limite, String(n)]),
    db.consulta(
      `SELECT c.valor_antes, c.valor_ahora,
              to_char(c.cambiado_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS en,
              NULLIF(btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')), '') AS quien
         FROM cambio_campo c LEFT JOIN usuario u ON u.id = c.usuario_id
        WHERE c.tabla = 'conductor' AND c.registro_id = $1 AND c.campo = 'iban'
        ORDER BY c.cambiado_at DESC LIMIT 50`, [n]),
  ]);
  return { libro: libro.rows, iban: iban.rows };
}

// ── ESCRITURA ──────────────────────────────────────────────────────────────
// Todas en una transacción: el libro de auditoría (los disparadores de
// sede_contrato y sede_conductor_bolt) firma con quien hace la petición.

/** Crea la ficha de Barcelona (con su teléfono, si viene) y devuelve su id. */
async function crearFicha(cli, { nombre, apellidos, dni, telefono, nombreBolt }, sede = SEDE) {
  const id = Number((await cli.query(
    `INSERT INTO conductor (nombre, apellidos, dni_nie, nombre_bolt, sede)
     VALUES ($1, NULLIF($2, ''), NULLIF($3, ''), NULLIF($4, ''), $5) RETURNING id`,
    [String(nombre).slice(0, 80), String(apellidos || '').slice(0, 120), String(dni || '').replace(/\s+/g, '').toUpperCase(),
     String(nombreBolt || '').slice(0, 120), sede])).rows[0].id);
  const tel = String(telefono || '').replace(/[^0-9+]/g, '');
  if (tel.replace(/\D/g, '').length >= 9) {
    await cli.query(
      `INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
       VALUES ($1, $2, 'manual', true, ${HOY})`, [id, tel]);
  }
  return id;
}

/** Abre un contrato. */
async function abrirContrato(cli, id, d, { usuarioId, origen = 'manual' } = {}, sede = SEDE) {
  const r = await cli.query(
    `INSERT INTO sede_contrato (sede, conductor_id, tipo, ett_nombre, alta, baja, causa_baja, motivo_baja, jornada_horas, origen, creado_por)
     VALUES ($1, $2, $3, $4, $5::date, $6::date, $7, $8, $9, $10, $11) RETURNING id`,
    [sede, Number(id), d.tipo, d.tipo === 'ett' ? d.ettNombre : null, d.alta, d.baja || null,
     d.baja ? d.causa : null, d.baja ? (d.motivo || null) : null, d.jornadaHoras || null, origen, usuarioId || null]);
  return Number(r.rows[0].id);
}

/**
 * Cambia un contrato. Con `confirma` (quien lo corrige a mano, o un Excel que
 * trae la fecha de alta), sus fechas dejan de ser «de BOLT».
 */
async function cambiarContrato(cli, contratoId, d, { usuarioId, confirma = true } = {}) {
  await cli.query(
    `UPDATE sede_contrato
        SET tipo = $2, ett_nombre = $3, alta = $4::date, baja = $5::date, causa_baja = $6, motivo_baja = $7,
            jornada_horas = $8, fechas_de_bolt = fechas_de_bolt AND NOT $10, actualizado_por = $9, actualizado_at = now()
      WHERE id = $1`,
    [Number(contratoId), d.tipo, d.tipo === 'ett' ? d.ettNombre : null, d.alta, d.baja || null,
     d.baja ? d.causa : null, d.baja ? (d.motivo || null) : null, d.jornadaHoras || null, usuarioId || null, !!confirma]);
}

/** Le pone la baja a un contrato. */
async function cerrarContrato(cli, contratoId, { fecha, causa, motivo }, { usuarioId } = {}) {
  await cli.query(
    `UPDATE sede_contrato SET baja = $2::date, causa_baja = $3, motivo_baja = $4, actualizado_por = $5, actualizado_at = now()
      WHERE id = $1`, [Number(contratoId), fecha, causa, motivo || null, usuarioId || null]);
}

/** Le quita la baja a un contrato (una baja programada que no va). */
async function reabrirContrato(cli, contratoId, { usuarioId } = {}) {
  await cli.query(
    `UPDATE sede_contrato SET baja = NULL, causa_baja = NULL, motivo_baja = NULL, actualizado_por = $2, actualizado_at = now()
      WHERE id = $1`, [Number(contratoId), usuarioId || null]);
}

/**
 * SUS AUSENCIAS NO PASAN DE SU CONTRATO (23/12/2026), como al dar de baja en
 * Madrid: la baja médica abierta de quien se va acaba con el contrato, y las
 * vacaciones que tenía para después se quitan. Sin esto, quien vuelve meses más
 * tarde seguiría de baja. Solo con contratos que ya han acabado (una baja
 * programada se puede cancelar), y no si el siguiente empieza al otro día (de
 * ETT a propia). Lo que cubre otro contrato, de aquí o de Madrid, no se toca.
 */
async function cerrarSituaciones(cli, id) {
  await cli.query(
    `UPDATE conductor_estado_hist h SET hasta = k.baja
       FROM sede_contrato k
      WHERE h.conductor_id = $1 AND k.conductor_id = $1 AND k.baja < ${HOY}
        AND h.desde BETWEEN k.alta AND k.baja AND (h.hasta IS NULL OR h.hasta > k.baja)
        AND NOT EXISTS (SELECT 1 FROM sede_contrato s WHERE s.conductor_id = $1 AND s.alta = k.baja + 1)`, [Number(id)]);
  await cli.query(
    `DELETE FROM conductor_estado_hist h
      WHERE h.conductor_id = $1
        AND EXISTS (SELECT 1 FROM sede_contrato k WHERE k.conductor_id = $1 AND k.baja < ${HOY} AND k.baja < h.desde)
        AND NOT EXISTS (SELECT 1 FROM sede_contrato s WHERE s.conductor_id = $1 AND s.alta <= h.desde AND (s.baja IS NULL OR s.baja >= h.desde))
        AND NOT EXISTS (SELECT 1 FROM conductor_periodo_empleo p WHERE p.conductor_id = $1 AND p.alta <= h.desde AND (p.baja IS NULL OR p.baja >= h.desde))`,
    [Number(id)]);
}

/** Enlaza una cuenta de BOLT de la sede a una ficha. */
async function enlazar(cli, id, driverUuid, { usuarioId, origen = 'manual' } = {}, sede = SEDE) {
  await cli.query(
    `INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen, creado_por) VALUES ($1, $2, $3, $4, $5)`,
    [String(driverUuid), sede, Number(id), origen, usuarioId || null]);
}

/** La suelta. */
async function soltar(cli, id, driverUuid, sede = SEDE) {
  const r = await cli.query(
    `DELETE FROM sede_conductor_bolt WHERE driver_uuid = $1 AND conductor_id = $2 AND sede = $3`,
    [String(driverUuid), Number(id), sede]);
  return r.rowCount;
}

/**
 * Todo lo que hace falta para casar las filas de un Excel con las fichas: cada
 * persona de la sede con su DNI y su teléfono, y cada cuenta de BOLT de la sede
 * con su nombre, su teléfono y su ficha.
 */
async function paraCasar(sede = SEDE) {
  const [gente, cuentas] = await Promise.all([
    db.consulta(
      `WITH gente AS (${GENTE}), con AS (${CONTRATO_QUE_MANDA})
       SELECT c.id, ${NOMBRE} AS nombre, ${NOMBRE_LEGAL} AS nombre_legal, c.nombre AS nombre_pila, c.apellidos, c.nombre_bolt,
              c.sede, c.dni_nie, t.sufijo9::text AS tel9, t.e164 AS telefono,
              k.id AS contrato_id, k.tipo, k.ett_nombre, ${FECHA('k.alta')} AS alta, ${FECHA('k.baja')} AS baja,
              k.causa_baja, k.jornada_horas::float AS jornada_horas, k.fechas_de_bolt
         FROM gente g JOIN conductor c ON c.id = g.id
         LEFT JOIN conductor_telefono t ON t.conductor_id = c.id AND t.principal AND t.vigente_hasta IS NULL
         LEFT JOIN con k ON k.conductor_id = c.id`, [sede]),
    db.consulta(
      `SELECT ce.externo_id AS driver_uuid, ce.externo_nombre AS nombre, ce.externo_sufijo9::text AS tel9, l.conductor_id
         FROM conductor_externo ce
         JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = $1
         LEFT JOIN sede_conductor_bolt l ON l.driver_uuid = ce.externo_id
        WHERE ce.sistema = 'bolt'`, [sede]),
  ]);
  return { gente: gente.rows, cuentas: cuentas.rows };
}

/** Las fichas enteras de unos ids (para comparar lo que trae un Excel con lo que hay). */
async function fichas(ids) {
  if (!ids || !ids.length) return [];
  const r = await db.consulta(
    `SELECT c.*, ${FECHA('c.fecha_nacimiento')} AS fecha_nacimiento, ${NOMBRE} AS nombre_completo, t.e164 AS telefono
       FROM conductor c
       LEFT JOIN conductor_telefono t ON t.conductor_id = c.id AND t.principal AND t.vigente_hasta IS NULL
      WHERE c.id = ANY($1::bigint[])`, [ids.map(Number)]);
  return r.rows;
}

/** Los teléfonos y DNI de TODAS las fichas (de cualquier sede), para no repetirlos al crear. */
async function todosLosChoques() {
  const [dnis, tels] = await Promise.all([
    db.consulta(`SELECT c.id, ${NOMBRE} AS nombre, c.sede, upper(regexp_replace(c.dni_nie, '[\\s.-]', '', 'g')) AS dni
                   FROM conductor c WHERE NOT c.es_centinela AND COALESCE(btrim(c.dni_nie), '') <> ''`),
    db.consulta(`SELECT c.id, ${NOMBRE} AS nombre, c.sede, t.sufijo9::text AS tel9
                   FROM conductor_telefono t JOIN conductor c ON c.id = t.conductor_id WHERE t.vigente_hasta IS NULL`),
  ]);
  return { dnis: dnis.rows, tels: tels.rows };
}

/**
 * TODAS las cuentas de BOLT de la sede (las de sus empresas), enlazadas a una
 * ficha o no, con su estado y su última actividad (15/12/2026, la IA del
 * desarrollador: cuentas_bolt). La ficha es la de `sede_conductor_bolt`; la
 * actividad, el último cambio de estado de `sede_bolt_state_log`. Los mismos
 * filtros que la de Madrid (Conductores/cazamiento.repo.cuentasBolt). Sin
 * uuid, teléfono ni correo. → { resumen: [{ estado, n, padron }], cuentas, total }
 */
async function cuentasBolt({ estado = null, enlazada = null, buscar = null, limite = 50 } = {}, sede = SEDE) {
  const [resumen, lista] = await Promise.all([
    db.consulta(
      `SELECT ce.estado_externo AS estado, count(*)::int AS n,
              to_char(max(ce.visto_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS padron
         FROM conductor_externo ce
         JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = $1
        WHERE ce.sistema = 'bolt'
        GROUP BY 1 ORDER BY 2 DESC`, [sede]),
    db.consulta(
      `SELECT ce.id AS cuenta_id, ce.externo_nombre AS nombre_bolt, ce.estado_externo AS estado,
              l.conductor_id, CASE WHEN l.conductor_id IS NOT NULL THEN ${NOMBRE} END AS ficha_nombre,
              to_char(u.ultimo AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS ultima_actividad,
              to_char(ce.visto_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS visto,
              count(*) OVER ()::int AS total
         FROM conductor_externo ce
         JOIN flota f ON f.company_id = ce.bolt_company_id AND f.sede = $1
         LEFT JOIN sede_conductor_bolt l ON l.driver_uuid = ce.externo_id
         LEFT JOIN conductor c ON c.id = l.conductor_id
         LEFT JOIN LATERAL (SELECT max(x.ocurrido_at) AS ultimo FROM sede_bolt_state_log x WHERE x.driver_uuid = ce.externo_id) u ON true
        WHERE ce.sistema = 'bolt'
          AND ($2::text IS NULL OR ce.estado_externo = $2)
          AND ($3::boolean IS NULL OR (l.conductor_id IS NOT NULL) = $3)
          AND ($4::text IS NULL OR unaccent(lower(ce.externo_nombre)) LIKE '%' || unaccent(lower($4)) || '%')
        ORDER BY u.ultimo DESC NULLS LAST, ce.externo_nombre
        LIMIT $5`,
      [sede, estado, enlazada, buscar ? String(buscar).trim() : null, limite]),
  ]);
  return { resumen: resumen.rows, cuentas: lista.rows, total: lista.rows.length ? lista.rows[0].total : 0 };
}

module.exports = {
  porTelefono, duenoDocumento, fichasPorDni, docsQueFaltan, plazasDeHoy, historial,
  SEDE, hayTablas,
  lista, persona, contratos, contrato, contratoAbierto, periodosMadrid, cuentasDe, plazasDe,
  cuentasLibres, cuentaDeLaSede, choques, paraCasar, todosLosChoques, fichas,
  crearFicha, abrirContrato, cambiarContrato, cerrarContrato, reabrirContrato, cerrarSituaciones, enlazar, soltar,
  cuentasBolt,
};
