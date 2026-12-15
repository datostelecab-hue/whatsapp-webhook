// ============================================================
// LA IA · EL CUADRANTE — preparar los cambios de cada día (etapa 2)
// ============================================================
// Lo que Tráfico (gestores y jefe de tráfico) hace en el planificador un día
// normal, para pedírselo a la IA: poner a alguien en un coche (o moverlo de uno
// a otro), quitarlo, cubrir a quien está de vacaciones o de baja sin quitarle la
// plaza, cambiar el descanso de un coche, la libranza excepcional (trabaja un
// día que libra y libra otro), pasar la tripulación a otro coche cuando uno entra
// en el taller, reservar una plaza para quien está terminando su alta y
// deshacer un relevo. Más una lectura que hace falta para pedir bien esos
// cambios: las seis plazas de un coche, con quién las lleva.
//
// CÓMO ESCRIBE (db/328, ver propuestas.service): NADA se hace de un golpe.
// `preparar` corre en solo lectura, lo comprueba TODO con las MISMAS reglas que
// la pantalla —las del repositorio del planificador, separadas en funciones que
// solo leen (planificador.repo, bloque «Para preparar un cambio sin hacerlo»)— y
// devuelve un resumen de una frase con lo que va a pasar de verdad: desde
// cuándo entra (nunca antes de su alta), hasta cuándo (cortado a la víspera de
// quien ya tiene la plaza escrita, o al último día del evento), quién deja la
// plaza, qué plazas suelta si se le mueve, a quién se aparta y por qué. La
// persona lo confirma y entonces `ejecutar` llama a la MISMA función de servicio
// que la pantalla (tablero.service.guardar, cubrirAusencia, fijarDescanso…),
// que vuelve a comprobarlo todo dentro de su transacción. Lo que queda escrito
// va al libro de auditoría (db/278 vigila asignacion, plan_relevo,
// vehiculo_descanso, libranza_excepcional…) firmado con la persona y el origen
// «ia · <herramienta>».
//
// LO QUE SE APRUEBA ES LO QUE SE HACE. Entre preparar y confirmar pueden pasar
// hasta 15 minutos y otra persona puede tocar el mismo coche. Las que nombran a
// alguien en el resumen («Fulano deja la plaza», «la gente del 1234ABC pasa al
// …») miran otra vez, antes de escribir, que el coche sigue como estaba al
// prepararlo; si no, no hacen nada y piden prepararlo otra vez.
//
// EL PERMISO ES EL DE LA PANTALLA: las rutas de escribir del planificador dan la
// llave '/planificador/editar' (permisos.claveDeRuta con POST), la misma que
// cierra `controlAcceso` sobre cualquier petición que no sea un GET. La lectura
// (plazas_del_coche) pide '/planificador', la de mirar.
//
// BARCELONA tiene su propio planificador (tablas sede_*, personas que son
// cuentas de BOLT): al final del fichero, poner o quitar al fijo de una plaza
// y cambiar su libranza, con sus reglas (barcelona.service).
//
// LO QUE NO SALE hacia la IA: teléfonos, DNI, ids internos (plaza, asignación,
// vehículo, evento, reserva), el texto libre de una ausencia, de un relevo o de
// una reserva (puede llevar salud), para quién es una reserva en la lectura.
// La SITUACIÓN de una ausencia (Vacaciones, Baja médica…) sí: la pinta el
// planificador y hace falta para cubrirla.
//
// LAS FECHAS: AAAA-MM-DD en la entrada; dd/mm/aaaa en el resumen (es para la
// persona). Sin «desde», hoy en Madrid (el servidor va en UTC: se pasa
// siempre). Como mucho un mes hacia atrás —reescribir lo ya pasado cambia lo
// que Control y la bitácora dieron por bueno— y un año hacia delante.
'use strict';

const tablero = require('../../Planificacion/tablero.service');
const barcelona = require('../../Barcelona/barcelona.service');
const { LETRAS_DIA, DIAS_LARGOS } = require('../../../services/nucleo');
const { fallo, dia, diasEntre, hoyMadrid } = require('./apoyo');

// ── Lo común ────────────────────────────────────────────────────────────────

/** La ruta de la pantalla que escribe en el cuadrante: su llave es '/planificador/editar'. */
const GUARDAR = ['POST', '/planificador-v2/api/guardar'];

/** El resumen es UNA frase para la persona (propuestas.service lo corta en 300). */
const MAX_RESUMEN = 300;

/** Hacia atrás, como mucho un mes; hacia delante, un año. */
const DIAS_ATRAS = 31;
const DIAS_ADELANTE = 366;

/**
 * Las seis plazas de cada coche (cat_slot, db/04). Las de CT2 son las de
 * refuerzo: la pantalla solo las enseña con un evento abierto (modo eventos).
 */
const PUESTOS = {
  fijo_dia: { slot: 0, etiqueta: 'Fijo de día' },
  fijo_noche: { slot: 1, etiqueta: 'Fijo de noche' },
  ct1_dia: { slot: 2, etiqueta: 'CT1 de día' },
  ct1_noche: { slot: 3, etiqueta: 'CT1 de noche' },
  ct2_dia: { slot: 4, etiqueta: 'CT2 de día (refuerzo)' },
  ct2_noche: { slot: 5, etiqueta: 'CT2 de noche (refuerzo)' },
};
const PUESTO_DE_SLOT = Object.fromEntries(Object.entries(PUESTOS).map(([k, v]) => [v.slot, k]));
const etiquetaSlot = slot => (PUESTOS[PUESTO_DE_SLOT[slot]] || {}).etiqueta || `plaza ${slot}`;
const SLOTS_REFUERZO = [4, 5];

const ESQUEMA_PUESTO = {
  type: 'string', enum: Object.keys(PUESTOS),
  description: 'La plaza del coche: fijo_dia, fijo_noche, ct1_dia, ct1_noche (correturnos), ct2_dia, ct2_noche (refuerzo: solo con un evento abierto).',
};
const ESQUEMA_MATRICULA = { type: 'string', minLength: 4, maxLength: 12, description: 'La matrícula del coche (con o sin espacios).' };
const ESQUEMA_DIAS = {
  type: 'array', items: { type: 'string', enum: LETRAS_DIA }, uniqueItems: true, maxItems: 7,
  description: 'Días de la semana con su letra: L M X J V S D.',
};

/** 'AAAA-MM-DD' → 'dd/mm/aaaa'. */
const dd = iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');

/** Un 'AAAA-MM-DD' más n días, por el calendario (sin husos). */
function sumarDias(iso, n) {
  const [a, m, d] = String(iso).split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + n));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}

/** 1 = lunes … 7 = domingo, sin la zona horaria del servidor. */
const isodow = iso => {
  const [a, m, d] = String(iso).split('-').map(Number);
  return ((new Date(Date.UTC(a, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};
/** «el sábado 20/12/2026». */
const elDia = iso => `el ${DIAS_LARGOS[isodow(iso) - 1].toLowerCase()} ${dd(iso)}`;

/** [1, 2] → 'L M'. */
const letras = nums => (nums || []).map(Number).filter(n => n >= 1 && n <= 7).sort((a, b) => a - b).map(n => LETRAS_DIA[n - 1]).join(' ');
/** ['L', 'M'] → [1, 2]. */
const numeros = ls => [...new Set((ls || []).map(l => LETRAS_DIA.indexOf(l) + 1).filter(n => n > 0))].sort((a, b) => a - b);

/** «A», «A y B», «A, B y C». */
function yLista(xs) {
  const l = (xs || []).filter(Boolean);
  return l.length <= 1 ? (l[0] || '') : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`;
}

/** El nombre en el resumen: sin apellidos de más (los dos primeros nombres). */
const corto = nombre => String(nombre || '').trim().split(/\s+/).slice(0, 3).join(' ').slice(0, 40);
/** «Juan Pérez (ficha 57)». */
const conFicha = p => `${corto(p.nombre)} (ficha ${p.id})`;

/**
 * La frase del resumen: lo principal siempre; lo de más, mientras quepa. Lo que
 * no cabe va en el detalle (la IA lo enseña) y la frase lo dice.
 */
function frase(base, extras = []) {
  let s = String(base);
  const fuera = [];
  for (const x of extras.filter(Boolean)) {
    if ((s + x + '.').length <= MAX_RESUMEN) s += x; else fuera.push(x);
  }
  if (fuera.length && (s + ' (más en el detalle).').length <= MAX_RESUMEN) s += ' (más en el detalle)';
  return `${s}.`.slice(0, MAX_RESUMEN);
}

/**
 * Los errores de las reglas del planificador son frases para la pantalla
 * (`new Error('Esa plaza ya no existe')`, sin código): esas le llegan a la IA
 * tal cual. Los de la base (llevan `code`) y los de programación, no: pueden
 * llevar SQL o datos, y el núcleo los esconde.
 */
function delModulo(e) {
  if (!e || e.paraLaIA) return e;
  if (e.constructor === Error && !e.code && e.message && !/\b(SELECT|INSERT|UPDATE|DELETE|Solo lectura)\b/.test(e.message)) {
    return fallo(e.message);
  }
  return e;
}
const legible = async fn => { try { return await fn(); } catch (e) { throw delModulo(e); } };

/** Quién firma lo que se escribe: la persona que confirmó (así lo pide cada función del servicio). */
const firma = quien => ({ usuarioId: quien.usuarioId });

/** El «desde» de un cambio: hoy en Madrid por omisión; dentro de la ventana de la casa. */
function fechaDelCambio(valor, campo = 'desde') {
  const hoy = hoyMadrid();
  const d = valor ? dia(valor, campo) : hoy;
  const n = diasEntre(hoy, d);
  if (n < -DIAS_ATRAS) throw fallo(`«${campo}» es de hace más de un mes (${dd(d)}): lo ya pasado no se reescribe desde la IA. Hazlo en el planificador si de verdad hay que corregirlo.`);
  if (n > DIAS_ADELANTE) throw fallo(`«${campo}» es de dentro de más de un año (${dd(d)}): planifica más cerca.`);
  return d;
}

/**
 * La persona a la que se va a planificar: la MISMA gente que el planificador
 * ofrece para colocar (ficha de Madrid con el contrato abierto, aunque su alta
 * sea futura), y que no se haya ido ya ese día (baja programada).
 */
async function planificable(conductorId, desde) {
  const p = await tablero.personaParaPlanificar(conductorId);
  if (!p || p.esPrueba || p.esCentinela) throw fallo(`No hay ninguna ficha de conductor con el id ${conductorId}`);
  if (p.sede === 'barcelona') {
    throw fallo(`${conFicha(p)} es una ficha de Barcelona: el cuadrante de Madrid no la planifica (Barcelona tiene su propio planificador).`);
  }
  if (!p.alta) {
    throw fallo(`${conFicha(p)} no tiene un contrato abierto: no se le puede planificar. Si está terminando su alta, resérvale la plaza (reservar_plaza).`);
  }
  if (p.baja && p.baja < desde) throw fallo(`${conFicha(p)} tiene la baja el ${dd(p.baja)}: no se le puede planificar desde el ${dd(desde)}.`);
  return p;
}

/** Una ficha que existe (para nombrar a un titular, al apartado…). */
async function ficha(conductorId) {
  const p = await tablero.personaParaPlanificar(conductorId);
  if (!p || p.esPrueba || p.esCentinela) throw fallo(`No hay ninguna ficha de conductor con el id ${conductorId}`);
  return p;
}

/** Un coche de Madrid por su matrícula, con sus plazas ese día. */
async function cocheDeMadrid(matricula, d) {
  const c = await tablero.cocheConPlazas({ matricula, dia: d });
  if (!c) throw fallo(`No hay ningún coche con la matrícula ${String(matricula).toUpperCase()}.`);
  if (c.sede === 'barcelona') throw fallo(`El ${c.matricula} es de Barcelona: el cuadrante de Madrid no lo lleva.`);
  return c;
}

/** La plaza del coche para ese puesto. */
function plazaDe(coche, puesto) {
  const p = coche.plazas.find(x => x.slot === PUESTOS[puesto].slot);
  if (!p) throw fallo(`El ${coche.matricula} no tiene la plaza ${PUESTOS[puesto].etiqueta}.`);
  return p;
}

/** «el 1234ABC (cuadrante 12)». */
const elCoche = c => `el ${c.matricula}${c.cuadrante ? ` (cuadrante ${c.cuadrante})` : ''}`;

/**
 * El evento (modo eventos) que cubre ese día, o null. Esos días la pantalla
 * pregunta si un cambio es solo del evento o permanente; aquí también.
 */
async function eventoDe(d) {
  const e = await tablero.eventoEstado(d);
  const v = e && e.vigente;
  return v && v.desde <= d && d <= v.hasta ? { id: String(v.id), nombre: v.nombre, desde: v.desde, hasta: v.hasta } : null;
}

/** La pregunta de la pantalla con un evento abierto: ¿solo esos días o para siempre? */
function alcanceDelEvento(ev, soloEvento, d, que) {
  if (!ev) {
    if (soloEvento) throw fallo(`No hay ningún evento abierto el ${dd(d)}: el cambio sería permanente. Quita «solo_evento».`);
    return null;
  }
  if (soloEvento === undefined) {
    throw fallo(`El ${dd(d)} cae en el evento «${ev.nombre}» (del ${dd(ev.desde)} al ${dd(ev.hasta)}). Pregunta a la persona si ${que} ` +
      'es solo durante el evento (solo_evento: true: al acabar, el cuadrante vuelve solo a como estaba) o permanente (solo_evento: false).');
  }
  return soloEvento ? ev : null;
}

/** Lo que vale de una plaza para la IA: quién la lleva ese día y quién llega después. */
function ocupacion(p) {
  const r = {};
  if (p.ocupante) {
    r.lleva = { conductor_id: Number(p.ocupante.conductorId), nombre: p.ocupante.nombre, desde: p.ocupante.desde, hasta: p.ocupante.hasta };
    if (p.rol === 'CT') r.lleva.dias = letras(p.ocupante.dias);
  }
  if (p.futuro) r.llega = { conductor_id: Number(p.futuro.conductorId), nombre: p.futuro.nombre, desde: p.futuro.desde };
  return r;
}

/**
 * Lo que se aprueba es lo que se hace: antes de escribir, la plaza sigue como
 * estaba al prepararlo (la misma persona, o vacía). Si no, no se hace nada.
 */
async function exigirMismaPlaza({ matricula, slot, dia: d, conductorId }) {
  const c = await tablero.cocheConPlazas({ matricula, dia: d });
  const p = c && c.plazas.find(x => x.slot === slot);
  const ahora = p && p.ocupante ? String(p.ocupante.conductorId) : null;
  if (!c || !p || ahora !== (conductorId == null ? null : String(conductorId))) {
    throw fallo(`El cuadrante del ${matricula} ha cambiado desde que se preparó este cambio: no se ha hecho nada. Vuelve a prepararlo.`);
  }
}

// ── plazas_del_coche (lectura) ──────────────────────────────────────────────

const plazasDelCoche = {
  nombre: 'plazas_del_coche',
  titulo: 'Plazas de un coche',
  descripcion:
    'Las plazas de UN coche de Madrid un día (por omisión, hoy): fijo de día, fijo de noche, correturnos CT1 de día y de noche ' +
    '(y las de refuerzo CT2, solo con un evento abierto o si alguien las lleva), quién lleva cada una ese día (con sus días si es ' +
    'correturnos y hasta cuándo), quién la tiene escrita para más adelante y si está reservada. Y del coche: estado, si está ' +
    'operativo, número de cuadrante, zona, descanso (el del coche o el de cada fijo si va sin correturnos). Úsala ANTES de ' +
    'preparar un cambio del cuadrante (planificar_conductor, quitar_de_plaza, cubrir_ausencia, cambiar_coche, reservar_plaza…) ' +
    'para saber qué plaza es y quién está. Es el plan, no si ha salido hoy. No cambia nada.',
  ruta: ['GET', '/planificador-v2/api/tablero'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      dia: { type: 'string', format: 'date', description: 'El día, AAAA-MM-DD. Por omisión, hoy.' },
    },
    required: ['matricula'],
    additionalProperties: false,
  },
  async ejecutar(args) {
    const d = args.dia ? dia(args.dia, 'dia') : hoyMadrid();
    if (Math.abs(diasEntre(hoyMadrid(), d)) > DIAS_ADELANTE) throw fallo('Pregunta por un día como mucho un año atrás o un año adelante.');
    const c = await cocheDeMadrid(args.matricula, d);
    const ev = await eventoDe(d);
    const plazas = c.plazas
      // Las de refuerzo, solo con evento o si alguien las lleva; las de CT de un
      // coche sin correturnos, solo si se quedó alguien (es un aviso).
      .filter(p => (!SLOTS_REFUERZO.includes(p.slot) || ev || p.ocupante || p.futuro) && (p.rol !== 'CT' || !c.sinCt || p.ocupante))
      .map(p => ({ puesto: PUESTO_DE_SLOT[p.slot], etiqueta: etiquetaSlot(p.slot), ...ocupacion(p), reservada: !!p.reserva }));
    const r = {
      matricula: c.matricula, dia: d, estado: c.estado, operativo: c.operativo,
      cuadrante: c.cuadrante, zona: c.zona, sin_correturnos: c.sinCt,
      descanso: c.sinCt
        ? { fijo_dia: letras(c.descanso.dia) || null, fijo_noche: letras(c.descanso.noche) || null }
        : { coche: letras(c.descanso.comun) || null },
      plazas,
    };
    if (ev) r.evento = { nombre: ev.nombre, desde: ev.desde, hasta: ev.hasta };
    return r;
  },
};

// ── planificar_conductor ────────────────────────────────────────────────────

const CODIGOS_APARTAR = tablero.MOTIVOS_RELEVO.map(m => m.codigo);

const planificarConductor = {
  nombre: 'planificar_conductor',
  titulo: 'Poner a un conductor en una plaza',
  descripcion:
    'Prepara poner a un conductor en una plaza de un coche de Madrid (matrícula + puesto) desde un día: lo que hace Tráfico al ' +
    'colocar a alguien en el planificador. Si la plaza la lleva otro, ese la deja desde ese día (la sustitución de siempre). ' +
    'Con mover: true, además suelta desde ese día las plazas que tenía en otros coches (moverlo de un coche a otro en una sola ' +
    'vez). Un fijo trabaja todos los días menos el descanso del coche; un correturnos (ct1_*, ct2_*), los días que se digan ' +
    '(por omisión, los que libra el fijo de ese coche). Comprueba lo mismo que la pantalla: nadie lleva dos coches el mismo ' +
    'día (no se puede forzar: hay que moverlo o cambiarle los días), nadie entra antes de su alta, la plaza escrita para más ' +
    'adelante corta el «hasta», y si el coche ya lo lleva otro desde otra plaza esos días, solo se puede A LA FUERZA ' +
    'apartándolo con un motivo (apartar_codigo y apartar_motivo, que hay que preguntar a la persona). Con un evento abierto ' +
    'hay que decir si es solo durante el evento (solo_evento). Necesita el conductor_id (búscalo antes) y conviene mirar antes ' +
    'plazas_del_coche. Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: GUARDAR,
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha de quien se pone.' },
      matricula: ESQUEMA_MATRICULA,
      puesto: ESQUEMA_PUESTO,
      desde: { type: 'string', format: 'date', description: 'Desde qué día, AAAA-MM-DD. Por omisión, hoy. Si su alta es posterior, desde su alta.' },
      hasta: { type: 'string', format: 'date', description: 'Último día, AAAA-MM-DD. Sin él, indefinido (o hasta la víspera de quien ya tenga la plaza escrita).' },
      dias: { ...ESQUEMA_DIAS, minItems: 1, description: 'Solo para un correturnos: los días que trabaja en este coche (L M X J V S D). Por omisión, los que libra el fijo.' },
      mover: { type: 'boolean', description: 'true: suelta desde ese día las plazas que tenía en otros coches (moverlo). Por omisión, no.' },
      apartar_codigo: { type: 'string', enum: CODIGOS_APARTAR, description: 'Si el coche ya lo lleva otro esos días: por qué se le aparta (no_sale, otras_funciones, descansa, no_localizado, baja_o_permiso, refuerzo, otro).' },
      apartar_motivo: { type: 'string', minLength: 3, maxLength: 300, description: 'Si el coche ya lo lleva otro esos días: el porqué con palabras de la persona. Obligatorio para planificar a la fuerza.' },
      solo_evento: { type: 'boolean', description: 'Con un evento abierto ese día: true = solo durante el evento (vuelve solo a como estaba); false = permanente.' },
    },
    required: ['conductor_id', 'matricula', 'puesto'],
    additionalProperties: false,
  },
  async preparar(args) {
    const desde = fechaDelCambio(args.desde);
    let hasta = args.hasta ? dia(args.hasta, 'hasta') : null;
    if (hasta && hasta < desde) throw fallo('«hasta» no puede ser anterior a «desde».');
    const persona = await planificable(args.conductor_id, desde);
    const coche = await cocheDeMadrid(args.matricula, desde);
    const plaza = plazaDe(coche, args.puesto);
    const esCT = plaza.rol === 'CT';
    if (!esCT && args.dias) throw fallo('Un fijo no elige días: trabaja todos menos el descanso del coche. Quita «dias» (o cambia el descanso con fijar_descanso).');

    const evAbierto = await eventoDe(desde);
    if (SLOTS_REFUERZO.includes(plaza.slot) && !evAbierto) {
      throw fallo(`Las plazas de refuerzo (CT2) solo se abren con un evento (modo eventos), y el ${dd(desde)} no hay ninguno. Usa fijo_* o ct1_*.`);
    }
    const ev = alcanceDelEvento(evAbierto, args.solo_evento, desde, 'ponerle ahí');
    // Como la pantalla: un apaño del evento acaba con el evento.
    if (ev) hasta = ev.hasta;

    // Los días de un correturnos: los pedidos; si ya lleva ESA plaza, los suyos;
    // si no, ninguno y el servidor pone los que libra el fijo (v_plaza_ct_sugerida).
    const mismo = plaza.ocupante && String(plaza.ocupante.conductorId) === String(persona.id);
    const dias = !esCT ? [] : (args.dias ? numeros(args.dias) : (mismo ? plaza.ocupante.dias : []));

    // Lo que suelta si se le mueve: sus otras plazas de ese día.
    const suyas = (await tablero.plazasDe(persona.id, desde)).filter(x => x.plazaId !== plaza.plazaId);
    const suelta = args.mover ? suyas : [];

    const plan = await legible(() => tablero.comprobar({
      plazaId: plaza.plazaId, conductorId: persona.id, dias, desde, hasta, soltar: suelta.map(x => x.asignacionId),
    }));
    if (esCT && !plan.dias.length) {
      throw fallo(`Un correturnos sin días no cubre nada, y el fijo del ${coche.matricula} no libra ningún día: di qué días (dias: ["L", "M"…]).`);
    }
    if (plan.bloqueado) {
      const f = plan.filas.find(x => x.choca.length);
      const otro = f.choca[0];
      throw fallo(`${conFicha(persona)} ya lleva el ${otro.matricula} (${String(otro.turno).toLowerCase()}) ${elDia(f.dia)}, y nadie lleva dos coches el mismo día. ` +
        (args.mover ? 'Esa plaza no la suelta desde el día pedido (empieza más adelante): quítasela antes o cámbiale los días.'
          : 'Si lo que quieres es MOVERLO a este coche, pide mover: true (suelta sus otras plazas desde ese día), o cámbiale los días.'));
    }
    let forzar = null;
    const apartados = [];
    if (plan.forzable) {
      plan.filas.filter(x => x.ocupado.length).forEach(f => f.ocupado.forEach(o => apartados.push({ fecha: f.dia, conductor_id: Number(o.conductorId), nombre: o.conductor })));
      if (!args.apartar_motivo) {
        const quienes = [...new Set(apartados.map(a => corto(a.nombre)))];
        throw fallo(`El ${coche.matricula} (${String(plan.turno).toLowerCase()}) ya lo lleva ${yLista(quienes)} ${apartados.length} día(s) de los que trabajaría ` +
          `${corto(persona.nombre)} (el primero, ${elDia(apartados[0].fecha)}). Se puede planificar igual A LA FUERZA apartándolo esos días ` +
          '(no pierde su plaza; Control sabrá a quién llamar): pregunta a la persona por qué y vuelve a prepararlo con apartar_codigo ' +
          `(${CODIGOS_APARTAR.join(', ')}) y apartar_motivo.`);
      }
      forzar = { forzar: true, motivoCodigo: args.apartar_codigo || 'otro', motivo: args.apartar_motivo };
    } else if (args.apartar_motivo || args.apartar_codigo) {
      throw fallo('Nadie lleva ese coche esos días desde otra plaza: no hay a quién apartar. Quita apartar_codigo y apartar_motivo.');
    }

    const col = await legible(() => tablero.comprobarColocar({
      plazaId: plaza.plazaId, conductorId: persona.id, desde, hasta, evento: ev ? { id: ev.id, hasta: ev.hasta } : null,
    }, { dia: desde }));

    // Ya la lleva así: no hay nada que preparar (sería una propuesta que no cambia nada).
    const suActual = col.actual && String(col.actual.conductorId) === String(persona.id) ? col.actual : null;
    if (suActual && !suelta.length && !forzar && !ev && (col.hastaFinal || null) === (suActual.hasta || null)
        && (!esCT || letras(plan.dias) === letras(plaza.ocupante ? plaza.ocupante.dias : []))) {
      throw fallo(`${conFicha(persona)} ya lleva la plaza ${etiquetaSlot(plaza.slot)} del ${coche.matricula} así el ${dd(col.entra)}: no hay nada que cambiar.`);
    }

    // Quién deja la plaza (la tiene el día que entra él).
    let deja = null;
    if (col.actual && String(col.actual.conductorId) !== String(persona.id)) {
      const otro = await ficha(col.actual.conductorId);
      const borrada = col.actual.desde >= col.entra;
      deja = { conductor_id: otro.id, nombre: otro.nombre, ultimo_dia: borrada ? null : sumarDias(col.entra, -1), no_habia_empezado: borrada };
      // Un apaño del evento le repone al día siguiente (salvo que fuera ya otro apaño del mismo evento).
      if (ev && col.hastaFinal) {
        const vuelve = sumarDias(col.hastaFinal, 1);
        const suya = plaza.ocupante && String(plaza.ocupante.conductorId) === String(otro.id) ? plaza.ocupante : null;
        if (!(suya && suya.eventoId === ev.id) && (!col.actual.hasta || col.actual.hasta >= vuelve)) deja.recupera_el = vuelve;
      }
    }
    const llegaDespues = col.futuro && plaza.futuro && plaza.futuro.desde === col.futuro ? plaza.futuro : null;

    const puesto = etiquetaSlot(plaza.slot);
    const avisos = [];
    if (col.entra > desde) avisos.push(`Entra el ${dd(col.entra)}, el día de su alta: antes no se le puede poner.`);
    if (col.futuro && col.hastaFinal === sumarDias(col.futuro, -1)) avisos.push(`La plaza ya es de ${llegaDespues ? corto(llegaDespues.nombre) : 'otra persona'} desde el ${dd(col.futuro)}: lleva el coche hasta la víspera.`);
    if (!coche.operativo) avisos.push(`El ${coche.matricula} está «${coche.estado}»: no rueda mientras siga así.`);
    if (plaza.reserva && String(plaza.reserva.conductorId || '') !== String(persona.id)) {
      avisos.push(`La plaza está reservada${plaza.reserva.llega ? ` para alguien que llega el ${dd(plaza.reserva.llega)}` : ''}: cuando llegue, este planificado acaba la víspera.`);
    }
    if (desde < hoyMadrid()) avisos.push(`Es desde una fecha pasada (${dd(desde)}): cambia lo que Control ya comparó.`);
    if (persona.baja) avisos.push(`Tiene la baja programada el ${dd(persona.baja)}: su plaza se queda libre desde el día siguiente.`);
    if (args.mover && !suyas.length) avisos.push('No tenía otra plaza ese día: no suelta nada.');
    if (!args.mover && suyas.length) avisos.push(`Sigue teniendo ${yLista(suyas.map(x => `el ${x.matricula} (${etiquetaSlot(slotDe(x))})`))}: no se le quita (no choca esos días).`);

    const diasTxt = esCT ? ` (días ${plan.letras})` : '';
    const hastaTxt = col.hastaFinal ? ` hasta el ${dd(col.hastaFinal)}` : '';
    const base = mismo
      ? `Ajustar la plaza de ${conFicha(persona)} de ${puesto} en ${elCoche(coche)} desde el ${dd(col.entra)}: ${col.hastaFinal ? `hasta el ${dd(col.hastaFinal)}` : 'sin fecha de fin'}${diasTxt}`
      : `Poner a ${conFicha(persona)} de ${puesto} en ${elCoche(coche)} desde el ${dd(col.entra)}${hastaTxt}${diasTxt}`;
    const extras = [
      ev ? `, solo durante el evento «${String(ev.nombre).slice(0, 40)}»` : '',
      deja ? `; ${conFicha({ id: deja.conductor_id, nombre: deja.nombre })} deja esa plaza${deja.no_habia_empezado ? ' (aún no la había empezado)' : ''}${deja.recupera_el ? ` y la recupera el ${dd(deja.recupera_el)}` : ''}` : '',
      suelta.length ? `; suelta ${yLista(suelta.map(x => `el ${x.matricula}`))} desde ese día${ev ? ' (los recupera al acabar el evento)' : ''}` : '',
      forzar ? `; a la fuerza: aparta ${apartados.length} día(s) a ${yLista([...new Set(apartados.map(a => corto(a.nombre)))])} (${forzar.motivoCodigo})` : '',
    ];
    const detalle = {
      conductor: { id: persona.id, nombre: persona.nombre },
      coche: { matricula: coche.matricula, cuadrante: coche.cuadrante, zona: coche.zona, estado: coche.estado },
      puesto, desde: col.entra, hasta: col.hastaFinal, dias: esCT ? plan.letras : 'todos menos el descanso del coche',
    };
    if (deja) detalle.deja_la_plaza = deja;
    if (suelta.length) detalle.suelta = suelta.map(x => ({ matricula: x.matricula, puesto: etiquetaSlot(slotDe(x)) }));
    if (forzar) detalle.apartados = apartados;
    if (ev) detalle.evento = { nombre: ev.nombre, desde: ev.desde, hasta: ev.hasta };
    if (avisos.length) detalle.avisos = avisos;

    const conEvento = ev ? { eventoId: ev.id } : {};
    return {
      resumen: frase(base, extras),
      detalle,
      datos: {
        dia: desde,
        matricula: coche.matricula, slot: plaza.slot, ocupante: col.actual ? String(col.actual.conductorId) : null, entra: col.entra,
        texto: `${conFicha(persona)} en ${coche.matricula} (${puesto}) desde el ${dd(col.entra)}`,
        cambios: [{
          vehiculoId: coche.vehiculoId,
          slots: [
            ...suelta.map(x => ({ plazaId: x.plazaId, id: '', desde, ...conEvento })),
            {
              plazaId: plaza.plazaId, id: String(persona.id), dias, desde,
              ...(hasta ? { hasta } : {}), ...(forzar || {}), ...conEvento,
            },
          ],
        }],
      },
    };
  },
  async ejecutar(datos, quien) {
    await exigirMismaPlaza({ matricula: datos.matricula, slot: datos.slot, dia: datos.entra, conductorId: datos.ocupante });
    const r = await legible(() => tablero.guardar(datos.cambios, datos.dia, firma(quien)));
    const h = r.hechos || [];
    const res = { hecho: `Planificado: ${datos.texto}.` };
    const apartados = h.filter(x => x.que === 'aparta').length;
    const repuestos = h.filter(x => x.que === 'repone').map(x => x.desde);
    const sueltas = h.filter(x => x.que === 'libera').length;
    if (apartados) res.apartados = apartados;
    if (repuestos.length) res.vuelve_a_su_dueno_el = repuestos[0];
    if (sueltas) res.plazas_sueltas = sueltas;
    return res;
  },
};

/** El slot de una plaza de plazasDe (rol + orden de CT + turno). */
function slotDe(x) {
  if (x.rol !== 'CT') return x.turno === 'noche' ? 1 : 0;
  return (x.ordenCt === 2 ? 4 : 2) + (x.turno === 'noche' ? 1 : 0);
}

// ── quitar_de_plaza ─────────────────────────────────────────────────────────

const quitarDePlaza = {
  nombre: 'quitar_de_plaza',
  titulo: 'Quitar a alguien de una plaza',
  descripcion:
    'Prepara dejar libre una plaza de un coche de Madrid (matrícula + puesto) desde un día: quien la lleva ese día la deja (su ' +
    'último día es la víspera; si aún no la había empezado, se borra). No borra el pasado. Con un evento abierto ese día hay que ' +
    'decir si es solo durante el evento (solo_evento: true, la recupera al día siguiente de acabar) o para siempre. Para que ' +
    'otro la cubra mientras alguien está de vacaciones o de baja, usa cubrir_ausencia (así la plaza vuelve sola a su dueño); ' +
    'para poner a otro en su lugar, planificar_conductor (ya la deja él). Prepara el cambio: no se hace hasta que la persona ' +
    'lo confirma.',
  ruta: GUARDAR,
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      puesto: ESQUEMA_PUESTO,
      desde: { type: 'string', format: 'date', description: 'Desde qué día queda libre, AAAA-MM-DD. Por omisión, hoy.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Opcional: quién se espera que la lleve (si no es él, no se prepara).' },
      solo_evento: { type: 'boolean', description: 'Con un evento abierto ese día: true = solo durante el evento; false = para siempre.' },
    },
    required: ['matricula', 'puesto'],
    additionalProperties: false,
  },
  async preparar(args) {
    const desde = fechaDelCambio(args.desde);
    const coche = await cocheDeMadrid(args.matricula, desde);
    const plaza = plazaDe(coche, args.puesto);
    const puesto = etiquetaSlot(plaza.slot);
    if (!plaza.ocupante) {
      throw fallo(`La plaza ${puesto} del ${coche.matricula} está libre el ${dd(desde)}: no hay nadie que quitar` +
        (plaza.futuro ? ` (está escrita para ${corto(plaza.futuro.nombre)} desde el ${dd(plaza.futuro.desde)}).` : '.'));
    }
    const o = plaza.ocupante;
    if (args.conductor_id && String(args.conductor_id) !== String(o.conductorId)) {
      throw fallo(`La plaza ${puesto} del ${coche.matricula} la lleva ${corto(o.nombre)} (ficha ${o.conductorId}) el ${dd(desde)}, no la ficha ${args.conductor_id}.`);
    }
    const ev = alcanceDelEvento(await eventoDe(desde), args.solo_evento, desde, 'quitarle');
    const borrada = o.desde >= desde;
    // Con evento: se le repone al día siguiente, salvo que ya fuera un apaño de
    // ese mismo evento o que su plaza acabara antes (ver liberar).
    const vuelve = ev && !borrada && o.eventoId !== ev.id && (!o.hasta || o.hasta >= sumarDias(ev.hasta, 1)) ? sumarDias(ev.hasta, 1) : null;
    const quien = { id: Number(o.conductorId), nombre: o.nombre };
    const base = `Quitar a ${conFicha(quien)} de ${puesto} en ${elCoche(coche)} desde el ${dd(desde)}: ` +
      (borrada ? 'se borra esa plaza suya, que aún no había empezado' : `su último día es el ${dd(sumarDias(desde, -1))}`);
    const extras = [
      ev ? `; solo durante el evento «${String(ev.nombre).slice(0, 40)}»${vuelve ? `: la recupera el ${dd(vuelve)}` : ''}` : '',
      plaza.futuro ? `; sigue escrita para ${corto(plaza.futuro.nombre)} desde el ${dd(plaza.futuro.desde)}` : '',
    ];
    const conEvento = ev ? { eventoId: ev.id } : {};
    return {
      resumen: frase(base, extras),
      detalle: {
        coche: { matricula: coche.matricula, cuadrante: coche.cuadrante, zona: coche.zona }, puesto,
        quien: { conductor_id: quien.id, nombre: quien.nombre, tenia_desde: o.desde, tenia_hasta: o.hasta },
        desde, ...(vuelve ? { la_recupera_el: vuelve } : {}),
        ...(ev ? { evento: { nombre: ev.nombre, desde: ev.desde, hasta: ev.hasta } } : {}),
      },
      datos: {
        dia: desde, matricula: coche.matricula, slot: plaza.slot, ocupante: String(o.conductorId),
        texto: `${conFicha(quien)} deja ${coche.matricula} (${puesto}) desde el ${dd(desde)}`,
        cambios: [{ vehiculoId: coche.vehiculoId, slots: [{ plazaId: plaza.plazaId, id: '', desde, ...conEvento }] }],
      },
    };
  },
  async ejecutar(datos, quien) {
    await exigirMismaPlaza({ matricula: datos.matricula, slot: datos.slot, dia: datos.dia, conductorId: datos.ocupante });
    const r = await legible(() => tablero.guardar(datos.cambios, datos.dia, firma(quien)));
    const h = r.hechos || [];
    const res = { hecho: `Hecho: ${datos.texto}.` };
    const repuesto = h.find(x => x.que === 'libera');
    if (repuesto && repuesto.borrada) res.borrada = true;
    return res;
  },
};

// ── cubrir_ausencia ─────────────────────────────────────────────────────────

const cubrirAusencia = {
  nombre: 'cubrir_ausencia',
  titulo: 'Cubrir a quien está ausente',
  descripcion:
    'Prepara que un conductor cubra la plaza de otro mientras está ausente (vacaciones, permiso, baja…) SIN quitarle la plaza: ' +
    'el sustituto la lleva de «desde» a «hasta» y la plaza vuelve sola a su titular al día siguiente. Sin fechas, las de la ' +
    'ausencia del titular (la más próxima que no haya terminado); si la ausencia no tiene vuelta (una baja médica), la plaza se ' +
    'queda con el sustituto hasta que se diga otra cosa, y el resumen lo avisa. Si el titular tiene varias plazas, di cuál ' +
    '(matrícula y puesto). Un correturnos que cubre a otro cubre sus mismos días salvo que se digan otros. No deja poner a ' +
    'quien ya lleva otro coche esos días. Necesita los dos ids de ficha (titular_id y conductor_id). Prepara el cambio: no se ' +
    'hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/cubrir'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      titular_id: { type: 'integer', minimum: 1, description: 'El id de la ficha de quien está ausente (el titular de la plaza).' },
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha de quien le cubre.' },
      matricula: { ...ESQUEMA_MATRICULA, description: 'Solo si el titular tiene varias plazas: la matrícula de la que se cubre.' },
      puesto: { ...ESQUEMA_PUESTO, description: 'Solo si el titular tiene varias plazas en ese coche: cuál.' },
      desde: { type: 'string', format: 'date', description: 'Desde qué día cubre, AAAA-MM-DD. Por omisión, desde que empieza la ausencia (o hoy, si ya empezó).' },
      hasta: { type: 'string', format: 'date', description: 'Último día que cubre, AAAA-MM-DD. Por omisión, el último día de la ausencia.' },
      dias: { ...ESQUEMA_DIAS, minItems: 1, description: 'Solo si la plaza es de correturnos: los días que cubre. Por omisión, los del titular.' },
    },
    required: ['titular_id', 'conductor_id'],
    additionalProperties: false,
  },
  async preparar(args) {
    if (args.titular_id === args.conductor_id) throw fallo('El titular y quien le cubre son la misma persona.');
    const base = args.desde ? fechaDelCambio(args.desde) : hoyMadrid();
    const hasta = args.hasta ? dia(args.hasta, 'hasta') : null;
    const titular = await ficha(args.titular_id);
    const sustituto = await planificable(args.conductor_id, base);

    let plazas = await tablero.plazasDe(titular.id, base);
    if (args.matricula) {
      const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
      plazas = plazas.filter(x => norm(x.matricula) === norm(args.matricula) && (!args.puesto || slotDe(x) === PUESTOS[args.puesto].slot));
    }
    if (!plazas.length) {
      throw fallo(`${conFicha(titular)} no tiene ninguna plaza el ${dd(base)}${args.matricula ? ` en el ${String(args.matricula).toUpperCase()}` : ''}: no hay nada que cubrir. Si la plaza está libre, pon a alguien con planificar_conductor.`);
    }
    if (plazas.length > 1) {
      throw fallo(`${conFicha(titular)} tiene ${plazas.length} plazas el ${dd(base)}: ${yLista(plazas.map(x => `el ${x.matricula} (${PUESTO_DE_SLOT[slotDe(x)]})`))}. Di cuál con matricula y puesto.`);
    }
    const plazaT = plazas[0];
    const esCT = plazaT.rol === 'CT';
    if (!esCT && args.dias) throw fallo('La plaza es de fijo: quien cubre a un fijo hace sus días (todos menos el descanso del coche). Quita «dias».');

    const c = await legible(() => tablero.comprobarCubrir({
      plazaId: plazaT.plazaId, conductorId: sustituto.id, desde: args.desde || null, hasta, dias: esCT && args.dias ? numeros(args.dias) : undefined,
    }, { dia: base }));
    if (String(c.titular.conductorId) !== String(titular.id)) {
      throw fallo(`El ${plazaT.matricula} (${etiquetaSlot(slotDe(plazaT))}) no es de ${conFicha(titular)} el ${dd(base)}: recarga y vuelve a prepararlo.`);
    }
    // Lo que la pantalla no mira y no se puede: que quien cubre lleve ya OTRO
    // coche esos días (doblar coche es imposible, ver comprobarPlan).
    const plan = await legible(() => tablero.comprobar({
      plazaId: plazaT.plazaId, conductorId: sustituto.id, dias: c.dias || [], desde: c.entra, hasta: c.sale,
    }));
    if (plan.bloqueado) {
      const f = plan.filas.find(x => x.choca.length);
      throw fallo(`${conFicha(sustituto)} ya lleva el ${f.choca[0].matricula} (${String(f.choca[0].turno).toLowerCase()}) ${elDia(f.dia)}: nadie lleva dos coches el mismo día. Elige a otro o cubre otras fechas.`);
    }

    const vuelve = c.sale && (!c.titular.hasta || c.titular.hasta > c.sale) ? sumarDias(c.sale, 1) : null;
    const puesto = etiquetaSlot(slotDe(plazaT));
    const aus = c.ausencia ? ` (${String(c.ausencia.etiqueta).toLowerCase()})` : '';
    const resumen = c.sale
      ? frase(`Que ${conFicha(sustituto)} cubra a ${conFicha(titular)}${aus} en el ${plazaT.matricula} (${puesto}) del ${dd(c.entra)} al ${dd(c.sale)}`,
        [vuelve ? `; ${corto(titular.nombre)} recupera su plaza el ${dd(vuelve)}` : `; ${corto(titular.nombre)} NO recupera la plaza: su contrato en ella acaba antes`,
          esCT ? ` (días ${letras(c.dias)})` : ''])
      : frase(`Que ${conFicha(sustituto)} cubra a ${conFicha(titular)}${aus} en el ${plazaT.matricula} (${puesto}) desde el ${dd(c.entra)} SIN fecha de fin: ` +
        'la ausencia no tiene vuelta, así que la plaza se queda con quien cubre hasta que se diga otra cosa',
      [esCT ? ` (días ${letras(c.dias)})` : '']);
    const avisos = [];
    if (c.entra > (args.desde || base) && args.desde) avisos.push(`Entra el ${dd(c.entra)}, el día de su alta.`);
    if (!c.sale) avisos.push('Cuando el titular vuelva, habrá que devolverle la plaza a mano (planificar_conductor).');
    if (sustituto.baja) avisos.push(`Quien cubre tiene la baja programada el ${dd(sustituto.baja)}.`);
    return {
      resumen,
      detalle: {
        titular: { id: titular.id, nombre: titular.nombre, situacion: c.ausencia ? c.ausencia.etiqueta : null,
          ausencia_desde: c.ausencia ? c.ausencia.desde : null, ausencia_hasta: c.ausencia ? c.ausencia.hasta : null },
        cubre: { id: sustituto.id, nombre: sustituto.nombre },
        coche: plazaT.matricula, puesto, desde: c.entra, hasta: c.sale, ...(esCT ? { dias: letras(c.dias) } : {}),
        recupera_su_plaza_el: vuelve, ...(avisos.length ? { avisos } : {}),
      },
      datos: {
        plazaId: plazaT.plazaId, conductorId: sustituto.id, titularId: titular.id,
        desde: c.entra, hasta: c.sale, dias: c.dias || null, dia: base,
        texto: `${conFicha(sustituto)} cubre a ${conFicha(titular)} en el ${plazaT.matricula} (${puesto}) desde el ${dd(c.entra)}${c.sale ? ` hasta el ${dd(c.sale)}` : ''}`,
      },
    };
  },
  async ejecutar(datos, quien) {
    // El titular tiene que seguir siendo el mismo: si no, se cubriría a otro.
    const ahora = await legible(() => tablero.comprobarCubrir({
      plazaId: datos.plazaId, conductorId: datos.conductorId, desde: datos.desde, hasta: datos.hasta, dias: datos.dias || undefined,
    }, { dia: datos.dia }));
    if (String(ahora.titular.conductorId) !== String(datos.titularId)) {
      throw fallo('La plaza ha cambiado de titular desde que se preparó este cambio: no se ha hecho nada. Vuelve a prepararlo.');
    }
    const r = await legible(() => tablero.cubrirAusencia({
      plazaId: datos.plazaId, conductorId: datos.conductorId, desde: datos.desde, hasta: datos.hasta,
      dias: datos.dias || undefined, dia: datos.dia,
    }, firma(quien)));
    return {
      hecho: `Plaza cubierta: ${datos.texto}.`,
      cubierta: { desde: r.cubierta.desde, hasta: r.cubierta.hasta || null },
      recupera_su_plaza_el: r.vuelve ? r.vuelve.desde : null,
    };
  },
};

// ── fijar_descanso ──────────────────────────────────────────────────────────

const fijarDescanso = {
  nombre: 'fijar_descanso',
  titulo: 'Cambiar el descanso de un coche',
  descripcion:
    'Prepara cambiar, desde un día, los días que descansa un coche de Madrid: sus dos fijos libran esos días y el correturnos ' +
    'del cuadrante los cubre. En un coche sin correturnos cada fijo tiene el suyo: di el turno (dia o noche). Sin días, el coche ' +
    'deja de descansar. Comprueba lo mismo que la pantalla: en un cuadrante dos coches no descansan el mismo día (los cubre el ' +
    'mismo correturnos). OJO: los días ya escritos del correturnos no cambian solos; el detalle lo avisa. Prepara el cambio: no ' +
    'se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/descanso'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      dias: { ...ESQUEMA_DIAS, description: 'Los días que descansa (L M X J V S D). Vacío: no descansa ningún día.' },
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'Solo en un coche sin correturnos: la libranza del fijo de día o la del de noche.' },
      desde: { type: 'string', format: 'date', description: 'Desde qué día, AAAA-MM-DD. Por omisión, hoy.' },
    },
    required: ['matricula', 'dias'],
    additionalProperties: false,
  },
  async preparar(args) {
    const desde = fechaDelCambio(args.desde);
    const coche = await cocheDeMadrid(args.matricula, desde);
    const nuevos = numeros(args.dias);
    const c = await legible(() => tablero.comprobarDescanso({ vehiculoId: coche.vehiculoId, dias: nuevos, dia: desde, turno: args.turno }));
    const antes = args.turno ? coche.descanso[args.turno] : coche.descanso.comun;
    if (letras(antes) === letras(c.dias)) {
      throw fallo(`El ${coche.matricula} ya descansa ${letras(antes) || 'ningún día'}${args.turno ? ` (el fijo de ${args.turno === 'dia' ? 'día' : 'noche'})` : ''} el ${dd(desde)}: no hay nada que cambiar.`);
    }
    const de = args.turno ? `la libranza del fijo de ${args.turno === 'dia' ? 'día' : 'noche'} del ${coche.matricula}` : `el descanso del ${coche.matricula}`;
    const base = c.dias.length
      ? `Cambiar ${de} a ${letras(c.dias)} desde el ${dd(c.dia)} (antes: ${letras(antes) || 'ninguno'})`
      : `Quitar ${de} desde el ${dd(c.dia)} (antes: ${letras(antes) || 'ninguno'}): no descansará ningún día`;
    const avisos = [];
    const cts = coche.plazas.filter(p => p.rol === 'CT' && p.ocupante && (!args.turno || p.turno === args.turno));
    if (!args.turno && cts.length) {
      avisos.push(`Los días ya escritos de ${yLista(cts.map(p => `${corto(p.ocupante.nombre)} (${etiquetaSlot(p.slot)}, ${letras(p.ocupante.dias) || 'sin días'})`))} no cambian solos: ` +
        `si tienen que cubrir ${letras(c.dias) || 'otros días'}, cámbialos con planificar_conductor.`);
    }
    return {
      resumen: frase(base, [!args.turno && c.dias.length ? `: sus fijos librarán ${letras(c.dias)}` : '']),
      detalle: {
        coche: { matricula: coche.matricula, cuadrante: coche.cuadrante, zona: coche.zona, sin_correturnos: coche.sinCt },
        de: args.turno ? `fijo de ${args.turno === 'dia' ? 'día' : 'noche'}` : 'el coche (sus dos fijos)',
        antes: letras(antes) || null, despues: letras(c.dias) || null, desde: c.dia, ...(avisos.length ? { avisos } : {}),
      },
      datos: { vehiculoId: coche.vehiculoId, dias: c.dias, dia: c.dia, ...(args.turno ? { turno: args.turno } : {}),
        texto: `${de} es ${letras(c.dias) || 'ninguno'} desde el ${dd(c.dia)}` },
    };
  },
  async ejecutar(datos, quien) {
    const r = await legible(() => tablero.fijarDescanso({ vehiculoId: datos.vehiculoId, dias: datos.dias, dia: datos.dia, turno: datos.turno }, firma(quien)));
    return { hecho: `Hecho: ${datos.texto}.`, dias: letras(r.dias) || null, desde: r.dia };
  },
};

// ── poner_libranza_excepcional / quitar_libranza_excepcional ────────────────

/** Qué hace una persona un día según el plan (trabaja, libra, ausente…). */
async function estadoDelDia(conductorId, d) {
  const t = await tablero.turnosDe({ conductorId, desde: d, hasta: d });
  return t && t.dias[0] ? t.dias[0].estado : null;
}

const ponerLibranzaExcepcional = {
  nombre: 'poner_libranza_excepcional',
  titulo: 'Poner una libranza excepcional',
  descripcion:
    'Prepara una libranza excepcional (el cambio de un día): un fijo TRABAJA un día que libraba y LIBRA otro que trabajaba, ' +
    'de la misma semana o de otra. No toca su descanso de siempre. Comprueba que los dos días existen, que no son el mismo y ' +
    'que no tiene ya otro cambio en esos días; el detalle dice qué le tocaba cada día. El coche de quien libra no se cubre ' +
    'solo: eso es otra colocación. Necesita el conductor_id. Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/libranza-excepcional'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha.' },
      dia_trabaja: { type: 'string', format: 'date', description: 'El día que TRABAJA aunque lo libraba, AAAA-MM-DD.' },
      dia_libra: { type: 'string', format: 'date', description: 'El día que LIBRA aunque le tocaba trabajar, AAAA-MM-DD.' },
      motivo: { type: 'string', maxLength: 200, description: 'Opcional: por qué (lo que diga la persona).' },
    },
    required: ['conductor_id', 'dia_trabaja', 'dia_libra'],
    additionalProperties: false,
  },
  async preparar(args) {
    const trabaja = fechaDelCambio(args.dia_trabaja, 'dia_trabaja');
    const libra = fechaDelCambio(args.dia_libra, 'dia_libra');
    if (trabaja === libra) throw fallo('El día que trabaja y el que libra no pueden ser el mismo.');
    const persona = await planificable(args.conductor_id, trabaja < libra ? trabaja : libra);
    const ya = await tablero.libranzasExcepcionalesDe(persona.id, trabaja < libra ? trabaja : libra, trabaja < libra ? libra : trabaja);
    const pisa = ya.find(x => x.diaTrabaja === trabaja || x.diaLibra === libra);
    if (pisa) {
      throw fallo(`${conFicha(persona)} ya tiene una libranza excepcional que toca esos días (trabaja ${elDia(pisa.diaTrabaja)} y libra ${elDia(pisa.diaLibra)}). Quítala antes si hay que cambiarla.`);
    }
    const [eT, eL] = [await estadoDelDia(persona.id, trabaja), await estadoDelDia(persona.id, libra)];
    const avisos = [];
    if (eT && eT !== 'libra') avisos.push(`${elDia(trabaja)} no libraba (está «${eT}»): ese día no cambia nada.`);
    if (eL && eL !== 'trabaja') avisos.push(`${elDia(libra)} no trabajaba (está «${eL}»): ese día no cambia nada.`);
    const motivo = String(args.motivo || '').trim();
    return {
      resumen: frase(`Libranza excepcional de ${conFicha(persona)}: trabaja ${elDia(trabaja)}${eT === 'libra' ? ', que libraba,' : ''} y libra ${elDia(libra)}`,
        [avisos.length ? ' (ojo: ver los avisos del detalle)' : '']),
      detalle: { conductor: { id: persona.id, nombre: persona.nombre }, trabaja: { fecha: trabaja, antes: eT }, libra: { fecha: libra, antes: eL },
        ...(motivo ? { motivo } : {}), ...(avisos.length ? { avisos } : {}) },
      datos: { conductorId: persona.id, diaTrabaja: trabaja, diaLibra: libra, motivo, dia: hoyMadrid(),
        texto: `${conFicha(persona)} trabaja el ${dd(trabaja)} y libra el ${dd(libra)}` },
    };
  },
  async ejecutar(datos, quien) {
    await legible(() => tablero.libranzaExcepcional({
      conductorId: datos.conductorId, diaTrabaja: datos.diaTrabaja, diaLibra: datos.diaLibra, motivo: datos.motivo, dia: datos.dia,
    }, firma(quien)));
    return { hecho: `Libranza excepcional puesta: ${datos.texto}.` };
  },
};

const quitarLibranzaExcepcional = {
  nombre: 'quitar_libranza_excepcional',
  titulo: 'Quitar una libranza excepcional',
  descripcion:
    'Prepara quitar una libranza excepcional de un conductor (la que toca ese día, sea el que trabaja o el que libra): vuelve a ' +
    'su descanso de siempre esos dos días. Necesita el conductor_id y uno de los dos días. Prepara el cambio: no se hace hasta ' +
    'que la persona lo confirma.',
  ruta: ['DELETE', '/planificador-v2/api/libranza-excepcional/0'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha.' },
      fecha: { type: 'string', format: 'date', description: 'Uno de los dos días del cambio (el que trabaja o el que libra), AAAA-MM-DD.' },
    },
    required: ['conductor_id', 'fecha'],
    additionalProperties: false,
  },
  async preparar(args) {
    const f = fechaDelCambio(args.fecha, 'fecha');
    const persona = await ficha(args.conductor_id);
    const l = (await tablero.libranzasExcepcionalesDe(persona.id, f, f)).find(x => x.diaTrabaja === f || x.diaLibra === f);
    if (!l) throw fallo(`${conFicha(persona)} no tiene ninguna libranza excepcional que toque el ${dd(f)}.`);
    return {
      resumen: frase(`Quitar la libranza excepcional de ${conFicha(persona)} (trabajaba ${elDia(l.diaTrabaja)} y libraba ${elDia(l.diaLibra)}): ` +
        'vuelve a su descanso de siempre esos dos días'),
      detalle: { conductor: { id: persona.id, nombre: persona.nombre }, trabajaba: l.diaTrabaja, libraba: l.diaLibra },
      datos: { id: l.id, conductorId: persona.id, diaTrabaja: l.diaTrabaja, diaLibra: l.diaLibra,
        texto: `${conFicha(persona)} vuelve a su descanso el ${dd(l.diaTrabaja)} y el ${dd(l.diaLibra)}` },
    };
  },
  async ejecutar(datos) {
    // borrarLibranzaExcepcional borra por id sin preguntar: se mira antes que sigue ahí.
    const sigue = (await tablero.libranzasExcepcionalesDe(datos.conductorId, datos.diaTrabaja, datos.diaTrabaja))
      .concat(await tablero.libranzasExcepcionalesDe(datos.conductorId, datos.diaLibra, datos.diaLibra))
      .some(x => String(x.id) === String(datos.id));
    if (!sigue) throw fallo('Esa libranza excepcional ya no está: alguien la ha quitado o cambiado. No se ha hecho nada.');
    await legible(() => tablero.borrarLibranzaExcepcional(datos.id, datos.diaTrabaja));
    return { hecho: `Libranza excepcional quitada: ${datos.texto}.` };
  },
};

// ── cambiar_coche ───────────────────────────────────────────────────────────

const cambiarCoche = {
  nombre: 'cambiar_coche',
  titulo: 'Pasar la tripulación a otro coche',
  descripcion:
    'Prepara pasar a TODA la gente de un coche de Madrid a otro desde un día (o solo la de un turno): lo que se hace cuando un ' +
    'coche entra en el taller y su gente sigue saliendo con otro. Cada uno conserva su puesto y sus días (el fijo de día del ' +
    'uno es el fijo de día del otro). El coche de destino tiene que estar libre: si lleva gente, se dice quién y solo se hace ' +
    'con quitar_a_los_del_destino: true (pierden esa plaza). El descanso y el cuadrante NO se mueven: son de cada coche (el ' +
    'detalle avisa si descansan distinto). Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/cambiar-coche'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      de_matricula: { ...ESQUEMA_MATRICULA, description: 'El coche del que sale la gente.' },
      a_matricula: { ...ESQUEMA_MATRICULA, description: 'El coche al que pasa.' },
      desde: { type: 'string', format: 'date', description: 'Desde qué día, AAAA-MM-DD. Por omisión, hoy.' },
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'Solo la gente de ese turno. Por omisión, toda.' },
      quitar_a_los_del_destino: { type: 'boolean', description: 'true: si el coche de destino lleva gente, pierden esa plaza. Pregúntalo antes.' },
    },
    required: ['de_matricula', 'a_matricula'],
    additionalProperties: false,
  },
  async preparar(args) {
    const desde = fechaDelCambio(args.desde);
    const de = await cocheDeMadrid(args.de_matricula, desde);
    const a = await cocheDeMadrid(args.a_matricula, desde);
    if (de.vehiculoId === a.vehiculoId) throw fallo('Es el mismo coche.');
    const conGente = de.plazas.filter(p => p.ocupante);
    if (!conGente.length) throw fallo(`El ${de.matricula} no tiene a nadie colocado el ${dd(desde)}.`);
    const pasan = conGente.filter(p => !args.turno || p.turno === args.turno);
    if (!pasan.length) throw fallo(`El ${de.matricula} no tiene a nadie de ${args.turno === 'dia' ? 'día' : 'noche'} el ${dd(desde)}.`);
    for (const p of pasan) {
      if (!a.plazas.some(x => x.slot === p.slot)) throw fallo(`El ${a.matricula} no tiene la plaza ${etiquetaSlot(p.slot)}: no se puede pasar a todos.`);
    }
    if (a.sinCt && pasan.some(p => p.rol === 'CT')) {
      throw fallo(`El ${a.matricula} va sin correturnos: los correturnos del ${de.matricula} no pueden pasar a él. Pasa solo a los fijos con planificar_conductor.`);
    }
    const enDestino = a.plazas.filter(p => p.ocupante);
    if (enDestino.length && !args.quitar_a_los_del_destino) {
      throw fallo(`El ${a.matricula} ya lleva gente: ${yLista(enDestino.map(p => `${corto(p.ocupante.nombre)} (${etiquetaSlot(p.slot)})`))}. ` +
        'Sácalos antes, o pregunta a la persona si se les quita la plaza y vuelve a prepararlo con quitar_a_los_del_destino: true.');
    }
    const avisos = [];
    const desc = c => (c.sinCt ? `fijo de día ${letras(c.descanso.dia) || '—'}, fijo de noche ${letras(c.descanso.noche) || '—'}` : (letras(c.descanso.comun) || 'ninguno'));
    if (desc(de) !== desc(a)) avisos.push(`El descanso es de cada coche y no se mueve: el ${de.matricula} descansa ${desc(de)} y el ${a.matricula}, ${desc(a)}. Sus fijos librarán lo del ${a.matricula}.`);
    if (!a.operativo) avisos.push(`El ${a.matricula} está «${a.estado}».`);
    if (String(de.cuadrante || '') !== String(a.cuadrante || '')) avisos.push(`El cuadrante tampoco se mueve: el ${de.matricula} es del ${de.cuadrante || 'ninguno'} y el ${a.matricula}, del ${a.cuadrante || 'ninguno'}.`);
    const quienes = pasan.map(p => `${corto(p.ocupante.nombre)} (${etiquetaSlot(p.slot)})`);
    const fuera = args.quitar_a_los_del_destino ? enDestino : [];
    return {
      resumen: frase(`Pasar a la gente del ${de.matricula} al ${a.matricula} desde el ${dd(desde)}${args.turno ? ` (solo ${args.turno === 'dia' ? 'el día' : 'la noche'})` : ''}: ${yLista(quienes)}`,
        [fuera.length ? `; ${yLista(fuera.map(p => corto(p.ocupante.nombre)))} pierde${fuera.length > 1 ? 'n' : ''} su plaza en el ${a.matricula}` : '',
          avisos.length ? ' (ojo: ver los avisos del detalle)' : '']),
      detalle: {
        de: de.matricula, a: a.matricula, desde,
        pasan: pasan.map(p => ({ conductor_id: Number(p.ocupante.conductorId), nombre: p.ocupante.nombre, puesto: etiquetaSlot(p.slot) })),
        ...(fuera.length ? { pierden_la_plaza: fuera.map(p => ({ conductor_id: Number(p.ocupante.conductorId), nombre: p.ocupante.nombre, puesto: etiquetaSlot(p.slot) })) } : {}),
        ...(avisos.length ? { avisos } : {}),
      },
      datos: {
        de: de.vehiculoId, a: a.vehiculoId, deMatricula: de.matricula, aMatricula: a.matricula, dia: desde,
        turno: args.turno || null, forzar: !!args.quitar_a_los_del_destino,
        foto: { de: conGente.map(p => `${p.slot}:${p.ocupante.conductorId}`), a: enDestino.map(p => `${p.slot}:${p.ocupante.conductorId}`) },
      },
    };
  },
  async ejecutar(datos, quien) {
    // La foto de los dos coches tiene que ser la que se aprobó.
    const foto = c => (c ? c.plazas.filter(p => p.ocupante).map(p => `${p.slot}:${p.ocupante.conductorId}`) : null);
    const [de, a] = [await tablero.cocheConPlazas({ matricula: datos.deMatricula, dia: datos.dia }),
      await tablero.cocheConPlazas({ matricula: datos.aMatricula, dia: datos.dia })];
    if (JSON.stringify(foto(de)) !== JSON.stringify(datos.foto.de) || JSON.stringify(foto(a)) !== JSON.stringify(datos.foto.a)) {
      throw fallo(`La gente del ${datos.deMatricula} o del ${datos.aMatricula} ha cambiado desde que se preparó: no se ha hecho nada. Vuelve a prepararlo.`);
    }
    const r = await legible(() => tablero.cambiarCoche({ de: datos.de, a: datos.a, dia: datos.dia, turno: datos.turno || undefined, forzar: datos.forzar }, firma(quien)));
    return { hecho: `Hecho: ${r.movidos.length} persona(s) del ${datos.deMatricula} al ${datos.aMatricula} desde el ${dd(r.dia)}.`, movidos: r.movidos.length };
  },
};

// ── reservar_plaza / quitar_reserva ─────────────────────────────────────────

const reservarPlaza = {
  nombre: 'reservar_plaza',
  titulo: 'Reservar una plaza',
  descripcion:
    'Prepara reservar una plaza de un coche de Madrid (matrícula + puesto) para alguien que está terminando su alta (ETT o ' +
    'propia: una candidatura viva, o el alta ya dada con fecha futura) o «Sin nombre». Con persona y fecha de llegada se le ' +
    'planifica en el acto desde ese día (quien lleve la plaza acaba la víspera); sin fecha, o sin nombre, queda solo el cartel ' +
    'y se le planifica sola cuando tenga fecha. Una reserva por plaza y por persona. Para alguien ya de alta, planificar_conductor. ' +
    'Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/reservas'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      puesto: ESQUEMA_PUESTO,
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha de quien está en proceso de alta. Sin él, hay que pedir sin_nombre: true.' },
      sin_nombre: { type: 'boolean', description: 'true: reservarla «Sin nombre» (aún no se sabe para quién).' },
      nota: { type: 'string', maxLength: 500, description: 'Opcional: una nota para la reserva.' },
    },
    required: ['matricula', 'puesto'],
    additionalProperties: false,
  },
  async preparar(args) {
    if (!args.conductor_id === !args.sin_nombre) throw fallo('Di para quién es la reserva (conductor_id) o pide sin_nombre: true, una de las dos.');
    const hoy = hoyMadrid();
    const coche = await cocheDeMadrid(args.matricula, hoy);
    const plaza = plazaDe(coche, args.puesto);
    const puesto = etiquetaSlot(plaza.slot);
    if (plaza.reserva) {
      throw fallo(`La plaza ${puesto} del ${coche.matricula} ya está reservada${plaza.reserva.nombre ? ` para ${corto(plaza.reserva.nombre)}` : ' «Sin nombre»'}: quítala antes (quitar_reserva).`);
    }
    let persona = null;
    if (args.conductor_id) {
      persona = ((await tablero.candidatosReserva()).personas || []).find(p => Number(p.id) === Number(args.conductor_id));
      if (!persona) throw fallo(`La ficha ${args.conductor_id} no está en proceso de alta (ni candidatura viva ni alta con fecha futura). Si ya está de alta, ponla con planificar_conductor.`);
      if (persona.reservada) throw fallo(`${corto(persona.nombre)} (ficha ${persona.id}) ya tiene una plaza reservada: quita esa antes.`);
    }
    const nota = String(args.nota || '').trim().slice(0, 500);
    const avisos = [];
    let base;
    if (persona && persona.llega) {
      // Se le planifica en el acto: lo que dirá colocar (sin forzar a nadie).
      const desde = persona.llega < hoy ? hoy : persona.llega;
      const deja = plaza.ocupante && plaza.ocupante.desde < desde && (!plaza.ocupante.hasta || plaza.ocupante.hasta >= desde) ? plaza.ocupante : null;
      try {
        const plan = await legible(() => tablero.comprobar({ plazaId: plaza.plazaId, conductorId: persona.id, dias: [], desde }));
        if (plan.bloqueado) avisos.push('Ya lleva otro coche esos días: la plaza quedará reservada, pero NO se le podrá planificar.');
        else if (plan.forzable) avisos.push('El coche ya lo lleva otro esos días desde otra plaza: la plaza quedará reservada, pero NO se le planificará sola (hay que hacerlo a la fuerza en el planificador).');
      } catch (e) {
        if (!e.paraLaIA) throw e;
        avisos.push(`La plaza quedará reservada, pero no se le podrá planificar: ${e.message}`);
      }
      base = `Reservar la plaza ${puesto} del ${coche.matricula} para ${corto(persona.nombre)} (ficha ${persona.id}), que llega el ${dd(persona.llega)}: ` +
        (avisos.length ? 'queda reservada, pero no se le puede planificar todavía' : `se le planifica desde el ${dd(desde)}${deja ? ` y ${corto(deja.nombre)} deja la plaza la víspera` : ''}`);
    } else if (persona) {
      base = `Reservar la plaza ${puesto} del ${coche.matricula} para ${corto(persona.nombre)} (ficha ${persona.id}), aún sin fecha de llegada: solo el cartel; se le planifica sola cuando tenga fecha`;
    } else {
      base = `Reservar la plaza ${puesto} del ${coche.matricula} «Sin nombre»: solo el cartel`;
    }
    if (plaza.ocupante) avisos.push(`Ahora la lleva ${corto(plaza.ocupante.nombre)}${plaza.ocupante.hasta ? ` hasta el ${dd(plaza.ocupante.hasta)}` : ''}.`);
    return {
      resumen: frase(base, [nota ? ` (nota: «${nota.slice(0, 60)}»)` : '']),
      detalle: {
        coche: { matricula: coche.matricula, cuadrante: coche.cuadrante, zona: coche.zona }, puesto,
        para: persona ? { conductor_id: Number(persona.id), nombre: persona.nombre, tipo: persona.tipo, llega: persona.llega || null } : 'Sin nombre',
        ...(nota ? { nota } : {}), ...(avisos.length ? { avisos } : {}),
      },
      datos: { plazaId: plaza.plazaId, conductorId: persona ? Number(persona.id) : null, nota, dia: hoy,
        texto: `plaza ${puesto} del ${coche.matricula} reservada ${persona ? `para ${corto(persona.nombre)} (ficha ${persona.id})` : '«Sin nombre»'}` },
    };
  },
  async ejecutar(datos, quien) {
    const r = await legible(() => tablero.reservarPlaza({ plazaId: datos.plazaId, conductorId: datos.conductorId, nota: datos.nota }, datos.dia, firma(quien)));
    const res = { hecho: `Hecho: ${datos.texto}.` };
    if (r.planificadaDesde) res.planificada_desde = r.planificadaDesde;
    if (r.aviso) res.aviso = r.aviso;
    return res;
  },
};

const quitarReserva = {
  nombre: 'quitar_reserva',
  titulo: 'Quitar la reserva de una plaza',
  descripcion:
    'Prepara quitar la reserva de una plaza de un coche de Madrid (matrícula + puesto). Si la persona de la reserva ya estaba ' +
    'planificada desde un día que aún no ha llegado, se le quita también esa planificación; a quien llevara la plaza antes NO ' +
    'se le devuelve sola. Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/reservas/0/quitar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: { matricula: ESQUEMA_MATRICULA, puesto: ESQUEMA_PUESTO },
    required: ['matricula', 'puesto'],
    additionalProperties: false,
  },
  async preparar(args) {
    const hoy = hoyMadrid();
    const coche = await cocheDeMadrid(args.matricula, hoy);
    const plaza = plazaDe(coche, args.puesto);
    const puesto = etiquetaSlot(plaza.slot);
    const r = plaza.reserva;
    if (!r) throw fallo(`La plaza ${puesto} del ${coche.matricula} no está reservada.`);
    const para = r.conductorId ? `${corto(r.nombre)} (ficha ${r.conductorId})` : '«Sin nombre»';
    const suelta = r.planificadaDesde && r.planificadaDesde > hoy;
    return {
      resumen: frase(`Quitar la reserva de la plaza ${puesto} del ${coche.matricula} (para ${para})`,
        [suelta ? `: se le quita también su planificación desde el ${dd(r.planificadaDesde)}, que aún no había empezado; a quien llevara la plaza antes no se le devuelve sola` : '']),
      detalle: { coche: coche.matricula, puesto, para: r.conductorId ? { conductor_id: r.conductorId, nombre: r.nombre, llega: r.llega } : 'Sin nombre',
        planificada_desde: r.planificadaDesde || null },
      datos: { reservaId: r.id, dia: hoy, texto: `reserva de la plaza ${puesto} del ${coche.matricula} quitada` },
    };
  },
  async ejecutar(datos, quien) {
    const r = await legible(() => tablero.quitarReserva(datos.reservaId, datos.dia, firma(quien)));
    return { hecho: `Hecho: ${datos.texto}.`, ...(r.soltada ? { planificacion_quitada: true } : {}) };
  },
};

// ── quitar_relevo ───────────────────────────────────────────────────────────

const quitarRelevo = {
  nombre: 'quitar_relevo',
  titulo: 'Deshacer un relevo',
  descripcion:
    'Prepara deshacer un relevo (planificar a la fuerza) de un coche de Madrid un día y turno: el del cuadrante vuelve a contar ' +
    'como quien lleva el coche ese día. Quien entró a la fuerza NO se quita de su plaza (si no debe salir, quítalo aparte). Si ese ' +
    'día y turno hay más de un apartado, di cuál (conductor_id). Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: ['POST', '/planificador-v2/api/relevo/0/quitar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      fecha: { type: 'string', format: 'date', description: 'El día del relevo, AAAA-MM-DD.' },
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'El turno del relevo.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'Opcional: el id de quien fue apartado, si hay más de uno.' },
    },
    required: ['matricula', 'fecha', 'turno'],
    additionalProperties: false,
  },
  async preparar(args) {
    const f = fechaDelCambio(args.fecha, 'fecha');
    const norm = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    let rel = (await tablero.relevosEntre(f, f)).filter(x => norm(x.matricula) === norm(args.matricula) && x.turnoCodigo === args.turno);
    if (args.conductor_id) rel = rel.filter(x => String(x.saleId) === String(args.conductor_id));
    if (!rel.length) throw fallo(`No hay ningún relevo vivo en el ${String(args.matricula).toUpperCase()} (${args.turno === 'dia' ? 'día' : 'noche'}) el ${dd(f)}.`);
    if (rel.length > 1) {
      throw fallo(`Ese día y turno hay ${rel.length} apartados: ${yLista(rel.map(x => `${corto(x.sale)} (ficha ${x.saleId})`))}. Di cuál con conductor_id.`);
    }
    const r = rel[0];
    return {
      resumen: frase(`Deshacer el relevo del ${r.matricula} (${args.turno === 'dia' ? 'día' : 'noche'}) ${elDia(f)}: ${corto(r.sale)} (ficha ${r.saleId}) vuelve a contar como quien lo lleva, ` +
        `y ${corto(r.entra)} (ficha ${r.entraId}) sigue en su plaza`),
      detalle: { coche: r.matricula, fecha: f, turno: args.turno, apartado: { conductor_id: Number(r.saleId), nombre: r.sale },
        entro: { conductor_id: Number(r.entraId), nombre: r.entra }, motivo: r.motivoCodigo },
      datos: { id: r.id, dia: f, texto: `relevo del ${r.matricula} del ${dd(f)} deshecho` },
    };
  },
  async ejecutar(datos) {
    await legible(() => tablero.quitarRelevo(datos.id, datos.dia));
    return { hecho: `Hecho: ${datos.texto}.` };
  },
};

// ── BARCELONA: el fijo de una plaza y su libranza ───────────────────────────
// Su planificador es otro (barcelona.service, tablas sede_*): cada plaza es
// matrícula + turno, la persona es una cuenta de BOLT (enlazada a su ficha por
// sede_conductor_bolt, db/319) y el correturnos es una casilla del cuadrante.
// Las reglas son las de asignar y fijarDescanso, separadas en comprobarAsignar y
// comprobarDescanso (solo leen). El uuid de BOLT va en `datos` (se queda en el
// ERP, en ia_propuesta) y NUNCA en el resumen ni en el detalle.
//
// LA LLAVE: su pantalla no tiene llave en el catálogo (barcelona.controller: «sin
// clave a propósito»), así que cualquiera con sesión escribe allí. Hacia un
// programa de fuera no se abre más que en Madrid: piden la de EDITAR el
// planificador, como la lectura de la etapa 1 pide la de mirar. Si Barcelona
// necesita otra, es una llave nueva del catálogo.

/** El turno dicho para la persona. */
const deTurno = t => (t === 'dia' ? 'de día' : 'de noche');

/** La cuenta de BOLT de Barcelona de una ficha: una, y activa. */
async function cuentaDeBarcelona(conductorId) {
  const p = await ficha(conductorId);
  const cuentas = await barcelona.cuentasDeLaFicha(p.id);
  const activas = cuentas.filter(c => c.activa);
  if (!cuentas.length) throw fallo(`${conFicha(p)} no tiene ninguna cuenta de BOLT de Barcelona enlazada: su planificador no la conoce. Enlázala en la ficha (Barcelona › Plantilla).`);
  if (!activas.length) throw fallo(`La cuenta de BOLT de ${conFicha(p)} en Barcelona no está activa: no se la puede planificar.`);
  if (activas.length > 1) throw fallo(`${conFicha(p)} tiene ${activas.length} cuentas activas de BOLT en Barcelona: elige cuál en el planificador de Barcelona.`);
  return { persona: p, uuid: activas[0].uuid };
}

const planificarBarcelona = {
  nombre: 'planificar_barcelona',
  titulo: 'Poner o quitar al fijo de una plaza de Barcelona',
  descripcion:
    'Prepara, en el planificador de BARCELONA, poner a un conductor de fijo en una plaza (matrícula + turno de día o de noche) ' +
    'desde un día, o dejarla libre (dejar_libre: true). Si ya era fijo de otra matrícula en ese turno, se le mueve (la deja). ' +
    'Comprueba lo mismo que la pantalla: el coche es de la sede, la cuenta de BOLT está activa y nadie lleva dos coches a la ' +
    'vez (ni con su casilla de correturnos); la fecha, entre un mes atrás y dos meses adelante. La persona va por su ficha ' +
    '(conductor_id), que tiene que tener una cuenta de BOLT de Barcelona enlazada. El correturnos de Barcelona es una casilla ' +
    'del cuadrante y no se pone aquí. Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: GUARDAR,
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'La plaza: el fijo de día o el de noche.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'El id de la ficha de quien se pone (con cuenta de BOLT de Barcelona).' },
      dejar_libre: { type: 'boolean', description: 'true: dejar la plaza sin fijo desde ese día (sin conductor_id).' },
      desde: { type: 'string', format: 'date', description: 'Desde qué día, AAAA-MM-DD. Por omisión, hoy.' },
    },
    required: ['matricula', 'turno'],
    additionalProperties: false,
  },
  async preparar(args) {
    if (!args.conductor_id === !args.dejar_libre) throw fallo('Di a quién se pone (conductor_id) o pide dejar_libre: true, una de las dos.');
    const desde = args.desde ? dia(args.desde, 'desde') : hoyMadrid();
    const quien = args.conductor_id ? await cuentaDeBarcelona(args.conductor_id) : null;
    const c = await legible(() => barcelona.comprobarAsignar({ matricula: args.matricula, turno: args.turno, uuid: quien ? quien.uuid : '', desde }));
    const plaza = await barcelona.plazaDelDia({ matricula: c.mat, turno: c.t, fecha: c.d, uuid: quien ? quien.uuid : undefined });
    const antes = plaza.fijo;
    const enElC = plaza.cuadrante ? `, cuadrante ${plaza.cuadrante}` : '';
    const nombreDe = f => (f.fichaId ? `${corto(f.nombre)} (ficha ${f.fichaId})` : corto(f.nombre));
    let resumen;
    if (!quien) {
      if (!antes) throw fallo(`La plaza ${deTurno(c.t)} del ${c.mat} ya está sin fijo el ${dd(c.d)}: no hay nada que quitar.`);
      resumen = frase(`Dejar sin fijo la plaza ${deTurno(c.t)} del ${c.mat} (Barcelona${enElC}) desde el ${dd(c.d)}: ${nombreDe(antes)} la deja`);
    } else {
      if (antes && antes.uuid === quien.uuid) throw fallo(`${conFicha(quien.persona)} ya es el fijo ${deTurno(c.t)} del ${c.mat} el ${dd(c.d)}.`);
      resumen = frase(`Poner a ${conFicha(quien.persona)} de fijo ${deTurno(c.t)} en el ${c.mat} (Barcelona${enElC}) desde el ${dd(c.d)}`, [
        antes ? `; ${nombreDe(antes)} deja esa plaza` : '',
        plaza.suyas.length ? `; deja ${yLista(plaza.suyas.map(m => `el ${m}`))} (${deTurno(c.t)})` : '',
      ]);
    }
    const avisos = [];
    if (!plaza.activo && quien) avisos.push(`El ${c.mat} no está activo en BOLT: no podrá trabajar hasta que lo esté.`);
    if (plaza.libra.length) avisos.push(`La plaza libra ${letras(plaza.libra)}.`);
    return {
      resumen,
      detalle: {
        sede: 'barcelona', matricula: c.mat, turno: c.t, cuadrante: plaza.cuadrante, desde: c.d,
        ...(quien ? { pone: { conductor_id: quien.persona.id, nombre: quien.persona.nombre } } : { deja_libre: true }),
        ...(antes ? { deja_la_plaza: { conductor_id: antes.fichaId, nombre: antes.nombre } } : {}),
        ...(plaza.suyas.length ? { deja_sus_plazas: plaza.suyas } : {}),
        ...(avisos.length ? { avisos } : {}),
      },
      datos: { matricula: c.mat, turno: c.t, uuid: c.uuid || '', desde: c.d, antes: antes ? antes.uuid : null,
        texto: quien ? `${conFicha(quien.persona)} fijo ${deTurno(c.t)} del ${c.mat} desde el ${dd(c.d)}` : `plaza ${deTurno(c.t)} del ${c.mat} sin fijo desde el ${dd(c.d)}` },
    };
  },
  async ejecutar(datos, quien) {
    // Lo que se aprueba es lo que se hace: la plaza sigue con el mismo fijo.
    const ahora = await barcelona.plazaDelDia({ matricula: datos.matricula, turno: datos.turno, fecha: datos.desde });
    if ((ahora.fijo ? ahora.fijo.uuid : null) !== datos.antes) {
      throw fallo(`La plaza del ${datos.matricula} ha cambiado desde que se preparó este cambio: no se ha hecho nada. Vuelve a prepararlo.`);
    }
    const r = await legible(() => barcelona.asignar({ matricula: datos.matricula, turno: datos.turno, uuid: datos.uuid, desde: datos.desde }, quien.usuarioId));
    return { hecho: `Hecho: ${datos.texto}.`, ...(r.movidaDe ? { venia_de: r.movidaDe } : {}) };
  },
};

const libranzaBarcelona = {
  nombre: 'libranza_barcelona',
  titulo: 'Cambiar la libranza de una plaza de Barcelona',
  descripcion:
    'Prepara, en el planificador de BARCELONA, cambiar desde un día los días que libra el fijo de una plaza (matrícula + turno ' +
    'de día o de noche); sin días, deja de librar. Allí cada fijo libra lo suyo (no hay descanso común del coche). Comprueba lo ' +
    'mismo que la pantalla: en un cuadrante con casilla de correturnos de ese turno, dos plazas que coge la casilla no libran el ' +
    'mismo día, y quien está en la casilla no puede acabar doblando coche; la fecha, entre un mes atrás y dos meses adelante. ' +
    'Prepara el cambio: no se hace hasta que la persona lo confirma.',
  ruta: GUARDAR,
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: ESQUEMA_MATRICULA,
      turno: { type: 'string', enum: ['dia', 'noche'], description: 'La plaza: el fijo de día o el de noche.' },
      dias: { ...ESQUEMA_DIAS, description: 'Los días que libra (L M X J V S D). Vacío: no libra ninguno.' },
      desde: { type: 'string', format: 'date', description: 'Desde qué día, AAAA-MM-DD. Por omisión, hoy.' },
    },
    required: ['matricula', 'turno', 'dias'],
    additionalProperties: false,
  },
  async preparar(args) {
    const desde = args.desde ? dia(args.desde, 'desde') : hoyMadrid();
    const c = await legible(() => barcelona.comprobarDescanso({ matricula: args.matricula, turno: args.turno, dias: numeros(args.dias), desde }));
    const plaza = await barcelona.plazaDelDia({ matricula: c.mat, turno: c.t, fecha: c.d });
    if (letras(plaza.libra) === letras(c.dias)) throw fallo(`El fijo ${deTurno(c.t)} del ${c.mat} ya libra ${letras(c.dias) || 'ningún día'} el ${dd(c.d)}: no hay nada que cambiar.`);
    const base = c.dias.length
      ? `Cambiar la libranza del fijo ${deTurno(c.t)} del ${c.mat} (Barcelona) a ${letras(c.dias)} desde el ${dd(c.d)} (antes: ${letras(plaza.libra) || 'ninguna'})`
      : `Quitar la libranza del fijo ${deTurno(c.t)} del ${c.mat} (Barcelona) desde el ${dd(c.d)} (antes: ${letras(plaza.libra)}): no librará ningún día`;
    return {
      resumen: frase(base, [plaza.fijo ? ` (el fijo es ${corto(plaza.fijo.nombre)})` : '']),
      detalle: { sede: 'barcelona', matricula: c.mat, turno: c.t, cuadrante: plaza.cuadrante, antes: letras(plaza.libra) || null,
        despues: letras(c.dias) || null, desde: c.d, fijo: plaza.fijo ? { conductor_id: plaza.fijo.fichaId, nombre: plaza.fijo.nombre } : null },
      datos: { matricula: c.mat, turno: c.t, dias: c.dias, desde: c.d,
        texto: `el fijo ${deTurno(c.t)} del ${c.mat} libra ${letras(c.dias) || 'ningún día'} desde el ${dd(c.d)}` },
    };
  },
  async ejecutar(datos, quien) {
    await legible(() => barcelona.fijarDescanso({ matricula: datos.matricula, turno: datos.turno, dias: datos.dias, desde: datos.desde }, quien.usuarioId));
    return { hecho: `Hecho: ${datos.texto}.` };
  },
};

module.exports = [
  plazasDelCoche,
  planificarConductor, quitarDePlaza, cubrirAusencia, fijarDescanso,
  ponerLibranzaExcepcional, quitarLibranzaExcepcional, cambiarCoche,
  reservarPlaza, quitarReserva, quitarRelevo,
  planificarBarcelona, libranzaBarcelona,
];
