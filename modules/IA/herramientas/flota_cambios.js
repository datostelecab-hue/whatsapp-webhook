// ============================================================
// LAS HERRAMIENTAS DE LA IA QUE CAMBIAN COSAS: LA FLOTA (MCP, etapa 2, db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Lo que la gente de
// tráfico y del taller hace cada día con los coches, pedido a la IA:
//
//   · abrir_cerrar_puertas        la ficha del coche en Vehículos (y el bot)
//   · soltar_motor                Ciclo de bloqueo de motor → «Soltar el motor»
//   · cerrar_turno_de_coche       Ciclo de bloqueo de motor → «Cerrar el turno»
//   · cambiar_estado_coche        Vehículos → Editar → Estado
//   · apuntar_mantenimiento       Mantenimientos → «Apuntar»
//   · cambiar_intervalo_revision  Mantenimientos → la ficha del coche → intervalo
//   · anclar_odometro             Mantenimientos → la ficha del coche → ancla
//   · poner_cita_taller           Mantenimientos → Citas → «Nueva cita»
//   · cambiar_estado_cita_taller  Mantenimientos → Citas → «Estado» (anular, hecha…)
//   · avisar_cita_taller          Mantenimientos → Citas → «Avisar por WhatsApp»
//   · mover_inventario            Inventario → entrada, puesta en un coche, ajuste
//   · inventario_taller           (LEER) lo que hay en el almacén, para elegir
//   · subir_multa, identificar_multa, escalar_multa,
//     resolver_multa_por_descarte, anular_multa      Multas (Administración)
//   · multas_por_resolver, ver_multa                 (LEER) para elegir la multa
//                                                    y ver sus candidatos
//
// CÓMO. Cada una va en dos pasos (ver modules/IA/propuestas.service.js):
// `preparar` lo comprueba todo en solo lectura y devuelve el resumen que la
// persona confirma; `ejecutar` llama, ya confirmado, a la MISMA función de
// servicio que su pantalla, con la persona como autor. Nada se hace sin el «sí».
//
// LAS ÓRDENES AL COCHE (puertas y motor) son las únicas que salen del ERP, y van
// por la MISMA puerta que la pantalla, con todas sus reglas: quién (las puertas
// son del desarrollador o de quien tiene la llave '/puertas' dada a mano, el
// superadmin no por serlo), la sede del coche (el motor de Barcelona no se toca
// desde aquí), Mapon caído (no se manda nada), la fila de órdenes de cada coche
// (dos órdenes al mismo coche nunca salen a la vez) y MODO_PRUEBAS (en local y
// en el servidor de pruebas Mapon no recibe ninguna orden: lo frena
// services/modoPruebas.js, y lo prueban los tests de esta familia). `preparar`
// NUNCA habla con Mapon: lee el libro de la base (puertasOficina.comprobar,
// bloqueoMotor.comprobarSoltar/comprobarCierre). Lo que solo sabe Mapon (si el
// relé está cortado ahora, si tiene equipo) se comprueba al hacerlo.
//
// NO HAY «BLOQUEAR EL MOTOR». Ninguna pantalla de la oficina lo hace: el motor lo
// bloquea el conductor al terminar su turno, o el cierre de las 14 h con el
// coche detenido y el contacto quitado (docs/modulos/Ciclo de bloqueo de
// motor.md). Lo que la IA no puede hacer en pantalla tampoco lo hace aquí.
//
// LAS SEDES. Vehículos: las que ve la persona en su lista (Madrid; también
// Barcelona con acceso total o la llave '/vehiculos/sedes'). Mantenimientos y
// citas: las dos sedes, cada coche con las reglas de la suya (en Barcelona las
// citas son solo agenda, sin avisos). Inventario: la flota de Madrid, como la
// pantalla. Puertas: cualquier coche dado de alta, como la oficina en el bot.
'use strict';

const { fallo, dia: diaValido, hoyMadrid, normalizar, recortar } = require('./apoyo');
const vehiculos = require('../../Vehiculos/vehiculos.service');
const taller = require('../../Vehiculos/taller.service');
const citas = require('../../Vehiculos/citas.service');
const inventario = require('../../Vehiculos/inventario.service');
const facturas = require('../../Vehiculos/facturas.service');
const puertas = require('../../../services/puertasOficina');
const ciclo = require('../../BloqueoMotor/bloqueoMotor.service');
const multas = require('../../Administracion/multas.service');

const SEDE_MADRID = facturas.SEDE_POR_DEFECTO;
const NOMBRE_SEDE = { madrid: 'Madrid', barcelona: 'Barcelona' };
const DICE_PREPARA = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';

// ── Ayudas ──────────────────────────────────────────────────────────────────

const normMat = m => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const p2 = n => String(n).padStart(2, '0');
/** 123456 → «123.456» (sin depender del ICU: en es-ES 1234 sale sin punto). */
const miles = n => String(Math.round(Number(n))).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
/** 1234.5 → «1.234,50 €» (en céntimos, para que el redondeo no se coma un euro). */
const eur = n => { const c = Math.round(Math.abs(Number(n)) * 100); return `${Number(n) < 0 ? '-' : ''}${miles(Math.floor(c / 100))},${p2(c % 100)} €`; };
const cant = n => String(Math.round(Number(n) * 100) / 100).replace('.', ',');
/** 'AAAA-MM-DD' → 'dd/mm/aaaa' (es para la persona). */
const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
/** Un instante ISO → «dd/mm/aaaa hh:mm» en Madrid. */
function dmyHora(v) {
  if (!v) return '';
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(new Date(v)).map(x => [x.type, x.value]));
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
}
/** Un texto con tope, para que un motivo largo no se coma el resumen. */
const corto = (s, max) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};
const texto = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * Los errores de negocio de los servicios (un Error a secas con un texto para
 * la persona, o con status < 500) llegan a la IA tal cual; los de la base, los
 * de programación y la guarda de solo lectura, no: pueden llevar SQL o datos.
 */
function legible(e) {
  if (!e || e.paraLaIA) return e;
  const msg = String(e.message || '');
  const deNegocio = (e.constructor === Error && !e.code) || (e.status && e.status < 500);
  if (!deNegocio || /Solo lectura|\b(SELECT|INSERT|UPDATE|DELETE)\b|conBase/.test(msg)) return e;
  return fallo(msg.slice(0, 400));
}
const conLegible = async fn => { try { return await fn(); } catch (e) { throw legible(e); } };

/** La persona como la piden los servicios que firman: id y rol. */
const quienDe = quien => ({ usuarioId: quien.usuarioId, rol: quien.rol });

/** Las sedes que ve en Vehículos: Barcelona, con acceso total o '/vehiculos/sedes' (vehiculos.controller.sedesDe). */
const sedesQueVe = quien => facturas.sedesDe({ todasLasSedes: !!(quien.accesoTotal || quien.puede('/vehiculos/sedes')) });

/**
 * El coche VIVO de esa matrícula, en esas sedes (todas si no se dicen). Una
 * matrícula de otra sede se contesta como si no existiera.
 * → { id, matricula, sede, estado, estadoEtiqueta, modelo, conCan }
 */
async function cocheVivo(matricula, { sedes } = {}) {
  const mat = normMat(matricula);
  if (mat.length < 4) throw fallo('Escribe la matrícula entera (4 caracteres o más)');
  const filas = (await vehiculos.listar({ busca: mat, sedes, incluirBajas: true })).filter(f => normMat(f.matricula) === mat);
  const viva = filas.find(f => f.baja_at == null);
  if (!viva) {
    if (filas.length) throw fallo(`El ${mat} está dado de baja en Vehículos: no se le puede hacer nada`);
    const solo = Array.isArray(sedes) && sedes.length === 1 ? ` (con tus permisos ves la flota de ${NOMBRE_SEDE[sedes[0]] || sedes[0]})` : '';
    throw fallo(`La matrícula ${mat} no está en Vehículos${solo}`);
  }
  return {
    id: Number(viva.id), matricula: viva.matricula, sede: viva.sede || SEDE_MADRID,
    estado: viva.estado_operativo, estadoEtiqueta: viva.estado_etiqueta || viva.estado_operativo,
    modelo: viva.marca_modelo || '', conCan: viva.km_odometro_m != null,
  };
}

/** El taller: la misma regla que exigeApuntar (taller.puedeApuntar), en las dos sedes. */
async function exigirApuntar(quien) {
  if (!await taller.puedeApuntar(quienDe(quien))) throw fallo('No tienes permiso para apuntar en el taller (Mantenimientos · apuntar)');
}

/** La fila del semáforo de un coche (odómetro, intervalo, última revisión), de su sede. */
async function filaTaller(coche) {
  const [f] = (await taller.cuadro({ busca: coche.matricula, sedes: [coche.sede] })).filter(x => x.id === coche.id);
  return f || null;
}

const matriculaProp = {
  type: 'string', minLength: 4, maxLength: 15,
  description: 'Matrícula del coche (se quitan espacios y guiones).',
};

// ════════════════════════════════════════════════════════════════════════════
// PUERTAS
// ════════════════════════════════════════════════════════════════════════════

/** La persona como la pide puertasOficina (su `puede` mira el rol y las llaves de verdad). */
const usuarioPuertas = quien => ({ id: quien.usuarioId, rol: quien.rol, nombre: quien.nombre, apellidos: '' });

const abrirCerrarPuertas = {
  nombre: 'abrir_cerrar_puertas',
  titulo: 'Abrir o cerrar las puertas de un coche',
  descripcion:
    'Abre o cierra las puertas de un coche por su matrícula, con la misma orden que el botón de puertas de la ficha del coche en '
    + 'Vehículos y que el bot: va a Mapon, al equipo de esa matrícula, en la fila de órdenes del coche. Solo el rol desarrollador o '
    + 'quien tiene la llave de puertas dada a mano (el superadmin NO por serlo). Coches dados de alta de cualquier sede. Si alguien lleva '
    + 'el coche vinculado, se dice. Al hacerse, «hecho» quiere decir que Mapon ACEPTÓ la orden, no que el coche la haya hecho: si no '
    + 'responde, se prepara otra vez. Con Mapon caído no se manda nada. ' + DICE_PREPARA,
  ruta: ['POST', '/puertas/api/orden'],
  escribe: true,
  coste: 'bajo',
  // La llave '/puertas' se da persona a persona y el superadmin no la tiene por
  // serlo (puertasOficina.puede). Aquí no se pueden leer sus llaves sin esperar:
  // se ofrece al desarrollador y a quien la pantalla deja, y `preparar` mira la
  // regla exacta del servicio antes de nada (y `orden` otra vez al hacerlo).
  puedeUsar: q => q.rol === 'desarrollador' || q.puede('/puertas/api/orden', 'POST'),
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      accion: { type: 'string', enum: ['abrir', 'cerrar'], description: '«abrir» o «cerrar» las puertas.' },
    },
    required: ['matricula', 'accion'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const abrir = args.accion === 'abrir';
    const c = await conLegible(() => puertas.comprobar({ matricula: args.matricula, abrir }, usuarioPuertas(quien)));
    if (!c.maponDisponible) {
      throw fallo('Mapon no está disponible ahora mismo (problema de un proveedor externo): la orden no saldría. Comunícate con Tráfico o vuelve a intentarlo en unos minutos.');
    }
    const mat = c.vehiculo.matricula;
    const lleva = c.lleva && c.lleva.nombre ? c.lleva.nombre : null;
    return {
      resumen: `${abrir ? 'Abrir' : 'Cerrar'} las puertas del ${mat}${lleva ? ` (lo lleva vinculado ${corto(lleva, 60)})` : ''}: manda la orden al coche por Mapon.`,
      detalle: {
        matricula: mat, accion: abrir ? 'abrir' : 'cerrar', llevaVinculado: lleva,
        aviso: 'Mapon solo confirma que acepta la orden, no que el coche la haga.',
      },
      datos: { matricula: mat, abrir },
    };
  },
  async ejecutar(datos, quien) {
    const r = await conLegible(() => puertas.orden({ matricula: datos.matricula, abrir: datos.abrir }, usuarioPuertas(quien)));
    // Una orden que no salió (o que Mapon no aceptó) no es un cambio hecho: la
    // propuesta queda fallida con el porqué, y para repetirla se prepara otra.
    if (!r.ok) throw fallo(`${r.titulo}. ${r.texto}`);
    return { hecho: r.texto, matricula: datos.matricula, accion: datos.abrir ? 'abrir' : 'cerrar', llevaVinculado: r.lleva || null };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// EL CICLO DE BLOQUEO DE MOTOR
// ════════════════════════════════════════════════════════════════════════════

const ULTIMA_ORDEN = { bloquear: ['Motor bloqueado', 'No se pudo bloquear'], soltar: ['Motor suelto', 'No se pudo soltar'] };
function textoUltimaOrden(o) {
  if (!o) return null;
  const [si, no] = ULTIMA_ORDEN[o.accion] || [o.accion, `${o.accion} (no se pudo)`];
  return `${o.hecho ? si : no} el ${dmyHora(o.cuando)} (${o.quien})`;
}

const soltarMotor = {
  nombre: 'soltar_motor',
  titulo: 'Soltar el motor de un coche',
  descripcion:
    'Suelta (libera) el corte de motor de un coche de Madrid y lo saca del ciclo de bloqueo, como «Soltar el motor» en Ciclo de '
    + 'bloqueo de motor: es lo que hace Tráfico con el coche que se queda en el taller o que alguien tiene que coger sin turno. No se '
    + 'vuelve a bloquear hasta que alguien empiece y termine un turno en él. Pide el motivo (queda escrito con la persona). Manda la '
    + 'orden a Mapon; soltar nunca deja a nadie tirado. NO bloquea motores (eso solo lo hacen los conductores al terminar su turno y el '
    + 'cierre de las 14 h). Un coche de Barcelona se rechaza (su motor se lleva desde Mapon), y uno que alguien lleva en turno también '
    + '(como en la pantalla: su motor ya está suelto; si se olvidó de cerrar, primero cerrar_turno_de_coche). Antes de confirmar enseña lo que dice el '
    + 'libro del coche (quién lo tiene en turno, la última orden); el relé de ahora solo lo sabe Mapon y se mira al hacerlo. ' + DICE_PREPARA,
  ruta: ['POST', '/bloqueo-motor/api/soltar'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      motivo: { type: 'string', minLength: 3, maxLength: 300, description: 'Por qué se suelta (p. ej. «se queda en el taller»). Queda escrito.' },
    },
    required: ['matricula', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = texto(args.motivo, 300);
    const coche = await cocheVivo(args.matricula);
    const c = await conLegible(() => ciclo.comprobarSoltar({ matricula: coche.matricula, motivo }, quienDe(quien)));
    // La pantalla no ofrece «Soltar» a un coche en turno (su motor ya está suelto
    // mientras alguien lo lleva): aquí tampoco. Si se olvidó de cerrarlo, primero
    // cerrar_turno_de_coche.
    if (c.turno) {
      throw fallo(`${c.turno.nombre} tiene el ${coche.matricula} en ${c.turno.tipo === 'viaje' ? 'un viaje' : 'turno'} desde el ${dmyHora(c.turno.inicio)}: `
        + 'el motor ya está suelto mientras lo lleva y no hay nada que soltar. Si se olvidó de cerrar al entregarlo, ciérrale el turno (cerrar_turno_de_coche) y después suéltalo.');
    }
    const avisos = [];
    if (!c.ultimaOrden) avisos.push('El libro no tiene ninguna orden de motor de este coche: puede que no esté en el ciclo.');
    return {
      resumen: `Soltar el motor del ${coche.matricula} (motivo: «${corto(motivo, 90)}»): manda a Mapon la orden de liberar el corte y el coche `
        + 'sale del ciclo de bloqueo hasta que alguien empiece y termine un turno en él.',
      detalle: {
        matricula: coche.matricula,
        ultimaOrden: textoUltimaOrden(c.ultimaOrden),
        historia: c.historia.map(h => ({ cuando: dmyHora(h.cuando), que: h.que, quien: h.quien })),
        avisos,
      },
      datos: { matricula: coche.matricula, motivo },
    };
  },
  async ejecutar(datos, quien) {
    const r = await conLegible(() => ciclo.soltar({ matricula: datos.matricula, motivo: datos.motivo }, quienDe(quien)));
    // `soltarCoche` apunta la orden en el libro salga como salga. Si Mapon no la
    // hizo, el cambio no está hecho: la propuesta queda fallida con el porqué.
    if (!r.hecho) throw fallo(`No se ha podido soltar el motor del ${r.matricula}: ${r.motivo || 'sin respuesta'}. Queda apuntado en su ficha del ciclo.`);
    return { hecho: r.yaEstaba ? `El ${r.matricula} ya tenía el motor suelto: queda fuera del ciclo.` : `Motor del ${r.matricula} suelto: queda fuera del ciclo.`, matricula: r.matricula };
  },
};

const cerrarTurnoDeCoche = {
  nombre: 'cerrar_turno_de_coche',
  titulo: 'Cerrar el turno de quien se olvidó al entregar el coche',
  descripcion:
    'Cierra el turno (o el viaje) que alguien dejó abierto en un coche al entregárselo a otro, a la hora de la entrega, como «Cerrar el '
    + 'turno» en Ciclo de bloqueo de motor. NO toca el motor (el coche puede ir rodando con el compañero). Queda «auto-cerrado» con la '
    + 'nota «Cerrado desde el ERP por <persona>: motivo», y la persona deja de ser el conductor del coche en Mapon. Pide el día y la hora '
    + 'de la entrega en hora de Madrid (no futura, no antes de que empezara ni antes de su «Entregar coche»; BOLT dice cuándo terminó su '
    + 'último tramo) y el motivo. Lo puede usar quien puede soltar motores. ' + DICE_PREPARA,
  ruta: ['POST', '/bloqueo-motor/api/cerrar-turno'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      dia: { type: 'string', format: 'date', description: 'Día de la entrega, AAAA-MM-DD (hora de Madrid).' },
      hora: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Hora de la entrega, hh:mm (hora de Madrid).' },
      motivo: { type: 'string', minLength: 3, maxLength: 300, description: 'Por qué se cierra (p. ej. «se olvidó al entregarlo al compañero»).' },
    },
    required: ['matricula', 'dia', 'hora', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const motivo = texto(args.motivo, 300);
    const dia = diaValido(args.dia, 'dia');
    const hora = String(args.hora).trim().padStart(5, '0');
    const c = await conLegible(() => ciclo.comprobarCierre({ matricula: args.matricula, dia, hora, motivo }, quienDe(quien)));
    const que = c.turno.tipo === 'viaje' ? 'el viaje' : 'el turno';
    return {
      resumen: `Cerrar ${que} de ${corto(c.turno.nombre, 60)} en el ${c.matricula} a las ${hora} del ${dmy(dia)} (lo empezó el ${dmyHora(c.turno.inicio)}), `
        + 'sin tocar el motor, y quitarlo como conductor del coche en Mapon.',
      detalle: {
        matricula: c.matricula, quien: c.turno.nombre, tipo: c.turno.tipo,
        empezo: dmyHora(c.turno.inicio), entregarCochePulsado: c.turno.relevo ? dmyHora(c.turno.relevo) : null,
        entrega: `${dmy(dia)} ${hora}`, motivo,
      },
      // El turno que se enseñó: si al confirmar el abierto es otro, no se cierra.
      datos: { matricula: c.matricula, dia, hora, motivo, turnoId: c.turno.id, nombre: c.turno.nombre },
    };
  },
  async ejecutar(datos, quien) {
    // Primero, que el turno abierto siga siendo el que la persona vio: entre
    // preparar y confirmar pudo cerrarlo él y abrir otro un compañero. Las reglas
    // de la entrega las vuelve a mirar cerrarTurno.
    const g = await conLegible(() => ciclo.cicloGuardado(datos.matricula));
    if (!g.turno || g.turno.id !== datos.turnoId) {
      throw fallo(`El turno abierto del ${datos.matricula} ya no es el de ${datos.nombre}`
        + `${g.turno ? ` (ahora lo tiene ${g.turno.nombre})` : ' (ya no hay ninguno abierto)'}: no se ha cerrado nada. Prepáralo otra vez si hace falta.`);
    }
    const r = await conLegible(() => ciclo.cerrarTurno(
      { matricula: datos.matricula, dia: datos.dia, hora: datos.hora, motivo: datos.motivo },
      { usuarioId: quien.usuarioId, nombre: quien.nombre }));
    return { hecho: `Turno de ${r.nombre} en el ${r.matricula} cerrado a las ${datos.hora} del ${dmy(datos.dia)}${r.km != null ? ` (${miles(r.km)} km)` : ''}.` };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// VEHÍCULOS: EL ESTADO DEL COCHE
// ════════════════════════════════════════════════════════════════════════════

const cambiarEstadoCoche = {
  nombre: 'cambiar_estado_coche',
  titulo: 'Cambiar el estado de un coche',
  descripcion:
    'Cambia el estado de un coche en Vehículos (Operativo, Reservado, Transporte, En taller, Siniestro, Baja, Emergencia, Policía…), como '
    + '«Editar» en su ficha: abre el estado nuevo en su historial desde hoy, con la persona. El estado decide si el coche sale en el '
    + 'cuadrante y la cobertura (el resumen lo dice). No da de baja el coche (eso es otra cosa: no la hace la IA) ni cambia zona ni sede. '
    + 'Los coches que ve la persona en su lista de Vehículos: Madrid, y Barcelona con su llave; en Barcelona el estado «Baja» es la '
    + 'convención de la sede para que el cuadrante de Madrid no lo ofrezca. ' + DICE_PREPARA,
  ruta: ['PUT', '/vehiculos/api/vehiculo/:id'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      estado: { type: 'string', minLength: 1, maxLength: 40, description: 'El estado nuevo: su código (O, R, T, X, S, B, E, P) o su nombre («En taller», «Operativo»…).' },
    },
    required: ['matricula', 'estado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const coche = await cocheVivo(args.matricula, { sedes: sedesQueVe(quien) });
    const estados = await vehiculos.estadosVehiculo();
    const pedido = normalizar(args.estado);
    const nuevo = estados.find(e => normalizar(e.codigo) === pedido) || estados.find(e => normalizar(e.etiqueta) === pedido);
    if (!nuevo) throw fallo(`«${corto(args.estado, 40)}» no es un estado de coche. Los que hay: ${estados.map(e => `${e.codigo} (${e.etiqueta})`).join(', ')}`);
    const antes = estados.find(e => e.codigo === coche.estado) || { codigo: coche.estado, etiqueta: coche.estadoEtiqueta };
    if (nuevo.codigo === coche.estado) throw fallo(`El ${coche.matricula} ya está «${nuevo.etiqueta}»: no hay nada que cambiar`);
    const efectos = [];
    if (antes.visible_cobertura && !nuevo.visible_cobertura) efectos.push('deja de salir en el cuadrante y la cobertura');
    if (!antes.visible_cobertura && nuevo.visible_cobertura) efectos.push('vuelve a salir en el cuadrante y la cobertura');
    const avisos = [];
    if (coche.sede !== SEDE_MADRID && nuevo.visible_cobertura) {
      avisos.push('Es un coche de Barcelona: con un estado que sale en la cobertura aparecerá en el cuadrante de MADRID. La convención de Barcelona es «Baja» sin fecha de baja.');
      efectos.push('OJO: es de Barcelona y saldrá en el cuadrante de Madrid');
    }
    return {
      resumen: `Cambiar el estado del ${coche.matricula} de «${antes.etiqueta}» a «${nuevo.etiqueta}»${efectos.length ? `: ${efectos.join('; ')}` : ''}.`,
      detalle: {
        matricula: coche.matricula, sede: NOMBRE_SEDE[coche.sede] || coche.sede, modelo: coche.modelo,
        antes: antes.etiqueta, despues: nuevo.etiqueta, operativoDespues: !!nuevo.es_operativo, enCoberturaDespues: !!nuevo.visible_cobertura,
        avisos,
      },
      datos: { vehiculoId: coche.id, matricula: coche.matricula, estado: nuevo.codigo, etiqueta: nuevo.etiqueta, antes: coche.estado },
    };
  },
  async ejecutar(datos, quien) {
    // Lo mismo que «Guardar» en la ficha, con solo el estado: lo demás no se
    // manda y vehiculos.repo.actualizar no lo toca.
    await conLegible(() => vehiculos.actualizar(datos.vehiculoId, { estado: datos.estado }, quien.usuarioId));
    return { hecho: `El ${datos.matricula} está ahora «${datos.etiqueta}».` };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// MANTENIMIENTOS (TALLER)
// ════════════════════════════════════════════════════════════════════════════

const TIPOS = taller.TIPOS || [];
const etiquetaTipo = c => ((TIPOS.find(t => t.codigo === c) || {}).etiqueta || c);

const apuntarMantenimiento = {
  nombre: 'apuntar_mantenimiento',
  titulo: 'Apuntar un mantenimiento en un coche',
  descripcion:
    'Apunta a mano un paso por taller de un coche (revisión, aceite, frenos, neumáticos, ITV, avería…), como «Apuntar» en Mantenimientos. '
    + 'Una «revisión» apuntada a mano es la que cuenta como última revisión y pone a cero el semáforo de km; los demás tipos quedan en su '
    + 'historial sin mover el semáforo. Pide el km del cuadro o la fecha (al menos uno); el km no puede pasar del odómetro de hoy más '
    + '2.000. Coste en euros sin IVA. Coches vivos de Madrid y de Barcelona (cada uno en su Mantenimientos). Exige la llave de apuntar en '
    + 'el taller. No sube facturas ni pone piezas del inventario (para eso, mover_inventario). ' + DICE_PREPARA,
  ruta: ['POST', '/taller/api/mantenimiento'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      tipo: { type: 'string', enum: TIPOS.map(t => t.codigo), description: `Qué se le hizo: ${TIPOS.map(t => `${t.codigo} (${t.etiqueta})`).join(', ')}.` },
      fecha: { type: 'string', format: 'date', description: 'Día del mantenimiento, AAAA-MM-DD.' },
      km: { type: 'integer', minimum: 0, maximum: 2000000, description: 'Km del cuadro ese día.' },
      taller: { type: 'string', maxLength: 120, description: 'Taller donde se hizo (opcional).' },
      coste: { type: 'number', minimum: 0, maximum: 1000000, description: 'Coste en euros sin IVA (opcional).' },
      descripcion: { type: 'string', maxLength: 500, description: 'Qué se hizo, en pocas palabras (opcional).' },
    },
    required: ['matricula', 'tipo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const coche = await cocheVivo(args.matricula);
    const fecha = args.fecha ? diaValido(args.fecha, 'fecha') : null;
    const km = args.km == null ? null : Number(args.km);
    if (km == null && !fecha) throw fallo('Hace falta al menos el km o la fecha');
    const f = await filaTaller(coche);
    const odometro = f && f.odometro != null ? Number(f.odometro) : null;
    // La misma regla que taller.repo.registrar: no por encima del odómetro de hoy
    // (con el margen de que la lectura del GPS vaya con horas de retraso).
    if (km != null && odometro != null && km > odometro + 2000) {
      throw fallo(`${coche.matricula} marca ${miles(odometro)} km y estás apuntando ${miles(km)}. Revisa el dato.`);
    }
    const tipo = TIPOS.find(t => t.codigo === args.tipo);
    const coste = args.coste == null ? null : Math.round(Number(args.coste) * 100) / 100;
    const tallerTxt = texto(args.taller, 120) || null;
    const descripcion = texto(args.descripcion, 500) || null;
    const cuando = [fecha ? `del ${dmy(fecha)}` : null, km != null ? `a ${miles(km)} km` : null].filter(Boolean).join(' ');
    const extra = [tallerTxt ? corto(tallerTxt, 40) : null, coste != null ? eur(coste) : null].filter(Boolean).join(', ');
    const efecto = tipo.cuenta
      ? (km != null ? 'cuenta como última revisión y pone a cero el semáforo de km' : 'cuenta como última revisión, pero sin km el semáforo no se puede medir desde ella')
      : 'queda en su historial (no mueve el semáforo de revisión)';
    const avisos = [];
    if (fecha && fecha > hoyMadrid()) avisos.push(`La fecha (${dmy(fecha)}) es de un día que aún no ha llegado.`);
    if (odometro == null) avisos.push('El coche no tiene odómetro en el ERP: no se ha podido comprobar el km contra él.');
    return {
      resumen: `Apuntar en el ${coche.matricula} ${tipo.cuenta ? 'una revisión' : `un mantenimiento de «${tipo.etiqueta}»`} ${cuando}${extra ? ` (${extra})` : ''}: ${efecto}.`,
      detalle: {
        matricula: coche.matricula, sede: NOMBRE_SEDE[coche.sede] || coche.sede, tipo: tipo.etiqueta, fecha, km,
        taller: tallerTxt, costeSinIva: coste, descripcion, odometroHoy: odometro,
        ultimaRevision: f && f.revisionKm != null ? { km: f.revisionKm, fecha: f.revisionFecha } : null, avisos,
      },
      datos: {
        vehiculoId: coche.id, matricula: coche.matricula, sede: coche.sede, tipo: tipo.codigo, fecha, km,
        taller: tallerTxt, coste: coste == null ? null : coste.toFixed(2).replace('.', ','), descripcion,
      },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    const r = await conLegible(() => taller.registrar({
      vehiculoId: datos.vehiculoId, tipo: datos.tipo, fecha: datos.fecha, km: datos.km,
      taller: datos.taller, coste: datos.coste, descripcion: datos.descripcion,
    }, { usuarioId: quien.usuarioId, sedes: [datos.sede] }));
    return { hecho: `Apuntado en el ${datos.matricula}: ${etiquetaTipo(datos.tipo)}.`, mantenimientoId: Number(r.id) };
  },
};

const cambiarIntervaloRevision = {
  nombre: 'cambiar_intervalo_revision',
  titulo: 'Cambiar cada cuántos km toca revisión a un coche',
  descripcion:
    'Cambia cada cuántos km le toca revisión a UN coche (entre 1.000 y 200.000), o lo devuelve al intervalo general de la flota, como en '
    + 'la ficha del coche de Mantenimientos. El semáforo de revisión se recalcula con él. Exige la llave de apuntar en el taller. '
    + DICE_PREPARA,
  ruta: ['POST', '/taller/api/intervalo'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      km: { type: 'integer', minimum: 1000, maximum: 200000, description: 'Cada cuántos km toca revisión a este coche.' },
      volver_al_general: { type: 'boolean', description: 'true para quitarle el intervalo propio y volver al general de la flota (sin km).' },
    },
    required: ['matricula'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const general = args.volver_al_general === true;
    if (general === (args.km != null)) throw fallo('Di el intervalo en km o «volver_al_general», una de las dos cosas');
    const coche = await cocheVivo(args.matricula);
    const f = await filaTaller(coche);
    const nuevo = general ? Number(taller.INTERVALO) : Number(args.km);
    if (f && ((general && !f.intervaloPropio) || (!general && f.intervaloPropio && Number(f.intervalo) === nuevo))) {
      throw fallo(`El ${coche.matricula} ya tiene ese intervalo (${miles(f.intervalo)} km${f.intervaloPropio ? '' : ', el general'}): no hay nada que cambiar`);
    }
    const antes = f ? `${miles(f.intervalo)} km${f.intervaloPropio ? '' : ' (el general)'}` : 'el que tenga';
    return {
      resumen: `Cambiar el intervalo de revisión del ${coche.matricula} de ${antes} a ${miles(nuevo)} km${general ? ' (el general de la flota)' : ''}: el semáforo de km se recalcula con él.`,
      detalle: {
        matricula: coche.matricula, antes: f ? { km: f.intervalo, propio: !!f.intervaloPropio } : null, despues: { km: nuevo, general },
        kmDesdeLaRevision: f ? f.desde : null,
      },
      datos: { vehiculoId: coche.id, matricula: coche.matricula, sede: coche.sede, km: general ? null : nuevo },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    const r = await conLegible(() => taller.intervalo({ vehiculoId: datos.vehiculoId, km: datos.km }, { sedes: [datos.sede] }));
    return { hecho: `El ${datos.matricula} pasa revisión cada ${miles(r.intervalo)} km.` };
  },
};

const anclarOdometro = {
  nombre: 'anclar_odometro',
  titulo: 'Anclar el odómetro de un coche sin CAN',
  descripcion:
    'Apunta los km que marca el cuadro de un coche cuyo equipo de Mapon NO lee el odómetro (sin CAN), como el ancla de la ficha de '
    + 'Mantenimientos: desde ahí el ERP le suma lo que recorra el GPS. Un coche que ya da su odómetro por el CAN se rechaza. Exige la '
    + 'llave de apuntar en el taller. ' + DICE_PREPARA,
  ruta: ['POST', '/taller/api/ancla'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      km: { type: 'integer', minimum: 0, maximum: 2000000, description: 'Km que marca el cuadro ahora.' },
      nota: { type: 'string', maxLength: 200, description: 'Quién lo leyó o de dónde sale (opcional).' },
    },
    required: ['matricula', 'km'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const coche = await cocheVivo(args.matricula);
    // La misma regla que taller.repo.anclar, sobre el mismo campo.
    if (coche.conCan) throw fallo(`${coche.matricula} ya da su odómetro por el CAN: no hace falta anclarlo a mano`);
    const f = await filaTaller(coche);
    const km = Number(args.km);
    const nota = texto(args.nota, 200) || null;
    const avisos = [];
    if (f && f.odometro != null && Math.abs(km - Number(f.odometro)) > 20000) {
      avisos.push(`El ERP le calculaba ${miles(f.odometro)} km: ${miles(Math.abs(km - Number(f.odometro)))} de diferencia. Comprueba la lectura.`);
    }
    return {
      resumen: `Anclar el odómetro del ${coche.matricula} en ${miles(km)} km (leído del cuadro): desde ahí el ERP le suma lo que recorra el GPS.`,
      detalle: { matricula: coche.matricula, km, nota, odometroAntes: f ? f.odometro : null, fuenteAntes: f ? f.odometroFuente : null, avisos },
      datos: { vehiculoId: coche.id, matricula: coche.matricula, sede: coche.sede, km, nota },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    const r = await conLegible(() => taller.anclar({ vehiculoId: datos.vehiculoId, km: datos.km, nota: datos.nota },
      { usuarioId: quien.usuarioId, sedes: [datos.sede] }));
    return { hecho: `Odómetro del ${datos.matricula} anclado en ${miles(datos.km)} km${r.seguira ? '' : ' (sin GPS que le sume: se queda fijo)'}.` };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// CITAS DEL TALLER
// ════════════════════════════════════════════════════════════════════════════
// Poner y cambiar citas van por '/taller/api/citas…', que el catálogo resuelve
// a '/taller' (mirar): el candado de verdad es exigeApuntar en el controlador.
// Por eso `puedeUsar` pide la llave de apuntar y `preparar` la regla exacta.
const puedeApuntarEnTaller = q => q.puede('/taller/apuntar');

/** La cita de ese coche ese día (una por coche y día), de la sede del coche. */
async function citaDe(coche, fecha) {
  const r = await citas.lista({ desde: fecha, hasta: fecha, sede: coche.sede });
  return (r.citas || []).find(c => Number(c.vehiculo_id) === coche.id) || null;
}

const ESTADOS_CITA = Object.fromEntries((citas.ESTADOS || []).map(e => [e.codigo, e.etiqueta]));

const ponerCitaTaller = {
  nombre: 'poner_cita_taller',
  titulo: 'Poner una cita del taller',
  descripcion:
    'Pone a mano una cita del taller a un coche vivo (día y hora), como «Nueva cita» en Mantenimientos: las mismas reglas que una fila del '
    + 'Excel del taller. Un coche tiene una cita por día: si ya tiene una ese día se rechaza, salvo que esté anulada, que se recupera con '
    + 'la hora nueva (así se le cambia la hora a una cita: anularla y volver a ponerla). En MADRID, dos días antes el sistema avisa SOLO '
    + 'por WhatsApp a quien lleve el coche ese turno (plantilla que cobra Meta) y Control la confirma; las de mañana u hoy no se avisan '
    + 'solas. En BARCELONA es solo agenda: sin avisos. Exige la llave de apuntar en el taller. ' + DICE_PREPARA,
  ruta: ['POST', '/taller/api/citas'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: puedeApuntarEnTaller,
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      fecha: { type: 'string', format: 'date', description: 'Día de la cita, AAAA-MM-DD (hoy o después).' },
      hora: { type: 'string', pattern: '^\\d{1,2}[:.]\\d{2}$', description: 'Hora de la cita, hh:mm.' },
      nota: { type: 'string', maxLength: 300, description: 'Para qué es o qué taller (opcional).' },
    },
    required: ['matricula', 'fecha', 'hora'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const coche = await cocheVivo(args.matricula);
    const fecha = diaValido(args.fecha, 'fecha');
    if (fecha < hoyMadrid()) throw fallo('Ese día ya pasó');
    let hora;
    try { hora = citas.horaDe(args.hora); } catch (e) { throw fallo(`La hora: ${e.message}`); }
    const nota = texto(args.nota, 300);
    const antes = await citaDe(coche, fecha);
    if (antes && antes.estado !== 'anulada') {
      throw fallo(`El ${coche.matricula} ya tiene cita el ${dmy(fecha)} a las ${antes.hora} (${(ESTADOS_CITA[antes.estado] || antes.estado).toLowerCase()}). `
        + 'Un coche tiene una cita por día: si cambia la hora, anúlala (cambiar_estado_cita_taller) y vuelve a ponerla.');
    }
    const agenda = coche.sede !== SEDE_MADRID;
    const aviso = agenda ? '' : citas.cuandoSeAvisa(fecha);
    const sumar = (iso, n) => citas.sumarDias(iso, n);
    const diasHasta = Math.round((Date.parse(`${fecha}T12:00:00Z`) - Date.parse(`${hoyMadrid()}T12:00:00Z`)) / 86400000);
    let efecto;
    if (agenda) efecto = `${NOMBRE_SEDE[coche.sede] || coche.sede}: solo agenda, sin avisos`;
    else if (diasHasta >= citas.DIAS_ANTES) efecto = `el ${dmy(sumar(fecha, -citas.DIAS_ANTES))} el sistema avisará por WhatsApp a quien lo lleve (plantilla que cobra Meta)`;
    else efecto = 'es para hoy o mañana: el sistema no avisa solo';
    return {
      resumen: `${antes ? 'Recuperar la cita anulada del' : 'Poner cita de taller al'} ${coche.matricula} el ${dmy(fecha)} a las ${hora}${nota ? ` («${corto(nota, 50)}»)` : ''}: ${efecto}.`,
      detalle: {
        matricula: coche.matricula, sede: NOMBRE_SEDE[coche.sede] || coche.sede, fecha, hora, nota: nota || null,
        recuperaAnulada: !!antes, comoSeAvisa: agenda ? 'Barcelona: solo agenda.' : aviso,
      },
      datos: { vehiculoId: coche.id, matricula: coche.matricula, sede: coche.sede, fecha, hora, nota },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    const r = await conLegible(() => citas.crear({ vehiculoId: datos.vehiculoId, fecha: datos.fecha, hora: datos.hora, nota: datos.nota },
      { usuarioId: quien.usuarioId }, { sede: datos.sede }));
    return { hecho: `Cita del ${r.matricula} puesta el ${dmy(r.fecha)} a las ${r.hora}${r.repuesta ? ' (estaba anulada)' : ''}.`, aviso: r.aviso || null };
  },
};

const cambiarEstadoCitaTaller = {
  nombre: 'cambiar_estado_cita_taller',
  titulo: 'Cambiar el estado de una cita del taller (anular, hecha…)',
  descripcion:
    'Cambia el estado de la cita del taller de un coche un día, como «Estado» en las citas de Mantenimientos: «anulada» (para quitarla o '
    + 'cambiarle la hora: anular y volver a ponerla), «hecha», «no_presentado» o «pendiente». Anular o «no se presentó» piden el motivo '
    + '(queda escrito). La cita se busca por matrícula y día (un coche tiene una por día). No avisa a nadie. Exige la llave de apuntar en '
    + 'el taller. ' + DICE_PREPARA,
  ruta: ['POST', '/taller/api/citas/:id/estado'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: puedeApuntarEnTaller,
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      fecha: { type: 'string', format: 'date', description: 'Día de la cita, AAAA-MM-DD.' },
      estado: { type: 'string', enum: Object.keys(ESTADOS_CITA), description: 'El estado nuevo: anulada, hecha, no_presentado o pendiente.' },
      nota: { type: 'string', maxLength: 300, description: 'El motivo (obligatorio para anulada y no_presentado: 3 letras o más).' },
    },
    required: ['matricula', 'fecha', 'estado'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const coche = await cocheVivo(args.matricula);
    const fecha = diaValido(args.fecha, 'fecha');
    const nota = texto(args.nota, 300);
    if (['anulada', 'no_presentado'].includes(args.estado) && nota.length < 3) throw fallo('Di por qué: queda escrito');
    const c = await citaDe(coche, fecha);
    if (!c) throw fallo(`El ${coche.matricula} no tiene cita del taller el ${dmy(fecha)}`);
    if (c.estado === args.estado) throw fallo(`La cita del ${coche.matricula} del ${dmy(fecha)} ya está «${ESTADOS_CITA[c.estado]}»`);
    const verbo = { anulada: 'Anular', hecha: 'Marcar como hecha', no_presentado: 'Marcar «no se presentó» en', pendiente: 'Volver a dejar pendiente' }[args.estado];
    return {
      resumen: `${verbo} la cita del taller del ${coche.matricula} del ${dmy(fecha)} a las ${c.hora}${nota ? ` (motivo: «${corto(nota, 80)}»)` : ''}.`,
      detalle: { matricula: coche.matricula, fecha, hora: c.hora, antes: ESTADOS_CITA[c.estado] || c.estado, despues: ESTADOS_CITA[args.estado], nota: nota || null },
      datos: { citaId: Number(c.id), matricula: coche.matricula, sede: coche.sede, fecha, estado: args.estado, nota },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    await conLegible(() => citas.cambiarEstado(datos.citaId, { estado: datos.estado, nota: datos.nota }, { usuarioId: quien.usuarioId }, { sede: datos.sede }));
    return { hecho: `La cita del ${datos.matricula} del ${dmy(datos.fecha)} queda «${ESTADOS_CITA[datos.estado]}».` };
  },
};

const avisarCitaTaller = {
  nombre: 'avisar_cita_taller',
  titulo: 'Avisar por WhatsApp de una cita del taller',
  descripcion:
    'Manda AHORA el WhatsApp de la cita del taller (la plantilla con «Confirmo» y «No puedo ir») a quien lleva el coche en el turno de la '
    + 'cita según el planificador, como «Avisar por WhatsApp» en Mantenimientos. Es para las de hoy y mañana, o para repetir un aviso: las '
    + 'demás las avisa el sistema solo dos días antes. Toda plantilla la cobra Meta. Solo citas pendientes de coches de Madrid (las de '
    + 'Barcelona son agenda). El resumen dice a quién; si al confirmar el planificador dice otra persona, no se manda. Exige la llave de '
    + 'apuntar en el taller. ' + DICE_PREPARA,
  ruta: ['POST', '/taller/api/citas/:id/avisar'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: puedeApuntarEnTaller,
  entrada: {
    type: 'object',
    properties: {
      matricula: matriculaProp,
      fecha: { type: 'string', format: 'date', description: 'Día de la cita, AAAA-MM-DD.' },
    },
    required: ['matricula', 'fecha'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await exigirApuntar(quien);
    const coche = await cocheVivo(args.matricula);
    if (coche.sede !== SEDE_MADRID) throw fallo(`Las citas de ${NOMBRE_SEDE[coche.sede] || coche.sede} solo se apuntan: no se avisan`);
    const fecha = diaValido(args.fecha, 'fecha');
    const c = await citaDe(coche, fecha);
    if (!c) throw fallo(`El ${coche.matricula} no tiene cita del taller el ${dmy(fecha)}`);
    if (c.estado !== 'pendiente') throw fallo(`La cita está «${ESTADOS_CITA[c.estado] || c.estado}»: no se avisa`);
    const r = c.responsable;
    // Las mismas que `citas.avisar`, que si no las apunta como intento fallido.
    if (!r) throw fallo('Nadie lleva el coche en ese turno según el planificador: no hay a quién avisar');
    if (!r.telefono) throw fallo(`${r.nombre} no tiene teléfono en su ficha`);
    const avisos = [];
    if (c.aviso_at) avisos.push(`Ya se avisó el ${c.aviso_at}${c.aviso_conductor ? ` a ${c.aviso_conductor}` : ''}: se le avisa otra vez.`);
    if (c.cambioDeConductor) avisos.push('Se avisó a otra persona y el planificador ahora dice esta.');
    return {
      resumen: `Avisar por WhatsApp a ${corto(r.nombre, 50)} (lo lleva en ese turno) de la cita del taller del ${coche.matricula} del ${dmy(fecha)} `
        + `a las ${c.hora}, con la plantilla de la cita (la cobra Meta).`,
      detalle: { matricula: coche.matricula, fecha, hora: c.hora, a: r.nombre, turno: c.turno, mensaje: c.mensaje || null, avisos },
      datos: { citaId: Number(c.id), vehiculoId: coche.id, matricula: coche.matricula, fecha, conductorId: String(r.conductorId), nombre: r.nombre },
    };
  },
  async ejecutar(datos, quien) {
    await exigirApuntar(quien);
    // El planificador manda y cambia hasta el último momento: se avisa a quien la
    // persona vio en el resumen, o a nadie.
    const c = await citaDe({ id: datos.vehiculoId, sede: SEDE_MADRID }, datos.fecha);
    const ahora = c && c.responsable ? String(c.responsable.conductorId) : null;
    if (!c || Number(c.id) !== datos.citaId) throw fallo(`La cita del ${datos.matricula} del ${dmy(datos.fecha)} ya no está: no se ha avisado a nadie.`);
    if (ahora !== datos.conductorId) {
      throw fallo(`Ahora el coche lo lleva ${c.responsable ? c.responsable.nombre : 'nadie'} según el planificador, no ${datos.nombre}: no se ha avisado. Prepáralo otra vez.`);
    }
    const r = await conLegible(() => citas.avisar(datos.citaId, { usuarioId: quien.usuarioId }));
    if (!r.ok) throw fallo(`No se ha avisado: ${r.error}`);
    return { hecho: `Aviso de la cita del ${r.matricula} mandado por WhatsApp a ${r.conductor}.` };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// INVENTARIO DEL TALLER
// ════════════════════════════════════════════════════════════════════════════

const TIPOS_MOV = Object.fromEntries((inventario.TIPOS_MOV || []).map(t => [t.codigo, t.etiqueta]));
const sinEspacios = s => String(s || '').toUpperCase().replace(/\s+/g, '');

/** El artículo que se pide: por código exacto, por id o, si es uno solo, por su nombre. */
function elegirArticulo(lista, pedido) {
  const p = String(pedido || '').trim();
  if (!p) throw fallo('Di qué artículo (su código o su descripción)');
  const porCodigo = lista.filter(a => a.codigo && sinEspacios(a.codigo) === sinEspacios(p));
  if (porCodigo.length === 1) return porCodigo[0];
  if (/^\d+$/.test(p)) {
    const porId = lista.find(a => a.id === Number(p));
    if (porId) return porId;
  }
  const n = normalizar(p);
  const porNombre = lista.filter(a => normalizar(a.descripcion).includes(n));
  if (porNombre.length === 1) return porNombre[0];
  const muestra = (porCodigo.length ? porCodigo : porNombre).slice(0, 6).map(a => `${a.codigo || `id ${a.id}`} · ${a.descripcion} (stock ${cant(a.stock)})`);
  if (muestra.length) throw fallo(`«${corto(p, 40)}» casa con varios artículos: ${muestra.join('; ')}. Di su código.`);
  throw fallo(`No hay ningún artículo del inventario con «${corto(p, 40)}». Mira la lista con inventario_taller.`);
}

const inventarioTaller = {
  nombre: 'inventario_taller',
  titulo: 'Lo que hay en el almacén del taller',
  descripcion:
    'Lista los artículos del inventario del taller (los recambios sin matrícula del almacén) con su código, categoría, unidad, stock y '
    + 'último precio, como la pantalla Inventario. Sirve para elegir el artículo antes de mover_inventario. Solo lee.',
  ruta: ['GET', '/inventario/api/lista'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      busca: { type: 'string', maxLength: 60, description: 'Parte del código o de la descripción (opcional).' },
      solo_con_stock: { type: 'boolean', default: false, description: 'Solo los que tienen algo en el almacén.' },
      max: { type: 'integer', minimum: 1, maximum: 80, default: 40, description: 'Tope de filas (40 por defecto).' },
    },
    additionalProperties: false,
  },
  async ejecutar(args) {
    const n = args.busca ? normalizar(args.busca) : '';
    const lista = (await inventario.lista())
      .filter(a => !n || normalizar(`${a.codigo || ''} ${a.descripcion}`).includes(n))
      .filter(a => !args.solo_con_stock || Number(a.stock) > 0);
    const r = recortar(lista, args.max || 40);
    return {
      articulos: r.filas.map(a => ({
        codigo: a.codigo || null, id: a.id, descripcion: a.descripcion, categoria: a.categoria, unidad: a.unidad || null,
        stock: a.stock, ultimoPrecio: a.precio, activo: a.activo !== false, proveedor: a.proveedor || null,
      })),
      total: r.total, recortada: r.recortada,
    };
  },
};

const moverInventario = {
  nombre: 'mover_inventario',
  titulo: 'Mover el inventario del taller (entrada, poner en un coche, ajuste)',
  descripcion:
    'Apunta un movimiento del inventario del taller, como la pantalla Inventario: «entrada» (llega al almacén; precio por unidad '
    + 'opcional, que queda como su último precio), «salida» (se pone en un coche de Madrid: resta del almacén y lo apunta como '
    + 'mantenimiento del coche, con el km si se sabe) o «ajuste» (recuento, rotura, devolución: con signo y con el porqué). El stock '
    + 'no puede quedar por debajo de cero; la fecha, hoy si no se dice (nunca futura). El artículo, por su código (inventario_taller lo '
    + 'da). Exige la llave de mover el inventario. ' + DICE_PREPARA,
  ruta: ['POST', '/inventario/api/movimiento'],
  escribe: true,
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      articulo: { type: 'string', minLength: 1, maxLength: 120, description: 'Código del artículo (o su id, o su descripción si es única).' },
      tipo: { type: 'string', enum: ['entrada', 'salida', 'ajuste'], description: 'entrada, salida (ponerlo en un coche) o ajuste.' },
      cantidad: { type: 'number', minimum: -100000, maximum: 100000, description: 'Cuántas unidades. En positivo; solo el ajuste lleva signo (−2 = faltan dos).' },
      matricula: { type: 'string', minLength: 4, maxLength: 15, description: 'Salida: el coche donde se pone (flota de Madrid).' },
      km: { type: 'integer', minimum: 0, maximum: 2000000, description: 'Salida: km del coche ese día (opcional).' },
      fecha: { type: 'string', format: 'date', description: 'Día del movimiento, AAAA-MM-DD (hoy si no se dice; no futuro).' },
      precio: { type: 'number', minimum: 0, maximum: 1000000, description: 'Entrada: precio por unidad en euros (opcional).' },
      notas: { type: 'string', maxLength: 300, description: 'Notas; en el ajuste, el porqué (obligatorio).' },
    },
    required: ['articulo', 'tipo', 'cantidad'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    if (!await inventario.puedeMover(quienDe(quien))) throw fallo('No tienes permiso para mover el inventario');
    const tipo = args.tipo;
    const cantidad = Math.round(Number(args.cantidad) * 100) / 100;
    if (!cantidad) throw fallo('Falta la cantidad');
    if (tipo !== 'ajuste' && cantidad < 0) throw fallo('La cantidad va en positivo');
    const fecha = args.fecha ? diaValido(args.fecha, 'fecha') : hoyMadrid();
    if (fecha > hoyMadrid()) throw fallo('La fecha no puede ser de un día que no ha llegado');
    const notas = texto(args.notas, 300);
    if (tipo === 'ajuste' && !notas) throw fallo('Un ajuste dice por qué (recuento, rotura, devolución…)');
    if (tipo !== 'salida' && (args.matricula || args.km != null)) throw fallo('La matrícula y el km son solo para una salida (ponerlo en un coche)');
    if (tipo !== 'entrada' && args.precio != null) throw fallo('El precio es solo para una entrada');

    const a = elegirArticulo(await inventario.lista(), args.articulo);
    const signo = tipo === 'salida' ? -Math.abs(cantidad) : cantidad;
    const queda = Math.round((Number(a.stock) + signo) * 100) / 100;
    if (queda < 0) throw fallo(`Solo hay ${cant(a.stock)} de «${a.descripcion}»: no se pueden sacar ${cant(Math.abs(signo))}`);

    let coche = null;
    if (tipo === 'salida') {
      if (!args.matricula) throw fallo('¿En qué coche se ha puesto? Falta la matrícula');
      const mat = normMat(args.matricula);
      // Los coches de la pantalla: la flota de Madrid, viva (inventario.coches).
      coche = (await inventario.coches()).find(v => normMat(v.matricula) === mat);
      if (!coche) throw fallo(`El ${mat} no es un coche vivo de la flota de Madrid: el inventario solo se pone en esos`);
    }
    const precio = args.precio == null ? null : Math.round(Number(args.precio) * 100) / 100;
    const nombre = `${cant(Math.abs(cantidad))} × ${corto(a.descripcion, 60)}${a.codigo ? ` (${a.codigo})` : ''}`;
    let resumen;
    if (tipo === 'entrada') resumen = `Meter en el almacén ${nombre}${precio != null ? ` a ${eur(precio)} la unidad` : ''} el ${dmy(fecha)}: el stock pasa de ${cant(a.stock)} a ${cant(queda)}.`;
    else if (tipo === 'salida') resumen = `Sacar del almacén ${nombre} y ponerlo en el ${coche.matricula} el ${dmy(fecha)}${args.km != null ? ` a ${miles(args.km)} km` : ''}: queda un stock de ${cant(queda)} y se apunta como mantenimiento del coche.`;
    else resumen = `Ajustar el stock de ${corto(a.descripcion, 60)}${a.codigo ? ` (${a.codigo})` : ''} en ${cantidad > 0 ? '+' : ''}${cant(cantidad)} (${corto(notas, 60)}): pasa de ${cant(a.stock)} a ${cant(queda)}.`;
    return {
      resumen,
      detalle: {
        articulo: { codigo: a.codigo || null, descripcion: a.descripcion, categoria: a.categoria, unidad: a.unidad || null },
        tipo: TIPOS_MOV[tipo] || tipo, cantidad, fecha, stockAntes: a.stock, stockDespues: queda,
        coche: coche ? coche.matricula : null, km: args.km == null ? null : args.km, precio, notas: notas || null,
      },
      datos: {
        articuloId: a.id, descripcion: a.descripcion, tipo, cantidad: String(cantidad).replace('.', ','),
        vehiculoId: coche ? coche.id : null, matricula: coche ? coche.matricula : null, km: args.km == null ? null : args.km,
        fecha, precio: precio == null ? null : precio.toFixed(2).replace('.', ','), notas: notas || null,
      },
    };
  },
  async ejecutar(datos, quien) {
    if (!await inventario.puedeMover(quienDe(quien))) throw fallo('Ya no tienes permiso para mover el inventario');
    const r = await conLegible(() => inventario.mover({
      articuloId: datos.articuloId, tipo: datos.tipo, cantidad: datos.cantidad, vehiculoId: datos.vehiculoId,
      km: datos.km, fecha: datos.fecha, precio: datos.precio, notas: datos.notas,
    }, { usuarioId: quien.usuarioId }));
    return {
      hecho: `${TIPOS_MOV[datos.tipo] || datos.tipo} de «${corto(datos.descripcion, 60)}» apuntada${r.matricula ? ` en el ${r.matricula}` : ''}: quedan ${cant(r.stock)}.`,
      stock: r.stock,
    };
  },
};

// ════════════════════════════════════════════════════════════════════════════
// MULTAS (Administración, db/313)
// ════════════════════════════════════════════════════════════════════════════
// Mirar es '/multas'; las otras dos llaves NO son de escribir en el catálogo
// (cada acción la comprueba el servicio con multas.puede): '/multas/gestionar'
// sube, identifica, escala y anula; '/multas/escalado' decide las escaladas.
// Las dos se dan persona a persona: el superadmin y el desarrollador solo VEN
// por su rol. Por eso cada `preparar` pregunta a multas.puede antes de nada.
// Solo constancia: nada de esto descuenta dinero a nadie.

const quienMultas = quien => ({ usuarioId: quien.usuarioId, rol: quien.rol });
const llaveMultas = async (quien, llave, que) => {
  if (!await multas.puede(quienMultas(quien), llave)) throw fallo(que);
};
/** «2026-12-10 18:30» → «10/12/2026 18:30». */
const dmyHm = s => (s ? `${dmy(String(s).slice(0, 10))}${String(s).length > 10 ? ` ${String(s).slice(11, 16)}` : ''}` : '');
/** Cómo se nombra una multa en un resumen: organismo, expediente, coche, cuándo e importe. */
const laMulta = m => `${corto(m.organismo, 30)} ${corto(m.expediente, 30)} del ${m.matricula} (${dmyHm(m.infraccion)}, ${eur(m.importe)})`;

async function multaDe(id, quien) {
  try { return await multas.ficha(String(id), quienMultas(quien)); } catch (e) { throw legible(e); }
}

const ESTADOS_MULTA = multas.ESTADOS || {};
const estadoMulta = e => ((ESTADOS_MULTA[e] && ESTADOS_MULTA[e].etiqueta) || e);

const multasPorResolver = {
  nombre: 'multas_por_resolver',
  titulo: 'Las multas (por identificar, escaladas, resueltas)',
  descripcion:
    'Lista las multas de tráfico subidas al ERP, como la pantalla Multas: organismo, expediente, matrícula, cuándo fue la infracción, '
    + 'importe, fecha límite ante el organismo, estado (por identificar, escalada, atribuida, anulada), si es urgente, hasta cuándo hay '
    + 'para identificarla, el semáforo del plazo y a quién propone el ERP. Por defecto, las abiertas (por identificar y escaladas). Para '
    + 'los candidatos y su evidencia, ver_multa. Solo lee.',
  ruta: ['GET', '/multas/api/lista'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      estado: { type: 'string', enum: ['abiertas', 'pendiente', 'escalada', 'atribuida', 'anulada', 'todas'], default: 'abiertas', description: 'Cuáles (abiertas por defecto).' },
      matricula: { type: 'string', minLength: 4, maxLength: 15, description: 'Solo las de ese coche (opcional).' },
      max: { type: 'integer', minimum: 1, maximum: 60, default: 30, description: 'Tope de filas (30 por defecto).' },
    },
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const r = await conLegible(() => multas.lista(quienMultas(quien)));
    const estado = args.estado || 'abiertas';
    const mat = args.matricula ? normMat(args.matricula) : null;
    const filas = (r.filas || [])
      .filter(m => estado === 'todas' || (estado === 'abiertas' ? ['pendiente', 'escalada'].includes(m.estado) : m.estado === estado))
      .filter(m => !mat || normMat(m.matricula) === mat);
    const t = recortar(filas, args.max || 30);
    return {
      multas: t.filas.map(m => ({
        multa_id: Number(m.id), organismo: m.organismo, expediente: m.expediente, matricula: m.matricula,
        infraccion: m.infraccion, importe: Number(m.importe), limite: m.limite, estado: estadoMulta(m.estado),
        urgente: !!m.urgente, identificarAntes: m.identificar_antes || null, semaforo: m.semaforo || null,
        propuestoPorElErp: m.propuesto || null, dudosa: !!m.dudosa,
        atribuidaA: m.conductor || null, resultado: m.resultado || null,
      })),
      total: t.total, recortada: t.recortada,
      puedes: r.puede || null,
    };
  },
};

const verMulta = {
  nombre: 'ver_multa',
  titulo: 'Una multa con sus candidatos',
  descripcion:
    'La ficha de una multa (su multa_id sale de multas_por_resolver): datos, plazos, estado, y lo que propuso el ERP para identificar al '
    + 'conductor: cada candidato con su conductor_id y lo que lo respalda (BOLT, el cuadrante, el fichaje del turno), el titular del turno '
    + '(el responsable «por descarte») y si es dudosa. Si está atribuida, a quién, con qué evidencia y cuántas multas más tiene esa persona. '
    + 'Solo lee.',
  ruta: ['GET', '/multas/api/multa/:id'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: { multa_id: { type: 'integer', minimum: 1, description: 'El número de la multa.' } },
    required: ['multa_id'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const m = await multaDe(args.multa_id, quien);
    const s = m.sugerencia || {};
    return {
      multa_id: Number(m.id), organismo: m.organismo, expediente: m.expediente, matricula: m.matricula,
      infraccion: m.infraccion, importe: Number(m.importe), limite: m.limite, estado: estadoMulta(m.estado),
      urgente: !!m.urgente, responderAntes: m.responder || null, identificarAntes: m.identificar_antes || null, semaforo: m.semaforo || null,
      hecho: m.hecho ? corto(m.hecho, 400) : null,
      sugerencia: {
        dudosa: !!s.dudosa, motivo: s.motivo || null,
        propuesto: s.propuesto ? { conductor_id: Number(s.propuesto.conductorId), nombre: s.propuesto.nombre } : null,
        candidatos: (s.candidatos || []).map(c => ({
          conductor_id: Number(c.conductorId), nombre: c.nombre,
          fuentes: (c.fuentes || []).map(f => ({ fuente: f.fuente, texto: corto(f.texto, 300) })),
        })),
        titularDelTurno: s.titular ? { conductor_id: Number(s.titular.conductorId), nombre: s.titular.nombre, texto: corto(s.titular.texto, 300) } : null,
      },
      escalada: m.estado === 'escalada' || m.escalada ? { cuando: m.escalada || null, motivo: m.escalada_motivo ? corto(m.escalada_motivo, 400) : null } : null,
      atribuida: m.conductor ? { a: m.conductor, resultado: m.resultado, evidencia: corto(m.evidencia, 600), cuando: m.atribuida || null } : null,
      otrasMultasDeEsaPersona: Array.isArray(m.otras) ? m.otras.length : 0,
      puedes: m.puede || null,
    };
  },
};

const subirMulta = {
  nombre: 'subir_multa',
  titulo: 'Subir una multa',
  descripcion:
    'Sube una multa de tráfico al ERP con sus datos, como «Subir» en Multas: organismo, expediente, matrícula, día y hora de la '
    + 'infracción (hora de Madrid, no futura), importe y fecha límite para identificar al conductor ante el organismo. El ERP calcula si es '
    + 'URGENTE (pocos días hábiles), hasta cuándo hay para identificarla, propone al conductor (BOLT, cuadrante y fichaje) y crea la tarea '
    + 'de identificarla a quien lleva las multas. No sube el PDF (se adjunta después en su ficha). La misma multa (organismo y '
    + 'expediente) no se sube dos veces. Exige la llave «Multas · gestionar». ' + DICE_PREPARA,
  ruta: ['POST', '/multas/api/multa'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: q => q.puede('/multas/gestionar'),
  entrada: {
    type: 'object',
    properties: {
      organismo: { type: 'string', minLength: 2, maxLength: 120, description: 'Quién la pone: DGT, el ayuntamiento…' },
      expediente: { type: 'string', minLength: 2, maxLength: 60, description: 'Número de expediente de la multa.' },
      matricula: matriculaProp,
      fecha: { type: 'string', format: 'date', description: 'Día de la infracción, AAAA-MM-DD.' },
      hora: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Hora de la infracción, hh:mm (hora de Madrid).' },
      importe: { type: 'number', minimum: 0, maximum: 100000, description: 'Importe en euros.' },
      limite: { type: 'string', format: 'date', description: 'Fecha límite para identificar al conductor ante el organismo, AAAA-MM-DD.' },
      hecho: { type: 'string', maxLength: 2000, description: 'Lo que dice la multa del hecho (opcional).' },
    },
    required: ['organismo', 'expediente', 'matricula', 'fecha', 'hora', 'importe', 'limite'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const entrada = {
      organismo: args.organismo, expediente: args.expediente, matricula: normMat(args.matricula), fecha: args.fecha,
      hora: String(args.hora).trim(), importe: args.importe, limite: args.limite, hecho: args.hecho || '',
    };
    const p = await conLegible(() => multas.previaAlta(entrada, quienMultas(quien)));
    const d = p.datos;
    const plazo = p.urgente
      ? `URGENTE: responder antes del ${dmyHora(p.responderAntes)}`
      : `identificarla antes del ${dmy(p.identificarAntes)}`;
    const quienEs = p.propuesto && !p.dudosa ? `el ERP propone a ${corto(p.propuesto, 50)}` : 'dudosa: el ERP no propone a nadie';
    const m = { organismo: d.organismo, expediente: d.expediente, matricula: d.matricula, infraccion: `${entrada.fecha} ${entrada.hora.padStart(5, '0')}`, importe: d.importe };
    const avisos = [];
    if (p.sinCoche) avisos.push(`El ${d.matricula} no está en Vehículos.`);
    if (p.deBaja) avisos.push(`El ${d.matricula} está dado de baja en Vehículos.`);
    return {
      resumen: `Subir la multa ${laMulta(m)}, límite ${dmy(d.limite)}: ${plazo}; ${quienEs}.`,
      detalle: {
        organismo: d.organismo, expediente: d.expediente, matricula: d.matricula, infraccion: m.infraccion, importe: d.importe, limite: d.limite,
        urgente: p.urgente, identificarAntes: p.identificarAntes, responderAntes: p.responderAntes,
        propuesto: p.propuesto, dudosa: p.dudosa, motivoDudosa: p.motivo, avisos,
      },
      datos: entrada,
    };
  },
  async ejecutar(datos, quien) {
    const r = await conLegible(() => multas.crear(datos, quienMultas(quien)));
    return { hecho: `Multa subida (número ${r.id})${r.urgente ? ', URGENTE' : ''}${r.dudosa ? ', dudosa' : ''}.`, multa_id: Number(r.id) };
  },
};

const identificarMulta = {
  nombre: 'identificar_multa',
  titulo: 'Identificar al conductor de una multa',
  descripcion:
    'Atribuye una multa a un conductor, como «Identificar» en Multas: una por identificar (llave «Multas · gestionar») o una escalada '
    + '(llave «Multas · escaladas»). El conductor, por su conductor_id (ver_multa da los candidatos con lo que los respalda; si no es uno '
    + 'de ellos, buscar_persona y la evidencia de por qué es esa persona, 5 letras o más). Queda identificada, con la evidencia, y se '
    + 'cierra su tarea del tablero. Solo constancia: no descuenta nada. ' + DICE_PREPARA,
  ruta: ['POST', '/multas/api/multa/:id/atribuir'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: q => q.puede('/multas/gestionar') || q.puede('/multas/escalado'),
  entrada: {
    type: 'object',
    properties: {
      multa_id: { type: 'integer', minimum: 1, description: 'El número de la multa.' },
      conductor_id: { type: 'integer', minimum: 1, description: 'El conductor al que se atribuye.' },
      evidencia: { type: 'string', maxLength: 2000, description: 'Por qué es esa persona (obligatoria si el ERP no la tenía como candidata).' },
    },
    required: ['multa_id', 'conductor_id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    const m = await multaDe(args.multa_id, quien);
    if (m.estado === 'pendiente') await llaveMultas(quien, multas.CLAVE_GESTIONAR, 'Identificar multas es de quien tiene la llave «Multas · gestionar»');
    else if (m.estado === 'escalada') await llaveMultas(quien, multas.CLAVE_ESCALADO, 'Una multa escalada la decide quien tiene la llave «Multas · escaladas»');
    else throw fallo('Esta multa ya está resuelta');
    const { personas } = await conLegible(() => multas.personas(quienMultas(quien)));
    const p = personas.find(x => x.id === String(args.conductor_id));
    if (!p) throw fallo('No encuentro a esa persona entre los conductores de alta o del último año');
    const evidencia = texto(args.evidencia, 2000);
    const cand = ((m.sugerencia || {}).candidatos || []).find(c => c.conductorId === String(args.conductor_id));
    if (!cand && evidencia.length < 5) throw fallo('El ERP no tiene a esa persona como candidata: di por qué es ella (la evidencia)');
    const respaldo = cand ? (cand.fuentes || []).map(f => f.fuente).join(', ') : null;
    return {
      resumen: `Atribuir la multa ${laMulta(m)} a ${corto(p.nombre, 50)}${respaldo ? ` (candidata del ERP: ${respaldo})` : ' (no era candidata del ERP)'}: queda identificada y se cierra su tarea del tablero.`,
      detalle: {
        multa_id: Number(m.id), estado: estadoMulta(m.estado), conductor: p.nombre, evidenciaDelErp: cand ? cand.fuentes : null,
        evidenciaAnadida: evidencia || null, enPlazo: m.estado === 'pendiente' ? `identificarla antes del ${dmy(m.identificar_antes)}` : null,
      },
      datos: { multaId: String(m.id), conductorId: String(args.conductor_id), evidencia, nombre: p.nombre },
    };
  },
  async ejecutar(datos, quien) {
    const r = await conLegible(() => multas.atribuir(datos.multaId, { conductorId: datos.conductorId, evidencia: datos.evidencia }, quienMultas(quien)));
    return { hecho: `Multa ${datos.multaId} atribuida a ${r.conductor}.` };
  },
};

const escalarMulta = {
  nombre: 'escalar_multa',
  titulo: 'Escalar una multa que no se puede identificar',
  descripcion:
    'Escala una multa por identificar que no se puede identificar, como «Escalar» en Multas: pasa a quien decide las escaladas (con una '
    + 'tarea en su tablero que dice quién sería el responsable por descarte). Pide el motivo (5 letras o más). Exige la llave «Multas · '
    + 'gestionar». No avisa a nadie fuera del ERP. ' + DICE_PREPARA,
  ruta: ['POST', '/multas/api/multa/:id/escalar'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: q => q.puede('/multas/gestionar'),
  entrada: {
    type: 'object',
    properties: {
      multa_id: { type: 'integer', minimum: 1, description: 'El número de la multa.' },
      motivo: { type: 'string', minLength: 5, maxLength: 2000, description: 'Por qué no se puede identificar.' },
    },
    required: ['multa_id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await llaveMultas(quien, multas.CLAVE_GESTIONAR, 'Escalar multas es de quien tiene la llave «Multas · gestionar»');
    const m = await multaDe(args.multa_id, quien);
    if (m.estado !== 'pendiente') throw fallo('Solo se escala una multa por identificar');
    const motivo = texto(args.motivo, 2000);
    if (motivo.length < 5) throw fallo('Di por qué no se puede identificar');
    const t = (m.sugerencia || {}).titular;
    return {
      resumen: `Escalar la multa ${laMulta(m)} (motivo: «${corto(motivo, 70)}»): pasa a quien decide las escaladas${t ? `; por descarte sería ${corto(t.nombre, 40)}` : ''}.`,
      detalle: { multa_id: Number(m.id), motivo, titularDelTurno: t ? t.nombre : null, identificarAntes: m.identificar_antes },
      datos: { multaId: String(m.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await conLegible(() => multas.escalar(datos.multaId, { motivo: datos.motivo }, quienMultas(quien)));
    return { hecho: `Multa ${datos.multaId} escalada.` };
  },
};

const resolverMultaPorDescarte = {
  nombre: 'resolver_multa_por_descarte',
  titulo: 'Atribuir una multa escalada por descarte',
  descripcion:
    'Resuelve una multa ESCALADA atribuyéndola por descarte al titular del coche en ese turno (el planificado), como «Por descarte» en '
    + 'Multas, con la evidencia del cuadrante y del motivo de la escalada. Si el cuadrante no tenía a nadie, se rechaza (entonces, '
    + 'identificar_multa con el conductor elegido). Exige la llave «Multas · escaladas». ' + DICE_PREPARA,
  ruta: ['POST', '/multas/api/multa/:id/descarte'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: q => q.puede('/multas/escalado'),
  entrada: {
    type: 'object',
    properties: {
      multa_id: { type: 'integer', minimum: 1, description: 'El número de la multa.' },
      nota: { type: 'string', maxLength: 2000, description: 'Lo que se quiera añadir a la evidencia (opcional).' },
    },
    required: ['multa_id'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await llaveMultas(quien, multas.CLAVE_ESCALADO, 'Decidir una multa escalada es de quien tiene la llave «Multas · escaladas»');
    const m = await multaDe(args.multa_id, quien);
    if (m.estado !== 'escalada') throw fallo('Por descarte solo se resuelve una multa escalada');
    const t = (m.sugerencia || {}).titular;
    if (!t) throw fallo('El cuadrante no tiene un titular en ese turno: elige al conductor a mano (identificar_multa)');
    const nota = texto(args.nota, 2000);
    return {
      resumen: `Atribuir por descarte la multa ${laMulta(m)} a ${corto(t.nombre, 50)}, el titular del coche en ese turno: queda resuelta.`,
      detalle: { multa_id: Number(m.id), titular: t.nombre, cuadrante: t.texto, motivoDeLaEscalada: m.escalada_motivo || null, nota: nota || null },
      datos: { multaId: String(m.id), nota, titularId: String(t.conductorId) },
    };
  },
  async ejecutar(datos, quien) {
    const r = await conLegible(() => multas.descarte(datos.multaId, { nota: datos.nota }, quienMultas(quien)));
    return { hecho: `Multa ${datos.multaId} atribuida por descarte a ${r.conductor}.` };
  },
};

const anularMulta = {
  nombre: 'anular_multa',
  titulo: 'Anular una multa',
  descripcion:
    'Anula una multa subida por error o retirada por el organismo, como «Anular» en Multas: no se borra nada, queda anulada con el motivo '
    + 'y se cierran sus tareas del tablero. Pide el motivo. Exige la llave «Multas · gestionar». ' + DICE_PREPARA,
  ruta: ['POST', '/multas/api/multa/:id/anular'],
  escribe: true,
  coste: 'bajo',
  puedeUsar: q => q.puede('/multas/gestionar'),
  entrada: {
    type: 'object',
    properties: {
      multa_id: { type: 'integer', minimum: 1, description: 'El número de la multa.' },
      motivo: { type: 'string', minLength: 3, maxLength: 2000, description: 'Por qué se anula.' },
    },
    required: ['multa_id', 'motivo'],
    additionalProperties: false,
  },
  async preparar(args, quien) {
    await llaveMultas(quien, multas.CLAVE_GESTIONAR, 'Anular multas es de quien tiene la llave «Multas · gestionar»');
    const m = await multaDe(args.multa_id, quien);
    if (m.estado === 'anulada') throw fallo('Ya está anulada');
    const motivo = texto(args.motivo, 2000);
    if (motivo.length < 3) throw fallo('Di por qué se anula');
    return {
      resumen: `Anular la multa ${laMulta(m)}, ahora «${estadoMulta(m.estado).toLowerCase()}» (motivo: «${corto(motivo, 70)}»).`,
      detalle: { multa_id: Number(m.id), estadoAntes: estadoMulta(m.estado), atribuidaA: m.conductor || null, motivo },
      datos: { multaId: String(m.id), motivo },
    };
  },
  async ejecutar(datos, quien) {
    await conLegible(() => multas.anular(datos.multaId, { motivo: datos.motivo }, quienMultas(quien)));
    return { hecho: `Multa ${datos.multaId} anulada.` };
  },
};

module.exports = [
  abrirCerrarPuertas, soltarMotor, cerrarTurnoDeCoche,
  cambiarEstadoCoche,
  apuntarMantenimiento, cambiarIntervaloRevision, anclarOdometro,
  ponerCitaTaller, cambiarEstadoCitaTaller, avisarCitaTaller,
  inventarioTaller, moverInventario,
  multasPorResolver, verMulta, subirMulta, identificarMulta, escalarMulta, resolverMultaPorDescarte, anularMulta,
];
