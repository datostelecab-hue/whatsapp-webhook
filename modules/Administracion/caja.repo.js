// ============================================================
// LA CAJA — el SQL (ítem 12, db/314)
// ============================================================
// Solo la caja de Madrid (recaudacion_movimiento): Barcelona tiene la suya.
'use strict';

const db = require('../../services/db');

const q = (cli, sql, p) => (cli ? cli.query(sql, p) : db.consulta(sql, p));
const madrid = c => `to_char(${c} AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI')`;
const usuarioDe = a => `NULLIF(btrim(COALESCE(${a}.nombre, '') || ' ' || COALESCE(${a}.apellidos, '')), '')`;

async function hayTabla() {
  const r = await db.consulta(`SELECT to_regclass('public.caja_arqueo') IS NOT NULL AS hay`);
  return r.rows[0].hay;
}

/** ¿Está ya la columna de quién recibió (db/314)? */
let _receptor = null;
async function hayReceptor() {
  if (_receptor === true) return true;
  const r = await db.consulta(
    `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                     WHERE table_name = 'recaudacion_movimiento' AND column_name = 'recibido_por') AS hay`);
  _receptor = r.rows[0].hay ? true : null;
  return !!r.rows[0].hay;
}

/** Un cobro, con todo lo que lleva su comprobante. */
async function movimiento(id) {
  const conReceptor = await hayReceptor();
  const r = await db.consulta(
    `SELECT m.id::text AS id, to_char(m.fecha, 'YYYY-MM-DD') AS fecha, m.tipo, m.importe::float AS importe, m.desglose,
            m.observacion, m.anulado_at IS NOT NULL AS anulado, ${madrid('m.creado_at')} AS apuntado,
            m.conductor_id::text AS conductor_id,
            btrim(c.nombre || ' ' || COALESCE(c.apellidos, '')) AS conductor, c.dni_nie,
            ${usuarioDe('u')} AS apuntado_por,
            ${conReceptor ? usuarioDe('rc') : 'NULL::text'} AS recibido_por
       FROM recaudacion_movimiento m
       LEFT JOIN conductor c ON c.id = m.conductor_id
       LEFT JOIN usuario u ON u.id = m.usuario_id
       ${conReceptor ? 'LEFT JOIN usuario rc ON rc.id = m.recibido_por' : ''}
      WHERE m.id = $1`, [Number(id)]);
  return r.rows[0] || null;
}

/** El último conteo que vale (de cualquier tipo). */
async function ultimo(cli) {
  const r = await q(cli,
    `SELECT id::text AS id, tipo, to_char(fecha, 'YYYY-MM-DD') AS fecha, contado_at
       FROM caja_arqueo WHERE estado <> 'anulado' ORDER BY contado_at DESC LIMIT 1`, []);
  return r.rows[0] || null;
}

/** El último del lunes que vale (para saber si quien firma recibió efectivo esa semana). */
async function ultimoSemanal(cli) {
  const r = await q(cli,
    `SELECT contado_at FROM caja_arqueo WHERE tipo = 'semanal' AND estado <> 'anulado' ORDER BY contado_at DESC LIMIT 1`, []);
  return r.rows[0] ? r.rows[0].contado_at : null;
}

/** Lo cobrado en mano (sin anular) apuntado después de `desde`. */
async function recaudadoDesde(cli, desde) {
  const r = await q(cli,
    `SELECT COALESCE(sum(importe), 0)::float AS total, count(*)::int AS n
       FROM recaudacion_movimiento
      WHERE tipo = 'presencial' AND anulado_at IS NULL AND creado_at > $1::timestamptz`, [desde]);
  return r.rows[0];
}

/** ¿Alguno de estos usuarios recibió efectivo después de `desde`? */
async function recibieron(cli, usuarioIds, desde) {
  if (!usuarioIds.length || !await hayReceptor()) return false;
  const r = await q(cli,
    `SELECT EXISTS (SELECT 1 FROM recaudacion_movimiento
                     WHERE tipo = 'presencial' AND anulado_at IS NULL AND recibido_por = ANY($1::int[])
                       AND creado_at > $2::timestamptz) AS si`, [usuarioIds.map(Number), desde]);
  return r.rows[0].si;
}

async function insertar(cli, x) {
  const r = await q(cli,
    `INSERT INTO caja_arqueo (tipo, fecha, contado, desglose, recaudado, atesorado, fondo, disponible, diferencia, nota,
                              contado_por, requiere_testigo, estado)
     VALUES ($1, $2::date, $3, $4::jsonb, $5, $6, $7, $8, $9, $10, $11, $12, 'contado')
     RETURNING id::text AS id`,
    [x.tipo, x.fecha, x.contado, x.desglose ? JSON.stringify(x.desglose) : null, x.recaudado, x.atesorado, x.fondo,
     x.disponible, x.diferencia, x.nota || null, x.contadoPor || null, !!x.requiereTestigo]);
  return r.rows[0].id;
}

const CAMPOS = new Set(['estado', 'firmado_por', 'firmado_at', 'testigo_por', 'testigo_externo', 'testigo_at', 'testigo_apuntado_por',
  'validado_externo', 'validado_at', 'validado_apuntado_por', 'anulado_at', 'anulado_por', 'anulado_motivo', 'nota']);
async function cambiar(cli, id, cambios) {
  const claves = Object.keys(cambios).filter(k => CAMPOS.has(k));
  if (!claves.length) return;
  const valores = [];
  const sets = claves.map(k => {
    if (cambios[k] === 'now') return `${k} = now()`;
    valores.push(cambios[k]);
    return `${k} = $${valores.length + 1}`;
  });
  await q(cli, `UPDATE caja_arqueo SET ${sets.join(', ')} WHERE id = $1`, [String(id), ...valores]);
}

const SELECT = `
  SELECT a.id::text AS id, a.tipo, to_char(a.fecha, 'YYYY-MM-DD') AS fecha, a.contado::float AS contado, a.desglose,
         a.recaudado::float AS recaudado, a.atesorado::float AS atesorado, a.fondo::float AS fondo,
         a.disponible::float AS disponible, a.diferencia::float AS diferencia, a.nota,
         ${madrid('a.contado_at')} AS contado_el, ${usuarioDe('uc')} AS contado_por_nombre, a.contado_por,
         ${madrid('a.firmado_at')} AS firmado_el, ${usuarioDe('uf')} AS firmado_por_nombre,
         a.requiere_testigo, ${madrid('a.testigo_at')} AS testigo_el,
         COALESCE(${usuarioDe('ut')}, a.testigo_externo) AS testigo, a.testigo_externo,
         a.validado_externo, ${madrid('a.validado_at')} AS validado_el, ${usuarioDe('uv')} AS validado_apuntado_por_nombre,
         a.estado, ${madrid('a.anulado_at')} AS anulado_el, ${usuarioDe('un')} AS anulado_por_nombre, a.anulado_motivo
    FROM caja_arqueo a
    LEFT JOIN usuario uc ON uc.id = a.contado_por
    LEFT JOIN usuario uf ON uf.id = a.firmado_por
    LEFT JOIN usuario ut ON ut.id = a.testigo_por
    LEFT JOIN usuario uv ON uv.id = a.validado_apuntado_por
    LEFT JOIN usuario un ON un.id = a.anulado_por`;

async function lista() {
  const r = await db.consulta(`${SELECT} ORDER BY a.contado_at DESC LIMIT 200`);
  return r.rows;
}

async function porId(id, cli) {
  const r = await q(cli, `${SELECT} WHERE a.id = $1`, [String(id)]);
  return r.rows[0] || null;
}

/** ¿Ya hay un conteo de este tipo ese día? */
async function yaContado(cli, tipo, fecha) {
  const r = await q(cli, `SELECT id::text AS id FROM caja_arqueo WHERE tipo = $1 AND fecha = $2::date AND estado <> 'anulado'`, [tipo, fecha]);
  return r.rows[0] ? r.rows[0].id : null;
}

/** El número del menú: los que esperan firma (o testigo, o la validación de Angie). */
async function porFirmar() {
  const r = await db.consulta(`SELECT count(*)::int AS n FROM caja_arqueo WHERE estado = 'contado'`);
  return r.rows[0].n;
}

module.exports = { hayTabla, hayReceptor, movimiento, ultimo, ultimoSemanal, recaudadoDesde, recibieron, insertar, cambiar, lista, porId, yaContado, porFirmar };
