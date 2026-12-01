// ============================================================
// DENTRO O FUERA DE LA M-30, CADA RATO (db/315, 01/12/2026)
// ============================================================
// Camilo: las tarjetas de «Mis horas» del portal parten la espera en «en la
// M-30» y «fuera de la M-30». Para eso hay que saber dónde estaba cada
// conductor en cada momento, y hasta hoy no se guardaba ninguna posición con su
// hora (fv_posicion es solo la última de cada coche). Camilo: guardarla desde ya.
//
//   · DE DÓNDE: el directo de la API v2 (enLinea.js, getOnlineDrivers cada 5 s)
//     trae la posición de cada conductor conectado. Con el polígono de la M-30
//     (modules/Mapa/m30.js) se sabe si está dentro.
//   · QUÉ SE GUARDA: no un punto por minuto (~78.000 filas al día), sino cada
//     RATO seguido dentro o fuera (`conductor_m30`): una fila al conectarse,
//     otra cada vez que entra o sale, y se cierra al desconectarse. Es lo que
//     hace falta para partir la espera y ocupa mil veces menos.
//   · CUÁNDO SE CIERRA: al cruzar (en la vuelta en que se le ve al otro lado) o
//     cuando deja de verse HUECO_MS (se desconectó, o la v2 dejó de contestar):
//     entonces se cierra donde se le vio por última vez, no se estira.
//   · `visto_at` se guarda una vez por minuto (no en cada vuelta de 5 s): un
//     rato abierto puede llevar hasta un minuto de retraso en la base, y quien
//     lee lo da por vivo si se le vio hace menos de HUECO_MS.
//
// Sin db/315 no hace nada (se vuelve a mirar cada diez minutos). Se apaga con
// M30_CONDUCTOR=off.
'use strict';

const db = require('../db');
const { dentroDeM30 } = require('../../modules/Mapa/m30');

const HUECO_MS = 3 * 60 * 1000;
const GUARDAR_VISTO_MS = 60 * 1000;

/**
 * UNA VUELTA, pura. `estado`: Map(uuid → { dentro, desde, visto }) de los ratos
 * abiertos; `vistos`: [{ uuid, dentro (true|false|null) }] de esta vuelta, en
 * el instante `at` (ms). → { estado (el nuevo), cerrar: [{ uuid, hasta }],
 * abrir: [{ uuid, dentro, desde }], seguir: [uuid] }
 */
function paso(estado, vistos, at, { hueco = HUECO_MS } = {}) {
  const nuevo = new Map(estado);
  const cerrar = [], abrir = [], seguir = [];
  const aqui = new Set();
  for (const v of vistos || []) {
    if (!v || !v.uuid || v.dentro == null) continue;   // sin posición buena: como si no se le viera
    if (aqui.has(v.uuid)) continue;
    aqui.add(v.uuid);
    const prev = nuevo.get(v.uuid);
    const seguido = prev && at - prev.visto <= hueco;
    if (seguido && prev.dentro === v.dentro) {
      nuevo.set(v.uuid, { ...prev, visto: at });
      seguir.push(v.uuid);
      continue;
    }
    // Cruzó la M-30 (se cierra aquí) o vuelve tras un hueco (se cierra donde se le vio).
    if (prev) cerrar.push({ uuid: v.uuid, hasta: seguido ? at : prev.visto });
    abrir.push({ uuid: v.uuid, dentro: v.dentro, desde: at });
    nuevo.set(v.uuid, { dentro: v.dentro, desde: at, visto: at });
  }
  // Los que ya no salen: pasado el hueco, se cierran donde se les vio por última vez.
  for (const [uuid, prev] of estado) {
    if (aqui.has(uuid) || at - prev.visto <= hueco) continue;
    cerrar.push({ uuid, hasta: prev.visto });
    nuevo.delete(uuid);
  }
  return { estado: nuevo, cerrar, abrir, seguir };
}

// ── Con la base ────────────────────────────────────────────────────────────
let hayTabla = null, miradoTabla = 0;
let memoria = null;          // Map(uuid → { id, dentro, desde, visto }) de los ratos abiertos
let vistoGuardado = 0;
let enCurso = false;

async function tabla() {
  if (hayTabla === true) return true;
  if (hayTabla === false && Date.now() - miradoTabla < 10 * 60 * 1000) return false;
  miradoTabla = Date.now();
  try { hayTabla = (await db.consulta(`SELECT to_regclass('public.conductor_m30') IS NOT NULL AS hay`)).rows[0].hay; }
  catch (_) { hayTabla = false; }
  return hayTabla;
}

async function cargarAbiertos() {
  const r = await db.consulta(
    `SELECT id::text AS id, conductor_uuid AS uuid, dentro,
            extract(epoch FROM desde) * 1000 AS desde, extract(epoch FROM visto_at) * 1000 AS visto
       FROM conductor_m30 WHERE hasta IS NULL`);
  return new Map(r.rows.map(x => [x.uuid, { id: x.id, dentro: x.dentro, desde: Number(x.desde), visto: Number(x.visto) }]));
}

/**
 * Apunta una vuelta del directo. `conductores`: los de la lista de la v2 que
 * vale ([{ uuid, lat, lng }]); `at`: la hora de esa lista (ms). Nunca lanza:
 * un fallo aquí no puede tumbar el directo.
 */
async function apuntar(conductores, at = Date.now()) {
  if (process.env.M30_CONDUCTOR === 'off' || enCurso) return null;
  enCurso = true;
  try {
    if (!(await tabla())) return null;
    if (!memoria) memoria = await cargarAbiertos();
    const vistos = (conductores || []).map(c => ({
      uuid: c && c.uuid ? String(c.uuid) : null,
      dentro: c && Number.isFinite(Number(c.lat)) && Number.isFinite(Number(c.lng)) && !(Number(c.lat) === 0 && Number(c.lng) === 0)
        ? dentroDeM30(Number(c.lat), Number(c.lng)) : null,
    }));
    const estado = new Map([...memoria].map(([u, x]) => [u, { dentro: x.dentro, desde: x.desde, visto: x.visto }]));
    const r = paso(estado, vistos, at);
    // Primero se cierra (el índice único deja un solo rato abierto por cuenta) y luego se abre.
    for (const c of r.cerrar) {
      const m = memoria.get(c.uuid);
      if (m && m.id) {
        await db.consulta(
          `UPDATE conductor_m30 SET hasta = GREATEST(desde, to_timestamp($2 / 1000.0)),
                  visto_at = GREATEST(visto_at, to_timestamp($2 / 1000.0))
            WHERE id = $1 AND hasta IS NULL`, [m.id, c.hasta]);
      }
      memoria.delete(c.uuid);
    }
    for (const a of r.abrir) {
      try {
        const ins = await db.consulta(
          `INSERT INTO conductor_m30 (conductor_uuid, dentro, desde, visto_at)
           VALUES ($1, $2, to_timestamp($3 / 1000.0), to_timestamp($3 / 1000.0)) RETURNING id::text AS id`,
          [a.uuid, a.dentro, a.desde]);
        memoria.set(a.uuid, { id: ins.rows[0].id, dentro: a.dentro, desde: a.desde, visto: a.desde });
      } catch (e) {
        // Otra instancia (un despliegue) ya le abrió uno: se relee todo en la vuelta siguiente.
        if (e.code === '23505') { memoria = null; return null; }
        throw e;
      }
    }
    r.seguir.forEach(u => { const m = memoria.get(u); if (m) m.visto = at; });
    // `visto_at`, una vez por minuto y de todos a la vez.
    if (at - vistoGuardado >= GUARDAR_VISTO_MS && memoria.size) {
      vistoGuardado = at;
      const filas = [...memoria.values()].filter(m => m.id);
      await db.consulta(
        `UPDATE conductor_m30 c SET visto_at = GREATEST(c.visto_at, to_timestamp(v.ms / 1000.0))
           FROM unnest($1::bigint[], $2::double precision[]) AS v(id, ms)
          WHERE c.id = v.id AND c.hasta IS NULL`,
        [filas.map(m => m.id), filas.map(m => m.visto)]);
    }
    return { abiertos: memoria.size, cerrados: r.cerrar.length, nuevos: r.abrir.length };
  } catch (e) {
    console.error('⚠️  [M-30] No se pudo apuntar la vuelta:', e.message);
    memoria = null;          // se relee de la base en la siguiente
    return null;
  } finally {
    enCurso = false;
  }
}

/**
 * Los ratos dentro y fuera de la M-30 de unas cuentas entre dos instantes:
 * [{ ini, fin, dentro }] (ms), recortados. Un rato abierto llega hasta ahora si
 * se le vio hace menos de HUECO_MS; si no, hasta la última vez que se le vio.
 */
async function ratosDe(uuids, iniMs, finMs) {
  if (!Array.isArray(uuids) || !uuids.length || !(finMs > iniMs) || !(await tabla())) return [];
  const r = await db.consulta(
    `SELECT dentro, extract(epoch FROM desde) * 1000 AS a,
            extract(epoch FROM COALESCE(hasta,
              CASE WHEN visto_at >= now() - ($4::int * interval '1 millisecond') THEN now() ELSE visto_at END)) * 1000 AS b
       FROM conductor_m30
      WHERE conductor_uuid = ANY($1::text[]) AND desde < to_timestamp($3 / 1000.0)
        AND COALESCE(hasta, visto_at + ($4::int * interval '1 millisecond')) > to_timestamp($2 / 1000.0)`,
    [uuids.map(String), iniMs, finMs, HUECO_MS]);
  return r.rows.map(x => ({ ini: Math.max(Number(x.a), iniMs), fin: Math.min(Number(x.b), finMs), dentro: !!x.dentro }))
    .filter(x => x.fin > x.ini);
}

/** Solo para las pruebas: vuelve a empezar como recién arrancado. */
function _reiniciar() { memoria = null; hayTabla = null; miradoTabla = 0; vistoGuardado = 0; enCurso = false; }

module.exports = { paso, apuntar, ratosDe, HUECO_MS, _reiniciar };
