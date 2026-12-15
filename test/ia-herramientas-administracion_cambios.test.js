// ============================================================
// LA IA DEL ERP: LAS HERRAMIENTAS DE ADMINISTRACIÓN (MCP, etapa 2, db/328)
// ============================================================
// Recaudación (Madrid y Barcelona), caja, nómina, cierre y altas de la
// gestoría, usuarios y permisos, parámetros y organización. Cada herramienta
// que cambia algo se prueba como la llama el núcleo:
//   · `preparar` en SOLO LECTURA (la guarda de services/soloLectura caza
//     cualquier escritura escondida) y sin dejar nada en la base;
//   · `ejecutar` con el contexto de la persona, comprobando el efecto y, en las
//     tablas vigiladas, que el libro de auditoría lo firma con ella;
//   · los errores de negocio llegan legibles (paraLaIA) y los permisos se
//     respetan: `puedeUsar` (gestor de usuarios: el superadmin NO por serlo) y
//     las llaves de verdad que piden los servicios;
//   · nada sale fuera: el correo de la contraseña lo frena MODO_PRUEBAS.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

// En las pruebas ningún correo sale: ni al buzón falso del PC ni a un desvío.
delete process.env.CORREO_PRUEBAS;
delete process.env.CORREO_PRUEBAS_A;

const familia = require('../modules/IA/herramientas/administracion_cambios');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const parametros = require('../services/parametros');
const modoPruebas = require('../services/modoPruebas');
const recaudacion = require('../modules/Administracion/recaudacion.service');
const altas = require('../modules/Gestoria/altas.service');

const h = nombre => {
  const x = familia.find(y => y.nombre === nombre);
  if (!x) throw new Error(`No existe la herramienta ${nombre}`);
  return x;
};

/** Un `quien` como el del núcleo: la misma regla que sesion.controlAcceso. */
function quienCon(u, claves = [], { accesoTotal = false, rol = 'oficina' } = {}) {
  const mias = new Set(claves);
  return Object.freeze({
    usuarioId: u.id, nombre: u.nombre, rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const clave = permisos.claveDeRuta(path, metodo);
      return !clave || mias.has(clave);
    },
  });
}

/** Una persona de la oficina con sus llaves de verdad (en la base) y su `quien`. */
async function persona(consulta, fabrica, { nombre, rol = 'oficina', claves = [], funciones = [] } = {}) {
  const u = await fabrica.usuario({ rol, nombre });
  for (const k of claves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, k]);
  for (const [f, suplente] of funciones) {
    await consulta('INSERT INTO usuario_funcion (usuario_id, funcion, suplente, creado_por) VALUES ($1, $2, $3, $1)', [u.id, f, !!suplente]);
  }
  permisos.invalidar(u.id);
  const total = ['superadmin', 'desarrollador'].includes(rol);
  return { u, quien: quienCon(u, claves, { accesoTotal: total, rol }) };
}

/** Como lo llama el núcleo: preparar en solo lectura. */
const preparar = (nombre, args, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h(nombre).preparar(args, quien));
/** Leer, también en solo lectura. */
const leer = (nombre, args, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h(nombre).ejecutar(args, quien));
/** Y lo confirmado: con los datos como vuelven de la base (JSON), sin solo lectura. */
const ejecutar = (nombre, datos, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba' }, () => h(nombre).ejecutar(JSON.parse(JSON.stringify(datos)), quien));

/** Un fallo legible para la IA, con este texto. */
const legible = re => e => { assert.equal(e.paraLaIA, true, `debería ser legible: ${e.message}`); assert.match(e.message, re); return true; };
const cuantos = async (consulta, tabla, donde = 'TRUE', p = []) => Number((await consulta(`SELECT count(*)::int AS n FROM ${tabla} WHERE ${donde}`, p)).rows[0].n);
const libroDe = async (consulta, tabla, registro) => (await consulta(
  'SELECT accion, usuario_id, origen FROM auditoria WHERE tabla = $1 AND registro = $2 ORDER BY id', [tabla, String(registro)])).rows;
const PROVISIONAL = /[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}-[A-HJ-NP-Z2-9]{3}/;

// ── El catálogo ─────────────────────────────────────────────────────────────

test('la familia: las que cambian algo preparan y dicen que hay que confirmar; las de leer no', () => {
  const escriben = familia.filter(x => x.escribe);
  assert.ok(escriben.length >= 20, 'una buena parte del día a día de administración');
  for (const x of escriben) {
    assert.equal(typeof x.preparar, 'function', x.nombre);
    assert.match(x.descripcion, /no se hace hasta que la persona lo confirma/, x.nombre);
    assert.equal(x.ruta[0], 'POST', `${x.nombre}: la ruta de escribir de su pantalla`);
  }
  for (const x of familia.filter(y => !y.escribe)) assert.equal(x.preparar, undefined, x.nombre);
  // Cargan en el catálogo de verdad (nombres únicos, esquemas que el validador entiende).
  const todas = require('../modules/IA/herramientas').todas();
  assert.ok(familia.every(x => todas.some(y => y.nombre === x.nombre)));
  require('../modules/IA/mcp.service').catalogo();
});

test('Usuarios, Organización y Parámetros: el desarrollador o la llave de verdad; el superadmin NO por serlo', () => {
  const u = { id: 1, nombre: 'X' };
  const dev = quienCon(u, [], { accesoTotal: true, rol: 'desarrollador' });
  const sup = quienCon(u, [], { accesoTotal: true, rol: 'superadmin' });
  const gestor = quienCon(u, ['/usuarios']);
  const otro = quienCon(u, ['/recaudacion']);
  for (const n of ['crear_usuario', 'cambiar_permisos_usuario', 'cambiar_rol_usuario', 'cambiar_estado_usuario', 'restablecer_contrasena',
    'cerrar_sesiones_usuario', 'ver_usuarios', 'catalogo_llaves', 'ver_organizacion', 'cambiar_puesto', 'dar_funcion', 'quitar_funcion']) {
    assert.deepEqual([dev, sup, gestor, otro].map(q => h(n).puedeUsar(q)), [true, false, true, false], n);
  }
  const param = quienCon(u, ['/parametros']);
  for (const n of ['ver_parametros', 'cambiar_parametro']) {
    assert.deepEqual([dev, sup, param, gestor].map(q => h(n).puedeUsar(q)), [true, false, true, false], n);
  }
  // El cierre: quien marca o quien aprueba; la caja: quien cuenta.
  assert.deepEqual([quienCon(u, ['/gestoria']), quienCon(u, ['/gestoria', '/gestoria/nomina']), quienCon(u, ['/gestoria/gestionar'])]
    .map(q => h('marcar_etapa_cierre_nomina').puedeUsar(q)), [false, true, true]);
  assert.deepEqual([quienCon(u, ['/caja']), quienCon(u, ['/caja', '/caja/contar'])].map(q => h('contar_caja').puedeUsar(q)), [false, true]);
});

// ── Recaudación de Madrid ───────────────────────────────────────────────────

test('Madrid: un cobro en mano se prepara sin escribir, dice el importe y lo que le queda, y se apunta con su receptor', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, { nombre: 'Daiane', claves: ['/recaudacion'], funciones: [['caja_receptor']] });
  const otro = await persona(consulta, fabrica, { nombre: 'Otro', claves: ['/recaudacion'] });
  const c = await fabrica.conductor({ nombre: 'PACO', apellidos: 'EFECTIVO' });
  // Debe 200 € de una quincena de BOLT.
  await consulta(`INSERT INTO recaudacion_cierre (conductor_id, anio, mes, quincena, importe, origen) VALUES ($1, 2026, 11, 1, 200, 'bolt')`, [c.id]);

  const vista = await leer('ver_recaudacion', { buscar: 'paco efec' }, daiane.quien);
  assert.deepEqual(vista.encontrados.filas.map(x => x.conductor_id), [c.id]);
  assert.ok(vista.reciben_efectivo.some(r => r.usuario_id === daiane.u.id));

  const args = { conductor_id: c.id, forma: 'en_mano', billetes: [{ valor: 50, cantidad: 3 }] };
  const p = await preparar('apuntar_cobro', args, daiane.quien);
  assert.match(p.resumen, /cobro en mano de 150,00 € \(3 × 50 €\) de PACO EFECTIVO \(ficha \d+\)/);
  assert.match(p.resumen, /recibido por Daiane/, 'quien apunta y recibe: viene marcada ella, como en la pantalla');
  assert.match(p.resumen, /le quedarán 50,00 € por entregar/);
  assert.ok(p.resumen.length <= 300);
  assert.equal(await cuantos(consulta, 'recaudacion_movimiento'), 0, 'preparar no escribe');

  // Quien no recibe efectivo tiene que decir quién lo recibió.
  await assert.rejects(preparar('apuntar_cobro', args, otro.quien), legible(/recibido_por.*Daiane/));
  await assert.rejects(preparar('apuntar_cobro', { ...args, recibido_por: otro.u.id }, otro.quien), legible(/Recibe efectivo/));
  // El recuento manda: si el importe no cuadra, no.
  await assert.rejects(preparar('apuntar_cobro', { ...args, importe: 140 }, daiane.quien), legible(/recuento suma 150\.00/));
  await assert.rejects(preparar('apuntar_cobro', { ...args, fecha: '2099-01-01' }, daiane.quien), legible(/fecha futura/));
  await assert.rejects(preparar('apuntar_cobro', { conductor_id: 999999, forma: 'en_mano', importe: 10 }, daiane.quien), legible(/ficha 999999/));

  const r = await ejecutar('apuntar_cobro', p.datos, otro.quien);
  assert.equal(r.comprobante, `/recaudacion/api/movimiento/${r.movimiento_id}/comprobante`);
  const m = (await consulta('SELECT tipo, importe::float AS importe, usuario_id, recibido_por, desglose FROM recaudacion_movimiento WHERE id = $1', [r.movimiento_id])).rows[0];
  assert.deepEqual([m.tipo, m.importe, Number(m.usuario_id), Number(m.recibido_por), m.desglose], ['presencial', 150, otro.u.id, daiane.u.id, { 5000: 3 }],
    'lo apunta quien confirma, y lo recibió quien se dijo');
  const f = await recaudacion.ficha(String(c.id));
  assert.equal(f.total.pendiente, 50);
}));

test('Madrid: transferencia con su ID (que no se repite), cambio, salida de caja y anular', () => conBase(async ({ consulta, fabrica }) => {
  const caja = await persona(consulta, fabrica, { nombre: 'Cajera', claves: ['/recaudacion'], funciones: [['caja_receptor']] });
  const c = await fabrica.conductor({ nombre: 'LUIS', apellidos: 'TRANSFER' });

  const t = await preparar('apuntar_cobro', { conductor_id: c.id, forma: 'transferencia', importe: 80.5, id_transferencia: 'ES12 3456' }, caja.quien);
  assert.match(t.resumen, /una transferencia de 80,50 € \(ID ES12 3456\) de LUIS TRANSFER/);
  await assert.rejects(preparar('apuntar_cobro', { conductor_id: c.id, forma: 'transferencia', importe: 80 }, caja.quien), legible(/ID de la transferencia/));
  await assert.rejects(preparar('apuntar_cobro', { conductor_id: c.id, forma: 'transferencia', importe: 80.555, id_transferencia: 'X' }, caja.quien), legible(/dos decimales/));
  await ejecutar('apuntar_cobro', t.datos, caja.quien);
  await assert.rejects(preparar('apuntar_cobro', { conductor_id: c.id, forma: 'transferencia', importe: 10, id_transferencia: 'es123456' }, caja.quien),
    legible(/ya está apuntada: 80,50 €/), 'el mismo ID, sin espacios ni mayúsculas');

  const cambio = await preparar('apuntar_cobro', { conductor_id: c.id, forma: 'cambio', billetes: [{ valor: 10, cantidad: 2 }] }, caja.quien);
  assert.match(cambio.resumen, /20,00 € de cambio entregado \(2 × 10 €\) a LUIS/);
  assert.match(cambio.resumen, /le quedarán -60,50 € por entregar/, 'el cambio le SUBE lo que debe');

  // Una salida de caja: dice cómo queda la caja (aquí entró 0 en mano: queda en negativo y avisa).
  const s = await preparar('apuntar_salida_caja', { destino: 'banco', importe: 25, observacion: 'Ingreso en el banco' }, caja.quien);
  assert.match(s.resumen, /Sacar 25,00 € de la caja de Madrid \(banco\).*pasa de 0,00 € a -25,00 €/);
  assert.ok(s.detalle.aviso);
  await assert.rejects(h('apuntar_salida_caja').preparar({ destino: 'banco', importe: 25, observacion: '   ' }, caja.quien), legible(/a qué va ese dinero/));
  const rs = await ejecutar('apuntar_salida_caja', s.datos, caja.quien);
  const vistaSalidas = await leer('ver_recaudacion', { salidas: true }, caja.quien);
  assert.deepEqual(vistaSalidas.salidas.filas.map(x => [x.movimiento_id, x.tipo]), [[rs.movimiento_id, 'salida_banco']]);
  assert.equal(vistaSalidas.caja.efectivo, -25);

  // Anular: con motivo, dice qué era; dos veces, no.
  const a = await preparar('anular_movimiento_recaudacion', { movimiento_id: rs.movimiento_id, motivo: 'Era de otra caja' }, caja.quien);
  assert.match(a.resumen, /movimiento \d+ \(salida al banco de 25,00 €.*por «Era de otra caja»: la caja vuelve a contar ese dinero/);
  await ejecutar('anular_movimiento_recaudacion', a.datos, caja.quien);
  const anulado = (await consulta('SELECT anulado_por, anulado_motivo FROM recaudacion_movimiento WHERE id = $1', [rs.movimiento_id])).rows[0];
  assert.deepEqual([Number(anulado.anulado_por), anulado.anulado_motivo], [caja.u.id, 'Era de otra caja']);
  await assert.rejects(preparar('anular_movimiento_recaudacion', a.datos.id ? { movimiento_id: rs.movimiento_id, motivo: 'otra vez' } : {}, caja.quien),
    legible(/no existe o ya estaba anulado/));
  // Lo de una remesa se anula en Remesas.
  const rem = (await consulta(`INSERT INTO recaudacion_movimiento (conductor_id, fecha, tipo, importe) VALUES ($1, '2026-12-01', 'remesa', 5) RETURNING id`, [c.id])).rows[0];
  await assert.rejects(preparar('anular_movimiento_recaudacion', { movimiento_id: Number(rem.id), motivo: 'no' }, caja.quien), legible(/Remesas/));
  // La ficha que lee la IA: sin teléfono ni quién lo apuntó.
  const v = await leer('ver_recaudacion', { conductor_id: c.id }, caja.quien);
  assert.equal(v.persona.nombre, 'LUIS TRANSFER');
  assert.ok(v.movimientos.filas.some(x => x.id_transferencia === 'ES12 3456'));
  assert.doesNotMatch(JSON.stringify(v), /telefono|"quien"|desglose/);
}));

// ── Recaudación de Barcelona ────────────────────────────────────────────────

test('Barcelona: la cuenta se nombra por su principio (nunca el uuid entero); el descuento de nómina pide su llave', () => conBase(async ({ consulta, fabrica }) => {
  const UUID = '1a2b3c4d-aaaa-4bbb-8ccc-000000000001';
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, bolt_company_id) VALUES ('bolt', $1, 'Marta Barna', 329430)`, [UUID]);
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, bolt_company_id) VALUES ('bolt', $1, 'Pepe Madrid', 63530)`, ['9f9f9f9f-aaaa-4bbb-8ccc-000000000002']);
  const bcn = await persona(consulta, fabrica, { nombre: 'Bcn', claves: ['/barcelona/recaudacion'] });
  const rrhh = await persona(consulta, fabrica, { nombre: 'RRHH Bcn', claves: ['/barcelona/recaudacion', '/barcelona/recaudacion/nomina'] });

  const v = await leer('ver_recaudacion_barcelona', { buscar: 'marta' }, bcn.quien);
  assert.deepEqual(v.encontrados.filas.map(x => x.cuenta), ['1a2b3c4d']);
  assert.doesNotMatch(JSON.stringify(v), /aaaa-4bbb/, 'el uuid de BOLT no sale');
  assert.equal(v.reciben_efectivo, undefined, 'Barcelona no lleva receptor');

  const p = await preparar('apuntar_cobro_barcelona', { cuenta: '1a2b3c4d', forma: 'en_mano', importe: 30 }, bcn.quien);
  assert.match(p.resumen, /recaudación de Barcelona un cobro en mano de 30,00 € de Marta Barna \(cuenta 1a2b3c4d\)/);
  await assert.rejects(preparar('apuntar_cobro_barcelona', { cuenta: '9f9f9f9f', forma: 'en_mano', importe: 30 }, bcn.quien), legible(/empiece por/),
    'una cuenta de la empresa de Madrid no es de Barcelona');
  await assert.rejects(preparar('apuntar_cobro_barcelona', { cuenta: '1a2b3c4d', forma: 'nomina', importe: 30 }, bcn.quien), legible(/descuentos de nómina los apunta RRHH/));
  const n = await preparar('apuntar_cobro_barcelona', { cuenta: '1a2b3c4d', forma: 'nomina', importe: 30 }, rrhh.quien);
  assert.match(n.resumen, /un descuento de nómina de 30,00 € a Marta Barna/);
  const r = await ejecutar('apuntar_cobro_barcelona', p.datos, bcn.quien);
  const m = (await consulta('SELECT bolt_uuid, tipo, usuario_id FROM sede_recaudacion_movimiento WHERE id = $1', [r.movimiento_id])).rows[0];
  assert.deepEqual([m.bolt_uuid, m.tipo, Number(m.usuario_id)], [UUID, 'presencial', bcn.u.id]);
  assert.equal(r.comprobante, undefined, 'el comprobante es solo de Madrid');
  assert.equal(await cuantos(consulta, 'recaudacion_movimiento'), 0, 'nada en la caja de Madrid');
  // Su madrileña no ve la de Barcelona: las herramientas llevan la ruta de su pantalla.
  assert.equal(bcn.quien.puede(...[...h('apuntar_cobro').ruta].reverse()), false);
}));

// ── La caja ─────────────────────────────────────────────────────────────────

test('la caja: contar (sin escribir al preparar), firmar otra persona, testigo y anular', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, { nombre: 'Daiane', claves: ['/recaudacion', '/caja', '/caja/contar'], funciones: [['caja_receptor'], ['caja_arqueo']] });
  const ignacio = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/recaudacion', '/caja', '/caja/contar', '/caja/firmar'], funciones: [['caja_receptor'], ['caja_firma']] });
  const fernando = await persona(consulta, fabrica, { nombre: 'Fernando', claves: ['/caja'], funciones: [['caja_testigo']] });
  const sup = await persona(consulta, fabrica, { nombre: 'Jefe', rol: 'superadmin' });
  const c = await fabrica.conductor({ nombre: 'PACO', apellidos: 'CAJA' });
  // Ignacio recibe 150 € esta semana: el conteo necesitará testigo.
  await recaudacion.anotar({ conductorId: String(c.id), tipo: 'presencial', desglose: { 5000: 3 }, importe: '150', recibidoPor: String(ignacio.u.id) },
    { rol: 'oficina' }, daiane.u.id);

  const e = await leer('estado_caja', {}, daiane.quien);
  assert.equal(e.ahora.atesorado, 150);
  assert.deepEqual(e.puedes, { contar: true, firmar: false, ser_testigo: false });

  const p = await preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 2 }] }, daiane.quien);
  assert.match(p.resumen, /conteo del lunes de la caja de hoy .*contado 100,00 € \(2 × 50 €\); el ERP dice 150,00 €: faltan 50,00 € \(crea la tarea de investigación y avisa a quien firma\)\. Hará falta testigo/);
  assert.equal(await cuantos(consulta, 'caja_arqueo'), 0, 'preparar no escribe');
  await assert.rejects(preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 2 }] }, fernando.quien), legible(/Caja · contar/));
  // El superadmin ve la herramienta (acceso total) pero no cuenta sin la llave de verdad, como en la pantalla.
  assert.equal(h('contar_caja').puedeUsar(sup.quien), true);
  await assert.rejects(preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 2 }] }, sup.quien), legible(/Caja · contar/));
  await assert.rejects(preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 1 }, { valor: 50, cantidad: 1 }] }, daiane.quien), legible(/dos veces/));

  const r = await ejecutar('contar_caja', p.datos, daiane.quien);
  assert.deepEqual([r.diferencia, r.requiere_testigo], [-50, true]);
  assert.deepEqual((await libroDe(consulta, 'caja_arqueo', r.conteo_id)).map(x => [x.accion, Number(x.usuario_id)]), [['alta', daiane.u.id]],
    'el libro lo firma con quien confirmó');
  await assert.rejects(preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 3 }] }, daiane.quien), legible(/Hoy ya hay un conteo del lunes/));

  // Lo anula quien cuenta; luego se cuenta bien.
  await assert.rejects(preparar('anular_conteo_caja', { conteo_id: r.conteo_id, motivo: 'mal contado' }, fernando.quien), legible(/cuenta o firma/));
  const an = await preparar('anular_conteo_caja', { conteo_id: r.conteo_id, motivo: 'Faltaba un sobre' }, daiane.quien);
  assert.match(an.resumen, /Anular el conteo del lunes de la caja .*contado 100,00 €/);
  await ejecutar('anular_conteo_caja', an.datos, daiane.quien);
  const bien = await ejecutar('contar_caja', (await preparar('contar_caja', { billetes: [{ valor: 50, cantidad: 3 }] }, daiane.quien)).datos, daiane.quien);
  assert.equal(bien.diferencia, 0);

  // Firmar: no quien contó; Ignacio sí, y queda a falta del testigo.
  await assert.rejects(preparar('firmar_conteo_caja', { conteo_id: bien.conteo_id, accion: 'firmar' }, daiane.quien), legible(/Caja · firmar/));
  const f = await preparar('firmar_conteo_caja', { conteo_id: bien.conteo_id, accion: 'firmar' }, ignacio.quien);
  assert.match(f.resumen, /Firmar el conteo del lunes .*queda a falta del testigo/);
  assert.equal((await ejecutar('firmar_conteo_caja', f.datos, ignacio.quien)).estado, 'contado');
  await assert.rejects(preparar('firmar_conteo_caja', { conteo_id: bien.conteo_id, accion: 'testigo' }, daiane.quien), legible(/Testigo/));
  const t = await preparar('firmar_conteo_caja', { conteo_id: bien.conteo_id, accion: 'testigo' }, fernando.quien);
  assert.match(t.resumen, /Firmar como testigo .*queda firmado/);
  assert.equal((await ejecutar('firmar_conteo_caja', t.datos, fernando.quien)).estado, 'firmado');
  const fila = (await consulta('SELECT estado, firmado_por, testigo_por FROM caja_arqueo WHERE id = $1', [bien.conteo_id])).rows[0];
  assert.deepEqual([fila.estado, Number(fila.firmado_por), Number(fila.testigo_por)], ['firmado', ignacio.u.id, fernando.u.id]);
}));

// ── La nómina ───────────────────────────────────────────────────────────────

async function conViajes(consulta, cid, uuid, ratos) {
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ($1, $2)`, [`veh-${uuid}`, `${uuid.slice(-4)}IAN`]);
  await consulta(`INSERT INTO fv_conductor (uuid, nombre) VALUES ($1, $1)`, [uuid]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, enlazado_at) VALUES ($1, 'bolt', $2, now())`, [cid, uuid]);
  for (const [d, hh] of ratos) {
    await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta) VALUES ($1, $2, 'viaje', $3, $4)`, [`veh-${uuid}`, uuid, d, hh]);
  }
}

test('cerrar la nómina: dice conductores y total exactos, no congela si los números cambiaron ni dos veces', () => conBase(async ({ consulta, fabrica }) => {
  const rrhh = await persona(consulta, fabrica, { nombre: 'Diana', claves: ['/nominas'] });
  const a = await fabrica.conductor({ nombre: 'ANA', alta: '2026-01-01' });
  const b = await fabrica.conductor({ nombre: 'BEA', alta: '2026-01-01' });
  await conViajes(consulta, a.id, 'nom-ia-a', [['2026-11-27T10:00:00Z', '2026-11-27T13:00:00Z']]);

  const p = await preparar('cerrar_nomina_mes', { mes: '2026-12' }, rrhh.quien);
  assert.match(p.resumen, /^Congelar la nómina de diciembre de 2026 \(del 26\/11\/2026 al 25\/12\/2026\): \d+ conductores y [\d.,]+ € en total\./);
  assert.equal(p.datos.conductores, p.detalle.conductores);
  assert.equal(await cuantos(consulta, 'nomina_mes'), 0, 'preparar no congela');

  // Entra algo de BOLT entre preparar y confirmar: lo aprobado ya no es lo que se guardaría.
  await conViajes(consulta, b.id, 'nom-ia-b', [['2026-12-02T10:00:00Z', '2026-12-02T12:00:00Z']]);
  await assert.rejects(ejecutar('cerrar_nomina_mes', p.datos, rrhh.quien), legible(/cambiaron desde que se preparó/));
  assert.equal(await cuantos(consulta, 'nomina_mes'), 0);

  const p2 = await preparar('cerrar_nomina_mes', { mes: '2026-12' }, rrhh.quien);
  const r = await ejecutar('cerrar_nomina_mes', p2.datos, rrhh.quien);
  assert.equal(r.conductores, p2.datos.conductores);
  const cab = (await consulta('SELECT usuario_id FROM nomina_mes WHERE mes = 12 AND ano = 2026')).rows[0];
  assert.equal(Number(cab.usuario_id), rrhh.u.id);
  await assert.rejects(preparar('cerrar_nomina_mes', { mes: '2026-12' }, rrhh.quien), legible(/ya está congelada/));
  await assert.rejects(ejecutar('cerrar_nomina_mes', p2.datos, rrhh.quien), legible(/ya está congelada/), 'ni confirmando dos veces');

  // Descongelarla (borrarla) es solo del desarrollador.
  const dev = await persona(consulta, fabrica, { nombre: 'Camilo', rol: 'desarrollador' });
  assert.deepEqual([rrhh.quien, dev.quien].map(q => h('reabrir_nomina_mes').puedeUsar(q)), [false, true]);
  const d = await preparar('reabrir_nomina_mes', { mes: '2026-12' }, dev.quien);
  assert.match(d.resumen, new RegExp(`^BORRAR la nómina congelada de diciembre de 2026 \\(${p2.datos.conductores} conductores`));
  assert.equal(await cuantos(consulta, 'nomina_mes'), 1, 'preparar no borra');
  await assert.rejects(ejecutar('reabrir_nomina_mes', d.datos, rrhh.quien), legible(/solo del desarrollador/));
  await ejecutar('reabrir_nomina_mes', d.datos, dev.quien);
  assert.equal(await cuantos(consulta, 'nomina_mes'), 0);
  await assert.rejects(preparar('reabrir_nomina_mes', { mes: '2026-12' }, dev.quien), legible(/no está congelada/));
}));

// ── El cierre ante la gestoría ──────────────────────────────────────────────

test('el cierre del mes: marcar con sus requisitos, aprobar solo con su llave y en orden, deshacer', () => conBase(async ({ consulta, fabrica }) => {
  const diana = await persona(consulta, fabrica, { nombre: 'Diana', claves: ['/gestoria', '/gestoria/gestionar'] });
  const ignacio = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/gestoria', '/gestoria/nomina'] });

  const v = await leer('ver_cierre_nomina', { mes: '2026-12' }, diana.quien);
  assert.deepEqual(v.etapas.map(x => x.etapa), ['proforma', 'variables', 'borrador', 'aprobada']);
  assert.equal(v.variable_congelada_en_nominas, false);

  await assert.rejects(preparar('marcar_etapa_cierre_nomina', { mes: '2026-12', etapa: 'variables' }, diana.quien), legible(/no está congelada.*di por qué en la nota/));
  const p = await preparar('marcar_etapa_cierre_nomina', { mes: '2026-12', etapa: 'variables', nota: 'Se mandan igual: lo pidió la gestoría' }, diana.quien);
  assert.match(p.resumen, /Marcar «Variables y descuentos enviados» en el cierre de la nómina de diciembre de 2026 \(del 26\/11\/2026 al 25\/12\/2026\)/);
  assert.equal(await cuantos(consulta, 'nomina_cierre_etapa'), 0, 'preparar no escribe');
  const r = await ejecutar('marcar_etapa_cierre_nomina', p.datos, diana.quien);
  assert.equal(r.cerrado, false);
  const fila = (await consulta(`SELECT id FROM nomina_cierre_etapa WHERE periodo = '2026-12' AND etapa = 'variables'`)).rows[0];
  assert.ok((await libroDe(consulta, 'nomina_cierre_etapa', fila.id)).some(x => Number(x.usuario_id) === diana.u.id));

  await assert.rejects(preparar('marcar_etapa_cierre_nomina', { mes: '2026-12', etapa: 'aprobada' }, diana.quien), legible(/aprobar la nómina del mes/));
  await assert.rejects(preparar('marcar_etapa_cierre_nomina', { mes: '2026-12', etapa: 'aprobada' }, ignacio.quien), legible(/Antes de aprobarla falta/));
  await assert.rejects(preparar('marcar_etapa_cierre_nomina', { mes: '2026-12', etapa: 'variables', nota: 'x' }, diana.quien), legible(/ya está marcada/));

  await assert.rejects(preparar('deshacer_etapa_cierre_nomina', { mes: '2026-12', etapa: 'borrador', motivo: 'por error' }, diana.quien), legible(/no está marcada/));
  const d = await preparar('deshacer_etapa_cierre_nomina', { mes: '2026-12', etapa: 'variables', motivo: 'Falta un descuento' }, diana.quien);
  assert.match(d.resumen, /Deshacer «Variables y descuentos enviados».*por «Falta un descuento»/);
  await ejecutar('deshacer_etapa_cierre_nomina', d.datos, diana.quien);
  assert.equal((await leer('ver_cierre_nomina', { mes: '2026-12' }, diana.quien)).etapas.find(x => x.etapa === 'variables').hecha, false);
}));

test('las altas ante la gestoría: pedida, la confirmación pide el justificante, anular con nota', () => conBase(async ({ consulta, fabrica }) => {
  const diana = await persona(consulta, fabrica, { nombre: 'Diana', claves: ['/gestoria', '/gestoria/gestionar'] });
  const mira = await persona(consulta, fabrica, { nombre: 'Mira', claves: ['/gestoria'] });
  const c = await fabrica.conductor({ nombre: 'NUEVO', apellidos: 'ALTA', alta: '2026-12-20' });
  await altas.lista({ usuarioId: diana.u.id, rol: 'oficina' });   // la pestaña crea las altas nuevas

  const v = await leer('ver_altas_gestoria', { conductor_id: c.id }, mira.quien);
  assert.equal(v.altas.filas.length, 1);
  const alta = v.altas.filas[0];
  assert.deepEqual([alta.estado, alta.fecha_alta], ['pendiente', '2026-12-20']);
  assert.doesNotMatch(JSON.stringify(v), /dni/i);

  await assert.rejects(preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'pedida' }, mira.quien), legible(/permiso/));
  const p = await preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'pedida' }, diana.quien);
  assert.match(p.resumen, /Marcar el alta de ALTA, NUEVO \(ficha \d+, alta del 20\/12\/2026\) como pedida a la gestoría/);
  await ejecutar('marcar_alta_gestoria', p.datos, diana.quien);
  assert.equal((await consulta('SELECT estado FROM alta_gestoria WHERE id = $1', [alta.alta_id])).rows[0].estado, 'solicitada');
  assert.ok((await libroDe(consulta, 'alta_gestoria', alta.alta_id)).some(x => Number(x.usuario_id) === diana.u.id));

  await assert.rejects(preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'pedida' }, diana.quien), legible(/sin pedir/));
  await assert.rejects(preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'confirmada' }, diana.quien), legible(/justificante/));
  await assert.rejects(preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'anulada' }, diana.quien), legible(/por qué se anula/));
  const an = await preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'anulada', nota: 'No se presentó' }, diana.quien);
  await ejecutar('marcar_alta_gestoria', an.datos, diana.quien);
  assert.equal((await consulta('SELECT estado FROM alta_gestoria WHERE id = $1', [alta.alta_id])).rows[0].estado, 'anulada');
}));

// ── Usuarios y permisos ─────────────────────────────────────────────────────

test('crear una cuenta: sin contraseñas hacia la IA, el correo frenado en pruebas, las reglas del gestor', () => conBase(async ({ consulta, fabrica }) => {
  const gestor = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/usuarios'] });
  const dev = await persona(consulta, fabrica, { nombre: 'Camilo', rol: 'desarrollador' });
  const sup = await persona(consulta, fabrica, { nombre: 'Jefe', rol: 'superadmin' });
  const args = { email: 'Nueva.Persona@telecab.invalid', nombre: 'Nueva', apellidos: 'Persona', telefono: '600000000', rol: 'oficina' };

  const p = await preparar('crear_usuario', args, gestor.quien);
  assert.match(p.resumen, /Crear la cuenta de Nueva Persona con el rol «.+» y las llaves típicas de su rol, y mandarle por correo su contraseña provisional\./);
  assert.equal(p.detalle.email, 'nueva.persona@telecab.invalid');
  assert.equal(await cuantos(consulta, 'usuario', 'lower(email) = $1', ['nueva.persona@telecab.invalid']), 0, 'preparar no crea');
  await assert.rejects(preparar('crear_usuario', { ...args, rol: 'desarrollador' }, gestor.quien), legible(/solo lo da el desarrollador/));
  await assert.rejects(preparar('crear_usuario', { ...args, email: 'no-es-un-correo' }, gestor.quien), legible(/Email no válido/));
  await assert.rejects(preparar('crear_usuario', args, sup.quien), legible(/desarrollador o de quien tiene la llave/), 'el superadmin no gestiona usuarios por serlo');
  assert.ok(await preparar('crear_usuario', { ...args, rol: 'desarrollador' }, dev.quien), 'el desarrollador sí lo da');

  const antes = modoPruebas.estado().bloqueos;
  const r = await ejecutar('crear_usuario', p.datos, gestor.quien);
  assert.equal(r.correo_enviado, false, 'en pruebas el correo no sale');
  assert.match(r.hecho, /el correo NO salió/);
  assert.doesNotMatch(JSON.stringify([p, r]), PROVISIONAL, 'la contraseña no pasa por la IA');
  const ult = modoPruebas.estado().ultimos[0];
  assert.ok(modoPruebas.estado().bloqueos > antes && ult.tipo === 'Correo' && /Acceso a la plataforma Telecab/.test(ult.detalle));
  const u = (await consulta(`SELECT id, estado, debe_cambiar, creado_por FROM usuario WHERE lower(email) = 'nueva.persona@telecab.invalid'`)).rows[0];
  assert.deepEqual([u.estado, u.debe_cambiar, Number(u.creado_por)], ['provisional', true, gestor.u.id]);
  assert.ok((await consulta('SELECT 1 FROM usuario_permiso WHERE usuario_id = $1', [u.id])).rows.length > 0, 'con las llaves de su rol');
  const libro = await libroDe(consulta, 'usuario', u.id);
  assert.deepEqual([libro[0].accion, Number(libro[0].usuario_id), libro[0].origen], ['alta', gestor.u.id, 'ia · crear_usuario']);
  await assert.rejects(preparar('crear_usuario', args, gestor.quien), legible(/Ya existe/));
}));

test('llaves, rol, bloqueo, contraseña y sesiones: nunca la cuenta del desarrollador, ni quitarse la propia llave', () => conBase(async ({ consulta, fabrica }) => {
  const gestor = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/usuarios'] });
  const dev = await persona(consulta, fabrica, { nombre: 'Camilo', rol: 'desarrollador' });
  const sup = await persona(consulta, fabrica, { nombre: 'Jefe', rol: 'superadmin' });
  const ana = await persona(consulta, fabrica, { nombre: 'Ana', claves: ['/multas'] });
  const otra = await persona(consulta, fabrica, { nombre: 'Otra', claves: ['/fichaje/revisar'] });

  // Las llaves.
  const p = await preparar('cambiar_permisos_usuario', { usuario_id: ana.u.id, dar: ['/caja', '/caja/contar'], quitar: ['/multas'] }, gestor.quien);
  assert.match(p.resumen, /^Darle 2 llaves \(Caja \(ver los conteos\), Caja · contar \(el lunes\)\) y quitarle 1 llave \(Multas \(ver el listado\)\) a Ana De Prueba/);
  const r = await ejecutar('cambiar_permisos_usuario', p.datos, gestor.quien);
  assert.equal(r.llaves, 2);
  assert.deepEqual([...await permisos.clavesDe(ana.u.id)].sort(), ['/caja', '/caja/contar']);
  await assert.rejects(preparar('cambiar_permisos_usuario', { usuario_id: ana.u.id, dar: ['/no-existe'] }, gestor.quien), legible(/No existe esa llave/));
  await assert.rejects(preparar('cambiar_permisos_usuario', { usuario_id: ana.u.id, dar: ['/fichaje/revisar'] }, gestor.quien),
    legible(/solo la puede tener una persona, y ya la tiene Otra/));
  await assert.rejects(preparar('cambiar_permisos_usuario', { usuario_id: gestor.u.id, quitar: ['/usuarios'] }, gestor.quien), legible(/quitarte a ti mismo/));
  await assert.rejects(preparar('cambiar_permisos_usuario', { usuario_id: sup.u.id, dar: ['/caja'] }, gestor.quien), legible(/acceso total/));
  await assert.rejects(preparar('cambiar_permisos_usuario', { usuario_id: ana.u.id, dar: ['/caja'] }, gestor.quien), legible(/no cambia nada/));
  void otra;

  // La cuenta del desarrollador solo la toca él.
  for (const [n, a] of [['cambiar_rol_usuario', { rol: 'oficina' }], ['cambiar_estado_usuario', { estado: 'bloqueado' }],
    ['restablecer_contrasena', {}], ['cerrar_sesiones_usuario', {}]]) {
    await assert.rejects(preparar(n, { usuario_id: dev.u.id, ...a }, gestor.quien), legible(/cuenta del desarrollador/), n);
  }
  await assert.rejects(preparar('cambiar_rol_usuario', { usuario_id: ana.u.id, rol: 'desarrollador' }, gestor.quien), legible(/solo lo da el desarrollador/));
  await assert.rejects(preparar('cambiar_rol_usuario', { usuario_id: dev.u.id, rol: 'oficina' }, dev.quien), legible(/quitarte a ti mismo el rol/));

  // El rol.
  const rol = await preparar('cambiar_rol_usuario', { usuario_id: ana.u.id, rol: 'trafico' }, gestor.quien);
  assert.match(rol.resumen, /Cambiar el rol de Ana De Prueba \(usuario \d+\) de «oficina» a «/);
  await ejecutar('cambiar_rol_usuario', rol.datos, gestor.quien);
  assert.equal((await consulta('SELECT r.codigo FROM usuario u JOIN rol r ON r.id = u.rol_id WHERE u.id = $1', [ana.u.id])).rows[0].codigo, 'trafico');
  const libroRol = (await libroDe(consulta, 'usuario', ana.u.id)).filter(x => x.accion !== 'alta');
  assert.deepEqual(libroRol.map(x => [Number(x.usuario_id), x.origen]), [[gestor.u.id, 'ia · cambiar_rol_usuario']]);

  // Bloquear: le echa ya; nadie se bloquea a sí mismo; el último administrador no.
  await assert.rejects(preparar('cambiar_estado_usuario', { usuario_id: gestor.u.id, estado: 'bloqueado' }, gestor.quien), legible(/desactivarte a ti mismo/));
  assert.ok(await preparar('cambiar_estado_usuario', { usuario_id: sup.u.id, estado: 'bloqueado' }, dev.quien), 'el dev y el superadmin: queda uno con acceso total');
  const bl = await preparar('cambiar_estado_usuario', { usuario_id: ana.u.id, estado: 'bloqueado' }, gestor.quien);
  assert.match(bl.resumen, /Bloquear la cuenta de Ana De Prueba.*cierran ya todas las sesiones/);
  await ejecutar('cambiar_estado_usuario', bl.datos, gestor.quien);
  const ana2 = (await consulta('SELECT estado, sesiones_desde FROM usuario WHERE id = $1', [ana.u.id])).rows[0];
  assert.deepEqual([ana2.estado, !!ana2.sesiones_desde], ['bloqueado', true]);
  await assert.rejects(preparar('cambiar_estado_usuario', { usuario_id: ana.u.id, estado: 'bloqueado' }, gestor.quien), legible(/Ya está bloqueado/));
  await ejecutar('cambiar_estado_usuario', (await preparar('cambiar_estado_usuario', { usuario_id: ana.u.id, estado: 'activo' }, gestor.quien)).datos, gestor.quien);

  // La contraseña: provisional por correo (frenado), debe cambiarla, sesiones cortadas, nada hacia la IA.
  const hashAntes = (await consulta('SELECT pass_hash FROM usuario WHERE id = $1', [otra.u.id])).rows[0].pass_hash;
  const rs = await ejecutar('restablecer_contrasena', (await preparar('restablecer_contrasena', { usuario_id: otra.u.id }, gestor.quien)).datos, gestor.quien);
  assert.equal(rs.correo_enviado, false);
  assert.doesNotMatch(JSON.stringify(rs), PROVISIONAL);
  const o = (await consulta('SELECT pass_hash, debe_cambiar, sesiones_desde FROM usuario WHERE id = $1', [otra.u.id])).rows[0];
  assert.ok(o.pass_hash !== hashAntes && o.debe_cambiar && o.sesiones_desde);
  assert.match(modoPruebas.estado().ultimos[0].detalle, /Nueva contraseña provisional/);

  // Cerrar sesiones, sin bloquear.
  await ejecutar('cerrar_sesiones_usuario', (await preparar('cerrar_sesiones_usuario', { usuario_id: gestor.u.id }, gestor.quien)).datos, gestor.quien);
  assert.ok((await consulta('SELECT sesiones_desde FROM usuario WHERE id = $1', [gestor.u.id])).rows[0].sesiones_desde);

  // Lo que se lee: sin hash ni contraseñas, con las llaves de una persona.
  const v = await leer('ver_usuarios', { usuario_id: ana.u.id }, gestor.quien);
  assert.deepEqual(v.llaves.map(x => x.llave), ['/caja', '/caja/contar']);
  assert.doesNotMatch(JSON.stringify(v), /hash|pass_|sin-contrasena|telefono/);
  assert.ok((await leer('catalogo_llaves', { buscar: 'caja' }, gestor.quien)).llaves.filas.some(x => x.llave === '/caja/firmar'));
}));

test('el último administrador activo no se bloquea', () => conBase(async ({ consulta, fabrica }) => {
  const gestor = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/usuarios'] });
  const sup = await persona(consulta, fabrica, { nombre: 'Jefe', rol: 'superadmin' });
  await assert.rejects(preparar('cambiar_estado_usuario', { usuario_id: sup.u.id, estado: 'bloqueado' }, gestor.quien), legible(/al menos un administrador activo/));
  await consulta('SELECT 1'); // (sin más filas)
}));

// ── Parámetros ──────────────────────────────────────────────────────────────

test('un parámetro: de cuánto a cuánto, su motivo, sus límites', () => conBase(async ({ consulta, fabrica }) => {
  parametros.invalidar();
  const ignacio = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/parametros'] });
  const p = await preparar('cambiar_parametro', { clave: 'caja.fondo_cambio', valor: '100', motivo: 'El fondo de cambio de la caja' }, ignacio.quien);
  assert.match(p.resumen, /de 0,00 € a 100,00 € desde ahora, por «El fondo de cambio de la caja»/);
  assert.equal(await cuantos(consulta, 'parametro_cambio', "clave = 'caja.fondo_cambio'"), 0, 'preparar no cambia');
  await assert.rejects(preparar('cambiar_parametro', { clave: 'caja.fondo_cambio', valor: 'cien', motivo: 'xxx' }, ignacio.quien), legible(/va en euros/));
  await assert.rejects(preparar('cambiar_parametro', { clave: 'no.existe', valor: '1', motivo: 'xxx' }, ignacio.quien), legible(/No existe el parámetro/));
  const r = await ejecutar('cambiar_parametro', p.datos, ignacio.quien);
  assert.match(r.hecho, /100,00 €/);
  parametros.invalidar();
  assert.equal(await parametros.valor('caja.fondo_cambio'), 100);
  await assert.rejects(preparar('cambiar_parametro', p.datos, ignacio.quien), legible(/ya es el valor/));
  const v = await leer('ver_parametros', { buscar: 'fondo_cambio' }, ignacio.quien);
  assert.equal(v.parametros.filas[0].valor, '100,00 €');
  parametros.invalidar();
}));

// ── Organización ────────────────────────────────────────────────────────────

test('la organización: puesto, dar y quitar una función, la de una sola persona', () => conBase(async ({ consulta, fabrica }) => {
  const gestor = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/usuarios'] });
  const ana = await persona(consulta, fabrica, { nombre: 'Ana' });
  const bea = await persona(consulta, fabrica, { nombre: 'Bea' });

  const p = await preparar('cambiar_puesto', { usuario_id: ana.u.id, puesto: 'administracion' }, gestor.quien);
  assert.match(p.resumen, /Poner a Ana De Prueba el puesto «.+»: le vienen su área, su superior y sus funciones/);
  await ejecutar('cambiar_puesto', p.datos, gestor.quien);
  assert.equal((await consulta('SELECT puesto_codigo FROM usuario WHERE id = $1', [ana.u.id])).rows[0].puesto_codigo, 'administracion');
  await assert.rejects(preparar('cambiar_puesto', { usuario_id: ana.u.id, puesto: 'administracion' }, gestor.quien), legible(/Ya ocupa/));
  await assert.rejects(preparar('cambiar_puesto', { usuario_id: ana.u.id, puesto: 'no_existe' }, gestor.quien), legible(/No existe el puesto/));
  // Las del puesto se ven, sin número para quitarlas.
  const v = await leer('ver_organizacion', { usuario_id: ana.u.id, catalogos: false }, gestor.quien);
  assert.ok(v.personas.filas[0].funciones.some(f => f.funcion === 'caja_receptor' && f.del_puesto && !f.asignacion_id));

  const d = await preparar('dar_funcion', { usuario_id: bea.u.id, funcion: 'plantilla_gestoria' }, gestor.quien);
  assert.match(d.resumen, /Dar a Bea De Prueba la función «.+»\./);
  await ejecutar('dar_funcion', d.datos, gestor.quien);
  const asig = (await consulta(`SELECT id FROM usuario_funcion WHERE usuario_id = $1 AND funcion = 'plantilla_gestoria' AND anulado_at IS NULL`, [bea.u.id])).rows[0];
  assert.ok((await libroDe(consulta, 'usuario_funcion', asig.id)).some(x => Number(x.usuario_id) === gestor.u.id));
  await assert.rejects(preparar('dar_funcion', { usuario_id: ana.u.id, funcion: 'plantilla_gestoria' }, gestor.quien), legible(/de una sola persona \(Bea/));
  assert.ok(await preparar('dar_funcion', { usuario_id: ana.u.id, funcion: 'plantilla_gestoria', suplente: true }, gestor.quien), 'como suplente, sí');
  await assert.rejects(preparar('dar_funcion', { usuario_id: bea.u.id, funcion: 'plantilla_gestoria' }, gestor.quien), legible(/Ya tiene/));

  const q = await preparar('quitar_funcion', { asignacion_id: Number(asig.id), motivo: 'Cambia de puesto' }, gestor.quien);
  assert.match(q.resumen, /Quitar a Bea De Prueba la función «.+», por «Cambia de puesto»/);
  await ejecutar('quitar_funcion', q.datos, gestor.quien);
  assert.ok((await consulta('SELECT anulado_at FROM usuario_funcion WHERE id = $1', [asig.id])).rows[0].anulado_at);
  await assert.rejects(preparar('quitar_funcion', { asignacion_id: Number(asig.id), motivo: 'otra vez' }, gestor.quien), legible(/ya no la tiene/));
}));

// ── Las remesas (con el comprobante subido del disco) ───────────────────────

const CLAUDE = 'https://claude.ai/oauth/claude-code-client-metadata';
/** Una conexión de la IA y un fichero ya subido por ella (lo que deja pedir_enlace_subida + el PUT). */
async function ficheroSubido(consulta, u, nombre = 'ticket-prueba.pdf') {
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Claude Code', ARRAY['http://localhost/callback']) ON CONFLICT (id) DO NOTHING`, [CLAUDE]);
  const con = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`, [u.id, CLAUDE])).rows[0];
  const pdf = Buffer.from('%PDF-1.4 ticket de prueba');
  const f = (await consulta(`INSERT INTO ia_fichero (conexion_id, usuario_id, huella_enlace, nombre, mime, tamano, contenido, subido_en, caduca_en)
    VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, now(), now() + interval '1 day') RETURNING id`,
  [con.id, u.id, `huella-remesa-${u.id}-${nombre}`, nombre, pdf.length, pdf])).rows[0];
  return { conexionId: Number(con.id), ficheroId: Number(f.id), pdf };
}

test('las remesas: se apuntan con el comprobante subido, se aprueban con su llave y pagarlas con su efectivo baja lo que debe', () => conBase(async ({ consulta, fabrica }) => {
  const daiane = await persona(consulta, fabrica, { nombre: 'Daiane', claves: ['/recaudacion'] });
  const ignacio = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/recaudacion', '/recaudacion/remesas/aprobar'] });
  const c = await fabrica.conductor({ nombre: 'REMI', apellidos: 'GASTOS' });
  await consulta(`INSERT INTO recaudacion_cierre (conductor_id, anio, mes, quincena, importe, origen) VALUES ($1, 2026, 11, 1, 100, 'bolt')`, [c.id]);
  const f = await ficheroSubido(consulta, daiane.u);

  const args = { conductor_id: c.id, importe: 25.4, concepto: 'Combustible', fichero_id: f.ficheroId };
  const otro = await ficheroSubido(consulta, ignacio.u, 'otro.pdf');
  await assert.rejects(preparar('apuntar_remesa', { ...args, fichero_id: otro.ficheroId }, daiane.quien), legible(/No tienes ningún fichero/));
  await assert.rejects(preparar('apuntar_remesa', { ...args, estado: 'nomina' }, daiane.quien), legible(/quien aprueba/));
  const p = await preparar('apuntar_remesa', args, daiane.quien);
  assert.match(p.resumen, /Apuntar una remesa de 25,40 € \(Combustible\) a REMI GASTOS \(ficha \d+\) con el comprobante «ticket-prueba\.pdf»: queda pendiente de aprobación/);
  assert.equal(await cuantos(consulta, 'recaudacion_remesa'), 0, 'preparar no apunta');

  const r = await ejecutar('apuntar_remesa', p.datos, { ...daiane.quien, propuestaId: null });
  const rem = (await consulta('SELECT estado, importe_cent, creado_por FROM recaudacion_remesa WHERE id = $1', [r.remesa_id])).rows[0];
  assert.deepEqual([rem.estado, Number(rem.importe_cent), Number(rem.creado_por)], ['pendiente_aprobacion', 2540, daiane.u.id]);
  const adj = (await consulta(`SELECT nombre FROM adjunto WHERE dueno_tipo = 'remesa' AND dueno_id = $1 AND anulado_at IS NULL`, [String(r.remesa_id)])).rows;
  assert.deepEqual(adj.map(x => x.nombre), ['ticket-prueba.pdf'], 'el comprobante pasa a la remesa');
  assert.ok((await consulta('SELECT usado_en FROM ia_fichero WHERE id = $1', [f.ficheroId])).rows[0].usado_en, 'el fichero queda usado');
  await assert.rejects(preparar('apuntar_remesa', args, daiane.quien), legible(/ya se usó/));

  // Aprobarla es de quien aprueba; pagada con su efectivo, le baja lo que debe.
  await assert.rejects(preparar('cambiar_estado_remesa', { remesa_id: r.remesa_id, estado: 'efectivo_bolt' }, daiane.quien), legible(/quien aprueba las remesas/));
  const e = await preparar('cambiar_estado_remesa', { remesa_id: r.remesa_id, estado: 'efectivo_bolt' }, ignacio.quien);
  assert.match(e.resumen, /Aprobar la remesa \d+ de 25,40 € \(Combustible\) de REMI GASTOS: pasa de «Pendiente de aprobación» a «Pagado con efectivo de BOLT»: le baja 25,40 €/);
  await ejecutar('cambiar_estado_remesa', e.datos, ignacio.quien);
  assert.equal((await recaudacion.ficha(String(c.id))).total.pendiente, 74.6);
  await assert.rejects(preparar('cambiar_estado_remesa', { remesa_id: r.remesa_id, estado: 'efectivo_bolt' }, ignacio.quien), legible(/Ya está/));

  const v = await leer('ver_remesas', { conductor_id: c.id }, daiane.quien);
  assert.deepEqual(v.remesas.filas.map(x => [x.remesa_id, x.estado, x.pagada_con_su_efectivo]), [[r.remesa_id, 'efectivo_bolt', true]]);
  assert.doesNotMatch(JSON.stringify(v), /iban/i);

  // Anularla deshace el descuento.
  await assert.rejects(preparar('anular_remesa', { remesa_id: r.remesa_id, motivo: 'Duplicada' }, daiane.quien), legible(/quien aprueba/));
  const a = await preparar('anular_remesa', { remesa_id: r.remesa_id, motivo: 'Duplicada' }, ignacio.quien);
  assert.match(a.resumen, /por «Duplicada»: se anula su descuento y vuelve a deber 25,40 €/);
  await ejecutar('anular_remesa', a.datos, ignacio.quien);
  assert.equal((await recaudacion.ficha(String(c.id))).total.pendiente, 100);
}));

// ── De punta a punta, por el núcleo de la confirmación ──────────────────────

test('por el núcleo: la propuesta no toca nada, y confirmada en el ERP se hace firmada con la persona y la propuesta', () => conBase(async ({ consulta, fabrica }) => {
  const propuestas = require('../modules/IA/propuestas.service');
  const gestor = await persona(consulta, fabrica, { nombre: 'Ignacio', claves: ['/ia', '/usuarios'] });
  const ana = await persona(consulta, fabrica, { nombre: 'Ana' });
  const CODEX = 'https://chatgpt.com/oauth/codex/client.json';
  await consulta(`INSERT INTO ia_cliente (id, nombre, redirect_uris) VALUES ($1, 'Codex', ARRAY['http://127.0.0.1/callback']) ON CONFLICT (id) DO NOTHING`, [CODEX]);
  const con = (await consulta(`INSERT INTO ia_conexion (usuario_id, cliente_id, recurso) VALUES ($1, $2, 'http://localhost/mcp') RETURNING id`, [gestor.u.id, CODEX])).rows[0];
  const conexion = { id: Number(con.id), clienteId: CODEX, clienteNombre: 'Codex' };

  const listo = await preparar('cambiar_rol_usuario', { usuario_id: ana.u.id, rol: 'trafico' }, gestor.quien);
  const p = await propuestas.crear({ quien: gestor.quien, conexion, herramienta: 'cambiar_rol_usuario', argumentos: {}, preparado: listo });
  assert.equal((await consulta('SELECT r.codigo FROM usuario u JOIN rol r ON r.id = u.rol_id WHERE u.id = $1', [ana.u.id])).rows[0].codigo, 'oficina');

  const r = await propuestas.confirmar({ propuestaId: p.id, canal: 'erp', usuarioId: gestor.u.id });
  assert.equal(r.estado, 'hecha');
  assert.equal((await consulta('SELECT r.codigo FROM usuario u JOIN rol r ON r.id = u.rol_id WHERE u.id = $1', [ana.u.id])).rows[0].codigo, 'trafico');
  const l = (await consulta(`SELECT usuario_id, origen, motivo FROM auditoria WHERE tabla = 'usuario' AND registro = $1 AND accion <> 'alta' ORDER BY id DESC LIMIT 1`, [String(ana.u.id)])).rows[0];
  assert.deepEqual([Number(l.usuario_id), l.origen], [gestor.u.id, 'ia · cambiar_rol_usuario']);
  assert.match(l.motivo, new RegExp(`Pedido a la IA \\(Codex\\) y confirmado por la persona \\(erp\\) · propuesta ${p.id}`));

  // Si le quitan la llave entre preparar y confirmar, no se hace.
  const otra = await preparar('cerrar_sesiones_usuario', { usuario_id: ana.u.id }, gestor.quien);
  const p2 = await propuestas.crear({ quien: gestor.quien, conexion, herramienta: 'cerrar_sesiones_usuario', argumentos: {}, preparado: otra });
  await consulta(`DELETE FROM usuario_permiso WHERE usuario_id = $1 AND clave = '/usuarios'`, [gestor.u.id]);
  permisos.invalidar(gestor.u.id);
  await assert.rejects(propuestas.confirmar({ propuestaId: p2.id, canal: 'erp', usuarioId: gestor.u.id }), e => e.paraLaIA === true && /permiso/.test(e.message));
  assert.equal((await consulta('SELECT sesiones_desde FROM usuario WHERE id = $1', [ana.u.id])).rows[0].sesiones_desde, null);
}));

test('confirmar un alta subiendo su justificante: se adjunta y se confirma; el resumen largo no pasa de 300', () => conBase(async ({ consulta, fabrica }) => {
  const diana = await persona(consulta, fabrica, { nombre: 'Diana', claves: ['/gestoria', '/gestoria/gestionar'] });
  const c = await fabrica.conductor({ nombre: 'CONFIRMA', apellidos: 'ALTA', alta: '2026-12-21' });
  await altas.lista({ usuarioId: diana.u.id, rol: 'oficina' });
  const alta = (await leer('ver_altas_gestoria', { conductor_id: c.id }, diana.quien)).altas.filas[0];
  const f = await ficheroSubido(consulta, diana.u, 'RYC-alta.pdf');

  await assert.rejects(preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'pedida', fichero_id: f.ficheroId }, diana.quien), legible(/solo para confirmarla/));
  const p = await preparar('marcar_alta_gestoria', { alta_id: alta.alta_id, estado: 'confirmada', fichero_id: f.ficheroId }, diana.quien);
  assert.match(p.resumen, /como confirmada por la gestoría, con «RYC-alta\.pdf» como justificante \(ya podrá vincular coche\)/);
  assert.equal(await cuantos(consulta, 'adjunto', `dueno_tipo = 'alta_gestoria'`), 0, 'preparar no adjunta');
  await ejecutar('marcar_alta_gestoria', p.datos, { ...diana.quien, propuestaId: null });
  assert.equal((await consulta('SELECT estado FROM alta_gestoria WHERE id = $1', [alta.alta_id])).rows[0].estado, 'confirmada');
  assert.deepEqual((await consulta(`SELECT nombre FROM adjunto WHERE dueno_tipo = 'alta_gestoria' AND dueno_id = $1`, [String(alta.alta_id)])).rows.map(x => x.nombre), ['RYC-alta.pdf']);

  // Un recuento de quince clases de billetes y monedas cabe en el resumen (el detalle lo lleva entero).
  const caja = await persona(consulta, fabrica, { nombre: 'Daiane', claves: ['/recaudacion', '/caja', '/caja/contar'], funciones: [['caja_receptor']] });
  const todos = [500, 200, 100, 50, 20, 10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01].map(valor => ({ valor, cantidad: 3 }));
  const cnt = await preparar('contar_caja', { billetes: todos }, caja.quien);
  assert.ok(cnt.resumen.length <= 300 && /15 clases de billetes y monedas/.test(cnt.resumen) && /el ERP dice/.test(cnt.resumen));
  assert.match(cnt.detalle.recuento, /3 × 500 €.*3 × 0,01 €/);
}));

test('las variables para A3: una línea a mano con su importe, que no entra con el mes enviado, y se anula', () => conBase(async ({ consulta, fabrica }) => {
  const diana = await persona(consulta, fabrica, { nombre: 'Diana', claves: ['/gestoria', '/gestoria/gestionar'] });
  const mira = await persona(consulta, fabrica, { nombre: 'Mira', claves: ['/gestoria'] });
  const c = await fabrica.conductor({ nombre: 'DIETAS', apellidos: 'PRUEBA' });
  const args = { mes: '2026-12', conductor_id: c.id, concepto: '059', importe: 45.5, motivo: 'Dietas del viaje a Toledo' };

  await assert.rejects(preparar('apuntar_linea_variable', args, mira.quien), legible(/permiso/));
  await assert.rejects(preparar('apuntar_linea_variable', { ...args, concepto: '999' }, diana.quien), legible(/Elige el concepto/));
  await assert.rejects(preparar('apuntar_linea_variable', { ...args, conductor_id: 999999 }, diana.quien), legible(/no está de alta/));
  const p = await preparar('apuntar_linea_variable', args, diana.quien);
  assert.match(p.resumen, /Apuntar a mano en las variables de diciembre de 2026 para A3 45,50 € de «059 Dietas» a PRUEBA, DIETAS \(ficha \d+\), por «Dietas del viaje a Toledo»/);
  assert.equal(await cuantos(consulta, 'nomina_linea'), 0, 'preparar no apunta');
  const r = await ejecutar('apuntar_linea_variable', p.datos, diana.quien);
  const l = (await consulta('SELECT importe::float AS importe, origen, creado_por FROM nomina_linea WHERE id = $1', [r.linea_id])).rows[0];
  assert.deepEqual([l.importe, l.origen, Number(l.creado_por)], [45.5, 'manual', diana.u.id]);
  const v = await leer('ver_variables_nomina', { mes: '2026-12', conductor_id: c.id }, mira.quien);
  assert.deepEqual(v.lineas_a_mano.filas.map(x => [x.linea_id, x.importe]), [[r.linea_id, 45.5]]);

  // Con las variables del mes enviadas a la gestoría, el mes no se toca.
  await consulta(`INSERT INTO nomina_cierre_etapa (periodo, etapa, hecho_por) VALUES ('2026-12', 'variables', $1)`, [diana.u.id]);
  await assert.rejects(preparar('apuntar_linea_variable', args, diana.quien), legible(/ya están marcadas como enviadas/));
  await assert.rejects(preparar('anular_linea_variable', { linea_id: r.linea_id, motivo: 'Repetida' }, diana.quien), legible(/ya están marcadas como enviadas/));
  await consulta(`DELETE FROM nomina_cierre_etapa WHERE periodo = '2026-12'`);
  const a = await preparar('anular_linea_variable', { linea_id: r.linea_id, motivo: 'Repetida' }, diana.quien);
  assert.match(a.resumen, /Anular la línea a mano de 45,50 € de «059 Dietas» de PRUEBA, DIETAS en las variables de diciembre de 2026, por «Repetida»/);
  await ejecutar('anular_linea_variable', a.datos, diana.quien);
  assert.ok((await consulta('SELECT anulado_at FROM nomina_linea WHERE id = $1', [r.linea_id])).rows[0].anulado_at);
}));
