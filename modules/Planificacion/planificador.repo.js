// ============================================================
// PLANIFICADOR — el tablero, sobre PostgreSQL
// ============================================================
// Sustituye a leer PLANIFICADOR_V2 y AGENDA_V2 de la hoja. No es la misma
// lógica traducida: es otra, porque la de la hoja estaba limitada por la hoja.
//
// Lo que se va con ella:
//
//   · El ID de BOLT como clave. Era el NOMBRE tal como lo escribe BOLT, y todo
//     el tablero colgaba de que ese texto coincidiera carácter a carácter. Aquí
//     la clave es el id del conductor, que no cambia porque alguien corrija una
//     tilde. La cuenta de BOLT pasa a ser un dato más de la persona.
//   · Los días escritos a mano ("L M X"). Ahora son filas en `asignacion_dia`.
//   · Una foto del presente. La hoja solo sabía decir quién está HOY en cada
//     plaza; `asignacion` tiene desde y hasta, así que se puede mirar cualquier
//     semana y planificar hacia delante sin pisar lo de antes.
//
// LA REGLA de quién cubre qué día NO está aquí: está en `f_cobertura`, en la
// base. Este módulo la consulta y le da forma de tablero. Si mañana cambia lo
// que significa un correturnos, se cambia en un sitio.

const db = require('../../services/db');
// La ficha de pruebas (db/281): no es gente para el cuadrante.
const pruebas = require('../../services/repo/fichaDePruebas');
const jornada = require('../Conductores/jornada');
// El estado y la zona del coche se cambian con historial, como en Vehículos.
const vig = require('../../services/repo/vigencia');

// Lunes = 1, como ISODOW. El tablero pinta de lunes a domingo.
const DIAS = 7;
const LETRAS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

/**
 * EL SUELO DE UN CORRETURNOS: cuatro días.
 *
 * Por debajo de ahí ni cubre lo suyo ni cobra lo suyo, y hay que llamarle para
 * darle el segundo cuadrante. Por encima, el reparto de la semana es normal
 * aunque su jornada dé para seis.
 *
 * Está aquí arriba y no dentro de cada función porque lo miran TRES sitios —el
 * banquillo, la tarjeta de «CT sin días» y la lista de avisos— y con tres cifras
 * sueltas la pantalla se contradecía a sí misma.
 */
const CT_SUELO_DIAS = 4;

/** Su suelo, salvo que su jornada pida menos días que el suelo. */
const sueloCT = debe => (debe == null ? CT_SUELO_DIAS : Math.min(CT_SUELO_DIAS, debe));

/** Como se llama una plaza cuando hay que nombrarla: "Fijo dia", "CT1 noche". */
const etiquetaPlaza = (rol, ordenCt, turno) =>
  (rol === 'CT' ? 'CT' + (ordenCt || '') : 'Fijo') + ' ' + String(turno || '').toLowerCase();

/** El lunes de la semana que contiene esa fecha. */
function lunesDe(dia) {
  const d = new Date(dia + 'T00:00:00');
  const desplaza = (d.getDay() + 6) % 7;          // domingo=0 → 6
  d.setDate(d.getDate() - desplaza);
  return aISO(d);
}

const aISO = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Una fecha de PostgreSQL a 'AAAA-MM-DD', sin pasar por UTC. */
function fechaDe(v) {
  if (!v) return '';
  const d = v instanceof Date ? v : new Date(v);
  return isNaN(d) ? '' : aISO(d);
}

const hoy = () => aISO(new Date());
// Los días hacia atrás de la tarjeta de bajas, contando hoy (el 29/09: del 25 al 29).
const DIAS_BAJAS = 5;

/** Los siete días de la semana que empieza ese lunes. */
function semanaDesde(lunes) {
  const base = new Date(lunes + 'T00:00:00');
  return Array.from({ length: DIAS }, (_, i) => {
    const d = new Date(base);
    d.setDate(d.getDate() + i);
    return aISO(d);
  });
}

/**
 * El tablero de una semana.
 *
 * `dia` es la fecha EFECTIVA: decide qué semana se pinta y, cuando se guarda,
 * desde cuándo valen los cambios. Por omisión, hoy.
 */
async function tablero({ dia } = {}) {
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const sinP = await pruebas.fuera('c');
  const lunes = lunesDe(efectivo);
  const fechas = semanaDesde(lunes);
  const domingo = fechas[DIAS - 1];

  const [plazas, asignaciones, cobertura, conductores, sugeridos, huerfanos, emergencia, libranzasExc, descansos, proximos, comprometidas, bajas, sinCt] = await Promise.all([
    // Las plazas de los coches que se planifican. El orden es el de la
    // pantalla: primero la zona, luego la matrícula.
    db.consulta(
      // Se ordena por el NÚMERO del cuadrante, no por su nombre: el texto pone
      // "Cuadrante 10" antes que "Cuadrante 2", y así salía en pantalla y en la
      // parrilla impresa.
      `SELECT plaza_id, vehiculo_id, matricula, zona, base_zona_id, estado_operativo,
              es_operativo, visible_cobertura, slot, turno_id, turno_codigo, turno, rol, orden_ct,
              cuadrante_id, cuadrante, cuadrante_num
         FROM v_plaza
        WHERE visible_cobertura OR cuadrante_id IS NOT NULL
        ORDER BY zona NULLS LAST, cuadrante_num NULLS LAST, matricula, slot`),

    // Lo que hay escrito para esta semana, con sus días si es correturnos.
    db.consulta(
      `SELECT a.id, a.plaza_id, a.conductor_id, a.desde, a.hasta, s.rol,
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM asignacion a
         JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL
         JOIN cat_slot s ON s.slot = p.slot
        WHERE a.desde <= $2 AND (a.hasta IS NULL OR a.hasta >= $1)
        ORDER BY a.desde`, [lunes, domingo]),

    // Día a día, quién cubre qué. La regla vive en la base.
    // TRUE = si el dia cae en un evento vivo, la ausencia no quita a nadie: lo
    // planificado en un evento se confirmo por telefono. El expediente
    // (rendimiento, asistencia, bitacora) llama a la misma funcion SIN el TRUE.
    db.consulta('SELECT * FROM f_cobertura($1, $2, TRUE)', [lunes, domingo]),

    // Quién se puede planificar. No hay "agenda": es la plantilla con contrato
    // abierto, su turno, su libranza y su jornada.
    db.consulta(
      `SELECT c.id,
              -- El nombre a MOSTRAR: el de BOLT manda; si no tiene cuenta de BOLT,
              -- el suyo con "(sin nombre de BOLT)"; y si tampoco, su id.
              COALESCE(ext.externo_nombre,
                       NULLIF(COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))), '') || ' (sin nombre de BOLT)',
                       '#' || c.id::text)                    AS nombre,
              c.dni_nie,
              tel.e164 AS telefono,
              c.barrio,
              -- El fin del periodo de prueba: lo apuntado o, si nadie lo apuntó,
              -- los 3 meses de convenio desde el alta.
              COALESCE(e.fin_periodo_prueba, (e.alta + interval '3 months'))::date AS fin_prueba,
              e.alta, e.jornada_horas, e.jornada_dias, e.tipo AS contrato_tipo, e.ett_nombre,
              j.dias_ct,
              th.turno_id, t.codigo AS turno_codigo, t.etiqueta AS turno,
              lib.dias                                   AS libra,
              (ext.externo_id IS NULL)                   AS bolt_pendiente,
              est.estado, ce.etiqueta AS estado_etiqueta, ce.es_ausencia,
              ce.libera_plaza, ce.fin_previsible, est.hasta AS estado_hasta,
              prox.estado AS prox_estado, prox.etiqueta AS prox_etiqueta, prox.desde AS prox_desde,
              c.ficha_coche
         FROM conductor c
         JOIN conductor_periodo_empleo e ON e.conductor_id = c.id AND e.baja IS NULL
         LEFT JOIN cat_jornada j  ON j.horas = e.jornada_horas
         LEFT JOIN conductor_turno_hist th
                ON th.conductor_id = c.id
               AND th.desde <= $1 AND (th.hasta IS NULL OR th.hasta >= $1)
         LEFT JOIN turno t ON t.id = th.turno_id
         LEFT JOIN LATERAL (
           SELECT array_agg(d.dia_semana ORDER BY d.dia_semana) AS dias
             FROM patron_libranza pl
             JOIN patron_libranza_dia d ON d.patron_id = pl.id
            WHERE pl.conductor_id = c.id
              AND pl.desde <= $1 AND (pl.hasta IS NULL OR pl.hasta >= $1)) lib ON TRUE
         LEFT JOIN LATERAL (
           SELECT externo_id, externo_nombre FROM conductor_externo
            WHERE conductor_id = c.id AND sistema = 'bolt' AND visto_hasta IS NULL
            ORDER BY (estado_externo = 'active') DESC, visto_desde DESC LIMIT 1) ext ON TRUE
         -- El teléfono principal vigente: en el cuadrante se ve y se usa (WhatsApp).
         LEFT JOIN LATERAL (
           SELECT e164 FROM conductor_telefono
            WHERE conductor_id = c.id AND vigente_hasta IS NULL
            ORDER BY principal DESC, id LIMIT 1) tel ON TRUE
         LEFT JOIN conductor_estado_hist est
                ON est.conductor_id = c.id
               AND est.desde <= $1 AND (est.hasta IS NULL OR est.hasta >= $1)
         LEFT JOIN cat_estado_conductor ce ON ce.codigo = est.estado
         -- La proxima ausencia que aun no ha empezado (para avisar "entra el...").
         LEFT JOIN LATERAL (
           SELECT h.estado, h.desde, cec.etiqueta
             FROM conductor_estado_hist h
             JOIN cat_estado_conductor cec ON cec.codigo = h.estado
            WHERE h.conductor_id = c.id AND cec.es_ausencia AND h.desde > $1
            ORDER BY h.desde LIMIT 1) prox ON TRUE
        WHERE NOT c.es_centinela${sinP}
        ORDER BY nombre`, [efectivo]),

    // Qué días le tocarían a un correturnos en cada plaza: los que libra el
    // fijo de ese coche y turno.
    db.consulta('SELECT plaza_id, dias_sugeridos FROM v_plaza_ct_sugerida'),

    // Conductores huérfanos: su coche salió de cobertura (taller, siniestro,
    // emergencia) y se quedaron sin sitio. Es una foto de "ahora".
    db.consulta('SELECT * FROM v_conductor_huerfano ORDER BY zona NULLS LAST, matricula'),

    // El pool de emergencia = coches OPERATIVOS y SIN NADIE asignado (reserva).
    // Operativos a proposito: un coche en taller/siniestro sin gente NO sirve de
    // repuesto (esta roto), aunque no tenga a nadie.
    db.consulta(
      `SELECT v.id AS vehiculo_id, v.matricula, v.base_zona_id, bz.nombre AS zona,
              v.estado_operativo
         FROM vehiculo v
         JOIN cat_estado_vehiculo cev ON cev.codigo = v.estado_operativo
         LEFT JOIN base_zona bz ON bz.id = v.base_zona_id
        WHERE v.baja_at IS NULL
          AND cev.es_operativo
          AND NOT EXISTS (
            SELECT 1 FROM plaza p
              JOIN asignacion a ON a.plaza_id = p.id
                               AND a.hasta IS NULL AND a.retirada_at IS NULL
             WHERE p.vehiculo_id = v.id AND p.baja_at IS NULL)
        ORDER BY bz.nombre NULLS LAST, v.matricula`),

    // Las libranzas excepcionales que tocan esta semana (para avisarlas en el
    // tablero): la que trabaja o la que libra cae dentro de la semana.
    db.consulta(
      `SELECT le.id, le.conductor_id, le.dia_trabaja, le.dia_libra, le.motivo,
              COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS conductor
         FROM libranza_excepcional le JOIN conductor c ON c.id = le.conductor_id
        WHERE le.dia_trabaja BETWEEN $1 AND $2 OR le.dia_libra BETWEEN $1 AND $2
        ORDER BY le.dia_trabaja`, [lunes, domingo]),

    // El descanso (bloque) de cada coche vigente el dia efectivo. Por turno
    // (db/203): sin turno es el del coche entero; con turno, el de ese fijo en
    // un coche sin correturnos.
    db.consulta(
      `SELECT vd.vehiculo_id, vd.turno_id, array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
         FROM vehiculo_descanso vd
         JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
        WHERE vd.desde <= $1 AND (vd.hasta IS NULL OR vd.hasta >= $1)
        GROUP BY vd.vehiculo_id, vd.turno_id`, [efectivo])
      // Entre desplegar y aplicar db/203 no hay columna de turno: como antes.
      // Del tablero cuelgan Control y el bot, que no pueden caerse esos minutos.
      .catch(e => {
        if (e.code !== '42703') throw e;
        return db.consulta(
          `SELECT vd.vehiculo_id, NULL::smallint AS turno_id, array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
             FROM vehiculo_descanso vd
             JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
            WHERE vd.desde <= $1 AND (vd.hasta IS NULL OR vd.hasta >= $1)
            GROUP BY vd.vehiculo_id`, [efectivo]);
      }),

    // El PRÓXIMO DUEÑO de cada plaza: la primera asignación que EMPIEZA después del
    // día efectivo. Es lo que permite avisar "→ Carlos, llega el X" aunque estés
    // mirando el presente (donde la plaza está vacía o con un temporal).
    db.consulta(
      `SELECT DISTINCT ON (a.plaza_id)
              a.plaza_id, a.conductor_id, a.desde, v.matricula,
              COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
              -- Sus días, si es correturnos: cuentan ya como cubiertos (28/09/2026).
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM asignacion a
         JOIN plaza p     ON p.id = a.plaza_id AND p.baja_at IS NULL
         JOIN vehiculo v  ON v.id = p.vehiculo_id
         JOIN conductor c ON c.id = a.conductor_id
        WHERE a.desde > $1 AND a.retirada_at IS NULL
        ORDER BY a.plaza_id, a.desde`, [efectivo]),

    // LAS PLAZAS RESERVADAS (db/277, 23/11/2026): para quién y cuándo llega.
    // Sustituyen a las vacantes: «Plaza reservada» en la celda.
    require('./reservas.repo').abiertas(),

    // LAS BAJAS DE LOS ÚLTIMOS DÍAS (29/09/2026, lo pidió Camilo): quién se ha
    // ido de la empresa y por qué. Cuenta desde HOY, no desde el día que se mire:
    // la pregunta es «quién se nos ha ido estos días», sea cual sea la semana
    // abierta.
    //
    // Solo quien NO tiene ahora un contrato abierto. Quien pasa de ETT a
    // plantilla cierra un periodo con «Pasa a plantilla propia» y abre otro el
    // mismo día, y quien vuelve tiene uno nuevo: ninguno de los dos se ha ido.
    // Con dos periodos cerrados en la ventana (Macilon, 24/09, dos veces por la
    // ETT) sale una vez, con el último. El nombre, el de BOLT aunque la cuenta
    // ya esté cerrada; y el último coche que tuvo, que es la plaza que deja.
    db.consulta(
      `SELECT DISTINCT ON (e.conductor_id)
              e.conductor_id, to_char(e.baja, 'YYYY-MM-DD') AS baja, e.tipo, e.ett_nombre,
              NULLIF(btrim(e.motivo_baja), '') AS motivo,
              COALESCE(NULLIF(btrim(ext.externo_nombre), ''), NULLIF(btrim(c.nombre_bolt), ''),
                       btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
              ult.matricula, ult.turno
         FROM conductor_periodo_empleo e
         JOIN conductor c ON c.id = e.conductor_id
         LEFT JOIN LATERAL (
           SELECT externo_nombre FROM conductor_externo
            WHERE conductor_id = c.id AND sistema = 'bolt'
            ORDER BY visto_hasta DESC NULLS FIRST, visto_desde DESC LIMIT 1) ext ON TRUE
         LEFT JOIN LATERAL (
           SELECT vp.matricula, vp.turno
             FROM asignacion a JOIN v_plaza vp ON vp.plaza_id = a.plaza_id
            WHERE a.conductor_id = c.id
            ORDER BY a.desde DESC, a.id DESC LIMIT 1) ult ON TRUE
        WHERE e.baja > $1::date - $2::int AND e.baja <= $1::date
          AND NOT c.es_centinela${sinP}
          AND NOT EXISTS (SELECT 1 FROM conductor_periodo_empleo ab
                           WHERE ab.conductor_id = c.id AND ab.baja IS NULL)
        ORDER BY e.conductor_id, e.baja DESC, e.id DESC`, [hoy(), DIAS_BAJAS]),

    // LOS COCHES SIN CORRETURNOS (db/203) el día efectivo, y desde cuándo.
    db.consulta(
      `SELECT vehiculo_id, to_char(desde, 'YYYY-MM-DD') AS desde FROM vehiculo_sin_ct
        WHERE desde <= $1 AND (hasta IS NULL OR hasta >= $1)`, [efectivo])
      .catch(e => { if (e.code === '42P01') return { rows: [] }; throw e; }),   // sin db/203, ninguno
  ]);

  const descansoDe = new Map(descansos.rows.filter(r => r.turno_id == null)
    .map(r => [String(r.vehiculo_id), (r.dias || []).map(Number)]));
  // El de cada fijo de un coche sin correturnos: 'vehiculo|turno_id' → días (ISODOW).
  const descansoTurnoDe = new Map(descansos.rows.filter(r => r.turno_id != null)
    .map(r => [`${r.vehiculo_id}|${r.turno_id}`, (r.dias || []).map(Number)]));
  const sinCtDe = new Map(sinCt.rows.map(r => [String(r.vehiculo_id), r.desde]));

  // EL EVENTO y LOS RELEVOS. Van aparte de la tanda de arriba porque los dos
  // dependen de f_cobertura y se calculan, no se leen: el evento para saber
  // cuándo deja de serlo, y los relevos para poder decir en la celda "hoy este
  // coche no lo lleva el del cuadrante". Con red: si fallan, el tablero se ve
  // igual —es lo de siempre— solo que sin refuerzo.
  const [relevos, eventos] = await Promise.all([
    relevosEntre(lunes, domingo).catch(e => { console.error('⚠️  [PLAN] relevos:', e.message); return []; }),
    require('./eventos.repo').estado({ dia: efectivo })
      .catch(e => { console.error('⚠️  [PLAN] eventos:', e.message); return null; }),
  ]);
  const relevoDe = new Map();
  relevos.forEach(r => relevoDe.set(`${r.vehiculoId}|${r.turnoCodigo}|${r.dia}`, r));

  // Plaza → su reserva (db/277): para quién (null = «Sin nombre») y cuándo llega.
  const reservaDe = new Map(comprometidas.map(r => [String(r.plaza_id), {
    id: Number(r.id),
    conductorId: r.conductor_id ? String(r.conductor_id) : null,
    nombre: r.conductor_id ? r.nombre : null,
    tipo: r.conductor_id ? r.tipo || null : null,
    llega: r.llega || null,
    planificadaDesde: r.planificada_desde || null,
    nota: r.nota || '',
  }]));

  const sugeridoDe = new Map(sugeridos.rows.map(r => [String(r.plaza_id), r.dias_sugeridos || []]));

  // Plaza → su próximo dueño (nombre + fecha en que llega), si hay uno futuro.
  const proximoDe = new Map(proximos.rows.map(r =>
    [String(r.plaza_id), { conductorId: String(r.conductor_id), nombre: r.nombre, desde: fechaDe(r.desde),
      dias: (r.dias || []).map(Number) }]));

  // Y AL REVÉS: persona → a qué coche entra y qué día.
  //
  // El banquillo dice «sin plaza», y es verdad HOY, pero hay quien ya tiene su
  // coche escrito para el lunes. Sin decirlo, Tráfico lo coloca en otro sitio y
  // el lunes esa persona sale en dos cuadrantes a la vez.
  const llegaDe = new Map();
  proximos.rows.forEach(r => {
    const k = String(r.conductor_id);
    if (!llegaDe.has(k)) llegaDe.set(k, { desde: fechaDe(r.desde), matriculas: [] });
    const v = llegaDe.get(k);
    if (fechaDe(r.desde) < v.desde) v.desde = fechaDe(r.desde);
    if (!v.matriculas.includes(r.matricula)) v.matriculas.push(r.matricula);
  });

  // ── Las personas, indexadas ────────────────────────────────────────────
  // El promedio de horas del mes y su letra (S/A/B/C), para pintarlo al lado del
  // nombre. Va aparte y con red: si no se ha calculado nunca, el cuadrante se ve
  // igual, solo sin la letra.
  const rend = await require('../../services/repo/rendimiento').leer().catch(() => new Map());

  // LAS BAJAS PROGRAMADAS (db/191, 13/10/2026): quien se va el 15 sigue de alta
  // y en su plaza hasta ese día, y se dice; para un día posterior ya no se le
  // ofrece. Sus plazas quedaron libres desde el día siguiente al programarla.
  // Sin la migración no hay ninguna.
  const seVaEl = await db.consulta(
    `SELECT p.conductor_id, to_char(p.fecha, 'YYYY-MM-DD') AS fecha
       FROM conductor_baja_programada p
       JOIN conductor_periodo_empleo e ON e.id = p.periodo_id AND e.baja IS NULL`)
    .then(r => new Map(r.rows.map(x => [String(x.conductor_id), x.fecha])))
    .catch(e => {
      if (e.code !== '42P01') console.warn('⚠️ [Planificador] bajas programadas:', e.message);
      return new Map();
    });

  // SIN EL ALTA CONFIRMADA (módulo 8, db/304, 26/11/2026): se le puede
  // planificar, pero sale en rojo; no vinculará coche hasta que la gestoría la
  // confirme (Gestoría › Altas). Sin la migración, nadie.
  const sinAlta = await require('../Gestoria/altas.service').sinConfirmar();

  const gente = new Map();
  conductores.rows.forEach(c => {
    const bajaPrevista = seVaEl.get(String(c.id)) || null;
    if (bajaPrevista && bajaPrevista < efectivo) return;   // ese día ya no está
    const libra = new Array(DIAS).fill(false);
    (c.libra || []).forEach(d => { libra[d - 1] = true; });
    gente.set(String(c.id), {
      id: String(c.id),
      nombre: c.nombre,
      dni: c.dni_nie || '',
      telefono: c.telefono || '',
      barrio: c.barrio || '',
      // "(9,4 h · A)": el promedio del mes corrido y su tramo. `null` = todavía
      // sin datos este mes (recién incorporado, o el cron aún no ha pasado).
      rendimiento: rend.get(Number(c.id)) || null,
      finPrueba: fechaDe(c.fin_prueba),
      turno: c.turno || '',
      turnoCodigo: c.turno_codigo || '',
      turnoId: c.turno_id || null,
      alta: fechaDe(c.alta),
      jornadaHoras: c.jornada_horas == null ? null : Number(c.jornada_horas),
      // La modalidad de 40 horas (db/229): «40x5» o «40x4». Vacía si no es de 40.
      modalidad: Number(c.jornada_horas) === jornada.TOPE_HORAS ? `40x${c.jornada_dias || 5}` : '',
      // Un correturno de 40x4 trabaja 4 días; el resto, lo que diga el catálogo.
      diasQueDebeCT: jornada.diasDeCt(c.jornada_horas, c.jornada_dias, c.dias_ct),
      // Lo que dice el banquillo: «40x5» o «40x4» si es de 40 horas (06/11/2026,
      // Camilo: «agregues lo de las jornadas 40x4 y 40x5 en el banquillo
      // también»); si no, las horas («32h»). Y « ETT» si va por la agencia.
      contrato: c.jornada_horas
        ? `${Number(c.jornada_horas) === jornada.TOPE_HORAS ? `40x${c.jornada_dias || 5}` : `${Number(c.jornada_horas)}h`}${c.contrato_tipo === 'ett' ? ' ETT' : ''}`
        : '',
      esEtt: c.contrato_tipo === 'ett',
      ettNombre: c.ett_nombre || '',
      // 'pendiente' | 'solicitada' si su alta ante la gestoría no está confirmada; null si lo está (o no aplica).
      sinAlta: sinAlta.get(String(c.id)) || null,
      // Ficha su turno por WhatsApp (db/148): iniciar suelta el motor y
      // terminar lo bloquea. Se enciende desde el botón «Fichaje».
      fichaCoche: !!c.ficha_coche,
      boltPendiente: !!c.bolt_pendiente,
      estado: c.estado_etiqueta || 'Activo',
      ausente: !!c.es_ausencia,
      // Su estado libera la plaza (vacaciones/suspendido/baja): sale del cuadrante.
      liberaPlaza: !!c.libera_plaza,
      // La ausencia tiene vuelta prevista (vacaciones/permiso), no es indefinida.
      finPrevisible: !!c.fin_previsible,
      // Cuando vuelve de la ausencia actual (para avisar la vuelta proxima).
      vuelveEl: fechaDe(c.estado_hasta),
      // La proxima ausencia que aun no ha empezado (para avisar "entra el...").
      proxAusencia: c.prox_desde ? { estado: c.prox_etiqueta, desde: fechaDe(c.prox_desde) } : null,
      // Su último día, si tiene la baja programada (db/191).
      bajaPrevista,
      libra,
      // Se rellenan con la cobertura, más abajo.
      trabaja: new Array(DIAS).fill(false),
      diasAsignados: 0,
      plazas: 0,
      rolFijo: false,
      rolCT: false,
      diasDePlaza: new Set(),
      // A qué coche entra y cuándo, si tiene plaza escrita para más adelante.
      llega: llegaDe.get(String(c.id)) || null,
    });
  });

  // ── La cobertura, día a día ────────────────────────────────────────────
  const indiceDia = new Map(fechas.map((f, i) => [f, i]));
  // vehiculo → turno → día → [conductores]
  const cubre = new Map();
  cobertura.rows.forEach(r => {
    const i = indiceDia.get(fechaDe(r.dia));
    if (i === undefined) return;
    const clave = `${r.vehiculo_id}|${r.turno_id}`;
    if (!cubre.has(clave)) cubre.set(clave, Array.from({ length: DIAS }, () => []));
    cubre.get(clave)[i].push(String(r.conductor_id));

    const p = gente.get(String(r.conductor_id));
    if (p && !p.trabaja[i]) { p.trabaja[i] = true; p.diasAsignados++; }
  });

  // ── Las asignaciones por plaza ─────────────────────────────────────────
  // La plaza muestra a quien esta vigente el dia EFECTIVO (no a quien estuvo
  // antes en la semana): asi "dejar vacia" -que cierra la asignacion la vispera-
  // limpia la celda de verdad, y el banquillo cuenta bien.
  const porPlaza = new Map();
  asignaciones.rows.forEach(a => {
    if (fechaDe(a.desde) <= efectivo && (!a.hasta || fechaDe(a.hasta) >= efectivo)) {
      porPlaza.set(String(a.plaza_id), a);
      const p = gente.get(String(a.conductor_id));
      if (p) {
        p.plazas++;
        // QUÉ ES ESTA PERSONA EN EL CUADRANTE, que no es lo mismo que su
        // contrato: fijo, correturnos, o las dos cosas. Hace falta para no
        // tratar a un fijo como a un CT a medio poner.
        if (a.rol === 'FIJO') p.rolFijo = true; else p.rolCT = true;
        // LOS DÍAS QUE LLEVA ESCRITOS EN SUS PLAZAS, que no es lo mismo que los
        // días que cubre esta semana.
        //
        // `diasAsignados` sale de la cobertura y cuenta lo que cae DENTRO de la
        // semana mirada: a quien entró el jueves le salen tres días aunque su
        // correturnos sea de seis. Para saber si a alguien le faltan días hay
        // que mirar su asignación, que no depende de la semana que se esté
        // viendo.
        // Si la plaza no tiene días escritos se cuentan los que le tocarían por
        // ser el correturnos de ese coche, que es lo que el tablero le pinta.
        const suyos = (a.dias && a.dias.length)
          ? a.dias
          : (sugeridoDe.get(String(a.plaza_id)) || []);
        suyos.forEach(d => p.diasDePlaza.add(Number(d)));
      }
    }
  });

  // ── El tablero ─────────────────────────────────────────────────────────
  const coches = [];
  const porVehiculo = new Map();
  plazas.rows.forEach(p => {
    const k = String(p.vehiculo_id);
    if (!porVehiculo.has(k)) {
      const coche = {
        idx: coches.length,
        vehiculoId: p.vehiculo_id,
        matricula: p.matricula,
        zona: p.zona || '',
        zonaId: p.base_zona_id || null,
        cuadranteId: p.cuadrante_id || null,
        cuadrante: p.cuadrante || '',
        // El número suelto, para poder ordenar sin parsear el nombre.
        cuadranteNum: p.cuadrante_num == null ? null : Number(p.cuadrante_num),
        // El descanso del coche (bloque): los días que libran sus fijos.
        descanso: descansoDe.get(String(p.vehiculo_id)) || [],
        // SIN CORRETURNOS (db/203): no lleva CT y cada fijo libra lo suyo.
        sinCT: sinCtDe.has(k),
        sinCTDesde: sinCtDe.get(k) || '',
        descansoTurno: {
          dia: descansoTurnoDe.get(`${p.vehiculo_id}|1`) || [],
          noche: descansoTurnoDe.get(`${p.vehiculo_id}|2`) || [],
        },
        // `estadoVeh` con el nombre que usa el front. Es el CODIGO de la base
        // ('O', 'R', 'T'...), no el simbolo de la hoja: quien decide que
        // significa operativo es `cat_estado_vehiculo`, no una lista de textos.
        estadoVeh: p.estado_operativo,
        operativo: !!p.es_operativo,
        visibleCobertura: !!p.visible_cobertura,
        // Seis plazas; se rellenan por su número de slot.
        personas: Array.from({ length: 6 }, () => null),
        semana: Array.from({ length: DIAS * 2 }, () => ({ id: '', nombre: '', conflicto: false })),
      };
      porVehiculo.set(k, coche);
      coches.push(coche);
    }
    const coche = porVehiculo.get(k);
    const a = porPlaza.get(String(p.plaza_id));
    const persona = a ? gente.get(String(a.conductor_id)) : null;
    const dias = new Array(DIAS).fill(false);
    (a && a.dias ? a.dias : []).forEach(d => { dias[d - 1] = true; });

    coche.personas[p.slot] = {
      plazaId: String(p.plaza_id),
      slot: p.slot,
      rol: p.rol,
      turno: p.turno,
      turnoCodigo: p.turno_codigo,
      ordenCt: p.orden_ct,
      // Cómo se llama esta plaza cuando hay que nombrarla en un mensaje.
      etiqueta: etiquetaPlaza(p.rol, p.orden_ct, p.turno),
      id: persona ? persona.id : '',
      nombre: persona ? persona.nombre : '',
      asignacionId: a ? String(a.id) : '',
      desde: a ? fechaDe(a.desde) : '',
      hasta: a ? fechaDe(a.hasta) : '',
      diasManual: dias,
      // Lo que le tocaría si nadie dice otra cosa: los días que libra el fijo.
      diasSugeridos: (sugeridoDe.get(String(p.plaza_id)) || []).map(d => d - 1),
      huerfano: !!(a && !persona),
      // El PRÓXIMO DUEÑO, si esta plaza tiene una asignación futura: para avisar
      // "→ Carlos, llega el X" aunque ahora esté vacía o con un temporal.
      futuro: proximoDe.get(String(p.plaza_id)) || null,
      // Su reserva, si la tiene (db/277): «Plaza reservada».
      reserva: reservaDe.get(String(p.plaza_id)) || null,
    };
  });

  // Una plaza que no existe en la base se pinta igual, vacía: el tablero tiene
  // seis huecos por coche pase lo que pase.
  coches.forEach(coche => {
    for (let k = 0; k < 6; k++) {
      if (coche.personas[k]) continue;
      coche.personas[k] = {
        plazaId: '', slot: k, rol: k < 2 ? 'FIJO' : 'CT',
        turno: k % 2 === 0 ? 'Día' : 'Noche', turnoCodigo: k % 2 === 0 ? 'dia' : 'noche',
        ordenCt: k < 2 ? null : (k < 4 ? 1 : 2),
        etiqueta: etiquetaPlaza(k < 2 ? 'FIJO' : 'CT', k < 2 ? null : (k < 4 ? 1 : 2),
          k % 2 === 0 ? 'Día' : 'Noche'),
        id: '', nombre: '', asignacionId: '', desde: '', hasta: '',
        diasManual: new Array(DIAS).fill(false), diasSugeridos: [], huerfano: false,
        reserva: null,
      };
    }
  });

  // ── La tira de cobertura, y los días sin cubrir ────────────────────────
  const turnoIdDe = new Map();
  plazas.rows.forEach(p => turnoIdDe.set(p.turno_codigo, p.turno_id));

  // DOS CUENTAS DISTINTAS, no una.
  //
  // Un día sin cubrir en un coche que NO TIENE FIJO no es un correturnos que
  // falte: es un fijo que falta. Meterlos en el mismo saco daba "faltan 53
  // correturnos" cuando 39 de esos huecos eran plazas de fijo vacías; el número
  // real de correturnos que faltan es 16. Un coche sin fijo no necesita quien lo
  // releve: necesita quien lo lleve.
  let diasSinCubrirDia = 0, diasSinCubrirNoche = 0;      // todo lo que no se cubre
  let ctDiasDia = 0, ctDiasNoche = 0;                     // solo en coches CON su fijo
  let fijosFaltanDia = 0, fijosFaltanNoche = 0;           // plazas de fijo vacías
  // CÓMO QUEDA CADA PLAZA CON TODO LO QUE YA ESTÁ ESCRITO (28/09/2026, lo pidió
  // Camilo): «faltan 7 fijos, pero si pongo a alguien del banquillo en una de
  // esas plazas, ya faltan 6», aunque entre el lunes que viene.
  //
  // Las dos direcciones, o la cuenta engaña:
  //   · vacía HOY con su próximo dueño escrito → no falta: llega.
  //   · ocupada HOY por alguien que se va (su asignación tiene fin) y sin nadie
  //     escrito detrás → falta: se queda vacía.
  // Sin lo segundo, quien cambia de coche (Juan Manuel, del 7222LVG al 8203LTR
  // el 05/10) contaba como fijo en los DOS a la vez.
  //
  // Un suplente con fin y con el titular escrito detrás no cambia nada: la
  // plaza tiene dueño antes y después.
  const planificados = [];                                // lo que llega: ya no falta
  const seVan = [];                                       // lo que se va sin relevo: falta
  const quedaCubierta = x => !!(x && (x.futuro || (x.id && !x.hasta)));
  coches.forEach(coche => {
    // LO QUE LE FALTA A ESTE COCHE, con la misma regla que las tarjetas pero sin
    // mirar si rueda: el iceberg (iceberg.js) lo necesita para decir en qué
    // escalón va también el coche que está en el taller.
    coche.falta = { fijo: {}, ct: {} };
    ['dia', 'noche'].forEach((codigo, off) => {
      const lista = cubre.get(`${coche.vehiculoId}|${turnoIdDe.get(codigo)}`)
        || Array.from({ length: DIAS }, () => []);
      // La plaza de fijo de ESTE turno (los slots 0 y 1 son los fijos de día y
      // de noche), mirada con lo que ya está escrito para más adelante.
      const plazaFijo = (coche.personas || [])[off] || {};
      const hayFijo = quedaCubierta(plazaFijo);
      coche.falta.fijo[codigo] = !hayFijo;
      if (coche.operativo) {
        // `vehiculoId` va para poder contarlo por base (iceberg.js).
        if (!plazaFijo.id && plazaFijo.futuro) {
          planificados.push({ rol: 'FIJO', matricula: coche.matricula, vehiculoId: coche.vehiculoId, turno: plazaFijo.turno,
            nombre: plazaFijo.futuro.nombre, desde: plazaFijo.futuro.desde });
        }
        if (plazaFijo.id && plazaFijo.hasta && !plazaFijo.futuro) {
          seVan.push({ rol: 'FIJO', matricula: coche.matricula, vehiculoId: coche.vehiculoId, turno: plazaFijo.turno,
            nombre: plazaFijo.nombre, hasta: plazaFijo.hasta });
        }
        if (!hayFijo) { if (off === 0) fijosFaltanDia++; else fijosFaltanNoche++; }
      }

      // LOS DÍAS DE CORRETURNOS QUE NADIE TIENE ESCRITOS.
      //
      // No es lo mismo que «los días que esta semana no se cubrieron», que es lo
      // que se contaba antes y sale de `f_cobertura`. La cobertura mira UNA
      // semana concreta, así que apuntaba como hueco cada día anterior a que el
      // titular entrase en el coche y cada día de quien está de baja. Medido el
      // 18/09/2026: de los huecos de coches con fijo, 117 eran de días YA
      // PASADOS y 47 de hoy en adelante, y la tarjeta pedía 28 correturnos
      // cuando al cuadrante le faltan 15. Se contrató por un número que medía
      // el pasado de la semana que tuvieras abierta.
      //
      // Lo que un coche necesita de correturnos son los días que libra su fijo
      // (`diasSugeridos`); lo que tiene es lo que sus CT llevan escrito. La
      // resta no depende de la semana que estés mirando.
      //
      // UN COCHE SIN CORRETURNOS (db/203) no pide ninguno: los días que libra
      // su fijo, ese turno el coche no sale, y está bien.
      const plazasCt = coche.sinCT ? []
        : [(coche.personas || [])[off + 2], (coche.personas || [])[off + 4]].filter(Boolean);
      const pide = new Set();
      plazasCt.forEach(x => (x.diasSugeridos || []).forEach(d => pide.add(d)));
      // Sin fijo del que heredar los días, el descanso del coche dice cuáles son.
      if (!pide.size && !coche.sinCT) (coche.descanso || []).forEach(d => pide.add(d - 1));
      // Los días con dueño, con lo ya escrito: los del próximo correturnos si
      // lo hay; si no, los del de hoy mientras no se vaya.
      const conDueno = new Set();
      plazasCt.forEach(x => {
        if (x.futuro && (x.futuro.dias || []).length) {
          x.futuro.dias.forEach(d => conDueno.add(d - 1));
          if (!x.id && coche.operativo) planificados.push({ rol: 'CT', matricula: coche.matricula, vehiculoId: coche.vehiculoId,
            turno: x.turno, nombre: x.futuro.nombre, desde: x.futuro.desde, dias: x.futuro.dias.length });
        } else if (x.id && !x.hasta) {
          (x.diasManual || []).forEach((v, i) => { if (v) conDueno.add(i); });
        } else if (x.id && x.hasta && coche.operativo) {
          seVan.push({ rol: 'CT', matricula: coche.matricula, vehiculoId: coche.vehiculoId,
            turno: x.turno, nombre: x.nombre, hasta: x.hasta });
        }
      });
      // Los días que piden correturnos y nadie tiene escritos, rueda o no.
      let ctSinDuenoBruto = 0;
      pide.forEach(d => { if (!conDueno.has(d)) ctSinDuenoBruto++; });
      coche.falta.ct[codigo] = ctSinDuenoBruto;
      // Con el fijo puesto o ya planificado: un coche cuyo fijo llega el lunes
      // también necesitará quien le releve.
      const ctSinDueno = (coche.operativo && hayFijo) ? ctSinDuenoBruto : 0;
      if (off === 0) ctDiasDia += ctSinDueno; else ctDiasNoche += ctSinDueno;

      let sinCubrir = 0;
      for (let d = 0; d < DIAS; d++) {
        const quienes = lista[d];
        const celda = coche.semana[d * 2 + off];
        // El relevo se marca ANTES de mirar si hay alguien: si a quien apartamos
        // no le sustituyó nadie al final, la celda queda vacía y el motivo es
        // justo lo que hay que leer ahí.
        const rel0 = relevoDe.get(`${coche.vehiculoId}|${codigo}|${fechas[d]}`);
        if (rel0) celda.relevo = { id: rel0.id, sale: rel0.sale, entra: rel0.entra, motivo: rel0.motivo };
        if (!quienes.length) {
          // El día que libra el fijo de un coche sin correturnos el coche no
          // sale ese turno: se dice («libra») y no cuenta como hueco.
          if (coche.sinCT && (coche.descansoTurno[codigo] || []).includes(d + 1)) {
            celda.libra = true;
            continue;
          }
          if (coche.operativo) sinCubrir++;
          continue;
        }
        const p = gente.get(quienes[0]);
        celda.id = quienes[0];
        celda.nombre = p ? p.nombre : '';
        // Dos personas cubriendo el mismo coche, turno y día. La base impide
        // que compartan PLAZA, no que un fijo y su correturnos se solapen.
        celda.conflicto = quienes.length > 1;
        if (celda.conflicto) celda.otros = quienes.slice(1).map(i => (gente.get(i) || {}).nombre || i);
        // ¿A alguien se le apartó de este coche este día? La cobertura ya lo ha
        // quitado —por eso el nombre de arriba es el bueno— pero hay que DECIRLO:
        // es lo que contesta "¿y por qué no sale el del cuadrante?".
      }
      if (off === 0) diasSinCubrirDia += sinCubrir; else diasSinCubrirNoche += sinCubrir;
      coche[off === 0 ? 'sinCubrirDia' : 'sinCubrirNoche'] = sinCubrir;
    });
  });

  // ── El banquillo, y los que NO son banquillo ───────────────────────────
  //
  // El banquillo es para PLANIFICAR, así que solo lleva a quien se puede
  // planificar hoy. Antes cargaba también con los de vacaciones y los de
  // permiso —con su etiqueta, pero mezclados— y había que leerse la lista
  // entera para saber a quién se podía colocar de verdad.
  //
  // Ahora son tres listas y cada una contesta a una pregunta distinta:
  //
  //   pendientes   a quién puedo poner en un coche AHORA.
  //   ausentesConVuelta  quién vuelve y cuándo (vacaciones, permiso): se
  //                planifica su regreso, no su hoy.
  //   ausentesSinFecha   quién está fuera sin fecha de vuelta (baja médica,
  //                suspensión). No se planifica, pero tiene que verse: antes
  //                desaparecía de la pantalla y nadie sabía por qué faltaba.
  //
  // Y EN EL BANQUILLO ENTRAN TAMBIÉN LOS CORRETURNOS A MEDIO PONER. Un CT con
  // dos días puestos de los cuatro que le tocan no está colocado: le faltan dos
  // días de trabajo y dos días de sueldo. Tenía su aviso arriba, pero no había
  // dónde ir a arreglarlo — la lista de a quién colocar no lo incluía porque
  // "ya tenía plaza".
  // EL SUELO SON CUATRO DÍAS, no «lo que le falte para su tope». Medido el
  // 18/09/2026: con el tope por contrato (6 días en un 40 h) entraban 92
  // personas, y 85 de ellas eran «5 de 6». Eso no es un correturnos a medio
  // poner, es el reparto normal de la semana. → `CT_SUELO_DIAS`, arriba.
  //
  // El Set era para juntar los días sin repetirlos; hacia fuera va una lista.
  // Un Set cruza el JSON como un objeto vacío, y quien lo recibiera vería `{}`.
  gente.forEach(p => { p.diasDePlaza = [...p.diasDePlaza].sort(); });
  const todos = [...gente.values()];
  const sinPlaza = todos.filter(p => !p.plazas);
  // SOLO CORRETURNOS DE VERDAD, y solo si llevan la semana entera.
  //
  // Dos cosas que hacían aparecer aquí a quien no tocaba:
  //
  //   · Un FIJO. Sus días no se le ponen: libra el descanso de su coche y
  //     trabaja el resto, así que contarle días contra la cuota de un CT no
  //     significa nada. `dias_ct` está en el catálogo de jornadas y lo tiene
  //     todo el mundo, fijos incluidos, así que no sirve para distinguir.
  //   · Contar los días de la SEMANA en vez de los de su asignación. A quien
  //     entró el jueves le salían tres días aunque su correturnos sea de seis,
  //     y a quien tiene dos días escritos le salían dos… que sí son dos. Solo
  //     el segundo caso hay que colocarlo, así que se cuentan los días de la
  //     plaza, que no cambian según la semana que estés mirando.
  const ctIncompleto = p => p.rolCT && !p.rolFijo && !p.ausente
    && p.diasQueDebeCT != null
    && p.diasDePlaza.length > 0
    && p.diasDePlaza.length < sueloCT(p.diasQueDebeCT);

  const pendientes = sinPlaza.filter(p => !p.ausente)
    .concat(todos.filter(ctIncompleto).map(p => ({
      ...p,
      diasPuestos: p.diasDePlaza.length,
      faltanDias: p.diasQueDebeCT - p.diasDePlaza.length,
    })));
  const ausentesConVuelta = sinPlaza.filter(p => p.ausente && p.finPrevisible);
  const ausentesSinFecha = sinPlaza.filter(p => p.ausente && !p.finPrevisible);
  const cuadrantes = await listarCuadrantes();
  // `SELECT *` a propósito: `orden` lo puso db/178 y lo quitó db/179 el mismo
  // día, y el tablero no puede caerse por una columna que va y viene. Sin ella,
  // las bases van por nombre (iceberg.js).
  // Con su ubicación, para el formulario de «Zonas» (21/10/2026).
  const zonasBase = (await db.consulta('SELECT * FROM base_zona WHERE activa')).rows
    .map(z => ({ id: z.id, nombre: z.nombre, orden: z.orden == null ? null : Number(z.orden),
                 lat: z.lat == null ? null : Number(z.lat), lng: z.lng == null ? null : Number(z.lng) }));

  // EL ICEBERG (05/10/2026): las bases, el escalón y las horas instaladas de
  // cada coche y cuadrante, y las tarjetas de cada base. Ver iceberg.js.
  const ice = require('./iceberg').decorar({
    coches, cuadrantes, zonas: zonasBase, gente,
    huerfanos: huerfanos.rows, planificados, seVan,
    plantelDe: lista => plantel(lista, gente),
  });
  const zonas = ice.zonas;

  // LAS PRÓXIMAS INCORPORACIONES (06/10/2026). Con red, como los relevos: si la
  // consulta falla, el tablero sale igual y la tarjeta no.
  const llegadas = await proximasIncorporaciones({ gente, cuadrantes, coches })
    .catch(e => { console.error('⚠️  [PLAN] próximas incorporaciones:', e.message); return []; });

  return {
    dia: efectivo,
    lunes,
    fechas,
    proximasIncorporaciones: llegadas,
    cuadrantes,
    zonas,
    dias: LETRAS,
    coches,
    // MODO EVENTOS: `vigente` es lo único que decide si se ven las columnas de
    // refuerzo. Va entero (con su hora de cierre calculada) para poder decir en
    // pantalla cuándo vuelve la normalidad y por qué es esa hora y no otra.
    eventos: eventos || { eventos: [], vigente: null, slotsRefuerzo: [4, 5] },
    // Las plazas de refuerzo se enseñan si hay evento… o si hay alguien dentro:
    // un refuerzo que sobrevive a su evento no puede quedarse invisible.
    refuerzoVisible: !!((eventos && eventos.vigente)
      || coches.some(c => [4, 5].some(s => ((c.personas || [])[s] || {}).id))),
    relevos,
    motivosRelevo: MOTIVOS_RELEVO,
    conductores: [...gente.values()],
    // El banquillo. Van las personas enteras y no sus ids: el front las pinta
    // por nombre y no tendria de donde sacarlo.
    pendientes,
    ausentesConVuelta,
    ausentesSinFecha,
    // Conductores sin coche porque el suyo salio de cobertura (taller...): hay
    // que recolocarlos, normalmente en un coche de emergencia.
    huerfanos: huerfanos.rows.map(h => ({
      asignacionId: String(h.asignacion_id),
      conductorId: String(h.conductor_id),
      conductor: h.conductor,
      matricula: h.matricula,
      estadoVeh: h.estado_operativo,
      estado: h.estado_etiqueta,
      zona: h.zona || '',
      // La clave de su base en `resumen.porZona` (iceberg.js), para filtrarlo.
      zonaClave: h.zonaClave || 'sin',
      turno: h.turno,
      rol: h.rol,
    })),
    // Las bajas de los últimos DIAS_BAJAS días, la más reciente primero.
    bajasRecientes: {
      dias: DIAS_BAJAS,
      lista: bajas.rows.map(b => ({
        conductorId: String(b.conductor_id),
        nombre: b.nombre,
        baja: b.baja,
        motivo: b.motivo || '',
        tipo: b.tipo,
        ett: b.ett_nombre || '',
        matricula: b.matricula || '',
        turno: b.turno || '',
      })).sort((a, b) => b.baja.localeCompare(a.baja) || a.nombre.localeCompare(b.nombre, 'es')),
    },
    // Coches de emergencia disponibles para colocar en un cuadrante.
    emergencia: emergencia.rows.map(e => ({
      vehiculoId: e.vehiculo_id,
      matricula: e.matricula,
      zona: e.zona || '',
      zonaId: e.base_zona_id || null,
    })),
    // Libranzas excepcionales activas esta semana.
    libranzasSemana: libranzasExc.rows.map(l => ({
      id: String(l.id),
      conductorId: String(l.conductor_id),
      conductor: l.conductor,
      diaTrabaja: fechaDe(l.dia_trabaja),
      diaLibra: fechaDe(l.dia_libra),
      motivo: l.motivo || '',
    })),
    resumen: {
      coches: coches.filter(c => c.operativo).length,
      diasSinCubrirDia,
      diasSinCubrirNoche,
      // A dos días por coche, un correturnos de 40 horas cubre seis días. Es lo
      // que convierte "faltan 14 días" en "hacen falta 3 personas", que es la
      // pregunta que se hace de verdad.
      //
      // Y se cuentan SOLO los días de coches que ya tienen su fijo: un coche sin
      // fijo no necesita quien lo releve, necesita quien lo lleve, y ese hueco se
      // cuenta aparte en `fijosQueFaltan`.
      //
      // `diasSinCubrir*` es OTRA cosa y se queda como está: los días de ESTA
      // semana en que nadie sale con el coche. Sirve para el día a día (quién no
      // va a salir), no para decidir a cuánta gente hay que contratar.
      ctQueFaltanDia: Math.ceil(ctDiasDia / 6),
      ctQueFaltanNoche: Math.ceil(ctDiasNoche / 6),
      fijosQueFaltanDia: fijosFaltanDia,
      fijosQueFaltanNoche: fijosFaltanNoche,
      // Para la tarjeta: lo que ya NO falta porque tiene dueño escrito a futuro,
      // y lo que SÍ falta aunque hoy esté ocupado, porque su dueño se va.
      planificados: planificados.sort((a, b) => a.desde.localeCompare(b.desde) || a.matricula.localeCompare(b.matricula)),
      seVan: seVan.sort((a, b) => a.hasta.localeCompare(b.hasta) || a.matricula.localeCompare(b.matricula)),
      pendientes: pendientes.length,
      ...plantel(coches, gente),
      // Las mismas tarjetas, base a base, más su iceberg (iceberg.js).
      porZona: ice.porZona,
      // Lo que vale un turno de quien aún no tiene calificación (la mediana).
      horasEstimadas: ice.estimada,
    },
    avisos: avisosDe(coches, gente),
  };
}

/**
 * LAS PRÓXIMAS INCORPORACIONES (06/10/2026, Camilo): quién va a entrar en un
 * coche de hoy en adelante, siendo
 *
 *   · GENTE NUEVA: es la primera plaza de su contrato abierto (una re-alta
 *     también cuenta: vuelve a empezar);
 *   · o alguien que VUELVE DE VACACIONES O DE BAJA MÉDICA, pero solo si le han
 *     cambiado de cuadrante mientras estaba fuera. Quien vuelve a su plaza de
 *     siempre —lo normal, y lo que deja escrito «Cubrir esta plaza»— no es
 *     noticia: sus compañeros son los mismos.
 *
 * Una vuelta es la plaza que empieza dentro de su ausencia o hasta 7 días
 * después de acabarla. Lo de «antes» es su ÚLTIMA plaza anterior a esta, no la
 * que tenía la víspera de irse: el cuadrante empieza el 03/09/2026 y hay
 * ausencias anotadas a toro pasado, así que la víspera muchas veces no tiene
 * nada escrito (Wellim se fue el 03/09; Rodrigo tiene un hueco justo el 09/09) y
 * los dos, que vuelven a su coche de siempre, salían como cambiados. Si no tenía
 * ninguna plaza antes, también cuenta como cambio. Y quien ya trabaja aquí y
 * solo cambia de coche no sale: no es una incorporación.
 *
 * Cuenta desde HOY, mires la semana que mires, como la tarjeta de bajas. Una
 * persona sale UNA vez con todas sus plazas (un correturnos entra en dos coches).
 */
const DIAS_TRAS_LA_VUELTA = 7;
// La baja por paternidad o maternidad (db/325) también: son semanas fuera.
const AUSENCIAS_DE_VUELTA = ['vacaciones', 'baja_medica', 'nacimiento'];

async function proximasIncorporaciones({ gente, cuadrantes, coches, desde = hoy() }) {
  const sinP = await pruebas.fuera('c');
  const r = await db.consulta(
    `SELECT a.conductor_id, to_char(a.desde, 'YYYY-MM-DD') AS desde,
            vp.vehiculo_id, vp.matricula, vp.rol, vp.orden_ct, vp.turno, vp.cuadrante_id,
            to_char(pe.alta, 'YYYY-MM-DD') AS alta,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
            -- ¿Su primera plaza en este contrato?
            NOT EXISTS (
              SELECT 1 FROM asignacion x
               WHERE x.conductor_id = a.conductor_id AND x.retirada_at IS NULL
                 AND x.desde < a.desde AND x.desde >= pe.alta) AS primera,
            aus.estado AS aus_estado,
            to_char(aus.desde, 'YYYY-MM-DD') AS aus_desde,
            to_char(aus.hasta, 'YYYY-MM-DD') AS aus_hasta,
            antes.cuadrantes AS antes_cuadrantes,
            antes.matriculas AS antes_matriculas,
            antes.claves AS antes_claves
       FROM asignacion a
       JOIN v_plaza vp  ON vp.plaza_id = a.plaza_id
       JOIN conductor c ON c.id = a.conductor_id AND NOT c.es_centinela${sinP}
       JOIN conductor_periodo_empleo pe ON pe.conductor_id = c.id AND pe.baja IS NULL
       -- La ausencia de la que vuelve: empezó antes de esta plaza y acabó como
       -- mucho una semana antes (o sigue abierta).
       LEFT JOIN LATERAL (
         SELECT h.estado, h.desde, h.hasta
           FROM conductor_estado_hist h
          WHERE h.conductor_id = a.conductor_id
            AND h.estado = ANY($2::text[])
            AND h.desde < a.desde
            AND (h.hasta IS NULL OR h.hasta >= a.desde - $3::int)
          ORDER BY h.desde DESC LIMIT 1) aus ON TRUE
       -- Su ÚLTIMA plaza antes de esta (todas las que empezaron ese mismo día:
       -- un correturnos lleva dos coches).
       LEFT JOIN LATERAL (
         SELECT array_agg(DISTINCT vp2.cuadrante_id) FILTER (WHERE vp2.cuadrante_id IS NOT NULL) AS cuadrantes,
                array_agg(DISTINCT vp2.matricula) AS matriculas,
                -- Con qué se compara: el cuadrante, y si el coche no está en
                -- ninguno, el propio coche (volver al mismo suelto no es cambio).
                array_agg(DISTINCT CASE WHEN vp2.cuadrante_id IS NOT NULL THEN 'c' || vp2.cuadrante_id
                                        ELSE 'v' || vp2.vehiculo_id END) AS claves
           FROM asignacion a2
           JOIN v_plaza vp2 ON vp2.plaza_id = a2.plaza_id
          WHERE aus.desde IS NOT NULL
            AND a2.conductor_id = a.conductor_id AND a2.retirada_at IS NULL
            AND a2.desde = (SELECT max(a3.desde) FROM asignacion a3
                             WHERE a3.conductor_id = a.conductor_id AND a3.retirada_at IS NULL
                               AND a3.desde < a.desde)) antes ON TRUE
      WHERE a.desde >= $1::date AND a.retirada_at IS NULL
      ORDER BY a.desde, a.conductor_id, vp.matricula`,
    [desde, AUSENCIAS_DE_VUELTA, DIAS_TRAS_LA_VUELTA]);

  const cuadranteDe = new Map((cuadrantes || []).map(cu => [String(cu.id), cu]));
  const cocheDe = new Map((coches || []).map(co => [String(co.vehiculoId), co]));
  const porPersona = new Map();
  for (const x of r.rows) {
    const antes = (x.antes_cuadrantes || []).map(String);
    // Quien vuelve de una ausencia ya estaba de alta: no es «nuevo» aunque no
    // tuviera plaza, y solo sale si le han cambiado de cuadrante (o de coche,
    // si el suyo no está en ninguno).
    const vuelve = !!x.aus_estado;
    const clave = x.cuadrante_id ? 'c' + x.cuadrante_id : 'v' + x.vehiculo_id;
    const cambio = vuelve && !(x.antes_claves || []).includes(clave);
    const nuevo = !vuelve && !!x.primera;
    if (!nuevo && !cambio) continue;
    const k = String(x.conductor_id);
    const persona = gente.get(k) || {};
    if (!porPersona.has(k)) {
      porPersona.set(k, {
        conductorId: k,
        nombre: persona.nombre || x.nombre,
        telefono: persona.telefono || '',
        desde: x.desde,
        motivo: nuevo ? 'nuevo' : x.aus_estado,
        alta: x.alta || '',
        ausencia: x.aus_estado ? { estado: x.aus_estado, desde: x.aus_desde, hasta: x.aus_hasta || '' } : null,
        antes: nuevo ? null : {
          cuadrantes: antes.map(id => (cuadranteDe.get(id) || {}).nombre).filter(Boolean),
          matriculas: x.antes_matriculas || [],
        },
        plazas: [],
      });
    }
    const p = porPersona.get(k);
    if (x.desde < p.desde) p.desde = x.desde;
    const puesto = etiquetaPlaza(x.rol, x.orden_ct, x.turno);
    // El mismo coche y puesto escrito en dos tramos sale una vez, el primero.
    if (p.plazas.some(y => y.vehiculoId === String(x.vehiculo_id) && y.puesto === puesto)) continue;
    const cu = x.cuadrante_id ? cuadranteDe.get(String(x.cuadrante_id)) : null;
    const coche = cocheDe.get(String(x.vehiculo_id));
    p.plazas.push({
      vehiculoId: String(x.vehiculo_id),
      matricula: x.matricula,
      desde: x.desde,
      puesto,
      esFijo: x.rol === 'FIJO',
      cuadranteId: cu ? String(cu.id) : '',
      cuadrante: cu ? cu.nombre : '',
      zona: (cu && cu.zona) || (coche && coche.zona) || '',
      // La clave de su base en el tablero (iceberg.js), para poder ir a ella.
      zonaClave: (cu && cu.iceberg && cu.iceberg.zona) || (coche && coche.iceberg && coche.iceberg.zona) || '',
    });
  }
  return [...porPersona.values()]
    .sort((a, b) => a.desde.localeCompare(b.desde) || String(a.nombre).localeCompare(String(b.nombre), 'es'));
}

/** Días de la semana en letras, para nombrar un reparto sin mirar el tablero. */
const LETRA_DIA = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];

/**
 * CUÁNTA GENTE HAY COLOCADA, por puesto y turno.
 *
 * Sustituye a "huecos día / huecos noche", que contaban CELDAS y no personas: 174
 * huecos no dice si faltan tres personas o treinta. Aquí se cuentan PERSONAS.
 *
 * Y se cuentan UNA VEZ cada una, no una por plaza. Un correturnos puede estar
 * repartido entre cuadrantes —L y M con una matrícula en el cuadrante 3, X y J con
 * otra en el 20— y eso es UN correturnos de cuatro días, no dos de dos. Por eso el
 * recuento va por persona y usa `diasAsignados`, que ya son los días DISTINTOS que
 * cubre sumando todas sus plazas.
 *
 * Un CT se da por bien puesto con 4 días o más. Con menos es una alerta: ni cubre
 * lo suyo ni cobra lo suyo. Y con más de 6 tampoco, que son los que marca el
 * convenio como tope.
 *
 * DOS NÚMEROS POR PUESTO, no uno: el BRUTO es quién tiene esa plaza en el papel;
 * el NETO descuenta a quien está de vacaciones o de baja. Los dos hacen falta y
 * dicen cosas distintas: el bruto es la plantilla que se paga, el neto es la
 * gente con la que se puede contar mañana. Con un solo número, 61 fijos de día
 * de los que 5 están de vacaciones se leen como 61 coches saliendo.
 */
function plantel(coches, gente) {
  const MAX_CT = 6;
  // persona → { rol, turnos:Set, plazas:[{matricula, turno, dias}] }
  const puesto = new Map();

  coches.forEach(coche => {
    (coche.personas || []).forEach(p0 => {
      // LO QUE LLEGA A UNA PLAZA VACÍA CUENTA YA (28/09/2026, lo pidió Camilo).
      // En el 1194LCK no hay fijo y Jonathan entra el 29/09: es un fijo más desde
      // hoy. Pero en el 0431MMZ David y Hamid tienen su relevo escrito (Wellim y
      // Charlie): cuatro nombres, DOS fijos — quien llega a una plaza ocupada no
      // suma. Y como se cuentan personas, quien cambia de coche sale una vez.
      const p = p0.id ? p0
        : (p0.futuro ? { ...p0, id: p0.futuro.conductorId, llega: p0.futuro.desde,
          diasManual: Array.from({ length: DIAS }, (_, i) => (p0.futuro.dias || []).includes(i + 1)) } : p0);
      if (!p.id) return;
      if (!puesto.has(p.id)) {
        puesto.set(p.id, { rolFijo: false, rolCT: false, turnoFijo: '', turnos: new Map(), plazas: [], dias: new Set() });
      }
      const q = puesto.get(p.id);
      if (p.llega && (!q.llega || p.llega < q.llega)) q.llega = p.llega;
      if (p0.id) q.actual = true;         // tiene plaza HOY (si no, solo llega)
      if (p.rol === 'FIJO') {
        q.rolFijo = true;
        // EL TURNO DE UN FIJO LO DICE SU PLAZA DE FIJO, y nada más. Abajo el
        // turno se decide por «donde tiene más días», y un fijo no tiene días
        // puestos en ninguna parte: los suyos son todos menos el descanso del
        // coche. Así que un fijo de día que además lleva un correturnos de
        // noche pesaba 0 contra 2 y se contaba como fijo de NOCHE. Hoy no hay
        // nadie así —lo comprobé el 18/09/2026—, pero el día que lo haya, la
        // plantilla de día perdería una persona y la de noche se inventaría una.
        if (!q.turnoFijo || p.turnoCodigo === 'dia') q.turnoFijo = p.turnoCodigo;
      } else q.rolCT = true;
      // Los días de ESA plaza: los puestos a mano o, si no, los que le tocan por
      // ser el correturnos de ese coche.
      const dias = (p.diasManual || []).some(Boolean)
        ? (p.diasManual || []).map((v, i) => (v ? i : -1)).filter(i => i >= 0)
        : (p.diasSugeridos || []);
      q.turnos.set(p.turnoCodigo, (q.turnos.get(p.turnoCodigo) || 0) + dias.length);
      // Los días de la PERSONA, sin repetir: dos en un coche y dos en otro son
      // cuatro. Es el mismo conjunto que se pinta en la columna «Reparto», así
      // que la cifra y las letras no se pueden contradecir.
      dias.forEach(i => q.dias.add(i));
      q.plazas.push({ matricula: coche.matricula, turno: p.turno, rol: p.rol,
                      dias: dias.map(i => LETRA_DIA[i]).join(''), llega: p.llega || '' });
    });
  });

  const r = {
    fijoDia: 0, fijoNoche: 0, ctDia: 0, ctNoche: 0, ctFlojos: 0, ctPasados: 0,
    // Los mismos, descontando a quien está de vacaciones o de baja.
    fijoDiaNeto: 0, fijoNocheNeto: 0, ctDiaNeto: 0, ctNocheNeto: 0, ctFlojosNeto: 0,
    ausentesColocados: 0, ctFlojosLista: [],
    // Quién se cuenta sin tener plaza hoy, porque llega a una plaza VACÍA: la
    // tarjeta lo dice al pasar el ratón (`tarjeta` = en qué número cuenta).
    llegan: [],
  };
  // Suma en el bruto siempre y en el neto solo si esa persona está disponible.
  const suma = (clave, disponible) => { r[clave]++; if (disponible) r[clave + 'Neto']++; };
  const anota = (clave, id, q) => {
    if (q.actual) return;
    const p = gente.get(id) || {};
    r.llegan.push({ tarjeta: clave, nombre: p.nombre || id, desde: q.llega || '',
      plazas: q.plazas.map(x => x.matricula).join(' · ') });
  };

  puesto.forEach((q, id) => {
    const p = gente.get(id) || {};
    // De vacaciones o de baja: tiene la plaza, pero mañana no sale con el coche.
    const fuera = !!p.ausente;
    if (fuera) r.ausentesColocados++;

    // Su turno es aquel donde tiene MÁS días. Quien está en los dos sale por el
    // que más pesa: contarlo dos veces inflaría el total de plantilla.
    let turno = 'dia', max = -1;
    q.turnos.forEach((n, t) => { if (n > max) { max = n; turno = t || 'dia'; } });

    if (q.rolFijo) {
      const k = q.turnoFijo === 'noche' ? 'fijoNoche' : 'fijoDia';
      suma(k, !fuera); anota(k, id, q);
      return;
    }
    if (!q.rolCT) return;

    // LOS DÍAS ESCRITOS EN SUS CUADRANTES, no los que cubre ESTA semana.
    //
    // Aquí se contaba `diasAsignados`, que sale de la cobertura y solo ve lo que
    // cae dentro de la semana que estás mirando. A Francisco, que entró en sus
    // dos coches el viernes 18 con L M X J puestos, le salían CERO días: sus
    // cuatro días ya habían pasado cuando empezó. Estaba perfectamente
    // planificado y la tarjeta pedía colocarlo. Medido el 18/09/2026: doce
    // correturnos avisados, once de ellos con sus cuatro días escritos.
    //
    // La cobertura sirve para saber quién sale mañana; para saber si un
    // cuadrante está completo hay que mirar el cuadrante.
    const dias = q.dias.size;
    if (dias >= sueloCT(p.diasQueDebeCT)) {
      const k = turno === 'noche' ? 'ctNoche' : 'ctDia';
      suma(k, !fuera); anota(k, id, q);
    } else {
      suma('ctFlojos', !fuera); anota('ctFlojos', id, q);
      r.ctFlojosLista.push({
        id, nombre: p.nombre || id, telefono: p.telefono || '', dias,
        turno: turno === 'noche' ? 'Noche' : 'Día',
        ausente: fuera ? (p.estado || 'Ausente') : '',
        reparto: q.plazas.map(x => `${x.matricula}${x.dias ? ' ' + x.dias : ' sin días'}` +
          (x.llega ? ` (desde el ${x.llega.split('-').reverse().join('/')})` : '')).join(' · '),
        llega: q.llega || '',
      });
    }
    if (dias > MAX_CT) r.ctPasados++;
  });

  r.ctFlojosLista.sort((a, b) => a.dias - b.dias || a.nombre.localeCompare(b.nombre));
  r.llegan.sort((a, b) => a.desde.localeCompare(b.desde) || a.nombre.localeCompare(b.nombre));
  return r;
}

/**
 * Lo que hay que mirar, dicho con nombres.
 *
 * No son todos los problemas posibles: son los que impiden que alguien salga a
 * trabajar, más los que hacen que el tablero mienta.
 */
function avisosDe(coches, gente) {
  const avisos = [];
  const di = (tipo, msg) => avisos.push({ tipo, msg });

  coches.forEach(coche => {
    if (!coche.operativo) return;
    coche.personas.forEach(p => {
      if (p.rol !== 'FIJO' || p.id) return;
      di('hueco', `${coche.matricula}: sin fijo de ${p.turno.toLowerCase()}`);
    });
    coche.semana.forEach((celda, i) => {
      if (!celda.conflicto) return;
      const turno = i % 2 === 0 ? 'día' : 'noche';
      di('conflicto', `${coche.matricula} ${LETRAS[Math.floor(i / 2)]} (${turno}): ` +
        `${celda.nombre} y ${(celda.otros || []).join(', ')} a la vez`);
    });
  });

  gente.forEach(p => {
    if (!p.plazas) return;
    if (!p.turnoId) di('sin_turno', `${p.nombre} está colocado y no tiene turno`);
    if (p.boltPendiente) di('bolt', `${p.nombre} no tiene cuenta de BOLT`);
    if (p.ausente) di('ausente', `${p.nombre} está ${p.estado.toLowerCase()} y ocupa plaza`);
    // UN CORRETURNOS A MEDIO PONER, dicho con su nombre. Mismo criterio que la
    // tarjeta y que el banquillo, a propósito: las tres cosas miran los días
    // ESCRITOS en sus cuadrantes y el mismo suelo. Antes miraba los días que
    // cubría ESTA semana y contra su tope de contrato, así que avisaba de diez
    // personas con sus cuatro días puestos y se callaba con las que entraban a
    // mitad de semana.
    const puestos = (p.diasDePlaza || []).length;
    if (p.rolCT && !p.rolFijo && puestos < sueloCT(p.diasQueDebeCT)) {
      di('faltan_dias', `${p.nombre} tiene ${puestos} día(s) puesto(s) de los ` +
        `${p.diasQueDebeCT || CT_SUELO_DIAS} que le tocan`);
    }
  });

  return avisos;
}

// ============================================================
// ESCRIBIR
// ============================================================

/** El día anterior, para cerrar lo que había el día antes de que entre el nuevo. */
function vispera(dia) {
  const d = new Date(dia + 'T00:00:00');
  d.setDate(d.getDate() - 1);
  return aISO(d);
}

/** El día siguiente: cuando vuelve el titular, justo después del reemplazo. */
function siguiente(dia) {
  const d = new Date(dia + 'T00:00:00');
  d.setDate(d.getDate() + 1);
  return aISO(d);
}

/**
 * "L M X" → [1, 2, 3].
 *
 * Se sigue aceptando escrito porque es como lo teclea Tráfico, pero ya no se
 * guarda así: acaba en filas de `asignacion_dia`. Devuelve null si hay algo que
 * no se entiende, y entonces no se guarda nada — antes un "L y M" se convertía
 * en solo el lunes sin decir una palabra.
 */
function parsearDias(txt) {
  if (Array.isArray(txt)) return txt.map(Number).filter(d => d >= 1 && d <= 7);
  const limpio = String(txt == null ? '' : txt).trim();
  if (!limpio) return [];
  const MAPA = { L: 1, M: 2, X: 3, J: 4, V: 5, S: 6, D: 7 };
  const dias = new Set();
  for (const trozo of limpio.toUpperCase().split(/[\s,;.+\-/]+/)) {
    if (!trozo) continue;
    // "LMX" pegado también vale: se lee letra a letra.
    for (const letra of trozo) {
      if (!MAPA[letra]) return null;
      dias.add(MAPA[letra]);
    }
  }
  return [...dias].sort((a, b) => a - b);
}

// ── PLANIFICAR SIN PISAR A NADIE ────────────────────────────────────────────
// Dos cosas físicamente imposibles que el tablero dejaba hacer en silencio:
//
//   1. QUE ALGUIEN LLEVE DOS COCHES EL MISMO DÍA. Da igual que uno sea de día y
//      otro de noche: no se puede, y además tienen que descansar. Por eso al
//      colocar a alguien hay que decir QUÉ DÍAS va a trabajar en esa matrícula
//      y comprobar que esos días los tiene libres. Trabajar en su libranza sí
//      vale —un correturnos vive de eso—; lo que no vale es doblar.
//
//   2. QUE DOS PERSONAS LLEVEN EL MISMO COCHE EL MISMO DÍA Y TURNO. El coche
//      tiene que estar libre ese día. Si aun así hay que meter a alguien —el
//      del cuadrante ha dicho que no sale, o está haciendo otra cosa en la
//      empresa— se puede A LA FUERZA, pero apartando al otro con nombre y
//      motivo. Eso es `plan_relevo`: el día que llegue, Control sabrá a quién
//      llamar, que es de lo que va todo esto.

/** Por qué se aparta al del cuadrante. El texto libre sigue siendo obligatorio. */
const MOTIVOS_RELEVO = [
  { codigo: 'no_sale',         etiqueta: 'El planificado no saldrá (no quiere)' },
  { codigo: 'otras_funciones', etiqueta: 'Estará con otras funciones en la empresa, no conducirá' },
  { codigo: 'descansa',        etiqueta: 'Le toca descansar y no puede doblar' },
  { codigo: 'no_localizado',   etiqueta: 'No se le localiza' },
  { codigo: 'baja_o_permiso',  etiqueta: 'Está de baja, permiso o similar' },
  { codigo: 'refuerzo',        etiqueta: 'Refuerzo por evento: hace falta el coche' },
  { codigo: 'otro',            etiqueta: 'Otro (lo explico abajo)' },
];
const ES_MOTIVO = new Set(MOTIVOS_RELEVO.map(m => m.codigo));

/** Suma días a un ISO caminando el calendario (a prueba del cambio de hora). */
function masDias(iso, n) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d, 12) + n * 86400000);
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** ISODOW (1=lunes) de un 'AAAA-MM-DD', sin pasar por la zona horaria local. */
function isodow(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return ((new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7) + 1;
}

/**
 * ¿SE PUEDE PONER A ESTA PERSONA EN ESTA PLAZA ESTOS DÍAS?
 *
 * Devuelve los días que va a trabajar en esa matrícula y, de cada uno, lo que
 * impide ponerlo. Se mira UNA SEMANA desde el día de entrada: es el ciclo
 * completo del cuadrante, y con eso salen todos los choques que se repiten.
 *
 * Un FIJO no elige días: trabaja todos menos los del descanso del coche. Se
 * calculan igual y se enseñan, porque la pregunta "¿qué días va a hacer?" es la
 * misma y la respuesta también tiene que verse antes de guardar.
 */
async function comprobarPlan({ plazaId, conductorId, dias, desde, hasta, soltar } = {}, cli) {
  if (!plazaId) throw new Error('Falta la plaza');
  if (!conductorId) throw new Error('Falta el conductor');
  // Con `cli` la comprobacion corre DENTRO de la transaccion que esta guardando,
  // asi que ve lo que esa misma tanda acaba de colocar. Sin el, contra el pool.
  const q = cli ? (sql, args) => cli.query(sql, args) : (sql, args) => db.consulta(sql, args);

  const p = (await q(
    `SELECT p.id, p.vehiculo_id, p.slot, s.rol, s.turno_id, s.orden_ct,
            v.matricula, t.codigo AS turno_codigo, t.etiqueta AS turno,
            EXISTS (SELECT 1 FROM vehiculo_sin_ct x
                     WHERE x.vehiculo_id = p.vehiculo_id AND (x.hasta IS NULL OR x.hasta >= CURRENT_DATE)) AS sin_ct
       FROM plaza p
       JOIN cat_slot s ON s.slot = p.slot
       JOIN turno t    ON t.id = s.turno_id
       JOIN vehiculo v ON v.id = p.vehiculo_id
      WHERE p.id = $1 AND p.baja_at IS NULL`, [plazaId])).rows[0];
  if (!p) throw new Error('Esa plaza ya no existe');
  if (p.rol === 'CT' && p.sin_ct) {
    throw new Error(`El ${p.matricula} no tiene correturnos: no se pueden agregar personas en esta matrícula`);
  }

  // Desde el día pedido, pero nunca antes de su alta: es cuando de verdad entra,
  // y los choques que importan son los de a partir de ahí (ver `entraDesde`).
  const entra = await entraDesde(q, conductorId, /^\d{4}-\d{2}-\d{2}$/.test(desde || '') ? desde : hoy());
  // Una semana, o menos si el "hasta" llega antes (un refuerzo de dos días).
  let fin = masDias(entra, 6);
  if (/^\d{4}-\d{2}-\d{2}$/.test(hasta || '') && hasta < fin) fin = hasta;

  // El descanso del coche (o el de ese fijo, en un coche sin correturnos) DÍA A
  // DÍA en la ventana, no el de hoy (17/12/2026). Con el de hoy, cambiar el
  // descanso desde el lunes que viene y poner al fijo desde ese lunes fallaba:
  // le contaba los días que el coche descansaba ANTES del cambio y chocaba con
  // el correturnos que ya cubría los nuevos (1210MJY, de L M a S D).
  const descansos = p.rol === 'CT' ? [] : (await q(
    `SELECT to_char(vd.desde, 'YYYY-MM-DD') AS desde, to_char(vd.hasta, 'YYYY-MM-DD') AS hasta,
            array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
       FROM vehiculo_descanso vd
       JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
      WHERE vd.vehiculo_id = $1
        AND (vd.turno_id IS NULL OR vd.turno_id = $2)
        AND vd.desde <= $4::date AND (vd.hasta IS NULL OR vd.hasta >= $3::date)
      GROUP BY vd.id, vd.desde, vd.hasta`, [p.vehiculo_id, p.turno_id, entra, fin])).rows;
  const descansoDel = d => new Set(descansos
    .filter(r => r.desde <= d && (!r.hasta || r.hasta >= d))
    .flatMap(r => (r.dias || []).map(Number)));

  // Los días que va a trabajar en ESTA matrícula. Para un fijo, los de la
  // semana en que entra; el bucle de abajo mira además el descanso de cada día.
  let laborales;
  if (p.rol === 'CT') {
    laborales = Array.isArray(dias) && dias.length
      ? [...new Set(dias.map(Number).filter(d => d >= 1 && d <= 7))].sort((a, b) => a - b)
      : ((await q('SELECT dias_sugeridos FROM v_plaza_ct_sugerida WHERE plaza_id = $1', [plazaId]))
          .rows[0] || {}).dias_sugeridos || [];
  } else {
    const descanso = descansoDel(entra);
    laborales = [1, 2, 3, 4, 5, 6, 7].filter(d => !descanso.has(d));
  }
  const trabajaEl = (d, dow) => (p.rol === 'CT' ? laborales.includes(dow) : !descansoDel(d).has(dow));

  // TODO lo que hace falta, en una consulta: lo que ya cubre ESA persona en la
  // ventana (choques) y quién cubre ESE coche y turno (el que habría que
  // apartar). Va de f_cobertura porque es la única verdad de "le tocaba salir".
  //
  // UNA DETRÁS DE OTRA, no en paralelo: cuando esto corre dentro de una
  // transacción `q` es el MISMO cliente de pg, y un cliente no atiende dos
  // consultas a la vez (avisa y en pg@9 será un error). Son tres consultas
  // pequeñas; el paralelo no se nota y el fallo sí.
  const cob = await (
    q(
      `SELECT to_char(c.dia, 'YYYY-MM-DD') AS dia, c.vehiculo_id, c.turno_id, c.conductor_id,
              c.plaza_id, c.asignacion_id, c.rol, v.matricula, t.codigo AS turno_codigo, t.etiqueta AS turno,
              COALESCE(NULLIF(btrim(co.nombre_bolt), ''),
                       btrim(co.nombre || ' ' || COALESCE(co.apellidos, ''))) AS conductor
         FROM f_cobertura($1::date, $2::date, TRUE) c
         JOIN vehiculo v  ON v.id = c.vehiculo_id
         JOIN turno t     ON t.id = c.turno_id
         JOIN conductor co ON co.id = c.conductor_id
        WHERE c.conductor_id = $3 OR (c.vehiculo_id = $4 AND c.turno_id = $5)
        ORDER BY c.dia`, [entra, fin, conductorId, p.vehiculo_id, p.turno_id]));
  const lib = await q(
    `SELECT COALESCE(array_agg(d.dia_semana ORDER BY d.dia_semana), '{}') AS dias
       FROM patron_libranza pl
       JOIN patron_libranza_dia d ON d.patron_id = pl.id
      WHERE pl.conductor_id = $1
        AND pl.desde <= $2::date AND (pl.hasta IS NULL OR pl.hasta >= $2::date)`,
    [conductorId, entra]);
  const quien = await q(
    `SELECT COALESCE(NULLIF(btrim(nombre_bolt), ''),
                     btrim(nombre || ' ' || COALESCE(apellidos, ''))) AS nombre
       FROM conductor WHERE id = $1`, [conductorId]);

  const libra = new Set((lib.rows[0].dias || []).map(Number));
  // `soltar` (15/12/2026, la IA): las asignaciones que el MISMO movimiento cierra
  // desde `desde` (mover a alguien de un coche a otro en una sola vez). Lo suyo ya
  // no estará ahí esos días: no choca. Sin `soltar`, como siempre.
  const sueltas = new Set((soltar || []).map(String));
  const filas = [];
  for (let d = entra; d <= fin; d = masDias(d, 1)) {
    const dow = isodow(d);
    if (!trabajaEl(d, dow)) continue;
    const delDia = cob.rows.filter(r => r.dia === d && !sueltas.has(String(r.asignacion_id)));

    // ¿Ya está en OTRO COCHE ese día? Lo imposible es llevar dos coches, no
    // hacer día y noche del MISMO: eso es un TodoTurno, existe desde siempre
    // (turnoSegunPlazas lo reconoce solo) y es justo lo que hace falta un fin
    // de semana de evento. Por eso se compara el vehículo, no el turno.
    const suyos = delDia.filter(r => String(r.conductor_id) === String(conductorId)
      && String(r.plaza_id) !== String(plazaId)
      && String(r.vehiculo_id) !== String(p.vehiculo_id));
    // ¿Y quién lleva ESTE coche y turno ese día, aparte de él?
    //
    // Ojo con quién NO cuenta: el que tiene ESTA MISMA PLAZA. Ponerse en una
    // plaza ocupada es la sustitución de toda la vida —el que estaba la suelta
    // y punto— y pedir un motivo por eso convertía en "a la fuerza" el
    // movimiento más normal del cuadrante. Lo que hay que preguntar es por el
    // que lleva el coche desde OTRA plaza (el fijo cuando entras de refuerzo,
    // el CT1 cuando entras de CT2): ese sí sigue teniendo su plaza y hay que
    // apartarlo de ese día diciendo por qué.
    const enElCoche = delDia.filter(r => String(r.vehiculo_id) === String(p.vehiculo_id)
      && String(r.turno_id) === String(p.turno_id)
      && String(r.conductor_id) !== String(conductorId)
      && String(r.plaza_id) !== String(plazaId));

    filas.push({
      dia: d, diaSemana: dow, letra: LETRAS[dow - 1],
      // Trabajar en su libranza VALE (es lo que hace un correturnos); que ese
      // día NO sea de libranza es lo que hay que mirar, porque significa que le
      // toca estar en otro sitio.
      esLibranza: libra.has(dow),
      choca: suyos.map(r => ({ matricula: r.matricula, turno: r.turno, rol: r.rol })),
      ocupado: enElCoche.map(r => ({
        conductorId: String(r.conductor_id), conductor: r.conductor,
        rol: r.rol, plazaId: String(r.plaza_id),
      })),
    });
  }

  const conChoque = filas.filter(f => f.choca.length);
  const conOcupado = filas.filter(f => f.ocupado.length);
  return {
    plazaId: String(plazaId),
    conductorId: String(conductorId),
    conductor: (quien.rows[0] || {}).nombre || '',
    matricula: p.matricula,
    turno: p.turno, rol: p.rol,
    etiqueta: etiquetaPlaza(p.rol, p.orden_ct, p.turno),
    desde: entra, hasta: fin,
    dias: laborales, letras: laborales.map(d => LETRAS[d - 1]).join(' '),
    filas,
    // DOS VEREDICTOS DISTINTOS, y no se arreglan igual:
    //   · doblar es imposible y no se puede forzar: primero hay que sacarlo del
    //     otro coche, y eso es otra decisión con su propio motivo.
    //   · el coche ocupado SÍ se puede forzar, apartando al otro con su porqué.
    bloqueado: conChoque.length > 0,
    forzable: conChoque.length === 0 && conOcupado.length > 0,
    limpio: conChoque.length === 0 && conOcupado.length === 0,
    motivos: MOTIVOS_RELEVO,
  };
}

/**
 * Aparta del coche, día a día, a quien lo tenía en el cuadrante.
 *
 * No se le toca la asignación: la semana que viene vuelve a llevarlo. Se le
 * aparta de ESOS días, con quién entra, el motivo y la firma.
 */
async function apartar(cli, { plazaId, conductorId, dias, desde, hasta, motivoCodigo, motivo, eventoId },
                       { usuarioId } = {}) {
  const motivoTxt = String(motivo || '').trim();
  if (!motivoTxt) throw new Error('Para planificar a la fuerza hay que decir POR QUÉ se deja fuera al otro');
  const cod = ES_MOTIVO.has(String(motivoCodigo || '')) ? motivoCodigo : 'otro';

  const plan = await comprobarPlan({ plazaId, conductorId, dias, desde, hasta }, cli);
  if (plan.bloqueado) {
    const f = plan.filas.find(x => x.choca.length);
    throw new Error(`${plan.conductor} ya lleva ${f.choca[0].matricula} (${f.choca[0].turno}) el ` +
      `${f.dia.split('-').reverse().join('/')}. Nadie puede llevar dos coches el mismo día: ` +
      'sácalo antes de ese coche.');
  }

  const p = (await cli.query(
    'SELECT vehiculo_id, turno_id FROM v_plaza WHERE plaza_id = $1', [plazaId])).rows[0];
  const puestos = [];
  for (const f of plan.filas) {
    for (const o of f.ocupado) {
      const r = await cli.query(
        `INSERT INTO plan_relevo (dia, turno_id, vehiculo_id, conductor_sale, conductor_entra,
                                  motivo_codigo, motivo, evento_id, usuario_id)
         VALUES ($1::date, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (dia, turno_id, vehiculo_id, conductor_sale) WHERE anulado_at IS NULL
         DO UPDATE SET conductor_entra = EXCLUDED.conductor_entra,
                       motivo_codigo = EXCLUDED.motivo_codigo,
                       motivo = EXCLUDED.motivo,
                       usuario_id = EXCLUDED.usuario_id,
                       creado_at = now()
         RETURNING id`,
        [f.dia, p.turno_id, p.vehiculo_id, Number(o.conductorId), Number(conductorId),
         cod, motivoTxt.slice(0, 300), eventoId || null, usuarioId || null]);
      puestos.push({ id: String(r.rows[0].id), dia: f.dia, sale: o.conductor, entra: plan.conductor });
    }
  }
  return puestos;
}

/** El evento al que pertenece un apaño (sus fechas), o null si no vale. */
async function eventoParaApano(cli, eventoId) {
  const r = await cli.query(
    `SELECT id, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
       FROM evento_operativo
      WHERE id = $1 AND cancelado_at IS NULL AND restaurado_at IS NULL`, [Number(eventoId)]);
  if (!r.rows.length) throw new Error('Ese evento ya no está abierto: el cambio sería permanente, quita la marca de "solo durante el evento"');
  return r.rows[0];
}

/** Deshacer un relevo: el del cuadrante vuelve a ser el que conduce ese día. */
async function quitarRelevo(id) {
  const r = await db.consulta(
    'UPDATE plan_relevo SET anulado_at = now() WHERE id = $1 AND anulado_at IS NULL RETURNING id',
    [Number(id)]);
  if (!r.rows.length) throw new Error('Ese relevo no existe o ya estaba deshecho');
  return { ok: true, id: String(id) };
}

/** Los relevos vivos de un rango, para pintarlos en el tablero y en Control. */
async function relevosEntre(desde, hasta) {
  const r = await db.consulta(
    `SELECT pr.id, to_char(pr.dia, 'YYYY-MM-DD') AS dia, pr.turno_id, pr.vehiculo_id,
            pr.motivo_codigo, pr.motivo, pr.creado_at,
            t.codigo AS turno_codigo, v.matricula,
            pr.conductor_sale, pr.conductor_entra,
            COALESCE(NULLIF(btrim(cs.nombre_bolt), ''), btrim(cs.nombre || ' ' || COALESCE(cs.apellidos, ''))) AS sale,
            COALESCE(NULLIF(btrim(ce.nombre_bolt), ''), btrim(ce.nombre || ' ' || COALESCE(ce.apellidos, ''))) AS entra,
            COALESCE(u.nombre, '') AS quien
       FROM plan_relevo pr
       JOIN turno t     ON t.id = pr.turno_id
       JOIN vehiculo v  ON v.id = pr.vehiculo_id
       JOIN conductor cs ON cs.id = pr.conductor_sale
       JOIN conductor ce ON ce.id = pr.conductor_entra
       LEFT JOIN usuario u ON u.id = pr.usuario_id
      WHERE pr.anulado_at IS NULL AND pr.dia BETWEEN $1::date AND $2::date
      ORDER BY pr.dia, v.matricula`, [desde, hasta]);
  return r.rows.map(x => ({
    id: String(x.id), dia: x.dia, turnoId: x.turno_id, turnoCodigo: x.turno_codigo,
    vehiculoId: String(x.vehiculo_id), matricula: x.matricula,
    saleId: String(x.conductor_sale), sale: x.sale,
    entraId: String(x.conductor_entra), entra: x.entra,
    motivoCodigo: x.motivo_codigo, motivo: x.motivo,
    quien: x.quien, creadoAt: x.creado_at,
  }));
}

/** La asignación viva de una plaza en una fecha. */
async function asignacionEn(cli, plazaId, dia) {
  const r = await cli.query(
    `SELECT id, conductor_id, desde, hasta FROM asignacion
      WHERE plaza_id = $1 AND desde <= $2 AND (hasta IS NULL OR hasta >= $2)
      ORDER BY desde DESC LIMIT 1`, [plazaId, dia]);
  return r.rows[0] || null;
}

/**
 * Deja libre una plaza a partir de un día.
 *
 * Cerrar y no borrar: quien estuvo ahí el mes pasado estuvo, y la cobertura de
 * esas semanas tiene que seguir cuadrando. Solo se borra la asignación que
 * todavía no había empezado, porque esa no llegó a pasar.
 */
async function liberar(cli, plazaId, dia, usuarioId, evento) {
  const a = await asignacionEn(cli, plazaId, dia);
  if (!a) return null;
  const desde = fechaDe(a.desde);

  // QUITAR A ALGUIEN DURANTE UN EVENTO ES QUITARLO ESOS DÍAS, NO PARA SIEMPRE.
  //
  // Este es el fallo que rompió el finde de la F1: se vaciaron las plazas de
  // correturnos para dejar solo fijos, y como "dejar vacía" cerraba la
  // asignación sin fecha de vuelta, el lunes esa gente no tenía plaza — y el
  // WhatsApp se lo dijo tal cual ("la semana que viene no tienes turnos").
  // Ahora se les devuelve su plaza el día siguiente al evento, igual que cuando
  // a alguien se le sustituye.
  let vuelta = null;
  if (evento && evento.hasta && desde < dia) {
    const d = (await cli.query(
      `SELECT a.conductor_id, a.hasta, a.evento_id,
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM asignacion a WHERE a.id = $1`, [a.id])).rows[0];
    // Si lo que se quita ya era un apaño del mismo evento, no se repone: quien
    // tiene que volver es el original, y su vuelta ya está puesta.
    if (d && String(d.evento_id || '') !== String(evento.id)) {
      vuelta = { conductorId: d.conductor_id, hasta: fechaDe(d.hasta), dias: d.dias || [] };
    }
  }

  if (desde >= dia) {
    await cli.query('DELETE FROM asignacion WHERE id = $1', [a.id]);
  } else {
    await cli.query('UPDATE asignacion SET hasta = $2 WHERE id = $1', [a.id, vispera(dia)]);
  }

  if (vuelta) {
    const rol = (await cli.query('SELECT rol FROM v_plaza WHERE plaza_id = $1', [plazaId])).rows[0];
    const desdeVuelta = siguiente(evento.hasta);
    if (!vuelta.hasta || vuelta.hasta >= desdeVuelta) {
      const v = await cli.query(
        `INSERT INTO asignacion (plaza_id, conductor_id, desde, hasta, usuario_id)
         VALUES ($1, $2, $3::date, $4, $5) RETURNING id`,
        [plazaId, vuelta.conductorId, desdeVuelta, vuelta.hasta || null, usuarioId || null]);
      await guardarDias(cli, v.rows[0].id, plazaId, (rol || {}).rol, vuelta.dias);
      await recordarTurno(cli, vuelta.conductorId, null, desdeVuelta, usuarioId);
    }
  }
  // SOLTAR una plaza también puede cambiar el turno: quien deja una de sus dos
  // fijas vuelve a ser de un turno solo. Se recalcula con lo que le QUEDA; si no
  // le queda ninguna, no se toca y el banquillo conserva el último que tuvo, que
  // es justo para lo que se guarda.
  await recordarTurno(cli, a.conductor_id, null, dia, usuarioId);
  return desde >= dia ? { id: a.id, borrada: true } : { id: a.id, cerrada: vispera(dia) };
}

/**
 * Coloca a alguien en una plaza desde un día.
 *
 * Las dos reglas que pidió Tráfico, y que aquí son una línea cada una:
 *
 *   · Sin "desde", desde el día que se está planificando.
 *   · Sin "hasta", indefinido. La plaza es suya hasta que alguien diga otra cosa.
 *
 * Los días de un correturnos, si no se dicen, son los que libra el fijo de ese
 * mismo coche y turno. Es lo que significa un correturnos: cubrir justo los días
 * que el fijo no está.
 */
/**
 * NADIE ENTRA EN UNA PLAZA ANTES DE SU ALTA (24/09/2026).
 *
 * Colocar a alguien «desde hoy» cuando su contrato empieza mañana lo dejaba de
 * titular HOY: el planificador lo pintaba ya en el coche y Control lo esperaba
 * y lo daba por «no ha salido». Le pasó a Víctor Jiménez Barbero (alta el 25,
 * colocado el 24) y ese mismo día a otros cuatro. Lo que se quería decir era
 * «este coche es suyo en cuanto entre», que es exactamente lo que hace esto: su
 * plaza empieza el día de su alta, y hasta entonces sale «→ llega el …», como
 * cualquier llegada futura.
 *
 * Mira su contrato ABIERTO: a quien volvió a entrar le vale su último alta.
 * Quien no tiene contrato abierto no se toca aquí.
 *
 * `q` es con qué se pregunta: el cliente de una transacción (`cli.query`) o el
 * pool, porque también la usa la comprobación previa, que puede ir sin
 * transacción.
 */
async function entraDesde(q, conductorId, fecha) {
  const r = (await q(
    `SELECT to_char(alta, 'YYYY-MM-DD') AS alta FROM conductor_periodo_empleo
      WHERE conductor_id = $1 AND baja IS NULL ORDER BY alta DESC LIMIT 1`, [Number(conductorId)])).rows[0];
  return r && r.alta && r.alta > fecha ? r.alta : fecha;
}
const ddmmaaaa = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');

async function colocar(cli, { plazaId, conductorId, desde, hasta, dias, evento }, { dia, usuarioId }) {
  const { entra, rol, hastaFinal, actual } =
    await calcularColocar(cli, { plazaId, conductorId, desde, hasta, evento }, { dia });

  // ── SI ES UN APAÑO DE EVENTO, LA VUELTA SE PREPARA AHORA ──────────────────
  // Colocar a alguien en una plaza ocupada cierra la asignación del que estaba.
  // Sin más, al acabar el evento esa plaza se quedaría VACÍA y el cuadrante no
  // volvería solo a lo de antes. Así que aquí, en el mismo movimiento:
  //
  //   1. el apaño se cierra el último día del evento (aunque no se diga), y
  //   2. al que sale se le REPONE ya, con fecha de entrada el día siguiente y
  //      los mismos días y el mismo "hasta" que tenía.
  //
  // Hacerlo ahora y no al cerrar el evento tiene una consecuencia que se nota:
  // la base dice la verdad sobre el futuro desde el primer minuto, así que el
  // WhatsApp de "tus turnos de la semana que viene" ya sale bien sin que nadie
  // haya cerrado nada. (El «hasta» del apaño, cortado al último día del evento,
  // ya viene en `hastaFinal`: lo decide calcularColocar.)
  const repuestos = [];

  // Ya está ahí: no se abre otra, se ajusta la que hay. Abrir una segunda por
  // cambiarle la fecha de fin partía su historia en dos sin motivo.
  if (actual && String(actual.conductor_id) === String(conductorId)) {
    await cli.query('UPDATE asignacion SET hasta = $2 WHERE id = $1', [actual.id, hastaFinal]);
    await guardarDias(cli, actual.id, plazaId, rol.rol, dias);
    await recordarTurno(cli, conductorId, rol.turno_id, entra, usuarioId);
    return { id: actual.id, ajustada: true };
  }

  // A QUIÉN HAY QUE REPONER: el que está ahora, si esto es un apaño de evento.
  // Se lee ANTES de soltarlo, que después ya no está.
  let desalojado = null;
  if (evento && evento.hasta && actual) {
    const d = (await cli.query(
      `SELECT a.conductor_id, a.desde, a.hasta, a.evento_id,
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM asignacion a WHERE a.id = $1`, [actual.id])).rows[0];
    // Si al que echamos ya era OTRO APAÑO DEL MISMO EVENTO, no se repone: el que
    // hay que devolver es el original, y su vuelta ya está puesta desde la
    // primera vez. Reponer al segundo dejaría dos personas en la misma plaza.
    if (d && String(d.evento_id || '') !== String(evento.id)) {
      desalojado = { conductorId: d.conductor_id, hasta: fechaDe(d.hasta), dias: d.dias || [] };
    }
  }

  if (actual) await liberar(cli, plazaId, entra, usuarioId);

  const r = await cli.query(
    `INSERT INTO asignacion (plaza_id, conductor_id, desde, hasta, usuario_id, evento_id)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [plazaId, conductorId, entra, hastaFinal, usuarioId || null, (evento && evento.id) || null]);
  await guardarDias(cli, r.rows[0].id, plazaId, rol.rol, dias);
  await recordarTurno(cli, conductorId, rol.turno_id, entra, usuarioId);

  // Y la vuelta del desalojado, al día siguiente del evento. Si su asignación ya
  // se acababa dentro del evento, no se repone: no había a dónde volver.
  if (desalojado && hastaFinal) {
    const vuelve = siguiente(hastaFinal);
    if (!desalojado.hasta || desalojado.hasta >= vuelve) {
      const v = await cli.query(
        `INSERT INTO asignacion (plaza_id, conductor_id, desde, hasta, usuario_id)
         VALUES ($1, $2, $3::date, $4, $5) RETURNING id`,
        [plazaId, desalojado.conductorId, vuelve, desalojado.hasta || null, usuarioId || null]);
      await guardarDias(cli, v.rows[0].id, plazaId, rol.rol, desalojado.dias);
      repuestos.push({ id: String(v.rows[0].id), conductorId: String(desalojado.conductorId), desde: vuelve });
    }
  }
  return { id: r.rows[0].id, nueva: true, ...(repuestos.length ? { repuestos } : {}) };
}

/**
 * LO QUE colocar DECIDE ANTES DE ESCRIBIR, sin escribir nada: desde cuándo entra
 * de verdad (nunca antes de su alta), hasta cuándo (el «hasta» pedido, cortado al
 * último día del evento si es un apaño y a la víspera de quien ya tiene la plaza
 * escrita para más adelante) y quién la tiene ese día. Aparte (15/12/2026) para
 * que la IA enseñe el cambio entero antes de que la persona lo confirme, con la
 * MISMA regla: colocar la llama dentro de su transacción. Lanza los mismos
 * errores que lanzaba colocar. `cli` es el cliente de la transacción o algo con
 * `query` que lea del pool.
 * → { entra, rol: { rol, turno_id }, hastaFinal, actual (asignación de ese día o null), futuro ('AAAA-MM-DD' o null) }
 */
async function calcularColocar(cli, { plazaId, conductorId, desde, hasta, evento }, { dia }) {
  // Desde el día que se dice —o el que se está mirando—, pero nunca antes de su alta.
  const pedido = desde || dia;
  const entra = await entraDesde((sql, a) => cli.query(sql, a), conductorId, pedido);
  if (hasta && hasta < entra) {
    throw new Error(`Esa persona entra el ${ddmmaaaa(entra)} (su alta): no puede llevar la plaza hasta el ${ddmmaaaa(hasta)}.`);
  }
  const rol = (await cli.query('SELECT rol, turno_id FROM v_plaza WHERE plaza_id = $1', [plazaId])).rows[0];
  if (!rol) throw new Error('Esa plaza ya no existe');

  // Un apaño de evento se cierra el último día del evento aunque no se diga
  // (ver colocar: al que sale se le repone el día siguiente).
  if (evento && evento.hasta) {
    if (!hasta || hasta > evento.hasta) hasta = evento.hasta;
  }

  // Auto-corte: si no hay "hasta" (o se pasa) y ya hay un ocupante FUTURO en la
  // plaza, se cierra la vispera de su llegada. Asi se puede colocar a alguien
  // "mientras llega el otro", y el otro lo desplaza solo el dia que entra. La
  // exclusion de la base rechazaria el solape; esto lo evita a proposito.
  let hastaFinal = hasta || null;
  const futuro = (await cli.query(
    'SELECT desde FROM asignacion WHERE plaza_id = $1 AND desde > $2 ORDER BY desde LIMIT 1',
    [plazaId, entra])).rows[0];
  if (futuro) {
    const tope = vispera(fechaDe(futuro.desde));
    if (!hastaFinal || hastaFinal > tope) hastaFinal = tope;
  }
  // Y si con eso se acaba ANTES de que entre —la plaza ya es de otro desde un día
  // anterior a su alta—, no hay hueco para él: se dice, en vez de dejar que la
  // base rechace una asignación que termina antes de empezar.
  if (hastaFinal && hastaFinal < entra) {
    throw new Error(`Esa plaza ya tiene dueño desde el ${ddmmaaaa(siguiente(hastaFinal))}, y esta persona no entra hasta el ${ddmmaaaa(entra)} (su alta).`);
  }

  const actual = await asignacionEn(cli, plazaId, entra);
  return { entra, rol, hastaFinal, actual, futuro: futuro ? fechaDe(futuro.desde) : null };
}

// TodoTurno. El id vive en la tabla `turno` y no cambia; tenerlo aquí evita una
// consulta en cada colocación solo para traducir la palabra.
const TURNO_TODOTURNO = 3;

/**
 * QUÉ TURNO ES ALGUIEN, SEGÚN LAS PLAZAS QUE OCUPA.
 *
 * La regla la puso Tráfico y es la de Akieme: QUIEN CUBRE LAS DOS PLAZAS FIJAS
 * DE UN COCHE es TodoTurno, porque lleva ese coche de punta a punta. No basta
 * con "dos plazas fijas" a secas: dos plazas de DÍA en dos coches distintos no
 * es TodoTurno, es un doble apunte que hay que mirar, y por eso se cuentan
 * TURNOS DISTINTOS y no plazas.
 *
 * Los fijos mandan sobre los correturnos: quien es fijo de noche y además hace
 * de correturnos de día sigue siendo de noche, que es donde está su coche.
 */
async function turnoSegunPlazas(cli, conductorId, dia) {
  const r = await cli.query(
    `SELECT s.rol, array_agg(DISTINCT s.turno_id) AS turnos
       FROM asignacion a
       JOIN plaza p    ON p.id = a.plaza_id AND p.baja_at IS NULL
       JOIN cat_slot s ON s.slot = p.slot
      WHERE a.conductor_id = $1
        AND a.desde <= $2::date AND (a.hasta IS NULL OR a.hasta >= $2::date)
      GROUP BY s.rol`,
    [conductorId, dia]);
  const de = rol => (r.rows.find(x => x.rol === rol) || {}).turnos || [];
  const turnos = de('FIJO').length ? de('FIJO') : de('CT');
  if (!turnos.length) return null;
  return turnos.length > 1 ? TURNO_TODOTURNO : Number(turnos[0]);
}

/**
 * LE DEJA APUNTADO SU TURNO al colocarlo en una plaza.
 *
 * El turno se venía LEYENDO de la plaza en vez de guardarse, y por eso al sacar
 * a alguien del cuadrante se quedaba "sin turno" en el banquillo: la plaza era
 * lo único que lo decía. De 220 personas, 3 tenían turno propio y 172 lo
 * heredaban de su coche.
 *
 * Se mira SIEMPRE el conjunto de sus plazas, no la que se acaba de tocar: dar a
 * alguien la segunda plaza fija de su coche lo convierte en TodoTurno, y eso no
 * se ve mirando solo la plaza nueva.
 *
 * Lo puesto A MANO no se toca. Tráfico puede decir "este es de noche aunque hoy
 * lo pongas de día", y esa decisión manda sobre dónde lo coloquen un martes. Lo
 * que sí se corrige es lo que puso este mismo código antes.
 */
async function recordarTurno(cli, conductorId, _turnoPlaza, desde, usuarioId) {
  if (!conductorId) return null;
  const turnoId = await turnoSegunPlazas(cli, conductorId, desde);
  if (!turnoId) return null;

  const actual = (await cli.query(
    `SELECT id, turno_id, origen FROM conductor_turno_hist
      WHERE conductor_id = $1 AND (hasta IS NULL OR hasta >= $2::date)
      ORDER BY desde DESC LIMIT 1`,
    [conductorId, desde])).rows[0];

  if (!actual) {
    const r = await cli.query(
      `INSERT INTO conductor_turno_hist (conductor_id, turno_id, desde, origen, usuario_id)
       VALUES ($1, $2, $3::date, 'planificador', $4) RETURNING id`,
      [conductorId, turnoId, desde, usuarioId || null]);
    return r.rows[0] || null;
  }
  if (actual.origen === 'manual') return null;              // lo decidió una persona
  if (Number(actual.turno_id) === turnoId) return null;     // ya está bien

  // Se corrige la fila vigente en vez de apilar otra: es el mismo turno de
  // siempre, solo que la plaza dice ahora otra cosa.
  await cli.query(
    `UPDATE conductor_turno_hist SET turno_id = $2, origen = 'planificador', usuario_id = $3
      WHERE id = $1`,
    [actual.id, turnoId, usuarioId || null]);
  return { id: actual.id, corregido: true };
}

/**
 * CUBRE la ausencia de quien ocupa una plaza, sin quitarle la plaza.
 *
 * Es lo que se pide cuando alguien se va de vacaciones: que otro lleve su coche
 * mientras tanto y que la plaza vuelva a ser suya el día que regresa. Con
 * `colocar` a secas no salía: esa le quita la plaza al titular y ya, y a la
 * vuelta había que acordarse de devolvérsela a mano.
 *
 * Sin fechas, se cogen las de su ausencia: la vuelta prevista de sus vacaciones
 * ES el último día del reemplazo. Con fechas, mandan las fechas —a veces el
 * sustituto entra dos días después, o se le deja un día más de margen—.
 *
 * Por dentro son tres tramos en la MISMA plaza, porque la base no deja dos
 * asignaciones solapadas ahí (`ex_asig_plaza`):
 *
 *   titular ─────┤   sustituto ├───────┤   titular ├─────────
 *              víspera        D        H         H+1
 *
 * El tercero solo se escribe si el reemplazo termina. Si la ausencia no tiene
 * vuelta (una baja médica), no hay fecha que poner y la plaza se queda con el
 * sustituto hasta que alguien diga otra cosa; se avisa desde la pantalla.
 */
async function cubrirAusencia({ plazaId, conductorId, desde, hasta, dias }, { dia, usuarioId } = {}) {
  if (!plazaId) throw new Error('Falta la plaza');
  if (!conductorId) throw new Error('Falta quién cubre');
  const base = dia || hoy();

  return db.transaccion(async cli => {
    const { plaza, titular, aus, entra, sale, diasFinal } =
      await calcularCubrir(cli, { plazaId, conductorId, desde, hasta, dias }, base);

    const finTitular = titular.hasta ? fechaDe(titular.hasta) : null;
    // Se corta el tramo del titular la víspera. Si aún no había empezado, se
    // borra: esa asignación no llegó a existir.
    if (fechaDe(titular.desde) >= entra) {
      await cli.query('DELETE FROM asignacion WHERE id = $1', [titular.id]);
    } else {
      await cli.query('UPDATE asignacion SET hasta = $2 WHERE id = $1', [titular.id, vispera(entra)]);
    }

    const sus = await cli.query(
      `INSERT INTO asignacion (plaza_id, conductor_id, desde, hasta, usuario_id)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [plazaId, conductorId, entra, sale, usuarioId || null]);
    await guardarDias(cli, sus.rows[0].id, plazaId, plaza.rol, diasFinal);

    // Y la plaza VUELVE a ser del titular al día siguiente. Esto es todo el
    // sentido de la operación: que nadie tenga que acordarse en tres semanas.
    let vuelta = null;
    if (sale && (!finTitular || finTitular > sale)) {
      const tras = siguiente(sale);
      const v = await cli.query(
        `INSERT INTO asignacion (plaza_id, conductor_id, desde, hasta, usuario_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [plazaId, titular.conductor_id, tras, finTitular, usuarioId || null]);
      await guardarDias(cli, v.rows[0].id, plazaId, plaza.rol,
        plaza.rol === 'CT' ? diasFinal : null);
      vuelta = { id: String(v.rows[0].id), desde: tras };
    }

    return {
      cubierta: { plazaId: String(plazaId), desde: entra, hasta: sale },
      titular: String(titular.conductor_id),
      ausencia: aus ? { etiqueta: aus.etiqueta, desde: fechaDe(aus.desde), hasta: fechaDe(aus.hasta) } : null,
      vuelve: vuelta,
    };
  });
}

/**
 * LO QUE cubrirAusencia DECIDE ANTES DE ESCRIBIR, sin escribir nada: el titular,
 * su ausencia, desde y hasta cuándo cubre el sustituto y con qué días. Aparte
 * (14/12/2026) para que la IA pueda enseñar el cambio entero antes de que la
 * persona lo confirme, con la MISMA regla (cubrirAusencia la usa dentro de su
 * transacción). `cli` es el cliente de la transacción o algo con `query` que
 * lea del pool.
 */
async function calcularCubrir(cli, { plazaId, conductorId, desde, hasta, dias }, base) {
  const plaza = (await cli.query('SELECT rol FROM v_plaza WHERE plaza_id = $1', [plazaId])).rows[0];
  if (!plaza) throw new Error('Esa plaza ya no existe');

  // El titular es quien la tiene HOY: si la plaza está vacía no hay nada que
  // cubrir, se coloca a alguien y punto.
  const titular = await asignacionEn(cli, plazaId, base);
  if (!titular) throw new Error('Esa plaza está libre: no hace falta cubrir a nadie, coloca al conductor directamente.');
  if (String(titular.conductor_id) === String(conductorId)) {
    throw new Error('Esa persona ya lleva esa plaza: elige a quien la cubre, no a quien se va.');
  }

  // La ausencia del titular, para las fechas por defecto. La MÁS PRÓXIMA que
  // no haya terminado: sirve tanto si ya está fuera como si se va la semana
  // que viene y se quiere dejar cubierto desde ya.
  const aus = (await cli.query(
    `SELECT h.desde, h.hasta, COALESCE(ce.etiqueta, h.estado) AS etiqueta
       FROM conductor_estado_hist h
       JOIN cat_estado_conductor ce ON ce.codigo = h.estado
      WHERE h.conductor_id = $1 AND ce.es_ausencia
        AND (h.hasta IS NULL OR h.hasta >= $2::date)
      ORDER BY h.desde LIMIT 1`, [titular.conductor_id, base])).rows[0];

  // Sin fechas puestas a mano: las de la ausencia. Nunca antes del día que se
  // está planificando, que reescribir el pasado no arregla nada.
  // Y nunca antes del alta de quien cubre: no puede cubrir a nadie antes de entrar.
  const entra = await entraDesde((sql, a) => cli.query(sql, a), conductorId,
    desde || (aus ? (fechaDe(aus.desde) > base ? fechaDe(aus.desde) : base) : base));
  const sale = hasta !== undefined && hasta !== null && hasta !== ''
    ? hasta
    : (aus && aus.hasta ? fechaDe(aus.hasta) : null);
  if (!desde && !aus) {
    throw new Error('Esa persona no tiene ninguna ausencia apuntada: pon las fechas del reemplazo a mano, '
      + 'o dale antes sus vacaciones desde la plantilla.');
  }
  if (sale && sale < entra) throw new Error('El reemplazo no puede terminar antes de empezar');

  // Los días del sustituto: los que se digan o, si no, LOS MISMOS que tenía el
  // titular. Un correturnos que cubre a otro cubre sus días, no unos nuevos.
  let diasFinal = dias;
  if ((!diasFinal || !diasFinal.length) && plaza.rol === 'CT') {
    const d = await cli.query(
      'SELECT array_agg(dia_semana ORDER BY dia_semana) AS d FROM asignacion_dia WHERE asignacion_id = $1',
      [titular.id]);
    diasFinal = (d.rows[0] || {}).d || null;
  }
  return { plaza, titular, aus, entra, sale, diasFinal };
}

/** Los días que cubre un correturnos. Un fijo no tiene: cubre todos menos los que libra. */
async function guardarDias(cli, asignacionId, plazaId, rol, dias) {
  await cli.query('DELETE FROM asignacion_dia WHERE asignacion_id = $1', [asignacionId]);
  if (rol !== 'CT') return;

  let lista = dias;
  if (!lista || !lista.length) {
    const s = await cli.query(
      'SELECT dias_sugeridos FROM v_plaza_ct_sugerida WHERE plaza_id = $1', [plazaId]);
    lista = (s.rows[0] || {}).dias_sugeridos || [];
  }
  for (const d of lista) {
    await cli.query(
      'INSERT INTO asignacion_dia (asignacion_id, dia_semana) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [asignacionId, d]);
  }
}

// ── El descanso, por coche (el bloque del cuadrante) ────────────────────────
// El descanso vive en el COCHE (vehiculo_descanso, db/56). Sus fijos libran esos
// dias porque f_cobertura lee el descanso del coche de su plaza; no se copia
// nada a cada conductor. La libranza excepcional (por conductor) manda encima.

/**
 * Pone (con fecha) el descanso de un coche desde un dia. Vacio = sin descanso.
 *
 * `turnoId` (db/203): sin él, el descanso del coche entero —los dos fijos, el
 * bloque del cuadrante—; con 1 o 2, solo el del fijo de ese turno, que es lo
 * que lleva un coche sin correturnos.
 */
async function ponerDescansoCoche(cli, vehiculoId, dias, dia, usuarioId, turnoId = null) {
  const act = (await cli.query(
    `SELECT id, desde FROM vehiculo_descanso
      WHERE vehiculo_id = $1 AND turno_id IS NOT DISTINCT FROM $3::smallint
        AND desde <= $2 AND (hasta IS NULL OR hasta >= $2)
      ORDER BY desde DESC LIMIT 1`, [vehiculoId, dia, turnoId])).rows[0];
  if (act) {
    // Cerrar la vispera; borrar si aun no habia empezado (no llego a pasar).
    if (fechaDe(act.desde) >= dia) await cli.query('DELETE FROM vehiculo_descanso WHERE id = $1', [act.id]);
    else await cli.query('UPDATE vehiculo_descanso SET hasta = $2 WHERE id = $1', [act.id, vispera(dia)]);
  }
  if (!dias || !dias.length) return null;
  // AUTO-CORTE, como en las plazas (`colocar`): si el coche ya tiene un descanso
  // ESCRITO PARA MÁS ADELANTE, el nuevo dura hasta la víspera y el futuro se
  // respeta. Sin esto el nuevo iba «desde hoy y para siempre», pisaba al futuro
  // y la base lo rechazaba (ex_vehdesc_solape). Pasó con el 8203LTR el
  // 28/09/2026: tenía uno escrito desde el 05/10 y no se dejaba intercambiar
  // con ningún coche, ni cambiarle el descanso, ni meterlo en un bloque.
  // Lo escrito para más adelante que chocaría: el del mismo turno o uno común
  // (que ocupa los dos).
  const sig = (await cli.query(
    `SELECT desde FROM vehiculo_descanso
      WHERE vehiculo_id = $1 AND desde > $2
        AND (turno_id IS NULL OR $3::smallint IS NULL OR turno_id = $3::smallint)
      ORDER BY desde LIMIT 1`, [vehiculoId, dia, turnoId])).rows[0];
  const hasta = sig ? vispera(fechaDe(sig.desde)) : null;
  const r = await cli.query(
    'INSERT INTO vehiculo_descanso (vehiculo_id, desde, hasta, usuario_id, turno_id) VALUES ($1, $2, $3, $4, $5) RETURNING id',
    [vehiculoId, dia, hasta, usuarioId || null, turnoId]);
  for (const d of dias) {
    await cli.query('INSERT INTO vehiculo_descanso_dia (descanso_id, dia_semana) VALUES ($1, $2) ON CONFLICT DO NOTHING',
      [r.rows[0].id, d]);
  }
  return r.rows[0].id;
}

/**
 * Si el bloque de días de un coche choca con el de otro de su cuadrante: dos
 * bloques no comparten día, porque el mismo correturnos cubre los dos. Solo
 * cuentan los descansos del coche entero; un coche sin correturnos (db/203) no
 * tiene bloque y no choca con nadie.
 */
async function chocaEnElCuadrante(q, vehiculoId, dias) {
  if (!dias.length) return null;
  const dup = await q(
    `SELECT v2.matricula, array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
       FROM vehiculo v1
       JOIN vehiculo v2 ON v2.cuadrante_id = v1.cuadrante_id AND v2.id <> v1.id
       JOIN vehiculo_descanso vd ON vd.vehiculo_id = v2.id AND vd.hasta IS NULL AND vd.turno_id IS NULL
       JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
      WHERE v1.id = $1 AND v1.cuadrante_id IS NOT NULL
      GROUP BY v2.id, v2.matricula
     HAVING array_agg(vdd.dia_semana) && $2::smallint[]`,
    [vehiculoId, dias]);
  return dup.rows[0] || null;
}
const mensajeChoque = d =>
  `Esos días chocan con ${d.matricula} (${(d.dias || []).map(x => LETRAS[x - 1]).join('/')}) en el cuadrante: no pueden compartir día`;

const TURNO_ID = { dia: 1, noche: 2 };

/** ¿Está sin correturnos ese coche ese día? (db/203) */
async function sinCorreturnosEn(q, vehiculoId, dia) {
  const r = await q(
    `SELECT to_char(desde, 'YYYY-MM-DD') AS desde FROM vehiculo_sin_ct
      WHERE vehiculo_id = $1 AND desde <= $2 AND (hasta IS NULL OR hasta >= $2) LIMIT 1`, [vehiculoId, dia]);
  return r.rows[0] || null;
}

/**
 * Fija el descanso de un coche. Sin turno, el del coche entero (el bloque): sus
 * dos fijos libran esos días y su correturnos los cubre. Con `turno` ('dia' o
 * 'noche'), el de ese fijo, y solo en un coche sin correturnos (db/203).
 */
async function fijarDescanso(vehiculoId, dias, { dia, usuarioId, turno } = {}) {
  const c = await comprobarDescanso(vehiculoId, dias, { dia, turno });
  await db.transaccion(async cli => { await ponerDescansoCoche(cli, vehiculoId, c.dias, c.dia, usuarioId, c.turnoId); });
  return turno ? { dia: c.dia, dias: c.dias, turno } : { dia: c.dia, dias: c.dias };
}

/**
 * LO QUE fijarDescanso COMPRUEBA ANTES DE ESCRIBIR, sin escribir nada. Aparte
 * (14/12/2026) para que la IA pueda preparar el cambio con las MISMAS reglas que
 * la pantalla y enseñarlo antes de que la persona lo confirme; fijarDescanso la
 * llama primero, así que la regla sigue estando en un solo sitio.
 * → { dia, dias, turnoId } (turnoId null = el descanso del coche entero).
 */
async function comprobarDescanso(vehiculoId, dias, { dia, turno } = {}) {
  if (!vehiculoId) throw new Error('Falta el coche');
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const parsed = parsearDias(dias);
  if (parsed === null) throw new Error('No entiendo los días. Escríbelos como L M X J V S D.');
  const q = (sql, args) => db.consulta(sql, args);
  const sinCt = await sinCorreturnosEn(q, vehiculoId, efectivo);
  if (turno) {
    const turnoId = TURNO_ID[turno];
    if (!turnoId) throw new Error('El turno es «dia» o «noche»');
    if (!sinCt) throw new Error('Solo un coche sin correturnos lleva un descanso distinto para cada fijo');
    return { dia: efectivo, dias: parsed, turnoId };
  }
  if (sinCt) throw new Error('Este coche no tiene correturnos: cada fijo tiene su propio descanso (el de día y el de noche)');
  // Si el coche esta en un cuadrante, no puede repetir el bloque de dias de otro.
  const choca = await chocaEnElCuadrante(q, vehiculoId, parsed);
  if (choca) throw new Error(mensajeChoque(choca));
  return { dia: efectivo, dias: parsed, turnoId: null };
}

/** El descanso de un coche un día: el común y el de cada fijo (ISODOW). */
async function descansosDe(cli, vehiculoId, dia) {
  const r = await cli.query(
    `SELECT vd.turno_id, array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
       FROM vehiculo_descanso vd
       JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
      WHERE vd.vehiculo_id = $1 AND vd.desde <= $2 AND (vd.hasta IS NULL OR vd.hasta >= $2)
      GROUP BY vd.turno_id`, [vehiculoId, dia]);
  const de = t => ((r.rows.find(x => (x.turno_id == null ? null : Number(x.turno_id)) === t) || {}).dias || []).map(Number);
  return { comun: de(null), dia: de(1), noche: de(2) };
}

/**
 * Pone de una vez el descanso de un coche (el común o el de cada fijo) desde un
 * día: lo que lo cubría ese día se cierra la víspera; lo escrito para más
 * adelante se respeta (`ponerDescansoCoche` corta antes).
 */
async function ponerDescansos(cli, vehiculoId, desc, dia, usuarioId) {
  await cli.query('DELETE FROM vehiculo_descanso WHERE vehiculo_id = $1 AND desde = $2', [vehiculoId, dia]);
  await cli.query(
    `UPDATE vehiculo_descanso SET hasta = $3
      WHERE vehiculo_id = $1 AND desde < $2 AND (hasta IS NULL OR hasta >= $2)`, [vehiculoId, dia, vispera(dia)]);
  if ((desc.dia || []).length || (desc.noche || []).length) {
    await ponerDescansoCoche(cli, vehiculoId, desc.dia || [], dia, usuarioId, 1);
    await ponerDescansoCoche(cli, vehiculoId, desc.noche || [], dia, usuarioId, 2);
  } else {
    await ponerDescansoCoche(cli, vehiculoId, desc.comun || [], dia, usuarioId);
  }
}

/** Deja sin descanso un coche desde un día: cierra lo que lo cubre y borra lo de después. */
async function cerrarDescansos(cli, vehiculoId, dia) {
  await cli.query('DELETE FROM vehiculo_descanso WHERE vehiculo_id = $1 AND desde >= $2', [vehiculoId, dia]);
  await cli.query(
    `UPDATE vehiculo_descanso SET hasta = $3
      WHERE vehiculo_id = $1 AND desde < $2 AND (hasta IS NULL OR hasta >= $2)`, [vehiculoId, dia, vispera(dia)]);
}

/**
 * Saca a los correturnos de un coche desde un día: cierra la víspera a quien lo
 * llevaba y borra lo que estaba escrito para después. Devuelve a quién.
 */
async function soltarCorreturnos(cli, vehiculoId, dia, usuarioId) {
  const cts = (await cli.query(
    `SELECT a.id, a.conductor_id, to_char(a.desde, 'YYYY-MM-DD') AS desde, t.etiqueta AS turno,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre
       FROM asignacion a
       JOIN plaza p     ON p.id = a.plaza_id AND p.baja_at IS NULL
       JOIN cat_slot s  ON s.slot = p.slot AND s.rol = 'CT'
       JOIN turno t     ON t.id = s.turno_id
       JOIN conductor c ON c.id = a.conductor_id
      WHERE p.vehiculo_id = $1 AND (a.hasta IS NULL OR a.hasta >= $2)
      ORDER BY s.slot, a.desde`, [vehiculoId, dia])).rows;
  for (const a of cts) {
    if (a.desde >= dia) await cli.query('DELETE FROM asignacion WHERE id = $1', [a.id]);
    else await cli.query('UPDATE asignacion SET hasta = $2 WHERE id = $1', [a.id, vispera(dia)]);
  }
  // Su turno se recalcula con las plazas que les queden, como al soltar una.
  for (const id of new Set(cts.map(a => String(a.conductor_id)))) {
    await recordarTurno(cli, id, null, dia, usuarioId);
  }
  return cts.map(a => ({ conductorId: String(a.conductor_id), nombre: a.nombre, turno: a.turno, desde: a.desde }));
}

/** Quita la marca «sin correturnos» desde un día (cierra la víspera o borra la que no empezó). */
async function quitarMarcaSinCt(cli, vehiculoId, dia) {
  await cli.query('DELETE FROM vehiculo_sin_ct WHERE vehiculo_id = $1 AND desde >= $2', [vehiculoId, dia]);
  await cli.query(
    `UPDATE vehiculo_sin_ct SET hasta = $3
      WHERE vehiculo_id = $1 AND desde < $2 AND (hasta IS NULL OR hasta >= $2)`, [vehiculoId, dia, vispera(dia)]);
}

/** Desde cuándo vale un cambio de «sin correturnos»: el día que se mira, nunca antes de hoy. */
const desdeHoy = dia => {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  return d < hoy() ? hoy() : d;
};

/**
 * «SIN CORRETURNOS» (15/10/2026, db/203). Camilo: «hay unos coches que no tienen
 * correturnos y los fijos descansan en días diferentes».
 *
 * Desde ese día (nunca hacia atrás: el pasado del coche tuvo correturnos y su
 * cobertura tiene que seguir cuadrando):
 *
 *   1. Fuera sus correturnos: a quien lo llevaba se le cierra la víspera y lo
 *      escrito para después se borra. Se devuelve quiénes, para decirlo.
 *   2. Su descanso pasa a ser el de cada fijo: los dos empiezan librando los
 *      días que libraba el coche, y luego se cambia el de cada uno.
 *   3. La marca, con fecha. A partir de ahí la base no deja poner a nadie en
 *      sus plazas de correturnos (el disparador de db/203).
 *
 * Puede seguir en su cuadrante: está para eso, para tener uno.
 */
async function quitarCorreturnos(vehiculoId, { dia, usuarioId } = {}) {
  if (!vehiculoId) throw new Error('Falta el coche');
  const efectivo = desdeHoy(dia);
  return db.transaccion(async cli => {
    const v = (await cli.query('SELECT id, matricula FROM vehiculo WHERE id = $1 AND baja_at IS NULL', [vehiculoId])).rows[0];
    if (!v) throw new Error('Ese coche ya no existe: recarga el tablero');
    const ya = (await cli.query(
      `SELECT to_char(desde, 'YYYY-MM-DD') AS desde FROM vehiculo_sin_ct
        WHERE vehiculo_id = $1 AND (hasta IS NULL OR hasta >= $2) ORDER BY desde LIMIT 1`, [vehiculoId, efectivo])).rows[0];
    if (ya) throw new Error(`El ${v.matricula} ya está sin correturnos desde el ${ddmmaaaa(ya.desde)}`);

    const quitados = await soltarCorreturnos(cli, vehiculoId, efectivo, usuarioId);

    const antes = await descansosDe(cli, vehiculoId, efectivo);
    const dias = antes.comun.length ? antes.comun : [...new Set([...antes.dia, ...antes.noche])].sort();
    await cerrarDescansos(cli, vehiculoId, efectivo);
    if (dias.length) {
      await ponerDescansoCoche(cli, vehiculoId, dias, efectivo, usuarioId, 1);
      await ponerDescansoCoche(cli, vehiculoId, dias, efectivo, usuarioId, 2);
    }

    await cli.query('INSERT INTO vehiculo_sin_ct (vehiculo_id, desde, usuario_id) VALUES ($1, $2, $3)',
      [vehiculoId, efectivo, usuarioId || null]);

    // Una plaza de correturnos RESERVADA (db/277): no se toca, se dice.
    const plazasCt = new Set((await cli.query(
      `SELECT plaza_id FROM v_plaza WHERE vehiculo_id = $1 AND rol = 'CT'`, [vehiculoId])).rows.map(r => String(r.plaza_id)));
    const reservas = (await require('./reservas.repo').abiertas())
      .filter(r => plazasCt.has(String(r.plaza_id))).map(r => r.conductor_id ? r.nombre : 'Sin nombre');

    return { dia: efectivo, matricula: v.matricula, quitados, descanso: dias, reservas };
  });
}

/**
 * LA VUELTA: el coche vuelve a llevar correturnos desde ese día. Se le da otra
 * vez UN descanso, el del coche entero (el bloque, que es lo que cubre el CT),
 * con la misma regla de siempre: no puede compartir día con otro bloque de su
 * cuadrante. Los correturnos se ponen después, como en cualquier coche.
 */
async function volverConCorreturnos(vehiculoId, dias, { dia, usuarioId } = {}) {
  if (!vehiculoId) throw new Error('Falta el coche');
  const efectivo = desdeHoy(dia);
  const parsed = parsearDias(dias);
  if (parsed === null) throw new Error('No entiendo los días. Escríbelos como L M X J V S D.');
  return db.transaccion(async cli => {
    const v = (await cli.query('SELECT id, matricula FROM vehiculo WHERE id = $1', [vehiculoId])).rows[0];
    if (!v) throw new Error('Ese coche ya no existe: recarga el tablero');
    const marca = (await cli.query(
      'SELECT 1 FROM vehiculo_sin_ct WHERE vehiculo_id = $1 AND (hasta IS NULL OR hasta >= $2)', [vehiculoId, efectivo])).rows[0];
    if (!marca) throw new Error(`El ${v.matricula} ya lleva correturnos`);
    const choca = await chocaEnElCuadrante((sql, args) => cli.query(sql, args), vehiculoId, parsed);
    if (choca) throw new Error(mensajeChoque(choca));
    await quitarMarcaSinCt(cli, vehiculoId, efectivo);
    await cerrarDescansos(cli, vehiculoId, efectivo);
    if (parsed.length) await ponerDescansoCoche(cli, vehiculoId, parsed, efectivo, usuarioId);
    return { dia: efectivo, matricula: v.matricula, descanso: parsed };
  });
}

/**
 * Guarda los cambios del tablero.
 *
 * Todo en UNA transacción: mover a alguien toca dos plazas, y a medias deja el
 * coche de origen con un hueco y el de destino con dos personas.
 *
 * `dia` es la fecha efectiva: lo que se guarde vale DESDE ese día, y lo que
 * hubiera antes se cierra la víspera. Así se puede poner a uno el 25 y a otro
 * el 28 en la misma plaza sin borrar lo del 25.
 */
async function guardar(cambios = [], { dia, usuarioId } = {}) {
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const hechos = [];

  await db.transaccion(async cli => {
    for (const c of cambios) {
      const tocaCoche = c.zona !== undefined || c.estadoVeh !== undefined || c.matricula !== undefined;
      if (c.vehiculoId && tocaCoche) {
        const sets = [], vals = [];
        // Lo que tiene ahora, para abrir historial solo si de verdad cambia.
        const actual = (await cli.query(
          'SELECT estado_operativo, base_zona_id FROM vehiculo WHERE id = $1', [c.vehiculoId])).rows[0];
        if (!actual) throw new Error('Ese coche ya no existe: recarga el tablero');

        // LA ZONA VIAJA COMO TEXTO y la columna es una clave ajena.
        //
        // El front tiene un campo escrito con lista de sugerencias, así que
        // llega "Alcobendas", no un número. Meterlo tal cual en `base_zona_id`
        // reventaba la consulta. Se busca por nombre, y si esa zona no existe se
        // dice cuál es en vez de dejar un error de tipos.
        if (c.zona !== undefined) {
          let zonaId = null;
          const nombre = String(c.zona || '').trim();
          if (nombre) {
            const z = await cli.query(
              'SELECT id FROM base_zona WHERE nombre_norm = lower(btrim($1))', [nombre]);
            if (!z.rows.length) throw new Error(`No existe la zona "${nombre}"`);
            zonaId = z.rows[0].id;
          }
          vals.push(zonaId); sets.push(`base_zona_id = $${vals.length}`);
          // Y su historial, como en la ficha de Vehículos (vehiculos.repo.actualizar).
          if (String(zonaId || '') !== String(actual.base_zona_id || '')) {
            if (zonaId) {
              await vig.reemplazar('baseVehiculo', c.vehiculoId,
                { base_zona_id: zonaId, usuario_id: usuarioId || null }, { desde: hoy(), cli });
            } else {
              await vig.cerrar('baseVehiculo', c.vehiculoId, hoy(), { cli });
            }
          }
        }

        // EL ESTADO DEL COCHE, CON SU HISTORIAL (08/10/2026). Antes se escribía
        // solo la columna: el coche decía «En taller» y su historial seguía en
        // «Operativo» desde septiembre (el 0715MMZ y 19 más). La ficha de
        // Vehículos enseña ese historial, y en él no quedaba ni cuándo ni quién.
        if (c.estadoVeh !== undefined) {
          vals.push(c.estadoVeh); sets.push(`estado_operativo = $${vals.length}`);
          if (c.estadoVeh !== actual.estado_operativo) {
            await vig.reemplazar('estadoVehiculo', c.vehiculoId,
              { estado_codigo: c.estadoVeh, usuario_id: usuarioId || null }, { desde: hoy(), cli });
          }
        }

        // Cambiar la matrícula RENOMBRA el coche, no mueve a nadie: la gente
        // cuelga de sus plazas y las plazas del vehículo. Para mover a la
        // tripulación está el botón de cambiar de coche.
        if (c.matricula !== undefined) {
          const mat = String(c.matricula || '').trim().toUpperCase();
          if (!mat) throw new Error('Un coche no se puede quedar sin matrícula');
          const otro = await cli.query(
            `SELECT matricula FROM vehiculo
              WHERE matricula_norm = upper(regexp_replace($1, '[^A-Za-z0-9]', '', 'g'))
                AND id <> $2 AND baja_at IS NULL`, [mat, c.vehiculoId]);
          if (otro.rows.length) throw new Error(`Ya hay otro coche con la matrícula ${mat}`);
          vals.push(mat); sets.push(`matricula = $${vals.length}`);
        }

        vals.push(c.vehiculoId);
        await cli.query(`UPDATE vehiculo SET ${sets.join(', ')} WHERE id = $${vals.length}`, vals);
        hechos.push({ que: 'coche', vehiculoId: c.vehiculoId });
      }

      for (const s of (c.slots || [])) {
        if (!s.plazaId) throw new Error('Falta la plaza: recarga el tablero y vuelve a intentarlo');

        const dias = s.dias === undefined ? null : parsearDias(s.dias);
        if (dias === null && s.dias !== undefined && String(s.dias).trim()) {
          throw new Error(`No entiendo los días "${s.dias}". Escríbelos como L M X J V S D.`);
        }

        if (!s.id) {
          // Vaciar una plaza durante un evento es vaciarla ESOS DÍAS: se le
          // devuelve al que estaba en cuanto acabe. Ver `liberar`.
          const evVacia = s.eventoId ? await eventoParaApano(cli, s.eventoId) : null;
          const r = await liberar(cli, s.plazaId, s.desde || efectivo, usuarioId, evVacia);
          if (r) hechos.push({ que: 'libera', plazaId: s.plazaId, ...r });
          continue;
        }

        // ANTES DE COLOCAR, LAS DOS IMPOSIBILIDADES.
        //
        // Doblar coche el mismo día no se puede de ninguna manera. Meterse en un
        // coche que ese día ya tiene conductor sí, pero solo A LA FUERZA y
        // apartando al otro con su motivo: es lo que hace que el día que llegue,
        // Control sepa a quién llamar. La pantalla ya lo pregunta antes; esto es
        // la red, porque la API también se puede llamar a pelo.
        const plan = await comprobarPlan({
          plazaId: s.plazaId, conductorId: Number(s.id),
          dias: dias || [], desde: s.desde || efectivo, hasta: s.hasta || null,
        }, cli);
        if (plan.bloqueado) {
          const f = plan.filas.find(x => x.choca.length);
          throw new Error(`${plan.conductor} ya lleva ${f.choca[0].matricula} (${f.choca[0].turno}) el ` +
            `${f.dia.split('-').reverse().join('/')}. Nadie lleva dos coches el mismo día: ` +
            'sácalo de ese antes.');
        }
        if (plan.forzable && !s.forzar) {
          const f = plan.filas.find(x => x.ocupado.length);
          const err = new Error(`${f.ocupado[0].conductor} ya lleva ${plan.matricula} ` +
            `(${plan.turno.toLowerCase()}) el ${f.dia.split('-').reverse().join('/')}. ` +
            'Para ponerlo igual hay que apartarlo y decir por qué.');
          err.codigo = 'coche_ocupado';
          err.plan = plan;
          throw err;
        }

        // TEMPORAL DEL EVENTO o cambio de verdad: lo dice quien planifica, no lo
        // adivinamos. Con `eventoId` el apaño caduca con el evento y al que se
        // echa se le repone con fecha de vuelta; sin él, el cambio se queda.
        const ev = s.eventoId ? await eventoParaApano(cli, s.eventoId) : null;
        const r = await colocar(cli, {
          plazaId: s.plazaId, conductorId: Number(s.id),
          desde: s.desde || null, hasta: s.hasta || null, dias: dias || [], evento: ev,
        }, { dia: efectivo, usuarioId });
        hechos.push({ que: 'coloca', plazaId: s.plazaId, conductorId: s.id, ...r });
        (r.repuestos || []).forEach(x => hechos.push({ que: 'repone', plazaId: s.plazaId, ...x }));

        // A la fuerza: se aparta al del cuadrante DESPUÉS de colocar, porque el
        // relevo nombra a los dos y el que entra ya tiene que estar puesto.
        if (s.forzar && plan.forzable) {
          const puestos = await apartar(cli, {
            plazaId: s.plazaId, conductorId: Number(s.id), dias: dias || [],
            desde: s.desde || efectivo, hasta: s.hasta || null,
            motivoCodigo: s.motivoCodigo, motivo: s.motivo, eventoId: s.eventoId || null,
          }, { usuarioId });
          puestos.forEach(x => hechos.push({ que: 'aparta', ...x }));
        }
      }
    }
  });

  return { hechos, dia: efectivo };
}

/**
 * Un coche se cambia por otro: sus conductores se van con él.
 *
 * Pasa de verdad y pasa a menudo — el coche entra en el taller y la gente sigue
 * saliendo con otro. Hacerlo plaza por plaza son doce movimientos, y basta con
 * equivocarse en uno para dejar a alguien sin coche o a dos en el mismo.
 *
 * Se respeta la plaza: el fijo de día de X es el fijo de día de Y, y un
 * correturnos se lleva sus mismos días. Lo de X se cierra la víspera; lo de Y
 * empieza el día del cambio.
 */
async function cambiarCoche({ deVehiculoId, aVehiculoId, dia, soloTurno, forzar }, { usuarioId } = {}) {
  if (!deVehiculoId || !aVehiculoId) throw new Error('Faltan los dos coches');
  if (String(deVehiculoId) === String(aVehiculoId)) throw new Error('Es el mismo coche');
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const movidos = [];

  // EL COCHE DE DESTINO TIENE QUE ESTAR LIBRE.
  //
  // Si lleva gente, moverla sin decir nada la deja sin plaza — y nadie se entera
  // hasta que esa persona se presenta a trabajar. Se para y se dice por su
  // nombre; `forzar` existe para cuando de verdad se quiera hacer.
  if (!forzar) {
    const ocupado = await db.consulta(
      `SELECT COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS quien
         FROM v_plaza p
         JOIN asignacion a ON a.plaza_id = p.plaza_id
                          AND a.desde <= $2 AND (a.hasta IS NULL OR a.hasta >= $2)
         JOIN conductor c ON c.id = a.conductor_id
        WHERE p.vehiculo_id = $1`, [aVehiculoId, efectivo]);
    if (ocupado.rows.length) {
      const e = new Error('El coche de destino ya lleva gente: ' +
        ocupado.rows.map(r => r.quien).join(', ') + '. Sácalos antes, o confirma que se les quita la plaza.');
      e.ocupantes = ocupado.rows.map(r => r.quien);
      throw e;
    }
  }

  await db.transaccion(async cli => {
    const origen = await cli.query(
      `SELECT p.plaza_id, p.slot, p.rol, p.turno_codigo, a.id AS asignacion_id, a.conductor_id,
              a.hasta,
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM v_plaza p
         JOIN asignacion a ON a.plaza_id = p.plaza_id
                          AND a.desde <= $2 AND (a.hasta IS NULL OR a.hasta >= $2)
        WHERE p.vehiculo_id = $1
        ORDER BY p.slot`, [deVehiculoId, efectivo]);

    if (!origen.rows.length) throw new Error('Ese coche no tiene a nadie colocado');

    const destino = new Map((await cli.query(
      'SELECT plaza_id, slot FROM v_plaza WHERE vehiculo_id = $1', [aVehiculoId]
    )).rows.map(r => [r.slot, r.plaza_id]));

    for (const o of origen.rows) {
      if (soloTurno && o.turno_codigo !== soloTurno) continue;
      const plazaDestino = destino.get(o.slot);
      if (!plazaDestino) {
        throw new Error(`El coche de destino no tiene la plaza ${o.slot}: no se puede mover a todos`);
      }
      // Primero se vacía el destino y se cierra el origen; después se coloca.
      // Al revés, la exclusión de la base rechazaría el solape — que es
      // exactamente lo que tiene que hacer.
      await liberar(cli, o.plaza_id, efectivo, usuarioId);
      await liberar(cli, plazaDestino, efectivo, usuarioId);
      const r = await colocar(cli, {
        plazaId: plazaDestino, conductorId: o.conductor_id,
        desde: efectivo, hasta: fechaDe(o.hasta) || null, dias: o.dias || [],
      }, { dia: efectivo, usuarioId });
      movidos.push({ conductorId: String(o.conductor_id), slot: o.slot, asignacionId: r.id });
    }
  });

  return { movidos, dia: efectivo };
}

// ============================================================
// LIBRANZA EXCEPCIONAL
// ============================================================
// El swap: un fijo trabaja un dia que libra por patron y libra uno que trabaja.
// No toca el patron; f_cobertura lo lee por encima (db/54), dia a dia. El
// desplazamiento del CT y el coche de emergencia es una colocacion normal que
// hace Trafico despues; aqui solo se apunta el swap.
//
// Los dos dias pueden ser de SEMANAS DISTINTAS desde el 28/10/2026 (db/223):
// antes tenian que caer en la misma.

async function crearLibranzaExcepcional({ conductorId, diaTrabaja, diaLibra, motivo }, { usuarioId } = {}) {
  if (!conductorId) throw new Error('Falta el conductor');
  const f = /^\d{4}-\d{2}-\d{2}$/;
  if (!f.test(diaTrabaja || '') || !f.test(diaLibra || '')) throw new Error('Faltan las fechas del cambio');
  if (diaTrabaja === diaLibra) throw new Error('El día que trabaja y el que libra no pueden ser el mismo');
  try {
    const r = await db.consulta(
      `INSERT INTO libranza_excepcional (conductor_id, dia_trabaja, dia_libra, motivo, autorizado_por)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      [Number(conductorId), diaTrabaja, diaLibra, (motivo || '').trim() || null, usuarioId || null]);
    return { id: String(r.rows[0].id) };
  } catch (e) {
    // Los UNIQUE de dia dan un mensaje feo de Postgres; se traduce a algo que
    // Trafico entienda. El CHECK de "misma semana" solo puede saltar en una base
    // sin la db/223 aplicada.
    if (/ck_lexc_semana/.test(e.message)) throw new Error('Para días de semanas distintas falta aplicar la migración 223');
    if (/uq_lexc/.test(e.message)) throw new Error('Ese conductor ya tiene un cambio en uno de esos días');
    throw e;
  }
}

async function borrarLibranzaExcepcional(id) {
  await db.consulta('DELETE FROM libranza_excepcional WHERE id = $1', [Number(id)]);
  return { borrada: true };
}

// ============================================================
// CUADRANTES
// ============================================================
// Un cuadrante agrupa coches (bloques de días) que comparten correturnos. El CT
// se asigna AL CUADRANTE y se reparte entre sus coches, cada uno con los días
// que libra su fijo (v_plaza_ct_sugerida). Un coche suelto (sin cuadrante) es
// solo sus dos días de libranza.

async function listarCuadrantes() {
  const r = await db.consulta(
    `SELECT cu.id, cu.base_zona_id, bz.nombre AS zona,
            (SELECT count(*)::int FROM vehiculo v WHERE v.cuadrante_id = cu.id AND v.baja_at IS NULL) AS coches
       FROM cuadrante cu LEFT JOIN base_zona bz ON bz.id = cu.base_zona_id
      WHERE cu.baja_at IS NULL
      ORDER BY cu.id`);
  // El numero es secuencial entre los cuadrantes VIVOS (por orden de creacion):
  // al borrar unos, los que quedan se renumeran 1..N, sin huecos.
  return r.rows.map((c, i) => ({
    id: String(c.id), numero: i + 1, nombre: 'Cuadrante ' + (i + 1),
    zona: c.zona || '', zonaId: c.base_zona_id || null, coches: c.coches,
  }));
}

/**
 * QUIÉN DEBE SALIR un día, por turno — la lista para LLAMAR. Sale directa de
 * f_cobertura, la MISMA verdad que pinta el planificador: ya deja fuera a quien
 * libra, a quien tiene el coche en descanso y a CUALQUIER ausente (vacaciones,
 * baja, permiso, suspensión). Aquí no cabe "hoy no trabajo": si aparece, le toca.
 * Se agrupa POR CONDUCTOR y turno (un CT que cubre varios coches sale UNA vez con
 * todas sus matrículas). El cuadrante se etiqueta por su posición VIVA (como el
 * planificador), no por el nombre congelado en la BD.
 *
 * @param {string} [dia] 'YYYY-MM-DD'. Por defecto, hoy del servidor (pásalo en
 *   horario de Madrid desde la capa de arriba para no depender de la TZ del host).
 * @returns {Promise<{dia:string, turnos:Array<{codigo,etiqueta,conductores:Array}>, total:number}>}
 */
async function salidasHoy(dia) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : null;
  const cuad = new Map((await listarCuadrantes()).map(c => [String(c.id), c]));  // id -> {numero, zona}

  const r = await db.consulta(
    `SELECT fc.conductor_id,
            t.codigo                                             AS turno_codigo,
            t.etiqueta                                           AS turno,
            -- BOLT PRIMERO (regla de la casa): el mismo nombre que ven las
            -- pantallas y los reportes, y no el de RRHH.
            COALESCE(NULLIF(btrim(ext.externo_nombre), ''),
                     NULLIF(COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))), ''),
                     '#' || c.id::text)                          AS conductor,
            tel.e164                                             AS telefono,
            bool_or(fc.rol = 'FIJO')                             AS es_fijo,
            array_agg(DISTINCT v.matricula)                      AS matriculas,
            array_agg(DISTINCT v.cuadrante_id)
              FILTER (WHERE v.cuadrante_id IS NOT NULL)          AS cuadrante_ids,
            min(bz.nombre)                                       AS zona
       FROM f_cobertura(COALESCE($1::date, CURRENT_DATE),
                        COALESCE($1::date, CURRENT_DATE), TRUE) fc
       JOIN conductor c ON c.id = fc.conductor_id
       JOIN turno t     ON t.id = fc.turno_id
       JOIN vehiculo v  ON v.id = fc.vehiculo_id
       LEFT JOIN base_zona bz ON bz.id = v.base_zona_id
       LEFT JOIN LATERAL (
         SELECT e164 FROM conductor_telefono
          WHERE conductor_id = c.id AND vigente_hasta IS NULL
          ORDER BY principal DESC, id LIMIT 1) tel ON TRUE
       LEFT JOIN LATERAL (
         SELECT externo_nombre FROM conductor_externo
          -- Solo el enlace VIGENTE: sin el visto_hasta, un enlace viejo ya
          -- sustituido podía prestar su nombre (las demás consultas del módulo
          -- ya filtraban así).
          WHERE conductor_id = c.id AND sistema = 'bolt' AND visto_hasta IS NULL
          ORDER BY (estado_externo = 'active') DESC, visto_at DESC NULLS LAST LIMIT 1) ext ON TRUE
      GROUP BY fc.conductor_id, t.codigo, t.etiqueta, c.id, c.nombre, c.apellidos, tel.e164, ext.externo_nombre`,
    [d]);

  // Quién sale en AMBOS turnos hoy = TodoTurno de verdad (cubre día y noche).
  const veces = new Map();
  r.rows.forEach(x => veces.set(String(x.conductor_id), (veces.get(String(x.conductor_id)) || 0) + 1));

  const etiqCuad = ids => (ids || []).map(id => {
    const q = cuad.get(String(id));
    return q ? (q.nombre + (q.zona ? ' · ' + q.zona : '')) : null;
  }).filter(Boolean);
  const numCuad = ids => (ids || []).reduce((min, id) => {
    const q = cuad.get(String(id));
    return q && (min === null || q.numero < min) ? q.numero : min;
  }, null);

  const porTurno = new Map();   // codigo -> { codigo, etiqueta, conductores:[] }
  r.rows.forEach(x => {
    if (!porTurno.has(x.turno_codigo)) porTurno.set(x.turno_codigo, { codigo: x.turno_codigo, etiqueta: x.turno, conductores: [] });
    const cuadrantes = etiqCuad(x.cuadrante_ids);
    porTurno.get(x.turno_codigo).conductores.push({
      conductorId: String(x.conductor_id),
      conductor: x.conductor || '',
      telefono: x.telefono || '',
      rol: x.es_fijo ? 'FIJO' : 'CT',
      todoTurno: (veces.get(String(x.conductor_id)) || 0) > 1,
      matriculas: (x.matriculas || []).slice().sort((a, b) => String(a).localeCompare(String(b))),
      cuadrantes,
      cuadrante: cuadrantes[0] || '',
      cuadranteNum: numCuad(x.cuadrante_ids),
      zona: x.zona || '',
    });
  });

  // Orden para llamar: por cuadrante (posición viva) y luego por nombre.
  const ordena = arr => arr.sort((a, b) =>
    ((a.cuadranteNum ?? 9999) - (b.cuadranteNum ?? 9999)) ||
    a.conductor.localeCompare(b.conductor, 'es'));
  porTurno.forEach(t => ordena(t.conductores));

  // Día y Noche primero y en ese orden; cualquier otro código, detrás.
  const ORDEN = ['dia', 'noche', 'todoturno', 'desconocido'];
  const turnos = [...porTurno.values()].sort((a, b) => {
    const ia = ORDEN.indexOf(a.codigo), ib = ORDEN.indexOf(b.codigo);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  return { dia: d, turnos, total: veces.size };
}

/**
 * Contacto de cada conductor por su id: teléfono principal vigente y la localidad
 * (la "zona" donde vive, que en el ANEXO va bajo el nombre). Un único mapa para
 * enriquecer la parrilla sin tocar la consulta del tablero.
 * @returns {Promise<Map<string,{telefono:string, zona:string}>>}
 */
// ── QUIÉN SALE Y —SOBRE TODO— QUIÉN NO ───────────────────────────
// `salidasHoy` contesta a quién hay que llamar, y eso está bien para llamar. Pero
// no contesta la otra mitad: CUÁNTOS COCHES SE QUEDAN PARADOS Y POR QUÉ. Un coche
// sin nadie y un coche cuyo fijo está de baja se ven exactamente igual —no
// aparecen— y no son lo mismo: uno hay que cubrirlo hoy y el otro hay que
// reclutarlo.
//
// Esto va por COCHE, no por conductor: los coches operativos del cuadrante, cada
// uno con sus dos turnos, y cada turno con quien sale o con la razón de que no
// salga. Así el reporte cuadra con la flota: si hay 71 coches operativos, salen
// 71 filas por turno, siempre, y la suma de los que no salen es lo que falta.
//
// La clave es tener DOS lecturas del mismo día:
//   · el PLAN  — a quién le tocaba (la regla de f_cobertura, sin descontar
//                 ausentes: descanso del coche, días del correturnos y libranzas
//                 excepcionales).
//   · la COBERTURA — quién lo cubre de verdad (f_cobertura, que ya los descuenta).
// La diferencia entre las dos es, exactamente, el motivo.

// El orden en que se leen los grupos. Lo pidió Tráfico así y tiene sentido: se
// empieza por lo que funciona y se baja hasta lo que hay que resolver.
const GRUPOS = [
  { codigo: 'sale',        etiqueta: 'Sale (sin incidencias)' },
  // Un coche sin correturnos (db/203) el día que libra su fijo: no sale, y es
  // lo planificado. No es un hueco que haya que resolver.
  { codigo: 'libra',       etiqueta: 'Libra su fijo · coche sin correturnos' },
  { codigo: 'baja_medica', etiqueta: 'Planificado pero de BAJA MÉDICA' },
  { codigo: 'permiso',     etiqueta: 'Planificado pero con PERMISO' },
  { codigo: 'vacaciones',  etiqueta: 'Planificado pero de VACACIONES' },
  { codigo: 'nacimiento',  etiqueta: 'Planificado pero de PATERNIDAD o MATERNIDAD' },
  { codigo: 'ausente',     etiqueta: 'Planificado pero ausente (otros)' },
  { codigo: 'sin_nadie',   etiqueta: 'NO SALE · sin nadie planificado' },
];
const ORDEN_GRUPO = new Map(GRUPOS.map((g, i) => [g.codigo, i]));

// De qué estado del catálogo sale cada grupo. Lo que no esté aquí y sea ausencia
// cae en 'ausente', que es la red: un estado nuevo no se pierde, sale agrupado.
const GRUPO_DE_ESTADO = { baja_medica: 'baja_medica', permiso: 'permiso', asuntos_propios: 'permiso', vacaciones: 'vacaciones',
  nacimiento: 'nacimiento' };

/**
 * Los coches del cuadrante un día, turno a turno, con quien sale o el motivo.
 *
 * @param {string} [dia] 'YYYY-MM-DD'
 * @returns {Promise<{dia, turnos:[{codigo, etiqueta, coches:[], resumen:{}}], grupos, totales}>}
 */
async function salidasPorCoche(dia) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const cuad = new Map((await listarCuadrantes()).map(c => [String(c.id), c]));

  // El PLAN del día: misma regla que f_cobertura SIN el filtro de ausentes.
  const PLAN = `
    SELECT p.vehiculo_id, s.turno_id, s.rol, s.orden_ct, a.conductor_id, p.id AS plaza_id
      FROM asignacion a
      JOIN plaza p    ON p.id = a.plaza_id AND p.baja_at IS NULL
      JOIN cat_slot s ON s.slot = p.slot
     WHERE a.retirada_at IS NULL
       AND a.desde <= $1::date AND (a.hasta IS NULL OR a.hasta >= $1::date)
       AND (CASE WHEN s.rol = 'CT'
            THEN EXISTS (SELECT 1 FROM asignacion_dia ad
                          WHERE ad.asignacion_id = a.id
                            AND ad.dia_semana = EXTRACT(ISODOW FROM $1::date)::smallint)
            ELSE (NOT EXISTS (SELECT 1 FROM vehiculo_descanso vd
                                JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
                               WHERE vd.vehiculo_id = p.vehiculo_id
                                 AND (vd.turno_id IS NULL OR vd.turno_id = s.turno_id)
                                 AND vd.desde <= $1::date AND (vd.hasta IS NULL OR vd.hasta >= $1::date)
                                 AND vdd.dia_semana = EXTRACT(ISODOW FROM $1::date)::smallint)
                  OR EXISTS (SELECT 1 FROM libranza_excepcional le
                              WHERE le.conductor_id = a.conductor_id AND le.dia_trabaja = $1::date))
                 AND NOT EXISTS (SELECT 1 FROM libranza_excepcional le
                                  WHERE le.conductor_id = a.conductor_id AND le.dia_libra = $1::date)
            END)`;

  // Las plazas reservadas (db/277): un coche parado con la plaza ya guardada
  // para alguien no es el mismo problema.
  const reservaDe = new Map((await require('./reservas.repo').abiertas()).map(r => [String(r.plaza_id), r]));
  const [universo, previstos, cobertura] = await Promise.all([
    // Un coche del cuadrante, por turno. Se cuelga de la plaza de FIJO porque
    // todo coche tiene exactamente una por turno: así sale una fila por
    // (coche, turno) sin duplicar por los cuatro huecos de correturnos.
    db.consulta(
      `SELECT vp.vehiculo_id, vp.matricula, COALESCE(vp.zona, '') AS zona,
              vp.cuadrante, vp.cuadrante_num, vp.cuadrante_id,
              vp.estado_operativo, vp.es_operativo,
              COALESCE(cev.etiqueta, vp.estado_operativo) AS estado_coche,
              vp.turno_id, vp.turno_codigo, vp.turno,
              EXISTS (SELECT 1 FROM vehiculo_descanso vd
                        JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
                       WHERE vd.vehiculo_id = vp.vehiculo_id
                         AND (vd.turno_id IS NULL OR vd.turno_id = vp.turno_id)
                         AND vd.desde <= $1::date AND (vd.hasta IS NULL OR vd.hasta >= $1::date)
                         AND vdd.dia_semana = EXTRACT(ISODOW FROM $1::date)::smallint) AS descansa_hoy,
              COALESCE((SELECT array_agg(vdd.dia_semana ORDER BY vdd.dia_semana)
                          FROM vehiculo_descanso vd
                          JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
                         WHERE vd.vehiculo_id = vp.vehiculo_id
                           AND (vd.turno_id IS NULL OR vd.turno_id = vp.turno_id)
                           AND vd.desde <= $1::date AND (vd.hasta IS NULL OR vd.hasta >= $1::date)),
                       ARRAY[]::smallint[]) AS descanso,
              EXISTS (SELECT 1 FROM vehiculo_sin_ct x
                       WHERE x.vehiculo_id = vp.vehiculo_id
                         AND x.desde <= $1::date AND (x.hasta IS NULL OR x.hasta >= $1::date)) AS sin_ct,
              vp.plaza_id
         FROM v_plaza vp
         LEFT JOIN cat_estado_vehiculo cev ON cev.codigo = vp.estado_operativo
        WHERE vp.rol = 'FIJO'
        ORDER BY vp.turno_id, vp.cuadrante_num NULLS LAST, vp.matricula`, [d]),

    // A quién le tocaba, con su estado de ese día.
    db.consulta(
      `WITH plan AS (${PLAN})
       SELECT pl.vehiculo_id, pl.turno_id, pl.rol, pl.orden_ct, pl.conductor_id,
              COALESCE(NULLIF(btrim(ext.externo_nombre), ''),
                       NULLIF(COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                                       btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))), ''),
                       '#' || c.id::text)                    AS conductor,
              tel.e164                                       AS telefono,
              est.estado, ce.etiqueta AS estado_etiqueta, ce.es_ausencia,
              est.hasta::text                                AS vuelve
         FROM plan pl
         JOIN conductor c ON c.id = pl.conductor_id
         LEFT JOIN LATERAL (
           SELECT e164 FROM conductor_telefono
            WHERE conductor_id = c.id AND vigente_hasta IS NULL
            ORDER BY principal DESC, id LIMIT 1) tel ON TRUE
         LEFT JOIN LATERAL (
           SELECT externo_nombre FROM conductor_externo
            WHERE conductor_id = c.id AND sistema = 'bolt'
            ORDER BY (estado_externo = 'active') DESC, visto_at DESC NULLS LAST LIMIT 1) ext ON TRUE
         LEFT JOIN conductor_estado_hist est
                ON est.conductor_id = c.id
               AND est.desde <= $1::date AND (est.hasta IS NULL OR est.hasta >= $1::date)
         LEFT JOIN cat_estado_conductor ce ON ce.codigo = est.estado`, [d]),

    // Y quién lo cubre de verdad.
    db.consulta('SELECT DISTINCT vehiculo_id, turno_id, conductor_id FROM f_cobertura($1::date, $1::date, TRUE)', [d]),
  ]);

  const cubren = new Set(cobertura.rows.map(x => `${x.vehiculo_id}|${x.turno_id}|${x.conductor_id}`));
  // TodoTurno de verdad: quien cubre el DÍA Y LA NOCHE DEL MISMO COCHE. No basta
  // con salir en dos turnos —eso puede ser un correturnos en dos coches—: lo que
  // se marca es a quien lleva un coche de punta a punta.
  const turnosDe = new Map();
  cobertura.rows.forEach(x => {
    const k = `${x.conductor_id}|${x.vehiculo_id}`;
    if (!turnosDe.has(k)) turnosDe.set(k, new Set());
    turnosDe.get(k).add(String(x.turno_id));
  });
  const esTodoTurno = (cid, vid) => (turnosDe.get(`${cid}|${vid}`) || new Set()).size > 1;
  const porSitio = new Map();          // 'vehiculo|turno' -> [previstos]
  previstos.rows.forEach(x => {
    const k = `${x.vehiculo_id}|${x.turno_id}`;
    if (!porSitio.has(k)) porSitio.set(k, []);
    porSitio.get(k).push({
      conductorId: String(x.conductor_id),
      conductor: x.conductor || '',
      telefono: x.telefono || '',
      rol: x.rol,
      plaza: x.rol === 'CT' ? `CT${x.orden_ct || ''}` : 'Fijo',
      estado: x.estado || null,
      estadoEtiqueta: x.estado_etiqueta || '',
      ausente: !!x.es_ausencia,
      vuelve: x.vuelve || '',
      cubre: cubren.has(`${x.vehiculo_id}|${x.turno_id}|${x.conductor_id}`),
    });
  });

  const porTurno = new Map();
  universo.rows.forEach(v => {
    const k = `${v.vehiculo_id}|${v.turno_id}`;
    const gente = porSitio.get(k) || [];
    const sale = gente.filter(g => g.cubre);
    const fallan = gente.filter(g => !g.cubre);
    const descanso = (v.descanso || []).map(Number);

    let grupo, motivo = '', quien = null;
    if (sale.length) {
      grupo = 'sale';
      quien = sale[0];
      // Dos cubriendo el mismo coche y turno: la base lo permite (un fijo y su
      // correturnos) y hay que verlo, no esconderlo.
      if (sale.length > 1) motivo = 'Ojo: ' + sale.length + ' personas cubriendo el mismo turno';
    } else if (fallan.length) {
      // Le tocaba a alguien y no va a salir. El motivo es SU estado.
      quien = fallan.find(g => g.ausente) || fallan[0];
      grupo = quien.ausente ? (GRUPO_DE_ESTADO[quien.estado] || 'ausente') : 'ausente';
      motivo = quien.estadoEtiqueta || 'No cubre';
      if (quien.vuelve) motivo += ' · vuelve el ' + quien.vuelve.split('-').reverse().join('/');
    } else if (v.sin_ct && v.descansa_hoy) {
      // Un coche sin correturnos el día que libra su fijo: no sale, y es lo
      // planificado (db/203).
      grupo = 'libra';
      motivo = 'Libra el fijo (' + descanso.map(x => LETRAS[x - 1]).join(' ') + '): coche sin correturnos';
    } else {
      grupo = 'sin_nadie';
      // Por qué no hay nadie: o el coche descansa hoy y no tiene correturnos, o
      // la plaza está vacía. Son dos problemas distintos y se resuelven distinto.
      motivo = v.descansa_hoy
        ? 'El coche descansa hoy (' + descanso.map(x => LETRAS[x - 1]).join(' ') + ') y no tiene correturnos'
        : 'Plaza sin asignar';
      if (!v.es_operativo) motivo = 'Coche no operativo: ' + v.estado_coche;
      const res = reservaDe.get(String(v.plaza_id));
      if (res) motivo += ' · plaza reservada' + (res.conductor_id ? ' para ' + res.nombre : '');
    }

    const q = cuad.get(String(v.cuadrante_id));
    const fila = {
      vehiculoId: String(v.vehiculo_id),
      matricula: v.matricula,
      zona: v.zona || (q ? q.zona : ''),
      cuadrante: q ? q.nombre : (v.cuadrante || ''),
      cuadranteNum: q ? q.numero : (v.cuadrante_num == null ? null : Number(v.cuadrante_num)),
      estadoCoche: v.estado_coche,
      operativo: !!v.es_operativo,
      descanso, descansaHoy: !!v.descansa_hoy, sinCT: !!v.sin_ct,
      descansoLetras: descanso.map(x => LETRAS[x - 1]).join(' '),
      reserva: reservaDe.has(String(v.plaza_id)) ? (reservaDe.get(String(v.plaza_id)).nombre || 'Sin nombre') : '',
      grupo, motivo,
      conductor: quien ? quien.conductor : '',
      conductorId: quien ? quien.conductorId : null,
      telefono: quien ? quien.telefono : '',
      plaza: quien ? quien.plaza : '',
      todoTurno: !!(quien && quien.cubre && esTodoTurno(quien.conductorId, String(v.vehiculo_id))),
      // Los demás que tenían algo que ver con este turno (el fijo cuando sale su
      // correturnos, el segundo que cubre, el que falla si sale otro).
      otros: gente.filter(g => g !== quien)
        .map(g => `${g.conductor} (${g.plaza}${g.cubre ? '' : ' · ' + (g.estadoEtiqueta || 'no cubre')})`),
    };

    if (!porTurno.has(v.turno_codigo)) {
      porTurno.set(v.turno_codigo, { codigo: v.turno_codigo, etiqueta: v.turno, coches: [] });
    }
    porTurno.get(v.turno_codigo).coches.push(fila);
  });

  // El orden que se lee: primero por grupo (lo que funciona arriba, lo que hay
  // que resolver abajo) y dentro de cada grupo por cuadrante y matrícula.
  porTurno.forEach(t => {
    t.coches.sort((a, b) =>
      (ORDEN_GRUPO.get(a.grupo) - ORDEN_GRUPO.get(b.grupo)) ||
      ((a.cuadranteNum ?? 9999) - (b.cuadranteNum ?? 9999)) ||
      a.matricula.localeCompare(b.matricula));
    t.resumen = GRUPOS.reduce((acc, g) => {
      acc[g.codigo] = t.coches.filter(c => c.operativo && c.grupo === g.codigo).length;
      return acc;
    }, {});
    t.operativos = t.coches.filter(c => c.operativo).length;
    t.salen = t.resumen.sale;
  });

  const ORDEN = ['dia', 'noche', 'todoturno', 'desconocido'];
  const turnos = [...porTurno.values()].sort((a, b) => {
    const ia = ORDEN.indexOf(a.codigo), ib = ORDEN.indexOf(b.codigo);
    return (ia < 0 ? 99 : ia) - (ib < 0 ? 99 : ib);
  });

  return {
    dia: d, turnos, grupos: GRUPOS,
    totales: {
      coches: new Set(universo.rows.map(x => x.vehiculo_id)).size,
      operativos: new Set(universo.rows.filter(x => x.es_operativo).map(x => x.vehiculo_id)).size,
    },
  };
}

// ── LOS TURNOS DE UNA PERSONA (14/12/2026, asistentes de IA) ─────────────────
// «¿Qué días trabaja X esta semana?», «¿con qué coche sale el sábado?». El
// tablero contesta eso, pero para TODA la flota y una semana entera: unas 20
// consultas y f_cobertura de siete días (coste ~24.700 en el EXPLAIN de la
// copia). Aquí es UNA persona y hasta un mes, y f_cobertura se pide con
// `WHERE conductor_id`: es LANGUAGE sql STABLE, PostgreSQL la despliega dentro
// de la consulta y el filtro baja hasta idx_asig_cond (EXPLAIN ANALYZE en la
// copia local, 14/12/2026: coste ~3.300 y 10 ms para 31 días de una persona).
//
// SIN COPIAR LA REGLA. Para decir «estaba planificado, pero de vacaciones»
// haría falta el plan sin descontar ausencias, y eso sería otra copia de la
// regla de f_cobertura (ya hay una en salidasPorCoche). No hace falta: lo único
// que f_cobertura le quita a una persona que tiene plaza es su ausencia
// (conductor_estado_hist) o un relevo (plan_relevo), y las dos se leen tal cual.
// Lo que queda —tiene plaza ese día y no sale en f_cobertura— es que libra.
//
// Aquí solo se lee, en crudo; qué es cada día lo decide tablero.service.turnosDe.
// Sin `motivo` de la ausencia ni del relevo: son texto libre y pueden llevar
// salud. La situación (la etiqueta del catálogo) es la que pinta el planificador.

/**
 * Lo que hace falta para contar los turnos de una persona entre dos fechas
 * ('AAAA-MM-DD', las dos incluidas). null si no hay ficha con ese id.
 *
 * @returns {Promise<null|{ persona: { id, nombre, sede, es_prueba, es_centinela },
 *   cobertura: [{ dia, turno, rol, orden_ct, matricula, zona, cuadrante_id }],
 *   plazas: [{ desde, hasta }], ausencias: [{ estado, etiqueta, desde, hasta }],
 *   relevos: [{ dia, turno, matricula, entra }] }>}
 */
async function turnosDe({ conductorId, desde, hasta }) {
  const id = Number(conductorId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const p = await db.consulta(
    `SELECT c.id, c.sede, c.es_centinela, ${await pruebas.columna('c')},
            -- BOLT PRIMERO (regla de la casa), como salidasHoy.
            COALESCE(NULLIF(btrim(ext.externo_nombre), ''),
                     NULLIF(COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))), ''),
                     '#' || c.id::text) AS nombre
       FROM conductor c
       LEFT JOIN LATERAL (
         SELECT externo_nombre FROM conductor_externo
          WHERE conductor_id = c.id AND sistema = 'bolt' AND visto_hasta IS NULL
          ORDER BY (estado_externo = 'active') DESC, visto_at DESC NULLS LAST LIMIT 1) ext ON TRUE
      WHERE c.id = $1`, [id]);
  if (!p.rows.length) return null;

  const [cobertura, plazas, ausencias, relevos] = await Promise.all([
    // Quién cubre de verdad, con el interruptor operativo (TRUE), como el
    // tablero: dentro de un evento la ausencia no quita a nadie (db/104).
    db.consulta(
      `SELECT to_char(f.dia, 'YYYY-MM-DD') AS dia, t.codigo AS turno, f.rol, f.orden_ct,
              v.matricula, COALESCE(bz.nombre, cbz.nombre) AS zona, cu.id::text AS cuadrante_id
         FROM f_cobertura($2::date, $3::date, TRUE) f
         JOIN turno t    ON t.id = f.turno_id
         JOIN vehiculo v ON v.id = f.vehiculo_id
         LEFT JOIN base_zona bz  ON bz.id = v.base_zona_id
         LEFT JOIN cuadrante cu  ON cu.id = v.cuadrante_id AND cu.baja_at IS NULL
         LEFT JOIN base_zona cbz ON cbz.id = cu.base_zona_id
        WHERE f.conductor_id = $1
        ORDER BY f.dia, t.id, v.matricula`, [id, desde, hasta]),
    // Sus plazas en esas fechas: con una ese día y sin salir en f_cobertura, libra.
    // Sin mirar retirada_at, como f_cobertura (db/154).
    db.consulta(
      `SELECT to_char(a.desde, 'YYYY-MM-DD') AS desde, to_char(a.hasta, 'YYYY-MM-DD') AS hasta
         FROM asignacion a
         JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL
        WHERE a.conductor_id = $1 AND a.desde <= $3::date AND (a.hasta IS NULL OR a.hasta >= $2::date)`, [id, desde, hasta]),
    db.consulta(
      `SELECT h.estado, ce.etiqueta,
              to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta
         FROM conductor_estado_hist h
         JOIN cat_estado_conductor ce ON ce.codigo = h.estado
        WHERE h.conductor_id = $1 AND ce.es_ausencia
          AND h.desde <= $3::date AND (h.hasta IS NULL OR h.hasta >= $2::date)
        ORDER BY h.desde, h.id`, [id, desde, hasta]),
    db.consulta(
      `SELECT to_char(pr.dia, 'YYYY-MM-DD') AS dia, t.codigo AS turno, v.matricula,
              COALESCE(NULLIF(btrim(ce.nombre_bolt), ''), btrim(ce.nombre || ' ' || COALESCE(ce.apellidos, ''))) AS entra
         FROM plan_relevo pr
         JOIN turno t      ON t.id = pr.turno_id
         JOIN vehiculo v   ON v.id = pr.vehiculo_id
         JOIN conductor ce ON ce.id = pr.conductor_entra
        WHERE pr.conductor_sale = $1 AND pr.anulado_at IS NULL
          AND pr.dia BETWEEN $2::date AND $3::date
        ORDER BY pr.dia, t.id`, [id, desde, hasta]),
  ]);
  const x = p.rows[0];
  return {
    persona: { id: Number(x.id), nombre: x.nombre, sede: x.sede || 'madrid', es_prueba: !!x.es_prueba, es_centinela: !!x.es_centinela },
    cobertura: cobertura.rows, plazas: plazas.rows, ausencias: ausencias.rows, relevos: relevos.rows,
  };
}

async function contactos() {
  const r = await db.consulta(
    `SELECT c.id,
            tel.e164     AS telefono,
            c.localidad  AS zona,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                     NULLIF(btrim(c.nombre || ' ' || COALESCE(c.apellidos, '')), '')) AS nombre,
            c.empleo_vigente AS activo
       FROM conductor c
       LEFT JOIN LATERAL (
         SELECT e164 FROM conductor_telefono
          WHERE conductor_id = c.id AND vigente_hasta IS NULL
          ORDER BY principal DESC, id LIMIT 1) tel ON TRUE`);
  const m = new Map();
  // El NOMBRE y el ALTA viajan con el contacto a propósito: esta consulta es la
  // única que mira a TODOS los conductores, de alta o no. Las pantallas que solo
  // conocen a los activos se quedaban sin saber cómo se llama quien ya se fue —y
  // acababan enseñando su número de ficha— y, peor, sin saber que se había ido.
  r.rows.forEach(x => m.set(String(x.id), {
    telefono: x.telefono || '', zona: x.zona || '',
    nombre: x.nombre || '', activo: x.activo !== false,
  }));
  return m;
}

async function crearCuadrante({ zonaId }, { usuarioId } = {}) {
  // El numero es global y automatico (el maximo de siempre + 1: no se reusan
  // los de cuadrantes borrados). El nombre se deriva del numero.
  const r = await db.consulta(
    `INSERT INTO cuadrante (numero, nombre, base_zona_id, usuario_id)
     SELECT n, 'Cuadrante ' || n, $1, $2
       FROM (SELECT COALESCE(max(numero), 0) + 1 AS n FROM cuadrante) x
     RETURNING id, numero`, [zonaId || null, usuarioId || null]);
  return { id: String(r.rows[0].id), numero: r.rows[0].numero };
}

/**
 * Anade un bloque a un cuadrante: mete la matricula y le pone su descanso. Un
 * bloque = una matricula con sus dias de libranza (L/M, X/J...). No puede haber
 * dos bloques con los mismos dias en el mismo cuadrante.
 */
async function anadirBloque({ cuadranteId, vehiculoId, dias }, { dia, usuarioId } = {}) {
  if (!cuadranteId || !vehiculoId) throw new Error('Falta el cuadrante o la matrícula');
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  // UN COCHE SIN CORRETURNOS (db/203) no tiene bloque —cada fijo libra lo
  // suyo—: entra en el cuadrante y ya está, sin días que no repetir.
  if (await sinCorreturnosEn((sql, args) => db.consulta(sql, args), vehiculoId, efectivo)) {
    await db.consulta('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [vehiculoId, cuadranteId]);
    return { dia: efectivo, sinCT: true };
  }
  const parsed = parsearDias(dias);
  if (parsed === null || !parsed.length) throw new Error('Elige los días del bloque');
  const dup = await db.consulta(
    `SELECT v.matricula, array_agg(vdd.dia_semana ORDER BY vdd.dia_semana) AS dias
       FROM vehiculo v
       JOIN vehiculo_descanso vd ON vd.vehiculo_id = v.id AND vd.hasta IS NULL AND vd.turno_id IS NULL
       JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
      WHERE v.cuadrante_id = $1 AND v.id <> $2
      GROUP BY v.id, v.matricula
     HAVING array_agg(vdd.dia_semana) && $3::smallint[]`,
    [cuadranteId, vehiculoId, parsed]);
  if (dup.rows.length) throw new Error(
    `Esos días chocan con ${dup.rows[0].matricula} (${(dup.rows[0].dias || []).map(d => LETRAS[d - 1]).join('/')}): dos bloques no pueden compartir día`);
  await db.transaccion(async cli => {
    await cli.query('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [vehiculoId, cuadranteId]);
    await ponerDescansoCoche(cli, vehiculoId, parsed, efectivo, usuarioId);
  });
  return { dia: efectivo };
}

async function borrarCuadrante(id) {
  await db.transaccion(async cli => {
    // Los coches quedan sueltos; no se toca su gente ni su libranza.
    await cli.query('UPDATE vehiculo SET cuadrante_id = NULL WHERE cuadrante_id = $1', [id]);
    await cli.query('UPDATE cuadrante SET baja_at = now() WHERE id = $1', [id]);
  });
  return { borrado: true };
}

/** Mete un coche en un cuadrante (o lo saca, con cuadranteId nulo). */
async function meterCoche(vehiculoId, cuadranteId) {
  if (!vehiculoId) throw new Error('Falta el coche');
  await db.consulta('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [vehiculoId, cuadranteId || null]);
  return { ok: true };
}

/**
 * Asigna un CT al cuadrante: lo coloca en la plaza CT de cada coche del
 * cuadrante, con los días que libra el fijo de ese coche. Así un CT abarca las
 * matrículas del cuadrante sin teclearlo coche por coche. conductorId vacío lo
 * quita de todos.
 */
async function asignarCTcuadrante({ cuadranteId, turno, conductorId, vehiculos }, { dia, usuarioId } = {}) {
  if (!cuadranteId) throw new Error('Falta el cuadrante');
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const slot = turno === 'noche' ? 3 : 2;   // CT1 día = slot 2, CT1 noche = slot 3
  // Los bloques (coches) que cubre el CT. Si no se dice, todos los del cuadrante.
  const elegidos = Array.isArray(vehiculos) && vehiculos.length ? new Set(vehiculos.map(String)) : null;
  let n = 0;
  const saltados = [];   // bloques que ese dia ya tenian conductor: se hacen a mano
  await db.transaccion(async cli => {
    // Los coches sin correturnos (db/203) se saltan: están en el cuadrante para
    // tenerlo, no para que el CT los cubra.
    const plazas = await cli.query(
      `SELECT p.id AS plaza_id, p.vehiculo_id
         FROM plaza p JOIN vehiculo v ON v.id = p.vehiculo_id AND v.baja_at IS NULL
        WHERE v.cuadrante_id = $1 AND p.slot = $2 AND p.baja_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM vehiculo_sin_ct x
                           WHERE x.vehiculo_id = v.id AND (x.hasta IS NULL OR x.hasta >= $3))`,
      [cuadranteId, slot, efectivo]);
    for (const pl of plazas.rows) {
      const cubre = !elegidos || elegidos.has(String(pl.vehiculo_id));
      if (conductorId && cubre) {
        // LA MISMA REGLA QUE AL COLOCAR DE UNO EN UNO. Un CT cubre los días que
        // libra el fijo de CADA coche, así que en un cuadrante sano nunca se
        // pisan; pero si dos bloques sugieren el mismo día, esto es una persona
        // llevando dos coches a la vez y hay que verlo AQUÍ, no en la calle.
        const chk = await comprobarPlan(
          { plazaId: pl.plaza_id, conductorId: Number(conductorId), dias: [], desde: efectivo }, cli);
        if (chk.bloqueado) {
          const f = chk.filas.find(x => x.choca.length);
          throw new Error(`${chk.conductor} ya lleva ${f.choca[0].matricula} (${f.choca[0].turno}) el ` +
            `${f.dia.split('-').reverse().join('/')}: no puede llevar también ${chk.matricula} ese día. ` +
            'Quita ese bloque de la lista o cámbiale los días.');
        }
        // El coche ya tiene quien lo lleve esos días. Eso SÍ se puede forzar,
        // pero apartando a alguien con su motivo, y eso es una decisión de una
        // persona sobre un coche concreto: no se hace en bloque. Se salta y se
        // dice cuál, para que se haga a mano.
        if (chk.forzable) { saltados.push(chk.matricula); continue; }
        // Sin días: guardarDias los saca de v_plaza_ct_sugerida (el descanso del coche).
        await colocar(cli, { plazaId: pl.plaza_id, conductorId: Number(conductorId), desde: efectivo, hasta: null, dias: [] },
          { dia: efectivo, usuarioId });
      } else {
        // No cubre ese bloque (o se quita el CT): se libera esa plaza.
        await liberar(cli, pl.plaza_id, efectivo, usuarioId);
      }
      n++;
    }
  });
  return { dia: efectivo, coches: n, saltados };
}

/**
 * Reemplaza la matrícula de un bloque por otra (de emergencia). La nueva HEREDA
 * el bloque entero: el cuadrante, los días de descanso y la tripulación. El
 * coche viejo (el que va a taller/siniestro) queda suelto y vacío.
 */
async function reemplazarMatricula(deVehiculoId, aVehiculoId, { dia, usuarioId } = {}) {
  if (!deVehiculoId || !aVehiculoId) throw new Error('Faltan los dos coches');
  if (String(deVehiculoId) === String(aVehiculoId)) throw new Error('Es el mismo coche');
  const efectivo = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();

  // INTERCAMBIO SIMÉTRICO de coche. El "bloque" (tripulación + cuadrante + descanso)
  // se cambia de un vehículo al otro, en las DOS direcciones: si el destino lleva
  // gente, no se la deja sin plaza -se intercambian-, y si va libre, es el reemplazo
  // de siempre (el otro queda vacío). Los coches físicos (y su enlace Mapon) no se
  // tocan; lo que cambia es qué bloque lleva cada matrícula.
  let movidos = 0;
  await db.transaccion(async cli => {
    // La tripulación de un vehículo, por slot (antes de tocar nada).
    const leerCrew = async vid => (await cli.query(
      `SELECT p.slot, a.conductor_id, a.hasta,
              (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
                 FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
         FROM v_plaza p
         JOIN asignacion a ON a.plaza_id = p.plaza_id AND a.desde <= $2 AND (a.hasta IS NULL OR a.hasta >= $2)
        WHERE p.vehiculo_id = $1 ORDER BY p.slot`, [vid, efectivo])).rows;
    const leerPlazas = async vid => new Map((await cli.query(
      'SELECT plaza_id, slot FROM v_plaza WHERE vehiculo_id = $1', [vid])).rows.map(r => [r.slot, r.plaza_id]));
    const leerCuadrante = async vid => {
      const r = (await cli.query('SELECT cuadrante_id FROM vehiculo WHERE id = $1', [vid])).rows[0];
      return r ? r.cuadrante_id : null;
    };
    // El descanso, común o por fijo (db/203).
    const leerDescanso = vid => descansosDe(cli, vid, efectivo);
    // Y si es un coche sin correturnos: eso también es del bloque y viaja con él.
    const leerSinCt = async vid => !!(await sinCorreturnosEn((sql, args) => cli.query(sql, args), vid, efectivo));

    const crewDe = await leerCrew(deVehiculoId), crewA = await leerCrew(aVehiculoId);
    const plzDe = await leerPlazas(deVehiculoId), plzA = await leerPlazas(aVehiculoId);
    const cuadDe = await leerCuadrante(deVehiculoId), cuadA = await leerCuadrante(aVehiculoId);
    const descDe = await leerDescanso(deVehiculoId), descA = await leerDescanso(aVehiculoId);
    const sinDe = await leerSinCt(deVehiculoId), sinA = await leerSinCt(aVehiculoId);

    // Se liberan TODAS las plazas de ambos ANTES de recolocar, para que el cruce no
    // choque (dos personas no pueden pisar la misma plaza a la vez).
    for (const pid of [...plzDe.values(), ...plzA.values()]) await liberar(cli, pid, efectivo, usuarioId);

    // «Sin correturnos» se cruza ANTES de recolocar: la tripulación con CT
    // tiene que caer en un coche que los admita.
    if (sinDe !== sinA) {
      const pasaA = sinDe ? aVehiculoId : deVehiculoId;
      await quitarMarcaSinCt(cli, sinDe ? deVehiculoId : aVehiculoId, efectivo);
      await soltarCorreturnos(cli, pasaA, efectivo, usuarioId);
      await cli.query('INSERT INTO vehiculo_sin_ct (vehiculo_id, desde, usuario_id) VALUES ($1, $2, $3)',
        [pasaA, efectivo, usuarioId || null]);
    }

    // La tripulación de DE pasa a las plazas de A (mismo slot) y la de A a las de DE.
    const colocarCruz = async (crew, plazas) => {
      for (const o of crew) {
        const destino = plazas.get(o.slot);
        if (!destino) continue;   // el otro coche no tiene ese slot: raro entre coches completos
        await colocar(cli, { plazaId: destino, conductorId: o.conductor_id, desde: efectivo,
          hasta: fechaDe(o.hasta) || null, dias: o.dias || [] }, { dia: efectivo, usuarioId });
        movidos++;
      }
    };
    await colocarCruz(crewDe, plzA);
    await colocarCruz(crewA, plzDe);

    // El cuadrante y el descanso se intercambian con la tripulación.
    await cli.query('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [deVehiculoId, cuadA]);
    await cli.query('UPDATE vehiculo SET cuadrante_id = $2 WHERE id = $1', [aVehiculoId, cuadDe]);
    await ponerDescansos(cli, deVehiculoId, descA, efectivo, usuarioId);
    await ponerDescansos(cli, aVehiculoId, descDe, efectivo, usuarioId);
  });
  return { dia: efectivo, movidos };
}

// ============================================================
// PARA PREPARAR UN CAMBIO SIN HACERLO (15/12/2026, asistentes de IA)
// ============================================================
// La IA prepara cada cambio del cuadrante y la persona lo confirma antes de que
// se haga (db/328). Para enseñarlo entero —quién deja la plaza, desde cuándo
// entra de verdad, hasta cuándo, a quién se aparta— hace falta leer lo MISMO
// que mira la escritura, sin escribir. Las reglas no se copian: calcularColocar,
// calcularCubrir, comprobarDescanso y comprobarPlan son las que usan colocar,
// cubrirAusencia, fijarDescanso y guardar; aquí solo se llaman contra el pool.
// Todo lo de este bloque LEE.

/** Algo con `query` que lee del pool: lo que esperan las funciones de dentro de una transacción. */
const enPool = { query: (sql, args) => db.consulta(sql, args) };

/** Una asignación leída a pelo, con las fechas en 'AAAA-MM-DD' (sin pasar por UTC). */
const asignacionLimpia = a => (a ? {
  asignacionId: String(a.id), conductorId: String(a.conductor_id),
  desde: fechaDe(a.desde), hasta: a.hasta ? fechaDe(a.hasta) : null,
} : null);

/**
 * calcularColocar, sin transacción. → { entra, rol, turnoId, hastaFinal, futuro,
 * actual: { asignacionId, conductorId, desde, hasta } | null }
 */
async function comprobarColocar(datos, { dia } = {}) {
  const c = await calcularColocar(enPool, datos, { dia: dia || hoy() });
  return { entra: c.entra, rol: c.rol.rol, turnoId: c.rol.turno_id, hastaFinal: c.hastaFinal, futuro: c.futuro,
    actual: asignacionLimpia(c.actual) };
}

/**
 * calcularCubrir, sin transacción. `dia` es el día que se planifica (por
 * omisión, hoy). → { rol, titular: { asignacionId, conductorId, desde, hasta },
 * ausencia: { etiqueta, desde, hasta } | null, entra, sale, dias }
 */
async function comprobarCubrir(datos, { dia } = {}) {
  const c = await calcularCubrir(enPool, datos, dia || hoy());
  return {
    rol: c.plaza.rol, titular: asignacionLimpia(c.titular),
    ausencia: c.aus ? { etiqueta: c.aus.etiqueta, desde: fechaDe(c.aus.desde), hasta: c.aus.hasta ? fechaDe(c.aus.hasta) : null } : null,
    entra: c.entra, sale: c.sale || null, dias: c.diasFinal ? c.diasFinal.map(Number) : null,
  };
}

const NOMBRE_CONDUCTOR = a =>
  `COALESCE(NULLIF(btrim(${a}.nombre_bolt), ''), btrim(${a}.nombre || ' ' || COALESCE(${a}.apellidos, '')))`;

/**
 * UN COCHE POR SU MATRÍCULA, CON SUS SEIS PLAZAS un día: quién lleva cada una
 * ese día (con sus días si es de correturnos), quién la tiene escrita para más
 * adelante, y lo que manda sobre la plaza (descanso, sin correturnos, estado).
 * La matrícula se compara sin espacios ni guiones, como en Vehículos. null si no
 * hay un coche vivo con esa matrícula.
 */
async function cocheConPlazas({ matricula, dia }) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const v = (await db.consulta(
    `SELECT v.id, v.matricula, v.sede, v.estado_operativo, ev.etiqueta AS estado, ev.es_operativo,
            cu.id::text AS cuadrante_id, COALESCE(bz.nombre, cbz.nombre) AS zona,
            EXISTS (SELECT 1 FROM vehiculo_sin_ct x
                     WHERE x.vehiculo_id = v.id AND x.desde <= $2::date AND (x.hasta IS NULL OR x.hasta >= $2::date)) AS sin_ct
       FROM vehiculo v
       LEFT JOIN cat_estado_vehiculo ev ON ev.codigo::text = v.estado_operativo::text
       LEFT JOIN cuadrante cu  ON cu.id = v.cuadrante_id AND cu.baja_at IS NULL
       LEFT JOIN base_zona bz  ON bz.id = v.base_zona_id
       LEFT JOIN base_zona cbz ON cbz.id = cu.base_zona_id
      WHERE v.matricula_norm = upper(regexp_replace($1, '[^A-Za-z0-9]', '', 'g')) AND v.baja_at IS NULL
      LIMIT 1`, [String(matricula || ''), d])).rows[0];
  if (!v) return null;
  const plazas = await db.consulta(
    `SELECT p.plaza_id::text AS plaza_id, p.slot, p.rol, p.orden_ct, p.turno_codigo,
            a.id::text AS asignacion_id, a.conductor_id::text AS conductor_id, ${NOMBRE_CONDUCTOR('c')} AS conductor,
            a.evento_id::text AS evento_id,
            to_char(a.desde, 'YYYY-MM-DD') AS desde, to_char(a.hasta, 'YYYY-MM-DD') AS hasta,
            (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
               FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias,
            f.conductor_id::text AS futuro_id, ${NOMBRE_CONDUCTOR('cf')} AS futuro,
            to_char(f.desde, 'YYYY-MM-DD') AS futuro_desde
       FROM v_plaza p
       LEFT JOIN LATERAL (
         SELECT id, conductor_id, desde, hasta, evento_id FROM asignacion
          WHERE plaza_id = p.plaza_id AND desde <= $2::date AND (hasta IS NULL OR hasta >= $2::date)
          ORDER BY desde DESC LIMIT 1) a ON TRUE
       LEFT JOIN conductor c ON c.id = a.conductor_id
       LEFT JOIN LATERAL (
         SELECT conductor_id, desde FROM asignacion
          WHERE plaza_id = p.plaza_id AND desde > $2::date ORDER BY desde LIMIT 1) f ON TRUE
       LEFT JOIN conductor cf ON cf.id = f.conductor_id
      WHERE p.vehiculo_id = $1
      ORDER BY p.slot`, [v.id, d]);
  return {
    vehiculoId: String(v.id), matricula: v.matricula, sede: v.sede || 'madrid',
    estadoCodigo: v.estado_operativo, estado: v.estado || v.estado_operativo, operativo: !!v.es_operativo,
    cuadranteId: v.cuadrante_id || null, zona: v.zona || null, sinCt: !!v.sin_ct,
    descanso: await descansosDe(enPool, v.id, d),
    plazas: plazas.rows.map(p => ({
      plazaId: p.plaza_id, slot: Number(p.slot), rol: p.rol, ordenCt: p.orden_ct == null ? null : Number(p.orden_ct),
      turno: p.turno_codigo,
      ocupante: p.asignacion_id ? {
        asignacionId: p.asignacion_id, conductorId: p.conductor_id, nombre: p.conductor,
        desde: p.desde, hasta: p.hasta || null, dias: (p.dias || []).map(Number), eventoId: p.evento_id || null,
      } : null,
      futuro: p.futuro_id ? { conductorId: p.futuro_id, nombre: p.futuro, desde: p.futuro_desde } : null,
    })),
  };
}

/**
 * LA PERSONA A LA QUE SE VA A PLANIFICAR: su nombre (BOLT primero), su sede, si
 * es la ficha de pruebas o el centinela, y su contrato ABIERTO (el alta, y su
 * último día si tiene la baja programada). Es la misma gente que el tablero
 * ofrece para colocar. null si no hay ficha con ese id.
 */
async function personaParaPlanificar(conductorId) {
  const id = Number(conductorId);
  if (!Number.isSafeInteger(id) || id <= 0) return null;
  const r = (await db.consulta(
    `SELECT c.id, c.sede, c.es_centinela, ${await pruebas.columna('c')}, ${NOMBRE_CONDUCTOR('c')} AS nombre,
            -- El contrato ABIERTO, como el banquillo del tablero (e.baja IS NULL);
            -- y su último día si tiene la baja programada (db/191), como «se va el».
            (SELECT to_char(pe.alta, 'YYYY-MM-DD') FROM conductor_periodo_empleo pe
              WHERE pe.conductor_id = c.id AND pe.baja IS NULL ORDER BY pe.alta DESC LIMIT 1) AS alta,
            (SELECT to_char(bp.fecha, 'YYYY-MM-DD') FROM conductor_baja_programada bp
               JOIN conductor_periodo_empleo pe ON pe.id = bp.periodo_id AND pe.baja IS NULL
              WHERE bp.conductor_id = c.id ORDER BY bp.fecha LIMIT 1) AS baja
       FROM conductor c WHERE c.id = $1`, [id])).rows[0];
  if (!r) return null;
  return {
    id: Number(r.id), nombre: r.nombre || `#${r.id}`, sede: r.sede || 'madrid',
    esPrueba: !!r.es_prueba, esCentinela: !!r.es_centinela, alta: r.alta || null, baja: r.baja || null,
  };
}

/**
 * LAS PLAZAS DE UNA PERSONA un día (las que tiene ese día), con su coche y su
 * puesto: lo que suelta si se la MUEVE a otro coche.
 */
async function plazasDe(conductorId, dia) {
  const d = /^\d{4}-\d{2}-\d{2}$/.test(dia || '') ? dia : hoy();
  const r = await db.consulta(
    `SELECT a.id::text AS asignacion_id, p.plaza_id::text AS plaza_id, p.vehiculo_id::text AS vehiculo_id,
            p.matricula, p.rol, p.orden_ct, p.turno_codigo,
            to_char(a.desde, 'YYYY-MM-DD') AS desde, to_char(a.hasta, 'YYYY-MM-DD') AS hasta,
            (SELECT array_agg(ad.dia_semana ORDER BY ad.dia_semana)
               FROM asignacion_dia ad WHERE ad.asignacion_id = a.id) AS dias
       FROM asignacion a
       JOIN v_plaza p ON p.plaza_id = a.plaza_id
      WHERE a.conductor_id = $1 AND a.desde <= $2::date AND (a.hasta IS NULL OR a.hasta >= $2::date)
      ORDER BY p.matricula, p.slot`, [Number(conductorId), d]);
  return r.rows.map(x => ({
    asignacionId: x.asignacion_id, plazaId: x.plaza_id, vehiculoId: x.vehiculo_id, matricula: x.matricula,
    rol: x.rol, ordenCt: x.orden_ct == null ? null : Number(x.orden_ct), turno: x.turno_codigo,
    desde: x.desde, hasta: x.hasta || null, dias: (x.dias || []).map(Number),
  }));
}

/** Las libranzas excepcionales de una persona que tocan unas fechas (sin el motivo: texto libre). */
async function libranzasExcepcionalesDe(conductorId, desde, hasta) {
  const r = await db.consulta(
    `SELECT id::text AS id, to_char(dia_trabaja, 'YYYY-MM-DD') AS dia_trabaja, to_char(dia_libra, 'YYYY-MM-DD') AS dia_libra
       FROM libranza_excepcional
      WHERE conductor_id = $1
        AND (dia_trabaja BETWEEN $2::date AND $3::date OR dia_libra BETWEEN $2::date AND $3::date)
      ORDER BY LEAST(dia_trabaja, dia_libra), id`, [Number(conductorId), desde, hasta]);
  return r.rows.map(x => ({ id: x.id, diaTrabaja: x.dia_trabaja, diaLibra: x.dia_libra }));
}

// Para la VUELTA de un evento (repo/eventos): soltar una plaza y volver a poner
// a quien estaba. Van sin comprobaciones a propósito — no se está planificando
// nada nuevo, se está deshaciendo un apaño y devolviendo el cuadrante a lo que
// ya era. La comprobación es de cuando alguien decide algo, no de cuando se
// desanda lo decidido.
const liberarPlaza = (cli, plazaId, dia, usuarioId) => liberar(cli, plazaId, dia, usuarioId);
const reponer = (cli, { plazaId, conductorId, desde, hasta, dias }, { usuarioId } = {}) =>
  colocar(cli, { plazaId, conductorId, desde, hasta, dias }, { dia: desde, usuarioId });

module.exports = {
  tablero, guardar, cambiarCoche, reemplazarMatricula, fijarDescanso, cubrirAusencia,
  quitarCorreturnos, volverConCorreturnos,
  comprobarPlan, quitarRelevo, relevosEntre, MOTIVOS_RELEVO, liberarPlaza, reponer,
  crearLibranzaExcepcional, borrarLibranzaExcepcional,
  listarCuadrantes, salidasHoy, salidasPorCoche, GRUPOS_SALIDA: GRUPOS, turnosDe,
  contactos, crearCuadrante, anadirBloque, borrarCuadrante, meterCoche, asignarCTcuadrante,
  lunesDe, semanaDesde, fechaDe, parsearDias, vispera, DIAS, LETRAS,
  // Para preparar un cambio sin hacerlo (asistentes de IA, 15/12/2026): solo leen.
  comprobarColocar, comprobarCubrir, comprobarDescanso,
  cocheConPlazas, personaParaPlanificar, plazasDe, libranzasExcepcionalesDe,
};
