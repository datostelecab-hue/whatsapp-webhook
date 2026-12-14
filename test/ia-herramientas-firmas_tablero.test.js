// ============================================================
// LA IA · FIRMAS Y TABLERO (asistentes de IA, etapa 1: solo lectura)
// ============================================================
// Las tres herramientas de modules/IA/herramientas/firmas_tablero.js, llamadas
// directamente con un «quien» inventado y datos de fábrica:
//   · estado_firmas: lo pendiente, lo de una persona y un envío; lo que le falta
//     para aprobarse es lo MISMO que pide aprobar; nunca el detalle, la nota,
//     el email, el móvil ni el DNI; la llave '/firmas' (o el rol, como la pantalla).
//   · mis_tareas: la misma visibilidad que «Mi tablero» (Organización, no
//     llaves); las sensibles, sin título ni textos; la resolución de un ticket
//     no sale; los filtros y el resumen.
//   · ver_tarea: la historia y los comentarios, recortados en las sensibles; el
//     mensaje de un privado, solo a quien está en él; una que no se ve es igual
//     que una que no existe.
// Cada llamada va dentro del contexto de solo lectura (la guarda de services/db)
// y, además, se comprueba en la propia base que la transacción no escribió nada.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');

const push = require('../services/notificacionesPush');
const contadores = require('../services/contadores');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const tablero = require('../services/tablero');
const organizacion = require('../services/organizacion');
const firmas = require('../modules/RRHH/firmas.service');
const chat = require('../modules/Chat/chat.service');
const familia = require('../modules/IA/herramientas/firmas_tablero');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

// Las notificaciones al móvil, apuntadas en vez de mandadas.
const enviarPush = push.enviar;
beforeEach(() => { chat.olvidar(); push.enviar = async () => ({}); });
afterEach(() => { push.enviar = enviarPush; contadores.olvidar(); });

// Un tipo de tarjeta sensible de mentira, en el grupo de las bajas médicas.
tablero.registrarTipo('baja_de_prueba', { etiqueta: 'Baja médica: comprobar prórroga o alta', abrir: 'Abrir la baja', cierreManual: false });

// ── Ayudas ──────────────────────────────────────────────────────────────────

/** El «quien» que el núcleo le pasa a una herramienta, con las llaves de esa persona. */
function quienDe(u, { rol = 'oficina', claves = [], accesoTotal = false } = {}) {
  const tiene = new Set(claves);
  return {
    usuarioId: u.id, nombre: u.nombre, rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const c = permisos.claveDeRuta(path, metodo);
      return !c || tiene.has(c);
    },
  };
}
async function llaves(consulta, u, claves) {
  for (const c of claves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, c]);
}

/** Lo que ha escrito ya esta transacción (filas metidas, cambiadas o borradas). */
async function escrituras(consulta) {
  const r = await consulta('SELECT COALESCE(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint AS n FROM pg_stat_xact_user_tables');
  return Number(r.rows[0].n);
}

/** Una herramienta como la llama el núcleo: en solo lectura. Y sin escribir nada. */
async function usar(consulta, nombre, args, quien) {
  const h = familia.find(x => x.nombre === nombre);
  const antes = await escrituras(consulta);
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h.ejecutar(args, quien));
  assert.equal(await escrituras(consulta), antes, `${nombre} no escribe nada en la base`);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r, `${nombre} devuelve un objeto plano`);
  return r;
}
const paraLaIA = re => e => e && e.paraLaIA === true && re.test(e.message);
const noSale = (r, cosas) => {
  const texto = JSON.stringify(r);
  for (const x of cosas) assert.ok(!texto.includes(x), `no sale «${x}»`);
};
const manana = () => {
  const [a, m, d] = hoyMadrid().split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + 1)).toISOString().slice(0, 10);
};

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: tres herramientas bien formadas, con la llave de su pantalla', () => {
  assert.deepEqual(familia.map(h => h.nombre), ['estado_firmas', 'mis_tareas', 'ver_tarea']);
  const llave = h => permisos.claveDeRuta(h.ruta[1], h.ruta[0]);
  assert.deepEqual(familia.map(llave), ['/firmas', null, null], 'Firmas con su llave; el tablero, libre como su pantalla');
  for (const h of familia) {
    assert.match(h.nombre, /^[a-z][a-z0-9_]{2,63}$/);
    assert.equal(h.entrada.type, 'object');
    assert.equal(h.entrada.additionalProperties, false, `${h.nombre}: no admite argumentos de más`);
    assert.ok(['bajo', 'alto'].includes(h.coste));
    assert.ok(h.descripcion.length > 300 && /No (aprueba|crea|cambia)/.test(h.descripcion), `${h.nombre}: dice qué NO hace`);
    assert.equal(typeof h.ejecutar, 'function');
  }
});

// ── estado_firmas ───────────────────────────────────────────────────────────

const CAMPOS_ENVIO = ['id', 'tipo', 'tipo_etiqueta', 'titulo', 'estado', 'estado_etiqueta', 'canal', 'origen', 'persona',
  'fechas', 'quien', 'tiene_pdf', 'tiene_firmado', 'es_plantilla', 'pide_codigo_sms', 'enlace'];

async function colaDeFirmas({ consulta, fabrica }) {
  const diana = await fabrica.usuario({ nombre: 'Diana' });
  await llaves(consulta, diana, ['/firmas', '/firmas/aprobar']);
  const lectora = await fabrica.usuario({ nombre: 'Lectora' });
  await llaves(consulta, lectora, ['/firmas']);
  const ana = await fabrica.conductor({ nombre: 'Anafirma', apellidos: 'Pruebauno' });
  await consulta(`UPDATE conductor SET email = 'anafirma@telecab.invalid', dni_nie = '00000000T' WHERE id = $1`, [ana.id]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600000001', 'manual', TRUE)`, [ana.id]);
  const beto = await fabrica.conductor({ nombre: 'Betofirma', apellidos: 'Pruebados' });
  const D = { usuarioId: diana.id, rol: 'oficina' };
  // La carta de baja voluntaria es una plantilla de YouTrust (sin PDF); la suspensión lleva su PDF.
  const carta = Number((await firmas.crear({ conductorId: ana.id, tipo: 'baja_voluntaria' }, D)).id);
  const susp = Number((await firmas.crear({ conductorId: beto.id, tipo: 'suspension', titulo: 'Suspensión del 01/12',
    nota: 'Llamó: está de baja por ansiedad' }, D)).id);
  // Lo que nunca sale: el detalle (DNI, hechos de la carta).
  await consulta(`UPDATE firma_envio SET detalle = $2::jsonb WHERE id = $1`,
    [susp, JSON.stringify({ dni: '00000001R', hechos: 'Faltó por una cita en el psiquiatra' })]);
  return { diana, D, L: quienDe(lectora, { claves: ['/firmas'] }), ana, beto, carta, susp };
}

test('estado_firmas: lo pendiente, con la lista blanca y sin DNI, email, móvil, detalle ni notas', () => conBase(async h => {
  const { L, beto, carta, susp } = await colaDeFirmas(h);
  const r = await usar(h.consulta, 'estado_firmas', {}, L);
  assert.deepEqual(r.filtro.estados, ['borrador', 'aprobado', 'enviado', 'error'], 'sin filtros, lo pendiente');
  assert.deepEqual(r.envios.map(e => e.id).sort((a, b) => a - b), [carta, susp].sort((a, b) => a - b));
  assert.deepEqual([r.resumen.total, r.total, r.recortada], [2, 2, false]);
  assert.deepEqual(r.resumen.por_estado, [{ estado: 'borrador', etiqueta: 'Por aprobar', n: 2 }]);

  const e = r.envios.find(x => x.id === susp);
  assert.deepEqual(Object.keys(e).sort(), [...CAMPOS_ENVIO].sort(), 'solo los campos de la lista blanca');
  assert.deepEqual([e.tipo, e.tipo_etiqueta, e.estado_etiqueta, e.canal, e.origen, e.enlace],
    ['suspension', 'Suspensión de empleo y sueldo', 'Por aprobar', 'youtrust', 'manual', `/firmas#${susp}`]);
  assert.deepEqual(e.persona, { conductor_id: beto.id, nombre: 'Pruebados, Betofirma' });
  assert.deepEqual([e.tiene_pdf, e.tiene_firmado, e.es_plantilla, e.pide_codigo_sms], [false, false, false, true]);
  assert.match(e.fechas.creado, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/, 'en AAAA-MM-DD HH:MM');
  assert.equal(e.fechas.creado.slice(0, 10), hoyMadrid());
  assert.deepEqual(e.quien, { creado_por: 'Diana De Prueba' });
  assert.equal(r.envios.find(x => x.id === carta).es_plantilla, true);
  noSale(r, ['00000000T', '00000001R', 'anafirma@telecab.invalid', '600000001', 'ansiedad', 'psiquiatra', 'firmante', 'detalle', 'nota']);
}));

test('estado_firmas con id: lo que le falta para aprobarse es lo mismo que pide aprobar, sin dar los valores', () => conBase(async h => {
  const { D, L, beto, carta, susp } = await colaDeFirmas(h);
  const falta = async id => (await usar(h.consulta, 'estado_firmas', { id }, L)).envio.faltan_para_aprobar;

  // La de Ana tiene todo: se puede aprobar.
  const f = await usar(h.consulta, 'estado_firmas', { id: carta }, L);
  assert.deepEqual(f.envio.faltan_para_aprobar, []);
  assert.match(f.aviso, /YouTrust/);
  noSale(f, ['00000000T', 'anafirma@telecab.invalid', '600000001', 'firmanteHoy', 'puedeAprobar']);

  // La de Beto: cada vez que se arregla una cosa, aprobar pide la siguiente, la misma que dice la herramienta.
  assert.deepEqual(await falta(susp), ['PDF', 'email', 'móvil']);
  await assert.rejects(firmas.aprobar(susp, {}, D), /PDF/);
  await h.consulta(`INSERT INTO adjunto (dueno_tipo, dueno_id, almacen, ruta, nombre, mime, bytes, sha256)
    VALUES ('firma_envio', $1, 'r2', 'pruebas/firma.pdf', 'carta.pdf', 'application/pdf', 10, repeat('a', 64))`, [String(susp)]);
  assert.deepEqual(await falta(susp), ['email', 'móvil']);
  await assert.rejects(firmas.aprobar(susp, {}, D), /email/);
  await h.consulta(`UPDATE conductor SET email = 'betofirma@telecab.invalid' WHERE id = $1`, [beto.id]);
  assert.deepEqual(await falta(susp), ['móvil']);
  await assert.rejects(firmas.aprobar(susp, {}, D), /móvil/);
  await h.consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '600000002', 'manual', TRUE)`, [beto.id]);
  assert.deepEqual(await falta(susp), [], 'un móvil de 9 cifras vale (lleva su +34)');
  await firmas.aprobar(susp, {}, D);
  await firmas.aprobar(carta, {}, D);

  // Aprobada, ya no se dice qué le falta.
  const ya = await usar(h.consulta, 'estado_firmas', { id: susp }, L);
  assert.deepEqual([ya.envio.estado, ya.envio.faltan_para_aprobar, ya.envio.tiene_pdf], ['aprobado', undefined, true]);
  assert.deepEqual(ya.envio.quien, { creado_por: 'Diana De Prueba', aprobado_por: 'Diana De Prueba', en_nombre_de: 'Diana De Prueba' });

  // Si salió por SMS certificado, cómo va; sin el número ni el texto del proveedor.
  const sms = (await h.consulta(`INSERT INTO sms_envio (asunto, mensaje, personas, origen, origen_id, estado)
    VALUES ('Carta', 'Tiene un documento', ARRAY[$1::bigint], 'firma', $2, 'enviado') RETURNING id`, [beto.id, String(susp)])).rows[0].id;
  await h.consulta(`INSERT INTO sms_destinatario (envio_id, conductor_id, movil, estado_texto, entregado_at, error)
    VALUES ($1, $2, '+34600000002', 'Entregado al +34600000002', now(), 'Reintento al 600000002')`, [sms, beto.id]);
  await h.consulta(`UPDATE firma_envio SET canal = 'sms', sms_envio_id = $2, estado = 'enviado', enviado_at = now() WHERE id = $1`, [susp, sms]);
  const s = await usar(h.consulta, 'estado_firmas', { id: susp }, L);
  assert.deepEqual([s.envio.canal, s.envio.sms.estado, s.envio.sms.con_certificado], ['sms', 'enviado', false]);
  assert.match(s.envio.sms.entregado, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  noSale(s, ['600000002', 'Reintento', 'estado_texto', 'betofirma@telecab.invalid']);
}));

test('estado_firmas: lo de una persona (por id o por nombre), los filtros, el resumen y el corte', () => conBase(async h => {
  const { D, L, ana, beto, carta, susp } = await colaDeFirmas(h);
  await firmas.aprobar(carta, {}, D);
  const otro = Number((await firmas.crear({ conductorId: ana.id, tipo: 'otro', titulo: 'Papel suelto' }, D)).id);
  await firmas.descartar(otro, { nota: 'tiene una baja médica' }, D);
  const ids = r => r.envios.map(e => e.id).sort((a, b) => a - b);
  const orden = (...x) => x.sort((a, b) => a - b);

  // Lo pendiente no lleva lo descartado; lo de una persona, todo.
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', {}, L)), orden(carta, susp));
  const deAna = await usar(h.consulta, 'estado_firmas', { conductor_id: ana.id }, L);
  assert.deepEqual(ids(deAna), orden(carta, otro));
  assert.deepEqual(deAna.resumen.por_estado.map(x => [x.estado, x.n]), [['aprobado', 1], ['descartado', 1]]);
  noSale(deAna, ['baja médica', 'Descartado:']);
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', { persona: 'PRUEBAUNO anafírma' }, L)), orden(carta, otro),
    'por el nombre, sin tildes ni mayúsculas y en cualquier orden');
  const varias = await usar(h.consulta, 'estado_firmas', { persona: 'firma' }, L);
  assert.deepEqual(varias.personas_que_casan.map(p => p.conductor_id).sort((a, b) => a - b), orden(ana.id, beto.id), 'casa con dos: se dicen');

  // Los filtros.
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', { estado: ['descartado'] }, L)), [otro]);
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', { tipo: 'suspension' }, L)), [susp]);
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', { desde: hoyMadrid() }, L)), orden(carta, susp));
  const nada = await usar(h.consulta, 'estado_firmas', { desde: manana() }, L);
  assert.deepEqual([nada.envios, nada.resumen.total], [[], 0]);
  assert.match(nada.nota, /No hay nada/);

  // El corte: el resumen cuenta todo lo filtrado.
  const uno = await usar(h.consulta, 'estado_firmas', { conductor_id: ana.id, limite: 1 }, L);
  assert.deepEqual([uno.envios.length, uno.total, uno.recortada, uno.resumen.total], [1, 2, true, 2]);

  // Una ficha de Barcelona sale igual: Firmas no distingue sede.
  const carla = Number((await h.consulta(`INSERT INTO conductor (nombre, apellidos, sede) VALUES ('Carlafirma', 'Pruebatres', 'barcelona')
    RETURNING id`)).rows[0].id);
  const deBarcelona = Number((await firmas.crear({ conductorId: carla, tipo: 'otro', titulo: 'Papel de Barcelona' }, D)).id);
  assert.deepEqual(ids(await usar(h.consulta, 'estado_firmas', { conductor_id: carla }, L)), [deBarcelona]);
  assert.ok(ids(await usar(h.consulta, 'estado_firmas', {}, L)).includes(deBarcelona), 'y en lo pendiente, con lo de Madrid');
}));

test('estado_firmas: los errores que ve la IA, la llave y el rol', () => conBase(async h => {
  const { L, susp } = await colaDeFirmas(h);
  await assert.rejects(usar(h.consulta, 'estado_firmas', { id: 999999999 }, L), paraLaIA(/No hay ningún envío a firma con el id 999999999/));
  await assert.rejects(usar(h.consulta, 'estado_firmas', { desde: '2026-02-30' }, L), paraLaIA(/«desde»/));
  await assert.rejects(usar(h.consulta, 'estado_firmas', { estado: ['inventado'] }, L), paraLaIA(/no existe/));
  // Sin la llave, ni la lista ni un envío (el núcleo ni se la enseña; si llegara, el servicio dice que no).
  const sin = quienDe(await h.fabrica.usuario({ nombre: 'Sinllave' }));
  assert.equal(sin.puede(...familia[0].ruta.slice().reverse()), false);
  await assert.rejects(usar(h.consulta, 'estado_firmas', {}, sin), paraLaIA(/permiso/));
  await assert.rejects(usar(h.consulta, 'estado_firmas', { id: susp }, sin), paraLaIA(/permiso/));
  // El desarrollador mira por su rol, como en la pantalla (firmas.puede).
  const dev = await h.fabrica.usuario({ rol: 'desarrollador', nombre: 'Dev' });
  const r = await usar(h.consulta, 'estado_firmas', {}, quienDe(dev, { rol: 'desarrollador', accesoTotal: true }));
  assert.equal(r.resumen.total, 2);
}));

test('estado_firmas: una cola grande no pasa del tope de la respuesta', () => conBase(async h => {
  const { L, beto } = await colaDeFirmas(h);
  await h.consulta(`INSERT INTO firma_envio (tipo, titulo, conductor_id, estado, nota)
    SELECT 'otro', left('Documento ' || g || repeat(' largo', 40), 200), $1, 'borrador', repeat('nota ', 400) FROM generate_series(1, 80) g`, [beto.id]);
  const r = await usar(h.consulta, 'estado_firmas', { limite: 50 }, L);
  assert.ok(JSON.stringify(r).length < 40000, `cabe: ${JSON.stringify(r).length} caracteres`);
  assert.deepEqual([r.resumen.total, r.recortada], [82, true]);
}));

// ── El tablero ──────────────────────────────────────────────────────────────

/**
 * Una oficina: Jefa es la superiora de Ana; Luis va por libre; Reparte tiene
 * «tareas_asigna» (lo ve todo). Y las tarjetas:
 *   t1  la pide Jefa a Ana, con un DNI y una cuenta en el texto;
 *   t2  la lleva Luis, vencida ayer, y Ana colabora;
 *   t3  una baja médica (sensible) que lleva Ana, bloqueada;
 *   t4  la de un ticket, cerrada hace dos días con su resolución;
 *   t5  por repartir;
 *   t6  la de Luis, que Ana no ve.
 */
async function oficina({ consulta, fabrica }) {
  const jefa = await fabrica.usuario({ nombre: 'Jefa' });
  const ana = await fabrica.usuario({ nombre: 'Ana' });
  const luis = await fabrica.usuario({ nombre: 'Luis' });
  const reparte = await fabrica.usuario({ nombre: 'Reparte' });
  await consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, 'tareas_asigna', FALSE, $1)`, [reparte.id]);
  await organizacion.ponerArea(ana.id, { area: 'rrhh', superiorId: jefa.id }, { quien: jefa.id });

  const t1 = (await tablero.crear(jefa.id, { titulo: 'Revisar el contrato de 00000002W', responsableId: ana.id, plazoDias: 3,
    descripcion: 'La cuenta nueva es ES91 2100 0418 4502 0005 1332 y el DNI 00000002W. Mira también el NAF 281234567840.' })).id;
  const t2 = (await tablero.crear(luis.id, { titulo: 'Llamar a la gestoría', responsableId: luis.id, plazoDias: 0 })).id;
  await consulta(`UPDATE tarea SET vence_el = CURRENT_DATE - 1 WHERE id = $1`, [t2]);
  await tablero.colaborador(luis.id, t2, { usuarioId: ana.id });
  const una = async (sql, p) => Number((await consulta(sql, p)).rows[0].id);
  const t3 = await una(`INSERT INTO tarea (tipo, titulo, descripcion, sensible, estado, responsable_id, plazo_dias, vence_el, plazo_desde, bloqueo_motivo)
    VALUES ('baja_de_prueba', 'Comprobar si hay prórroga o alta: Pepe Enfermo (fin previsto el 20/12)', 'El parte dice lumbalgia', TRUE,
            'bloqueada', $1, 2, CURRENT_DATE + 2, now(), 'Espera el parte de la lumbalgia') RETURNING id`, [ana.id]);
  await consulta(`INSERT INTO tarea_evento (tarea_id, tipo, autor_id, datos, motivo)
    VALUES ($1, 'estado', $2, '{"de":"por_hacer","a":"bloqueada"}', 'Espera el parte de la lumbalgia')`, [t3, ana.id]);
  const t4 = await una(`INSERT INTO tarea (tipo, origen_id, titulo, estado, responsable_id, cerrada_at, cerrada_por, cierre_nota)
    VALUES ('ticket', '1', 'Incidencia de nómina · Prueba · RH-T-1', 'cerrada', $1, now() - interval '2 days', $1,
            'Ticket ejecutado: tiene ansiedad y no viene') RETURNING id`, [ana.id]);
  await consulta(`INSERT INTO tarea_evento (tarea_id, tipo, autor_id, datos, motivo)
    VALUES ($1, 'cerrada', $2, '{"porSuOrigen":true}', 'Ticket ejecutado: tiene ansiedad y no viene')`, [t4, ana.id]);
  const t5 = await una(`INSERT INTO tarea (tipo, titulo, estado) VALUES ('manual', 'Repartir esto', 'por_asignar') RETURNING id`);
  const t6 = (await tablero.crear(luis.id, { titulo: 'Lo de Luis', responsableId: luis.id, plazoDias: 2 })).id;
  return {
    jefa: quienDe(jefa), ana: quienDe(ana), luis: quienDe(luis), reparte: quienDe(reparte),
    ids: { jefa: jefa.id, ana: ana.id, luis: luis.id }, t1, t2, t3, t4, t5, t6,
  };
}
const idsDe = r => r.tarjetas.map(t => t.id).sort((a, b) => a - b);
const ordenar = (...x) => x.sort((a, b) => a - b);
const SECRETOS_TABLERO = ['00000002W', '2100 0418', '281234567840', 'Pepe Enfermo', 'lumbalgia', 'ansiedad', '"puede"', 'colaboradores', 'origenId'];

test('mis_tareas: «Mi tablero» de quien pregunta, con las sensibles sin título ni textos', () => conBase(async h => {
  const o = await oficina(h);
  const r = await usar(h.consulta, 'mis_tareas', {}, o.ana);
  assert.equal(r.vista, 'mias');
  assert.deepEqual(idsDe(r), ordenar(o.t1, o.t2, o.t3), 'la que lleva, donde colabora y la baja; ni la cerrada ni la de Luis');
  assert.deepEqual(r.yo, { aprueba: false, reparte: false, ve_todo: false, personas_de_mi_equipo: 0 });
  assert.deepEqual([r.resumen.total, r.resumen.abiertas, r.resumen.vencidas], [3, 3, 1]);
  assert.deepEqual(r.resumen.por_grupo.find(g => g.grupo === 'bajas'), { grupo: 'bajas', etiqueta: 'Bajas médicas', n: 1 });

  const por = Object.fromEntries(r.tarjetas.map(t => [t.id, t]));
  assert.deepEqual([por[o.t1].mi_papel, por[o.t2].mi_papel, por[o.t3].mi_papel], ['la llevo', 'colaboro', 'la llevo']);
  assert.deepEqual([por[o.t2].vencida, por[o.t2].plazo.semaforo, por[o.t1].vencida], [true, 'rojo', false]);
  assert.deepEqual(por[o.t1].pedida_por, { id: o.ids.jefa, nombre: 'Jefa De Prueba' });
  assert.equal(por[o.t1].enlace, `/tablero?tarjeta=${o.t1}`);
  assert.match(por[o.t1].plazo.vence_el, /^\d{4}-\d{2}-\d{2}$/);
  assert.match(por[o.t1].creada, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  // El texto libre que sale, con el DNI, la cuenta y el NAF tapados.
  assert.equal(por[o.t1].titulo, 'Revisar el contrato de •••');
  assert.match(por[o.t1].descripcion, /^La cuenta nueva es ••• y el DNI •••\. Mira también el NAF •••\.$/);
  // La baja: su tipo en vez del título, y nada de sus textos.
  assert.deepEqual([por[o.t3].titulo, por[o.t3].sensible, por[o.t3].grupo, por[o.t3].estado],
    ['Baja médica: comprobar prórroga o alta', true, 'Bajas médicas', 'bloqueada']);
  assert.equal(por[o.t3].descripcion, undefined);
  assert.equal(por[o.t3].bloqueo_motivo, undefined);
  noSale(r, SECRETOS_TABLERO);
  assert.match(r.aviso, /sensibles/);
}));

test('mis_tareas: los filtros, las acabadas y el resumen de todo lo filtrado', () => conBase(async h => {
  const o = await oficina(h);
  const con = args => usar(h.consulta, 'mis_tareas', args, o.ana);
  assert.deepEqual(idsDe(await con({ solo_las_que_llevo: true })), ordenar(o.t1, o.t3));
  assert.deepEqual(idsDe(await con({ solo_vencidas: true })), [o.t2]);
  assert.deepEqual(idsDe(await con({ grupo: 'bajas' })), [o.t3]);
  assert.deepEqual(idsDe(await con({ vence_hasta: hoyMadrid() })), [o.t2]);
  assert.deepEqual(idsDe(await con({ estado: ['bloqueada'] })), [o.t3]);

  // Las acabadas, solo si se piden; la de un ticket, sin su resolución.
  const conCerradas = await con({ cerradas_ultimos_dias: 7 });
  assert.deepEqual(idsDe(conCerradas), ordenar(o.t1, o.t2, o.t3, o.t4));
  const ticket = conCerradas.tarjetas.find(t => t.id === o.t4);
  assert.deepEqual([ticket.estado, ticket.cierre_nota, ticket.titulo], ['cerrada', undefined, 'Incidencia de nómina · Prueba · RH-T-1']);
  assert.match(ticket.cerrada, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(idsDe(await con({ estado: ['cerrada'] })), [o.t4], 'pedir un estado final trae las de 14 días');
  assert.deepEqual(idsDe(await con({ cerradas_ultimos_dias: 1, estado: ['cerrada'] })), [], 'la de hace dos días, fuera');
  noSale(conCerradas, SECRETOS_TABLERO);

  // El corte: el resumen cuenta todo lo filtrado.
  const una = await con({ limite: 1 });
  assert.deepEqual([una.tarjetas.length, una.total, una.recortada, una.resumen.total], [1, 3, true, 3]);
  await assert.rejects(con({ vence_hasta: '2026-13-01' }), paraLaIA(/«vence_hasta»/));
  await assert.rejects(con({ estado: ['hecha'] }), paraLaIA(/no existe/));
}));

test('mis_tareas: la misma visibilidad que la pantalla (equipo, persona, pendientes), sin llaves', () => conBase(async h => {
  const o = await oficina(h);
  // La jefa ve lo que lleva su gente, con la baja recortada igual.
  const eq = await usar(h.consulta, 'mis_tareas', { vista: 'equipo' }, o.jefa);
  assert.deepEqual(idsDe(eq), ordenar(o.t1, o.t3));
  assert.deepEqual(eq.yo, { aprueba: false, reparte: false, ve_todo: false, personas_de_mi_equipo: 1 });
  const p3 = eq.tarjetas.find(t => t.id === o.t3);
  assert.deepEqual([p3.mi_papel, p3.titulo], ['de mi equipo', 'Baja médica: comprobar prórroga o alta']);
  assert.equal(eq.tarjetas.find(t => t.id === o.t1).mi_papel, 'la pedí');
  noSale(eq, SECRETOS_TABLERO);
  assert.deepEqual(idsDe(await usar(h.consulta, 'mis_tareas', { vista: 'persona', persona_id: o.ids.ana }, o.jefa)), ordenar(o.t1, o.t3));

  // Lo de quien no es de su equipo, no: como en la pantalla, ni se sabe si existe.
  await assert.rejects(usar(h.consulta, 'mis_tareas', { vista: 'persona', persona_id: o.ids.luis }, o.jefa), paraLaIA(/No puedes ver el tablero/));
  await assert.rejects(usar(h.consulta, 'mis_tareas', { vista: 'persona' }, o.jefa), paraLaIA(/persona_id/));
  const sinEquipo = await usar(h.consulta, 'mis_tareas', { vista: 'equipo' }, o.ana);
  assert.deepEqual([sinEquipo.tarjetas, sinEquipo.resumen.total], [[], 0]);
  assert.match(sinEquipo.nota, /no le da equipo/);

  // Lo que hay por repartir: solo para quien reparte.
  const nada = await usar(h.consulta, 'mis_tareas', { vista: 'pendientes' }, o.ana);
  assert.deepEqual(nada.tarjetas, []);
  assert.match(nada.nota, /no reparte ni aprueba/);
  const rep = await usar(h.consulta, 'mis_tareas', { vista: 'pendientes' }, o.reparte);
  assert.deepEqual(idsDe(rep), [o.t5]);
  assert.deepEqual([rep.tarjetas[0].mi_papel, rep.yo.reparte, rep.yo.ve_todo], ['por repartir', true, true]);
  // Quien reparte lo ve todo, también la de Luis; y las sensibles, recortadas igual.
  const todo = await usar(h.consulta, 'mis_tareas', { vista: 'equipo' }, o.reparte);
  assert.ok([o.t1, o.t2, o.t3, o.t6].every(id => idsDe(todo).includes(id)));
  noSale(todo, SECRETOS_TABLERO);

  // El rol no da más: un desarrollador sin funciones de Organización ve solo lo suyo.
  const dev = await h.fabrica.usuario({ rol: 'desarrollador', nombre: 'Dev' });
  const d = await usar(h.consulta, 'mis_tareas', { vista: 'equipo' }, quienDe(dev, { rol: 'desarrollador', accesoTotal: true }));
  assert.deepEqual(d.tarjetas, []);
}));

test('mis_tareas: muchas tarjetas largas no pasan del tope de la respuesta', () => conBase(async h => {
  const o = await oficina(h);
  await h.consulta(`INSERT INTO tarea (tipo, titulo, descripcion, estado, responsable_id, creada_por)
    SELECT 'manual', left('Tarea larga ' || g || repeat(' palabra', 40), 200), repeat('texto largo ', 300), 'por_hacer', $1, $1
      FROM generate_series(1, 60) g`, [o.ids.ana]);
  const r = await usar(h.consulta, 'mis_tareas', { limite: 40 }, o.ana);
  assert.ok(JSON.stringify(r).length < 40000, `cabe: ${JSON.stringify(r).length} caracteres`);
  assert.deepEqual([r.resumen.total, r.recortada], [63, true]);
  assert.ok(r.tarjetas.every(t => !t.descripcion || t.descripcion.length <= 240));
}));

// ── ver_tarea ───────────────────────────────────────────────────────────────

test('ver_tarea: la historia y los comentarios de una tarea normal, con lo sensible tapado', () => conBase(async h => {
  const o = await oficina(h);
  await tablero.comentar(o.ids.jefa, o.t1, { texto: 'Su cuenta nueva: ES91 2100 0418 4502 0005 1332. Avísame cuando esté.' });
  await tablero.mover(o.ids.ana, o.t1, { estado: 'bloqueada', motivo: 'Falta el DNI 00000002W de la ficha' });
  const r = await usar(h.consulta, 'ver_tarea', { id: o.t1 }, o.ana);
  assert.deepEqual([r.tarjeta.id, r.tarjeta.estado, r.tarjeta.bloqueo_motivo], [o.t1, 'bloqueada', 'Falta el DNI ••• de la ficha']);
  assert.match(r.tarjeta.descripcion, /La cuenta nueva es •••/);
  assert.deepEqual(r.comentarios.lista.map(c => [c.quien, c.texto]), [['Jefa De Prueba', 'Su cuenta nueva: •••. Avísame cuando esté.']]);
  assert.match(r.comentarios.lista[0].cuando, /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  assert.deepEqual(r.historia.lista.map(e => e.que), ['creada', 'estado']);
  const mov = r.historia.lista[1];
  assert.deepEqual([mov.quien, mov.detalle, mov.motivo], ['Ana De Prueba', { de: 'por_hacer', a: 'bloqueada' }, 'Falta el DNI ••• de la ficha']);
  assert.deepEqual(r.historia.lista[0].detalle.responsable, 'Ana De Prueba');
  assert.deepEqual(r.ficheros, { total: 0 });
  assert.equal(r.aviso, undefined);
  noSale(r, SECRETOS_TABLERO);
}));

test('ver_tarea: una sensible, sin título, comentarios ni motivos; un ticket, sin su resolución', () => conBase(async h => {
  const o = await oficina(h);
  await tablero.comentar(o.ids.ana, o.t3, { texto: 'La mutua dice que es una hernia' });
  const r = await usar(h.consulta, 'ver_tarea', { id: o.t3 }, o.ana);
  assert.deepEqual([r.tarjeta.titulo, r.tarjeta.sensible, r.tarjeta.bloqueo_motivo], ['Baja médica: comprobar prórroga o alta', true, undefined]);
  assert.deepEqual(r.comentarios.lista.map(c => Object.keys(c).sort()), [['cuando', 'quien']], 'de quién y cuándo, sin el texto');
  assert.deepEqual(r.historia.lista.map(e => [e.que, e.quien, e.detalle, e.motivo]), [['estado', 'Ana De Prueba', undefined, undefined]]);
  assert.match(r.aviso, /sensibles/);
  noSale(r, [...SECRETOS_TABLERO, 'hernia']);
  // La jefa la ve igual de recortada.
  noSale(await usar(h.consulta, 'ver_tarea', { id: o.t3 }, o.jefa), [...SECRETOS_TABLERO, 'hernia']);

  const tk = await usar(h.consulta, 'ver_tarea', { id: o.t4 }, o.ana);
  assert.deepEqual([tk.tarjeta.cierre_nota, tk.historia.lista[0].que, tk.historia.lista[0].motivo], [undefined, 'cerrada', undefined]);
  assert.match(tk.aviso, /Ticketera/);
  noSale(tk, SECRETOS_TABLERO);
}));

test('ver_tarea: una que no se ve es igual que una que no existe', () => conBase(async h => {
  const o = await oficina(h);
  let deOtra = null;
  let inexistente = null;
  await assert.rejects(usar(h.consulta, 'ver_tarea', { id: o.t6 }, o.ana), e => { deOtra = e; return e.paraLaIA === true; });
  await assert.rejects(usar(h.consulta, 'ver_tarea', { id: 999999999 }, o.ana), e => { inexistente = e; return e.paraLaIA === true; });
  assert.equal(deOtra.message.replace(String(o.t6), 'N'), inexistente.message.replace('999999999', 'N'));
  assert.match(deOtra.message, /no existe o no es de las que puedes ver/);
  // Quien la lleva, sí.
  assert.equal((await usar(h.consulta, 'ver_tarea', { id: o.t6 }, o.luis)).tarjeta.titulo, 'Lo de Luis');
}));

test('ver_tarea: el mensaje de un canal privado, solo a quien está en él', () => conBase(async h => {
  const p = {};
  for (const n of ['Ignacio', 'Karen', 'Laura']) p[n] = await h.fabrica.usuario({ nombre: n });
  await h.consulta(`INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, 'chat_canales', FALSE, $1)`, [p.Ignacio.id]);
  for (const u of Object.values(p)) await chat.canales(u.id);
  const canal = (await chat.crearCanal(p.Ignacio.id, { nombre: 'escalaciones-prueba', tipo: 'privado' })).id;
  await chat.anadir(p.Ignacio.id, canal, { usuarioId: p.Karen.id });
  const m = (await chat.enviar(p.Karen.id, canal, { texto: 'El DNI de Pepe es 00000003A: revisad la caja' })).mensaje;
  const t = (await chat.convertirEnTarea(p.Karen.id, m.id, { titulo: 'Revisar la caja', responsableId: p.Laura.id, plazoDias: 2 })).tarea;

  // Laura la lleva pero no está en el privado: de dónde y de quién, sin el texto.
  const laura = await usar(h.consulta, 'ver_tarea', { id: t.id }, quienDe(p.Laura));
  assert.deepEqual([laura.origen.donde, laura.origen.privado, laura.origen.texto], ['#escalaciones-prueba', true, undefined]);
  assert.match(laura.origen.nota, /privado/);
  noSale(laura, ['00000003A', 'revisad la caja']);
  // Karen está en el canal: el texto, con el DNI tapado.
  const karen = await usar(h.consulta, 'ver_tarea', { id: t.id }, quienDe(p.Karen));
  assert.equal(karen.origen.texto, 'El DNI de Pepe es •••: revisad la caja');
  assert.equal(karen.tarjeta.mi_papel, 'la pedí');
}));

test('ver_tarea: una tarea muy comentada no pasa del tope; salen los comentarios más recientes', () => conBase(async h => {
  const o = await oficina(h);
  await h.consulta(`INSERT INTO tarea_comentario (tarea_id, autor_id, texto, creado_at)
    SELECT $1, $2, 'Comentario ' || g || ' ' || repeat('bla ', 990), now() + g * interval '1 minute' FROM generate_series(1, 30) g`, [o.t1, o.ids.jefa]);
  const r = await usar(h.consulta, 'ver_tarea', { id: o.t1 }, o.ana);
  assert.ok(JSON.stringify(r).length < 40000, `cabe: ${JSON.stringify(r).length} caracteres`);
  assert.deepEqual([r.comentarios.total, r.comentarios.recortada], [30, true]);
  assert.match(r.comentarios.lista[r.comentarios.lista.length - 1].texto, /^Comentario 30 /, 'el último, el más reciente');
  assert.ok(r.comentarios.lista.every(c => c.texto.length <= 800));
}));
