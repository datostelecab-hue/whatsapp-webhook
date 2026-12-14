// ============================================================
// LA IA · PERSONAS: buscar_persona y ficha_conductor (14/12/2026)
// ============================================================
// Las dos primeras herramientas del servidor MCP: encontrar a alguien de la
// plantilla (Madrid y Barcelona) y leer su ficha de hoy. Lo que se prueba:
// que encuentra por cada pista, que devuelve candidatos y no elige, que las
// bajas van detrás y «sin contrato» no es «baja», que la de pruebas y la
// centinela no son personas, que cada sede se lee por lo suyo, y sobre todo la
// LISTA BLANCA: lo que no debe salir (IBAN, NAF, domicilio, nacimiento,
// motivos, uuid de BOLT…) no sale. Todo corre como lo hará el núcleo: dentro
// de un contexto en solo lectura, así una escritura escondida revienta aquí.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-ia-personas';

const contexto = require('../services/contexto');
const permisos = require('../services/permisos');
const cripto = require('../services/cripto');
const herramientas = require('../modules/IA/herramientas/personas');

const buscar = herramientas.find(x => x.nombre === 'buscar_persona');
const ficha = herramientas.find(x => x.nombre === 'ficha_conductor');

const HOY = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
const masDias = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

/**
 * Un `quien` como el que monta el núcleo: `puede` con la misma regla que
 * sesion.controlAcceso (acceso total, ruta sin llave, o la llave de la ruta).
 * `negadas`: rutas que se le niegan a mano, para probar una llave separada.
 */
function quienDe(u, { claves = ['/plantilla'], accesoTotal = false, negadas = [] } = {}) {
  return {
    usuarioId: u.id, nombre: `${u.nombre} ${u.apellidos}`, rol: 'oficina', accesoTotal,
    puede(path, metodo = 'GET') {
      if (negadas.includes(path)) return false;
      if (accesoTotal) return true;
      const clave = permisos.claveDeRuta(path, metodo);
      return !clave || claves.includes(clave);
    },
  };
}

/** Ejecuta una herramienta como el núcleo: con el contexto de la IA en solo lectura. */
const corre = (h, args, quien) =>
  contexto.correr({ usuarioId: quien.usuarioId, origen: 'ia · prueba', soloLectura: true }, () => h.ejecutar(args, quien));

/** El error que ve la IA: con `paraLaIA` y el mensaje que se espera. */
const paraLaIA = re => e => { assert.equal(e.paraLaIA, true, `debería ser un fallo() para la IA: ${e.message}`); assert.match(e.message, re); return true; };

// ── Fábricas de este fichero (test/apoyo/fabrica.js no se toca) ────────────

const IBAN_DE_MENTIRA = 'ES9121000418450200051332';

/**
 * Una persona de Madrid con TODO lo que la ficha no debe soltar: domicilio,
 * NAF, nacimiento, nacionalidad, contacto de emergencia, observaciones, IBAN,
 * una baja médica con su motivo, una cuenta de BOLT con su uuid, y papeles
 * (uno caducado, otro que caduca en 20 días) con nombre de fichero y notas.
 */
async function madridCompleto({ consulta, fabrica }) {
  const c = await fabrica.conductor({ nombre: 'Íñigo', apellidos: 'Zarzalejo Pruebas', alta: '2026-01-01' });
  await consulta(
    `UPDATE conductor SET dni_nie = '99000001R', email = 'inigo.ia@telecab.invalid', nombre_ss = 'ZARZALEJO PRUEBAS INIGO',
            naf_provincia = '28', naf_numero = '99887766', naf_control = '55',
            via_tipo = 'Calle', via_nombre = 'Inventada Ia', via_numero = '7', codigo_postal = '28999', localidad = 'Villaprueba',
            fecha_nacimiento = '1990-02-03', nacionalidad = 'Nacionalidad De Prueba', tel_emergencia = '+34699071999',
            observaciones = 'Observacion interna que no sale', recomendador = 'Recomendador De Prueba',
            legajo = '990001', iban_cifrado = $2
      WHERE id = $1`, [c.id, Buffer.from(cripto.cifrar(IBAN_DE_MENTIRA))]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                  VALUES ($1, '+34699071001', 'manual', true, '2026-01-01')`, [c.id]);
  await consulta(`INSERT INTO conductor_externo (conductor_id, sistema, externo_id, externo_nombre, estado_externo, enlazado_at)
                  VALUES ($1, 'bolt', 'U-PRB-IA-0001', 'Inigo Zarzalejo', 'active', now())`, [c.id]);
  const v = await fabrica.vehiculo();
  const p = (await consulta('INSERT INTO plaza (vehiculo_id, slot) VALUES ($1, 0) RETURNING id', [v.id])).rows[0];
  await consulta(`INSERT INTO asignacion (plaza_id, conductor_id, desde) VALUES ($1, $2, '2026-01-01')`, [p.id, c.id]);
  await consulta(`INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta_previsto, motivo)
                  VALUES ($1, 'baja_medica', CURRENT_DATE - 3, CURRENT_DATE + 7, 'Diagnostico de mentira que no sale')`, [c.id]);
  await consulta(`INSERT INTO documento (conductor_id, tipo, almacen, externo_id, nombre_archivo, fecha_caduca, notas)
                  VALUES ($1, 'permiso', 'drive', 'ia-prb-permiso', 'carne-99000001R.pdf', CURRENT_DATE - 10, 'Nota del papel que no sale'),
                         ($1, 'vtc', 'drive', 'ia-prb-vtc', 'vtc-99000001R.pdf', CURRENT_DATE + 20, NULL),
                         ($1, 'dni', 'drive', 'ia-prb-dni', 'dni-99000001R.pdf', CURRENT_DATE + 400, NULL)`, [c.id]);
  return { id: c.id, matricula: v.matricula };
}

// Lo que no puede aparecer en NINGUNA respuesta (ni en la ficha).
const NUNCA = ['Inventada Ia', 'Villaprueba', '28999', '2899887766', '99887766', '1990-02-03', 'Nacionalidad De Prueba',
  '699071999', 'Observacion interna', 'Recomendador De Prueba', '1332', '••••', 'guardada', 'Diagnostico de mentira',
  'U-PRB-IA-0001', 'U-BCN-IA', 'Nota del papel', '.pdf', 'ia-prb-', 'iban', 'naf', 'direccion', 'nacimiento', 'motivo'];
// Y en la búsqueda, además, ni DNI, ni teléfono, ni correo.
const NUNCA_EN_LA_BUSQUEDA = [...NUNCA, '99000001R', '699071001', '699072001', '+34', 'telecab.invalid', '"dni_nie":', '"telefono":', '"correo":'];

function sinFugas(respuesta, prohibido) {
  const texto = JSON.stringify(respuesta);
  for (const x of prohibido) assert.ok(!texto.toLowerCase().includes(x.toLowerCase()), `no debería salir «${x}»: ${texto}`);
}

/** Una ficha de Barcelona como las de db/319: su contrato, su teléfono, su cuenta y su plaza. */
let serieBcn = 0;
async function deBarcelona(consulta, { nombre = 'Bcn Prueba', tel = null, alta = '2026-10-01', baja = null, causa = null,
  uuid = null, matricula = null } = {}) {
  const id = Number((await consulta(
    `INSERT INTO conductor (nombre, nombre_bolt, sede, dni_nie, iban_cifrado, naf_numero, via_nombre)
     VALUES ($1, $1, 'barcelona', $2, $3, '77665544', 'Inventada Ia') RETURNING id`,
    [nombre, `9900${1000 + (++serieBcn)}B`, Buffer.from(cripto.cifrar(IBAN_DE_MENTIRA))])).rows[0].id);
  if (tel) {
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde)
                    VALUES ($1, $2, 'bolt', true, '2026-09-30')`, [id, tel]);
  }
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, baja, causa_baja, motivo_baja, fechas_de_bolt, origen)
                  VALUES ('barcelona', $1, 'propia', $2, $3, $4, $5, true, 'migracion')`,
  [id, alta, baja, causa, causa ? 'Motivo de la baja que no sale' : null]);
  if (uuid) {
    await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, bolt_company_id)
                    VALUES ('bolt', $1, $2, 'active', $3, 329430)`, [uuid, nombre, tel]);
    await consulta(`INSERT INTO sede_conductor_bolt (driver_uuid, sede, conductor_id, origen) VALUES ($1, 'barcelona', $2, 'migracion')`, [uuid, id]);
    if (matricula) {
      await consulta(`INSERT INTO sede_asignacion (sede, matricula, turno, driver_uuid, desde, rol)
                      VALUES ('barcelona', $1, 'noche', $2, '2026-10-01', 'fijo')`, [matricula, uuid]);
    }
  }
  return id;
}

// ── El contrato del catálogo ───────────────────────────────────────────────

test('las dos herramientas cumplen el contrato del catálogo, con la llave de Plantilla y una entrada cerrada', () => {
  assert.deepEqual(herramientas.map(h => h.nombre), ['buscar_persona', 'ficha_conductor']);
  for (const h of [buscar, ficha]) {
    for (const c of ['nombre', 'titulo', 'descripcion', 'ruta', 'entrada', 'ejecutar']) assert.ok(h[c], `${h.nombre} sin ${c}`);
    assert.equal(permisos.claveDeRuta(h.ruta[1], h.ruta[0]), '/plantilla', `${h.nombre}: la llave es la de su pantalla`);
    assert.equal(h.entrada.additionalProperties, false);
    assert.equal(h.coste, 'bajo');
    assert.ok(h.descripcion.length > 200 && /no devuelve|No da/i.test(h.descripcion), `${h.nombre}: la descripción dice lo que NO da`);
  }
  assert.deepEqual(buscar.entrada.required, ['consulta']);
  assert.deepEqual(ficha.entrada.required, ['id']);
  assert.equal(ficha.entrada.properties.fecha, undefined, 'la ficha es solo la de hoy');
});

// ── buscar_persona ─────────────────────────────────────────────────────────

test('buscar_persona: por nombre parcial y sin tildes, con lo justo para elegir y nada de datos personales', () => conBase(async ({ consulta, fabrica }) => {
  const u = await fabrica.usuario({ nombre: 'Íñigo', apellidos: 'Zarzalejo Pruebas' });   // un usuario de oficina que se llama igual
  const q = quienDe(u);
  const { id, matricula } = await madridCompleto({ consulta, fabrica });

  const r = await corre(buscar, { consulta: 'inigo ZARZA' }, q);
  assert.deepEqual(r.buscado_como, ['nombre']);
  assert.deepEqual(r.sedes, ['madrid', 'barcelona']);
  assert.equal(r.candidatos.length, 1, 'solo la ficha: los usuarios de la oficina no se buscan');
  const c = r.candidatos[0];
  assert.deepEqual(Object.keys(c).sort(),
    ['coche_hoy', 'coincide_por', 'contrato', 'estado', 'fecha_alta', 'fecha_baja', 'id', 'nombre', 'nombre_legal', 'sede', 'situacion'].sort(),
    'lista blanca: ni un campo más');
  assert.equal(c.id, id);
  assert.equal(c.nombre, 'Inigo Zarzalejo', 'el nombre que se ve es el de BOLT');
  assert.equal(c.nombre_legal, 'Zarzalejo Pruebas, Íñigo');
  assert.equal(c.sede, 'madrid');
  assert.equal(c.estado, 'de_alta');
  assert.equal(c.situacion, 'Baja médica', 'la situación sí sale; su motivo, no');
  assert.equal(c.contrato, 'Plantilla propia');
  assert.equal(c.fecha_alta, '2026-01-01');
  assert.deepEqual(c.coche_hoy, { matricula, rol: 'Fijo', turno: c.coche_hoy.turno });
  assert.ok(c.coche_hoy.turno, 'con su turno');
  assert.equal(c.coincide_por, 'nombre');
  assert.equal(r.hay_mas, false);
  assert.equal(r.aviso, undefined, 'uno solo: no hace falta preguntar');
  sinFugas(r, NUNCA_EN_LA_BUSQUEDA);

  // Al principio de una palabra antes que en medio: «zarza» casa con Zarzalejo; «alejo», en medio.
  const enMedio = await corre(buscar, { consulta: 'alejo', tipo: 'nombre' }, q);
  assert.equal(enMedio.candidatos[0].id, id);
  assert.equal(enMedio.candidatos[0].coincide_por, 'nombre_parcial');
  // Con tildes y eñes como las escriba quien pregunta, y en cualquier orden.
  assert.equal((await corre(buscar, { consulta: 'ÍÑIGO ZARZALEJO' }, q)).candidatos[0].coincide_por, 'nombre');
  assert.equal((await corre(buscar, { consulta: 'pruebas íñigo' }, q)).candidatos[0].id, id);
}));

test('buscar_persona: por DNI, teléfono, nº de ficha, legajo y matrícula (dicho o deducido)', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const { id, matricula } = await madridCompleto({ consulta, fabrica });
  const casos = [
    [{ consulta: '99000001-r' }, ['dni'], 'dni'],
    [{ consulta: '99000001', tipo: 'dni' }, ['dni'], 'dni'],
    [{ consulta: '+34 699 07 10 01' }, ['telefono'], 'telefono'],
    [{ consulta: '699071001', tipo: 'telefono' }, ['telefono'], 'telefono'],
    [{ consulta: String(id) }, ['ficha', 'legajo'], 'ficha'],
    [{ consulta: String(id), tipo: 'ficha' }, ['ficha'], 'ficha'],
    [{ consulta: '990001' }, ['ficha', 'legajo'], 'legajo'],
    [{ consulta: '990001', tipo: 'legajo' }, ['legajo'], 'legajo'],
    [{ consulta: matricula.toLowerCase() }, ['matricula'], 'matricula'],
    [{ consulta: `${matricula.slice(0, 4)}-${matricula.slice(4)}`, tipo: 'matricula' }, ['matricula'], 'matricula'],
  ];
  for (const [args, como, por] of casos) {
    const r = await corre(buscar, args, q);
    assert.deepEqual(r.buscado_como, como, JSON.stringify(args));
    const c = r.candidatos.find(x => x.id === id);
    assert.ok(c, `${JSON.stringify(args)} encuentra la ficha`);
    assert.equal(c.coincide_por, por, JSON.stringify(args));
    sinFugas(r, NUNCA_EN_LA_BUSQUEDA);
  }
  // El teléfono que tuvo antes también casa, pero al final y dicho.
  await consulta(`UPDATE conductor_telefono SET vigente_hasta = CURRENT_DATE - 1, principal = false WHERE conductor_id = $1`, [id]);
  const otro = await fabrica.conductor({ nombre: 'Heredero', apellidos: 'Del Numero' });
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal, vigente_desde) VALUES ($1, '+34699071001', 'manual', true, CURRENT_DATE)`, [otro.id]);
  const r = await corre(buscar, { consulta: '699071001' }, q);
  assert.deepEqual(r.candidatos.map(x => [x.id, x.coincide_por]), [[otro.id, 'telefono'], [id, 'telefono_anterior']]);
  assert.match(r.aviso, /varios/);
}));

test('buscar_persona: los de alta primero; «sin contrato» no es «baja»; sin la de pruebas ni la centinela', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const alta = await fabrica.conductor({ nombre: 'Ana', apellidos: 'Homonima Pruebas' });
  const baja = await fabrica.conductor({ nombre: 'Ana', apellidos: 'Homonima Pruebas', alta: '2025-01-01', baja: '2025-06-30' });
  const sin = (await consulta(`INSERT INTO conductor (nombre, apellidos) VALUES ('Ana', 'Homonima Pruebas') RETURNING id`)).rows[0];
  const prueba = await fabrica.conductor({ nombre: 'Ana', apellidos: 'Homonima Pruebas' });
  await consulta('UPDATE conductor SET es_prueba = true WHERE id = $1', [prueba.id]);
  const entra = await fabrica.conductor({ nombre: 'Ana', apellidos: 'Homonima Pruebas', alta: masDias(HOY(), 5) });

  const r = await corre(buscar, { consulta: 'ana homonima' }, q);
  assert.deepEqual(r.candidatos.map(c => [c.id, c.estado]),
    [[alta.id, 'de_alta'], [entra.id, 'por_empezar'], [baja.id, 'baja'], [Number(sin.id), 'sin_contrato']],
    'los cuatro, por estado; la de pruebas no');
  assert.match(r.aviso, /pregunta al usuario/, 'con homónimos no elige');
  const fb = r.candidatos.find(c => c.id === baja.id);
  assert.equal(fb.situacion, 'Baja en la empresa');
  assert.equal(fb.fecha_baja, '2025-06-30');
  assert.equal(fb.contrato, 'Plantilla propia', 'de quien se fue, el contrato que tuvo');
  assert.match(r.candidatos.find(c => c.id === Number(sin.id)).situacion, /nunca/);
  assert.match(r.candidatos.find(c => c.id === entra.id).situacion, /^Entra el /);

  const soloAlta = await corre(buscar, { consulta: 'ana homonima', incluir_bajas: false }, q);
  assert.deepEqual(soloAlta.candidatos.map(c => c.id), [alta.id, entra.id]);

  const centinela = Number((await consulta('SELECT id FROM conductor WHERE es_centinela LIMIT 1')).rows[0].id);
  const nadie = await corre(buscar, { consulta: String(centinela), tipo: 'ficha' }, q);
  assert.deepEqual(nadie.candidatos, []);
  assert.match(nadie.aviso, /Nadie casa/);
  assert.deepEqual((await corre(buscar, { consulta: 'sin mapear' }, q)).candidatos, []);
  assert.deepEqual((await corre(buscar, { consulta: String(prueba.id), tipo: 'ficha' }, q)).candidatos, [], 'la de pruebas tampoco por su número');
}));

test('buscar_persona: el límite corta y dice que hay más', () => conBase(async ({ fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  for (let i = 0; i < 3; i++) await fabrica.conductor({ nombre: `Lim${i}`, apellidos: 'Topelimite Pruebas' });
  const r = await corre(buscar, { consulta: 'topelimite', limite: 2 }, q);
  assert.equal(r.candidatos.length, 2);
  assert.equal(r.hay_mas, true);
  assert.match(r.aviso, /afina/);
  const todo = await corre(buscar, { consulta: 'topelimite' }, q);
  assert.equal(todo.candidatos.length, 3);
  assert.equal(todo.hay_mas, false);
}));

test('buscar_persona: Barcelona con su plantilla; quien pasó de Madrid a Barcelona sale una vez; la sede filtra', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const bcn = await deBarcelona(consulta, { nombre: 'Bcnia Pruebas Uno', tel: '+34699072001', uuid: 'U-BCN-IA-1', matricula: '1234BIA' });
  const bcnBaja = await deBarcelona(consulta, { nombre: 'Bcnia Pruebas Dos', alta: '2026-10-01', baja: '2026-10-20', causa: 'otra' });
  // De Madrid, con su contrato cerrado, y ahora con uno de Barcelona.
  const mudado = await fabrica.conductor({ nombre: 'Bcnia', apellidos: 'Mudado Pruebas', alta: '2025-01-01', baja: '2025-12-31' });
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, alta, origen) VALUES ('barcelona', $1, 'propia', '2026-02-01', 'manual')`, [mudado.id]);

  const r = await corre(buscar, { consulta: 'bcnia' }, q);
  const porId = new Map(r.candidatos.map(c => [c.id, c]));
  assert.equal(r.candidatos.length, 3, 'el mudado, una sola vez');
  assert.deepEqual(porId.get(bcn), {
    id: bcn, nombre: 'Bcnia Pruebas Uno', nombre_legal: porId.get(bcn).nombre_legal, sede: 'barcelona', estado: 'de_alta',
    situacion: 'De alta', contrato: 'Plantilla propia', fecha_alta: '2026-10-01', fecha_baja: null,
    coche_hoy: { matricula: '1234BIA', rol: 'Fijo', turno: 'noche' }, coincide_por: 'nombre',
  });
  assert.equal(porId.get(bcnBaja).estado, 'baja');
  assert.equal(porId.get(bcnBaja).situacion, 'Baja en la empresa');
  const m = porId.get(mudado.id);
  assert.equal(m.sede, 'barcelona', 'manda la sede donde está de alta');
  assert.equal(m.estado, 'de_alta');
  assert.deepEqual(m.tambien_en, { sede: 'madrid', estado: 'baja' });
  sinFugas(r, NUNCA_EN_LA_BUSQUEDA);

  // Por teléfono y por matrícula, también en Barcelona.
  assert.equal((await corre(buscar, { consulta: '699072001' }, q)).candidatos[0].id, bcn);
  assert.equal((await corre(buscar, { consulta: '1234-BIA' }, q)).candidatos[0].id, bcn);
  // La sede filtra.
  const soloMadrid = await corre(buscar, { consulta: 'bcnia', sede: 'madrid' }, q);
  assert.deepEqual(soloMadrid.candidatos.map(c => [c.id, c.sede, c.estado]), [[mudado.id, 'madrid', 'baja']]);
  assert.deepEqual(soloMadrid.sedes, ['madrid']);
  const soloBcn = await corre(buscar, { consulta: 'bcnia', sede: 'barcelona', incluir_bajas: false }, q);
  assert.deepEqual(soloBcn.candidatos.map(c => c.id).sort(), [bcn, mudado.id].sort());

  // Si un día la llave de Barcelona se separa: sin ella no se busca allí, y pedirla da un error claro.
  const sinBcn = quienDe(await fabrica.usuario(), { negadas: ['/barcelona/plantilla/api/lista'] });
  const r2 = await corre(buscar, { consulta: 'bcnia' }, sinBcn);
  assert.deepEqual(r2.sedes, ['madrid']);
  assert.deepEqual(r2.candidatos.map(c => c.id), [mudado.id]);
  await assert.rejects(corre(buscar, { consulta: 'bcnia', sede: 'barcelona' }, sinBcn), paraLaIA(/Barcelona/));
}));

test('buscar_persona: lo que no se entiende es un error para la IA, no un fallo interno', () => conBase(async ({ fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  await assert.rejects(corre(buscar, { consulta: '600 12', tipo: 'telefono' }, q), paraLaIA(/9 últimas cifras/));
  await assert.rejects(corre(buscar, { consulta: '12a', tipo: 'ficha' }, q), paraLaIA(/nº de ficha/));
  await assert.rejects(corre(buscar, { consulta: '1234567', tipo: 'legajo' }, q), paraLaIA(/legajo/));
  await assert.rejects(corre(buscar, { consulta: ' a ' }, q), paraLaIA(/al menos 2/));
  await assert.rejects(corre(buscar, { consulta: '¿¿??' }, q), paraLaIA(/letras ni cifras/));
  const sinNada = quienDe(await fabrica.usuario(), { claves: [] });
  await assert.rejects(corre(buscar, { consulta: 'alguien' }, sinNada), paraLaIA(/permiso/));
}));

// ── ficha_conductor ────────────────────────────────────────────────────────

test('ficha_conductor (Madrid): situación, contrato, puesto, coche, papeles y contacto; nada de lo que no toca', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const { id, matricula } = await madridCompleto({ consulta, fabrica });
  const hoy = HOY();
  const f = await corre(ficha, { id }, q);
  assert.deepEqual(Object.keys(f).sort(), ['baja_prevista', 'calificacion', 'carne_caduca', 'coche_hoy', 'contrato', 'correo',
    'cuenta_bolt', 'dni_nie', 'documentos', 'estado', 'faltan', 'id', 'libranzas', 'nombre', 'nombre_legal', 'plazas_abiertas',
    'puesto', 'sede', 'situacion', 'telefono', 'tiene_legajo', 'turno'].sort(), 'lista blanca: ni un campo más');
  assert.equal(f.id, id);
  assert.equal(f.sede, 'madrid');
  assert.equal(f.nombre, 'Inigo Zarzalejo');
  assert.equal(f.dni_nie, '99000001R');
  assert.equal(f.telefono, '+34699071001');
  assert.equal(f.correo, 'inigo.ia@telecab.invalid');
  assert.equal(f.estado, 'de_alta');
  assert.deepEqual(f.situacion, { codigo: 'baja_medica', etiqueta: 'Baja médica', desde: masDias(hoy, -3),
    hasta_previsto: masDias(hoy, 7), es_ausencia: true });
  assert.deepEqual(f.contrato, { vigente: true, tipo: 'propia', ett: null, alta: '2026-01-01', baja: null,
    jornada_horas: 40, jornada_dias: 5, antiguedad: '2026-01-01', fin_periodo_prueba: null });
  assert.equal(f.puesto, 'Conductor fijo');
  assert.equal(f.coche_hoy.matricula, matricula);
  assert.equal(f.coche_hoy.rol, 'Fijo');
  assert.equal(f.plazas_abiertas, 1);
  assert.deepEqual(f.cuenta_bolt, { tiene: true, estado: 'active' });
  assert.equal(f.tiene_legajo, true);
  assert.equal(f.carne_caduca, masDias(hoy, -10));
  assert.deepEqual(f.documentos.caducados, [{ tipo: 'Permiso de conducir', caduco_el: masDias(hoy, -10), obligatorio: true }]);
  assert.deepEqual(f.documentos.caducan_en_30_dias, [{ tipo: 'Tarjeta VTC', caduca_el: masDias(hoy, 20), dias: 20, obligatorio: false }]);
  assert.ok(Array.isArray(f.faltan));
  sinFugas(f, NUNCA);
}));

test('ficha_conductor (Madrid): de quien se fue, el último contrato con su causa y sin su motivo; quien nunca tuvo contrato', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const c = await fabrica.conductor({ nombre: 'Ido', apellidos: 'Sefue Pruebas', alta: '2025-01-01', baja: '2025-06-30', tipo: 'ett', ettNombre: 'ETT Inventada' });
  await consulta(`UPDATE conductor_periodo_empleo SET causa_baja = 'fin_contrato', motivo_baja = 'Motivo en texto libre que no sale'
                   WHERE conductor_id = $1`, [c.id]);
  const f = await corre(ficha, { id: c.id }, q);
  assert.equal(f.estado, 'baja');
  assert.equal(f.situacion.codigo, 'baja_empresa');
  assert.equal(f.situacion.etiqueta, 'Baja en la empresa');
  assert.deepEqual(f.contrato, { vigente: false, tipo: 'ett', ett: 'ETT Inventada', alta: '2025-01-01', baja: '2025-06-30',
    jornada_horas: 40, causa_baja: 'fin_contrato', causa_baja_texto: 'Fin de contrato', baja_dada_por: null });
  assert.deepEqual(f.faltan, [], 'a quien se fue no se le exige nada');
  assert.equal(f.coche_hoy, null);
  sinFugas(f, NUNCA);

  const sin = Number((await consulta(`INSERT INTO conductor (nombre, apellidos) VALUES ('Nunca', 'Contratado Pruebas') RETURNING id`)).rows[0].id);
  const fs = await corre(ficha, { id: sin }, q);
  assert.equal(fs.estado, 'sin_contrato');
  assert.equal(fs.situacion.codigo, 'sin_contrato');
  assert.equal(fs.contrato, null);
}));

test('ficha_conductor: la de pruebas, la centinela y una que no existe son un error para la IA', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const prueba = await fabrica.conductor({ nombre: 'Ficha', apellidos: 'De Pruebas' });
  await consulta('UPDATE conductor SET es_prueba = true WHERE id = $1', [prueba.id]);
  const centinela = Number((await consulta('SELECT id FROM conductor WHERE es_centinela LIMIT 1')).rows[0].id);
  for (const id of [prueba.id, centinela, 999999999]) {
    await assert.rejects(corre(ficha, { id }, q), paraLaIA(new RegExp(`No hay ninguna ficha con el nº ${id}`)));
  }
  await assert.rejects(corre(ficha, { id: 0 }, q), paraLaIA(/entero positivo/));
}));

test('ficha_conductor (Barcelona): su contrato y su plaza, sin IBAN, NAF, domicilio, uuid ni motivo de la baja', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const id = await deBarcelona(consulta, { nombre: 'Bcnia Ficha', tel: '+34699072002', uuid: 'U-BCN-IA-2', matricula: '4321BIA' });
  const f = await corre(ficha, { id }, q);
  assert.equal(f.sede, 'barcelona');
  assert.equal(f.estado, 'de_alta');
  assert.deepEqual(f.situacion, { codigo: 'alta', etiqueta: 'De alta' });
  assert.deepEqual(f.contrato, { vigente: true, tipo: 'propia', ett: null, alta: '2026-10-01', baja: null, jornada_horas: null,
    causa_baja: null, causa_baja_texto: null, fechas_por_confirmar: true });
  assert.equal(f.puesto, 'Conductor fijo');
  assert.deepEqual(f.coche_hoy, { matricula: '4321BIA', rol: 'Fijo', turno: 'noche' });
  assert.deepEqual(f.cuenta_bolt, { tiene: true, estado: 'active' });
  assert.equal(f.telefono, '+34699072002');
  assert.match(f.dni_nie, /^9900\d{4}B$/);
  for (const k of ['libranzas', 'calificacion', 'tiene_legajo']) assert.equal(f[k], undefined, `${k}: Madrid sí, Barcelona no lo tiene`);
  sinFugas(f, [...NUNCA, '77665544']);

  const baja = await deBarcelona(consulta, { nombre: 'Bcnia Ficha Baja', alta: '2026-10-01', baja: '2026-10-20', causa: 'voluntaria' });
  const fb = await corre(ficha, { id: baja }, q);
  assert.equal(fb.estado, 'baja');
  assert.equal(fb.contrato.causa_baja_texto, 'Baja voluntaria');
  sinFugas(fb, NUNCA);

  const sinBcn = quienDe(await fabrica.usuario(), { negadas: ['/barcelona/plantilla/api/ficha/:id'] });
  await assert.rejects(corre(ficha, { id }, sinBcn), paraLaIA(/es de Barcelona y no tienes permiso/));
}));

test('ficha_conductor: una ficha de Madrid que ahora está de alta en Barcelona lo dice', () => conBase(async ({ consulta, fabrica }) => {
  const q = quienDe(await fabrica.usuario());
  const c = await fabrica.conductor({ nombre: 'Mudo', apellidos: 'Asebarcelona Pruebas', alta: '2025-01-01', baja: '2025-12-31' });
  await consulta(`UPDATE conductor_periodo_empleo SET causa_baja = 'voluntaria', baja_comunicada = '2025-12-15' WHERE conductor_id = $1`, [c.id]);
  await consulta(`INSERT INTO sede_contrato (sede, conductor_id, tipo, ett_nombre, alta, jornada_horas, origen)
                  VALUES ('barcelona', $1, 'ett', 'GiGroup', '2026-02-01', 30, 'manual')`, [c.id]);
  const f = await corre(ficha, { id: c.id }, q);
  assert.equal(f.sede, 'madrid');
  assert.equal(f.estado, 'baja');
  assert.deepEqual(f.en_barcelona, {
    estado: 'de_alta',
    contrato: { vigente: true, tipo: 'ett', ett: 'GiGroup', alta: '2026-02-01', baja: null, jornada_horas: 30,
      causa_baja: null, causa_baja_texto: null, fechas_por_confirmar: false },
    coche_hoy: null,
  });
  assert.match(f.aviso, /de alta en Barcelona/);

  // Sin la llave de Barcelona, la de Madrid sale igual, sin lo de allí.
  const sinBcn = quienDe(await fabrica.usuario(), { negadas: ['/barcelona/plantilla/api/ficha/:id'] });
  const f2 = await corre(ficha, { id: c.id }, sinBcn);
  assert.equal(f2.en_barcelona, undefined);
  assert.equal(f2.estado, 'baja');
}));
