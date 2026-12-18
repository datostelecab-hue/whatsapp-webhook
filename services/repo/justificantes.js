// ============================================================
// JUSTIFICANTES — sobre PostgreSQL (sustituye a la hoja JUSTIFICANTES)
// ============================================================
// Tráfico justifica el día a un conductor que no llegó a horas. Aquí eso:
//   · guarda (o actualiza) el justificante VIVO del día en la tabla `justificante`, y
//   · escribe la marca 'J' en `bitacora_dia` (con enlace al justificante).
// Todo por `conductor_id`, siempre: el cockpit y la bitácora lo tienen. La
// resolución por NOMBRE que hubo aquí se retiró con la ruta que la usaba: el
// nombre no identifica a nadie. Cero hojas.

const db = require('../db');
const { normClave } = require('../nucleo');
// TODO lo que escribe una J se FIRMA (quién y desde dónde) en su transacción, y
// la base lo apunta en el libro de auditoría (db/228, `auditoriaJ.firmar`).
const { firmar } = require('./auditoriaJ');

// LOS CINCO TIPOS DE J, por QUIÉN RESPONDE de ella (los puso Tráfico, db/73):
// una J de tráfico la aprueba Tráfico, una de RRHH la aprueba RRHH. El texto
// libre de la observación se queda: el tipo agrupa y enruta, la observación
// explica.
const TIPOS_J = [
  { codigo: 'trafico',   etiqueta: 'Tráfico' },
  { codigo: 'rrhh',      etiqueta: 'RRHH' },
  { codigo: 'bolt',      etiqueta: 'BOLT' },
  { codigo: 'taller',    etiqueta: 'Taller' },
  { codigo: 'companero', etiqueta: 'Por compañero' },
];
const ES_TIPO_J = new Set(TIPOS_J.map(t => t.codigo));

// LA REAPROBACIÓN (db/334, 18/12/2026): la segunda aprobación de una J, la de
// encima. Quién aprueba y quién reaprueba lo decide services/aprobacionJ.js;
// aquí solo se guarda. Vale para las J de este día en adelante (Camilo: «todas
// las que sean desde diciembre»); las de antes no se reaprueban.
const REAPROBAR_DESDE = '2026-12-01';

// ── QUIEN GUARDA LAS J EN CACHÉ SE ENTERA DE QUE CAMBIAN (21/10/2026) ───────
// La bitácora guarda su rejilla tres minutos y solo la tiraba al escribir desde
// ella misma. Una J aprobada en /justificantes —la del 11/10 de Jorge Eduardo
// Rodríguez Lezcano, aprobada a las 17:37:51— seguía «pendiente» en la bitácora
// hasta que pasaban los tres minutos. Toda J se escribe aquí (la bitácora,
// /justificantes y Control), así que es aquí donde se avisa: quien guarda copia
// se apunta con `avisarCambios` y la tira. Solo tras un cambio que salió bien, y
// un aviso que falla no tumba la escritura, que ya está hecha.
const alCambiar = new Set();
/** Para quien guarda las J en caché: `fn` se llama después de cada cambio. */
const avisarCambios = fn => { alCambiar.add(fn); };
function cambiaron() {
  alCambiar.forEach(fn => {
    try { fn(); } catch (e) { console.error('⚠️ [Justificantes] aviso de cambio:', e.message); }
  });
}

/**
 * Guarda/actualiza el justificante del día y pone la 'J' en la bitácora, por
 * conductor_id ya resuelto. `diaIso` = 'AAAA-MM-DD'. `horas` = horas QUE SE
 * JUSTIFICAN (se SUMAN a las de BOLT), número o texto ("7,5" vale) o vacío.
 *
 * `aprueba` = { primera, reaprueba }: si QUIEN LA PONE es quien la aprueba
 * (db/334), nace aprobada en esos pasos. Lo calcula services/aprobacionJ.js;
 * sin él, nace pendiente, como siempre.
 */
async function guardarPorId({ conductorId, diaIso, horas, observacion, tipo, usuarioId, origen, aprueba }) {
  observacion = (observacion || '').toString().trim();
  if (!observacion) throw new Error('La observación es obligatoria para justificar');
  // Sin tipo válido cae en 'trafico' (quien justifica desde el cockpit ES
  // Tráfico): una J de otra pantalla no puede reventar por no traerlo.
  tipo = ES_TIPO_J.has(String(tipo || '').trim()) ? String(tipo).trim() : 'trafico';
  conductorId = Number(conductorId);
  if (!Number.isInteger(conductorId) || conductorId <= 0) throw new Error('Falta el conductor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(diaIso || '')) throw new Error('Falta la fecha (AAAA-MM-DD)');
  // "7,5" es lo que escribe una persona en España; sin esto acababa en NaN y
  // PostgreSQL contestaba con un error críptico. Y ni negativas ni más de 24.
  let horasSeg = null;
  if (horas != null && String(horas).trim() !== '') {
    const n = Number(String(horas).trim().replace(',', '.'));
    if (!Number.isFinite(n) || n < 0 || n > 24) throw new Error('Horas no válidas: entre 0 y 24, por ejemplo 7,5');
    horasSeg = Math.round(n * 3600);
  }

  const res = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen });
    // Una libranza puesta A MANO por RRHH no se pisa con una J sin que nadie lo
    // vea: antes la J la machacaba y, al anularla, se borraba la fila entera y
    // la L manual desaparecía sin aviso.
    const previa = await cli.query(
      `SELECT marca, marca_manual FROM bitacora_dia
        WHERE conductor_id = $1 AND dia_operativo = $2::date`, [conductorId, diaIso]);
    if (previa.rows.length && previa.rows[0].marca === 'L' && previa.rows[0].marca_manual) {
      throw new Error('Ese día está marcado a mano como libranza (L). Quita la libranza antes de justificarlo.');
    }
    // Un solo justificante vivo por conductor/día (índice parcial uq_just_vivo).
    //
    // EDITAR (30/10/2026, db/228, «bien auditadas en todo el flujo»):
    //   · `usuario_id` es QUIEN LA PUSO y no se pisa. Antes cada edición lo
    //     cambiaba por el último que la tocó. Quién editó y qué, en el libro.
    //   · una J APROBADA que se edita (otras horas, otro motivo u otra área)
    //     VUELVE A PENDIENTE: las horas nuevas no pueden entrar en la nómina
    //     con el visto bueno que se le dio a las de antes.
    const antes = await cli.query(
      `SELECT aprobado_at FROM justificante
        WHERE conductor_id = $1 AND dia_operativo = $2::date AND anulado_at IS NULL`, [conductorId, diaIso]);
    // LAS DOS APROBACIONES (db/334). Si quien la pone es quien la aprueba, nace
    // aprobada en esos pasos ($7 la primera, $8 la reaprobación). Al editarla:
    // si cambia algo, se vuelve a empezar (y aprobada por quien edita, si le
    // toca); si no cambia nada, se queda lo que ya tenía y se añade lo que
    // faltaba, si quien la guarda lo aprueba.
    const a = aprueba || {};
    const primera = !!(a.primera || a.reaprueba);
    const reaprueba = !!a.reaprueba && diaIso >= REAPROBAR_DESDE;
    const CAMBIA = `(justificante.horas_seg_momento, justificante.observacion, justificante.tipo)
                    IS DISTINCT FROM (EXCLUDED.horas_seg_momento, EXCLUDED.observacion, EXCLUDED.tipo)`;
    const j = await cli.query(
      `INSERT INTO justificante (conductor_id, dia_operativo, horas_seg_momento, observacion, tipo, usuario_id, escrito_en_bitacora,
                                 aprobado_at, aprobado_por, reaprobado_at, reaprobado_por)
       VALUES ($1, $2::date, $3, $4, $5, $6, TRUE,
               CASE WHEN $7 THEN now() END, CASE WHEN $7 THEN $6::int END,
               CASE WHEN $8 THEN now() END, CASE WHEN $8 THEN $6::int END)
       ON CONFLICT (conductor_id, dia_operativo) WHERE anulado_at IS NULL
       DO UPDATE SET observacion = EXCLUDED.observacion,
                     horas_seg_momento = EXCLUDED.horas_seg_momento,
                     tipo = EXCLUDED.tipo,
                     aprobado_at = CASE WHEN ${CAMBIA} OR justificante.aprobado_at IS NULL
                                        THEN EXCLUDED.aprobado_at ELSE justificante.aprobado_at END,
                     aprobado_por = CASE WHEN ${CAMBIA} OR justificante.aprobado_at IS NULL
                                         THEN EXCLUDED.aprobado_por ELSE justificante.aprobado_por END,
                     reaprobado_at = CASE WHEN ${CAMBIA} OR justificante.reaprobado_at IS NULL
                                          THEN EXCLUDED.reaprobado_at ELSE justificante.reaprobado_at END,
                     reaprobado_por = CASE WHEN ${CAMBIA} OR justificante.reaprobado_at IS NULL
                                           THEN EXCLUDED.reaprobado_por ELSE justificante.reaprobado_por END
       RETURNING id, aprobado_at, reaprobado_at`,
      [conductorId, diaIso, horasSeg, observacion, tipo, usuarioId || null, primera && !!usuarioId, reaprueba && !!usuarioId]);
    const justId = j.rows[0].id;
    // Para decírselo a quien la editó: estaba aprobada y ahora hay que aprobarla otra vez.
    const volvioAPendiente = !!(antes.rows[0] && antes.rows[0].aprobado_at && !j.rows[0].aprobado_at);
    // La 'J' en la bitácora: marca_manual porque la pone una persona.
    await cli.query(
      `INSERT INTO bitacora_dia (conductor_id, dia_operativo, marca, marca_manual, justificante_id)
       VALUES ($1, $2::date, 'J', TRUE, $3)
       ON CONFLICT (conductor_id, dia_operativo)
       DO UPDATE SET marca = 'J', marca_manual = TRUE, justificante_id = EXCLUDED.justificante_id`,
      [conductorId, diaIso, justId]);
    return { ok: true, conductorId, justificanteId: justId, enBitacora: true, volvioAPendiente,
      aprobada: !!j.rows[0].aprobado_at, reaprobada: !!j.rows[0].reaprobado_at };
  });
  cambiaron();
  return res;
}

/**
 * Justificantes vivos de un día → Map con la MISMA entrada bajo varias claves:
 * 'id:<conductor_id>' (la que hay que usar) y, de cortesía, el nombre de BOLT y
 * el de la ficha normalizados. Cada entrada: { conductorId, nombre, observacion,
 * horasJ } — horasJ son las horas QUE SE JUSTIFICAN (se suman a las de BOLT).
 *
 * Los nombres salen de la tabla `conductor` y de su cuenta de BOLT, no de
 * v_agenda: v_agenda solo tiene a los vigentes, y la J de alguien ya de baja se
 * quedaba sin ninguna clave y desaparecía del reporte.
 */
async function leerPorFecha(diaIso) {
  const r = await db.consulta(
    `SELECT j.conductor_id, j.observacion, j.horas_seg_momento,
            ext.externo_nombre                                    AS nombre_bolt,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, '')))  AS nombre_ficha
       FROM justificante j
       LEFT JOIN conductor c ON c.id = j.conductor_id
       LEFT JOIN LATERAL (
         SELECT externo_nombre FROM conductor_externo
          WHERE conductor_id = j.conductor_id AND sistema = 'bolt'
          ORDER BY (estado_externo = 'active') DESC, visto_at DESC NULLS LAST LIMIT 1) ext ON TRUE
      WHERE j.anulado_at IS NULL AND j.dia_operativo = $1::date`, [diaIso]);
  const m = new Map();
  r.rows.forEach(x => {
    const cid = Number(x.conductor_id);
    const nombre = x.nombre_bolt || x.nombre_ficha || `#${cid}`;
    const entry = {
      nombre, observacion: x.observacion || '', conductorId: cid,
      horasJ: x.horas_seg_momento != null ? Math.round(x.horas_seg_momento / 360) / 10 : null,
    };
    m.set('id:' + cid, entry);
    for (const n of [x.nombre_bolt, x.nombre_ficha]) {
      const k = normClave(n || '');
      if (k && !m.has(k)) m.set(k, entry);
    }
  });
  return m;
}

/**
 * QUITAR LA 'J' DE LA BITÁCORA al anular o rechazar su justificante.
 *
 * La fila se borra, salvo que alguien hubiera QUITADO la libranza del
 * planificador ese día (`sin_libranza`): entonces se queda sin marca. Borrarla
 * devolvería el día a la libranza que se quitó a propósito, y una J rechazada
 * en un día de trabajo es una «Ausencia», no un descanso.
 */
async function quitarMarcaJ(cli, conductorId, dia, justificanteId) {
  await cli.query(
    `UPDATE bitacora_dia SET marca = NULL, justificante_id = NULL
      WHERE conductor_id = $1 AND dia_operativo = $2::date AND justificante_id = $3 AND marca = 'J'
        AND sin_libranza`, [conductorId, dia, justificanteId]);
  await cli.query(
    `DELETE FROM bitacora_dia
      WHERE conductor_id = $1 AND dia_operativo = $2::date AND justificante_id = $3 AND marca = 'J'
        AND NOT sin_libranza`, [conductorId, dia, justificanteId]);
}

/**
 * Anula el justificante VIVO de un día (y quita su 'J' de la bitácora).
 * Con QUIÉN y POR QUÉ (30/10/2026, db/228): antes se anulaba sin dejar ni lo
 * uno ni lo otro, y una J que desaparecía no tenía explicación.
 */
async function anularPorId({ conductorId, diaIso, usuarioId, motivo, origen }) {
  const cid = Number(conductorId);
  if (!Number.isInteger(cid) || cid <= 0) throw new Error('Falta el conductor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(diaIso || '')) throw new Error('Falta la fecha (AAAA-MM-DD)');
  motivo = String(motivo || '').trim();
  if (!motivo) throw new Error('Di por qué se anula: queda en el historial de la J');
  const res = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'anular' });
    const r = await cli.query(
      `UPDATE justificante SET anulado_at = now(), anulado_por = $3, anulado_motivo = $4
        WHERE conductor_id = $1 AND dia_operativo = $2::date AND anulado_at IS NULL
        RETURNING id`, [cid, diaIso, usuarioId || null, motivo.slice(0, 500)]);
    if (!r.rows.length) throw new Error('Ese día no tiene justificante vivo');
    // Se quita la J, y solo la J: la fila existe por ella (guardarPorId no
    // pisa una L manual) —pero se exige que siga siendo una J por si algo la
    // cambió entre medias—. Ver `quitarMarcaJ`.
    await quitarMarcaJ(cli, cid, diaIso, r.rows[0].id);
    return { ok: true, justificanteId: r.rows[0].id };
  });
  cambiaron();
  return res;
}

// ── LA APROBACIÓN (el módulo /justificantes) ────────────────────────────────
// La J nace PENDIENTE y el área responsable la aprueba o la rechaza. Estados
// sin columna de estado: pendiente (ni aprobado ni anulado), aprobada
// (aprobado_at) y rechazada (anulado_at, el circuito de anular de siempre,
// ahora con quién y por qué).
//
// DESDE db/334 HAY DOS APROBACIONES. La primera (aprobado_at) es la de
// siempre: con ella la J cuenta en la bitácora y en la nómina. La segunda, la
// REAPROBACIÓN (reaprobado_at), la hace alguien por encima y solo confirma o
// rechaza. En la cola, «por reaprobar» son las aprobadas desde REAPROBAR_DESDE
// sin reaprobar, y «aprobada» las que ya no esperan a nadie.
const SQL_POR_REAPROBAR = `j.aprobado_at IS NOT NULL AND j.anulado_at IS NULL AND j.reaprobado_at IS NULL
                           AND j.dia_operativo >= DATE '${REAPROBAR_DESDE}'`;
const SQL_APROBADA_DEL_TODO = `j.aprobado_at IS NOT NULL AND j.anulado_at IS NULL
                               AND (j.reaprobado_at IS NOT NULL OR j.dia_operativo < DATE '${REAPROBAR_DESDE}')`;

/** La cola del módulo: por estado y tipo, la más antigua primero. */
async function listar({ estado = 'pendiente', tipo, desde, hasta, limite = 300 } = {}) {
  const cond = ['1=1'];
  const args = [];
  const p = v => { args.push(v); return '$' + args.length; };
  if (estado === 'pendiente') cond.push('j.aprobado_at IS NULL AND j.anulado_at IS NULL');
  else if (estado === 'reaprobar') cond.push(SQL_POR_REAPROBAR);
  else if (estado === 'aprobada') cond.push(SQL_APROBADA_DEL_TODO);
  else if (estado === 'rechazada') cond.push('j.anulado_at IS NOT NULL');
  if (tipo && ES_TIPO_J.has(tipo)) cond.push(`j.tipo = ${p(tipo)}`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(desde || '')) cond.push(`j.dia_operativo >= ${p(desde)}::date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(hasta || '')) cond.push(`j.dia_operativo <= ${p(hasta)}::date`);

  const r = await db.consulta(
    `SELECT j.id, j.conductor_id, j.dia_operativo::text AS dia, j.tipo,
            j.horas_seg_momento, j.observacion, j.creado_at,
            j.aprobado_at, j.anulado_at, j.anulado_motivo,
            j.cerrada_at, j.cerrada_nota, j.reaprobado_at,
            (${SQL_POR_REAPROBAR}) AS por_reaprobar,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS conductor,
            COALESCE(uc.nombre, '')  AS puesta_por,
            COALESCE(ua.nombre, '')  AS aprobada_por,
            COALESCE(ur.nombre, '')  AS reaprobada_por,
            COALESCE(un.nombre, '')  AS rechazada_por,
            COALESCE(ucr.nombre, '') AS cerrada_por,
            -- ¿SE REHIZO? Otra J del mismo conductor y el mismo día, creada
            -- DESPUÉS del rechazo. No hace falta guardarlo: es lo que significa
            -- rehacerla, y así una J que se corrigió desde el cockpit (sin
            -- pasar por aquí) también se ve atendida.
            (SELECT j2.id FROM justificante j2
              WHERE j2.conductor_id = j.conductor_id
                AND j2.dia_operativo = j.dia_operativo
                AND j2.id <> j.id
                AND j.anulado_at IS NOT NULL
                AND j2.creado_at > j.anulado_at
              ORDER BY j2.creado_at DESC LIMIT 1)               AS rehecha_en,
            -- LO QUE SE CONTESTÓ cuando se volvió a llamar por este rechazo.
            -- Es la mitad que falta: el motivo del rechazo lo pone quien la
            -- rechaza, y esto es lo que dijo el conductor cuando se le llamó.
            COALESCE((
              SELECT json_agg(json_build_object(
                       'comentario', a.comentario, 'agente', COALESCE(ul.nombre, ''),
                       'hora', to_char(l.creado_at AT TIME ZONE 'Europe/Madrid', 'DD/MM HH24:MI'))
                     ORDER BY a.id)
                FROM llamada_alerta a
                JOIN llamada_seguimiento l ON l.id = a.llamada_id
                LEFT JOIN usuario ul ON ul.id = l.usuario_id
               WHERE a.alerta = 'j_rechazada'
                 AND a.conductor_id = j.conductor_id
                 AND a.dia_operativo = j.dia_operativo
                 AND j.anulado_at IS NOT NULL
                 AND l.creado_at > j.anulado_at), '[]'::json)   AS respuestas
       FROM justificante j
       JOIN conductor c ON c.id = j.conductor_id
       LEFT JOIN usuario uc  ON uc.id  = j.usuario_id
       LEFT JOIN usuario ua  ON ua.id  = j.aprobado_por
       LEFT JOIN usuario ur  ON ur.id  = j.reaprobado_por
       LEFT JOIN usuario un  ON un.id  = j.anulado_por
       LEFT JOIN usuario ucr ON ucr.id = j.cerrada_por
      WHERE ${cond.join(' AND ')}
      -- LA COLA de pendientes (y la de por reaprobar) va de la más VIEJA a la
      -- más nueva: es una cola, y lo que lleva tres días esperando se atiende
      -- primero. Aprobadas y rechazadas son un ARCHIVO y van al revés: con 341
      -- aprobadas y un tope de 300, ordenar hacia delante enseñaba las de agosto
      -- y escondía las de esta semana, que son las que se buscan.
      ORDER BY j.dia_operativo ${['pendiente', 'reaprobar'].includes(estado) ? 'ASC' : 'DESC'},
               j.creado_at ${['pendiente', 'reaprobar'].includes(estado) ? 'ASC' : 'DESC'}
      LIMIT ${Math.min(Number(limite) || 300, 1000)}`, args);

  return r.rows.map(x => {
    const estado = x.anulado_at ? 'rechazada' : (x.aprobado_at ? 'aprobada' : 'pendiente');
    return {
      id: String(x.id), conductorId: String(x.conductor_id), conductor: x.conductor,
      dia: x.dia, tipo: x.tipo,
      horas: x.horas_seg_momento != null ? Math.round(x.horas_seg_momento / 360) / 10 : null,
      // Los minutos exactos, para las casillas de horas y minutos al rehacerla.
      minutos: x.horas_seg_momento != null ? Math.round(x.horas_seg_momento / 60) : null,
      observacion: x.observacion || '',
      puestaPor: x.puesta_por, creadoAt: x.creado_at,
      aprobadaPor: x.aprobada_por, aprobadoAt: x.aprobado_at,
      // La segunda aprobación (db/334): `porReaprobar` = aprobada, cuenta, y
      // espera a que la reaprueben.
      reaprobadaPor: x.reaprobada_por, reaprobadoAt: x.reaprobado_at, porReaprobar: !!x.por_reaprobar,
      rechazadaPor: x.rechazada_por, anuladoAt: x.anulado_at, anuladoMotivo: x.anulado_motivo || '',
      cerradaPor: x.cerrada_por, cerradaAt: x.cerrada_at, cerradaNota: x.cerrada_nota || '',
      rehechaEn: x.rehecha_en ? String(x.rehecha_en) : null,
      respuestas: x.respuestas || [],
      estado,
      // LO QUE QUEDA POR HACER: una rechazada que ni se rehízo ni se cerró es
      // una llamada pendiente, y es lo único que debería parpadear.
      abierta: estado === 'rechazada' && !x.cerrada_at && !x.rehecha_en,
    };
  });
}

/** Cuántas pendientes hay de cada tipo, para las pestañas del módulo. */
async function pendientesPorTipo() {
  const r = await db.consulta(
    `SELECT tipo, count(*)::int n FROM justificante
      WHERE aprobado_at IS NULL AND anulado_at IS NULL GROUP BY 1`);
  const m = {};
  TIPOS_J.forEach(t => { m[t.codigo] = 0; });
  r.rows.forEach(x => { m[x.tipo] = x.n; });
  return m;
}

/** Cuántas esperan la reaprobación de cada tipo (db/334), para las pestañas. */
async function porReaprobarPorTipo() {
  const r = await db.consulta(
    `SELECT j.tipo, count(*)::int n FROM justificante j WHERE ${SQL_POR_REAPROBAR} GROUP BY 1`);
  const m = {};
  TIPOS_J.forEach(t => { m[t.codigo] = 0; });
  r.rows.forEach(x => { m[x.tipo] = x.n; });
  return m;
}

/**
 * Cuántas le esperan a alguien (el número del menú): las pendientes de los
 * tipos que aprueba y las por reaprobar de los que reaprueba (db/334).
 */
async function cuantasPara({ aprueba = [], reaprueba = [] } = {}) {
  const ap = aprueba.filter(t => ES_TIPO_J.has(t));
  const re = reaprueba.filter(t => ES_TIPO_J.has(t));
  if (!ap.length && !re.length) return 0;
  const r = await db.consulta(
    `SELECT count(*)::int AS n FROM justificante j
      WHERE (j.aprobado_at IS NULL AND j.anulado_at IS NULL AND j.tipo = ANY($1::text[]))
         OR (${SQL_POR_REAPROBAR} AND j.tipo = ANY($2::text[]))`, [ap, re]);
  return r.rows[0].n;
}

/**
 * Aprueba una J pendiente (la primera aprobación). Idempotente no: dos
 * aprobaciones son un error. `tipo`: si viene, solo si la J sigue siendo de ese
 * tipo (quién puede aprobarla se decidió por él). `reaprobar`: quien aprueba
 * es también quien reaprueba, y la deja aprobada del todo (db/334).
 */
async function aprobar(id, { usuarioId, origen = 'justificantes', tipo = null, reaprobar = false } = {}) {
  const r = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'aprobar' });
    return cli.query(
      `UPDATE justificante SET aprobado_at = now(), aprobado_por = $2,
              reaprobado_at = CASE WHEN $4 AND dia_operativo >= DATE '${REAPROBAR_DESDE}' THEN now() END,
              reaprobado_por = CASE WHEN $4 AND dia_operativo >= DATE '${REAPROBAR_DESDE}' THEN $2::bigint END
        WHERE id = $1 AND aprobado_at IS NULL AND anulado_at IS NULL
          AND ($3::text IS NULL OR tipo = $3::text)
        RETURNING id, reaprobado_at`, [Number(id), usuarioId || null, tipo, !!reaprobar]);
  });
  if (!r.rows.length) throw new Error('Esa J no está pendiente (ya se aprobó, se rechazó, o no existe)');
  cambiaron();
  return { ok: true, id: String(id), reaprobada: !!r.rows[0].reaprobado_at };
}

/**
 * LA REAPROBACIÓN (db/334): la segunda aprobación, la de encima. La J ya
 * cuenta desde la primera; esto lo confirma. Solo las aprobadas, vivas, sin
 * reaprobar y desde REAPROBAR_DESDE. `tipo`, como en aprobar.
 */
async function reaprobar(id, { usuarioId, origen = 'justificantes', tipo = null } = {}) {
  const r = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'reaprobar' });
    return cli.query(
      `UPDATE justificante j SET reaprobado_at = now(), reaprobado_por = $2
        WHERE j.id = $1 AND ${SQL_POR_REAPROBAR}
          AND ($3::text IS NULL OR j.tipo = $3::text)
        RETURNING j.id`, [Number(id), usuarioId || null, tipo]);
  });
  if (!r.rows.length) throw new Error('Esa J no está por reaprobar (aún no se aprobó, ya se reaprobó, se rechazó, o no existe)');
  cambiaron();
  return { ok: true, id: String(id) };
}

/**
 * Rechaza una J: la ANULA con quién y por qué. Reusa el circuito de anular de
 * siempre (quita la marca de la bitácora), así que rechazar deja el día como
 * si la J no hubiera existido — que es lo que significa rechazarla.
 */
async function rechazar(id, { usuarioId, motivo, origen = 'justificantes', tipo = null } = {}) {
  motivo = String(motivo || '').trim();
  if (!motivo) throw new Error('El motivo del rechazo es obligatorio: el que la puso tiene que saber por qué');
  const res = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'rechazar' });
    const r = await cli.query(
      `UPDATE justificante SET anulado_at = now(), anulado_por = $2, anulado_motivo = $3
        WHERE id = $1 AND anulado_at IS NULL AND ($4::text IS NULL OR tipo = $4::text)
        RETURNING id, conductor_id, dia_operativo`, [Number(id), usuarioId || null, motivo, tipo]);
    if (!r.rows.length) throw new Error('Esa J ya está anulada o no existe');
    const j = r.rows[0];
    await quitarMarcaJ(cli, j.conductor_id, j.dia_operativo, j.id);
    return { ok: true, id: String(j.id) };
  });
  cambiaron();
  return res;
}

/**
 * REHACER una J rechazada: se corrige y vuelve a revisión.
 *
 * No se reabre la fila vieja, se crea una nueva. Reabrir borraría el motivo del
 * rechazo y quién lo firmó, y eso es justo lo que hay que poder mirar después
 * ("¿por qué se rechazó la primera?"). La rechazada se queda donde está y deja
 * de pedir llamada sola, porque ya hay una J posterior para ese día.
 */
async function rehacer(id, { horas, observacion, tipo, usuarioId, aprueba } = {}) {
  const r = await db.consulta(
    `SELECT conductor_id, dia_operativo::text AS dia, horas_seg_momento, observacion, tipo,
            anulado_at, cerrada_at
       FROM justificante WHERE id = $1`, [Number(id)]);
  if (!r.rows.length) throw new Error('Esa J no existe');
  const j = r.rows[0];
  if (!j.anulado_at) throw new Error('Esa J no está rechazada: no hay nada que rehacer');
  if (j.cerrada_at) throw new Error('Esa J ya se dio por cerrada. Reábrela antes de rehacerla');

  const res = await guardarPorId({
    conductorId: j.conductor_id, diaIso: j.dia,
    // Lo que no se toca se mantiene: rehacer suele ser cambiar UNA cosa.
    horas: horas != null && String(horas).trim() !== ''
      ? horas : (j.horas_seg_momento != null ? j.horas_seg_momento / 3600 : ''),
    observacion: String(observacion || '').trim() || j.observacion,
    tipo: tipo || j.tipo,
    usuarioId, origen: 'justificantes',
    // Quien la rehace puede ser quien la aprueba (db/334): lo decide el servicio.
    aprueba: typeof aprueba === 'function' ? await aprueba(tipo || j.tipo, j.dia) : aprueba,
  });
  return { ok: true, id: String(id), nueva: String(res.justificanteId) };
}

/**
 * DAR POR CERRADA una J rechazada: se llamó, se habló y no hay nada que
 * justificar. El día sigue sin justificar (rechazar ya lo sacó de la bitácora);
 * lo que cambia es que deja de pedir una llamada.
 */
async function cerrar(id, { usuarioId, nota, origen = 'justificantes' } = {}) {
  nota = String(nota || '').trim();
  if (!nota) throw new Error('Di qué pasó al cerrarla: es lo que leerá el que la mire dentro de un mes');
  const r = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'cerrar' });
    return cli.query(
      `UPDATE justificante SET cerrada_at = now(), cerrada_por = $2, cerrada_nota = $3
        WHERE id = $1 AND anulado_at IS NOT NULL AND cerrada_at IS NULL
        RETURNING id`, [Number(id), usuarioId || null, nota.slice(0, 300)]);
  });
  if (!r.rows.length) throw new Error('Esa J no está rechazada, o ya se había cerrado');
  cambiaron();
  return { ok: true, id: String(id) };
}

/** Deshacer el cierre: vuelve a pedir llamada. Quién lo reabrió, en el libro. */
async function reabrir(id, { usuarioId, origen = 'justificantes' } = {}) {
  const r = await db.transaccion(async cli => {
    await firmar(cli, { usuarioId, origen, accion: 'reabrir' });
    return cli.query(
      `UPDATE justificante SET cerrada_at = NULL, cerrada_por = NULL, cerrada_nota = NULL
        WHERE id = $1 AND cerrada_at IS NOT NULL RETURNING id`, [Number(id)]);
  });
  if (!r.rows.length) throw new Error('Esa J no estaba cerrada');
  cambiaron();
  return { ok: true, id: String(id) };
}

/** Las cuentas de las tres pestañas: presuntas, aprobadas y rechazadas. */
async function cuentas({ desde, hasta } = {}) {
  const cond = ['1=1'];
  const args = [];
  const p = v => { args.push(v); return '$' + args.length; };
  if (/^\d{4}-\d{2}-\d{2}$/.test(desde || '')) cond.push(`dia_operativo >= ${p(desde)}::date`);
  if (/^\d{4}-\d{2}-\d{2}$/.test(hasta || '')) cond.push(`dia_operativo <= ${p(hasta)}::date`);
  const r = await db.consulta(
    `SELECT count(*) FILTER (WHERE aprobado_at IS NULL AND anulado_at IS NULL)::int AS pendiente,
            count(*) FILTER (WHERE ${SQL_POR_REAPROBAR})::int AS reaprobar,
            count(*) FILTER (WHERE ${SQL_APROBADA_DEL_TODO})::int AS aprobada,
            count(*) FILTER (WHERE anulado_at IS NOT NULL)::int                       AS rechazada,
            count(*) FILTER (WHERE anulado_at IS NOT NULL AND cerrada_at IS NULL
                               AND NOT EXISTS (SELECT 1 FROM justificante j2
                                                WHERE j2.conductor_id = j.conductor_id
                                                  AND j2.dia_operativo = j.dia_operativo
                                                  AND j2.id <> j.id
                                                  AND j2.creado_at > j.anulado_at))::int AS abiertas,
            COALESCE(sum(horas_seg_momento) FILTER (WHERE aprobado_at IS NOT NULL AND anulado_at IS NULL), 0) / 3600.0 AS h_aprobadas,
            COALESCE(sum(horas_seg_momento) FILTER (WHERE aprobado_at IS NULL AND anulado_at IS NULL), 0) / 3600.0     AS h_pendientes
       FROM justificante j WHERE ${cond.join(' AND ')}`, args);
  const x = r.rows[0];
  return {
    pendiente: x.pendiente, reaprobar: x.reaprobar, aprobada: x.aprobada, rechazada: x.rechazada, abiertas: x.abiertas,
    horasAprobadas: Math.round(Number(x.h_aprobadas) * 10) / 10,
    horasPendientes: Math.round(Number(x.h_pendientes) * 10) / 10,
  };
}

// ── PARA PREPARAR UN CAMBIO SIN HACERLO (15/12/2026, los asistentes de IA) ───
// Solo leen: la IA dice lo que va a pasar y la persona lo confirma.

/**
 * Cómo está un día de una persona para ponerle o quitarle la J: si lo tiene
 * marcado a mano como libranza (guardarPorId no lo pisa) y su J viva, si la
 * tiene. Sin la observación: es texto libre y puede llevar salud.
 * → { libranzaManual, j: { id, horas, tipo, estado } | null }
 */
async function delDia(conductorId, diaIso) {
  const r = await db.consulta(
    `SELECT (SELECT marca = 'L' AND marca_manual FROM bitacora_dia
              WHERE conductor_id = $1 AND dia_operativo = $2::date) AS libranza_manual,
            j.id, j.tipo, j.horas_seg_momento, j.aprobado_at
       FROM (SELECT 1) uno
       LEFT JOIN justificante j ON j.conductor_id = $1 AND j.dia_operativo = $2::date AND j.anulado_at IS NULL`,
    [Number(conductorId), diaIso]);
  const x = r.rows[0] || {};
  return {
    libranzaManual: !!x.libranza_manual,
    j: x.id ? { id: String(x.id), tipo: x.tipo, estado: x.aprobado_at ? 'aprobada' : 'pendiente',
      horas: x.horas_seg_momento != null ? Math.round(x.horas_seg_momento / 360) / 10 : null } : null,
  };
}

/** Una J por su id, con su estado y de quién es (sin la observación). null si no existe. */
async function una(id) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return null;
  const r = await db.consulta(
    `SELECT j.id, j.conductor_id, j.dia_operativo::text AS dia, j.tipo, j.horas_seg_momento,
            j.aprobado_at, j.anulado_at, j.reaprobado_at, (${SQL_POR_REAPROBAR}) AS por_reaprobar,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS conductor
       FROM justificante j JOIN conductor c ON c.id = j.conductor_id
      WHERE j.id = $1`, [n]);
  const x = r.rows[0];
  if (!x) return null;
  return {
    id: String(x.id), conductorId: String(x.conductor_id), conductor: x.conductor, dia: x.dia, tipo: x.tipo,
    horas: x.horas_seg_momento != null ? Math.round(x.horas_seg_momento / 360) / 10 : null,
    estado: x.anulado_at ? 'rechazada' : (x.aprobado_at ? 'aprobada' : 'pendiente'),
    // La segunda aprobación (db/334): aprobada, cuenta, y espera a que la reaprueben.
    porReaprobar: !!x.por_reaprobar, reaprobada: !!x.reaprobado_at,
  };
}

module.exports = {
  guardarPorId, anularPorId, leerPorFecha, TIPOS_J, avisarCambios, REAPROBAR_DESDE,
  listar, pendientesPorTipo, porReaprobarPorTipo, cuantasPara, aprobar, reaprobar, rechazar, rehacer, cerrar, reabrir, cuentas,
  delDia, una,
};
