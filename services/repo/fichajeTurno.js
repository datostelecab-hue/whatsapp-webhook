// ============================================================
// FICHAJE DE TURNO — SQL
// ============================================================
// Quién llevaba qué coche y en qué ventana. Antes eran cuatro funciones sobre
// una pestaña; aquí son consultas con índice.
//
// El cambio que importa no es la velocidad: es que un turno abierto por persona
// y por coche lo garantizan DOS ÍNDICES ÚNICOS (db/125), no el orden en que
// lleguen dos mensajes de WhatsApp. Con la hoja, dos personas abriendo turno
// sobre el mismo coche a la vez escribían dos filas y las dos se creían dueñas.

const db = require('../db');
const { HORA_DIA, nombreDePila, SEDE_FLOTA } = require('../nucleo');

const tel9 = t => String(t == null ? '' : t).replace(/\D/g, '').slice(-9);
const normMat = s => String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, '');

// La forma que espera el resto del módulo, que venía de la hoja: segundos desde
// 1970 y no fechas. Se traduce aquí para no tocar la lógica de Mapon, que ya
// está probada y habla en `ts`.
const seg = v => (v ? Math.floor(new Date(v).getTime() / 1000) : 0);

const aTurno = x => ({
  id: x.referencia,
  filaId: Number(x.id),
  // 'turno' = un conductor en su jornada; 'viaje' = alguien de la empresa que
  // coge un coche para algo (db/148).
  tipo: x.tipo || 'turno',
  telefono: x.telefono, conductorId: x.conductor_id ? String(x.conductor_id) : null,
  usuarioId: x.usuario_id ? String(x.usuario_id) : null,
  nombre: x.nombre || '',
  matricula: x.matricula || '', unitId: x.unit_id || '',
  driverId: x.mapon_driver_id || '', unitPrevia: x.unit_previa || '',
  inicio: seg(x.inicio), fin: seg(x.fin),
  // Cuándo pulsó «Voy al relevo» (0 = no lo ha pulsado).
  relevo: seg(x.relevo_at),
  km: x.km == null ? null : Number(x.km),
  kmRelevo: x.km_relevo == null ? null : Number(x.km_relevo),
  trayectos: Number(x.trayectos) || 0, atribuidos: Number(x.trayectos_atribuidos) || 0,
  estado: x.estado, notas: x.notas || '',
});

const CAMPOS = `id, referencia, tipo, telefono, conductor_id, usuario_id, nombre, matricula, vehiculo_id,
                unit_id, mapon_driver_id, unit_previa, inicio, fin, relevo_at, km, km_relevo,
                trayectos, trayectos_atribuidos, estado, notas`;

/** El turno abierto de un teléfono, o null. */
async function abiertoDe(telefono) {
  const r = await db.consulta(
    `SELECT ${CAMPOS} FROM fichaje_turno
      WHERE estado = 'abierto'
        AND right(regexp_replace(telefono, '[^0-9]', '', 'g'), 9) = $1`, [tel9(telefono)]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/**
 * EL ÚLTIMO COCHE QUE TUVO, si nadie lo ha cogido después (28/12/2026): su
 * último turno, ya cerrado, o null si tiene uno abierto, si no ha tenido
 * ninguno o si ese coche ha pasado luego por otra persona.
 */
async function ultimoSinCoger(telefono) {
  const r = await db.consulta(
    `WITH mio AS (
       SELECT * FROM fichaje_turno
        WHERE right(regexp_replace(telefono, '[^0-9]', '', 'g'), 9) = $1
        ORDER BY (estado = 'abierto') DESC, inicio DESC, id DESC
        LIMIT 1)
     SELECT ${CAMPOS} FROM mio
      WHERE estado <> 'abierto'
        AND NOT EXISTS (
          SELECT 1 FROM fichaje_turno o
           WHERE upper(regexp_replace(o.matricula, '[^A-Za-z0-9]', '', 'g')) = upper(regexp_replace(mio.matricula, '[^A-Za-z0-9]', '', 'g'))
             AND right(regexp_replace(o.telefono, '[^0-9]', '', 'g'), 9) <> $1
             AND (o.estado = 'abierto' OR o.inicio >= mio.inicio))`, [tel9(telefono)]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/** Turno abierto sobre esa matrícula por OTRA persona, o null. */
async function abiertoDeCoche(matricula, telefono) {
  const r = await db.consulta(
    `SELECT ${CAMPOS} FROM fichaje_turno
      WHERE estado = 'abierto'
        AND upper(regexp_replace(matricula, '[^A-Za-z0-9]', '', 'g')) = $1
        AND right(regexp_replace(telefono, '[^0-9]', '', 'g'), 9) <> $2`,
    [normMat(matricula), tel9(telefono)]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/** Todos los turnos abiertos. Los piden el cierre automático y el módulo del ciclo. */
async function abiertos() {
  const r = await db.consulta(
    `SELECT ${CAMPOS} FROM fichaje_turno WHERE estado = 'abierto' ORDER BY inicio`);
  return r.rows.map(aTurno);
}

/**
 * Los coches que han pasado alguna vez por el fichaje.
 *
 * Es lo que limita hasta dónde llega el repaso de bloqueos: al fichaje solo
 * llegan los teléfonos autorizados, así que el aislamiento por número alcanza
 * también al cron sin tener que apuntar matrículas a mano.
 */
async function unitsConocidos() {
  const r = await db.consulta(
    `SELECT DISTINCT unit_id FROM fichaje_turno WHERE btrim(unit_id) <> ''`);
  return r.rows.map(x => x.unit_id);
}

/**
 * Los coches que el REPASO puede bloquear: los que han pasado por un viaje o
 * por el turno de alguien con el bloqueo de motor ENCENDIDO.
 *
 * Desde el 28/09/2026 todo conductor de alta abre turno por WhatsApp, así que
 * «ha pasado por el libro» ya es casi toda la flota. Si el repaso siguiera
 * mirando solo eso, empezaría a cortar coches de gente a la que nadie ha
 * encendido el bloqueo —y el del taller, que ya no tiene a nadie en el
 * cuadrante que lo proteja—.
 */
async function unitsConControl() {
  const r = await db.consulta(
    `SELECT DISTINCT f.unit_id
       FROM fichaje_turno f
       LEFT JOIN conductor c ON c.id = f.conductor_id
      WHERE btrim(f.unit_id) <> ''
        AND (f.tipo = 'viaje' OR c.ficha_coche)`);
  return r.rows.map(x => x.unit_id);
}

/** ¿Tiene este conductor el bloqueo de motor encendido? (el botón «Fichaje» del planificador) */
async function controlMotorDe(conductorId) {
  if (!conductorId) return false;
  const r = await db.consulta(`SELECT ficha_coche FROM conductor WHERE id = $1`, [Number(conductorId)]);
  return !!(r.rows[0] && r.rows[0].ficha_coche);
}

// Los dos indices unicos que dicen "esta persona / este coche YA tiene turno
// abierto" (db/125). Se miran por su nombre para no confundirlos con cualquier
// otra unicidad de la tabla.
const ABIERTO = new Set(['uq_ft_persona_abierta', 'uq_ft_coche_abierto']);

/**
 * Abre un turno.
 *
 * Si la base dice que ya hay uno abierto —de esa persona o de ese coche— se
 * devuelve `null` en vez de reventar: quien llama ya tiene un mensaje bueno para
 * cada caso, y la carrera entre dos mensajes casi simultáneos es un caso
 * normal, no un error del programa.
 */
async function crear(t) {
  try {
    const r = await db.consulta(
      `INSERT INTO fichaje_turno
         (referencia, telefono, conductor_id, nombre, matricula, vehiculo_id,
          unit_id, mapon_driver_id, unit_previa, inicio, estado, notas, tipo, usuario_id)
       SELECT $1, $2, $3, $4, $5, v.id, $6, $7, $8, to_timestamp($9), 'abierto', $10, $11, $12
         FROM (SELECT 1) z
         LEFT JOIN vehiculo v
                ON v.matricula_norm = upper(regexp_replace($5, '[^A-Za-z0-9]', '', 'g'))
               AND v.baja_at IS NULL
       RETURNING ${CAMPOS}`,
      [t.id, t.telefono, t.conductorId || null, t.nombre || '', t.matricula,
       t.unitId || '', t.driverId || '', t.unitPrevia || '', t.inicio, t.notas || '',
       t.tipo === 'viaje' ? 'viaje' : 'turno', t.usuarioId || null]);
    return aTurno(r.rows[0]);
  } catch (e) {
    // SOLO los dos indices de "turno abierto" significan "ya lo tiene". Un
    // 23505 cualquiera —la referencia repetida, por ejemplo— NO es eso, y
    // tragarselo aqui lo disfrazaba: el conductor recibia "ya tienes un turno
    // abierto" cuando no lo tenia, y no habia forma de saber por que.
    if (e.code === '23505' && ABIERTO.has(e.constraint)) return null;
    throw e;
  }
}

/** Guarda los cambios de un turno (cerrarlo, sus km, sus notas). */
async function actualizar(t) {
  const r = await db.consulta(
    `UPDATE fichaje_turno
        SET fin = CASE WHEN $2::bigint > 0 THEN to_timestamp($2::bigint) END,
            km = $3, trayectos = $4, trayectos_atribuidos = $5,
            estado = $6, notas = $7,
            mapon_driver_id = $8, unit_previa = $9, km_relevo = $10
      WHERE referencia = $1
      RETURNING ${CAMPOS}`,
    [t.id, t.fin || 0, t.km == null ? null : t.km, t.trayectos || 0, t.atribuidos || 0,
     t.estado, t.notas || '', t.driverId || '', t.unitPrevia || '',
     t.kmRelevo == null ? null : t.kmRelevo]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/**
 * QUIÉN LLEVABA ESTE COCHE A ESTA HORA. La pregunta para la que existe todo
 * esto: la auditoría de flota puede pasar de señalar matrículas a señalar
 * personas.
 *
 * Un turno sin cerrar cuenta hasta ahora: alguien que sigue fuera sigue siendo
 * quien lleva el coche.
 */
async function quienLlevaba(matricula, cuandoTs) {
  const r = await db.consulta(
    `SELECT ${CAMPOS} FROM fichaje_turno
      WHERE upper(regexp_replace(matricula, '[^A-Za-z0-9]', '', 'g')) = $1
        AND inicio <= to_timestamp($2)
        AND COALESCE(fin, now()) >= to_timestamp($2)
      ORDER BY inicio DESC LIMIT 1`, [normMat(matricula), Number(cuandoTs)]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}


// ── Quién ficha (db/148) ────────────────────────────────────────────────────

/**
 * QUIÉN ESCRIBE, y si tiene el fichaje encendido.
 *
 * Se mira como usuario Y como conductor a la vez: un mismo número puede ser de
 * las dos cosas. Cuál manda lo decide `fichaje.participa` (primero el usuario).
 * Un conductor vale solo si está DE ALTA —el mismo criterio que el bot de
 * puertas—, y con CUALQUIERA de sus teléfonos vigentes: con el interruptor
 * encendido y de baja en la empresa no puede soltar un motor. Un usuario, solo
 * si está activo.
 *
 * `abierto` dice si ese número tiene un turno o un viaje sin cerrar. Hace falta
 * para una cosa concreta: a quien le apagan el fichaje a mitad de turno tiene
 * que poder terminarlo igual.
 */
async function personaPorTelefono(telefono) {
  const t9 = tel9(telefono);
  if (t9.length < 9) return { conductor: null, usuario: null, abierto: false };
  const r = await db.consulta(
    `SELECT 'conductor' AS de, c.id, c.ficha_coche AS activo, c.empleo_vigente AS vale,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                     btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
            c.nombre AS n, c.apellidos AS a, c.nombre_bolt AS b
       FROM conductor_telefono t
       JOIN conductor c ON c.id = t.conductor_id
      WHERE t.vigente_hasta IS NULL AND t.sufijo9 = $1 AND NOT c.es_centinela
     UNION ALL
     SELECT 'usuario', u.id, u.ficha_coche, (u.estado = 'activo'),
            btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')),
            u.nombre, u.apellidos, NULL
       FROM usuario u
      WHERE right(regexp_replace(COALESCE(u.telefono, ''), '[^0-9]', '', 'g'), 9) = $1
        AND length(regexp_replace(COALESCE(u.telefono, ''), '[^0-9]', '', 'g')) >= 9
     UNION ALL
     SELECT 'abierto', NULL, TRUE, TRUE, '', NULL, NULL, NULL
      WHERE EXISTS (SELECT 1 FROM fichaje_turno f
                     WHERE f.estado = 'abierto'
                       AND right(regexp_replace(f.telefono, '[^0-9]', '', 'g'), 9) = $1)`, [t9]);
  const de = k => r.rows.filter(x => x.de === k).map(x => ({
    id: String(x.id), nombre: (x.nombre || '').trim(), activo: !!x.activo, vale: !!x.vale,
    // Para saludar: «Hola, David», sin apellidos.
    pila: nombreDePila({ nombre: x.n, apellidos: x.a, nombreBolt: x.b }),
  }));
  // Si hubiera dos fichas con el mismo número, manda la que tiene el fichaje
  // encendido y vale (es la que alguien ha elegido a propósito); si no, la que vale.
  const elegir = xs => xs.find(x => x.activo && x.vale) || xs.find(x => x.vale) || xs[0] || null;
  return {
    conductor: elegir(de('conductor')),
    usuario: elegir(de('usuario')),
    abierto: r.rows.some(x => x.de === 'abierto'),
  };
}

/**
 * EL COCHE DE ESA MATRÍCULA SEGÚN NUESTRA BASE, para cuando Mapon no contesta
 * (05/10/2026: la cuenta suspendida por un pago). Con la misma forma que
 * `mapon.unidadPorMatricula` —{ unitId, matricula, vehiculo }— para que el turno
 * se abra igual; el `unitId` es el equipo de Mapon que tenemos apuntado, por si
 * Mapon vuelve con el turno abierto. Solo coches vivos. null si no está.
 */
async function cocheDeLaBase(matricula) {
  const m = normMat(matricula);
  if (!m) return null;
  const r = await db.consulta(
    `SELECT v.matricula, COALESCE(NULLIF(btrim(v.marca_modelo), ''), 'Vehículo') AS vehiculo,
            (SELECT a.externo_id FROM vehiculo_alias a
              WHERE a.vehiculo_id = v.id AND a.sistema = 'mapon' AND a.visto_hasta IS NULL
              ORDER BY a.id DESC LIMIT 1) AS unit_id
       FROM vehiculo v
      WHERE v.matricula_norm = $1 AND v.baja_at IS NULL
      LIMIT 1`, [m]);
  const x = r.rows[0];
  return x ? { unitId: x.unit_id ? String(x.unit_id) : '', matricula: x.matricula, vehiculo: x.vehiculo, deLaBase: true } : null;
}

/**
 * UNA CUENTA ACTIVA DE BOLT DE OTRA SEDE con ese teléfono, o null.
 *
 * Es como se reconoce a un conductor de BARCELONA (02/10/2026): no tienen ficha
 * —Camilo no tiene sus datos todavía—, pero sus cuentas de BOLT están en la base
 * desde db/174 con la empresa en la que se vieron. Solo las ACTIVAS: «si escribe
 * un número que no es de nuestra ficha, que busque a ver si coincide con algún
 * conductor activo de Barcelona». Con dos cuentas con el mismo número, la vista
 * más recientemente.
 *
 * Va aparte de `personaPorTelefono` porque solo se mira cuando el número no es
 * de nadie de aquí, y porque sin db/174 (falta la columna) contesta null en vez
 * de llevarse por delante el bot entero.
 *
 * Devuelve { id (la fila de conductor_externo), nombre (el de BOLT), pila, sede }.
 */
async function cuentaDeOtraSede(telefono) {
  const t9 = tel9(telefono);
  if (t9.length < 9) return null;
  let r;
  try {
    r = await db.consulta(
      `SELECT ce.id, ce.externo_id AS uuid, btrim(COALESCE(ce.externo_nombre, '')) AS nombre, fs.sede
         FROM conductor_externo ce
         JOIN flota fs ON fs.company_id = ce.bolt_company_id AND fs.sede <> $2
        WHERE ce.sistema = 'bolt' AND ce.externo_sufijo9 = $1 AND ce.estado_externo = 'active'
        ORDER BY ce.visto_at DESC NULLS LAST, ce.id DESC
        LIMIT 1`, [t9, SEDE_FLOTA]);
  } catch (e) {
    if (e.code === '42703') return null;   // db/174 sin aplicar: Barcelona aún no ha entrado
    throw e;
  }
  const x = r.rows[0];
  if (!x) return null;
  return { id: String(x.id), uuid: x.uuid || null, nombre: x.nombre, pila: nombreDePila({ nombreBolt: x.nombre }), sede: x.sede };
}

// EL DÍA OPERATIVO, en la base: de 05:00 a 05:00. El de noche que pregunta a
// la 01:00 sigue en la jornada de ayer, y su coche es el de ayer. `n` es el
// número del parámetro que lleva la hora de corte (HORA_DIA).
const diaOperativo = n => `(now() AT TIME ZONE 'Europe/Madrid' - make_interval(hours => $${n}::int))::date`;

/**
 * El coche (o los coches) que el cuadrante le da HOY a un conductor. Es lo que
 * el bot le propone al iniciar turno: «¿Empiezas en 1234ABC?». Sale de
 * f_cobertura con los eventos, igual que lo que pinta el planificador.
 */
async function cochesDelPlan(conductorId) {
  if (!conductorId) return [];
  const r = await db.consulta(
    `SELECT DISTINCT v.matricula, t.etiqueta AS turno, f.turno_id
       FROM f_cobertura(${diaOperativo(2)}, ${diaOperativo(2)}, TRUE) f
       JOIN vehiculo v ON v.id = f.vehiculo_id
       LEFT JOIN turno t ON t.id = f.turno_id
      WHERE f.conductor_id = $1
      ORDER BY f.turno_id, v.matricula`, [Number(conductorId), HORA_DIA]);
  return r.rows.map(x => ({ matricula: x.matricula, turno: x.turno || '' }));
}

/**
 * QUIÉN LLEVA ESTE COCHE, hoy o mañana, según el cuadrante, y si ficha.
 *
 * Es la pregunta que decide si al terminar se puede bloquear: si lo coge luego
 * alguien que todavía no ficha, bloquearlo le deja sin poder arrancar. Se mira
 * hoy Y mañana porque el que entra a las 05:00 ya es «mañana».
 */
async function quienesLlevan(matricula) {
  const r = await db.consulta(
    `SELECT DISTINCT c.id, c.ficha_coche,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                     btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre
       FROM f_cobertura(${diaOperativo(2)}, ${diaOperativo(2)} + 1, TRUE) f
       JOIN vehiculo v  ON v.id = f.vehiculo_id
       JOIN conductor c ON c.id = f.conductor_id
      WHERE v.matricula_norm = $1`, [normMat(matricula), HORA_DIA]);
  return r.rows.map(x => ({ conductorId: String(x.id), nombre: (x.nombre || '').trim(), fichaCoche: !!x.ficha_coche }));
}

/**
 * Los coches que lleva, hoy o mañana, ALGUIEN QUE NO FICHA. El repaso no los
 * toca: bloquearlos dejaría a esa persona sin poder arrancar. Una consulta para
 * toda la flota, en vez de una por coche.
 */
async function cochesConQuienNoFicha() {
  const r = await db.consulta(
    `SELECT DISTINCT v.matricula_norm AS matricula
       FROM f_cobertura(${diaOperativo(1)}, ${diaOperativo(1)} + 1, TRUE) f
       JOIN vehiculo v  ON v.id = f.vehiculo_id
       JOIN conductor c ON c.id = f.conductor_id
      WHERE NOT c.ficha_coche`, [HORA_DIA]);
  return new Set(r.rows.map(x => x.matricula));
}

/** Enciende o apaga el fichaje de un conductor, y deja escrito quién y cuándo. */
async function fijarFichaCoche(conductorId, activo, usuarioId) {
  const r = await db.consulta(
    `UPDATE conductor
        SET ficha_coche = $2, ficha_coche_at = now(), ficha_coche_por = $3
      WHERE id = $1
      RETURNING id, ficha_coche`, [Number(conductorId), !!activo, usuarioId || null]);
  if (!r.rowCount) throw new Error('No existe ese conductor');
  return { conductorId: String(r.rows[0].id), fichaCoche: !!r.rows[0].ficha_coche };
}

/** Quién tiene el fichaje encendido: conductores y gente de la empresa. */
async function activados() {
  const r = await db.consulta(
    `SELECT 'conductor' AS de, c.id,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                     btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
            to_char(c.ficha_coche_at AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY') AS desde,
            btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')) AS por,
            c.empleo_vigente AS vale
       FROM conductor c
       LEFT JOIN usuario u ON u.id = c.ficha_coche_por
      WHERE c.ficha_coche
     UNION ALL
     SELECT 'usuario', u.id, btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')),
            NULL, NULL, (u.estado = 'activo')
       FROM usuario u
      WHERE u.ficha_coche
      ORDER BY 1, 3`);
  return r.rows.map(x => ({ de: x.de, id: String(x.id), nombre: (x.nombre || '').trim(),
    desde: x.desde || null, por: (x.por || '').trim() || null, vale: !!x.vale }));
}

/**
 * «VOY AL RELEVO»: apunta (o quita) la hora a la que salió hacia el sitio donde
 * entrega el coche. Solo en un turno o viaje abierto: el viaje de la oficina
 * también la tiene desde el 29/10/2026, y la base lo admite desde db/224
 * (ck_ft_relevo; antes, solo turnos).
 */
async function marcarRelevo(referencia, si = true) {
  const r = await db.consulta(
    `UPDATE fichaje_turno
        SET relevo_at = CASE WHEN $2 THEN COALESCE(relevo_at, now()) END
      WHERE referencia = $1 AND estado = 'abierto'
      RETURNING ${CAMPOS}`, [referencia, !!si]);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/**
 * Apunta una orden de motor en el libro del ciclo. Desde el 30/09/2026 no solo
 * las de Tráfico a mano: también las del conductor (bloquear al terminar, soltar
 * al empezar), con `usuarioId` vacío (db/167).
 */
async function registrarOrdenMotor({ matricula, unitId, accion, motivo, hecho, respuesta, usuarioId }) {
  await db.consulta(
    `INSERT INTO fichaje_orden_motor (matricula, unit_id, accion, motivo, hecho, respuesta, usuario_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [normMat(matricula), String(unitId || ''), accion, String(motivo || '').trim(), !!hecho,
     String(respuesta || '').slice(0, 1000), usuarioId || null]);
}

// ── EL LIBRO DEL CICLO DE BLOQUEO DE MOTOR (30/09/2026) ─────────────────────
// Lo que lee el módulo «Ciclo de bloqueo de motor». `deTrafico` = la dio una
// persona desde el ERP; sin usuario, el conductor desde el bot.
const aOrden = x => ({
  matricula: x.matricula, unitId: x.unit_id || '',
  accion: x.accion, motivo: x.motivo || '', hecho: !!x.hecho, respuesta: x.respuesta || '',
  usuarioId: x.usuario_id ? String(x.usuario_id) : null,
  usuario: x.usuario || '',
  deTrafico: !!x.usuario_id,
  cuando: x.creado_at ? new Date(x.creado_at).toISOString() : null,
});
const CAMPOS_ORDEN = `o.matricula, o.unit_id, o.accion, o.motivo, o.hecho, o.respuesta, o.usuario_id,
  NULLIF(btrim(COALESCE(u.nombre, '') || ' ' || COALESCE(u.apellidos, '')), '') AS usuario, o.creado_at`;
const MAT_SQL = `upper(regexp_replace(matricula, '[^A-Za-z0-9]', '', 'g'))`;

/** La ÚLTIMA orden de motor de cada coche: es lo que dice en qué punto del ciclo está. */
async function ultimaOrdenPorCoche() {
  const r = await db.consulta(
    `SELECT DISTINCT ON (o.matricula) ${CAMPOS_ORDEN}
       FROM fichaje_orden_motor o
       LEFT JOIN usuario u ON u.id = o.usuario_id
      ORDER BY o.matricula, o.creado_at DESC, o.id DESC`);
  return r.rows.map(aOrden);
}

/** El último turno o viaje CERRADO de cada coche: quién lo dejó y cuándo. */
async function ultimoTurnoPorCoche() {
  const r = await db.consulta(
    `SELECT DISTINCT ON (${MAT_SQL}) ${CAMPOS} FROM fichaje_turno
      WHERE estado <> 'abierto'
      ORDER BY ${MAT_SQL}, fin DESC NULLS LAST, id DESC`);
  return r.rows.map(aTurno);
}

/** Lo que ha pasado con UN coche: sus órdenes de motor y sus turnos, lo último primero. */
async function historiaDelCoche(matricula, limite = 40) {
  const m = normMat(matricula);
  const [o, t] = await Promise.all([
    db.consulta(
      `SELECT ${CAMPOS_ORDEN} FROM fichaje_orden_motor o LEFT JOIN usuario u ON u.id = o.usuario_id
        WHERE o.matricula = $1 ORDER BY o.creado_at DESC, o.id DESC LIMIT $2`, [m, limite]),
    db.consulta(
      `SELECT ${CAMPOS} FROM fichaje_turno WHERE ${MAT_SQL} = $1 ORDER BY inicio DESC LIMIT $2`, [m, limite]),
  ]);
  return { ordenes: o.rows.map(aOrden), turnos: t.rows.map(aTurno) };
}

/**
 * LOS COCHES DEL PLANIFICADOR, hoy y mañana, con quién los lleva y si tiene el
 * bloqueo (la misma f_cobertura que `quienesLlevan`, para toda la flota de una
 * vez). Es lo que el ciclo tiene que tener dentro (Camilo, 26/10/2026: «mantén
 * todos los coches disponibles del planificador dentro del ciclo»).
 * → [{ matricula, llevan: [{ conductorId, nombre, fichaCoche }] }]
 */
async function cochesDelCuadrante() {
  const r = await db.consulta(
    `SELECT v.matricula_norm AS matricula,
            json_agg(DISTINCT jsonb_build_object('id', c.id, 'ficha', c.ficha_coche,
              'nombre', COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                                 btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))))) AS llevan
       FROM f_cobertura(${diaOperativo(1)}, ${diaOperativo(1)} + 1, TRUE) f
       JOIN vehiculo v  ON v.id = f.vehiculo_id
       JOIN conductor c ON c.id = f.conductor_id
      GROUP BY v.matricula_norm
      ORDER BY v.matricula_norm`, [HORA_DIA]);
  return r.rows.map(x => ({
    matricula: x.matricula,
    llevan: (x.llevan || []).map(p => ({ conductorId: String(p.id), nombre: String(p.nombre || '').trim(), fichaCoche: !!p.ficha }))
      .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
  }));
}

// ── EL CIERRE DE LAS 14 H, CON EL COCHE DELANTE (db/219) ─────────────────────
// Cuándo se le preguntó a quien lleva más de 14 h con el turno abierto si sigue
// en el coche, y hasta cuándo vale su «sí» (services/fichaje.revisarTurnosLargos).
// Sin db/219 la tabla no existe y el turno se cierra como antes: por eso se
// pregunta si está, y se recuerda unos minutos (se mira en cada mensaje al bot).

// Solo se recuerda lo que salió bien: si la consulta falla, se lanza y quien
// pregunta no hace nada esa vez. Recordar un fallo como «no está» era volver
// diez minutos al cierre a ciegas, también de quien acababa de decir que sigue.
// Un «sí» no cambia: la migración no se deshace.
let haySigue = null, haySigueAt = 0;
async function haySeguimiento() {
  if (haySigue === true) return true;
  if (haySigue === false && Date.now() - haySigueAt < 10 * 60 * 1000) return false;
  const r = await db.consulta(`SELECT to_regclass('public.fichaje_turno_sigue') IS NOT NULL AS hay`);
  haySigue = !!(r.rows[0] && r.rows[0].hay);
  haySigueAt = Date.now();
  return haySigue;
}

/**
 * Guarda el cierre de un turno SOLO si sigue abierto (el cierre de las 14 h,
 * db/219): si en medio lo cerró «Terminar turno» o un relevo, no se pisa.
 * → el turno guardado, o null si ya no estaba abierto.
 */
async function cerrarSiAbierto(t) {
  const r = await db.consulta(
    `UPDATE fichaje_turno
        SET fin = CASE WHEN $2::bigint > 0 THEN to_timestamp($2::bigint) END,
            km = $3, trayectos = $4, trayectos_atribuidos = $5,
            estado = $6, notas = $7
      WHERE referencia = $1 AND estado = 'abierto'
      RETURNING ${CAMPOS}`,
    [t.id, t.fin || 0, t.km == null ? null : t.km, t.trayectos || 0, t.atribuidos || 0, t.estado, t.notas || '']);
  return r.rows.length ? aTurno(r.rows[0]) : null;
}

/** Map(filaId del turno → { preguntadoAt, preguntas, confirmadoAt, sigueHasta }), en segundos. */
async function seguimientos(filaIds) {
  const ids = [...new Set((filaIds || []).map(Number).filter(Number.isFinite))];
  if (!ids.length) return new Map();
  const r = await db.consulta(
    `SELECT turno_id, preguntado_at, preguntas, confirmado_at, sigue_hasta
       FROM fichaje_turno_sigue WHERE turno_id = ANY ($1::bigint[])`, [ids]);
  return new Map(r.rows.map(x => [Number(x.turno_id), {
    preguntadoAt: seg(x.preguntado_at), preguntas: Number(x.preguntas) || 0,
    confirmadoAt: seg(x.confirmado_at), sigueHasta: seg(x.sigue_hasta),
  }]));
}

/** Apunta que se le acaba de preguntar si sigue en el coche. */
async function apuntarPregunta(filaId) {
  await db.consulta(
    `INSERT INTO fichaje_turno_sigue (turno_id, preguntado_at, preguntas) VALUES ($1, now(), 1)
     ON CONFLICT (turno_id) DO UPDATE SET preguntado_at = now(), preguntas = fichaje_turno_sigue.preguntas + 1`,
    [Number(filaId)]);
}

/** Ha dicho que sigue en el coche: hasta `hastaSeg` no se le cierra ni se le bloquea. */
async function confirmarSigue(filaId, hastaSeg) {
  await db.consulta(
    `INSERT INTO fichaje_turno_sigue (turno_id, confirmado_at, sigue_hasta) VALUES ($1, now(), to_timestamp($2::bigint))
     ON CONFLICT (turno_id) DO UPDATE SET confirmado_at = now(), sigue_hasta = to_timestamp($2::bigint)`,
    [Number(filaId), Math.floor(hastaSeg)]);
}

// ── «NO TENGO YO EL COCHE» (16/11/2026): quién lo lleva en BOLT ─────────────

/**
 * El último que salió en BOLT con ese coche (en viaje, en espera o en
 * descanso) desde `desdeSeg`: { uuid, nombre, desde, hasta } (segundos), o
 * null. Va por el índice del coche (idx_fv_tramo_veh) y solo mira desde que se
 * vinculó: lo de antes no dice quién lo tiene ahora.
 */
async function ultimoEnBoltDesde(matricula, desdeSeg) {
  // LATERAL: coche a coche por SU índice (vehiculo_uuid, desde). Sin él, el
  // planificador recorría hacia atrás el índice de fechas de TODOS los coches
  // hasta dar con uno de este: rápido si acababa de moverse, media tabla si
  // llevaba días parado (no consultas pesadas en producción: 12/11/2026).
  const r = await db.consulta(
    `SELECT t.conductor_uuid AS uuid, fc.nombre,
            extract(epoch FROM t.desde)::bigint AS desde,
            extract(epoch FROM COALESCE(t.hasta, now()))::bigint AS hasta
       FROM (SELECT uuid FROM fv_vehiculo
              WHERE upper(regexp_replace(COALESCE(matricula, ''), '[^A-Za-z0-9]', '', 'g')) = $1) v
      CROSS JOIN LATERAL (
        SELECT x.conductor_uuid, x.desde, x.hasta
          FROM fv_tramo x
         WHERE x.vehiculo_uuid = v.uuid
           AND x.conductor_uuid IS NOT NULL
           AND x.situacion IN ('viaje', 'espera', 'descanso')
           AND x.desde > to_timestamp($2) - interval '2 days'
           AND COALESCE(x.hasta, now()) > to_timestamp($2)
         ORDER BY x.desde DESC
         LIMIT 1) t
       LEFT JOIN fv_conductor fc ON fc.uuid = t.conductor_uuid
      ORDER BY t.desde DESC
      LIMIT 1`, [normMat(matricula), Number(desdeSeg) || 0]);
  const x = r.rows[0];
  return x ? { uuid: x.uuid, nombre: x.nombre || '', desde: Number(x.desde), hasta: Number(x.hasta) } : null;
}

/**
 * A qué hora cogió el coche la cuenta `uuid` en BOLT, desde `desdeSeg`: su primer
 * tramo con el coche después del último de cualquier OTRA cuenta (o desde que
 * se vinculó), en segundos; o null. Es la hora de la entrega: a quien dice
 * «no tengo yo el coche» se le cierra ahí, no ahora.
 */
async function entregaEnBolt(matricula, uuid, desdeSeg) {
  const r = await db.consulta(
    `WITH v AS (
       SELECT uuid FROM fv_vehiculo
        WHERE upper(regexp_replace(COALESCE(matricula, ''), '[^A-Za-z0-9]', '', 'g')) = $1),
     otro AS (
       SELECT max(COALESCE(o.hasta, now())) AS hasta
         FROM v JOIN fv_tramo o ON o.vehiculo_uuid = v.uuid
        WHERE o.conductor_uuid IS NOT NULL AND o.conductor_uuid <> $2
          AND o.situacion IN ('viaje', 'espera', 'descanso')
          AND o.desde > to_timestamp($3) - interval '2 days'
          AND COALESCE(o.hasta, now()) > to_timestamp($3))
     SELECT extract(epoch FROM min(t.desde))::bigint AS desde
       FROM v JOIN fv_tramo t ON t.vehiculo_uuid = v.uuid
      WHERE t.conductor_uuid = $2
        AND t.situacion IN ('viaje', 'espera', 'descanso')
        AND t.desde > to_timestamp($3) - interval '2 days'
        AND COALESCE(t.hasta, now()) > GREATEST(to_timestamp($3), COALESCE((SELECT hasta FROM otro), to_timestamp($3)))`,
    [normMat(matricula), String(uuid || ''), Number(desdeSeg) || 0]);
  const d = r.rows[0] && r.rows[0].desde;
  return d == null ? null : Number(d);
}

/**
 * Corrige el estado y la nota de un turno YA CERRADO, solo si siguen como se
 * dejaron (`estadoAntes`, `notasAntes`): si otro camino lo ha tocado mientras
 * tanto, no se pisa. → true si lo ha corregido.
 */
async function corregirCierre({ referencia, estadoAntes, notasAntes, estado, notas }) {
  const r = await db.consulta(
    `UPDATE fichaje_turno SET estado = $4, notas = $5
      WHERE referencia = $1 AND estado = $2 AND COALESCE(notas, '') = $3`,
    [referencia, estadoAntes, notasAntes || '', estado, notas]);
  return r.rowCount > 0;
}

/**
 * La persona de una cuenta de BOLT: { conductorId, nombre, empleoVigente,
 * telefonos: [sufijo9, …] } (el principal primero), o null si la cuenta no
 * está enlazada a ninguna ficha.
 */
async function personaDeCuentaBolt(uuid) {
  const r = await db.consulta(
    `SELECT c.id, c.empleo_vigente,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''), btrim(c.nombre || ' ' || COALESCE(c.apellidos, ''))) AS nombre,
            COALESCE(array_agg(t.sufijo9 ORDER BY t.principal DESC, t.id) FILTER (WHERE t.sufijo9 IS NOT NULL), '{}') AS telefonos
       FROM conductor_externo ce
       JOIN conductor c ON c.id = ce.conductor_id AND NOT c.es_centinela
       LEFT JOIN conductor_telefono t ON t.conductor_id = c.id AND t.vigente_hasta IS NULL
      WHERE ce.sistema = 'bolt' AND ce.externo_id = $1
      GROUP BY c.id
      LIMIT 1`, [String(uuid || '')]);
  const x = r.rows[0];
  return x ? { conductorId: String(x.id), nombre: x.nombre, empleoVigente: !!x.empleo_vigente, telefonos: x.telefonos || [] } : null;
}

module.exports = {
  cochesDelCuadrante, haySeguimiento, seguimientos, apuntarPregunta, confirmarSigue, cerrarSiAbierto,
  ultimaOrdenPorCoche, ultimoTurnoPorCoche, historiaDelCoche,
  abiertoDe, ultimoSinCoger, abiertoDeCoche, abiertos, unitsConocidos, unitsConControl, controlMotorDe,
  crear, actualizar, quienLlevaba,
  personaPorTelefono, cuentaDeOtraSede, cocheDeLaBase, cochesDelPlan, quienesLlevan, cochesConQuienNoFicha,
  fijarFichaCoche, activados, marcarRelevo, registrarOrdenMotor,
  ultimoEnBoltDesde, personaDeCuentaBolt, entregaEnBolt, corregirCierre,
};
