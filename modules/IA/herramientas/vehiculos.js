// ============================================================
// LAS HERRAMIENTAS DE LA IA: VEHÍCULOS (MCP, etapa 1, 14/12/2026)
// ============================================================
// Dos preguntas de administración y de tráfico, con lo que ya enseñan sus
// pantallas y nada más:
//
//   · quien_tenia_el_coche — la pantalla «¿Quién tenía el coche?» (llave propia,
//     '/quien-tenia-el-coche', que se da persona a persona). Una matrícula, un
//     día y una hora → lo que dice cada fuente y la propuesta de Multas.
//   · ficha_vehiculo — la ficha de Vehículos ('/vehiculos') y, si la persona
//     abre Mantenimientos, el semáforo de revisión y las citas del taller.
//
// LO QUE NO HACEN, a propósito:
//   · Ninguna abre puertas, bloquea motores ni manda órdenes: solo LEEN las
//     órdenes que ya quedaron apuntadas. Las puertas viven en otro sitio
//     (POST /puertas/api/orden) y aquí no se carga nada de eso.
//   · No le preguntan a Mapon en el momento: la IA no sale a ninguna API de
//     fuera (la regla de la ingesta) ni saca el punto del GPS de una persona.
//     quienCoche.consultar lleva para eso la opción `enVivo: false` (la pantalla
//     sigue preguntando, como siempre).
//   · No dicen POR QUÉ alguien no trabajaba si es salud o disciplina: el
//     cuadrante de «¿Quién tenía el coche?» enseña el motivo de la ausencia
//     («Baja médica», «Suspendido»…) y para saber quién llevaba el coche basta
//     con «no trabajaba ese día». Las vacaciones, los asuntos propios, la
//     libranza y el permiso retribuido sí se dicen: explican el relevo.
//   · Ni teléfonos (los de las citas del taller), ni el texto del WhatsApp, ni
//     las notas libres del coche, ni ids internos, ni el unit_id de Mapon, ni
//     los km del GPS (km_gps_m no es el odómetro: el bueno es el del taller).
//
// SEDES. «¿Quién tenía el coche?» es solo Madrid (el servicio rechaza un coche
// de Barcelona). La ficha: Madrid para todo el que abre Vehículos y también
// Barcelona para quien la ve en su lista (acceso total o la llave
// '/vehiculos/sedes', el mismo criterio que vehiculos.controller.sedesDe). Al
// que no la ve, un coche de Barcelona se le contesta como si no existiera.
//
// EL RASTRO de quién consultó lo deja el núcleo (ia_llamada, una fila por
// llamada): aquí no se escribe nada, que esto corre en solo lectura.
'use strict';

const { fallo, dia, hoyMadrid } = require('./apoyo');
const quienCoche = require('../../Administracion/quienCoche.service');
const vehiculos = require('../../Vehiculos/vehiculos.service');
const taller = require('../../Vehiculos/taller.service');
const facturas = require('../../Vehiculos/facturas.service');
const calendario = require('../../../services/calendario');

const SEDE_MADRID = facturas.SEDE_POR_DEFECTO;

// ── Ayudas ──────────────────────────────────────────────────────────────────

const normMat = m => String(m || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const p2 = n => String(n).padStart(2, '0');
const num = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
/** Un texto que viene de la base, con tope: una fila no puede hinchar la respuesta. */
const corto = (s, max = 240) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Un DATE de PostgreSQL (llega como Date a medianoche LOCAL) → AAAA-MM-DD. Nunca toISOString. */
function diaDeFecha(v) {
  if (v == null || v === '') return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : `${v.getFullYear()}-${p2(v.getMonth() + 1)}-${p2(v.getDate())}`;
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(v));
  return m ? m[1] : null;
}

/** Un instante (timestamptz) → el día en Madrid, AAAA-MM-DD. */
function diaMadridDe(v) {
  if (v == null || v === '') return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : hoyMadrid(d);
}

// ── ¿Quién tenía el coche? ──────────────────────────────────────────────────

// Los motivos de ausencia que se dicen tal cual (en minúsculas, como los escribe
// quienCoche). Los demás —baja médica, paternidad o maternidad, suspensiones…—
// salen como «No trabajaba ese día» a secas. Lista BLANCA: un motivo nuevo del
// catálogo no se cuela hasta que alguien decida que se puede decir.
const AUSENCIAS_QUE_SE_DICEN = new Set([
  'vacaciones', 'asuntos propios', 'libranza excepcional', 'permiso retribuido',
  'baja en la empresa', 'libraba o lo relevaron',
]);
const sinMotivoSensible = texto => String(texto || '').replace(/No trabajaba ese día: ([^.]*)/g,
  (todo, motivo) => (AUSENCIAS_QUE_SE_DICEN.has(motivo.trim().toLowerCase()) ? todo : 'No trabajaba ese día'));

// Un fallo de una fuente lleva el mensaje interno (puede llevar SQL): a la IA
// solo le llega que esa fuente salió incompleta.
const sinDetalleDeError = nota => String(nota || '').replace(/: no se pudo leer \(.*\)\.?$/, ': no se pudo leer.');

/**
 * Las filas de una fuente, recortadas: primero las que cubren la hora
 * consultada, luego las más cercanas a ella; y se devuelven en su orden.
 */
function filasDe(filas, max, ts) {
  const lista = (Array.isArray(filas) ? filas : []).map((f, i) => ({ f, i }));
  const lejos = f => (Number.isFinite(Number(f.desdeTs)) ? Math.abs(Number(f.desdeTs) - ts) : Infinity);
  const elegidas = lista.slice()
    .sort((a, b) => (b.f.ahora === true) - (a.f.ahora === true) || lejos(a.f) - lejos(b.f) || a.i - b.i)
    .slice(0, max)
    .sort((a, b) => a.i - b.i);
  return {
    filas: elegidas.map(({ f }) => ({
      cuando: corto(f.cuando, 60), quien: corto(f.quien, 120), que: corto(sinMotivoSensible(f.que)),
      aEsaHora: f.ahora === true, despues: f.despues === true,
    })),
    total: lista.length,
    recortada: lista.length > max,
  };
}

/** La sección de una fuente, con su lista blanca. Fuera: icono, mapa, la posición del GPS, el error interno. */
function fuenteDe(s, max, ts) {
  const notas = (s.notas || []).filter(n => !/Posición del GPS/i.test(n)).map(n => corto(sinMotivoSensible(n), 300));
  if (s.error) notas.push('No se pudo leer todo de esta fuente: puede faltar algo.');
  const { filas, total, recortada } = filasDe(s.filas, max, ts);
  return { id: s.id, titulo: s.titulo, resumen: corto(sinMotivoSensible(s.resumen), 400), notas, incompleta: !!s.error, filas, total, recortada };
}

function propuestaDe(p) {
  if (!p) return null;
  return {
    dudosa: !!p.dudosa,
    motivo: p.motivo || null,
    propuesto: p.propuesto ? p.propuesto.nombre : null,
    candidatos: (p.candidatos || []).map(c => ({
      nombre: c.nombre,
      fuentes: (c.fuentes || []).map(x => ({ fuente: x.fuente, texto: corto(x.texto, 300) })),
    })),
    titular: p.titular ? { nombre: p.titular.nombre, texto: corto(p.titular.texto, 300) } : null,
    notas: (p.notas || []).map(n => corto(sinDetalleDeError(n), 300)),
  };
}

const quienTeniaElCoche = {
  nombre: 'quien_tenia_el_coche',
  titulo: '¿Quién tenía el coche?',
  descripcion:
    'Dice quién pudo llevar un coche de MADRID a una hora concreta (para multas, daños o reclamaciones). '
    + 'Cruza BOLT, el cuadrante (y si cada planificado abrió turno en el bot), los turnos del bot, las órdenes de puertas y motor ya registradas, '
    + 'los trayectos de Mapon GUARDADOS y sus zonas, los repostajes y los excesos de velocidad, en una ventana de 12 h antes y 3 h después. '
    + 'Arriba da la misma propuesta que Multas: «propuesto» es la persona solo si las fuentes coinciden; si «dudosa» es true (relevo cerca, '
    + 'fuentes que no coinciden o ninguna sabe), propuesto es null y NO debes afirmar quién conducía: cuenta lo que dice cada fuente. '
    + 'Los titulares del cuadrante no prueban quién lo llevaba. Pide la matrícula, el día (AAAA-MM-DD) y la hora (hh:mm, hora de Madrid; no futura). '
    + 'No pregunta a Mapon en el momento (sin direcciones, paradas ni punto GPS: para eso, el enlace «pantalla» del ERP), '
    + 'no abre puertas ni manda órdenes. Un coche de Barcelona se rechaza.',
  ruta: ['GET', '/quien-tenia-el-coche/api/consulta'],
  // Unas veinte consultas por llamada, y la frescura de BOLT recorre fv_tramo entera.
  coste: 'alto',
  entrada: {
    type: 'object',
    properties: {
      matricula: { type: 'string', minLength: 4, maxLength: 15, description: 'Matrícula del coche (se quitan espacios y guiones). Solo flota de Madrid.' },
      fecha: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$', description: 'Día de la consulta, AAAA-MM-DD, desde 2020-01-01.' },
      hora: { type: 'string', pattern: '^\\d{1,2}:\\d{2}$', description: 'Hora de Madrid, hh:mm. No puede ser futura.' },
      max_filas_por_fuente: {
        type: 'integer', minimum: 1, maximum: 20, default: 15,
        description: 'Tope de filas por fuente (15 por defecto). Siempre van las que cubren esa hora y luego las más cercanas.',
      },
    },
    required: ['matricula', 'fecha', 'hora'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const fecha = dia(args.fecha, 'fecha');
    const hora = String(args.hora || '').trim();
    const max = Math.min(20, Math.max(1, Number(args.max_filas_por_fuente) || 15));
    let r;
    try {
      r = await quienCoche.consultar({ matricula: args.matricula, fecha, hora }, { usuarioId: quien && quien.usuarioId }, { enVivo: false });
    } catch (e) {
      // Los de la entrada y los de «no existe» o «es de Barcelona» llevan status
      // 400/404 y un texto para la persona: se le pasan tal cual. El resto, no.
      if (e && e.status && e.status < 500) throw fallo(e.message);
      throw e;
    }
    const [h, m] = r.consulta.hora.split(':').map(Number);
    const ts = Math.floor(calendario.instante(r.consulta.fecha, h * 60 + m).getTime() / 1000);
    const c = r.coche || {};
    return {
      consulta: { matricula: r.consulta.matricula, fecha: r.consulta.fecha, hora: r.consulta.hora, ventana: r.consulta.ventana },
      coche: {
        matricula: c.matricula, modelo: c.marca || null,
        enVehiculos: !!c.enFlota, enBolt: !!c.enBolt, conMapon: !!c.conMapon,
        dadoDeBajaEl: c.baja || null,
        estadoEseDia: c.estado ? { etiqueta: c.estado.etiqueta, desde: c.estado.desde || null } : null,
      },
      turno: r.turno ? {
        dia: r.turno.dia, turno: r.turno.turno, texto: r.turno.texto,
        cercaDeUnRelevo: !!r.turno.cambio, minutosAlRelevo: r.turno.minutosAlCambio, relevoALas: r.turno.cambioA,
      } : null,
      propuesta: propuestaDe(r.propuesta),
      ultimoQueSeSabe: (r.ultimos || []).map(u => ({ fuente: u.fuente, quien: u.quien, texto: corto(u.texto, 200) })),
      fuentes: (r.secciones || []).map(s => fuenteDe(s, max, ts)),
      avisos: [
        'Sin consulta en vivo a Mapon: sin direcciones, paradas ni punto GPS. Los trayectos de Mapon son los guardados.',
        'La propuesta no es una prueba: si es dudosa, no se afirma quién conducía.',
      ],
      // La pantalla, con la misma consulta: ahí están el mapa y el justificante en PDF.
      pantalla: `/quien-tenia-el-coche?matricula=${encodeURIComponent(r.consulta.matricula)}&fecha=${r.consulta.fecha}&hora=${encodeURIComponent(r.consulta.hora)}`,
    };
  },
};

// ── La ficha de un coche ────────────────────────────────────────────────────

const ROL_PLAZA = { FIJO: 'fijo', CT: 'correturnos' };
const SEMAFORO = Object.fromEntries((taller.ESTADOS || []).map(e => [e.codigo, e.etiqueta]));

/** Las sedes que ve quien pregunta en Vehículos: Barcelona, con acceso total o '/vehiculos/sedes'. */
async function sedesQueVe(quien) {
  const todas = !!(quien && (quien.accesoTotal || await quien.puede('/vehiculos/sedes')));
  return facturas.sedesDe({ todasLasSedes: todas });
}

/** De las fichas con esa matrícula, la viva; si no hay viva, la última que se dio de baja. */
function laQueManda(filas) {
  return filas.slice().sort((a, b) => {
    if ((a.baja_at == null) !== (b.baja_at == null)) return a.baja_at == null ? -1 : 1;
    const ba = a.baja_at ? new Date(a.baja_at).getTime() : 0, bb = b.baja_at ? new Date(b.baja_at).getTime() : 0;
    return bb - ba || Number(b.id) - Number(a.id);
  })[0];
}

function tallerDe(t) {
  return {
    semaforo: t.estado, semaforoTexto: SEMAFORO[t.estado] || t.estado,
    odometroKm: num(t.odometro), odometroFuente: t.odometroFuente || null, odometroLeidoEl: t.odometroAt || null,
    intervaloKm: num(t.intervalo),
    ultimaRevision: t.revisionKm == null && !t.revisionFecha ? null
      : { km: num(t.revisionKm), fecha: diaDeFecha(t.revisionFecha), taller: t.revisionTaller || null },
    kmDesdeLaRevision: num(t.desde), kmQueQuedan: num(t.restan), diasQueQuedan: num(t.dias), kmAlDia: num(t.kmDia),
  };
}

function citaDe(c) {
  return {
    fecha: c.fecha, hora: c.hora || null, estado: c.estadoEtiqueta || c.estado,
    turno: c.turno || null,
    lleva: c.responsable ? { nombre: c.responsable.nombre, rol: ROL_PLAZA[c.responsable.rol] || c.responsable.rol || null } : null,
    confirmacion: c.confirmacionEtiqueta || null,
    avisadoEl: c.aviso_at || null,
    cambioDeConductor: !!c.cambioDeConductor,
    deAgenda: !!c.agenda,
  };
}

const fichaVehiculo = {
  nombre: 'ficha_vehiculo',
  titulo: 'La ficha de un coche',
  descripcion:
    'Devuelve la ficha de un coche por su matrícula: sede, zona, estado (operativo, en taller, siniestro… o dado de baja) y su historial reciente, '
    + 'ITV y seguro (fecha y días que faltan; negativos = caducado), piezas en mal estado y los titulares de sus plazas (fijos y correturnos). '
    + 'Si la persona abre Mantenimientos, añade el semáforo de revisión por km (odómetro bueno, km desde la última revisión apuntada A MANO, '
    + 'km y días que le quedan) y las citas del taller pendientes con quién lo lleva ese día; y los últimos mantenimientos. '
    + 'Los titulares NO son necesariamente quien lo conduce hoy (para eso, quien_tenia_el_coche). Una revisión que solo está en una factura no '
    + 'reinicia el semáforo. Madrid para todos; Barcelona solo para quien la ve en Vehículos, y allí el estado «Baja» sin fecha de baja es la '
    + 'convención de la sede, no que el coche esté dado de baja. Solo lee: no cambia estados, no apunta mantenimientos, no pone citas ni abre el coche.',
  ruta: ['GET', '/vehiculos/api/ficha/:id'],
  coste: 'bajo',
  entrada: {
    type: 'object',
    properties: {
      matricula: { type: 'string', minLength: 4, maxLength: 15, description: 'Matrícula del coche (se quitan espacios y guiones). Si hay una ficha viva y otras de baja, manda la viva.' },
      ultimos_mantenimientos: {
        type: 'integer', minimum: 0, maximum: 20, default: 5,
        description: 'Cuántos mantenimientos devolver, del más reciente al más antiguo (5 por defecto, 20 como mucho; 0 = ninguno). Sin el detalle de piezas.',
      },
    },
    required: ['matricula'],
    additionalProperties: false,
  },
  async ejecutar(args, quien) {
    const mat = normMat(args.matricula);
    if (mat.length < 4) throw fallo('Escribe la matrícula entera (4 caracteres o más)');
    const nMant = args.ultimos_mantenimientos == null ? 5 : Math.min(20, Math.max(0, Number(args.ultimos_mantenimientos) || 0));
    const sedes = await sedesQueVe(quien);

    // La lista busca con LIKE: aquí se queda la exacta, en las sedes que ve.
    const filas = (await vehiculos.listar({ busca: mat, sedes, incluirBajas: true })).filter(f => normMat(f.matricula) === mat);
    if (!filas.length) {
      throw fallo(`La matrícula ${mat} no está en Vehículos${sedes.length === 1 ? ' (con tus permisos ves la flota de Madrid)' : ''}`);
    }
    const fila = laQueManda(filas);
    const id = Number(fila.id);
    const f = await vehiculos.ficha(id);
    if (!f) throw fallo(`La matrícula ${mat} no está en Vehículos`);

    const sede = f.sede || fila.sede || SEDE_MADRID;
    const deBaja = f.baja_at != null;
    // Un coche de otra sede lleva «B» (Baja) para que el planificador de Madrid no
    // lo ofrezca (db/173): no es su estado (como taller.repo.pintar).
    const convencionB = sede !== SEDE_MADRID && !deBaja && f.estado_operativo === 'B';
    const notas = [];
    if (convencionB) {
      notas.push('Coche de Barcelona: el estado «Baja» de Vehículos es la convención de la sede para que el planificador de Madrid no lo ofrezca; no quiere decir que esté dado de baja.');
    }
    if (filas.length > 1) notas.push(`Hay ${filas.length} fichas con esta matrícula: sale la ${fila.baja_at == null ? 'viva' : 'última dada de baja'}.`);

    const historial = (f.historialEstado || [])
      .filter(h => !(sede !== SEDE_MADRID && h.estado_codigo === 'B'))
      .slice(0, 5)
      .map(h => ({ etiqueta: h.etiqueta || h.estado_codigo, desde: diaDeFecha(h.desde), hasta: diaDeFecha(h.hasta) }));

    const plazas = f.plazas || [];
    const titulares = plazas.filter(p => p.conductor_id != null && p.conductor)
      .map(p => ({ turno: p.turno, rol: ROL_PLAZA[p.rol] || p.rol, conductor: p.conductor, desde: diaDeFecha(p.desde) }));

    // El taller: la ficha de Mantenimientos de su sede, si la persona la abre.
    // Madrid pide '/taller'; la de Barcelona no lleva llave (la abre quien ya
    // ve el coche). De baja o de otra sede, taller.ficha no lo abre: sin sección.
    let tallerFicha = null, citas = [];
    const rutaTaller = sede === SEDE_MADRID ? `/taller/api/ficha/${id}` : `/barcelona/mantenimientos/api/ficha/${id}`;
    if (deBaja) notas.push('Dado de baja: sin semáforo del taller ni citas.');
    else if (!(quien && (quien.accesoTotal || await quien.puede(rutaTaller)))) {
      notas.push('Sin la llave de Mantenimientos: sin semáforo de revisión ni citas del taller.');
    } else {
      try {
        const t = await taller.ficha(id, { sedes: [sede] });
        tallerFicha = tallerDe(t);
        citas = (t.citas || []).map(citaDe);
      } catch (e) {
        console.error(`⚠️  [IA · ficha_vehiculo] taller de ${mat}: ${e.message}`);
        notas.push('No se pudo leer el semáforo del taller de este coche.');
      }
    }

    let mantenimientos = null;
    if (Array.isArray(f.mantenimientos)) {
      const todos = f.mantenimientos;
      mantenimientos = {
        filas: todos.slice(0, nMant).map(x => ({
          fecha: diaDeFecha(x.fecha), km: num(x.km), tipo: x.tipoEtiqueta || x.tipo, origen: x.origen || null,
          taller: x.taller || null, descripcion: x.descripcion ? corto(x.descripcion, 200) : null, costeSinIva: num(x.coste),
        })),
        total: todos.length,
        recortada: todos.length > nMant,
      };
    } else notas.push('No se pudieron leer los mantenimientos de este coche.');

    return {
      matricula: f.matricula, modelo: f.marca_modelo || null, anio: num(f.anio), sede, zona: f.zona || null,
      estado: convencionB ? null : {
        etiqueta: f.estado_etiqueta || f.estado_operativo, operativo: fila.es_operativo == null ? null : !!fila.es_operativo,
      },
      dadoDeBajaEl: diaMadridDe(f.baja_at),
      historialEstado: historial,
      itv: { caduca: diaDeFecha(f.itv_caduca), dias: num(fila.dias_itv) },
      seguro: { caduca: diaDeFecha(f.seguro_caduca), dias: num(fila.dias_seguro), aseguradora: f.aseguradora || null },
      piezas: { enMalEstado: num(fila.piezas_mal) || 0, paraCambiar: num(fila.piezas_cambio) || 0 },
      conMapon: (f.enlaces || []).some(e => e.sistema === 'mapon'),
      titulares,
      plazasLibres: plazas.filter(p => p.conductor_id == null).length,
      taller: tallerFicha,
      citasPendientes: citas,
      mantenimientos,
      notas,
    };
  },
};

module.exports = [quienTeniaElCoche, fichaVehiculo];
