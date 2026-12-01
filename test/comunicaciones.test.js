// ============================================================
// LA COMUNICACIÓN SEMANAL DE HORAS (db/294, 25/11/2026)
// ============================================================
// Camilo: «siempre es cuando el trabajador no cumple con las horas que debe de
// hacer en la semana: si faltó un día, pero hizo 41 horas en la semana, pues
// está bien, nada de carta». «Siempre son 8». Solo propia. Cada martes. Sin
// SMS, por correo; sin email, que se diga.
'use strict';

const { conBase } = require('./apoyo/base');   // primero: sustituye services/db
const { test } = require('node:test');
const assert = require('node:assert/strict');

const cuenta = require('../modules/RRHH/comunicaciones');
const comunicaciones = require('../modules/RRHH/comunicaciones.service');
const firmas = require('../modules/RRHH/firmas.service');

// La semana del lunes 16 al domingo 22 de noviembre de 2026.
const DIAS = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21', '2026-11-22'];
const semana = (horas, extra = {}) => DIAS.map((dia, i) => ({
  dia, horas: horas[i] == null ? 0 : horas[i], marca: null, fuera: false, situacion: false, sinPlaza: false,
  clase: horas[i] === 'L' ? null : (horas[i] > 0 ? 'trabajado' : 'ausencia'), ...(extra[dia] || {}),
})).map(d => (d.horas === 'L' ? { ...d, horas: 0, marca: 'L' } : d));

test('la cuenta: 8 h por día planificado, lo que compensa, lo que no se pide', () => {
  // 5 días de trabajo y 2 libranzas: se le piden 40. Falta el lunes, se queda corto el miércoles: debe 8 + 2,7 = 10,7.
  const a = cuenta.calcular({ dias: semana([0, 8, 5.3, 8, 8, 'L', 'L']), alta: '2026-01-01' });
  assert.deepEqual([a.objetivo, a.horas, a.debe, a.carta], [40, 29.3, 10.7, true]);
  assert.deepEqual(a.lineas.map(l => [l.dia, l.tipo, l.debe]), [['2026-11-16', 'ausencia', 8], ['2026-11-18', 'menos', 2.7]]);
  // Camilo: «si tenía planificado 4 días para salir y 3 de descanso, 32 horas, sin importar el contrato».
  const cuatro = cuenta.calcular({ dias: semana([7.8, 8.1, 8, 7.4, 'L', 'L', 'L']), alta: '2026-01-01' });
  assert.deepEqual([cuatro.objetivo, cuatro.debe, cuatro.carta], [32, 0.7, false], 'por debajo de 2 h no hay carta');
  const cuatroMal = cuenta.calcular({ dias: semana([0, 8, 6, 8, 'L', 'L', 'L']), alta: '2026-01-01' });
  assert.deepEqual([cuatroMal.objetivo, cuatroMal.debe, cuatroMal.carta], [32, 10, true]);
  // Faltó un día pero hizo 41 h: nada.
  const b = cuenta.calcular({ dias: semana([0, 10, 10, 11, 10, 'L', 'L']), alta: '2026-01-01' });
  assert.deepEqual([b.debe, b.carta, b.lineas], [0, false, []]);
  // Un día largo compensa: el total es lo que debe en la semana, no la suma de los días.
  const c = cuenta.calcular({ dias: semana([6, 6, 6, 6, 12, 'L', 'L']), alta: '2026-01-01' });
  assert.equal(c.debe, 4);
  // Más libranzas de la cuenta: lo que el cuadrante no le dio no se le pide.
  assert.deepEqual(cuenta.calcular({ dias: semana([8, 7, 'L', 'L', 'L', 'L', 'L']), alta: '2026-01-01' }).objetivo, 16);
  // Vacaciones y lo justificado por RR. HH. no se piden.
  const d = cuenta.calcular({ dias: semana([0, 0, 8, 8, 8, 'L', 'L'], { '2026-11-16': { marca: 'V', clase: null }, '2026-11-17': { marca: 'V', clase: null } }),
    alta: '2026-01-01' });
  assert.deepEqual([d.objetivo, d.debe], [24, 0]);
  const e = cuenta.calcular({ dias: semana([0, 8, 8, 8, 8, 'L', 'L']), alta: '2026-01-01', justificadas: new Set(['2026-11-16']) });
  assert.equal(e.debe, 0, 'la ausencia que RR. HH. justificó no se debe');
  // Un día justificado que ya trae sus horas (J aprobada) cuenta como trabajado: no se pide Y suma.
  const j = cuenta.calcular({ dias: semana([0, 8, 8, 7, 0, 'L', 'L']), alta: '2026-01-01', justificadas: new Set(['2026-11-19']) });
  assert.deepEqual([j.objetivo, j.horas, j.debe], [40, 23, 17], 'el 19 justificado con 7 h no se descuenta del objetivo');
  // Entra el jueves: solo los días con contrato.
  const f = cuenta.calcular({ dias: semana([0, 0, 0, 8, 0, 'L', 'L'], Object.fromEntries(DIAS.slice(0, 3).map(x => [x, { fuera: true, clase: null }]))),
    alta: '2026-11-19' });
  assert.deepEqual([f.objetivo, f.debe], [16, 8]);
  // Los huecos de la plantilla.
  assert.deepEqual(cuenta.textos(a), { incidencias: '• 16 de noviembre de 2026 – 8 horas\n• 18 de noviembre de 2026 – 2,7 horas', total: '10,7 h' });
  assert.deepEqual(cuenta.semanaDe('2026-11-19'), { lunes: '2026-11-16', domingo: '2026-11-22' });
});

test('el martes: a la cola de Firmas, sin PDF y con SMS; sin email no se aprueba y lo dice', () => conBase(async ({ consulta, fabrica }) => {
  const diana = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
  await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, '/firmas'), ($1, '/firmas/aprobar')`, [diana.id]);
  const D = { usuarioId: diana.id, rol: 'oficina' };
  const corto = await fabrica.conductor({ nombre: 'CORTO' });
  const cumple = await fabrica.conductor({ nombre: 'CUMPLE' });
  const ett = await fabrica.conductor({ nombre: 'DE ETT', tipo: 'ett' });
  await consulta(`UPDATE conductor SET email = 'corto@ejemplo.test' WHERE id = $1`, [corto.id]);
  await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600111444', 'manual', TRUE)`, [corto.id]);
  const dias = new Map([
    [String(corto.id), semana([0, 8, 5.3, 8, 8, 'L', 'L'])],
    [String(cumple.id), semana([0, 10, 10, 11, 10, 'L', 'L'])],
    [String(ett.id), semana([0, 0, 0, 0, 0, 'L', 'L'])],
  ]);
  const r = await comunicaciones.prepararSemana('2026-11-16', { dias });
  assert.equal(r.nuevas, 1, 'solo el de propia que no llegó');
  assert.equal((await comunicaciones.prepararSemana('2026-11-16', { dias })).nuevas, 0, 'repetirlo no duplica');
  const env = (await consulta(`SELECT id::text AS id, tipo, estado, detalle FROM firma_envio WHERE conductor_id = $1`, [corto.id])).rows[0];
  assert.deepEqual([env.tipo, env.estado, env.detalle.debe, env.detalle.total], ['comunicacion', 'borrador', 10.7, '10,7 h']);
  assert.ok((await consulta(`SELECT 1 FROM tarea WHERE tipo = 'comunicaciones_semana' AND origen_id = '2026-11-16' AND estado <> 'cerrada'`)).rows.length);

  // Sin PDF se aprueba (plantilla); con el móvil, que la firma lleva código por SMS. La tarjeta de la semana se cierra sola.
  const a = await firmas.aprobarVarias({ ids: [env.id] }, D);
  assert.deepEqual([a.aprobadas, a.fallos.length], [1, 0]);
  assert.equal((await consulta(`SELECT estado FROM tarea WHERE tipo = 'comunicaciones_semana' AND origen_id = '2026-11-16'`)).rows[0].estado, 'cerrada');
  const p = (await firmas.delBot.pendientes()).find(x => x.id === env.id);
  assert.equal(p.detalle.incidencias.split('\n').length, 2);

  // Sin email: no se aprueba, y dice que se ponga el correo del conductor.
  await consulta(`UPDATE conductor SET email = NULL WHERE id = $1`, [cumple.id]);
  const sinEmail = new Map([[String(cumple.id), semana([0, 0, 8, 8, 8, 'L', 'L'])]]);
  await comunicaciones.prepararSemana('2026-11-16', { dias: sinEmail });
  const env2 = (await consulta(`SELECT id::text AS id, nota FROM firma_envio WHERE conductor_id = $1`, [cumple.id])).rows[0];
  assert.match(env2.nota, /Falta el email del conductor/);
  const b = await firmas.aprobarVarias({ ids: [env2.id] }, D);
  assert.equal(b.aprobadas, 0);
  assert.match(b.fallos[0].motivo, /falta el email del conductor/);
}));

// ── PERSONALIZAR LA CARTA Y MANDARLA POR SMS CERTIFICADO (db/317, 01/12/2026) ──
// Camilo: «que se pueda personalizar la carta: si fue suspendido, cuántos días
// quiero cobrarle, o cuántas horas de X día» y «que me deje escoger si lo
// apruebo para la gente o enviarlo directamente por Mensatek con el adjunto por PDF».

test('personalizar (la cuenta): cada día lo que se diga, 0 fuera; por contrato, repartido entre los días de la carta', () => {
  const dias = semana([0, 0, 0, 0, 'L', 'L', 'L']);
  const p = cuenta.personalizar({ dias, pedidos: { '2026-11-16': 10, '2026-11-17': 10, '2026-11-18': 10, '2026-11-19': 10, '2026-11-20': 0 } });
  assert.deepEqual([p.debe, p.carta, p.lineas.length], [40, true, 4]);
  assert.equal(cuenta.textos(p).total, '40 h');
  assert.throws(() => cuenta.personalizar({ dias, pedidos: { '2026-12-01': 8 } }), /no es de esa semana/);
  assert.throws(() => cuenta.personalizar({ dias, pedidos: { '2026-11-16': 30 } }), /de 0 a 24/);
  assert.equal(cuenta.personalizar({ dias, pedidos: { '2026-11-16': 0 } }).carta, false);
  // Un día que trabajó algo va como «menos», con lo que hizo.
  const corto = cuenta.personalizar({ dias: semana([4.8, 0, 0, 0, 0, 'L', 'L']), pedidos: { '2026-11-16': 5.2 } });
  assert.deepEqual(corto.lineas[0], { dia: '2026-11-16', tipo: 'menos', horas: 4.8, debe: 5.2 });
  // Por contrato: 40 h de contrato, 0 hechas, 4 días en la carta → 10 h cada uno (la regla de las cartas del mes).
  const lineas = ['2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'].map(dia => ({ dia, debe: 8 }));
  assert.deepEqual(Object.values(cuenta.porContrato({ lineas, contrato: 40, hizo: 0 })), [10, 10, 10, 10]);
  assert.deepEqual(Object.values(cuenta.porContrato({ lineas: lineas.slice(0, 3), contrato: 40, hizo: 0 })), [13.3, 13.3, 13.4], 'el resto, al último');
  assert.deepEqual(cuenta.porContrato({ lineas, contrato: 40, hizo: 41 }), {});
  // Qué fue cada día, en palabras.
  const d = semana([4.8, 0, 0, 0, 0, 'L', 'L'], { '2026-11-17': { situacion: true, clase: null }, '2026-11-18': { sinPlaza: true, clase: null } });
  const sit = [{ desde: '2026-09-19', hasta: '2026-11-17', estado: 'suspendido', motivo: 'suspensión de empleo y sueldo' }];
  assert.deepEqual(d.map(x => cuenta.queFue(x, { situaciones: sit, justificadas: new Set(['2026-11-19']) })),
    ['Trabajó 4,8 h', 'Suspendido: suspensión de empleo y sueldo', 'Sin plaza en el planificador', 'Justificado en Ausencias',
      'No salió (ausencia)', 'Libra', 'Libra']);
});

test('personalizar en Firmas y mandarla por SMS certificado con su PDF; Mensatek la deja notificada', () => conBase(async ({ consulta, fabrica }) => {
  const bitacora = require('../modules/Operaciones/bitacora.service');
  const mensatek = require('../services/mensatek');
  const parametros = require('../services/parametros');
  const adjuntos = require('../services/adjuntos');
  const sms = require('../modules/RRHH/sms.service');
  const reales = { dias: bitacora.diasDe, configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, cert: mensatek.certificado, cargar: mensatek.cargarPdf,
    valor: parametros.valor, subir: adjuntos.subirDelSistema, bytes: adjuntos.bytesDe };
  const mandados = [], subidos = [];
  try {
    const diana = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
    for (const k of ['/firmas', '/firmas/aprobar', '/sms', '/sms/enviar']) {
      await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [diana.id, k]);
    }
    const D = { usuarioId: diana.id, rol: 'oficina' };
    const otra = await fabrica.usuario({ rol: 'oficina', nombre: 'Sin SMS' });
    for (const k of ['/firmas', '/firmas/aprobar']) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [otra.id, k]);
    const O = { usuarioId: otra.id, rol: 'oficina' };

    // Cuatro días que no salió y tres sin plaza: la carta pide 32 h (8 por día planificado).
    const k = await fabrica.conductor({ nombre: 'SUSPENDIDO' });
    await consulta(`UPDATE conductor SET email = 'sus@ejemplo.test' WHERE id = $1`, [k.id]);
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600111555', 'manual', TRUE)`, [k.id]);
    const sinPlaza = Object.fromEntries(DIAS.slice(4).map(x => [x, { sinPlaza: true, clase: null }]));
    const dias = new Map([[String(k.id), semana([0, 0, 0, 0, 0, 0, 0], sinPlaza)]]);
    bitacora.diasDe = async () => dias;
    await comunicaciones.prepararSemana('2026-11-16', { dias });
    const env = (await consulta(`SELECT id::text AS id, detalle FROM firma_envio WHERE conductor_id = $1`, [k.id])).rows[0];
    assert.equal(env.detalle.debe, 32);

    // La semana para personalizarla: qué fue cada día y lo que sería por su contrato (40 h → 10 h en cada uno de los 4).
    const s = await firmas.semanaParaPersonalizar(env.id, D);
    assert.deepEqual([s.contrato, s.hizo, s.debe], [40, 0, 32]);
    assert.equal(s.dias[4].que, 'Sin plaza en el planificador');
    assert.deepEqual(Object.values(s.porContrato), [10, 10, 10, 10]);

    // Personalizarla: con motivo, solo por aprobar, y queda lo calculado.
    await assert.rejects(firmas.personalizar(env.id, { dias: s.porContrato }, D), /Di por qué/);
    await assert.rejects(firmas.personalizar(env.id, { dias: { '2026-11-16': 0 }, motivo: 'Nada' }, D), /0 horas no hay carta/);
    const r = await firmas.personalizar(env.id, { dias: s.porContrato, motivo: 'Suspendido y sin plaza: su contrato' }, D);
    assert.deepEqual([r.debe, r.total], [40, '40 h']);
    const f = await firmas.ficha(env.id, D);
    assert.equal(f.detalle.incidencias.split('\n')[0], '• 16 de noviembre de 2026 – 10 horas');
    assert.deepEqual([f.detalle.personalizada.calculado.debe, f.detalle.personalizada.motivo], [32, 'Suspendido y sin plaza: su contrato']);
    // Otra vez: lo calculado sigue siendo lo del sistema, no lo de la vez anterior.
    await firmas.personalizar(env.id, { dias: { '2026-11-16': 8 }, motivo: 'Solo el lunes' }, D);
    const f2 = await firmas.ficha(env.id, D);
    assert.deepEqual([f2.detalle.debe, f2.detalle.personalizada.calculado.debe], [8, 32]);
    await firmas.personalizar(env.id, { dias: s.porContrato, motivo: 'Al final, su contrato' }, D);

    // La carta en PDF, la que va dentro del SMS.
    const pdf = await firmas.cartaPdf(env.id, D);
    assert.equal(pdf.buffer.slice(0, 5).toString(), '%PDF-');

    // Por SMS: hace falta la llave de los SMS.
    await assert.rejects(firmas.aprobar(env.id, { canal: 'sms' }, O), e => e.status === 403);

    mensatek.configurado = () => true;
    let siguiente = 5000;
    mensatek.enviarCertificado = async x => { mandados.push(x); return { idMensaje: ++siguiente, creditos: 9 }; };
    // El PDF va antes a la biblioteca de Mensatek y el SMS lo cita (01/12/2026).
    const aMensatek = [];
    mensatek.cargarPdf = async x => { aMensatek.push(x); return x.nombre; };
    mensatek.certificado = async () => Buffer.from('%PDF-1.4 certificado');
    parametros.valor = async c => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS', 'mensatek.dias_validez': 3 }[c] ?? reales.valor(c));
    adjuntos.subirDelSistema = async x => {
      const b = [];
      for await (const t of x.cuerpo) b.push(Buffer.from(t));
      subidos.push({ ...x, buffer: Buffer.concat(b) });
      return { id: 900 + subidos.length };
    };
    adjuntos.bytesDe = async (tipo, dueno) => subidos.filter(x => x.tipo === tipo && x.duenoId === String(dueno))
      .map(x => ({ nombre: x.nombre, mime: x.mime, buffer: x.buffer }));

    const a = await firmas.aprobar(env.id, { canal: 'sms' }, D);
    assert.equal(a.canal, 'sms');
    await new Promise(res => setTimeout(res, 300));   // el SMS sale en segundo plano
    assert.equal(mandados.length, 1);
    assert.equal(mandados[0].movil, '34600111555');
    assert.ok(aMensatek[0] && Buffer.from(aMensatek[0].base64, 'base64').slice(0, 5).toString() === '%PDF-', 'con la carta en PDF');
    assert.equal(mandados[0].fichero, aMensatek[0].nombre, 'el SMS cita el PDF subido');
    let g = await firmas.ficha(env.id, D);
    assert.deepEqual([g.estado, g.canal, !!g.sms_envio_id], ['enviado', 'sms', true]);
    const smsEnvio = (await consulta(`SELECT origen, origen_id FROM sms_envio WHERE id = $1`, [g.sms_envio_id])).rows[0];
    assert.deepEqual([smsEnvio.origen, smsEnvio.origen_id], ['firma', env.id]);
    // No es cosa de YouTrust: ni el agente lo manda ni lo pone al día.
    assert.ok(!(await firmas.delBot.enviados()).some(x => x.id === env.id));

    // Mensatek certifica la entrega: queda notificado.
    await sms.recibirReport({ Servicio: 'SMSCERTIFICADO', Resultado: '14', Movil: '34600111555', idMensaje: String(siguiente) });
    g = await firmas.ficha(env.id, D);
    assert.equal(g.estado, 'notificado');
    assert.ok(g.sms && g.sms.certificado);
  } finally {
    bitacora.diasDe = reales.dias;
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar, certificado: reales.cert, cargarPdf: reales.cargar });
    parametros.valor = reales.valor;
    adjuntos.subirDelSistema = reales.subir;
    adjuntos.bytesDe = reales.bytes;
  }
}));

test('por SMS: si no llega vuelve a Diana con el error; las plantillas de YouTrust no van por SMS', () => conBase(async ({ consulta, fabrica }) => {
  const mensatek = require('../services/mensatek');
  const parametros = require('../services/parametros');
  const adjuntos = require('../services/adjuntos');
  const sms = require('../modules/RRHH/sms.service');
  const reales = { configurado: mensatek.configurado, enviar: mensatek.enviarCertificado, valor: parametros.valor, subir: adjuntos.subirDelSistema, bytes: adjuntos.bytesDe };
  try {
    const diana = await fabrica.usuario({ rol: 'oficina', nombre: 'Diana' });
    for (const k of ['/firmas', '/firmas/aprobar', '/sms', '/sms/enviar']) await consulta(`INSERT INTO usuario_permiso (usuario_id, clave) VALUES ($1, $2)`, [diana.id, k]);
    const D = { usuarioId: diana.id, rol: 'oficina' };
    const c = await fabrica.conductor({ nombre: 'NOLLEGA' });
    await consulta(`UPDATE conductor SET email = 'no@ejemplo.test' WHERE id = $1`, [c.id]);
    await consulta(`INSERT INTO conductor_telefono (conductor_id, e164, origen, principal) VALUES ($1, '+34600111666', 'manual', TRUE)`, [c.id]);
    await comunicaciones.prepararSemana('2026-11-16', { dias: new Map([[String(c.id), semana([0, 8, 8, 8, 8, 'L', 'L'])]]) });
    const env = (await consulta(`SELECT id::text AS id FROM firma_envio WHERE conductor_id = $1`, [c.id])).rows[0];

    // Sin Mensatek configurado (o sin los datos de la empresa en Parámetros) no sale, y el envío sigue por
    // aprobar (el SMS a medias, anulado). En modo pruebas no se mira la configuración: salta lo de Parámetros.
    adjuntos.subirDelSistema = async () => ({ id: 1 });
    adjuntos.bytesDe = async () => [];
    mensatek.configurado = () => false;
    await assert.rejects(firmas.aprobar(env.id, { canal: 'sms' }, D), /Mensatek no está configurado|en Parámetros/);
    assert.equal((await firmas.ficha(env.id, D)).estado, 'borrador');
    assert.equal((await consulta(`SELECT estado FROM sms_envio WHERE origen = 'firma' AND origen_id = $1`, [env.id])).rows[0].estado, 'anulado');

    mensatek.configurado = () => true;
    mensatek.enviarCertificado = async () => ({ idMensaje: 7100, creditos: 9 });
    parametros.valor = async k => ({ 'mensatek.telefono': '910000000', 'mensatek.cif': 'B00000000', 'mensatek.contacto': 'EMPRESA', 'mensatek.remitente': 'PRUEBAS' }[k] ?? reales.valor(k));
    await firmas.aprobar(env.id, { canal: 'sms' }, D);
    await new Promise(res => setTimeout(res, 300));
    // El teléfono no existe: vuelve a Diana, y de borrador se puede mandar otra vez (por donde se elija).
    await sms.recibirReport({ Servicio: 'SMSCERTIFICADO', Resultado: '50', Movil: '34600111666', idMensaje: '7100' });
    let f = await firmas.ficha(env.id, D);
    assert.equal(f.estado, 'error');
    assert.match(f.nota, /no llegó/);
    await firmas.aBorrador(env.id, {}, D);
    f = await firmas.ficha(env.id, D);
    assert.deepEqual([f.estado, f.canal, f.sms_envio_id], ['borrador', 'youtrust', null]);

    // Una carta de plantilla (la de incorporación) no tiene PDF: solo a firma.
    const cid = (await consulta(`INSERT INTO firma_envio (tipo, titulo, origen, origen_id, conductor_id, detalle)
      VALUES ('incorporacion', 'Carta', 'alta', '999', $1, '{}'::jsonb) RETURNING id::text AS id`, [c.id])).rows[0].id;
    await assert.rejects(firmas.aprobar(cid, { canal: 'sms' }, D), /plantilla de YouTrust/);
  } finally {
    Object.assign(mensatek, { configurado: reales.configurado, enviarCertificado: reales.enviar });
    parametros.valor = reales.valor;
    adjuntos.subirDelSistema = reales.subir;
    adjuntos.bytesDe = reales.bytes;
  }
}));
