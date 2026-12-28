// ============================================================
// BITÁCORA — el día a día de cada persona, sobre PostgreSQL
// ============================================================
// Ensambla, por conductor y día, la MARCA del día y las HORAS trabajadas, leyendo
// TODO de PostgreSQL. La clave es SIEMPRE `conductor_id` (nunca el nombre).
//
//   · Horas          → núcleo fv_tramo (la ingesta de BOLT): tiempo EFECTIVO (viaje +
//                       espera, s.efectivo) por día natural, fundiendo solapes. Puente
//                       por id: fv_conductor.uuid = driver_uuid = conductor_externo.externo_id.
//   · Ausencias V/B/P → conductor_estado_hist + cat_estado_conductor.marca_bitacora.
//   · Justificado J   → justificante vivo (anulado_at IS NULL), con sus horas y su nota.
//   · Libranza L      → asignado a plaza pero sin cubrir ese día (f_cobertura),
//                       más las puestas a mano y menos las quitadas a mano (bitacora_dia).
//
// QUIÉN SALE: TODA la plantilla, vigentes y de baja. Antes el listado salía de
// v_agenda, que solo tiene a los vigentes, y a las 74 personas que trabajaron y
// luego se fueron se les inventaba el nombre "#id". Ahora el listado es la dimensión
// de conductores (bi_dim_conductor): nombre de BOLT primero —la regla de la casa—,
// teléfono, contrato, zona, alta y baja. Quien tenga cuenta de BOLT pero ninguna
// ficha (huérfano) NO se pinta como persona: se cuenta y se avisa.
//
// Forma que devuelve (la vista depende de ella):
//   { conductores: [{ conductorId, id (nombre a mostrar), nombre, nombreBolt, telefono,
//                     tipo, zona, turno, vigente, alta, baja, estado,
//                     desde, altaIdx, bajaIdx, huecos (de TODOS sus periodos: tramosDeContrato),
//                     ausente, dias: [ <horas|'V'|'B'|'P'|'J'|'L'|null> ],
//                     justif: { 'YYYY-MM-DD': { horas, obs } },
//                     horasBolt: { 'YYYY-MM-DD': h },   // lo que hizo en BOLT un día cuya celda es marca
//                     lManual: { 'YYYY-MM-DD': { por, el } },  // libranzas puestas a mano (bitacora_dia)
//                     lQuitada: { 'YYYY-MM-DD': { por, el } }, // libranzas del planificador quitadas a mano
//                     fantasma: { 'YYYY-MM-DD': 'nombre de la cuenta' }, // trabajó con la cuenta de otro
//                     ausencias: [{ marca, etiqueta, desde, desdeReal, hasta }],
//                     sinPlaza: [[desdeIdx, hastaIdx], ...],             // días sin ninguna plaza
//                     situaciones: [[desdeIdx, hastaIdx, etiqueta], ...] }], // sin marca: suspensión…
//     hoyIdx, inicio, avisos: { sinFicha } }

const db = require('../../services/db');
const sedeFicha = require('../../services/repo/sedeFicha');
// El corte de la jornada operativa (05:00). Sale de rutas.TURNOS para que el día
// que se mueva no se quede esta pantalla sola diciendo otra cosa.
// La hora a la que empieza la jornada operativa. Del nucleo: pedirsela a
// flotaViva/rutas era llamar hacia arriba por un numero.
const HORA_JORNADA = require('../../services/nucleo').HORA_DIA;

// El origen de la rejilla: 1 jun 2026 (mes 0-based: 5 = junio). 365 días.
const INICIO = { y: 2026, m: 5, d: 1 };
const MS_DIA = 86400000;
const INICIO_MS = Date.UTC(INICIO.y, INICIO.m, INICIO.d);
const INICIO_ISO = `${INICIO.y}-${String(INICIO.m + 1).padStart(2, '0')}-${String(INICIO.d).padStart(2, '0')}`;

// 'AAAA-MM-DD' → índice de día desde INICIO. En UTC a propósito: no depende de la
// zona de quien ejecuta.
function idxDe(iso) {
  if (!iso) return null;
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - INICIO_MS) / MS_DIA);
}

// Índice de día → 'AAAA-MM-DD' (el inverso de idxDe, también en UTC).
function isoDeIdx(i) {
  return new Date(INICIO_MS + i * MS_DIA).toISOString().slice(0, 10);
}

function hoyMadridIso() {
  return new Intl.DateTimeFormat('en-CA',
    { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// ── LAS HORAS DE CADA DÍA, POR EL TURNO DE CADA CONDUCTOR (06/10/2026) ──────
// Devuelve Map(conductor_id -> Map('YYYY-MM-DD' -> segundos efectivos)).
//
// Desde el 06/10/2026 (Camilo: «todos los reportes con la misma regla a partir
// de ahora») el día D de una persona es SU TURNO DE DÍA de D (00:00 → 24:00)
// más SU TURNO DE NOCHE de D (12:00 → 12:00 del día siguiente), según el
// cuadrante; los NN, por su hora de inicio. Es la regla de Control y de
// Visibilidad, y vive en `services/flotaViva/repartoTurnos.js`.
//
// LO DE ANTES SE QUEDA CON LA REGLA DE ANTES. Los días anteriores a esa fecha
// se siguen calculando con la jornada de 05:00 a 05:00 (abajo), así que volver a
// sellarlos da lo mismo que ya había: el histórico no se reescribe.
async function horasCalculadas(desdeIso, hastaIso) {
  const reparto = require('../../services/flotaViva/repartoTurnos');
  const out = new Map();
  const mete = (cid, dia, seg) => {
    if (!(seg > 0)) return;
    if (!out.has(cid)) out.set(cid, new Map());
    out.get(cid).set(dia, seg);
  };
  // Lo anterior al cambio, con la jornada 05→05.
  if (desdeIso < reparto.DESDE) {
    const hasta = hastaIso < reparto.DESDE ? hastaIso : reparto.sumarDias(reparto.DESDE, -1);
    (await horasPorJornada05(desdeIso, hasta)).forEach((dias, cid) => dias.forEach((seg, dia) => mete(cid, dia, seg)));
  }
  // Lo de desde el cambio, por el turno de cada uno. Solo la gente con ficha:
  // una cuenta de BOLT sin dueño no es de nadie de la bitácora.
  if (hastaIso >= reparto.DESDE) {
    const fechas = [];
    for (let f = desdeIso < reparto.DESDE ? reparto.DESDE : desdeIso; f <= hastaIso; f = reparto.sumarDias(f, 1)) fechas.push(f);
    (await reparto.porPersonaYDia(fechas)).forEach((dias, persona) => {
      if (!persona.startsWith('c')) return;
      const cid = Number(persona.slice(1));
      dias.forEach((x, dia) => mete(cid, dia, Math.round(x.dia + x.noche)));
    });
  }
  return out;
}

// ── HORAS POR JORNADA 05→05, RECORTADAS POR LA VENTANA (hasta el 05/10/2026) ─
// La regla de antes, que se queda para los días anteriores al cambio.
//
// La jornada operativa va de 05:00 a 05:00 (Madrid) y el tramo SE RECORTA por
// ella, igual que en el Reporte de horas: uno que empieza a las 04:22 y acaba a
// las 05:36 deja 38 min en la jornada que cierra y 36 min en la que abre. Antes
// se le daba entero al día en que empezaba y la bitácora discrepaba del reporte
// en unos minutos por persona.
//
// Los solapes se funden en JS: si una persona tiene dos cuentas de BOLT que se
// pisan, ese rato cuenta UNA vez.
async function horasPorJornada05(desdeIso, hastaIso) {
  const out = new Map();
  (await porJornada05(desdeIso, hastaIso)).forEach((dias, cid) =>
    out.set(cid, new Map([...dias].map(([dia, x]) => [dia, x.seg]))));
  return out;
}

/** Lo mismo, con el viaje aparte: Map(cid → Map(dia → { seg, viaje })), en segundos. */
async function porJornada05(desdeIso, hastaIso) {
  const r = await db.consulta(
    // LAS CUENTAS QUE CUENTAN: las que tienen dueño y las que están prestadas.
    // Se filtra aquí y no al final para no meter en el troceado los tramos de
    // cuentas que no son de nadie, que son la mayoría de las libres.
    `WITH cuentas AS (
       SELECT ce.id AS cuenta_id, ce.externo_id AS uuid, ce.conductor_id
         FROM conductor_externo ce
        WHERE ce.sistema = 'bolt'
          AND (ce.conductor_id IS NOT NULL
               OR EXISTS (SELECT 1 FROM cuenta_fantasma f
                           WHERE f.cuenta_id = ce.id AND f.anulado_at IS NULL))
     ),
     tr AS (
       SELECT cu.cuenta_id, cu.conductor_id, t.situacion, t.desde, COALESCE(t.hasta, now()) AS hasta
         FROM fv_tramo t
         JOIN fv_cat_situacion s ON s.codigo = t.situacion AND s.efectivo
         JOIN cuentas cu         ON cu.uuid = t.conductor_uuid
        WHERE -- Amplio por los dos lados: un tramo puede empezar la víspera y morir
              -- dentro del rango, o empezar dentro y acabar al día siguiente.
              t.desde < (($2::date + 1) + ($3 || ' hours')::interval) AT TIME ZONE 'Europe/Madrid'
          AND COALESCE(t.hasta, now()) > ($1::date + ($3 || ' hours')::interval) AT TIME ZONE 'Europe/Madrid'
     ),
     -- Cada tramo, partido por las jornadas que toca (casi siempre una o dos).
     trozos AS (
       -- generate_series con interval devuelve TIMESTAMP: se castea a date antes
       -- de sumarle días, o PostgreSQL no sabe qué es "timestamp + 1".
       SELECT tr.cuenta_id, tr.conductor_id, tr.situacion,
              g.dia::date AS dia,
              GREATEST(tr.desde, (g.dia::date + ($3 || ' hours')::interval)       AT TIME ZONE 'Europe/Madrid') AS d,
              LEAST(tr.hasta,  ((g.dia::date + 1) + ($3 || ' hours')::interval)   AT TIME ZONE 'Europe/Madrid') AS h
         FROM tr
         CROSS JOIN LATERAL generate_series(
           ((tr.desde AT TIME ZONE 'Europe/Madrid') - ($3 || ' hours')::interval)::date,
           ((tr.hasta AT TIME ZONE 'Europe/Madrid') - ($3 || ' hours')::interval)::date,
           interval '1 day') g(dia)
     ),
     -- DE QUIÉN SON ESTAS HORAS ESTE DÍA.
     --
     -- Se decide aquí y no antes porque depende del DÍA: la misma cuenta puede
     -- ser de su dueño en mayo y estar prestada en septiembre. Si hay fantasma
     -- vigente ese día manda el fantasma, porque es lo que Tráfico sabe y el
     -- sistema no; si no lo hay, manda el dueño de siempre.
     dueno AS (
       SELECT COALESCE(f.conductor_id, z.conductor_id) AS conductor_id, z.situacion, z.dia, z.d, z.h
         FROM trozos z
         LEFT JOIN cuenta_fantasma f
                ON f.cuenta_id = z.cuenta_id
               AND f.anulado_at IS NULL
               AND z.dia >= f.desde
               AND (f.hasta IS NULL OR z.dia <= f.hasta)
     )
     SELECT conductor_id, situacion, to_char(dia, 'YYYY-MM-DD') AS dia, d, h
       FROM dueno
      WHERE conductor_id IS NOT NULL
        AND h > d AND dia BETWEEN $1::date AND $2::date
      ORDER BY conductor_id, dia, d`,
    [desdeIso, hastaIso, String(HORA_JORNADA)]);

  const ivs = new Map();          // cid -> dia -> { todo: [[ini, fin], …], viaje: […] }
  r.rows.forEach(x => {
    const cid = Number(x.conductor_id);
    if (!ivs.has(cid)) ivs.set(cid, new Map());
    const m = ivs.get(cid);
    if (!m.has(x.dia)) m.set(x.dia, { todo: [], viaje: [] });
    const iv = [new Date(x.d).getTime(), new Date(x.h).getTime()];
    m.get(x.dia).todo.push(iv);
    if (x.situacion === 'viaje') m.get(x.dia).viaje.push(iv);
  });

  const fundido = lista => {
    lista.sort((a, b) => a[0] - b[0]);
    let total = 0, ci = null, cf = null;
    for (const [s, e] of lista) {
      if (e <= s) continue;
      if (cf === null || s > cf) { if (cf !== null) total += cf - ci; ci = s; cf = e; }
      else if (e > cf) cf = e;
    }
    if (cf !== null) total += cf - ci;
    return Math.round(total / 1000);                   // ms → segundos
  };
  const out = new Map();
  ivs.forEach((dias, cid) => {
    const m = new Map();
    dias.forEach((x, dia) => m.set(dia, { seg: fundido(x.todo), viaje: fundido(x.viaje) }));
    out.set(cid, m);
  });
  return out;
}

/**
 * DE LAS HORAS DE CADA DÍA, CUÁNTO FUE VIAJE (28/12/2026, el modo nómina): con la
 * misma regla de `horasCalculadas` —el turno de cada uno desde el 06/10/2026, la
 * jornada 05→05 antes—. No se guarda: `bitacora_horas` solo sella el total.
 *
 * → Map('AAAA-MM-DD' → Map(conductor_id → { seg, viaje })), en segundos.
 */
async function viajePorDia(desdeIso, hastaIso) {
  const reparto = require('../../services/flotaViva/repartoTurnos');
  const out = new Map();
  const mete = (cid, dia, seg, viaje) => {
    if (!(seg > 0)) return;
    if (!out.has(dia)) out.set(dia, new Map());
    out.get(dia).set(cid, { seg, viaje });
  };
  if (desdeIso < reparto.DESDE) {
    const hasta = hastaIso < reparto.DESDE ? hastaIso : reparto.sumarDias(reparto.DESDE, -1);
    (await porJornada05(desdeIso, hasta)).forEach((dias, cid) => dias.forEach((x, dia) => mete(cid, dia, x.seg, x.viaje)));
  }
  if (hastaIso >= reparto.DESDE) {
    const fechas = [];
    for (let f = desdeIso < reparto.DESDE ? reparto.DESDE : desdeIso; f <= hastaIso; f = reparto.sumarDias(f, 1)) fechas.push(f);
    (await reparto.porPersonaYDia(fechas)).forEach((dias, persona) => {
      if (!persona.startsWith('c')) return;
      dias.forEach((x, dia) => mete(Number(persona.slice(1)), dia, x.dia + x.noche, x.viaje));
    });
  }
  return out;
}

/**
 * Sella un rango de jornadas en `bitacora_horas`: las calcula y las guarda. Se
 * puede repetir (reescribe lo que haya) y es lo que llama el cron cuando cierra
 * la jornada. Devuelve cuántas filas quedaron escritas.
 */
async function sellarHoras(desdeIso, hastaIso) {
  const calc = await horasCalculadas(desdeIso, hastaIso);
  const filas = [];
  calc.forEach((dias, cid) => dias.forEach((seg, dia) => { if (seg > 0) filas.push([cid, dia, seg]); }));
  // Se borra el rango y se reescribe: así un día que se quedó a cero (o una
  // persona a la que se le desenlazó una cuenta) no arrastra su fila vieja.
  await db.transaccion(async cli => {
    await cli.query('DELETE FROM bitacora_horas WHERE dia_operativo BETWEEN $1::date AND $2::date',
      [desdeIso, hastaIso]);
    // En bloques: un INSERT de 30.000 filas con parámetros no cabe de una vez.
    const TAM = 2000;
    for (let i = 0; i < filas.length; i += TAM) {
      const trozo = filas.slice(i, i + TAM);
      const vals = trozo.map((_, k) => `($${k * 3 + 1},$${k * 3 + 2}::date,$${k * 3 + 3})`).join(',');
      await cli.query(
        `INSERT INTO bitacora_horas (conductor_id, dia_operativo, horas_seg) VALUES ${vals}`,
        trozo.flat());
    }
    // Y LA MARCA de cada jornada del rango, tenga filas o no: un día en el que no
    // trabajó nadie está sellado igual, y sin esto se recalculaba para siempre
    // (junio entero, antes de encender la ingesta, en cada carga de la pantalla).
    await cli.query(
      `INSERT INTO bitacora_sello (dia_operativo, filas, capturado_at)
       SELECT g.dia::date,
              (SELECT count(*) FROM bitacora_horas b WHERE b.dia_operativo = g.dia::date),
              now()
         FROM generate_series($1::date, $2::date, interval '1 day') g(dia)
       ON CONFLICT (dia_operativo)
       DO UPDATE SET filas = EXCLUDED.filas, capturado_at = now()`,
      [desdeIso, hastaIso]);
  });
  return { desde: desdeIso, hasta: hastaIso, filas: filas.length };
}

/**
 * Las horas de toda la rejilla, del HISTÓRICO. Lo cerrado se lee de
 * `bitacora_horas`; la jornada en curso y la anterior —que todavía reciben
 * tramos con retraso— se calculan en vivo. Si el histórico tiene huecos (la
 * primera vez, o un día que el cron se saltó), se sellan al vuelo.
 */
async function horasDeLaRejilla(hoyIso) {
  // La jornada EN CURSO: antes de las 05:00 seguimos en la de ayer.
  const enCurso = require('../../services/repo/llamadas').diaOperativoHoy();
  const vivoDesde = isoDeIdx(Math.max(0, idxDe(enCurso) - 1));   // esa y la anterior

  const [sellado, huecos] = await Promise.all([
    db.consulta(
      `SELECT conductor_id, to_char(dia_operativo, 'YYYY-MM-DD') AS dia, horas_seg
         FROM bitacora_horas
        WHERE dia_operativo BETWEEN $1::date AND ($2::date - 1)`, [INICIO_ISO, vivoDesde]),
    // Jornadas cerradas SIN SELLO: la primera vez son todas; después, como mucho
    // el día que el cron no llegó a cerrar. Se mira el sello y no las filas
    // porque un día sin nadie trabajando tampoco tiene filas, y se estaría
    // recalculando para siempre.
    db.consulta(
      `SELECT to_char(g.dia, 'YYYY-MM-DD') AS dia
         FROM generate_series($1::date, ($2::date - 1), interval '1 day') g(dia)
        WHERE NOT EXISTS (SELECT 1 FROM bitacora_sello s WHERE s.dia_operativo = g.dia)
        ORDER BY g.dia`, [INICIO_ISO, vivoDesde]),
  ]);

  const out = new Map();
  const mete = (cid, dia, seg) => {
    if (!out.has(cid)) out.set(cid, new Map());
    out.get(cid).set(dia, seg);
  };
  sellado.rows.forEach(x => mete(Number(x.conductor_id), x.dia, Number(x.horas_seg) || 0));

  // Huecos del pasado: se calculan y se SELLAN, para no repetirlo mañana.
  if (huecos.rows.length) {
    const dias = huecos.rows.map(x => x.dia);
    const r = await sellarHoras(dias[0], dias[dias.length - 1]);
    console.log(`📒 [BITÁCORA] Sellados ${dias.length} día(s) sin histórico (${dias[0]} → ${dias[dias.length - 1]}): ${r.filas} filas`);
    const nuevo = await db.consulta(
      `SELECT conductor_id, to_char(dia_operativo, 'YYYY-MM-DD') AS dia, horas_seg
         FROM bitacora_horas WHERE dia_operativo BETWEEN $1::date AND $2::date`,
      [dias[0], dias[dias.length - 1]]);
    nuevo.rows.forEach(x => mete(Number(x.conductor_id), x.dia, Number(x.horas_seg) || 0));
  }

  // La jornada en curso y la anterior, en vivo (no se sellan aquí: lo hace el cron
  // cuando ya han cerrado).
  const vivo = await horasCalculadas(vivoDesde, hoyIso);
  vivo.forEach((dias, cid) => dias.forEach((seg, dia) => mete(cid, dia, seg)));
  return out;
}

// Cuántos días DESPUÉS de hoy entran en la rejilla. Sin esto, poner a alguien de
// vacaciones para mañana no se veía en ninguna parte: su ficha salía en blanco y
// había que acordarse. Con el futuro a la vista, RRHH ve lo que ya está decidido.
//
// 60 días cubren las vacaciones planificadas de un verano entero. Las LIBRANZAS
// futuras se calculan solo 14 días (más allá el cuadrante es una intención, no
// una promesa: cambia cada semana); las ausencias y las J van a todo el horizonte
// porque son decisiones ya tomadas y con fecha.
const DIAS_FUTURO = 60;
const DIAS_FUTURO_LIBRANZA = 14;

/**
 * LA LIBRANZA DEL PLANIFICADOR: asignado a una plaza ese día pero sin cubrirla
 * (su coche descansa, o es CT y no le toca) — la MISMA regla del planificador,
 * f_cobertura. Quien ese día está de vacaciones, baja o permiso no libra: está
 * ausente.
 *
 * Una sola consulta para pintar la rejilla y para quitar una libranza: si
 * fueran dos, el botón podría decir «ese día no tiene libranza» sobre una
 * casilla que la enseña. `$1`/`$2` son el rango; con `unaPersona`, `$3` es el
 * conductor.
 */
const SQL_LIBRANZAS_PLAN = unaPersona => `
  WITH asignados AS (
    SELECT DISTINCT a.conductor_id, g.dia::date AS dia
      FROM generate_series($1::date, $2::date, interval '1 day') g(dia)
      JOIN asignacion a ON a.desde <= g.dia::date AND (a.hasta IS NULL OR a.hasta >= g.dia::date)
      JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL
     ${unaPersona ? 'WHERE a.conductor_id = $3' : ''}
  ),
  cubren AS (SELECT DISTINCT conductor_id, dia FROM f_cobertura($1::date, $2::date))
  SELECT a.conductor_id, to_char(a.dia, 'YYYY-MM-DD') AS dia
    FROM asignados a
   WHERE NOT EXISTS (SELECT 1 FROM cubren c WHERE c.conductor_id = a.conductor_id AND c.dia = a.dia)
     AND NOT EXISTS (
       SELECT 1 FROM conductor_estado_hist h
         JOIN cat_estado_conductor ce ON ce.codigo = h.estado
        WHERE h.conductor_id = a.conductor_id AND ce.es_ausencia
          AND h.desde <= a.dia AND (h.hasta IS NULL OR h.hasta >= a.dia))`;

/**
 * DESDE CUÁNDO Y HASTA CUÁNDO ESTUVO EN LA CASA, con todos sus periodos.
 *
 * Antes se miraba solo el ÚLTIMO periodo, y a quien volvió o renovó con la ETT
 * todo lo anterior le salía en blanco, como «antes de su alta». Macilon Dos
 * Santos (24/09/2026): contrato del 22/09 en la ficha, y detrás otro desde el
 * 12/08 con antigüedad del 07/08; la bitácora escondía 231 h trabajadas. Eran
 * nueve personas con varios periodos.
 *
 *   · El INICIO es la primera alta o la antigüedad, la más antigua. La
 *     antigüedad cuenta porque es trabajo de verdad: siete personas tenían
 *     horas entre su antigüedad y su primera alta (María del Pilar Torres
 *     Galán, 90,7 h entre el 20/07 y el 01/08).
 *   · El FIN, ninguno si hay un periodo abierto; si no, la última baja.
 *   · Los HUECOS, los días entre dos periodos en que no tuvo contrato. Se
 *     pintan como fuera, salvo que ese día haya horas: entonces se ven, y se
 *     dice que fueron fuera de contrato.
 *
 * Devuelve Map(conductor_id → { desde, altaIdx, bajaIdx, huecos: [[a, b]] }).
 */
function tramosDeContrato(filas, clamp) {
  const porPersona = new Map();
  filas.forEach(p => {
    const k = Number(p.conductor_id);
    if (!porPersona.has(k)) porPersona.set(k, []);
    porPersona.get(k).push(p);
  });
  const out = new Map();
  porPersona.forEach((ps, cid) => {
    const antig = ps.map(p => p.antiguedad).filter(Boolean).sort()[0] || null;
    // Los periodos como tramos [alta, baja], el primero estirado hasta la
    // antigüedad, y fundidos si se pisan o se tocan.
    const tramos = ps.map(p => [p.alta, p.baja || '9999-12-31']).sort((a, b) => a[0].localeCompare(b[0]));
    if (antig && antig < tramos[0][0]) tramos[0][0] = antig;
    const unidos = [];
    tramos.forEach(([a, b]) => {
      const ult = unidos[unidos.length - 1];
      if (ult && idxDe(a) <= idxDe(ult[1]) + 1) { if (b > ult[1]) ult[1] = b; } else unidos.push([a, b]);
    });
    const huecos = [];
    for (let i = 1; i < unidos.length; i++) {
      const a = idxDe(unidos[i - 1][1]) + 1, b = idxDe(unidos[i][0]) - 1;
      if (b >= 0 && b >= a) huecos.push([Math.max(0, a), clamp(b)]);
    }
    const fin = unidos[unidos.length - 1][1];
    out.set(cid, {
      desde: unidos[0][0],
      altaIdx: Math.max(0, idxDe(unidos[0][0])),
      bajaIdx: fin === '9999-12-31' ? null : clamp(idxDe(fin)),
      huecos,
    });
  });
  return out;
}

async function leerBitacora() {
  const hoyIso = hoyMadridIso();
  const hoyIdx = idxDe(hoyIso);
  const nDias = Math.max(0, hoyIdx + 1 + DIAS_FUTURO);
  // Hasta dónde se piden los datos que SÍ tienen futuro.
  const finIso = isoDeIdx(hoyIdx + DIAS_FUTURO);
  const finLibranzaIso = isoDeIdx(hoyIdx + DIAS_FUTURO_LIBRANZA);

  // Las fechas se piden como TEXTO ('YYYY-MM-DD'): node-postgres devuelve DATE como
  // Date en zona local y eso desplaza un día según el reloj.
  const [roster, ausencias, justis, horas, libranzas, manualBit, periodos, plazas, sinMarca] = await Promise.all([
    // TODA la plantilla, con el nombre de BOLT primero. La dimensión ya excluye a
    // los centinelas y resuelve contrato, zona, turno, teléfono y estado de hoy.
    db.consulta(
      `SELECT conductor_id,
              COALESCE(NULLIF(btrim(bolt_nombre), ''),
                       NULLIF(btrim(nombre), '') || ' (sin nombre de BOLT)',
                       'Conductor ' || conductor_id) AS mostrar,
              nombre, bolt_nombre, telefono, tipo_contrato, zona, turno,
              empleo_vigente, alta::text AS alta, baja::text AS baja,
              estado_etiqueta, ausente
         FROM bi_dim_conductor
        WHERE TRUE${await sedeFicha.idDeMadrid('conductor_id')}`),
    db.consulta(
      `SELECT h.conductor_id, ce.marca_bitacora AS marca, ce.etiqueta,
              to_char(GREATEST(h.desde, $1::date), 'YYYY-MM-DD')                    AS desde,
              -- El inicio de verdad, aunque sea de antes de la rejilla: con él se
              -- cuentan los días que lleva de baja (12/11/2026). «desde» está
              -- recortado al primer día de la bitácora y es solo para pintar.
              to_char(h.desde, 'YYYY-MM-DD')                                       AS desde_real,
              to_char(LEAST(COALESCE(h.hasta, $2::date), $2::date), 'YYYY-MM-DD')   AS hasta,
              (h.hasta IS NULL)                                                    AS abierta
         FROM conductor_estado_hist h
         JOIN cat_estado_conductor ce ON ce.codigo = h.estado
        WHERE ce.es_ausencia AND ce.marca_bitacora IS NOT NULL
          AND h.desde <= $2::date AND COALESCE(h.hasta, $2::date) >= $1::date`,
      [INICIO_ISO, finIso]),
    // SOLO LAS APROBADAS SON HORAS. Antes entraba todo lo no anulado, así que
    // una J recién puesta y sin mirar por nadie ya sumaba en la nómina: el visto
    // bueno no servía de nada. Ahora vienen las tres —aprobada, pendiente y
    // rechazada— con su estado, y es la rejilla la que decide qué suma: las
    // aprobadas cuentan, las pendientes se pintan como PRESUNTAS (en azul) y
    // las rechazadas no cuentan pero se ven, que alguien tiene que volver a
    // llamar por ellas.
    db.consulta(
      `SELECT j.id, j.conductor_id, to_char(j.dia_operativo, 'YYYY-MM-DD') AS dia,
              j.horas_seg_momento, j.observacion, j.tipo,
              CASE WHEN j.anulado_at IS NOT NULL THEN 'rechazada'
                   WHEN j.aprobado_at IS NOT NULL THEN 'aprobada'
                   ELSE 'pendiente' END        AS estado,
              j.anulado_motivo,
              COALESCE(un.nombre, '')          AS rechazada_por,
              COALESCE(ua.nombre, '')          AS aprobada_por
         FROM justificante j
         LEFT JOIN usuario un ON un.id = j.anulado_por
         LEFT JOIN usuario ua ON ua.id = j.aprobado_por
        WHERE j.dia_operativo BETWEEN $1::date AND $2::date
        ORDER BY j.creado_at`,
      [INICIO_ISO, finIso]),
    // Horas: del HISTÓRICO SELLADO (bitacora_horas), no del núcleo. Ver
    // `horasDeLaRejilla` justo debajo: lo cerrado se calculó una vez y no se
    // vuelve a mover; solo la jornada en curso se mira en vivo.
    horasDeLaRejilla(hoyIso),
    // Libranza 'L' del planificador. Ver SQL_LIBRANZAS_PLAN.
    db.consulta(SQL_LIBRANZAS_PLAN(false), [INICIO_ISO, finLibranzaIso]),
    // Lo puesto A MANO desde el panel del día (bitacora_dia): las libranzas que
    // alguien puso y las del planificador que alguien QUITÓ. La 'J' manual NO se
    // lee de aquí: su verdad es la tabla justificante.
    db.consulta(
      `SELECT b.conductor_id, to_char(b.dia_operativo, 'YYYY-MM-DD') AS dia,
              (b.marca = 'L') AS libra, b.sin_libranza,
              COALESCE(u.nombre, '') AS por,
              to_char(b.marcado_at AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY') AS el
         FROM bitacora_dia b
         LEFT JOIN usuario u ON u.id = b.marcado_por
        WHERE b.marca_manual AND (b.marca = 'L' OR b.sin_libranza)
          AND b.dia_operativo BETWEEN $1::date AND $2::date`,
      [INICIO_ISO, finIso]),
    // TODOS los periodos de empleo, no solo el último. Ver `tramosDeContrato`.
    db.consulta(
      `SELECT conductor_id, to_char(alta, 'YYYY-MM-DD') AS alta, to_char(baja, 'YYYY-MM-DD') AS baja,
              to_char(fecha_antiguedad, 'YYYY-MM-DD') AS antiguedad
         FROM conductor_periodo_empleo
        ORDER BY conductor_id, alta`),
    // LOS DÍAS CON PLAZA de cada uno (15/10/2026). Un día sin ninguna plaza no es
    // una «Ausencia»: nadie le esperaba en un coche. Las mismas asignaciones que
    // mira la libranza del planificador (SQL_LIBRANZAS_PLAN).
    db.consulta(
      `SELECT a.conductor_id, to_char(a.desde, 'YYYY-MM-DD') AS desde, to_char(a.hasta, 'YYYY-MM-DD') AS hasta
         FROM asignacion a
         JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL
        WHERE a.desde <= $2::date AND (a.hasta IS NULL OR a.hasta >= $1::date)`,
      [INICIO_ISO, finIso]),
    // Las situaciones que NO pintan marca (suspensión de empleo y sueldo,
    // retirada del permiso, pendiente de asignar…): no son una «Ausencia».
    situacionesSinMarca(INICIO_ISO, finIso),
  ]);

  const nuevos = () => new Array(nDias).fill(null);
  const clamp = i => (i == null ? null : Math.max(0, Math.min(nDias - 1, i)));
  const contrato = tramosDeContrato(periodos.rows, clamp);
  const porId = new Map();
  roster.rows.forEach(c => {
    const cid = Number(c.conductor_id);
    porId.set(cid, {
      conductorId: cid,
      id: c.mostrar,                                   // el nombre a mostrar (BOLT primero)
      nombre: c.nombre || '', nombreBolt: c.bolt_nombre || '',
      telefono: c.telefono || '', tipo: c.tipo_contrato || '', zona: c.zona || '', turno: c.turno || '',
      vigente: !!c.empleo_vigente, alta: c.alta || null, baja: c.baja || null,
      // Índices para que la pantalla no acuse "no salió" antes de que entrara
      // ni tras irse. Salen de TODOS sus periodos (ver `tramosDeContrato`); el
      // `alta` de arriba es el del contrato de ahora, para la cabecera.
      ...(contrato.get(cid) || {
        desde: c.alta || null,
        altaIdx: c.alta ? Math.max(0, idxDe(c.alta)) : null,
        bajaIdx: c.baja ? clamp(idxDe(c.baja)) : null,
        huecos: [],
      }),
      estado: c.estado_etiqueta || '', ausente: !!c.ausente,
      dias: nuevos(), justif: {}, jRechazadas: {}, ausencias: [], horasBolt: {}, lManual: {}, lQuitada: {},
      // Dia -> nombre de la cuenta prestada con la que trabajo ese dia.
      fantasma: {},
    });
  });

  // Quien trae datos pero no tiene ficha (cuenta de BOLT enlazada a un id que no
  // existe): no es una persona que se pueda pintar. Se cuenta y se avisa.
  const huerfanos = new Set();
  const basura = nuevos();
  const de = id => {
    const c = porId.get(Number(id));
    if (c) return c;
    huerfanos.add(Number(id));
    return { dias: basura, justif: {}, jRechazadas: {}, ausencias: [], horasBolt: {}, lManual: {}, lQuitada: {}, fantasma: {} };
  };

  // Orden de aplicación = prioridad de la celda (de menor a mayor): 'L' de base, luego
  // las horas (si trabajó su libranza, manda la hora), luego 'J' (pisa las horas), y al
  // final la ausencia V/B/P (pisa a todo: si está de vacaciones la celda es 'V' aunque
  // ese día fichara un rato).
  libranzas.rows.forEach(r => {
    const i = idxDe(r.dia);
    if (i >= 0 && i < nDias) de(r.conductor_id).dias[i] = 'L';
  });
  // Lo manual va encima del planificador: la libranza puesta a mano pone la 'L';
  // la QUITADA la borra, y el día queda como cualquier otro —con horas, lo que
  // hizo; sin ellas, «Ausencia»—. `lQuitada` solo se apunta si de verdad había
  // una libranza del planificador que quitar: si el cuadrante cambió después,
  // decir «se quitó la libranza» de un día que ya no la tiene confundiría.
  manualBit.rows.forEach(r => {
    const i = idxDe(r.dia);
    if (i < 0 || i >= nDias) return;
    const c = de(r.conductor_id);
    const quien = { por: r.por || '', el: r.el || '' };
    if (r.libra) { c.dias[i] = 'L'; c.lManual[r.dia] = quien; }
    else if (r.sin_libranza && c.dias[i] === 'L') { c.dias[i] = null; c.lQuitada[r.dia] = quien; }
  });
  horas.forEach((diasMap, cid) => {
    const c = de(cid);
    const arr = c.dias;
    diasMap.forEach((seg, diaKey) => {
      const i = idxDe(diaKey);
      if (i < 0 || i >= nDias) return;
      const h = Math.round((seg / 360)) / 10;          // segundos → h con 1 decimal
      // CERO HORAS NO PISA UNA MARCA.
      //
      // Las horas van DESPUÉS de la 'L' a propósito: si alguien trabajó el día
      // que libraba, manda la hora. Pero cero no es trabajar — es justo lo que
      // la 'L' está explicando—, y dejándolo pisar, la marca desaparecía y el
      // día volvía a salir en rojo como "no salió".
      //
      // Y basta con MUY POCO para llegar a cero: la celda redondea a un
      // decimal, así que cualquier cosa por debajo de 18 segundos da 0,0. A
      // Abraham Díaz le bastaron **40 segundos** conectado en BOLT el 05/09
      // para que su libranza puesta a mano no se viera nunca: se guardaba bien
      // en `bitacora_dia`, se leía bien, y este renglón la borraba. Se pulsaba
      // "Era libranza", cargaba, y el día seguía diciendo que no salió.
      //
      // Las horas no se pierden: se quedan al lado, como ya se hace con la J y
      // con las ausencias, para poder decir qué hizo en BOLT ese día.
      if (!h && arr[i] != null) { c.horasBolt[diaKey] = h; return; }
      arr[i] = h;
    });
  });
  justis.rows.forEach(r => {
    const c = de(r.conductor_id);
    const i = idxDe(r.dia);
    const horas = r.horas_seg_momento != null ? Math.round(r.horas_seg_momento / 360) / 10 : null;
    const ficha = {
      // `id`: para pedir su historial (db/228).
      id: String(r.id),
      // `min`: los minutos exactos, para rellenar las casillas al editarla.
      horas, min: r.horas_seg_momento != null ? Math.round(r.horas_seg_momento / 60) : null, obs: r.observacion || '', tipo: r.tipo || 'personal', estado: r.estado,
      motivo: r.anulado_motivo || '', porQuien: r.estado === 'rechazada' ? (r.rechazada_por || '') : (r.aprobada_por || ''),
    };

    // UNA RECHAZADA NO MARCA EL DÍA. El día vuelve a ser lo que era —trabajado a
    // medias, o sin salir— y por eso no pisa la casilla: solo se guarda aparte
    // para que se vea que se intentó justificar y se lo tumbaron.
    if (r.estado === 'rechazada') {
      (c.jRechazadas[r.dia] = c.jRechazadas[r.dia] || []).push(ficha);
      return;
    }

    if (i >= 0 && i < nDias) {
      // Si ese día trabajó, las horas de BOLT no se pierden: quedan al lado de
      // la J para poder decir "llevaba X apuntadas y en BOLT hizo Y".
      if (typeof c.dias[i] === 'number') c.horasBolt[r.dia] = c.dias[i];
      // La pendiente marca el día IGUAL —hay una J puesta ahí— y lo que cambia
      // es su `estado`, no la marca: inventar una letra nueva obligaría a
      // repasar las quince funciones de la rejilla que comparan con 'J'.
      c.dias[i] = 'J';
    }
    c.justif[r.dia] = ficha;
  });
  ausencias.rows.forEach(r => {
    const c = de(r.conductor_id);
    const a = Math.max(0, idxDe(r.desde)), b = Math.min(nDias - 1, idxDe(r.hasta));
    for (let i = a; i <= b; i++) {
      if (typeof c.dias[i] === 'number') c.horasBolt[isoDeIdx(i)] = c.dias[i];
      c.dias[i] = r.marca;
    }
    c.ausencias.push({ marca: r.marca, etiqueta: r.etiqueta, desde: r.desde, desdeReal: r.desde_real, hasta: r.hasta, abierta: !!r.abierta });
  });

  // CUALES DE ESAS HORAS SON DE UNA CUENTA PRESTADA.
  //
  // Las horas ya vienen puestas en la celda —de eso se encarga el calculo, que
  // decide de quien son por dia—. Esto solo MARCA cuales vinieron de una cuenta
  // que no es suya, para que la pantalla lo diga: la hora cuenta igual, pero
  // quien mire la bitacora dentro de tres meses tiene que poder saber por que
  // ese dia salio con el nombre de otro en BOLT.
  const fin = isoDeIdx(nDias - 1);
  const prestadas = await db.consulta(
    `SELECT f.conductor_id,
            to_char(f.desde, 'YYYY-MM-DD') AS desde,
            to_char(COALESCE(f.hasta, $2::date), 'YYYY-MM-DD') AS hasta,
            COALESCE(ce.externo_nombre, '(sin nombre en BOLT)') AS cuenta
       FROM cuenta_fantasma f
       JOIN conductor_externo ce ON ce.id = f.cuenta_id
      WHERE f.anulado_at IS NULL
        AND f.desde <= $2::date
        AND (f.hasta IS NULL OR f.hasta >= $1::date)`, [INICIO_ISO, fin]);
  prestadas.rows.forEach(r => {
    const c = porId.get(Number(r.conductor_id));
    if (!c) return;
    for (let i = Math.max(0, idxDe(r.desde)); i <= Math.min(nDias - 1, idxDe(r.hasta)); i++) {
      // Solo donde de verdad hay horas: marcar un dia libre como "de cuenta
      // fantasma" seria decir que trabajo cuando no lo hizo.
      if (typeof c.dias[i] === 'number') c.fantasma[isoDeIdx(i)] = r.cuenta;
    }
  });

  // LOS DÍAS SIN PLAZA, en tramos. Con plaza se sabe si le tocaba (y si no,
  // es su libranza, la 'L'); sin plaza no le tocaba a nadie esperarle, así que
  // un día así sin horas no es «Ausencia» ni cuenta en su promedio.
  const conPlaza = new Map();
  plazas.rows.forEach(r => {
    const cid = Number(r.conductor_id);
    if (!porId.has(cid)) return;
    if (!conPlaza.has(cid)) conPlaza.set(cid, new Array(nDias).fill(0));
    const marca = conPlaza.get(cid);
    const a = Math.max(0, idxDe(r.desde)), b = r.hasta ? Math.min(nDias - 1, idxDe(r.hasta)) : nDias - 1;
    for (let i = a; i <= b; i++) marca[i] = 1;
  });
  porId.forEach((c, cid) => {
    const marca = conPlaza.get(cid);
    const tramos = [];
    let ini = null;
    for (let i = 0; i < nDias; i++) {
      const sin = !marca || !marca[i];
      if (sin && ini === null) ini = i;
      if (!sin && ini !== null) { tramos.push([ini, i - 1]); ini = null; }
    }
    if (ini !== null) tramos.push([ini, nDias - 1]);
    c.sinPlaza = tramos;
    c.situaciones = [];
  });
  sinMarca.forEach(x => {
    const c = porId.get(Number(x.cid));
    if (!c) return;
    const a = Math.max(0, idxDe(x.desde)), b = Math.min(nDias - 1, idxDe(x.hasta));
    if (b >= a) c.situaciones.push([a, b, x.etiqueta || 'Situación sin marca']);
  });

  // Vigentes primero, por nombre; los de baja al final, la más reciente antes.
  const conductores = [...porId.values()].sort((a, b) =>
    (Number(b.vigente) - Number(a.vigente)) ||
    (a.vigente ? a.id.localeCompare(b.id, 'es') : String(b.baja || '').localeCompare(String(a.baja || ''))));

  return {
    conductores, hoyIdx, inicio: INICIO,
    // Hasta dónde llega la rejilla y hasta dónde vale la libranza proyectada:
    // la pantalla pinta el futuro más apagado y no acusa a nadie de "no salió".
    diasFuturo: DIAS_FUTURO, diasFuturoLibranza: DIAS_FUTURO_LIBRANZA,
    avisos: { sinFicha: huerfanos.size },
  };
}

// ── Vacaciones: lo disfrutado y lo PROGRAMADO, para asignar por meses ───────
// Los periodos V de TODA la plantilla vigente, incluidos los que aún no han
// empezado (la "proyección"): es lo que RRHH mira para dar vacaciones sin que
// se le junte media flota el mismo mes. Y la otra mitad de la foto: quién no
// tiene NI UN DÍA (ni pasado ni programado), que es a quien le toca asignar.
async function leerVacaciones() {
  const hoyIso = hoyMadridIso();
  const ROSTER = `SELECT conductor_id, telefono, zona, turno, empleo_vigente,
              COALESCE(NULLIF(btrim(bolt_nombre), ''),
                       NULLIF(btrim(nombre), '') || ' (sin nombre de BOLT)',
                       'Conductor ' || conductor_id) AS mostrar
         FROM bi_dim_conductor`;
  const [periodos, plantilla] = await Promise.all([
    db.consulta(
      `SELECT h.conductor_id,
              to_char(h.desde, 'YYYY-MM-DD') AS desde,
              to_char(h.hasta, 'YYYY-MM-DD') AS hasta,
              (h.hasta IS NULL) AS abierta,
              d.mostrar AS nombre, d.telefono, d.zona, d.turno
         FROM conductor_estado_hist h
         JOIN cat_estado_conductor ce ON ce.codigo = h.estado AND ce.marca_bitacora = 'V'
         JOIN (${ROSTER}) d ON d.conductor_id = h.conductor_id
        WHERE d.empleo_vigente
          AND COALESCE(h.hasta, $1::date) >= $2::date
        ORDER BY h.desde, nombre`, [hoyIso, INICIO_ISO]),
    db.consulta(`SELECT * FROM (${ROSTER}) r WHERE empleo_vigente`),
  ]);
  const conV = new Set(periodos.rows.map(x => String(x.conductor_id)));
  return {
    hoy: hoyIso,
    periodos: periodos.rows.map(x => ({
      conductorId: String(x.conductor_id), nombre: x.nombre, telefono: x.telefono || '',
      zona: x.zona || '', turno: x.turno || '',
      desde: x.desde, hasta: x.hasta || null, abierta: !!x.abierta,
    })),
    sinVacaciones: plantilla.rows
      .filter(x => !conV.has(String(x.conductor_id)))
      .map(x => ({ conductorId: String(x.conductor_id), nombre: x.mostrar, telefono: x.telefono || '', zona: x.zona || '', turno: x.turno || '' }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
  };
}

// ── La libranza a mano, desde el panel del día ──────────────────────────────
// "Ese día le tocaba librar" o "ese día NO libraba": lo dice una persona desde
// la bitácora y vive en bitacora_dia. No toca al planificador, y al pintar las
// horas reales siempre pisan la L (si al final trabajó, se ve que trabajó).
function validar(conductorId, diaIso) {
  const cid = Number(conductorId);
  if (!Number.isInteger(cid) || cid <= 0) throw new Error('Falta el conductor');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(diaIso || '')) throw new Error('Falta la fecha (AAAA-MM-DD)');
  return cid;
}

/** «Era libranza»: la 'L' a mano. Si alguien la había quitado, vuelve. */
async function marcarLibranza(conductorId, diaIso, usuarioId) {
  const cid = validar(conductorId, diaIso);
  await db.consulta(
    `INSERT INTO bitacora_dia (conductor_id, dia_operativo, marca, marca_manual, marcado_por, marcado_at)
     VALUES ($1, $2::date, 'L', TRUE, $3, now())
     ON CONFLICT (conductor_id, dia_operativo)
     DO UPDATE SET marca = 'L', marca_manual = TRUE, justificante_id = NULL, sin_libranza = FALSE,
                   marcado_por = EXCLUDED.marcado_por, marcado_at = now()`, [cid, diaIso, usuarioId || null]);
  return { ok: true };
}

/** La libranza que puso una persona, si la hay. Devuelve si había algo que quitar. */
async function quitarLibranza(conductorId, diaIso) {
  const cid = validar(conductorId, diaIso);
  const r = await db.consulta(
    `DELETE FROM bitacora_dia
      WHERE conductor_id = $1 AND dia_operativo = $2::date AND marca_manual AND marca = 'L'`,
    [cid, diaIso]);
  return r.rowCount > 0;
}

/** ¿El planificador lo tenía de libranza ese día? La misma cuenta que la rejilla. */
async function libraPorPlan(conductorId, diaIso) {
  const cid = validar(conductorId, diaIso);
  const r = await db.consulta(SQL_LIBRANZAS_PLAN(true), [diaIso, diaIso, cid]);
  return r.rows.length > 0;
}

/**
 * «Ese día NO libraba»: quita la libranza del PLANIFICADOR solo en la bitácora.
 * Una J puesta encima no se pisa (la casilla es la J), y por eso la condición
 * del ON CONFLICT: sobre una fila que ya tiene marca no se escribe nada.
 */
async function quitarLibranzaDelPlan(conductorId, diaIso, usuarioId) {
  const cid = validar(conductorId, diaIso);
  const r = await db.consulta(
    `INSERT INTO bitacora_dia (conductor_id, dia_operativo, marca, marca_manual, sin_libranza, marcado_por, marcado_at)
     VALUES ($1, $2::date, NULL, TRUE, TRUE, $3, now())
     ON CONFLICT (conductor_id, dia_operativo)
     DO UPDATE SET sin_libranza = TRUE, marca_manual = TRUE,
                   marcado_por = EXCLUDED.marcado_por, marcado_at = now()
      WHERE bitacora_dia.marca IS NULL
     RETURNING 1`, [cid, diaIso, usuarioId || null]);
  if (!r.rows.length) throw new Error('Ese día ya tiene otra marca puesta a mano: quítala antes.');
  return { ok: true };
}

/**
 * LAS HORAS DE UNA JORNADA, por persona: Map(conductor_id -> segundos).
 *
 * Del histórico SELLADO si ese día ya se cerró, y calculadas en vivo si no.
 * Ese orden importa: lo sellado no se mueve porque hoy se enlace una cuenta de
 * BOLT o se cambie una plaza, y es lo que enseña la Bitácora. Un informe que
 * recalculara por su cuenta podría dar otro número para el mismo día.
 */
async function horasDeJornada(diaIso) {
  const sello = await db.consulta(
    'SELECT 1 FROM bitacora_sello WHERE dia_operativo = $1::date', [diaIso]);
  if (sello.rows.length) {
    const r = await db.consulta(
      'SELECT conductor_id, horas_seg FROM bitacora_horas WHERE dia_operativo = $1::date', [diaIso]);
    return new Map(r.rows.map(x => [Number(x.conductor_id), Number(x.horas_seg) || 0]));
  }
  const calc = await horasCalculadas(diaIso, diaIso);
  const out = new Map();
  calc.forEach((dias, cid) => { const seg = dias.get(diaIso); if (seg) out.set(cid, seg); });
  return out;
}

/**
 * LAS SITUACIONES QUE NO MARCAN LA REJILLA: suspensión de empleo y sueldo,
 * suspensión por retirada del permiso, pendiente de asignar… Toda la que no es
 * «activo» y no tiene `marca_bitacora`. En la rejilla esos días salen vacíos
 * —y por eso como «no salió»—, pero no son una falta: no le dejan trabajar, o
 * todavía no tiene coche. Las usa la media «contando la ausencia» para no
 * contarlos como un día de 0 h.
 */
async function situacionesSinMarca(desdeIso, hastaIso) {
  const r = await db.consulta(
    `SELECT h.conductor_id::text AS cid, ce.etiqueta,
            to_char(GREATEST(h.desde, $1::date), 'YYYY-MM-DD')                  AS desde,
            to_char(LEAST(COALESCE(h.hasta, $2::date), $2::date), 'YYYY-MM-DD') AS hasta
       FROM conductor_estado_hist h
       JOIN cat_estado_conductor ce ON ce.codigo = h.estado
      WHERE h.estado <> 'activo' AND ce.marca_bitacora IS NULL
        AND h.desde <= $2::date AND (h.hasta IS NULL OR h.hasta >= $1::date)`, [desdeIso, hastaIso]);
  return r.rows;
}

module.exports = {
  situacionesSinMarca,
  // El histórico sellado: lo llama el cron al cerrar la jornada y la pantalla de
  // la bitácora si hay que rehacer un tramo a mano.
  sellarHoras, horasCalculadas, viajePorDia, horasDeJornada, leerBitacora, leerVacaciones,
  marcarLibranza, quitarLibranza, libraPorPlan, quitarLibranzaDelPlan, hoyMadridIso, isoDeIdx, INICIO };
