// ============================================================
// VACACIONES — el saldo de cada conductor
// ============================================================
// Camilo, 14/10/2026. Las reglas, todas suyas:
//
//   GENERADAS   0,084 días por cada DÍA LABORADO desde el alta que dice el
//               sistema (el del contrato abierto), con un MÁXIMO DE 1,85 DÍAS
//               AL MES; los festivos trabajados van aparte y no cuentan para el
//               tope (12/11/2026, Camilo: «0,084 Dias generan por dia laborable
//               completado. Con un maximo de 1.85 dias al mes, el límite no
//               tiene en cuenta los días festivos trabajados»; del 06/11 al
//               12/11 eran 0,05882 sin tope). Un día laborado es uno en el que
//               trabajó MÁS DE 4 HORAS; con 4 h justas, o menos, ese día no suma
//               (06/11/2026, Camilo: «… solo si tiene más de 4 horas en ese día,
//               sino no le suma»). «El día» es el de la bitácora:
//               desde el 01/07/2026, bitacora_horas (de fv_tramo); antes, la
//               jornada de 05:00 a 05:00 de cada cuenta de BOLT que cargó db/231
//               del historial de estados de BOLT. Horas = viaje + espera de BOLT;
//               las J no cuentan como horas. Generan TAMBIÉN (06/11/2026, Camilo:
//               «las bajas médicas y días justificados sí suman también, las
//               libranzas y ausencias injustificadas no») un día con una J
//               aprobada y CADA día de baja médica, también los que habría
//               librado: cada B vale como un día de 8 h y lo frena el tope del
//               mes (12/11/2026, Camilo: «ojo con las bajas médicas, ahí es que
//               se aplica más que todo el límite de 1,85 días … ya que no tiene
//               días de libranza, y cada B equivale a 8 horas»; hasta entonces
//               la baja en su libranza no sumaba y, sin plaza, valía 5/7). Y
//               CADA DÍA DE PERMISO RETRIBUIDO (también los de asuntos propios),
//               igual que la baja: un día de 8 h con el tope del mes (17/11/2026,
//               Camilo, con la paternidad de HAMID OUAHHAJ: «esos días todos
//               cuentan como 8 horas, con el límite de 1,85 días al mes»; y para
//               todos los permisos, no solo los suyos). Y CADA DÍA DE BAJA POR
//               PATERNIDAD O MATERNIDAD (db/325, 11/12/2026, Camilo: «Sí,
//               generan»; es lo que dice la ley, art. 38.3 ET), igual. Cada día
//               cuenta una vez. Las vacaciones no generan.
//               Hasta entonces eran 0,0821 por DÍA NATURAL (con libranzas,
//               bajas, vacaciones y permisos, y sin las suspensiones).
//               Quien entró antes de 2026 empieza el 01/01/2026
//               (19/10/2026, Camilo: «Reinicia las vacaciones desde el 1, si
//               están dados de alta antes pues muy de malas, perdieron esos
//               días, que empiecen a contar desde este año»). Hasta entonces
//               era el 01/01/2025. Lo de antes no cuenta para NADA: ni lo
//               generado, ni las vacaciones cogidas, ni los permisos, ni los
//               festivos trabajados.
//   FESTIVOS    + 1 día entero por cada festivo nacional o de la Comunidad de
//               Madrid en el que trabajó MÁS DE 6 HORAS EN SU JORNADA de ese
//               día: su turno de día (00:00 → 24:00) más su turno de noche
//               (12:00 → 12:00 del día siguiente), como la bitácora (12/11/2026,
//               Camilo: «no tomes literal de 00:00 a 23:59 … si empieza el día
//               festivo a las 20:00 y termina a las 04:00 hizo 8 horas en su
//               jornada del día festivo»). Hasta entonces, el día natural.
//   DISFRUTADAS − los días de vacaciones que ya pasaron Y le tocaba trabajar:
//               sus libranzas se mantienen y no cuentan (06/11/2026, Camilo: «si
//               pido 18 días de vacaciones, me tiene que contar solo días
//               laborales para mí, se saltan los días de libranza»). Qué libra
//               cada día lo dice el cuadrante (libranzas.js). Un día en el que
//               no se sabe (antes del planificador, 03/09/2026, o sin plaza)
//               cuenta 5/7: una semana de vacaciones gasta 5, porque todos
//               libran dos días de cada siete (17/11/2026, Camilo, con las de
//               HAMID OUAHHAJ del 27/08 al 10/09: «solo cuenta 5 días por cada 7
//               que tengan … no los habíamos calculado así antes»). Hasta
//               entonces contaban todos.
//   PERMISOS    no tocan el saldo de vacaciones. Hasta el 29/10/2026 los de
//               asuntos propios restaban un día cada uno; desde entonces tienen
//               su banco aparte (abajo).
//
// LOS ASUNTOS PROPIOS, UN BANCO APARTE (29/10/2026). Camilo: «siempre, por
// conductor, debe de sumarse dos días al año de asuntos propios; si no lo ha
// usado, en vacaciones debe de quedarse el banco de asuntos propios aparte … que
// no reste a las vacaciones, él se restará solo» y «existirá asuntos propios
// (una situación de la plantilla) que resta él mismo en el módulo de
// vacaciones, pero ambos serán separados».
//   + 2 días por cada año natural desde el que se le calcula (2026, o el de su
//     alta), enteros y sin prorratear. Lo que no usa se queda en el banco: el
//     año siguiente suma otros 2 encima.
//   − cada día en la situación «Asuntos propios» (db/225). Un permiso de los de
//     antes con el tipo de asuntos propios cuenta igual.
//   Los días de asuntos propios generan vacaciones, como un permiso (desde el
//   17/11/2026, cada uno como un día de 8 h).
//
// Lo programado (vacaciones y permisos de mañana en adelante) no toca el saldo
// de hoy: se enseña aparte, con el saldo que quedará después.
//
// SOLO PLANTILLA PROPIA (16/10/2026, Camilo: «quita a la gente de la ETT, a
// ellos no les damos vacaciones»). Las vacaciones de un conductor de ETT se las
// da la agencia: aquí no lleva saldo. Sus ausencias se siguen poniendo en su
// ficha (lo aparta del cuadrante), pero no salen en este módulo.
//
// CAMBIAR UNAS VACACIONES YA APROBADAS (16/10/2026, Camilo: «que se puedan
// editar las vacaciones aprobadas pero solo a futuro, las que pasaron no, pero
// siempre ligado todavía al ticket de requerimiento»). Ver `cambiarVacaciones`:
// solo lo que aún no ha llegado, con la llave de quien aprueba, y el tramo
// sigue unido a su ticket, que apunta el cambio en su historia.

const repo = require('./vacaciones.repo');
const plantilla = require('../Conductores/plantilla.service');   // la puerta de las ausencias (y la llave de aprobar)
const ticketera = require('../Ticketera/ticketera.service');      // la historia del ticket
const aFuturo = require('../../services/vacacionesAFuturo');       // solo a futuro: la misma regla que Plantilla
const libranzas = require('./libranzas');                // qué días libra: no cuentan como vacaciones

// 12/11/2026, Camilo: «0,084 días generan por día laborable completado. Con un
// máximo de 1.85 días al mes, el límite no tiene en cuenta los días festivos
// trabajados». El día que genera es el de siempre (más de 4 h, una J aprobada o
// de baja médica). Del 06/11 al 12/11 la tasa era 0,05882, sin tope; antes,
// 0,0821 por día natural.
const TASA = 0.084;                        // por día laborado
const TOPE_MES = 1.85;                     // lo más que genera un mes (los festivos van aparte)
// Desde aquí cuenta todo (ver arriba). saldoDe recorta a esta fecha lo generado,
// las vacaciones, los permisos, las suspensiones y los festivos.
const DESDE_HISTORICO = '2026-01-01';
const UMBRAL_LABORADO = 4 * 3600;         // un día laborado: más de 4 horas
// Un día de baja médica sin saber qué libraría (sin plaza, o antes del
// planificador) vale 5/7 de día: una semana de cinco (06/11/2026).
const BAJA_SIN_PLAZA = 5 / 7;
// Un día de vacaciones sin saber qué libraba (antes del planificador o sin
// plaza) gasta 5/7 de día: una semana de vacaciones son 5 (17/11/2026).
const VACACIONES_SIN_CUADRANTE = 5 / 7;
const UMBRAL_FESTIVO = 6 * 3600;          // más de 6 horas
// Los festivos de septiembre para atrás NO suman (06/11/2026, Camilo: «quita las
// vacaciones generadas por festivos de septiembre para atrás ya que esas sí
// fueron pagas»): el festivo trabajado se pagó en la nómina. Siguen en la
// ficha, como «pagado»; desde octubre de 2026 suman su día.
const FESTIVOS_PAGADOS_HASTA = '2026-09-30';
// Desde aquí las horas de un festivo salen de `fv_tramo` (las calcula el
// sistema). Antes, de db/198 (historial de BOLT) o no hay datos.
const NUCLEO_DESDE = '2026-07-01';
// BOLT manda tramos con retraso: las horas de un festivo se rehacen hasta que
// han pasado estos días (como el sellado de la bitácora, que mira tres).
const MARGEN_DIAS = 4;
const NO_GENERAN = new Set(['suspendido', 'suspension_permiso']);
const ASUNTOS_PROPIOS = 'PR_ASUNTOS_PROPIOS';   // el tipo del convenio (leave_type)
const AP_POR_ANIO = 2;                          // días de asuntos propios cada año
// Un día de asuntos propios: la situación propia (db/225) o, de antes, un
// permiso con ese tipo.
const esAsuntoPropio = t => t.estado === 'asuntos_propios' || (t.estado === 'permiso' && t.leave_type_code === ASUNTOS_PROPIOS);
const FIN = '9999-12-31';

// ── Fechas en 'AAAA-MM-DD', sin husos: todo es día natural ───────────────────
const DIA = 86400000;
const ms = d => Date.parse(d + 'T00:00:00Z');
const iso = t => new Date(t).toISOString().slice(0, 10);
const mas = (d, n) => iso(ms(d) + n * DIA);
const dias = (a, b) => (b < a ? 0 : Math.round((ms(b) - ms(a)) / DIA) + 1);
const solape = (a1, b1, a2, b2) => dias(a1 > a2 ? a1 : a2, b1 < b2 ? b1 : b2);
const r2 = n => Math.round(n * 100) / 100;
/** 'AAAA-MM' → el mes siguiente, 'AAAA-MM'. */
const mesSiguiente = m => { const [y, mm] = m.split('-').map(Number); return mm === 12 ? `${y + 1}-01` : `${y}-${String(mm + 1).padStart(2, '0')}`; };
const hoyMadrid = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());

/**
 * EL SALDO DE UNA PERSONA. Función pura: todo lo que necesita entra por los
 * argumentos, para poder probarla sin base (scripts/comprobar-vacaciones-saldo.js).
 *
 *   p         { alta }  el alta del contrato abierto
 *   tramos    [{ estado, desde, hasta, motivo, tipo_permiso, fila, quien, puesto }] suyos
 *   festivos  [{ fecha, nombre, ambito, horas_at }] el calendario
 *   horas     Map(fecha → segundos) suyas en los festivos
 *   laborados Map(día → segundos) suyos, cada día de la bitácora con horas
 *             (de db/231 antes del 01/07/2026)
 *   plan      día → { trabaja, por } (libranzas.elDia con su plan): un día de
 *             vacaciones en el que libraba NO cuenta (06/11/2026). Sin plan,
 *             cuentan todos, como antes.
 *   justificados Set(día) de sus J aprobadas: generan como un día trabajado
 */
function saldoDe(p, tramos, festivos, horas, hoy, laborados, plan, justificados) {
  const inicio = p.alta > DESDE_HISTORICO ? p.alta : DESDE_HISTORICO;
  const manana = mas(hoy, 1);
  // MES A MES, para la ficha y para el Excel de la bitácora (12/11/2026): cada
  // mes con lo que genera (con su tope), los festivos que suman, lo disfrutado y
  // el saldo al acabarlo. Están todos los meses, de su inicio a hoy, aunque estén
  // vacíos: el Excel los pone en columnas y tienen que cuadrar entre personas.
  // `cortos` son los días que trabajó 4 h o menos y no tienen otra cosa que los
  // haga sumar.
  const porMes = new Map();
  const mesDe = dia => {
    const m = dia.slice(0, 7);
    if (!porMes.has(m)) {
      porMes.set(m, { mes: m, laborados: 0, justificados: 0, bajas: 0, bajasSupuestas: 0, permisos: 0, nacimientos: 0, cortos: 0, segundos: 0,
        festivos: 0, disfrutadas: 0 });
    }
    return porMes.get(m);
  };
  for (let m = inicio.slice(0, 7); m <= hoy.slice(0, 7); m = mesSiguiente(m)) mesDe(m + '-01');
  const vacaciones = [], permisos = [], suspensiones = [], asuntos = [], libranzasExc = [], nacimientos = [];
  let disfrutadas = 0, programadas = 0, diasSuspension = 0, apUsados = 0, apProgramados = 0;
  // Los días de vacaciones de a…b que cuentan: los que le tocaba trabajar. Si
  // las vacaciones llevan sus dos días de libranza puestos a mano (db/233),
  // mandan esos: esos días de la semana no cuentan y los demás sí. Las de antes
  // no los tienen y cuentan con lo que dice el planificador.
  // `alMes`: apuntar cada día que cuenta en su mes (lo disfrutado, no lo programado).
  const deVacaciones = (a, b, libra, alMes = false) => {
    const r = { cuentan: 0, libra: 0, sinCuadrante: 0 };
    const cuenta = (d, peso = 1) => { r.cuentan += peso; if (alMes) mesDe(d).disfrutadas += peso; };
    for (let d = a; d <= b; d = mas(d, 1)) {
      if (libra) { if (libranzas.cuentaConLibra(libra, d)) cuenta(d); else r.libra++; continue; }
      const x = plan ? plan(d) : null;
      if (!libranzas.cuenta(x)) r.libra++;
      else if (x && x.trabaja === null) { r.sinCuadrante++; cuenta(d, VACACIONES_SIN_CUADRANTE); }
      else cuenta(d);
    }
    // Con días a 5/7 salen decimales: se redondea lo que se enseña.
    r.cuentan = r2(r.cuentan);
    return r;
  };

  for (const t of tramos || []) {
    const hasta = t.hasta || FIN;
    const pasado = solape(t.desde, hasta, inicio, hoy);
    // Lo de mañana en adelante, solo si tiene fin: una ausencia abierta no es
    // «programada», es que nadie le ha puesto la vuelta.
    const futuro = t.hasta ? solape(t.desde, t.hasta, manana, FIN) : 0;
    const linea = { fila: t.fila, desde: t.desde, hasta: t.hasta, motivo: t.motivo || '', dias: t.hasta ? dias(t.desde, t.hasta) : null };
    if (t.estado === 'vacaciones') {
      if (!pasado && !futuro) continue;
      // Solo los días que le tocaba trabajar: sus libranzas se mantienen (las
      // puestas a mano, si las lleva —de 2 a 6 desde db/332—; si no, las del planificador).
      const libra = (t.libra_dias || []).length >= libranzas.LIBRA_MIN ? t.libra_dias.map(Number) : null;
      // UNAS VACACIONES QUE EMPEZARON ANTES DE 2026 NO RESTAN NADA, tampoco los
      // días que caen ya en 2026 (12/11/2026, Camilo, con las de Jorge Humberto
      // Romero Gutierrez del 22/12/2025 al 16/01/2026: «Que esas −16 no existan
      // … empezó en 2025, que le reste 0»). Son vacaciones del año pasado, y lo
      // de antes de 2026 no cuenta para nada. Se enseñan, a 0, y se dice por qué.
      if (t.desde < DESDE_HISTORICO) {
        vacaciones.push({ ...linea, disfrutados: 0, programados: 0, libranzas: 0, sinCuadrante: 0, libraDias: libra,
          deAntes: true, quien: t.quien || '', puesto: t.puesto || '',
          ticket: t.ticket_id ? { id: t.ticket_id, codigo: t.ticket_codigo || '' } : null,
          editable: false, empezadas: true });
        continue;
      }
      const ya = pasado ? deVacaciones(t.desde > inicio ? t.desde : inicio, hasta < hoy ? hasta : hoy, libra, true) : { cuentan: 0, libra: 0, sinCuadrante: 0 };
      const va = futuro ? deVacaciones(t.desde > manana ? t.desde : manana, t.hasta, libra) : { cuentan: 0, libra: 0, sinCuadrante: 0 };
      disfrutadas += ya.cuentan; programadas += va.cuentan;
      vacaciones.push({ ...linea, disfrutados: ya.cuentan, programados: va.cuentan,
        libranzas: ya.libra + va.libra, sinCuadrante: ya.sinCuadrante + va.sinCuadrante, libraDias: libra,
        quien: t.quien || '', puesto: t.puesto || '',
        // El ticket del que salieron, si salieron de uno.
        ticket: t.ticket_id ? { id: t.ticket_id, codigo: t.ticket_codigo || '' } : null,
        // Se pueden cambiar mientras les quede algo por llegar; las empezadas,
        // solo la vuelta (ver `validarCambio`).
        // Los días que pisó una baja y RR. HH. decidió mantener (db/292) no son
        // una fila de la ficha: no se cambian ni se corrigen desde aquí.
        editable: !t.solape && !!t.hasta && t.hasta >= hoy, solape: !!t.solape,
        empezadas: t.desde <= hoy });
    } else if (esAsuntoPropio(t)) {
      if (!pasado && !futuro) continue;
      apUsados += pasado; apProgramados += futuro;
      asuntos.push({ ...linea, usados: pasado, programados: futuro, quien: t.quien || '', puesto: t.puesto || '',
        ticket: t.ticket_id ? { id: t.ticket_id, codigo: t.ticket_codigo || '' } : null });
    } else if (t.estado === 'permiso') {
      if (!pasado && !futuro) continue;
      permisos.push({ ...linea, tipo: t.tipo_permiso || '', dentro: pasado, programados: futuro });
    } else if (t.estado === 'nacimiento') {
      // BAJA POR PATERNIDAD O MATERNIDAD (db/325, 11/12/2026): no gasta
      // vacaciones y cada día suyo las genera (abajo). Se enseña con lo demás.
      if (!pasado && !futuro) continue;
      nacimientos.push({ ...linea, dentro: pasado, programados: futuro });
    } else if (t.estado === 'libranza_excepcional') {
      // LIBRANZA EXCEPCIONAL (db/279, 24/11/2026): días de descanso que compensan
      // libranzas trabajadas. Ni gastan vacaciones ni las generan: se enseñan.
      if (!pasado && !futuro) continue;
      libranzasExc.push({ ...linea, dentro: pasado, programados: futuro, quien: t.quien || '', puesto: t.puesto || '' });
    } else if (NO_GENERAN.has(t.estado)) {
      if (!pasado) continue;
      diasSuspension += pasado;
      suspensiones.push({ ...linea, estado: t.estado, sinGenerar: pasado });
    }
  }

  const diasNaturales = dias(inicio, hoy);
  // LOS DÍAS QUE GENERAN, cada uno una vez y por lo primero que tenga:
  //   · trabajó MÁS de 4 h (laborados);
  //   · si no, una J aprobada ese día (06/11/2026, Camilo: «las bajas médicas y
  //     días justificados sí suman también, las libranzas y ausencias
  //     injustificadas no»);
  //   · si no, estaba de BAJA MÉDICA: CADA DÍA de baja genera, también los que
  //     habría librado (12/11/2026, Camilo: «ojo con las bajas médicas, ahí es
  //     que se aplica más que todo el límite de 1,85 días de vacaciones
  //     generadas ya que no tiene días de libranza, y cada B equivale a 8 horas
  //     ya que genera vacaciones»). Un mes entero de baja daría 30 × 0,084 =
  //     2,52 y se queda en el tope de 1,85. Del 06/11 al 12/11 el día de baja
  //     que caía en su libranza no sumaba, y sin plaza cada día valía 5/7;
  //   · si no, estaba de PERMISO RETRIBUIDO (o de asuntos propios): igual que
  //     la baja, cada día como uno de 8 h (17/11/2026, Camilo: «esos días todos
  //     cuentan como 8 horas, con el límite de 1,85 días al mes»);
  //   · si no, estaba de BAJA POR PATERNIDAD O MATERNIDAD (db/325): igual.
  // (El mes a mes, `porMes`, está arriba.)
  const genera = new Map();      // día → 'trabajo' | 'justificado' | 'baja' | 'baja-supuesta'
  (laborados || new Map()).forEach((seg, dia) => {
    if (dia < inicio || dia > hoy || !(seg > 0)) return;
    mesDe(dia).segundos += seg;
    if (seg > UMBRAL_LABORADO) genera.set(dia, 'trabajo');
  });
  (justificados || new Set()).forEach(dia => {
    if (dia >= inicio && dia <= hoy && !genera.has(dia)) genera.set(dia, 'justificado');
  });
  // La baja primero y luego los permisos: un día con las dos cosas, como baja.
  // (La paternidad no se pisa con nada: la base no deja dos ausencias a la vez.)
  for (const [estados, por] of [[['baja_medica'], 'baja'], [['permiso', 'asuntos_propios'], 'permiso'], [['nacimiento'], 'nacimiento']]) {
    for (const t of tramos || []) {
      if (!estados.includes(t.estado)) continue;
      const a = t.desde > inicio ? t.desde : inicio, b = (t.hasta || FIN) < hoy ? t.hasta : hoy;
      for (let d = a; d <= b; d = mas(d, 1)) {
        if (!genera.has(d)) genera.set(d, por);
      }
    }
  }
  genera.forEach((por, dia) => {
    const x = mesDe(dia);
    if (por === 'trabajo') x.laborados++; else if (por === 'justificado') x.justificados++;
    else if (por === 'baja') x.bajas++; else if (por === 'permiso') x.permisos++;
    else if (por === 'nacimiento') x.nacimientos++; else x.bajasSupuestas++;
  });
  (laborados || new Map()).forEach((seg, dia) => {
    if (dia >= inicio && dia <= hoy && seg > 0 && !genera.has(dia)) mesDe(dia).cortos++;
  });
  const cuantos = por => [...genera.values()].filter(v => v === por).length;
  const diasLaborados = cuantos('trabajo'), diasJustificados = cuantos('justificado'), diasBaja = cuantos('baja');
  const diasBajaSupuestos = cuantos('baja-supuesta');
  const diasPermiso = cuantos('permiso');
  const diasNacimiento = cuantos('nacimiento');
  // Los de baja sin saber qué libraría valen 5/7: el total puede llevar
  // decimales. Lo generado sale de los días SIN redondear (redondearlos antes de
  // multiplicar movía 0,01 lo generado); solo se redondea lo que se enseña.
  const valen = (enteros, supuestos) => enteros + supuestos * BAJA_SIN_PLAZA;
  const crudo = valen(diasLaborados + diasJustificados + diasBaja + diasPermiso + diasNacimiento, diasBajaSupuestos);
  const diasQueGeneran = r2(crudo);
  // EL TOPE ES POR MES (12/11/2026): cada mes genera TASA por día, como mucho
  // TOPE_MES. Lo generado es la suma de los meses (sin redondear por el camino).
  // Los festivos van aparte y no entran en el tope.
  const conTope = c => Math.min(TOPE_MES, TASA * c);
  const mesesOrden = [...porMes.values()].sort((a, b) => a.mes.localeCompare(b.mes));
  const generadas = r2(mesesOrden.reduce((t, x) => t + conTope(valen(x.laborados + x.justificados + x.bajas + x.permisos + x.nacimientos, x.bajasSupuestas)), 0));

  // Los festivos de su periodo. El de hoy aún no ha terminado.
  const lista = (festivos || []).filter(f => f.fecha >= inicio && f.fecha <= hoy).map(f => {
    const segundos = (horas && horas.get(f.fecha)) || 0;
    let estado;
    if (f.fecha === hoy) estado = 'hoy';
    else if (f.fecha <= FESTIVOS_PAGADOS_HASTA) estado = 'pagado';
    else if (!f.horas_at) estado = f.fecha < NUCLEO_DESDE ? 'sin-datos' : 'pendiente';
    else estado = segundos > UMBRAL_FESTIVO ? 'suma' : 'no-suma';
    return { fecha: f.fecha, nombre: f.nombre, ambito: f.ambito, segundos, estado };
  });
  const festivosSuman = lista.filter(f => f.estado === 'suma').length;
  lista.filter(f => f.estado === 'suma').forEach(f => { mesDe(f.fecha).festivos++; });

  // Cada mes: lo que genera (con el tope), sus festivos, lo disfrutado y el
  // saldo al acabarlo (lo de los meses anteriores incluido).
  let acumulado = 0;
  const meses = mesesOrden.map(x => {
    const c = valen(x.laborados + x.justificados + x.bajas + x.permisos + x.nacimientos, x.bajasSupuestas);
    const gen = conTope(c);
    acumulado += gen + x.festivos - x.disfrutadas;
    return { ...x, disfrutadas: r2(x.disfrutadas), generan: r2(c), sinTope: r2(TASA * c), generadas: r2(gen), tope: TASA * c > TOPE_MES, saldoFin: r2(acumulado) };
  });

  const saldo = r2(generadas + festivosSuman - disfrutadas);
  const ahora = vacaciones.find(v => v.desde <= hoy && (v.hasta || FIN) >= hoy);
  // El banco de asuntos propios: 2 por año natural, del año en que empieza a
  // contar al de hoy (a quien se fue, al de su baja).
  const anios = Number(hoy.slice(0, 4)) - Number(inicio.slice(0, 4)) + 1;
  const apGenerados = AP_POR_ANIO * Math.max(0, anios);
  const apSaldo = apGenerados - apUsados;
  return {
    inicio, desdeElAlta: inicio === p.alta,
    diasNaturales, diasSuspension, diasQueGeneran, diasLaborados, diasJustificados, diasBaja, diasBajaSupuestos, diasPermiso, diasNacimiento, generadas,
    festivosSuman, festivosSinDatos: lista.filter(f => f.estado === 'sin-datos').length,
    festivosPendientes: lista.filter(f => f.estado === 'pendiente' || f.estado === 'hoy').length,
    disfrutadas, saldo,
    programadas,
    saldoTras: r2(saldo - programadas),
    deVacacionesHasta: ahora ? ahora.hasta : null,
    asuntosPropios: {
      porAnio: AP_POR_ANIO, anios: Math.max(0, anios), desde: inicio.slice(0, 4),
      generados: apGenerados, usados: apUsados, programados: apProgramados,
      saldo: apSaldo, saldoTras: apSaldo - apProgramados,
    },
    detalle: { festivos: lista, vacaciones, permisos, suspensiones, asuntos, libranzasExc, nacimientos, meses },
  };
}

/** Las piezas de la base para una o todas las personas (también las que se fueron este año). */
async function cargar({ id = null } = {}) {
  const gente = await repo.personas({ id, conBajas: true, desde: DESDE_HISTORICO });
  const ids = gente.map(p => p.id);
  let festivos, horas;
  try {
    [festivos, horas] = await Promise.all([repo.festivos(), repo.horasFestivos(ids)]);
  } catch (e) {
    if (e.code === '42P01') throw new Error('Falta aplicar la migración db/197 (el calendario de festivos).');
    throw e;
  }
  const [tramos, lab, pl, js] = await Promise.all([repo.tramos(ids, DESDE_HISTORICO), repo.diasLaborados(ids, DESDE_HISTORICO),
    repo.planes(ids), repo.justificados(ids, DESDE_HISTORICO)]);
  // Qué le tocaba cada día (libranzas.js): sus libranzas no cuentan como vacaciones.
  const planDe = id => { const x = pl.porId.get(String(id)); return x ? (d => libranzas.elDia(x, d, pl.inicio)) : null; };
  const porId = new Map(ids.map(i => [i, { tramos: [], horas: new Map(), laborados: new Map(), justificados: new Set(), plan: planDe(i) }]));
  js.forEach(j => { const x = porId.get(j.id); if (x) x.justificados.add(j.dia); });
  tramos.forEach(t => porId.get(t.id).tramos.push(t));
  // Los días de vacaciones que pisó una baja y RR. HH. decidió MANTENER (db/292):
  // siguen contando como disfrutados, como el trozo de vacaciones que eran.
  (await repo.solapesMantenidos(ids, DESDE_HISTORICO)).forEach(t => { const x = porId.get(t.id); if (x) x.tramos.push(t); });
  horas.forEach(h => porId.get(h.id).horas.set(h.fecha, Number(h.segundos)));
  lab.filas.forEach(d => { const x = porId.get(d.id); if (x) x.laborados.set(d.dia, Number(d.segundos)); });
  return { gente, festivos, porId, sinHistorico: lab.sinHistorico };
}

const contrato = p => (p.tipo === 'ett' ? `ETT${p.ett_nombre ? ' · ' + p.ett_nombre : ''}` : 'Propia');

/**
 * EL SALDO DE QUIEN SE FUE, A SU BAJA (21/10/2026). Lo que generó y no disfrutó
 * hasta el día que dejó la empresa, que es lo que entra en su finiquito: la
 * misma cuenta (`saldoDe`) con «hoy» en su baja. Lo de después no existe para
 * él: nada programado, nada que cambiar. Quien tiene la baja puesta más adelante
 * (baja programada) sigue contando a hoy, como cualquiera de alta.
 */
function saldoPara(p, x, festivos, hoy) {
  const deBaja = !!(p.baja && p.baja <= hoy);
  const corte = deBaja ? p.baja : hoy;
  const tramos = deBaja ? x.tramos.filter(t => t.desde <= p.baja) : x.tramos;
  const s = saldoDe(p, tramos, festivos, x.horas, corte, x.laborados, x.plan, x.justificados);
  if (deBaja) {
    s.programadas = 0; s.saldoTras = s.saldo; s.deVacacionesHasta = null;
    s.asuntosPropios.programados = 0; s.asuntosPropios.saldoTras = s.asuntosPropios.saldo;
    s.detalle.vacaciones.forEach(v => { v.editable = false; v.programados = 0; });
    s.detalle.asuntos.forEach(a => { a.programados = 0; });
  }
  return { ...s, deBaja, baja: p.baja || null, motivoBaja: p.motivo_baja || '', corte };
}

/** La lista: una fila por persona —de alta, o que se fue este año—, con su saldo. */
// Las reglas, para que la pantalla las diga con los números de aquí y no con los suyos.
const reglas = sinHistorico => ({ tasa: TASA, topeMes: TOPE_MES, desde: DESDE_HISTORICO, umbralHoras: UMBRAL_FESTIVO / 3600, festivosPagadosHasta: FESTIVOS_PAGADOS_HASTA,
  umbralLaborado: UMBRAL_LABORADO / 3600, bajaSinPlaza: '5/7', nucleoDesde: NUCLEO_DESDE, apPorAnio: AP_POR_ANIO, sinHistorico: !!sinHistorico });

async function lista({ hoy = hoyMadrid() } = {}) {
  const [{ gente, festivos, porId, sinHistorico }, sol] = await Promise.all([cargar(), repo.solapes()]);
  // Los solapes con una baja por decidir (db/292), por persona.
  const pendientes = new Map();
  sol.filter(x => x.estado === 'pendiente').forEach(x => pendientes.set(x.conductor_id, (pendientes.get(x.conductor_id) || 0) + x.dias));
  const filas = gente.map(p => {
    const x = porId.get(p.id);
    const s = saldoPara(p, x, festivos, hoy);
    delete s.detalle;
    return { id: p.id, nombre: p.nombre, dni: p.dni_nie || '', alta: p.alta, contrato: contrato(p), tipo: p.tipo, ...s,
      solapesPendientes: pendientes.get(String(p.id)) || 0 };
  });
  return { filas, hoy, reglas: reglas(sinHistorico) };
}

/**
 * La ficha de una persona: el saldo y de dónde sale cada número.
 * `permisosConvenio: false` (14/12/2026) se salta el saldo de los permisos del
 * convenio (una consulta por tipo de permiso, unas 13): lo usa quien solo
 * quiere el saldo de vacaciones (el simulador, el asistente de IA). La pantalla
 * lo sigue trayendo, que es lo de siempre.
 */
async function ficha(id, { hoy = hoyMadrid(), permisosConvenio = true } = {}) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new Error('Falta la persona');
  const { gente, festivos, porId, sinHistorico } = await cargar({ id: n });
  if (!gente.length) {
    const [ett] = await repo.personas({ id: n, conEtt: true });
    throw new Error(ett
      ? `${ett.nombre} es de ETT: sus vacaciones se las da la agencia, no nosotros, así que aquí no lleva saldo.`
      : 'Esta persona no tiene contrato este año: no lleva saldo de vacaciones.');
  }
  const p = gente[0];
  const x = porId.get(p.id);
  return {
    id: p.id, nombre: p.nombre, dni: p.dni_nie || '', alta: p.alta, contrato: contrato(p), tipo: p.tipo, hoy,
    reglas: reglas(sinHistorico),
    ...saldoPara(p, x, festivos, hoy),
    // EL SALDO DE SUS PERMISOS DEL CONVENIO este año (módulo 1 de RR. HH.,
    // 25/11/2026: «el saldo por conductor y tipo de permiso siempre visible»).
    permisosConvenio: permisosConvenio ? await plantilla.saldoPermisos(p.id, hoy.slice(0, 4)).catch(() => null) : null,
    // Los días de vacaciones que pisó una baja (db/292): por decidir y decididos.
    solapes: await repo.solapes({ conductorId: p.id }),
  };
}

/**
 * POR QUÉ UNA FICHA NO LLEVA SALDO (14/12/2026, para el asistente de IA:
 * modules/IA/herramientas/vacaciones.js). `ficha` lo dice con un texto para la
 * pantalla, que no separa una ficha que no existe de una de Barcelona ni de
 * quien se fue antes de 2026; al asistente le hace falta, para no decir «no
 * tiene contrato» de un id que no es de nadie. Se pregunta después de que
 * `ficha` falle: → null si la persona SÍ lleva saldo (el fallo fue otra cosa), o
 * { motivo, nombre }:
 *   · 'no_existe'    no hay ficha con ese id (o es el centinela o la de pruebas);
 *   · 'barcelona'    la ficha es de Barcelona: su contrato va en sede_contrato
 *                    (db/319) y aquí no lleva saldo;
 *   · 'ett'          plantilla de ETT: sus vacaciones se las da la agencia;
 *   · 'sin_contrato' ni contrato abierto ni baja desde el 01/01/2026.
 */
async function sinSaldoPorque(id) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return { motivo: 'no_existe', nombre: null };
  const c = await repo.conductorDe(n);
  if (!c) return { motivo: 'no_existe', nombre: null };
  if ((await repo.personas({ id: n, conBajas: true, desde: DESDE_HISTORICO })).length) return null;
  if (c.sede && c.sede !== 'madrid') return { motivo: 'barcelona', nombre: c.nombre };
  const [ett] = await repo.personas({ id: n, conEtt: true });
  if (ett && ett.tipo === 'ett') return { motivo: 'ett', nombre: c.nombre };
  return { motivo: 'sin_contrato', nombre: c.nombre };
}

/**
 * UNA BAJA PISÓ UNAS VACACIONES: RR. HH. DECIDE (módulo 2, db/292). El encargo:
 * «para que Diana decida si devuelve esos días al saldo (a confirmar con legal).
 * Al resolverla, el saldo se recalcula y queda registrado».
 *   · devueltos: vuelven al saldo (ya lo están: la baja recortó las vacaciones);
 *   · mantenidos: siguen contando como disfrutados (`repo.solapesMantenidos`).
 * Con la llave de aprobar vacaciones; al libro, con el motivo.
 */
async function resolverSolape(id, { decision, nota } = {}, quien = {}) {
  await require('../../services/aprobarVacaciones').exigir(quien.usuarioId);
  if (!['devueltos', 'mantenidos'].includes(decision)) throw new Error('Elige: devolver los días al saldo o mantenerlos como vacaciones');
  const n = String(nota || '').trim().slice(0, 2000);
  const que = decision === 'devueltos' ? 'Días devueltos al saldo' : 'Días mantenidos como vacaciones';
  const r = await require('../../services/libro').conFirma({ usuarioId: quien.usuarioId, origen: 'vacaciones · solape con baja', accion: 'cambio',
    motivo: `${que}${n ? `: ${n}` : ''}` }, cli => repo.resolverSolape(cli, String(id), { estado: decision, nota: n, usuarioId: quien.usuarioId }));
  if (!r) throw new Error('Ese solape ya estaba decidido (o no existe)');
  return { decidido: decision, texto: `${que} (del ${r.desde} al ${r.hasta})` };
}

// ── Simular unas vacaciones (06/11/2026) ────────────────────────────────────
// Camilo: «en un calendario, simula los días que X trabajador ha pedido. Si pongo
// por ejemplo de 11/08 al 12/09, me tiene que decir cuántos días de libranza
// coge el trabajador saltando también sus futuras libranzas». No guarda nada.

const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
// 'AAAA-MM-DD' o 'dd/mm/aaaa' → 'AAAA-MM-DD'.
function aIso(v) {
  const s = String(v == null ? '' : v).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  return m ? `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}` : null;
}

/**
 * Del `desde` al `hasta` de una persona, día a día: si cuenta como vacaciones o
 * libra (no cuenta), si es festivo y si ya tiene algo puesto. Con el saldo de hoy
 * y el que le quedaría.
 *
 * LOS DOS DÍAS QUE LIBRA, A MANO (06/11/2026, db/233; Camilo: «En el simulador
 * debe de decir los días que libra pero A MANO … sí o sí tienen que ser dos
 * días»): `libra` = '3,4'. Esos días de la semana no cuentan; los demás, sí. Lo
 * que dice el planificador va al lado (`segunPlanificador`), para compararlo.
 */
async function simular(id, { desde, hasta, libra } = {}, { hoy = hoyMadrid() } = {}) {
  const a = aIso(desde), b = aIso(hasta);
  if (!a || !b) throw new Error('Faltan el primer y el último día');
  if (b < a) throw new Error('El último día va antes que el primero');
  if (dias(a, b) > 366) throw new Error('Como mucho un año de una vez');
  const diasMano = libranzas.diasLibra(libra);
  // La misma persona y el mismo saldo que la ficha (sin los permisos del
  // convenio, que el simulador no enseña).
  const f = await ficha(id, { hoy, permisosConvenio: false });
  const { porId } = await cargar({ id: Number(id) });
  const x = porId.get(String(f.id));
  const fest = new Map((await repo.festivos()).map(z => [z.fecha, z.nombre]));
  const ya = d => (x.tramos || []).find(t => t.desde <= d && (t.hasta || FIN) >= d);
  const lista = [];
  for (let d = a; d <= b; d = mas(d, 1)) {
    const t = ya(d);
    const cuenta = libranzas.cuentaConLibra(diasMano, d);
    lista.push({ dia: d, dow: libranzas.isodow(d), trabaja: cuenta, por: 'a-mano',
      cuenta, festivo: fest.get(d) || null, ya: t ? t.estado : null });
  }
  const cuentan = lista.filter(d => d.cuenta);
  // Lo que restaría de verdad: lo que ya son vacaciones ya está en su saldo.
  const nuevos = cuentan.filter(d => d.ya !== 'vacaciones').length;
  const segun = libranzas.libraSegunPlanificador(x.plan, a);
  const q0 = x.plan ? x.plan(a) : null;
  return {
    id: f.id, nombre: f.nombre, desde: a, hasta: b, hoy,
    naturales: lista.length, cuentan: cuentan.length, libranzas: lista.length - cuentan.length, nuevos,
    yaDeVacaciones: lista.filter(d => d.ya === 'vacaciones').length,
    otraAusencia: lista.filter(d => d.ya && d.ya !== 'vacaciones').length,
    sinCuadrante: 0,
    libra: diasMano,
    diasQueLibra: diasMano.map(n => DIAS_SEMANA[n - 1]),
    segunPlanificador: segun, sinPlan: !q0 || q0.trabaja === null,
    saldo: f.saldo, programadas: f.programadas, saldoTras: f.saldoTras, quedaria: r2(f.saldoTras - nuevos),
    deBaja: f.deBaja, dias: lista,
  };
}

/**
 * LO QUE LIBRA SEGÚN EL PLANIFICADOR la semana que empieza `desde` (hoy si no se
 * dice), para proponer a mano los días de unas vacaciones (db/233; de 2 a 6 desde
 * db/332). Se proponen marcados los que libra, hasta seis (a Angel Lopez Gomez le
 * sale uno: falta elegir otro; a un CT que libra cinco, los cinco). Quien las
 * pone elige; esto solo ayuda.
 */
async function libranzasSugeridas(id, desde, { hoy = hoyMadrid() } = {}) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new Error('Falta la persona');
  const d = aIso(desde) || hoy;
  const pl = await repo.planes([String(n)]);
  const x = pl.porId.get(String(n));
  const segun = x ? libranzas.libraSegunPlanificador(dia => libranzas.elDia(x, dia, pl.inicio), d) : [];
  const q = x ? libranzas.elDia(x, d, pl.inicio) : null;
  const sinPlan = !q || q.trabaja === null;
  const texto = sinPlan
    ? 'El planificador no dice qué libra (no tiene plaza, o es antes del 03/09/2026).'
    : !segun.length ? `Según el planificador no libra ningún día esa semana: elige los de sus vacaciones (de ${libranzas.LIBRA_MIN} a ${libranzas.LIBRA_MAX}).`
    : segun.length < libranzas.LIBRA_MIN ? `Según el planificador libra solo el ${libranzas.nombresDias(segun)}: elige al menos otro día.`
      : segun.length <= libranzas.LIBRA_MAX ? `Según el planificador libra ${libranzas.nombresDias(segun)}.`
        : `Según el planificador no trabaja ningún día esa semana: elige los que libra en sus vacaciones (de ${libranzas.LIBRA_MIN} a ${libranzas.LIBRA_MAX}).`;
  return { desde: d, segunPlanificador: segun, propuestos: segun.length <= libranzas.LIBRA_MAX ? segun : [], texto, sinPlan };
}

// ── Cambiar unas vacaciones ya aprobadas ────────────────────────────────────

const ddmmaaaa = d => String(d || '').split('-').reverse().join('/');

// Lo que se puede cambiar de unas vacaciones (solo a futuro) vive en
// services/vacacionesAFuturo.js: la misma regla la aplica Plantilla.
const validarCambio = aFuturo.validarCambio;

/**
 * CAMBIA UNAS VACACIONES YA APROBADAS (16/10/2026). Solo lo que aún no ha
 * llegado (`validarCambio`), y solo quien las aprueba: la llave la exige la
 * puerta de Plantilla, que es la que corrige el tramo —la misma fila, así que
 * sigue unida a su ticket—. Si salieron de un ticket, el ticket apunta el cambio
 * en su historia y su resolución pasa a decir las fechas nuevas.
 */
async function cambiarVacaciones(conductorId, filaId, datos = {}, quien = {}, { hoy = hoyMadrid() } = {}) {
  const t = await repo.tramo(conductorId, filaId);
  if (!t || t.estado !== 'vacaciones') throw new Error('Esas vacaciones no existen (o no son de esta persona)');
  const nuevas = validarCambio(t, datos, hoy);
  const motivo = datos.motivo === undefined ? undefined : String(datos.motivo || '').trim();
  const cambiaMotivo = motivo !== undefined && motivo !== (t.motivo || '');
  // Los días que libra (db/233; de 2 a 6 desde db/332): solo mientras no hayan empezado.
  const libra = datos.libraDias === undefined ? null : libranzas.diasLibra(datos.libraDias);
  if (libra) aFuturo.validarLibra(t, libra, hoy);
  const cambiaLibra = !!libra && String(libra) !== String((t.libra_dias || []).map(Number).sort((a, b) => a - b));
  if (nuevas.desde === t.desde && nuevas.hasta === t.hasta && !cambiaMotivo && !cambiaLibra) {
    throw new Error('No has cambiado nada');
  }

  await plantilla.editarAusencia(Number(conductorId), Number(filaId), {
    desde: nuevas.desde, hasta: nuevas.hasta, ...(cambiaMotivo ? { motivo } : {}), ...(cambiaLibra ? { libraDias: libra } : {}),
  }, quien);

  const tramo = f => `del ${ddmmaaaa(f.desde)} al ${ddmmaaaa(f.hasta)}`;
  if (t.ticket_id) {
    const nota = (nuevas.desde !== t.desde || nuevas.hasta !== t.hasta)
      ? `Vacaciones cambiadas desde Vacaciones: antes ${tramo(t)}, ahora ${tramo(nuevas)}.`
      : cambiaLibra ? 'Vacaciones: cambiados los días que libra desde Vacaciones.' : 'Vacaciones: cambiado el motivo desde Vacaciones.';
    await ticketera.anotarCambioDeVacaciones(t.ticket_id, {
      nota: nota + (cambiaLibra ? ` Libra: ${libranzas.nombresDias(libra)}.` : '') + (cambiaMotivo ? ` Motivo: «${motivo || '(sin motivo)'}».` : ''),
      resolucion: `Aplicado: Vacaciones ${tramo(nuevas)} (cambiadas el ${ddmmaaaa(hoy)})`,
    }, quien);
  }
  console.log(`🏖️ [Vacaciones] conductor ${conductorId}, tramo ${filaId}: ${tramo(t)} → ${tramo(nuevas)}` +
    (t.ticket_codigo ? ` · ticket ${t.ticket_codigo}` : ''));
  return { cambiadas: { ...nuevas, motivo: cambiaMotivo ? motivo : t.motivo }, ticket: t.ticket_codigo || null };
}

/**
 * CORREGIR UNAS VACACIONES, TAMBIÉN LAS QUE YA PASARON (24/11/2026): otro tipo
 * (libranza excepcional, asuntos propios, permiso), otras fechas, o borrarlas.
 * La regla y el libro, en plantilla.corregirVacaciones (la llave de aprobar y
 * un motivo obligatorio). Aquí, que el ticket del que salieron lo apunte.
 */
const TIPO_TXT = { vacaciones: 'Vacaciones', libranza_excepcional: 'Libranza excepcional',
  asuntos_propios: 'Asuntos propios', permiso: 'Permiso retribuido' };
async function corregirVacaciones(conductorId, filaId, datos = {}, quien = {}) {
  const r = await plantilla.corregirVacaciones(Number(conductorId), Number(filaId), datos, quien);
  const t = r.antes;
  const tramo = f => `del ${ddmmaaaa(f.desde)} al ${ddmmaaaa(f.hasta)}`;
  const d = r.despues ? { desde: String(datos.desde || t.desde), hasta: String(datos.hasta || t.hasta) } : null;
  const queEs = TIPO_TXT[datos.estado || 'vacaciones'] || datos.estado;
  const texto = r.borrada
    ? `Vacaciones ${tramo(t)} borradas desde Vacaciones.`
    : `Vacaciones ${tramo(t)} corregidas desde Vacaciones: ahora ${queEs} ${tramo(d)}.`;
  if (t.ticket_id) {
    await ticketera.anotarCambioDeVacaciones(t.ticket_id, {
      nota: `${texto} Motivo: «${String(datos.motivoCorreccion || '').trim()}».`,
      resolucion: r.borrada ? `Anulado: vacaciones borradas el ${ddmmaaaa(hoyMadrid())}` : `Aplicado: ${queEs} ${tramo(d)} (corregido el ${ddmmaaaa(hoyMadrid())})`,
    }, quien);
  }
  console.log(`🏖️ [Vacaciones] conductor ${conductorId}, tramo ${filaId}: ${texto}`);
  return { corregida: !r.borrada, borrada: !!r.borrada, texto };
}

/**
 * LAS HORAS DE LOS FESTIVOS, desde el sistema. Cada hora: los festivos desde el
 * 01/07/2026 que ya pasaron y no tienen las horas, o las tienen de antes de que
 * BOLT terminara de mandar ese día. Con la misma cuenta que la nómina.
 */
/**
 * LAS HORAS DE UN FESTIVO, POR LA JORNADA DE CADA UNO, no por el reloj
 * (12/11/2026, Camilo: «en los días festivos trabajados no tomes literal de
 * 00:00 a 23:59. Dependiendo del turno, si empieza el día festivo a las 20:00 y
 * termina a las 04:00 hizo 8 horas en su jornada del día festivo»). Es la regla
 * de la casa (repartoTurnos, la de Control, la bitácora y los reportes): su
 * turno de día de esa fecha (00:00 → 24:00) más su turno de noche de esa fecha
 * (12:00 → 12:00 del día siguiente); quien trabaja sin plan, por su hora de
 * inicio. Hasta entonces eran las horas del día natural, las de la nómina.
 * Map(conductor_id → segundos).
 */
async function horasDelFestivo(fecha) {
  const porPersona = await require('../../services/flotaViva/repartoTurnos').porPersonaYDia([fecha]);
  const out = new Map();
  porPersona.forEach((dias, persona) => {
    const m = /^c(\d+)$/.exec(String(persona));
    const x = dias.get(fecha);
    if (!m || !x) return;
    const seg = (x.dia || 0) + (x.noche || 0);
    if (seg > 0) out.set(Number(m[1]), seg);
  });
  return out;
}

async function sellarFestivos({ hoy = hoyMadrid() } = {}) {
  let fechas;
  try { fechas = await repo.festivosPorSellar(NUCLEO_DESDE, hoy, MARGEN_DIAS); }
  catch (e) { if (e.code === '42P01') return { sinTabla: true, hechos: [] }; throw e; }
  const hechos = [];
  for (const fecha of fechas) {
    const horas = await horasDelFestivo(fecha);
    const personas = await repo.guardarHorasFestivo(fecha, horas, 'nucleo');
    hechos.push({ fecha, personas, masDe6: [...horas.values()].filter(s => s > UMBRAL_FESTIVO).length });
  }
  return { hechos };
}

/**
 * LOS CUATRO DATOS PARA DECIDIR UNA SOLICITUD (módulo 2 del plan de RR. HH.,
 * 25/11/2026). El encargo: «Cada solicitud le llega con: calificación del
 * conductor, días disponibles, conductores ya fuera esas fechas y cobertura de
 * planificación». No decide nada: lo enseña en el ticket, y Diana decide.
 *   · la letra de ahora;
 *   · el saldo: el de hoy, lo que gastaría (con los dos días que libra según
 *     el planificador) y lo que le quedaría — el mismo simulador de la pantalla;
 *   · quién más está fuera esas fechas, primero los de su zona y su turno;
 *   · la cobertura: los días que le tocaría trabajar en que su coche se queda
 *     sin nadie (f_cobertura). Se mira como mucho dos meses.
 */
async function paraDecidir(id, { desde, hasta } = {}, { hoy = hoyMadrid() } = {}) {
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) throw new Error('Falta la persona');
  const a = aIso(desde), b = aIso(hasta) || aIso(desde);
  if (!a) throw new Error('La solicitud no dice desde cuándo');
  if (b < a) throw new Error('La vuelta va antes que el primer día');
  const finCob = dias(a, b) > 62 ? mas(a, 61) : b;
  const sug = await libranzasSugeridas(n, a, { hoy }).catch(() => ({ propuestos: [] }));
  const nPro = (sug.propuestos || []).length;
  const libra = nPro >= libranzas.LIBRA_MIN && nPro <= libranzas.LIBRA_MAX ? sug.propuestos.join(',') : '';
  // Sin los días que libra (el planificador no da de 2 a 6), el saldo de hoy sin
  // «lo que gastaría»: esos días se eligen al aplicarlas.
  const [sim, letra, fuera, cob, capacidad] = await Promise.all([
    (libra ? simular(n, { desde: a, hasta: b, libra }, { hoy })
      : ficha(n, { hoy }).then(f => ({ saldo: f.saldo, programadas: f.programadas, saldoTras: f.saldoTras, nuevos: null, quedaria: null,
        naturales: dias(a, b), diasQueLibra: [] }))).catch(e => ({ error: e.message })),
    repo.letraDe(n), repo.fueraEntre(n, a, b), repo.coberturaDe(n, a, finCob),
    // La capacidad de la flota sin él y las fechas bloqueadas (db/302).
    require('./capacidad').revisar({ conductorId: n, desde: a, hasta: b, hoy }).catch(e => ({ error: e.message })),
  ]);
  const trabaja = new Set(cob.filter(c => c.le_toca).map(c => c.dia));
  const diasSinCubrir = [...new Set(cob.filter(c => c.le_toca && !c.cubierto).map(c => c.dia))];
  return {
    desde: a, hasta: b,
    letra: letra ? { letra: letra.letra, total: letra.total, horas: letra.horas_prom } : null,
    saldo: sim.error ? { error: sim.error } : {
      saldo: sim.saldo, programadas: sim.programadas, saldoTras: sim.saldoTras, gastaria: sim.nuevos, quedaria: sim.quedaria,
      naturales: sim.naturales, libra: sim.diasQueLibra, segunPlanificador: sug.texto || '',
    },
    fuera: { total: new Set(fuera.map(f => f.conductor_id)).size, deLosSuyos: new Set(fuera.filter(f => f.de_los_suyos).map(f => f.conductor_id)).size,
      lista: fuera.slice(0, 40) },
    cobertura: {
      coches: [...new Map(cob.map(c => [`${c.matricula}|${c.turno || ''}`, { matricula: c.matricula, turno: c.turno || '' }])).values()],
      diasDeTrabajo: trabaja.size, diasSinCubrir, recortado: finCob !== b,
    },
    capacidad,
  };
}

// ── PARA PREPARAR UN CAMBIO SIN HACERLO (15/12/2026, los asistentes de IA) ───
// La IA enseña lo que va a pasar y la persona lo confirma: estas SOLO LEEN y
// lanzan los mismos errores que la función de escribir, en el mismo orden.

/**
 * «Cambiar unas vacaciones ya aprobadas», comprobado: que sean vacaciones suyas,
 * solo a futuro (`validarCambio`), los dos días que libra, que cambie algo y lo
 * que comprueba la puerta de Plantilla (la llave de aprobar y que no pise otra
 * ausencia). → { antes: { desde, hasta, libra, ticket }, nuevas: { desde, hasta }, libra, cambiaMotivo }
 */
async function comprobarCambioVacaciones(conductorId, filaId, datos = {}, quien = {}, { hoy = hoyMadrid() } = {}) {
  const t = await repo.tramo(conductorId, filaId);
  if (!t || t.estado !== 'vacaciones') throw new Error('Esas vacaciones no existen (o no son de esta persona)');
  const nuevas = validarCambio(t, datos, hoy);
  const motivo = datos.motivo === undefined ? undefined : String(datos.motivo || '').trim();
  const cambiaMotivo = motivo !== undefined && motivo !== (t.motivo || '');
  const libra = datos.libraDias === undefined ? null : libranzas.diasLibra(datos.libraDias);
  if (libra) aFuturo.validarLibra(t, libra, hoy);
  const cambiaLibra = !!libra && String(libra) !== String((t.libra_dias || []).map(Number).sort((a, b) => a - b));
  if (nuevas.desde === t.desde && nuevas.hasta === t.hasta && !cambiaMotivo && !cambiaLibra) {
    throw new Error('No has cambiado nada');
  }
  await plantilla.comprobarEdicionAusencia(Number(conductorId), Number(filaId), {
    desde: nuevas.desde, hasta: nuevas.hasta, ...(cambiaMotivo ? { motivo } : {}), ...(cambiaLibra ? { libraDias: libra } : {}),
  }, quien);
  return {
    antes: { desde: t.desde, hasta: t.hasta, libra: (t.libra_dias || []).map(Number), ticket: t.ticket_codigo || null },
    nuevas, libra: cambiaLibra ? libra : null, cambiaMotivo,
  };
}

/** Un tramo de vacaciones de una persona, sin su motivo (para contarlo), o null. */
async function tramoDeVacaciones(conductorId, filaId) {
  const t = await repo.tramo(conductorId, filaId);
  if (!t || t.estado !== 'vacaciones') return null;
  return { id: t.fila, desde: t.desde, hasta: t.hasta, libra: (t.libra_dias || []).map(Number), ticket: t.ticket_codigo || null };
}

/**
 * Los días de vacaciones que pisó una baja médica (db/292) de una persona, o
 * uno por su id: lo justo para decidir, sin la nota ni las fechas de la baja.
 */
async function solapesDe({ conductorId = null, id = null } = {}) {
  const lista = await repo.solapes({ conductorId: conductorId ? Number(conductorId) : null });
  return lista.filter(s => !id || String(s.id) === String(id)).map(s => ({
    id: String(s.id), conductorId: String(s.conductor_id), nombre: s.nombre, estado: s.estado,
    desde: s.desde, hasta: s.hasta, dias: Number(s.dias), ticket: s.ticket_codigo || null,
  }));
}

module.exports = {
  comprobarCambioVacaciones, tramoDeVacaciones, solapesDe,
  paraDecidir, resolverSolape,
  // Cuántos días puede librar un conductor en sus vacaciones (db/332): de 2 a 6.
  LIBRA_MIN: libranzas.LIBRA_MIN, LIBRA_MAX: libranzas.LIBRA_MAX,
  TASA, TOPE_MES, DESDE_HISTORICO, UMBRAL_LABORADO, UMBRAL_FESTIVO, FESTIVOS_PAGADOS_HASTA, NUCLEO_DESDE, ASUNTOS_PROPIOS, AP_POR_ANIO,
  lista, ficha, sinSaldoPorque, simular, libranzasSugeridas, sellarFestivos, cambiarVacaciones, corregirVacaciones,
  _saldoDe: saldoDe, _validarCambio: validarCambio,
};
