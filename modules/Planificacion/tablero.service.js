// ============================================================
// PLANIFICACIÓN · SERVICIO — el cuadrante, y la puerta del módulo
// ============================================================
// Quién conduce qué coche, qué día y en qué turno. De aquí sale el plan contra
// el que Control compara la realidad, el parte que se manda a los conductores y
// la parrilla que se imprime.
//
// ── LAS CINCO COSAS QUE HAY QUE SABER ───────────────────────────────────────
//
// 1. LO QUE SE GUARDA VALE DESDE EL DÍA QUE SE ESTÁ MIRANDO, y lo que hubiera
//    antes se cierra la víspera. Así se puede poner a uno el 25 y a otro el 28
//    en la misma plaza sin borrar lo del 25. Ninguna escritura pisa el pasado.
//
// 2. TODA ESCRITURA DEVUELVE EL TABLERO RECALCULADO. No es comodidad: el front
//    lo sustituye entero, y así no se queda pintando algo que la base ya no
//    dice. Cuando cada botón se refrescaba solo, dos personas moviendo el mismo
//    cuadrante veían cosas distintas hasta recargar.
//
// 3. "EL COCHE YA LO LLEVA OTRO" NO ES UN ERROR: ES UNA PREGUNTA. Viaja con su
//    código y con la comprobación entera, para que la pantalla pueda ofrecer
//    planificar a la fuerza sin volver a consultar.
//
// 4. ESTE FICHERO ES LA PUERTA. Control, Selección y el bot leen el cuadrante;
//    ninguno entra a `planificador.repo`. Mientras otro módulo pueda meter la
//    mano en el repositorio, este no se puede cambiar por dentro — y poder
//    cambiarlo por dentro es lo único que se gana agrupando.
//
// 5. EL BARRIO NO ES LA LOCALIDAD. `barrio` es la zona de casa del conductor
//    ("Aluche", "San Blas") y es operativo: sirve para repartir cuadrantes.
//    `localidad` es el municipio de la gestoría. Se editan en sitios distintos
//    y no se tocan.

const plan = require('./planificador.repo');
const eventos = require('./eventos.repo');
const zonas = require('./zonas.repo');
const { leerUbicacion } = require('./ubicacion');
const inc = require('../Seleccion/incorporaciones.service');   // la puerta de Selección
// Por la PUERTA de los otros módulos, no por su repositorio.
const veh = require('../Vehiculos/vehiculos.service');
const conductores = require('../Conductores/plantilla.service');
const { DIAS_CORTOS, DIAS_LARGOS, LETRAS_DIA } = require('../../services/nucleo');

// ── La pantalla ────────────────────────────────────────────────────────────

/**
 * Lo que hace falta para pintar el tablero. El catálogo de estados de coche se
 * le pide al MÓDULO de Vehículos por su puerta; si falla, la pantalla sale
 * igual —sin la lista de estados— en vez de no salir.
 */
async function paraLaPantalla() {
  const estadosVehiculo = await veh.estadosVehiculo()
    .catch(e => { console.error('❌ [TABLERO] catálogo de estados:', e.message); return []; });
  return { diasSem: DIAS_CORTOS, letrasDia: LETRAS_DIA, estadosVehiculo };
}

// ── Leer ───────────────────────────────────────────────────────────────────

/**
 * El tablero de una semana. `dia` decide cuál; por omisión, hoy.
 *
 * MISMA FIRMA que el repositorio, `{ dia }`, y no `dia` a secas: Control,
 * Selección y los dos repositorios de aquí ya la llamaban así cuando entraban
 * por la puerta de atrás. Cambiarla al poner la puerta habría sido meter un
 * error de firma en cinco sitios a cambio de nada.
 */
const tablero = ({ dia } = {}) => plan.tablero({ dia });

/**
 * Devuelve lo que haya hecho la operación MÁS el tablero recalculado. Ver la
 * nota 2: es la forma de todas las escrituras de este módulo.
 */
const conTablero = async (r, dia) => ({ ...r, tablero: await plan.tablero({ dia }) });

// ── Guardar movimientos ────────────────────────────────────────────────────

async function guardar(cambios, dia, quien) {
  const r = await plan.guardar(cambios || [], { dia, ...quien });
  console.log(`💾 [TABLERO] ${r.hechos.length} movimiento(s) con fecha ${r.dia}`);
  return conTablero(r, dia);
}

/**
 * ¿SE PUEDE PONER A ESTA PERSONA AQUÍ ESTOS DÍAS? Contesta con los días que va a
 * trabajar en esa matrícula y, de cada uno, si choca con otro coche suyo
 * (imposible) o si el coche ya tiene conductor (se puede forzar apartándolo).
 * La pantalla lo pregunta ANTES de guardar.
 */
const comprobar = datos => plan.comprobarPlan(datos || {});

/** Deshacer un relevo: el del cuadrante vuelve a ser quien conduce ese día. */
const quitarRelevo = async (id, dia) => conTablero(await plan.quitarRelevo(id), dia);

/**
 * UN COCHE SE CAMBIA POR OTRO Y SUS CONDUCTORES SE VAN CON ÉL. Pasa a menudo
 * —el coche entra en el taller— y hacerlo plaza por plaza son doce movimientos:
 * basta equivocarse en uno para dejar a alguien sin coche.
 */
async function cambiarCoche({ de, a, dia, turno, forzar } = {}, quien) {
  const r = await plan.cambiarCoche({
    deVehiculoId: de, aVehiculoId: a, dia, soloTurno: turno, forzar: !!forzar,
  }, quien);
  console.log(`🔁 [TABLERO] ${r.movidos.length} conductor(es) del coche ${de} al ${a} desde ${r.dia}`);
  return conTablero(r, dia);
}

/**
 * Reemplazar la matrícula de un bloque por una de emergencia: la nueva hereda
 * cuadrante, días y tripulación. Para cuando un coche se va a taller o siniestro.
 */
async function reemplazarMatricula({ de, a, dia } = {}, quien) {
  const r = await plan.reemplazarMatricula(de, a, { dia, ...quien });
  console.log(`🔧 [TABLERO] matrícula ${de} → ${a} (bloque heredado, ${r.movidos} conductor(es)) desde ${r.dia}`);
  return conTablero(r, dia);
}

/**
 * El descanso de un coche: escribe la libranza de sus dos fijos. Con `turno`,
 * la de uno solo, en un coche sin correturnos (db/203).
 */
async function fijarDescanso({ vehiculoId, dias, dia, turno } = {}, quien) {
  const r = await plan.fijarDescanso(vehiculoId, dias, { dia, turno, ...quien });
  console.log(`🛌 [TABLERO] descanso del coche ${vehiculoId}${turno ? ' (fijo de ' + turno + ')' : ''} = [${(r.dias || []).join(' ')}] desde ${r.dia}`);
  return conTablero(r, dia);
}

/**
 * «SIN CORRETURNOS» (db/203): el coche deja de llevar CT desde ese día y cada
 * fijo pasa a tener su descanso. `activar: false` es la vuelta, con los días
 * del bloque que vuelve a tener el coche.
 */
async function sinCorreturnos({ vehiculoId, activar, dias, dia } = {}, quien) {
  const r = activar === false
    ? await plan.volverConCorreturnos(vehiculoId, dias, { dia, ...quien })
    : await plan.quitarCorreturnos(vehiculoId, { dia, ...quien });
  console.log(activar === false
    ? `🚗 [TABLERO] ${r.matricula} vuelve a llevar correturnos desde ${r.dia} (descanso [${r.descanso.join(' ')}])`
    : `🚗 [TABLERO] ${r.matricula} sin correturnos desde ${r.dia}: fuera ${r.quitados.length} correturnos`);
  return conTablero(r, dia);
}

/**
 * CUBRIR A QUIEN ESTÁ DE VACACIONES SIN QUITARLE LA PLAZA: el sustituto entra
 * mientras dura la ausencia y la plaza vuelve sola a su dueño el día que este
 * regresa. Sin fechas, se cogen las de la ausencia.
 */
async function cubrirAusencia(b, quien) {
  const r = await plan.cubrirAusencia({
    plazaId: b.plazaId, conductorId: b.conductorId,
    desde: b.desde || null,
    // `undefined` y `null` NO son lo mismo aquí: sin la clave se conserva el
    // "hasta" que hubiera; con null se borra (cobertura sin fecha de vuelta).
    hasta: b.hasta === undefined ? undefined : (b.hasta || null),
    dias: b.dias,
  }, { dia: b.dia, ...quien });
  console.log(`🛟 [TABLERO] plaza ${b.plazaId} cubierta por ${b.conductorId} ` +
    `del ${r.cubierta.desde} al ${r.cubierta.hasta || 'sin fecha'}` +
    (r.vuelve ? ` · vuelve su titular el ${r.vuelve.desde}` : ' · SIN vuelta programada'));
  return conTablero(r, b.dia);
}

/** La libranza excepcional: trabaja un día que libra y libra otro, de la misma semana o de otra (db/223). */
async function libranzaExcepcional(b, quien) {
  const r = await plan.crearLibranzaExcepcional({
    conductorId: b.conductorId, diaTrabaja: b.diaTrabaja, diaLibra: b.diaLibra, motivo: b.motivo,
  }, quien);
  console.log(`🔀 [TABLERO] libranza excepcional del conductor ${b.conductorId}: ` +
    `trabaja ${b.diaTrabaja}, libra ${b.diaLibra}`);
  return conTablero(r, b.dia);
}

const borrarLibranzaExcepcional = async (id, dia) =>
  conTablero(await plan.borrarLibranzaExcepcional(id), dia);

// ── Cuadrantes: el grupo de coches que comparte correturnos ────────────────

const cuadrantes = async () => ({ cuadrantes: await plan.listarCuadrantes() });

async function crearCuadrante(zonaId, quien) {
  const r = await plan.crearCuadrante({ zonaId }, quien);
  console.log(`🧩 [TABLERO] Cuadrante ${r.numero} creado`);
  return { ...r, cuadrantes: await plan.listarCuadrantes() };
}

const borrarCuadrante = async (id, dia) => conTablero(await plan.borrarCuadrante(id), dia);

// ── Zonas: las bases (21/10/2026) ──────────────────────────────────────────
// Crear una zona, cambiarle el nombre o la ubicación, y pasar un cuadrante a
// otra. La ubicación llega como la pega la gente (coordenadas o un enlace de
// Google Maps) y la lee `ubicacion.js`. Ver zonas.repo.js.

async function crearZona(b, quien) {
  const { lat, lng } = leerUbicacion(b.ubicacion);
  const r = await zonas.crearZona({ nombre: b.nombre, lat, lng }, quien);
  console.log(`📍 [TABLERO] Zona «${r.zona.nombre}» creada (${lat}, ${lng})`);
  return conTablero(r, b.dia);
}

async function editarZona(id, b, quien) {
  const { lat, lng } = leerUbicacion(b.ubicacion);
  const r = await zonas.editarZona(id, { nombre: b.nombre, lat, lng }, quien);
  console.log(`📍 [TABLERO] Zona ${id}: «${r.antes}» → «${r.zona.nombre}» (${lat}, ${lng})`);
  return conTablero(r, b.dia);
}

/** Pasar un cuadrante a otra zona: sus coches van con él. */
async function cambiarZonaCuadrante(id, b, quien) {
  const r = await zonas.cambiarZonaCuadrante(id, b.zonaId, quien);
  if (r.cambiado) console.log(`📍 [TABLERO] Cuadrante ${id}: ${r.antes || 'sin zona'} → ${r.zona}`);
  return conTablero(r, b.dia);
}

/** Añadir un bloque (matrícula + días de libranza) a un cuadrante. */
const anadirBloque = async ({ cuadranteId, vehiculoId, dias, dia } = {}, quien) =>
  conTablero(await plan.anadirBloque({ cuadranteId, vehiculoId, dias }, { dia, ...quien }), dia);

/** Meter —o sacar, con `cuadranteId` vacío— un coche de un cuadrante. */
const meterCoche = async ({ vehiculoId, cuadranteId, dia } = {}) =>
  conTablero(await plan.meterCoche(vehiculoId, cuadranteId || null), dia);

/** Asignar (o quitar) el CT de un cuadrante: se reparte entre sus coches. */
async function asignarCT(b, quien) {
  const r = await plan.asignarCTcuadrante({
    cuadranteId: b.cuadranteId, turno: b.turno, conductorId: b.conductorId, vehiculos: b.vehiculos,
  }, { dia: b.dia, ...quien });
  console.log(`🔗 [TABLERO] CT ${b.turno} del cuadrante ${b.cuadranteId} en ${r.coches} coche(s)`);
  return conTablero(r, b.dia);
}

// ── Modo eventos: abrir las plazas de refuerzo unos días ───────────────────
// La F1, una marcha, un concierto: días en los que hay que sacar más coches.
// Abre CT2 de día y de noche con fecha de caducidad, y se cierra solo cuando
// termina el último turno planificado en ellas (los de noche, a las 05:00 del
// día siguiente) — no el día que dice el papel.

const eventoEstado = dia => eventos.estado({ dia });

const crearEvento = async (b, quien) => conTablero(await eventos.crear(b, quien), b.desde);
const editarEvento = async (id, b) => conTablero(await eventos.editar(id, b), b.dia || b.desde);
const cancelarEvento = async (id, b, quien) =>
  conTablero(await eventos.cancelar(id, { ...quien, nota: b.nota }), b.dia);

/**
 * Devolver el cuadrante a la normalidad A MANO. El repaso de las 05:10 lo hace
 * solo, pero a veces hace falta ya.
 */
const restaurarEvento = async (id, b, quien) => conTablero(
  await eventos.restaurar(id, { ...quien, nota: b.nota || 'A mano desde el planificador' }), b.dia);

/**
 * El mensaje que recibiría un conductor por WhatsApp durante el evento. Existe
 * para poder LEERLO antes de mandarlo: es el que explica la vuelta a la
 * normalidad, y ese no se puede mandar mal.
 */
const mensajeDeEvento = telefono => require('./turnos.service').mensajeSiHayEvento({ phone: telefono });

// ── Plazas reservadas (db/277, 23/11/2026) ─────────────────────────────────
// Sustituyen a las vacantes. La lógica, en reservas.service.js.
const reservas = () => require('./reservas.service');
const candidatosReserva = () => reservas().candidatos();
const reservarPlaza = async (datos, dia, quien) => conTablero(await reservas().reservar(datos, quien), dia);
const quitarReserva = async (id, dia, quien) => conTablero(await reservas().quitar(id, quien), dia);

// ── Incorporaciones ────────────────────────────────────────────────────────
// La alerta que no se va hasta aceptarla o rechazarla. Nace al dar de alta con
// vacante (ETT). Aceptar = auto-colocar en las plazas de la vacante, todo o
// nada; rechazar = queda en el banquillo y la vacante vuelve a Abierta.

const incorporaciones = async () => ({ incorporaciones: await inc.pendientes() });

/**
 * ACEPTAR: colocar al conductor en las plazas PROMETIDAS.
 *
 * TODO O NADA: `plan.guardar` va en una transacción, así que si una plaza ya no
 * existe no se escribe ninguna. Por eso la alerta se marca aceptada DESPUÉS de
 * colocar y no antes: si la colocación falla, sigue pendiente y se reintenta.
 *
 * El encargo —qué plazas, desde qué día— lo prepara `Seleccion/incorporaciones.repo`, que
 * es quien guarda la foto de la vacante. Colocar es escribir en el cuadrante, y
 * eso es de aquí: mientras lo hacía aquel, un repositorio compartido por
 * Selección y la ETT tenía dentro el repositorio del planificador.
 */
/**
 * COLOCAR sin resolver la alerta. Es lo que llama el alta con vacante para que
 * la plaza sea suya desde el minuto uno.
 *
 * No marca la incorporación como aceptada: sigue pendiente para que Tráfico
 * pueda rechazarla. Lo que deja escrito es que YA está dentro (`colocada_at`),
 * que es lo que el rechazo necesita saber para poder sacarla.
 *
 * Devuelve lo justo —no el tablero entero—: quien llama a esto es el alta, y
 * no tiene nada que pintar.
 */
async function colocarIncorporacion(id, dia, quien) {
  const encargo = await inc.encargoDeColocar(id, { desde: dia });
  if (!encargo.dia) throw new Error('No se sabe desde qué día colocarlo');
  const r = await plan.guardar([{ slots: encargo.slots }],
    { dia: encargo.dia, usuarioId: quien.usuarioId });
  await inc.marcarColocada(encargo.id, { desde: encargo.dia });
  const relevados = r.hechos.filter(h => h.que === 'coloca' && h.cerrada).length;
  console.log(`📌 [TABLERO] Incorporación ${id} COLOCADA al dar el alta ` +
    `(${encargo.slots.length} plaza(s) desde ${encargo.dia}` + (relevados ? `, ${relevados} relevado(s)` : '') + ')');
  return { ok: true, plazas: encargo.slots.length, desde: encargo.dia, relevados };
}

async function aceptarIncorporacion(id, dia, quien) {
  // SI YA ESTÁ DENTRO, ACEPTAR SOLO CONFIRMA. Volver a colocarla escribiría
  // encima de un cuadrante que a lo mejor ya se ha tocado a mano desde que
  // entró, y eso es pisar trabajo de Tráfico con una foto vieja.
  const viva = await inc.viva(id);
  if (viva.colocada_at) {
    await inc.marcarAceptada(id, { ...quien, vacanteId: viva.vacante_id });
    console.log(`✅ [TABLERO] Incorporación ${id} confirmada (ya estaba colocada)`);
    return conTablero({ ok: true, plazas: 0, desde: viva.colocada_desde || null,
      relevados: 0, hechos: [], yaEstaba: true }, dia || viva.colocada_desde || null);
  }

  const encargo = await inc.encargoDeColocar(id, { desde: dia });
  const r = await plan.guardar([{ slots: encargo.slots }],
    { dia: encargo.dia, usuarioId: quien.usuarioId });
  await inc.marcarAceptada(encargo.id, { ...quien, vacanteId: encargo.vacanteId });

  // Quién se quedó sin plaza al colocarlo: en un recambio, el que se va. Se
  // devuelve para poder decirlo en pantalla en vez de que se descubra solo.
  const relevados = r.hechos.filter(h => h.que === 'coloca' && h.cerrada).length;
  console.log(`✅ [TABLERO] Incorporación ${id} aceptada (${encargo.slots.length} plaza(s)` +
    (relevados ? `, ${relevados} relevado(s)` : '') + ')');
  return conTablero(
    { ok: true, plazas: encargo.slots.length, desde: encargo.dia, relevados, hechos: r.hechos },
    dia || encargo.dia);
}

/**
 * RECHAZAR: el conductor queda en el banquillo para colocarlo a mano y la
 * vacante vuelve a estar ABIERTA (a esa vacante nunca llegó a entrar nadie).
 */
async function rechazarIncorporacion(id, motivo, quien) {
  // RECHAZAR YA NO ES GRATIS. Si se colocó al dar el alta, esta persona está
  // dentro del cuadrante: rechazar tiene que SACARLA, o la vacante se reabre
  // con alguien todavía sentado en ella.
  //
  // Se vacían solo las plazas que sigue ocupando ÉL (lo comprueba
  // `encargoDeQuitar`), y va ANTES de resolver la alerta: si vaciar falla, la
  // alerta sigue pendiente y se puede reintentar, en vez de quedarse rechazada
  // con la persona dentro.
  const quitar = await inc.encargoDeQuitar(id);
  let sacadas = 0;
  if (quitar.slots.length) {
    await plan.guardar([{ slots: quitar.slots }], { dia: quitar.dia, usuarioId: quien.usuarioId });
    sacadas = quitar.slots.length;
  }
  const r = await inc.rechazar(id, { ...quien, motivo });
  console.log(`🚫 [TABLERO] Incorporación ${id} rechazada` +
    (sacadas ? ` · ${sacadas} plaza(s) liberada(s)` : ''));
  return { ...r, sacadas };
}

// ── El barrio del conductor ────────────────────────────────────────────────

/**
 * Editable desde la carta del cuadrante y el banquillo. Escribe `barrio`, NUNCA
 * `localidad` (ver la nota 5). Va por la puerta de Conductores.
 */
async function guardarBarrio(conductorId, barrio, quien) {
  const id = Number(conductorId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Falta el conductor');
  const limpio = String(barrio || '').trim().slice(0, 60);
  await conductores.actualizar(id, { barrio }, quien);
  console.log(`📍 [TABLERO] barrio del conductor ${id} = "${limpio}"`);
  return { barrio: limpio };
}

// ── LA PUERTA para los demás módulos ───────────────────────────────────────
// Solo lectura, y solo lo que de verdad piden: Control (el cockpit, el reporte
// 5-5, el Excel de turnos y la parrilla), Selección (el generador de vacantes) y
// el bot. Si alguno necesita algo más, se añade aquí y se ve en el commit.

/** Teléfono y localidad de cada conductor del cuadrante. */
const contactos = () => plan.contactos();

/** Quién sale hoy, agrupado. `GRUPOS_SALIDA` dice qué significa cada grupo. */
const salidasHoy = (...a) => plan.salidasHoy(...a);
const GRUPOS_SALIDA = plan.GRUPOS_SALIDA;

/** Las salidas de los próximos días, coche a coche. Para el Excel de turnos. */
const salidasPorCoche = (...a) => plan.salidasPorCoche(...a);

/**
 * Los eventos (modo eventos) que tocan unas fechas, con la condición de
 * f_cobertura: esos días las ausencias no quitan a nadie. [{ nombre, desde, hasta }]
 */
const eventosEntre = (desde, hasta) => eventos.queTocan(desde, hasta);

// ── Los turnos de UNA persona (14/12/2026, asistentes de IA) ────────────────
// Lo que pregunta la oficina («¿qué días trabaja X?») sin pedir el tablero de
// toda la flota. Las lecturas, en planificador.repo.turnosDe (el porqué de que
// no copie la regla de f_cobertura está allí).

/** El día siguiente de un 'AAAA-MM-DD', por el calendario (sin husos: Trampas conocidas). */
function diaSiguiente(iso) {
  const [a, m, d] = iso.split('-').map(Number);
  const t = new Date(Date.UTC(a, m - 1, d + 1));
  return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
}
/** 1 = lunes … 7 = domingo, sin la zona horaria del servidor. */
const isodow = iso => {
  const [a, m, d] = iso.split('-').map(Number);
  return ((new Date(Date.UTC(a, m - 1, d)).getUTCDay() + 6) % 7) + 1;
};
/** ¿Vale ese día? desde ≤ día ≤ hasta (sin hasta, para siempre). */
const vigenteEl = (x, dia) => x.desde <= dia && (!x.hasta || x.hasta >= dia);

/**
 * LOS TURNOS DE UNA PERSONA ENTRE DOS FECHAS, día a día. El estado de cada día,
 * en este orden:
 *   'trabaja'    sale en f_cobertura: turno, coche, plaza, cuadrante y zona
 *   'relevado'   le tocaba y un relevo le aparta ese día (plan_relevo)
 *   'ausente'    tiene una ausencia: la situación del planificador (Vacaciones…)
 *   'libra'      tiene plaza ese día, pero no le toca
 *   'sin_plaza'  ninguna plaza ese día
 * Va primero «trabaja» porque dentro de un evento la ausencia no quita a nadie
 * (db/104): ese día sale trabajando, con su ausencia al lado, como en el tablero.
 *
 * Las fechas, 'AAAA-MM-DD' que existan y en orden, las comprueba quien llama (y
 * el tope de días, que es suyo). null si no hay ficha con ese id, si es la
 * ficha de pruebas (db/281) o el centinela «(sin mapear)»: no son gente del
 * cuadrante.
 */
async function turnosDe({ conductorId, desde, hasta } = {}) {
  // La red, por si alguien llama sin comprobar: un rango al revés o de años
  // sería un bucle de días que nadie ha pedido.
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde || '') || !/^\d{4}-\d{2}-\d{2}$/.test(hasta || '') || hasta < desde
      || Date.parse(hasta) - Date.parse(desde) > 366 * 86400000) {
    throw new Error(`turnosDe: fechas AAAA-MM-DD, en orden y como mucho un año (llegó ${desde} – ${hasta})`);
  }
  const [r, vivos, evs] = await Promise.all([
    plan.turnosDe({ conductorId, desde, hasta }), plan.listarCuadrantes(), eventos.queTocan(desde, hasta),
  ]);
  if (!r || r.persona.es_prueba || r.persona.es_centinela) return null;
  // El número VIVO del cuadrante (se renumera 1..N), el que dice la gente.
  const numeroDe = new Map(vivos.map(c => [String(c.id), c.numero]));
  const dias = [];
  for (let d = desde; d <= hasta; d = diaSiguiente(d)) {
    const turnos = r.cobertura.filter(x => x.dia === d).map(x => ({
      turno: x.turno,
      matricula: x.matricula,
      plaza: x.rol === 'CT' ? `CT${x.orden_ct || ''}` : 'Fijo',
      cuadrante: x.cuadrante_id ? (numeroDe.get(String(x.cuadrante_id)) || null) : null,
      zona: x.zona || null,
    }));
    const relevos = r.relevos.filter(x => x.dia === d)
      .map(x => ({ turno: x.turno, matricula: x.matricula, entra: x.entra || null }));
    // Si se pisan dos, la que empezó la última (como quienCoche.repo.cuadrante).
    const ausencia = r.ausencias.filter(x => vigenteEl(x, d)).pop() || null;
    const estado = turnos.length ? 'trabaja'
      : relevos.length ? 'relevado'
        : ausencia ? 'ausente'
          : r.plazas.some(x => vigenteEl(x, d)) ? 'libra' : 'sin_plaza';
    // TodoTurno de verdad: el día y la noche DEL MISMO COCHE (como salidasPorCoche).
    const deDia = new Set(turnos.filter(t => t.turno === 'dia').map(t => t.matricula));
    const ev = evs.find(e => vigenteEl(e, d));
    dias.push({
      fecha: d, diaSemana: DIAS_LARGOS[isodow(d) - 1], estado, turnos,
      todoTurno: turnos.some(t => t.turno === 'noche' && deDia.has(t.matricula)),
      relevos,
      ausencia: ausencia ? { situacion: ausencia.etiqueta, desde: ausencia.desde, hasta: ausencia.hasta || null } : null,
      evento: ev ? ev.nombre : null,
    });
  }
  const { id, nombre, sede } = r.persona;
  return { conductor: { id, nombre, sede }, desde, hasta, dias, eventos: evs };
}

// ── Preparar un cambio sin hacerlo (15/12/2026, asistentes de IA) ───────────
// La IA prepara cada cambio del cuadrante y la persona lo confirma antes de que
// se haga (db/328). Para enseñarlo entero hace falta leer lo mismo que mira la
// escritura. TODO esto LEE: las reglas son las de colocar, cubrirAusencia,
// fijarDescanso y comprobarPlan (planificador.repo, bloque «Para preparar un
// cambio sin hacerlo»), no una copia. Lo que escribe es lo de siempre: guardar,
// cubrirAusencia, fijarDescanso… con los mismos argumentos que la pantalla.

/**
 * Un coche por su matrícula con sus seis plazas un día: quién lleva cada una
 * (con sus días si es de correturnos), quién la tiene escrita para más
 * adelante, si está reservada (y para quién), su descanso, si va sin
 * correturnos, su estado y el número VIVO de su cuadrante. null si no existe.
 */
async function cocheConPlazas({ matricula, dia } = {}) {
  const c = await plan.cocheConPlazas({ matricula, dia });
  if (!c) return null;
  const [vivos, reservadas] = await Promise.all([plan.listarCuadrantes(), reservas().abiertasPorPlaza()]);
  const cu = c.cuadranteId ? vivos.find(x => String(x.id) === String(c.cuadranteId)) : null;
  return {
    ...c,
    cuadrante: cu ? cu.numero : null,
    plazas: c.plazas.map(p => ({ ...p, reserva: reservadas.get(String(p.plazaId)) || null })),
  };
}

/** La persona a planificar: nombre, sede, si es de pruebas, su alta y su baja programada. null si no existe. */
const personaParaPlanificar = id => plan.personaParaPlanificar(id);

/** Las plazas que tiene una persona un día (lo que suelta si se la mueve). */
const plazasDe = (conductorId, dia) => plan.plazasDe(conductorId, dia);

/** Lo que colocar decide antes de escribir: { entra, rol, turnoId, hastaFinal, futuro, actual }. Lanza sus mismos errores. */
const comprobarColocar = (datos, opciones) => plan.comprobarColocar(datos, opciones);

/** Lo que cubrirAusencia decide antes de escribir: { rol, titular, ausencia, entra, sale, dias }. Lanza sus mismos errores. */
const comprobarCubrir = (datos, opciones) => plan.comprobarCubrir(datos, opciones);

/** Lo que fijarDescanso comprueba antes de escribir: { dia, dias, turnoId }. Lanza sus mismos errores. */
const comprobarDescanso = ({ vehiculoId, dias, dia, turno } = {}) => plan.comprobarDescanso(vehiculoId, dias, { dia, turno });

/** Las libranzas excepcionales de una persona que tocan unas fechas: [{ id, diaTrabaja, diaLibra }]. */
const libranzasExcepcionalesDe = (conductorId, desde, hasta) => plan.libranzasExcepcionalesDe(conductorId, desde, hasta);

/** Los relevos vivos (planificar a la fuerza) de unas fechas. */
const relevosEntre = (desde, hasta) => plan.relevosEntre(desde, hasta);

/** Por qué se aparta al del cuadrante al planificar a la fuerza: [{ codigo, etiqueta }]. */
const MOTIVOS_RELEVO = plan.MOTIVOS_RELEVO;

/** El lunes de la semana en la que cae ese día. */
const lunesDe = (...a) => plan.lunesDe(...a);

/**
 * Soltar y reponer una plaza. Las usa `eventos.repo` al abrir y cerrar un
 * evento; son escrituras del cuadrante, no lecturas, y por eso van con nombre
 * propio en vez de dejar el repositorio abierto.
 */
const liberarPlaza = (...a) => plan.liberarPlaza(...a);
const reponer = (...a) => plan.reponer(...a);

/**
 * EL REPASO DE LAS 05:10: cerrar los eventos que ya terminaron y reconciliar el
 * cuadrante contra la foto de antes, por si algo quedó torcido. Va justo
 * después de que muera el último turno de noche y antes de que nadie mire el
 * tablero.
 */
const repasarEventos = () => eventos.repasar();

// ── El fichaje (db/148) ─────────────────────────────────────────────────────
// Quién ficha su turno por WhatsApp se enciende AQUÍ, persona a persona, porque
// es donde Tráfico tiene a la gente delante. Las reglas —qué se bloquea, cuándo
// y a quién no— son del fichaje; aquí solo se pasan.
const fichaje = () => require('../../services/fichaje');
const fichajeEstado = () => fichaje().estadoParaPanel();
const fichajeConductor = ({ conductorId, activo } = {}, quien) => {
  if (!conductorId) throw new Error('Falta el conductor');
  return fichaje().activarConductor(conductorId, activo === true || activo === 'si', quien);
};
// Los motores cortados y soltarlos viven en /bloqueo-motor desde el 30/09/2026.

/** La parrilla en Excel (formato ANEXO), desde el cuadrante real. */
const parrilla = async dia => {
  const t = await plan.tablero({ dia });
  return Buffer.from(await require('./parrilla.excel').exportar(t));
};

module.exports = {
  paraLaPantalla, tablero,
  guardar, comprobar, quitarRelevo, cambiarCoche, reemplazarMatricula,
  fijarDescanso, sinCorreturnos, cubrirAusencia, libranzaExcepcional, borrarLibranzaExcepcional,
  cuadrantes, crearCuadrante, borrarCuadrante, anadirBloque, meterCoche, asignarCT,
  crearZona, editarZona, cambiarZonaCuadrante,
  eventoEstado, crearEvento, editarEvento, cancelarEvento, restaurarEvento, mensajeDeEvento,
  incorporaciones, colocarIncorporacion, aceptarIncorporacion, rechazarIncorporacion,
  candidatosReserva, reservarPlaza, quitarReserva,
  guardarBarrio,
  fichajeEstado, fichajeConductor,
  // La puerta
  contactos, salidasHoy, salidasPorCoche, lunesDe, parrilla, GRUPOS_SALIDA,
  turnosDe, eventosEntre,
  // Para preparar un cambio sin hacerlo (asistentes de IA): solo leen.
  cocheConPlazas, personaParaPlanificar, plazasDe, comprobarColocar, comprobarCubrir, comprobarDescanso,
  libranzasExcepcionalesDe, relevosEntre, MOTIVOS_RELEVO,

  liberarPlaza, reponer, repasarEventos,
};
