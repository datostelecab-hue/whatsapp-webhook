// ============================================================
// LA IA · COLABORACIÓN (asistentes de IA, etapa 2: la IA prepara, la persona confirma)
// ============================================================
// Las herramientas de modules/IA/herramientas/colaboracion_cambios.js, llamadas
// directamente con un «quien» inventado y datos de fábrica, como las llama el
// núcleo:
//   · preparar(args) dentro del contexto de SOLO LECTURA (la guarda de
//     services/db pilla cualquier escritura escondida) y, además, comprobando en
//     la propia base que la transacción no escribió nada; el resumen, de una
//     frase y sin teléfonos; los datos, JSON puro.
//   · ejecutar(datos) dentro del contexto firmado (sin solo lectura), como tras
//     la confirmación: el efecto en la base, firmado con la persona (el libro de
//     auditoría en las tablas vigiladas, su columna de autor en las demás).
//   · Las reglas de cada pantalla (quién puede, motivos, plazos, la ventana de
//     WhatsApp…), los casos de error y que lo que cambió entre preparar y
//     confirmar hace fallar a ejecutar con el error del servicio.
//   · Que nada sale fuera de verdad: las notificaciones al móvil, apuntadas en
//     vez de mandadas; el WhatsApp, frenado por el cortafuegos de MODO_PRUEBAS
//     (comprobado: con un fetch que revienta si algo se escapa).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, before, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const push = require('../services/notificacionesPush');
const contadores = require('../services/contadores');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const tablero = require('../services/tablero');
const calendario = require('../services/calendario');
const avisos = require('../services/avisos');
const libro = require('../services/libro');
const modoPruebas = require('../services/modoPruebas');
const envios = require('../services/whatsapp');
const chat = require('../modules/Chat/chat.service');
const tarjetas = require('../modules/Ticketera/tarjetas');
const familia = require('../modules/IA/herramientas/colaboracion_cambios');
const { validar, comprobarEsquema } = require('../modules/IA/validarEntrada');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

// ── Lo que sale fuera, frenado y apuntado ───────────────────────────────────

// Nada puede salir a la red: un fetch que revienta, y ENCIMA el cortafuegos de
// MODO_PRUEBAS, que es lo que frena el WhatsApp de verdad. Si el cortafuegos
// dejara pasar un envío, la prueba fallaría aquí.
const fetchDeVerdad = global.fetch;
const salidas = [];
before(() => {
  global.fetch = async url => { salidas.push(String(url)); throw new Error(`Una petición se ha escapado a la red: ${url}`); };
  modoPruebas.instalarCortafuegos();
});
process.on('exit', () => { global.fetch = fetchDeVerdad; });

// Las notificaciones al móvil, apuntadas en vez de mandadas.
let enviadas = [];
const enviarPush = push.enviar;
beforeEach(() => {
  chat.olvidar();
  enviadas = [];
  push.enviar = async (ids, aviso) => { enviadas.push({ ids: [...ids].map(Number).sort((a, b) => a - b), ...aviso }); return {}; };
});
afterEach(async () => {
  await chat.esperarPendientes();
  push.enviar = enviarPush;
  contadores.olvidar();
});

// Un tipo de tarjeta de las colas (se cierra en su origen) y dos tipos de aviso.
tablero.registrarTipo('cola_prueba_ia', { etiqueta: 'J por aprobar', cierreManual: false, abrir: 'Abrir la J' });
avisos.registrarTipo('prueba_ia_taller', { etiqueta: 'Cita del taller (prueba)', modulo: 'taller' });
avisos.registrarTipo('prueba_ia_salud', { etiqueta: 'Vuelve de baja médica (prueba)', modulo: 'ausencias' });

// ── Ayudas ──────────────────────────────────────────────────────────────────

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `existe ${nombre}`);
  return h;
};

/** El «quien» que el núcleo le pasa a una herramienta, con las llaves de esa persona. */
function quienDe(u, { rol = 'oficina', claves = [], accesoTotal = false } = {}) {
  const tiene = new Set(claves);
  return {
    usuarioId: Number(u.id), nombre: `${u.nombre} ${u.apellidos}`, rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const c = permisos.claveDeRuta(path, metodo);
      return !c || tiene.has(c);
    },
  };
}

/** Lo que ha escrito ya esta transacción (filas metidas, cambiadas o borradas). */
async function escrituras(consulta) {
  const r = await consulta('SELECT COALESCE(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint AS n FROM pg_stat_xact_user_tables');
  return Number(r.rows[0].n);
}

/** Los argumentos como los deja el núcleo: validados y con sus valores por defecto. */
function argumentos(h, args) {
  const v = validar(h.entrada, args);
  if (!v.ok) throw Object.assign(new Error(v.error), { deValidar: true });
  return v.valor;
}

/** PREPARAR, como el núcleo: en solo lectura. Y sin escribir nada. */
async function preparar(consulta, nombre, args, quien) {
  const h = herramienta(nombre);
  assert.equal(h.escribe, true, `${nombre} es de las que escriben`);
  const antes = await escrituras(consulta);
  const p = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
    () => h.preparar(argumentos(h, args), quien));
  assert.equal(await escrituras(consulta), antes, `${nombre}: preparar no escribe nada`);
  assert.equal(typeof p.resumen, 'string');
  assert.ok(p.resumen.length >= 20 && p.resumen.length <= 300, `${nombre}: el resumen es una frase de hasta 300 (${p.resumen.length}): ${p.resumen}`);
  assert.ok(!/\d{9,}/.test(p.resumen.replace(/\s/g, '')), `${nombre}: sin teléfonos en el resumen: ${p.resumen}`);
  assert.deepEqual(JSON.parse(JSON.stringify(p.datos)), p.datos, `${nombre}: los datos son JSON puro`);
  if (p.detalle != null) assert.deepEqual(JSON.parse(JSON.stringify(p.detalle)), p.detalle, `${nombre}: el detalle es JSON puro`);
  return p;
}

/** EJECUTAR, como tras la confirmación: con los datos tal como vuelven de ia_propuesta. */
function ejecutar(nombre, p, quien) {
  const h = herramienta(nombre);
  const datos = JSON.parse(JSON.stringify(p.datos));
  return contexto.correr({
    usuarioId: quien.usuarioId, origen: `ia · ${nombre}`.slice(0, 40),
    motivo: 'Pedido a la IA (prueba) y confirmado por la persona (chat) · propuesta 1',
  }, () => h.ejecutar(datos, quien));
}

/** Una de LEER, como la llama el núcleo: en solo lectura y sin escribir nada. */
async function usar(consulta, nombre, args, quien) {
  const h = herramienta(nombre);
  assert.ok(!h.escribe, `${nombre} es de leer`);
  const antes = await escrituras(consulta);
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true },
    () => h.ejecutar(argumentos(h, args), quien));
  assert.equal(await escrituras(consulta), antes, `${nombre} no escribe nada`);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r, `${nombre} devuelve un objeto plano`);
  return r;
}

const paraLaIA = re => e => {
  assert.equal(e && e.paraLaIA, true, `un error para la IA (llegó: ${e && e.message})`);
  assert.match(e.message, re);
  return true;
};

/** Quién firmó en el libro el último cambio de un registro de una tabla vigilada. */
async function firmaDelLibro(consulta, tabla, registro) {
  const r = await consulta(`SELECT usuario_id, origen FROM auditoria WHERE tabla = $1 AND registro = $2 ORDER BY id DESC LIMIT 1`,
    [tabla, String(registro)]);
  assert.ok(r.rows[0], `el libro tiene el cambio de ${tabla} ${registro}`);
  return { usuarioId: Number(r.rows[0].usuario_id), origen: r.rows[0].origen };
}
/** El libro firma con la persona, desde su pantalla o desde la IA. */
async function firmadoPor(consulta, tabla, registro, u, origenDeSuPantalla) {
  const f = await firmaDelLibro(consulta, tabla, registro);
  assert.equal(f.usuarioId, Number(u.id), `${tabla} ${registro}: firmado con la persona`);
  assert.ok(f.origen === origenDeSuPantalla || /^ia · /.test(f.origen), `${tabla} ${registro}: origen «${f.origen}»`);
}

const dmy = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** La gente de la oficina: Ignacio reparte las tareas; los demás, no. */
async function oficina({ fabrica, consulta }) {
  const ignacio = await fabrica.usuario({ nombre: 'Ignacioia' });
  const laura = await fabrica.usuario({ nombre: 'Lauraia' });
  const diana = await fabrica.usuario({ nombre: 'Dianaia' });
  const otra = await fabrica.usuario({ nombre: 'Otraia' });
  await consulta('INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, $2, FALSE, $1)', [ignacio.id, 'tareas_asigna']);
  return { ignacio, laura, diana, otra, I: quienDe(ignacio), L: quienDe(laura), D: quienDe(diana), O: quienDe(otra) };
}

async function ticket(consulta, { subtipo = 'INCIDENCIA_NOMINA', nombre = 'Persona Ficticia' } = {}) {
  const n = Math.floor(Math.random() * 1e6);
  const r = await consulta(
    `INSERT INTO ticket (codigo, origen, area_codigo, subtipo_codigo, nombre, descripcion, estado)
     VALUES ($1, 'soporte', 'RRHH', $2, $3, 'Me falta un día', 'pendiente') RETURNING id, codigo`,
    [`RH-IA-${n}`, subtipo, nombre]);
  return { id: Number(r.rows[0].id), codigo: r.rows[0].codigo };
}

const tarea = async (consulta, id) => (await consulta('SELECT * FROM tarea WHERE id = $1', [id])).rows[0];

/** Un usuario con el rol de conductor (la base de pruebas no trae ese rol: se pone en la transacción del test). */
async function usuarioConductor({ consulta, fabrica }, nombre) {
  await consulta(`INSERT INTO rol (codigo, etiqueta) SELECT 'conductor', 'Conductor'
                   WHERE NOT EXISTS (SELECT 1 FROM rol WHERE codigo = 'conductor')`);
  return fabrica.usuario({ nombre, rol: 'conductor' });
}

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: bien formada, con la llave de su pantalla y diciendo que se confirma', () => {
  const escriben = ['crear_tarea', 'asignar_tarea', 'reasignar_tarea', 'cambiar_plazo_tarea', 'mover_tarea', 'comentar_tarea',
    'cerrar_tarea', 'anular_tarea', 'colaborador_tarea', 'mandar_mensaje_chat', 'convertir_mensaje_en_tarea', 'resolver_aviso',
    'marcar_no_saldra', 'quitar_no_saldra', 'apuntar_llamada', 'apuntar_llamada_incorporacion', 'apuntar_llamada_cita_taller',
    'marcar_traza_slack', 'contestar_whatsapp', 'mandar_plantilla_whatsapp'];
  const leen = ['buscar_companero', 'carga_del_equipo', 'mis_canales_chat', 'mis_avisos', 'plantillas_whatsapp'];
  assert.deepEqual(familia.filter(h => h.escribe).map(h => h.nombre).sort(), [...escriben].sort());
  assert.deepEqual(familia.filter(h => !h.escribe).map(h => h.nombre).sort(), [...leen].sort());
  const llave = h => permisos.claveDeRuta(h.ruta[1], h.ruta[0]);
  for (const h of familia) {
    comprobarEsquema(h.entrada, h.nombre);
    assert.equal(h.entrada.additionalProperties, false, `${h.nombre}: no admite argumentos de más`);
    assert.ok(h.descripcion.length > 150, `${h.nombre}: se explica`);
    if (h.escribe) {
      assert.equal(h.ruta[0], 'POST', `${h.nombre}: la ruta de ESCRIBIR de su pantalla`);
      assert.equal(typeof h.preparar, 'function');
      assert.match(h.descripcion, /Prepara el cambio: no se hace hasta que la persona lo confirma\./);
    } else {
      assert.equal(h.ruta[0], 'GET');
      assert.equal(h.preparar, undefined);
    }
    const esperada = /_whatsapp$/.test(h.nombre) ? (h.escribe ? '/whatsapp/escribir' : '/whatsapp')
      : ['marcar_no_saldra', 'quitar_no_saldra', 'apuntar_llamada', 'apuntar_llamada_incorporacion', 'apuntar_llamada_cita_taller',
        'marcar_traza_slack'].includes(h.nombre) ? '/control' : null;
    assert.equal(llave(h), esperada, `${h.nombre}: la llave de su pantalla`);
  }
  // Lo que la descripción tiene que decir de lo que sale fuera.
  assert.match(herramienta('mandar_plantilla_whatsapp').descripcion, /CUESTA DINERO/);
  assert.match(herramienta('contestar_whatsapp').descripcion, /gratis/);
});

// ── El tablero ──────────────────────────────────────────────────────────────

test('crear_tarea: prepara sin escribir; al confirmar la crea la persona, con el plazo que vio, y avisa a quien la hace', () => conBase(async h => {
  const g = await oficina(h);
  const cal = await calendario.de('madrid');
  const vence = cal.sumarDiasHabiles(calendario.hoy(), 3);

  const p = await preparar(h.consulta, 'crear_tarea', { titulo: 'Revisar las facturas del taller', responsable: 'dianaia', plazo_dias: 3 }, g.L);
  assert.equal(p.resumen, `Crear la tarea «Revisar las facturas del taller» para Dianaia De Prueba, con plazo hasta el ${dmy(vence)} (3 días hábiles); le llega una notificación al móvil.`);
  assert.deepEqual(p.datos, { titulo: 'Revisar las facturas del taller', descripcion: null, responsableId: g.diana.id, venceEl: vence });
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM tarea')).rows[0].n, 0, 'preparar no la crea');
  assert.deepEqual(enviadas, [], 'ni avisa a nadie');

  const r = await ejecutar('crear_tarea', p, g.L);
  const t = await tarea(h.consulta, r.tarea_id);
  assert.deepEqual([t.estado, Number(t.responsable_id), Number(t.creada_por), t.tipo], ['por_hacer', g.diana.id, g.laura.id, 'manual']);
  assert.equal((await h.consulta(`SELECT to_char(vence_el, 'YYYY-MM-DD') AS v FROM tarea WHERE id = $1`, [r.tarea_id])).rows[0].v, vence);
  assert.equal(r.enlace, `/tablero?tarjeta=${r.tarea_id}`);
  assert.deepEqual(enviadas.map(e => [e.ids, e.titulo]), [[[g.diana.id], 'Tienes una tarea nueva']]);
  await firmadoPor(h.consulta, 'tarea', r.tarea_id, g.laura, 'tablero');

  // Sin responsable, para quien la pide: sin notificación.
  enviadas = [];
  const propia = await preparar(h.consulta, 'crear_tarea', { titulo: 'Ordenar mis carpetas', vence_el: vence }, g.L);
  assert.match(propia.resumen, /^Crear una tarea para ti: «Ordenar mis carpetas», con plazo hasta el /);
  const rp = await ejecutar('crear_tarea', propia, g.L);
  assert.equal(Number((await tarea(h.consulta, rp.tarea_id)).responsable_id), g.laura.id);
  assert.deepEqual(enviadas, []);

  // Lo que la pantalla no deja, tampoco al preparar.
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: 'Sin plazo', responsable_id: g.diana.id }, g.L), paraLaIA(/Falta el plazo/));
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: '   ', responsable_id: g.diana.id, plazo_dias: 1 }, g.L), paraLaIA(/Ponle un título/));
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: 'Atrás', plazo_dias: 1, vence_el: '2020-01-02' }, g.L), paraLaIA(/anterior a hoy/));
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: 'X', responsable: 'Nadieconesenombre', plazo_dias: 1 }, g.L), paraLaIA(/No hay nadie en la oficina/));
  const conductor = await usuarioConductor(h, 'Conductoria');
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: 'X', responsable_id: conductor.id, plazo_dias: 1 }, g.L),
    paraLaIA(/no puede llevar tarjetas/));
  // Dos con el mismo nombre: se dice cuáles, con su id.
  await h.fabrica.usuario({ nombre: 'Dianaia', apellidos: 'Segunda' });
  await assert.rejects(preparar(h.consulta, 'crear_tarea', { titulo: 'X', responsable: 'Dianaia', plazo_dias: 1 }, g.L),
    paraLaIA(new RegExp(`casa con varias personas: .*\\(id ${g.diana.id}\\)`)));
  assert.match((await preparar(h.consulta, 'crear_tarea', { titulo: 'X', responsable: 'Dianaia Segunda', plazo_dias: 1 }, g.L)).resumen, /para Dianaia Segunda/);
}));

test('asignar_tarea y reasignar_tarea: solo quien reparte; la del ticket queda a su cargo; nada sin motivo', () => conBase(async h => {
  const g = await oficina(h);
  const tk = await ticket(h.consulta);
  assert.equal(await tarjetas.deNuevos(), 1);
  const [card] = await tablero.listar(g.ignacio.id, { vista: 'pendientes' });
  assert.equal(card.estado, 'por_asignar');

  // Quien no la ve: como si no existiera. Quien la ve sin repartir: no puede.
  await assert.rejects(preparar(h.consulta, 'asignar_tarea', { id: card.id, responsable_id: g.diana.id, plazo_dias: 2 }, g.L),
    paraLaIA(/no existe o no es de las que puedes ver/));

  const p = await preparar(h.consulta, 'asignar_tarea', { id: card.id, responsable: 'Dianaia', plazo_dias: 2 }, g.I);
  assert.match(p.resumen, new RegExp(`^Asignar la tarea ${card.id} \\(«.+»\\) a Dianaia De Prueba, con plazo hasta el \\d{2}/\\d{2}/\\d{4} \\(2 días hábiles\\); el ticket queda a su cargo; le llega una notificación al móvil\\.$`));
  assert.equal((await tarea(h.consulta, card.id)).estado, 'por_asignar', 'preparar no la toca');
  await ejecutar('asignar_tarea', p, g.I);
  const t = await tarea(h.consulta, card.id);
  assert.deepEqual([t.estado, Number(t.responsable_id), Number(t.asignada_por)], ['por_hacer', g.diana.id, g.ignacio.id]);
  assert.equal(Number((await h.consulta('SELECT responsable_id FROM ticket WHERE id = $1', [tk.id])).rows[0].responsable_id), g.diana.id,
    'el ticket, a cargo de Diana');
  assert.deepEqual(enviadas.map(e => [e.ids, e.titulo]), [[[g.diana.id], 'Te han asignado una tarea']]);
  await firmadoPor(h.consulta, 'tarea', card.id, g.ignacio, 'tablero');

  // Ya no está por asignar.
  await assert.rejects(preparar(h.consulta, 'asignar_tarea', { id: card.id, responsable_id: g.laura.id, plazo_dias: 2 }, g.I),
    paraLaIA(/Ya no está por asignar: está por hacer/));

  // Reasignar: solo quien reparte, con motivo, a otra persona.
  await assert.rejects(preparar(h.consulta, 'reasignar_tarea', { id: card.id, responsable_id: g.laura.id, motivo: 'Se va de vacaciones' }, g.D),
    paraLaIA(/Solo quien reparte las tarjetas puede reasignarla/));
  await assert.rejects(preparar(h.consulta, 'reasignar_tarea', { id: card.id, responsable_id: g.diana.id, motivo: 'Por probar' }, g.I),
    paraLaIA(/Ya la lleva esa persona/));
  await assert.rejects(preparar(h.consulta, 'reasignar_tarea', { id: card.id, responsable_id: g.laura.id, motivo: '  a  ' }, g.I),
    paraLaIA(/Di por qué se reasigna/));
  enviadas = [];
  const r = await preparar(h.consulta, 'reasignar_tarea', { id: card.id, responsable: 'Lauraia', motivo: 'Diana se va de vacaciones' }, g.I);
  assert.match(r.resumen, /de Dianaia De Prueba a Lauraia De Prueba \(motivo: «Diana se va de vacaciones»\); se avisa a los dos\.$/);
  await ejecutar('reasignar_tarea', r, g.I);
  assert.equal(Number((await tarea(h.consulta, card.id)).responsable_id), g.laura.id);
  assert.deepEqual(enviadas.map(e => e.ids), [[g.laura.id, g.diana.id].sort((a, b) => a - b)]);
}));

test('mover, comentar, cambiar el plazo y anular: las reglas de la pantalla, y si algo cambia antes de confirmar, falla', () => conBase(async h => {
  const g = await oficina(h);
  const t = await tablero.crear(g.laura.id, { titulo: 'Preparar el cierre', responsableId: g.diana.id, plazoDias: 2 });
  enviadas = [];

  // Mover: quien la lleva; bloquearla pide motivo y avisa a quien reparte.
  await assert.rejects(preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'en_curso' }, g.O), paraLaIA(/no existe o no es de las que puedes ver/));
  await assert.rejects(preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'en_curso' }, g.L), paraLaIA(/Solo quien la lleva/));
  await assert.rejects(preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'por_hacer' }, g.D), paraLaIA(/ya está «Por hacer»/));
  await assert.rejects(preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'bloqueada' }, g.D), paraLaIA(/Di qué la bloquea/));
  const m = await preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'bloqueada', motivo: 'Falta el justificante' }, g.D);
  assert.equal(m.resumen, `Pasar la tarea ${t.id} («Preparar el cierre») de «Por hacer» a «Bloqueada» (la bloquea: «Falta el justificante»); se avisa a quien reparte las tareas.`);
  await ejecutar('mover_tarea', m, g.D);
  const b = await tarea(h.consulta, t.id);
  assert.deepEqual([b.estado, b.bloqueo_motivo], ['bloqueada', 'Falta el justificante']);
  assert.deepEqual(enviadas.map(e => [e.ids, e.titulo]), [[[g.ignacio.id], 'Tarea bloqueada']]);
  await firmadoPor(h.consulta, 'tarea', t.id, g.diana, 'tablero');

  // Comentar: quien la ve.
  const c = await preparar(h.consulta, 'comentar_tarea', { id: t.id, texto: 'Lo pido mañana a primera hora' }, g.L);
  assert.equal(c.resumen, `Comentar en la tarea ${t.id} («Preparar el cierre»): «Lo pido mañana a primera hora».`);
  await ejecutar('comentar_tarea', c, g.L);
  const com = (await h.consulta('SELECT id, autor_id, texto FROM tarea_comentario WHERE tarea_id = $1', [t.id])).rows;
  assert.deepEqual(com.map(x => [Number(x.autor_id), x.texto]), [[g.laura.id, 'Lo pido mañana a primera hora']]);
  await firmadoPor(h.consulta, 'tarea_comentario', com[0].id, g.laura, 'tablero');
  await assert.rejects(preparar(h.consulta, 'comentar_tarea', { id: t.id, texto: '   ' }, g.L), paraLaIA(/Escribe el comentario/));

  // El plazo: solo quien reparte, con motivo.
  await assert.rejects(preparar(h.consulta, 'cambiar_plazo_tarea', { id: t.id, plazo_dias: 5, motivo: 'Más tiempo' }, g.D),
    paraLaIA(/Solo quien reparte las tarjetas puede cambiar el plazo/));
  const cal = await calendario.de('madrid');
  const nuevo = cal.sumarDiasHabiles(calendario.hoy(), 5);
  const pz = await preparar(h.consulta, 'cambiar_plazo_tarea', { id: t.id, plazo_dias: 5, motivo: 'Falta el justificante' }, g.I);
  assert.match(pz.resumen, new RegExp(`a hasta el ${dmy(nuevo)} \\(5 días hábiles\\) \\(motivo: «Falta el justificante»\\); se avisa a quien la lleva\\.$`));
  await ejecutar('cambiar_plazo_tarea', pz, g.I);
  assert.equal((await h.consulta(`SELECT to_char(vence_el, 'YYYY-MM-DD') AS v FROM tarea WHERE id = $1`, [t.id])).rows[0].v, nuevo);

  // Lo que cambia entre preparar y confirmar: la persona lo prepara, alguien la
  // anula, y al confirmar falla con el error del tablero (para la IA).
  const mover = await preparar(h.consulta, 'mover_tarea', { id: t.id, estado: 'en_curso' }, g.D);
  await assert.rejects(preparar(h.consulta, 'anular_tarea', { id: t.id, motivo: 'Ya no hace falta' }, g.D), paraLaIA(/Solo quien reparte/));
  const an = await preparar(h.consulta, 'anular_tarea', { id: t.id, motivo: 'Ya no hace falta' }, g.I);
  assert.match(an.resumen, /^Anular la tarea \d+ \(«Preparar el cierre»\) \(motivo: «Ya no hace falta»\); se avisa a quien la lleva y a quien la pidió\.$/);
  await ejecutar('anular_tarea', an, g.I);
  assert.equal((await tarea(h.consulta, t.id)).estado, 'anulada');
  await assert.rejects(ejecutar('mover_tarea', mover, g.D), paraLaIA(/Solo quien la lleva/));
  assert.equal((await tarea(h.consulta, t.id)).estado, 'anulada', 'y no se ha movido');
}));

test('cerrar_tarea: con nota; si venció, con motivo de demora; las colas no; la de un ticket cierra el ticket', () => conBase(async h => {
  const g = await oficina(h);
  const t = await tablero.crear(g.laura.id, { titulo: 'Llamar a la gestoría', responsableId: g.diana.id, plazoDias: 2 });
  enviadas = [];
  await assert.rejects(preparar(h.consulta, 'cerrar_tarea', { id: t.id, nota: 'Hecho' }, g.L), paraLaIA(/Solo quien la lleva/));
  await assert.rejects(preparar(h.consulta, 'cerrar_tarea', { id: t.id, nota: 'Hecho', como_queda_el_ticket: 'rechazado' }, g.D),
    paraLaIA(/no es la de un ticket/));
  const p = await preparar(h.consulta, 'cerrar_tarea', { id: t.id, nota: 'Hablado con ellos: lo mandan el lunes' }, g.D);
  assert.equal(p.resumen, `Cerrar la tarea ${t.id} («Llamar a la gestoría») con la nota «Hablado con ellos: lo mandan el lunes».`);
  await ejecutar('cerrar_tarea', p, g.D);
  const cerrada = await tarea(h.consulta, t.id);
  assert.deepEqual([cerrada.estado, Number(cerrada.cerrada_por), cerrada.cierre_nota], ['cerrada', g.diana.id, 'Hablado con ellos: lo mandan el lunes']);
  assert.deepEqual(enviadas.map(e => [e.ids, e.titulo]), [[[g.laura.id], 'Tarea hecha']]);

  // Vencida: hay que decir por qué se cierra tarde.
  const v = await tablero.crear(g.laura.id, { titulo: 'Revisar contratos', responsableId: g.diana.id, plazoDias: 1 });
  await h.consulta(`UPDATE tarea SET vence_el = CURRENT_DATE - 5 WHERE id = $1`, [v.id]);
  await assert.rejects(preparar(h.consulta, 'cerrar_tarea', { id: v.id, nota: 'Hecho' }, g.D), paraLaIA(/di por qué se cierra tarde/));
  const tarde = await preparar(h.consulta, 'cerrar_tarea', { id: v.id, nota: 'Hecho', motivo_demora: 'Faltaban dos firmas' }, g.D);
  assert.match(tarde.resumen, /Se cierra tarde: «Faltaban dos firmas»\.$/);
  await ejecutar('cerrar_tarea', tarde, g.D);
  assert.equal((await tarea(h.consulta, v.id)).motivo_demora, 'Faltaban dos firmas');

  // Las colas se cierran en su origen.
  const cola = await libro.conFirma({ origen: 'tablero', accion: 'alta' }, cli => tablero.nacer(cli, {
    tipo: 'cola_prueba_ia', origenId: 'J-1', titulo: 'J de prueba', responsableId: g.diana.id, plazoDias: 1 }));
  await assert.rejects(preparar(h.consulta, 'cerrar_tarea', { id: cola.id, nota: 'Hecho' }, g.D), paraLaIA(/no se cierra desde el tablero/));

  // Un ticket: se cierra el ticket como se diga.
  const tk = await ticket(h.consulta);
  await tarjetas.deNuevos();
  const [card] = (await tablero.listar(g.ignacio.id, { vista: 'pendientes' })).filter(x => x.tipo === 'ticket');
  await tablero.asignar(g.ignacio.id, card.id, { responsableId: g.diana.id, plazoDias: 3 });
  const ct = await preparar(h.consulta, 'cerrar_tarea', { id: card.id, nota: 'No le corresponde', como_queda_el_ticket: 'rechazado' }, g.D);
  assert.match(ct.resumen, new RegExp(`^Cerrar la tarea ${card.id} \\(«.+»\\) y el ticket ${tk.codigo} como «Rechazado» con la nota «No le corresponde»\\.$`));
  await ejecutar('cerrar_tarea', ct, g.D);
  assert.equal((await h.consulta('SELECT estado FROM ticket WHERE id = $1', [tk.id])).rows[0].estado, 'rechazado');
  assert.equal((await tarea(h.consulta, card.id)).estado, 'cerrada');

  // El de vacaciones: solo quien tiene la llave de aprobarlas; y cerrarlo no las aplica.
  const vac = await ticket(h.consulta, { subtipo: 'VACACIONES' });
  await tarjetas.deNuevos();
  const [cv] = (await tablero.listar(g.ignacio.id, { vista: 'pendientes' })).filter(x => x.tipo === 'ticket' && x.estado === 'por_asignar');
  await tablero.asignar(g.ignacio.id, cv.id, { responsableId: g.diana.id, plazoDias: 3 });
  await assert.rejects(preparar(h.consulta, 'cerrar_tarea', { id: cv.id, nota: 'Aprobadas' }, g.D), paraLaIA(/llave de aprobar vacaciones|solo las aprueba/));
  await h.consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/vacaciones/aprobar')`, [g.diana.id]);
  permisos.invalidar(g.diana.id);
  const cvp = await preparar(h.consulta, 'cerrar_tarea', { id: cv.id, nota: 'Aprobadas' }, g.D);
  assert.match(cvp.resumen, new RegExp(`y el ticket ${vac.codigo} como «Ejecutado» \\(no aplica nada en su ficha\\)`));
  assert.match(cvp.detalle.aviso, /«Aplicar» en su bandeja/);
}));

test('colaborador_tarea: añadir y quitar; lo que ya está así no se propone', () => conBase(async h => {
  const g = await oficina(h);
  const t = await tablero.crear(g.laura.id, { titulo: 'Inventario', responsableId: g.diana.id, plazoDias: 2 });
  enviadas = [];
  await assert.rejects(preparar(h.consulta, 'colaborador_tarea', { id: t.id, persona: 'Otraia' }, g.L), paraLaIA(/decide quién colabora/));
  const p = await preparar(h.consulta, 'colaborador_tarea', { id: t.id, persona: 'Otraia' }, g.D);
  assert.equal(p.resumen, `Añadir a Otraia De Prueba como colaborador de la tarea ${t.id} («Inventario»); le llega una notificación al móvil.`);
  await ejecutar('colaborador_tarea', p, g.D);
  assert.deepEqual((await h.consulta('SELECT usuario_id FROM tarea_colaborador WHERE tarea_id = $1 AND quitado_at IS NULL', [t.id])).rows.map(x => Number(x.usuario_id)), [g.otra.id]);
  assert.deepEqual(enviadas.map(e => [e.ids, e.titulo]), [[[g.otra.id], 'Te han añadido a una tarea']]);
  await assert.rejects(preparar(h.consulta, 'colaborador_tarea', { id: t.id, persona_id: g.otra.id }, g.D), paraLaIA(/ya colabora/));
  const q = await preparar(h.consulta, 'colaborador_tarea', { id: t.id, persona_id: g.otra.id, quitar: true }, g.D);
  assert.match(q.resumen, /^Quitar a Otraia De Prueba de colaborar en la tarea/);
  await ejecutar('colaborador_tarea', q, g.D);
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM tarea_colaborador WHERE tarea_id = $1 AND quitado_at IS NULL', [t.id])).rows[0].n, 0);
  await assert.rejects(preparar(h.consulta, 'colaborador_tarea', { id: t.id, persona_id: g.otra.id, quitar: true }, g.D), paraLaIA(/no colabora/));
}));

test('buscar_companero: la oficina por su nombre, con su id; sin conductores ni bloqueados', () => conBase(async h => {
  const g = await oficina(h);
  await h.fabrica.usuario({ nombre: 'Lauraia', apellidos: 'Bloqueada', estado: 'bloqueado' });
  await h.consulta(`UPDATE usuario SET apellidos = 'Conductora' WHERE id = $1`, [(await usuarioConductor(h, 'Lauraia')).id]);
  const r = await usar(h.consulta, 'buscar_companero', { nombre: 'lauraia' }, g.D);
  assert.deepEqual(r.personas, [{ id: g.laura.id, nombre: 'Lauraia De Prueba', soy_yo: false }]);
  const todos = await usar(h.consulta, 'buscar_companero', {}, g.D);
  assert.equal(todos.total, 4);
  assert.equal(todos.personas.find(p => p.id === g.diana.id).soy_yo, true);
}));

test('carga_del_equipo: quien reparte ve a toda la oficina; los demás, solo lo suyo; sin el contenido de las tareas', () => conBase(async h => {
  const g = await oficina(h);
  await tablero.crear(g.laura.id, { titulo: 'Tarea secreta de Diana', responsableId: g.diana.id, plazoDias: 2 });
  const v = await tablero.crear(g.laura.id, { titulo: 'Otra de Diana', responsableId: g.diana.id, plazoDias: 1 });
  await h.consulta(`UPDATE tarea SET vence_el = CURRENT_DATE - 3 WHERE id = $1`, [v.id]);
  const r = await usar(h.consulta, 'carga_del_equipo', {}, g.I);
  assert.deepEqual([r.ve_a_toda_la_oficina, r.reparte], [true, true]);
  assert.equal(r.personas[0].id, g.diana.id, 'primero quien tiene vencidas');
  assert.deepEqual([r.personas[0].abiertas, r.personas[0].vencidas, r.personas[0].por_hacer], [2, 1, 2]);
  assert.ok(!JSON.stringify(r).includes('secreta'), 'sin títulos');
  const solo = await usar(h.consulta, 'carga_del_equipo', { solo_con_vencidas: true }, g.I);
  assert.deepEqual(solo.personas.map(p => p.id), [g.diana.id]);
  const suya = await usar(h.consulta, 'carga_del_equipo', {}, g.L);
  assert.deepEqual(suya.personas.map(p => p.id), [g.laura.id], 'sin equipo, solo ella');
}));

// ── El chat ─────────────────────────────────────────────────────────────────

async function conCanal(h) {
  const g = await oficina(h);
  await h.consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, 'chat_canales', FALSE, $1)`, [g.ignacio.id]);
  const publico = await chat.crearCanal(g.ignacio.id, { nombre: 'Prueba IA', tipo: 'publico' });
  const privado = await chat.crearCanal(g.ignacio.id, { nombre: 'privado-ia', tipo: 'privado' });
  await chat.anadir(g.ignacio.id, privado.id, { usuarioId: g.laura.id });
  enviadas = [];
  return { ...g, publico, privado };
}

test('mandar_mensaje_chat: a un canal, con menciones por su nombre; lo firma la persona y avisa a quien se menciona', () => conBase(async h => {
  const g = await conCanal(h);
  const p = await preparar(h.consulta, 'mandar_mensaje_chat', { canal: '#prueba-ia', texto: 'Mañana no hay reunión', mencionar: ['Dianaia'] }, g.L);
  assert.equal(p.resumen, 'Escribir en #prueba-ia: «@Dianaia P. Mañana no hay reunión»; menciona a Dianaia P.');
  assert.deepEqual(p.datos, { canalId: g.publico.id, usuarios: null, padreId: null, texto: `<@${g.diana.id}> Mañana no hay reunión` });
  assert.equal(p.detalle.texto, '@Dianaia P. Mañana no hay reunión');
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM chat_mensaje WHERE canal_id = $1', [g.publico.id])).rows[0].n, 0);

  const r = await ejecutar('mandar_mensaje_chat', p, g.L);
  const m = (await h.consulta('SELECT id, autor_id, texto FROM chat_mensaje WHERE id = $1', [r.mensaje_id])).rows[0];
  assert.deepEqual([Number(m.autor_id), m.texto], [g.laura.id, `<@${g.diana.id}> Mañana no hay reunión`]);
  assert.equal(r.enlace, `/chat?canal=${g.publico.id}&mensaje=${r.mensaje_id}`);
  assert.deepEqual((await h.consulta('SELECT usuario_id FROM chat_mencion WHERE mensaje_id = $1', [r.mensaje_id])).rows.map(x => Number(x.usuario_id)), [g.diana.id]);
  await chat.esperarPendientes();
  assert.ok(enviadas.some(e => e.ids.includes(g.diana.id) && /te ha mencionado en #prueba-ia/.test(e.titulo)), 'a Diana le llega la mención');
  await firmadoPor(h.consulta, 'chat_mensaje', r.mensaje_id, g.laura, 'chat');

  // En su hilo, y avisando a todo el canal.
  const hilo = await preparar(h.consulta, 'mandar_mensaje_chat', { responder_a: r.mensaje_id, texto: 'Entendido', avisar_al_canal: true }, g.D);
  assert.equal(hilo.resumen, 'Escribir en #prueba-ia, en el hilo de un mensaje de Lauraia P.: «@canal Entendido»; avisa a todo el canal.');
  const rh = await ejecutar('mandar_mensaje_chat', hilo, g.D);
  assert.equal(Number((await h.consulta('SELECT padre_id FROM chat_mensaje WHERE id = $1', [rh.mensaje_id])).rows[0].padre_id), r.mensaje_id);

  // Lo que no se puede: un privado en el que no está, mencionar a quien no lo leería, o no decir dónde.
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal: 'privado-ia', texto: 'Hola' }, g.D), paraLaIA(/no existe o no estás en él/));
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal_id: g.privado.id, texto: 'Hola', mencionar_ids: [g.diana.id] }, g.L),
    paraLaIA(/no podría leerlo/));
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal: 'no-existe-ia', texto: 'Hola' }, g.L), paraLaIA(/no existe/));
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { texto: 'Hola' }, g.L), paraLaIA(/Di dónde/));
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal: 'prueba-ia', para: ['Dianaia'], texto: 'Hola' }, g.L), paraLaIA(/no las dos/));
  const conductor = await usuarioConductor(h, 'Conductoria');
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal: 'prueba-ia', texto: 'Hola' }, quienDe(conductor, { rol: 'conductor' })),
    paraLaIA(/El chat es de la oficina/));
  // Archivado: ya no se escribe en él.
  await h.consulta('UPDATE chat_canal SET archivado_at = now() WHERE id = $1', [g.publico.id]);
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { canal: 'prueba-ia', texto: 'Hola' }, g.L), paraLaIA(/está cerrado/));
}));

test('mandar_mensaje_chat por directo: el nuevo se abre al confirmar; el que ya hay se reutiliza', () => conBase(async h => {
  const g = await conCanal(h);
  const p = await preparar(h.consulta, 'mandar_mensaje_chat', { para: ['Dianaia'], texto: '¿Tienes un minuto?' }, g.L);
  assert.equal(p.resumen, 'Escribir por mensaje directo a Dianaia P.: «¿Tienes un minuto?».');
  assert.deepEqual([p.datos.canalId, p.datos.usuarios], [null, [g.diana.id]]);
  assert.equal((await h.consulta(`SELECT count(*)::int AS n FROM chat_canal WHERE tipo = 'directo'`)).rows[0].n, 0, 'preparar no abre el directo');
  const r = await ejecutar('mandar_mensaje_chat', p, g.L);
  const canal = (await h.consulta('SELECT tipo, clave_directo FROM chat_canal WHERE id = $1', [r.canal_id])).rows[0];
  assert.deepEqual([canal.tipo, canal.clave_directo], ['directo', [g.laura.id, g.diana.id].sort((a, b) => a - b).join(',')]);
  await chat.esperarPendientes();
  assert.ok(enviadas.some(e => e.ids.includes(g.diana.id) && e.titulo === 'Lauraia P.'), 'a Diana le llega el directo');

  const otra = await preparar(h.consulta, 'mandar_mensaje_chat', { para_ids: [g.diana.id], texto: 'Ya está' }, g.L);
  assert.equal(otra.datos.canalId, r.canal_id, 'el directo que ya hay');
  await assert.rejects(preparar(h.consulta, 'mandar_mensaje_chat', { para_ids: [g.laura.id], texto: 'Yo' }, g.L), paraLaIA(/Elige con quién/));
}));

test('convertir_mensaje_en_tarea: como la pantalla; una vez por mensaje; al cerrarla, responde en su hilo', () => conBase(async h => {
  const g = await conCanal(h);
  const { mensaje } = await chat.enviar(g.ignacio.id, g.publico.id, { texto: 'Hay que renovar el seguro del 1234PRB' });
  enviadas = [];
  const p = await preparar(h.consulta, 'convertir_mensaje_en_tarea',
    { mensaje_id: mensaje.id, titulo: 'Renovar el seguro', responsable: 'Dianaia', plazo_dias: 2 }, g.L);
  assert.match(p.resumen, /^Convertir en tarea el mensaje de Ignacioia P\. en #prueba-ia: «Renovar el seguro», para Dianaia De Prueba, con plazo hasta el .+; le llega una notificación al móvil\.$/);
  const r = await ejecutar('convertir_mensaje_en_tarea', p, g.L);
  const t = await tarea(h.consulta, r.tarea_id);
  assert.deepEqual([t.tipo, t.origen_id, Number(t.responsable_id), t.enlace], ['mensaje', String(mensaje.id), g.diana.id, `/chat?canal=${g.publico.id}&mensaje=${mensaje.id}`]);
  await assert.rejects(preparar(h.consulta, 'convertir_mensaje_en_tarea', { mensaje_id: mensaje.id, titulo: 'Otra', plazo_dias: 1 }, g.L),
    paraLaIA(/ya es una tarea/));
  await assert.rejects(preparar(h.consulta, 'convertir_mensaje_en_tarea', { mensaje_id: 999999, titulo: 'Otra', plazo_dias: 1 }, g.L),
    paraLaIA(/Ese mensaje no existe/));

  // Al cerrarla, el resumen dice que responde en el hilo, y responde.
  const c = await preparar(h.consulta, 'cerrar_tarea', { id: r.tarea_id, nota: 'Renovado hasta 2027' }, g.D);
  assert.match(c.resumen, /y responde en el hilo del mensaje del chat avisando a quien la pidió con la nota «Renovado hasta 2027»\.$/);
  await ejecutar('cerrar_tarea', c, g.D);
  const respuesta = (await h.consulta(`SELECT texto, evento FROM chat_mensaje WHERE padre_id = $1`, [mensaje.id])).rows;
  assert.equal(respuesta.length, 1);
  assert.equal(respuesta[0].evento, 'tarea_cerrada');
  assert.match(respuesta[0].texto, /Renovado hasta 2027/);
}));

test('mis_canales_chat: sus canales con lo sin leer, sin textos, y sin marcar nada como leído', () => conBase(async h => {
  const g = await conCanal(h);
  await chat.enviar(g.ignacio.id, g.publico.id, { texto: `<@${g.laura.id}> mira esto` });
  const r = await usar(h.consulta, 'mis_canales_chat', {}, g.L);
  const pub = r.canales.find(c => c.id === g.publico.id);
  assert.deepEqual([pub.nombre, pub.sin_leer, pub.menciones], ['prueba-ia', 1, 1]);
  assert.ok(r.canales.some(c => c.id === g.privado.id), 'el privado en el que está');
  assert.ok(!JSON.stringify(r).includes('mira esto'), 'sin el texto de los mensajes');
  const solo = await usar(h.consulta, 'mis_canales_chat', { solo_sin_leer: true }, g.L);
  assert.deepEqual(solo.canales.map(c => c.id), [g.publico.id]);
  const otra = await usar(h.consulta, 'mis_canales_chat', {}, g.D);
  assert.ok(!otra.canales.some(c => c.id === g.privado.id), 'el privado, solo a quien está dentro');
}));

// ── Los avisos ──────────────────────────────────────────────────────────────

test('mis_avisos y resolver_aviso: los suyos; los de salud con su tipo; resolverlo lo firma la persona', () => conBase(async h => {
  const g = await oficina(h);
  const cita = await avisos.emitir({ tipo: 'prueba_ia_taller', origenId: 'c1', titulo: 'Cita del taller: 1234PRB', texto: 'El jueves a las 09:30', usuarioId: g.laura.id, enlace: '/control/citas-taller' });
  const salud = await avisos.emitir({ tipo: 'prueba_ia_salud', origenId: 's1', titulo: 'Vuelve de baja: Persona Ficticia (lumbalgia)', texto: 'El lunes', usuarioId: g.laura.id });
  const ajeno = await avisos.emitir({ tipo: 'prueba_ia_taller', origenId: 'c2', titulo: 'Cita del taller: 5678PRB', usuarioId: g.diana.id });

  const r = await usar(h.consulta, 'mis_avisos', {}, g.L);
  assert.equal(r.sin_leer, 2);
  const porId = new Map(r.avisos.map(a => [a.id, a]));
  assert.deepEqual([porId.get(cita.id).titulo, porId.get(cita.id).texto, porId.get(cita.id).para], ['Cita del taller: 1234PRB', 'El jueves a las 09:30', 'para ti']);
  assert.deepEqual([porId.get(salud.id).titulo, porId.get(salud.id).texto], ['Vuelve de baja médica (prueba)', null]);
  assert.ok(!JSON.stringify(r).includes('lumbalgia'), 'nada de salud');
  assert.ok(!porId.has(ajeno.id), 'los de otra persona, no');

  await assert.rejects(preparar(h.consulta, 'resolver_aviso', { id: ajeno.id, nota: 'Hecho' }, g.L), paraLaIA(/no es de los tuyos/));
  await assert.rejects(preparar(h.consulta, 'resolver_aviso', { id: cita.id, nota: '  ab  ' }, g.L), paraLaIA(/Di en qué quedó/));
  const p = await preparar(h.consulta, 'resolver_aviso', { id: cita.id, nota: 'Confirmada por teléfono' }, g.L);
  assert.equal(p.resumen, `Dar por resuelto el aviso ${cita.id} («Cita del taller: 1234PRB») con la nota «Confirmada por teléfono»: deja de salirte.`);
  const ps = await preparar(h.consulta, 'resolver_aviso', { id: salud.id, nota: 'Avisado a Planificación' }, g.L);
  assert.ok(!ps.resumen.includes('lumbalgia') && ps.resumen.includes('Vuelve de baja médica (prueba)'));
  await ejecutar('resolver_aviso', p, g.L);
  const a = (await h.consulta('SELECT estado, cerrado_por, nota FROM aviso WHERE id = $1', [cita.id])).rows[0];
  assert.deepEqual([a.estado, Number(a.cerrado_por), a.nota], ['resuelto', g.laura.id, 'Confirmada por teléfono']);
  await firmadoPor(h.consulta, 'aviso', cita.id, g.laura, 'avisos');
  await assert.rejects(ejecutar('resolver_aviso', p, g.L), paraLaIA(/ya está resuelto|no es de los tuyos/), 'dos veces, no');
}));

// ── Control ─────────────────────────────────────────────────────────────────

async function conConductores(h) {
  const g = await oficina(h);
  const ana = await h.fabrica.conductor({ nombre: 'Anaia', apellidos: 'Pruebauno' });
  const otra = await h.fabrica.conductor({ nombre: 'Anaia', apellidos: 'Pruebados' });
  const beto = await h.fabrica.conductor({ nombre: 'Betoia', apellidos: 'Pruebatres' });
  const C = quienDe(g.diana, { claves: ['/control'] });
  return { ...g, ana, otra, beto, C };
}

test('marcar_no_saldra y quitar_no_saldra: con sus motivos, sustituye al de antes y lo firma la persona', () => conBase(async h => {
  const g = await conConductores(h);
  const hoy = require('../modules/Control/control.service').diaOperativoHoy();

  await assert.rejects(preparar(h.consulta, 'marcar_no_saldra', { conductor: 'Anaia', motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, g.C),
    paraLaIA(/casa con varias personas: .*\(ficha \d+\).*conductor_id/));
  await assert.rejects(preparar(h.consulta, 'marcar_no_saldra', { conductor_id: 999999, motivo: 'asuntos_propios', comentario: 'Tiene un juicio' }, g.C),
    paraLaIA(/No hay ninguna ficha de Madrid con el id 999999/));
  await assert.rejects(preparar(h.consulta, 'marcar_no_saldra', { conductor_id: g.beto.id, motivo: 'asuntos_propios', comentario: '     ' }, g.C),
    paraLaIA(/El comentario es obligatorio/));
  assert.throws(() => argumentos(herramienta('marcar_no_saldra'), { conductor_id: g.beto.id, motivo: 'porque_si', comentario: 'Tiene un juicio' }), /motivo/);

  const p = await preparar(h.consulta, 'marcar_no_saldra', { conductor: 'Betoia', motivo: 'asuntos_propios', comentario: 'Tiene un juicio por la mañana', turno: 'dia' }, g.C);
  assert.match(p.resumen, new RegExp(`^Marcar «No saldrá» a .*Betoia.* \\(ficha ${g.beto.id}\\) en la jornada del ${dmy(hoy)}, turno de día: Asuntos propios — «Tiene un juicio por la mañana»\\. Control deja de perseguirle\\.$`));
  assert.deepEqual(p.datos, { conductorId: g.beto.id, dia: hoy, motivo: 'asuntos_propios', comentario: 'Tiene un juicio por la mañana', turno: 'dia', matricula: null });
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM control_no_sale')).rows[0].n, 0, 'preparar no lo marca');
  await ejecutar('marcar_no_saldra', p, g.C);
  const fila = (await h.consulta('SELECT motivo, comentario, turno, usuario_id FROM control_no_sale WHERE conductor_id = $1 AND anulado_at IS NULL', [g.beto.id])).rows;
  assert.deepEqual(fila.map(x => [x.motivo, x.comentario, x.turno, Number(x.usuario_id)]), [['asuntos_propios', 'Tiene un juicio por la mañana', 'dia', g.diana.id]]);

  // Otra vez: el resumen dice a cuál sustituye.
  const otra = await preparar(h.consulta, 'marcar_no_saldra', { conductor_id: g.beto.id, motivo: 'baja_sin_justificar', comentario: 'Dice que está malo' }, g.C);
  assert.match(otra.resumen, /sustituye al «Asuntos propios» que puso Dianaia/);

  // Quitarlo.
  await assert.rejects(preparar(h.consulta, 'quitar_no_saldra', { conductor_id: g.ana.id }, g.C), paraLaIA(/no tiene ningún «No saldrá»/));
  const q = await preparar(h.consulta, 'quitar_no_saldra', { conductor_id: g.beto.id }, g.C);
  assert.match(q.resumen, /^Quitar el «No saldrá» de .* \(ficha \d+\) en la jornada del .* \(«Asuntos propios», puesto por Dianaia/);
  await ejecutar('quitar_no_saldra', q, g.C);
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM control_no_sale WHERE conductor_id = $1 AND anulado_at IS NULL', [g.beto.id])).rows[0].n, 0);
  assert.equal(Number((await h.consulta('SELECT anulado_por FROM control_no_sale WHERE conductor_id = $1', [g.beto.id])).rows[0].anulado_por), g.diana.id);
  // Lo que ya no está al confirmar: no se quita nada y se dice.
  await assert.rejects(ejecutar('quitar_no_saldra', q, g.C), paraLaIA(/Ya no tenía ningún/));
}));

test('apuntar_llamada: el resultado tiene que ser uno de su tipo; queda firmada por quien llamó', () => conBase(async h => {
  const g = await conConductores(h);
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada', { conductor_id: g.ana.id, resultado: 'Se fue a la playa' }, g.C),
    paraLaIA(/no es un resultado de Seguimiento\. Los que hay: «Buzón»/));
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada', { conductor_id: g.ana.id, tipo: 'taller', resultado: 'No contesta' }, g.C),
    paraLaIA(/no es un resultado de Taller/));
  const p = await preparar(h.consulta, 'apuntar_llamada', { conductor_id: g.ana.id, resultado: 'no contesta', nota: 'Dos veces', turno: 'dia', matricula: '1234prb' }, g.C);
  assert.match(p.resumen, /^Apuntar una llamada a .* \(ficha \d+\) en la jornada del \d{2}\/\d{2}\/\d{4}: Seguimiento · «No contesta» — «Dos veces»\.$/);
  assert.equal(p.datos.resultado, 'No contesta', 'con el texto exacto del catálogo');
  const r = await ejecutar('apuntar_llamada', p, g.C);
  const l = (await h.consulta('SELECT conductor_id, usuario_id, tipo, resultado, nota, origen, matricula, turno FROM llamada_seguimiento WHERE id = $1', [r.llamada_id])).rows[0];
  assert.deepEqual([Number(l.conductor_id), Number(l.usuario_id), l.tipo, l.resultado, l.nota, l.origen, l.matricula, l.turno],
    [g.ana.id, g.diana.id, 'seguimiento', 'No contesta', 'Dos veces', 'control', '1234PRB', 'dia']);
  const otra = await preparar(h.consulta, 'apuntar_llamada', { conductor_id: g.ana.id, tipo: 'rrhh', resultado: 'Presunta baja médica', campana: 2 }, g.C);
  assert.match(otra.resumen, /RRHH · «Presunta baja médica» \(ya tiene 1 esa jornada; la última, \d{2}:\d{2}\)\.$/);
  assert.equal(otra.datos.origen, 'campana2');
}));

test('apuntar_llamada_incorporacion: con su catálogo; la nota cuando entra otro día; queda en sus llamadas', () => conBase(async h => {
  const g = await conConductores(h);
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_incorporacion', { conductor_id: g.ana.id, resultado: 'otro_dia', dia: '2026-12-28' }, g.C),
    paraLaIA(/Cuenta en la nota qué día entra/));
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_incorporacion', { conductor_id: g.ana.id, resultado: 'no_entra', nota: 'x' }, g.C),
    paraLaIA(/por qué no va a entrar/));
  const p = await preparar(h.consulta, 'apuntar_llamada_incorporacion',
    { conductor_id: g.ana.id, resultado: 'otro_dia', nota: 'Tiene médico el lunes', dia: '2026-12-28' }, g.C);
  assert.match(p.resumen, /^Apuntar la llamada de incorporación a .* \(ficha \d+\): «Entra otro día» — «Tiene médico el lunes» \(entra el 28\/12\/2026\); queda en su historial de llamadas\.$/);
  await ejecutar('apuntar_llamada_incorporacion', p, g.C);
  const l = (await h.consulta('SELECT usuario_id, tipo, resultado, nota FROM llamada_seguimiento WHERE conductor_id = $1', [g.ana.id])).rows;
  assert.deepEqual(l.map(x => [Number(x.usuario_id), x.tipo, x.resultado, x.nota]),
    [[g.diana.id, 'trafico', 'Incorporación: entra otro día', 'Entra el 28/12/2026 · Tiene médico el lunes']]);
}));

test('apuntar_llamada_cita_taller: por la cita o la matrícula; a quien lleva el coche o a quien se diga; la cita queda confirmada', () => conBase(async h => {
  const g = await conConductores(h);
  const v = await h.fabrica.vehiculo({ matricula: '9301PRB' });
  const [a, m, d] = hoyMadrid().split('-').map(Number);
  const dentroDe = n => new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
  const cita = Number((await h.consulta(`INSERT INTO taller_cita (vehiculo_id, matricula, fecha, hora) VALUES ($1, '9301PRB', $2, '10:00') RETURNING id`,
    [v.id, dentroDe(5)])).rows[0].id);

  // Sin nadie en el cuadrante para ese coche: hay que decir a quién se llamó.
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_cita_taller', { cita_id: cita, resultado: 'confirma' }, g.C),
    paraLaIA(/Nadie lleva el 9301PRB en el turno de la cita.*conductor_id/));
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_cita_taller', { cita_id: cita, resultado: 'no_puede', conductor_id: g.ana.id }, g.C),
    paraLaIA(/por qué no puede ir/));
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_cita_taller', { cita_id: 999999, resultado: 'confirma', conductor_id: g.ana.id }, g.C),
    paraLaIA(/No existe esa cita/));
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_cita_taller', { matricula: '0000PRB', resultado: 'confirma', conductor_id: g.ana.id }, g.C),
    paraLaIA(/no tiene ninguna cita del taller pendiente/));

  const p = await preparar(h.consulta, 'apuntar_llamada_cita_taller', { matricula: '9301 prb', resultado: 'confirma', conductor_id: g.ana.id }, g.C);
  assert.match(p.resumen, new RegExp(`^Apuntar la llamada a .* \\(ficha ${g.ana.id}\\) por la cita del taller del 9301PRB \\(${dentroDe(5).split('-').reverse().join('/')} a las 10:00\\): «Confirma la cita»\\.$`));
  assert.equal(p.datos.citaId, cita);
  await ejecutar('apuntar_llamada_cita_taller', p, g.C);
  const c = (await h.consulta('SELECT confirmacion, confirmacion_por FROM taller_cita WHERE id = $1', [cita])).rows[0];
  assert.deepEqual([c.confirmacion, Number(c.confirmacion_por)], ['confirmada', g.diana.id]);
  const s = (await h.consulta(`SELECT tipo, resultado, conductor_id, usuario_id FROM taller_cita_seguimiento WHERE cita_id = $1`, [cita])).rows;
  assert.deepEqual(s.map(x => [x.tipo, x.resultado, Number(x.conductor_id), Number(x.usuario_id)]), [['llamada', 'Confirma la cita', g.ana.id, g.diana.id]]);
  const l = (await h.consulta(`SELECT tipo, resultado, usuario_id FROM llamada_seguimiento WHERE conductor_id = $1`, [g.ana.id])).rows;
  assert.deepEqual(l.map(x => [x.tipo, x.resultado, Number(x.usuario_id)]), [['taller', 'Cita de taller: confirma', g.diana.id]]);

  // Un «no contesta» después no pisa la confirmación, y el detalle lo dice.
  const nc = await preparar(h.consulta, 'apuntar_llamada_cita_taller', { cita_id: cita, resultado: 'no_contesta', conductor_id: g.ana.id }, g.C);
  assert.match(nc.detalle.confirmacion_queda, /no pisa/);
  // Dos citas pendientes del mismo coche: hay que decir cuál.
  await h.consulta(`INSERT INTO taller_cita (vehiculo_id, matricula, fecha, hora) VALUES ($1, '9301PRB', $2, '12:00')`, [v.id, dentroDe(9)]);
  await assert.rejects(preparar(h.consulta, 'apuntar_llamada_cita_taller', { matricula: '9301PRB', resultado: 'confirma', conductor_id: g.ana.id }, g.C),
    paraLaIA(/tiene 2 citas pendientes.*cita_id/));
}));

test('marcar_traza_slack: los canales del catálogo, en su orden; sustituye y se quita', () => conBase(async h => {
  const g = await conConductores(h);
  assert.throws(() => argumentos(herramienta('marcar_traza_slack'), { conductor_id: g.ana.id, canales: ['datos'] }), /canales/);
  await assert.rejects(preparar(h.consulta, 'marcar_traza_slack', { conductor_id: g.ana.id }, g.C), paraLaIA(/al menos un canal/));
  const p = await preparar(h.consulta, 'marcar_traza_slack', { conductor_id: g.ana.id, canales: ['9-rrhh', '1-general-telecab'] }, g.C);
  assert.match(p.resumen, /^Marcar «Traza por Slack» a .* \(ficha \d+\) en la jornada del \d{2}\/\d{2}\/\d{4}: #1-general-telecab, #9-rrhh\.$/);
  await ejecutar('marcar_traza_slack', p, g.C);
  const fila = (await h.consulta('SELECT canales, usuario_id FROM control_traza_slack WHERE conductor_id = $1 AND quitado_at IS NULL', [g.ana.id])).rows;
  assert.deepEqual(fila.map(x => [x.canales, Number(x.usuario_id)]), [[['1-general-telecab', '9-rrhh'], g.diana.id]]);
  const otra = await preparar(h.consulta, 'marcar_traza_slack', { conductor_id: g.ana.id, canales: ['4-bajas-medicas'] }, g.C);
  assert.match(otra.resumen, /sustituye a la de #1-general-telecab, #9-rrhh\.$/);
  const q = await preparar(h.consulta, 'marcar_traza_slack', { conductor_id: g.ana.id, quitar: true }, g.C);
  assert.match(q.resumen, /^Quitar la «Traza por Slack» \(#1-general-telecab, #9-rrhh\) de /);
  await ejecutar('marcar_traza_slack', q, g.C);
  assert.equal((await h.consulta('SELECT count(*)::int AS n FROM control_traza_slack WHERE conductor_id = $1 AND quitado_at IS NULL', [g.ana.id])).rows[0].n, 0);
  await assert.rejects(preparar(h.consulta, 'marcar_traza_slack', { conductor_id: g.ana.id, quitar: true }, g.C), paraLaIA(/no tiene «Traza por Slack»/));
}));

// ── WhatsApp ────────────────────────────────────────────────────────────────

const PLANTILLAS = [
  { name: 'aviso_oficina_ia', language: 'es', status: 'APPROVED', category: 'UTILITY',
    components: [{ type: 'BODY', text: 'Hola {{1}}, te escribimos desde la oficina de Telecab: contéstanos por aquí.' }] },
  { name: 'con_foto_ia', language: 'es', status: 'APPROVED', category: 'MARKETING',
    components: [{ type: 'HEADER', format: 'IMAGE' }, { type: 'BODY', text: 'Mira esto' }] },
];

async function conWhatsapp(h) {
  const g = await oficina(h);
  const ana = await h.fabrica.conductor({ nombre: 'Anaia', apellidos: 'Wasap' });
  await h.consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600000101', 'manual', TRUE)`, [ana.id]);
  const beto = await h.fabrica.conductor({ nombre: 'Betoia', apellidos: 'Wasap' });
  await h.consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600000102', 'manual', TRUE)`, [beto.id]);
  // Ana escribió hace una hora (ventana abierta); Beto, hace 30 horas (cerrada).
  await h.consulta(`INSERT INTO whatsapp_chat (telefono, nombre_perfil, ultimo_at, ultima_entrante_at)
    VALUES ('34600000101', 'Ana', now() - interval '1 hour', now() - interval '1 hour'),
           ('34600000102', 'Beto', now() - interval '30 hours', now() - interval '30 hours')`);
  const W = quienDe(g.laura, { claves: ['/whatsapp', '/whatsapp/escribir'] });
  envios.olvidarDefiniciones();
  return { ...g, ana, beto, W };
}

const bloqueadosWhatsapp = () => modoPruebas.estado().porTipo.WhatsApp || 0;

test('contestar_whatsapp: solo con la ventana abierta; sale frenado por MODO_PRUEBAS, firmado y pausando el bot', () => conBase(async h => {
  const g = await conWhatsapp(h);
  const p = await preparar(h.consulta, 'contestar_whatsapp', { conductor_id: g.ana.id, texto: 'Hola Ana, ya está arreglado' }, g.W);
  assert.match(p.resumen, new RegExp(`^Contestar por WhatsApp a Anaia Wasap \\(ficha ${g.ana.id}\\): «Hola Ana, ya está arreglado» \\(gratis: la ventana sigue abierta hasta el \\d{2}/\\d{2} a las \\d{2}:\\d{2}\\); el bot se pausa 30 min con esa persona\\.$`));
  assert.deepEqual(p.datos, { telefono: '34600000101', texto: 'Hola Ana, ya está arreglado' });
  assert.ok(!JSON.stringify(p.detalle).includes('600000101'), 'sin el teléfono en el detalle');

  const antes = bloqueadosWhatsapp();
  await ejecutar('contestar_whatsapp', p, g.W);
  assert.equal(bloqueadosWhatsapp(), antes + 1, 'el envío lo frenó el cortafuegos de MODO_PRUEBAS');
  assert.deepEqual(salidas, [], 'y nada llegó a la red');
  const m = (await h.consulta(`SELECT sentido, tipo, texto, origen, usuario_id FROM whatsapp_mensaje WHERE telefono = '34600000101'`)).rows;
  assert.deepEqual(m.map(x => [x.sentido, x.tipo, x.texto, x.origen, Number(x.usuario_id)]), [['saliente', 'texto', 'Hola Ana, ya está arreglado', 'oficina', g.laura.id]]);
  const c = (await h.consulta(`SELECT bot_pausado_hasta > now() AS pausado, pausado_por, asignado_a FROM whatsapp_chat WHERE telefono = '34600000101'`)).rows[0];
  assert.deepEqual([c.pausado, Number(c.pausado_por), Number(c.asignado_a)], [true, g.laura.id, g.laura.id]);

  // Por teléfono, con o sin el 34, también.
  assert.equal((await preparar(h.consulta, 'contestar_whatsapp', { telefono: '600 000 101', texto: 'Otra cosa' }, g.W)).datos.telefono, '34600000101');
  // Ventana cerrada: no, y dice que con plantilla (de pago).
  await assert.rejects(preparar(h.consulta, 'contestar_whatsapp', { conductor_id: g.beto.id, texto: 'Hola' }, g.W),
    paraLaIA(/ventana de 24 h con Betoia Wasap \(ficha \d+\) está cerrada.*plantilla.*cobra Meta/));
  // Quien no tiene teléfono, o una conversación que no existe.
  const sin = await h.fabrica.conductor({ nombre: 'Sinia', apellidos: 'Telefono' });
  await assert.rejects(preparar(h.consulta, 'contestar_whatsapp', { conductor_id: sin.id, texto: 'Hola' }, g.W), paraLaIA(/no tiene ningún teléfono vigente/));
  await assert.rejects(preparar(h.consulta, 'contestar_whatsapp', { telefono: '699999999', texto: 'Hola' }, g.W), paraLaIA(/No hay ninguna conversación/));
  await assert.rejects(preparar(h.consulta, 'contestar_whatsapp', { conductor_id: g.ana.id, texto: '   ' }, g.W), paraLaIA(/Escribe el mensaje/));
  // Si la ventana se cierra entre preparar y confirmar, el servicio no lo manda.
  const tarde = await preparar(h.consulta, 'contestar_whatsapp', { conductor_id: g.ana.id, texto: 'Llego tarde' }, g.W);
  await h.consulta(`UPDATE whatsapp_chat SET ultima_entrante_at = now() - interval '25 hours' WHERE telefono = '34600000101'`);
  await assert.rejects(ejecutar('contestar_whatsapp', tarde, g.W), paraLaIA(/ventana de 24 h está cerrada/));
  assert.equal(bloqueadosWhatsapp(), antes + 1, 'y no sale nada');
}));

test('mandar_plantilla_whatsapp y plantillas_whatsapp: el resumen dice que la cobra Meta; se comprueba como al mandarla', () => conBase(async h => {
  const g = await conWhatsapp(h);
  const crudas = envios.plantillasCrudas;
  envios.plantillasCrudas = async () => ({ ok: true, data: PLANTILLAS });
  envios.olvidarDefiniciones();
  try {
    const l = await usar(h.consulta, 'plantillas_whatsapp', { conductor_id: g.beto.id }, g.W);
    const porNombre = new Map(l.plantillas.map(p => [p.nombre, p]));
    assert.deepEqual([porNombre.get('aviso_oficina_ia').se_puede_mandar, porNombre.get('aviso_oficina_ia').variables, porNombre.get('aviso_oficina_ia').valores_propuestos],
      [true, ['1'], { 1: 'Betoia' }]);
    assert.deepEqual([porNombre.get('con_foto_ia').se_puede_mandar, porNombre.get('con_foto_ia').por_que_no], [false, 'Lleva en la cabecera una foto, un documento o una variable']);
    assert.match(l.aviso, /Meta cobra/);

    await assert.rejects(preparar(h.consulta, 'mandar_plantilla_whatsapp', { conductor_id: g.beto.id, plantilla: 'aviso_oficina_ia' }, g.W), paraLaIA(/Rellena \{\{1\}\}/));
    await assert.rejects(preparar(h.consulta, 'mandar_plantilla_whatsapp', { conductor_id: g.beto.id, plantilla: 'no_existe_ia' }, g.W), paraLaIA(/no está en WhatsApp/));
    await assert.rejects(preparar(h.consulta, 'mandar_plantilla_whatsapp', { conductor_id: g.beto.id, plantilla: 'con_foto_ia' }, g.W), paraLaIA(/no se puede mandar desde aquí/));

    const p = await preparar(h.consulta, 'mandar_plantilla_whatsapp',
      { conductor_id: g.beto.id, plantilla: 'aviso_oficina_ia', valores: [{ variable: '{{1}}', valor: 'Beto' }] }, g.W);
    assert.match(p.resumen, new RegExp(`^Mandar por WhatsApp la plantilla «aviso_oficina_ia» a Betoia Wasap \\(ficha ${g.beto.id}\\): «Hola Beto, te escribimos.*»\\. La cobra Meta aunque no conteste; el bot se pausa 30 min con esa persona\\.$`));
    assert.equal(p.detalle.de_pago, true);
    const antes = bloqueadosWhatsapp();
    await ejecutar('mandar_plantilla_whatsapp', p, g.W);
    assert.equal(bloqueadosWhatsapp(), antes + 1, 'frenada por el cortafuegos de MODO_PRUEBAS');
    assert.deepEqual(salidas, [], 'nada llegó a la red');
    const m = (await h.consulta(`SELECT tipo, texto, origen, usuario_id FROM whatsapp_mensaje WHERE telefono = '34600000102'`)).rows;
    assert.deepEqual(m.map(x => [x.tipo, x.texto, x.origen, Number(x.usuario_id)]),
      [['plantilla', 'Hola Beto, te escribimos desde la oficina de Telecab: contéstanos por aquí.', 'oficina', g.laura.id]]);

    // A Ana, con la ventana abierta: se puede, pero el detalle avisa de que el texto sería gratis.
    const a = await preparar(h.consulta, 'mandar_plantilla_whatsapp', { conductor_id: g.ana.id, plantilla: 'aviso_oficina_ia', valores: [{ variable: '1', valor: 'Ana' }] }, g.W);
    assert.match(a.detalle.aviso, /sería gratis/);
  } finally {
    envios.plantillasCrudas = crudas;
    envios.olvidarDefiniciones();
  }
}));
