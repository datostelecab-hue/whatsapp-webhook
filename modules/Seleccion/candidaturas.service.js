// ============================================================
// CANDIDATURAS — lo que el embudo hace con la persona
// ============================================================
// El embudo es de Selección y la persona es de Conductores. Hasta el 01/10/2026
// las dos cosas vivían en `candidaturas.repo.js`, que para escribir la ficha
// entraba en el repositorio de Conductores por la puerta de atrás (el puente
// `services/repo/conductores`). Un repositorio no coordina módulos, así que lo
// que coordina vive aquí y entra por las puertas: `Conductores/conductores.service`
// para la persona y `Documentos/documentos.service` para sus papeles.
//
// LA REGLA DEL MÓDULO no cambia: en la candidatura solo vive el PROCESO. Cuando
// llega un dato de la persona, se guarda donde le toca —no se copia—. Por eso
// `guardar()` reparte: lo que es un campo de `conductor` va por
// `conductores.actualizar`, y solo lo que es del embudo se escribe en la
// candidatura.
//
// LA SEDE (db/320, 02/12/2026). Barcelona tiene la misma Selección y la misma
// ETT. Lo que entra por una sede lleva su `sede` ('madrid' por omisión): la ficha
// nueva se crea de esa sede, la tanda de la agencia también, y al dar de alta a
// alguien de Barcelona se le abre el contrato de allí (sede_contrato) por la
// puerta de su Plantilla (`Barcelona/plantilla.service`), sin aviso al
// planificador de Madrid ni plaza reservada, que son de Madrid.
//
// El SQL no se ha movido: está en el repositorio, en funciones pequeñas con el
// mismo texto que tenía. Lo demás que se exporta aquí —listar, descartar, las
// tablas de la ETT, el tramo final— es del repositorio tal cual, y se reexporta
// para que Selección y la ETT tengan una sola puerta.

const repo = require('./candidaturas.repo');
const conductores = require('../Conductores/conductores.service');   // la puerta de Conductores
const docs = require('../Documentos/documentos.service');
const alta = require('../../services/repo/alta');
const jornada = require('../Conductores/jornada');

const MADRID = 'madrid';
const NOMBRE_SEDE = { madrid: 'Madrid', barcelona: 'Barcelona' };
const nombreSede = s => NOMBRE_SEDE[s] || String(s || '');
// La Plantilla de Barcelona, por su puerta (se pide al usarla: Barcelona no
// necesita Selección para arrancar, y así no hay ciclos).
const plantillaDe = () => require('../Barcelona/plantilla.service');

/** Los catálogos que la pantalla necesita para pintar sus desplegables. */
async function catalogos(sede = MADRID) {
  const { estados, etapas, canales, turnos, zonas, jornadas, motivos } = await repo.catalogosBase(sede);
  // Los campos que la pantalla puede editar, con su etiqueta y su tipo. Salen de
  // aqui y no de una lista escrita en la vista: son los mismos que valida
  // `guardar`, asi que no pueden discrepar.
  const campos = [];
  // Con el tope de cada columna (`max`), que el formulario no deja pasar.
  const largos = require('../../services/repo/largos');
  const [maxPersona, deProceso] = await Promise.all([largos.de('conductor'), largos.de('candidatura')]);
  const conTope = (k, def) => (def && maxPersona.has(k) && !def.opciones && !def.tipo ? { ...def, max: maxPersona.get(k) } : def);
  const PERSONA = ['nombre', 'apellidos', 'dni_nie', 'fecha_nacimiento', 'sexo',
    'estado_civil', 'nacionalidad', 'email', 'tel_emergencia', 'centro_codigo',
    'via_tipo', 'via_nombre', 'via_numero', 'escalera', 'piso', 'puerta',
    'codigo_postal', 'localidad', 'provincia', 'observaciones'];
  for (const k of PERSONA) {
    const def = conTope(k, conductores.CAMPOS[k]);
    if (def) campos.push({ id: k, grupo: def.grupo || 'Persona', ...def });
    // LAS FECHAS DEL CARNE, justo detras del estado civil: es el hueco que deja
    // la lista del sexo a su lado, y ahi las pidio Camilo el 24/09/2026. La
    // ficha de alta las exige y no habia donde escribirlas: se veia el aviso
    // "falta Fecha de expedicion del carne" sin forma de arreglarlo.
    //
    // No son columnas de la persona: son las fechas del DOCUMENTO del permiso
    // (tabla documento, tipo 'permiso'). Por eso no estan en CAMPOS y las
    // guarda el servicio, por la puerta de Documentos.
    if (k === 'estado_civil') {
      campos.push({ id: 'carnet_expedicion', grupo: def ? def.grupo : 'Identidad',
                    etiqueta: 'Fecha de expedición del carné', tipo: 'fecha' });
      campos.push({ id: 'carnet_caducidad', grupo: def ? def.grupo : 'Identidad',
                    etiqueta: 'Fecha de caducidad del carné', tipo: 'fecha' });
    }
  }
  // Los que se escriben de una pieza y la base guarda despiezados. No estan en
  // CAMPOS porque no son columnas: son la forma en que los teclea una persona.
  campos.push({ id: 'naf', grupo: 'Seguridad Social', etiqueta: 'Nº Seguridad Social',
                ayuda: 'Los doce dígitos, con separadores o sin ellos' });
  campos.push({ id: 'iban', grupo: 'Seguridad Social', etiqueta: 'IBAN / nº de cuenta',
                ayuda: 'Se guarda cifrado. Si se deja vacío, no se toca el que hubiera' });
  campos.push({ id: 'coordenadas', grupo: 'Dirección', etiqueta: 'Coordenadas',
                ayuda: 'lat, lng — se obtienen del botón de geocodificar' });
  for (const [id, def] of Object.entries(repo.CAMPOS)) {
    campos.push({ id, grupo: 'Proceso', ...def,
      ...(deProceso.has(id) && !def.tipo ? { max: deProceso.get(id) } : {}) });
  }

  return {
    estados, etapas, canales,
    turnos,
    jornadas, zonas, motivos, campos,
    // El recorrido de Selección, en orden. La pantalla pinta los pasos con esto
    // en vez de llevar su propia lista, que es como se desincronizan.
    funnel: estados.filter(e => e.en_funnel).map(e => e.codigo),
  };
}

/** Una candidatura por su id, con la persona resuelta. */
async function ficha(id) {
  const c = await repo.filaFicha(id);
  if (!c) return null;
  // Los documentos son de la persona, no del proceso: se leen de su módulo.
  return { ...c, documentos: await docs.listar('conductor', c.conductor_id) };
}

/**
 * Qué hay detrás de un teléfono, en una sede: la situación de alta (la de
 * Madrid la da `repo/alta`; la de Barcelona, su Plantilla, con la misma forma)
 * y la candidatura viva de su ficha, si la tiene.
 */
async function porTelefono(telefono, sede = MADRID) {
  let r;
  if (sede === MADRID) r = await repo.porTelefono(telefono);
  else {
    const situacion = await plantillaDe().situacionPorTelefono(telefono);
    r = { situacion, candidatura: situacion.ficha ? await repo.vivaDeFicha(situacion.ficha.id) : null };
  }
  // LA CANDIDATURA DE LA OTRA SEDE NO VIAJA (revisión, 02/12/2026): no es de
  // aquí, y la pantalla, al verla, intentaba abrirla y acababa en un 404 en vez
  // de decir «es de la plantilla de …».
  if (r.situacion && r.situacion.caso === 'otra_sede') r = { ...r, candidatura: null };
  return r;
}

/** «Es de la plantilla de Barcelona: no se le abre un proceso de Madrid» (y al revés). */
function deOtraSede(situacion, sede) {
  if (situacion.caso !== 'otra_sede') return null;
  const suya = (situacion.ficha && situacion.ficha.sede) || (sede === MADRID ? 'barcelona' : MADRID);
  return `Ese teléfono es de ${situacion.ficha ? situacion.ficha.quien : 'otra persona'}, de la plantilla de ${nombreSede(suya)}: ` +
         `no se le abre un proceso de ${nombreSede(sede)}`;
}

/**
 * Rellena de una ficha SOLO lo que está vacío.
 *
 * Antes, cuando la persona ya existía, todo lo que traía la fila —DNI, correo,
 * dirección, fecha de nacimiento— se perdía sin decir nada: aparecía en la lista
 * con las casillas en blanco y sin explicar por qué.
 *
 * Se rellena, no se pisa. Lo que trae la agencia es información nueva donde no
 * teníamos nada; no es autoridad para reemplazar lo que alguien ya escribió a
 * mano, que casi siempre estará mejor comprobado.
 */
async function rellenarHuecos(conductorId, datos, quien) {
  const actual = await repo.personaCruda(conductorId);
  if (!actual) return {};

  const huecos = huecosDe(actual, datos);
  if (Object.keys(huecos).length) await conductores.actualizar(conductorId, huecos, quien);
  return huecos;
}

/**
 * Qué campos de `datos` irían a la ficha `actual` (los que tiene vacíos). Pura:
 * la usan `rellenarHuecos`, que los escribe, y `huecosQueRellena`, que solo lo
 * dice (los asistentes de IA, antes de abrir un proceso sobre una ficha que ya
 * existe). Una sola regla para los dos.
 */
function huecosDe(actual, datos) {
  const huecos = {};
  for (const [k, v] of Object.entries({ ...datos, ...despiezar(datos) })) {
    if (!conductores.CAMPOS[k] || v === '' || v === null || v === undefined) continue;
    const tiene = actual[k];
    if (tiene === null || tiene === undefined || String(tiene).trim() === '') huecos[k] = v;
  }
  return huecos;
}

/**
 * Abre una candidatura: crea a la persona si no la conocíamos y le arranca el
 * proceso en Preselección.
 *
 * Si ya tenemos ficha suya NO se crea otra — se le abre el proceso sobre la que
 * hay. Es el caso de quien ya trabajó aquí y vuelve a presentarse, y en la hoja
 * acababa siendo una segunda ficha con el mismo DNI.
 */
async function abrir(telefono, datos = {}, quien = {}, sede = MADRID) {
  await repo.exigeDb320(sede);
  const { situacion, candidatura } = await porTelefono(telefono, sede);
  // Una ficha de la otra sede (db/319): no se le abre un proceso aquí.
  const otra = deOtraSede(situacion, sede);
  if (otra) throw new Error(otra);

  // Ya hay un proceso vivo con ese número. No se abre otro, pero SÍ se aprovecha
  // lo que venga: la agencia manda una fila más completa a la semana siguiente, y
  // repegar la tabla tiene que servir para algo más que decir "ya estaba".
  if (candidatura) {
    await rellenarHuecos(candidatura.conductor_id, datos, quien);
    return { id: candidatura.id, conductorId: candidatura.conductor_id, yaExistia: true };
  }

  let conductorId = situacion.ficha ? situacion.ficha.id : null;
  if (!conductorId) {
    const entero = String(datos.nombre || situacion.nombreSugerido || '').trim();
    if (!entero) throw new Error('Falta el nombre para abrir la candidatura');
    // Si vienen los apellidos aparte, se respetan. Si no y el nombre lleva coma
    // —"Bedoya Corrales, Andres Camilo", que es como lo escriben la gestoria y
    // la ETT—, se parte. Sin coma va entero al nombre: partir "Andres Camilo
    // Bedoya Corrales" por el primer espacio acierta a veces y falla siempre que
    // hay un nombre compuesto.
    const partes = String(datos.apellidos || '').trim()
      ? { nombre: entero, apellidos: String(datos.apellidos).trim() }
      : alta.partirNombre(entero);
    // La ficha nueva, de la sede por la que entra (db/320).
    const r = await conductores.crearPersona({ ...datos, ...partes, telefono }, { ...quien, sede });
    conductorId = r.id;
  } else {
    await rellenarHuecos(conductorId, datos, quien);
  }

  const id = await repo.insertarPreseleccion(conductorId, datos);
  return { id, conductorId, yaExistia: false, situacion };
}

/**
 * La candidatura de quien YA ESTA CONTRATADO, abierta al final del proceso.
 *
 * El alta rapida de la ETT crea la ficha y abre el contrato sin pasar por
 * seleccion: dos campos y a trabajar. Pero la pantalla de la ETT y el Excel que
 * se le manda a la agencia leen CANDIDATURAS, asi que quien entra por esa puerta
 * no existe para la agencia — y es justo a quien hay que facturarle.
 *
 * Por eso aqui no se abre un proceso: se abre YA TERMINADO. Mismo estado en el
 * que lo deja `pasarARRHH` (`listo_rrhh`, que es "contratado, papeles en RRHH")
 * y con la fecha de alta escrita, que es lo que hace que el Excel diga
 * «Contratado» en vez de «Pendiente» (ver `mapearParaETT`).
 *
 * Si ya tenia una candidatura viva no se abre otra: se le completa lo que le
 * falte. Dos candidaturas de la misma persona son dos filas en el Excel de la
 * agencia, y la agencia cobra por fila.
 */
async function abrirContratada(conductorId, datos = {}, quien = {}) {
  const id = Number(conductorId);
  if (!Number.isInteger(id) || id <= 0) throw new Error('Falta el conductor');

  const viva = await repo.vivaDe(id);

  if (viva) {
    // LA QUE YA EXISTE SE ADELANTA HASTA EL FINAL (ver `adelantarAListo` en el
    // repositorio: solo hacia adelante, y nunca pisa una salida).
    const adelantada = await repo.adelantarAListo(Number(viva.id), datos.alta);
    if (!adelantada && datos.alta && !viva.inicio_previsto) {
      // No se ha movido de estado (ya estaba al final, o es una salida), pero la
      // fecha de alta si le falta y sin ella el Excel la cuenta como "sin decidir".
      await guardar(Number(viva.id), { inicio_previsto: datos.alta }, quien);
    }
    // Lo que se decidio al darle de alta (jornada y turno, 14/10/2026) manda
    // sobre lo que dijera durante el proceso: es lo que se le contrato.
    const decidido = {};
    if (datos.jornadaHoras) {
      const jor = jornada.parseJornada(datos.jornadaHoras);
      decidido.jornada_horas = jor.horas;
      decidido.jornada_dias = jor.dias;
    }
    if (datos.turnoId) decidido.turno_id = datos.turnoId;
    if (Object.keys(decidido).length) await guardar(Number(viva.id), decidido, quien);
    return { id: Number(viva.id), conductorId: id, yaExistia: true, adelantada };
  }

  // `soloSiExiste`: al dar de alta desde la ficha no se inventa un candidato.
  // Quien no traia proceso —una alta de plantilla propia, un traspaso— no tiene
  // por que aparecer en la bolsa de la agencia.
  if (datos.soloSiExiste) return { id: null, conductorId: id, yaExistia: false, creada: false };

  const jor = jornada.parseJornada(datos.jornadaHoras);
  const nueva = await repo.insertarContratada(id, {
    ...datos, jornadaHoras: jor.horas, jornadaDias: jor.dias,
  });
  return { id: Number(nueva), conductorId: id, yaExistia: false };
}

/**
 * Convierte lo que se escribe de una pieza en lo que la base guarda separado.
 *
 * Tres casos, y los tres por la misma razon: la gestoria pide la direccion
 * despiezada y el NAF en tres trozos, pero nadie los teclea asi. Y las
 * coordenadas se pegan como "lat, lng" porque es como las da un mapa.
 *
 * Lo que no venga, no se toca: devolver un objeto solo con lo que ha llegado
 * evita borrar la mitad de una direccion al guardar la otra mitad.
 */
function despiezar(datos) {
  const fuera = {};

  // "28/1234567/89", "28 1234567 89" o los doce digitos seguidos.
  const naf = datos.naf || datos.num_seg_social;
  if (naf !== undefined) {
    const n = String(naf || '').replace(/[^0-9]/g, '');
    if (n.length >= 8) {
      fuera.naf_provincia = n.slice(0, 2);
      fuera.naf_numero = n.slice(2, -2);
      fuera.naf_control = n.slice(-2);
    }
  }

  // "40.23578, -3.76983". Fuera de España se descarta: una coma mal puesta manda
  // a alguien al Atlantico, y esto lo usa el planificador para las recogidas.
  if (datos.coordenadas !== undefined) {
    const m = String(datos.coordenadas || '').match(/^\s*(-?\d+[.,]?\d*)\s*,\s*(-?\d+[.,]?\d*)\s*$/);
    if (m) {
      const lat = Number(m[1].replace(',', '.')), lng = Number(m[2].replace(',', '.'));
      if (isFinite(lat) && isFinite(lng) && lat >= 27 && lat <= 44 && lng >= -19 && lng <= 5) {
        fuera.lat = lat; fuera.lng = lng;
      }
    } else if (!String(datos.coordenadas || '').trim()) {
      fuera.lat = null; fuera.lng = null;
    }
  }

  // Una direccion pegada entera, cuando no vienen las partes por separado. Va
  // al nombre de la via: partirla a ojo inventaria portales y pisos.
  if (datos.direccion !== undefined && datos.via_nombre === undefined) {
    fuera.via_nombre = String(datos.direccion || '').slice(0, 120) || null;
  }

  return fuera;
}

// LA CANDIDATURA Y EL CONTRATO NO PUEDEN DECIR COSAS DISTINTAS (13/10/2026).
//
// Aaron Borja entró por InfoJobs con contrato propio, pero se le dio de alta con
// el «Alta rápida» de /ett, que abre SIEMPRE contrato de ETT. Dos días después
// alguien le cambió aquí el canal y el tipo de contrato... y el contrato de la
// ficha siguió diciendo ETT GiGroup, que es lo que lee el planificador. Corregir
// la candidatura no corregía nada.
//
// Ahora, si una edición CAMBIA el tipo de contrato que se deduce de la
// candidatura (ETT o propia) y la persona ya tiene un contrato abierto del otro,
// no se guarda en silencio: se pregunta. Si fue un error al darle de alta, se
// corrige también el contrato, el mismo y con la misma alta
// (`corregirContrato`). Si lo que pasa es que ahora pasa a plantilla propia, eso
// es otro contrato y va por «Pasar a propia» en Plantilla. Solo se ofrece con
// contratos de hasta 30 días: uno más viejo no es un error de alta.
//
// Solo cuando la edición cambia el tipo: quien pasó de la ETT a propia sigue
// con su candidatura de la ETT, y tocarle otra cosa no puede pedirle que
// «corrija» su contrato.
const DIAS_PARA_CORREGIR = 30;
const viaDe = k => ((k.canal === 'bolsa_ett' || /ETT/i.test(k.tipo_contrato || '')) ? 'ett' : 'propia');
const NOMBRE_CONTRATO = c => (c.tipo === 'ett' ? `ETT${c.ettNombre ? ' · ' + c.ettNombre : ''}` : 'plantilla propia');

async function contratoCoherente(id, conductorId, deProceso, corregir, quien, sede = MADRID) {
  if (deProceso.tipo_contrato === undefined && deProceso.canal === undefined) return;
  const antes = (await repo.pactado(id)) || {};
  const despues = {
    canal: deProceso.canal !== undefined ? deProceso.canal : antes.canal,
    tipo_contrato: deProceso.tipo_contrato !== undefined ? deProceso.tipo_contrato : antes.tipo_contrato,
  };
  const nueva = viaDe(despues);
  if (viaDe(antes) === nueva) return;                     // la edición no cambia el tipo
  // El contrato abierto de SU sede: en Barcelona, el de su Plantilla (db/320).
  const enOtra = sede && sede !== MADRID;
  const contrato = enOtra ? await plantillaDe().contratoAbiertoDe(conductorId) : await conductores.contratoAbierto(conductorId);
  if (!contrato || contrato.tipo === nueva) return;       // sin contrato, o ya dice eso

  const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid' }).format(new Date());
  const dias = Math.round((Date.parse(hoy) - Date.parse(contrato.alta)) / 86400000);
  const puedeCorregir = dias <= DIAS_PARA_CORREGIR;
  if (corregir && puedeCorregir) {
    if (enOtra) await plantillaDe().corregirContrato(contrato.id, { tipo: nueva }, quien);
    else await conductores.corregirTipoContrato(conductorId, { tipo: nueva }, quien);
    return;
  }
  const e = new Error(puedeCorregir
    ? `Su contrato en la ficha es de ${NOMBRE_CONTRATO(contrato)} desde el ${contrato.alta.split('-').reverse().join('/')}. ` +
      'Cambiar aquí el tipo de contrato no cambia su contrato.'
    : `Su contrato en la ficha es de ${NOMBRE_CONTRATO(contrato)} desde hace ${dias} días: eso ya no es un error de alta. ` +
      (enOtra
        ? 'Si ahora cambia de contrato, dale de baja en ese y ábrele el nuevo desde su ficha de la Plantilla de Barcelona.'
        : 'Si ahora pasa a plantilla propia, hazlo con «Pasar a propia» en su ficha de Plantilla.'));
  e.conflicto = { tipo: 'contrato', contrato: NOMBRE_CONTRATO(contrato), alta: contrato.alta, nuevo: nueva, puedeCorregir };
  throw e;
}

/**
 * Guarda lo que venga, mandando cada dato a su tabla.
 *
 * Este reparto es el módulo entero en una función: los campos de la persona
 * a `conductor`, los del proceso a `candidatura`. Sin él volveríamos a tener
 * dos copias del nombre y del DNI, que es de lo que veníamos huyendo.
 */
async function guardar(id, datos = {}, quien = {}) {
  const c = await repo.conductorDe(id);
  if (!c) throw new Error('No existe esa candidatura');

  // Lo que una persona teclea de una pieza y la base guarda despiezado. Se
  // normaliza AQUI y no en la pantalla: si lo hiciera la pantalla, cada
  // formulario que quisiera guardar una direccion tendria que repetirlo.
  const d = { ...datos, ...despiezar(datos) };

  // LA ZONA DE BARCELONA (db/320). La pantalla es la misma y la manda como
  // `base_zona_id`; en una candidatura de otra sede es una de sede_zona y va a
  // su columna. Se borra la otra para que no viaje: la base no la dejaría.
  if (c.sede && c.sede !== MADRID && d.base_zona_id !== undefined) {
    d.sede_zona_id = d.base_zona_id;
    delete d.base_zona_id;
  }

  const dePersona = {}, deProceso = {};
  for (const [k, v] of Object.entries(d)) {
    if (conductores.CAMPOS[k]) dePersona[k] = v;
    else if (repo.CAMPOS[k]) deProceso[k] = v;
    else if (k === 'jornada_dias') deProceso[k] = v;   // la escribe Contratar con las horas (db/229)
    else if (k === 'sede_zona_id') deProceso[k] = v;   // la zona de Barcelona (db/320)
  }

  // Antes de escribir nada: que la candidatura no diga otro contrato que la ficha.
  await contratoCoherente(id, c.conductor_id, deProceso, datos.corregirContrato === true, quien, c.sede);

  if (Object.keys(dePersona).length) await conductores.actualizar(c.conductor_id, dePersona, quien);

  if (Object.keys(deProceso).length) await repo.guardarProceso(id, deProceso);

  // El teléfono no es un campo de la ficha: tiene su propia tabla y su propia
  // vigencia, así que va por su función.
  if (datos.telefono) await conductores.guardarTelefono(c.conductor_id, datos.telefono, quien);

  // El IBAN va CIFRADO. En la hoja viajaba en claro, a la vista de cualquiera
  // con acceso al documento; aquí se guarda cifrado y no se devuelve nunca en
  // los listados. Si no hay clave configurada se avisa y no se guarda, en vez
  // de escribirlo en claro «de momento».
  // La regla es la de Conductores (`guardarIban`), la misma que usa Plantilla.
  if (datos.iban !== undefined) await conductores.guardarIban(c.conductor_id, datos.iban, quien);

  return { id: Number(id), conductorId: c.conductor_id };
}

/**
 * Selección termina: la persona pasa a RRHH con su contrato abierto.
 *
 * Aquí se ve lo que gana el modelo nuevo. En la hoja esto era "convertir un
 * ticket de 60 columnas en una ficha"; aquí la ficha ya existe desde
 * Preselección y lo único que falta es abrirle el periodo de empleo.
 */
async function pasarARRHH(id, contrato = {}, quien = {}) {
  const c = await repo.paraContratar(id);
  if (!c) throw new Error('No existe esa candidatura');
  if (c.empleo_vigente) throw new Error(`${c.quien} ya tiene un contrato abierto`);

  // LO QUE SE DECIDE AL CONTRATAR SE GUARDA ANTES DE ABRIR NADA.
  //
  // Contratar es el momento en que se deciden fecha, jornada, turno y zona, asi
  // que se decide y se escribe aqui mismo. Antes habia que pasar por otro boton
  // a rellenarlo y luego volver a este, y lo que pasaba de verdad es que la
  // gente contrataba sin turno: la persona llegaba al planificador sin poder
  // colocarse, con el dato en la cabeza de quien la entrevisto.
  //
  // Se escribe en la candidatura y no solo en el contrato porque es SU decision:
  // queda dicha aunque el alta falle mas adelante.
  const decidido = {};
  if (contrato.alta) decidido.inicio_previsto = contrato.alta;
  if (contrato.jornadaHoras) {
    const jor = jornada.parseJornada(contrato.jornadaHoras);
    decidido.jornada_horas = jor.horas;
    decidido.jornada_dias = jor.dias;
  }
  if (contrato.turnoId) decidido.turno_id = contrato.turnoId;
  if (contrato.zonaId) decidido.base_zona_id = contrato.zonaId;
  if (Object.keys(decidido).length) await guardar(id, decidido, quien);

  // Lo pactado durante la seleccion vale como contrato, salvo que al pasar a
  // RRHH se diga otra cosa. Asi no hay que reescribir lo que ya se acordo.
  const k = (await repo.pactado(id)) || {};
  contrato = {
    alta: contrato.alta || (k.inicio_previsto ? String(k.inicio_previsto).slice(0, 10) : null),
    jornadaHoras: contrato.jornadaHoras
      || (k.jornada_horas ? jornada.valorJornada(k.jornada_horas, k.jornada_dias) : null),
    tipo: contrato.tipo || (/ETT/i.test(k.tipo_contrato || '') ? 'ett' : 'propia'),
    ettNombre: contrato.ettNombre,
    finPrueba: contrato.finPrueba,
  };
  if (!contrato.alta) throw new Error('Falta la fecha de inicio del contrato');

  const faltan = await repo.faltantes(Number(id), contrato.tipo);
  if (faltan.length) throw new Error('Antes de pasar a RRHH faltan datos: ' + faltan.join(', '));

  // DE OTRA SEDE (db/320): su contrato es el de allí.
  if (c.sede && c.sede !== MADRID) return altaEnOtraSede(id, c, contrato, quien);

  await conductores.darDeAlta(c.conductor_id, {
    tipo: contrato.tipo === 'ett' ? 'ett' : 'propia',
    ettNombre: contrato.ettNombre,
    alta: contrato.alta,
    jornadaHoras: contrato.jornadaHoras,
    finPrueba: contrato.finPrueba,
  }, quien);

  // EL TURNO TIENE QUE VIAJAR CON LA PERSONA.
  //
  // Se decide en Selección —viene hasta en la tabla de la agencia— pero vivía
  // solo en la candidatura. El planificador no la mira: mira el historial de
  // turnos del conductor, y sin turno nadie es planificable
  // (`listoParaPlanificar = idBolt && turno`).
  //
  // Así que la persona llegaba al planificador sin turno y no se podía colocar,
  // con el dato escrito dos pantallas atrás.
  //
  // Desde la fecha de alta, no desde hoy: su turno empieza cuando empieza él.
  if (k.turno_id) {
    try {
      await conductores.cambiarTurno(c.conductor_id, { turnoId: k.turno_id, desde: contrato.alta }, quien);
    } catch (e) {
      console.error(`⚠️  [CANDIDATURA] turno no aplicado a ${c.quien}: ${e.message}`);
    }
  }

  // QUEDA DADO DE ALTA, NO «ESPERANDO A RRHH» (18/09/2026).
  //
  // El recorrido tenía dos paradas más —«Listo para RRHH» y «Pendiente de alta
  // en Ballenoil»— y ninguna de las dos hacía nada que no estuviera ya hecho
  // aquí: el contrato está abierto, el turno puesto y la cuenta de BOLT
  // enlazada. Lo que le falta a esta persona no es papeleo nuestro, es un coche
  // en el cuadrante, y de eso avisa la incorporación que nace abajo.
  //
  // Las 32 fichas que estaban en «Listo para RRHH» el día del cambio se quedan
  // donde están: su bandeja sigue funcionando hasta que se vacíe sola.
  await repo.marcarDadoDeAlta(id);

  // ENLACE AUTOMÁTICO A BOLT por teléfono — mismo criterio que
  // `conductores.realizarAlta`: si existe una cuenta de BOLT con ese número y no
  // es de nadie, se enlaza SOLA, INCLUIDAS las desactivadas (se enlazan igual y
  // se avisa de que hay que reactivarlas). Antes esto quedaba como sugerencia de
  // 1 clic; ahora es automático.
  let boltEnlazada = false, boltEstado = null, boltAvisos = [];
  try {
    const info = c.telefono ? await alta.porTelefono(c.telefono) : null;
    if (info && info.bolt) {
      boltEstado = info.bolt.estado;          // 'active' / 'deactivated' / …
      boltAvisos = info.avisos || [];
      // No es de nadie → se enlaza (aunque esté desactivada). Si ya es de otro, el
      // aviso de porTelefono lo dice y NO se pisa el enlace ajeno.
      if (!info.bolt.enlazadaCon) {
        await conductores.enlazarBolt(c.conductor_id, info.bolt.cuentaId, quien);
        boltEnlazada = true;
      }
    }
  } catch (e) {
    console.error(`⚠️  [CANDIDATURA] auto-enlace BOLT de ${c.quien}: ${e.message}`);
  }

  // Sin cuenta de BOLT no puede conducir. Se devuelve para decirlo ahora y no
  // el día que tiene que salir.
  const sb = await repo.situacionBolt(c.conductor_id);

  // EL PLANIFICADOR SE ENTERA de que entra alguien: la alerta de «hay alguien
  // nuevo y no tiene coche», que se va sola en cuanto se le da una plaza. Y si
  // tenía una PLAZA RESERVADA (db/277, 23/11/2026: las vacantes se fueron), se
  // le planifica en ella desde su alta.
  let incorporacion = null, avisoVacante = null;
  try {
    incorporacion = await require('./incorporaciones.repo').crear({
      conductorId: c.conductor_id, origen: 'seleccion', desde: contrato.alta, usuarioId: quien.usuarioId,
    });
    if (incorporacion) console.log(`🔔 [CANDIDATURA] Incorporación ${incorporacion.id} · ${c.quien}, desde ${contrato.alta}`);
  } catch (e) {
    avisoVacante = `El alta salió bien, pero no se pudo avisar al planificador: ${e.message}`;
    console.error(`⚠️  [CANDIDATURA] ${avisoVacante}`);
  }
  const reserva = await require('../Planificacion/reservas.service').alDarDeAlta({ conductorId: c.conductor_id, usuarioId: quien.usuarioId });

  return {
    id: Number(id), conductorId: c.conductor_id, quien: c.quien,
    // Entra con el bloqueo de motor encendido: que RRHH le dé la inducción (26/10/2026).
    induccion: conductores.AVISO_INDUCCION,
    bolt: sb || null,
    // Dónde y cuándo cae en el planificador. Es lo que Selección tiene que poder
    // contestar sin llamar a Tráfico.
    incorporacion: incorporacion ? { id: incorporacion.id, desde: contrato.alta } : null,
    // Si tenía plaza reservada: desde qué día queda planificado en ella.
    reserva: reserva ? { planificadaDesde: reserva } : null,
    avisoVacante,
    // Resultado del auto-enlace: si se enganchó, en qué estado está la cuenta, y los
    // avisos (p.ej. "está desactivada, reactívala en BOLT").
    boltEnlazada, boltEstado, boltAvisos,
    boltReactivar: boltEstado != null && boltEstado !== 'active',
    faltaBolt: !sb || sb.situacion_bolt === 'no_esta_en_bolt',
  };
}

/**
 * EL ALTA DE UNA CANDIDATURA DE BARCELONA (db/320, 02/12/2026).
 *
 * Lo mismo que en Madrid —contrato abierto, candidatura en `alta`, cuenta de
 * BOLT enlazada si la hay con su teléfono—, pero el contrato es el de su sede
 * (`sede_contrato`, con origen 'seleccion') y lo abre la Plantilla de
 * Barcelona, que es quien sabe de sus contratos y sus cuentas. No hay aviso al
 * planificador ni plaza reservada: son de Madrid. El turno y la zona quedan en
 * la candidatura, que es donde los mira Selección; el planificador de Barcelona
 * va por la cuenta de BOLT.
 */
async function altaEnOtraSede(id, c, contrato, quien) {
  const jor = jornada.parseJornada(contrato.jornadaHoras);
  const r = await plantillaDe().contratarCandidato(c.conductor_id, {
    tipo: contrato.tipo === 'ett' ? 'ett' : 'propia',
    ettNombre: contrato.ettNombre,
    alta: contrato.alta,
    jornadaHoras: jor.horas,
  }, quien);
  await repo.marcarDadoDeAlta(id);
  return {
    id: Number(id), conductorId: c.conductor_id, quien: c.quien, sede: c.sede,
    contratoId: r.contratoId,
    bolt: r.cuenta ? { situacion_bolt: 'en_bolt', telefono_bolt: r.cuenta.telefono || null } : null,
    incorporacion: null, reserva: null, avisoVacante: null,
    boltEnlazada: !!r.boltEnlazada, boltEstado: r.cuenta ? r.cuenta.estado : null, boltAvisos: r.avisos || [],
    boltReactivar: !!(r.cuenta && r.cuenta.estado !== 'active'),
    faltaBolt: !r.cuenta,
  };
}

/**
 * ALTA EN BARCELONA POR OTRA PUERTA (revisión, 02/12/2026): la Plantilla de
 * Barcelona le abre un contrato a alguien que tenía una candidatura viva (vuelve
 * después de una baja y se presentó otra vez). Su candidatura queda en `alta`,
 * como si se le hubiera dado de alta desde Selección: si no, seguiría «en
 * proceso» para siempre. Quien no tenía ninguna se queda como está.
 */
async function contratadaEnOtraSede(conductorId, { alta } = {}, quien = {}) {
  const viva = await repo.vivaDe(Number(conductorId));
  if (!viva) return null;
  if (alta && !viva.inicio_previsto) await guardar(Number(viva.id), { inicio_previsto: alta }, quien);
  await repo.marcarDadoDeAlta(Number(viva.id));
  return Number(viva.id);
}

// ── La matriz que manda la ETT ──────────────────────────────────────────────
// Cómo se lee la tabla pegada (columnas, teléfono como clave) está en
// `parsearMatriz`, en el repositorio: es leer texto, no coordinar a nadie.

const horasDe = v => { const m = String(v == null ? '' : v).match(/(\d{1,2})/); return m ? Number(m[1]) : null; };

// Lo que la agencia da de cada persona. Se arma una vez y se usa en los dos
// caminos: al crear la candidatura y al rellenar huecos de una que ya existe.
const dePersona = f => ({
  dni_nie: f.dni || undefined,
  email: f.correo || undefined,
  via_nombre: f.direccion || undefined,
  codigo_postal: f.cp || f.cpDeDireccion || undefined,
  fecha_nacimiento: f.nacimiento || undefined,
});

/** Cómo se reconocen el turno y la zona que escribe la agencia. */
async function lectores(sede = MADRID) {
  const { turnos, zonas } = await catalogos(sede);
  const sinTildes = s => String(s == null ? '' : s).normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
  return {
    turnoDe: v => (turnos.find(x => sinTildes(x.etiqueta) === sinTildes(v)
      || sinTildes(x.codigo) === sinTildes(v)) || {}).id || null,
    zonaDe: v => (zonas.find(x => sinTildes(x.nombre) === sinTildes(v)) || {}).id || null,
  };
}

/**
 * QUÉ PASARÍA CON UNA FILA, SIN TOCAR NADA (15/12/2026). Es la decisión de
 * `procesarFila` separada de lo que hace: así los asistentes de IA pueden decir
 * ANTES de importar una tabla o de un «Alta a mano» quién es nuevo, quién vuelve,
 * quién ya estaba y quién ya trabaja aquí, con la MISMA regla que luego se
 * aplica. Solo lee.
 *
 * → { que, porque?, otraSede?, situacion, candidatura, porElDni, conocida }
 *     que: 'ya_trabaja' (otraSede: la sede de su plantilla, si es de la otra)
 *        | 'ya_estaba'  (porque: 'proceso' = tiene uno vivo; 'entrevista' = esa cita ya se importó)
 *        | 'vuelve'     (le conocemos, sin proceso abierto)
 *        | 'creada'     (no le conocemos)
 */
async function decidirFila(f, sede = MADRID) {
  const { situacion, candidatura } = await porTelefono(f.telefono, sede);
  // ¿Conocemos a esta persona? Por el DNI, aunque venga con otro número.
  const porElDni = situacion.ficha ? null : await repo.personaPorDni(f.dni);
  const conocida = situacion.ficha || porElDni;
  const base = { situacion, candidatura, porElDni, conocida };

  // ── Es de la plantilla de la otra sede (db/319) ──
  // No se le abre un proceso aquí: se avisa como «ya trabaja», con el porqué.
  const suya = situacion.caso === 'otra_sede'
    ? ((situacion.ficha && situacion.ficha.sede) || (sede === MADRID ? 'barcelona' : MADRID))
    : porElDni && (porElDni.sede || MADRID) !== sede ? (porElDni.sede || MADRID) : null;
  if (conocida && suya) return { ...base, que: 'ya_trabaja', otraSede: suya };

  // ── Ya trabaja aquí ──
  if (conocida && (conocida.empleoVigente || conocida.empleo_vigente)) return { ...base, que: 'ya_trabaja', otraSede: null };

  // ── Ya tiene un proceso vivo ──
  if (candidatura) return { ...base, que: 'ya_estaba', porque: 'proceso' };

  // ── Esta misma cita ya se importó ── (el porqué, en `procesarFila`)
  if (situacion.ficha && await repo.yaImportada(situacion.ficha.id, f.entrevista)) {
    return { ...base, que: 'ya_estaba', porque: 'entrevista' };
  }

  // ── Le conocemos sin proceso abierto, o es nueva ──
  return { ...base, que: conocida ? 'vuelve' : 'creada' };
}

/**
 * UNA FILA de la tabla de la ETT (o un «Alta a mano», que es una fila escrita a
 * mano): ya trabaja aquí, ya tiene proceso, ya se importó esa cita, vuelve, o es
 * nueva. Lo decide `decidirFila`; aquí se hace. Lo que pasa lo apunta
 * `anota(f, que, nota)`.
 */
async function procesarFila(f, { solicitud, quien, turnoDe, zonaDe, anota, sede = MADRID }) {
  const decision = await decidirFila(f, sede);
  const { situacion, candidatura, porElDni, conocida } = decision;

  // ── Es de la plantilla de la otra sede (db/319) ──
  if (decision.que === 'ya_trabaja' && decision.otraSede) {
    anota(f, 'ya_trabaja', `${conocida.quien} es de la plantilla de ${nombreSede(decision.otraSede)}: no se le abre un proceso de ${nombreSede(sede)}`);
    return;
  }

  // ── Ya trabaja aquí ──
  // Es el aviso que importa. La agencia lo manda como candidato nuevo y
  // resulta que es alguien de la plantilla. No se abre nada.
  if (decision.que === 'ya_trabaja') {
    anota(f, 'ya_trabaja',
      `${conocida.quien} ya tiene contrato abierto con nosotros` +
      (porElDni ? ` (le hemos reconocido por el DNI; su número aquí es ${porElDni.telefono || 'otro'})` : ''));
    return;
  }

  // ── Ya tiene un proceso vivo ──
  // No se abre otro, pero se aprovecha la fila: la agencia manda una versión
  // más completa a la semana siguiente, y repegar la tabla tiene que servir
  // para algo más que decir "ya estaba".
  if (decision.que === 'ya_estaba' && decision.porque === 'proceso') {
    // Aunque ya estuviera, se le ata a esta solicitud si no tenía ninguna:
    // así una tabla reenviada no deja filas huérfanas.
    await repo.atarASolicitud(candidatura.id, solicitud);
    const puestos = await rellenarHuecos(candidatura.conductor_id, dePersona(f), quien);
    const n = Object.keys(puestos).length;
    anota(f, 'ya_estaba', n ? `Ya estaba en el proceso. Se han rellenado ${n} dato(s) que faltaban.`
                            : 'Ya estaba en el proceso, sin nada nuevo que añadir.');
    return;
  }

  // ── Esta misma cita ya se importó ──
  // `porTelefono` solo devuelve la candidatura VIVA, así que sin esto pasaba
  // lo siguiente: se pega la tabla, se descarta a alguien, se vuelve a pegar
  // —que es lo normal— y reaparecía con una candidatura nueva, dejando dos.
  //
  // Se compara por la CITA: si vuelve a presentarse dentro de unos meses la
  // fecha será otra, y entonces sí son dos procesos distintos y las dos son
  // historia legítima. Sin cita no se puede distinguir, y ante la duda no se
  // duplica. (`decidirFila` ya lo miró con `yaImportada`.)
  if (decision.que === 'ya_estaba') {
    const puestos = await rellenarHuecos(situacion.ficha.id, dePersona(f), quien);
    const n = Object.keys(puestos).length;
    anota(f, 'ya_estaba', 'Esta entrevista ya se importó' +
      (n ? `. Se han rellenado ${n} dato(s) que faltaban.` : '.'));
    return;
  }

  // ── Le conocemos, pero no está en ningún proceso ──
  // Ya pasó por aquí antes. Se le abre uno nuevo sobre SU ficha, no otra.
  const vuelve = decision.que === 'vuelve';

  const r = await abrir(porElDni ? porElDni.telefono || f.telefono : f.telefono, {
    nombre: f.nombre,
    ...(f.apellidos ? { apellidos: f.apellidos } : {}),
    canal: 'bolsa_ett',
    ...dePersona(f),
  }, quien, sede);

  // El resto va en una segunda pasada: `abrir` crea a la persona y arranca
  // el proceso, y esto es lo que la agencia añade encima.
  await repo.completarDeMatriz(r.id, solicitud, {
    // Con cita puesta ya no esta en preseleccion: hay entrevista acordada.
    estado: f.noSePresento ? 'no_presentado' : (f.entrevista ? 'coord_entrevista' : 'preseleccion'),
    entrevista: f.entrevista, jornadaEtt: f.jornada_ett, turnoEtt: f.turno_ett,
    jornadaHoras: horasDe(f.jornada), turnoId: turnoDe(f.turno),
    // La zona, en la columna de su sede (db/320): base_zona en Madrid, sede_zona en las demás.
    ...(sede === MADRID ? { zonaId: zonaDe(f.zona) } : { zonaId: null, sedeZonaId: zonaDe(f.zona) }),
    inicioPrevisto: f.alta && /^\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{4}$/.test(f.alta)
      ? f.alta.split(/[\/\-.]/).reverse().join('-') : null,
  });

  anota(f, vuelve ? 'vuelve' : 'creada',
    vuelve ? `Ya teníamos ficha de ${conocida.quien}: no se ha creado otra, se le abre un proceso nuevo` +
             (porElDni ? ' (reconocido por el DNI, viene con otro número)' : '')
           : null);
}

/**
 * Crea las candidaturas de una matriz pegada, y DICE qué ha pasado con cada una.
 *
 * Contar "creados y ya estaban" no basta. Lo que de verdad interesa de una tabla
 * de la agencia es a quién de esa lista YA CONOCEMOS, y por qué: gente que ya
 * pasó por aquí, o —lo importante— gente que ya está trabajando con nosotros.
 * Eso solo se puede saber teniendo una base con el DNI y el teléfono de todos, y
 * si se sabe hay que decirlo.
 *
 * Se busca por TELÉFONO y por DNI. Por los dos, porque la agencia manda a veces
 * a alguien con un número nuevo: sin mirar el DNI, esa fila reventaba con un
 * error de clave duplicada en vez de decir de quién se trata.
 *
 * Idempotente: repegar la tabla no duplica a nadie, y de paso rellena los huecos
 * de quien ya estaba.
 */
async function importarMatriz(texto, quien = {}, { solicitudId, referencia, recibida, sede = MADRID } = {}) {
  const filas = repo.parsearMatriz(texto);
  if (!filas.length) {
    throw new Error('No he reconocido ninguna fila. Copia la tabla del correo con sus columnas, ' +
                    'incluyendo la del teléfono.');
  }
  const { turnoDe, zonaDe } = await lectores(sede);

  // LA SOLICITUD. Una tabla pegada es una solicitud, y esa es la unidad con la
  // que se le responde a la agencia. Si se pasa un `solicitudId` se añade a una
  // que ya existe —la agencia reenvía la misma tabla ampliada—; si no, se abre
  // una nueva.
  let solicitud = Number(solicitudId) || null;
  // Una tanda de la otra sede no se amplía desde aquí (db/320).
  if (solicitud && (await repo.sedeDeSolicitud(solicitud)) !== sede) throw new Error('No existe esa tanda');
  if (!solicitud) solicitud = await repo.abrirSolicitud(recibida, referencia, quien.usuarioId, sede);

  const detalle = [];
  const anota = (f, que, nota) => detalle.push({
    nombre: [f.nombre, f.apellidos].filter(Boolean).join(' ') || '(sin nombre)', telefono: f.telefono, dni: f.dni || null, que, nota: nota || null,
  });

  for (const f of filas) {
    try {
      await procesarFila(f, { solicitud, quien, turnoDe, zonaDe, anota, sede });
    } catch (e) {
      anota(f, 'error', String(e.message).split('\n')[0]);
    }
  }

  const cuantos = q => detalle.filter(d => d.que === q).length;
  return {
    solicitudId: solicitud,
    leidas: filas.length,
    creados: cuantos('creada'),
    vuelven: cuantos('vuelve'),
    yaEstaban: cuantos('ya_estaba'),
    yaTrabajan: cuantos('ya_trabaja'),
    errores: cuantos('error'),
    detalle,
    // Se mantiene para quien lo leía antes: los avisos son las filas que no
    // acabaron en una candidatura nueva.
    avisos: detalle.filter(d => d.que === 'error').map(d => `${d.nombre}: ${d.nota}`),
  };
}

// ── «ALTA A MANO» DE LA ETT (23/11/2026) ───────────────────────────────────
// Camilo: «en la ETT quita el "Alta rápida", eso ya no se puede, toca que se
// deje solamente lo de "Pegar tabla del correo" y crear uno que diga "Alta a
// mano", en donde se tenga que inputar todo obligatoriamente». Es UNA fila de
// la tabla escrita a mano: los datos de la persona, todos obligatorios (la
// jornada, el turno y la entrevista, después, como con la tabla). Entra igual
// que una fila pegada: en la bolsa, en preselección, con su solicitud.

// ¿Es un DNI o NIE de verdad (con su letra de control)? Vive en services/dni.js (01/12/2026: lo usa también el SMS).
const { dniValido } = require('../../services/dni');

/**
 * Lo que el «Alta a mano» exige, comprobado SIN TOCAR NADA (15/12/2026: lo usan
 * `altaAMano` y los asistentes de IA, que lo comprueban antes de proponerlo).
 * Pura. → la fila, como la leería de la tabla del correo; lanza con el texto de
 * siempre si algo no vale.
 */
function comprobarAltaAMano(datos = {}) {
  datos = datos || {};
  const t = k => String(datos[k] == null ? '' : datos[k]).trim();
  const falta = [];
  const nombre = t('nombre'), apellidos = t('apellidos');
  if (!nombre) falta.push('el nombre');
  if (!apellidos) falta.push('los apellidos');
  if (!t('dni')) falta.push('el DNI o NIE');
  if (!t('telefono')) falta.push('el teléfono');
  if (!t('correo')) falta.push('el correo');
  if (!t('direccion')) falta.push('la dirección');
  if (!t('cp')) falta.push('el código postal');
  if (!t('nacimiento')) falta.push('la fecha de nacimiento');
  if (falta.length) throw new Error(`Falta ${falta.join(', ')}: en el alta a mano todo es obligatorio.`);

  const dni = dniValido(t('dni'));
  if (!dni) throw new Error('Ese DNI o NIE no es válido: revisa los números y la letra.');
  const telefono = t('telefono').replace(/\D/g, '').replace(/^(0034|34)(?=\d{9}$)/, '');
  if (!/^[6789]\d{8}$/.test(telefono)) throw new Error('El teléfono va con sus 9 cifras (por ejemplo 612345678).');
  const correo = t('correo').toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo)) throw new Error('Ese correo no parece válido.');
  const cp = t('cp').replace(/\D/g, '');
  if (!/^\d{5}$/.test(cp)) throw new Error('El código postal son 5 cifras.');
  const nacimiento = t('nacimiento');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(nacimiento)) throw new Error('La fecha de nacimiento va en dd/mm/aaaa.');
  const anio = Number(nacimiento.slice(0, 4)), esteAnio = new Date().getFullYear();
  if (esteAnio - anio < 18 || esteAnio - anio > 80) throw new Error('Esa fecha de nacimiento no puede ser: revisa el año.');

  return { nombre, apellidos, dni, telefono, correo, direccion: t('direccion'), cp, nacimiento,
    entrevista: null, jornada_ett: null, turno_ett: null, jornada: null, turno: null, zona: null, alta: null, noSePresento: false };
}

async function altaAMano(datos = {}, quien = {}, sede = MADRID) {
  const f = comprobarAltaAMano(datos);
  const { nombre, apellidos } = f;
  const { turnoDe, zonaDe } = await lectores(sede);
  const solicitud = await repo.abrirSolicitud(null, 'Alta a mano', quien.usuarioId, sede);
  let resultado = null;
  await procesarFila(f, { solicitud, quien, turnoDe, zonaDe, sede, anota: (x, que, nota) => { resultado = { que, nota: nota || null }; } });
  return { solicitudId: solicitud, ...(resultado || { que: 'creada', nota: null }), nombre: `${nombre} ${apellidos}` };
}

/**
 * RRHH tramita: la ficha queda DE ALTA.
 *
 * NO da de alta a nadie en el sentido del contrato: eso ya lo hizo
 * `pasarARRHH`. Aquí solo se apuntan las fechas que decide RRHH y se cierra el
 * recorrido.
 *
 * Hasta el 24/09/2026 pasaba antes por «Pendiente de alta en Ballenoil», a
 * esperar que Administración le pusiera el PIN de la tarjeta de combustible.
 * Ballenoil ya no se usa —ahora es Petroprix, que no necesita nada de los
 * conductores—, así que esa parada sobraba. `asignado_at` lo ponía aquel paso;
 * ahora se pone aquí.
 */
async function tramitarAlta(id, { fechaAlta, fechaHabilitado } = {}, quien = {}) {
  const c = await repo.paraTramitar(id);
  if (!c) throw new Error('No existe esa candidatura');
  if (c.estado !== 'listo_rrhh') throw new Error('Esta ficha no está esperando a RRHH');
  if (!c.excel_alta) {
    throw new Error('Esta ficha aún no ha ido en ningún Excel de altas. ' +
      'Inclúyela primero en un Excel y luego tramítala.');
  }
  if (!await repo.tramitar(id, fechaAlta, fechaHabilitado)) {
    throw new Error('Alguien la tramitó mientras tanto: vuelve a cargar');
  }
  return ficha(id);
}

/**
 * LOS DÍAS DE LIBRANZA DE LA FICHA DE ALTA (25/11/2026). Camilo: «algunos a los
 * cuales no les apuntamos el día de libranza salen vacíos, así ya tengan días de
 * libranza por el planificador». Los mismos que la columna «Libra» de
 * Plantilla: los de su plaza del planificador y, sin plaza, los apuntados a
 * mano. Se miran el día que empieza (si aún no ha entrado), para que salgan
 * también los de quien entra la semana que viene; si ese día no hay nada, se
 * queda lo apuntado que ya traía la ficha.
 */
async function conLibranza(datos) {
  if (!datos || !datos.conductorId) return datos;
  const [d, m, a] = String(datos.fecha_inicio || '').split('/');
  const hoy = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const inicio = a ? `${a}-${m}-${d}` : null;
  const momento = inicio && inicio > hoy ? inicio : hoy;
  const dias = await conductores.libranzasDe(datos.conductorId, { momento });
  return dias.length ? { ...datos, libranza: repo.diasDeLibranza(dias) } : datos;
}

// ── PARA LOS ASISTENTES DE IA (14/12/2026) ─────────────────────────────────
// La IA PREPARA cada cambio sin tocar nada y solo lo hace cuando la persona lo
// confirma (modules/IA, db/328). Para prepararlo bien tiene que poder mirar lo
// mismo que miran `abrir` y `eliminar` antes de escribir. Aquí, solo lecturas.

const isoLocal = v => (v instanceof Date
  ? `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`
  : String(v == null ? '' : v).trim());

/**
 * Lo que haría `abrir` con los datos de una persona que YA tiene ficha: qué
 * campos rellenaría (los que tiene vacíos) y cuáles NO, porque la ficha ya dice
 * otra cosa (no se pisan). Solo los NOMBRES de los campos: ningún valor sale de
 * aquí. Y si ya tiene una cuenta bancaria guardada. Null si no existe la ficha.
 */
async function huecosQueRellena(conductorId, datos = {}) {
  const actual = await repo.personaCruda(Number(conductorId));
  if (!actual) return null;
  const huecos = huecosDe(actual, datos || {});
  const todo = { ...(datos || {}), ...despiezar(datos || {}) };
  const distintos = Object.entries(todo)
    .filter(([k, v]) => conductores.CAMPOS[k] && !(k in huecos) && v !== '' && v != null
      && isoLocal(actual[k]).toLowerCase() !== String(v).trim().toLowerCase())
    .map(([k]) => k);
  return { huecos: Object.keys(huecos), distintos, tieneIban: !!actual.iban_cifrado };
}

/**
 * Lo que `guardar` diría del CONTRATO antes de escribir nada: si la edición
 * cambia el tipo de contrato que se deduce de la candidatura (canal o tipo de
 * contrato) y la ficha tiene abierto uno del otro tipo. Es `contratoCoherente`
 * con `corregir` en false, que nunca escribe: así lo que se avisa es lo que
 * `guardar` pararía. → null si no choca, o { mensaje, contrato, alta, nuevo, puedeCorregir }.
 */
async function contratoQueChoca(id, datos = {}) {
  const c = await repo.conductorDe(id);
  if (!c) throw new Error('No existe esa candidatura');
  const d = datos || {};
  const deProceso = {};
  if (d.canal !== undefined) deProceso.canal = d.canal;
  if (d.tipo_contrato !== undefined) deProceso.tipo_contrato = d.tipo_contrato;
  try {
    await contratoCoherente(Number(id), c.conductor_id, deProceso, false, {}, c.sede);
    return null;
  } catch (e) {
    if (!e.conflicto) throw e;
    return { mensaje: e.message, ...e.conflicto };
  }
}

/**
 * De estas claves, las que son de la ficha de la persona y este rol NO puede
 * escribir (Tráfico, solo lo operativo: la regla de Conductores, `camposDe`).
 * `crearPersona` se las saltaría en silencio y `actualizar` lanzaría: quien
 * prepara un cambio lo dice antes. Pura.
 */
function camposQueNoPuede(rol, claves = []) {
  const puede = new Set(conductores.camposDe(rol));
  return (claves || []).filter(k => conductores.CAMPOS[k] && !puede.has(k));
}

module.exports = {
  // Lo que coordina con Conductores y Documentos: vive aquí.
  catalogos, ficha, abrir, abrirContratada, guardar, pasarARRHH, importarMatriz, altaAMano, tramitarAlta, dniValido,
  // Los asistentes de IA: lo que se mira antes de abrir o borrar, sin escribir.
  huecosQueRellena, contratoQueChoca, camposQueNoPuede, decidirFila, comprobarAltaAMano,
  sedeDeSolicitud: (...a) => repo.sedeDeSolicitud(...a),
  personaPorDni: (...a) => repo.personaPorDni(...a),
  vivaDeFicha: (...a) => repo.vivaDeFicha(...a),
  paraEliminar: (...a) => repo.paraEliminar(...a),
  exigeSede: (...a) => repo.exigeDb320(...a),
  porTelefono, contratadaEnOtraSede,
  sedeDe: (...a) => repo.sedeDe(...a),
  sedeDeDocumento: (...a) => repo.sedeDeDocumento(...a),
  // Lo demás es del repositorio tal cual.
  CAMPOS: repo.CAMPOS,
  listar: (...a) => repo.listar(...a),
  cambiarEstado: (...a) => repo.cambiarEstado(...a),
  descartar: (...a) => repo.descartar(...a),
  eliminar: (...a) => repo.eliminar(...a),
  faltantes: (...a) => repo.faltantes(...a),
  paraFicha: async (...a) => conLibranza(await repo.paraFicha(...a)),
  paraFichaDeConductor: async (...a) => conLibranza(await repo.paraFichaDeConductor(...a)),
  parsearMatriz: (...a) => repo.parsearMatriz(...a),
  paraETT: (...a) => repo.paraETT(...a),
  paraETTElegidos: (...a) => repo.paraETTElegidos(...a),
  solicitudesETT: (...a) => repo.solicitudesETT(...a),
  registrarEnvio: (...a) => repo.registrarEnvio(...a),
  // El tramo final: RRHH y Administración.
  tramoFinal: (...a) => repo.tramoFinal(...a),
  paraAltasExcel: (...a) => repo.paraAltasExcel(...a),
  marcarExcelAlta: (...a) => repo.marcarExcelAlta(...a),
};
