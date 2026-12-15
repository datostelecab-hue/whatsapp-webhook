// ============================================================
// LA IA · SELECCIÓN — lo que la IA PREPARA y la persona CONFIRMA (etapa 2, db/328)
// ============================================================
// Camilo, 14/12/2026: «que permita todas esas cosas si el usuario tiene los
// permisos, pero siempre preguntando antes de hacerlo». Y el caso que pidió
// para Selección: alguien de la oficina ha contratado a una persona, tiene sus
// datos y sus papeles (el DNI, el carné… bajados de un chat) y le pide a la IA
// que le haga la ficha en Madrid o en Barcelona subiendo los documentos. Eso
// se hace de punta a punta con estas herramientas, cada paso confirmado:
//
//   crear_candidato            → la ficha de la persona y su candidatura, con sus datos
//   subir_documentos_candidato → sus papeles, subidos antes con pedir_enlace_subida
//   generar_ficha_alta         → la ficha de alta en PDF, con los papeles dentro
//   dar_de_alta_candidato      → el contrato, el turno, su cuenta de BOLT y el aviso al planificador
//
// Y lo demás que hace la oficina con un candidato: completar o corregir sus
// datos, moverle de etapa (entrevista, reconocimiento…), descartarle con su
// motivo y borrar una candidatura que no debería existir; en la ETT, el «Alta a
// mano» y pegar la tabla del correo de la agencia. Para saber qué códigos
// valen (estados, motivos, canales, turnos, zonas, jornadas, papeles, campos),
// `opciones_seleccion`, que solo lee.
//
// CÓMO VA CADA UNA (el contrato, en ETAPA2 y en apoyo.js):
//   · `preparar(args, quien)` corre en SOLO LECTURA y lo comprueba TODO lo que
//     comprobarían el controlador y el servicio de la pantalla antes de
//     escribir —la sede de la candidatura (el controlador la mira con
//     router.param), lo que falta, el contrato, el DNI y el teléfono de otro, el
//     rol de Tráfico, el fichero subido…— y devuelve la frase que confirma la
//     persona. Con lecturas del módulo (seleccion.service, «PARA LOS ASISTENTES
//     DE IA»), nunca escribiendo para ver qué pasa: `abrir` rellena huecos aunque
//     el proceso ya exista, así que para mirar se usa `porTelefono`.
//   · `ejecutar(datos, quien)` corre cuando la persona ha dicho que sí, y llama a
//     la MISMA función de servicio que la pantalla, con el mismo `quien`
//     ({ usuarioId, rol }): el libro de auditoría lo firma con la persona.
//
// LO QUE ES DE LA SEDE. Madrid y Barcelona son la misma Selección sobre las
// mismas tablas (db/320) y la misma llave ('/seleccion'; la ETT, '/ett'). La
// sede de una candidatura es la de su ficha: lo de la otra sede «no existe»,
// como en su pantalla. En Barcelona el certificado de delitos sexuales es
// OPCIONAL (exigencia.repo): no falta ni para la ficha ni para dar de alta. Y
// dar de alta allí es de RR. HH.: Tráfico no puede (Barcelona/plantilla.service).
//
// LO QUE SALE DE AQUÍ. El resumen es para la persona: el nombre y el número de
// la candidatura o la ficha, nunca el DNI, el teléfono, el correo, la cuenta ni
// la dirección (de esos, solo QUÉ campo se pone). Los avisos que nombran a
// OTRA persona (la cuenta de BOLT enlazada a otro) se dicen sin su nombre.
'use strict';

const seleccion = require('../../Seleccion/seleccion.service');
const ett = require('../../Seleccion/ett.service');
const documentos = require('../../Documentos/documentos.service');
const { fallo, hoyMadrid, normalizar } = require('./apoyo');

// Pedidos al usarlos: la Plantilla de Barcelona (como hace Selección, sin ciclos
// al arrancar) y los ficheros que sube la IA (modules/IA/ficheros.service).
const plantillaBcn = () => require('../../Barcelona/plantilla.service');
const ficheros = () => require('../ficheros.service');

const SEDES = ['madrid', 'barcelona'];
const NOMBRE_SEDE = { madrid: 'Madrid', barcelona: 'Barcelona' };
const sedeTxt = s => NOMBRE_SEDE[s] || String(s || '');
const AL_CONFIRMAR = 'Prepara el cambio: no se hace hasta que la persona lo confirma.';
const MAX_RESUMEN = 300;
const MAX_FILAS_TABLA = 150;       // la tabla del correo de la ETT: las de verdad son de 10 a 40
const MAX_FILAS_DETALLE = 60;      // las que se enseñan una a una antes de importar
// Estados de quien ya está contratado: descartarle no le quita el contrato.
const CONTRATADO = ['listo_rrhh', 'pendiente_pin', 'alta', 'asignado'];
// Los papeles que la ficha de alta no sabe meter dentro (services/fichaAlta: solo PDF, JPEG y PNG).
const NO_SE_INCRUSTAN = ['image/webp', 'image/heic', 'image/heif'];

// ── Ayudas ──────────────────────────────────────────────────────────────────

/** AAAA-MM-DD → dd/mm/aaaa (para la persona). */
const dmy = iso => (iso ? String(iso).slice(0, 10).split('-').reverse().join('/') : '');
const p2 = n => String(n).padStart(2, '0');
/** Un DATE de PostgreSQL (Date a medianoche local) a AAAA-MM-DD, sin toISOString (Trampas conocidas). */
function diaDe(v) {
  if (!v) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : null;
}
/** Un instante a «AAAA-MM-DD» en Madrid (el servidor va en UTC). */
const diaEnMadrid = v => (v ? hoyMadrid(v instanceof Date ? v : new Date(v)) : null);

const soloCifras = v => String(v == null ? '' : v).replace(/\D/g, '');
/** Como lo guarda la pantalla al abrir: los nueve últimos dígitos (seleccion.js, tel9). */
const tel9 = v => soloCifras(v).slice(-9);

/** «a, b y c» (y «… y N más» si son muchos). */
function enFrase(lista, max = 5) {
  const l = (lista || []).filter(Boolean);
  if (!l.length) return '';
  if (l.length > max) return `${l.slice(0, max).join(', ')} y ${l.length - max} más`;
  return l.length === 1 ? l[0] : `${l.slice(0, -1).join(', ')} y ${l[l.length - 1]}`;
}
/** El resumen cabe siempre (propuestas.service lo exige de 300 como mucho). */
const corto = (s, n = MAX_RESUMEN) => (s.length <= n ? s : `${s.slice(0, n - 1)}…`);

/** El quien que esperan los servicios de Selección: el mismo que arma su controlador. */
const firma = q => ({ usuarioId: q.usuarioId, rol: q.rol || '' });

/**
 * Los errores de negocio de los servicios (los que la pantalla enseña tal cual:
 * «No existe esa candidatura», «Ese DNI ya es de…») le llegan a la IA legibles.
 * Los de dentro —de PostgreSQL o de la red (llevan `code`), y los fallos de
 * programa— no: pueden llevar SQL o datos, y el núcleo los esconde.
 */
function comoFallo(e) {
  if (!e || e.paraLaIA) return e;
  if (e.code || e instanceof TypeError || e instanceof ReferenceError || e instanceof RangeError || e instanceof SyntaxError) return e;
  return fallo(String(e.message || 'No se pudo hacer').split('\n')[0].slice(0, 600));
}
const legible = async promesa => { try { return await promesa; } catch (e) { throw comoFallo(e); } };

/** Un texto que se nombra en un aviso sin el número de teléfono de nadie. */
const sinTelefonos = s => String(s || '').replace(/\+?\d[\d\s]{7,}\d/g, '(otro número)');

// ── La candidatura y la sede ────────────────────────────────────────────────

const idTexto = (v, campo = 'candidatura_id') => {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d{1,12}$/.test(s)) throw fallo(`«${campo}» son solo cifras (el número que dan estado_candidato o embudo_seleccion)`);
  return s;
};

/**
 * La candidatura, de la sede que diga su ficha. Lo de la otra sede «no existe»
 * si se pidió una sede (como el router.param de seleccion.controller).
 * → { id, sede, f } con `f` la ficha entera del servicio (solo para comprobar:
 * de aquí no sale nada que no esté en una lista blanca).
 */
async function laCandidatura(valor, sedePedida) {
  const id = idTexto(valor);
  const sede = await seleccion.sedeDe(id);
  if (!sede) throw fallo(`No hay ninguna candidatura con el id ${id}`);
  if (sedePedida && sede !== sedePedida) {
    throw fallo(`La candidatura ${id} es de ${sedeTxt(sede)}, no de ${sedeTxt(sedePedida)}: pídela sin sede o con sede «${sede}»`);
  }
  const f = await legible(seleccion.ficha(id));
  return { id, sede, f };
}

/** La vía por la que se le contrata: la misma regla que candidaturas.repo `faltantes`. */
const viaDe = f => ((f.canal === 'bolsa_ett' || /ETT/i.test(f.tipo_contrato || '')) ? 'ett' : 'propia');

/** Las jornadas de «Contratar»: las del catálogo, con 40 en sus dos modalidades (seleccion.js). */
const jornadasDe = cat => (cat.jornadas || []).flatMap(x => (Number(x.horas) === 40 ? ['40x5', '40x4'] : [String(Number(x.horas))]));

const etiquetaEstado = (cat, codigo) => ((cat.estados || []).find(e => e.codigo === codigo) || {}).etiqueta || codigo;

// ── LOS DATOS DE UN CANDIDATO (crear y guardar) ─────────────────────────────
// Los mismos campos que el formulario «Datos» de Selección (candidaturas.service
// `catalogos().campos`), con los nombres de la pantalla, más tres que la IA dice
// por su nombre y no por su número: la jornada («40x5»), el turno («dia») y la
// zona (por su nombre). Fuera, a propósito: el apto médico (dato de salud), las
// coordenadas (salen de geocodificar, que es un servicio de fuera) y el centro
// de cotización (su lista no viaja en el catálogo de Selección).

const texto = (max, description) => ({ type: 'string', minLength: 1, maxLength: max, description });
const DE_LA_PERSONA = {
  nombre: texto(80, 'Nombre de pila.'),
  apellidos: texto(120, 'Apellidos.'),
  dni_nie: { type: 'string', minLength: 5, maxLength: 20, description: 'DNI o NIE con su letra (12345678Z, X1234567L). Se comprueba la letra. Un pasaporte se guarda tal cual.' },
  fecha_nacimiento: { type: 'string', format: 'date', description: 'AAAA-MM-DD.' },
  sexo: { type: 'string', enum: ['Hombre', 'Mujer', 'Otro'] },
  estado_civil: texto(30, 'Soltero/a, Casado/a, Divorciado/a, Viudo/a… (lo imprime la ficha de alta).'),
  nacionalidad: texto(60, 'Nacionalidad.'),
  email: texto(120, 'Correo de la persona.'),
  tel_emergencia: texto(30, 'Teléfono de emergencia.'),
  via_tipo: texto(20, 'Tipo de vía: Calle, Avenida, Plaza…'),
  via_nombre: texto(120, 'Nombre de la vía.'),
  via_numero: texto(10, 'Número del portal.'),
  escalera: texto(10, 'Escalera.'),
  piso: texto(10, 'Piso.'),
  puerta: texto(10, 'Puerta.'),
  codigo_postal: { type: 'string', pattern: '^[0-9]{5}$', description: 'Código postal: 5 cifras.' },
  localidad: texto(80, 'Localidad (municipio).'),
  provincia: texto(60, 'Provincia.'),
  observaciones: texto(2000, 'Observaciones de la ficha (las ve quien abre su ficha).'),
  naf: { type: 'string', pattern: '^[0-9 ./-]{12,20}$', description: 'Nº de afiliación a la Seguridad Social: los 12 dígitos, con separadores o sin ellos.' },
  iban: { type: 'string', pattern: '^[A-Za-z]{2}[0-9A-Za-z ]{13,40}$', description: 'IBAN completo (ES y 22 cifras en España). Se guarda cifrado y se comprueba su dígito de control.' },
};
const DEL_PROCESO = {
  canal: { type: 'string', pattern: '^[a-z0-9_]{2,24}$', description: 'Código del canal de origen (infojobs, referido, bolsa_ett…: opciones_seleccion).' },
  inicio_previsto: { type: 'string', format: 'date', description: 'Fecha de inicio prevista, AAAA-MM-DD.' },
  jornada: { type: 'string', pattern: '^[0-9]{1,2}(x[0-9])?$', description: 'Jornada del contrato: 40x5, 40x4 o 32 (las de opciones_seleccion).' },
  turno: { type: 'string', pattern: '^[a-z_]{2,20}$', description: 'Código del turno: dia o noche.' },
  zona: texto(80, 'La zona, por su nombre (las de la sede: opciones_seleccion).'),
  tipo_contrato: texto(40, 'Tipo de contrato pactado (p. ej. «ETT» o «Propia»).'),
  num_hijos: { type: 'integer', minimum: 0, maximum: 20, description: 'Nº de hijos (lo imprime la ficha de alta).' },
  tipo_carnet: texto(20, 'Tipo de carné (B…).'),
  experiencia: { type: 'boolean', description: 'Si tiene experiencia de conductor.' },
  prueba_conduccion: { type: 'boolean', description: 'Si pasó la prueba de conducción.' },
  responsable: texto(80, 'Quién lleva el proceso.'),
  notas: texto(2000, 'Notas del proceso (de la entrevista…).'),
};
const SOLO_AL_GUARDAR = {
  telefono: { type: 'string', pattern: '^\\+?[0-9 ]{9,16}$', description: 'Su teléfono nuevo (pasa a ser el principal).' },
  carnet_expedicion: { type: 'string', format: 'date', description: 'Fecha de expedición del carné, AAAA-MM-DD (va con el carné subido).' },
  carnet_caducidad: { type: 'string', format: 'date', description: 'Fecha de caducidad del carné, AAAA-MM-DD (va con el carné subido).' },
};

const ETIQUETAS_PROPIAS = {
  jornada: 'Jornada', turno: 'Turno', zona: 'Zona', telefono: 'Teléfono', naf: 'Nº Seguridad Social',
  iban: 'IBAN / nº de cuenta', inicio_previsto: 'Fecha de inicio', canal: 'Canal de origen',
};
// De lo que no es personal se dice también el valor; de lo personal, solo el campo.
const CON_VALOR = new Set(['canal', 'inicio_previsto', 'jornada', 'turno', 'zona', 'tipo_contrato', 'num_hijos',
  'tipo_carnet', 'experiencia', 'prueba_conduccion']);
// Lo que va a la candidatura al abrirla (insertarPreseleccion), y no en una segunda pasada.
const AL_ABRIR = new Set(['canal', 'responsable']);

/** ISO 13616: el IBAN con su dígito de control (mod 97). */
function ibanValido(s) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  if (s.startsWith('ES') && s.length !== 24) return false;
  let resto = 0;
  for (const ch of s.slice(4) + s.slice(0, 4)) {
    const n = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of n) resto = (resto * 10 + Number(d)) % 97;
  }
  return resto === 1;
}
const PARECE_DNI = /^(\d{8}|[XYZ]\d{7})[A-Z]$/;
const ES_CORREO = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Los datos que dice la IA, comprobados y en la forma que esperan `abrir` y
 * `guardar` (los mismos nombres que manda el formulario de la pantalla). Lanza
 * un fallo legible con lo primero que no vale. → { cambios, campos, avisos }
 *   · cambios: para el servicio (jornada → jornada_horas y jornada_dias,
 *     turno → turno_id, zona → base_zona_id, el NAF en cifras, el IBAN limpio)
 *   · campos: [{ clave, etiqueta, valor? }] lo que se pone, para el resumen
 */
async function comprobarDatos(datos, { cat, rol, modo }) {
  const campos = cat.campos || [];
  const defDe = id => campos.find(c => c.id === id) || {};
  const etiqueta = k => ETIQUETAS_PROPIAS[k] || defDe(k).etiqueta || k;
  const cambios = {}, lista = [], avisos = [];
  const pon = (k, v, valor) => { cambios[k] = v; lista.push({ clave: k, etiqueta: etiqueta(k), ...(valor !== undefined ? { valor } : {}) }); };
  const hoy = hoyMadrid();

  for (const [k, crudo] of Object.entries(datos || {})) {
    let v = typeof crudo === 'string' ? crudo.trim() : crudo;
    if (typeof v === 'string' && !v) throw fallo(`«${k}» viene vacío: si no se sabe, no lo mandes.`);
    // Que quepa en su columna (lo que el formulario no deja pasar: largos).
    const max = defDe(k).max;
    if (typeof v === 'string' && max && [...v].length > max) throw fallo(`«${etiqueta(k)}» no cabe: como mucho ${max} caracteres.`);

    switch (k) {
      case 'dni_nie': {
        const limpio = v.toUpperCase().replace(/[\s.\-]/g, '');
        const bueno = seleccion.dniValido(limpio);
        if (!bueno && PARECE_DNI.test(limpio)) throw fallo('Ese DNI o NIE no es válido: la letra no cuadra con los números. Revísalo en el documento.');
        if (!bueno) avisos.push('El documento no es un DNI ni un NIE (¿un pasaporte?): se guarda tal cual.');
        pon(k, bueno || limpio);
        break;
      }
      case 'email': {
        const c = v.toLowerCase();
        if (!ES_CORREO.test(c)) throw fallo('Ese correo no parece válido.');
        pon(k, c);
        break;
      }
      case 'fecha_nacimiento': {
        const edad = Number(hoy.slice(0, 4)) - Number(v.slice(0, 4));
        if (edad < 18 || edad > 80) throw fallo('Esa fecha de nacimiento no puede ser: revisa el año.');
        pon(k, v);
        break;
      }
      case 'naf': {
        const n = soloCifras(v);
        if (n.length !== 12) throw fallo('El nº de la Seguridad Social son 12 dígitos (2 de la provincia, 8 del número y 2 de control).');
        pon(k, n);
        break;
      }
      case 'iban': {
        const i = v.replace(/\s+/g, '').toUpperCase();
        if (!ibanValido(i)) throw fallo('Ese IBAN no es válido: no cuadra su dígito de control. Revísalo en el certificado del banco.');
        if (!seleccion.cifradoListo()) throw fallo('No se puede guardar el IBAN: falta la clave de cifrado en el servidor.');
        pon(k, i);
        break;
      }
      case 'telefono': {
        const t = soloCifras(v);
        if (t.length < 9) throw fallo('El teléfono necesita sus 9 cifras.');
        pon(k, v.replace(/[^0-9+]/g, ''));
        break;
      }
      case 'canal': {
        const c = (cat.canales || []).find(x => x.codigo === v);
        if (!c) throw fallo(`No hay ningún canal «${v}». Los que hay: ${(cat.canales || []).map(x => x.codigo).join(', ')}`);
        pon(k, v, c.etiqueta);
        break;
      }
      case 'inicio_previsto': {
        if (v < hoy) avisos.push(`La fecha de inicio (${dmy(v)}) ya ha pasado.`);
        pon(k, v, dmy(v));
        break;
      }
      case 'jornada': {
        const valen = jornadasDe(cat);
        if (!valen.includes(v)) throw fallo(`La jornada «${v}» no vale: ${valen.join(', ')}.`);
        const j = seleccion.leerJornada(v);
        cambios.jornada_horas = j.horas;
        cambios.jornada_dias = j.dias;
        lista.push({ clave: k, etiqueta: etiqueta(k), valor: v });
        break;
      }
      case 'turno': {
        const t = (cat.turnos || []).find(x => x.asignable && x.codigo === v);
        if (!t) throw fallo(`No hay ningún turno «${v}» que se pueda elegir. Los que hay: ${(cat.turnos || []).filter(x => x.asignable).map(x => x.codigo).join(', ')}`);
        cambios.turno_id = Number(t.id);
        lista.push({ clave: k, etiqueta: etiqueta(k), valor: t.etiqueta });
        break;
      }
      case 'zona': {
        const zonas = cat.zonas || [];
        const z = zonas.find(x => normalizar(x.nombre) === normalizar(v));
        if (!z) {
          throw fallo(zonas.length
            ? `No hay ninguna zona «${v}» en esta sede. Las que hay: ${zonas.slice(0, 40).map(x => x.nombre).join(', ')}`
            : 'Esta sede todavía no tiene zonas: no se puede poner ninguna.');
        }
        cambios.base_zona_id = Number(z.id);   // en Barcelona, `guardar` la lleva a su columna (sede_zona_id)
        lista.push({ clave: k, etiqueta: etiqueta(k), valor: z.nombre });
        break;
      }
      case 'carnet_expedicion': case 'carnet_caducidad':
        pon(k, v, dmy(v));
        break;
      case 'experiencia': case 'prueba_conduccion':
        pon(k, v, v ? 'sí' : 'no');
        break;
      default:
        pon(k, v, CON_VALOR.has(k) ? String(v) : undefined);
    }
  }
  if (cambios.carnet_expedicion && cambios.carnet_caducidad && cambios.carnet_caducidad < cambios.carnet_expedicion) {
    throw fallo('La caducidad del carné no puede ser anterior a su expedición.');
  }

  // Tráfico solo puede lo operativo de la ficha (Conductores `camposDe`): al
  // crear, `crearPersona` se saltaría el resto sin decir nada; al guardar,
  // `actualizar` lo rechazaría. Se dice ANTES. El nombre al crear sí entra.
  const deLaFicha = Object.keys(cambios).concat(cambios.naf ? ['naf_numero'] : [])
    .filter(k => !(modo === 'crear' && k === 'nombre'));
  const prohibidos = seleccion.camposQueNoPuede(rol, deLaFicha);
  if (prohibidos.length) {
    throw fallo(`Con tu rol no se pueden poner datos personales (${enFrase(prohibidos.map(k => etiqueta(k === 'naf_numero' ? 'naf' : k)))}): los pone RR. HH.`);
  }
  return { cambios, campos: lista, avisos };
}

/** Lo que se pone, en una frase: de lo personal solo el campo; de lo demás, también el valor. */
const frasesDe = campos => campos.map(c => (c.valor !== undefined ? `${c.etiqueta.toLowerCase()} ${c.valor}` : c.etiqueta));

const esquemaDatos = (extra = {}) => ({
  type: 'object',
  properties: { ...DE_LA_PERSONA, ...DEL_PROCESO, ...extra },
  additionalProperties: false,
  description: 'Los datos, con los nombres de opciones_seleccion («datos»). Solo los que se sepan: lo que no venga no se toca.',
});
const SEDE = { type: 'string', enum: SEDES, description: 'madrid o barcelona.' };
const CANDIDATURA = {
  type: ['string', 'integer'], pattern: '^[0-9]{1,12}$',
  description: 'El número de la candidatura (lo dan estado_candidato y embudo_seleccion).',
};

// ── crear_candidato ─────────────────────────────────────────────────────────

/** El texto del choque de DNI, como `comprobarChoques` de Conductores, sin otros datos. */
function choqueDeDni(otro, sede) {
  const deOtra = otro.sede && otro.sede !== sede;
  return `Ese DNI ya es de ${otro.quien} (ficha ${otro.id})` +
    (deOtra ? `, de la plantilla de ${sedeTxt(otro.sede)}.`
      : otro.empleo_vigente ? ', que está de alta ahora mismo.'
        : ', que ya estuvo aquí. Lo que toca es abrirle el proceso sobre SU ficha, no crear otra.') +
    ' Búscala con estado_candidato o buscar_persona: no se crea otra ficha con el mismo DNI.';
}

async function prepararCrear(a, quien) {
  const sede = a.sede;
  await legible(seleccion.comprobarSede(sede));
  const telefono = tel9(a.telefono);
  if (telefono.length !== 9) throw fallo('El teléfono necesita sus 9 cifras.');

  // Qué hay detrás de ese teléfono, sin abrir nada (`abrir` escribiría).
  const { situacion, candidatura } = await legible(seleccion.porTelefono(telefono, sede));
  if (situacion.caso === 'otra_sede') {
    const suya = (situacion.ficha && situacion.ficha.sede) || (sede === 'madrid' ? 'barcelona' : 'madrid');
    throw fallo(`Ese teléfono es de ${situacion.ficha ? situacion.ficha.quien : 'otra persona'}, de la plantilla de ${sedeTxt(suya)}: no se le abre un proceso de ${sedeTxt(sede)}.`);
  }
  if (candidatura) {
    throw fallo(`${candidatura.quien} ya tiene un proceso abierto en Selección de ${sedeTxt(sede)}: la candidatura ${candidatura.id} («${candidatura.estado_etiqueta}»). ` +
      `No se abre otro: para completar sus datos usa guardar_datos_candidato con candidatura_id ${candidatura.id}.`);
  }

  const cat = await legible(seleccion.catalogos(sede));
  const entrada = { nombre: a.nombre, ...(a.apellidos ? { apellidos: a.apellidos } : {}), ...(a.canal ? { canal: a.canal } : {}), ...(a.datos || {}) };
  const { cambios, campos, avisos } = await comprobarDatos(entrada, { cat, rol: quien.rol, modo: 'crear' });

  // Al abrir va lo de la ficha (CAMPOS de Conductores), el canal y el
  // responsable; lo demás (el NAF, el IBAN, el proceso), en una segunda pasada
  // con `guardar`, como el formulario «Datos» de la pantalla.
  const deLaFicha = k => !['naf', 'iban'].includes(k) && !(k in DEL_PROCESO) && !['jornada_horas', 'jornada_dias', 'turno_id', 'base_zona_id'].includes(k);
  const alAbrir = {}, despues = {};
  for (const [k, v] of Object.entries(cambios)) {
    if (deLaFicha(k) || AL_ABRIR.has(k)) alAbrir[k] = v; else despues[k] = v;
  }

  const ficha = situacion.ficha;
  const noSePisan = [];
  let quienEs = [cambios.nombre, cambios.apellidos].filter(Boolean).join(' ');
  let resumen;
  if (!ficha) {
    // Una persona NUEVA: su DNI no puede ser de otra (crearPersona lo pararía).
    if (cambios.dni_nie) {
      const otro = await legible(seleccion.personaPorDni(cambios.dni_nie));
      if (otro) throw fallo(choqueDeDni(otro, sede));
    }
    const puestos = campos.filter(c => !['nombre', 'apellidos', 'canal'].includes(c.clave));
    resumen = `Crear a ${quienEs} como candidato de Selección de ${sedeTxt(sede)} (preselección` +
      (cambios.canal ? `, canal ${campos.find(c => c.clave === 'canal').valor}` : '') + ')' +
      (puestos.length ? ` con ${puestos.length} dato(s): ${enFrase(frasesDe(puestos))}` : '') + '.';
  } else {
    // Ya la conocemos (vuelve): `abrir` solo RELLENA lo que su ficha tiene
    // vacío y no pisa nada (rellenarHuecos). El NAF y el IBAN, igual.
    quienEs = ficha.quien;
    const h = await legible(seleccion.huecosQueRellena(ficha.id, { ...alAbrir, ...(despues.naf ? { naf: despues.naf } : {}) }));
    const huecos = new Set(h ? h.huecos : []);
    const etq = k => (campos.find(c => c.clave === k) || { etiqueta: k }).etiqueta;
    for (const k of Object.keys(alAbrir)) {
      if (deLaFicha(k) && !huecos.has(k) && (h.distintos || []).includes(k)) noSePisan.push(etq(k));
    }
    if (despues.naf && !huecos.has('naf_numero')) {
      if ((h.distintos || []).some(k => k.startsWith('naf_'))) noSePisan.push(etq('naf'));
      delete despues.naf;
    }
    if (despues.iban && h.tieneIban) { noSePisan.push(etq('iban')); delete despues.iban; }
    if (cambios.dni_nie && huecos.has('dni_nie')) {
      const otro = await legible(seleccion.personaPorDni(cambios.dni_nie));
      if (otro && String(otro.id) !== String(ficha.id)) throw fallo(choqueDeDni(otro, sede));
    }
    const rellena = Object.keys(alAbrir).filter(k => deLaFicha(k) && huecos.has(k)).length +
      (despues.naf ? 1 : 0) + (despues.iban ? 1 : 0);
    if (situacion.caso === 'ya_trabaja') avisos.push('Está de alta ahora mismo: ¿seguro que hay que abrirle un proceso de Selección?');
    resumen = `Abrir un proceso de Selección de ${sedeTxt(sede)} a ${quienEs} (ficha ${ficha.id}, ya la teníamos` +
      (situacion.caso === 'ya_trabaja' ? ', y está de alta ahora mismo' : '') + `): rellena ${rellena} dato(s) que le faltaban` +
      (noSePisan.length ? ` y no pisa ${noSePisan.length} que ya tenía distintos (${enFrase(noSePisan, 3)})` : '') + '.';
    if (noSePisan.length) avisos.push(`No se pisa lo que su ficha ya dice (${enFrase(noSePisan, 8)}): si hay que cambiarlo, después, con guardar_datos_candidato.`);
  }

  // La cuenta de BOLT de ese teléfono, sin datos de nadie.
  const b = situacion.bolt;
  if (b && b.enlazadaCon && (!ficha || String(b.enlazadaCon) !== String(ficha.id))) {
    avisos.push('La cuenta de BOLT de ese teléfono ya está enlazada a otra persona: al darle de alta no se tocará.');
  } else if (b && !b.activa) avisos.push('Tiene cuenta de BOLT con ese teléfono, pero está desactivada: habrá que reactivarla antes de que empiece.');

  return {
    resumen: corto(resumen),
    detalle: {
      sede,
      que_hay_detras_del_telefono: situacion.titulo || situacion.caso,
      ficha_que_ya_existia: ficha ? String(ficha.id) : null,
      datos_que_se_ponen: frasesDe(campos),
      no_se_pisan: noSePisan,
      avisos,
      despues: 'Sube sus papeles con subir_documentos_candidato (antes, pedir_enlace_subida por cada fichero).',
    },
    datos: { sede, telefono, quien: quienEs, abrir: alAbrir, guardar: despues, etiquetas: Object.fromEntries(campos.map(c => [c.clave, c.etiqueta])) },
  };
}

async function ejecutarCrear(d, quien) {
  const q = firma(quien);
  const r = await legible(seleccion.abrir(d.telefono, d.abrir, q, d.sede));
  const candidaturaId = String(r.id), conductorId = String(r.conductorId);
  if (r.yaExistia) {
    // Alguien le abrió un proceso entre preparar y confirmar: `abrir` no abre
    // otro (solo rellena lo vacío) y no se le toca nada más.
    return {
      hecho: `No se ha abierto otro proceso: ${d.quien} ya tenía uno (candidatura ${candidaturaId}), abierto mientras tanto. Solo se rellenaron los datos que le faltaban.`,
      candidatura_id: candidaturaId, conductor_id: conductorId, ya_existia: true,
    };
  }
  const resto = Object.keys(d.guardar || {});
  if (resto.length) {
    try {
      await seleccion.guardar(candidaturaId, d.guardar, q);
    } catch (e) {
      const x = comoFallo(e);
      if (!x.paraLaIA) console.error(`❌ [IA · Selección] candidatura ${candidaturaId}: datos sin guardar:`, e && e.message);
      const que = enFrase(resto.map(k => (d.etiquetas || {})[k] || k).filter((v, i, l) => l.indexOf(v) === i), 8);
      throw fallo(`Se abrió la candidatura ${candidaturaId} de ${d.quien} (ficha ${conductorId}), pero no se pudo guardar el resto de sus datos (${que})` +
        `${x.paraLaIA ? `: ${x.message}` : ''}. Complétalos con guardar_datos_candidato.`);
    }
  }
  const falta = await seleccion.faltaParaFichaDeCandidatura(candidaturaId).catch(() => null);
  return {
    hecho: `Candidato creado: ${d.quien} (candidatura ${candidaturaId}, ficha ${conductorId}, ${sedeTxt(d.sede)}), en preselección.`,
    candidatura_id: candidaturaId, conductor_id: conductorId, sede: d.sede,
    falta_para_la_ficha: falta,
  };
}

// ── guardar_datos_candidato ─────────────────────────────────────────────────

const vacio = v => v === null || v === undefined || String(v).trim() === '';

async function prepararGuardar(a, quien) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  if (!a.datos || !Object.keys(a.datos).length) throw fallo('Di qué datos poner en «datos» (los nombres, en opciones_seleccion).');
  const cat = await legible(seleccion.catalogos(sede));
  const { cambios, campos, avisos } = await comprobarDatos(a.datos, { cat, rol: quien.rol, modo: 'guardar' });

  // Su teléfono nuevo no puede ser el vigente de OTRA persona (guardarTelefono).
  if (cambios.telefono) {
    const t = await legible(seleccion.porTelefono(cambios.telefono, sede));
    const otra = t.situacion && t.situacion.ficha;
    if (otra && String(otra.id) !== String(f.conductor_id) && otra.telefonoVigente !== false) {
      throw fallo(`Ese teléfono ya es de ${otra.quien} (ficha ${otra.id}): no puede ser también el suyo.`);
    }
  }
  // Su DNI tampoco puede ser el de otra persona.
  if (cambios.dni_nie && String(cambios.dni_nie) !== String(f.dni_nie || '').toUpperCase()) {
    const otro = await legible(seleccion.personaPorDni(cambios.dni_nie));
    if (otro && String(otro.id) !== String(f.conductor_id)) throw fallo(choqueDeDni(otro, sede));
  }
  // Las fechas del carné van CON el carné subido (Documentos `prepararFechasCarne`, que solo comprueba).
  if (cambios.carnet_expedicion || cambios.carnet_caducidad) {
    await legible(documentos.prepararFechasCarne(f.conductor_id, { expedicion: cambios.carnet_expedicion, caducidad: cambios.carnet_caducidad }));
  }
  // La candidatura y el contrato no pueden decir cosas distintas (13/10/2026).
  let corrige = null;
  if (cambios.canal !== undefined || cambios.tipo_contrato !== undefined) {
    const choque = await legible(seleccion.contratoQueChoca(id, { canal: cambios.canal, tipo_contrato: cambios.tipo_contrato }));
    if (choque) {
      if (!a.corregir_contrato || !choque.puedeCorregir) {
        throw fallo(choque.mensaje + (choque.puedeCorregir
          ? ' Si se le dio de alta con el tipo equivocado, vuelve a prepararlo con corregir_contrato: true y se corrige también su contrato (el mismo, con la misma fecha de alta).'
          : ''));
      }
      corrige = choque.nuevo === 'ett' ? 'ETT' : 'plantilla propia';
    }
  }

  // Lo que ya tenía y cambia (de lo personal, solo cuántos y cuáles).
  const antes = k => (k === 'naf' ? f.naf : k === 'iban' ? (f.tiene_iban ? 'sí' : null) : k === 'telefono' ? f.telefono
    : k === 'jornada' ? f.jornada_horas : k === 'turno' ? f.turno_id : k === 'zona' ? f.base_zona_id
      : (k === 'carnet_expedicion' || k === 'carnet_caducidad') ? f[k] : f[k]);
  const cambian = campos.filter(c => !vacio(antes(c.clave)));

  const resumen = `Guardar en la candidatura de ${f.quien} (${id}, ${sedeTxt(sede)}): ${enFrase(frasesDe(campos))}` +
    (cambian.length ? ` (cambia ${cambian.length} que ya tenía)` : '') +
    (corrige ? `, y corregir también su contrato a ${corrige}` : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: {
      sede,
      se_ponen: frasesDe(campos.filter(c => vacio(antes(c.clave)))),
      se_cambian: frasesDe(cambian),
      ...(corrige ? { contrato: `Se corrige también su contrato a ${corrige}, el mismo y con la misma fecha de alta.` } : {}),
      avisos,
    },
    datos: { id, sede, quien: f.quien, cambios: { ...cambios, ...(corrige ? { corregirContrato: true } : {}) } },
  };
}

async function ejecutarGuardar(d, quien) {
  await legible(seleccion.guardar(d.id, d.cambios, firma(quien)));
  const falta = await seleccion.faltaParaFichaDeCandidatura(d.id).catch(() => null);
  return { hecho: `Datos guardados en la candidatura de ${d.quien} (${d.id}).`, candidatura_id: d.id, falta_para_la_ficha: falta };
}

// ── subir_documentos_candidato ──────────────────────────────────────────────

const ficheroIdDe = v => {
  const s = String(v == null ? '' : v).trim();
  if (!/^\d{1,15}$/.test(s)) throw fallo('«fichero_id» es el número que dio pedir_enlace_subida');
  return s;
};

async function prepararSubir(a, quien) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  const lista = a.documentos || [];
  const vistos = new Set(), ficherosVistos = new Set();
  const vigentes = (f.documentos || []).filter(x => x.vigente);
  const papeles = [], avisos = [];
  const hoy = hoyMadrid();

  for (const doc of lista) {
    const def = seleccion.DOCUMENTOS.find(x => x.key === doc.tipo);
    if (!def) throw fallo(`«${doc.tipo}» no es un papel de Selección. Los que hay: ${seleccion.DOCUMENTOS.map(x => x.key).join(', ')}`);
    if (vistos.has(def.key)) throw fallo(`«${def.label}» viene dos veces: un fichero por papel.`);
    vistos.add(def.key);
    const fid = ficheroIdDe(doc.fichero_id);
    if (ficherosVistos.has(fid)) throw fallo(`El fichero ${fid} viene para dos papeles: cada fichero es un papel.`);
    ficherosVistos.add(fid);
    // El fichero de ESTA persona, subido, sin caducar y sin usar (ficheros.service).
    const fichero = await ficheros().ver(fid, quien);
    if (doc.expedicion && doc.caducidad && doc.caducidad < doc.expedicion) {
      throw fallo(`${def.label}: la caducidad no puede ser anterior a la expedición.`);
    }
    if (doc.caducidad && doc.caducidad < hoy) avisos.push(`${def.label}: según la fecha que se pone, está caducado (${dmy(doc.caducidad)}).`);
    if (NO_SE_INCRUSTAN.includes(fichero.mime)) {
      avisos.push(`${def.label} es una imagen ${fichero.mime === 'image/webp' ? 'WEBP' : 'HEIC'}: se guarda, pero NO saldrá dentro de la ficha de alta (solo PDF, JPG o PNG). Mejor súbelo en uno de esos.`);
    }
    const ya = vigentes.find(x => x.tipo === def.tipo);
    papeles.push({
      tipo: def.key, etiqueta: def.label, fichero_id: fid, fichero: fichero.nombre, mime: fichero.mime, tamano: fichero.tamano,
      expedicion: doc.expedicion || null, caducidad: doc.caducidad || null,
      sustituye: ya ? `el que se subió el ${dmy(diaEnMadrid(ya.subido_at))}` : null,
      opcional: !!def.opcional || seleccion.opcionalEn(sede, def.tipo),
    });
  }

  // Lo que le seguirá faltando para la ficha de alta después de subirlos.
  const faltaAhora = await legible(seleccion.faltaParaFichaDeCandidatura(id));
  const subiendo = new Set(papeles.map(p => `Documento: ${p.etiqueta}`));
  // Las fechas del carné que la ficha de alta pide salen del carné subido con ellas.
  const carne = papeles.find(p => p.tipo === 'carnet');
  if (carne && carne.expedicion) subiendo.add('Fecha de expedición del carné');
  if (carne && carne.caducidad) subiendo.add('Fecha de caducidad del carné');
  const faltaraDespues = faltaAhora.filter(x => !subiendo.has(x));
  // Y al revés: un carné nuevo SIN fechas deja la ficha sin ellas (el anterior pasa al historial con las suyas).
  if (carne && (!carne.expedicion || !carne.caducidad)) {
    for (const x of [!carne.expedicion && 'Fecha de expedición del carné', !carne.caducidad && 'Fecha de caducidad del carné'].filter(Boolean)) {
      if (!faltaraDespues.includes(x)) faltaraDespues.push(x);
    }
    avisos.push('El carné va sin sus fechas de expedición o caducidad, y la ficha de alta las pide: si se ven en el carné, dilas en «expedicion» y «caducidad».');
  }
  if (sede !== 'madrid' && !vistos.has('penales')) {
    avisos.push('En Barcelona el certificado de delitos sexuales es opcional: si lo tiene, se puede subir, pero no falta.');
  }

  const sustituyen = papeles.filter(p => p.sustituye).length;
  const nombres = papeles.map(p => p.etiqueta + (p.expedicion || p.caducidad ? ' con sus fechas' : ''));
  const resumen = `Subir ${papeles.length} documento(s) a la ficha de ${f.quien} (candidatura ${id}, ${sedeTxt(sede)}): ${enFrase(nombres, 7)}` +
    (sustituyen ? `; sustituye ${sustituyen} que ya tenía` : '') +
    (avisos.some(x => /NO saldrá/.test(x)) ? '; alguno no saldrá dentro de la ficha de alta' : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: { sede, documentos: papeles, avisos, faltara_para_la_ficha: faltaraDespues },
    datos: {
      id, sede, quien: f.quien,
      documentos: papeles.map(p => ({ tipo: p.tipo, etiqueta: p.etiqueta, fichero_id: p.fichero_id, expedicion: p.expedicion, caducidad: p.caducidad })),
    },
  };
}

async function ejecutarSubir(d, quien, extra = {}) {
  const propuestaId = extra.propuestaId != null ? extra.propuestaId : quien.propuestaId;
  // Primero se cogen TODOS los ficheros: si uno ya no vale, no se sube ninguno.
  const archivos = [];
  for (const doc of d.documentos) {
    try {
      archivos.push(await ficheros().tomar(doc.fichero_id, quien, propuestaId));
    } catch (e) {
      const x = comoFallo(e);
      if (!x.paraLaIA) throw x;
      throw fallo(`No se ha subido ningún papel: ${doc.etiqueta}: ${x.message}`);
    }
  }

  const q = firma(quien), subidos = [];
  for (let i = 0; i < d.documentos.length; i++) {
    const doc = d.documentos[i], a = archivos[i];
    try {
      // La MISMA función que la pantalla: el archivo, como lo deja multer.
      await seleccion.subirDocumento(d.id, {
        tipo: doc.tipo, emision: doc.expedicion || null, caduca: doc.caducidad || null,
        archivo: { originalname: a.nombre, mimetype: a.mime, buffer: a.contenido },
      }, q);
      subidos.push(doc.etiqueta);
    } catch (e) {
      const x = comoFallo(e);
      if (!x.paraLaIA) console.error(`❌ [IA · Selección] candidatura ${d.id}: ${doc.etiqueta} sin subir:`, e && e.message);
      throw fallo((subidos.length ? `Se subieron ${enFrase(subidos, 7)}, y se quedan. ` : '') +
        `No se pudo subir ${doc.etiqueta}${x.paraLaIA ? `: ${x.message}` : ''}. ` +
        (d.documentos.length - subidos.length > 1 ? `Tampoco ${enFrase(d.documentos.slice(i + 1).map(z => z.etiqueta), 7)}. ` : '') +
        'Esos hay que subirlos otra vez, con enlaces nuevos (pedir_enlace_subida).');
    }
  }
  const falta = await seleccion.faltaParaFichaDeCandidatura(d.id).catch(() => null);
  return {
    hecho: `${subidos.length} documento(s) subidos a la ficha de ${d.quien}: ${enFrase(subidos, 7)}.`,
    candidatura_id: d.id, subidos, falta_para_la_ficha: falta,
  };
}

// ── generar_ficha_alta ──────────────────────────────────────────────────────

async function prepararFicha(a) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  // La misma regla que corre `fichaPDF` antes de generar: o está completa o no sale.
  const faltan = await legible(seleccion.faltaParaFichaDeCandidatura(id));
  if (faltan.length) {
    const docs = faltan.filter(x => /^Documento:/.test(x)).length;
    throw fallo(`La ficha de alta de ${f.quien} todavía no se puede generar: falta ${faltan.join(', ')}.` +
      (docs ? ' Los papeles, con subir_documentos_candidato;' : '') +
      (faltan.length > docs ? ' los datos, con guardar_datos_candidato.' : ''));
  }
  const vigentes = (f.documentos || []).filter(x => x.vigente);
  const dentro = seleccion.DOCUMENTOS.map(def => vigentes.find(x => x.tipo === def.tipo)).filter(Boolean);
  const sinIncrustar = dentro.filter(x => NO_SE_INCRUSTAN.includes(x.mime));
  const anterior = vigentes.find(x => x.tipo === 'ficha_alta');
  const avisos = [];
  if (sinIncrustar.length) avisos.push(`${sinIncrustar.length} papel(es) son imágenes WEBP o HEIC y no saldrán dentro de la ficha (solo PDF, JPG o PNG).`);
  if (sede !== 'madrid') avisos.push('Es la ficha de Barcelona: empresa TIBUS S.A, sin centro de trabajo, con su localidad y su provincia.');
  const resumen = `Generar la ficha de alta de ${f.quien} (candidatura ${id}, ${sedeTxt(sede)}) con ${dentro.length - sinIncrustar.length} documento(s) dentro y guardarla en sus Documentos` +
    (anterior ? ` (sustituye a la del ${dmy(diaEnMadrid(anterior.subido_at))})` : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: { sede, documentos_dentro: dentro.length - sinIncrustar.length, sustituye_a_otra: !!anterior, avisos },
    datos: { id, sede, quien: f.quien, esperados: dentro.length - sinIncrustar.length },
  };
}

async function ejecutarFicha(d, quien) {
  const r = await legible(seleccion.fichaPDF(d.id, { guardar: true }, firma(quien)));
  const faltaron = Math.max(0, (d.esperados || 0) - (r.adjuntos || 0));
  return {
    hecho: `Ficha de alta generada: «${r.nombre}», con ${r.adjuntos} documento(s) dentro. Está en sus Documentos (Selección y Plantilla).` +
      (faltaron ? ` Ojo: ${faltaron} papel(es) no se pudieron bajar del almacén y no van dentro.` : ''),
    candidatura_id: d.id, documento_id: r.docId, adjuntos: r.adjuntos,
  };
}

// ── dar_de_alta_candidato ───────────────────────────────────────────────────

async function prepararAlta(a, quien) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  // Lo contractual de Barcelona es de RR. HH. (Barcelona/plantilla.service, exigeRRHH).
  if (sede !== 'madrid' && quien.rol === 'trafico') throw fallo('Dar de alta en Barcelona es cosa de RR. HH.: con el rol de Tráfico no se puede.');
  if (f.cerrado_at || f.es_salida) {
    throw fallo(`La candidatura de ${f.quien} está cerrada («${f.estado_etiqueta}»): para darle de alta, reábrela antes con cambiar_etapa_candidato.`);
  }
  if (sede === 'madrid') {
    if (f.empleo_vigente) throw fallo(`${f.quien} ya tiene un contrato abierto: no hay nada que dar de alta.`);
  } else {
    const k = await legible(plantillaBcn().contratoAbiertoDe(f.conductor_id));
    if (k) throw fallo(`${f.quien} ya tiene un contrato abierto en Barcelona desde el ${dmy(diaDe(k.alta))}.`);
  }

  const cat = await legible(seleccion.catalogos(sede));
  const alta = a.fecha_alta || diaDe(f.inicio_previsto);
  if (!alta) throw fallo('Falta la fecha de alta: dila en «fecha_alta» (o ponle antes la fecha de inicio con guardar_datos_candidato).');
  // Como la pantalla: lo pactado viene puesto (40 se lee 40x5) y se puede cambiar.
  const jornada = a.jornada || (f.jornada_horas ? (Number(f.jornada_horas) === 40 ? '40x5' : String(Number(f.jornada_horas))) : null);
  const valen = jornadasDe(cat);
  if (!jornada) throw fallo(`Falta la jornada: dila en «jornada» (${valen.join(', ')}).`);
  if (!valen.includes(jornada)) throw fallo(`La jornada «${jornada}» no vale para contratar: ${valen.join(', ')}.`);
  const tipo = a.tipo || viaDe(f);
  const ettNombre = tipo === 'ett' ? ett.nombreDeLaETT(a.ett_nombre) : undefined;

  // Lo que se exige para contratar por esa vía (exigencia.repo): lo mismo que `pasarARRHH`.
  const faltan = await legible(seleccion.faltaPara(f.conductor_id, tipo));
  if (faltan.length) {
    throw fallo(`Antes de dar de alta a ${f.quien} (${tipo === 'ett' ? 'por ETT' : 'en plantilla propia'}) faltan datos: ${faltan.join(', ')}.` +
      ' Los datos, con guardar_datos_candidato; los papeles, con subir_documentos_candidato.');
  }

  const contrato = { alta, jornadaHoras: jornada, tipo, ...(ettNombre ? { ettNombre } : {}) };
  let turno = f.turno || null;
  if (a.turno) {
    const t = (cat.turnos || []).find(x => x.asignable && x.codigo === a.turno);
    if (!t) throw fallo(`No hay ningún turno «${a.turno}» que se pueda elegir: ${(cat.turnos || []).filter(x => x.asignable).map(x => x.codigo).join(', ')}`);
    contrato.turnoId = Number(t.id);
    turno = t.etiqueta;
  }
  if (a.zona) {
    const z = (cat.zonas || []).find(x => normalizar(x.nombre) === normalizar(a.zona));
    if (!z) throw fallo(`No hay ninguna zona «${a.zona}» en esta sede: ${(cat.zonas || []).slice(0, 40).map(x => x.nombre).join(', ') || 'no tiene ninguna'}`);
    contrato.zonaId = Number(z.id);
  }

  const avisos = [];
  if (alta < hoyMadrid()) avisos.push(`La fecha de alta (${dmy(alta)}) ya ha pasado.`);
  if (sede === 'madrid' && !turno) avisos.push('No tiene turno: llegará al planificador sin poder colocarse hasta que se le ponga.');

  // Su cuenta de BOLT, como la mirará el alta (por su teléfono de ahora).
  let bolt = 'no tiene cuenta de BOLT con su teléfono (sin ella no puede conducir)';
  if (f.telefono) {
    const t = await legible(seleccion.porTelefono(f.telefono, sede));
    const b = t.situacion && t.situacion.bolt;
    if (b && !b.enlazadaCon) bolt = `se enlaza su cuenta de BOLT${b.activa ? '' : ' (está desactivada: hay que reactivarla)'}`;
    else if (b && String(b.enlazadaCon) === String(f.conductor_id)) bolt = 'su cuenta de BOLT ya está enlazada';
    else if (b) { bolt = 'la cuenta de BOLT de su teléfono es de otra persona y no se toca'; avisos.push('La cuenta de BOLT de su teléfono ya está enlazada a otra persona: no se toca.'); }
  }
  if (sede === 'madrid') avisos.push('Entra con el bloqueo de motor encendido: dale la inducción del bloqueo o mándale el vídeo «El WhatsApp del coche».');

  const resumen = `Dar de alta a ${f.quien} (candidatura ${id}, ${sedeTxt(sede)}): contrato ${tipo === 'ett' ? `de ETT (${ettNombre})` : 'de plantilla propia'}, ` +
    `${jornada}, desde el ${dmy(alta)}${turno ? `, turno ${String(turno).toLowerCase()}` : ''}; ${bolt}` +
    (sede === 'madrid' ? ' y el planificador recibe el aviso para colocarlo' : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: { sede, contrato: { tipo, ett: ettNombre || null, jornada, alta, turno }, avisos },
    datos: { id, sede, quien: f.quien, contrato },
  };
}

async function ejecutarAlta(d, quien) {
  const r = await legible(seleccion.pasarARRHH(d.id, d.contrato, firma(quien)));
  const avisos = (r.boltAvisos || []).map(x => (/enlazada a /.test(x) ? 'La cuenta de BOLT de su teléfono ya está enlazada a otra persona: no se ha tocado.' : sinTelefonos(x)));
  if (r.avisoVacante) avisos.push(r.avisoVacante);
  return {
    hecho: `${r.quien} queda dado de alta (ficha ${r.conductorId}) desde el ${dmy(d.contrato.alta)}.` +
      (r.faltaBolt ? ' No tiene cuenta de BOLT: hay que dársela antes de que empiece.' : r.boltEnlazada ? ' Su cuenta de BOLT queda enlazada.' : ''),
    candidatura_id: d.id, conductor_id: String(r.conductorId),
    bolt: { enlazada: !!r.boltEnlazada, falta: !!r.faltaBolt, hay_que_reactivarla: !!r.boltReactivar },
    planificador: d.sede === 'madrid' ? (r.incorporacion ? 'avisado: le sale «alguien nuevo sin coche»' : 'sin aviso') : null,
    plaza_reservada_desde: r.reserva ? r.reserva.planificadaDesde || null : null,
    avisos,
    ...(r.induccion ? { induccion: r.induccion } : {}),
  };
}

// ── cambiar_etapa_candidato ─────────────────────────────────────────────────

/** Los estados que ofrece la pantalla al mover a alguien (seleccion.js `accionEstado`). */
const elegibles = cat => (cat.estados || []).filter(e => e.en_funnel || e.es_salida || e.etapa === 'seleccion');

async function prepararEtapa(a) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  const cat = await legible(seleccion.catalogos(sede));
  const valen = elegibles(cat);
  const e = valen.find(x => x.codigo === a.estado);
  if (!e) throw fallo(`«${a.estado}» no es un estado que se pueda elegir en Selección. Los que hay: ${valen.map(x => `${x.codigo} (${x.etiqueta})`).join(', ')}`);
  if (e.codigo === f.estado) throw fallo(`${f.quien} ya está en «${e.etiqueta}»: no hay nada que cambiar.`);
  // Volver al proceso: solo puede haber UNA candidatura viva por persona (uq_cand_viva).
  if (!e.es_salida && f.cerrado_at) {
    const viva = await legible(seleccion.vivaDeFicha(f.conductor_id));
    if (viva && String(viva.id) !== id) {
      throw fallo(`${f.quien} ya tiene otro proceso abierto (candidatura ${viva.id}, «${viva.estado_etiqueta}»): no puede tener dos a la vez.`);
    }
  }
  const avisos = [];
  if (CONTRATADO.includes(f.estado)) avisos.push('Ya está dado de alta: cambiar la etapa no toca su contrato (una baja se da en su ficha de Plantilla).');
  const motivo = String(a.motivo || '').trim() || null;
  const resumen = `Pasar a ${f.quien} (candidatura ${id}, ${sedeTxt(sede)}) de «${f.estado_etiqueta}» a «${e.etiqueta}»` +
    (e.es_salida ? ': sale del proceso' : f.cerrado_at ? ': vuelve al proceso' : '') +
    (motivo ? ', con el motivo que se apunta' : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: { sede, de: f.estado_etiqueta, a: e.etiqueta, motivo, avisos },
    datos: { id, sede, quien: f.quien, estado: e.codigo, etiqueta: e.etiqueta, motivo },
  };
}

async function ejecutarEtapa(d, quien) {
  const r = await legible(seleccion.cambiarEstado(d.id, d.estado, d.motivo, firma(quien)));
  return { hecho: `${d.quien} pasa a «${r.etiqueta || d.etiqueta}»${r.cerrada ? ' y sale del proceso' : ''}.`, candidatura_id: d.id, estado: d.estado };
}

// ── descartar_candidato ─────────────────────────────────────────────────────

async function prepararDescartar(a) {
  const { id, sede, f } = await laCandidatura(a.candidatura_id, a.sede);
  const cat = await legible(seleccion.catalogos(sede));
  const m = (cat.motivos || []).find(x => x.codigo === a.motivo);
  if (!m) throw fallo(`No hay ningún motivo «${a.motivo}». Los que hay: ${(cat.motivos || []).map(x => `${x.codigo} (${x.etiqueta})`).join(', ')}`);
  const detalle = String(a.detalle || '').trim();
  if (m.pide_texto && !detalle) throw fallo(`«${m.etiqueta}» hay que explicarlo: di qué pasó en «detalle».`);
  if (CONTRATADO.includes(f.estado) || f.empleo_vigente) {
    throw fallo(`${f.quien} ya está dado de alta («${f.estado_etiqueta}»): descartarle no le quita el contrato. Si se va, es una baja en su ficha de Plantilla.`);
  }
  const destino = etiquetaEstado(cat, m.estado);
  const resumen = `Descartar a ${f.quien} (candidatura ${id}, ${sedeTxt(sede)}): «${m.etiqueta}», pasa a «${destino}» y sale del proceso` +
    (f.canal === 'bolsa_ett' ? ' (es lo que se le contesta a la ETT)' : '') +
    (f.cerrado_at ? `; ya estaba fuera («${f.estado_etiqueta}»): cambia el motivo` : '') + '.';
  return {
    resumen: corto(resumen),
    detalle: { sede, motivo: m.etiqueta, explicacion: detalle || null, pasa_a: destino },
    datos: { id, sede, quien: f.quien, motivoCodigo: m.codigo, detalle: detalle || null, destino },
  };
}

async function ejecutarDescartar(d, quien) {
  const r = await legible(seleccion.descartar(d.id, { motivoCodigo: d.motivoCodigo, detalle: d.detalle }, firma(quien)));
  return { hecho: `${d.quien} queda descartado: «${r.etiqueta || d.destino}».`, candidatura_id: d.id, estado: r.estado };
}

// ── eliminar_candidatura ────────────────────────────────────────────────────

async function prepararEliminar(a) {
  const { id, sede } = await laCandidatura(a.candidatura_id, a.sede);
  const k = await legible(seleccion.paraEliminar(id));
  if (!k) throw fallo(`No hay ninguna candidatura con el id ${id}`);
  // La misma regla que `eliminar`: lo laboral no se borra desde Selección.
  if (k.empleos) {
    throw fallo(`${k.quien} ha trabajado aquí: su ficha no se borra desde Selección. Si no debe seguir en el proceso, descártala (descartar_candidato) en vez de borrarla.`);
  }
  const resumen = `Borrar la candidatura de ${k.quien} (${id}, ${sedeTxt(sede)})` +
    (k.otras ? ': su ficha se queda (tiene más historia)' : ' y su ficha, con sus documentos') +
    '. No tiene vuelta atrás: si solo no sigue en el proceso, mejor descartarla.';
  return {
    resumen: corto(resumen),
    detalle: { sede, borra_tambien_la_ficha: !k.otras, otras_candidaturas: Number(k.otras) || 0 },
    datos: { id, sede, quien: k.quien },
  };
}

async function ejecutarEliminar(d, quien) {
  const r = await legible(seleccion.eliminar(d.id, firma(quien)));
  return {
    hecho: `Borrada la candidatura de ${r.quien}` + (r.personaBorrada ? ' y su ficha.' : ' (su ficha se queda: tiene más historia).'),
    candidatura_id: d.id, ficha_borrada: !!r.personaBorrada,
  };
}

// ── LA ETT ──────────────────────────────────────────────────────────────────

/** Lo que pasará con una fila, dicho sin teléfonos ni DNI (los de `procesarFila` llevan el número). */
function queLePasa(dec, sede) {
  const quien = dec.conocida ? dec.conocida.quien : null;
  switch (dec.que) {
    case 'ya_trabaja':
      return dec.otraSede
        ? `${quien} es de la plantilla de ${sedeTxt(dec.otraSede)}: no se le abre un proceso de ${sedeTxt(sede)}`
        : `${quien} ya tiene contrato abierto con nosotros: no se le abre nada`;
    case 'ya_estaba':
      return dec.porque === 'proceso'
        ? `ya está en un proceso (candidatura ${dec.candidatura.id}): solo se le rellenan los datos que le falten`
        : 'esa entrevista ya se importó: solo se le rellenan los datos que le falten';
    case 'vuelve':
      return `ya teníamos ficha de ${quien}: no se crea otra, se le abre un proceso nuevo` + (dec.porElDni ? ' (reconocido por el DNI, viene con otro número)' : '');
    default:
      return 'nueva: entra en la bolsa';
  }
}

async function prepararAltaAMano(a) {
  const sede = a.sede;
  await legible(seleccion.comprobarSede(sede));
  // Las mismas comprobaciones que el «Alta a mano» (todo obligatorio, DNI con su letra…).
  const f = (() => {
    try {
      return seleccion.comprobarAltaAMano({ nombre: a.nombre, apellidos: a.apellidos, dni: a.dni, telefono: a.telefono,
        correo: a.correo, direccion: a.direccion, cp: a.codigo_postal, nacimiento: a.fecha_nacimiento });
    } catch (e) { throw comoFallo(e); }
  })();
  const dec = await legible(seleccion.queSeHariaConLaFila(f, sede));
  const quienEs = `${f.nombre} ${f.apellidos}`;
  // Ya trabaja aquí: el alta a mano no haría nada (solo abriría una tanda vacía).
  if (dec.que === 'ya_trabaja') throw fallo(`No se da de alta en la bolsa: ${queLePasa(dec, sede)}.`);
  const resumen = dec.que === 'creada'
    ? `Dar de alta a mano en la bolsa de la ETT de ${sedeTxt(sede)} a ${quienEs}: entra en preselección, con su tanda «Alta a mano».`
    : `Alta a mano en la bolsa de la ETT de ${sedeTxt(sede)} de ${quienEs}: ${queLePasa(dec, sede)}.`;
  return {
    resumen: corto(resumen),
    detalle: { sede, que_pasa: dec.que, explica: queLePasa(dec, sede), despues: 'La jornada, el turno y la entrevista se ponen después (guardar_datos_candidato, cambiar_etapa_candidato).' },
    datos: { sede, quien: quienEs, datos: { nombre: f.nombre, apellidos: f.apellidos, dni: f.dni, telefono: f.telefono, correo: f.correo, direccion: f.direccion, cp: f.cp, nacimiento: f.nacimiento } },
  };
}

async function ejecutarAltaAMano(d, quien) {
  const r = await legible(ett.altaAMano(d.datos, firma(quien), d.sede));
  const DICE = { creada: 'Dado de alta en la bolsa: entra en preselección.', vuelve: 'Ya pasó por aquí: se le abre un proceso nuevo sobre su ficha.',
    ya_estaba: 'Ya estaba en la bolsa: se le rellenaron los datos que faltaban.', ya_trabaja: 'Ya trabaja aquí: no se le ha abierto nada.' };
  return {
    hecho: `${r.nombre}: ${DICE[r.que] || 'hecho.'}`,
    que_paso: r.que, tanda_id: String(r.solicitudId),
    ...(r.nota ? { nota: sinTelefonos(r.nota) } : {}),
  };
}

async function prepararImportar(a) {
  const sede = a.sede;
  await legible(seleccion.comprobarSede(sede));
  const filas = seleccion.parsearMatriz(a.texto);
  if (!filas.length) {
    throw fallo('No he reconocido ninguna fila. Copia la tabla del correo con sus columnas separadas por tabuladores (fecha, hora, jornada, turno, nombre, DNI, teléfono, dirección, CP, correo…), incluyendo la del teléfono.');
  }
  if (filas.length > MAX_FILAS_TABLA) throw fallo(`La tabla tiene ${filas.length} filas: como mucho ${MAX_FILAS_TABLA} de una vez. Pártela en dos.`);
  let solicitudId = null;
  if (a.tanda_id != null) {
    solicitudId = idTexto(a.tanda_id, 'tanda_id');
    const suya = await legible(seleccion.sedeDeSolicitud(solicitudId));
    if (!suya || suya !== sede) throw fallo(`No existe la tanda ${solicitudId} en ${sedeTxt(sede)}.`);
  }
  // Fila a fila, la MISMA decisión que tomará la importación, sin escribir.
  const cuenta = { creada: 0, vuelve: 0, ya_estaba: 0, ya_trabaja: 0, error: 0 };
  const lista = [];
  for (const f of filas) {
    let que, explica;
    try {
      const dec = await seleccion.queSeHariaConLaFila(f, sede);
      que = dec.que; explica = queLePasa(dec, sede);
    } catch (e) {
      const x = comoFallo(e);
      que = 'error'; explica = x.paraLaIA ? x.message : 'no se ha podido mirar';
    }
    cuenta[que] = (cuenta[que] || 0) + 1;
    lista.push({ nombre: f.nombre || '(sin nombre)', que, explica });
  }
  const partes = [
    cuenta.creada && `${cuenta.creada} nuevo(s)`, cuenta.vuelve && `${cuenta.vuelve} que vuelve(n)`,
    cuenta.ya_estaba && `${cuenta.ya_estaba} que ya estaba(n) (se rellenan sus datos)`,
    cuenta.ya_trabaja && `${cuenta.ya_trabaja} que ya trabaja(n) aquí (no se tocan)`, cuenta.error && `${cuenta.error} que no se pudieron mirar`,
  ].filter(Boolean);
  const resumen = `Importar la tabla de la ETT en ${sedeTxt(sede)} (${filas.length} fila(s)) ${solicitudId ? `en la tanda ${solicitudId}` : 'en una tanda nueva'}` +
    (a.referencia ? ` «${String(a.referencia).trim()}»` : '') + `: ${enFrase(partes, 5)}.`;
  return {
    resumen: corto(resumen),
    detalle: {
      sede, filas: filas.length, cuenta,
      una_a_una: lista.slice(0, MAX_FILAS_DETALLE), ...(lista.length > MAX_FILAS_DETALLE ? { y_mas: lista.length - MAX_FILAS_DETALLE } : {}),
    },
    datos: { sede, texto: String(a.texto), solicitudId, referencia: a.referencia ? String(a.referencia).trim() : null, recibida: a.recibida || null },
  };
}

async function ejecutarImportar(d, quien) {
  const r = await legible(ett.importar({ texto: d.texto, solicitudId: d.solicitudId, referencia: d.referencia, recibida: d.recibida }, firma(quien), d.sede));
  const errores = (r.detalle || []).filter(x => x.que === 'error').slice(0, 30).map(x => ({ nombre: x.nombre, nota: sinTelefonos(x.nota) }));
  return {
    hecho: `Tabla importada en la tanda ${r.solicitudId}: ${r.leidas} fila(s), ${r.creados} nuevo(s), ${r.vuelven} vuelven, ${r.yaEstaban} ya estaban, ${r.yaTrabajan} ya trabajan aquí y ${r.errores} con error.`,
    tanda_id: String(r.solicitudId), leidas: r.leidas, nuevos: r.creados, vuelven: r.vuelven, ya_estaban: r.yaEstaban,
    ya_trabajan: r.yaTrabajan, con_error: r.errores, ...(errores.length ? { errores } : {}),
  };
}

// ── opciones_seleccion (solo lee) ───────────────────────────────────────────

async function opciones(a) {
  const sede = a.sede || 'madrid';
  const cat = await legible(seleccion.catalogos(sede));
  const porId = new Map((cat.campos || []).map(c => [c.id, c]));
  const valen = new Set(elegibles(cat).map(e => e.codigo));
  const campo = (k, def, dondeVale) => {
    const c = porId.get(k) || {};
    return {
      campo: k, etiqueta: ETIQUETAS_PROPIAS[k] || c.etiqueta || k, grupo: c.grupo || (k in DEL_PROCESO ? 'Proceso' : null),
      ...(def.enum ? { opciones: def.enum } : {}), ...(c.max ? { max: c.max } : def.maxLength ? { max: def.maxLength } : {}),
      ...(def.format === 'date' ? { formato: 'AAAA-MM-DD' } : {}), ...(dondeVale ? { solo_en: dondeVale } : {}),
    };
  };
  return {
    sede,
    estados: (cat.estados || []).map(e => ({ codigo: e.codigo, etiqueta: e.etiqueta, etapa: e.etapa, en_el_embudo: !!e.en_funnel, es_salida: !!e.es_salida, se_puede_elegir: valen.has(e.codigo) })),
    motivos_de_descarte: (cat.motivos || []).map(m => ({ codigo: m.codigo, etiqueta: m.etiqueta, lleva_a: etiquetaEstado(cat, m.estado), pide_explicacion: !!m.pide_texto })),
    canales: (cat.canales || []).map(c => ({ codigo: c.codigo, etiqueta: c.etiqueta })),
    turnos: (cat.turnos || []).filter(t => t.asignable).map(t => ({ codigo: t.codigo, etiqueta: t.etiqueta })),
    zonas: (cat.zonas || []).map(z => z.nombre),
    jornadas: jornadasDe(cat),
    documentos: seleccion.DOCUMENTOS.map(d => ({
      tipo: d.key, etiqueta: d.label, obligatorio_para_la_ficha: !d.opcional && !seleccion.opcionalEn(sede, d.tipo),
    })),
    datos: [
      ...Object.entries(DE_LA_PERSONA).map(([k, d]) => campo(k, d)),
      ...Object.entries(DEL_PROCESO).map(([k, d]) => campo(k, d)),
      ...Object.entries(SOLO_AL_GUARDAR).map(([k, d]) => campo(k, d, 'guardar_datos_candidato')),
    ],
    ...(sede !== 'madrid' ? { aviso: 'En Barcelona el certificado de delitos sexuales es opcional: se pide, pero no falta ni para la ficha ni para dar de alta.' } : {}),
  };
}

// ── El catálogo ─────────────────────────────────────────────────────────────

const conSede = (props, obligatoria = false) => ({
  sede: { ...SEDE, description: obligatoria ? 'madrid o barcelona: dónde se abre.' : 'Opcional: si se dice, la candidatura tiene que ser de esa sede.' },
  ...props,
});

module.exports = [
  {
    nombre: 'opciones_seleccion',
    titulo: 'Qué se puede poner en Selección',
    descripcion:
      'Los códigos y campos que aceptan las herramientas que cambian algo en Selección, de una sede (Madrid o Barcelona): ' +
      'los estados (y cuáles se pueden elegir), los motivos de descarte, los canales de origen, los turnos, las zonas de la ' +
      'sede, las jornadas para contratar, los papeles (tipo y si son obligatorios para la ficha de alta; en Barcelona el ' +
      'certificado de delitos sexuales es opcional) y los datos de un candidato con su nombre de campo. Úsala antes de ' +
      'crear_candidato o guardar_datos_candidato si no sabes cómo se llama un campo o qué valores valen. Solo lee.',
    ruta: ['GET', '/seleccion/api/catalogos'],
    coste: 'bajo',
    entrada: { type: 'object', properties: { sede: { ...SEDE, default: 'madrid' } }, additionalProperties: false },
    ejecutar: opciones,
  },
  {
    nombre: 'crear_candidato',
    titulo: 'Crear un candidato en Selección',
    descripcion:
      'Abre un candidato en Selección de Madrid o de Barcelona (lo que hace «Abrir o crear candidato» y después «Datos»): ' +
      'crea su ficha si no la teníamos y le abre el proceso en preselección, con los datos que se sepan (DNI/NIE, nacimiento, ' +
      'dirección, correo, nº de la Seguridad Social, IBAN, fecha de inicio, jornada, turno, zona…). Es el primer paso para ' +
      'hacerle la ficha a alguien que ya se ha contratado: después subir_documentos_candidato, generar_ficha_alta y ' +
      'dar_de_alta_candidato. Si ya le conocemos por ese teléfono (vuelve), se le abre el proceso sobre SU ficha y solo se ' +
      'rellena lo que tenga vacío; si ya tiene un proceso abierto, no abre otro (usa guardar_datos_candidato). Se comprueba ' +
      'la letra del DNI, el dígito de control del IBAN, que el DNI no sea de otra persona y que el teléfono no sea de la otra ' +
      'sede. Los nombres de los campos y los valores de canal, turno, zona y jornada, en opciones_seleccion. ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        telefono: { type: 'string', pattern: '^\\+?[0-9 ().-]{9,20}$', description: 'Su teléfono (9 cifras; con +34 o sin él). Es como se le busca.' },
        nombre: texto(80, 'Nombre de pila.'),
        apellidos: texto(120, 'Apellidos.'),
        canal: DEL_PROCESO.canal,
        datos: (() => { const e = esquemaDatos(); delete e.properties.nombre; delete e.properties.apellidos; delete e.properties.canal; return e; })(),
      }, true),
      required: ['sede', 'telefono', 'nombre'],
      additionalProperties: false,
    },
    preparar: prepararCrear,
    ejecutar: ejecutarCrear,
  },
  {
    nombre: 'guardar_datos_candidato',
    titulo: 'Guardar datos de un candidato',
    descripcion:
      'Pone o cambia datos de un candidato de Selección (Madrid o Barcelona), como el formulario «Datos» de su pantalla: ' +
      'los de su ficha (DNI/NIE, nacimiento, estado civil, dirección, correo, nº de la Seguridad Social, IBAN, su teléfono…), ' +
      'las fechas del carné (van con el carné ya subido) y los del proceso (fecha de inicio, jornada, turno, zona, canal, tipo ' +
      'de contrato, nº de hijos, notas). Lo que ya tenía se cambia: el resumen dice cuántos. Si cambiar el canal o el tipo de ' +
      'contrato choca con el contrato que ya tiene abierto, se dice y solo se corrige también el contrato con corregir_contrato. ' +
      'Los nombres de los campos, en opciones_seleccion. ' + AL_CONFIRMAR,
    ruta: ['PUT', '/seleccion/api/candidatura/:id'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        candidatura_id: CANDIDATURA,
        datos: esquemaDatos(SOLO_AL_GUARDAR),
        corregir_contrato: { type: 'boolean', description: 'Solo si al cambiar el canal o el tipo de contrato se avisó de que choca con su contrato y fue un error al darle de alta: corrige también el contrato.' },
      }),
      required: ['candidatura_id', 'datos'],
      additionalProperties: false,
    },
    preparar: prepararGuardar,
    ejecutar: ejecutarGuardar,
  },
  {
    nombre: 'subir_documentos_candidato',
    titulo: 'Subir los papeles de un candidato',
    descripcion:
      'Sube a la ficha de un candidato (Madrid o Barcelona) sus papeles de Selección: DNI/NIE (frente y reverso), carné de ' +
      'conducir (frente y reverso, con sus fechas de expedición y caducidad si se saben: son las que pide la ficha de alta), ' +
      'certificado bancario, vida laboral y certificado de delitos sexuales (opcional en Barcelona). Cada fichero se sube ANTES ' +
      'desde el disco con pedir_enlace_subida (no pasa por la conversación) y aquí se dice su fichero_id. Un papel que ya ' +
      'tenía queda sustituido (el anterior pasa al historial). Dice lo que le seguirá faltando para la ficha de alta. ' +
      'PDF, JPG o PNG: las fotos WEBP o HEIC se guardan pero no salen dentro de la ficha de alta. ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura/:id/documento'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        candidatura_id: CANDIDATURA,
        documentos: {
          type: 'array', minItems: 1, maxItems: 7,
          description: 'Un elemento por papel.',
          items: {
            type: 'object',
            properties: {
              tipo: { type: 'string', enum: ['dni', 'dni_reverso', 'carnet', 'carnet_reverso', 'bancario', 'seg_social', 'penales'],
                description: 'dni, dni_reverso, carnet, carnet_reverso, bancario (certificado de la cuenta), seg_social (vida laboral) o penales (delitos sexuales).' },
              fichero_id: { type: ['integer', 'string'], pattern: '^[0-9]{1,15}$', description: 'El fichero_id que dio pedir_enlace_subida, ya subido.' },
              expedicion: { type: 'string', format: 'date', description: 'Fecha de expedición del papel (AAAA-MM-DD), si se sabe.' },
              caducidad: { type: 'string', format: 'date', description: 'Fecha de caducidad del papel (AAAA-MM-DD), si se sabe.' },
            },
            required: ['tipo', 'fichero_id'],
            additionalProperties: false,
          },
        },
      }),
      required: ['candidatura_id', 'documentos'],
      additionalProperties: false,
    },
    preparar: prepararSubir,
    ejecutar: ejecutarSubir,
  },
  {
    nombre: 'generar_ficha_alta',
    titulo: 'Generar la ficha de alta',
    descripcion:
      'Genera la ficha de alta en PDF de un candidato (Madrid o Barcelona) con sus papeles dentro y la guarda en sus ' +
      'Documentos (se ve en Selección y en Plantilla); si ya tenía una, la anterior pasa al historial. Solo sale completa: ' +
      'si le falta un dato o un papel, lo dice y no genera nada (los datos se ponen con guardar_datos_candidato y los ' +
      'papeles con subir_documentos_candidato). La de Barcelona lleva TIBUS S.A y su localidad; allí el certificado de ' +
      'delitos sexuales es opcional. No la manda a nadie. ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura/:id/ficha-pdf'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({ candidatura_id: CANDIDATURA }),
      required: ['candidatura_id'],
      additionalProperties: false,
    },
    preparar: prepararFicha,
    ejecutar: ejecutarFicha,
  },
  {
    nombre: 'dar_de_alta_candidato',
    titulo: 'Dar de alta a un candidato',
    descripcion:
      'El final de Selección («Dar de alta»/«Contratar»), en Madrid o en Barcelona: le abre el contrato (plantilla propia o ' +
      'ETT) con su jornada desde la fecha de alta, le pone el turno, le enlaza su cuenta de BOLT si hay una libre con su ' +
      'teléfono y la candidatura queda en «alta». En Madrid además el planificador recibe el aviso para colocarlo (y si ' +
      'tenía plaza reservada, se le planifica en ella) y entra con el bloqueo de motor encendido. Comprueba antes lo que ' +
      'se exige para contratar por esa vía y que no tenga ya un contrato. En Barcelona solo RR. HH. (no Tráfico). Por ' +
      'defecto la fecha, la jornada y el tipo son los pactados en su candidatura. ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura/:id/rrhh'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        candidatura_id: CANDIDATURA,
        fecha_alta: { type: 'string', format: 'date', description: 'Primer día de contrato, AAAA-MM-DD. Por defecto, su fecha de inicio prevista.' },
        jornada: { type: 'string', pattern: '^[0-9]{1,2}(x[0-9])?$', description: '40x5, 40x4 o 32. Por defecto, la de su candidatura (40 = 40x5).' },
        tipo: { type: 'string', enum: ['propia', 'ett'], description: 'Plantilla propia o ETT. Por defecto, ETT si viene de la bolsa de la ETT.' },
        ett_nombre: texto(120, 'Solo si es por ETT y no es la de siempre (GiGroup).'),
        turno: { type: 'string', pattern: '^[a-z_]{2,20}$', description: 'dia o noche. Por defecto, el de su candidatura.' },
        zona: texto(80, 'La zona, por su nombre. Por defecto, la de su candidatura.'),
      }),
      required: ['candidatura_id'],
      additionalProperties: false,
    },
    preparar: prepararAlta,
    ejecutar: ejecutarAlta,
  },
  {
    nombre: 'cambiar_etapa_candidato',
    titulo: 'Mover a un candidato de etapa',
    descripcion:
      'Mueve a un candidato de Selección (Madrid o Barcelona) de etapa, como «Estado» en su pantalla: preseleccion, ' +
      'coord_entrevista (coordinar la entrevista), entrevistado, rec_medico, pendiente_asignar… o devolverle al proceso. ' +
      'Los códigos, en opciones_seleccion (los que se pueden elegir). Para «no pasa» o «no se presentó» usa ' +
      'descartar_candidato, que guarda el motivo; para contratarle, dar_de_alta_candidato. La fecha y la hora de la ' +
      'entrevista no se guardan aquí (en Selección no hay dónde). ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura/:id/estado'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        candidatura_id: CANDIDATURA,
        estado: { type: 'string', pattern: '^[a-z_]{2,24}$', description: 'Código del estado al que pasa.' },
        motivo: texto(500, 'Motivo, si se devuelve o se saca del proceso (queda en su candidatura).'),
      }),
      required: ['candidatura_id', 'estado'],
      additionalProperties: false,
    },
    preparar: prepararEtapa,
    ejecutar: ejecutarEtapa,
  },
  {
    nombre: 'descartar_candidato',
    titulo: 'Descartar a un candidato',
    descripcion:
      'Saca del proceso a un candidato (Madrid o Barcelona) con su motivo, como «No pasa» de la ETT: el motivo decide a ' +
      'qué estado va (no presentarse no es no superar la entrevista) y es lo que se le contesta a la agencia. Motivos: ' +
      'no_presento, no_supera, rechaza, no_requisitos, ilocalizable u otro (este con «detalle»); la lista, en ' +
      'opciones_seleccion. Deja rastro: no es borrar. No sirve para quien ya está dado de alta (eso es una baja). ' + AL_CONFIRMAR,
    ruta: ['POST', '/seleccion/api/candidatura/:id/estado'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        candidatura_id: CANDIDATURA,
        motivo: { type: 'string', pattern: '^[a-z_]{2,24}$', description: 'Código del motivo de descarte.' },
        detalle: texto(500, 'Qué pasó (obligatorio con «otro»).'),
      }),
      required: ['candidatura_id', 'motivo'],
      additionalProperties: false,
    },
    preparar: prepararDescartar,
    ejecutar: ejecutarDescartar,
  },
  {
    nombre: 'eliminar_candidatura',
    titulo: 'Borrar una candidatura',
    descripcion:
      'Borra una candidatura que no debería existir (Madrid o Barcelona): un teléfono mal tecleado, una fila duplicada, ' +
      'una prueba. Si la persona no tiene más historia, se va también su ficha con sus documentos. No tiene vuelta atrás y ' +
      'se niega si la persona ha trabajado aquí. Si lo que pasa es que no sigue en el proceso, NO la borres: ' +
      'descartar_candidato, que deja constancia. ' + AL_CONFIRMAR,
    ruta: ['DELETE', '/seleccion/api/candidatura/:id'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({ candidatura_id: CANDIDATURA }),
      required: ['candidatura_id'],
      additionalProperties: false,
    },
    preparar: prepararEliminar,
    ejecutar: ejecutarEliminar,
  },
  {
    nombre: 'alta_a_mano_ett',
    titulo: 'Alta a mano en la bolsa de la ETT',
    descripcion:
      'El «Alta a mano» de la ETT (Madrid o Barcelona): mete a una persona en la bolsa de la agencia como una fila de la ' +
      'tabla del correo escrita a mano, con todo obligatorio (nombre, apellidos, DNI/NIE con su letra, teléfono, correo, ' +
      'dirección, código postal y fecha de nacimiento). Entra en preselección con su tanda «Alta a mano». Antes dice si es ' +
      'nueva, si ya la conocíamos (vuelve) o si ya estaba; si ya trabaja aquí, no hace nada. La jornada, el turno y la ' +
      'entrevista, después. ' + AL_CONFIRMAR,
    ruta: ['POST', '/ett/api/alta-a-mano'],
    escribe: true,
    coste: 'bajo',
    entrada: {
      type: 'object',
      properties: conSede({
        nombre: texto(80, 'Nombre.'),
        apellidos: texto(120, 'Apellidos.'),
        dni: { type: 'string', minLength: 5, maxLength: 20, description: 'DNI o NIE con su letra.' },
        telefono: { type: 'string', pattern: '^\\+?[0-9 ().-]{9,20}$', description: 'Teléfono (9 cifras).' },
        correo: texto(120, 'Correo.'),
        direccion: texto(200, 'Dirección (calle, número, piso).'),
        codigo_postal: { type: 'string', pattern: '^[0-9]{5}$', description: 'Código postal: 5 cifras.' },
        fecha_nacimiento: { type: 'string', format: 'date', description: 'AAAA-MM-DD.' },
      }, true),
      required: ['sede', 'nombre', 'apellidos', 'dni', 'telefono', 'correo', 'direccion', 'codigo_postal', 'fecha_nacimiento'],
      additionalProperties: false,
    },
    preparar: prepararAltaAMano,
    ejecutar: ejecutarAltaAMano,
  },
  {
    nombre: 'importar_tabla_ett',
    titulo: 'Importar la tabla del correo de la ETT',
    descripcion:
      'Pega la tabla que manda la agencia por correo (Madrid o Barcelona), como «Pegar tabla del correo» de la ETT: cada ' +
      'fila con teléfono es un candidato de la bolsa, en una tanda nueva o en una que ya existe (tanda_id). El texto es la ' +
      'tabla tal cual, con las columnas separadas por TABULADORES y en el orden de la agencia (fecha, hora, jornada, turno, ' +
      'nombre, DNI, teléfono, dirección, CP, correo y, si las hay, alta, jornada, turno y zona). Antes de confirmar dice ' +
      'fila a fila quién es nuevo, quién vuelve, quién ya estaba (se le rellenan los datos que falten) y quién ya trabaja ' +
      'aquí (no se toca). Repetir la misma tabla no duplica a nadie. ' + AL_CONFIRMAR,
    ruta: ['POST', '/ett/api/importar'],
    escribe: true,
    coste: 'alto',
    entrada: {
      type: 'object',
      properties: conSede({
        texto: { type: 'string', minLength: 10, maxLength: 120000, description: 'La tabla del correo, con tabuladores entre columnas y una fila por línea.' },
        tanda_id: { type: ['integer', 'string'], pattern: '^[0-9]{1,12}$', description: 'Para añadirla a una tanda que ya existe (la agencia reenvía la tabla ampliada).' },
        referencia: texto(120, 'La referencia de la agencia para la tanda nueva.'),
        recibida: { type: 'string', format: 'date', description: 'Cuándo llegó el correo (AAAA-MM-DD). Por defecto, hoy.' },
      }, true),
      required: ['sede', 'texto'],
      additionalProperties: false,
    },
    preparar: prepararImportar,
    ejecutar: ejecutarImportar,
  },
];
