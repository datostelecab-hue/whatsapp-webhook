// ============================================================
// LA IA · SELECCIÓN — estado_candidato y embudo_seleccion (MCP, etapa 1)
// ============================================================
// Las dos herramientas de Selección, llamadas como las llama el núcleo: dentro
// de un contexto de solo lectura (si la guarda de services/db ya está, una
// escritura escondida rompe aquí). Lo que se prueba: que dicen lo mismo que la
// pantalla (la etapa, los papeles, lo que falta para la ficha y para el alta),
// que lo que no debe salir no sale (DNI, teléfono, correo, dirección, NAF, IBAN,
// PIN de Ballenoil, notas, apto médico, enlaces, el uuid de BOLT), que cada
// sede ve lo suyo y que en Barcelona el certificado de delitos sexuales no
// falta, y que los errores llegan legibles a la IA.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

// El IBAN va cifrado: sin clave no se puede guardar ni leer (services/cripto).
process.env.CRED_KEY = process.env.CRED_KEY || 'clave-de-pruebas-ia-seleccion';

const contexto = require('../services/contexto');
const cripto = require('../services/cripto');
const permisos = require('../services/permisos');
const seleccion = require('../modules/Seleccion/seleccion.service');
const familia = require('../modules/IA/herramientas/seleccion');

const herramienta = nombre => {
  const h = familia.find(x => x.nombre === nombre);
  assert.ok(h, `falta la herramienta ${nombre}`);
  return h;
};

// ── Datos de mentira ───────────────────────────────────────────────────────

const IBAN = 'ES7600000000001234567890';   // inventado: no es de nadie

/** Quien pregunta, como lo arma el núcleo (mcp.service.quienDe). */
const quienDe = u => ({ usuarioId: u.id, nombre: u.nombre, rol: 'oficina', accesoTotal: false, puede: () => true });

/** La herramienta como la ejecuta el núcleo: en solo lectura. */
const comoIA = (u, nombre, args) => contexto.correr(
  { usuarioId: u.id, origen: 'ia · prueba', soloLectura: true },
  () => herramienta(nombre).ejecutar(args, quienDe(u)));

async function oficina(fabrica) {
  const u = await fabrica.usuario({ rol: 'oficina', nombre: 'Seleccion' });
  return { u, q: { usuarioId: u.id, rol: 'oficina' } };
}

/** Un candidato abierto por la puerta de Selección (preselección), como en la pantalla. */
async function candidato(q, { tel, nombre, apellidos = 'Candidata Prueba', canal = 'infojobs', sede = 'madrid' }) {
  return seleccion.abrir(tel, { nombre, apellidos, canal }, q, sede);
}

/** Todo lo que la ficha de alta imprime, inventado; y lo que nunca puede salir. */
async function completar(consulta, r, { dni, email, inicio = '2026-12-20' }) {
  await consulta(
    `UPDATE conductor SET dni_nie = $2, email = $3, fecha_nacimiento = '1990-05-05', estado_civil = 'Soltero/a',
            naf_provincia = '28', naf_numero = '99887766', naf_control = '55', sexo = 'M',
            via_tipo = 'Calle', via_nombre = 'Inventada', via_numero = '7', codigo_postal = '28999', localidad = 'Pueblo Inventado',
            tel_emergencia = '+34611222333', pin_ballenoil = '97531', obs_ballenoil = 'Tarjeta de combustible inventada',
            observaciones = 'Observación privada inventada', iban_cifrado = $4
      WHERE id = $1`, [r.conductorId, dni, email, cripto.cifrar(IBAN)]);
  await consulta(
    `UPDATE candidatura SET estado = 'coord_entrevista', inicio_previsto = $2, jornada_horas = 40,
            entrevista_at = '2026-12-15T10:30:00+01:00', apto_medico = TRUE,
            notas = 'Nota de la entrevista con algo de salud', motivo = 'Motivo inventado', responsable = 'Responsable inventado'
      WHERE id = $1`, [r.id, inicio]);
}

/** Un papel subido (solo el índice: el almacén no se toca). */
async function papel(consulta, conductorId, tipo, extra = {}) {
  const r = await consulta(
    `INSERT INTO documento (conductor_id, tipo, almacen, externo_id, nombre_archivo, enlace, fecha_emision, fecha_caduca, subido_at)
     VALUES ($1, $2, 'drive', $6, 'papel-inventado.pdf', 'https://almacen.invalid/papel-secreto', $3, $4, COALESCE($5::timestamptz, now()))
     RETURNING id`,
    [conductorId, tipo, extra.emision || null, extra.caduca || null, extra.subido || null, `externo-inventado-${conductorId}-${tipo}`]);
  return r.rows[0].id;
}

/** Los papeles de la ficha menos los que se digan. */
async function papeles(consulta, conductorId, { menos = [] } = {}) {
  const todos = [
    ['dni', {}], ['permiso', { emision: '2020-01-01', caduca: '2030-01-01' }], ['cuenta', {}],
    ['vida_laboral', {}], ['penales', { caduca: '2030-01-01' }],
  ];
  for (const [tipo, extra] of todos) if (!menos.includes(tipo)) await papel(consulta, conductorId, tipo, extra);
}

/** Que ninguna clave de la respuesta sea de las prohibidas, a cualquier profundidad. */
function sinClaves(obj, prohibidas) {
  const malas = [];
  const mirar = (v, ruta) => {
    if (Array.isArray(v)) v.forEach((x, i) => mirar(x, `${ruta}[${i}]`));
    else if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v)) {
        if (prohibidas.includes(k)) malas.push(`${ruta}.${k}`);
        mirar(x, `${ruta}.${k}`);
      }
    }
  };
  mirar(obj, '');
  assert.deepEqual(malas, [], 'claves que no pueden salir');
}

const CLAVES_PROHIBIDAS = ['dni_nie', 'dni', 'dni_tipo', 'telefono', 'tel_emergencia', 'email', 'iban', 'iban_cifrado', 'tiene_iban',
  'naf', 'num_seg_social', 'direccion', 'via_nombre', 'codigo_postal', 'coordenadas', 'localidad', 'provincia',
  'fecha_nacimiento', 'nacionalidad', 'sexo', 'estado_civil', 'pin_ballenoil', 'obs_ballenoil', 'apto_medico',
  'notas', 'observaciones', 'motivo', 'responsable', 'enlace', 'externo_id', 'nombre_archivo', 'uuid', 'subido_email', 'subido_nombre'];

/** Que ningún dato inventado de los que no pueden salir aparezca en el texto de la respuesta. */
function sinTextos(obj, textos) {
  const json = JSON.stringify(obj);
  for (const t of textos) assert.ok(!json.includes(t), `la respuesta no puede llevar «${t}»`);
}

const fallaParaLaIA = (promesa, re) => assert.rejects(promesa, e => {
  assert.equal(e.paraLaIA, true, `el error tiene que poder leerlo la IA: ${e.message}`);
  assert.match(e.message, re);
  return true;
});

// ── El catálogo ────────────────────────────────────────────────────────────

test('el catálogo: las dos herramientas, con la llave de la pantalla de Selección (la misma en Barcelona)', () => {
  // La familia sola (el catálogo entero carga las de los demás, que no son de este test).
  assert.deepEqual(familia.map(h => h.nombre).sort(), ['embudo_seleccion', 'estado_candidato']);
  for (const h of familia) {
    for (const c of ['nombre', 'titulo', 'descripcion', 'ruta', 'entrada', 'ejecutar']) assert.ok(h[c], `${h.nombre} sin ${c}`);
    assert.match(h.nombre, /^[a-z][a-z0-9_]{2,63}$/);
    assert.equal(h.entrada.type, 'object');
    assert.equal(permisos.claveDeRuta(h.ruta[1], h.ruta[0]), '/seleccion', h.nombre);
    assert.equal(h.coste, 'bajo');
    assert.equal(h.entrada.additionalProperties, false);
    assert.match(h.descripcion, /Barcelona/, 'dice qué sede cubre');
  }
  assert.equal(permisos.claveDeRuta('/barcelona/seleccion/api/ficha/1', 'GET'), '/seleccion');
});

test('las pruebas corren de verdad en solo lectura: abrir un candidato (que sí escribe) no pasa', () => conBase(async ({ consulta, fabrica }) => {
  // Por eso estado_candidato mira el teléfono con porTelefono y nunca con abrir:
  // abrir rellena huecos de la ficha aunque el proceso ya exista.
  const { u, q } = await oficina(fabrica);
  const soloLee = fn => contexto.correr({ usuarioId: u.id, origen: 'ia · prueba', soloLectura: true }, fn);
  await assert.rejects(soloLee(() => seleccion.abrir('+34600444099', { nombre: 'Nunca' }, q)), /Solo lectura/);
  const n = (await consulta(`SELECT count(*)::int AS n FROM conductor WHERE nombre = 'Nunca'`)).rows[0].n;
  assert.equal(n, 0);
}));

// ── estado_candidato ───────────────────────────────────────────────────────

test('estado_candidato por nombre: la etapa, los papeles y lo que falta para la ficha y para el alta, y nada personal', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const r = await candidato(q, { tel: '+34600444001', nombre: 'Lucía' });
  await completar(consulta, r, { dni: '12345678Z', email: 'lucia.ia@telecab.invalid' });
  await papeles(consulta, r.conductorId, { menos: ['penales'] });
  // Un papel de salud, que no es del catálogo de Selección: ni se nombra.
  await papel(consulta, r.conductorId, 'reconocimiento', { caduca: '2027-01-01' });

  // Sin tildes ni mayúsculas, y en cualquier orden.
  const res = await comoIA(u, 'estado_candidato', { consulta: 'candidata LUCIA' });
  assert.equal(res.coincidencias, 1);
  const c = res.candidato;
  assert.equal(c.candidatura_id, String(r.id));
  assert.equal(c.conductor_id, String(r.conductorId));
  assert.equal(c.sede, 'madrid');
  assert.equal(c.quien, 'Candidata Prueba, Lucía');
  assert.equal(c.estado.codigo, 'coord_entrevista');
  assert.equal(c.estado.en_el_embudo, true);
  assert.equal(c.estado.paso_del_embudo.numero, 2, 'coordinación de entrevista es el segundo paso');
  assert.ok(c.estado.paso_del_embudo.de >= 4);
  assert.equal(c.canal, 'InfoJobs');
  // El DATE no se va al día anterior; la entrevista, en hora de Madrid.
  assert.equal(c.fechas.inicio_previsto, '2026-12-20');
  assert.equal(c.fechas.entrevista, '2026-12-15 10:30');
  assert.equal(c.jornada_horas, 40);

  // Los 7 papeles del catálogo, y solo esos.
  assert.deepEqual(c.documentos.map(d => d.clave), seleccion.DOCUMENTOS.map(d => d.key));
  const doc = k => c.documentos.find(d => d.clave === k);
  assert.equal(doc('dni').entregado, true);
  assert.equal(doc('carnet').entregado, true);
  assert.equal(doc('carnet').caducado, false);
  assert.ok(doc('carnet').dias_para_caducar > 0);
  assert.equal(doc('penales').entregado, false);
  assert.equal(doc('penales').obligatorio_para_la_ficha, true, 'en Madrid se exige');
  assert.equal(doc('dni_reverso').obligatorio_para_la_ficha, false, 'los reversos no impiden');

  // Lo que le falta: es lo mismo que pararía la ficha de verdad.
  assert.deepEqual(c.falta_para_la_ficha, ['Documento: Certificado de delitos sexuales']);
  await assert.rejects(seleccion.fichaPDF(r.id, { guardar: false }, q), /falta Documento: Certificado de delitos sexuales$/);
  assert.equal(c.falta_para_dar_de_alta.via, 'propia');
  assert.ok(c.falta_para_dar_de_alta.faltan.includes('Documento: Certificado de delitos sexuales'));
  assert.deepEqual(c.ficha_de_alta, { generada: false, generada_el: null });

  // Lo que no puede salir, ni por la clave ni por el valor.
  sinClaves(res, CLAVES_PROHIBIDAS);
  sinTextos(res, ['12345678Z', 'lucia.ia@telecab.invalid', '600444001', '289988776655', 'Inventada 7', '28999', 'Pueblo Inventado',
    '611222333', '97531', 'combustible', 'Observación privada', 'algo de salud', 'Motivo inventado', 'Responsable inventado',
    'almacen.invalid', 'externo-inventado', 'papel-inventado', 'Reconocimiento', IBAN, '1234567890', '1990']);
}));

test('estado_candidato en Barcelona: delitos sexuales no falta, y cada sede encuentra lo suyo', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const b = await candidato(q, { tel: '+34600444011', nombre: 'Montserrat', apellidos: 'Barcelona Prueba', sede: 'barcelona' });
  await completar(consulta, b, { dni: 'X1234567L', email: 'montse.ia@telecab.invalid' });
  await papeles(consulta, b.conductorId, { menos: ['penales'] });

  const res = await comoIA(u, 'estado_candidato', { consulta: 'montserrat', sede: 'barcelona' });
  assert.equal(res.coincidencias, 1);
  const c = res.candidato;
  assert.equal(c.sede, 'barcelona');
  assert.deepEqual(c.falta_para_la_ficha, [], 'en Barcelona el de delitos sexuales es opcional');
  assert.equal(c.documentos.find(d => d.clave === 'penales').obligatorio_para_la_ficha, false);
  assert.equal(c.documentos.find(d => d.clave === 'penales').entregado, false);
  assert.ok(!c.falta_para_dar_de_alta.faltan.some(x => /delitos sexuales/.test(x)), 'ni para darle de alta');
  assert.ok(c.avisos.some(a => /Barcelona.*opcional/.test(a)));
  sinClaves(res, CLAVES_PROHIBIDAS);
  sinTextos(res, ['X1234567L', 'montse.ia@telecab.invalid', '600444011', IBAN]);

  // Madrid no la ve; sin sede, se busca en las dos y sale con la suya.
  const enMadrid = await comoIA(u, 'estado_candidato', { consulta: 'montserrat', sede: 'madrid' });
  assert.equal(enMadrid.coincidencias, 0);
  assert.match(enMadrid.aviso, /Madrid/);
  const enLasDos = await comoIA(u, 'estado_candidato', { consulta: 'montserrat' });
  assert.equal(enLasDos.coincidencias, 1);
  assert.equal(enLasDos.candidato.sede, 'barcelona');

  // Por su id: desde la otra sede, el error dice de cuál es.
  const porId = await comoIA(u, 'estado_candidato', { candidatura_id: String(b.id) });
  assert.equal(porId.sede, 'barcelona');
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { candidatura_id: String(b.id), sede: 'madrid' }), /es de Barcelona, no de Madrid/);
}));

test('estado_candidato por DNI y por teléfono: el teléfono dice qué hay detrás, sin el uuid ni el nombre de BOLT', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const r = await candidato(q, { tel: '+34600444021', nombre: 'Rocío' });
  await completar(consulta, r, { dni: '87654321X', email: 'rocio.ia@telecab.invalid' });
  // Una cuenta de BOLT con su número, enlazada a OTRA persona.
  const otra = await fabrica.conductor({ nombre: 'Enlazada', apellidos: 'Otra Persona Inventada' });
  await consulta(`INSERT INTO conductor_externo (sistema, externo_id, externo_nombre, estado_externo, externo_telefono, conductor_id, enlazado_at)
                  VALUES ('bolt', 'uuid-inventado-ia-seleccion', 'Nombre De Bolt Inventado', 'active', '+34600444021', $1, now())`, [otra.id]);

  // El DNI, escrito de cualquier manera, entero.
  const porDni = await comoIA(u, 'estado_candidato', { consulta: '87654321-x' });
  assert.equal(porDni.coincidencias, 1);
  assert.equal(porDni.candidato.candidatura_id, String(r.id));
  assert.equal(porDni.situacion_telefono, undefined, 'la situación del teléfono solo si se buscó por teléfono');
  // Un trozo de DNI no es un DNI (ni un teléfono): se pide entero.
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { consulta: '87654321' }), /9 cifras/);
  assert.equal((await comoIA(u, 'estado_candidato', { consulta: '7654321X' })).coincidencias, 0, 'ni casa con un DNI que no es el suyo');

  const porTel = await comoIA(u, 'estado_candidato', { consulta: '600 44 40 21', sede: 'madrid' });
  assert.equal(porTel.coincidencias, 1);
  assert.equal(porTel.candidato.candidatura_id, String(r.id));
  assert.equal(porTel.situacion_telefono.length, 1);
  const s = porTel.situacion_telefono[0];
  assert.equal(s.sede_consultada, 'madrid');
  assert.equal(s.caso, 'restauracion');
  assert.equal(s.ficha.conductor_id, String(r.conductorId));
  assert.equal(s.ficha.trabaja_ahora, false);
  assert.deepEqual(s.bolt, { existe: true, activa: true, enlazada_a_otra_persona: true });
  sinClaves(porTel, [...CLAVES_PROHIBIDAS, 'avisos_bolt', 'cuentaId', 'enlazadaQuien']);
  sinTextos(porTel, ['uuid-inventado', 'Nombre De Bolt', 'Otra Persona Inventada', '87654321X', '600444021']);

  // Sin sede: la de Barcelona diría «es de Madrid», que sobra.
  const enLasDos = await comoIA(u, 'estado_candidato', { consulta: '+34 600444021' });
  assert.deepEqual(enLasDos.situacion_telefono.map(x => x.sede_consultada), ['madrid']);
  // Desde Barcelona, sí: es lo único que hay que decir.
  const desdeBcn = await comoIA(u, 'estado_candidato', { consulta: '600444021', sede: 'barcelona' });
  assert.equal(desdeBcn.coincidencias, 0);
  assert.equal(desdeBcn.situacion_telefono[0].caso, 'otra_sede');

  // Un teléfono que no es de nadie: no hay candidato y dice que sería un alta nueva.
  const nadie = await comoIA(u, 'estado_candidato', { consulta: '699000111', sede: 'madrid' });
  assert.equal(nadie.coincidencias, 0);
  assert.equal(nadie.situacion_telefono[0].caso, 'alta_nueva');
  assert.deepEqual(nadie.situacion_telefono[0].bolt, { existe: false });
}));

test('estado_candidato con varios: hasta 10 para elegir (sin DNI ni teléfono), y luego por su id', () => conBase(async ({ fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const abiertos = [];
  for (let i = 0; i < 12; i++) {
    abiertos.push(await candidato(q, { tel: `+34600446${100 + i}`, nombre: `Repetido${i}`, apellidos: 'Homónimo Prueba' }));
  }
  const res = await comoIA(u, 'estado_candidato', { consulta: 'homonimo prueba' });
  assert.equal(res.coincidencias, 12);
  assert.equal(res.candidatos.filas.length, 10);
  assert.equal(res.candidatos.total, 12);
  assert.equal(res.candidatos.recortada, true);
  assert.match(res.aviso, /candidatura_id/);
  for (const f of res.candidatos.filas) {
    assert.deepEqual(Object.keys(f).sort(), ['canal', 'candidatura_id', 'cerrada', 'creada', 'estado', 'quien', 'sede']);
    assert.match(f.creada, /^\d{4}-\d{2}-\d{2}$/);
  }
  const elegido = res.candidatos.filas[3].candidatura_id;
  const uno = await comoIA(u, 'estado_candidato', { candidatura_id: elegido, consulta: 'se ignora' });
  assert.equal(uno.candidatura_id, elegido);
  assert.equal(uno.estado.codigo, 'preseleccion');
  assert.equal(uno.estado.paso_del_embudo.numero, 1);
  assert.ok(uno.falta_para_la_ficha.includes('DNI/NIE'));
  assert.ok(abiertos.some(a => String(a.id) === elegido));
}));

test('estado_candidato: los cerrados solo si se piden; la ficha de alta generada, y el aviso de las de antes del 24/09', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const d = await candidato(q, { tel: '+34600444031', nombre: 'Descartada' });
  await consulta(`UPDATE candidatura SET estado = 'descartado', cerrado_at = now() WHERE id = $1`, [d.id]);
  const sin = await comoIA(u, 'estado_candidato', { consulta: 'descartada', sede: 'madrid' });
  assert.equal(sin.coincidencias, 0);
  assert.match(sin.aviso, /incluir_cerradas/);
  const con = await comoIA(u, 'estado_candidato', { consulta: 'descartada', sede: 'madrid', incluir_cerradas: true });
  assert.equal(con.coincidencias, 1);
  assert.equal(con.candidato.proceso_cerrado, true);
  assert.equal(con.candidato.estado.es_salida, true);
  assert.equal(con.candidato.estado.paso_del_embudo, null);

  // Con la ficha de alta guardada: generada y cuándo, en hora de Madrid.
  const g = await candidato(q, { tel: '+34600444032', nombre: 'Generada' });
  await papel(consulta, g.conductorId, 'ficha_alta', { subido: '2026-12-10T09:15:00Z' });
  const conFicha = await comoIA(u, 'estado_candidato', { candidatura_id: String(g.id) });
  assert.deepEqual(conFicha.ficha_de_alta, { generada: true, generada_el: '2026-12-10 10:15' });
  sinTextos(conFicha, ['almacen.invalid', 'papel-inventado']);

  // De alta antes del 24/09/2026 y sin ficha guardada: que no conste no quiere decir que no se hiciera.
  const vieja = await candidato(q, { tel: '+34600444033', nombre: 'Antigua' });
  await consulta(`UPDATE candidatura SET estado = 'alta', alta_at = '2026-09-01T10:00:00+02:00' WHERE id = $1`, [vieja.id]);
  const antigua = await comoIA(u, 'estado_candidato', { candidatura_id: String(vieja.id) });
  assert.equal(antigua.fechas.alta, '2026-09-01');
  assert.equal(antigua.ficha_de_alta.generada, false);
  assert.ok(antigua.avisos.some(a => /24\/09\/2026/.test(a)));
}));

test('estado_candidato: los errores llegan legibles a la IA', () => conBase(async ({ fabrica }) => {
  const { u } = await oficina(fabrica);
  await fallaParaLaIA(comoIA(u, 'estado_candidato', {}), /consulta.*candidatura_id/);
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { consulta: '6004' }), /9 cifras/);
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { consulta: 'a-1 b' }), /3 letras/);
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { candidatura_id: '999999999' }), /No hay ninguna candidatura con el id 999999999/);
  await fallaParaLaIA(comoIA(u, 'estado_candidato', { candidatura_id: '12a' }), /solo cifras/);
}));

// ── embudo_seleccion ───────────────────────────────────────────────────────

/** Un pequeño embudo de Madrid y uno de Barcelona. */
async function embudo(consulta, q) {
  const m1 = await candidato(q, { tel: '+34600555001', nombre: 'Uno', canal: 'infojobs' });
  const m2 = await candidato(q, { tel: '+34600555002', nombre: 'Dos', canal: 'infojobs' });
  const m3 = await candidato(q, { tel: '+34600555003', nombre: 'Tres', canal: 'bolsa_ett' });
  const m4 = await candidato(q, { tel: '+34600555004', nombre: 'Cuatro', canal: 'referido' });
  const m5 = await candidato(q, { tel: '+34600555005', nombre: 'Cinco', canal: 'referido' });
  const b1 = await candidato(q, { tel: '+34600555011', nombre: 'Bcn', canal: 'infojobs', sede: 'barcelona' });
  await consulta(`UPDATE candidatura SET estado = 'coord_entrevista', inicio_previsto = '2026-12-21', entrevista_at = '2026-12-16T09:00:00+01:00' WHERE id = $1`, [m3.id]);
  await consulta(`UPDATE candidatura SET estado = 'listo_rrhh', inicio_previsto = '2026-12-28' WHERE id = $1`, [m4.id]);
  await consulta(`UPDATE candidatura SET estado = 'descartado', cerrado_at = now() WHERE id = $1`, [m5.id]);
  await consulta(`UPDATE candidatura SET inicio_previsto = '2026-12-22' WHERE id = $1`, [b1.id]);
  await consulta(`UPDATE conductor SET dni_nie = '11223344B', email = 'embudo.ia@telecab.invalid', pin_ballenoil = '86420' WHERE id = $1`, [m3.conductorId]);
  return { m1, m2, m3, m4, m5, b1 };
}

test('embudo_seleccion: cuántos en cada etapa, el embudo aparte de lo de después, y solo la sede pedida', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  await embudo(consulta, q);
  const r = await comoIA(u, 'embudo_seleccion', {});
  assert.equal(r.sede, 'madrid');
  assert.equal(r.incluye_cerradas, false);
  assert.equal(r.resumen.total, 4, 'la descartada está cerrada y la de Barcelona es de otra sede');
  assert.equal(r.resumen.en_el_embudo, 3);
  assert.equal(r.resumen.fuera_del_embudo, 1, 'Listo para RRHH va aparte');
  const enEmbudo = c => r.resumen.embudo.find(x => x.codigo === c).cuantos;
  assert.equal(enEmbudo('preseleccion'), 2);
  assert.equal(enEmbudo('coord_entrevista'), 1);
  assert.equal(enEmbudo('rec_medico'), 0, 'las etapas vacías también salen');
  assert.deepEqual(r.resumen.por_estado.map(x => [x.codigo, x.cuantos]), [['preseleccion', 2], ['coord_entrevista', 1], ['listo_rrhh', 1]]);
  assert.deepEqual(r.resumen.por_canal.map(x => [x.codigo, x.cuantos]), [['infojobs', 2], ['bolsa_ett', 1], ['referido', 1]]);
  assert.equal(r.candidatos, undefined, 'sin filtro, solo los números');

  const conCerradas = await comoIA(u, 'embudo_seleccion', { incluir_cerradas: true });
  assert.equal(conCerradas.resumen.total, 5);

  const bcn = await comoIA(u, 'embudo_seleccion', { sede: 'barcelona' });
  assert.equal(bcn.sede, 'barcelona');
  assert.equal(bcn.resumen.total, 1);
}));

test('embudo_seleccion con filtros: por estado, por canal y por fecha de inicio, con la lista blanca de campos', () => conBase(async ({ consulta, fabrica }) => {
  const { u, q } = await oficina(fabrica);
  const { m3, m4, m5, b1 } = await embudo(consulta, q);

  const entrevista = await comoIA(u, 'embudo_seleccion', { estado: 'coord_entrevista' });
  assert.equal(entrevista.seleccion_filtrada.total, 1);
  assert.equal(entrevista.candidatos.filas.length, 1);
  const f = entrevista.candidatos.filas[0];
  assert.deepEqual(Object.keys(f).sort(), ['canal', 'candidatura_id', 'creada', 'entrevista', 'estado', 'etapa', 'inicio_previsto',
    'jornada_horas', 'quien', 'tanda_ett', 'turno', 'zona']);
  assert.equal(f.candidatura_id, String(m3.id));
  assert.equal(f.inicio_previsto, '2026-12-21');
  assert.equal(f.entrevista, '2026-12-16 09:00');
  assert.equal(f.canal, 'Bolsa de Empleo (ETT)');
  sinClaves(entrevista, CLAVES_PROHIBIDAS);
  sinTextos(entrevista, ['11223344B', 'embudo.ia@telecab.invalid', '86420', '600555003']);

  const ett = await comoIA(u, 'embudo_seleccion', { canal: 'bolsa_ett' });
  assert.deepEqual(ett.candidatos.filas.map(x => x.candidatura_id), [String(m3.id)]);
  assert.deepEqual(ett.seleccion_filtrada.por_estado.map(x => [x.codigo, x.cuantos]), [['coord_entrevista', 1]]);

  // Quién empieza: por la fecha de inicio prevista, en orden, y el DATE sin irse al día anterior.
  const semana = await comoIA(u, 'embudo_seleccion', { inicio_desde: '2026-12-21', inicio_hasta: '2026-12-28' });
  assert.deepEqual(semana.candidatos.filas.map(x => [x.candidatura_id, x.inicio_previsto]), [[String(m3.id), '2026-12-21'], [String(m4.id), '2026-12-28']]);
  const desde = await comoIA(u, 'embudo_seleccion', { inicio_desde: '2026-12-22' });
  assert.deepEqual(desde.candidatos.filas.map(x => x.candidatura_id), [String(m4.id)]);
  const hasta = await comoIA(u, 'embudo_seleccion', { inicio_hasta: '2026-12-21' });
  assert.deepEqual(hasta.candidatos.filas.map(x => x.candidatura_id), [String(m3.id)]);
  const enBcn = await comoIA(u, 'embudo_seleccion', { sede: 'barcelona', inicio_desde: '2026-12-21', inicio_hasta: '2026-12-27' });
  assert.deepEqual(enBcn.candidatos.filas.map(x => [x.candidatura_id, x.inicio_previsto]), [[String(b1.id), '2026-12-22']]);

  // Una salida del proceso sin las cerradas: lo dice en vez de dar un cero sin más.
  const desc = await comoIA(u, 'embudo_seleccion', { estado: 'descartado' });
  assert.equal(desc.candidatos.total, 0);
  assert.match(desc.avisos[0], /incluir_cerradas/);
  const descCon = await comoIA(u, 'embudo_seleccion', { estado: 'descartado', incluir_cerradas: true });
  assert.deepEqual(descCon.candidatos.filas.map(x => x.candidatura_id), [String(m5.id)]);
}));

test('embudo_seleccion: hasta 50 en la lista, y la respuesta cabe de sobra', () => conBase(async ({ consulta, fabrica }) => {
  const { u } = await oficina(fabrica);
  await consulta(
    `WITH c AS (INSERT INTO conductor (nombre, apellidos) SELECT 'Masivo' || g, 'De Prueba' FROM generate_series(1, 55) g RETURNING id)
     INSERT INTO candidatura (conductor_id, estado, canal) SELECT id, 'entrevistado', 'otro' FROM c`);
  const r = await comoIA(u, 'embudo_seleccion', { estado: 'entrevistado' });
  assert.equal(r.seleccion_filtrada.total, 55);
  assert.equal(r.candidatos.filas.length, 50);
  assert.equal(r.candidatos.total, 55);
  assert.equal(r.candidatos.recortada, true);
  assert.ok(JSON.stringify(r).length < 40000, 'por debajo del tope del núcleo');
}));

test('embudo_seleccion: los errores llegan legibles a la IA', () => conBase(async ({ fabrica }) => {
  const { u } = await oficina(fabrica);
  await fallaParaLaIA(comoIA(u, 'embudo_seleccion', { estado: 'inventado' }), /No hay ningún estado «inventado».*coord_entrevista/);
  await fallaParaLaIA(comoIA(u, 'embudo_seleccion', { canal: 'nada' }), /No hay ningún canal «nada».*bolsa_ett/);
  await fallaParaLaIA(comoIA(u, 'embudo_seleccion', { inicio_desde: '2026-12-28', inicio_hasta: '2026-12-21' }), /no puede ser anterior/);
  await fallaParaLaIA(comoIA(u, 'embudo_seleccion', { inicio_desde: '2026-01-01', inicio_hasta: '2027-06-01' }), /como mucho 366/);
  await fallaParaLaIA(comoIA(u, 'embudo_seleccion', { inicio_desde: '2026-02-30' }), /fecha AAAA-MM-DD que exista/);
}));
