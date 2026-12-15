// ============================================================
// LA IA DEL ERP: LAS HERRAMIENTAS QUE CAMBIAN LA FLOTA (MCP, etapa 2, 15/12/2026)
// ============================================================
// Cada herramienta, llamada como la llama el núcleo: `preparar` en SOLO LECTURA
// (la guarda caza cualquier escritura escondida) y `ejecutar` después, con los
// datos pasados por JSON como los guarda ia_propuesta y la persona como autor.
// Se prueba lo que cada una comprueba antes de enseñar el resumen, que al
// hacerse escribe lo mismo que su pantalla firmado con la persona, los casos
// sin permiso y que NADA sale de verdad: las órdenes a Mapon (puertas y relé del
// motor) llegan hasta el cortafuegos de MODO_PRUEBAS y ahí se quedan.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db y fija MODO_PRUEBAS=1
const { test } = require('node:test');
const assert = require('node:assert/strict');

const familia = require('../modules/IA/herramientas/flota_cambios');
const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const mapon = require('../services/mapon');
const fichaje = require('../services/fichaje');
const modoPruebas = require('../services/modoPruebas');
const puertasBot = require('../services/puertasBot');
const registroPuertas = require('../services/repo/puertas');
const { hoyMadrid } = require('../modules/IA/herramientas/apoyo');

const h = nombre => familia.find(x => x.nombre === nombre);

/** Un `quien` como el del núcleo: la misma regla que sesion.controlAcceso. */
function quienCon(u, claves = [], { accesoTotal = false, rol = 'oficina' } = {}) {
  const mias = new Set(claves);
  return Object.freeze({
    usuarioId: Number(u.id), nombre: `${u.nombre} ${u.apellidos || ''}`.trim(), rol, accesoTotal,
    puede(path, metodo = 'GET') {
      if (accesoTotal) return true;
      const clave = permisos.claveDeRuta(path, metodo);
      return !clave || mias.has(clave);
    },
  });
}

/** Una persona de oficina con esas llaves de verdad en la base (las leen los servicios). */
async function persona(consulta, fabrica, claves = [], { rol = 'oficina', nombre } = {}) {
  const u = await fabrica.usuario({ rol, nombre });
  for (const c of claves) await consulta('INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)', [u.id, c]);
  permisos.invalidar(u.id);
  return quienCon(u, claves, { rol, accesoTotal: ['superadmin', 'desarrollador'].includes(rol) });
}

const preparar = (nombre, args, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h(nombre).preparar(args, quien));
const ejecutar = (nombre, datos, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba' }, () => h(nombre).ejecutar(JSON.parse(JSON.stringify(datos)), quien));
/** Preparar y hacer, como el camino entero sin el núcleo. */
async function hacer(nombre, args, quien) {
  const p = await preparar(nombre, args, quien);
  return { p, r: await ejecutar(nombre, p.datos, quien) };
}

/** Un fallo legible para la IA, con ese texto. */
const falla = re => e => { assert.equal(e.paraLaIA, true, `debería ser un fallo legible: ${e.message}`); assert.match(e.message, re); return true; };

/** Día y hora de Madrid de un instante. */
function madrid(d) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  }).formatToParts(d).map(x => [x.type, x.value]));
  return { dia: `${p.year}-${p.month}-${p.day}`, hora: `${p.hour}:${p.minute}` };
}
const sumarDias = (iso, n) => new Date(Date.parse(`${iso}T12:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const dmy = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/**
 * Mapon «configurado» y un fetch que apunta todo lo que llegaría a internet,
 * con el cortafuegos de MODO_PRUEBAS delante (el mismo que instala app.js). El
 * catálogo de comandos (un GET) lo contesta el espía; lo que ESCRIBE en Mapon
 * no debe llegarle nunca: lo frena el cortafuegos.
 */
function maponDePrueba(t) {
  const orig = { fetch: global.fetch, configurado: mapon.configurado };
  const salidas = [];
  global.fetch = async (url, op = {}) => {
    salidas.push({ url: String(url), metodo: String(op.method || 'GET').toUpperCase() });
    if (/unit_commands\/get_available/.test(String(url))) {
      return new Response(JSON.stringify({ data: ['open_doors', 'close_doors'] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`No debería salir esta petición: ${url}`);
  };
  modoPruebas.instalarCortafuegos();
  mapon.configurado = () => true;
  const antes = modoPruebas.estado().bloqueos;
  t.after(() => { global.fetch = orig.fetch; mapon.configurado = orig.configurado; });
  return { salidas, frenadas: () => modoPruebas.estado().ultimos.slice(0, modoPruebas.estado().bloqueos - antes) };
}

/** Cambia una función de un módulo durante el test. */
function cambiar(t, objeto, nombre, fn) {
  const orig = objeto[nombre];
  objeto[nombre] = fn;
  t.after(() => { objeto[nombre] = orig; });
}

// ── El catálogo ─────────────────────────────────────────────────────────────

test('el catálogo: todas las que cambian algo preparan, dicen que hay que confirmar y piden la llave de escribir de su pantalla', () => {
  const escriben = familia.filter(x => x.escribe);
  assert.equal(escriben.length, 16);
  for (const x of escriben) {
    assert.equal(typeof x.preparar, 'function', x.nombre);
    assert.match(x.descripcion, /Prepara el cambio: no se hace hasta que la persona lo confirma\./, x.nombre);
    assert.notEqual(x.ruta[0], 'GET', `${x.nombre} lleva la ruta de escribir de su pantalla`);
  }
  const clave = x => permisos.claveDeRuta(x.ruta[1], x.ruta[0]);
  assert.equal(clave(h('abrir_cerrar_puertas')), '/puertas');
  assert.equal(clave(h('soltar_motor')), '/bloqueo-motor/soltar');
  assert.equal(clave(h('cerrar_turno_de_coche')), '/bloqueo-motor/soltar');
  assert.equal(clave(h('apuntar_mantenimiento')), '/taller/apuntar');
  assert.equal(clave(h('cambiar_intervalo_revision')), '/taller/apuntar');
  assert.equal(clave(h('anclar_odometro')), '/taller/apuntar');
  assert.equal(clave(h('mover_inventario')), '/inventario/mover');
  assert.equal(clave(h('cambiar_estado_coche')), '/vehiculos');
  // Las citas resuelven a '/taller' (mirar): por eso llevan puedeUsar con la de apuntar.
  assert.equal(clave(h('poner_cita_taller')), '/taller');
  const soloMira = quienCon({ id: 1, nombre: 'Mira' }, ['/taller']);
  const apunta = quienCon({ id: 2, nombre: 'Apunta' }, ['/taller', '/taller/apuntar']);
  assert.equal(h('poner_cita_taller').puedeUsar(soloMira), false);
  assert.equal(h('cambiar_estado_cita_taller').puedeUsar(soloMira), false);
  assert.equal(h('poner_cita_taller').puedeUsar(apunta), true);
  // Puertas: el desarrollador por su rol; los demás, con la llave.
  assert.equal(h('abrir_cerrar_puertas').puedeUsar(quienCon({ id: 3, nombre: 'Dev' }, [], { rol: 'desarrollador', accesoTotal: true })), true);
  assert.equal(h('abrir_cerrar_puertas').puedeUsar(quienCon({ id: 4, nombre: 'Sin' }, ['/vehiculos'])), false);
  assert.equal(h('abrir_cerrar_puertas').puedeUsar(quienCon({ id: 5, nombre: 'Con' }, ['/puertas'])), true);
  // Sin la llave de soltar, el núcleo ni la ofrece.
  const s = h('soltar_motor');
  assert.equal(quienCon({ id: 6, nombre: 'Mira' }, ['/bloqueo-motor']).puede(s.ruta[1], s.ruta[0]), false);
  assert.equal(quienCon({ id: 7, nombre: 'Suelta' }, ['/bloqueo-motor', '/bloqueo-motor/soltar']).puede(s.ruta[1], s.ruta[0]), true);
});

// ── Puertas ─────────────────────────────────────────────────────────────────

test('abrir puertas: la regla del servicio (llave dada a mano, el superadmin no por serlo), quién lo lleva y Mapon caído', t => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4101PRB' });
  const sin = await persona(consulta, fabrica, ['/vehiculos']);
  const jefe = await persona(consulta, fabrica, [], { rol: 'superadmin' });
  const con = await persona(consulta, fabrica, ['/puertas'], { nombre: 'Llavera' });

  await assert.rejects(preparar('abrir_cerrar_puertas', { matricula: '4101PRB', accion: 'abrir' }, sin), falla(/permiso de puertas/));
  await assert.rejects(preparar('abrir_cerrar_puertas', { matricula: '4101PRB', accion: 'abrir' }, jefe), falla(/permiso de puertas/),
    'el superadmin no por serlo: una puerta se da persona a persona');
  await assert.rejects(preparar('abrir_cerrar_puertas', { matricula: '9999ZZZ', accion: 'abrir' }, con), falla(/no está en Vehículos/));

  // Alguien lo lleva vinculado: se dice en el resumen.
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, nombre, matricula, inicio, estado)
                  VALUES ('T-IA-P1', '+34600000101', 'ANA PRUEBA', $1, now() - interval '2 hours', 'abierto')`, [v.matricula]);
  const p = await preparar('abrir_cerrar_puertas', { matricula: '4101 prb', accion: 'abrir' }, con);
  assert.equal(p.resumen, 'Abrir las puertas del 4101PRB (lo lleva vinculado ANA PRUEBA): manda la orden al coche por Mapon.');
  assert.ok(p.resumen.length <= 300);
  assert.deepEqual(p.datos, { matricula: '4101PRB', abrir: true });

  // Con Mapon caído no se prepara: la orden no saldría.
  cambiar(t, fichaje, 'maponDisponible', () => false);
  await assert.rejects(preparar('abrir_cerrar_puertas', { matricula: '4101PRB', accion: 'cerrar' }, con), falla(/Mapon no está disponible/));
}));

test('abrir puertas, hecho: la misma orden que la pantalla, apuntada con la persona, y MODO_PRUEBAS la frena antes de Mapon', t => conBase(async ({ consulta, fabrica }) => {
  await fabrica.vehiculo({ matricula: '4102PRB' });
  const con = await persona(consulta, fabrica, ['/puertas'], { nombre: 'Llavera' });
  const red = maponDePrueba(t);
  cambiar(t, mapon, 'unidadPorMatricula', async m => (m === '4102PRB' ? { unitId: 990101, matricula: '4102PRB', otros: [] } : null));
  const apuntes = [];
  cambiar(t, registroPuertas, 'registrar', o => { apuntes.push(o); });
  puertasBot._filas.clear();

  const { p, r } = await hacer('abrir_cerrar_puertas', { matricula: '4102PRB', accion: 'cerrar' }, con);
  assert.match(p.resumen, /^Cerrar las puertas del 4102PRB: manda la orden al coche por Mapon\.$/);
  assert.match(r.hecho, /Mapon ha aceptado la orden/);
  // Lo que salió hacia internet: solo leer el catálogo de comandos. La orden la frenó el cortafuegos.
  assert.deepEqual(red.salidas.map(s => s.metodo), ['GET']);
  assert.ok(red.salidas.every(s => !/execute/.test(s.url)), 'la orden no llega a la red');
  assert.ok(red.frenadas().some(b => b.tipo === 'Mapon' && /POST .*unit_commands\/execute/.test(b.detalle)), 'MODO_PRUEBAS frenó la orden');
  // Apuntada como la de la pantalla: «ERP · nombre» y el equipo usado.
  assert.equal(apuntes.length, 1);
  assert.equal(apuntes[0].conductor, `ERP · ${con.nombre}`);
  assert.equal(apuntes[0].telefono, `erp:${con.usuarioId}`);
  assert.equal(apuntes[0].comando, 'close_doors');
  assert.equal(JSON.parse(apuntes[0].respuesta).simulado, true);
}));

test('abrir puertas: si Mapon no acepta la orden, el cambio no queda hecho (falla con el porqué)', t => conBase(async ({ consulta, fabrica }) => {
  await fabrica.vehiculo({ matricula: '4103PRB' });
  const dev = await persona(consulta, fabrica, [], { rol: 'desarrollador' });
  cambiar(t, puertasBot, 'ejecutar', async () => ({ ok: false, motivo: 'no-llega' }));
  const p = await preparar('abrir_cerrar_puertas', { matricula: '4103PRB', accion: 'abrir' }, dev);
  await assert.rejects(ejecutar('abrir_cerrar_puertas', p.datos, dev), falla(/no ha recibido la orden de abrir/));
}));

// ── El motor ────────────────────────────────────────────────────────────────

test('soltar el motor: el libro del coche, el motivo, Barcelona no; al hacerlo, la orden la frena MODO_PRUEBAS y queda firmada', t => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4201PRB' });
  await fabrica.vehiculo({ matricula: '4202PRB', sede: 'barcelona', estado: 'B' });
  const trafico = await persona(consulta, fabrica, ['/bloqueo-motor', '/bloqueo-motor/soltar'], { nombre: 'Trafico' });
  await consulta(`INSERT INTO fichaje_orden_motor (matricula, unit_id, accion, motivo, hecho, respuesta, creado_at)
                  VALUES ($1, '990201', 'bloquear', 'Terminó su turno', true, 'cortado', now() - interval '5 hours')`, [v.matricula]);

  await assert.rejects(preparar('soltar_motor', { matricula: '4202PRB', motivo: 'se queda en el taller' }, trafico), falla(/es de Barcelona/));
  await assert.rejects(preparar('soltar_motor', { matricula: '4209PRB', motivo: 'se queda en el taller' }, trafico), falla(/no está en Vehículos/));

  const p = await preparar('soltar_motor', { matricula: '4201PRB', motivo: 'Se queda en el taller de Getafe' }, trafico);
  assert.equal(p.resumen, 'Soltar el motor del 4201PRB (motivo: «Se queda en el taller de Getafe»): manda a Mapon la orden de liberar el corte '
    + 'y el coche sale del ciclo de bloqueo hasta que alguien empiece y termine un turno en él.');
  assert.match(p.detalle.ultimaOrden, /^Motor bloqueado el .* \(el conductor\)$/);

  // En turno, como en la pantalla, no se suelta: su motor ya está suelto.
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, nombre, matricula, inicio, estado)
                  VALUES ('T-IA-M1', '+34600000201', 'EVA PRUEBA', $1, now() - interval '1 hour', 'abierto')`, [v.matricula]);
  await assert.rejects(preparar('soltar_motor', { matricula: '4201PRB', motivo: 'taller' }, trafico), falla(/EVA PRUEBA tiene el 4201PRB en turno .*cerrar_turno_de_coche/));
  await consulta(`DELETE FROM fichaje_turno WHERE referencia = 'T-IA-M1'`);

  // Al hacerlo: el relé está cortado según Mapon (de mentira) y la orden de
  // soltarlo va por la API de verdad hasta el cortafuegos.
  const red = maponDePrueba(t);
  cambiar(t, mapon, 'unidadPorMatricula', async m => (m === '4201PRB' ? { unitId: '990201', matricula: '4201PRB' } : null));
  cambiar(t, mapon, 'relesDeUnidad', async () => ({
    unitId: '990201', matricula: '4201PRB', enMarcha: false, velocidad: 0,
    reles: [{ relay_id: 1, tipo: 'engine_block', habilitado: true, estado: fichaje.RELE_BLOQUEADO }],
  }));
  const ordenes = [];
  const cambiarRele = mapon.cambiarRele;
  cambiar(t, mapon, 'cambiarReleConfirmado', async o => { ordenes.push(o); await cambiarRele(o); return { ok: true, confirmado: true }; });

  const r = await ejecutar('soltar_motor', p.datos, trafico);
  assert.match(r.hecho, /Motor del 4201PRB suelto/);
  assert.equal(ordenes.length, 1);
  assert.equal(ordenes[0].estado, Number(process.env.FICHAJE_RELE_LIBRE ?? 0));
  assert.equal(red.salidas.length, 0, 'nada llegó a la red');
  assert.ok(red.frenadas().some(b => b.tipo === 'Mapon' && /change_relay/.test(b.detalle)), 'MODO_PRUEBAS frenó el cambio de relé');
  const [o] = (await consulta(`SELECT accion, hecho, motivo, usuario_id FROM fichaje_orden_motor WHERE matricula = $1 ORDER BY id DESC LIMIT 1`, [v.matricula])).rows;
  assert.deepEqual([o.accion, o.hecho, o.motivo, Number(o.usuario_id)], ['soltar', true, 'Se queda en el taller de Getafe', trafico.usuarioId]);
}));

test('soltar el motor: si Mapon no lo suelta, el cambio queda fallido con el porqué', t => conBase(async ({ consulta, fabrica }) => {
  await fabrica.vehiculo({ matricula: '4203PRB' });
  const trafico = await persona(consulta, fabrica, ['/bloqueo-motor', '/bloqueo-motor/soltar']);
  const p = await preparar('soltar_motor', { matricula: '4203PRB', motivo: 'taller' }, trafico);
  cambiar(t, mapon, 'unidadPorMatricula', async () => null);
  await assert.rejects(ejecutar('soltar_motor', p.datos, trafico), falla(/no está en Mapon/));
}));

test('cerrar el turno olvidado: las reglas de la entrega, sin tocar el motor, y el turno que se enseñó es el que se cierra', t => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4301PRB' });
  const trafico = await persona(consulta, fabrica, ['/bloqueo-motor', '/bloqueo-motor/soltar'], { nombre: 'Trafico' });
  const inicio = new Date(Date.now() - 10 * 3600e3);
  const entrega = madrid(new Date(Date.now() - 3600e3));
  const antesDeEmpezar = madrid(new Date(Date.now() - 11 * 3600e3));
  const futura = madrid(new Date(Date.now() + 3 * 3600e3));
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, nombre, matricula, inicio, estado)
                  VALUES ('T-IA-C1', '+34600000301', 'MARCOS PRUEBA', $1, $2, 'abierto')`, [v.matricula, inicio]);

  const args = { matricula: '4301PRB', motivo: 'Se olvidó al entregarlo al compañero' };
  await assert.rejects(preparar('cerrar_turno_de_coche', { ...args, ...futura }, trafico), falla(/no puede ser en el futuro/));
  await assert.rejects(preparar('cerrar_turno_de_coche', { ...args, ...antesDeEmpezar }, trafico), falla(/la entrega tiene que ser después/));
  await assert.rejects(preparar('cerrar_turno_de_coche', { ...args, matricula: '4309PRB', ...entrega }, trafico), falla(/Nadie tiene un turno abierto/));

  const p = await preparar('cerrar_turno_de_coche', { ...args, ...entrega }, trafico);
  assert.match(p.resumen, new RegExp(`^Cerrar el turno de MARCOS PRUEBA en el 4301PRB a las ${entrega.hora} del ${dmy(entrega.dia)} \\(lo empezó el .*\\), sin tocar el motor, y quitarlo como conductor del coche en Mapon\\.$`));
  assert.ok(p.resumen.length <= 300);

  // Entre preparar y confirmar, el turno cambió: no se cierra el de otro.
  await consulta(`UPDATE fichaje_turno SET estado = 'cerrado', fin = now() WHERE referencia = 'T-IA-C1'`);
  await consulta(`INSERT INTO fichaje_turno (referencia, telefono, nombre, matricula, inicio, estado)
                  VALUES ('T-IA-C2', '+34600000302', 'LUIS PRUEBA', $1, now() - interval '3 hours', 'abierto')`, [v.matricula]);
  await assert.rejects(ejecutar('cerrar_turno_de_coche', p.datos, trafico), falla(/ya no es el de MARCOS PRUEBA \(ahora lo tiene LUIS PRUEBA\)/));
  assert.equal((await consulta(`SELECT estado FROM fichaje_turno WHERE referencia = 'T-IA-C2'`)).rows[0].estado, 'abierto');

  // El de verdad: se cierra a la hora de la entrega, auto-cerrado, con la nota.
  await consulta(`UPDATE fichaje_turno SET estado = 'cerrado', fin = now() WHERE referencia = 'T-IA-C2'`);
  await consulta(`UPDATE fichaje_turno SET estado = 'abierto', fin = NULL WHERE referencia = 'T-IA-C1'`);
  const motor = [];
  cambiar(t, mapon, 'cambiarReleConfirmado', async o => { motor.push(o); return { confirmado: true }; });
  const r = await ejecutar('cerrar_turno_de_coche', p.datos, trafico);
  assert.match(r.hecho, /Turno de MARCOS PRUEBA en el 4301PRB cerrado/);
  const [f] = (await consulta(`SELECT estado, notas, to_char(fin AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS fin FROM fichaje_turno WHERE referencia = 'T-IA-C1'`)).rows;
  assert.equal(f.estado, 'auto-cerrado');
  assert.equal(f.fin, `${entrega.dia} ${entrega.hora}`);
  assert.match(f.notas, new RegExp(`Cerrado desde el ERP por ${trafico.nombre}: Se olvidó al entregarlo al compañero \\(el motor no se toca\\)`));
  assert.equal(motor.length, 0, 'el motor no se toca');
}));

// ── Vehículos ───────────────────────────────────────────────────────────────

test('cambiar el estado del coche: lo que cambia en el cuadrante, las sedes que ve la persona y el historial firmado', () => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4401PRB' });
  await fabrica.vehiculo({ matricula: '4402PRB', sede: 'barcelona', estado: 'B' });
  const madrid = await persona(consulta, fabrica, ['/vehiculos'], { nombre: 'Madrid' });
  const dos = await persona(consulta, fabrica, ['/vehiculos', '/vehiculos/sedes'], { nombre: 'Dos' });

  await assert.rejects(preparar('cambiar_estado_coche', { matricula: '4401PRB', estado: 'Operativo' }, madrid), falla(/ya está «Operativo»/));
  await assert.rejects(preparar('cambiar_estado_coche', { matricula: '4401PRB', estado: 'Volando' }, madrid), falla(/no es un estado de coche.*X \(En taller\)/));
  await assert.rejects(preparar('cambiar_estado_coche', { matricula: '4402PRB', estado: 'O' }, madrid), falla(/no está en Vehículos \(con tus permisos ves la flota de Madrid\)/));

  const b = await preparar('cambiar_estado_coche', { matricula: '4402PRB', estado: 'O' }, dos);
  assert.match(b.resumen, /OJO: es de Barcelona y saldrá en el cuadrante de Madrid/);

  const { p, r } = await hacer('cambiar_estado_coche', { matricula: '4401 PRB', estado: 'en taller' }, madrid);
  assert.equal(p.resumen, 'Cambiar el estado del 4401PRB de «Operativo» a «En taller»: deja de salir en el cuadrante y la cobertura.');
  assert.equal(r.hecho, 'El 4401PRB está ahora «En taller».');
  const [x] = (await consulta('SELECT estado_operativo FROM vehiculo WHERE id = $1', [v.id])).rows;
  assert.equal(x.estado_operativo, 'X');
  const hist = (await consulta('SELECT estado_codigo, usuario_id, hasta FROM vehiculo_estado_hist WHERE vehiculo_id = $1 ORDER BY id', [v.id])).rows;
  assert.equal(hist.length, 2);
  assert.notEqual(hist[0].hasta, null, 'la vigencia anterior se cierra');
  assert.deepEqual([hist[1].estado_codigo, Number(hist[1].usuario_id), hist[1].hasta], ['X', madrid.usuarioId, null]);
}));

// ── Mantenimientos ──────────────────────────────────────────────────────────

test('apuntar un mantenimiento: la llave de apuntar, el km contra el odómetro y la revisión que pone a cero el semáforo', () => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4501PRB' });
  const bcn = await fabrica.vehiculo({ matricula: '4502PRB', sede: 'barcelona', estado: 'B' });
  await consulta('UPDATE vehiculo SET km_odometro_m = 100000000, km_odometro_at = now() WHERE id = $1', [v.id]);
  const mira = await persona(consulta, fabrica, ['/taller']);
  const taller = await persona(consulta, fabrica, ['/taller', '/taller/apuntar'], { nombre: 'Taller' });

  await assert.rejects(preparar('apuntar_mantenimiento', { matricula: '4501PRB', tipo: 'revision', km: 99000 }, mira), falla(/No tienes permiso para apuntar/));
  await assert.rejects(preparar('apuntar_mantenimiento', { matricula: '4501PRB', tipo: 'revision' }, taller), falla(/al menos el km o la fecha/));
  await assert.rejects(preparar('apuntar_mantenimiento', { matricula: '4501PRB', tipo: 'revision', km: 150000 }, taller), falla(/marca 100\.000 km y estás apuntando 150\.000/));

  const hoy = hoyMadrid();
  const { p, r } = await hacer('apuntar_mantenimiento',
    { matricula: '4501PRB', tipo: 'revision', km: 99500, fecha: hoy, taller: 'Taller Prueba', coste: 1234.5, descripcion: 'Aceite y filtros' }, taller);
  assert.equal(p.resumen, `Apuntar en el 4501PRB una revisión del ${dmy(hoy)} a 99.500 km (Taller Prueba, 1.234,50 €): cuenta como última revisión y pone a cero el semáforo de km.`);
  const [m] = (await consulta('SELECT tipo, km, coste_cent, taller, usuario_id, origen, to_char(fecha, \'YYYY-MM-DD\') AS fecha FROM mantenimiento WHERE id = $1', [r.mantenimientoId])).rows;
  assert.deepEqual([m.tipo, Number(m.km), Number(m.coste_cent), m.taller, Number(m.usuario_id), m.origen, m.fecha],
    ['revision', 99500, 123450, 'Taller Prueba', taller.usuarioId, 'manual', hoy]);

  // Un coche de Barcelona, en su Mantenimientos, con la misma llave.
  const b = await hacer('apuntar_mantenimiento', { matricula: '4502PRB', tipo: 'frenos', fecha: hoy }, taller);
  assert.match(b.p.resumen, /un mantenimiento de «Frenos» .*queda en su historial \(no mueve el semáforo de revisión\)/);
  assert.equal(Number((await consulta('SELECT vehiculo_id FROM mantenimiento WHERE id = $1', [b.r.mantenimientoId])).rows[0].vehiculo_id), Number(bcn.id));
}));

test('el intervalo de revisión y el ancla del odómetro', () => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4601PRB' });
  const can = await fabrica.vehiculo({ matricula: '4602PRB' });
  await consulta('UPDATE vehiculo SET km_odometro_m = 50000000, km_odometro_at = now() WHERE id = $1', [can.id]);
  const taller = await persona(consulta, fabrica, ['/taller', '/taller/apuntar']);

  await assert.rejects(preparar('cambiar_intervalo_revision', { matricula: '4601PRB' }, taller), falla(/una de las dos cosas/));
  await assert.rejects(preparar('cambiar_intervalo_revision', { matricula: '4601PRB', volver_al_general: true }, taller), falla(/ya tiene ese intervalo/));
  const i = await hacer('cambiar_intervalo_revision', { matricula: '4601PRB', km: 20000 }, taller);
  assert.match(i.p.resumen, /^Cambiar el intervalo de revisión del 4601PRB de 15\.000 km \(el general\) a 20\.000 km: /);
  assert.equal(Number((await consulta('SELECT km_revision_cada FROM vehiculo WHERE id = $1', [v.id])).rows[0].km_revision_cada), 20000);
  const g = await hacer('cambiar_intervalo_revision', { matricula: '4601PRB', volver_al_general: true }, taller);
  assert.match(g.p.resumen, /de 20\.000 km a 15\.000 km \(el general de la flota\)/);
  assert.equal((await consulta('SELECT km_revision_cada FROM vehiculo WHERE id = $1', [v.id])).rows[0].km_revision_cada, null);

  await assert.rejects(preparar('anclar_odometro', { matricula: '4602PRB', km: 1000 }, taller), falla(/ya da su odómetro por el CAN/));
  const a = await hacer('anclar_odometro', { matricula: '4601PRB', km: 123456, nota: 'Leído por el taller' }, taller);
  assert.equal(a.p.resumen, 'Anclar el odómetro del 4601PRB en 123.456 km (leído del cuadro): desde ahí el ERP le suma lo que recorra el GPS.');
  const [an] = (await consulta('SELECT km, usuario_id, nota FROM odometro_ancla WHERE vehiculo_id = $1', [v.id])).rows;
  assert.deepEqual([Number(an.km), Number(an.usuario_id), an.nota], [123456, taller.usuarioId, 'Leído por el taller']);
}));

// ── Citas del taller ────────────────────────────────────────────────────────

test('citas del taller: poner (con el aviso que cobra Meta), una por día, anular con motivo y recuperar la anulada; Barcelona solo agenda', () => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4701PRB' });
  await fabrica.vehiculo({ matricula: '4702PRB', sede: 'barcelona', estado: 'B' });
  const taller = await persona(consulta, fabrica, ['/taller', '/taller/apuntar'], { nombre: 'Taller' });
  const mira = await persona(consulta, fabrica, ['/taller']);
  const dia = sumarDias(hoyMadrid(), 5);

  await assert.rejects(preparar('poner_cita_taller', { matricula: '4701PRB', fecha: dia, hora: '09:30' }, mira), falla(/No tienes permiso para apuntar/));
  await assert.rejects(preparar('poner_cita_taller', { matricula: '4701PRB', fecha: sumarDias(hoyMadrid(), -1), hora: '09:30' }, taller), falla(/Ese día ya pasó/));

  const { p, r } = await hacer('poner_cita_taller', { matricula: '4701PRB', fecha: dia, hora: '9.30', nota: 'Revisión de los 15.000' }, taller);
  assert.equal(p.resumen, `Poner cita de taller al 4701PRB el ${dmy(dia)} a las 09:30 («Revisión de los 15.000»): el ${dmy(sumarDias(dia, -2))} `
    + 'el sistema avisará por WhatsApp a quien lo lleve (plantilla que cobra Meta).');
  assert.match(r.hecho, /Cita del 4701PRB puesta/);
  const [c] = (await consulta(`SELECT id, estado, to_char(hora, 'HH24:MI') AS hora, creado_por, aviso_at FROM taller_cita WHERE vehiculo_id = $1`, [v.id])).rows;
  assert.deepEqual([c.estado, c.hora, Number(c.creado_por), c.aviso_at], ['pendiente', '09:30', taller.usuarioId, null], 'nadie avisado todavía');

  await assert.rejects(preparar('poner_cita_taller', { matricula: '4701PRB', fecha: dia, hora: '11:00' }, taller), falla(/ya tiene cita el .* a las 09:30/));
  await assert.rejects(preparar('cambiar_estado_cita_taller', { matricula: '4701PRB', fecha: dia, estado: 'anulada' }, taller), falla(/Di por qué/));
  await assert.rejects(preparar('cambiar_estado_cita_taller', { matricula: '4701PRB', fecha: sumarDias(dia, 1), estado: 'hecha' }, taller), falla(/no tiene cita del taller/));

  const an = await hacer('cambiar_estado_cita_taller', { matricula: '4701PRB', fecha: dia, estado: 'anulada', nota: 'El taller cambia la hora' }, taller);
  assert.equal(an.p.resumen, `Anular la cita del taller del 4701PRB del ${dmy(dia)} a las 09:30 (motivo: «El taller cambia la hora»).`);
  assert.equal((await consulta('SELECT estado FROM taller_cita WHERE id = $1', [c.id])).rows[0].estado, 'anulada');

  const re = await hacer('poner_cita_taller', { matricula: '4701PRB', fecha: dia, hora: '11:00' }, taller);
  assert.match(re.p.resumen, /^Recuperar la cita anulada del 4701PRB el .* a las 11:00/);
  const [c2] = (await consulta(`SELECT estado, to_char(hora, 'HH24:MI') AS hora FROM taller_cita WHERE id = $1`, [c.id])).rows;
  assert.deepEqual([c2.estado, c2.hora], ['pendiente', '11:00']);

  const b = await preparar('poner_cita_taller', { matricula: '4702PRB', fecha: dia, hora: '10:00' }, taller);
  assert.match(b.resumen, /Barcelona: solo agenda, sin avisos\.$/);
}));

// ── Inventario ──────────────────────────────────────────────────────────────

test('el inventario: leerlo, meter, poner en un coche de Madrid (crea su mantenimiento), el stock no baja de cero y el ajuste dice por qué', () => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4801PRB' });
  await fabrica.vehiculo({ matricula: '4802PRB', sede: 'barcelona', estado: 'B' });
  const mueve = await persona(consulta, fabrica, ['/inventario', '/inventario/mover'], { nombre: 'Almacen' });
  const mira = await persona(consulta, fabrica, ['/inventario']);
  const [art] = (await consulta(`INSERT INTO inventario_articulo (codigo, descripcion, categoria, ultimo_precio_cent)
                                 VALUES ('FA-PRB', 'Filtro de aceite de prueba', 'aceite', 350) RETURNING id`)).rows;
  await consulta(`INSERT INTO inventario_movimiento (articulo_id, tipo, cantidad, fecha) VALUES ($1, 'entrada', 5, CURRENT_DATE)`, [art.id]);

  const l = await contexto.correr({ usuarioId: mira.usuarioId, origen: 'ia · prueba', soloLectura: true },
    () => h('inventario_taller').ejecutar({ busca: 'filtro de aceite de prueba', max: 40 }, mira));
  assert.deepEqual(l.articulos.map(a => [a.codigo, a.stock, a.ultimoPrecio]), [['FA-PRB', 5, 3.5]]);

  await assert.rejects(preparar('mover_inventario', { articulo: 'FA-PRB', tipo: 'entrada', cantidad: 1 }, mira), falla(/No tienes permiso para mover/));
  await assert.rejects(preparar('mover_inventario', { articulo: 'FA-PRB', tipo: 'salida', cantidad: 9, matricula: '4801PRB' }, mueve), falla(/Solo hay 5 de/));
  await assert.rejects(preparar('mover_inventario', { articulo: 'FA-PRB', tipo: 'salida', cantidad: 1, matricula: '4802PRB' }, mueve), falla(/flota de Madrid/));
  await assert.rejects(preparar('mover_inventario', { articulo: 'FA-PRB', tipo: 'ajuste', cantidad: -1 }, mueve), falla(/Un ajuste dice por qué/));
  await assert.rejects(preparar('mover_inventario', { articulo: 'NO-EXISTE', tipo: 'entrada', cantidad: 1 }, mueve), falla(/No hay ningún artículo/));

  const s = await hacer('mover_inventario', { articulo: 'fa-prb', tipo: 'salida', cantidad: 2, matricula: '4801 PRB', km: 120000 }, mueve);
  assert.equal(s.p.resumen, `Sacar del almacén 2 × Filtro de aceite de prueba (FA-PRB) y ponerlo en el 4801PRB el ${dmy(hoyMadrid())} a 120.000 km: `
    + 'queda un stock de 3 y se apunta como mantenimiento del coche.');
  assert.equal(s.r.stock, 3);
  const [mant] = (await consulta(`SELECT origen, km, usuario_id FROM mantenimiento WHERE vehiculo_id = $1`, [v.id])).rows;
  assert.deepEqual([mant.origen, Number(mant.km), Number(mant.usuario_id)], ['inventario', 120000, mueve.usuarioId]);

  const e = await hacer('mover_inventario', { articulo: 'FA-PRB', tipo: 'entrada', cantidad: 10, precio: 3.75 }, mueve);
  assert.match(e.p.resumen, /^Meter en el almacén 10 × Filtro de aceite de prueba \(FA-PRB\) a 3,75 € la unidad el .*: el stock pasa de 3 a 13\.$/);
  assert.equal(Number((await consulta('SELECT ultimo_precio_cent FROM inventario_articulo WHERE id = $1', [art.id])).rows[0].ultimo_precio_cent), 375);

  const a = await hacer('mover_inventario', { articulo: 'FA-PRB', tipo: 'ajuste', cantidad: -1.5, notas: 'Recuento' }, mueve);
  assert.match(a.p.resumen, /en -1,5 \(Recuento\): pasa de 13 a 11,5\.$/);
  const movs = (await consulta('SELECT tipo, cantidad::float8 AS c, usuario_id FROM inventario_movimiento WHERE articulo_id = $1 ORDER BY id', [art.id])).rows;
  assert.deepEqual(movs.map(x => [x.tipo, x.c]), [['entrada', 5], ['salida', -2], ['entrada', 10], ['ajuste', -1.5]]);
  assert.ok(movs.slice(1).every(x => Number(x.usuario_id) === mueve.usuarioId), 'firmados con la persona');
}));

// ── Multas ──────────────────────────────────────────────────────────────────

test('multas: subir (las llaves de una persona: el superadmin no por serlo), identificar con evidencia, escalar, por descarte y anular, firmado en el libro', () => conBase(async ({ consulta, fabrica }) => {
  await fabrica.vehiculo({ matricula: '4901PRB' });
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'MULTADA' });
  const daiane = await persona(consulta, fabrica, ['/multas', '/multas/gestionar'], { nombre: 'Gestora' });
  const ignacio = await persona(consulta, fabrica, ['/multas', '/multas/escalado'], { nombre: 'Escalado' });
  const diana = await persona(consulta, fabrica, ['/multas'], { nombre: 'Mira' });
  const jefe = await persona(consulta, fabrica, [], { rol: 'superadmin' });
  const hoy = hoyMadrid();
  const multa = expediente => ({ organismo: 'DGT', expediente, matricula: '4901 PRB', fecha: sumarDias(hoy, -3), hora: '18:30', importe: 200, limite: sumarDias(hoy, 40) });

  // Quién ve cada herramienta (lo que el catálogo puede decir) y quién la usa de verdad (el servicio).
  assert.equal(h('subir_multa').puedeUsar(diana), false);
  assert.equal(h('subir_multa').puedeUsar(daiane), true);
  assert.equal(h('resolver_multa_por_descarte').puedeUsar(daiane), false);
  assert.equal(h('identificar_multa').puedeUsar(ignacio), true);
  await assert.rejects(preparar('subir_multa', multa('PRB-1'), jefe), falla(/llave «Multas · gestionar»/), 'el superadmin solo ve las multas');

  const s = await hacer('subir_multa', multa('PRB-1'), daiane);
  assert.equal(s.p.resumen, `Subir la multa DGT PRB-1 del 4901PRB (${dmy(sumarDias(hoy, -3))} 18:30, 200,00 €), límite ${dmy(sumarDias(hoy, 40))}: `
    + `identificarla antes del ${dmy(s.p.detalle.identificarAntes)}; dudosa: el ERP no propone a nadie.`);
  const id1 = s.r.multa_id;
  const [m1] = (await consulta('SELECT estado, matricula, importe::float8 AS importe FROM multa WHERE id = $1', [id1])).rows;
  assert.deepEqual([m1.estado, m1.matricula, m1.importe], ['pendiente', '4901PRB', 200]);
  const libro = (await consulta(`SELECT accion, usuario_id FROM auditoria WHERE tabla = 'multa' AND registro = $1::text ORDER BY id`, [String(id1)])).rows;
  assert.ok(libro.length >= 1 && libro.every(x => Number(x.usuario_id) === daiane.usuarioId), 'el libro la firma con la persona');
  await assert.rejects(preparar('subir_multa', multa('PRB-1'), daiane), falla(/ya está subida/));

  // La lista y la ficha, para elegirla.
  const l = await contexto.correr({ usuarioId: diana.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h('multas_por_resolver').ejecutar({ matricula: '4901PRB' }, diana));
  assert.deepEqual(l.multas.map(x => [x.multa_id, x.expediente, x.estado]), [[id1, 'PRB-1', 'Por identificar']]);
  const f = await contexto.correr({ usuarioId: diana.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h('ver_multa').ejecutar({ multa_id: id1 }, diana));
  assert.equal(f.sugerencia.dudosa, true);

  // Identificar: ANA no era candidata, así que hace falta la evidencia.
  await assert.rejects(preparar('identificar_multa', { multa_id: id1, conductor_id: Number(ana.id) }, ignacio), falla(/llave «Multas · gestionar»/));
  await assert.rejects(preparar('identificar_multa', { multa_id: id1, conductor_id: Number(ana.id) }, daiane), falla(/di por qué es ella/));
  const i = await hacer('identificar_multa', { multa_id: id1, conductor_id: Number(ana.id), evidencia: 'Lo reconoce por escrito' }, daiane);
  assert.match(i.p.resumen, /^Atribuir la multa DGT PRB-1 del 4901PRB .* a MULTADA, ANA \(no era candidata del ERP\): queda identificada y se cierra su tarea del tablero\.$/);
  const [a1] = (await consulta('SELECT estado, conductor_id, resultado, evidencia, atribuida_por FROM multa WHERE id = $1', [id1])).rows;
  assert.deepEqual([a1.estado, Number(a1.conductor_id), a1.resultado, a1.evidencia, Number(a1.atribuida_por)],
    ['atribuida', Number(ana.id), 'identificada', 'Lo reconoce por escrito', daiane.usuarioId]);
  await assert.rejects(preparar('identificar_multa', { multa_id: id1, conductor_id: Number(ana.id), evidencia: 'otra vez' }, daiane), falla(/ya está resuelta/));

  // Escalar y, sin titular en el cuadrante, por descarte no se puede.
  const id2 = (await hacer('subir_multa', multa('PRB-2'), daiane)).r.multa_id;
  await assert.rejects(preparar('escalar_multa', { multa_id: id2, motivo: ' no ' }, daiane), falla(/Di por qué no se puede identificar/));
  const e = await hacer('escalar_multa', { multa_id: id2, motivo: 'Ninguna fuente sabe quién lo llevaba' }, daiane);
  assert.match(e.p.resumen, /^Escalar la multa DGT PRB-2 .*: pasa a quien decide las escaladas\.$/);
  assert.equal((await consulta('SELECT estado FROM multa WHERE id = $1', [id2])).rows[0].estado, 'escalada');
  await assert.rejects(preparar('resolver_multa_por_descarte', { multa_id: id2 }, daiane), falla(/llave «Multas · escaladas»/));
  await assert.rejects(preparar('resolver_multa_por_descarte', { multa_id: id2 }, ignacio), falla(/no tiene un titular en ese turno/));
  const ie = await hacer('identificar_multa', { multa_id: id2, conductor_id: Number(ana.id), evidencia: 'Decidido por dirección' }, ignacio);
  assert.match(ie.r.hecho, /atribuida a MULTADA, ANA/);

  // Anular, con motivo; una anulada no se anula dos veces.
  const id3 = (await hacer('subir_multa', multa('PRB-3'), daiane)).r.multa_id;
  const an = await hacer('anular_multa', { multa_id: id3, motivo: 'Subida por error' }, daiane);
  assert.match(an.p.resumen, /^Anular la multa DGT PRB-3 .*, ahora «por identificar» \(motivo: «Subida por error»\)\.$/);
  assert.equal((await consulta('SELECT estado FROM multa WHERE id = $1', [id3])).rows[0].estado, 'anulada');
  await assert.rejects(preparar('anular_multa', { multa_id: id3, motivo: 'otra vez' }, daiane), falla(/Ya está anulada/));
}));

test('avisar de una cita por WhatsApp: a quien lo lleva según el planificador, MODO_PRUEBAS frena el envío, y si cambia la persona no se manda', t => conBase(async ({ consulta, fabrica }) => {
  const v = await fabrica.vehiculo({ matricula: '4703PRB' });
  const ana = await fabrica.conductor({ nombre: 'ANA', apellidos: 'CITADA' });
  const beto = await fabrica.conductor({ nombre: 'BETO', apellidos: 'CITADO' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600470301', 'manual', TRUE)`, [ana.id]);
  const plaza = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  const asig = (await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3) RETURNING id', [plaza.id, ana.id, '2026-10-01'])).rows[0];
  const taller = await persona(consulta, fabrica, ['/taller', '/taller/apuntar'], { nombre: 'Taller' });
  const manana = sumarDias(hoyMadrid(), 1);
  await hacer('poner_cita_taller', { matricula: '4703PRB', fecha: manana, hora: '10:00' }, taller);

  const p = await preparar('avisar_cita_taller', { matricula: '4703PRB', fecha: manana }, taller);
  assert.equal(p.resumen, `Avisar por WhatsApp a ANA CITADA (lo lleva en ese turno) de la cita del taller del 4703PRB del ${dmy(manana)} a las 10:00, `
    + 'con la plantilla de la cita (la cobra Meta).');

  // El envío de verdad va hasta el cortafuegos de MODO_PRUEBAS: a Meta no sale nada.
  const red = maponDePrueba(t);
  const r = await ejecutar('avisar_cita_taller', p.datos, taller);
  assert.match(r.hecho, /mandado por WhatsApp a ANA CITADA/);
  assert.equal(red.salidas.length, 0, 'nada llegó a la red');
  assert.ok(red.frenadas().some(b => b.tipo === 'WhatsApp' && /\+?34600470301/.test(b.detalle)), 'MODO_PRUEBAS frenó el WhatsApp');
  const [c] = (await consulta('SELECT aviso_via, aviso_conductor_id, aviso_por FROM taller_cita WHERE vehiculo_id = $1', [v.id])).rows;
  assert.deepEqual([c.aviso_via, Number(c.aviso_conductor_id), Number(c.aviso_por)], ['whatsapp', Number(ana.id), taller.usuarioId]);

  // Entre preparar y confirmar el planificador pone a otro: no se avisa a nadie.
  const otra = await preparar('avisar_cita_taller', { matricula: '4703PRB', fecha: manana }, taller);
  assert.match(otra.detalle.avisos.join(' '), /Ya se avisó/);
  await consulta('UPDATE asignacion SET hasta = $2 WHERE id = $1', [asig.id, hoyMadrid()]);
  await consulta('INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, $3)', [plaza.id, beto.id, manana]);
  await assert.rejects(ejecutar('avisar_cita_taller', otra.datos, taller), falla(/Ahora el coche lo lleva BETO CITADO .*no ANA CITADA: no se ha avisado/));
}));
