// ============================================================
// LA IA DEL ERP: LAS HERRAMIENTAS DE VEHÍCULOS (MCP, etapa 1, 14/12/2026)
// ============================================================
// quien_tenia_el_coche y ficha_vehiculo, llamadas directamente como las llama
// el núcleo: con un `quien` inventado y en solo lectura. Lo que se prueba es lo
// que la herramienta añade a su pantalla: que no le pregunta a Mapon en el
// momento, que no salen ids, teléfonos, notas libres ni motivos de salud, que
// las filas se recortan, que los errores llegan legibles y las sedes.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const familia = require('../modules/IA/herramientas/vehiculos');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const calendario = require('../services/calendario');
const mapon = require('../services/mapon');
const quienCocheSvc = require('../modules/Administracion/quienCoche.service');

const h = nombre => familia.find(x => x.nombre === nombre);
const a = (fecha, hora) => { const [hh, mm] = hora.split(':').map(Number); return calendario.instante(fecha, hh * 60 + mm).toISOString(); };
const DIA = '2026-11-12';

/** Un `quien` como el del núcleo: la misma regla que sesion.controlAcceso. */
function quienCon(u, claves = [], { accesoTotal = false, rol = 'oficina' } = {}) {
  const mias = new Set(claves);
  return {
    usuarioId: u.id, nombre: u.nombre, rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const clave = permisos.claveDeRuta(path, metodo);
      return !clave || mias.has(clave);
    },
  };
}

/** Como la llama el núcleo: en solo lectura (si la guarda existe, caza una escritura escondida). */
const ejecutar = (nombre, args, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h(nombre).ejecutar(args, quien));

/** Que Mapon parezca configurado y apunte cualquier pregunta: la herramienta no debe hacer ninguna. */
function maponEspia(t) {
  const orig = { configurado: mapon.configurado, recorridoUnidad: mapon.recorridoUnidad, posicionEn: mapon.posicionEn };
  t.after(() => Object.assign(mapon, orig));
  const pedido = [];
  mapon.configurado = () => true;
  mapon.recorridoUnidad = async u => { pedido.push(['recorrido', u]); return []; };
  mapon.posicionEn = async u => { pedido.push(['posicion', u]); return { t: Date.now(), lat: 40.41, lng: -3.70 }; };
  return pedido;
}

// Nada de lo que no debe salir: ids internos, el mapa, el GPS, quién consultó, el unit_id.
const PROHIBIDO = /conductorId|conductor_id|desdeTs|"icono"|"mapa"|"consultado"|"ts":|Posición del GPS|lat"|lng"/;

/**
 * El 12/11: ANA es la fija de día del 9101PRB y BETO el fijo de noche. ANA
 * conduce en BOLT de 06:00 a 10:30 y BETO se queda el coche desconectado hasta
 * las 12:00. ANA ficha con el coche y abre sus puertas.
 */
async function escenarioCoche(consulta, fabrica) {
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'PRUEBA' });
  const beto = await fabrica.conductor({ nombre: 'BETO', apellidos: 'PRUEBA' });
  const v = await fabrica.vehiculo({ matricula: '9101PRB' });
  const dia = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  const noche = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 1) RETURNING id', [v.id])).rows[0];
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [dia.id, ana.id, '2026-10-01']);
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [noche.id, beto.id, '2026-10-01']);

  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula, mapon_unit) VALUES ('veh-ia-1', '9101 PRB', 777001)`);
  for (const [uuid, c] of [['drv-ia-ana', ana], ['drv-ia-beto', beto]]) {
    await consulta(`INSERT INTO fv_conductor (uuid) VALUES ($1)`, [uuid]);
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, conductor_id, enlazado_at)
                    VALUES ('bolt', $1, $2, 'active', $3, now())`, [uuid, c.nombre, c.id]);
  }
  const tramo = (uuid, sit, d, hh) => consulta(
    `INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-ia-1', $1, $2, $3, $4, $4)`,
    [uuid, sit, a(DIA, d), a(DIA, hh)]);
  await tramo('drv-ia-ana', 'viaje', '06:00', '09:00');
  await tramo('drv-ia-ana', 'espera', '09:00', '10:30');
  await tramo('drv-ia-beto', 'desconectado', '10:30', '12:00');

  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, conductor_id, nombre, matricula, mapon_driver_id, inicio, fin, estado)
                  VALUES ('T-IA-ANA', '+34600777001', $1, 'ANA', '9101PRB', '55', $2, $3, 'cerrado')`, [ana.id, a(DIA, '05:50'), a(DIA, '12:10')]);
  await consulta(`INSERT INTO puerta_comando (pedido_at, telefono, conductor_id, conductor, matricula, comando, ok)
                  VALUES ($1, '+34600777001', $2, 'ANA', '9101PRB', 'open_doors', true)`, [a(DIA, '05:55'), ana.id]);
  await consulta(`INSERT INTO fv_ruta (unit_id, route_id, matricula, inicio, fin, metros, driver_id) VALUES (777001, 'r-ia-1', '9101PRB', $1, $2, 12000, 55)`,
    [a(DIA, '07:00'), a(DIA, '07:40')]);
  return { ana, beto, v };
}

// ── quien_tenia_el_coche ────────────────────────────────────────────────────

test('quien_tenia_el_coche: la propuesta y cada fuente, sin Mapon en el momento y sin ids', t => conBase(async ({ consulta, fabrica }) => {
  const pedido = maponEspia(t);
  await escenarioCoche(consulta, fabrica);
  const u = await fabrica.usuario({ nombre: 'Administra' });
  const r = await ejecutar('quien_tenia_el_coche', { matricula: '9101-prb', fecha: DIA, hora: '10:00' }, quienCon(u, ['/quien-tenia-el-coche']));

  assert.deepEqual(pedido, [], 'no se le pregunta a Mapon, aunque tenga clave');
  assert.equal(r.consulta.matricula, '9101PRB');
  assert.equal(r.consulta.fecha, DIA);
  assert.equal(r.turno.turno, 'dia');
  assert.equal(r.propuesta.dudosa, false);
  assert.match(r.propuesta.propuesto, /ANA/);
  assert.ok(r.propuesta.candidatos[0].fuentes.length >= 2, 'con las fuentes que lo respaldan');

  const fuente = id => r.fuentes.find(f => f.id === id);
  assert.deepEqual(r.fuentes.map(f => f.id), ['bolt', 'cuadrante', 'bot', 'puertas', 'mapon', 'otras']);
  assert.ok(fuente('bolt').filas.some(f => f.aEsaHora && /ANA/.test(f.quien)));
  assert.ok(fuente('mapon').filas.some(f => /12 km/.test(f.que)), 'los trayectos guardados sí');
  assert.ok(fuente('mapon').notas.some(n => /Sin preguntar a Mapon en el momento/.test(n)));
  assert.ok(r.avisos.some(x => /Sin consulta en vivo a Mapon/.test(x)));
  assert.match(r.pantalla, /^\/quien-tenia-el-coche\?matricula=9101PRB&fecha=2026-11-12&hora=10%3A00$/);
  assert.equal(r.coche.enVehiculos, true);
  assert.equal(r.coche.conMapon, true);

  const texto = JSON.stringify(r);
  assert.doesNotMatch(texto, PROHIBIDO);
  assert.doesNotMatch(texto, /Administra/, 'quien consulta no sale: el núcleo ya sabe quién es');
  assert.doesNotMatch(texto, /600777001/, 'ni el teléfono del bot');
  assert.ok(texto.length < 40000);
}));

test('quien_tenia_el_coche: el motivo de una ausencia de salud no sale; el de vacaciones, sí', t => conBase(async ({ consulta, fabrica }) => {
  maponEspia(t);
  const { ana, beto } = await escenarioCoche(consulta, fabrica);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, 'baja_medica', '2026-11-10', '2026-11-20')`, [ana.id]);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta) VALUES ($1, 'vacaciones', '2026-11-10', '2026-11-20')`, [beto.id]);
  // El servicio, tal cual, sí lo dice: es lo que enseña su pantalla.
  const crudo = await quienCocheSvc.consultar({ matricula: '9101PRB', fecha: DIA, hora: '10:00' }, {}, { enVivo: false });
  assert.match(JSON.stringify(crudo), /baja médica/i);

  const u = await fabrica.usuario();
  const r = await ejecutar('quien_tenia_el_coche', { matricula: '9101PRB', fecha: DIA, hora: '10:00' }, quienCon(u, ['/quien-tenia-el-coche']));
  const cu = r.fuentes.find(f => f.id === 'cuadrante');
  const filaAna = cu.filas.find(f => /ANA/.test(f.quien) && /día del 12\/11/.test(f.que));
  assert.match(filaAna.que, /No trabajaba ese día\. /);
  // A las 10:00 el cuadrante mira ese turno y el de antes: la noche del 11.
  const filaBeto = cu.filas.find(f => /BETO/.test(f.quien) && /noche del 11\/11/.test(f.que));
  assert.match(filaBeto.que, /No trabajaba ese día: vacaciones/);
  assert.doesNotMatch(JSON.stringify(r), /baja m[eé]dica/i);
}));

test('quien_tenia_el_coche: las filas se recortan, y siempre va la de esa hora', t => conBase(async ({ consulta }) => {
  maponEspia(t);
  // Un coche que solo está en BOLT (no en Vehículos): se consulta igual, sin cuadrante.
  await consulta(`INSERT INTO fv_vehiculo (uuid, matricula) VALUES ('veh-ia-2', '9102PRB')`);
  await consulta(`INSERT INTO fv_conductor (uuid) VALUES ('drv-ia-x'), ('drv-ia-y')`);
  // 30 tramos de 5 minutos, de dos cuentas que se alternan: no se juntan.
  for (let i = 0; i < 30; i++) {
    const d = new Date(Date.parse(a(DIA, '08:00')) + i * 5 * 60000).toISOString();
    const hh = new Date(Date.parse(d) + 5 * 60000).toISOString();
    await consulta(`INSERT INTO fv_tramo (vehiculo_uuid, conductor_uuid, situacion, desde, hasta, senal_at) VALUES ('veh-ia-2', $1, 'viaje', $2, $3, $3)`,
      [i % 2 ? 'drv-ia-y' : 'drv-ia-x', d, hh]);
  }
  const quien = { usuarioId: null, nombre: 'IA', rol: 'desarrollador', accesoTotal: true, puede: () => true };
  const r = await ejecutar('quien_tenia_el_coche', { matricula: '9102PRB', fecha: DIA, hora: '10:02', max_filas_por_fuente: 5 }, quien);
  const bolt = r.fuentes.find(f => f.id === 'bolt');
  assert.equal(bolt.total, 30);
  assert.equal(bolt.recortada, true);
  assert.equal(bolt.filas.length, 5);
  assert.ok(bolt.filas.some(f => f.aEsaHora && f.cuando === '10:00 – 10:05'), 'la de las 10:02 entra');
  // Las elegidas son las de alrededor, en su orden.
  assert.deepEqual(bolt.filas.map(f => f.cuando), ['09:50 – 09:55', '09:55 – 10:00', '10:00 – 10:05', '10:05 – 10:10', '10:10 – 10:15']);
  assert.equal(r.coche.enVehiculos, false);
}));

test('quien_tenia_el_coche: lo que no se puede consultar llega a la IA con su porqué; un fallo interno, no', t => conBase(async ({ fabrica }) => {
  maponEspia(t);
  const u = await fabrica.usuario();
  const quien = quienCon(u, ['/quien-tenia-el-coche']);
  const paraLaIA = re => e => e.paraLaIA === true && re.test(e.message);
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '0000PRB', fecha: DIA, hora: '10:00' }, quien), paraLaIA(/ni en Vehículos ni en BOLT/));
  await fabrica.vehiculo({ matricula: '9109PRB', sede: 'barcelona' });
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '9109PRB', fecha: DIA, hora: '10:00' }, quien), paraLaIA(/Barcelona/));
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '9109PRB', fecha: '2026-11-31', hora: '10:00' }, quien), paraLaIA(/AAAA-MM-DD que exista/));
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '9109PRB', fecha: '2099-01-01', hora: '10:00' }, quien), paraLaIA(/todavía no ha llegado/));
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '9109PRB', fecha: DIA, hora: '25:00' }, quien), paraLaIA(/hora/));

  // Un error de dentro (la base, un fallo de código) no se le enseña: lo esconde el núcleo.
  const antes = quienCocheSvc.consultar;
  t.after(() => { quienCocheSvc.consultar = antes; });
  quienCocheSvc.consultar = async () => { throw new Error('relation "fv_tramo" does not exist'); };
  await assert.rejects(ejecutar('quien_tenia_el_coche', { matricula: '9101PRB', fecha: DIA, hora: '10:00' }, quien), e => !e.paraLaIA);
}));

test('las llaves son las de sus pantallas', () => {
  const clave = nombre => permisos.claveDeRuta(h(nombre).ruta[1], h(nombre).ruta[0]);
  assert.equal(clave('quien_tenia_el_coche'), '/quien-tenia-el-coche');
  assert.equal(clave('ficha_vehiculo'), '/vehiculos');
  assert.equal(h('quien_tenia_el_coche').coste, 'alto');
  // Lo que el catálogo (herramientas/index.js) exige a cada una. Se mira aquí y
  // no cargando el catálogo: así esta prueba no depende de las otras familias.
  for (const x of familia) {
    for (const c of ['nombre', 'titulo', 'descripcion', 'ruta', 'entrada', 'ejecutar']) assert.ok(x[c], `${x.nombre} trae ${c}`);
    assert.match(x.nombre, /^[a-z][a-z0-9_]{2,63}$/);
    assert.equal(x.entrada.type, 'object');
    assert.equal(x.entrada.additionalProperties, false);
    assert.equal(x.ruta[0], 'GET');
  }
  // Ninguna herramienta de esta familia manda órdenes: solo estas dos.
  assert.deepEqual(familia.map(x => x.nombre), ['quien_tenia_el_coche', 'ficha_vehiculo']);
});

// ── ficha_vehiculo ──────────────────────────────────────────────────────────

const sumarDias = (iso, n) => calendario.sumarDias(iso, n);

/**
 * El 9201PRB de Madrid: operativo desde el 01/12 (antes, en taller), ANA fija
 * de día y CARLA correturnos, una pieza para cambiar, con Mapon, dos
 * mantenimientos a mano y una cita del taller dentro de diez días.
 */
async function escenarioFicha(consulta, fabrica) {
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'FICHA' });
  const carla = await fabrica.conductor({ nombre: 'CARLA', apellidos: 'FICHA' });
  const v = await fabrica.vehiculo({ matricula: '9201PRB', estado: 'O', desde: '2026-12-01' });
  await consulta(`INSERT INTO vehiculo_estado_hist (vehiculo_id, estado_codigo, desde, hasta) VALUES ($1, 'X', '2026-11-01', '2026-11-30')`, [v.id]);
  await consulta(`UPDATE vehiculo SET itv_caduca = '2027-03-15', seguro_caduca = '2026-12-01', aseguradora = 'Aseguradora de Prueba', anio = 2022,
                         notas = 'NOTA SECRETA del coche', km_odometro_m = 24000000, km_odometro_at = now() WHERE id = $1`, [v.id]);
  const plazas = [];
  for (const slot of [0, 1, 2, 3, 4, 5]) plazas.push((await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, $2) RETURNING id', [v.id, slot])).rows[0].id);
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [plazas[0], ana.id, '2026-10-01']);
  const ct = (await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3) RETURNING id', [plazas[2], carla.id, '2026-10-05'])).rows[0];
  await consulta('INSERT INTO asignacion_dia (asignacion_id, dia_semana) VALUES ($1, 6), ($1, 7)', [ct.id]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600999001', 'manual', true)`, [ana.id]);
  await consulta(`INSERT INTO vehiculo_alias (vehiculo_id, sistema, externo_id, externo_matricula, visto_desde) VALUES ($1, 'mapon', '424242', '9201PRB', now())`, [v.id]);
  await consulta(`INSERT INTO vehiculo_pieza_estado (vehiculo_id, pieza, estado, observacion) VALUES ($1, 'capo', 'cambio', 'OBSERVACION SECRETA')`, [v.id]);
  await consulta(`INSERT INTO mantenimiento (vehiculo_id, tipo, fecha, km, taller, coste_cent, descripcion, origen)
                  VALUES ($1, 'revision', '2026-06-01', 10000, 'Taller de Prueba', 12000, 'Revisión de los 10.000', 'manual'),
                         ($1, 'aceite', '2026-09-01', 12000, 'Taller de Prueba', 4500, 'Cambio de aceite', 'manual')`, [v.id]);
  const fechaCita = sumarDias(calendario.hoy(), 10);
  await consulta(`INSERT INTO taller_cita (vehiculo_id, matricula, fecha, hora, aviso_telefono, fichero)
                  VALUES ($1, '9201PRB', $2, '10:00', '+34600999001', 'citas-secretas.xlsx')`, [v.id, fechaCita]);
  return { v, ana, carla, fechaCita };
}

test('ficha_vehiculo: la ficha con el taller, con su lista blanca', () => conBase(async ({ consulta, fabrica }) => {
  const { fechaCita } = await escenarioFicha(consulta, fabrica);
  const u = await fabrica.usuario({ rol: 'trafico' });
  const r = await ejecutar('ficha_vehiculo', { matricula: '9201 prb', ultimos_mantenimientos: 1 }, quienCon(u, ['/vehiculos', '/taller']));

  assert.equal(r.matricula, '9201PRB');
  assert.equal(r.sede, 'madrid');
  assert.equal(r.anio, 2022);
  assert.deepEqual(r.estado, { etiqueta: 'Operativo', operativo: true });
  assert.equal(r.dadoDeBajaEl, null);
  assert.deepEqual(r.historialEstado, [
    { etiqueta: 'Operativo', desde: '2026-12-01', hasta: null },
    { etiqueta: 'En taller', desde: '2026-11-01', hasta: '2026-11-30' },
  ]);
  assert.equal(r.itv.caduca, '2027-03-15', 'el DATE sin correrse un día');
  assert.equal(r.seguro.caduca, '2026-12-01');
  assert.ok(r.seguro.dias < 0, 'caducado');
  assert.equal(r.seguro.aseguradora, 'Aseguradora de Prueba');
  assert.deepEqual(r.piezas, { enMalEstado: 1, paraCambiar: 1 });
  assert.equal(r.conMapon, true);
  assert.deepEqual(r.titulares.map(x => [x.rol, x.turno, x.desde]), [['fijo', 'Día', '2026-10-01'], ['correturnos', 'Día', '2026-10-05']]);
  assert.match(r.titulares[0].conductor, /ANA/);
  assert.equal(r.plazasLibres, 4);

  // El taller: el odómetro bueno y la revisión apuntada a mano.
  assert.equal(r.taller.odometroKm, 24000);
  assert.equal(r.taller.odometroFuente, 'can');
  assert.deepEqual(r.taller.ultimaRevision, { km: 10000, fecha: '2026-06-01', taller: 'Taller de Prueba' });
  assert.equal(r.taller.kmDesdeLaRevision, 14000);
  assert.equal(r.taller.kmQueQuedan, 1000);
  assert.equal(r.taller.semaforo, 'pronto');
  assert.equal(r.taller.semaforoTexto, 'A punto');
  assert.equal(r.citasPendientes.length, 1);
  assert.equal(r.citasPendientes[0].fecha, fechaCita);
  assert.equal(r.citasPendientes[0].hora, '10:00');

  // Los mantenimientos: el último, y que hay más.
  assert.equal(r.mantenimientos.total, 2);
  assert.equal(r.mantenimientos.recortada, true);
  assert.deepEqual(r.mantenimientos.filas, [{ fecha: '2026-09-01', km: 12000, tipo: 'Aceite y filtros', origen: 'manual',
    taller: 'Taller de Prueba', descripcion: 'Cambio de aceite', costeSinIva: 45 }]);

  const texto = JSON.stringify(r);
  for (const x of ['NOTA SECRETA', 'OBSERVACION SECRETA', '600999001', '424242', 'citas-secretas', 'conductor_id', 'conductorId',
    'Hola ', 'km_gps', 'km_odometro', 'vehiculo_id', '"id"']) {
    assert.ok(!texto.includes(x), `no sale «${x}»`);
  }
}));

test('ficha_vehiculo: con quien lo lleva el día de la cita, sin su teléfono', () => conBase(async ({ consulta, fabrica }) => {
  await escenarioFicha(consulta, fabrica);
  const u = await fabrica.usuario();
  const r = await ejecutar('ficha_vehiculo', { matricula: '9201PRB' }, quienCon(u, ['/vehiculos', '/taller']));
  const cita = r.citasPendientes[0];
  // El planificador dice quién lo lleva ese día (la fija de día, a las 10:00).
  assert.ok(cita.lleva, 'con responsable');
  assert.match(cita.lleva.nombre, /ANA/);
  assert.equal(cita.lleva.rol, 'fijo');
  assert.deepEqual(Object.keys(cita.lleva).sort(), ['nombre', 'rol']);
  assert.equal(r.mantenimientos.filas.length, 2, 'cinco por defecto: salen los dos');
}));

test('ficha_vehiculo: sin la llave de Mantenimientos no hay semáforo ni citas', () => conBase(async ({ consulta, fabrica }) => {
  await escenarioFicha(consulta, fabrica);
  const u = await fabrica.usuario();
  const r = await ejecutar('ficha_vehiculo', { matricula: '9201PRB', ultimos_mantenimientos: 0 }, quienCon(u, ['/vehiculos']));
  assert.equal(r.taller, null);
  assert.deepEqual(r.citasPendientes, []);
  assert.ok(r.notas.some(n => /Sin la llave de Mantenimientos/.test(n)));
  assert.deepEqual(r.mantenimientos.filas, []);
  assert.equal(r.mantenimientos.total, 2);
}));

test('ficha_vehiculo: Barcelona, solo para quien la ve; y su «Baja» de convención no es una baja', () => conBase(async ({ consulta, fabrica }) => {
  const vb = await fabrica.vehiculo({ matricula: '9202PRB', estado: 'B', sede: 'barcelona', desde: '2026-10-01' });
  await consulta(`UPDATE vehiculo SET itv_caduca = '2027-01-31' WHERE id = $1`, [vb.id]);
  const u = await fabrica.usuario();

  // Quien solo ve Madrid: como si no existiera.
  await assert.rejects(ejecutar('ficha_vehiculo', { matricula: '9202PRB' }, quienCon(u, ['/vehiculos'])),
    e => e.paraLaIA === true && /no está en Vehículos/.test(e.message) && !/Barcelona/.test(e.message));

  for (const quien of [quienCon(u, ['/vehiculos', '/vehiculos/sedes']), quienCon(u, [], { accesoTotal: true, rol: 'desarrollador' })]) {
    const r = await ejecutar('ficha_vehiculo', { matricula: '9202PRB' }, quien);
    assert.equal(r.sede, 'barcelona');
    assert.equal(r.estado, null, 'la «B» de la sede no es su estado');
    assert.equal(r.dadoDeBajaEl, null);
    assert.deepEqual(r.historialEstado, []);
    assert.ok(r.notas.some(n => /convención de la sede/.test(n)));
    assert.equal(r.itv.caduca, '2027-01-31');
    // Su Mantenimientos no lleva llave: el semáforo sale (sin datos, que no tiene odómetro).
    assert.ok(r.taller, 'con la sección del taller de su sede');
    assert.equal(r.taller.semaforo, 'sin_dato');
  }
}));

test('ficha_vehiculo: con una ficha viva y otra de baja manda la viva; de baja, sin taller; y la que no existe', () => conBase(async ({ consulta, fabrica }) => {
  const vieja = await fabrica.vehiculo({ matricula: '9203PRB', marcaModelo: 'Coche viejo' });
  await consulta(`UPDATE vehiculo SET baja_at = '2026-05-01' WHERE id = $1`, [vieja.id]);
  await fabrica.vehiculo({ matricula: '9203PRB', marcaModelo: 'Coche nuevo' });
  const solo = await fabrica.vehiculo({ matricula: '9204PRB' });
  await consulta(`UPDATE vehiculo SET baja_at = '2026-05-01' WHERE id = $1`, [solo.id]);
  const u = await fabrica.usuario();
  const quien = quienCon(u, ['/vehiculos', '/taller']);

  const r = await ejecutar('ficha_vehiculo', { matricula: '9203PRB' }, quien);
  assert.equal(r.modelo, 'Coche nuevo');
  assert.equal(r.dadoDeBajaEl, null);
  assert.ok(r.notas.some(n => /2 fichas con esta matrícula: sale la viva/.test(n)));

  const b = await ejecutar('ficha_vehiculo', { matricula: '9204PRB' }, quien);
  assert.equal(b.dadoDeBajaEl, '2026-05-01');
  assert.equal(b.taller, null);
  assert.ok(b.notas.some(n => /Dado de baja/.test(n)));

  await assert.rejects(ejecutar('ficha_vehiculo', { matricula: '0000PRB' }, quien), e => e.paraLaIA === true && /no está en Vehículos/.test(e.message));
  await assert.rejects(ejecutar('ficha_vehiculo', { matricula: '9-2-' }, quien), e => e.paraLaIA === true && /matrícula entera/.test(e.message));
}));
