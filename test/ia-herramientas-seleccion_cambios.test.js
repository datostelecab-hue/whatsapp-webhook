// ============================================================
// LA IA · SELECCIÓN QUE CAMBIA COSAS (MCP, etapa 2, db/328)
// ============================================================
// Las herramientas de seleccion_cambios.js, llamadas como las llama el núcleo:
// `preparar` en SOLO LECTURA (la guarda de services/db pilla cualquier
// escritura escondida) y `ejecutar`, ya confirmado, firmado con la persona.
//
// Lo que se prueba, sobre todo el caso que pidió Camilo: alguien de la oficina
// ha contratado a una persona, tiene sus datos y sus papeles, y le pide a la IA
// que le haga la ficha en Madrid o en Barcelona subiendo los documentos. De
// punta a punta: crear el candidato con sus datos, subir sus papeles (con los
// ficheros de ia_fichero, como los deja pedir_enlace_subida), generar la ficha
// de alta y darle de alta. En Barcelona sin el certificado de delitos sexuales,
// que allí es opcional. Y que nada se escribe al preparar, que el libro de
// auditoría lo firma la persona, que lo que no se puede se dice legible (y
// antes de escribir), que el resumen no lleva datos personales y que nada sale
// del ERP: Drive es de mentira y cualquier `fetch` revienta.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');

// El IBAN va cifrado: sin clave no se puede guardar (services/cripto).
process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-ia-seleccion-cambios';

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const cripto = require('../services/cripto');
const drive = require('../services/drive');
const { validar, comprobarEsquema } = require('../modules/IA/validarEntrada');
const seleccion = require('../modules/Seleccion/seleccion.service');
const familia = require('../modules/IA/herramientas/seleccion_cambios');

const CLIENTE = 'https://claude.ai/oauth/claude-code-client-metadata';
const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const ddmm = iso => iso.split('-').reverse().join('/');

// ── Datos de mentira ───────────────────────────────────────────────────────

/** Un IBAN español inventado, con su dígito de control bien puesto (banco 0000: no existe). */
function ibanDePrueba(cuenta = '00000000001234567890') {
  const n = (cuenta + 'ES00').replace(/[A-Z]/g, c => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of n) r = (r * 10 + Number(d)) % 97;
  return `ES${String(98 - r).padStart(2, '0')}${cuenta}`;
}
const IBAN = ibanDePrueba();
// Una imagen PNG de 1×1 y un PDF de una página, hechos aquí: no son de nadie.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==', 'base64');
let PDF = null;
async function pdfDePrueba() {
  if (PDF) return PDF;
  const { PDFDocument } = require('pdf-lib');
  const d = await PDFDocument.create();
  d.addPage([200, 200]);
  PDF = Buffer.from(await d.save());
  return PDF;
}

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `falta la herramienta ${nombre}`);
  return h;
};

/** Quien pregunta, como lo arma el núcleo (mcp.service.quienDe). */
const quienDe = (u, rol = 'oficina') => Object.freeze({ usuarioId: u.id, nombre: u.nombre, rol, accesoTotal: false, puede: () => true });

/**
 * PREPARAR como el núcleo: los argumentos validados contra su `entrada` y en
 * solo lectura. Lo que devuelve, por JSON (así se guarda en ia_propuesta).
 */
async function preparar(q, nombre, args) {
  const h = herramienta(nombre);
  const v = validar(h.entrada, args);
  if (!v.ok) throw Object.assign(new Error(v.error), { deValidacion: true });
  const r = await contexto.correr({ usuarioId: q.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h.preparar(v.valor, q));
  assert.equal(typeof r.resumen, 'string');
  assert.ok(r.resumen.length > 0 && r.resumen.length <= 300, `resumen de ${r.resumen.length} caracteres`);
  return JSON.parse(JSON.stringify(r));
}

/** EJECUTAR como el núcleo tras la confirmación: sin solo lectura, firmado con la persona. */
const ejecutar = (q, nombre, datos, propuestaId = null) => contexto.correr(
  { usuarioId: q.usuarioId, origen: 'ia · prueba', motivo: 'Pedido a la IA (prueba) y confirmado por la persona' },
  () => herramienta(nombre).ejecutar(datos, propuestaId ? { ...q, propuestaId } : q, propuestaId ? { propuestaId } : {}));

const fallaParaLaIA = (promesa, re) => assert.rejects(promesa, e => {
  assert.equal(e.paraLaIA, true, `el error tiene que poder leerlo la IA: ${e.message}`);
  assert.match(e.message, re);
  return true;
});
const noValida = (promesa, re) => assert.rejects(promesa, e => {
  assert.equal(e.deValidacion, true, `tenía que pararlo el esquema: ${e.message}`);
  assert.match(e.message, re);
  return true;
});

/** Que ningún texto de los que no pueden salir aparezca. */
function sinTextos(obj, textos) {
  const json = JSON.stringify(obj);
  for (const t of textos) assert.ok(!json.includes(t), `no puede llevar «${t}»: ${json.slice(0, 400)}`);
}

/** Drive de mentira, en memoria, para lo que dure el test (como test/barcelona-documentos). */
function driveDeMentira(t) {
  const orig = { subir: drive.subir, borrar: drive.borrar, descargar: drive.descargar };
  const guardados = new Map();
  let n = 0;
  drive.subir = async (carpeta, { nombre, mime, base64 }) => {
    const id = `falso-${++n}`;
    guardados.set(id, { carpeta, nombre, mime, bytes: Buffer.from(base64, 'base64') });
    return { id, webViewLink: null, size: guardados.get(id).bytes.length, mimeType: mime };
  };
  drive.borrar = async id => { guardados.delete(id); };
  drive.descargar = async id => ({ bytes: guardados.get(id).bytes, mime: guardados.get(id).mime });
  t.after(() => Object.assign(drive, orig));
  return guardados;
}

/** Nada sale a la red mientras dura el test: un `fetch` revienta (y se apunta). */
function sinRed(t) {
  const orig = globalThis.fetch;
  const intentos = [];
  globalThis.fetch = async url => { intentos.push(String(url)); throw new Error(`Salida a la red en una prueba: ${url}`); };
  t.after(() => { globalThis.fetch = orig; });
  return intentos;
}

// ── Lo de la IA: conexión, ficheros subidos, propuesta ─────────────────────

async function conexionDe(consulta, u) {
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Claude Code', ARRAY['http://localhost/callback'])
                  ON CONFLICT (id) DO NOTHING`, [CLIENTE]);
  return Number((await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`,
    [u.id, CLIENTE])).rows[0].id);
}

/** Un fichero ya subido, como lo deja PUT /ia/subida (ficheros.service.guardar). */
async function subido(consulta, u, conexionId, { nombre, mime, contenido, sinSubir = false }) {
  const r = await consulta(
    `INSERT INTO ia_fichero (conexion_id, usuario_id, huella_enlace, nombre, mime, tamano, huella, contenido, subido_en, caduca_en)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now() + interval '1 day') RETURNING id`,
    [conexionId, u.id, crypto.randomBytes(16).toString('hex'), nombre, mime, sinSubir ? null : contenido.length,
      sinSubir ? null : crypto.createHash('sha256').update(contenido).digest('hex'), sinSubir ? null : contenido, sinSubir ? null : new Date()]);
  return Number(r.rows[0].id);
}

/** La propuesta que se está haciendo (la que marca los ficheros como usados). */
async function propuestaDe(consulta, u, conexionId, herramientaNombre) {
  return Number((await consulta(
    `INSERT INTO ia_propuesta (conexion_id, usuario_id, herramienta, resumen, estado, caduca_en)
     VALUES ($1, $2, $3, 'prueba', 'ejecutando', now() + interval '15 minutes') RETURNING id`,
    [conexionId, u.id, herramientaNombre])).rows[0].id);
}

const cuantas = async (consulta, tabla) => (await consulta(`SELECT count(*)::int AS n FROM ${tabla}`)).rows[0].n;

/** Las filas del libro de auditoría de un registro, firmadas por la IA de la prueba. */
const delLibro = async (consulta, tabla, registro, u) => (await consulta(
  `SELECT accion, origen, motivo FROM auditoria WHERE tabla = $1 AND registro = $2 AND usuario_id = $3 AND origen = 'ia · prueba'`,
  [tabla, String(registro), u.id])).rows;

/** Una persona que trabaja (o trabajó) aquí, con su teléfono. */
async function conTelefono(consulta, fabrica, tel, extra = {}) {
  const c = await fabrica.conductor(extra);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, $2, 'manual', true, '2025-01-01')`, [c.id, tel]);
  return c;
}

/** Los datos de alguien recién contratado: todo lo que la ficha de alta imprime. */
const DATOS_COMPLETOS = (extra = {}) => ({
  dni_nie: '12345678Z', fecha_nacimiento: '1990-05-05', sexo: 'Mujer', estado_civil: 'Soltero/a',
  email: 'contratada.prueba@telecab.invalid', via_tipo: 'Calle', via_nombre: 'Inventada', via_numero: '7',
  codigo_postal: '28999', localidad: 'Pueblo Inventado', provincia: 'Provincia Inventada',
  naf: '28/99887766/55', iban: IBAN, inicio_previsto: '2026-12-28', jornada: '40x5', turno: 'dia', num_hijos: 0,
  ...extra,
});
const PERSONALES = ['12345678Z', 'contratada.prueba@telecab.invalid', 'Inventada', '28999', '99887766', IBAN, IBAN.slice(-4), '600444'];

// ── El catálogo ────────────────────────────────────────────────────────────

test('el catálogo: cada herramienta con la llave de su pantalla (la misma en Barcelona), escribiendo en dos pasos', () => {
  const nombres = familia.map(h => h.nombre).sort();
  assert.deepEqual(nombres, ['alta_a_mano_ett', 'cambiar_etapa_candidato', 'crear_candidato', 'dar_de_alta_candidato', 'descartar_candidato',
    'eliminar_candidatura', 'generar_ficha_alta', 'guardar_datos_candidato', 'importar_tabla_ett', 'opciones_seleccion', 'subir_documentos_candidato']);
  const ETT = ['alta_a_mano_ett', 'importar_tabla_ett'];
  for (const h of familia) {
    comprobarEsquema(h.entrada, h.nombre);
    assert.equal(h.entrada.additionalProperties, false, h.nombre);
    assert.match(h.nombre, /^[a-z][a-z0-9_]{2,63}$/);
    assert.ok(['bajo', 'alto'].includes(h.coste || 'bajo'));
    assert.equal(permisos.claveDeRuta(h.ruta[1], h.ruta[0]), ETT.includes(h.nombre) ? '/ett' : '/seleccion', h.nombre);
    // Barcelona: la misma pantalla bajo /barcelona, la misma llave.
    assert.equal(permisos.claveDeRuta('/barcelona' + h.ruta[1], h.ruta[0]), ETT.includes(h.nombre) ? '/ett' : '/seleccion', h.nombre);
    assert.match(h.descripcion, /Barcelona/, `${h.nombre} dice qué sede cubre`);
    assert.ok(!h.puedeUsar, 'Selección no tiene llaves de una sola persona');
    if (h.nombre === 'opciones_seleccion') {
      assert.ok(!h.escribe && !h.preparar, 'opciones_seleccion solo lee');
      continue;
    }
    assert.equal(h.escribe, true, h.nombre);
    assert.equal(typeof h.preparar, 'function');
    assert.equal(typeof h.ejecutar, 'function');
    assert.ok(h.descripcion.endsWith('Prepara el cambio: no se hace hasta que la persona lo confirma.'), h.nombre);
    assert.notEqual(h.ruta[0], 'GET', `${h.nombre}: la ruta es la de ESCRIBIR de su pantalla`);
  }
  // Y el catálogo entero carga con ellas.
  const todas = require('../modules/IA/herramientas').todas().map(h => h.nombre);
  for (const n of nombres) assert.ok(todas.includes(n), n);
});

// ── El caso de Camilo, en Madrid ───────────────────────────────────────────

test('de punta a punta en Madrid: crear con sus datos, subir sus papeles, la ficha de alta y darle de alta', t => conBase(async ({ consulta, fabrica }) => {
  const papelesEnDrive = driveDeMentira(t);
  const red = sinRed(t);
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Seleccion' });
  const q = quienDe(u);
  const conexion = await conexionDe(consulta, u);
  // Su cuenta de BOLT ya existe con su teléfono y no es de nadie: el alta la enlaza sola.
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono)
                  VALUES ('bolt', 'uuid-prueba-ia-sel-1', 'Prueba Contratada', 'active', '+34600444001')`);

  // 1. CREAR. Preparar no escribe nada.
  const antes = { cand: await cuantas(consulta, 'candidatura'), cond: await cuantas(consulta, 'conductor') };
  const p1 = await preparar(q, 'crear_candidato', {
    sede: 'madrid', telefono: '+34 600 444 001', nombre: 'Prueba', apellidos: 'Contratada Madrid', canal: 'referido',
    datos: DATOS_COMPLETOS(),
  });
  assert.deepEqual({ cand: await cuantas(consulta, 'candidatura'), cond: await cuantas(consulta, 'conductor') }, antes, 'preparar no escribe');
  assert.match(p1.resumen, /^Crear a Prueba Contratada Madrid como candidato de Selección de Madrid \(preselección, canal Referido\) con \d+ dato\(s\)/);
  sinTextos({ resumen: p1.resumen, detalle: p1.detalle }, PERSONALES);

  const r1 = await ejecutar(q, 'crear_candidato', p1.datos);
  assert.match(r1.hecho, /Candidato creado: Prueba Contratada Madrid/);
  const id = r1.candidatura_id, cid = r1.conductor_id;
  const ficha = (await consulta(`SELECT * FROM conductor WHERE id = $1`, [cid])).rows[0];
  assert.equal(ficha.sede, 'madrid');
  assert.equal(ficha.dni_nie, '12345678Z');
  assert.equal(ficha.email, 'contratada.prueba@telecab.invalid');
  assert.deepEqual([ficha.naf_provincia, ficha.naf_numero, ficha.naf_control], ['28', '99887766', '55']);
  assert.equal(cripto.descifrar(ficha.iban_cifrado), IBAN, 'el IBAN, cifrado');
  const k = (await consulta(`SELECT estado, canal, to_char(inicio_previsto, 'YYYY-MM-DD') AS inicio, jornada_horas::int AS horas, jornada_dias, turno_id, num_hijos
                                FROM candidatura WHERE id = $1`, [id])).rows[0];
  const dia = (await consulta(`SELECT id FROM turno WHERE codigo = 'dia'`)).rows[0].id;
  assert.deepEqual(k, { estado: 'preseleccion', canal: 'referido', inicio: '2026-12-28', horas: 40, jornada_dias: 5, turno_id: dia, num_hijos: 0 });
  assert.ok((await delLibro(consulta, 'candidatura', id, u)).length, 'el libro firma la candidatura con la persona y el origen');
  assert.ok((await delLibro(consulta, 'conductor', cid, u)).length, 'y su ficha');
  // Lo que le falta para la ficha de alta son los papeles y las fechas del carné.
  assert.ok(r1.falta_para_la_ficha.includes('Documento: DNI/NIE (frente)'));
  assert.ok(r1.falta_para_la_ficha.includes('Fecha de expedición del carné'));

  // 2. SUS PAPELES, subidos antes con pedir_enlace_subida.
  const pdf = await pdfDePrueba();
  const f = {
    dni: await subido(consulta, u, conexion, { nombre: 'dni.png', mime: 'image/png', contenido: PNG }),
    carnet: await subido(consulta, u, conexion, { nombre: 'carne.png', mime: 'image/png', contenido: PNG }),
    bancario: await subido(consulta, u, conexion, { nombre: 'banco.pdf', mime: 'application/pdf', contenido: pdf }),
    seg_social: await subido(consulta, u, conexion, { nombre: 'vida-laboral.pdf', mime: 'application/pdf', contenido: pdf }),
    penales: await subido(consulta, u, conexion, { nombre: 'delitos.pdf', mime: 'application/pdf', contenido: pdf }),
  };
  const docsAntes = await cuantas(consulta, 'documento');
  const p2 = await preparar(q, 'subir_documentos_candidato', {
    candidatura_id: id, sede: 'madrid',
    documentos: [
      { tipo: 'dni', fichero_id: f.dni },
      { tipo: 'carnet', fichero_id: String(f.carnet), expedicion: '2015-03-10', caducidad: '2030-03-10' },
      { tipo: 'bancario', fichero_id: f.bancario }, { tipo: 'seg_social', fichero_id: f.seg_social }, { tipo: 'penales', fichero_id: f.penales },
    ],
  });
  assert.equal(await cuantas(consulta, 'documento'), docsAntes, 'preparar no sube nada');
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM ia_fichero WHERE usuario_id = $1 AND usado_en IS NOT NULL`, [u.id])).rows[0].n, 0, 'ni gasta los ficheros');
  assert.match(p2.resumen, /^Subir 5 documento\(s\) a la ficha de Contratada Madrid, Prueba \(candidatura \d+, Madrid\): DNI\/NIE \(frente\), Carné de conducir \(frente\) con sus fechas/);
  assert.deepEqual(p2.detalle.faltara_para_la_ficha, [], 'con eso, la ficha de alta queda completa');

  const prop = await propuestaDe(consulta, u, conexion, 'subir_documentos_candidato');
  const r2 = await ejecutar(q, 'subir_documentos_candidato', p2.datos, prop);
  assert.equal(r2.subidos.length, 5);
  assert.deepEqual(r2.falta_para_la_ficha, []);
  const docs = (await consulta(`SELECT tipo, to_char(fecha_emision, 'YYYY-MM-DD') AS emision, to_char(fecha_caduca, 'YYYY-MM-DD') AS caduca, subido_por
                                   FROM documento WHERE conductor_id = $1 AND vigente ORDER BY tipo`, [cid])).rows;
  assert.deepEqual(docs.map(d => d.tipo), ['cuenta', 'dni', 'penales', 'permiso', 'vida_laboral']);
  assert.deepEqual(docs.find(d => d.tipo === 'permiso'), { tipo: 'permiso', emision: '2015-03-10', caduca: '2030-03-10', subido_por: u.id });
  assert.equal(papelesEnDrive.size, 5, 'los bytes fueron al almacén (el de mentira)');
  assert.ok([...papelesEnDrive.values()].some(x => x.nombre === 'DNI/NIE (frente) — dni.png' && x.bytes.equals(PNG)), 'el fichero subido tal cual, con su nombre de la pantalla');
  const usados = (await consulta(`SELECT propuesta_id FROM ia_fichero WHERE usuario_id = $1 AND usado_en IS NOT NULL`, [u.id])).rows;
  assert.equal(usados.length, 5);
  assert.ok(usados.every(x => Number(x.propuesta_id) === prop), 'cada fichero, gastado por ESTE cambio');

  // 3. LA FICHA DE ALTA.
  const p3 = await preparar(q, 'generar_ficha_alta', { candidatura_id: id });
  assert.match(p3.resumen, /^Generar la ficha de alta de Contratada Madrid, Prueba \(candidatura \d+, Madrid\) con 5 documento\(s\) dentro y guardarla en sus Documentos\.$/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM documento WHERE conductor_id = $1 AND tipo = 'ficha_alta'`, [cid])).rows[0].n, 0);
  const r3 = await ejecutar(q, 'generar_ficha_alta', p3.datos);
  assert.equal(r3.adjuntos, 5);
  const fa = (await consulta(`SELECT nombre_archivo, externo_id FROM documento WHERE conductor_id = $1 AND tipo = 'ficha_alta' AND vigente`, [cid])).rows[0];
  assert.ok(fa, 'la ficha de alta queda en sus documentos');
  assert.ok(papelesEnDrive.get(fa.externo_id).bytes.subarray(0, 5).equals(Buffer.from('%PDF-')), 'y es un PDF');
  // Rehacerla dice que sustituye a la de hoy.
  assert.match((await preparar(q, 'generar_ficha_alta', { candidatura_id: id })).resumen, /sustituye a la del/);

  // 4. DARLE DE ALTA.
  const p4 = await preparar(q, 'dar_de_alta_candidato', { candidatura_id: id });
  assert.match(p4.resumen, /^Dar de alta a Contratada Madrid, Prueba \(candidatura \d+, Madrid\): contrato de plantilla propia, 40x5, desde el 28\/12\/2026, turno día; se enlaza su cuenta de BOLT y el planificador recibe el aviso para colocarlo\.$/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_periodo_empleo WHERE conductor_id = $1`, [cid])).rows[0].n, 0, 'preparar no contrata');
  const r4 = await ejecutar(q, 'dar_de_alta_candidato', p4.datos);
  assert.match(r4.hecho, /queda dado de alta .* desde el 28\/12\/2026\. Su cuenta de BOLT queda enlazada\./);
  assert.deepEqual(r4.bolt, { enlazada: true, falta: false, hay_que_reactivarla: false });
  const pe = (await consulta(`SELECT id, tipo, to_char(alta, 'YYYY-MM-DD') AS alta, jornada_horas::int AS horas, jornada_dias FROM conductor_periodo_empleo WHERE conductor_id = $1`, [cid])).rows;
  assert.deepEqual(pe.map(({ id: _i, ...x }) => x), [{ tipo: 'propia', alta: '2026-12-28', horas: 40, jornada_dias: 5 }]);
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [id])).rows[0].estado, 'alta');
  assert.equal(String((await consulta(`SELECT conductor_id FROM conductor_externo WHERE externo_id = 'uuid-prueba-ia-sel-1'`)).rows[0].conductor_id), String(cid));
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM incorporacion WHERE conductor_id = $1 AND estado = 'pendiente'`, [cid])).rows[0].n, 1, 'el planificador recibe el aviso');
  assert.ok((await delLibro(consulta, 'conductor_periodo_empleo', pe[0].id, u)).length, 'el contrato, firmado en el libro con la persona');
  // Lo que vuelve a la IA no lleva datos personales.
  sinTextos([r1, r2, r3, r4], PERSONALES);
  assert.deepEqual(red, [], 'nada salió a la red');
  assert.equal(process.env.MODO_PRUEBAS, '1');
}));

// ── Barcelona ──────────────────────────────────────────────────────────────

test('de punta a punta en Barcelona: sin el certificado de delitos sexuales, la ficha sale igual; y Tráfico no da de alta allí', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  sinRed(t);
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'SeleccionBcn' });
  const q = quienDe(u);
  const conexion = await conexionDe(consulta, u);
  await consulta(`INSERT INTO sede_zona (sede, nombre) VALUES ('barcelona', 'Zona Prueba Bcn')`);

  const p1 = await preparar(q, 'crear_candidato', {
    sede: 'barcelona', telefono: '600444101', nombre: 'Prueba', apellidos: 'Contratada Barcelona', canal: 'infojobs',
    datos: DATOS_COMPLETOS({ dni_nie: 'X1234567L', turno: 'noche', zona: 'zona prueba bcn', email: 'contratada.bcn@telecab.invalid' }),
  });
  assert.match(p1.resumen, /Selección de Barcelona/);
  const r1 = await ejecutar(q, 'crear_candidato', p1.datos);
  const id = r1.candidatura_id;
  assert.equal((await consulta(`SELECT sede FROM conductor WHERE id = $1`, [r1.conductor_id])).rows[0].sede, 'barcelona');
  const zona = (await consulta(`SELECT k.sede_zona_id, z.nombre FROM candidatura k JOIN sede_zona z ON z.id = k.sede_zona_id WHERE k.id = $1`, [id])).rows[0];
  assert.equal(zona.nombre, 'Zona Prueba Bcn', 'la zona de Barcelona, en su columna');

  const pdf = await pdfDePrueba();
  const docs = [];
  for (const [tipo, nombre] of [['dni', 'nie.png'], ['carnet', 'carne.png'], ['bancario', 'banco.pdf'], ['seg_social', 'vida.pdf']]) {
    docs.push({ tipo, fichero_id: await subido(consulta, u, conexion, { nombre, mime: nombre.endsWith('.png') ? 'image/png' : 'application/pdf', contenido: nombre.endsWith('.png') ? PNG : pdf }) });
  }
  docs[1].expedicion = '2019-10-07'; docs[1].caducidad = '2029-10-07';
  const p2 = await preparar(q, 'subir_documentos_candidato', { candidatura_id: id, documentos: docs });
  assert.deepEqual(p2.detalle.faltara_para_la_ficha, [], 'en Barcelona los delitos sexuales no faltan');
  assert.ok(p2.detalle.avisos.some(a => /delitos sexuales es opcional/.test(a)));
  await ejecutar(q, 'subir_documentos_candidato', p2.datos, await propuestaDe(consulta, u, conexion, 'subir_documentos_candidato'));

  const p3 = await preparar(q, 'generar_ficha_alta', { candidatura_id: id, sede: 'barcelona' });
  assert.match(p3.resumen, /con 4 documento\(s\) dentro/);
  assert.ok(p3.detalle.avisos.some(a => /TIBUS S\.A/.test(a)));
  const r3 = await ejecutar(q, 'generar_ficha_alta', p3.datos);
  assert.equal(r3.adjuntos, 4);

  // Desde Madrid esta candidatura «no existe».
  await fallaParaLaIA(preparar(q, 'dar_de_alta_candidato', { candidatura_id: id, sede: 'madrid' }), /es de Barcelona, no de Madrid/);
  // Tráfico no da de alta en Barcelona (Barcelona/plantilla.service: es de RR. HH.).
  await fallaParaLaIA(preparar(quienDe(u, 'trafico'), 'dar_de_alta_candidato', { candidatura_id: id }), /cosa de RR\. HH\./);

  const p4 = await preparar(q, 'dar_de_alta_candidato', { candidatura_id: id, jornada: '32' });
  assert.match(p4.resumen, /^Dar de alta a Contratada Barcelona, Prueba \(candidatura \d+, Barcelona\): contrato de plantilla propia, 32, desde el 28\/12\/2026, turno noche; no tiene cuenta de BOLT/);
  assert.ok(!/planificador/.test(p4.resumen), 'el planificador de Madrid no se entera');
  await ejecutar(q, 'dar_de_alta_candidato', p4.datos);
  const k = (await consulta(`SELECT tipo, to_char(alta, 'YYYY-MM-DD') AS alta, jornada_horas::int AS horas, origen FROM sede_contrato WHERE conductor_id = $1`, [r1.conductor_id])).rows;
  assert.deepEqual(k, [{ tipo: 'propia', alta: '2026-12-28', horas: 32, origen: 'seleccion' }]);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_periodo_empleo WHERE conductor_id = $1`, [r1.conductor_id])).rows[0].n, 0, 'nada en Madrid');
  // Y dos veces no.
  await fallaParaLaIA(preparar(q, 'dar_de_alta_candidato', { candidatura_id: id }), /ya tiene un contrato abierto en Barcelona/);
}));

// ── Crear: lo que no se puede ──────────────────────────────────────────────

test('crear_candidato: lo que la pantalla pararía se dice antes, legible, sin escribir nada', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const crea = (extra, datos) => preparar(q, 'crear_candidato', { sede: 'madrid', telefono: '600444201', nombre: 'Prueba', apellidos: 'Errores', ...extra, ...(datos ? { datos } : {}) });

  // Ya tiene un proceso abierto con ese teléfono: no se abre otro.
  const viva = await seleccion.abrir('600444202', { nombre: 'Prueba', apellidos: 'Ya Abierta', canal: 'infojobs' }, { usuarioId: u.id, rol: 'oficina' });
  await fallaParaLaIA(crea({ telefono: '600444202' }), new RegExp(`candidatura ${viva.id}.*guardar_datos_candidato`));
  // El teléfono es de una ficha de la otra sede.
  await seleccion.abrir('600444203', { nombre: 'Prueba', apellidos: 'De Barcelona' }, { usuarioId: u.id, rol: 'oficina' }, 'barcelona');
  await fallaParaLaIA(crea({ telefono: '600444203' }), /plantilla de Barcelona: no se le abre un proceso de Madrid/);
  // Su DNI ya es de otra persona.
  const otra = await fabrica.conductor({ nombre: 'Otra', apellidos: 'Persona Prueba' });
  await consulta(`UPDATE conductor SET dni_nie = '11111111H' WHERE id = $1`, [otra.id]);
  await fallaParaLaIA(crea({}, { dni_nie: '11111111h' }), new RegExp(`Ese DNI ya es de Persona Prueba, Otra \\(ficha ${otra.id}\\), que está de alta ahora mismo`));
  // La letra del DNI no cuadra; el IBAN tampoco; el NAF no tiene sus 12 dígitos.
  await fallaParaLaIA(crea({}, { dni_nie: '12345678A' }), /la letra no cuadra/);
  await fallaParaLaIA(crea({}, { iban: IBAN.slice(0, -1) + (IBAN.endsWith('0') ? '1' : '0') }), /IBAN no es válido/);
  await fallaParaLaIA(crea({}, { naf: '28/1234567/8' }), /12 dígitos/);
  await fallaParaLaIA(crea({}, { email: 'no-es-un-correo' }), /correo no parece válido/);
  await fallaParaLaIA(crea({}, { fecha_nacimiento: '2015-01-01' }), /fecha de nacimiento no puede ser/);
  // Lo que no está en el catálogo, con lo que sí hay.
  await fallaParaLaIA(crea({ canal: 'inventado' }), /No hay ningún canal «inventado»\. Los que hay: .*infojobs/);
  await fallaParaLaIA(crea({}, { jornada: '35' }), /jornada «35» no vale: .*40x5/);
  await fallaParaLaIA(crea({}, { turno: 'todoturno' }), /No hay ningún turno «todoturno».*dia, noche/);
  await fallaParaLaIA(crea({}, { zona: 'Atlántida' }), /No hay ninguna zona «Atlántida»/);
  // Tráfico no pone datos personales (la regla de Conductores).
  await fallaParaLaIA(preparar(quienDe(u, 'trafico'), 'crear_candidato', { sede: 'madrid', telefono: '600444201', nombre: 'Prueba', datos: { dni_nie: '12345678Z' } }),
    /Con tu rol no se pueden poner datos personales \(Número de documento\)/);
  // Lo que el esquema para antes: un campo que no existe, un teléfono corto.
  await noValida(crea({}, { color_favorito: 'azul' }), /color_favorito/);
  await noValida(crea({ telefono: '6004' }), /telefono/);
  // Un pasaporte se acepta, avisando.
  const pas = await crea({}, { dni_nie: 'AB1234567' });
  assert.ok(pas.detalle.avisos.some(a => /no es un DNI ni un NIE/.test(a)));
  assert.equal(pas.datos.abrir.dni_nie, 'AB1234567');
}));

test('crear_candidato con alguien que ya conocemos: se le abre el proceso sobre SU ficha, rellena lo vacío y no pisa nada', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  // Trabajó aquí y se fue; tiene correo y no tiene DNI ni cuenta.
  const vieja = await conTelefono(consulta, fabrica, '+34600444301', { nombre: 'Vuelve', apellidos: 'Prueba', alta: '2025-01-01', baja: '2025-06-30' });
  await consulta(`UPDATE conductor SET email = 'antiguo@telecab.invalid' WHERE id = $1`, [vieja.id]);

  const p = await preparar(q, 'crear_candidato', {
    sede: 'madrid', telefono: '600444301', nombre: 'Vuelve', apellidos: 'Prueba',
    datos: { email: 'nuevo@telecab.invalid', dni_nie: '22222222J', iban: IBAN },
  });
  assert.match(p.resumen, new RegExp(`^Abrir un proceso de Selección de Madrid a Prueba, Vuelve \\(ficha ${vieja.id}, ya la teníamos\\): rellena 2 dato\\(s\\) que le faltaban y no pisa 1 que ya tenía distintos \\(Correo\\)\\.$`));
  const r = await ejecutar(q, 'crear_candidato', p.datos);
  assert.equal(String(r.conductor_id), String(vieja.id), 'la misma ficha, no otra');
  const f = (await consulta(`SELECT email, dni_nie, iban_cifrado FROM conductor WHERE id = $1`, [vieja.id])).rows[0];
  assert.equal(f.email, 'antiguo@telecab.invalid', 'lo que ya tenía no se pisa');
  assert.equal(f.dni_nie, '22222222J');
  assert.equal(cripto.descifrar(f.iban_cifrado), IBAN);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor WHERE dni_nie = '22222222J'`)).rows[0].n, 1);
}));

// ── Guardar datos ──────────────────────────────────────────────────────────

test('guardar_datos_candidato: pone y cambia (dice cuántos ya tenía), las fechas del carné con el carné, y lo que choca se dice', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const qs = { usuarioId: u.id, rol: 'oficina' };
  const c = await seleccion.abrir('600444401', { nombre: 'Prueba', apellidos: 'Guardar', canal: 'infojobs' }, qs);
  const guarda = (datos, extra = {}) => preparar(q, 'guardar_datos_candidato', { candidatura_id: String(c.id), datos, ...extra });

  const p1 = await guarda({ email: 'guardar@telecab.invalid', estado_civil: 'Casado/a', inicio_previsto: '2027-01-11', jornada: '32' });
  assert.match(p1.resumen, /^Guardar en la candidatura de Guardar, Prueba \(\d+, Madrid\): Correo, Estado civil, fecha de inicio 11\/01\/2027 y jornada 32\.$/);
  sinTextos({ resumen: p1.resumen, detalle: p1.detalle }, ['guardar@telecab.invalid']);
  await ejecutar(q, 'guardar_datos_candidato', p1.datos);
  const f = (await consulta(`SELECT c.email, c.estado_civil, to_char(k.inicio_previsto, 'YYYY-MM-DD') AS inicio, k.jornada_horas::int AS horas
                                FROM candidatura k JOIN conductor c ON c.id = k.conductor_id WHERE k.id = $1`, [c.id])).rows[0];
  assert.deepEqual(f, { email: 'guardar@telecab.invalid', estado_civil: 'Casado/a', inicio: '2027-01-11', horas: 32 });
  assert.ok((await delLibro(consulta, 'conductor', c.conductorId, u)).length);
  // Cambiar el correo que ya tenía: se dice.
  assert.match((await guarda({ email: 'otro@telecab.invalid' })).resumen, /\(cambia 1 que ya tenía\)/);

  // Las fechas del carné van con el carné: sin él, no hay dónde ponerlas.
  await fallaParaLaIA(guarda({ carnet_expedicion: '2015-01-01' }), /todavía no está subido/);
  await fallaParaLaIA(guarda({ carnet_expedicion: '2020-01-01', carnet_caducidad: '2019-01-01' }), /caducidad del carné no puede ser anterior/);
  // El teléfono y el DNI de otra persona, no.
  const otra = await conTelefono(consulta, fabrica, '+34600444402', { nombre: 'Otra', apellidos: 'Telefono' });
  await fallaParaLaIA(guarda({ telefono: '600444402' }), new RegExp(`Ese teléfono ya es de Telefono, Otra \\(ficha ${otra.id}\\)`));
  await consulta(`UPDATE conductor SET dni_nie = '00000000T' WHERE id = $1`, [otra.id]);
  await fallaParaLaIA(guarda({ dni_nie: '00000000T' }), /Ese DNI ya es de Telefono, Otra/);
  // Sin nada que guardar.
  await fallaParaLaIA(preparar(q, 'guardar_datos_candidato', { candidatura_id: String(c.id), datos: {} }), /Di qué datos poner/);
  await fallaParaLaIA(preparar(q, 'guardar_datos_candidato', { candidatura_id: '999999999', datos: { notas: 'x' } }), /No hay ninguna candidatura con el id 999999999/);
}));

test('guardar_datos_candidato: si el canal choca con su contrato, se dice; con corregir_contrato se corrige también el contrato', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const qs = { usuarioId: u.id, rol: 'oficina' };
  // Entró por la bolsa de la ETT y se le dio de alta por ETT…
  const c = await seleccion.abrir('600444501', { nombre: 'Prueba', apellidos: 'Contrato', canal: 'bolsa_ett' }, qs);
  await seleccion.guardar(c.id, { dni_nie: '12345678Z' }, qs);
  await seleccion.pasarARRHH(c.id, { alta: HOY(), jornadaHoras: '40x5', tipo: 'ett', ettNombre: 'GiGroup' }, qs);
  // …y resulta que venía por InfoJobs con contrato propio.
  await fallaParaLaIA(preparar(q, 'guardar_datos_candidato', { candidatura_id: String(c.id), datos: { canal: 'infojobs' } }),
    /Su contrato en la ficha es de ETT · GiGroup.*corregir_contrato: true/);
  const p = await preparar(q, 'guardar_datos_candidato', { candidatura_id: String(c.id), datos: { canal: 'infojobs' }, corregir_contrato: true });
  assert.match(p.resumen, /canal de origen InfoJobs \(cambia 1 que ya tenía\), y corregir también su contrato a plantilla propia\.$/);
  await ejecutar(q, 'guardar_datos_candidato', p.datos);
  assert.equal((await consulta(`SELECT tipo FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [c.conductorId])).rows[0].tipo, 'propia');
  assert.equal((await consulta(`SELECT canal FROM candidatura WHERE id = $1`, [c.id])).rows[0].canal, 'infojobs');
}));

// ── Etapas, descartes y borrados ───────────────────────────────────────────

test('cambiar_etapa_candidato y descartar_candidato: los estados de la pantalla, el motivo del catálogo y una sola candidatura viva', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const qs = { usuarioId: u.id, rol: 'oficina' };
  const c = await seleccion.abrir('600444601', { nombre: 'Prueba', apellidos: 'Etapas', canal: 'infojobs' }, qs);
  const id = String(c.id);

  const p1 = await preparar(q, 'cambiar_etapa_candidato', { candidatura_id: id, estado: 'coord_entrevista' });
  assert.match(p1.resumen, /^Pasar a Etapas, Prueba \(candidatura \d+, Madrid\) de «Preselección» a «Coordinación de entrevista»\.$/);
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [id])).rows[0].estado, 'preseleccion', 'preparar no lo mueve');
  await ejecutar(q, 'cambiar_etapa_candidato', p1.datos);
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [id])).rows[0].estado, 'coord_entrevista');
  assert.ok((await delLibro(consulta, 'candidatura', id, u)).length);
  await fallaParaLaIA(preparar(q, 'cambiar_etapa_candidato', { candidatura_id: id, estado: 'coord_entrevista' }), /ya está en «Coordinación de entrevista»/);
  await fallaParaLaIA(preparar(q, 'cambiar_etapa_candidato', { candidatura_id: id, estado: 'alta' }), /no es un estado que se pueda elegir.*preseleccion/);

  // Descartar: «Otro motivo» hay que explicarlo; el motivo decide el estado.
  await fallaParaLaIA(preparar(q, 'descartar_candidato', { candidatura_id: id, motivo: 'otro' }), /hay que explicarlo/);
  await fallaParaLaIA(preparar(q, 'descartar_candidato', { candidatura_id: id, motivo: 'inventado' }), /No hay ningún motivo «inventado».*no_presento/);
  const p2 = await preparar(q, 'descartar_candidato', { candidatura_id: id, motivo: 'no_presento' });
  assert.match(p2.resumen, /«No se presentó a la entrevista», pasa a «No se presentó» y sale del proceso\.$/);
  await ejecutar(q, 'descartar_candidato', p2.datos);
  const k = (await consulta(`SELECT estado, motivo_codigo, cerrado_at IS NOT NULL AS cerrada FROM candidatura WHERE id = $1`, [id])).rows[0];
  assert.deepEqual(k, { estado: 'no_presentado', motivo_codigo: 'no_presento', cerrada: true });

  // Vuelve a presentarse y se le abre otro proceso: el viejo ya no se reabre.
  const nueva = await seleccion.abrir('600444601', { nombre: 'Prueba' }, qs);
  await fallaParaLaIA(preparar(q, 'cambiar_etapa_candidato', { candidatura_id: id, estado: 'preseleccion' }),
    new RegExp(`ya tiene otro proceso abierto \\(candidatura ${nueva.id}`));

  // A quien ya está dado de alta no se le descarta: es una baja.
  const alta = await seleccion.abrir('600444602', { nombre: 'Prueba', apellidos: 'Contratado', canal: 'bolsa_ett' }, qs);
  await seleccion.guardar(alta.id, { dni_nie: '22222222J' }, qs);
  await seleccion.pasarARRHH(alta.id, { alta: HOY(), jornadaHoras: '32', tipo: 'ett', ettNombre: 'GiGroup' }, qs);
  await fallaParaLaIA(preparar(q, 'descartar_candidato', { candidatura_id: String(alta.id), motivo: 'rechaza' }), /ya está dado de alta.*baja/);
  // Ni se le borra: ha trabajado aquí.
  await fallaParaLaIA(preparar(q, 'eliminar_candidatura', { candidatura_id: String(alta.id) }), /ha trabajado aquí: su ficha no se borra/);
}));

test('eliminar_candidatura: lo que no debería existir se borra entero, y se dice que no tiene vuelta atrás', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const c = await seleccion.abrir('600444701', { nombre: 'Prueba', apellidos: 'Borrar' }, { usuarioId: u.id, rol: 'oficina' });
  const p = await preparar(q, 'eliminar_candidatura', { candidatura_id: Number(c.id) });
  assert.match(p.resumen, /^Borrar la candidatura de Borrar, Prueba \(\d+, Madrid\) y su ficha, con sus documentos\. No tiene vuelta atrás/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM candidatura WHERE id = $1`, [c.id])).rows[0].n, 1, 'preparar no borra');
  const r = await ejecutar(q, 'eliminar_candidatura', p.datos);
  assert.equal(r.ficha_borrada, true);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor WHERE id = $1`, [c.conductorId])).rows[0].n, 0);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM auditoria WHERE tabla = 'candidatura' AND registro = $1 AND accion = 'borrado' AND usuario_id = $2`,
    [String(c.id), u.id])).rows[0].n, 1, 'el libro guarda quién la borró');
}));

// ── El estado cambió entre preparar y confirmar ────────────────────────────

test('si entre preparar y confirmar alguien lo hizo por la pantalla, el servicio lo para y la IA lo lee', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const qs = { usuarioId: u.id, rol: 'oficina' };
  const c = await seleccion.abrir('600444801', { nombre: 'Prueba', apellidos: 'Carrera', canal: 'bolsa_ett' }, qs);
  await seleccion.guardar(c.id, { dni_nie: '12345678Z' }, qs);
  const p = await preparar(q, 'dar_de_alta_candidato', { candidatura_id: String(c.id), fecha_alta: HOY(), jornada: '32' });
  assert.match(p.resumen, /contrato de ETT \(GiGroup\), 32, desde el/);
  await seleccion.pasarARRHH(c.id, { alta: HOY(), jornadaHoras: '32', tipo: 'ett', ettNombre: 'GiGroup' }, qs);   // por la pantalla
  await fallaParaLaIA(ejecutar(q, 'dar_de_alta_candidato', p.datos), /ya tiene un contrato abierto/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor_periodo_empleo WHERE conductor_id = $1`, [c.conductorId])).rows[0].n, 1, 'un solo contrato');
}));

// ── Los ficheros ───────────────────────────────────────────────────────────

test('subir_documentos_candidato: solo ficheros de quien pregunta, subidos y sin usar; uno por papel; y avisa de lo que no saldrá en la ficha', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const u = await fabrica.usuario({ rol: 'oficina' });
  const otro = await fabrica.usuario({ rol: 'oficina' });
  const q = quienDe(u);
  const conexion = await conexionDe(consulta, u);
  const c = await seleccion.abrir('600444901', { nombre: 'Prueba', apellidos: 'Ficheros' }, { usuarioId: u.id, rol: 'oficina' });
  const sube = documentos => preparar(q, 'subir_documentos_candidato', { candidatura_id: String(c.id), documentos });

  const deOtro = await subido(consulta, otro, await conexionDe(consulta, otro), { nombre: 'ajeno.png', mime: 'image/png', contenido: PNG });
  await fallaParaLaIA(sube([{ tipo: 'dni', fichero_id: deOtro }]), new RegExp(`No tienes ningún fichero subido con el número ${deOtro}`));
  const sinSubir = await subido(consulta, u, conexion, { nombre: 'pendiente.png', mime: 'image/png', contenido: PNG, sinSubir: true });
  await fallaParaLaIA(sube([{ tipo: 'dni', fichero_id: sinSubir }]), /todavía no se ha subido/);
  const uno = await subido(consulta, u, conexion, { nombre: 'uno.png', mime: 'image/png', contenido: PNG });
  await fallaParaLaIA(sube([{ tipo: 'dni', fichero_id: uno }, { tipo: 'dni_reverso', fichero_id: uno }]), /viene para dos papeles/);
  await fallaParaLaIA(sube([{ tipo: 'dni', fichero_id: uno }, { tipo: 'dni', fichero_id: sinSubir }]), /viene dos veces/);
  await fallaParaLaIA(sube([{ tipo: 'carnet', fichero_id: uno, expedicion: '2020-01-01', caducidad: '2010-01-01' }]), /caducidad no puede ser anterior/);
  await noValida(sube([{ tipo: 'foto', fichero_id: uno }]), /tipo/);

  // Una foto HEIC se guarda, pero no sale dentro de la ficha de alta: se dice.
  const heic = await subido(consulta, u, conexion, { nombre: 'carne.heic', mime: 'image/heic', contenido: PNG });
  const p = await sube([{ tipo: 'carnet', fichero_id: heic }]);
  assert.match(p.resumen, /alguno no saldrá dentro de la ficha de alta/);
  assert.ok(p.detalle.avisos.some(a => /sin sus fechas/.test(a)), 'y que el carné va sin fechas');
  assert.ok(p.detalle.faltara_para_la_ficha.includes('Fecha de expedición del carné'));

  // Si uno caduca entre preparar y confirmar, no se sube ninguno.
  const vaBien = await subido(consulta, u, conexion, { nombre: 'banco.png', mime: 'image/png', contenido: PNG });
  const caduca = await subido(consulta, u, conexion, { nombre: 'vida.png', mime: 'image/png', contenido: PNG });
  const pc = await sube([{ tipo: 'bancario', fichero_id: vaBien }, { tipo: 'seg_social', fichero_id: caduca }]);
  await consulta(`UPDATE ia_fichero SET caduca_en = now() - interval '1 minute' WHERE id = $1`, [caduca]);
  const docsAntes = await cuantas(consulta, 'documento');
  await fallaParaLaIA(ejecutar(q, 'subir_documentos_candidato', pc.datos, await propuestaDe(consulta, u, conexion, 'subir_documentos_candidato')),
    /^No se ha subido ningún papel: Vida laboral \/ certificado SS: .*caducó/);
  assert.equal(await cuantas(consulta, 'documento'), docsAntes);

  // Gastado por un cambio, ya no vale para otro.
  const prop = await propuestaDe(consulta, u, conexion, 'subir_documentos_candidato');
  await ejecutar(q, 'subir_documentos_candidato', (await sube([{ tipo: 'dni', fichero_id: uno }])).datos, prop);
  await fallaParaLaIA(sube([{ tipo: 'dni_reverso', fichero_id: uno }]), new RegExp(`ya se usó en el cambio ${prop}`));
  // Un papel que ya tenía se sustituye, y se dice.
  const dos = await subido(consulta, u, conexion, { nombre: 'dos.png', mime: 'image/png', contenido: PNG });
  assert.match((await sube([{ tipo: 'dni', fichero_id: dos }])).resumen, /sustituye 1 que ya tenía/);
}));

// ── La ETT ─────────────────────────────────────────────────────────────────

test('la ETT: el «Alta a mano» y la tabla del correo dicen antes quién es nuevo, quién estaba y quién ya trabaja, sin teléfonos ni DNI', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ rol: 'administracion' });
  const q = quienDe(u, 'administracion');

  const alta = { sede: 'madrid', nombre: 'Agencia', apellidos: 'Prueba Uno', dni: 'X1234567L', telefono: '600444911', correo: 'agencia.uno@telecab.invalid',
    direccion: 'Calle Inventada 1', codigo_postal: '28999', fecha_nacimiento: '1995-02-02' };
  const p1 = await preparar(q, 'alta_a_mano_ett', alta);
  assert.equal(p1.resumen, 'Dar de alta a mano en la bolsa de la ETT de Madrid a Agencia Prueba Uno: entra en preselección, con su tanda «Alta a mano».');
  const r1 = await ejecutar(q, 'alta_a_mano_ett', p1.datos);
  assert.equal(r1.que_paso, 'creada');
  const k = (await consulta(`SELECT k.canal, k.estado, s.referencia FROM candidatura k JOIN solicitud_ett s ON s.id = k.solicitud_id
                               JOIN conductor c ON c.id = k.conductor_id WHERE c.dni_nie = 'X1234567L'`)).rows[0];
  assert.deepEqual(k, { canal: 'bolsa_ett', estado: 'preseleccion', referencia: 'Alta a mano' });
  // Lo que exige el alta a mano, con los textos de su pantalla.
  await fallaParaLaIA(preparar(q, 'alta_a_mano_ett', { ...alta, dni: '12345678A' }), /Ese DNI o NIE no es válido/);
  await fallaParaLaIA(preparar(q, 'alta_a_mano_ett', { ...alta, telefono: '500444911' }), /El teléfono va con sus 9 cifras/);
  // Quien ya trabaja aquí no entra en la bolsa (no se abre ni una tanda vacía).
  const trabaja = await conTelefono(consulta, fabrica, '+34600444912', { nombre: 'Ya', apellidos: 'Trabaja' });
  await fallaParaLaIA(preparar(q, 'alta_a_mano_ett', { ...alta, telefono: '600444912', dni: '00000000T' }), /Trabaja, Ya ya tiene contrato abierto con nosotros/);

  // La tabla del correo: uno nuevo, el de antes (ya estaba) y el que trabaja.
  const texto = [
    'FECHA\tHORA\tJORNADA\tTURNO\tNOMBRE\tDNI\tTELEFONO\tDIRECCION\tCP\tCORREO',
    '20/12/2026\t10:00h\t40\tDía\tAgencia Prueba Dos\t22222222J\t600444913\tCalle Dos 2\t28998\tdos@telecab.invalid',
    '20/12/2026\t11:00h\t40\tNoche\tAgencia Prueba Uno\tX1234567L\t600444911\tCalle Inventada 1\t28999\tagencia.uno@telecab.invalid',
    `20/12/2026\t12:00h\t32\tDía\tYa Trabaja\t11111111H\t600444912\tCalle Tres 3\t28997\ttres@telecab.invalid`,
  ].join('\n');
  const antes = await cuantas(consulta, 'candidatura');
  const p2 = await preparar(q, 'importar_tabla_ett', { sede: 'madrid', texto, referencia: 'Prueba IA' });
  assert.equal(await cuantas(consulta, 'candidatura'), antes, 'preparar no importa');
  assert.equal(p2.resumen, 'Importar la tabla de la ETT en Madrid (3 fila(s)) en una tanda nueva «Prueba IA»: 1 nuevo(s), 1 que ya estaba(n) (se rellenan sus datos) y 1 que ya trabaja(n) aquí (no se tocan).');
  assert.deepEqual(p2.detalle.cuenta, { creada: 1, vuelve: 0, ya_estaba: 1, ya_trabaja: 1, error: 0 });
  sinTextos(p2.detalle, ['600444', '22222222J', 'X1234567L', '11111111H']);
  const r2 = await ejecutar(q, 'importar_tabla_ett', p2.datos);
  assert.deepEqual([r2.nuevos, r2.ya_estaban, r2.ya_trabajan, r2.con_error], [1, 1, 1, 0]);
  sinTextos(r2, ['600444', '22222222J', 'X1234567L', '11111111H']);
  assert.equal(await cuantas(consulta, 'candidatura'), antes + 1);
  // Otra vez la misma tabla: no duplica a nadie.
  assert.deepEqual((await preparar(q, 'importar_tabla_ett', { sede: 'madrid', texto, tanda_id: r2.tanda_id })).detalle.cuenta,
    { creada: 0, vuelve: 0, ya_estaba: 2, ya_trabaja: 1, error: 0 });
  // Una tanda de la otra sede no existe aquí; una tabla sin filas, tampoco.
  await fallaParaLaIA(preparar(q, 'importar_tabla_ett', { sede: 'barcelona', texto, tanda_id: r2.tanda_id }), /No existe la tanda/);
  await fallaParaLaIA(preparar(q, 'importar_tabla_ett', { sede: 'madrid', texto: 'esto no es una tabla del correo' }), /No he reconocido ninguna fila/);
}));

// ── opciones_seleccion ─────────────────────────────────────────────────────

test('opciones_seleccion: los códigos y los campos que aceptan las demás, de la sede pedida (y solo lee)', () => conBase(async ({ fabrica }) => {
  const u = await fabrica.usuario({ rol: 'oficina' });
  const lee = args => contexto.correr({ usuarioId: u.id, origen: 'ia · prueba', soloLectura: true },
    () => herramienta('opciones_seleccion').ejecutar(validar(herramienta('opciones_seleccion').entrada, args).valor, quienDe(u)));
  const m = await lee({});
  assert.equal(m.sede, 'madrid');
  assert.ok(m.motivos_de_descarte.some(x => x.codigo === 'otro' && x.pide_explicacion));
  assert.deepEqual(m.turnos.map(x => x.codigo), ['dia', 'noche']);
  assert.ok(m.jornadas.includes('40x5') && m.jornadas.includes('40x4') && m.jornadas.includes('32'));
  assert.ok(m.estados.find(e => e.codigo === 'coord_entrevista').se_puede_elegir);
  assert.equal(m.estados.find(e => e.codigo === 'alta').se_puede_elegir, false);
  assert.equal(m.documentos.find(d => d.tipo === 'penales').obligatorio_para_la_ficha, true);
  for (const k of ['dni_nie', 'naf', 'iban', 'jornada', 'turno', 'zona', 'telefono', 'carnet_expedicion']) assert.ok(m.datos.some(d => d.campo === k), k);
  const b = await lee({ sede: 'barcelona' });
  assert.equal(b.documentos.find(d => d.tipo === 'penales').obligatorio_para_la_ficha, false, 'en Barcelona, opcional');
  assert.match(b.aviso, /opcional/);
  assert.ok(JSON.stringify(m).length < 40000, 'cabe de sobra');
}));

// ── Por el MCP de verdad ───────────────────────────────────────────────────
// Lo mismo, pero como lo vive la persona: su programa llama a la herramienta por
// el servidor MCP del ERP (mcp.service, sin HTTP), recibe la propuesta, y el
// cambio solo se hace al confirmarlo (confirmar_cambio en Claude Code, o
// «Confirmar» en /ia/cambios para Codex). El fichero, por pedir_enlace_subida y
// la subida de verdad (ficheros.service.guardar, lo que hace PUT /ia/subida).

test('por el MCP de verdad: Claude Code prepara y la persona confirma en el chat; Codex, en el ERP; el papel, por un enlace de subida', t => conBase(async ({ consulta, fabrica }) => {
  driveDeMentira(t);
  const red = sinRed(t);
  // Los avisos al móvil (Codex confirma en el ERP) se apuntan y no salen.
  const push = require('../services/notificacionesPush');
  const enviarDeVerdad = push.enviar;
  const avisos = [];
  push.enviar = async (ids, datos) => { avisos.push({ ids, datos }); return { dispositivos: 0, enviados: 0, fallidos: 0, bajas: 0 }; };
  t.after(() => { push.enviar = enviarDeVerdad; });

  const { Client } = require('@modelcontextprotocol/sdk/client/index.js');
  const { InMemoryTransport } = require('@modelcontextprotocol/sdk/inMemory.js');
  const mcpService = require('../modules/IA/mcp.service');
  const propuestas = require('../modules/IA/propuestas.service');
  const ficheros = require('../modules/IA/ficheros.service');
  propuestas._ajustar(null);

  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Oficina', apellidos: 'Con Asistente' });
  for (const k of ['/ia', '/seleccion']) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  const CODEX = 'https://chatgpt.com/oauth/codex/client.json';
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Codex', ARRAY['http://127.0.0.1/callback']) ON CONFLICT (id) DO NOTHING`, [CODEX]);

  /** El programa conectado: su `quien` y un cliente MCP hablando con el servidor del ERP. */
  async function programa(clienteId, clienteNombre) {
    const conexionId = clienteId === CLIENTE ? await conexionDe(consulta, u)
      : Number((await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`, [u.id, clienteId])).rows[0].id);
    const conexion = { id: conexionId, clienteId, clienteNombre };
    const quien = await mcpService.quienDe({ usuario: { id: u.id, nombre: u.nombre, apellidos: u.apellidos, email: u.email, rol: 'oficina', accesoTotal: false }, conexion },
      { base: 'http://localhost' });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await mcpService.crearServidor(quien, conexion).connect(b);
    const c = new Client({ name: 'prueba', version: '1.0.0' });
    await c.connect(a);
    t.after(() => c.close());
    const llama = async (name, args) => {
      const r = await c.callTool({ name, arguments: args });
      assert.ok(!r.isError, `${name}: ${r.content[0].text}`);
      return JSON.parse(r.content[0].text);
    };
    return { c, llama, quien };
  }

  // ── Claude Code ──
  const claude = await programa(CLIENTE, 'Claude Code');
  const lista = (await claude.c.listTools()).tools;
  for (const n of ['crear_candidato', 'subir_documentos_candidato', 'generar_ficha_alta', 'dar_de_alta_candidato', 'opciones_seleccion']) {
    assert.ok(lista.some(x => x.name === n), `se le ofrece ${n}`);
  }
  assert.ok(!lista.some(x => x.name === 'alta_a_mano_ett'), 'sin la llave /ett, lo de la ETT ni se ofrece');

  const prep = await claude.llama('crear_candidato', {
    sede: 'madrid', telefono: '600444991', nombre: 'Prueba', apellidos: 'Por El Chat', canal: 'referido', datos: { dni_nie: '12345678Z', email: 'chat@telecab.invalid' },
  });
  assert.ok(prep.propuesta_id, 'la IA recibe la propuesta');
  assert.match(prep.resumen, /^Crear a Prueba Por El Chat como candidato de Selección de Madrid/);
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM conductor WHERE dni_nie = '12345678Z'`)).rows[0].n, 0, 'todavía no se ha hecho nada');
  const hecho = await claude.llama('confirmar_cambio', { propuesta_id: prep.propuesta_id, resumen: prep.resumen });
  assert.equal(hecho.estado, 'hecha');
  const cid = (await consulta(`SELECT id FROM conductor WHERE dni_nie = '12345678Z'`)).rows[0].id;
  const k = (await consulta(`SELECT id FROM candidatura WHERE conductor_id = $1`, [cid])).rows[0];
  const firmas = (await consulta(`SELECT origen, motivo FROM auditoria WHERE tabla = 'candidatura' AND registro = $1 AND usuario_id = $2`, [String(k.id), u.id])).rows;
  assert.ok(firmas.some(f => f.origen === 'ia · crear_candidato'), 'el libro: la persona, por la IA');

  // El papel: enlace, «curl» (la subida de verdad) y el cambio que lo usa.
  const enlace = await claude.llama('pedir_enlace_subida', { nombre: 'dni.png', tipo_mime: 'image/png' });
  const subida = await ficheros.guardar(enlace.url.split('/ia/subida/')[1], PNG);
  assert.equal(subida.estado, 200, JSON.stringify(subida.json));
  const prep2 = await claude.llama('subir_documentos_candidato', { candidatura_id: String(k.id), documentos: [{ tipo: 'dni', fichero_id: subida.json.fichero_id }] });
  const hecho2 = await claude.llama('confirmar_cambio', { propuesta_id: prep2.propuesta_id, resumen: prep2.resumen });
  assert.equal(hecho2.estado, 'hecha');
  assert.equal((await consulta(`SELECT count(*)::int AS n FROM documento WHERE conductor_id = $1 AND tipo = 'dni' AND vigente`, [cid])).rows[0].n, 1);
  assert.equal((await consulta(`SELECT propuesta_id FROM ia_fichero WHERE id = $1`, [subida.json.fichero_id])).rows[0].propuesta_id, String(prep2.propuesta_id));

  // ── Codex: confirma la persona en el ERP ──
  const codex = await programa(CODEX, 'Codex');
  assert.ok(!(await codex.c.listTools()).tools.some(x => x.name === 'confirmar_cambio'), 'Codex no confirma en el chat');
  const prep3 = await codex.llama('cambiar_etapa_candidato', { candidatura_id: String(k.id), estado: 'coord_entrevista' });
  assert.match(prep3.resumen, /a «Coordinación de entrevista»\.$/);
  assert.ok(avisos.some(a => a.ids.includes(u.id) && /\/ia\/cambios\//.test(a.datos.url)), 'le llega el aviso para confirmarlo en el ERP');
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [k.id])).rows[0].estado, 'preseleccion');
  const enElErp = await propuestas.confirmar({ propuestaId: prep3.propuesta_id, canal: 'erp', usuarioId: u.id });
  assert.equal(enElErp.estado, 'hecha');
  assert.equal((await consulta(`SELECT estado FROM candidatura WHERE id = $1`, [k.id])).rows[0].estado, 'coord_entrevista');
  assert.deepEqual(red, [], 'nada salió a la red');
}));
