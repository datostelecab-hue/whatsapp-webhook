// ============================================================
// PLANTILLA · SERVICIO — quién trabaja aquí, y en qué condiciones
// ============================================================
// La misma plantilla la miran dos áreas y buscan cosas distintas: Tráfico
// quiere saber quién puede conducir hoy, y RRHH quién está de alta y con qué
// contrato. Por eso la ficha no es una sola cosa sino dos —la administrativa,
// con sus historiales y sus acciones, y la de un vistazo— y por eso lo que se
// puede editar depende del rol de quien mira.
//
// Aquí vive lo que el controlador tenía dentro y no le tocaba: la lista con su
// resumen, los campos editables según el rol, el Excel de la gestoría y la
// orquestación de los papeles.

const con = require('./conductores.repo');
const db = require('../../services/db');
const ficha360 = require('./ficha360.repo');
const cazamiento = require('./cazamiento.repo');
const gestoria = require('./gestoria.excel');
// Por la PUERTA del módulo de Documentos, no por su repositorio: así el archivo
// puede cambiar por dentro (otro almacén, otro ámbito) sin tocar esta pantalla.
const docs = require('../Documentos/documentos.service');
const audit = require('../../services/repo/auditoria');
const alta = require('../../services/repo/alta');

// ── Lo que hace falta para pintar la pantalla ──────────────────────────────

/**
 * Los catálogos al abrir. Si fallan, la plantilla se ve igual.
 *
 * `jornadas` son las que ofrece el desplegable de horas (`conductores.repo`
 * JORNADAS). No es la lista de lo que vale —eso lo dice la base, 1 a 40—, y no
 * es `cat_jornada`, que son las dos de contratar (32 y 40): aquí hay contratos
 * de la ETT de 18, 21 o 29 horas que hay que poder volver a elegir.
 */
async function paraLaPantalla() {
  const catalogos = await con.catalogos()
    .catch(e => { console.error('❌ [PLANTILLA] catálogos:', e.message); return { situaciones: [], turnos: [], tipos: [] }; });
  return { catalogos, jornadas: con.OPCIONES_JORNADA };
}

/**
 * La lista con su resumen.
 *
 * Salen TODOS por omisión —activos, ausentes y quien ya causó baja—, porque la
 * pregunta más frecuente incluye a los que se fueron: "¿este trabajó aquí?".
 * Con `soloVigentes` se limita a los contratados ahora mismo.
 *
 * `momento` deja mirar la plantilla de una fecha pasada: quién estaba de alta,
 * en qué turno y en qué coche. Con las hojas esto no se podía preguntar.
 */
async function lista({ momento, soloVigentes } = {}) {
  const opciones = { momento: momento || null, soloVigentes: !!soloVigentes };
  const [filas, resumen] = await Promise.all([con.listar(opciones), con.resumen(opciones)]);
  await conPortal(filas);
  return { filas, resumen };
}

/**
 * CÓMO ESTÁ CADA UNO CON EL PORTAL (db/333, 18/12/2026). Camilo: «los que estén
 * de alta, sí o sí, tienen que estar en el portal de conductores». Solo a quien
 * está de alta: `portal` = { estado: 'avisos'|'sin_avisos'|'sin_entrar'|'no_puede',
 * falta, ultima, soloPortal } (modules/Portal/canal.service.js). Si falla, la
 * lista sale igual, sin la columna.
 */
async function conPortal(filas) {
  const deAlta = filas.filter(f => f.empleo_vigente !== false);
  try {
    const porId = await require('../Portal/canal.service').estadoPortal(deAlta.map(f => f.id));
    for (const f of deAlta) f.portal = porId.get(String(f.id)) || null;
  } catch (e) {
    console.error('⚠️ [PLANTILLA] el estado del portal no se pudo leer:', e.message);
  }
}

/**
 * EL PROMEDIO DE HORAS DEL MES, SOLO PARA EL EXCEL (Camilo, 14/10/2026): las de
 * BOLT MÁS las justificadas, del mes corrido, y cada día que no salió cuenta
 * como un día de 0 h («los días de ausencia cuentan como 0»). Es la media
 * «contando la ausencia» de la bitácora, y por eso se le pide a ella: si lo
 * contara Plantilla por su cuenta, las dos pantallas dirían cosas distintas.
 *
 * VA APARTE DE LA LISTA (03/11/2026). Iba dentro de `lista`, y para tres
 * columnas que solo salen en el Excel cada apertura de Plantilla rehacía la
 * bitácora entera (su caché dura 3 minutos): unos 380 ms en local, bastante más
 * en la base de Render. Ahora la pantalla lo pide al pulsar «Excel».
 *
 * Devuelve { desde, hasta, porId: { id: { media, dias, ausencias } } }.
 */
async function mediaDelMes({ momento } = {}) {
  const bitacora = require('../Operaciones/bitacora.service');
  const m = await bitacora.mediaDelMes({ hasta: momento || undefined });
  const porId = {};
  m.porId.forEach((h, id) => { porId[id] = { media: h.conAus, dias: h.dias, ausencias: h.ausencias }; });
  return { desde: m.desde, hasta: m.hasta, porId };
}

/** La ficha administrativa. Revienta si no existe, en vez de devolver nada. */
async function ficha(id, { momento } = {}) {
  const f = await con.ficha(Number(id), { momento: momento || null });
  if (!f) throw new Error('No existe ese conductor');
  // Las cuentas prestadas van en la ficha y no en una llamada aparte porque la
  // pantalla las pinta en una tarjeta más, igual que las suyas. Si esto fallara
  // no debe tumbar la ficha entera: se ve sin ellas.
  const fant = require('./fantasma.service');
  f.fantasmas = await fant.listar(id).catch(() => []);
  // El libro solo si tiene enlaces: a la inmensa mayoría de fichas le sobra una
  // consulta más para devolver una lista vacía.
  f.fantasmaLibro = f.fantasmas.length ? await fant.libro(id).catch(() => []) : [];
  // La foto va como el id de su documento, no como imagen: la pantalla la pide
  // aparte con ese id en la URL, y asi el navegador la guarda y solo la vuelve
  // a bajar cuando alguien sube otra. Sin foto, null: se pinta la silueta.
  f.foto_id = await fotoVigente(id).then(x => (x ? String(x.id) : null)).catch(() => null);
  // Lo que pide la ficha de alta y no es una columna: las fechas del carné (del
  // documento del permiso) y si hay cuenta guardada. El IBAN NUNCA sale entero:
  // solo sus cuatro últimas cifras. Y el cifrado tampoco viaja a la pantalla.
  const carne = await docs.fechasCarne(id).catch(() => ({}));
  f.carnet_expedicion = carne.expedicion || null;
  f.carnet_caducidad = carne.caducidad || null;
  f.iban_guardado = con.ibanEnmascarado(f.iban_cifrado);
  delete f.iban_cifrado;
  // ¿Se le puede anular el alta? Solo a los nuevos (05/11/2026). Si falla, la
  // ficha sale igual, sin el botón.
  f.anular_alta = momento ? null : await anulacionDeAlta(id).catch(e => {
    console.error('⚠️  [PLANTILLA] anular alta:', e.message);
    return null;
  });
  return f;
}

// ── La foto de la persona ──────────────────────────────────────────────────
// La logica vive en Documentos, que es donde se guarda: la usan tambien
// Seleccion y la ETT. Aqui solo se dice de quien es.
const fotoVigente = conductorId => docs.fotoDe(conductorId);
const foto = conductorId => docs.foto(conductorId);
const subirFoto = (conductorId, datos, quien) => docs.subirFoto(conductorId, datos || {}, quien || {});

// ── La ficha de alta ────────────────────────────────────────────────────────
// La misma que genera Selección, y se guarda igual en sus documentos. Aquí es
// OPCIONAL: la mayoría de la plantilla entró antes de que existiera y nadie se
// la exige. La genera quien puede tocar los datos de la persona —Tráfico no—,
// porque lleva su DNI, su cuenta y su dirección.
//
// LA FECHA DE ALTA SE ELIGE AL GENERARLA (Camilo, 08/10/2026):
//   · Plantilla propia: es la de su contrato. Si se cambia, se cambia en el
//     contrato (con.cambiarAlta, solo si aún no ha trabajado) y la ficha sale
//     con la nueva: ficha y sistema dicen lo mismo.
//   · ETT: la ficha es la de su paso a plantilla propia, así que la fecha es el
//     primer día de su contrato propio. Solo va en la ficha: el paso se hace
//     aparte, con «Pasar a propia» y esa misma fecha.
async function fichaDeAlta(conductorId, quien = {}, { fechaInicio } = {}) {
  if (quien.rol === 'trafico') throw new Error('La ficha de alta lleva datos personales: la genera RRHH');
  const id = Number(conductorId);
  let soloFicha = null, altaCambiada = null;
  if (fechaInicio) {
    const dia = String(fechaInicio).slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new Error('La fecha de alta no vale.');
    const contrato = await con.contratoAbierto(id);
    if (contrato && contrato.tipo === 'propia') {
      if (contrato.alta !== dia) altaCambiada = await con.cambiarAlta(id, { alta: dia }, quien);
    } else {
      soloFicha = dia;
    }
  }
  const r = await require('../Seleccion/seleccion.service')
    .fichaPDFDeConductor(id, { guardar: true, fechaInicio: soloFicha }, quien);
  return { link: r.link, docId: r.docId, nombre: r.nombre, adjuntos: r.adjuntos,
           altaCambiada: altaCambiada && !altaCambiada.sinCambios ? altaCambiada : null };
}

/**
 * LA HOJA DE UNA PERSONA: calificación, mes, papeles, conducción y lo hablado.
 *
 * Va aparte de la ficha a propósito: aquella es la administrativa —con sus
 * historiales y sus acciones— y esta es la de un vistazo. Se piden las dos,
 * pero la segunda solo cuando alguien abre a alguien, y no en cada listado.
 */
const hoja = async id => {
  const f = await ficha360.leer(id);
  // Con red: si la bitácora no responde, la hoja sale igual (sin promedio).
  await conPromedioDeLaCasa(f, id).catch(e => {
    console.warn('⚠️ [Plantilla] promedio de la casa en la hoja:', e.message);
    const k = (f.kpis || []).find(x => x.id === 'horas_dia');
    if (k) { k.valor = null; k.delta = null; k.detalle = 'no se pudo calcular'; }
  });
  return f;
};

/**
 * EL PROMEDIO H/DÍA DE LA HOJA ES EL DE LA CASA (15/10/2026): el de la bitácora,
 * la letra, el planificador y los reportes (bitacora.service.promedioHoras),
 * del mes corrido hasta ayer, y el del mes anterior para comparar. Antes salía
 * de la capa BI, que cuenta por día NATURAL: al turno de noche le partía cada
 * turno en dos días y la media le salía a la mitad (Lucía Peralta: 5,8 h en la
 * ficha, 10 h en la bitácora).
 */
async function conPromedioDeLaCasa(f, id) {
  const bit = require('../Operaciones/bitacora.service');
  const actual = await bit.promedioHoras({});
  const finAnterior = new Date(Date.parse(actual.desde + 'T12:00:00Z') - 86400000).toISOString().slice(0, 10);
  const anterior = await bit.promedioHoras({ hasta: finAnterior });
  const yo = actual.porId.get(String(id)), antes = anterior.porId.get(String(id));
  const k = (f.kpis || []).find(x => x.id === 'horas_dia');
  if (k) {
    k.valor = yo ? yo.promedio : null;
    k.delta = yo && antes ? Math.round((yo.promedio - antes.promedio) * 100) / 100 : null;
    k.detalle = yo
      ? `${yo.dias} día${yo.dias === 1 ? '' : 's'} que salió${yo.ausencias ? ` + ${yo.ausencias} ausencia${yo.ausencias === 1 ? '' : 's'} a 0 h` : ''}`
      : 'sin días que promediar este mes';
  }
  if (f.mesActual) {
    f.mesActual.horasPorDia = yo ? yo.promedio : null;
    f.mesActual.diasTrabajados = yo ? yo.dias : 0;
    f.mesActual.ausencias = yo ? yo.ausencias : 0;
  }
  if (f.mesAnterior) f.mesAnterior.horasPorDia = antes ? antes.promedio : null;
}

const catalogos = () => con.catalogos();

/**
 * Qué campos puede tocar quien está mirando.
 *
 * La pantalla lo usa para enseñar unos editables y otros de solo lectura, en
 * vez de dejar intentarlo y fallar. `campos()` y no la constante: las listas
 * que viven en una tabla —el centro de trabajo— se resuelven contra la base
 * antes de mandarlas.
 */
async function campos(rol) {
  // LO QUE PIDE LA FICHA DE ALTA Y NO ES UNA COLUMNA (24/09/2026): las fechas del
  // carné —van en el documento del permiso— y el IBAN —va cifrado—. Sin ellos no
  // había forma de completar la ficha desde aquí. Van donde se leen: las fechas
  // detrás del estado civil, como en Selección, y la cuenta con la Seguridad
  // Social. Son datos personales: Tráfico no los toca.
  const base = await con.campos();
  const out = {};
  for (const [k, def] of Object.entries(base)) {
    out[k] = def;
    if (k === 'estado_civil') {
      out.carnet_expedicion = { grupo: def.grupo, etiqueta: 'Fecha de expedición del carné', ambito: 'sensible', tipo: 'fecha',
        ayuda: 'Se guarda en el documento del carné: súbelo antes en Documentos' };
      out.carnet_caducidad = { grupo: def.grupo, etiqueta: 'Fecha de caducidad del carné', ambito: 'sensible', tipo: 'fecha' };
    }
    if (k === 'naf_control') {
      out.iban = { grupo: def.grupo, etiqueta: 'IBAN / nº de cuenta', ambito: 'sensible' };
    }
  }
  const extra = rol === 'trafico' ? [] : ['carnet_expedicion', 'carnet_caducidad', 'iban'];
  return { campos: out, editables: [...con.camposDe(rol || ''), ...extra] };
}

// ── BOLT ───────────────────────────────────────────────────────────────────
// Nada de esto llama a BOLT: los datos los trae la ingesta cada pocos minutos y
// aquí solo se lee de PostgreSQL. Lo único que se ofrece es saber DE CUÁNDO
// son, que es lo que sustituye a preguntar.

const boltLibres = q => con.boltLibres(q);

/**
 * Cuentas libres con dueño propuesto POR EL TELÉFONO. Es lo que convierte el
 * enlace en un clic en vez de buscar a mano entre cientos de nombres.
 */
const boltSugerencias = todos => cazamiento.sugerencias({ soloEmpleados: todos !== '1' });

/**
 * Enlaza de un tirón todas las cuentas que casan por teléfono 1:1. Devuelve
 * cuántas enlazó y quiénes quedan sin cuenta, para resolverlos a mano.
 *
 * El nombre NO decide nada, ni aquí ni en la pasada automática: los homónimos
 * existen —hay tres en el padrón real— y una cuenta enlazada con la persona
 * equivocada le imputa las horas a otro.
 */
const boltAuto = (todos, usuarioId) =>
  cazamiento.autoEnlazar({ soloEmpleados: todos !== true, usuarioId });

/**
 * Cómo está cada persona respecto a BOLT: enlazada, en BOLT sin enlazar, sin
 * teléfono, o directamente sin dar de alta.
 */
const altaEnBolt = ({ todos, situacion } = {}) =>
  cazamiento.altaEnBolt({ soloEmpleados: todos !== '1', situacion });

const boltEstado = () => cazamiento.estado();
const frescura = () => require('../../services/ingesta').estado();

/**
 * ¿Quién es esta persona? Por DNI, teléfono o nombre de BOLT, en ese orden.
 * La usa la ticketera para saber a quién aplicarle lo que pide un formulario.
 */
const buscarPersona = pistas => con.buscarPersona(pistas || {});

/**
 * BUSCAR A ALGUIEN EN LA PLANTILLA DE MADRID (14/12/2026, para los asistentes
 * de IA). Unos pocos candidatos con lo justo para elegir —nº de ficha, nombres,
 * situación, contrato, coche de hoy y por qué casó—, sin pasar por `lista()`
 * (cara, y con el DNI y la dirección de todo el mundo). `pistas`:
 * { nombre, dni, telefono, ficha, legajo, matricula }, vale con que case una.
 * Barcelona tiene la suya (Barcelona/plantilla.service.buscar).
 */
const buscar = (pistas, opciones) => con.buscar(pistas || {}, opciones || {});
// Cómo se leen esas pistas y un nombre al compararlo: la búsqueda de Barcelona
// usa la misma regla (no una copia), y entra por aquí y no por el repositorio.
const pistasEnLimpio = pistas => con.pistasEnLimpio(pistas);
const textoDeBusqueda = texto => con.textoDeBusqueda(texto);

/**
 * LA FICHA PARA LEERLA (14/12/2026, asistentes de IA): la fila de Plantilla,
 * sus contratos y sus papeles, sin lo que `ficha` calcula para la pantalla y
 * sus botones (descifrar el IBAN para enmascararlo, las cuentas prestadas y su
 * libro con IPs, si se le puede anular el alta). null si no hay esa ficha; de
 * una de Barcelona, solo { sede: 'barcelona' }: se lee en su plantilla.
 */
async function fichaDeConsulta(id) {
  const f = await con.fichaDeConsulta(Number(id));
  if (!f || f.sede !== 'madrid') return f;
  return { ...f, documentos: await documentosDe(Number(id)) };
}

// ── Escritura ──────────────────────────────────────────────────────────────
// Casi todo es pasar el recado: la regla de cada cambio vive en el repositorio,
// que es quien sabe cerrar una vigencia y abrir la siguiente en una sola
// transacción. Lo que NO se hace aquí es escribir fechas "hasta" a mano.

// Quien entra llega con el bloqueo de motor encendido (conductores.repo): la
// pantalla le dice a RRHH que le dé la inducción o le mande el vídeo (26/10/2026).
const induccion = () => require('./conductores.service').AVISO_INDUCCION;
const crear = async (datos, quien) => ({ ...(await con.crear(datos, quien)), induccion: induccion() });

/**
 * EL VÍDEO DEL BLOQUEO, desde su ficha (26/10/2026): «El WhatsApp del coche»,
 * el mismo que manda Próximas incorporaciones y por la misma puerta (solo con
 * su ventana de WhatsApp abierta, y queda en su chat). `base`: la dirección
 * pública, de la que Meta baja el vídeo.
 */
async function videoBloqueo(id, quien, base) {
  // Solo a quien está de alta: el botón ya solo sale ahí, pero el servidor no se fía de la pantalla.
  const f = await con.ficha(Number(id), {});
  if (!f) throw new Error('No existe ese conductor');
  if (f.empleo_vigente === false) throw new Error('Solo se manda a quien está de alta');
  return require('../Control/incorporaciones.service').enviarVideo(Number(id), quien || {}, base);
}
/**
 * Guarda los datos de la ficha. Las fechas del carné y el IBAN se apartan: no
 * son columnas de la persona (ver `campos`). Se COMPRUEBA TODO ANTES DE
 * GUARDAR NADA: si las fechas no valen o no hay carné subido, se dice sin haber
 * tocado el resto del formulario.
 */
async function actualizar(id, datos = {}, quien = {}) {
  const { carnet_expedicion: exp, carnet_caducidad: cad, iban, ...resto } = datos || {};
  const tocaIban = iban !== undefined && String(iban).trim() !== '';
  if ((exp !== undefined || cad !== undefined || tocaIban) && quien.rol === 'trafico') {
    throw new Error('Las fechas del carné y la cuenta son datos personales: los cambia RRHH');
  }
  if (tocaIban && !require('../../services/cripto').configurada()) {
    throw new Error('No se puede guardar el IBAN: falta la clave de cifrado en el servidor');
  }
  const fechas = await docs.prepararFechasCarne(id, { expedicion: exp, caducidad: cad });
  const r = Object.keys(resto).length ? await con.actualizar(Number(id), resto, quien) : {};
  if (fechas) await fechas.aplicar(quien);
  if (tocaIban) await con.guardarIban(Number(id), iban, quien);
  return r;
}

// ── LAS VACACIONES LAS APRUEBA UNA SOLA PERSONA (09/10/2026) ──────────────
// Poner, corregir o borrar un tramo de vacaciones es aprobarlas, y eso solo lo
// hace quien tiene la llave (Laura Blanco): services/aprobarVacaciones.js. El
// resto ve las vacaciones de todo el mundo, pero no las toca. Volver al trabajo
// («Cambiar situación» → Activo) sí lo puede apuntar cualquiera: es un hecho,
// no una aprobación.
const aprobarVac = require('../../services/aprobarVacaciones');
const aFuturo = require('../../services/vacacionesAFuturo');
const { diasLibra } = require('../Vacaciones/libranzas');
const codigo = x => String(x && typeof x === 'object' ? x.valor : (x || ''));
const sonVacaciones = x => codigo(x) === aprobarVac.ESTADO;
const vacacionesParaLaPantalla = quien => aprobarVac.paraLaPantalla((quien || {}).usuarioId);

// LOS PERMISOS RETRIBUIDOS Y LOS ASUNTOS PROPIOS (módulo 1, db/290): ponerlos,
// cambiarlos o borrarlos es validarlos, y solo lo hace quien tiene la llave
// (services/aprobarPermisos.js). Y si se pasan de lo que da el convenio, se
// guardan solo con un motivo (permisosConvenio.revisar): sin él, el error PIDE
// el motivo y la pantalla lo pregunta.
const aprobarPer = require('../../services/aprobarPermisos');
const permisosConvenio = require('./permisosConvenio');
const juntar = (...partes) => partes.map(x => String(x || '').trim()).filter(Boolean).join(' · ');
const permisosParaLaPantalla = async quien => ({ puede: await aprobarPer.puede((quien || {}).usuarioId) });
const saldoPermisos = (id, anio) => permisosConvenio.saldo(Number(id), { anio });

/** Los tipos de permiso del convenio, para elegirlo al poner un permiso (también desde la Ticketera). */
const tiposPermiso = async () => {
  const [tipos, reglas] = await Promise.all([con.tiposPermiso(), permisosConvenio.reglas().catch(() => new Map())]);
  return tipos.map(t => ({ ...t, regla: reglas.get(t.codigo) || '' }));
};

// LA CAPACIDAD Y LAS FECHAS BLOQUEADAS (módulo 2, db/302): unas vacaciones que
// dejan a la flota por debajo de las horas del mes, o que pisan una fecha
// bloqueada, piden un motivo, que queda en la ausencia.
async function revisarCapacidad(id, desde, hasta, datos) {
  const nota = await require('../Vacaciones/capacidad').alAplicar(Number(id), { desde, hasta }, datos.motivoExceso);
  return nota ? { ...datos, motivo: juntar(datos.motivo, nota) } : datos;
}

// ── EL CONVENIO ES EL DE CADA SEDE (23/12/2026) ───────────────────────────
// La Plantilla de Barcelona pone las situaciones por aquí (la misma tabla, las
// mismas llaves y las mismas comprobaciones de fechas), pero Barcelona tiene
// OTRO convenio. Lo que sale del de Madrid —lo que da cada permiso, el banco de
// asuntos propios, la capacidad de la flota y los días que libra en vacaciones—
// solo se le aplica a la gente de Madrid. Lo de la paternidad y maternidad es la
// ley y vale para todos. La sede la pone el servicio que llama en `quien.sede`
// (nunca el cuerpo de la petición); sin ella, Madrid.
const conConvenioDeMadrid = quien => ((quien || {}).sede || 'madrid') === 'madrid';
const paraEscribir = quien => ({ ...(quien || {}), libraOpcional: !conConvenioDeMadrid(quien) });

/**
 * Las llaves y las cuentas de una ausencia antes de ponerla: la de aprobar
 * vacaciones (y la capacidad de la flota), la de validar permisos (y lo que da
 * el convenio) y las semanas de la paternidad o maternidad. SOLO LEE: devuelve
 * los datos con las notas que se añaden al motivo, o lanza el error (con `pide`
 * si falta el motivo de pasarse). `hasta` es la vuelta del tramo. Lo usan
 * cambiarSituacion, anadirAusencia y sus comprobaciones (la IA, 14/12/2026).
 */
async function revisarLlavesYCuentas(id, datos, hasta, quien) {
  if (sonVacaciones((datos || {}).estado)) {
    await aprobarVac.exigir((quien || {}).usuarioId);
    if (conConvenioDeMadrid(quien)) datos = await revisarCapacidad(id, datos.desde, hasta, datos);
  }
  if (aprobarPer.esPermiso((datos || {}).estado)) {
    await aprobarPer.exigir((quien || {}).usuarioId);
    const nota = conConvenioDeMadrid(quien) && await permisosConvenio.revisar(Number(id), { estado: codigo(datos.estado), tipo: datos.tipoPermiso,
      desde: datos.desde, hasta }, datos.motivoExceso);
    if (nota) datos = { ...datos, motivo: juntar(datos.motivo, nota) };
  }
  return revisarNacimiento(id, datos, hasta);
}

const cambiarSituacion = async (id, datos, quien) => {
  datos = await revisarLlavesYCuentas(id, datos, datos && datos.hastaPrevisto, quien);
  return { vigencia: await con.cambiarSituacion(Number(id), datos, paraEscribir(quien)) };
};

/**
 * AÑADIR un tramo de ausencia suelto: las vacaciones partidas, 13 días este mes
 * y 3 en noviembre. No reemplaza nada; si pisa otro tramo, lo dice.
 */
const anadirAusencia = async (id, datos, quien) => {
  datos = await revisarLlavesYCuentas(id, datos, datos && datos.hasta, quien);
  return con.anadirAusencia(Number(id), datos, paraEscribir(quien));
};

/**
 * LA BAJA POR PATERNIDAD O MATERNIDAD (db/325): si con este tramo pasa de las
 * semanas que da la ley, se guarda solo con un motivo (permisosConvenio). Sin
 * llave: la pone quien pone las bajas.
 */
async function revisarNacimiento(id, datos, hasta, excluirId = null) {
  if (!datos || codigo(datos.estado) !== permisosConvenio.NACIMIENTO) return datos;
  const nota = await permisosConvenio.revisarNacimiento(Number(id), { desde: datos.desde, hasta, excluirId }, datos.motivoExceso);
  return nota ? { ...datos, motivo: juntar(datos.motivo, nota) } : datos;
}

/**
 * Un permiso ya puesto que se cambia: la llave si lo era o lo pasa a ser, y la
 * cuenta del convenio con cómo QUEDA (sin contarse a sí mismo).
 */
const revisarPermisoEditado = async (id, filaId, datos, quien) => {
  const t = await con.ausenciaDe(Number(id), Number(filaId));
  if (!t) return datos;
  const estado = datos.estado !== undefined ? codigo(datos.estado) : t.estado;
  // Una paternidad o maternidad que se cambia: la cuenta de la ley, con cómo
  // queda. Sigue después la de los permisos: dejar de ser un permiso pide la llave.
  if (estado === permisosConvenio.NACIMIENTO) {
    const base = datos.motivo !== undefined ? datos.motivo : t.motivo;
    const r = await revisarNacimiento(id, { ...datos, estado, desde: datos.desde || t.desde, motivo: base },
      datos.hasta !== undefined ? datos.hasta : t.hasta, Number(filaId));
    if (r.motivo !== base) datos = { ...datos, motivo: r.motivo };
  }
  if (!aprobarPer.esPermiso(t.estado) && !aprobarPer.esPermiso(estado)) return datos;
  await aprobarPer.exigir((quien || {}).usuarioId);
  if (!aprobarPer.esPermiso(estado) || !conConvenioDeMadrid(quien)) return datos;
  const nota = await permisosConvenio.revisar(Number(id), {
    estado, tipo: datos.tipoPermiso !== undefined ? datos.tipoPermiso : t.leave_type_code,
    desde: datos.desde || t.desde, hasta: datos.hasta !== undefined ? datos.hasta : t.hasta, excluirId: Number(filaId),
  }, datos.motivoExceso);
  return nota ? { ...datos, motivo: juntar(datos.motivo !== undefined ? datos.motivo : t.motivo, nota) } : datos;
};

/**
 * CORREGIR una ausencia ya puesta, o borrarla. No es lo mismo que cambiar la
 * situación: esa abre un tramo nuevo desde una fecha; estas dos tocan la fila
 * que ya hay, que es lo que hace falta cuando lo que se metió está mal.
 */
// Las de VACACIONES, además, solo a futuro (16/10/2026, Camilo: «Sí,
// bloquéalo también en Plantilla»): las que pasaron no se corrigen, de las
// empezadas solo la vuelta, y solo se borran las que aún no han empezado. La
// misma regla que en Vacaciones (services/vacacionesAFuturo.js).
const vacacionesDe = async (id, filaId, quien) => {
  const t = await con.ausenciaDe(Number(id), Number(filaId));
  if (!t || !sonVacaciones(t.estado)) return null;
  await aprobarVac.exigir((quien || {}).usuarioId);
  return t;
};
const editarAusencia = async (id, filaId, datos, quien) => {
  datos = await revisarPermisoEditado(id, filaId, datos || {}, quien);
  const t = await vacacionesDe(id, filaId, quien);
  if (t) {
    aFuturo.validarCambio(t, { desde: (datos || {}).desde, hasta: (datos || {}).hasta });
    // Los dos días que libra (db/233), solo mientras no hayan empezado.
    if ((datos || {}).libraDias !== undefined) aFuturo.validarLibra(t, diasLibra(datos.libraDias));
  }
  return con.editarAusencia(Number(id), Number(filaId), datos, quien);
};

/**
 * LO QUE LIBRA SEGÚN EL PLANIFICADOR la semana que empieza `desde`, para
 * proponerlo al elegir a mano los dos días de unas vacaciones (db/233). La
 * misma cuenta que Vacaciones (`libranzasSugeridas`); se pide aquí porque es
 * Plantilla quien las pone.
 */
const libranzasSugeridas = (id, desde) => require('../Vacaciones/vacaciones.service').libranzasSugeridas(id, desde);
const borrarAusencia = async (id, filaId, quien) => {
  const p = await con.ausenciaDe(Number(id), Number(filaId));
  if (p && aprobarPer.esPermiso(p.estado)) await aprobarPer.exigir((quien || {}).usuarioId);
  const t = await vacacionesDe(id, filaId, quien);
  if (t) aFuturo.validarBorrado(t);
  return con.borrarAusencia(Number(id), Number(filaId), quien);
};

/**
 * CORREGIR UNAS VACACIONES, TAMBIÉN LAS QUE YA PASARON (24/11/2026, Camilo:
 * «Laura puede modificar vacaciones ya disfrutadas o editarlas, pero siempre
 * auditado en base de datos»). El caso: las de Tarik Lajane Aamara del 30/10 al
 * 04/11, que fueron una libranza excepcional.
 *
 * Es la excepción a «solo a futuro» (vacacionesAFuturo.js), y por eso pide dos
 * cosas más que un cambio normal:
 *   · la llave de aprobar vacaciones (una sola persona, db/189);
 *   · un MOTIVO, que va al libro de auditoría junto con quién, cuándo, la fila
 *     de antes y la de después (contexto.conMotivo → telecab.motivo).
 * Se puede cambiar el tipo (`estado`: libranza excepcional, asuntos propios,
 * permiso retribuido o seguir siendo vacaciones), las fechas, o borrarlas
 * (`borrar`).
 */
const TIPOS_CORRECCION = ['vacaciones', 'libranza_excepcional', 'asuntos_propios', 'permiso'];
const corregirVacaciones = async (id, filaId, datos = {}, quien = {}) => {
  const t = await vacacionesDe(id, filaId, quien);   // exige la llave
  if (!t) throw new Error('Eso no son unas vacaciones de esta persona');
  const porque = String(datos.motivoCorreccion || '').trim();
  if (porque.length < 5) throw new Error('Di por qué se corrigen: queda apuntado en el libro de auditoría.');
  const nota = `Corrección de vacaciones (${t.desde} → ${t.hasta || 'sin fin'}): ${porque}`;
  return require('../../services/contexto').conMotivo(nota, async () => {
    if (datos.borrar) {
      await con.borrarAusencia(Number(id), Number(filaId), quien);
      return { borrada: true, antes: t };
    }
    const estado = datos.estado || 'vacaciones';
    if (!TIPOS_CORRECCION.includes(estado)) throw new Error(`No se pueden pasar a «${estado}»`);
    if (aprobarPer.esPermiso(estado)) await aprobarPer.exigir((quien || {}).usuarioId);
    const cambios = {};
    if (datos.desde) cambios.desde = datos.desde;
    if (datos.hasta) cambios.hasta = datos.hasta;
    if (datos.motivo !== undefined) cambios.motivo = String(datos.motivo || '').trim();
    if (estado !== t.estado) cambios.estado = estado;
    const r = await con.editarAusencia(Number(id), Number(filaId), cambios, quien);
    if (r && r.sinCambios) throw new Error('No has cambiado nada');
    return { corregida: true, antes: t, despues: r.editada || null };
  });
};

const cambiarTurno = async (id, datos, quien) =>
  ({ vigencia: await con.cambiarTurno(Number(id), datos, quien) });

const guardarLibranza = (id, { dias, desde }, quien) =>
  con.guardarLibranza(Number(id), dias, { desde, ...quien });

const guardarTelefono = async (id, e164, quien) =>
  ({ telefono: await con.guardarTelefono(Number(id), e164, quien) });

/**
 * `cuentaId` es el id de la FILA de conductor_externo, el que dan las vistas de
 * libres y sugerencias. NO es el driver_uuid: ese identifica en BOLT, no aquí.
 */
/**
 * ENLAZAR UNA CUENTA NO BASTA: HAY QUE REHACER SUS DÍAS.
 *
 * Las horas viven en `bitacora_horas`, que se sella por jornada. Una jornada ya
 * sellada no se vuelve a calcular sola, así que enlazar hoy una cuenta que
 * rodó la semana pasada dejaba esas horas en tierra para siempre: no salían en
 * la bitácora, ni en la asistencia, ni en el promedio, ni en la nómina.
 *
 * Pasó de verdad: a Oualid Saguiri se le enlazó su cuenta el 10/09 y sus casi
 * cinco horas del día 2 —sellado el día 8— no llegaron nunca a su ficha.
 * Se descubrió comparando el cálculo con lo sellado, no porque nadie lo notara.
 */
async function rehacerDiasDeLaCuenta(cuentaId) {
  const desde = await con.primerDiaDeCuenta(Number(cuentaId));
  if (!desde) return { resellado: null };
  const fantasma = require('./fantasma.service');
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  return fantasma.rehacer(fantasma.rangoAfectado({
    desde: desde < fantasma.MINIMO ? fantasma.MINIMO : desde, hasta: hoy,
  }));
}

const enlazarBolt = async (id, cuentaId, quien) => {
  const r = await con.enlazarBolt(Number(id), cuentaId, quien);
  return { ...(r && typeof r === 'object' ? r : {}), ...(await rehacerDiasDeLaCuenta(cuentaId)) };
};
const soltarBolt = async (id, cuentaId, quien) => ({
  soltada: await con.soltarBolt(Number(id), Number(cuentaId), quien),
  // Al soltarla, sus horas dejan de ser de esa persona: mismo problema al revés.
  ...(await rehacerDiasDeLaCuenta(cuentaId)),
});

/**
 * Dar de alta desde la ficha.
 *
 * Y de paso poner al dia su candidatura, si tenia una a medias. Antes no: el
 * alta se daba aqui y el proceso se quedaba donde estaba, asi que la ETT veia
 * «Coordinacion de entrevista» para alguien que llevaba tres dias conduciendo
 * —y el Excel que se le manda a la agencia le contaba como pendiente—.
 *
 * Se entra por el servicio de Seleccion, que es su puerta, y se pide aqui
 * dentro porque los dos modulos se llaman entre si. Si falla, el alta NO se
 * cae: la persona ya tiene contrato y eso es lo que importa.
 */
const darDeAlta = async (id, datos, quien) => {
  const periodoId = await con.darDeAlta(Number(id), datos, quien);
  let candidatura = null;
  try {
    candidatura = await require('../Seleccion/seleccion.service')
      .alContratar(Number(id), { alta: (datos || {}).alta }, quien);
  } catch (e) {
    console.error('⚠️  [PLANTILLA] candidatura no actualizada al dar de alta:', e.message);
  }
  return { periodoId, candidatura, induccion: induccion() };
};
// Con fecha futura se PROGRAMA (db/191): sigue de alta y en su plaza hasta ese
// día. Devuelve { dado } o { programada: 'AAAA-MM-DD' }.
// Y AL DAR LA BAJA NACE SU FINIQUITO (módulo 7, db/291), propia o ETT. Si es
// programada, nace el día que llega (aplicarBajasProgramadas). Un finiquito que
// no se pudo preparar no deshace la baja: lo recoge el repaso diario.
const finiquitoDe = id => require('../RRHH/finiquitos.service').alDarLaBaja(Number(id));
// LA CAUSA DE LA BAJA (db/297, 26/11/2026): de una lista. Y en una BAJA
// VOLUNTARIA de plantilla propia, el día en que la comunicó: su carta entra sola
// en la cola de Firmas (al registrarla, también si es programada).
const CAUSAS_BAJA = {
  voluntaria: 'Baja voluntaria', prueba: 'No supera el periodo de prueba', no_incorpora: 'No se incorpora',
  despido_disciplinario: 'Despido disciplinario', despido_objetivo: 'Despido objetivo', fin_contrato: 'Fin de contrato', otra: 'Otra',
};
const esIsoBaja = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
const darDeBaja = async (id, datos, quien) => {
  const d = { ...(datos || {}) };
  d.causa = d.causa ? String(d.causa) : null;
  if (d.causa && !CAUSAS_BAJA[d.causa]) throw new Error('Esa causa de baja no existe');
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const ultimo = esIsoBaja(d.fecha) ? d.fecha : hoy;
  if (d.causa === 'voluntaria') {
    if (!esIsoBaja(d.comunicada)) throw new Error('Di qué día comunicó la baja voluntaria: es la fecha de su carta');
    if (d.comunicada > hoy) throw new Error('El día en que comunicó la baja no puede ser posterior a hoy');
    if (d.comunicada > ultimo) throw new Error('No pudo comunicar la baja después de su último día');
  } else d.comunicada = null;
  // Sin escribir motivo, la causa hace de motivo (el texto de siempre, para el expediente).
  if (d.causa && !String(d.motivo || '').trim()) d.motivo = CAUSAS_BAJA[d.causa];
  const propia = d.causa === 'voluntaria' && (await db.consulta(
    `SELECT tipo FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [Number(id)])).rows.some(x => x.tipo === 'propia');
  const r = await con.bajaOProgramada(Number(id), d, quien);
  // En segundo plano: calcular las dos nóminas tarda unos segundos y la baja no
  // tiene por qué esperarlas (alDarLaBaja no lanza nunca).
  if (r && r.dado) setImmediate(() => { finiquitoDe(id); });
  // La carta de baja voluntaria, a la cola de Firmas. No deshace la baja si falla.
  if (propia && r && (r.dado || r.programada)) {
    await require('../RRHH/firmas.service').desdeBajaVoluntaria({
      conductorId: Number(id), ultimoDia: r.programada || ultimo, comunicada: d.comunicada, creadoPor: (quien || {}).usuarioId,
    });
  }
  return r;
};

/**
 * Cancela su baja programada: no se le da de baja. Queda en su expediente con
 * por qué se iba a dar de baja y por qué se cancela, los dos obligatorios
 * (db/193). { cancelada: 'AAAA-MM-DD' } o lanza si no tenía.
 */
async function cancelarBaja(id, { motivo, motivoBaja } = {}, quien) {
  const fecha = await con.cancelarBajaProgramada(Number(id), { motivo, motivoBaja }, quien);
  if (!fecha) throw new Error('No tiene ninguna baja programada');
  // Si era voluntaria y su carta aún no se mandó, se descarta (db/297).
  await require('../RRHH/firmas.service').alCancelarBaja({ conductorId: Number(id), ultimoDia: fecha, quien });
  return { cancelada: fecha };
}

/**
 * LAS BAJAS PROGRAMADAS QUE YA TOCAN (cada hora, app.js). Se da cada una con su
 * fecha y su motivo, firmada por quien la programó. Una que falle no para a las
 * demás: se dice y se reintenta en la vuelta siguiente.
 */
async function aplicarBajasProgramadas() {
  const hechas = [], fallos = [];
  for (const b of await con.bajasVencidas()) {
    try {
      await con.darDeBaja(b.conductorId, { fecha: b.fecha, motivo: b.motivo, causa: b.causa, comunicada: b.comunicada }, { usuarioId: b.usuarioId });
      hechas.push(b);
      await finiquitoDe(b.conductorId);
    } catch (e) {
      fallos.push({ ...b, error: e.message });
    }
  }
  return { hechas, fallos };
}

/**
 * El paso de ETT a plantilla propia, a los tres meses. NO es una baja seguida
 * de un alta: la persona sigue en su coche y en su turno, y la antigüedad de la
 * ETT se arrastra al contrato nuevo.
 */
// El expediente lo dice Selección: se le pasa su `faltaPara` (01/10/2026).
const aPropia = (id, datos, quien) => alta.convertirAPropia(Number(id), datos, quien,
  { faltaPara: (cid, via) => require('../Seleccion/seleccion.service').faltaPara(cid, via) });

/** Las horas del contrato abierto (32, 40…). No abre periodo: es una novación. */
const cambiarJornada = (id, datos, quien) => con.cambiarJornada(Number(id), datos, quien);
// La fecha de alta de su contrato: si ya ha trabajado, como mucho hasta su
// primer día con horas (ver con.cambiarAlta). Es dato de RRHH, como la ficha de
// alta: Tráfico no la toca.
const cambiarAlta = (id, datos, quien = {}) => {
  if (quien.rol === 'trafico') throw new Error('La fecha de alta es cosa de RRHH');
  return con.cambiarAlta(Number(id), { alta: (datos || {}).alta }, quien);
};

/**
 * EL TIPO DE CONTRATO, MAL PUESTO AL DARLE DE ALTA (27/10/2026). Camilo: «a
 * Maria Del Pilar Torres Galan le dieron de alta en ETT el 24/10 por
 * equivocación, es plantilla propia».
 *
 * Es el MISMO contrato con la MISMA alta (`con.corregirTipoContrato`, la de
 * Aaron Borja del 13/10), y queda en el registro de cambios de la ficha. Hasta
 * hoy solo se podía desde Selección, cambiando la candidatura; quien no tiene
 * candidatura (como ella) se quedaba sin forma de arreglarlo.
 *
 * NO es pasar de la ETT a propia: eso es otro contrato y va por «Pasar a
 * propia». Por eso, como en Selección, solo con contratos de hasta 30 días: uno
 * más viejo no es un error de alta. Es cosa de RRHH: Tráfico no la toca.
 */
const DIAS_PARA_CORREGIR = 30;
async function corregirContrato(id, datos = {}, quien = {}) {
  if (quien.rol === 'trafico') throw new Error('El tipo de contrato es cosa de RRHH');
  const tipo = (datos || {}).tipo;
  if (!['propia', 'ett'].includes(tipo)) throw new Error('El tipo de contrato es «propia» o «ett»');
  const c = await con.contratoAbierto(Number(id));
  if (!c) throw new Error('Esta persona no tiene ningún contrato abierto');
  if (c.tipo === tipo) return { cambiado: false, tipo, alta: c.alta };
  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const dias = Math.round((Date.parse(hoy) - Date.parse(c.alta)) / 86400000);
  if (dias > DIAS_PARA_CORREGIR) {
    throw new Error(`Su contrato empezó hace ${dias} días: eso ya no es un error de alta. ` +
      (c.tipo === 'ett' ? 'Si ahora pasa a plantilla propia, hazlo con «Pasar a propia».' : ''));
  }
  await con.corregirTipoContrato(Number(id), { tipo, ettNombre: (datos || {}).ettNombre }, quien);
  return { cambiado: true, tipo, alta: c.alta };
}

/**
 * ANULAR EL ALTA DE QUIEN NO HA LLEGADO A TRABAJAR (05/11/2026). La regla vive
 * en el repositorio (`con.estadoParaAnular`, `con.porQueNoSeAnula`); aquí se le
 * añade lo que el repositorio no puede saber: si las horas de BOLT están al día.
 * Con la lectura de estados parada, «no tiene horas» puede ser «no han llegado».
 *
 * Para la ficha: null si no es un alta nueva (no sale el botón); si lo es,
 * { puede, porque } (el botón sale apagado, con el porqué al pasar por encima).
 */
async function horasDeBoltAlDia() {
  const est = await require('../../services/ingesta').estado();
  const t = (est.tareas || []).find(x => x.tarea === 'state_logs_bolt');
  if (!t) return { alDia: false, texto: 'No se sabe cuándo se leyeron por última vez las horas de BOLT' };
  if (t.alDia) return { alDia: true };
  const min = t.ultimoAcierto ? Math.round((Date.now() - new Date(t.ultimoAcierto).getTime()) / 60000) : null;
  return { alDia: false, texto: `Las horas de BOLT no están al día${min != null ? ` (última lectura buena hace ${min} min)` : ''}: `
    + 'puede haber trabajado y no verse todavía. Prueba en unos minutos.' };
}

async function anulacionDeAlta(id) {
  const x = await con.estadoParaAnular(Number(id));
  if (!x || x.seguido) return null;
  const no = con.porQueNoSeAnula(x);
  if (no) return { puede: false, porque: no, alta: x.alta };
  if (!x.futura) {
    const f = await horasDeBoltAlDia();
    if (!f.alDia) return { puede: false, porque: f.texto, alta: x.alta };
  }
  return { puede: true, porque: x.futura ? 'Su contrato aún no ha empezado.' : 'No ha trabajado ni un minuto desde su alta.', alta: x.alta };
}

async function anularAlta(id, datos = {}, quien = {}) {
  if (quien.rol === 'trafico') throw new Error('Anular un alta es cosa de RRHH');
  const x = await con.estadoParaAnular(Number(id));
  if (x && !x.futura) {
    const f = await horasDeBoltAlDia();
    if (!f.alDia) throw new Error(f.texto);
  }
  return con.anularAlta(Number(id), { motivo: (datos || {}).motivo }, quien);
}

/** Quién tocó qué y cuándo en una ficha. */
const cambios = async id => ({ cambios: await audit.historial('conductor', Number(id)) });

/** La misma persona en dos coches el mismo día. */
const conflictos = async momento => ({ conflictos: await con.doblePlaza({ momento }) });

// ── El Excel de la gestoría ────────────────────────────────────────────────

/**
 * La MISMA pestaña que nos mandan ellos, devuelta con nuestros datos.
 *
 * SOLO PLANTILLA PROPIA: a la gente de la ETT la contrata la agencia y sus
 * altas las lleva ella; mandárselas a nuestra gestoría sería pedirle que
 * tramite a gente que no es nuestra. El filtro no está aquí, está en la
 * consulta, que es donde no se puede desactivar sin querer.
 */
async function excelGestoria(estado) {
  const alcance = ['alta', 'baja', 'todos'].includes(estado) ? estado : 'alta';
  const filas = await con.paraGestoria({ estado: alcance });
  const bytes = await gestoria.generarExcelGestoria(filas);
  console.log(`📄 [PLANTILLA] Excel para la gestoría (${alcance}): ${filas.length} fila(s)`);
  return { bytes, nombre: gestoria.nombreFichero(alcance) };
}

// ── Los papeles ────────────────────────────────────────────────────────────
// Van a la tabla `documento`, que es de la PERSONA. Los bytes siguen en Drive.

const tiposDocumento = () => docs.tipos('conductor');
const documentosDe = (id, historico) =>
  docs.listar('conductor', id, { incluirReemplazados: historico === '1' });
const subirDocumento = async ({ conductorId, ...datos }, quien) =>
  ({ documento: await docs.subir('conductor', conductorId, datos, quien) });
const actualizarDocumento = async (id, datos, quien) =>
  ({ documento: await docs.actualizar(Number(id), datos, quien) });

/**
 * Por omisión solo se retira del índice y el archivo se queda: son papeles
 * laborales y borrarlos de verdad no tiene vuelta atrás.
 */
const retirarDocumento = async (id, borrarArchivo, quien) =>
  ({ retirado: await docs.retirar(Number(id), { borrarArchivo: borrarArchivo === '1', ...quien }) });

const descargarDocumento = id => docs.descargar(Number(id));

/** Lo que caduca pronto, de personas y de coches. Alimenta los avisos. */
const documentosQueVencen = dias => docs.porVencer({ dias });

// ── COMPROBAR SIN ESCRIBIR (14/12/2026, los asistentes de IA, db/328) ───────
// La IA prepara un cambio y la persona lo confirma: antes de confirmar hay que
// saber si se puede y qué hará, SIN TOCAR NADA (la preparación corre en solo
// lectura). Cada una de estas es lo que su función de escribir comprueba antes
// de hacerlo —las mismas llaves, cuentas y errores, por las mismas funciones—,
// y devuelve lo que hace falta para contarlo. Escribir sigue siendo la función
// de la pantalla, con los datos de siempre.

/**
 * «Cambiar situación», comprobado: las llaves y cuentas, la regla del tramo y
 * lo que reemplazaría (lo que se cierra la víspera y lo que se quita).
 * → { datos, etiqueta, finContrato, previsto, conSolapes, seCierran, seQuitan }
 */
async function comprobarSituacion(id, datos = {}, quien = {}) {
  const d = await revisarLlavesYCuentas(id, datos, datos.hastaPrevisto, quien);
  const r = await con.comprobarSituacion(Number(id), d, paraEscribir(quien));
  const toca = r.finContrato ? { seCierran: [], seQuitan: [] } : await con.loQueReemplaza(Number(id), { desde: d.desde, hasta: r.previsto });
  return { datos: d, etiqueta: r.cat.etiqueta, finContrato: !!r.finContrato, previsto: r.previsto || null, conSolapes: !!r.conSolapes, ...toca };
}

/**
 * «Añadir una ausencia», comprobado: las llaves y cuentas y que quepa (o qué
 * tramo estorba). → { datos, etiqueta, vacacionesRecortadas, fondoPartido }
 */
async function comprobarAusencia(id, datos = {}, quien = {}) {
  const d = await revisarLlavesYCuentas(id, datos, datos.hasta, quien);
  const r = await con.comprobarAusencia(Number(id), d, paraEscribir(quien));
  return { datos: d, etiqueta: r.cat.etiqueta, vacacionesRecortadas: r.vacPisadas.length, fondoPartido: r.fondos.length };
}

/**
 * «Corregir» un tramo, comprobado: las llaves (permiso, vacaciones y su «solo a
 * futuro»), lo que cambia y que no pise otra ausencia.
 * → { antes, cambios, sinCambios, desde, hasta }
 */
async function comprobarEdicionAusencia(id, filaId, datos = {}, quien = {}) {
  datos = await revisarPermisoEditado(id, filaId, datos || {}, quien);
  const t = await vacacionesDe(id, filaId, quien);
  if (t) {
    aFuturo.validarCambio(t, { desde: datos.desde, hasta: datos.hasta });
    if (datos.libraDias !== undefined) aFuturo.validarLibra(t, diasLibra(datos.libraDias));
  }
  const r = await con.comprobarEdicionAusencia(Number(id), Number(filaId), datos);
  return { antes: tramoLeido(r.fila), cambios: r.cambios, sinCambios: !!r.sinCambios, desde: r.desde, hasta: r.hasta };
}

/** «Borrar» un tramo, comprobado: que sea suyo, la llave del permiso y, si son vacaciones, que no hayan empezado. → el tramo */
async function comprobarBorradoAusencia(id, filaId, quien = {}) {
  const p = await con.ausenciaDe(Number(id), Number(filaId));
  if (!p) throw new Error('Esa fila del historial no existe (o no es de esta persona)');
  if (aprobarPer.esPermiso(p.estado)) await aprobarPer.exigir((quien || {}).usuarioId);
  const t = await vacacionesDe(id, filaId, quien);
  if (t) aFuturo.validarBorrado(t);
  return tramoLeido(p);
}

/**
 * «Corregir (también si ya pasaron)» unas vacaciones, comprobado: la llave de
 * aprobar, el motivo para el libro, el tipo nuevo (y su llave si es un
 * permiso) y que el cambio quepa. → { antes, borrar, estado, desde, hasta }
 */
async function comprobarCorreccionVacaciones(id, filaId, datos = {}, quien = {}) {
  const t = await vacacionesDe(id, filaId, quien);
  if (!t) throw new Error('Eso no son unas vacaciones de esta persona');
  if (String(datos.motivoCorreccion || '').trim().length < 5) throw new Error('Di por qué se corrigen: queda apuntado en el libro de auditoría.');
  if (datos.borrar) return { antes: tramoLeido(t), borrar: true };
  const estado = datos.estado || 'vacaciones';
  if (!TIPOS_CORRECCION.includes(estado)) throw new Error(`No se pueden pasar a «${estado}»`);
  if (aprobarPer.esPermiso(estado)) await aprobarPer.exigir((quien || {}).usuarioId);
  const cambios = {};
  if (datos.desde) cambios.desde = datos.desde;
  if (datos.hasta) cambios.hasta = datos.hasta;
  if (datos.motivo !== undefined) cambios.motivo = String(datos.motivo || '').trim();
  if (estado !== t.estado) cambios.estado = estado;
  const r = await con.comprobarEdicionAusencia(Number(id), Number(filaId), cambios);
  if (r.sinCambios) throw new Error('No has cambiado nada');
  return { antes: tramoLeido(t), borrar: false, estado, desde: r.desde, hasta: r.hasta };
}

/** Un tramo leído, sin su motivo (puede llevar salud) ni quién lo puso. */
function tramoLeido(t) {
  const dia = v => (v instanceof Date ? require('../../services/repo/vigencia').dia(v) : (v ? String(v).slice(0, 10) : null));
  return { id: String(t.id), estado: t.estado, desde: dia(t.desde), hasta: dia(t.hasta),
    libraDias: t.libra_dias ? t.libra_dias.map(Number) : null, ticketId: t.ticket_id ? String(t.ticket_id) : null };
}

/**
 * «Dar de baja», comprobado: la causa, el día en que comunicó una voluntaria,
 * que tenga un contrato abierto y qué pasará (darla ya o programarla, con su
 * motivo obligatorio). → { modo: 'dar'|'programar'|'cancelar_alta', fecha, causa, causaTexto, motivo, contrato, programadaAntes }
 */
async function comprobarBaja(id, datos = {}) {
  const d = { ...(datos || {}) };
  d.causa = d.causa ? String(d.causa) : null;
  if (d.causa && !CAUSAS_BAJA[d.causa]) throw new Error('Esa causa de baja no existe');
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const ultimo = esIsoBaja(d.fecha) ? d.fecha : hoy;
  if (d.causa === 'voluntaria') {
    if (!esIsoBaja(d.comunicada)) throw new Error('Di qué día comunicó la baja voluntaria: es la fecha de su carta');
    if (d.comunicada > hoy) throw new Error('El día en que comunicó la baja no puede ser posterior a hoy');
    if (d.comunicada > ultimo) throw new Error('No pudo comunicar la baja después de su último día');
  } else d.comunicada = null;
  if (d.causa && !String(d.motivo || '').trim()) d.motivo = CAUSAS_BAJA[d.causa];
  const contrato = await con.contratoAbierto(Number(id));
  if (!contrato) throw new Error('Esta persona no está de alta');
  let modo = await con.modoDeBaja(Number(id), d.fecha || null);
  if (modo === 'dar' && contrato.alta > ultimo) modo = 'cancelar_alta';
  if (modo === 'programar') {
    const m = String(d.motivo || '').trim();
    if (!m) throw new Error('Para programar la baja hace falta el motivo: si luego se cancela, queda en su expediente.');
    if (m.length > 255) throw new Error(`El motivo admite como mucho 255 caracteres y tiene ${m.length}: abrévialo.`);
  }
  return { modo, fecha: ultimo, causa: d.causa, causaTexto: d.causa ? CAUSAS_BAJA[d.causa] : null, comunicada: d.comunicada,
    motivo: String(d.motivo || '').trim(), contrato, programadaAntes: await con.bajaProgramadaDe(Number(id)) };
}

/** «Cancelar la baja programada», comprobado: que la tenga y los dos motivos. → { fecha, motivoBaja } */
async function comprobarCancelarBaja(id, { motivo, motivoBaja } = {}) {
  if (!String(motivo || '').trim()) throw new Error('Di por qué se cancela la baja: queda en su expediente.');
  const p = await con.bajaProgramadaDe(Number(id));
  if (!p) throw new Error('No tiene ninguna baja programada');
  const porQueBaja = String(p.motivo || '').trim() || String(motivoBaja || '').trim();
  if (!porQueBaja) throw new Error('Di también por qué se iba a dar de baja: no se apuntó al programarla y el expediente lleva los dos motivos.');
  return { fecha: p.fecha, motivoBaja: porQueBaja };
}

/** «Guardar el teléfono», comprobado: que lo parezca y que no sea de otro. → { limpio, actual } */
const comprobarTelefono = (id, e164) => con.comprobarTelefono(Number(id), e164);

/** Sus tramos de situación, sin motivos ni tipo de permiso (ver conductores.repo.situacionesDe). */
const situacionesDe = (id, opciones) => con.situacionesDe(Number(id), opciones || {});
/** Su historial de situaciones, con quién lo puso y su ticket (lo enseña también la ficha de Barcelona). */
const historialDeSituaciones = id => con.historialDeSituaciones(Number(id));

module.exports = {
  paraLaPantalla, lista, mediaDelMes, ficha, hoja, catalogos, campos, buscarPersona,
  buscar, pistasEnLimpio, textoDeBusqueda, fichaDeConsulta,
  boltLibres, boltSugerencias, boltAuto, altaEnBolt, boltEstado, frescura,
  crear, actualizar, cambiarSituacion, anadirAusencia, editarAusencia, borrarAusencia, corregirVacaciones, vacacionesParaLaPantalla, tiposPermiso, libranzasSugeridas,
  permisosParaLaPantalla, saldoPermisos,
  cambiarTurno, guardarLibranza, guardarTelefono, enlazarBolt, soltarBolt,
  CAUSAS_BAJA, darDeAlta, darDeBaja, cancelarBaja, aplicarBajasProgramadas, aPropia, cambiarJornada, cambiarAlta, corregirContrato, cambios, conflictos,
  anulacionDeAlta, anularAlta,
  videoBloqueo,
  excelGestoria,
  tiposDocumento, documentosDe, subirDocumento, actualizarDocumento, foto, subirFoto, fichaDeAlta,
  retirarDocumento, descargarDocumento, documentosQueVencen,
  // Comprobar sin escribir (los asistentes de IA, 14/12/2026).
  comprobarSituacion, comprobarAusencia, comprobarEdicionAusencia, comprobarBorradoAusencia, comprobarCorreccionVacaciones,
  comprobarBaja, comprobarCancelarBaja, comprobarTelefono, situacionesDe, historialDeSituaciones,
};
