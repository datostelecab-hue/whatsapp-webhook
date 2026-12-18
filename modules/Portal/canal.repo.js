// ============================================================
// EL CANAL DE CADA CONDUCTOR — lo que se lee de la base (db/333)
// ============================================================
// La regla está en canal.service.js; aquí solo las consultas.
'use strict';

const db = require('../../services/db');
const sedeFicha = require('../../services/repo/sedeFicha');

/** Los contratos de Madrid de esas fichas (todos, también los cerrados), para ver desde cuándo trabaja sin cortes. */
async function periodos(ids) {
  const r = await db.consulta(
    `SELECT e.conductor_id::text AS id, to_char(e.alta, 'YYYY-MM-DD') AS alta, to_char(e.baja, 'YYYY-MM-DD') AS baja
       FROM conductor_periodo_empleo e
      WHERE e.conductor_id = ANY($1::bigint[]) AND e.alta IS NOT NULL
      ORDER BY e.conductor_id, e.alta`, [ids]);
  return r.rows;
}

/** La ficha de Madrid de ese teléfono (el vigente, por sus 9 últimas cifras), o null. */
async function porTelefono(telefono) {
  const t = String(telefono || '').replace(/\D/g, '');
  if (t.length < 9) return null;
  const r = await db.consulta(
    `SELECT t.conductor_id::text AS id, btrim(c.nombre) AS nombre
       FROM conductor_telefono t
       JOIN conductor c ON c.id = t.conductor_id
      WHERE t.vigente_hasta IS NULL AND t.sufijo9 = right($1, 9) AND NOT c.es_centinela${await sedeFicha.deMadrid('c')}
      LIMIT 1`, [t]);
  return r.rows[0] || null;
}

/**
 * Cómo está cada ficha con el portal: si puede entrar (DNI y correo), si ha
 * entrado alguna vez, cuándo fue la última, y si tiene los avisos activados con
 * la sesión abierta.
 */
async function estado(ids) {
  const sql = conAvisos => `
    SELECT c.id::text AS id,
           (NULLIF(btrim(c.dni_nie), '') IS NOT NULL) AS con_dni,
           (NULLIF(btrim(c.email), '') IS NOT NULL)   AS con_correo,
           ses.ultima_at, ses.viva,
           ${conAvisos ? `EXISTS (SELECT 1 FROM portal_push_suscripcion p
                     JOIN portal_sesion s ON s.id = p.sesion_id AND s.cerrada_at IS NULL AND s.caduca_at > now()
                    WHERE p.conductor_id = c.id AND p.baja_at IS NULL)` : 'FALSE'} AS avisos
      FROM conductor c
      LEFT JOIN LATERAL (
        SELECT max(s.ultima_at) AS ultima_at,
               bool_or(s.cerrada_at IS NULL AND s.caduca_at > now()) AS viva
          FROM portal_sesion s WHERE s.conductor_id = c.id) ses ON TRUE
     WHERE c.id = ANY($1::bigint[])`;
  try {
    return (await db.consulta(sql(true), [ids])).rows;
  } catch (e) {
    // Sin db/333 todavía (42P01: no existe la tabla): sin avisos, lo demás igual.
    if (e.code !== '42P01') throw e;
    return (await db.consulta(sql(false), [ids])).rows;
  }
}

module.exports = { periodos, porTelefono, estado };
