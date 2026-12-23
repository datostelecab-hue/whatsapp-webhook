// ============================================================
// LA IA · TURNOS — los de una persona y el cuadrante de un día
// ============================================================
// Las dos preguntas de cada día sobre el cuadrante: «¿qué días trabaja X?» y
// «¿quién sale hoy, quién no y por qué?». Las dos son el PLAN, no lo que pasó:
// lo trabajado de verdad son las horas y la bitácora, y si alguien ya ha salido
// lo dice Control En directo. Ninguna cambia nada.
//
// POR DÓNDE SE LEE. turnos_de_persona va a tablero.service.turnosDe, que es de
// UNA persona y usa el índice por conductor (f_cobertura con WHERE conductor_id).
// cuadrante_del_dia va a salidasPorCoche, la del Excel de turnos de Control:
// cinco consultas de UN día. El tablero del planificador NO: es la semana entera
// de toda la flota (unas 20 consultas, ~510 KB) y lleva DNI, teléfonos y la letra
// de rendimiento de cada conductor; con servidores de 1 CPU y el antecedente del
// 12/11 (producción caída por consultas pesadas), no se pide por cada pregunta.
//
// EL PERMISO ES EL DEL PLANIFICADOR: '/planificador' con un GET (mirar, no
// editar). Las dos sedes con la misma llave, también Barcelona, aunque en el
// ERP su planificador no tenga llave propia (barcelona.controller: «sin clave en
// el catálogo a propósito»): hacia un programa de fuera no se abre más de lo que
// abre la llave de Madrid. Si Barcelona necesita otra cosa, es una llave nueva
// del catálogo.
//
// LO QUE NO SALE: teléfonos (salidasPorCoche y el tablero de Barcelona los
// traen), DNI, rendimiento y promedio de horas, ids internos (plaza, vehículo,
// asignación, evento, cuenta de BOLT), quién creó un evento, para quién se
// reserva una plaza (puede ser alguien a medio dar de alta, db/277), el «otros»
// del turno (nombres con su estado) y el motivo de un relevo o de una ausencia
// (texto libre: puede llevar salud). La SITUACIÓN —«Vacaciones», «Baja
// médica»— sí sale: es la que pinta el planificador.
//
// LAS FECHAS: el día operativo de Madrid (05:00 → 05:00). Hasta las 05:00 sigue
// siendo ayer, porque el turno de noche que está en la calle es el de ayer. Las
// funciones de abajo, sin día, usan la hora del servidor (UTC en Render): aquí
// se les pasa siempre.
'use strict';

const tablero = require('../../Planificacion/tablero.service');
const barcelona = require('../../Barcelona/barcelona.service');
const { HORA_DIA, HORA_NOCHE, LETRAS_DIA } = require('../../../services/nucleo');
const { fallo, recortar, dia, rango, diasEntre, hoyMadrid, normalizar } = require('./apoyo');

/** Un mes, como mucho: lo mismo que el reporte de Barcelona (MAX_DIAS_REPORTE). */
const MAX_DIAS = 31;
/** De hoy a hoy + 7: los ocho días de «Ver mis turnos» del bot y de Cobertura. */
const DIAS_POR_OMISION = 7;
/**
 * Coches por turno en una respuesta. Madrid tiene unos cien por turno contando
 * los que no están operativos (la copia local, 14/12/2026), y unos 70 operativos,
 * que es lo que sale por omisión. Medido el 14/12/2026: 85 coches por turno con
 * nombres normales son ~27.000 caracteres los dos turnos; 90 con nombres el
 * doble de largos, ~35.000. Así la flota entera cabe por debajo del tope de
 * 40.000 del núcleo (lo comprueba la prueba). Si un día son más, sale
 * `recortada` y el modelo filtra por zona, turno o cuadrante, como le dice la
 * descripción.
 */
const MAX_COCHES_POR_TURNO = 90;

const dos = n => String(n).padStart(2, '0');
/** El horario de la casa (services/nucleo): no hay mañana ni tarde, solo día y noche. */
const HORARIO = {
  dia: `${dos(HORA_DIA)}:00–${dos(HORA_NOCHE)}:00`,
  noche: `${dos(HORA_NOCHE)}:00–${dos(HORA_DIA)}:00 del día siguiente`,
};

/** Hoy, pero el día OPERATIVO de Madrid: hasta las 05:00 sigue siendo ayer. */
const diaOperativo = (ahora = Date.now()) => hoyMadrid(new Date(ahora - HORA_DIA * 3600000));

/** Un 'AAAA-MM-DD' más n días, por el calendario (sin husos). */
function sumarDias(iso, n) {
  const [a, m, d] = String(iso).split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + n));
  return `${t.getUTCFullYear()}-${dos(t.getUTCMonth() + 1)}-${dos(t.getUTCDate())}`;
}

/** «L M» de [1, 2]. */
const letras = dias => (dias || []).map(Number).filter(d => d >= 1 && d <= 7).map(d => LETRAS_DIA[d - 1]).join(' ');

// ── turnos_de_persona ───────────────────────────────────────────────────────

/** Qué manda cuando una persona tiene plan en las dos sedes el mismo día. */
const PESO = { trabaja: 4, relevado: 3, ausente: 2, libra: 1, sin_plaza: 0 };

/**
 * Las fechas de la pregunta. Sin «desde», hoy (operativo); sin «hasta», una
 * semana después de «desde». Si solo llega un «hasta» anterior a hoy, la semana
 * que acaba ese día: es lo que se está preguntando.
 */
function fechasDe(args) {
  const hasta0 = args.hasta ? dia(args.hasta, 'hasta') : null;
  let desde = args.desde ? dia(args.desde, 'desde') : diaOperativo();
  if (!args.desde && hasta0 && hasta0 < desde) desde = sumarDias(hasta0, -DIAS_POR_OMISION);
  const hasta = hasta0 || sumarDias(desde, DIAS_POR_OMISION);
  return rango(desde, hasta, MAX_DIAS);
}

/** Un turno de Madrid, para la IA. */
const turnoDeMadrid = t => ({
  turno: t.turno, horario: HORARIO[t.turno] || null,
  matricula: t.matricula, plaza: t.plaza, cuadrante: t.cuadrante, zona: t.zona, sede: 'madrid',
});
/** Uno de Barcelona: allí el horario no es fijo (su reparto de horas va por otra regla). */
const turnoDeBarcelona = t => ({
  turno: t.turno, matricula: t.matricula, plaza: t.plaza, cuadrante: t.cuadrante, zona: t.zona, sede: 'barcelona',
  // Con el coche en taller o parado por otra cosa, sigue tocándole: necesita otro.
  ...(t.cocheParado ? { coche_parado: t.cocheParado } : {}),
});

/**
 * Un día, para la IA: solo lo que tiene algo que decir (un día que libra es
 * fecha, día de la semana y estado). `bcn`, el mismo día en Barcelona, si la
 * ficha tiene cuentas allí: manda el estado de más peso y los turnos se suman.
 */
function diaParaLaIA(m, bcn) {
  const estado = bcn && PESO[bcn.estado] > PESO[m.estado] ? bcn.estado : m.estado;
  const turnos = [...m.turnos.map(turnoDeMadrid), ...(bcn ? bcn.turnos.map(turnoDeBarcelona) : [])];
  const fila = { fecha: m.fecha, dia_semana: m.diaSemana, estado };
  if (turnos.length) fila.turnos = turnos;
  if (m.todoTurno) fila.todo_turno = true;
  if (m.ausencia) fila.ausencia = { situacion: m.ausencia.situacion, desde: m.ausencia.desde, hasta: m.ausencia.hasta };
  else if (bcn && bcn.motivo) fila.ausencia = { situacion: bcn.motivo };
  if (m.relevos.length) fila.relevado = m.relevos.map(r => ({ turno: r.turno, matricula: r.matricula, lo_lleva: r.entra }));
  if (m.evento) fila.evento = m.evento;
  return fila;
}

const turnosDePersona = {
  nombre: 'turnos_de_persona',
  titulo: 'Turnos de una persona',
  descripcion:
    'Los turnos PLANIFICADOS de un conductor entre dos fechas (como mucho 31 días; por omisión, de hoy a 7 días), día a día: ' +
    'si trabaja (turno de día, de 05:00 a 17:00, o de noche, de 17:00 a 05:00 del día siguiente; el coche, la plaza —Fijo, ' +
    'o de correturnos CT1/CT2—, el número de cuadrante y la zona; todo_turno si hace el día y la noche del mismo coche), ' +
    'si libra, si está ausente (con la situación que enseña el planificador: Vacaciones, Baja médica, Permiso retribuido…), ' +
    'si un relevo le apartó ese día o si no tiene plaza. Úsala para «¿qué días trabaja X esta semana?» o «¿con qué coche ' +
    'sale X el sábado?». Necesita el conductor_id de su ficha: búscalo antes. Cubre Madrid y Barcelona (la sede sale de la ' +
    'ficha; en Barcelona no hay horario fijo, y coche_parado dice que su coche ese día no puede salir). Es el PLAN del cuadrante, no lo que trabajó de verdad (eso son ' +
    'las horas o la bitácora) ni si ya ha salido hoy (Control En directo). Los días de un evento (modo eventos) el cuadrante ' +
    'es un apaño y las ausencias no quitan a nadie: se avisa. Las fechas, AAAA-MM-DD; el «hoy» por omisión es el día ' +
    'operativo (hasta las 05:00 sigue siendo ayer). No cambia nada.',
  ruta: ['GET', '/planificador-v2/api/tablero'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha del conductor (búscalo antes).' },
      desde: { type: 'string', format: 'date', description: 'Primer día, AAAA-MM-DD. Por omisión, hoy (día operativo).' },
      hasta: {
        type: 'string', format: 'date',
        description: 'Último día, AAAA-MM-DD. Por omisión, 7 días después de «desde». Como mucho 31 días en total.',
      },
    },
    required: ['conductor_id'],
    additionalProperties: false,
  },
  async ejecutar(args) {
    const { desde, hasta } = fechasDe(args);
    const m = await tablero.turnosDe({ conductorId: args.conductor_id, desde, hasta });
    if (!m) throw fallo(`No hay ninguna ficha de conductor con el id ${args.conductor_id}`);
    // Barcelona, si la ficha tiene cuentas allí: las de Barcelona (db/319) y las
    // de quien pasó de Madrid a Barcelona, que conservan su ficha de Madrid.
    const b = await barcelona.turnosDe({ conductorId: args.conductor_id, desde, hasta });
    const avisos = [];
    let bcnDe = new Map();
    if (b && b.faltaMigracion) {
      avisos.push(`No se ha podido leer el planificador de Barcelona: falta aplicar la migración ${b.faltaMigracion}.`);
    } else if (b) {
      bcnDe = new Map(b.dias.map(x => [x.fecha, x]));
    } else if (m.conductor.sede === 'barcelona') {
      avisos.push('Es una ficha de Barcelona sin ninguna cuenta de BOLT enlazada: su planificador no la conoce.');
    }
    if (m.eventos.length) {
      avisos.push('Hay días de evento (modo eventos): esos días el cuadrante es un apaño y una ausencia no quita a nadie.');
    }

    const dias = m.dias.map(x => diaParaLaIA(x, bcnDe.get(x.fecha)));
    const resumen = Object.fromEntries(Object.keys(PESO).map(e => [e, dias.filter(x => x.estado === e).length]));
    const r = {
      conductor: { id: m.conductor.id, nombre: m.conductor.nombre, sede: m.conductor.sede },
      desde, hasta, resumen, dias,
    };
    if (m.eventos.length) r.eventos = m.eventos.map(e => ({ nombre: e.nombre, desde: e.desde, hasta: e.hasta }));
    if (avisos.length) r.avisos = avisos;
    return r;
  },
};

// ── cuadrante_del_dia ───────────────────────────────────────────────────────

/** Los grupos de Barcelona. */
const GRUPOS_BARCELONA = {
  sale: 'Sale (lo lleva su fijo o el correturnos del cuadrante)',
  libra: 'Libra su fijo y el cuadrante no tiene correturnos de ese turno: no sale, es lo planificado',
  ausente: 'NO SALE · quien lo lleva está fuera (vacaciones, baja médica, permiso…) y nadie le cubre',
  sin_nadie: 'NO SALE · nadie lo lleva (plaza sin fijo o casilla de correturnos vacía)',
};

/**
 * Lo que se pide filtrar, comprobado contra lo que hay ese día (con todos los
 * coches, también los parados): una zona o un cuadrante que no existe no es
 * «ningún coche», es una pregunta mal hecha, y se le dice cuáles valen.
 */
function filtroDe(args, coches, sede) {
  const zona = args.zona ? normalizar(args.zona) : null;
  if (zona) {
    const hay = [...new Set(coches.map(c => c.zona).filter(Boolean))].sort((a, b) => a.localeCompare(b, 'es'));
    if (!hay.some(z => normalizar(z) === zona)) {
      throw fallo(`No hay ninguna zona «${args.zona}» en el cuadrante de ${sede === 'barcelona' ? 'Barcelona' : 'Madrid'}. ` +
        (hay.length ? `Las que hay: ${hay.join(', ')}.` : 'No hay zonas con coches ese día.'));
    }
  }
  const num = args.cuadrante == null ? null : Number(args.cuadrante);
  if (num != null && !coches.some(c => c.cuadrante === num)) {
    const hay = [...new Set(coches.map(c => c.cuadrante).filter(n => n != null))].sort((a, b) => a - b);
    throw fallo(`No hay ningún cuadrante con el número ${num}. ` +
      (hay.length ? `Los que tienen coches: ${hay.join(', ')}.` : 'No hay cuadrantes con coches ese día.'));
  }
  return c => (!zona || normalizar(c.zona) === zona) && (num == null || c.cuadrante === num);
}

/**
 * Un turno de la respuesta: el resumen de los coches operativos que entran en
 * el filtro de zona y cuadrante (para «¿cuántos salen en Getafe?») y la lista:
 * los operativos (o todos, con incluir_no_operativos), y solo los que no salen
 * si se pide.
 */
function turnoParaLaIA({ turno, etiqueta, horario, coches, grupos, args }) {
  const operativos = coches.filter(c => c.operativo);
  const resumen = Object.fromEntries(Object.keys(grupos).map(g => [g, operativos.filter(c => c.grupo === g).length]));
  const lista = (args.incluir_no_operativos ? coches : operativos).filter(c => !args.solo_no_salen || c.grupo !== 'sale');
  const { filas, total, recortada } = recortar(lista.map(c => c.fila), MAX_COCHES_POR_TURNO);
  const t = { turno, etiqueta };
  if (horario) t.horario = horario;
  Object.assign(t, { coches_operativos: operativos.length, salen: resumen.sale, resumen, coches: filas, total });
  if (recortada) t.recortada = true;
  return t;
}

/** Madrid: salidasPorCoche, con lista blanca de campos. */
async function cuadranteMadrid(d, args) {
  const [r, eventos] = await Promise.all([tablero.salidasPorCoche(d), tablero.eventosEntre(d, d)]);
  // Cada coche de cada turno, con lo que se compara y lo que sale.
  const porTurno = r.turnos.map(t => ({
    codigo: t.codigo, etiqueta: t.etiqueta,
    coches: t.coches.map(c => {
      const fila = { matricula: c.matricula, zona: c.zona || null, cuadrante: c.cuadranteNum == null ? null : c.cuadranteNum, grupo: c.grupo };
      if (c.conductorId) Object.assign(fila, { conductor: c.conductor, conductor_id: Number(c.conductorId), plaza: c.plaza });
      if (c.todoTurno) fila.todo_turno = true;
      // El motivo, SIN «para Fulano» de la plaza reservada: eso va como sí/no.
      const motivo = String(c.motivo || '').split(' · plaza reservada')[0].trim();
      if (motivo) fila.motivo = motivo;
      // El descanso del coche explica por qué no sale; en uno que sale es ruido
      // (y con la flota entera, caracteres que no caben).
      if (c.descansoLetras && c.grupo !== 'sale') fila.descanso = c.descansoLetras;
      if (c.reserva) fila.plaza_reservada = true;
      if (!c.operativo) fila.estado_coche = c.estadoCoche || null;
      return { operativo: !!c.operativo, grupo: c.grupo, zona: c.zona || '', cuadrante: fila.cuadrante, fila };
    }),
  }));
  const entra = filtroDe(args, porTurno.flatMap(t => t.coches), 'madrid');
  const grupos = Object.fromEntries((r.grupos || []).map(g => [g.codigo, g.etiqueta]));
  const resp = { sede: 'madrid', dia: d };
  if (eventos.length) {
    resp.evento = { nombre: eventos[0].nombre, desde: eventos[0].desde, hasta: eventos[0].hasta,
      aviso: 'Día de evento: las ausencias no quitan a nadie del cuadrante y las plazas de refuerzo (CT2) están abiertas.' };
  }
  resp.turnos = porTurno.filter(t => !args.turno || t.codigo === args.turno).map(t => turnoParaLaIA({
    turno: t.codigo, etiqueta: t.etiqueta, horario: HORARIO[t.codigo] || null, coches: t.coches.filter(entra), grupos, args,
  }));
  resp.grupos = grupos;
  return resp;
}

/**
 * Barcelona: su tablero de un día (sin el promedio de horas), puesto en la
 * misma forma que Madrid. Allí cada turno de cada coche es 'trabaja' (su fijo),
 * 'cubre-ct' (lo coge la casilla de correturnos del cuadrante), 'libra', 'hueco'
 * o 'parado' (el coche no puede salir: va con los no operativos).
 */
async function cuadranteBarcelona(d, args) {
  const t = await barcelona.cuadranteDelDia({ fecha: d });
  if (t.faltaMigracion) throw fallo(`El planificador de Barcelona no está listo: falta aplicar la migración ${t.faltaMigracion}.`);
  const cuadrante = new Map((t.cuadrantes || []).map(q => [String(q.id), q]));
  const fichaDe = t.fichaDe || {};
  // Quién coge cada plaza desde una casilla de CT ese día (matrícula|turno → persona).
  const ctEn = new Map();
  (t.cuadrantes || []).forEach(q => (q.casillas || []).forEach(c => {
    if (c.hoy && c.persona) ctEn.set(`${c.hoy.matricula}|${c.hoy.turno}`, c.persona);
  }));
  const porTurno = ['dia', 'noche'].map(turno => ({
    codigo: turno, etiqueta: turno === 'dia' ? 'Día' : 'Noche',
    coches: (t.coches || []).map(c => {
      const q = c.cuadranteId ? cuadrante.get(String(c.cuadranteId)) : null;
      const fijo = turno === 'dia' ? c.plazas.fijoDia : c.plazas.fijoNoche;
      const descanso = letras((c.descansoTurno || {})[turno]);
      const estado = (c.turnos || {})[turno];
      let grupo, persona = null, plaza = '', motivo = '';
      if (estado === 'trabaja') { grupo = 'sale'; persona = fijo; plaza = 'Fijo'; }
      else if (estado === 'cubre-ct') { grupo = 'sale'; persona = ctEn.get(`${c.matricula}|${turno}`) || null; plaza = 'CT'; }
      else if (estado === 'libra') {
        grupo = 'libra';
        motivo = `Libra el fijo${descanso ? ` (${descanso})` : ''} y el cuadrante no tiene correturnos de ese turno`;
      } else if (estado === 'parado') {
        grupo = 'sin_nadie';
        persona = fijo; plaza = fijo ? 'Fijo' : '';
        motivo = `El coche no puede salir: ${c.parado ? c.parado.etiqueta : 'parado'}`;
      } else {
        // Un hueco: o quien le toca está fuera (el fijo, o el CT el día que libra
        // el fijo), o no hay nadie puesto.
        const ct = ctEn.get(`${c.matricula}|${turno}`) || null;
        const leToca = fijo && !fijo.libraHoy ? fijo : ct;
        const a = leToca && leToca.ausencia;
        if (a) {
          grupo = 'ausente'; persona = leToca; plaza = leToca === fijo ? 'Fijo' : 'CT';
          motivo = `${a.etiqueta}${a.hasta ? ` hasta el ${a.hasta.split('-').reverse().join('/')}` : ''}`;
        } else {
          grupo = 'sin_nadie';
          motivo = fijo ? 'Libra el fijo y la casilla de correturnos del cuadrante está vacía' : 'Plaza sin fijo';
        }
      }
      const fila = { matricula: c.matricula, zona: q ? q.zona || null : null, cuadrante: q ? q.numero : null, grupo };
      if (persona) {
        fila.conductor = persona.nombre;
        if (fichaDe[persona.uuid]) fila.conductor_id = Number(fichaDe[persona.uuid]);
        fila.plaza = plaza;
      } else if (plaza) {
        fila.plaza = plaza;
      }
      if (motivo) fila.motivo = motivo;
      if (descanso && grupo !== 'sale') fila.descanso = descanso;
      if (c.parado) fila.estado_coche = c.parado.etiqueta;
      else if (!c.activo) fila.estado_coche = c.estadoBolt || 'no está activo';
      return { operativo: !!c.activo && !c.parado, grupo, zona: fila.zona || '', cuadrante: fila.cuadrante, fila };
    }),
  }));
  const entra = filtroDe(args, porTurno.flatMap(x => x.coches), 'barcelona');
  return {
    sede: 'barcelona', dia: d,
    turnos: porTurno.filter(x => !args.turno || x.codigo === args.turno).map(x => turnoParaLaIA({
      turno: x.codigo, etiqueta: x.etiqueta, horario: null, coches: x.coches.filter(entra), grupos: GRUPOS_BARCELONA, args,
    })),
    grupos: GRUPOS_BARCELONA,
    aviso: 'En Barcelona el horario de cada turno no es fijo.',
  };
}

const cuadranteDelDia = {
  nombre: 'cuadrante_del_dia',
  titulo: 'Cuadrante de un día',
  descripcion:
    'El cuadrante PLANIFICADO de UN día, coche a coche y por turno (día, de 05:00 a 17:00; noche, de 17:00 a 05:00 del día ' +
    'siguiente): quién lo lleva (nombre, conductor_id y plaza: Fijo, CT1 o CT2; todo_turno si hace el día y la noche del ' +
    'mismo coche) o por qué no sale, por grupos: sale; libra (coche sin correturnos el día que libra su fijo: es lo ' +
    'planificado, no un hueco); planificado pero de baja médica, de permiso, de vacaciones, de paternidad o maternidad, o ' +
    'ausente por otra cosa (con la fecha de vuelta si se sabe); o sin nadie (plaza sin asignar, o el coche descansa y no ' +
    'tiene correturnos). Con el resumen de cuántos salen de los operativos. Filtra por zona (Alcobendas, Getafe…), turno, ' +
    'número de cuadrante o solo los coches que no salen; por omisión, solo los coches operativos (los de taller, siniestro ' +
    'o baja, con incluir_no_operativos). Úsala para «¿quién sale mañana en Getafe?» o «¿qué coches se quedan parados esta ' +
    'noche y por qué?». Sede madrid por omisión; barcelona va a su propio planificador (allí no hay horario ' +
    'fijo). Es el PLAN, no si ya han salido de verdad (eso es Control En directo); para los turnos de una sola persona, ' +
    'turnos_de_persona. El «hoy» por omisión es el día operativo (hasta las 05:00 sigue siendo ayer). Sin filtros es la ' +
    'flota entera: si sale «recortada», filtra. No cambia nada.',
  ruta: ['GET', '/planificador-v2/api/tablero'],
  coste: 'alto',
  entrada: {
    type: 'object',
    properties: {
      dia: { type: 'string', format: 'date', description: 'El día, AAAA-MM-DD. Por omisión, hoy (día operativo).' },
      sede: { type: 'string', enum: ['madrid', 'barcelona'], default: 'madrid', description: 'Por omisión, madrid.' },
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'Solo ese turno. No hay mañana ni tarde.' },
      zona: { type: 'string', minLength: 1, maxLength: 60, description: 'Solo esa base (sin distinguir mayúsculas ni tildes).' },
      cuadrante: { type: 'integer', minimum: 1, maximum: 999, description: 'Solo ese número de cuadrante (el de la pantalla).' },
      solo_no_salen: { type: 'boolean', default: false, description: 'Solo los coches que no salen (libran, ausentes o sin nadie).' },
      incluir_no_operativos: { type: 'boolean', default: false, description: 'Incluye los coches en taller, siniestro o de baja.' },
    },
    additionalProperties: false,
  },
  async ejecutar(args) {
    const sede = args.sede || 'madrid';
    // Barcelona va por día natural (su turno de día es el día entero); Madrid, operativo.
    const d = args.dia ? dia(args.dia, 'dia') : (sede === 'barcelona' ? hoyMadrid() : diaOperativo());
    // Lo que el plan dice de muy lejos no es un plan: es lo de hoy repetido.
    if (Math.abs(diasEntre(hoyMadrid(), d)) > 366) throw fallo('Pregunta por un día como mucho un año atrás o un año adelante.');
    const r = sede === 'barcelona' ? await cuadranteBarcelona(d, args) : await cuadranteMadrid(d, args);
    const filtros = {};
    ['turno', 'zona', 'cuadrante'].forEach(k => { if (args[k] != null) filtros[k] = args[k]; });
    if (args.solo_no_salen) filtros.solo_no_salen = true;
    if (args.incluir_no_operativos) filtros.incluir_no_operativos = true;
    return { ...r, filtros };
  },
};

module.exports = [turnosDePersona, cuadranteDelDia];

// Para las pruebas.
module.exports._diaOperativo = diaOperativo;
module.exports._MAX_COCHES_POR_TURNO = MAX_COCHES_POR_TURNO;
