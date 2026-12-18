// ============================================================
// LAS HERRAMIENTAS DE LA IA · RR. HH. DE PERSONAS (MCP, etapa 2: escribe)
// ============================================================
// Lo que la oficina hace cada día con las personas, pedido a la IA y hecho
// cuando la persona lo confirma (ver modules/IA/propuestas.service.js). Cada
// herramienta que cambia algo va en dos pasos: `preparar` lo comprueba TODO sin
// tocar nada (corre en solo lectura) con las MISMAS funciones de comprobar que
// usa su pantalla, y `ejecutar`, tras la confirmación, llama a la MISMA función
// de servicio que su pantalla, con los mismos datos y firmando con la persona.
//
//   QUÉ                                      HERRAMIENTA                    LLAVE (la de su pantalla)
//   ── Situaciones y ausencias (Plantilla de MADRID) ─────────────────────────
//   ver sus tramos, para elegir cuál           situaciones_de_persona         /plantilla
//   añadir una ausencia (baja, permiso…)       poner_ausencia                 /plantilla (+ /permisos/aprobar si es permiso)
//   cambiar la situación desde un día          cambiar_situacion              /plantilla
//   corregir un tramo ya puesto                corregir_ausencia              /plantilla
//   quitar un tramo metido por error           quitar_ausencia                /plantilla
//   dar de baja en la empresa (o programarla)  dar_de_baja                    /plantilla
//   cancelar la baja programada                cancelar_baja_programada       /plantilla
//   ── Vacaciones de los conductores (MADRID; la llave de aprobar, UNA persona) ─
//   poner unas vacaciones                      poner_vacaciones               /plantilla + /vacaciones/aprobar
//   cambiar unas ya aprobadas (a futuro)       cambiar_vacaciones             /vacaciones + /vacaciones/aprobar
//   corregirlas, también las pasadas           corregir_vacaciones            /vacaciones + /vacaciones/aprobar
//   decidir los días que pisó una baja         decidir_solape_vacaciones      /vacaciones + /vacaciones/aprobar
//   aplicar (aprobar) un ticket de vacaciones,  aplicar_ticket_ausencia        /ticketera (+ /vacaciones/aprobar si son vacaciones;
//     baja o permiso del formulario                                            los de salud, solo con /ticketera/salud)
//   ── Ausencias que valida RR. HH. o confirma Tráfico ──────────────────────
//   las que esperan                            ausencias_por_validar          /ausencias
//   decidirlas                                 decidir_ausencias              /ausencias (+ validar o trafico, dentro)
//   ── J y −J ───────────────────────────────────────────────────────────────
//   poner una J                                poner_j                        /bitacora/justificar
//   quitar (anular) la J de un día             anular_j                       /bitacora/justificar
//   poner una −J                               poner_menos_j                  /bitacora/justificar
//   las que esperan aprobación o reaprobación  j_por_aprobar                  /justificantes
//   aprobar, reaprobar o rechazar J            resolver_j                     /justificantes
//   aprobar o rechazar una −J                  resolver_menos_j               /justificantes
//   ── Fichaje de la oficina ────────────────────────────────────────────────
//   mi semana (para elegir la jornada)         mis_fichajes                   libre: lo suyo
//   pedir que se corrija una jornada mía       pedir_correccion_fichaje       libre: lo suyo
//   retirar esa petición                       retirar_correccion_fichaje     libre: lo suyo
//   las que esperan (quien aprueba)            correcciones_fichaje_pendientes /fichaje/revisar
//   aprobarlas o rechazarlas                   resolver_correccion_fichaje    /fichaje/revisar (UNA persona)
//   ── Vacaciones y permisos de la oficina ──────────────────────────────────
//   mis peticiones (y las que espero aprobar)  peticiones_oficina             libre: lo suyo (+ quien aprueba)
//   pedir vacaciones                           pedir_vacaciones_oficina       libre: lo suyo
//   pedir un permiso (asuntos propios…)        pedir_permiso_oficina          libre: lo suyo
//   retirar una petición mía                   retirar_peticion_oficina       libre: lo suyo
//   aprobar o rechazar (quien aprueba)         resolver_peticion_oficina      la llave /usuarios o el desarrollador
//   ── Datos y papeles del conductor (MADRID) ───────────────────────────────
//   cambiar su teléfono                        cambiar_telefono               /plantilla
//   cambiar su correo o teléfono de emergencia cambiar_contacto_conductor     /plantilla (no Tráfico: son datos personales)
//   subir un documento desde el disco          subir_documento_conductor      /plantilla (fichero de una subida)
//
// LAS LLAVES DE UNA SOLA PERSONA. Aprobar vacaciones ('/vacaciones/aprobar') y
// aprobar fichajes ('/fichaje/revisar') se miran EN SU MATRIZ: ni el superadmin
// ni el desarrollador aprueban por su rol. `puedeUsar` esconde la herramienta a
// quien no tiene la llave (con acceso total pasa ese filtro, porque `puede` no
// distingue), y `preparar` lo vuelve a mirar con la función del servicio, que
// sí la distingue y da el mismo error que la pantalla. Los permisos retribuidos
// ('/permisos/aprobar') y abrir una baja desde Ausencias ('/ausencias/validar')
// los exige el servicio de la misma forma.
//
// DATOS DE SALUD Y TEXTOS LIBRES. El RESUMEN (lo que la persona confirma, que
// queda guardado en ia_propuesta y sale en /ia/cambios) lleva solo el nombre, la
// ficha y lo que se hace con sus fechas y cifras: nunca el motivo de una baja,
// la observación de una J ni la nota de una petición (los escribe quien pide el
// cambio y se guardan, como en la pantalla, pero no se repiten). El TIPO de un
// permiso del convenio solo se nombra si no dice nada de la salud ni de la
// familia (matrimonio, mudanza, deber público, sindical); si no, «del convenio».
// Las lecturas de esta familia tampoco dan esos textos.
//
// SOLO MADRID. Las situaciones, las vacaciones y las J son de la plantilla de
// Madrid; una ficha de Barcelona da un fallo claro (su plantilla va aparte,
// db/319). La oficina no tiene sede.
//
// LO QUE NO SE HIZO EN ESTA FAMILIA (15/12/2026), con su porqué, en el informe
// de la etapa 2: las bajas médicas de RR. HH. con sus partes (/ausencias, datos
// de salud), editar los demás datos de la ficha (identidad, dirección, Seguridad
// Social, IBAN…), anular vacaciones o permisos ya aprobados de la oficina y registrarlos
// a posteriori, el resto de la Ticketera (contestar, estados: la familia
// documental) y Barcelona.
'use strict';

const plantilla = require('../../Conductores/plantilla.service');
const vacaciones = require('../../Vacaciones/vacaciones.service');
const bitacora = require('../../Operaciones/bitacora.service');
const justificantes = require('../../Control/justificantes.service');
const ausencias = require('../../RRHH/ausencias.service');
const fichaje = require('../../Fichaje/fichaje.service');
const oficina = require('../../VacacionesOficina/vacacionesOficina.service');
const ticketera = require('../../Ticketera/ticketera.service');
const { fallo, recortar, hoyMadrid } = require('./apoyo');

// Los ficheros que la IA sube desde el disco (modules/IA/ficheros.service.js).
// Se pide al usarlo: así esta familia carga aunque aún no esté.
const ficheros = () => require('../ficheros.service');

// ── Ayudas ──────────────────────────────────────────────────────────────────

const LIMITE_RESUMEN = 300;
const DIAS_SEMANA = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const dmy = iso => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}` : '');
const dm = iso => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}` : '');
const num = n => String(Math.round(Number(n || 0) * 100) / 100).replace('.', ',');
const diasTexto = lista => (lista || []).map(n => DIAS_SEMANA[Number(n) - 1]).filter(Boolean).join(' y ');
const hora = t => (t ? new Date(t).toLocaleTimeString('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit' }) : '');
const diaDe = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date(t));
const mas = (d, n) => new Date(Date.parse(d + 'T12:00:00Z') + n * 86400000).toISOString().slice(0, 10);

/** El resumen es UNA frase de como mucho 300 caracteres: se cuida en cada herramienta, y esto es el último seguro. */
function frase(texto) {
  const t = String(texto).replace(/\s+/g, ' ').trim();
  return t.length <= LIMITE_RESUMEN ? t : t.slice(0, LIMITE_RESUMEN - 1).trimEnd() + '…';
}

/** «Juan Pérez, María López y 3 más»: para que una lista quepa en el resumen. */
function unos(lista, max = 3) {
  const l = lista.filter(Boolean);
  if (l.length <= max) return l.length > 1 ? `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}` : (l[0] || '');
  return `${l.slice(0, max).join(', ')} y ${l.length - max} más`;
}

// Un error de un servicio es de dos clases: el de negocio, con el mismo texto
// que lee quien usa la pantalla («Esa persona no está de alta»), y el de dentro
// (SQL, la guarda de solo lectura, un fallo de programación), que no se le
// enseña a la IA porque puede llevar SQL o datos. El de negocio se le pasa tal
// cual, con lo que pide si pide algo (el motivo de pasarse del convenio).
const SQLSTATE = /^[0-9A-Z]{5}$/;
function esDeDentro(e) {
  return !(e instanceof Error) || SQLSTATE.test(String(e.code || '')) || /^Solo lectura/.test(e.message || '')
    || !!e.syscall || /^E[A-Z_]{3,}$/.test(String(e.code || ''))   // los de la red y el disco (ECONNREFUSED…)
    || e instanceof TypeError || e instanceof ReferenceError || e instanceof SyntaxError || e instanceof RangeError;
}
const PIDE = {
  motivoExceso: 'Si aun así hay que hacerlo, vuelve a prepararlo con «motivo_exceso» (por qué se hace igual): queda apuntado en la ausencia.',
};
async function legible(fn) {
  try {
    return await fn();
  } catch (e) {
    if (e && e.paraLaIA) throw e;
    if (esDeDentro(e)) throw e;
    const pide = e.pide && PIDE[e.pide.campo] ? ` ${PIDE[e.pide.campo]}` : '';
    throw fallo(`${e.message}${pide}`);
  }
}

// Las pantallas piden a quien hace el cambio de tres formas distintas.
const paraPlantilla = q => ({ usuarioId: q.usuarioId, rol: q.rol, nombre: q.nombre });
const paraOficina = q => ({ id: q.usuarioId, rol: q.rol });

/**
 * La ficha de MADRID de un conductor, con lo justo para el resumen. Lanza un
 * fallo claro si no existe o es de Barcelona.
 * → { id, nombre, deAlta, bajaPrevista, quien: 'Nombre (ficha N)' }
 */
async function conductorDeMadrid(id) {
  const f = await plantilla.fichaDeConsulta(Number(id));
  if (!f) throw fallo(`No hay ninguna ficha de conductor con el id ${id}: búscala antes por su nombre (buscar_persona).`);
  if (f.sede !== 'madrid') throw fallo(`La ficha ${id} es de Barcelona: esto solo se hace en la plantilla de Madrid (la de Barcelona va aparte, desde su pantalla).`);
  const x = f.fila;
  // El nombre de la persona («Nombre Apellidos»), no el de BOLT que pinta la
  // lista: es el que se reconoce al confirmar.
  const nombre = [x.nombre, x.apellidos].map(v => String(v || '').trim()).filter(Boolean).join(' ')
    || String(x.nombre_completo || '').trim() || `ficha ${id}`;
  return { id: Number(id), nombre, deAlta: x.empleo_vigente === true, bajaPrevista: x.baja_prevista || null, quien: `${nombre} (ficha ${id})` };
}

/** «Apellidos, Nombre» (como lo dan algunas listas) → «Nombre Apellidos». */
const nombreNatural = n => (String(n || '').includes(', ') ? String(n).split(', ').reverse().join(' ') : String(n || ''));

const ISO = { type: 'string', format: 'date' };
const conDescripcion = (e, description) => ({ ...e, description });
const ID_CONDUCTOR = { type: 'integer', minimum: 1, description: 'El id de la ficha del conductor (el que da buscar_persona).' };
const ID_TRAMO = { type: 'integer', minimum: 1, description: 'El id del tramo de su situación (el que da situaciones_de_persona).' };
// Un conductor libra en sus vacaciones de 2 a 6 días (17/12/2026, db/332); la oficina, dos.
const LIBRA = {
  type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, minItems: vacaciones.LIBRA_MIN, maxItems: vacaciones.LIBRA_MAX, uniqueItems: true,
  description: `Los días de la semana que libra durante las vacaciones, de ${vacaciones.LIBRA_MIN} a ${vacaciones.LIBRA_MAX} (1 = lunes … 7 = domingo), p. ej. [6, 7] o [5, 6, 7]. No gastan vacaciones.`,
};
const LIBRA_OFICINA = {
  type: 'array', items: { type: 'integer', minimum: 1, maximum: 7 }, minItems: 2, maxItems: 2, uniqueItems: true,
  description: 'Los dos días de la semana que libra durante las vacaciones (1 = lunes … 7 = domingo), p. ej. [6, 7].',
};
const MOTIVO_EXCESO = { type: 'string', minLength: 3, maxLength: 500,
  description: 'Solo si el ERP lo pide: por qué se hace igual aunque pase de lo que da el convenio, de la capacidad de la flota o de una fecha bloqueada. Queda apuntado.' };
const CONFIRMA = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';

/** Los días que libra un CONDUCTOR en sus vacaciones: de 2 a 6, distintos, ordenados (db/332). */
function diasLibra(libra) {
  const l = Array.isArray(libra) ? libra.map(Number) : [];
  const u = [...new Set(l)];
  if (u.length !== l.length || l.length < vacaciones.LIBRA_MIN || l.length > vacaciones.LIBRA_MAX || u.some(n => !Number.isInteger(n) || n < 1 || n > 7)) {
    throw fallo(`«libra» son de ${vacaciones.LIBRA_MIN} a ${vacaciones.LIBRA_MAX} días distintos de la semana, de 1 (lunes) a 7 (domingo): por ejemplo [6, 7] o [5, 6, 7]`);
  }
  return u.sort((a, b) => a - b);
}

/** Los dos días que libra alguien de la OFICINA, exactamente dos y distintos, ordenados. */
function dosDias(libra) {
  const l = Array.isArray(libra) ? [...new Set(libra.map(Number))] : [];
  if (l.length !== 2 || l.some(n => !Number.isInteger(n) || n < 1 || n > 7)) {
    throw fallo('«libra» son dos días distintos de la semana, de 1 (lunes) a 7 (domingo): por ejemplo [6, 7]');
  }
  return l.sort((a, b) => a - b);
}

// LOS TIPOS DE PERMISO DEL CONVENIO que se pueden nombrar en el resumen: los que
// no dicen nada de la salud ni de la familia. Los demás (enfermedad grave,
// fallecimiento, visitas médicas, lactancia, violencia de género…) salen como
// «del convenio»: el tipo va en los datos del cambio, como en la pantalla.
const PERMISOS_NOMBRABLES = { PR_MATRIMONIO: 'matrimonio', PR_TRASLADO: 'traslado de domicilio',
  PR_DEBER_PUBLICO: 'deber público', PR_SINDICAL: 'funciones sindicales' };
const textoPermiso = tipo => (PERMISOS_NOMBRABLES[tipo] ? `un permiso retribuido (${PERMISOS_NOMBRABLES[tipo]})` : 'un permiso retribuido del convenio');

// Las situaciones que se ponen como ausencia (las vacaciones, con su
// herramienta; la baja en la empresa, con dar_de_baja).
const AUSENCIAS = ['baja_medica', 'permiso', 'asuntos_propios', 'libranza_excepcional', 'nacimiento', 'suspendido', 'suspension_permiso'];
const ETIQUETAS = {
  activo: 'Activo', baja_medica: 'baja médica', permiso: 'permiso retribuido', asuntos_propios: 'asuntos propios',
  libranza_excepcional: 'libranza excepcional', nacimiento: 'baja por paternidad o maternidad', suspendido: 'suspendido',
  suspension_permiso: 'suspensión por retirada de permiso', pendiente_asignar: 'pendiente de asignar', vacaciones: 'vacaciones',
};
const queEs = (estado, tipoPermiso) => (estado === 'permiso' ? textoPermiso(tipoPermiso) : (ETIQUETAS[estado] || estado));
const tramoTexto = (desde, hasta) => (hasta ? `del ${dmy(desde)} al ${dmy(hasta)}` : `desde el ${dmy(desde)}, sin fecha de vuelta`);

// ═════════════════════════════════════════════════════════════════════════════
// SITUACIONES Y AUSENCIAS
// ═════════════════════════════════════════════════════════════════════════════

const situacionesDePersona = {
  nombre: 'situaciones_de_persona',
  titulo: 'Tramos de situación de un conductor (para corregirlos)',
  descripcion:
    'Lista los tramos de la situación de UN conductor de MADRID (activo, vacaciones, baja médica, permiso, libranza…), los más nuevos primero, ' +
    'con el id de cada tramo: es lo que piden corregir_ausencia, quitar_ausencia, cambiar_vacaciones y corregir_vacaciones. ' +
    'Dice también si tiene una baja en la empresa programada y, si ve Vacaciones, los días de vacaciones que pisó una baja y esperan decisión (con su id, para decidir_solape_vacaciones). ' +
    'NO da el motivo de los tramos (puede llevar un diagnóstico) ni el tipo de permiso. Solo lee.',
  ruta: ['GET', '/plantilla/api/ficha/1'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      desde: conDescripcion(ISO, 'Opcional: deja fuera los tramos que acabaron antes de esta fecha (AAAA-MM-DD).'),
    },
    required: ['conductor_id'],
    additionalProperties: false,
  },
  async ejecutar({ conductor_id: id, desde }, quien) {
    const c = await conductorDeMadrid(id);
    const tramos = await plantilla.situacionesDe(id, { desde: desde || null, limite: 80 });
    const r = recortar(tramos.map(t => ({
      id: t.id, situacion: t.estado, etiqueta: t.etiqueta, esAusencia: !!t.es_ausencia,
      desde: t.desde, hasta: t.hasta || null, vueltaPrevista: t.hasta_previsto || null,
      libra: t.libra_dias ? diasTexto(t.libra_dias) : null, ticket: t.ticket || null,
    })), 60);
    const out = { sede: 'madrid', conductorId: c.id, nombre: c.nombre, deAlta: c.deAlta, bajaProgramada: c.bajaPrevista, tramos: r.filas, total: r.total, recortada: r.recortada };
    if (quien.puede('/vacaciones/api/ficha/1')) {
      out.solapesPorDecidir = (await vacaciones.solapesDe({ conductorId: c.id })).filter(s => s.estado === 'pendiente')
        .map(s => ({ id: s.id, desde: s.desde, hasta: s.hasta, dias: s.dias, ticket: s.ticket }));
    }
    return out;
  },
};

const ponerAusencia = {
  nombre: 'poner_ausencia',
  titulo: 'Poner una ausencia a un conductor',
  descripcion:
    'Añade a un conductor de MADRID un tramo de ausencia suelto, como «Añadir ausencia» de su ficha en Plantilla: baja médica, permiso retribuido del convenio ' +
    '(con su tipo; solo quien tiene la llave de validar permisos), asuntos propios, libranza excepcional, baja por paternidad o maternidad o suspensión. ' +
    'No reemplaza nada: si pisa otro tramo suyo, el ERP dice cuál. Una baja médica que pisa unas vacaciones las recorta y esos días quedan por decidir en Vacaciones. ' +
    'Las vacaciones van con poner_vacaciones; irse de la empresa, con dar_de_baja; volver al trabajo, con cambiar_situacion. ' +
    'Lo que tiene vuelta (permiso, asuntos propios, libranza, paternidad) necesita «hasta». ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/ausencia'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      situacion: { type: 'string', enum: AUSENCIAS, description: 'Qué ausencia es.' },
      desde: conDescripcion(ISO, 'El primer día (AAAA-MM-DD).'),
      hasta: conDescripcion({ type: ['string', 'null'], format: 'date' }, 'El último día (AAAA-MM-DD). Una baja médica puede ir sin él (null): queda abierta.'),
      tipo_permiso: { type: 'string', maxLength: 40, description: 'Solo para «permiso»: el código del convenio (p. ej. PR_MATRIMONIO, PR_TRASLADO, PR_FALLECIMIENTO…).' },
      motivo: { type: 'string', maxLength: 500, description: 'Opcional: el motivo, como en la pantalla. Se guarda en la ficha.' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['conductor_id', 'situacion', 'desde'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const datos = { conductorId: c.id, estado: a.situacion, desde: a.desde, hasta: a.hasta || null,
      tipoPermiso: a.situacion === 'permiso' ? (a.tipo_permiso || null) : undefined, motivo: a.motivo || null, motivoExceso: a.motivo_exceso || undefined };
    const r = await legible(() => plantilla.comprobarAusencia(c.id, datos, paraPlantilla(quien)));
    const avisos = [];
    if (r.vacacionesRecortadas) avisos.push(`Pisa ${r.vacacionesRecortadas} tramo(s) de vacaciones: se recortan y esos días quedan por decidir en Vacaciones (devolverlos al saldo o mantenerlos).`);
    if (!c.deAlta) avisos.push('Hoy no está de alta en la empresa.');
    return {
      resumen: frase(`Poner a ${c.quien} ${queEs(a.situacion, datos.tipoPermiso)} ${tramoTexto(a.desde, datos.hasta)}` +
        (r.vacacionesRecortadas ? `; recorta ${r.vacacionesRecortadas} tramo(s) de vacaciones que pisa` : '') + '.'),
      detalle: { situacion: r.etiqueta, tipoPermiso: datos.tipoPermiso || null, avisos },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.anadirAusencia(d.conductorId, {
      estado: d.estado, desde: d.desde, hasta: d.hasta, tipoPermiso: d.tipoPermiso, motivo: d.motivo, motivoExceso: d.motivoExceso,
    }, paraPlantilla(quien)));
    return { hecho: `Puesta: ${queEs(d.estado, d.tipoPermiso)} ${tramoTexto(d.desde, d.hasta)}.`,
      tramoId: r && r.anadida ? String(r.anadida.id) : null, vacacionesRecortadas: (r && r.solapes) || 0 };
  },
};

const cambiarSituacion = {
  nombre: 'cambiar_situacion',
  titulo: 'Cambiar la situación de un conductor desde un día',
  descripcion:
    'Abre una situación NUEVA para un conductor de MADRID desde un día, como «Cambiar situación» de su ficha: lo que seguía vigente se cierra la víspera ' +
    'y lo que empezaba después dentro del tramo nuevo se quita (el resumen dice qué). El caso típico: «ha vuelto al trabajo» (situacion «activo» desde el día que vuelve), ' +
    'o una baja médica abierta desde hoy. Para añadir un tramo suelto sin tocar lo demás, poner_ausencia; para corregir uno ya puesto, corregir_ausencia; ' +
    'las vacaciones van con poner_vacaciones y la baja en la empresa con dar_de_baja. Sin «desde», hoy. ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/situacion'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      situacion: { type: 'string', enum: ['activo', 'pendiente_asignar', ...AUSENCIAS], description: 'La situación nueva.' },
      desde: conDescripcion(ISO, 'Desde qué día (AAAA-MM-DD). Sin él, hoy.'),
      vuelta_prevista: conDescripcion(ISO, 'Lo que tiene vuelta (permiso, asuntos propios, libranza, paternidad) la necesita: el último día (AAAA-MM-DD).'),
      tipo_permiso: { type: 'string', maxLength: 40, description: 'Solo para «permiso»: el código del convenio.' },
      motivo: { type: 'string', maxLength: 500, description: 'Opcional: el motivo, como en la pantalla.' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['conductor_id', 'situacion'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const desde = a.desde || hoyMadrid();
    const datos = { conductorId: c.id, estado: a.situacion, desde, hastaPrevisto: a.vuelta_prevista || null,
      tipoPermiso: a.situacion === 'permiso' ? (a.tipo_permiso || null) : undefined, motivo: a.motivo || null, motivoExceso: a.motivo_exceso || undefined };
    const r = await legible(() => plantilla.comprobarSituacion(c.id, datos, paraPlantilla(quien)));
    if (r.finContrato) throw fallo('Eso es irse de la empresa: hazlo con dar_de_baja.');
    const vispera = mas(desde, -1);
    const partes = [];
    if (r.seCierran.length) partes.push(`cierra el ${dmy(vispera)} ${unos(r.seCierran.map(t => `«${t.etiqueta}»`), 2)}`);
    if (r.seQuitan.length) partes.push(`quita ${r.seQuitan.length} tramo(s) que empezaban después (${unos(r.seQuitan.map(t => `${t.etiqueta} del ${dm(t.desde)}`), 2)})`);
    return {
      resumen: frase(`Cambiar la situación de ${c.quien} a ${queEs(a.situacion, datos.tipoPermiso)} desde el ${dmy(desde)}` +
        (r.previsto ? ` hasta el ${dmy(r.previsto)}` : '') + (partes.length ? `: ${partes.join(' y ')}` : '') + '.'),
      detalle: {
        situacion: r.etiqueta, desde, hasta: r.previsto,
        seCierran: r.seCierran.map(t => ({ id: t.id, situacion: t.etiqueta, desde: t.desde, hasta: t.hasta, quedaHasta: vispera })),
        seQuitan: r.seQuitan.map(t => ({ id: t.id, situacion: t.etiqueta, desde: t.desde, hasta: t.hasta })),
        avisos: r.conSolapes ? ['Pisa vacaciones: se recortan y esos días quedan por decidir en Vacaciones.'] : [],
      },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.cambiarSituacion(d.conductorId, {
      estado: d.estado, desde: d.desde, hastaPrevisto: d.hastaPrevisto, tipoPermiso: d.tipoPermiso, motivo: d.motivo, motivoExceso: d.motivoExceso,
    }, paraPlantilla(quien)));
    const v = r && r.vigencia;
    return { hecho: `Situación cambiada a ${queEs(d.estado, d.tipoPermiso)} desde el ${dmy(d.desde)}.`, tramoId: v && v.id ? String(v.id) : null };
  },
};

const corregirAusencia = {
  nombre: 'corregir_ausencia',
  titulo: 'Corregir un tramo de ausencia ya puesto',
  descripcion:
    'Corrige un tramo de la situación de un conductor de MADRID que se metió mal, como «Corregir» en su ficha: sus fechas, su vuelta (null la deja abierta, ' +
    'solo en lo que no tiene vuelta prevista, como una baja médica), el tipo de ausencia, el tipo de permiso o el motivo. Es la MISMA fila (conserva su ticket). ' +
    'El id del tramo sale de situaciones_de_persona. Las vacaciones no van aquí: cambiar_vacaciones (a futuro) o corregir_vacaciones (también las pasadas). ' +
    'Los permisos los corrige solo quien tiene la llave de validar permisos. ' + CONFIRMA,
  ruta: ['PUT', '/plantilla/api/conductor/1/situacion/1'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      tramo_id: ID_TRAMO,
      desde: conDescripcion(ISO, 'El primer día nuevo (AAAA-MM-DD).'),
      hasta: conDescripcion({ type: ['string', 'null'], format: 'date' }, 'El último día nuevo (AAAA-MM-DD), o null para dejarlo abierto.'),
      situacion: { type: 'string', enum: AUSENCIAS, description: 'Otro tipo de ausencia para la misma fila.' },
      tipo_permiso: { type: 'string', maxLength: 40, description: 'El código del permiso del convenio, si es (o pasa a ser) un permiso.' },
      motivo: { type: 'string', maxLength: 500, description: 'El motivo nuevo.' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['conductor_id', 'tramo_id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const cambios = {};
    if (a.desde !== undefined) cambios.desde = a.desde;
    if (a.hasta !== undefined) cambios.hasta = a.hasta;
    if (a.situacion !== undefined) cambios.estado = a.situacion;
    if (a.tipo_permiso !== undefined) cambios.tipoPermiso = a.tipo_permiso;
    if (a.motivo !== undefined) cambios.motivo = a.motivo;
    if (a.motivo_exceso !== undefined) cambios.motivoExceso = a.motivo_exceso;
    if (!Object.keys(cambios).filter(k => k !== 'motivoExceso').length) throw fallo('Di qué se corrige: las fechas, la situación, el tipo de permiso o el motivo.');
    const tramos = await plantilla.situacionesDe(c.id, { limite: 200 });
    const t = tramos.find(x => String(x.id) === String(a.tramo_id));
    if (!t) throw fallo(`${c.quien} no tiene ningún tramo con el id ${a.tramo_id}: míralo con situaciones_de_persona.`);
    if (t.estado === 'vacaciones') throw fallo('Ese tramo son vacaciones: se cambian con cambiar_vacaciones (a futuro) o corregir_vacaciones (también las pasadas).');
    if (!t.es_ausencia || t.estado === 'baja_empresa') throw fallo(`Ese tramo es «${t.etiqueta}», no una ausencia: para cambiar la situación desde un día, cambiar_situacion.`);
    const r = await legible(() => plantilla.comprobarEdicionAusencia(c.id, Number(a.tramo_id), cambios, paraPlantilla(quien)));
    if (r.sinCambios) throw fallo('Eso es lo que ya tiene: no cambia nada.');
    const nuevoEstado = cambios.estado || t.estado;
    const que = [];
    if (r.desde !== t.desde || (r.hasta || null) !== (t.hasta || null)) que.push(`pasa a ir ${tramoTexto(r.desde, r.hasta)}`);
    if (cambios.estado && cambios.estado !== t.estado) que.push(`pasa a ser ${queEs(cambios.estado, cambios.tipoPermiso)}`);
    else if (cambios.tipoPermiso !== undefined && t.estado === 'permiso') que.push('cambia el tipo de permiso');
    if (cambios.motivo !== undefined) que.push('cambia el motivo');
    return {
      resumen: frase(`Corregir el tramo de ${queEs(t.estado)} de ${c.quien} ${tramoTexto(t.desde, t.hasta)}: ${que.join(', ') || 'se corrige'}.`),
      detalle: { antes: { situacion: t.etiqueta, desde: t.desde, hasta: t.hasta }, despues: { situacion: ETIQUETAS[nuevoEstado] || nuevoEstado, desde: r.desde, hasta: r.hasta } },
      datos: { conductorId: c.id, tramoId: Number(a.tramo_id), cambios },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.editarAusencia(d.conductorId, d.tramoId, d.cambios, paraPlantilla(quien)));
    if (r && r.sinCambios) throw fallo('Ya estaba así: no se ha cambiado nada.');
    return { hecho: 'Tramo corregido.', tramoId: String(d.tramoId) };
  },
};

const quitarAusencia = {
  nombre: 'quitar_ausencia',
  titulo: 'Quitar un tramo de ausencia metido por error',
  descripcion:
    'Borra de la ficha de un conductor de MADRID un tramo de ausencia que se metió por error y NO pasó, como «Borrar» en su ficha. Queda en el libro de auditoría. ' +
    'Unas vacaciones solo se quitan si aún no han empezado, y solo quien las aprueba (si ya empezaron, se adelanta la vuelta con cambiar_vacaciones). ' +
    'Un permiso, solo quien tiene la llave de validar permisos. Si la ausencia fue real pero con otras fechas, corrígela (corregir_ausencia). ' +
    'El id del tramo sale de situaciones_de_persona. ' + CONFIRMA,
  ruta: ['DELETE', '/plantilla/api/conductor/1/situacion/1'],
  entrada: {
    type: 'object',
    properties: { conductor_id: ID_CONDUCTOR, tramo_id: ID_TRAMO },
    required: ['conductor_id', 'tramo_id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const tramos = await plantilla.situacionesDe(c.id, { limite: 200 });
    const t = tramos.find(x => String(x.id) === String(a.tramo_id));
    if (!t) throw fallo(`${c.quien} no tiene ningún tramo con el id ${a.tramo_id}: míralo con situaciones_de_persona.`);
    if (!t.es_ausencia || t.estado === 'baja_empresa') throw fallo(`Ese tramo es «${t.etiqueta}», no una ausencia: no se quita así.`);
    await legible(() => plantilla.comprobarBorradoAusencia(c.id, Number(a.tramo_id), paraPlantilla(quien)));
    return {
      resumen: frase(`Quitar de la ficha de ${c.quien} el tramo de ${queEs(t.estado)} ${tramoTexto(t.desde, t.hasta)}, como si no hubiera pasado (queda en el libro de auditoría).`),
      detalle: { situacion: t.etiqueta, desde: t.desde, hasta: t.hasta, ticket: t.ticket || null },
      datos: { conductorId: c.id, tramoId: Number(a.tramo_id) },
    };
  },
  async ejecutar(d, quien) {
    await legible(() => plantilla.borrarAusencia(d.conductorId, d.tramoId, paraPlantilla(quien)));
    return { hecho: 'Tramo quitado.' };
  },
};

const CAUSAS_BAJA = {
  voluntaria: 'baja voluntaria', prueba: 'no supera el periodo de prueba', no_incorpora: 'no se incorpora',
  despido_disciplinario: 'despido disciplinario', despido_objetivo: 'despido objetivo', fin_contrato: 'fin de contrato', otra: 'otra causa',
};

const darDeBaja = {
  nombre: 'dar_de_baja',
  titulo: 'Dar de baja a un conductor en la empresa',
  descripcion:
    'Da de baja en la empresa a un conductor de MADRID, como «Dar de baja» de su ficha. Con «fecha» (su último día) de hoy o pasada, la baja se da ya: se cierran su contrato, ' +
    'su turno, su situación y sus plazas del planificador, y se prepara su finiquito. Con fecha futura se PROGRAMA: sigue de alta y en sus plazas hasta ese día ' +
    '(desde el siguiente sus plazas quedan libres) y el ERP la da sola ese día; programarla pide «motivo». Antes de que empiece su contrato, cancela ese alta. ' +
    'Una baja voluntaria pide «comunicada» (el día de su carta) y, si es de plantilla propia, su carta entra en la cola de Firmas. Sin «fecha», hoy. ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/baja'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      fecha: conDescripcion(ISO, 'Su último día de contrato (AAAA-MM-DD). Sin ella, hoy.'),
      causa: { type: 'string', enum: Object.keys(CAUSAS_BAJA), description: 'La causa de la baja.' },
      motivo: { type: 'string', maxLength: 255, description: 'El motivo (sin él, la causa). Obligatorio para programarla.' },
      comunicada: conDescripcion(ISO, 'Solo en una baja voluntaria: el día en que la comunicó (la fecha de su carta).'),
    },
    required: ['conductor_id', 'causa'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    const c = await conductorDeMadrid(a.conductor_id);
    const r = await legible(() => plantilla.comprobarBaja(c.id, { fecha: a.fecha, causa: a.causa, motivo: a.motivo, comunicada: a.comunicada }));
    const carta = a.causa === 'voluntaria' && r.contrato.tipo === 'propia' && r.modo !== 'cancelar_alta';
    const porQue = CAUSAS_BAJA[a.causa];
    let resumen;
    if (r.modo === 'programar') {
      resumen = `Programar la baja de ${c.quien} (${porQue}) con último día el ${dmy(r.fecha)}: sigue de alta y en sus plazas hasta ese día y desde el siguiente quedan libres` +
        (r.programadaAntes ? ` (sustituye la programada para el ${dmy(r.programadaAntes.fecha)})` : '');
    } else if (r.modo === 'cancelar_alta') {
      resumen = `Cancelar el alta de ${c.quien}, que empezaba el ${dmy(r.contrato.alta)}: su contrato no llegó a empezar y se borra`;
    } else {
      resumen = `Dar de baja a ${c.quien} (${porQue}) con último día el ${dmy(r.fecha)}: se cierran su contrato, su turno, su situación y sus plazas, y se prepara su finiquito`;
    }
    return {
      resumen: frase(resumen + (carta ? ', y su carta de baja voluntaria entra en la cola de Firmas.' : '.')),
      detalle: { modo: r.modo, ultimoDia: r.fecha, causa: r.causaTexto, comunicada: r.comunicada || null, contrato: { tipo: r.contrato.tipo, alta: r.contrato.alta },
        bajaProgramadaAntes: r.programadaAntes ? r.programadaAntes.fecha : null },
      datos: { conductorId: c.id, fecha: r.fecha, causa: a.causa, motivo: a.motivo || null, comunicada: a.comunicada || null, modo: r.modo },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.darDeBaja(d.conductorId, { fecha: d.fecha, causa: d.causa, motivo: d.motivo, comunicada: d.comunicada }, paraPlantilla(quien)));
    if (r && r.programada) return { hecho: `Baja programada para el ${dmy(r.programada)}.`, programada: r.programada };
    return { hecho: d.modo === 'cancelar_alta' ? 'Alta cancelada: su contrato no llegó a empezar.' : `Baja dada con último día el ${dmy(d.fecha)}.` };
  },
};

const cancelarBajaProgramada = {
  nombre: 'cancelar_baja_programada',
  titulo: 'Cancelar la baja programada de un conductor',
  descripcion:
    'Cancela la baja en la empresa que un conductor de MADRID tiene programada para una fecha futura: sigue de alta sin fecha de salida. Queda en su expediente con ' +
    'por qué se iba a ir (el motivo con que se programó o, si no lo tenía, «motivo_baja») y por qué se cancela («motivo», obligatorio). ' +
    'Sus plazas desde ese día se liberaron al programarla y no vuelven solas. Si era voluntaria y su carta aún no se mandó, se descarta. ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/cancelar-baja'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Por qué se cancela la baja.' },
      motivo_baja: { type: 'string', maxLength: 255, description: 'Solo si al programarla no se apuntó: por qué se iba a dar de baja.' },
    },
    required: ['conductor_id', 'motivo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    const c = await conductorDeMadrid(a.conductor_id);
    const r = await legible(() => plantilla.comprobarCancelarBaja(c.id, { motivo: a.motivo, motivoBaja: a.motivo_baja }));
    return {
      resumen: frase(`Cancelar la baja de ${c.quien} programada para el ${dmy(r.fecha)}: sigue de alta sin fecha de salida (sus plazas desde ese día no vuelven solas).`),
      detalle: { fechaQueSeCancela: r.fecha },
      datos: { conductorId: c.id, motivo: a.motivo, motivoBaja: a.motivo_baja || null },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.cancelarBaja(d.conductorId, { motivo: d.motivo, motivoBaja: d.motivoBaja }, paraPlantilla(quien)));
    return { hecho: `Baja programada para el ${dmy(r.cancelada)} cancelada.` };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// VACACIONES DE LOS CONDUCTORES (la llave de aprobar: UNA persona)
// ═════════════════════════════════════════════════════════════════════════════

// Solo quien tiene la llave en su matriz ve estas herramientas. El superadmin y
// el desarrollador pasan este filtro (`puede` no distingue el acceso total), y
// `preparar` les da el mismo «solo las aprueba …» que la pantalla.
const apruebaVacaciones = q => q.puede('/vacaciones/aprobar');

const ponerVacaciones = {
  nombre: 'poner_vacaciones',
  titulo: 'Poner vacaciones a un conductor',
  descripcion:
    'Pone (aprueba) unas vacaciones a un conductor de la plantilla propia de MADRID, del «desde» al «hasta», con los DOS días de la semana que libra en ellas (no gastan). ' +
    'Solo quien tiene la llave de aprobar vacaciones (una sola persona). El resumen dice cuántos días gasta y cuántos le quedarían, con la misma cuenta que «Simular» de /vacaciones. ' +
    'Si dejan a la flota sin capacidad o pisan una fecha bloqueada, el ERP lo dice y pide «motivo_exceso». Si pisan otro tramo suyo, dice cuál. ' +
    'Para mirar antes sin preparar nada, simular_vacaciones. ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/ausencia'],
  puedeUsar: apruebaVacaciones,
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      desde: conDescripcion(ISO, 'El primer día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'El último día (AAAA-MM-DD).'),
      libra: LIBRA,
      motivo: { type: 'string', maxLength: 500, description: 'Opcional: una nota, como en la pantalla.' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['conductor_id', 'desde', 'hasta', 'libra'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    if (a.hasta < a.desde) throw fallo('«hasta» no puede ser antes que «desde»');
    const libra = diasLibra(a.libra);
    const datos = { conductorId: c.id, estado: 'vacaciones', desde: a.desde, hasta: a.hasta, libraDias: libra, motivo: a.motivo || null, motivoExceso: a.motivo_exceso || undefined };
    const r = await legible(() => plantilla.comprobarAusencia(c.id, datos, paraPlantilla(quien)));
    const sim = await legible(() => vacaciones.simular(c.id, { desde: a.desde, hasta: a.hasta, libra: libra.join(',') }));
    const avisos = [];
    if (sim.otraAusencia) avisos.push(`${sim.otraAusencia} de esos días ya tienen otra ausencia puesta.`);
    if (sim.quedaria < 0) avisos.push(`Se pasa de su saldo: le quedarían ${num(sim.quedaria)} días.`);
    if (r.datos && r.datos.motivo && r.datos.motivo !== datos.motivo) avisos.push('Van sin capacidad de la flota o en una fecha bloqueada: queda apuntado con el motivo dado.');
    return {
      resumen: frase(`Poner vacaciones a ${c.quien} del ${dmy(a.desde)} al ${dmy(a.hasta)}, librando ${diasTexto(libra)}: gasta ${num(sim.nuevos)} días y le quedarían ${num(sim.quedaria)}.`),
      detalle: { naturales: sim.naturales, gasta: sim.nuevos, libranzas: sim.libranzas, saldoHoy: sim.saldo, programadas: sim.programadas,
        quedaria: sim.quedaria, segunPlanificador: diasTexto(sim.segunPlanificador) || null, avisos },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => plantilla.anadirAusencia(d.conductorId, {
      estado: 'vacaciones', desde: d.desde, hasta: d.hasta, libraDias: d.libraDias, motivo: d.motivo, motivoExceso: d.motivoExceso,
    }, paraPlantilla(quien)));
    return { hecho: `Vacaciones puestas del ${dmy(d.desde)} al ${dmy(d.hasta)}.`, tramoId: r && r.anadida ? String(r.anadida.id) : null };
  },
};

const cambiarVacaciones = {
  nombre: 'cambiar_vacaciones',
  titulo: 'Cambiar unas vacaciones ya aprobadas (a futuro)',
  descripcion:
    'Cambia las fechas, los días que libra (de 2 a 6) o la nota de unas vacaciones ya puestas de un conductor de MADRID, como «Cambiar» en /vacaciones. SOLO A FUTURO: ' +
    'las que ya pasaron no se tocan; de las empezadas solo se mueve la vuelta (como pronto, hoy); las que no han empezado, a partir de mañana. ' +
    'Para corregir unas pasadas o cambiarles el tipo, corregir_vacaciones. Solo quien aprueba vacaciones. Si salieron de un ticket, el ticket lo apunta. ' +
    'El id del tramo sale de situaciones_de_persona. ' + CONFIRMA,
  ruta: ['PUT', '/vacaciones/api/conductor/1/vacaciones/1'],
  puedeUsar: apruebaVacaciones,
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      tramo_id: ID_TRAMO,
      desde: conDescripcion(ISO, 'El primer día nuevo (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'El último día nuevo (AAAA-MM-DD).'),
      libra: LIBRA,
      motivo: { type: 'string', maxLength: 500, description: 'La nota nueva.' },
    },
    required: ['conductor_id', 'tramo_id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const datos = { desde: a.desde, hasta: a.hasta, ...(a.libra ? { libraDias: diasLibra(a.libra) } : {}), ...(a.motivo !== undefined ? { motivo: a.motivo } : {}) };
    const r = await legible(() => vacaciones.comprobarCambioVacaciones(c.id, a.tramo_id, datos, paraPlantilla(quien)));
    const que = [];
    if (r.nuevas.desde !== r.antes.desde || r.nuevas.hasta !== r.antes.hasta) que.push(`pasan a ser del ${dmy(r.nuevas.desde)} al ${dmy(r.nuevas.hasta)}`);
    if (r.libra) que.push(`libra ${diasTexto(r.libra)}`);
    if (r.cambiaMotivo) que.push('cambia la nota');
    return {
      resumen: frase(`Cambiar las vacaciones de ${c.quien} del ${dmy(r.antes.desde)} al ${dmy(r.antes.hasta)}: ${que.join(', ')}` +
        (r.antes.ticket ? ` (lo apunta en su ticket ${r.antes.ticket})` : '') + '.'),
      detalle: { antes: { desde: r.antes.desde, hasta: r.antes.hasta, libra: diasTexto(r.antes.libra) || null },
        despues: { desde: r.nuevas.desde, hasta: r.nuevas.hasta, libra: r.libra ? diasTexto(r.libra) : (diasTexto(r.antes.libra) || null) } },
      datos: { conductorId: c.id, tramoId: Number(a.tramo_id), cambios: datos },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => vacaciones.cambiarVacaciones(d.conductorId, d.tramoId, d.cambios, paraPlantilla(quien)));
    return { hecho: `Vacaciones cambiadas: del ${dmy(r.cambiadas.desde)} al ${dmy(r.cambiadas.hasta)}.`, ticket: r.ticket || null };
  },
};

const TIPOS_CORRECCION = { vacaciones: 'vacaciones', libranza_excepcional: 'libranza excepcional', asuntos_propios: 'asuntos propios', permiso: 'permiso retribuido' };

const corregirVacaciones = {
  nombre: 'corregir_vacaciones',
  titulo: 'Corregir unas vacaciones, también las ya disfrutadas',
  descripcion:
    'Corrige unas vacaciones de un conductor de MADRID aunque ya hayan pasado, como «Corregir» en /vacaciones: otras fechas, otro tipo (libranza excepcional, asuntos propios ' +
    'o permiso retribuido) o borrarlas. Es la excepción a «solo a futuro» y por eso pide «por_que» (va al libro de auditoría con quién y cuándo). ' +
    'Solo quien aprueba vacaciones (y pasarlas a permiso, además, la llave de validar permisos). Si salieron de un ticket, el ticket lo apunta. ' + CONFIRMA,
  ruta: ['POST', '/vacaciones/api/conductor/1/vacaciones/1/corregir'],
  puedeUsar: apruebaVacaciones,
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      tramo_id: ID_TRAMO,
      por_que: { type: 'string', minLength: 5, maxLength: 500, description: 'Por qué se corrigen: queda en el libro de auditoría.' },
      borrar: { type: 'boolean', description: 'true para borrarlas del todo.' },
      pasar_a: { type: 'string', enum: Object.keys(TIPOS_CORRECCION), description: 'Otro tipo para el mismo tramo (sin él, siguen siendo vacaciones).' },
      desde: conDescripcion(ISO, 'El primer día nuevo (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'El último día nuevo (AAAA-MM-DD).'),
      motivo: { type: 'string', maxLength: 500, description: 'La nota nueva del tramo.' },
    },
    required: ['conductor_id', 'tramo_id', 'por_que'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const datos = { motivoCorreccion: a.por_que, borrar: a.borrar === true, ...(a.pasar_a ? { estado: a.pasar_a } : {}),
      ...(a.desde ? { desde: a.desde } : {}), ...(a.hasta ? { hasta: a.hasta } : {}), ...(a.motivo !== undefined ? { motivo: a.motivo } : {}) };
    const r = await legible(() => plantilla.comprobarCorreccionVacaciones(c.id, a.tramo_id, datos, paraPlantilla(quien)));
    const t = await vacaciones.tramoDeVacaciones(c.id, a.tramo_id);
    const ticket = t && t.ticket ? ` (lo apunta en su ticket ${t.ticket})` : '';
    const resumen = r.borrar
      ? `Borrar las vacaciones de ${c.quien} del ${dmy(r.antes.desde)} al ${dmy(r.antes.hasta)}, aunque ya hayan pasado (queda en el libro con el motivo)${ticket}.`
      : `Corregir las vacaciones de ${c.quien} del ${dmy(r.antes.desde)} al ${dmy(r.antes.hasta)}: pasan a ser ${TIPOS_CORRECCION[r.estado]} del ${dmy(r.desde)} al ${dmy(r.hasta)} (queda en el libro con el motivo)${ticket}.`;
    return {
      resumen: frase(resumen),
      detalle: { antes: { desde: r.antes.desde, hasta: r.antes.hasta }, despues: r.borrar ? null : { tipo: TIPOS_CORRECCION[r.estado], desde: r.desde, hasta: r.hasta } },
      datos: { conductorId: c.id, tramoId: Number(a.tramo_id), datos },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => vacaciones.corregirVacaciones(d.conductorId, d.tramoId, d.datos, paraPlantilla(quien)));
    return { hecho: r.texto };
  },
};

const decidirSolapeVacaciones = {
  nombre: 'decidir_solape_vacaciones',
  titulo: 'Decidir los días de vacaciones que pisó una baja médica',
  descripcion:
    'Cuando una baja médica pisa unas vacaciones de un conductor de MADRID, esos días esperan una decisión de quien aprueba vacaciones: «devueltos» (vuelven a su saldo) ' +
    'o «mantenidos» (siguen contando como disfrutados). El id del solape sale de situaciones_de_persona (solapesPorDecidir). Queda en el libro con la nota. ' + CONFIRMA,
  ruta: ['POST', '/vacaciones/api/solape/1'],
  puedeUsar: apruebaVacaciones,
  entrada: {
    type: 'object',
    properties: {
      solape_id: { type: 'integer', minimum: 1, description: 'El id del solape (solapesPorDecidir de situaciones_de_persona).' },
      decision: { type: 'string', enum: ['devueltos', 'mantenidos'], description: 'devueltos: vuelven al saldo; mantenidos: siguen siendo vacaciones disfrutadas.' },
      nota: { type: 'string', maxLength: 2000, description: 'Opcional: por qué.' },
    },
    required: ['solape_id', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const llave = await plantilla.vacacionesParaLaPantalla(paraPlantilla(quien));
    if (!llave.puede) {
      throw fallo(llave.quien ? `Las vacaciones solo las aprueba ${llave.quien}. Puedes verlas, pero no decidir esto.`
        : 'Nadie tiene la llave de aprobar vacaciones: hay que dársela a alguien en Usuarios y permisos.');
    }
    const [s] = await vacaciones.solapesDe({ id: a.solape_id });
    if (!s) throw fallo(`No hay ningún solape con el id ${a.solape_id}.`);
    if (s.estado !== 'pendiente') throw fallo(`Ese solape ya está decidido («${s.estado}»).`);
    return {
      resumen: frase(`Los ${s.dias} día(s) de vacaciones de ${nombreNatural(s.nombre)} (ficha ${s.conductorId}) que pisó una baja (del ${dmy(s.desde)} al ${dmy(s.hasta)}): ` +
        (a.decision === 'devueltos' ? 'se devuelven a su saldo.' : 'se mantienen como vacaciones disfrutadas.')),
      detalle: { decision: a.decision, dias: s.dias, desde: s.desde, hasta: s.hasta },
      datos: { solapeId: Number(a.solape_id), decision: a.decision, nota: a.nota || '' },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => vacaciones.resolverSolape(d.solapeId, { decision: d.decision, nota: d.nota }, paraPlantilla(quien)));
    return { hecho: `${r.texto}.` };
  },
};

// APLICAR UN TICKET: lo que pide el conductor por el formulario (vacaciones, una
// baja, un permiso) se convierte en el tramo de su ficha y el ticket queda
// «Ejecutado», como «Aplicar» en la bandeja de RR. HH. Aplicar un ticket de
// vacaciones ES aprobarlas: la llave de una sola persona. Los tickets de salud y
// de nómina, solo con su llave (ticketera.SENSIBLES): sin ella no existen.
const ticketVisible = (t, quien) => !!t && !ticketera.SENSIBLES.some(s => s.subtipos.includes(t.subtipoCodigo) && !quien.puede(s.clave));

const aplicarTicketAusencia = {
  nombre: 'aplicar_ticket_ausencia',
  titulo: 'Aplicar un ticket de vacaciones, baja o permiso (aprobarlo)',
  descripcion:
    'Convierte un ticket de la bandeja de RR. HH. (por su código, p. ej. RH-1234; los da tickets_rrhh) en el tramo de la ficha del conductor y deja el ticket «Ejecutado», ' +
    'como «Aplicar» en la Ticketera: unas VACACIONES pedidas se aprueban así (solo quien tiene la llave de aprobar vacaciones, y con «libra», los días que libra, de 2 a 6), ' +
    'y una baja o un permiso quedan puestos. Por defecto, las fechas y la situación que propone el ticket; se pueden corregir. El ticket tiene que estar enlazado con su conductor. ' +
    'Si pisa otro tramo suyo, o pasa de la capacidad o del convenio, el ERP lo dice. ' + CONFIRMA,
  ruta: ['POST', '/ticketera/aplicar'],
  entrada: {
    type: 'object',
    properties: {
      codigo: { type: 'string', minLength: 3, maxLength: 40, description: 'El código del ticket (RH-…).' },
      situacion: { type: 'string', enum: ['vacaciones', ...AUSENCIAS], description: 'Opcional: otra situación que la que propone el ticket.' },
      desde: conDescripcion(ISO, 'Opcional: otro primer día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'Opcional: otro último día (AAAA-MM-DD).'),
      libra: LIBRA,
      tipo_permiso: { type: 'string', maxLength: 40, description: 'Si es un permiso: el código del convenio.' },
      motivo: { type: 'string', maxLength: 500, description: 'Opcional (sin él, «Ticket RH-…»).' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['codigo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const t = await ticketera.porCodigo(a.codigo);
    if (!ticketVisible(t, quien) || t.areaCodigo !== 'RRHH') throw fallo(`No hay ningún ticket con el código ${String(a.codigo).slice(0, 40)} en tu bandeja de RR. HH.`);
    if (!t.estadoAbre) throw fallo(`«${t.subtipo}» no abre una ausencia: eso solo lo hacen vacaciones, bajas y permisos`);
    if (!t.conductorId) throw fallo('Este ticket no está enlazado con nadie. Enlázalo primero: sin saber de quién es, no se le puede poner una ausencia.');
    const desde = a.desde || t.fechaIniIso || null;
    const hasta = a.hasta || t.fechaFinIso || null;
    if (!desde) throw fallo('Falta la fecha de inicio: el ticket no la trae, dila con «desde».');
    const cual = a.situacion || t.estadoAbre;
    if (![...AUSENCIAS, 'vacaciones'].includes(cual)) throw fallo(`«${cual}» no es una ausencia que se pueda aplicar`);
    if (cual === 'vacaciones' || t.subtipoCodigo === 'VACACIONES') {
      const llave = await plantilla.vacacionesParaLaPantalla(paraPlantilla(quien));
      if (!llave.puede) {
        throw fallo(llave.quien ? `Las vacaciones solo las aprueba ${llave.quien}. Puedes verlas, pero no aprobarlas, rechazarlas ni cambiarlas.`
          : 'Nadie tiene la llave de aprobar vacaciones: hay que dársela a alguien en Usuarios y permisos.');
      }
    }
    const c = await conductorDeMadrid(t.conductorId);
    // La pantalla los pide a mano antes de aplicar (db/233): sin ellos el ERP no
    // las pone, y es lo primero que hay que decir (antes que la capacidad).
    if (cual === 'vacaciones' && !a.libra) throw fallo('Unas vacaciones llevan los días de la semana que libra en ellas, de 2 a 6: dilos en «libra» (p. ej. [6, 7] o [5, 6, 7]).');
    const libra = cual === 'vacaciones' ? diasLibra(a.libra) : undefined;
    const datos = { ticketId: t.id, codigo: t.codigo, estado: cual, desde, hasta, tipoPermiso: cual === 'permiso' ? (a.tipo_permiso || null) : undefined,
      libraDias: libra, motivo: a.motivo || null, motivoExceso: a.motivo_exceso || undefined };
    await legible(() => plantilla.comprobarAusencia(c.id, { estado: cual, desde, hasta, tipoPermiso: datos.tipoPermiso, libraDias: libra, motivoExceso: datos.motivoExceso },
      paraPlantilla(quien)));
    let cifras = '';
    let detalle = { situacion: ETIQUETAS[cual] || cual, desde, hasta, ticket: { codigo: t.codigo, estado: t.estadoEtiqueta, propone: t.estadoAbre } };
    if (cual === 'vacaciones') {
      const sim = await legible(() => vacaciones.simular(c.id, { desde, hasta, libra: libra.join(',') }));
      cifras = `, librando ${diasTexto(libra)}: gasta ${num(sim.nuevos)} días y le quedarían ${num(sim.quedaria)}`;
      detalle = { ...detalle, gasta: sim.nuevos, saldoHoy: sim.saldo, quedaria: sim.quedaria };
    }
    return {
      resumen: frase(`Aplicar el ticket ${t.codigo} de ${c.quien}: ${queEs(cual, datos.tipoPermiso)} ${tramoTexto(desde, hasta)}${cifras}; el ticket queda «Ejecutado».`),
      detalle,
      datos,
    };
  },
  async ejecutar(d, quien) {
    await legible(() => ticketera.aplicar(d.ticketId, {
      desde: d.desde, hasta: d.hasta, estado: d.estado, motivo: d.motivo, tipoPermiso: d.tipoPermiso, libraDias: d.libraDias, motivoExceso: d.motivoExceso,
    }, paraPlantilla(quien)));
    return { hecho: `Ticket ${d.codigo} aplicado: ${queEs(d.estado, d.tipoPermiso)} ${tramoTexto(d.desde, d.hasta)}.` };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// AUSENCIAS QUE VALIDA RR. HH. O CONFIRMA TRÁFICO (/ausencias)
// ═════════════════════════════════════════════════════════════════════════════

const ausenciasPorValidar = {
  nombre: 'ausencias_por_validar',
  titulo: 'Ausencias por validar (las de quien no salió)',
  descripcion:
    'Las ausencias que detecta el ERP (conductores de plantilla propia de MADRID que tenían que salir y no salieron sin nada que lo explique), como /ausencias: ' +
    'por defecto las pendientes, la más reciente primero, con su id (para decidir_ausencias), el día, la persona, los días seguidos sin salir y quién la decide ' +
    '(desde el 26/11/2026 las confirma Tráfico; las de antes, RR. HH.). Sin las notas. Solo lee.',
  ruta: ['GET', '/ausencias/api/lista'],
  entrada: {
    type: 'object',
    properties: {
      estado: { type: 'string', enum: ['pendiente', 'injustificada', 'justificada', 'baja_medica', 'permiso', 'ya_no_es', 'todas'], default: 'pendiente', description: 'Cuáles (por defecto, las pendientes).' },
      desde: conDescripcion(ISO, 'Opcional: desde este día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'Opcional: hasta este día (AAAA-MM-DD).'),
      conductor_id: { type: 'integer', minimum: 1, description: 'Opcional: solo las de esta ficha.' },
    },
    additionalProperties: false,
  },
  async ejecutar(a, quien) {
    const r = await legible(() => ausencias.lista(paraPlantilla(quien)));
    if (r.sinTabla) return { filas: [], total: 0, recortada: false, aviso: 'Las ausencias aún no están en esta base.' };
    const filas = r.filas
      .filter(f => a.estado === 'todas' || f.estado === a.estado)
      .filter(f => (!a.desde || f.dia >= a.desde) && (!a.hasta || f.dia <= a.hasta))
      .filter(f => !a.conductor_id || String(f.conductor_id) === String(a.conductor_id))
      .map(f => ({ id: f.id, conductorId: f.conductor_id, nombre: nombreNatural(f.nombre), dia: f.dia, estado: f.estado,
        diasSeguidos: f.racha || 0, decide: f.dia >= r.desdeTrafico ? 'trafico' : 'rrhh' }));
    const x = recortar(filas, 150);
    return { sede: 'madrid', puedeValidar: !!r.puedeValidar, puedeTrafico: !!r.puedeTrafico, desdeTrafico: r.desdeTrafico, filas: x.filas, total: x.total, recortada: x.recortada };
  },
};

const DECISIONES = { injustificada: 'injustificada', justificada: 'justificada', baja_medica: 'baja médica', permiso: 'permiso' };

const decidirAusencias = {
  nombre: 'decidir_ausencias',
  titulo: 'Decidir ausencias (injustificada, justificada, baja o permiso)',
  descripcion:
    'Decide ausencias de /ausencias (sus ids, de ausencias_por_validar). «injustificada»: cuenta como absentismo. «justificada»: pide «nota»; las de desde el 26/11/2026 ' +
    'las confirma Tráfico y piden «horas»: nace una J de Tráfico ya aprobada con esas horas. Varias a la vez solo injustificada o justificada. ' +
    '«baja_medica» o «permiso» (este con «tipo_permiso»): de UNA en una, es de RR. HH. (la llave de validar), abre ese tramo en su ficha del «desde» al «hasta» ' +
    '(por defecto el día de la ausencia; «hasta» null la deja abierta) y resuelve sus ausencias de esas fechas. Cada uno decide lo suyo: el ERP lo dice. ' + CONFIRMA,
  ruta: ['POST', '/ausencias/api/decidir'],
  entrada: {
    type: 'object',
    properties: {
      ausencia_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 50, uniqueItems: true, description: 'Los ids de las ausencias.' },
      decision: { type: 'string', enum: Object.keys(DECISIONES) },
      nota: { type: 'string', maxLength: 2000, description: 'Obligatoria en «justificada»: por qué.' },
      horas: { type: 'number', minimum: 0, maximum: 24, description: 'Las horas que se le justifican (justificada por Tráfico), p. ej. 8.' },
      desde: conDescripcion(ISO, 'Baja o permiso: desde qué día (por defecto, el de la ausencia).'),
      hasta: conDescripcion({ type: ['string', 'null'], format: 'date' }, 'Baja o permiso: hasta qué día (por defecto, el de la ausencia; null la deja abierta).'),
      tipo_permiso: { type: 'string', maxLength: 40, description: 'Permiso: el código del convenio.' },
      motivo_exceso: MOTIVO_EXCESO,
    },
    required: ['ausencia_ids', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const datos = { ids: a.ausencia_ids.map(String), estado: a.decision, nota: a.nota || '', horas: a.horas,
      desde: a.desde, hasta: a.hasta === undefined ? undefined : a.hasta, tipoPermiso: a.tipo_permiso, motivoExceso: a.motivo_exceso };
    const r = await legible(() => ausencias.comprobarDecision(datos, paraPlantilla(quien)));
    const de = f => `${nombreNatural(f.nombre)} (ficha ${f.conductorId}) el ${dm(f.dia)}`;
    let resumen;
    if (a.decision === 'injustificada') {
      resumen = `Marcar como injustificada${r.filas.length > 1 ? 's' : ''} ${r.filas.length} ausencia(s), que cuentan como absentismo: ${unos(r.filas.map(de))}.`;
    } else if (a.decision === 'justificada') {
      resumen = `Dar por justificada${r.filas.length > 1 ? 's' : ''} ${r.filas.length} ausencia(s): ${unos(r.filas.map(de))}` +
        (r.conJ ? `, con una J de Tráfico ya aprobada de ${num(r.horas)} h a cada una${r.conJ < r.filas.length ? ` de las ${r.conJ} desde el 26/11/2026` : ''}.` : '.');
    } else {
      const f = r.filas[0];
      resumen = `Abrir ${queEs(a.decision, a.tipo_permiso)} a ${nombreNatural(f.nombre)} (ficha ${f.conductorId}) ${tramoTexto(r.desde, r.hasta)} por la ausencia del ${dmy(f.dia)}, y resolver sus ausencias de esas fechas.`;
    }
    return {
      resumen: frase(resumen),
      detalle: { decision: DECISIONES[a.decision], ausencias: r.filas.map(f => ({ id: f.id, conductorId: f.conductorId, nombre: nombreNatural(f.nombre), dia: f.dia })),
        horasJ: r.conJ ? r.horas : null },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => ausencias.decidir(d, paraPlantilla(quien)));
    return { hecho: `${r.decididas} ausencia(s) decididas: ${DECISIONES[d.estado]}.`, decididas: r.decididas, tramoId: r.situacionId || null };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// J Y −J
// ═════════════════════════════════════════════════════════════════════════════

const DESTINOS = { trafico: 'Tráfico', rrhh: 'RR. HH.', taller: 'Taller' };
const TIPOS_J = { trafico: 'Tráfico', rrhh: 'RR. HH.', bolt: 'BOLT', taller: 'Taller', companero: 'Por compañero' };

const ponerJ = {
  nombre: 'poner_j',
  titulo: 'Poner una J (justificar horas de un día)',
  descripcion:
    'Justifica un día de un conductor de MADRID con horas, como «Justificar» en la Bitácora: las «horas» se SUMAN a las de BOLT de ese día (0 a 24; sin horas, la J va sin horas). ' +
    'Pide «observacion» (qué pasó) y a quién se manda para aprobarla (Tráfico por defecto, RR. HH. o Taller): nace PENDIENTE y cuenta como presunta hasta que se apruebe en Justificantes, ' +
    'salvo que quien la pone sea quien la aprueba (su función de Organización): entonces nace aprobada. ' +
    'Si ese día ya tenía J, la sustituye (si estaba aprobada y cambia, vuelve a pendiente). Un día marcado a mano como libranza no se justifica. ' + CONFIRMA,
  ruta: ['POST', '/bitacora/api/justificar'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      dia: conDescripcion(ISO, 'El día de la jornada (AAAA-MM-DD).'),
      horas: { type: 'number', minimum: 0, maximum: 24, description: 'Las horas que se justifican (se suman a las de BOLT), p. ej. 7.5.' },
      observacion: { type: 'string', minLength: 3, maxLength: 1000, description: 'Qué pasó: lo lee quien la aprueba.' },
      destino: { type: 'string', enum: Object.keys(DESTINOS), default: 'trafico', description: 'Quién la aprueba.' },
    },
    required: ['conductor_id', 'dia', 'observacion'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const r = await legible(() => bitacora.comprobarJ({ conductorId: c.id, dia: a.dia, horas: a.horas, observacion: a.observacion, tipo: a.destino }));
    // Las dos aprobaciones (db/334): la de quien la aprueba nace aprobada.
    const puede = await legible(() => justificantes.quePuedeJ(quien && quien.usuarioId));
    const nace = puede.aprueba.includes(r.tipo) ? 'que nace aprobada: la aprueba esta misma persona' : `para que la apruebe ${DESTINOS[r.tipo]}`;
    const h = r.horas == null ? 'sin horas' : `de ${num(r.horas)} h`;
    let antes = '';
    if (r.antes) {
      antes = ` (sustituye la que tenía, ${r.antes.horas == null ? 'sin horas' : `de ${num(r.antes.horas)} h`}` +
        (r.antes.estado === 'aprobada' ? ', que estaba aprobada y vuelve a pendiente si cambia' : '') + ')';
    }
    return {
      resumen: frase(`Poner una J ${h} a ${c.quien} el ${dmy(a.dia)}, ${nace}${antes}.`),
      detalle: { dia: a.dia, horas: r.horas, aprueba: DESTINOS[r.tipo], antes: r.antes },
      datos: { conductorId: c.id, dia: a.dia, horas: r.horas, observacion: a.observacion, tipo: r.tipo },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => bitacora.justificar({ conductorId: d.conductorId, dia: d.dia, horas: d.horas, observacion: d.observacion, tipo: d.tipo }, quien.usuarioId));
    const como = r.reaprobada ? 'aprobada y reaprobada' : r.aprobada ? 'aprobada (ya cuenta)' : 'pendiente de aprobar';
    return { hecho: `J puesta el ${dmy(d.dia)}: ${como}.`, jId: String(r.justificanteId), volvioAPendiente: !!r.volvioAPendiente };
  },
};

const anularJ = {
  nombre: 'anular_j',
  titulo: 'Quitar la J de un día',
  descripcion:
    'Quita la J de un día de un conductor de MADRID, como «Anular» en la Bitácora: queda ANULADA (no borrada) con quién y por qué, y el día vuelve a estar sin justificar. ' +
    'Pide «motivo». Para rechazar una J pendiente desde la cola de aprobación, resolver_j. ' + CONFIRMA,
  ruta: ['POST', '/bitacora/api/anular-justificante'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      dia: conDescripcion(ISO, 'El día (AAAA-MM-DD).'),
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Por qué se quita: queda en el historial de la J.' },
    },
    required: ['conductor_id', 'dia', 'motivo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    const c = await conductorDeMadrid(a.conductor_id);
    const j = await bitacora.jDelDia(c.id, a.dia);
    if (!j) throw fallo(`${c.quien} no tiene ninguna J el ${dmy(a.dia)}.`);
    return {
      resumen: frase(`Quitar la J de ${c.quien} del ${dmy(a.dia)} (${j.horas == null ? 'sin horas' : `${num(j.horas)} h`}, ${j.estado}): queda anulada con el motivo, no borrada.`),
      detalle: { dia: a.dia, horas: j.horas, estado: j.estado, tipo: TIPOS_J[j.tipo] || j.tipo },
      datos: { conductorId: c.id, dia: a.dia, motivo: a.motivo },
    };
  },
  async ejecutar(d, quien) {
    await legible(() => bitacora.anularJustificante({ conductorId: d.conductorId, dia: d.dia, motivo: d.motivo }, quien.usuarioId));
    return { hecho: `J del ${dmy(d.dia)} anulada.` };
  },
};

const CASUISTICAS = Object.fromEntries((bitacora.CASUISTICAS_MENOS_J || []).map(x => [x.codigo, x.etiqueta]));

const ponerMenosJ = {
  nombre: 'poner_menos_j',
  titulo: 'Poner una −J (constancia de un perjuicio)',
  descripcion:
    'Pone una −J a un conductor de MADRID un día, como en la Bitácora: constancia de un perjuicio a la empresa (p. ej. un compañero que se quedó sin salir por su culpa). ' +
    'Nace pendiente y se aprueba en Justificantes; NO toca horas, nómina ni letra. Pide «casuistica» y «motivo» (lo lee quien la aprueba); ' +
    'opcional el perjudicado («companero_id») y el tiempo que costó («horas»). ' + CONFIRMA,
  ruta: ['POST', '/bitacora/api/menos-j'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      dia: conDescripcion(ISO, 'El día (AAAA-MM-DD).'),
      casuistica: { type: 'string', enum: Object.keys(CASUISTICAS).length ? Object.keys(CASUISTICAS) : ['perjuicio_empresa'], description: 'Qué fue.' },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Qué pasó: lo lee quien la aprueba.' },
      companero_id: { type: 'integer', minimum: 1, description: 'Opcional: la ficha del compañero perjudicado.' },
      horas: { type: 'number', minimum: 0, maximum: 24, description: 'Opcional: el tiempo que costó, en horas.' },
    },
    required: ['conductor_id', 'dia', 'casuistica', 'motivo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    const c = await conductorDeMadrid(a.conductor_id);
    const r = await legible(async () => bitacora.comprobarMenosJ({ conductorId: c.id, dia: a.dia, casuistica: a.casuistica, motivo: a.motivo, companeroId: a.companero_id, horas: a.horas }));
    const comp = r.comp ? await conductorDeMadrid(r.comp) : null;
    return {
      resumen: frase(`Poner una −J a ${c.quien} el ${dmy(a.dia)} («${CASUISTICAS[r.casuistica] || r.casuistica}»${comp ? `, perjudicado ${comp.quien}` : ''}` +
        `${r.minutos ? `, ${num(r.minutos / 60)} h` : ''}): nace pendiente de aprobar y no toca horas ni nómina.`),
      detalle: { dia: a.dia, casuistica: CASUISTICAS[r.casuistica] || r.casuistica, perjudicado: comp ? comp.quien : null, minutos: r.minutos },
      datos: { conductorId: c.id, dia: a.dia, casuistica: r.casuistica, motivo: a.motivo, companeroId: r.comp || null, horas: a.horas == null ? null : a.horas },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => bitacora.ponerMenosJ({ conductorId: d.conductorId, dia: d.dia, casuistica: d.casuistica, motivo: d.motivo,
      companeroId: d.companeroId, horas: d.horas }, quien.usuarioId));
    return { hecho: `−J puesta el ${dmy(d.dia)}: pendiente de aprobar.`, menosJId: String(r.id) };
  },
};

const jPorAprobar = {
  nombre: 'j_por_aprobar',
  titulo: 'J y −J pendientes de aprobar',
  descripcion:
    'La cola de Justificantes: las J pendientes de aprobar (de un tipo: tráfico, rrhh, bolt, taller, companero; o todas) o las −J («menos_j»), la más antigua primero, ' +
    'con su id (para resolver_j y resolver_menos_j), la persona, el día, a quién va y las horas. Con estado «reaprobar», las J ya aprobadas (ya cuentan) que esperan la ' +
    'segunda aprobación, la de encima (desde el 01/12/2026). «puedes» dice qué tipos aprueba y cuáles reaprueba la persona (sus funciones de Organización): ' +
    'las demás no las puede resolver. Sin la observación ni el motivo (texto libre: se lee en el ERP). Solo lee.',
  ruta: ['GET', '/justificantes/api/cola'],
  entrada: {
    type: 'object',
    properties: {
      tipo: { type: 'string', enum: [...Object.keys(TIPOS_J), 'menos_j', 'todas'], default: 'todas', description: 'Qué J (o las −J).' },
      estado: { type: 'string', enum: ['pendiente', 'reaprobar'], default: 'pendiente',
        description: 'pendiente: por aprobar (la primera aprobación). reaprobar: aprobadas que esperan la reaprobación. Las −J, solo pendiente.' },
      desde: conDescripcion(ISO, 'Opcional: desde este día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'Opcional: hasta este día (AAAA-MM-DD).'),
    },
    additionalProperties: false,
  },
  async ejecutar(a, quien) {
    const tipo = a.tipo === 'todas' ? undefined : a.tipo;
    const estado = a.tipo !== 'menos_j' && a.estado === 'reaprobar' ? 'reaprobar' : 'pendiente';
    const r = await legible(() => justificantes.cola({ estado, tipo, desde: a.desde, hasta: a.hasta }, { id: quien.usuarioId, rol: quien.rol }));
    const filas = a.tipo === 'menos_j'
      ? r.filas.map(f => ({ id: f.id, conductorId: f.conductorId, conductor: f.conductor, dia: f.dia, casuistica: f.etiqueta,
        horas: f.minutos != null ? Math.round(f.minutos / 6) / 10 : null, perjudicado: f.companero || null }))
      : r.filas.map(f => ({ id: f.id, conductorId: f.conductorId, conductor: f.conductor, dia: f.dia, aprueba: TIPOS_J[f.tipo] || f.tipo, horas: f.horas }));
    const x = recortar(filas, 150);
    return { que: a.tipo === 'menos_j' ? 'menos_j' : 'j', estado, pendientesPorTipo: r.pendientes,
      ...(r.porReaprobar ? { porReaprobarPorTipo: r.porReaprobar } : {}), ...(r.puede ? { puedes: r.puede } : {}),
      filas: x.filas, total: x.total, recortada: x.recortada };
  },
};

const resolverJ = {
  nombre: 'resolver_j',
  titulo: 'Aprobar, reaprobar o rechazar J',
  descripcion:
    'Aprueba, reaprueba o rechaza J de la cola de Justificantes (sus ids, de j_por_aprobar), una o varias. Aprobada (la primera aprobación), sus horas entran en la Bitácora y en la nómina; ' +
    'reaprobada (la segunda, de una ya aprobada), queda confirmada; rechazada, se anula con quién y por qué («motivo», obligatorio), sale de la Bitácora y de la nómina, y queda la alerta para volver a llamar. ' +
    'Cada persona solo puede con los tipos de su función de Organización («puedes» en j_por_aprobar). Si alguna no se puede al hacerse, se dice cuál y las demás se hacen. ' + CONFIRMA,
  ruta: ['POST', '/justificantes/api/1/aprobar'],
  entrada: {
    type: 'object',
    properties: {
      j_ids: { type: 'array', items: { type: 'integer', minimum: 1 }, minItems: 1, maxItems: 30, uniqueItems: true, description: 'Los ids de las J.' },
      decision: { type: 'string', enum: ['aprobar', 'reaprobar', 'rechazar'] },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Obligatorio para rechazar: el que la puso tiene que saber por qué.' },
    },
    required: ['j_ids', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    if (a.decision === 'rechazar' && !String(a.motivo || '').trim()) throw fallo('El motivo del rechazo es obligatorio: el que la puso tiene que saber por qué');
    // Las dos aprobaciones (db/334): cada uno, con los tipos de su función.
    const puede = await legible(() => justificantes.quePuedeJ(quien && quien.usuarioId));
    const js = [];
    for (const id of a.j_ids) {
      const j = await justificantes.unaJ(id);
      if (!j) throw fallo(`No hay ninguna J con el id ${id}.`);
      const deQuien = `La J ${id} (${j.conductor}, ${dmy(j.dia)})`;
      if (a.decision === 'aprobar' && j.estado !== 'pendiente') throw fallo(`${deQuien} no está pendiente: está ${j.estado}.`);
      if (a.decision === 'reaprobar' && !j.porReaprobar) throw fallo(`${deQuien} no está por reaprobar: ${j.estado === 'pendiente' ? 'aún no se aprobó' : j.reaprobada ? 'ya se reaprobó' : `está ${j.estado}`}.`);
      if (a.decision === 'rechazar' && j.estado === 'rechazada') throw fallo(`${deQuien} ya está rechazada.`);
      const tipo = TIPOS_J[j.tipo] || j.tipo;
      if (a.decision === 'aprobar' && !puede.aprueba.includes(j.tipo)) throw fallo(`${deQuien} es de ${tipo}: aprobarla no le toca a esta persona (su función de Organización).`);
      if (a.decision === 'reaprobar' && !puede.reaprueba.includes(j.tipo)) throw fallo(`${deQuien} es de ${tipo}: reaprobarla no le toca a esta persona (su función de Organización).`);
      if (a.decision === 'rechazar' && !(j.estado === 'pendiente' ? puede.aprueba : puede.reaprueba).includes(j.tipo)) {
        throw fallo(`${deQuien} es de ${tipo}: rechazarla no le toca a esta persona (${j.estado === 'pendiente' ? 'es de quien la aprueba' : 'ya está aprobada: es de quien la reaprueba'}).`);
      }
      js.push(j);
    }
    const de = j => `${j.conductor} el ${dm(j.dia)}${j.horas != null ? ` (${num(j.horas)} h)` : ''}`;
    const VERBO = { aprobar: 'Aprobar', reaprobar: 'Reaprobar', rechazar: 'Rechazar' };
    const LUEGO = {
      aprobar: '; sus horas entran en la Bitácora y la nómina.',
      reaprobar: '; ya contaban y quedan confirmadas.',
      rechazar: js.some(j => j.estado === 'aprobada') ? '; se anulan con el motivo y sus horas salen de la Bitácora y la nómina.' : '; se anulan con el motivo.',
    };
    return {
      resumen: frase(`${VERBO[a.decision]} ${js.length} J: ${unos(js.map(de))}${LUEGO[a.decision]}`),
      detalle: { decision: a.decision, j: js.map(j => ({ id: j.id, conductorId: j.conductorId, conductor: j.conductor, dia: j.dia, horas: j.horas, tipo: TIPOS_J[j.tipo] || j.tipo, estado: j.estado })) },
      datos: { ids: js.map(j => j.id), decision: a.decision, motivo: a.motivo || null },
    };
  },
  async ejecutar(d, quien) {
    const hechas = [], fallidas = [];
    for (const id of d.ids) {
      try {
        if (d.decision === 'aprobar') await justificantes.aprobar(id, quien.usuarioId);
        else if (d.decision === 'reaprobar') await justificantes.reaprobar(id, quien.usuarioId);
        else await justificantes.rechazar(id, quien.usuarioId, d.motivo);
        hechas.push(id);
      } catch (e) {
        if (esDeDentro(e)) throw e;
        fallidas.push({ id, error: e.message });
      }
    }
    if (!hechas.length) throw fallo(`No se ha hecho ninguna: ${fallidas.map(f => `J ${f.id}: ${f.error}`).join(' · ')}`);
    const HECHAS = { aprobar: 'aprobada(s)', reaprobar: 'reaprobada(s)', rechazar: 'rechazada(s)' };
    return { hecho: `${hechas.length} J ${HECHAS[d.decision] || d.decision}${fallidas.length ? `; ${fallidas.length} no (ver «fallidas»)` : ''}.`, hechas, fallidas };
  },
};

const resolverMenosJ = {
  nombre: 'resolver_menos_j',
  titulo: 'Aprobar o rechazar una −J',
  descripcion:
    'Aprueba o rechaza una −J pendiente de la cola de Justificantes (su id, de j_por_aprobar con tipo «menos_j»). Rechazarla pide «motivo» y queda en el libro. ' +
    'Una −J es constancia: no toca horas ni nómina. ' + CONFIRMA,
  ruta: ['POST', '/justificantes/api/menos-j/1/aprobar'],
  entrada: {
    type: 'object',
    properties: {
      menos_j_id: { type: 'integer', minimum: 1, description: 'El id de la −J.' },
      decision: { type: 'string', enum: ['aprobar', 'rechazar'] },
      motivo: { type: 'string', minLength: 3, maxLength: 500, description: 'Obligatorio para rechazar.' },
    },
    required: ['menos_j_id', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    if (a.decision === 'rechazar' && !String(a.motivo || '').trim()) throw fallo('El motivo del rechazo es obligatorio: el que la puso tiene que saber por qué');
    const m = await justificantes.unaMenosJ(a.menos_j_id);
    if (!m) throw fallo(`No hay ninguna −J con el id ${a.menos_j_id}.`);
    if (a.decision === 'aprobar' && m.estado !== 'pendiente') throw fallo(`Esa −J no está pendiente: está ${m.estado}.`);
    if (a.decision === 'rechazar' && m.estado === 'rechazada') throw fallo('Esa −J ya está rechazada.');
    return {
      resumen: frase(`${a.decision === 'aprobar' ? 'Aprobar' : 'Rechazar'} la −J de ${m.conductor} (ficha ${m.conductorId}) del ${dmy(m.dia)} («${m.etiqueta}»${m.companero ? `, perjudicado ${m.companero}` : ''}).`),
      detalle: { decision: a.decision, dia: m.dia, casuistica: m.etiqueta, minutos: m.minutos, estado: m.estado },
      datos: { id: String(m.id), decision: a.decision, motivo: a.motivo || null },
    };
  },
  async ejecutar(d, quien) {
    if (d.decision === 'aprobar') await legible(() => justificantes.aprobarMenosJ(d.id, quien.usuarioId));
    else await legible(() => justificantes.rechazarMenosJ(d.id, quien.usuarioId, d.motivo));
    return { hecho: `−J ${d.decision === 'aprobar' ? 'aprobada' : 'rechazada'}.` };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// FICHAJE DE LA OFICINA
// ═════════════════════════════════════════════════════════════════════════════

const HORA_ESCRITA = { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}$' };

const misFichajes = {
  nombre: 'mis_fichajes',
  titulo: 'Mi semana de fichaje',
  descripcion:
    'La semana de fichaje (lunes a domingo) de quien pregunta, como /fichaje: cada día con sus jornadas (id, entrada, salida, si está aprobada o pendiente) y lo que ha pedido corregir ' +
    '(con el id de la petición, para retirar_correccion_fichaje). Con «dia», la semana de ese día; sin él, la de hoy. Solo lee; cada uno ve SOLO lo suyo.',
  ruta: ['GET', '/fichaje/api/mi-semana'],
  entrada: {
    type: 'object',
    properties: { dia: conDescripcion(ISO, 'Un día de la semana que se quiere ver (AAAA-MM-DD).') },
    additionalProperties: false,
  },
  async ejecutar(a, quien) {
    const s = await legible(() => fichaje.miSemana(quien.usuarioId, a.dia));
    const corr = c => (c ? { id: c.id, estado: c.estado, entrada: c.entrada ? hora(c.entrada) : null, salida: c.salida ? hora(c.salida) : null } : null);
    return {
      desde: s.desde, hasta: s.hasta, total: s.total, aprobadas: s.aprobadas, porConfirmar: s.porConfirmar, correccionesPendientes: s.correccionesPendientes,
      corregirDesde: s.corregirDesde,
      dias: s.dias.map(d => ({
        dia: d.dia, libra: d.libra, minutos: d.minutos,
        jornadas: d.fichajes.map(f => ({ id: f.id, entrada: hora(f.entrada), salida: f.salida ? hora(f.salida) : null, estado: f.estado, corregida: f.corregido, correccion: corr(f.correccion) })),
        jornadaPedida: corr(d.pedida),
      })),
    };
  },
};

const pedirCorreccionFichaje = {
  nombre: 'pedir_correccion_fichaje',
  titulo: 'Pedir que se corrija una jornada mía',
  descripcion:
    'Pide que se corrija una jornada de fichaje de quien pregunta (su id, de mis_fichajes) o que se apunte una que no fichó (sin «fichaje_id», con entrada y salida). ' +
    'Las horas, en hora de Madrid como AAAA-MM-DDTHH:MM. No cambia el fichaje: queda pedido para quien lleva el registro, que lo aprueba o lo rechaza. ' +
    'Si la jornada de un día pasado se quedó abierta, se cierra ya con la hora de ahora (para poder fichar hoy) y la buena queda pedida. ' +
    'Solo lo suyo, de los últimos 60 días, con «motivo». ' + CONFIRMA,
  ruta: ['POST', '/fichaje/api/correcciones'],
  entrada: {
    type: 'object',
    properties: {
      fichaje_id: { type: 'integer', minimum: 1, description: 'La jornada que se corrige (mis_fichajes). Sin ella, se pide una jornada que no se fichó.' },
      entrada: conDescripcion(HORA_ESCRITA, 'La hora buena de entrada, AAAA-MM-DDTHH:MM (hora de Madrid).'),
      salida: conDescripcion(HORA_ESCRITA, 'La hora buena de salida, AAAA-MM-DDTHH:MM (hora de Madrid).'),
      motivo: { type: 'string', minLength: 4, maxLength: 500, description: 'Qué pasó: lo lee quien lo aprueba.' },
    },
    required: ['motivo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    if (!a.entrada && !a.salida) throw fallo('Di qué hora se corrige: la entrada, la salida o las dos.');
    const datos = { fichajeId: a.fichaje_id || null, entrada: a.entrada || null, salida: a.salida || null, motivo: a.motivo };
    const r = await legible(() => fichaje.comprobarCorreccion(quien.usuarioId, datos));
    const quedaria = `de ${hora(r.pEntrada)} a ${r.pSalida ? hora(r.pSalida) : 'sin salida'}`;
    const resumen = r.f
      ? `Pedir que se corrija tu jornada del ${dmy(r.f.dia)} (ahora de ${hora(r.f.entrada)} a ${r.f.salida ? hora(r.f.salida) : 'sin salida'}): quedaría ${quedaria}` +
        (r.cerrarAhora ? '; como sigue abierta, se cierra ya con la hora de ahora' : '')
      : `Pedir que se apunte una jornada que no fichaste el ${dmy(diaDe(r.pEntrada))}, ${quedaria}`;
    return {
      resumen: frase(`${resumen}. La aprueba quien lleva el registro.`),
      detalle: { jornada: r.f ? r.f.id : null, entrada: hora(r.pEntrada), salida: r.pSalida ? hora(r.pSalida) : null, seCierraYa: r.cerrarAhora },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => fichaje.pedirCorreccion(quien.usuarioId, d));
    return { hecho: 'Corrección pedida: la aprobará quien lleva el registro.', correccionId: r.correccion.id, cerradaYa: !!r.cerrada };
  },
};

const retirarCorreccionFichaje = {
  nombre: 'retirar_correccion_fichaje',
  titulo: 'Retirar una corrección de fichaje que pedí',
  descripcion: 'Retira una corrección de fichaje que pidió quien pregunta y que aún nadie ha resuelto (su id, de mis_fichajes). ' + CONFIRMA,
  ruta: ['POST', '/fichaje/api/correcciones/1/retirar'],
  entrada: {
    type: 'object',
    properties: { correccion_id: { type: 'integer', minimum: 1, description: 'El id de la petición.' } },
    required: ['correccion_id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = (await fichaje.misCorreccionesPendientes(quien.usuarioId)).find(x => x.id === Number(a.correccion_id));
    if (!c) throw fallo('Esa corrección no es tuya o ya no está pendiente.');
    return {
      resumen: frase(`Retirar tu petición de corregir la jornada del ${dmy(c.dia)} (pedías de ${hora(c.entrada)} a ${c.salida ? hora(c.salida) : 'sin salida'}).`),
      detalle: { dia: c.dia },
      datos: { id: c.id },
    };
  },
  async ejecutar(d, quien) {
    await legible(() => fichaje.retirarCorreccion(quien.usuarioId, d.id));
    return { hecho: 'Petición retirada.' };
  },
};

// La llave de aprobar fichajes la tiene UNA persona (db/159), en su matriz.
const apruebaFichajes = q => q.puede('/fichaje/revisar');

const correccionesFichajePendientes = {
  nombre: 'correcciones_fichaje_pendientes',
  titulo: 'Correcciones de fichaje por aprobar',
  descripcion:
    'Lo que ha pedido corregir cada persona de la oficina y espera, para quien lleva el registro de jornada: id (para resolver_correccion_fichaje), quién, el día, ' +
    'lo que pide y cómo está ahora la jornada. Sin el motivo (texto libre: se lee en el ERP). Solo lee.',
  ruta: ['GET', '/fichaje/revisar/correcciones'],
  puedeUsar: apruebaFichajes,
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async ejecutar() {
    const r = await legible(() => fichaje.correccionesPendientes());
    const x = recortar(r.filas.map(c => ({
      id: c.id, quien: c.quien, dia: c.dia, nueva: !!c.nueva,
      pide: { entrada: hora(c.entrada), salida: c.salida ? hora(c.salida) : null },
      ahora: c.nueva ? null : { entrada: c.entradaAhora ? hora(c.entradaAhora) : null, salida: c.salidaAhora ? hora(c.salidaAhora) : null },
      cambioDespues: !!c.cambioDespues,
    })), 100);
    return { filas: x.filas, total: x.total, recortada: x.recortada };
  },
};

const resolverCorreccionFichaje = {
  nombre: 'resolver_correccion_fichaje',
  titulo: 'Aprobar o rechazar una corrección de fichaje',
  descripcion:
    'Aprueba o rechaza lo que una persona pidió corregir de su fichaje (su id, de correcciones_fichaje_pendientes). Aprobar la aplica y deja la jornada confirmada; ' +
    'rechazar pide «respuesta» (le llega a quien la pidió). Solo quien tiene la llave del registro de jornada (UNA persona; no va con el rol). ' + CONFIRMA,
  ruta: ['POST', '/fichaje/revisar/correcciones/1'],
  puedeUsar: apruebaFichajes,
  entrada: {
    type: 'object',
    properties: {
      correccion_id: { type: 'integer', minimum: 1 },
      decision: { type: 'string', enum: ['aprobar', 'rechazar'] },
      respuesta: { type: 'string', maxLength: 500, description: 'Obligatoria para rechazar: qué tiene que hacer quien la pidió.' },
    },
    required: ['correccion_id', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    if (!await fichaje.tieneLlave(quien.usuarioId)) {
      const q = await fichaje.quienAprueba().catch(() => null);
      throw fallo('Esto solo lo puede hacer quien lleva el registro de jornada' + (q ? ` (${q.quien})` : '') + ': la llave la tiene una sola persona y no va con el rol');
    }
    if (a.decision === 'rechazar' && String(a.respuesta || '').trim().length < 4) throw fallo('Di por qué la rechazas: quien la pidió tiene que saber qué hacer');
    const c = await fichaje.correccionPendiente(a.correccion_id);
    if (!c) throw fallo('Esa corrección ya no está pendiente (o no existe).');
    const pide = `de ${hora(c.entrada)} a ${c.salida ? hora(c.salida) : (c.salidaAhora ? hora(c.salidaAhora) : 'sin salida')}`;
    const ahora = c.nueva ? 'no la fichó' : `ahora de ${c.entradaAhora ? hora(c.entradaAhora) : '—'} a ${c.salidaAhora ? hora(c.salidaAhora) : 'sin salida'}`;
    return {
      resumen: frase(a.decision === 'aprobar'
        ? `Aprobar la corrección de fichaje de ${c.quien} del ${dmy(c.dia)}: su jornada queda ${pide} (${ahora}) y confirmada.`
        : `Rechazar la corrección de fichaje de ${c.quien} del ${dmy(c.dia)} (pedía ${pide}), con la respuesta que le llega.`),
      detalle: { dia: c.dia, quien: c.quien, pide, ahora, cambioDespues: !!c.cambioDespues },
      datos: { id: c.id, aprobar: a.decision === 'aprobar', respuesta: a.respuesta || '' },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => fichaje.resolverCorreccion(d.id, { aprobar: d.aprobar, respuesta: d.respuesta }, quien.usuarioId));
    return { hecho: `Corrección ${r.estado}.`, estado: r.estado };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// VACACIONES Y PERMISOS DE LA OFICINA (/mis-vacaciones)
// ═════════════════════════════════════════════════════════════════════════════

// Quien las aprueba: la llave de Usuarios y permisos o el desarrollador (lo
// mira dentro vacacionesOficina.service.puedeAprobar; esto solo esconde).
const apruebaOficina = q => q.rol === 'desarrollador' || q.puede('/usuarios');

const peticionesOficina = {
  nombre: 'peticiones_oficina',
  titulo: 'Mis peticiones de vacaciones y permisos (oficina)',
  descripcion:
    'Las peticiones de vacaciones y de permisos (asuntos propios, teletrabajo, retribuido) de quien pregunta, de la OFICINA, con su id y su estado (para retirar_peticion_oficina); ' +
    'y, si aprueba las de la oficina, las que esperan su aprobación de todos (para resolver_peticion_oficina), con lo que gastaría cada una. Sin las notas. Solo lee. ' +
    'El saldo y la simulación están en mis_vacaciones.',
  ruta: ['GET', '/mis-vacaciones/api/mias'],
  entrada: { type: 'object', properties: {}, additionalProperties: false },
  async ejecutar(a, quien) {
    const q = paraOficina(quien);
    const [m, p] = await Promise.all([legible(() => oficina.mias(q)), legible(() => oficina.permisosMios(q))]);
    if (m.sinMigracion || p.sinMigracion) return { aviso: 'Las vacaciones de la oficina aún no están en esta base.' };
    const out = {
      mias: {
        vacaciones: recortar((m.vacaciones || []).map(v => ({ id: v.id, desde: v.desde, hasta: v.hasta, libra: v.libraTexto, estado: v.estado, dias: v.dias })), 40).filas,
        permisos: recortar((p.permisos || []).map(g => ({ id: g.grupo, tipo: g.etiquetaTipo, fraccion: g.etiquetaFraccion, desde: g.desde, hasta: g.hasta, dias: g.dias.length, estado: g.estado })), 40).filas,
      },
      apruebas: !!m.aprueba,
    };
    if (m.aprueba) {
      const lista = await legible(() => oficina.lista(q));
      const conPedidas = lista.filas.filter(f => f.porAprobar > 0);
      const vac = [];
      for (const f of conPedidas.slice(0, 30)) {
        const d = await legible(() => oficina.de(q, f.id));
        d.vacaciones.filter(v => v.estado === 'pedida').forEach(v => vac.push({ id: v.id, nombre: d.nombre, desde: v.desde, hasta: v.hasta,
          dias: v.dias, gasta: v.prevision ? v.prevision.gasta : null, alVolver: v.prevision ? v.prevision.alVolver : null, sePasa: v.prevision ? v.prevision.sePasa : null }));
      }
      const per = await legible(() => oficina.permisosLista(q, { estado: 'pedido' }));
      out.porAprobar = {
        vacaciones: recortar(vac, 60).filas,
        permisos: recortar(per.permisos.map(g => ({ id: g.grupo, nombre: g.nombre, tipo: g.etiquetaTipo, fraccion: g.etiquetaFraccion, desde: g.desde, hasta: g.hasta,
          dias: g.dias.length, sePasa: g.prevision ? g.prevision.sePasa : null })), 60).filas,
      };
    }
    return out;
  },
};

const pedirVacacionesOficina = {
  nombre: 'pedir_vacaciones_oficina',
  titulo: 'Pedir mis vacaciones (oficina)',
  descripcion:
    'Pide vacaciones para quien pregunta, de la OFICINA, como /mis-vacaciones: de hoy en adelante, con los dos días que libra (por defecto los de la oficina). ' +
    'Quedan «pedidas» hasta que las apruebe quien lleva Usuarios y permisos, a quien le llega un aviso. El resumen dice cuántos días gastan y cuántos le quedarían al volver. ' +
    'Para mirar antes sin pedir nada, mis_vacaciones con desde y hasta. ' + CONFIRMA,
  ruta: ['POST', '/mis-vacaciones/api/pedir'],
  entrada: {
    type: 'object',
    properties: {
      desde: conDescripcion(ISO, 'El primer día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'El último día (AAAA-MM-DD).'),
      libra: { ...LIBRA_OFICINA, description: 'Opcional: los dos días de la semana que libra (1 = lunes … 7 = domingo). Sin ellos, los de la oficina.' },
      nota: { type: 'string', maxLength: 1000, description: 'Opcional: una nota para quien las aprueba.' },
    },
    required: ['desde', 'hasta'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const libra = a.libra ? dosDias(a.libra) : undefined;
    const sim = await legible(() => oficina.comprobarPedir(paraOficina(quien), { desde: a.desde, hasta: a.hasta, libra }));
    const cuadra = sim.alVolver < 0 ? `te pasarías en ${num(-sim.alVolver)}` : `al volver te quedarían ${num(sim.alVolver)}`;
    return {
      resumen: frase(`Pedir tus vacaciones del ${dmy(a.desde)} al ${dmy(a.hasta)} (libras ${sim.libraTexto}): gastan ${num(sim.nuevos)} días y ${cuadra}; se avisa a quien las aprueba.`),
      detalle: { gastan: sim.nuevos, disponibleAlIrte: sim.disponible, alVolver: sim.alVolver, libra: sim.libraTexto },
      datos: { desde: a.desde, hasta: a.hasta, libra: libra || null, nota: a.nota || '' },
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => oficina.pedir(paraOficina(quien), { desde: d.desde, hasta: d.hasta, libra: d.libra || undefined, nota: d.nota }));
    return { hecho: `Vacaciones pedidas del ${dmy(d.desde)} al ${dmy(d.hasta)}: esperan aprobación.`, id: r.id };
  },
};

const TIPOS_PERMISO_OFICINA = { asuntos_propios: 'asuntos propios', teletrabajo: 'teletrabajo', retribuido: 'permiso retribuido' };
const FRACCIONES = { dia: 'día completo', manana: 'media mañana', tarde: 'media tarde' };

const pedirPermisoOficina = {
  nombre: 'pedir_permiso_oficina',
  titulo: 'Pedir un permiso (oficina): asuntos propios, teletrabajo o retribuido',
  descripcion:
    'Pide un permiso para quien pregunta, de la OFICINA, como /mis-vacaciones: asuntos propios (banco de 2 al año, no resta vacaciones), teletrabajo o permiso retribuido ' +
    '(este siempre con «nota»: el motivo). Día completo o medio día (un solo día). Cuentan solo los días laborables de la oficina. De hoy en adelante. ' +
    'Queda pedido hasta que lo apruebe quien lleva Usuarios y permisos, a quien le llega un aviso. ' + CONFIRMA,
  ruta: ['POST', '/mis-vacaciones/api/permisos/pedir'],
  entrada: {
    type: 'object',
    properties: {
      tipo: { type: 'string', enum: Object.keys(TIPOS_PERMISO_OFICINA) },
      desde: conDescripcion(ISO, 'El primer día (AAAA-MM-DD).'),
      hasta: conDescripcion(ISO, 'El último día (AAAA-MM-DD). Sin él, el mismo día.'),
      fraccion: { type: 'string', enum: Object.keys(FRACCIONES), default: 'dia', description: 'Día completo, media mañana o media tarde.' },
      nota: { type: 'string', maxLength: 1000, description: 'El motivo (obligatorio en el retribuido).' },
    },
    required: ['tipo', 'desde'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const datos = { tipo: a.tipo, desde: a.desde, hasta: a.hasta || a.desde, fraccion: a.fraccion || 'dia', nota: a.nota || '' };
    const sim = await legible(() => oficina.comprobarPedirPermiso(paraOficina(quien), datos));
    const cuando = datos.desde === datos.hasta ? `el ${dmy(datos.desde)}` : `del ${dmy(datos.desde)} al ${dmy(datos.hasta)}`;
    const banco = sim.banco ? (sim.sePasa ? `; te pasarías de tu banco en ${num(-sim.quedaria)}` : `; de tu banco te quedarían ${num(sim.quedaria)}`) : '';
    return {
      resumen: frase(`Pedir ${TIPOS_PERMISO_OFICINA[a.tipo]} (${FRACCIONES[datos.fraccion]}) ${cuando}: ${sim.cuentan} día(s)${banco}; se avisa a quien lo aprueba.`),
      detalle: { dias: sim.dias, valor: sim.valor, quedaria: sim.quedaria },
      datos,
    };
  },
  async ejecutar(d, quien) {
    const r = await legible(() => oficina.pedirPermiso(paraOficina(quien), d));
    return { hecho: `Permiso pedido (${r.dias} día/s): espera aprobación.`, id: r.grupo };
  },
};

const retirarPeticionOficina = {
  nombre: 'retirar_peticion_oficina',
  titulo: 'Retirar una petición mía de vacaciones o permiso (oficina)',
  descripcion: 'Retira una petición de vacaciones o de permiso de quien pregunta que aún espera aprobación (su id, de peticiones_oficina). ' + CONFIRMA,
  ruta: ['POST', '/mis-vacaciones/api/1/retirar'],
  entrada: {
    type: 'object',
    properties: {
      que: { type: 'string', enum: ['vacaciones', 'permiso'] },
      id: { type: 'integer', minimum: 1, description: 'El id de la petición (peticiones_oficina).' },
    },
    required: ['que', 'id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const q = paraOficina(quien);
    if (a.que === 'vacaciones') {
      const v = await legible(() => oficina.peticion(q, a.id));
      if (v.usuarioId !== q.id) throw fallo('Solo retiras las tuyas.');
      if (v.estado !== 'pedida') throw fallo(`Ya no se puede: están ${v.estado}.`);
      return { resumen: frase(`Retirar tu petición de vacaciones del ${dmy(v.desde)} al ${dmy(v.hasta)}.`), detalle: null, datos: { que: 'vacaciones', id: v.id } };
    }
    const g = await legible(() => oficina.solicitudDePermiso(q, a.id));
    if (g.usuarioId !== q.id) throw fallo('Solo retiras los tuyos.');
    if (g.estado !== 'pedido') throw fallo(`Ya no se puede: está ${g.estado}.`);
    const cuando = g.desde === g.hasta ? `del ${dmy(g.desde)}` : `del ${dmy(g.desde)} al ${dmy(g.hasta)}`;
    return { resumen: frase(`Retirar tu petición de ${g.etiquetaTipo.toLowerCase()} ${cuando}.`), detalle: null, datos: { que: 'permiso', id: g.grupo } };
  },
  async ejecutar(d, quien) {
    const q = paraOficina(quien);
    if (d.que === 'vacaciones') await legible(() => oficina.retirar(q, d.id));
    else await legible(() => oficina.resolverPermiso(q, d.id, 'retirar'));
    return { hecho: 'Petición retirada.' };
  },
};

const resolverPeticionOficina = {
  nombre: 'resolver_peticion_oficina',
  titulo: 'Aprobar o rechazar vacaciones o un permiso de la oficina',
  descripcion:
    'Aprueba o rechaza una petición de vacaciones o de permiso de alguien de la OFICINA (su id, de peticiones_oficina → porAprobar). Solo quien lleva Usuarios y permisos ' +
    '(o el desarrollador). El resumen dice lo que gasta y si se pasa. Rechazar pide «motivo», que le llega a quien la pidió; aprobar también le avisa. ' + CONFIRMA,
  ruta: ['POST', '/mis-vacaciones/api/1/aprobar'],
  puedeUsar: apruebaOficina,
  entrada: {
    type: 'object',
    properties: {
      que: { type: 'string', enum: ['vacaciones', 'permiso'] },
      id: { type: 'integer', minimum: 1, description: 'El id de la petición.' },
      decision: { type: 'string', enum: ['aprobar', 'rechazar'] },
      motivo: { type: 'string', maxLength: 1000, description: 'Obligatorio para rechazar: le llega a quien la pidió.' },
    },
    required: ['que', 'id', 'decision'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const q = paraOficina(quien);
    if (!await oficina.puedeAprobar(q)) throw fallo('Las aprueba quien lleva Usuarios y permisos.');
    if (a.decision === 'rechazar' && String(a.motivo || '').trim().length < 3) throw fallo('Di por qué no se aprueban: le llega a quien las pidió');
    const verbo = a.decision === 'aprobar' ? 'Aprobar' : 'Rechazar';
    if (a.que === 'vacaciones') {
      const v = await legible(() => oficina.peticion(q, a.id));
      if (v.estado !== 'pedida') throw fallo(`Ya no se puede: están ${v.estado}.`);
      const p = v.prevision;
      const cifras = p && a.decision === 'aprobar' ? `: gastan ${num(p.gasta)} días y ${p.sePasa ? `se pasa en ${num(-p.alVolver)}` : `al volver le quedarían ${num(p.alVolver)}`}` : '';
      return {
        resumen: frase(`${verbo} las vacaciones de ${v.nombre} del ${dmy(v.desde)} al ${dmy(v.hasta)}${cifras}; se le avisa.`),
        detalle: { prevision: p },
        datos: { que: 'vacaciones', id: v.id, decision: a.decision, motivo: a.motivo || '' },
      };
    }
    const g = await legible(() => oficina.solicitudDePermiso(q, a.id));
    if (g.estado !== 'pedido') throw fallo(`Ya no se puede: está ${g.estado}.`);
    const cuando = g.desde === g.hasta ? `el ${dmy(g.desde)}` : `del ${dmy(g.desde)} al ${dmy(g.hasta)}`;
    return {
      resumen: frase(`${verbo} ${g.etiquetaTipo.toLowerCase()} (${g.etiquetaFraccion.toLowerCase()}) de ${g.nombre} ${cuando}, ${g.dias} día(s); se le avisa.`),
      detalle: { descripcion: g.descripcion },
      datos: { que: 'permiso', id: g.grupo, decision: a.decision, motivo: a.motivo || '' },
    };
  },
  async ejecutar(d, quien) {
    const q = paraOficina(quien);
    if (d.que === 'vacaciones') {
      if (d.decision === 'aprobar') await legible(() => oficina.aprobar(q, d.id));
      else await legible(() => oficina.rechazar(q, d.id, { motivo: d.motivo }));
    } else {
      await legible(() => oficina.resolverPermiso(q, d.id, d.decision, { motivo: d.motivo }));
    }
    return { hecho: d.decision === 'aprobar' ? 'Aprobado.' : 'Rechazado.' };
  },
};

// ═════════════════════════════════════════════════════════════════════════════
// DATOS Y PAPELES DEL CONDUCTOR
// ═════════════════════════════════════════════════════════════════════════════

const enmascarado = t => (t ? `…${String(t).replace(/\D/g, '').slice(-3)}` : 'ninguno');

const cambiarTelefono = {
  nombre: 'cambiar_telefono',
  titulo: 'Cambiar el teléfono de un conductor',
  descripcion:
    'Cambia el teléfono principal de un conductor de MADRID, como en su ficha (el de antes queda en su historial). Es con el que le identifica el bot de WhatsApp. ' +
    'Si ese número ya es de otra persona, el ERP dice de quién y no se cambia. El resumen solo enseña las últimas cifras. ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/conductor/1/telefono'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      telefono: { type: 'string', minLength: 9, maxLength: 20, description: 'El número nuevo, con su prefijo si no es de España (p. ej. +34600000000).' },
    },
    required: ['conductor_id', 'telefono'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a) {
    const c = await conductorDeMadrid(a.conductor_id);
    const r = await legible(() => plantilla.comprobarTelefono(c.id, a.telefono));
    if (r.actual && r.actual === r.limpio) throw fallo('Ese ya es su teléfono: no cambia nada.');
    return {
      resumen: frase(`Cambiar el teléfono de ${c.quien} al que acaba en ${enmascarado(r.limpio)} (antes ${r.actual ? `el que acaba en ${enmascarado(r.actual)}` : 'no tenía'}).`),
      detalle: { nuevo: r.limpio },
      datos: { conductorId: c.id, telefono: r.limpio },
    };
  },
  async ejecutar(d, quien) {
    await legible(() => plantilla.guardarTelefono(d.conductorId, d.telefono, paraPlantilla(quien)));
    return { hecho: 'Teléfono cambiado.' };
  },
};

const dominio = c => (c && String(c).includes('@') ? `…@${String(c).split('@').pop()}` : 'ninguno');

const cambiarContactoConductor = {
  nombre: 'cambiar_contacto_conductor',
  titulo: 'Cambiar el correo o el teléfono de emergencia de un conductor',
  descripcion:
    'Cambia el correo y/o el teléfono de emergencia de la ficha de un conductor de MADRID, como «Editar» de su ficha (queda en su registro de cambios). ' +
    'Son datos personales: Tráfico no los cambia (lo dice el ERP). Para su teléfono principal, cambiar_telefono. El resumen solo enseña el dominio del correo y las últimas cifras. ' + CONFIRMA,
  ruta: ['PUT', '/plantilla/api/conductor/1'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      correo: { type: 'string', maxLength: 120, pattern: '^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$', description: 'El correo nuevo.' },
      telefono_emergencia: { type: 'string', minLength: 9, maxLength: 20, pattern: '^[+0-9 ()-]+$', description: 'El teléfono de emergencia nuevo.' },
    },
    required: ['conductor_id'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    if (a.correo === undefined && a.telefono_emergencia === undefined) throw fallo('Di qué se cambia: «correo», «telefono_emergencia» o los dos.');
    const c = await conductorDeMadrid(a.conductor_id);
    const campos = {};
    if (a.correo !== undefined) campos.email = String(a.correo).trim();
    if (a.telefono_emergencia !== undefined) campos.tel_emergencia = String(a.telefono_emergencia).trim();
    // Lo que el rol de quien lo pide puede editar (Tráfico, solo lo operativo).
    const { editables } = await plantilla.campos(quien.rol);
    const prohibidos = Object.keys(campos).filter(k => !editables.includes(k));
    if (prohibidos.length) throw fallo(`Tu rol no puede cambiar: ${prohibidos.join(', ')}`);
    const que = [];
    if (campos.email !== undefined) que.push(`el correo a uno de ${dominio(campos.email)}`);
    if (campos.tel_emergencia !== undefined) que.push(`el teléfono de emergencia al que acaba en ${enmascarado(campos.tel_emergencia)}`);
    return {
      resumen: frase(`Cambiar ${que.join(' y ')} en la ficha de ${c.quien}.`),
      detalle: { cambios: campos },
      datos: { conductorId: c.id, campos },
    };
  },
  async ejecutar(d, quien) {
    await legible(() => plantilla.actualizar(d.conductorId, d.campos, paraPlantilla(quien)));
    return { hecho: 'Datos de contacto cambiados.' };
  },
};

const subirDocumentoConductor = {
  nombre: 'subir_documento_conductor',
  titulo: 'Subir un documento a la ficha de un conductor',
  descripcion:
    'Guarda un papel en la ficha de un conductor de MADRID (DNI, carné, VTC, contrato, reconocimiento médico…), como «Documentos» de su ficha: el de ese tipo que hubiera ' +
    'pasa al historial. El fichero se sube ANTES desde el disco con pedir_enlace_subida (no pasa por la conversación) y aquí va su «fichero_id». ' +
    '«tipo» es el código del tipo de documento (dni, dni_reverso, permiso, permiso_reverso, vtc, vida_laboral, penales, cuenta, reconocimiento, formacion, contrato, alta_ss, ficha_alta, finiquito, otro_conductor…). ' +
    'Las fechas de emisión y caducidad son opcionales (con la caducidad, el ERP avisa antes de que venza). ' + CONFIRMA,
  ruta: ['POST', '/plantilla/api/documento'],
  entrada: {
    type: 'object',
    properties: {
      conductor_id: ID_CONDUCTOR,
      fichero_id: { type: 'integer', minimum: 1, description: 'El fichero ya subido (pedir_enlace_subida).' },
      tipo: { type: 'string', minLength: 2, maxLength: 40, description: 'El código del tipo de documento.' },
      fecha_emision: conDescripcion(ISO, 'Opcional (AAAA-MM-DD).'),
      fecha_caducidad: conDescripcion(ISO, 'Opcional (AAAA-MM-DD).'),
      notas: { type: 'string', maxLength: 500, description: 'Opcional.' },
    },
    required: ['conductor_id', 'fichero_id', 'tipo'],
    additionalProperties: false,
  },
  escribe: true,
  async preparar(a, quien) {
    const c = await conductorDeMadrid(a.conductor_id);
    const tipos = await plantilla.tiposDocumento();
    const t = tipos.find(x => x.codigo === a.tipo);
    if (!t) throw fallo(`«${a.tipo}» no es un tipo de documento de conductor. Los que hay: ${tipos.map(x => x.codigo).join(', ')}.`);
    if (t.codigo === 'foto') throw fallo('La foto de la ficha no se sube como documento: se cambia desde su ficha en el ERP.');
    if (a.fecha_emision && a.fecha_caducidad && a.fecha_caducidad < a.fecha_emision) throw fallo('La caducidad no puede ser antes que la emisión.');
    let f;
    try {
      f = await ficheros().ver(a.fichero_id, quien);
    } catch (e) {
      if (e && e.code === 'MODULE_NOT_FOUND') throw fallo('La subida de ficheros desde el disco aún no está disponible en este ERP.');
      throw e;
    }
    const docs = await plantilla.documentosDe(c.id);
    const previo = (docs || []).find(x => x.tipo === t.codigo && x.vigente);
    return {
      resumen: frase(`Guardar «${f.nombre}» como ${t.etiqueta} en la ficha de ${c.quien}${previo ? ' (el que había pasa al historial)' : ''}` +
        (a.fecha_caducidad ? `, con caducidad el ${dmy(a.fecha_caducidad)}` : '') + '.'),
      detalle: { fichero: { id: f.id, nombre: f.nombre, mime: f.mime, tamano: f.tamano }, tipo: t.etiqueta, sustituye: !!previo },
      datos: { conductorId: c.id, ficheroId: Number(a.fichero_id), tipo: t.codigo, fechaEmision: a.fecha_emision || null, fechaCaduca: a.fecha_caducidad || null, notas: a.notas || null },
    };
  },
  async ejecutar(d, quien) {
    const f = await ficheros().tomar(d.ficheroId, quien, quien.propuestaId);
    const r = await legible(() => plantilla.subirDocumento({
      conductorId: d.conductorId, tipo: d.tipo, nombre: f.nombre, mime: f.mime, base64: Buffer.from(f.contenido).toString('base64'),
      fechaEmision: d.fechaEmision, fechaCaduca: d.fechaCaduca, notas: d.notas,
    }, paraPlantilla(quien)));
    return { hecho: 'Documento guardado en su ficha.', documentoId: r && r.documento ? String(r.documento.id) : null };
  },
};

module.exports = [
  // Situaciones y ausencias
  situacionesDePersona, ponerAusencia, cambiarSituacion, corregirAusencia, quitarAusencia, darDeBaja, cancelarBajaProgramada,
  // Vacaciones de los conductores
  ponerVacaciones, cambiarVacaciones, corregirVacaciones, decidirSolapeVacaciones, aplicarTicketAusencia,
  // Ausencias de /ausencias
  ausenciasPorValidar, decidirAusencias,
  // J y −J
  ponerJ, anularJ, ponerMenosJ, jPorAprobar, resolverJ, resolverMenosJ,
  // Fichaje
  misFichajes, pedirCorreccionFichaje, retirarCorreccionFichaje, correccionesFichajePendientes, resolverCorreccionFichaje,
  // Oficina
  peticionesOficina, pedirVacacionesOficina, pedirPermisoOficina, retirarPeticionOficina, resolverPeticionOficina,
  // Datos y papeles
  cambiarTelefono, cambiarContactoConductor, subirDocumentoConductor,
];

// Para las pruebas: las ayudas puras.
module.exports._apoyo = { frase, unos, esDeDentro, textoPermiso, dosDias, diasLibra };
