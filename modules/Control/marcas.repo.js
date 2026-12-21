// ============================================================
// LAS MARCAS DEL DÍA DE UN CONDUCTOR: «NO SALDRÁ» Y «TRAZA POR SLACK»
// ============================================================
// Dos cosas que Control apunta de una persona en una jornada y que no son una
// llamada (db/170):
//
//   · NO SALDRÁ — por qué no va a salir: uno de seis motivos y un comentario
//     obligatorio. Con eso ya se sabe lo que pasa, así que el cockpit le quita
//     las alertas de horas («No llegará») y las campañas dejan de llamarle.
//
//   · TRAZA POR SLACK — en qué canales de Slack de la empresa se dejó constancia
//     (uno o varios, db/171). Es solo la marca: el ERP no escribe en Slack.
//
// UNA vigente por conductor y jornada (lo vigila el índice). Marcar otra vez
// anula la anterior y escribe la nueva; quitar es anular. No se borra nada.
// Desde db/335 el «No saldrá» es UNO por conductor, jornada y sede: cada
// Control marca y quita el suyo.

const db = require('../../services/db');
// La sede de cada «No saldrá» (db/335): la misma regla que las llamadas, y el
// mismo aviso mientras falte la migración.
const { SEDE_MADRID, FALTA_DB335, modoSede } = require('../../services/repo/llamadas');

// Los motivos viven también en el CHECK de `control_no_sale`: si se añade uno
// aquí, hay que añadirlo allí. El orden es el de la pantalla.
const MOTIVOS_NO_SALE = [
  { codigo: 'error_planificacion',     etiqueta: 'Error de planificación' },
  { codigo: 'asuntos_propios',         etiqueta: 'Asuntos propios' },
  { codigo: 'baja_sin_justificar',     etiqueta: 'Baja médica sin justificar' },
  { codigo: 'baja_justificada',        etiqueta: 'Baja médica justificada' },
  { codigo: 'herramientas_auxiliares', etiqueta: 'Herramientas auxiliares' },
  { codigo: 'caso_especifico',         etiqueta: 'Caso específico' },
];
const ETQ_MOTIVO = Object.fromEntries(MOTIVOS_NO_SALE.map(m => [m.codigo, m.etiqueta]));

// «DE BAJA EN LA EMPRESA» (19/10/2026). Camilo, con Carlos Julio Carrera Mojica:
// «le dieron de baja hoy y sale así en control» (NO HA SALIDO). La baja corta su
// plaza a la fecha de baja INCLUIDA, así que ese día sigue en el cuadrante; y
// eso se deja así (lo eligió él: «Solo que Control no le persiga»). Control lo
// sabe por el contrato, como Plantilla: quien ese día ya no tiene contrato
// vigente lleva un «No saldrá» AUTOMÁTICO con este motivo. Con eso sale aparte,
// sin «No llegará», y las campañas no le llaman. No está en el CHECK de
// `control_no_sale` ni en la lista de arriba a propósito: no se apunta a mano,
// y desde Control no se quita (es su contrato: se cambia en Plantilla).
const MOTIVO_BAJA = { codigo: 'baja_empresa', etiqueta: 'De baja en la empresa' };

// LOS CANALES DE SLACK DE LA EMPRESA, con su nombre EXACTO (también el «13-
// insidencias», que se escribe así en Slack: corregirlo aquí sería apuntar a un
// canal que no existe). Fuera queda `datos`, que es privado de Camilo. Sin CHECK
// de lista en la base a propósito: un canal nuevo es una línea aquí.
const CANALES_SLACK = [
  '1-general-telecab',
  '2-altas-de-empresas',
  '3-bajas-de-empresa',
  '4-bajas-medicas',
  '5-cambios-turnos-contratos',
  '6-nominas',
  '7-vacaciones',
  '8-seleccion-vacantes',
  '9-rrhh',
  '10-planificacion-de-trafico',
  '11-control-de-trafico',   // 01/10/2026: era «control-de-trafico», sin número
  '12-gestion-de-flota',
  '13-insidencias-coches-conductores',
  '14-taller-soporte',
];

// Antes de aplicar db/170 las tablas no existen: el cockpit sigue saliendo,
// sin marcas, en vez de caerse.
const sinTabla = e => e && e.code === '42P01';

/**
 * Las marcas VIGENTES de una jornada: { noSale: Map(cid → {...}), slack: Map(cid → {...}) }.
 *
 * Con `sede` (21/12/2026, db/335): el «No saldrá» de esa sede. Sin ella, Madrid,
 * que es lo de siempre. La traza por Slack es solo de Madrid: otra sede, vacía.
 */
async function delDia(dia, { sede = SEDE_MADRID } = {}) {
  const sedeNorm = String(sede || '').trim().toLowerCase() || SEDE_MADRID;
  const esMadrid = sedeNorm === SEDE_MADRID;
  const modo = await modoSede('control_no_sale', sedeNorm);
  // Las dos por separado: si una falla, la otra sale igual. El «No saldrá»
  // decide alertas, y no puede desaparecer porque la de Slack no se lea.
  const sinNada = e => { if (sinTabla(e)) return { rows: [] }; throw e; };
  const slackSql = col =>
    `SELECT s.id, s.conductor_id, ${col} AS canales, s.creado_at,
            to_char(s.creado_at AT TIME ZONE 'Europe/Madrid', 'HH24:MI') AS hora,
            COALESCE(u.nombre, '') AS quien
       FROM control_traza_slack s
       LEFT JOIN usuario u ON u.id = s.usuario_id
      WHERE s.dia_operativo = $1::date AND s.quitado_at IS NULL`;
  // Quien ese día ya no tiene contrato vigente: su último periodo cerró en esa
  // fecha o antes, y no hay otro abierto. Con quién dio la baja y cuándo, de la
  // auditoría (la misma cuenta que la ficha de Plantilla).
  const bajasSql = `
    SELECT c.id AS conductor_id, to_char(p.baja, 'DD/MM/YYYY') AS baja, COALESCE(p.motivo_baja, '') AS motivo,
           quien.nombre AS quien, to_char(quien.cambiado_at AT TIME ZONE 'Europe/Madrid', 'DD/MM HH24:MI') AS puesta
      FROM conductor c
      JOIN LATERAL (SELECT baja, motivo_baja FROM conductor_periodo_empleo
                     WHERE conductor_id = c.id ORDER BY alta DESC LIMIT 1) p ON TRUE
      LEFT JOIN LATERAL (
        SELECT btrim(u.nombre || ' ' || COALESCE(u.apellidos, '')) AS nombre, cc.cambiado_at
          FROM cambio_campo cc JOIN usuario u ON u.id = cc.usuario_id
         WHERE cc.tabla = 'conductor' AND cc.registro_id = c.id AND cc.campo = 'baja'
           AND left(cc.valor_ahora, 10) = to_char(p.baja, 'YYYY-MM-DD')
         ORDER BY cc.cambiado_at DESC LIMIT 1) quien ON TRUE
     WHERE NOT c.es_centinela AND p.baja IS NOT NULL AND p.baja <= $1::date
       AND NOT EXISTS (SELECT 1 FROM conductor_periodo_empleo x
                        WHERE x.conductor_id = c.id AND x.alta <= $1::date AND (x.baja IS NULL OR x.baja > $1::date))`;
  // LA MISMA REGLA EN OTRA SEDE (21/12/2026), sobre sus contratos (v_empleo,
  // db/331): su último contrato EN ESA SEDE cerró ese día o antes y no tiene
  // otro abierto allí. Sin «quién la dio»: el libro de `cambio_campo` es de la
  // ficha de Madrid.
  const bajasSedeSql = `
    SELECT p.conductor_id, to_char(p.baja, 'DD/MM/YYYY') AS baja, COALESCE(p.motivo_baja, '') AS motivo,
           '' AS quien, '' AS puesta
      FROM (SELECT DISTINCT ON (e.conductor_id) e.conductor_id, e.baja, e.motivo_baja
              FROM v_empleo e
             WHERE e.sede = $2
             ORDER BY e.conductor_id, e.alta DESC) p
      JOIN conductor c ON c.id = p.conductor_id
     WHERE NOT c.es_centinela AND p.baja IS NOT NULL AND p.baja <= $1::date
       AND NOT EXISTS (SELECT 1 FROM v_empleo x
                        WHERE x.sede = $2 AND x.conductor_id = p.conductor_id
                          AND x.alta <= $1::date AND (x.baja IS NULL OR x.baja > $1::date))`;
  // El «No saldrá» apuntado a mano: con db/335, el de la sede; antes, Madrid
  // como siempre y otra sede ninguno.
  const noSaleSql = `
      SELECT n.id, n.conductor_id, n.motivo, n.comentario, n.turno, n.creado_at,
              to_char(n.creado_at AT TIME ZONE 'Europe/Madrid', 'HH24:MI') AS hora,
              COALESCE(u.nombre, '') AS quien
         FROM control_no_sale n
         LEFT JOIN usuario u ON u.id = n.usuario_id
        WHERE n.dia_operativo = $1::date AND n.anulado_at IS NULL${modo === 'columna' ? ' AND n.sede = $2' : ''}`;
  const vacio = Promise.resolve({ rows: [] });
  const [n, s, b] = await Promise.all([
    modo === 'nada' ? vacio
      : db.consulta(noSaleSql, modo === 'columna' ? [dia, sedeNorm] : [dia]).catch(sinNada),
    // Entre desplegar y aplicar db/171 la columna es todavía `canal`, de uno:
    // se lee como una lista de uno en vez de dejar la traza sin pintar.
    !esMadrid ? vacio
      : db.consulta(slackSql('s.canales'), [dia])
        .catch(e => (e && e.code === '42703' ? db.consulta(slackSql('ARRAY[s.canal]'), [dia]) : Promise.reject(e)))
        .catch(sinNada),
    // Si esto falla, el cockpit sale igual: solo se pierde la marca automática.
    (esMadrid ? db.consulta(bajasSql, [dia]) : db.consulta(bajasSedeSql, [dia, sedeNorm]))
      .catch(e => { console.error('⚠️  [MARCAS] bajas del día:', e.message); return { rows: [] }; }),
  ]);
  // Primero las automáticas de la baja; encima, las apuntadas a mano, que mandan.
  const noSale = new Map(b.rows.map(x => [String(x.conductor_id), {
    id: null, automatica: true, motivo: MOTIVO_BAJA.codigo, etiqueta: MOTIVO_BAJA.etiqueta,
    comentario: `Baja con fecha ${x.baja} en Plantilla${x.motivo ? ' · ' + x.motivo : ''}`,
    turno: '', at: null, hora: x.puesta || '', quien: x.quien || '',
  }]));
  n.rows.forEach(x => noSale.set(String(x.conductor_id), {
    id: String(x.id), motivo: x.motivo, etiqueta: ETQ_MOTIVO[x.motivo] || x.motivo,
    comentario: x.comentario, turno: x.turno || '', at: x.creado_at, hora: x.hora, quien: x.quien,
  }));
  return {
    noSale,
    slack: new Map(s.rows.map(x => [String(x.conductor_id), {
      id: String(x.id), canales: x.canales || [], at: x.creado_at, hora: x.hora, quien: x.quien,
    }])),
  };
}

/**
 * Escribe un «No saldrá». Si ya había uno vigente esa jornada, lo anula y lo sustituye.
 * Lleva su sede (db/335); sin ella, Madrid. Antes de db/335, otra sede no escribe.
 */
async function marcarNoSale({ conductorId, dia, turno, motivo, comentario, matricula, usuarioId, sede = SEDE_MADRID }) {
  const sedeNorm = String(sede || '').trim().toLowerCase() || SEDE_MADRID;
  const modo = await modoSede('control_no_sale', sedeNorm);
  if (modo === 'nada') throw new Error(FALTA_DB335);
  const conSede = modo === 'columna';
  return db.transaccion(async cli => {
    // Solo se sustituye el de SU sede (21/12/2026): una ficha de Madrid con
    // cuenta en Barcelona puede tener uno en cada Control, y apuntar en uno no
    // anula el del otro (el índice único es por sede desde db/335).
    await cli.query(
      `UPDATE control_no_sale SET anulado_at = now(), anulado_por = $3
        WHERE conductor_id = $1 AND dia_operativo = $2::date AND anulado_at IS NULL${conSede ? ' AND sede = $4' : ''}`,
      [conductorId, dia, usuarioId || null, ...(conSede ? [sedeNorm] : [])]);
    const r = await cli.query(
      `INSERT INTO control_no_sale (conductor_id, dia_operativo, turno, motivo, comentario, matricula, usuario_id${conSede ? ', sede' : ''})
       VALUES ($1, $2::date, $3, $4, $5, $6, $7${conSede ? ', $8' : ''})
       RETURNING id, creado_at`,
      [conductorId, dia, turno || null, motivo, comentario, matricula || null, usuarioId || null,
       ...(conSede ? [sedeNorm] : [])]);
    return { id: String(r.rows[0].id), at: r.rows[0].creado_at };
  });
}

/**
 * Quita el «No saldrá» vigente de esa sede (sin ella, Madrid). Devuelve cuántos
 * anuló (0 si no había). Antes de db/335 no hay sede que mirar: Madrid quita
 * como siempre, y otra sede no llega aquí (control.service la para antes).
 */
async function anularNoSale({ conductorId, dia, usuarioId, sede = SEDE_MADRID }) {
  const sedeNorm = String(sede || '').trim().toLowerCase() || SEDE_MADRID;
  const conSede = (await modoSede('control_no_sale', sedeNorm)) === 'columna';
  const r = await db.consulta(
    `UPDATE control_no_sale SET anulado_at = now(), anulado_por = $3
      WHERE conductor_id = $1 AND dia_operativo = $2::date AND anulado_at IS NULL${conSede ? ' AND sede = $4' : ''}`,
    [conductorId, dia, usuarioId || null, ...(conSede ? [sedeNorm] : [])]);
  return r.rowCount;
}

/** Marca la traza por Slack con sus canales. Si ya había una vigente esa jornada, la sustituye. */
async function marcarSlack({ conductorId, dia, canales, usuarioId }) {
  return db.transaccion(async cli => {
    await cli.query(
      `UPDATE control_traza_slack SET quitado_at = now(), quitado_por = $3
        WHERE conductor_id = $1 AND dia_operativo = $2::date AND quitado_at IS NULL`,
      [conductorId, dia, usuarioId || null]);
    const r = await cli.query(
      `INSERT INTO control_traza_slack (conductor_id, dia_operativo, canales, usuario_id)
       VALUES ($1, $2::date, $3::text[], $4)
       RETURNING id, creado_at`,
      [conductorId, dia, canales, usuarioId || null]);
    return { id: String(r.rows[0].id), at: r.rows[0].creado_at };
  });
}

/** Quita la traza por Slack vigente. Devuelve cuántas quitó (0 si no había). */
async function quitarSlack({ conductorId, dia, usuarioId }) {
  const r = await db.consulta(
    `UPDATE control_traza_slack SET quitado_at = now(), quitado_por = $3
      WHERE conductor_id = $1 AND dia_operativo = $2::date AND quitado_at IS NULL`,
    [conductorId, dia, usuarioId || null]);
  return r.rowCount;
}

module.exports = {
  MOTIVOS_NO_SALE, CANALES_SLACK, ETQ_MOTIVO, MOTIVO_BAJA,
  delDia, marcarNoSale, anularNoSale, marcarSlack, quitarSlack,
};
