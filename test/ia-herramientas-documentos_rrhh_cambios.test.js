// ============================================================
// LA IA · RR. HH. DOCUMENTAL (asistentes de IA, etapa 2: la IA hace cambios)
// ============================================================
// Las herramientas de modules/IA/herramientas/documentos_rrhh_cambios.js,
// llamadas como las llama el núcleo, con un «quien» inventado y datos de fábrica:
//   · `preparar` dentro del contexto de SOLO LECTURA (la guarda de services/db
//     pilla cualquier escritura escondida) y, además, se comprueba en la propia
//     base que la transacción no escribió nada;
//   · `ejecutar` dentro del contexto firmado, y se mira el efecto en la base y
//     que el libro de auditoría lo firma con esa persona;
//   · los «no» de la pantalla (llaves, estados, reglas) llegan legibles a la IA;
//   · lo que sale fuera (Mensatek, el correo) NO sale de verdad: MODO_PRUEBAS lo
//     frena, y aquí se comprueba (el SMS queda «Simulado (modo pruebas)» y el
//     correo «modo pruebas: el correo no sale»).
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test, beforeEach, afterEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// El almacén de ficheros, en una carpeta de este fichero (como test/adjuntos.test.js).
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'telecab-ia-documentos-'));
process.env.ALMACEN = 'disco';
process.env.ALMACEN_DIR = DIR;
// El correo, sin buzón de pruebas ni desvío: así se ve que MODO_PRUEBAS lo frena.
delete process.env.CORREO_PRUEBAS;
delete process.env.CORREO_PRUEBAS_A;

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const parametros = require('../services/parametros');
const push = require('../services/notificacionesPush');
const contadores = require('../services/contadores');
const modoPruebas = require('../services/modoPruebas');
const adjuntos = require('../services/adjuntos');
const firmas = require('../modules/RRHH/firmas.service');
const sms = require('../modules/RRHH/sms.service');
const comunicados = require('../modules/RRHH/comunicados.service');
const sanciones = require('../modules/RRHH/sanciones.service');
const finiquitos = require('../modules/RRHH/finiquitos.service');
const { validar } = require('../modules/IA/validarEntrada');
const familia = require('../modules/IA/herramientas/documentos_rrhh_cambios');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

// Los datos de la empresa que pide Mensatek, y el correo de la gestoría: de mentira.
const PARAMETROS = { 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA DE PRUEBA',
  'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 };
const valorReal = parametros.valor;
const enviarPush = push.enviar;
const enviarSms = sms.enviar;
let extraParametros = {};
beforeEach(() => {
  extraParametros = {};
  parametros.valor = async k => (k in extraParametros ? extraParametros[k] : k in PARAMETROS ? PARAMETROS[k] : valorReal(k));
  push.enviar = async () => ({});
  // En el ERP el SMS sale en segundo plano, con su propia conexión. Aquí hay UNA
  // (la del test, con sus SAVEPOINT): se espera a que acabe, como hace
  // test/sms-certificado.test.js. Lo que sale es lo mismo.
  sms.enviar = (id, quien, o = {}) => enviarSms(id, quien, { ...o, esperar: true });
});
afterEach(() => { parametros.valor = valorReal; push.enviar = enviarPush; sms.enviar = enviarSms; contadores.olvidar(); });
after(() => { fs.rmSync(DIR, { recursive: true, force: true }); });

const PDF = Buffer.from('%PDF-1.4\n% documento de prueba\n%%EOF\n');

// ── Ayudas ──────────────────────────────────────────────────────────────────

/** El «quien» que el núcleo le pasa a una herramienta, con las llaves de esa persona. */
function quienDe(u, { rol = 'oficina', claves = [], accesoTotal = false } = {}) {
  const tiene = new Set(claves);
  return {
    usuarioId: u.id, nombre: `${u.nombre} ${u.apellidos}`.trim(), rol, accesoTotal,
    puede(ruta, metodo = 'GET') {
      if (accesoTotal) return true;
      const c = permisos.claveDeRuta(ruta, metodo);
      return !c || tiene.has(c);
    },
  };
}
/** Una persona de la oficina con esas llaves (en la base y en su «quien»). */
async function oficina({ consulta, fabrica }, nombre, claves, { rol = 'oficina' } = {}) {
  const u = await fabrica.usuario({ rol, nombre });
  for (const c of claves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, c]);
  permisos.invalidar(u.id);
  return { u, q: quienDe(u, { rol, claves }) };
}

/** Lo que ha escrito ya esta transacción (filas metidas, cambiadas o borradas). */
async function escrituras(consulta) {
  const r = await consulta('SELECT COALESCE(sum(n_tup_ins + n_tup_upd + n_tup_del), 0)::bigint AS n FROM pg_stat_xact_user_tables');
  return Number(r.rows[0].n);
}

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `existe ${nombre}`);
  return h;
};

/** Como el núcleo: valida los argumentos, mira `puedeUsar` y prepara EN SOLO LECTURA. Y sin escribir nada. */
async function preparar(consulta, nombre, args, quien) {
  const h = herramienta(nombre);
  const v = validar(h.entrada, args);
  if (!v.ok) throw Object.assign(new Error(v.error), { paraLaIA: true, deArgumentos: true });
  if (h.puedeUsar && !h.puedeUsar(quien)) throw Object.assign(new Error('sin permiso'), { sinPermiso: true });
  const antes = await escrituras(consulta);
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h.preparar(v.valor, quien));
  assert.equal(await escrituras(consulta), antes, `${nombre}: preparar no escribe nada`);
  assert.equal(typeof r.resumen, 'string');
  assert.ok(r.resumen.length > 20 && r.resumen.length <= 300, `${nombre}: el resumen es una frase de ≤ 300 (${r.resumen.length}): ${r.resumen}`);
  assert.deepEqual(JSON.parse(JSON.stringify(r.datos)), r.datos, `${nombre}: los datos son JSON puro`);
  return r;
}
/** Como propuestas.service al confirmar: fuera del solo lectura, firmado con la persona. */
async function ejecutar(nombre, datos, quien) {
  const h = herramienta(nombre);
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: `ia · ${nombre}`.slice(0, 40), motivo: 'prueba' },
    () => h.ejecutar(JSON.parse(JSON.stringify(datos)), quien));
  assert.equal(typeof r.hecho, 'string');
  return r;
}
/** Una herramienta de LEER, en solo lectura y sin escribir. */
async function leer(consulta, nombre, args, quien) {
  const h = herramienta(nombre);
  const v = validar(h.entrada, args);
  assert.ok(v.ok, v.error);
  const antes = await escrituras(consulta);
  const r = await contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h.ejecutar(v.valor, quien));
  assert.equal(await escrituras(consulta), antes, `${nombre} no escribe nada`);
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r, `${nombre} devuelve un objeto plano`);
  return r;
}

const paraLaIA = re => e => e && e.paraLaIA === true && re.test(e.message);
/** Quién firma en el libro el último cambio de un registro. */
async function firmaDelLibro(consulta, tabla, registro) {
  const r = await consulta(`SELECT usuario_id FROM auditoria WHERE tabla = $1 AND registro = $2 ORDER BY id DESC LIMIT 1`, [tabla, String(registro)]);
  return r.rows[0] ? Number(r.rows[0].usuario_id) : null;
}
/** Espera a lo que hace un servicio en segundo plano (los SMS, los correos). */
async function esperar(fn, ms = 8000) {
  const fin = Date.now() + ms;
  for (;;) {
    if (await fn()) return;
    if (Date.now() > fin) throw new Error('No terminó lo de segundo plano');
    await new Promise(r => setTimeout(r, 40));
  }
}
const sumarDias = (iso, n) => {
  const [a, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(a, m - 1, d + n)).toISOString().slice(0, 10);
};

/** Un DNI de mentira con su letra de control (que pase services/dni), distinto para cada ficha. */
const dniDe = id => { const n = String(30000000 + Number(id)).slice(-8); return n + 'TRWAGMYFPDXBNJZSQVHLCKE'[Number(n) % 23]; };

/** Un conductor con email, móvil y DNI (todo inventado). */
async function conductorCompleto({ consulta, fabrica }, nombre, { email = true, movil = true, dni = true } = {}) {
  const c = await fabrica.conductor({ nombre, apellidos: 'Pruebadoc' });
  await consulta('UPDATE conductor SET email = $2, dni_nie = $3 WHERE id = $1',
    [c.id, email ? `${nombre.toLowerCase()}@telecab.invalid` : null, dni ? dniDe(c.id) : null]);
  if (movil) await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, $2, 'manual', TRUE)`,
    [c.id, `+3460000${String(c.id).padStart(4, '0').slice(-4)}`]);
  return c;
}

/** Un fichero que la IA ya subió (la fila de ia_fichero, como la deja ficheros.service). */
async function ficheroSubido(consulta, u, { nombre = 'carta.pdf', mime = 'application/pdf', contenido = PDF } = {}) {
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ('https://programa.invalid/cliente', 'Programa de prueba',
    ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`);
  const con = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso)
    VALUES ($1, 'https://programa.invalid/cliente', 'http://localhost:3100/mcp') RETURNING id`, [u.id])).rows[0].id;
  const r = await consulta(`INSERT INTO ia_fichero (conexion_id, usuario_id, huella_enlace, nombre, mime, tamano, huella, contenido, subido_en, caduca_en)
    VALUES ($1, $2, md5(random()::text), $3, $4, $5, md5(random()::text), $6, now(), now() + interval '1 day') RETURNING id`,
  [con, u.id, nombre, mime, contenido.length, contenido]);
  return Number(r.rows[0].id);
}

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: bien formada, cada cambio en dos pasos y diciendo que se confirma', () => {
  const nombres = familia.map(h => h.nombre);
  assert.equal(new Set(nombres).size, nombres.length, 'sin nombres repetidos');
  const escriben = familia.filter(h => h.escribe);
  assert.ok(escriben.length >= 30, `${escriben.length} herramientas que cambian algo`);
  for (const h of familia) {
    assert.match(h.nombre, /^[a-z][a-z0-9_]{2,63}$/);
    assert.equal(h.entrada.type, 'object');
    assert.equal(h.entrada.additionalProperties, false, `${h.nombre}: no admite argumentos de más`);
    assert.ok(h.descripcion.length > 150, `${h.nombre}: se explica`);
    if (h.escribe) {
      assert.equal(typeof h.preparar, 'function');
      assert.equal(h.ruta[0], 'POST', `${h.nombre}: la ruta es la de escribir de su pantalla`);
      assert.match(h.descripcion, /Prepara el cambio: no se hace hasta que la persona lo confirma\.$/, `${h.nombre}`);
    } else {
      assert.equal(h.ruta[0], 'GET');
      assert.equal(h.preparar, undefined);
    }
  }
  // Lo que sale fuera lo dice la descripción.
  assert.match(herramienta('mandar_sms_certificado').descripcion, /GASTA CRÉDITOS/);
  assert.match(herramienta('aprobar_comunicado').descripcion, /CORREO/);
  assert.match(herramienta('aprobar_finiquito').descripcion, /MANDA POR CORREO/);
});

test('las llaves: a quien no tiene la de hacer cada cosa ni se le ofrece', () => {
  const ofrecidas = quien => familia.filter(h => quien.puede(h.ruta[1], h.ruta[0]) && (!h.puedeUsar || h.puedeUsar(quien))).map(h => h.nombre);
  const solo = (claves, rol = 'oficina') => ofrecidas(quienDe({ id: 1, nombre: 'X', apellidos: '' }, { rol, claves }));
  // Mirar no es hacer.
  const mira = solo(['/firmas', '/sms', '/comunicados', '/disciplina', '/finiquitos', '/descuentos']);
  assert.deepEqual(mira.sort(), ['ver_comunicados', 'ver_descuentos', 'ver_finiquitos', 'ver_sanciones', 'ver_sms_certificados'].sort());
  assert.ok(solo(['/firmas', '/firmas/aprobar']).includes('aprobar_firmas'));
  assert.ok(!solo(['/sms']).includes('mandar_sms_certificado'));
  assert.ok(solo(['/sms', '/sms/enviar']).includes('mandar_sms_certificado'));
  assert.ok(!solo(['/comunicados', '/comunicados/preparar']).includes('aprobar_comunicado'));
  assert.ok(solo(['/comunicados', '/comunicados/preparar']).includes('devolver_comunicado'), 'quien prepara también puede retirarlo');
  assert.ok(solo(['/disciplina', '/disciplina/abrir']).includes('descartar_sancion'), 'quien abre descarta las propuestas');
  assert.ok(!solo(['/disciplina', '/disciplina/abrir']).includes('aprobar_sancion'));
  assert.ok(solo(['/descuentos', '/recaudacion/nomina']).includes('proponer_descuento'), 'el efectivo también desde Recaudación');
  // La Ticketera: con su bandeja, como su pantalla.
  assert.ok(solo(['/ticketera']).includes('cambiar_estado_ticket'));
  assert.ok(!solo([]).includes('cambiar_estado_ticket'));
  // El acceso total ve todas (y el servicio dice después lo que su rol no le da).
  assert.equal(ofrecidas(quienDe({ id: 1, nombre: 'X', apellidos: '' }, { rol: 'superadmin', accesoTotal: true })).length, familia.length);
});

// ── Firmas ──────────────────────────────────────────────────────────────────

async function colaDeFirmas(h) {
  const diana = await oficina(h, 'Diana', ['/firmas', '/firmas/aprobar']);
  const ana = await conductorCompleto(h, 'Anafirma');
  const beto = await conductorCompleto(h, 'Betofirma', { email: false });
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const carta = Number((await firmas.crear({ conductorId: ana.id, tipo: 'incorporacion' }, D)).id);
  const otra = Number((await firmas.crear({ conductorId: beto.id, tipo: 'incorporacion' }, D)).id);
  return { diana, ana, beto, carta, otra, D };
}

test('aprobar_firmas: prepara sin tocar nada, dice los que no se pueden y aprueba en nombre de la persona', () => conBase(async h => {
  const { diana, ana, carta, otra } = await colaDeFirmas(h);
  const p = await preparar(h.consulta, 'aprobar_firmas', { ids: [carta, otra] }, diana.q);
  assert.match(p.resumen, /^Aprobar para firma por YouTrust «Carta de incorporación de Pruebadoc, Anafirma» \(envío \d+\) \(1 no se pueden/);
  assert.match(p.resumen, /lo manda después el agente\.$/);
  assert.deepEqual(p.datos, { ids: [carta], canal: 'youtrust', nota: null });
  assert.equal(p.detalle.no_se_pueden[0].id, otra);
  assert.match(p.detalle.no_se_pueden[0].motivo, /falta el email/);
  assert.ok(!JSON.stringify(p).includes('@telecab.invalid') && !JSON.stringify(p).includes(dniDe(ana.id)), 'ni email ni DNI');
  // La nota va con uno solo.
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [carta, otra], nota: 'x' }, diana.q), paraLaIA(/un solo envío/));

  const r = await ejecutar('aprobar_firmas', p.datos, diana.q);
  assert.match(r.hecho, /aprobado: queda por enviar/);
  const f = (await h.consulta('SELECT estado, aprobado_por, en_nombre_de FROM firma_envio WHERE id = $1', [carta])).rows[0];
  assert.deepEqual([f.estado, Number(f.aprobado_por), Number(f.en_nombre_de)], ['aprobado', diana.u.id, diana.u.id]);
  assert.equal(await firmaDelLibro(h.consulta, 'firma_envio', carta), diana.u.id, 'el libro lo firma la persona');
  // Ya aprobado: preparar otra vez lo dice.
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [carta] }, diana.q), paraLaIA(/Solo se aprueba el que está por aprobar/));
  // Ninguno que se pueda: no se prepara.
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [otra, 999999] }, diana.q), paraLaIA(/ninguno.*No existe ese envío/));
}));

test('aprobar_firmas: varias a la vez (Aprobar marcadas) y el superadmin, que por su rol solo mira', () => conBase(async h => {
  const { diana, ana, D } = await colaDeFirmas(h);
  const dos = Number((await firmas.crear({ conductorId: ana.id, tipo: 'informativo' }, D)).id);
  const tres = Number((await firmas.crear({ conductorId: ana.id, tipo: 'baja_voluntaria' }, D)).id);
  const p = await preparar(h.consulta, 'aprobar_firmas', { ids: [dos, tres] }, diana.q);
  assert.match(p.resumen, /2 envíos: Pruebadoc, Anafirma, Pruebadoc, Anafirma: quedan «aprobado, por enviar»/);
  // Entre preparar y confirmar, a uno le quitan el email: se aprueba el otro y se dice.
  await h.consulta('UPDATE conductor SET email = NULL WHERE id = $1', [ana.id]);
  await h.consulta(`UPDATE firma_envio SET estado = 'descartado' WHERE id = $1`, [tres]);
  await h.consulta('UPDATE conductor SET email = $2 WHERE id = $1', [ana.id, 'anafirma@telecab.invalid']);
  const r = await ejecutar('aprobar_firmas', p.datos, diana.q);
  assert.equal(r.aprobados, 1);
  assert.equal(r.no_se_pudieron[0].id, tres);

  const jefe = await h.fabrica.usuario({ rol: 'superadmin', nombre: 'Jefe' });
  const J = quienDe(jefe, { rol: 'superadmin', accesoTotal: true });
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [dos] }, J), paraLaIA(/llave «Firmas · aprobar»/));
}));

test('aprobar_firmas por SMS certificado: sale ya, por Mensatek, y en pruebas no sale de verdad', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/firmas', '/firmas/aprobar', '/sms', '/sms/enviar']);
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const c = await conductorCompleto(h, 'Carlossms');
  const { id } = await firmas.crear({ conductorId: c.id, tipo: 'suspension', titulo: 'Suspensión de prueba' }, D);
  // Sin PDF no puede ir por SMS; tampoco una carta de plantilla.
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [Number(id)], canal: 'sms' }, diana.q), paraLaIA(/ninguno.*Falta el PDF/));
  const { Readable } = require('stream');
  await adjuntos.subirDelSistema({ tipo: firmas.DOC, duenoId: id, nombre: 'suspension.pdf', mime: 'application/pdf', cuerpo: Readable.from(PDF), firmante: diana.u.id });

  const p = await preparar(h.consulta, 'aprobar_firmas', { ids: [Number(id)], canal: 'sms' }, diana.q);
  assert.match(p.resumen, /^Aprobar y mandar YA por SMS certificado «Suspensión de prueba» .*sale por Mensatek .* gasta créditos/);
  assert.equal(p.detalle.aprobar[0].pdf, 'suspension.pdf');
  // Sin el teléfono de la empresa en Parámetros no saldría: se dice antes de confirmar.
  extraParametros['mensatek.telefono'] = '';
  await assert.rejects(preparar(h.consulta, 'aprobar_firmas', { ids: [Number(id)], canal: 'sms' }, diana.q), paraLaIA(/ninguno.*Falta el teléfono de la empresa/));
  delete extraParametros['mensatek.telefono'];

  assert.equal(modoPruebas.ACTIVO, true, 'las pruebas corren en MODO_PRUEBAS');
  const r = await ejecutar('aprobar_firmas', p.datos, diana.q);
  assert.match(r.hecho, /mandado por SMS certificado/);
  const f = (await h.consulta('SELECT estado, canal, sms_envio_id FROM firma_envio WHERE id = $1', [id])).rows[0];
  assert.deepEqual([f.estado, f.canal], ['enviado', 'sms']);
  await esperar(async () => (await h.consulta('SELECT estado FROM sms_envio WHERE id = $1', [f.sms_envio_id])).rows[0].estado !== 'enviando');
  const d = (await h.consulta('SELECT estado_texto, id_mensaje FROM sms_destinatario WHERE envio_id = $1', [f.sms_envio_id])).rows[0];
  assert.deepEqual([d.estado_texto, d.id_mensaje], ['Simulado (modo pruebas)', null], 'Mensatek no se llamó: el SMS no salió');
}));

test('descartar_firma y devolver_firma_a_borrador: los estados de la pantalla, con el motivo', () => conBase(async h => {
  const { diana, carta, D } = await colaDeFirmas(h);
  await assert.rejects(preparar(h.consulta, 'devolver_firma_a_borrador', { id: carta }, diana.q), paraLaIA(/Solo vuelve a borrador/));
  await firmas.aprobar(String(carta), {}, D);
  const v = await preparar(h.consulta, 'devolver_firma_a_borrador', { id: carta, nota: 'Cambia su email' }, diana.q);
  assert.match(v.resumen, /que estaba «Aprobado, por enviar»/);
  await ejecutar('devolver_firma_a_borrador', v.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM firma_envio WHERE id = $1', [carta])).rows[0].estado, 'borrador');

  await assert.rejects(preparar(h.consulta, 'descartar_firma', { id: carta, motivo: 'no' }, diana.q), paraLaIA(/al menos 3/));
  const p = await preparar(h.consulta, 'descartar_firma', { id: carta, motivo: 'Ya no se incorpora' }, diana.q);
  assert.match(p.resumen, /no se mandará\. Motivo: «Ya no se incorpora»\.$/);
  await ejecutar('descartar_firma', p.datos, diana.q);
  const f = (await h.consulta('SELECT estado, nota FROM firma_envio WHERE id = $1', [carta])).rows[0];
  assert.deepEqual([f.estado, f.nota], ['descartado', 'Descartado: Ya no se incorpora']);
  assert.equal(await firmaDelLibro(h.consulta, 'firma_envio', carta), diana.u.id);
  // Lo mismo que el servicio: uno descartado ya no se descarta.
  await assert.rejects(firmas.descartar(String(carta), { nota: 'otra vez' }, D), /ya se mandó/);
  await assert.rejects(preparar(h.consulta, 'descartar_firma', { id: carta, motivo: 'otra vez' }, diana.q), paraLaIA(/ya se mandó/));
}));

test('preparar_envio_firma: con el PDF subido, que se adjunta como en la pantalla', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/firmas', '/firmas/aprobar']);
  const c = await conductorCompleto(h, 'Dariofirma');
  const fichero = await ficheroSubido(h.consulta, diana.u);
  const p = await preparar(h.consulta, 'preparar_envio_firma', { conductor_id: c.id, tipo: 'suspension', titulo: 'Suspensión de 3 días', fichero_id: fichero }, diana.q);
  assert.equal(p.resumen, `Preparar el envío a firma «Suspensión de 3 días» para Pruebadoc, Dariofirma (ficha ${c.id}) con el PDF «carta.pdf»: queda por aprobar en Firmas; no se manda nada.`);
  // Una plantilla de YouTrust no lleva PDF; un fichero que no es PDF, tampoco vale.
  await assert.rejects(preparar(h.consulta, 'preparar_envio_firma', { conductor_id: c.id, tipo: 'baja_voluntaria', fichero_id: fichero }, diana.q), paraLaIA(/plantilla de YouTrust/));
  const foto = await ficheroSubido(h.consulta, diana.u, { nombre: 'foto.jpg', mime: 'image/jpeg', contenido: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2]) });
  await assert.rejects(preparar(h.consulta, 'preparar_envio_firma', { conductor_id: c.id, tipo: 'suspension', fichero_id: foto }, diana.q), paraLaIA(/no es un PDF/));
  await assert.rejects(preparar(h.consulta, 'preparar_envio_firma', { conductor_id: 999999, tipo: 'suspension' }, diana.q), paraLaIA(/No encuentro a esa persona/));

  const r = await ejecutar('preparar_envio_firma', p.datos, diana.q);
  assert.equal(r.aviso, undefined, r.aviso);
  const f = (await h.consulta('SELECT estado, titulo, creado_por FROM firma_envio WHERE id = $1', [r.id])).rows[0];
  assert.deepEqual([f.estado, f.titulo, Number(f.creado_por)], ['borrador', 'Suspensión de 3 días', diana.u.id]);
  const docs = await adjuntos.delDueno(firmas.DOC, r.id);
  assert.deepEqual(docs.map(d => [d.nombre, d.mime]), [['carta.pdf', 'application/pdf']], 'el PDF, en «Documento a firmar»');
  assert.ok((await h.consulta('SELECT usado_en FROM ia_fichero WHERE id = $1', [fichero])).rows[0].usado_en, 'el fichero queda usado');
  await assert.rejects(preparar(h.consulta, 'preparar_envio_firma', { conductor_id: c.id, tipo: 'suspension', fichero_id: fichero }, diana.q), paraLaIA(/ya se usó/));
}));

test('cerrar_firma: firmado con el PDF firmado que se sube; la carta de una sanción que no firmó la deja comunicada y suspendido', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/firmas', '/firmas/aprobar', '/disciplina', '/disciplina/carta']);
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const c = await conductorCompleto(h, 'Cierrafirma');
  const { Readable } = require('stream');
  const { id } = await firmas.crear({ conductorId: c.id, tipo: 'suspension', titulo: 'Suspensión para cerrar' }, D);
  await adjuntos.subirDelSistema({ tipo: firmas.DOC, duenoId: id, nombre: 'suspension.pdf', mime: 'application/pdf', cuerpo: Readable.from(PDF), firmante: diana.u.id });
  await assert.rejects(preparar(h.consulta, 'cerrar_firma', { id: Number(id), estado: 'firmado' }, diana.q), paraLaIA(/Solo se cierra el que está enviado|Sube antes/));
  await firmas.aprobar(id, {}, D);
  await firmas.delBot.enviado(id, { ref: '00000000-0000-0000-0000-0000000000a1' });
  // Firmado: sin el PDF firmado, no; con él (subido por la IA), sí.
  await assert.rejects(preparar(h.consulta, 'cerrar_firma', { id: Number(id), estado: 'firmado' }, diana.q), paraLaIA(/Sube antes el PDF firmado/));
  const fichero = await ficheroSubido(h.consulta, diana.u, { nombre: 'firmado.pdf' });
  await assert.rejects(preparar(h.consulta, 'cerrar_firma', { id: Number(id), estado: 'caducado', fichero_id: fichero }, diana.q), paraLaIA(/solo va con «firmado»/));
  const p = await preparar(h.consulta, 'cerrar_firma', { id: Number(id), estado: 'firmado', fichero_id: fichero }, diana.q);
  assert.match(p.resumen, /^Cerrar «Suspensión para cerrar» \(envío \d+ · Pruebadoc, Cierrafirma\) como «Firmado» con el PDF firmado «firmado\.pdf»\.$/);
  await ejecutar('cerrar_firma', p.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM firma_envio WHERE id = $1', [id])).rows[0].estado, 'firmado');
  assert.deepEqual((await adjuntos.delDueno(firmas.FIRMADO, id)).map(a => a.nombre), ['firmado.pdf']);
  assert.equal(await firmaDelLibro(h.consulta, 'firma_envio', id), diana.u.id);

  // La carta de una sanción (suspensión de 2 días) que no firmó: queda comunicada y la suspensión entra en su ficha.
  const desde = sumarDias(hoyMadrid(), 2), hasta = sumarDias(hoyMadrid(), 3);
  const s = Number((await h.consulta(`INSERT INTO sancion (conductor_id, regla, gravedad, articulo, falta, fecha_hechos, hechos, estado, medida, dias)
    VALUES ($1, 'ABS_1D', 'LEVE', 'Art. 39.1.b', 'Una falta de asistencia', CURRENT_DATE, 'No acudió el día de la prueba.', 'aprobada', 'suspension', 2)
    RETURNING id`, [c.id])).rows[0].id);
  const carta = await sanciones.mandarAFirma(String(s), { desde, hasta }, D);
  assert.equal(carta.aprobada, true, carta.falta);
  await firmas.delBot.enviado(carta.firmaId, { ref: '00000000-0000-0000-0000-0000000000a2' });
  const pr = await preparar(h.consulta, 'cerrar_firma', { id: Number(carta.firmaId), estado: 'rechazado', nota: 'No contestó' }, diana.q);
  assert.match(pr.resumen, /como «No lo firmó»\. La sanción queda comunicada \(y si es una suspensión, entra en su ficha\)\.$/);
  await ejecutar('cerrar_firma', pr.datos, diana.q);
  const sx = (await h.consulta('SELECT estado, situacion_id FROM sancion WHERE id = $1', [s])).rows[0];
  assert.equal(sx.estado, 'comunicada');
  const sit = (await h.consulta(`SELECT estado, to_char(desde, 'YYYY-MM-DD') AS d, to_char(hasta, 'YYYY-MM-DD') AS h FROM conductor_estado_hist WHERE id = $1`,
    [sx.situacion_id])).rows[0];
  assert.deepEqual([sit.estado, sit.d, sit.h], ['suspendido', desde, hasta]);
}));

test('la carta de horas: ver su semana (sin motivos) y personalizarla; lo que calculó el ERP no se pierde', () => conBase(async h => {
  const bitacora = require('../modules/Operaciones/bitacora.service');
  const comunicaciones = require('../modules/RRHH/comunicaciones.service');
  const diasReal = bitacora.diasDe;
  // La semana del 16 al 22/11/2026, como en test/comunicaciones.test.js: no salió en 5 días y 2 sin plaza.
  const DIAS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
  const semana = (extra = {}) => DIAS.map(dia => ({ dia, horas: 0, marca: null, fuera: false, situacion: false, sinPlaza: false,
    clase: 'ausencia', ...(extra[dia] || {}) }));
  try {
    const diana = await oficina(h, 'Diana', ['/firmas', '/firmas/aprobar']);
    const mira = await oficina(h, 'Mira', ['/firmas']);
    const k = await conductorCompleto(h, 'Cartahoras');
    const dias = new Map([[String(k.id), semana(Object.fromEntries(DIAS.slice(4).map(x => [x, { sinPlaza: true, clase: null }])))]]);
    bitacora.diasDe = async () => dias;
    await comunicaciones.prepararSemana('2026-11-16', { dias });
    const env = Number((await h.consulta('SELECT id FROM firma_envio WHERE conductor_id = $1', [k.id])).rows[0].id);

    assert.ok(!herramienta('ver_carta_horas').puedeUsar(mira.q), 'mirar Firmas no basta: es de quien aprueba');
    const v = await leer(h.consulta, 'ver_carta_horas', { id: env }, diana.q);
    assert.deepEqual([v.contrato_horas, v.hizo_horas, v.debe_en_la_carta, v.calculado_por_el_erp], [40, 0, 32, 32]);
    assert.deepEqual(v.dias.map(d => d.que), ['No salió (ausencia)', 'No salió (ausencia)', 'No salió (ausencia)', 'No salió (ausencia)',
      'Sin plaza en el planificador', 'Sin plaza en el planificador', 'Sin plaza en el planificador']);
    assert.deepEqual(Object.values(v.por_contrato), [10, 10, 10, 10]);

    await assert.rejects(preparar(h.consulta, 'personalizar_carta_horas', { id: env, dias: [{ dia: '2026-11-16', horas: 0 }], motivo: 'Nada' }, diana.q),
      paraLaIA(/0 horas no hay carta/));
    await assert.rejects(preparar(h.consulta, 'personalizar_carta_horas', { id: env, dias: [{ dia: '2026-12-01', horas: 8 }], motivo: 'Otro día' }, diana.q),
      paraLaIA(/no es de esa semana/));
    const p = await preparar(h.consulta, 'personalizar_carta_horas', { id: env, dias: [{ dia: '2026-11-16', horas: 8 }, { dia: '2026-11-17', horas: 4.5 }],
      motivo: 'Solo lunes y martes' }, diana.q);
    assert.match(p.resumen, /: pasa de 32 h a 12,5 h \(16\/11 8 h, 17\/11 4,5 h\); motivo «Solo lunes y martes»\. Sigue por aprobar; no se manda nada\.$/);
    await ejecutar('personalizar_carta_horas', p.datos, diana.q);
    const f = (await h.consulta('SELECT detalle FROM firma_envio WHERE id = $1', [env])).rows[0].detalle;
    assert.deepEqual([f.debe, f.personalizada.calculado.debe, f.personalizada.motivo], [12.5, 32, 'Solo lunes y martes']);
    assert.equal(await firmaDelLibro(h.consulta, 'firma_envio', env), diana.u.id);
    // Aprobada, ya no se personaliza.
    await firmas.aprobar(String(env), {}, { usuarioId: diana.u.id, rol: 'oficina' });
    await assert.rejects(preparar(h.consulta, 'personalizar_carta_horas', { id: env, dias: [{ dia: '2026-11-16', horas: 8 }], motivo: 'Otra vez' }, diana.q),
      paraLaIA(/vuélvela a borrador/));
  } finally {
    bitacora.diasDe = diasReal;
  }
}));

// ── SMS certificado ─────────────────────────────────────────────────────────

test('preparar_sms_certificado: el requerimiento relleno, a quién va y cuántos sin móvil; queda en borrador con su PDF', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/sms', '/sms/enviar']);
  const ana = await conductorCompleto(h, 'Anasms');
  const sin = await conductorCompleto(h, 'Sinmovil', { movil: false, dni: false });
  const manana = sumarDias(hoyMadrid(), 1);
  const base = { plantilla: 'requerimiento', para_que: 'horas', antes_del: manana, alcance: 'personas', conductor_ids: [ana.id, sin.id] };

  await assert.rejects(preparar(h.consulta, 'preparar_sms_certificado', { ...base, antes_del: sumarDias(hoyMadrid(), -1) }, diana.q), paraLaIA(/ya ha pasado/));
  await assert.rejects(preparar(h.consulta, 'preparar_sms_certificado', { ...base, para_que: 'otro' }, diana.q), paraLaIA(/Con «Otro»/));
  await assert.rejects(preparar(h.consulta, 'preparar_sms_certificado', { ...base, conductor_ids: [ana.id, 999999] }, diana.q), paraLaIA(/No encuentro la ficha 999999/));
  await assert.rejects(preparar(h.consulta, 'preparar_sms_certificado', { alcance: 'personas', conductor_ids: [ana.id], asunto: 'X', mensaje: 'Le requiere para [qué] hoy' }, diana.q),
    paraLaIA(/hueco sin rellenar/));
  const mira = await oficina(h, 'Mira', ['/sms']);
  await assert.rejects(preparar(h.consulta, 'preparar_sms_certificado', base, { ...mira.q, puede: () => true }), paraLaIA(/SMS certificado · enviar/));

  const fichero = await ficheroSubido(h.consulta, diana.u, { nombre: 'requerimiento.pdf' });
  const p = await preparar(h.consulta, 'preparar_sms_certificado', { ...base, fichero_id: fichero }, diana.q);
  assert.match(p.resumen, /^Preparar en borrador \(sin mandarlo\) el SMS certificado «Requerimiento: regularización de horas» para Pruebadoc, Anasms, Pruebadoc, Sinmovil; 1 sin móvil no lo recibirá, con el PDF «requerimiento\.pdf»: no sale nada hasta mandarlo\.$/);
  assert.match(p.detalle.mensaje, new RegExp(`la regularización de sus horas antes del ${manana.split('-').reverse().join('/')}`));
  assert.deepEqual([p.detalle.personas, p.detalle.sin_movil, p.detalle.abren_con_el_movil], [2, 1, 1]);
  assert.ok(!JSON.stringify(p).includes('+3460000') && !JSON.stringify(p).includes(dniDe(ana.id)), 'ni móviles ni DNI');

  const r = await ejecutar('preparar_sms_certificado', p.datos, diana.q);
  const e = (await h.consulta('SELECT estado, asunto, plantilla, creado_por FROM sms_envio WHERE id = $1', [r.id])).rows[0];
  assert.deepEqual([e.estado, e.asunto, e.plantilla, Number(e.creado_por)], ['borrador', 'Requerimiento: regularización de horas', 'requerimiento', diana.u.id]);
  assert.deepEqual((await adjuntos.delDueno(sms.DUENO_PDF, r.id)).map(a => a.nombre), ['requerimiento.pdf']);
  assert.equal(await firmaDelLibro(h.consulta, 'sms_envio', r.id), diana.u.id);
}));

test('mandar_sms_certificado: lo que gasta, quién no lo recibe; sale en segundo plano y en pruebas no sale de verdad', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/sms', '/sms/enviar']);
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const ana = await conductorCompleto(h, 'Anamanda');
  const sin = await conductorCompleto(h, 'Sinmanda', { movil: false });
  const { id } = await sms.crear({ asunto: 'Aviso de prueba', mensaje: '{nombre}: texto de prueba para el aviso.', alcance: 'personas', personas: [ana.id, sin.id] }, D);
  const p = await preparar(h.consulta, 'mandar_sms_certificado', { id: Number(id) }, diana.q);
  assert.equal(p.resumen, `Mandar YA por Mensatek el SMS certificado ${id} «Aviso de prueba» a Pruebadoc, Anamanda, Pruebadoc, Sinmanda (1 sin móvil no lo recibirá): gasta unos 9 créditos y no se puede deshacer.`);
  assert.equal(p.detalle.creditos_aprox, 9);

  // Lo mismo que la pantalla: dos PDF no; un hueco sin rellenar, tampoco.
  const { Readable } = require('stream');
  for (const n of ['a.pdf', 'b.pdf']) {
    await adjuntos.subirDelSistema({ tipo: sms.DUENO_PDF, duenoId: id, nombre: n, mime: 'application/pdf', cuerpo: Readable.from(PDF), firmante: diana.u.id });
  }
  await assert.rejects(preparar(h.consulta, 'mandar_sms_certificado', { id: Number(id) }, diana.q), paraLaIA(/Hay 2 PDF/));
  await h.consulta(`UPDATE adjunto SET anulado_at = now(), anulado_motivo = 'sobra' WHERE dueno_tipo = $1 AND dueno_id = $2 AND nombre = 'b.pdf'`, [sms.DUENO_PDF, id]);

  const r = await ejecutar('mandar_sms_certificado', p.datos, diana.q);
  assert.match(r.hecho, /saliendo por Mensatek a 1 persona \(1 sin móvil, no\)/);
  await esperar(async () => (await h.consulta('SELECT estado FROM sms_envio WHERE id = $1', [id])).rows[0].estado !== 'enviando');
  const e = (await h.consulta('SELECT estado, enviado_por FROM sms_envio WHERE id = $1', [id])).rows[0];
  assert.deepEqual([e.estado, Number(e.enviado_por)], ['enviado', diana.u.id]);
  const dest = (await h.consulta('SELECT conductor_id, estado_texto, error FROM sms_destinatario WHERE envio_id = $1 ORDER BY conductor_id', [id])).rows;
  assert.deepEqual(dest.map(d => d.estado_texto || d.error), ['Simulado (modo pruebas)', 'Sin móvil en su ficha'], 'nada sale de verdad');
  // Ya mandado: ni se manda otra vez ni se anula.
  await assert.rejects(preparar(h.consulta, 'mandar_sms_certificado', { id: Number(id) }, diana.q), paraLaIA(/Ya se mandó/));
  await assert.rejects(preparar(h.consulta, 'anular_sms_certificado', { id: Number(id) }, diana.q), paraLaIA(/Solo se anula un borrador/));

  // ver_sms_certificados: cómo va cada persona, sin móviles.
  const v = await leer(h.consulta, 'ver_sms_certificados', { id: Number(id) }, diana.q);
  assert.equal(v.envio.cada_persona.length, 2);
  assert.ok(!JSON.stringify(v).includes('+3460000'), 'sin móviles');
  const l = await leer(h.consulta, 'ver_sms_certificados', { estado: ['enviado'] }, diana.q);
  assert.ok(l.envios.some(x => x.id === Number(id)));
}));

test('anular_sms_certificado y preparar_sms_desde (sanción y comunicado): un borrador que ya existe no se repite', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/sms', '/sms/enviar', '/comunicados', '/comunicados/preparar']);
  const ignacio = await oficina(h, 'Ignacio', ['/comunicados', '/comunicados/aprobar']);
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const c = await conductorCompleto(h, 'Desdesms');
  const { id } = await sms.crear({ asunto: 'Borrador', mensaje: 'Texto del borrador de prueba.', alcance: 'personas', personas: [c.id] }, D);
  const a = await preparar(h.consulta, 'anular_sms_certificado', { id: Number(id) }, diana.q);
  assert.match(a.resumen, /^Anular el borrador del SMS certificado \d+ «Borrador»: no saldrá/);
  await ejecutar('anular_sms_certificado', a.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM sms_envio WHERE id = $1', [id])).rows[0].estado, 'anulado');

  // Desde una sanción.
  const s = (await h.consulta(`INSERT INTO sancion (conductor_id, gravedad, articulo, falta, fecha_hechos, hechos, estado)
    VALUES ($1, 'LEVE', 'Art. 39', 'Falta de prueba', CURRENT_DATE, 'Hechos de prueba que no salen', 'aprobada') RETURNING id`, [c.id])).rows[0];
  const p = await preparar(h.consulta, 'preparar_sms_desde', { origen: 'sancion', id: Number(s.id), plantilla: 'suspension' }, diana.q);
  assert.match(p.resumen, new RegExp(`de la sanción ${s.id} para Pruebadoc, Desdesms \\(ficha ${c.id}\\) con la plantilla «Suspensión de empleo y sueldo»`));
  assert.ok(!JSON.stringify(p).includes('Hechos de prueba'));
  const r = await ejecutar('preparar_sms_desde', p.datos, diana.q);
  const e = (await h.consulta('SELECT origen, origen_id, plantilla, estado FROM sms_envio WHERE id = $1', [r.id])).rows[0];
  assert.deepEqual([e.origen, e.origen_id, e.plantilla, e.estado], ['sancion', String(s.id), 'suspension', 'borrador']);
  await assert.rejects(preparar(h.consulta, 'preparar_sms_desde', { origen: 'sancion', id: Number(s.id) }, diana.q), paraLaIA(new RegExp(`Ya hay un SMS certificado en borrador de eso: el ${r.id}`)));

  // Desde un comunicado: solo uno enviado, y a quien no lo ha leído.
  const m = await comunicados.crear({ titulo: 'Norma de prueba', cuerpo: 'Texto de la norma de prueba.', alcance: 'personas', personas: [c.id] }, D);
  await assert.rejects(preparar(h.consulta, 'preparar_sms_desde', { origen: 'comunicado', id: Number(m.id) }, diana.q), paraLaIA(/aún no se ha mandado/));
  await comunicados.pedir(m.id, D);
  await comunicados.aprobar(m.id, { usuarioId: ignacio.u.id, rol: 'oficina' }, { esperar: true });
  const pc = await preparar(h.consulta, 'preparar_sms_desde', { origen: 'comunicado', id: Number(m.id) }, diana.q);
  assert.match(pc.resumen, /del comunicado «Norma de prueba» para 1 persona que aún no lo ha leído/);
  await assert.rejects(preparar(h.consulta, 'preparar_sms_desde', { origen: 'comunicado', id: Number(m.id), fichero_id: 1 }, diana.q), paraLaIA(/su propio PDF/));
}));

// ── Comunicados ─────────────────────────────────────────────────────────────

test('comunicados: preparar, pedir, aprobar (otra persona) y el correo, frenado por MODO_PRUEBAS', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/comunicados', '/comunicados/preparar']);
  const ignacio = await oficina(h, 'Ignacio', ['/comunicados', '/comunicados/aprobar']);
  const ana = await conductorCompleto(h, 'Anacom');
  const sin = await conductorCompleto(h, 'Sincorreo', { email: false });
  const fichero = await ficheroSubido(h.consulta, diana.u, { nombre: 'norma.pdf' });
  const args = { titulo: 'Nueva norma del uniforme', texto: 'Desde el lunes, el uniforme es obligatorio.', alcance: 'personas', conductor_ids: [ana.id, sin.id], fichero_id: fichero };
  const p = await preparar(h.consulta, 'preparar_comunicado', args, diana.q);
  assert.equal(p.resumen, 'Preparar el borrador del comunicado «Nueva norma del uniforme» para 2 personas (unas personas, 1 sin correo) con el PDF «norma.pdf»: no sale nada hasta que lo apruebe otra persona.');
  await assert.rejects(preparar(h.consulta, 'preparar_comunicado', { ...args, alcance: 'todos' }, diana.q), paraLaIA(/va con alcance «personas»/));
  const r = await ejecutar('preparar_comunicado', p.datos, diana.q);
  assert.equal(r.aviso, undefined, r.aviso);
  assert.deepEqual((await adjuntos.delDueno(comunicados.DUENO_PDF, r.id)).map(a => a.nombre), ['norma.pdf']);
  assert.equal(await firmaDelLibro(h.consulta, 'comunicado', r.id), diana.u.id);

  // Pedir que se apruebe: la tarea, a quien aprueba.
  const pp = await preparar(h.consulta, 'pedir_aprobacion_comunicado', { id: r.id }, diana.q);
  assert.match(pp.resumen, /que irá a 2 personas: le nace la tarea a quien aprueba; no sale nada todavía\.$/);
  await ejecutar('pedir_aprobacion_comunicado', pp.datos, diana.q);
  const t = (await h.consulta(`SELECT responsable_id FROM tarea WHERE tipo = 'comunicado_aprobar' AND origen_id = $1`, [String(r.id)])).rows[0];
  assert.equal(Number(t.responsable_id), ignacio.u.id);

  // Quien lo preparó no lo aprueba (aunque tuviera la llave).
  await h.consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/comunicados/aprobar')`, [diana.u.id]);
  permisos.invalidar(diana.u.id);
  await assert.rejects(preparar(h.consulta, 'aprobar_comunicado', { id: r.id }, quienDe(diana.u, { claves: ['/comunicados', '/comunicados/aprobar'] })),
    paraLaIA(/Lo preparaste tú/));
  await h.consulta(`DELETE FROM usuario_permiso WHERE usuario_id = $1 AND clave = '/comunicados/aprobar'`, [diana.u.id]);
  permisos.invalidar(diana.u.id);

  const pa = await preparar(h.consulta, 'aprobar_comunicado', { id: r.id }, ignacio.q);
  assert.match(pa.resumen, /^Aprobar y mandar YA «Nueva norma del uniforme» \(comunicado \d+\) a 2 personas: sale en su portal con su PDF y les llega un correo a 1 \(1 sin correo, solo el portal\)\. No se deshace\.$/);
  const ra = await ejecutar('aprobar_comunicado', pa.datos, ignacio.q);
  assert.equal(ra.personas, 2);
  assert.equal(await firmaDelLibro(h.consulta, 'comunicado', r.id), ignacio.u.id);
  await esperar(async () => (await h.consulta(`SELECT count(*)::int AS n FROM comunicado_destinatario WHERE comunicado_id = $1 AND email IS NOT NULL
    AND correo_at IS NULL AND correo_error IS NULL`, [r.id])).rows[0].n === 0);
  const correo = (await h.consulta('SELECT correo_at, correo_error FROM comunicado_destinatario WHERE comunicado_id = $1 AND email IS NOT NULL', [r.id])).rows[0];
  assert.deepEqual([correo.correo_at, correo.correo_error], [null, 'modo pruebas: el correo no sale'], 'el correo no salió de verdad');

  // ver_comunicados: quién no lo ha leído, sin correos.
  const v = await leer(h.consulta, 'ver_comunicados', { id: r.id }, ignacio.q);
  assert.deepEqual(v.comunicado.sin_leer_quienes.map(x => x.conductor_id).sort(), [ana.id, sin.id].sort());
  assert.ok(!JSON.stringify(v).includes('@telecab.invalid'));

  // Anular uno enviado: solo quien aprueba; lo quita del portal.
  await assert.rejects(preparar(h.consulta, 'anular_comunicado', { id: r.id, motivo: 'Error en la norma' }, diana.q), paraLaIA(/solo lo anula quien aprueba/));
  const an = await preparar(h.consulta, 'anular_comunicado', { id: r.id, motivo: 'Error en la norma' }, ignacio.q);
  assert.match(an.resumen, /desaparece del portal de las 2 personas/);
  await ejecutar('anular_comunicado', an.datos, ignacio.q);
  assert.equal((await h.consulta('SELECT estado FROM comunicado WHERE id = $1', [r.id])).rows[0].estado, 'anulado');
}));

test('devolver_comunicado: quien aprueba dice qué cambiar; quien lo preparó lo retira sin nota', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/comunicados', '/comunicados/preparar']);
  const ignacio = await oficina(h, 'Ignacio', ['/comunicados', '/comunicados/aprobar']);
  const D = { usuarioId: diana.u.id, rol: 'oficina' };
  const c = await conductorCompleto(h, 'Devcom');
  const { id } = await comunicados.crear({ titulo: 'Para devolver', cuerpo: 'Un texto que hay que cambiar.', alcance: 'personas', personas: [c.id] }, D);
  await assert.rejects(preparar(h.consulta, 'devolver_comunicado', { id: Number(id) }, diana.q), paraLaIA(/Solo se devuelve uno que está por aprobar/));
  await comunicados.pedir(id, D);
  await assert.rejects(preparar(h.consulta, 'devolver_comunicado', { id: Number(id) }, ignacio.q), paraLaIA(/Di qué hay que cambiar/));
  const p = await preparar(h.consulta, 'devolver_comunicado', { id: Number(id), nota: 'Falta la fecha' }, ignacio.q);
  await ejecutar('devolver_comunicado', p.datos, ignacio.q);
  const m = (await h.consulta('SELECT estado, nota FROM comunicado WHERE id = $1', [id])).rows[0];
  assert.deepEqual([m.estado, m.nota], ['borrador', 'Falta la fecha']);
  await comunicados.pedir(id, D);
  const p2 = await preparar(h.consulta, 'devolver_comunicado', { id: Number(id) }, diana.q);
  await ejecutar('devolver_comunicado', p2.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM comunicado WHERE id = $1', [id])).rows[0].estado, 'borrador');
}));

// ── Sanciones ───────────────────────────────────────────────────────────────

test('sanciones: el catálogo, abrir con sus pruebas, aprobar en la horquilla y la carta a Firmas (aprobada a la vez)', () => conBase(async h => {
  const tomas = await oficina(h, 'Tomas', ['/disciplina', '/disciplina/abrir']);
  const angel = await oficina(h, 'Angel', ['/disciplina', '/disciplina/aprobar']);
  const diana = await oficina(h, 'Diana', ['/disciplina', '/disciplina/carta', '/firmas', '/firmas/aprobar']);
  const c = await conductorCompleto(h, 'Sancionado');

  const cat = await leer(h.consulta, 'catalogo_faltas', {}, tomas.q);
  const uso = cat.faltas.find(f => f.regla === 'PERS_USE');
  assert.deepEqual([uso.gravedad, uso.horquilla], ['muy grave', 'suspensión de empleo y sueldo de 31 a 60 días (o despido, que se lleva aparte con Legal)']);

  const hoy = hoyMadrid();
  await assert.rejects(preparar(h.consulta, 'abrir_sancion', { conductor_id: c.id, regla: 'PERS_USE', fecha_hechos: sumarDias(hoy, 1), hechos: 'Usó el coche un domingo para una mudanza.' }, tomas.q),
    paraLaIA(/hoy o antes/));
  await assert.rejects(preparar(h.consulta, 'abrir_sancion', { conductor_id: c.id, regla: 'NO_EXISTE', fecha_hechos: hoy, hechos: 'Usó el coche un domingo para una mudanza.' }, tomas.q),
    paraLaIA(/no está en el catálogo/));
  const foto = await ficheroSubido(h.consulta, tomas.u, { nombre: 'foto.jpg', mime: 'image/jpeg', contenido: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9]) });
  const p = await preparar(h.consulta, 'abrir_sancion', { conductor_id: c.id, regla: 'PERS_USE', fecha_hechos: hoy,
    hechos: 'Usó el coche un domingo para una mudanza.', fichero_ids: [foto] }, tomas.q);
  assert.match(p.resumen, new RegExp(`^Abrir una sanción a Pruebadoc, Sancionado \\(ficha ${c.id}\\): falta muy grave \\(Art\\. 39\\.3\\.\\w+\\), «El uso del vehículo de la empresa para fines personales», hechos del ${hoy.split('-').reverse().join('/')} con 1 prueba: pasa a quien aprueba; no se le comunica nada\\.$`));
  const r = await ejecutar('abrir_sancion', p.datos, tomas.q);
  assert.equal(r.aviso, undefined, r.aviso);
  assert.equal((await h.consulta('SELECT estado FROM sancion WHERE id = $1', [r.id])).rows[0].estado, 'abierta');
  assert.deepEqual((await adjuntos.delDueno('sancion', r.id)).map(a => a.nombre), ['foto.jpg']);
  assert.equal(await firmaDelLibro(h.consulta, 'sancion', r.id), tomas.u.id);

  // Aprobar: en la horquilla (31-60 en una muy grave); la amonestación no cabe.
  await assert.rejects(preparar(h.consulta, 'aprobar_sancion', { id: r.id, medida: 'suspension', dias: 5 }, angel.q), paraLaIA(/de 31 a 60 días/));
  await assert.rejects(preparar(h.consulta, 'aprobar_sancion', { id: r.id, medida: 'amonestacion' }, angel.q), paraLaIA(/no se queda en amonestación/));
  await assert.rejects(preparar(h.consulta, 'aprobar_sancion', { id: r.id, medida: 'suspension', dias: 31 }, tomas.q), e => e.sinPermiso === true);
  // Con la llave en su «quien» pero no en la base (el acceso total, por su rol), lo dice el servicio.
  await assert.rejects(preparar(h.consulta, 'aprobar_sancion', { id: r.id, medida: 'suspension', dias: 31 }, { ...tomas.q, puede: () => true }),
    paraLaIA(/llave «Sanciones · aprobar»/));
  const pa = await preparar(h.consulta, 'aprobar_sancion', { id: r.id, medida: 'suspension', dias: 31 }, angel.q);
  assert.match(pa.resumen, /suspensión de empleo y sueldo de 31 días; hay que comunicarla antes del \d{2}\/\d{2}\/\d{4} y le nace la carta a RR\. HH\.$/);
  const ra = await ejecutar('aprobar_sancion', pa.datos, angel.q);
  assert.equal(ra.comunicar_antes, pa.detalle.comunicar_antes, 'el plazo que se dijo es el que queda');
  assert.equal(await firmaDelLibro(h.consulta, 'sancion', r.id), angel.u.id);

  // La carta: con las fechas de la suspensión; Diana aprueba Firmas, así que queda aprobada allí.
  const desde = sumarDias(hoy, 3), hasta = sumarDias(hoy, 33);
  await assert.rejects(preparar(h.consulta, 'mandar_carta_sancion', { id: r.id }, diana.q), paraLaIA(/desde qué día/));
  const pc = await preparar(h.consulta, 'mandar_carta_sancion', { id: r.id, desde, hasta }, diana.q);
  assert.match(pc.resumen, /queda aprobada a tu nombre, por enviar \(la manda el agente\); aquí no sale nada\.$/);
  const rc = await ejecutar('mandar_carta_sancion', pc.datos, diana.q);
  assert.equal(rc.aprobada, true);
  const f = (await h.consulta('SELECT estado, origen FROM firma_envio WHERE id = $1', [rc.firma_id])).rows[0];
  assert.deepEqual([f.estado, f.origen], ['aprobado', 'sancion']);
  assert.equal((await h.consulta('SELECT estado FROM sancion WHERE id = $1', [r.id])).rows[0].estado, 'en_firma');

  // ver_sanciones: sin los hechos.
  const v = await leer(h.consulta, 'ver_sanciones', { id: r.id }, angel.q);
  assert.equal(v.sancion.estado, 'en_firma');
  assert.ok(!JSON.stringify(v).includes('mudanza'), 'los hechos no salen');
  const l = await leer(h.consulta, 'ver_sanciones', {}, angel.q);
  assert.ok(l.sanciones.some(s => s.id === r.id));
  // Con la carta en firma ya no se descarta.
  await assert.rejects(preparar(h.consulta, 'descartar_sancion', { id: r.id, motivo: 'Ya no' }, angel.q), paraLaIA(/ya tiene la carta en firma/));
}));

test('sanciones: la propuesta del ERP se abre o se descarta (cada una con su llave)', () => conBase(async h => {
  const tomas = await oficina(h, 'Tomas', ['/disciplina', '/disciplina/abrir']);
  const angel = await oficina(h, 'Angel', ['/disciplina', '/disciplina/aprobar']);
  const c = await conductorCompleto(h, 'Propuesto');
  const nueva = async () => Number((await h.consulta(`INSERT INTO sancion (conductor_id, regla, gravedad, articulo, falta, fecha_hechos, hechos, origen, origen_id, estado)
    VALUES ($1, 'ABS_1D', 'LEVE', 'Art. 39.1.b', 'Una falta de asistencia', CURRENT_DATE, 'No acudió a su puesto el día 3.', 'propuesta', md5(random()::text), 'propuesta')
    RETURNING id`, [c.id])).rows[0].id);
  const una = await nueva(), otra = await nueva();
  const p = await preparar(h.consulta, 'abrir_propuesta_sancion', { id: una }, tomas.q);
  assert.match(p.resumen, /^Abrir la falta leve que propuso el ERP: la sanción \d+ de Pruebadoc, Propuesto/);
  await ejecutar('abrir_propuesta_sancion', p.datos, tomas.q);
  assert.equal((await h.consulta('SELECT estado FROM sancion WHERE id = $1', [una])).rows[0].estado, 'abierta');
  // Descartar una propuesta es de quien abre; una abierta, de quien aprueba.
  await assert.rejects(preparar(h.consulta, 'descartar_sancion', { id: otra, motivo: 'Justificada' }, angel.q), paraLaIA(/quien abre sanciones/));
  const d = await preparar(h.consulta, 'descartar_sancion', { id: otra, motivo: 'Trajo el justificante' }, tomas.q);
  await ejecutar('descartar_sancion', d.datos, tomas.q);
  assert.equal((await h.consulta('SELECT estado FROM sancion WHERE id = $1', [otra])).rows[0].estado, 'descartada');
  await assert.rejects(preparar(h.consulta, 'descartar_sancion', { id: una, motivo: 'No procede' }, tomas.q), paraLaIA(/quien las aprueba/));
}));

// ── Finiquitos ──────────────────────────────────────────────────────────────

test('finiquitos: preparar, revisar, aprobar (el correo a la gestoría, frenado), devolver y anular', () => conBase(async h => {
  const diana = await oficina(h, 'Diana', ['/finiquitos', '/finiquitos/revisar']);
  const ignacio = await oficina(h, 'Ignacio', ['/finiquitos', '/finiquitos/aprobar']);
  const c = await h.fabrica.conductor({ nombre: 'Seva', apellidos: 'Pruebadoc', alta: '2026-01-01', baja: '2026-11-20' });
  // Sin la llave de revisar ni se le ofrece.
  await assert.rejects(preparar(h.consulta, 'recalcular_finiquito', { conductor_id: c.id }, ignacio.q), e => e.sinPermiso === true);
  const p = await preparar(h.consulta, 'recalcular_finiquito', { conductor_id: c.id }, diana.q);
  assert.equal(p.resumen, `Preparar el finiquito de Pruebadoc, Seva (ficha ${c.id}) (baja el 20/11/2026): se calcula y queda «Por revisar»; nace la tarea de revisarlo.`);
  const r = await ejecutar('recalcular_finiquito', p.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM finiquito WHERE id = $1', [r.id])).rows[0].estado, 'borrador');
  assert.equal(await firmaDelLibro(h.consulta, 'finiquito', r.id), diana.u.id);
  const otra = await preparar(h.consulta, 'recalcular_finiquito', { conductor_id: c.id }, diana.q);
  assert.match(otra.resumen, /^Recalcular con los datos de hoy el finiquito/);

  const pr = await preparar(h.consulta, 'revisar_finiquito', { id: r.id }, diana.q);
  await ejecutar('revisar_finiquito', pr.datos, diana.q);
  // Devolver (Ignacio), con su motivo; y revisarlo otra vez.
  await assert.rejects(preparar(h.consulta, 'devolver_finiquito', { id: r.id, motivo: 'Mira las vacaciones' }, diana.q), e => e.sinPermiso === true);
  const pd = await preparar(h.consulta, 'devolver_finiquito', { id: r.id, motivo: 'Mira las vacaciones' }, ignacio.q);
  await ejecutar('devolver_finiquito', pd.datos, ignacio.q);
  assert.equal((await h.consulta('SELECT estado FROM finiquito WHERE id = $1', [r.id])).rows[0].estado, 'borrador');
  await finiquitos.revisar(String(r.id), {}, { usuarioId: diana.u.id, rol: 'oficina' });

  // Aprobar: dice adónde va el correo; en pruebas no sale (queda «aprobado, sin enviar»).
  extraParametros['gestoria.correo'] = 'gestoria@ejemplo.invalid';
  const pa = await preparar(h.consulta, 'aprobar_finiquito', { id: r.id }, ignacio.q);
  assert.match(pa.resumen, /se le manda por correo a la gestoría \(gestoria@ejemplo\.invalid\) con el PDF y el Excel; el PDF va a sus documentos y entra en la cola de Firmas\.$/);
  const ra = await ejecutar('aprobar_finiquito', pa.datos, ignacio.q);
  assert.match(ra.hecho, /aprobado, sin enviar: modo pruebas: el correo no sale/);
  const f = (await h.consulta('SELECT estado, envio_nota FROM finiquito WHERE id = $1', [r.id])).rows[0];
  assert.deepEqual([f.estado, f.envio_nota], ['aprobado', 'modo pruebas: el correo no sale']);
  assert.ok((await h.consulta(`SELECT 1 FROM firma_envio WHERE origen = 'finiquito' AND origen_id = $1`, [String(r.id)])).rows.length, 'a la cola de Firmas');

  // ver_finiquitos: sin importes.
  const v = await leer(h.consulta, 'ver_finiquitos', { id: r.id }, ignacio.q);
  assert.equal(v.finiquito.estado, 'aprobado');
  assert.ok(!/importe|neto|vacacionesDias|totales/.test(JSON.stringify(v)), 'sin importes ni días');

  const an = await preparar(h.consulta, 'anular_finiquito', { id: r.id, motivo: 'La baja se anuló' }, diana.q);
  await ejecutar('anular_finiquito', an.datos, diana.q);
  assert.equal((await h.consulta('SELECT estado FROM finiquito WHERE id = $1', [r.id])).rows[0].estado, 'anulado');
  await assert.rejects(preparar(h.consulta, 'anular_finiquito', { id: r.id, motivo: 'Otra vez' }, diana.q), paraLaIA(/ya no se puede anular/));
}));

// ── Descuentos ──────────────────────────────────────────────────────────────

test('descuentos: proponer (por aprobar o aprobado según quién), aprobar el combustible con Legal, aplazar, anular y cerrar el mes', () => conBase(async h => {
  const tomas = await oficina(h, 'Tomas', ['/descuentos', '/descuentos/proponer']);
  const jefa = await oficina(h, 'Jefa', ['/descuentos', '/descuentos/proponer', '/descuentos/aprobar']);
  const c = await conductorCompleto(h, 'Descontado');
  const hoy = hoyMadrid();

  const p = await preparar(h.consulta, 'proponer_descuento', { conductor_id: c.id, origen: 'combustible', importe: 45.5, fecha: hoy, motivo: 'Faltan 30 litros del depósito' }, tomas.q);
  assert.match(p.resumen, new RegExp(`^Apuntar un descuento en nómina de 45,50 € a Pruebadoc, Descontado \\(ficha ${c.id}\\) por «Sustracción de combustible: Faltan 30 litros del depósito», en la nómina de \\w+ de \\d{4}: queda por aprobar\\.$`));
  const r = await ejecutar('proponer_descuento', p.datos, tomas.q);
  assert.equal(r.estado, 'pendiente');
  assert.equal(await firmaDelLibro(h.consulta, 'descuento_nomina', r.id), tomas.u.id);
  await assert.rejects(preparar(h.consulta, 'aprobar_descuento', { id: r.id }, jefa.q), paraLaIA(/visto bueno de Legal/));
  const pa = await preparar(h.consulta, 'aprobar_descuento', { id: r.id, visto_legal: 'Legal, por correo, el 14/12' }, jefa.q);
  await ejecutar('aprobar_descuento', pa.datos, jefa.q);
  assert.equal((await h.consulta('SELECT estado FROM descuento_nomina WHERE id = $1', [r.id])).rows[0].estado, 'aprobado');

  // Quien puede aprobar lo apunta ya aprobado (salvo el combustible).
  const pe = await preparar(h.consulta, 'proponer_descuento', { conductor_id: c.id, origen: 'efectivo', importe: 100, fecha: hoy, motivo: 'Efectivo sin entregar' }, jefa.q);
  assert.match(pe.resumen, /sale ya aprobado \(puedes aprobar\)\.$/);
  const re = await ejecutar('proponer_descuento', pe.datos, jefa.q);
  assert.equal(re.estado, 'aprobado');

  // Aplazar una parte: este mes 40 y el resto al siguiente.
  await assert.rejects(preparar(h.consulta, 'aplazar_descuento', { id: re.id, importe_este_mes: 100 }, jefa.q), paraLaIA(/menos de 100/));
  const pl = await preparar(h.consulta, 'aplazar_descuento', { id: re.id, importe_este_mes: 40 }, jefa.q);
  assert.match(pl.resumen, /solo 40,00 € y el resto \(60,00 €\) a /);
  await ejecutar('aplazar_descuento', pl.datos, jefa.q);
  assert.equal(Number((await h.consulta('SELECT a_descontar FROM descuento_nomina WHERE id = $1', [re.id])).rows[0].a_descontar), 40);

  // Anular: el que propuso, mientras siga por aprobar; si no, quien aprueba.
  const po = await preparar(h.consulta, 'proponer_descuento', { conductor_id: c.id, origen: 'otro', importe: 10, motivo: 'Una multa de aparcamiento' }, tomas.q);
  const ro = await ejecutar('proponer_descuento', po.datos, tomas.q);
  const an = await preparar(h.consulta, 'anular_descuento', { id: ro.id, motivo: 'Me equivoqué' }, tomas.q);
  await ejecutar('anular_descuento', an.datos, tomas.q);
  await assert.rejects(preparar(h.consulta, 'anular_descuento', { id: re.id, motivo: 'No procede' }, tomas.q), paraLaIA(/quien los aprueba/));

  // Cerrar el mes: lo que se descuenta, el efectivo saldado en Recaudación y lo que pasa al siguiente.
  const periodo = (await h.consulta('SELECT periodo FROM descuento_nomina WHERE id = $1', [re.id])).rows[0].periodo;
  const pm = await preparar(h.consulta, 'cerrar_mes_descuentos', { periodo }, jefa.q);
  assert.match(pm.resumen, /se descuentan 2 descuentos por 85,50 € \(1 de efectivo saldan su deuda en Recaudación; 1 pasan al mes siguiente con su saldo\)\. No se deshace\.$/);
  const rm = await ejecutar('cerrar_mes_descuentos', pm.datos, jefa.q);
  assert.deepEqual([rm.descontados, rm.total], [2, 85.5]);
  const mov = (await h.consulta(`SELECT tipo, importe::float AS importe, usuario_id FROM recaudacion_movimiento WHERE conductor_id = $1`, [c.id])).rows;
  assert.deepEqual(mov.map(m => [m.tipo, m.importe, Number(m.usuario_id)]), [['nomina', 40, jefa.u.id]]);
  await assert.rejects(preparar(h.consulta, 'cerrar_mes_descuentos', { periodo }, jefa.q), paraLaIA(/No hay ningún descuento aprobado/));

  const v = await leer(h.consulta, 'ver_descuentos', { conductor_id: c.id }, tomas.q);
  assert.equal(v.total, 3);
}));

// ── Ticketera de RR. HH. ────────────────────────────────────────────────────

async function ticket(consulta, { codigo, subtipo = 'ACTUALIZACION_DOC', area = 'RRHH', conductorId = null, descripcion = 'Texto del conductor' } = {}) {
  const r = await consulta(`INSERT INTO ticket (codigo, origen, area_codigo, subtipo_codigo, estado, conductor_id, descripcion, dni, telefono, marca_form)
    VALUES ($1, 'formulario', $2, $3, 'pendiente', $4, $5, '99999999R', '+34611111111', now()) RETURNING id`,
  [codigo, area, subtipo, conductorId, descripcion]);
  return Number(r.rows[0].id);
}

test('la Ticketera: lo que se ve (sin el texto, ni los de salud sin su llave), cambiar el estado con sus reglas, apuntar y hacerse cargo', () => conBase(async h => {
  const laura = await oficina(h, 'Laura', ['/ticketera']);
  const salud = await oficina(h, 'Sanitaria', ['/ticketera', '/ticketera/salud']);
  const c = await conductorCompleto(h, 'Pideticket');
  const doc = await ticket(h.consulta, { codigo: 'RH-PRB-0001', conductorId: c.id, descripcion: 'Adjunto mi DNI 11111111H' });
  await ticket(h.consulta, { codigo: 'RH-PRB-0002', subtipo: 'BAJA_AUSENCIA', conductorId: c.id, descripcion: 'Parte de baja por gripe' });
  const vac = await ticket(h.consulta, { codigo: 'RH-PRB-0003', subtipo: 'VACACIONES', conductorId: c.id });
  await ticket(h.consulta, { codigo: 'TA-PRB-0004', subtipo: 'INCIDENCIA_VEHICULO', area: 'TALLER' });

  // Leer: sin el texto ni el DNI ni el teléfono; el de baja médica, solo con su llave.
  const l = await leer(h.consulta, 'tickets_rrhh', {}, laura.q);
  const codigos = l.tickets.map(t => t.codigo);
  assert.ok(codigos.includes('RH-PRB-0001') && codigos.includes('RH-PRB-0003'));
  assert.ok(!codigos.includes('RH-PRB-0002'), 'el de baja médica no sale sin su llave');
  assert.ok(!/Adjunto mi DNI|gripe|99999999R|\+34611111111/.test(JSON.stringify(l)), 'ni el texto ni el DNI ni el teléfono');
  assert.ok((await leer(h.consulta, 'tickets_rrhh', {}, salud.q)).tickets.some(t => t.codigo === 'RH-PRB-0002'));
  await assert.rejects(preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'RH-PRB-0002', estado: 'en_curso' }, laura.q), paraLaIA(/No hay ningún ticket/));

  // Cambiar el estado: cerrar pide en qué quedó.
  await assert.rejects(preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'RH-PRB-0001', estado: 'ejecutado' }, laura.q), paraLaIA(/hace falta decir en qué quedó/));
  const p = await preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'rh-prb-0001', estado: 'ejecutado', resolucion: 'Documento actualizado en su ficha' }, laura.q);
  assert.equal(p.resumen, 'Dejar el ticket RH-PRB-0001 (Actualización de documentación de Pruebadoc, Pideticket) en «Ejecutado» con la resolución «Documento actualizado en su ficha»; se cierra también su tarea del tablero.');
  await ejecutar('cambiar_estado_ticket', p.datos, laura.q);
  const t = (await h.consulta('SELECT estado, resolucion FROM ticket WHERE id = $1', [doc])).rows[0];
  assert.deepEqual([t.estado, t.resolucion], ['ejecutado', 'Documento actualizado en su ficha']);
  const ev = (await h.consulta('SELECT usuario_id, estado_despues FROM ticket_evento WHERE ticket_id = $1 ORDER BY id DESC LIMIT 1', [doc])).rows[0];
  assert.deepEqual([Number(ev.usuario_id), ev.estado_despues], [laura.u.id, 'ejecutado'], 'su historia lo apunta con la persona');

  // Vacaciones: no se «aprueban» (se aplican) y solo las cierra quien las aprueba.
  await assert.rejects(preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'RH-PRB-0003', estado: 'rechazado', resolucion: 'No hay hueco' }, laura.q),
    paraLaIA(/vacaciones/i));
  const pc = await preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'RH-PRB-0003', estado: 'en_curso' }, laura.q);
  await ejecutar('cambiar_estado_ticket', pc.datos, laura.q);

  // Apuntar: detrás de lo que tenía.
  await h.consulta(`UPDATE ticket SET observaciones = 'Llamado el lunes' WHERE id = $1`, [vac]);
  const pa = await preparar(h.consulta, 'apuntar_en_ticket', { codigo: 'RH-PRB-0003', texto: 'Manda el justificante mañana' }, laura.q);
  await ejecutar('apuntar_en_ticket', pa.datos, laura.q);
  assert.equal((await h.consulta('SELECT observaciones FROM ticket WHERE id = $1', [vac])).rows[0].observaciones, 'Llamado el lunes\nManda el justificante mañana');

  // Hacerse cargo.
  const ph = await preparar(h.consulta, 'hacerse_cargo_ticket', { codigo: 'RH-PRB-0003' }, laura.q);
  assert.match(ph.resumen, /queda a tu nombre\.$/);
  await ejecutar('hacerse_cargo_ticket', ph.datos, laura.q);
  const a = (await h.consulta('SELECT responsable, responsable_id FROM ticket WHERE id = $1', [vac])).rows[0];
  assert.deepEqual([a.responsable, Number(a.responsable_id)], [laura.q.nombre, laura.u.id]);
  assert.ok((await leer(h.consulta, 'tickets_rrhh', { mios: true }, laura.q)).tickets.some(x => x.codigo === 'RH-PRB-0003'));

  // Uno de otra bandeja, aquí no.
  await assert.rejects(preparar(h.consulta, 'cambiar_estado_ticket', { codigo: 'TA-PRB-0004', estado: 'en_curso' }, laura.q), paraLaIA(/solo se cambian los de RR\. HH\./));
  assert.ok(!(await leer(h.consulta, 'tickets_rrhh', {}, laura.q)).tickets.some(x => x.codigo === 'TA-PRB-0004'), 'ni sale en la bandeja de RR. HH.');
}));
