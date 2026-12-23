// ============================================================
// CONDUCTORES — consultas contra PostgreSQL
// ============================================================
// Es lo que hoy hace la pantalla de Plantilla, pero de una pieza. Ahora mismo
// esa pantalla lee TRES hojas (tickets, tablero y CONDUCTORES_OUT) y las cruza
// en JavaScript por nombre; aquí sale de una consulta y el cruce lo hacen las
// claves, no los nombres.
//
// REGLA DE IDENTIDAD: el nombre NO identifica. Sirve para leer la fila, nada
// más. Quien identifica es el id, y hacia fuera el DNI y la cuenta de BOLT.
// Por eso el listado trae siempre esos dos y avisa de quién no tiene ninguno.
//
// Todo lo que tiene historial (empleo, situación, turno, teléfono, coche,
// libranza) se consulta por `repo/vigencia`: aquí no se repite ni un
// `hasta IS NULL`.

const db = require('../../services/db');
const vig = require('../../services/repo/vigencia');
// La ficha de pruebas (db/281): fuera de los recuentos y de la gestoría.
const pruebas = require('../../services/repo/fichaDePruebas');
// Las fichas de Barcelona (db/319) no salen en la Plantilla de Madrid ni en sus búsquedas.
const sedeFicha = require('../../services/repo/sedeFicha');
const legajoEnLimpio = require('./legajo');
const audit = require('../../services/repo/auditoria');
const jornada = require('./jornada');
const { diasLibra } = require('../Vacaciones/libranzas');
// Lo que cabe en cada columna de texto, para decirlo antes de que falle (09/10/2026).
const largos = require('../../services/repo/largos');

// Nombre para mostrar. Se arma en SQL para poder ordenar y buscar por él.
const NOMBRE = `btrim(COALESCE(NULLIF(btrim(c.nombre_bolt), ''), COALESCE(c.apellidos || ', ', '') || c.nombre))`;
// El nombre a MOSTRAR: siempre nos guiamos por el de BOLT. Si no tiene cuenta de
// BOLT con nombre, el suyo con "(sin nombre de BOLT)" para que aparezca algo y no un
// guion; y si tampoco tiene, su id. Requiere el LATERAL `bolt` (externo_nombre).
const NOMBRE_BOLT = `COALESCE(NULLIF(btrim(bolt.externo_nombre), ''), NULLIF(${NOMBRE}, '') || ' (sin nombre de BOLT)', '#' || c.id::text)`;

// QUIÉN DIO UNA BAJA (19/10/2026, Camilo: «en la ficha agrega las iniciales del
// usuario que le dio de baja»). Sale de la auditoría: `darDeBaja` apunta en
// cambio_campo el campo 'baja' con quién y cuándo, y el valor empieza por la
// fecha de la baja. Las de la carga inicial no tienen usuario: sin iniciales.
// Las iniciales, la del nombre y la del primer apellido («Laura Blanco» → LB;
// «Victor», sin apellidos → V). Necesita `u` (usuario) y `cc` (cambio_campo).
const QUIEN_BAJA = `btrim(u.nombre || ' ' || COALESCE(u.apellidos, '')) AS baja_por,
       upper(left(btrim(u.nombre), 1)) || COALESCE(upper(left(split_part(btrim(u.apellidos), ' ', 1), 1)), '') AS baja_iniciales,
       cc.cambiado_at AS baja_puesta_at`;

/**
 * El listado con todo lo que la pantalla necesita, en UNA consulta.
 *
 * `momento` permite mirar la plantilla de una fecha pasada: quién estaba de
 * alta, en qué turno y en qué coche. Hoy eso no se puede saber.
 */
async function listar({ id, momento, soloVigentes = false, tipo, situacion, turnoId } = {}) {
  const params = [momento || null];
  const donde = [];
  // La ficha de pruebas (db/281) sale, con su marca: en Plantilla se edita.
  const colPrueba = await pruebas.columna('c');
  // Por omisión salen TODOS: los de alta, los que están de vacaciones o de baja
  // médica, y los que ya se fueron. La plantilla es la gente que ha pasado por
  // aquí, y esconder a quien causó baja obliga a ir a buscarla a otro sitio.
  // Quien quiera solo a los contratados lo pide con `soloVigentes`.
  if (id) { params.push(Number(id)); donde.push(`c.id = $${params.length}`); }
  else if (soloVigentes) donde.push('c.empleo_vigente');
  if (tipo)      { params.push(tipo);            donde.push(`e.tipo = $${params.length}`); }
  if (situacion) { params.push(situacion);       donde.push(`(CASE WHEN NOT c.empleo_vigente THEN 'baja_empresa' ELSE COALESCE(s.estado, 'activo') END) = $${params.length}`); }
  // Mismo turno que se PINTA: el del historial o, si no lo hay, el de su plaza.
  if (turnoId)   { params.push(Number(turnoId)); donde.push(`COALESCE(th.turno_id, pl.turno_id) = $${params.length}`); }
  // Las de Barcelona (db/319) tienen su Plantilla: aquí no salen (por id, sí: se abre la que se pide).
  const deMadrid = id ? '' : await sedeFicha.deMadrid('c');

  const sqlLista = `
    WITH ref AS (SELECT COALESCE($1::date, CURRENT_DATE) AS dia)
    SELECT c.id,
           ${NOMBRE_BOLT}                  AS nombre_completo,
           ${NOMBRE}                       AS nombre_legal,
           c.nombre, c.apellidos, c.nombre_ss,
           c.dni_tipo, c.dni_nie, c.nacionalidad, c.email,
           -- Para el Excel de la plantilla (26/10/2026, Camilo): la dirección
           -- (la columna generada con sus piezas) y la zona que Tráfico le pone
           -- en el planificador («poner zona»: el barrio, no la localidad).
           c.direccion, c.barrio,
           -- Número de afiliación a la Seguridad Social. Quien va por ETT no lo
           -- tiene con nosotros: lo cotiza la ETT.
           c.naf,
           -- Si tiene el legajo de la gestoría (db/284): solo el sí o el no, para «Fichas con huecos».
           (c.legajo IS NOT NULL) AS tiene_legajo,
           c.es_centinela, ${colPrueba}, c.empleo_vigente,

           -- Empleo vigente en la fecha: propia o ETT, desde cuándo, y con qué
           -- jornada (para poder cambiarla desde la ficha sin adivinarla).
           e.tipo AS empleo_tipo, e.ett_nombre, e.alta, e.baja, e.jornada_horas, e.jornada_dias,
           COALESCE(e.fecha_antiguedad, e.alta) AS antiguedad,
           -- Años de casa, que es lo que se mira de un vistazo.
           round(EXTRACT(EPOCH FROM (age((SELECT dia FROM ref),
                 COALESCE(e.fecha_antiguedad, e.alta)))) / 31557600, 1) AS anios,

           -- Situación. Quien NO tiene el empleo vigente está DE BAJA, diga lo que
           -- diga su historial (empleo_vigente = caché del periodo abierto; sin
           -- periodo abierto no está de alta, aunque su contrato cerrara HOY). El
           -- contrato manda sobre el estado. Antes esto miraba e.alta, y el día de
           -- una baja la persona seguía saliendo "Activo".
           CASE WHEN NOT c.empleo_vigente THEN 'baja_empresa'
                ELSE COALESCE(s.estado, 'activo') END           AS situacion,
           -- Contratado pero aún sin empezar. Antes esta gente salía como "Baja
           -- en la empresa", que es lo contrario de lo que pasa: se les acaba de
           -- contratar. Se les distingue por la ETIQUETA y no por el código, para
           -- que los filtros por situación sigan funcionando igual.
           CASE WHEN NOT c.empleo_vigente THEN 'Baja en la empresa'
                WHEN e.alta > ref.dia     THEN 'Entra el ' || to_char(e.alta, 'DD/MM')
                ELSE COALESCE(ce.etiqueta, 'Activo') END        AS situacion_etiqueta,
           -- Y se dice a las claras, para que una pantalla pueda separarlos.
           (c.empleo_vigente AND e.alta IS NOT NULL AND e.alta > ref.dia) AS aun_no_empieza,
           CASE WHEN NOT c.empleo_vigente THEN TRUE
                ELSE COALESCE(ce.es_ausencia, FALSE) END        AS ausente,
           -- Si se fue, la fecha que importa es la de su baja, no la del estado.
           CASE WHEN NOT c.empleo_vigente THEN ultimo.baja ELSE s.desde END AS situacion_desde,
           s.hasta_previsto,
           ultimo.baja        AS fecha_baja,
           ultimo.motivo_baja,
           ultimo.baja_por, ultimo.baja_iniciales, ultimo.baja_puesta_at,
           -- Y DE QUÉ ERA ese último contrato (20/10/2026). Quien ya se fue no
           -- tiene periodo vivo (e = NULL), y la ficha ponía «Plantilla propia»
           -- por defecto: María del Pilar Torres Galán, de GiGroup, salió así el
           -- día después de su baja. Las pantallas usan esto cuando no hay «e».
           ultimo.tipo AS ultimo_tipo, ultimo.ett_nombre AS ultimo_ett_nombre,
           ultimo.jornada_horas AS ultimo_jornada_horas, ultimo.alta AS ultimo_alta,

           -- Turno: el del historial si alguien lo puso a mano; si no, el de su
           -- PLAZA, que es donde vive de verdad (ver el LATERAL pl, abajo).
           COALESCE(th.turno_id, pl.turno_id) AS turno_id,
           COALESCE(t.etiqueta, pl.turno)     AS turno,

           tel.e164 AS telefono,

           -- Cuenta de BOLT. La activa manda: hay gente con varias.
           bolt.externo_id AS bolt_id, bolt.estado_externo AS bolt_estado,

           -- Coche y plaza de hoy. AGRUPADOS: unir con asignacion a pelo
           -- duplicaba la fila de quien tuviera dos plazas abiertas, y esto es
           -- una lista de personas, no de plazas.
           coche.matricula, coche.vehiculo_id, coche.rol, coche.zona,
           coche.plazas AS plazas_abiertas,

           -- Libranzas como 'L M' y no como siete columnas. MANDA SU PLAZA del
           -- cuadrante, que es lo que de verdad se cumple; el patrón apuntado a
           -- mano (al darle de alta, o en Plantilla) solo vale mientras no
           -- tiene plaza (25/11/2026: antes era al revés, y lo apuntado en el
           -- alta tapaba para siempre lo que decía el planificador).
           COALESCE(pl.libra, lib.dias) AS libranzas,
           (pl.libra IS NOT NULL) AS libranzas_del_cuadrante,

           -- Documentación obligatoria que le falta. Sale de v_documento_falta,
           -- que es la única definición de "obligatorio" del sistema.
           docs.faltan AS docs_faltan,

           -- LA CALIFICACIÓN A-D. Se pinta en la tabla y se filtra por ella: es
           -- la pregunta con la que se abre la plantilla —"a quién tengo en D"—
           -- y sin la letra en el listado habría que abrir a la gente de una en
           -- una para saberlo.
           cal.letra          AS calificacion,
           cal.total          AS calificacion_total,
           cal.tope_aplicado  AS calificacion_tope,
           cal.horas_prom     AS calificacion_horas,
           cal.util_prom      AS calificacion_util,
           cal.excesos_total  AS calificacion_excesos,
           -- Hasta cuándo: los primeros días del mes la letra es la del mes
           -- cerrado (db/175), y el chip lo dice.
           cal.periodo_fin::text AS calificacion_hasta
    FROM conductor c
    CROSS JOIN ref
    LEFT JOIN v_conductor_calificacion cal ON cal.conductor_id = c.id
    -- El contrato abierto. SIN exigir que ya haya empezado: quien tiene fecha de
    -- alta para dentro de dos días está contratado, no de baja.
    --
    -- Antes esto exigía que el alta ya hubiera llegado, y el resultado era que
    -- la misma persona salía planificable en el planificador —que nunca miró esa
    -- fecha— y "Baja en la empresa" en esta pantalla. Dos sitios contradiciéndose
    -- sobre alguien que empieza el jueves.
    -- UN solo periodo por persona: el abierto manda; si no, el de alta más reciente
    -- de los que aún no han terminado. Antes se unían TODOS los no terminados y el
    -- día en que se cierra uno y se abre otro (re-alta el mismo día) la persona salía
    -- DUPLICADA, las dos filas como "Activo". Quien ya se fue (sin periodo vivo) cae a
    -- e = NULL y lo recoge el LATERAL ultimo (contrato cerrado) de abajo.
    LEFT JOIN LATERAL (
      SELECT tipo, ett_nombre, alta, baja, fecha_antiguedad, jornada_horas, jornada_dias
        FROM conductor_periodo_empleo
       WHERE conductor_id = c.id
         AND (baja IS NULL OR baja >= ref.dia)
       ORDER BY (baja IS NULL) DESC, alta DESC NULLS LAST
       LIMIT 1) e ON TRUE
    -- El último contrato CERRADO, para saber cuándo y por qué se fue quien ya
    -- no está. Sin esto, una baja es una fila sin fecha y sin explicación.
    -- Y QUIÉN la dio (ver QUIEN_BAJA).
    LEFT JOIN LATERAL (
      SELECT p.baja, p.motivo_baja, quien.baja_por, quien.baja_iniciales, quien.baja_puesta_at,
             p.tipo, p.ett_nombre, p.jornada_horas, p.alta
        FROM conductor_periodo_empleo p
        LEFT JOIN LATERAL (
          SELECT ${QUIEN_BAJA}
            FROM cambio_campo cc JOIN usuario u ON u.id = cc.usuario_id
           WHERE cc.tabla = 'conductor' AND cc.registro_id = c.id AND cc.campo = 'baja'
             AND left(cc.valor_ahora, 10) = to_char(p.baja, 'YYYY-MM-DD')
           ORDER BY cc.cambiado_at DESC LIMIT 1) quien ON TRUE
       WHERE p.conductor_id = c.id AND p.baja IS NOT NULL
       ORDER BY p.baja DESC LIMIT 1) ultimo ON NOT c.empleo_vigente
    -- El estado vigente, UNO solo: el más reciente que cubre hoy. Antes era un JOIN
    -- a pelo y, si quedaba un 'activo' viejo sin cerrar solapando con una ausencia
    -- nueva (p. ej. una baja médica), tomaba el que fuera -o duplicaba la fila-. Se
    -- coge el de fecha desde más reciente, que es el que manda.
    LEFT JOIN LATERAL (
      SELECT estado, desde, hasta_previsto FROM conductor_estado_hist
       WHERE conductor_id = c.id
         AND desde <= ref.dia AND (hasta IS NULL OR hasta >= ref.dia)
       ORDER BY desde DESC, id DESC LIMIT 1) s ON TRUE
    LEFT JOIN cat_estado_conductor ce ON ce.codigo = s.estado
    LEFT JOIN conductor_turno_hist th
           ON th.conductor_id = c.id
          AND th.desde <= ref.dia AND (th.hasta IS NULL OR th.hasta >= ref.dia)
    LEFT JOIN turno t ON t.id = th.turno_id
    LEFT JOIN LATERAL (
      SELECT e164 FROM conductor_telefono
       WHERE conductor_id = c.id AND vigente_hasta IS NULL
       ORDER BY principal DESC, id LIMIT 1) tel ON TRUE
    LEFT JOIN LATERAL (
      SELECT externo_id, estado_externo, externo_nombre FROM conductor_externo
       WHERE conductor_id = c.id AND sistema = 'bolt' AND visto_hasta IS NULL
       -- La cuenta activa primero: es la que usa el sistema para cruzar horas.
       ORDER BY (estado_externo = 'active') DESC, visto_desde DESC LIMIT 1) bolt ON TRUE
    LEFT JOIN LATERAL (
      SELECT string_agg(DISTINCT v.matricula, ' + ' ORDER BY v.matricula) AS matricula,
             min(v.id)                                                    AS vehiculo_id,
             string_agg(DISTINCT sl.rol, ', ')                            AS rol,
             string_agg(DISTINCT bz.nombre, ', ')                         AS zona,
             count(*)::int                                                AS plazas
        FROM asignacion a
        JOIN plaza p      ON p.id = a.plaza_id
        JOIN cat_slot sl  ON sl.slot = p.slot
        JOIN vehiculo v   ON v.id = p.vehiculo_id
        LEFT JOIN base_zona bz ON bz.id = v.base_zona_id
       WHERE a.conductor_id = c.id
         AND a.desde <= ref.dia AND (a.hasta IS NULL OR a.hasta >= ref.dia)) coche ON TRUE
    LEFT JOIN LATERAL (
      SELECT string_agg(
               CASE d.dia_semana WHEN 1 THEN 'L' WHEN 2 THEN 'M' WHEN 3 THEN 'X'
                                 WHEN 4 THEN 'J' WHEN 5 THEN 'V' WHEN 6 THEN 'S'
                                 ELSE 'D' END, ' ' ORDER BY d.dia_semana) AS dias
        FROM patron_libranza pl
        JOIN patron_libranza_dia d ON d.patron_id = pl.id
       WHERE pl.conductor_id = c.id
         AND pl.desde <= ref.dia AND (pl.hasta IS NULL OR pl.hasta >= ref.dia)) lib ON TRUE
    -- TURNO Y LIBRANZA REALES: los de su plaza en el cuadrante.
    --
    -- conductor_turno_hist y patron_libranza son del modelo viejo y están
    -- prácticamente vacías (3 filas y 0): por eso la columna Turno salía en
    -- blanco para 218 de 220 y la de libranzas para todos. Lo que de verdad
    -- dice en qué turno va alguien es la PLAZA que ocupa (cat_slot.turno_id), y
    -- lo que dice qué días libra es la MISMA regla que aplica f_cobertura:
    -- el CT trabaja los días de asignacion_dia; el fijo, todos menos el
    -- descanso de su coche (ver el LATERAL de abajo). Se repite aquí en vez de llamar a f_cobertura
    -- porque esto es el PATRÓN de la semana, no lo que pasó un día concreto:
    -- una ausencia no cambia los días que libra.
    LEFT JOIN LATERAL (
      SELECT string_agg(DISTINCT tt.etiqueta, ' + ' ORDER BY tt.etiqueta) AS turno,
             min(s3.turno_id)                                             AS turno_id,
             (SELECT string_agg(CASE g.n WHEN 1 THEN 'L' WHEN 2 THEN 'M' WHEN 3 THEN 'X'
                                         WHEN 4 THEN 'J' WHEN 5 THEN 'V' WHEN 6 THEN 'S'
                                         ELSE 'D' END, ' ' ORDER BY g.n)
                FROM generate_series(1, 7) AS g(n)
               -- Libra el día en que NINGUNA de sus plazas le hace trabajar.
               WHERE NOT EXISTS (
                 SELECT 1
                   FROM asignacion a4
                   JOIN plaza p4    ON p4.id = a4.plaza_id AND p4.baja_at IS NULL
                   JOIN cat_slot s4 ON s4.slot = p4.slot
                  WHERE a4.conductor_id = c.id
                    AND a4.desde <= ref.dia AND (a4.hasta IS NULL OR a4.hasta >= ref.dia)
                    AND (CASE WHEN s4.rol = 'CT'
                           THEN EXISTS (SELECT 1 FROM asignacion_dia ad
                                         WHERE ad.asignacion_id = a4.id AND ad.dia_semana = g.n)
                           ELSE NOT EXISTS (
                             SELECT 1 FROM vehiculo_descanso vd
                               JOIN vehiculo_descanso_dia vdd ON vdd.descanso_id = vd.id
                              WHERE vd.vehiculo_id = p4.vehiculo_id
                                -- el del coche o el de su turno (coche sin CT, db/203)
                                AND (vd.turno_id IS NULL OR vd.turno_id = s4.turno_id)
                                AND vd.desde <= ref.dia
                                AND (vd.hasta IS NULL OR vd.hasta >= ref.dia)
                                AND vdd.dia_semana = g.n)
                         END))) AS libra
        FROM asignacion a3
        JOIN plaza p3    ON p3.id = a3.plaza_id AND p3.baja_at IS NULL
        JOIN cat_slot s3 ON s3.slot = p3.slot
        LEFT JOIN turno tt ON tt.id = s3.turno_id
       WHERE a3.conductor_id = c.id
         AND a3.desde <= ref.dia AND (a3.hasta IS NULL OR a3.hasta >= ref.dia)
      -- Sin plaza no hay fila: quien no tiene coche no "libra los siete días".
      HAVING count(*) > 0) pl ON TRUE
    LEFT JOIN LATERAL (
      SELECT array_agg(f.etiqueta ORDER BY f.etiqueta) AS faltan
        FROM v_documento_falta f WHERE f.conductor_id = c.id) docs ON TRUE
    WHERE NOT c.es_centinela${deMadrid}
      ${donde.length ? 'AND ' + donde.join(' AND ') : ''}
    -- POR LA FECHA QUE LA LISTA ENSEÑA, DE LA MÁS RECIENTE A LA MÁS ANTIGUA.
    --
    -- Alfabético ordena una guía de teléfonos, no una plantilla: en una lista de
    -- doscientas personas, las que se acaban de incorporar son las que hay que
    -- mirar —les falta documentación, no tienen cuenta de BOLT, están en periodo
    -- de prueba— y estaban repartidas por toda la lista según su apellido.
    --
    -- Y ES LA MISMA COLUMNA QUE SE PINTA, no una cualquiera. La columna «Desde»
    -- enseña el alta de quien está vigente y la BAJA de quien ya no está —porque
    -- de quien se fue lo que importa es cuándo se fue—, y ordenar por el alta
    -- dejaba esa bandeja con fechas que parecían puestas al azar. La baja del
    -- último contrato cerrado
    -- solo existe si no está vigente, así que el COALESCE dice exactamente lo
    -- mismo que la celda: los recién llegados arriba en una bandeja, los que
    -- acaban de irse arriba en la otra.
    --
    -- La fecha puede faltar (fichas antiguas sin ella): esas van al final, no al
    -- principio, porque una fecha que no existe no es una incorporación de hoy.
    --
    -- Y el nombre se queda de desempate, para que dos altas del mismo día salgan
    -- siempre en el mismo orden: sin él, dos recargas de la misma pantalla
    -- podían dar dos ordenaciones distintas de las mismas personas.
    --
    -- EL ORDEN LO PONE LA BASE Y LOS FILTROS NO LO TOCAN: la pantalla filtra
    -- sobre esta misma lista sin reordenarla, así que el criterio vale igual
    -- mirando a todos, a los de baja o a los que entran.
    ORDER BY COALESCE(ultimo.baja, e.alta) DESC NULLS LAST, ${NOMBRE_BOLT}`;
  // Entre desplegar y aplicar db/203 no hay descanso por turno: la libranza,
  // como antes. La Plantilla no puede caerse esos minutos.
  const r = await db.consulta(sqlLista, params).catch(e => {
    if (e.code !== '42703') throw e;
    return db.consulta(sqlLista.replace(/AND \(vd\.turno_id IS NULL OR vd\.turno_id = s4\.turno_id\)/, ''), params);
  });

  // LA BAJA PROGRAMADA (db/191): sigue de alta, y se dice cuándo se va. Va en
  // su propia consulta para que, sin la migración, la lista salga igual.
  const programadas = await bajasProgramadas();
  const aEsCorta = iso => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

  // Lo que le falta a cada ficha. Se calcula aquí y no en la vista para que
  // valga igual en la pantalla, en un aviso o en un informe.
  return r.rows.map(c => {
    const p = c.empleo_vigente ? programadas.get(Number(c.id)) : null;
    return {
      ...c, faltan: faltantesDe(c),
      baja_prevista: p ? p.fecha : null,
      baja_prevista_motivo: p ? p.motivo : null,
      ...(p ? { situacion_etiqueta: `${c.situacion_etiqueta} · se va el ${aEsCorta(p.fecha)}` } : {}),
    };
  });
}

/**
 * Qué le falta a una ficha para estar completa. El orden importa: lo primero
 * es lo que más duele. Sin cuenta de BOLT no se le imputan horas, y sin
 * teléfono el bot no puede hablar con esa persona.
 */
function faltantesDe(c) {
  const f = [];
  // A quien ya no trabaja aquí no se le exige nada: su ficha se queda como
  // estaba. Si no, el listado se llenaría de avisos sobre gente que se fue hace
  // años y taparían los de la gente que sí está.
  if (c.empleo_vigente === false) return f;

  if (!c.bolt_id) f.push('cuenta de BOLT');
  // Tenerla desactivada es igual de malo que no tenerla: BOLT deja de mandar
  // sus horas y el conductor desaparece del control de trafico sin avisar.
  else if (c.bolt_estado && c.bolt_estado !== 'active') f.push(`cuenta de BOLT ${c.bolt_estado}`);
  if (!c.telefono) f.push('teléfono');
  // Dos plazas abiertas a la vez casi siempre es un error de planificacion: la
  // persona figura conduciendo dos coches el mismo dia.
  if (c.plazas_abiertas > 1) f.push(`${c.plazas_abiertas} plazas a la vez`);
  if (!c.dni_nie)  f.push('DNI');
  // A un ETT no se le exige la ficha legal completa: entra con nombre, DNI y
  // fecha, y por eso se le puede planificar antes de existir en BOLT.
  if (c.empleo_tipo !== 'ett') {
    if (!c.nombre_ss) f.push('nombre de la Seguridad Social');
    if (!c.email)     f.push('correo');
    // El código de la gestoría (db/284): por él se cruzan sus ficheros. Solo la
    // plantilla propia («solo plantilla propia», Camilo, 25/11/2026).
    if (c.tiene_legajo === false) f.push('legajo de la gestoría');
  }
  // Papeles. La lista de cuáles son obligatorios vive en cat_tipo_documento, no
  // aquí: añadir uno nuevo no debería obligar a tocar código.
  (c.docs_faltan || []).forEach(d => f.push(d));
  return f;
}

// Una URL suelta dentro de un texto. La puntuación final no es del enlace: un
// punto detrás de una dirección cierra la frase, y metido en el href da un 404.
const URL_SUELTA = /https?:\/\/[^\s<>"']+/g;

/**
 * LOS ENLACES QUE TRAE UN TICKET, que es donde está el justificante.
 *
 * Hay que mirar en DOS SITIOS, y en la práctica solo el segundo tiene algo: la
 * columna `adjuntos` está vacía en los 578 tickets que hay, porque el
 * formulario de Google no sube el fichero — deja una dirección de Drive dentro
 * del texto ("Adjuntar Certificados: https://…"). Leer solo `adjuntos` habría
 * dado una ficha que nunca enseña el justificante y nadie sabría por qué.
 *
 * El nombre sale de la ETIQUETA que el formulario escribió delante del enlace,
 * así que cada uno se llama como lo que se pidió en vez de "Adjunto" a todo.
 */
function enlacesDelTicket(desc, adjuntos) {
  const vistos = new Set();
  const fuera = [];
  const mete = (url, nombre) => {
    const u = String(url || '').replace(/[.,;:)\]]+$/, '');
    if (!/^https?:\/\//.test(u) || vistos.has(u)) return;
    vistos.add(u);
    fuera.push({ url: u, nombre: nombre || 'Adjunto' });
  };
  (Array.isArray(adjuntos) ? adjuntos : []).forEach(a => (typeof a === 'string'
    ? mete(a)
    : mete(a && (a.url || a.enlace), a && a.nombre)));
  String(desc || '').split(/[\r\n]+/).forEach(linea => {
    (linea.match(URL_SUELTA) || []).forEach(u => {
      const etiqueta = linea.slice(0, linea.indexOf(u)).replace(/[\s:·\-]+$/, '').trim();
      mete(u, etiqueta);
    });
  });
  return fuera;
}

/**
 * PONERLE CARA A CADA TRAMO: quién lo puso y de dónde salió.
 *
 * La fila del historial guarda dos números —el usuario y el ticket— y nada
 * más. El nombre del responsable y el justificante viven en su sitio y se leen
 * de ahí; copiarlos aquí sería una foto que envejece en cuanto el conductor
 * vuelva a subir el certificado corregido.
 */
async function ponerleCara(situaciones) {
  const ids = situaciones.filter(x => x.usuario_id || x.ticket_id).map(x => x.id);
  if (!ids.length) return;
  const r = await db.consulta(`
    SELECT h.id,
           NULLIF(TRIM(CONCAT_WS(' ', u.nombre, u.apellidos)), '') AS quien,
           t.id AS ticket_id, t.codigo AS ticket_codigo,
           t.descripcion AS ticket_desc, t.adjuntos AS ticket_adjuntos, t.subtipo_codigo AS ticket_subtipo
      FROM conductor_estado_hist h
      LEFT JOIN usuario u ON u.id = h.usuario_id
      LEFT JOIN ticket  t ON t.id = h.ticket_id
     WHERE h.id = ANY($1)`, [ids]);
  const porId = new Map(r.rows.map(x => [String(x.id), x]));
  situaciones.forEach(x => {
    const d = porId.get(String(x.id));
    if (!d) return;
    x.quien = d.quien || null;
    x.ticket = d.ticket_id
      // `subtipo`: para tapar los adjuntos de una baja médica (el parte) a quien
      // no tiene la llave de datos de salud (plantilla.controller, db/301).
      ? { id: Number(d.ticket_id), codigo: d.ticket_codigo, subtipo: d.ticket_subtipo,
          enlaces: enlacesDelTicket(d.ticket_desc, d.ticket_adjuntos) }
      : null;
  });
}

/**
 * EL HISTORIAL DE SITUACIONES de una persona, como lo enseña la ficha: cada
 * tramo con su etiqueta, quién lo puso y su ticket. Lo pide también la ficha de
 * Barcelona (23/12/2026): es la misma tabla para las dos sedes.
 */
async function historialDeSituaciones(id) {
  const situaciones = await vig.historial('situacion', Number(id));
  await ponerleCara(situaciones);
  return situaciones;
}

/**
 * A cada periodo de empleo cerrado, quién le dio la baja y cuándo (ver
 * QUIEN_BAJA): `baja_por`, `baja_iniciales` y `baja_puesta_at`. Se casa por la
 * fecha, y si hay varias apuntes con la misma, manda el último.
 */
async function conQuienDioLaBaja(id, empleos) {
  if (!empleos.some(e => e.baja)) return;
  const r = await db.consulta(
    `SELECT left(cc.valor_ahora, 10) AS fecha, ${QUIEN_BAJA}
       FROM cambio_campo cc JOIN usuario u ON u.id = cc.usuario_id
      WHERE cc.tabla = 'conductor' AND cc.registro_id = $1 AND cc.campo = 'baja'
      ORDER BY cc.cambiado_at DESC`, [id]);
  empleos.forEach(e => {
    if (!e.baja) return;
    const q = r.rows.find(x => x.fecha === vig.dia(e.baja));
    if (q) Object.assign(e, { baja_por: q.baja_por, baja_iniciales: q.baja_iniciales, baja_puesta_at: q.baja_puesta_at });
  });
}

/** Un conductor con todo lo suyo: quién es, dónde está y por dónde ha pasado. */
async function ficha(id, { momento } = {}) {
  const [c] = (await db.consulta(`
    SELECT c.*, ${NOMBRE} AS nombre_completo
      FROM conductor c WHERE c.id = $1`, [id])).rows;
  if (!c) return null;

  // El grueso sale de la capa común de vigencias: ni un SQL repetido.
  const [empleos, situaciones, turnos, telefonos, libranzas] = await Promise.all([
    vig.historial('empleo', id),
    historialDeSituaciones(id),
    vig.historial('turnoConductor', id),
    vig.historial('telefono', id),
    vig.historial('libranza', id),
  ]);

  await conQuienDioLaBaja(id, empleos);

  const cuentas = (await db.consulta(
    `SELECT id, sistema, externo_id, externo_nombre, estado_externo, visto_desde, visto_hasta
       FROM conductor_externo WHERE conductor_id = $1
      ORDER BY visto_hasta NULLS FIRST, sistema, visto_desde DESC`, [id])).rows;

  // Con qué nombre le conoce cada sistema. Es la pieza que explica por qué un
  // cruce salió bien o mal, y hoy no se puede consultar en ningún sitio.
  const alias = (await db.consulta(
    `SELECT tipo, alias, ambiguo, vigente FROM conductor_alias
      WHERE conductor_id = $1 ORDER BY vigente DESC, tipo, alias`, [id])).rows;

  const coches = (await db.consulta(`
    SELECT a.id, a.desde, a.hasta, v.matricula, v.id AS vehiculo_id,
           sl.rol, t.etiqueta AS turno, bz.nombre AS zona
      FROM asignacion a
      JOIN plaza p      ON p.id = a.plaza_id
      JOIN cat_slot sl  ON sl.slot = p.slot
      JOIN turno t      ON t.id = sl.turno_id
      JOIN vehiculo v   ON v.id = p.vehiculo_id
      LEFT JOIN base_zona bz ON bz.id = v.base_zona_id
     WHERE a.conductor_id = $1
     ORDER BY a.hasta NULLS FIRST, a.desde DESC`, [id])).rows;

  // Los días del patrón vigente, para pintarlos como semana.
  const diasLibranza = libranzas.length
    ? (await db.consulta(
        `SELECT patron_id, dia_semana FROM patron_libranza_dia
          WHERE patron_id = ANY($1) ORDER BY patron_id, dia_semana`,
        [libranzas.map(l => l.id)])).rows
    : [];

  // La misma fila que se ve en el listado: turno, coche, situación y faltantes
  // salen de una sola definición, así que la ficha nunca contradice a la tabla.
  const [fila] = await listar({ id, momento });

  // Su expediente de bajas programadas: la pendiente y las canceladas (db/191, db/193).
  const bajasProgramadas = await expedienteBajas(id);

  return {
    ...c,
    ...(fila || {}),
    empleos, situaciones, turnos, telefonos, cuentas, alias, coches,
    bajas_programadas: bajasProgramadas,
    // OJO: se llaman `patrones` y no `libranzas` a proposito. `libranzas` ya
    // viene del listado como texto legible ('L M'); si esto se llamara igual,
    // lo pisaria y la pantalla ensenaria un objeto.
    patrones: libranzas.map(l => ({
      ...l,
      dias: diasLibranza.filter(d => d.patron_id === l.id).map(d => d.dia_semana),
    })),
  };
}

/** Contadores de la cabecera. Una consulta, no una por tarjeta. */
async function resumen({ momento } = {}) {
  // Sin la ficha de pruebas ni las de Barcelona (db/319).
  const sinP = (await pruebas.fuera('c')) + (await sedeFicha.deMadrid('c'));
  const [porSituacion, porTipo, huecos] = await Promise.all([
    // Cuenta a TODO el mundo, incluidos los que ya no están: es lo que llena
    // los filtros de la pantalla, y un filtro que no ofrece "baja en la
    // empresa" hace imposible encontrar a quien se fue.
    //
    // La regla de la situación es la MISMA que en `listar`: sin contrato
    // abierto, la persona está de baja diga lo que diga su historial.
    db.consulta(`
      WITH ref AS (SELECT COALESCE($1::date, CURRENT_DATE) AS dia)
      SELECT CASE WHEN NOT c.empleo_vigente THEN 'baja_empresa'
                  ELSE COALESCE(s.estado, 'activo') END      AS codigo,
             CASE WHEN NOT c.empleo_vigente THEN 'Baja en la empresa'
                  ELSE COALESCE(ce.etiqueta, 'Activo') END   AS etiqueta,
             CASE WHEN NOT c.empleo_vigente THEN TRUE
                  ELSE COALESCE(ce.es_ausencia, FALSE) END   AS es_ausencia,
             count(*)::int personas
        FROM conductor c
        CROSS JOIN ref
        -- La MISMA regla que en listar: de baja = sin empleo vigente (no e.alta), y
        -- el estado más reciente que cubre hoy (UN solo, sin duplicar).
        LEFT JOIN LATERAL (
          SELECT estado FROM conductor_estado_hist
           WHERE conductor_id = c.id
             AND desde <= ref.dia AND (hasta IS NULL OR hasta >= ref.dia)
           ORDER BY desde DESC, id DESC LIMIT 1) s ON TRUE
        LEFT JOIN cat_estado_conductor ce ON ce.codigo = s.estado
       WHERE NOT c.es_centinela${sinP}
       GROUP BY 1, 2, 3 ORDER BY 3, 2`, [momento || null]),

    db.consulta(`
      WITH ref AS (SELECT COALESCE($1::date, CURRENT_DATE) AS dia)
      SELECT e.tipo, count(*)::int personas
        FROM conductor c
        CROSS JOIN ref
        JOIN LATERAL (
          SELECT tipo FROM conductor_periodo_empleo
           WHERE conductor_id = c.id AND (baja IS NULL OR baja >= ref.dia)
           ORDER BY (baja IS NULL) DESC, alta DESC NULLS LAST LIMIT 1) e ON TRUE
       WHERE NOT c.es_centinela${sinP}
       GROUP BY 1`, [momento || null]),

    db.consulta(`
      SELECT count(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM conductor_externo xb
                WHERE xb.conductor_id = c.id AND xb.sistema = 'bolt' AND xb.visto_hasta IS NULL)) sin_bolt,
             count(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM conductor_telefono xt
                WHERE xt.conductor_id = c.id AND xt.vigente_hasta IS NULL))                      sin_telefono,
             count(*) FILTER (WHERE c.dni_nie IS NULL)                                          sin_dni,
             count(*) FILTER (WHERE NOT EXISTS (
               SELECT 1 FROM asignacion a
                WHERE a.conductor_id = c.id AND a.hasta IS NULL))                               sin_coche
        FROM conductor c WHERE c.empleo_vigente AND NOT c.es_centinela${sinP}`),
  ]);

  return {
    porSituacion: porSituacion.rows,
    porTipo: porTipo.rows,
    huecos: huecos.rows[0],
  };
}

/** Catálogos para filtros y desplegables. */
async function catalogos() {
  const [situaciones, turnos, centros] = await Promise.all([
    // `es_fin_contrato` marca la que NO es una situación: 'Baja en la empresa' se
    // sigue eligiendo igual, pero no se guarda como estado — da de baja.
    // `fin_previsible` viaja también: es lo que dice si la pantalla tiene que
    // exigir la fecha de vuelta (vacaciones y permiso sí, baja médica no).
    db.consulta(`SELECT codigo, etiqueta, es_ausencia, es_fin_contrato, fin_previsible
                   FROM cat_estado_conductor ORDER BY orden, etiqueta`),
    db.consulta(`SELECT id, codigo, etiqueta FROM turno WHERE activo ORDER BY id`),
    db.consulta(`SELECT codigo, nombre FROM cat_centro_trabajo WHERE activo ORDER BY nombre`),
  ]);
  return {
    situaciones: situaciones.rows,
    turnos: turnos.rows,
    centros: centros.rows,
    tiposPermiso: await tiposPermiso(),
    tipos: [{ codigo: 'propia', etiqueta: 'Plantilla propia' }, { codigo: 'ett', etiqueta: 'ETT' }],
  };
}

/**
 * CAMPOS con las listas que viven en la base ya resueltas.
 *
 * `CAMPOS` es estatico y viaja a la pantalla como JSON, asi que no puede
 * traerse solo una lista que esta en una tabla. Se resuelve aqui, en el unico
 * sitio que sabe consultar, y la pantalla recibe las opciones ya hechas.
 */
async function campos() {
  const [cat, max] = await Promise.all([catalogos(), largos.de('conductor')]);
  // Cada campo con su tope (`max`): el formulario no deja escribir más de lo
  // que cabe en la columna (el piso, la puerta, el código postal: 10).
  const conTope = Object.fromEntries(Object.entries(CAMPOS).map(([k, def]) =>
    [k, max.has(k) && !def.opciones && !def.tipo ? { ...def, max: max.get(k) } : def]));
  return {
    ...conTope,
    centro_codigo: {
      ...CAMPOS.centro_codigo,
      opciones: (cat.centros || []).map(c => ({ valor: c.codigo, texto: c.nombre })),
    },
  };
}

/**
 * Las cuentas de BOLT sin dueño, para el enlace manual. Es la lista que se
 * ofrece frente a los conductores que están "pendientes de asignar id".
 */
// El cazamiento con BOLT vive entero en `services/cazamientoBolt.js`, que ya
// tenía libres/enlazar/desenlazar antes de que existiera este repositorio. Aquí
// solo se reexporta para que la pantalla tenga una única puerta de entrada;
// escribir una segunda versión fue un error y duraron poco.
const bolt = require('./cazamiento.repo');

const boltLibres = q => bolt.libres(q);

// ============================================================
// ESCRITURA
// ============================================================
// Todo lo que se puede cambiar de un conductor. Nada de esto escribe fechas
// "hasta" a mano: las vigencias pasan por `repo/vigencia`, que cierra la
// anterior y abre la nueva en una sola transaccion.

/**
 * Campos editables de la ficha, con quien puede tocarlos.
 *
 *   operativo → el dia a dia de Trafico: turno y libranzas.
 *   sensible  → datos personales, contractuales y bancarios: solo RRHH.
 *
 * El reparto estaba ya escrito en el codigo viejo (CAMPOS_SENSIBLES en
 * planificadorV2.js) pero marcado como "todavia no se aplica". Aqui se aplica:
 * Trafico VE los sensibles y no puede cambiarlos.
 */
const CAMPOS = {
  // Identidad
  nombre:            { grupo: 'Identidad', etiqueta: 'Nombre', ambito: 'sensible' },
  apellidos:         { grupo: 'Identidad', etiqueta: 'Apellidos', ambito: 'sensible' },
  nombre_ss:         { grupo: 'Identidad', etiqueta: 'Nombre en la Seguridad Social', ambito: 'sensible',
                       ayuda: 'Como figura en la Seguridad Social, que no siempre coincide con el de BOLT' },
  dni_tipo:          { grupo: 'Identidad', etiqueta: 'Tipo de documento', ambito: 'sensible',
                       tipo: 'lista', opciones: ['DNI', 'NIE', 'Pasaporte', 'Pasaporte/NIE'] },
  dni_nie:           { grupo: 'Identidad', etiqueta: 'Número de documento', ambito: 'sensible' },
  fecha_nacimiento:  { grupo: 'Identidad', etiqueta: 'Fecha de nacimiento', ambito: 'sensible', tipo: 'fecha' },
  sexo:              { grupo: 'Identidad', etiqueta: 'Sexo', ambito: 'sensible',
                       tipo: 'lista', opciones: ['Hombre', 'Mujer', 'Otro'] },
  estado_civil:      { grupo: 'Identidad', etiqueta: 'Estado civil', ambito: 'sensible' },
  nacionalidad:      { grupo: 'Identidad', etiqueta: 'Nacionalidad', ambito: 'sensible' },
  pais_nacimiento:   { grupo: 'Identidad', etiqueta: 'País de nacimiento', ambito: 'sensible' },

  // Seguridad Social. La gestoría lo maneja en tres piezas y así hay que
  // devolvérselo: `naf` se recalcula sola al juntarlas.
  naf_provincia:     { grupo: 'Seguridad Social', etiqueta: 'NAF · provincia', ambito: 'sensible' },
  naf_numero:        { grupo: 'Seguridad Social', etiqueta: 'NAF · número', ambito: 'sensible' },
  naf_control:       { grupo: 'Seguridad Social', etiqueta: 'NAF · control', ambito: 'sensible' },
  legajo:            { grupo: 'Seguridad Social', etiqueta: 'Legajo', ambito: 'sensible',
                       ayuda: 'El identificador que usa la gestoría en SU sistema, no el nuestro' },
  centro_codigo:     { grupo: 'Seguridad Social', etiqueta: 'Centro de trabajo', ambito: 'sensible',
                       tipo: 'lista',
                       ayuda: 'Con qué centro se cotiza. No es lo mismo que la flota de BOLT, que es con quién se conduce' },

  // Dirección despiezada: el fichero de la gestoría la pide así.
  via_tipo:          { grupo: 'Dirección', etiqueta: 'Tipo de vía', ambito: 'sensible' },
  via_nombre:        { grupo: 'Dirección', etiqueta: 'Nombre de la vía', ambito: 'sensible' },
  via_numero:        { grupo: 'Dirección', etiqueta: 'Número', ambito: 'sensible' },
  escalera:          { grupo: 'Dirección', etiqueta: 'Escalera', ambito: 'sensible' },
  piso:              { grupo: 'Dirección', etiqueta: 'Piso', ambito: 'sensible' },
  puerta:            { grupo: 'Dirección', etiqueta: 'Puerta', ambito: 'sensible' },
  codigo_postal:     { grupo: 'Dirección', etiqueta: 'Código postal', ambito: 'sensible' },
  localidad:         { grupo: 'Dirección', etiqueta: 'Localidad', ambito: 'sensible' },
  // La zona DE LA PERSONA para planificar ("Aluche", "San Blas"), texto libre.
  // NO es la localidad (el municipio de la gestoría): por eso es operativo y
  // Tráfico puede ponerla desde el planificador.
  barrio:            { grupo: 'Dirección', etiqueta: 'Barrio (zona del conductor)', ambito: 'operativo',
                       ayuda: 'Su zona de casa para planificar: Aluche, San Blas… No es la localidad de la gestoría' },
  provincia:         { grupo: 'Dirección', etiqueta: 'Provincia', ambito: 'sensible' },
  pais:              { grupo: 'Dirección', etiqueta: 'País', ambito: 'sensible' },
  lat:               { grupo: 'Dirección', etiqueta: 'Latitud', ambito: 'sensible', tipo: 'numero',
                       ayuda: 'Sin coordenadas, esta persona no entra en el reparto por zona' },
  lng:               { grupo: 'Dirección', etiqueta: 'Longitud', ambito: 'sensible', tipo: 'numero' },

  // Contacto. El teléfono principal NO está aquí: tiene historial propio y se
  // cambia desde su bloque, que además comprueba que no sea de otra persona.
  email:             { grupo: 'Contacto', etiqueta: 'Correo', ambito: 'sensible' },
  tel_emergencia:    { grupo: 'Contacto', etiqueta: 'Teléfono de emergencia', ambito: 'sensible' },

  // Interno
  recomendador:      { grupo: 'Interno', etiqueta: 'Quién le recomendó', ambito: 'sensible' },
  observaciones:     { grupo: 'Interno', etiqueta: 'Observaciones', ambito: 'operativo', tipo: 'texto-largo' },
};


// Columnas GENERADAS: se calculan solas y no se pueden escribir. Intentarlo es
// un error de PostgreSQL, no un aviso.
const GENERADAS = ['direccion', 'naf', 'nombre_completo'];

/** Los campos que puede tocar un rol. Trafico solo lo operativo. */
function camposDe(rol) {
  const todos = Object.keys(CAMPOS);
  if (rol === 'trafico') return todos.filter(c => CAMPOS[c].ambito === 'operativo');
  return todos;
}

/**
 * Actualiza la ficha y deja constancia de cada campo que cambia.
 *
 * `rol` decide qué se acepta. Un campo prohibido NO se ignora en silencio: se
 * lanza. Ignorarlo haría creer a quien lo escribió que se guardó.
 */
async function actualizar(id, campos, { usuarioId, rol } = {}) {
  // El legajo, en limpio (db/284): «57» se guarda «000057».
  if (campos && Object.prototype.hasOwnProperty.call(campos, 'legajo')) {
    campos = { ...campos, legajo: legajoEnLimpio.normalizar(campos.legajo) };
  }
  const permitidos = new Set(camposDe(rol));
  const entradas = Object.entries(campos || {})
    .filter(([k]) => k in CAMPOS || GENERADAS.includes(k));

  const prohibidos = entradas.filter(([k]) => GENERADAS.includes(k) || !permitidos.has(k)).map(([k]) => k);
  if (prohibidos.length) {
    const generadas = prohibidos.filter(k => GENERADAS.includes(k));
    if (generadas.length) throw new Error(`Estos campos se calculan solos y no se escriben: ${generadas.join(', ')}`);
    throw new Error(`Tu rol no puede cambiar: ${prohibidos.join(', ')}`);
  }

  const cols = entradas.map(([k]) => k);
  if (!cols.length) throw new Error('No se ha recibido ningún cambio');

  // Los campos de lista solo aceptan lo que hay en su lista. Que el desplegable
  // del navegador ya lo limite no basta: la ruta es pública para quien tenga
  // sesión y esto es lo único que de verdad lo impide.
  for (const [k, v] of entradas) {
    const def = CAMPOS[k];
    if (def && def.opciones && v && !def.opciones.includes(v)) {
      throw new Error(`"${v}" no vale para ${def.etiqueta}. Opciones: ${def.opciones.join(', ')}`);
    }
  }

  // Y que quepa. Sin esto, un piso o una puerta largos daban el error de
  // PostgreSQL en inglés, sin decir qué casilla era (Selección, 09/10/2026).
  await largos.comprobar('conductor', Object.fromEntries(entradas),
    k => (CAMPOS[k] && CAMPOS[k].etiqueta) || k);

  return db.transaccion(async cli => {
    const antes = (await cli.query('SELECT * FROM conductor WHERE id = $1', [id])).rows[0];
    if (!antes) throw new Error('No existe ese conductor');

    // Y mientras esté de alta, el DNI o NIE no se borra (16/12/2026, ver
    // `exigirDocumento`): se corrige escribiendo el bueno. Solo si de verdad se
    // vacía uno que había: a quien ya entró sin él se le sigue pudiendo editar.
    if (Object.prototype.hasOwnProperty.call(campos, 'dni_nie') && antes.empleo_vigente
        && String(antes.dni_nie || '').trim() && !String(campos.dni_nie == null ? '' : campos.dni_nie).trim()) {
      throw new Error('El DNI o NIE no se puede dejar vacío mientras esté de alta: si está mal, escribe el bueno.');
    }

    // El legajo de otra persona: se dice de quién (db/284), no el error de PostgreSQL.
    if (campos.legajo) {
      const otro = await duenoDeLegajo(campos.legajo, id, cli);
      if (otro) throw new Error(`El legajo ${campos.legajo} ya lo tiene ${otro.nombre} (ficha ${otro.id})`);
    }

    try {
      await cli.query(
        `UPDATE conductor SET ${cols.map((c, i) => `${c} = $${i + 2}`).join(', ')},
                actualizado_at = now()
          WHERE id = $1`,
        [id, ...cols.map(c => {
          const v = campos[c];
          if (v === '' || v === undefined || v === null) return null;
          // Los numéricos llegan como texto del formulario; PostgreSQL no acepta
          // '' en una columna NUMERIC y una coma decimal tampoco.
          if (CAMPOS[c] && CAMPOS[c].tipo === 'numero') {
            const n = Number(String(v).replace(',', '.'));
            if (!Number.isFinite(n)) throw new Error(`"${CAMPOS[c].etiqueta}" tiene que ser un número`);
            return n;
          }
          return v;
        })]);
    } catch (e) {
      // Si otra persona se lo puso a la vez, entre la comprobación y aquí.
      if (e.code === '23505' && /uq_cond_legajo/.test(e.constraint || e.message || '')) {
        throw new Error(`El legajo ${campos.legajo} ya lo tiene otra persona`);
      }
      throw e;
    }

    const ahora = (await cli.query('SELECT * FROM conductor WHERE id = $1', [id])).rows[0];
    // `direccion` y `naf` se recalculan solas al cambiar sus piezas: apuntarlas
    // seria ruido, porque no las ha cambiado nadie a mano.
    const n = await audit.registrar({
      tabla: 'conductor', id, antes, ahora, usuarioId, cli,
      ignorar: GENERADAS,
    });
    return { campos: cols, auditados: n };
  });
}

/**
 * LOS TIPOS DE PERMISO del convenio (art. 22, `leave_type`). Sin los de ASUNTOS
 * PROPIOS desde el 29/10/2026: tienen su propia situación (db/225) y su banco
 * aparte en Vacaciones, así que ya no son un permiso que se elige aquí. Ningún
 * permiso toca las vacaciones.
 */
async function tiposPermiso() {
  const r = await db.consulta(
    `SELECT leave_type_code AS codigo, name AS etiqueta FROM leave_type
      WHERE leave_type_code <> 'PR_ASUNTOS_PROPIOS'
      ORDER BY name`);
  return r.rows;
}

/**
 * EL CATÁLOGO DE PERMISOS CON LO QUE DA CADA UNO (art. 22, `leave_type`): la
 * duración, su unidad, el artículo y la nota. Lo usa la cuenta del convenio
 * (permisosConvenio.js, módulo 1 del plan de RR. HH.), con los asuntos propios.
 */
async function catalogoPermisos() {
  const r = await db.consulta(
    `SELECT leave_type_code AS codigo, name AS nombre, duration_value::float AS duracion, duration_unit AS unidad,
            article_ref AS articulo, notes AS nota
       FROM leave_type ORDER BY name`);
  return r.rows;
}

/**
 * Los permisos de un tipo de una persona que tocan un tramo de fechas (los de
 * asuntos propios, por su situación). `excluirId`: el que se está cambiando.
 * → [{ id, desde, hasta }] en 'AAAA-MM-DD'
 */
async function permisosEntre(id, codigo, desde, hasta, excluirId = null) {
  const r = await db.consulta(
    `SELECT h.id::text AS id, to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta
       FROM conductor_estado_hist h
      WHERE h.conductor_id = $1
        AND (h.leave_type_code = $2 OR ($2 = 'PR_ASUNTOS_PROPIOS' AND h.estado = 'asuntos_propios'))
        AND h.estado IN ('permiso', 'asuntos_propios')
        AND h.desde <= $4::date AND COALESCE(h.hasta, h.desde) >= $3::date
        AND ($5::bigint IS NULL OR h.id <> $5::bigint)
      ORDER BY h.desde`, [id, codigo, desde, hasta, excluirId]);
  return r.rows;
}

/**
 * Los tramos de una situación de una persona que tocan unas fechas (la baja por
 * paternidad o maternidad, db/325). `excluirId`: el que se está cambiando.
 * → [{ id, desde, hasta }] en 'AAAA-MM-DD'
 */
async function tramosEntre(id, estado, desde, hasta, excluirId = null) {
  const r = await db.consulta(
    `SELECT h.id::text AS id, to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta
       FROM conductor_estado_hist h
      WHERE h.conductor_id = $1 AND h.estado = $2
        AND h.desde <= $4::date AND COALESCE(h.hasta, h.desde) >= $3::date
        AND ($5::bigint IS NULL OR h.id <> $5::bigint)
      ORDER BY h.desde`, [id, estado, desde, hasta, excluirId]);
  return r.rows;
}

/**
 * El tipo de un permiso, comprobado contra el catálogo. Solo vale en un
 * permiso; vacío u 'OTRO' = ninguno de los del convenio (NULL). Los asuntos
 * propios (db/225) llevan el suyo sin preguntarlo: es lo que son.
 */
async function tipoDePermiso(estado, tipo) {
  if (estado === 'asuntos_propios') return 'PR_ASUNTOS_PROPIOS';
  const t = String(tipo == null ? '' : (typeof tipo === 'object' ? tipo.valor : tipo)).trim();
  if (estado !== 'permiso' || !t || t === 'OTRO') return null;
  if (t === 'PR_ASUNTOS_PROPIOS') {
    throw new Error('Los asuntos propios tienen su propia situación desde el 29/10/2026: elige «Asuntos propios» en vez de un permiso.');
  }
  const r = await db.consulta('SELECT 1 FROM leave_type WHERE leave_type_code = $1', [t]);
  if (!r.rows.length) throw new Error(`Ese tipo de permiso no existe: «${t}»`);
  return t;
}

/**
 * Cambia la situación (vacaciones, baja médica, vuelta al trabajo).
 *
 * Una ausencia NO cierra la asignación: la persona conserva su plaza. Eso ya
 * está decidido en el esquema y aquí solo se respeta.
 */
async function cambiarSituacion(id, { estado, desde, hastaPrevisto, motivo, tipoPermiso, libraDias }, { usuarioId, libraOpcional } = {}) {
  const { finContrato, previsto, tipo, libra, conSolapes } =
    await comprobarSituacion(id, { estado, desde, hastaPrevisto, tipoPermiso, libraDias }, { libraOpcional });
  // Irse de la empresa, por la puerta de la baja (ver comprobarSituacion).
  if (finContrato) return bajaOProgramada(id, { fecha: desde, motivo }, { usuarioId });
  return conLibraDias(() => db.transaccion(async cli => {
    const solapes = conSolapes
      ? await recortarVacaciones(cli, id, desde || new Date().toISOString().slice(0, 10), previsto) : [];
    // Y la ausencia nace CERRADA en esa fecha (`hasta`), no solo "prevista": así
    // el día que toca vuelve al cuadrante sola, sin que nadie tenga que acordarse
    // de cerrarla. Si no vuelve, se amplía; que es justo lo que se quiere mirar.
    const nueva = await vig.reemplazar('situacion', id, {
      estado, hasta: previsto, hasta_previsto: previsto,
      motivo: motivo || null, usuario_id: usuarioId || null,
      ...(tipo ? { leave_type_code: tipo } : {}),
      ...(libra ? { libra_dias: libra } : {}),
    }, { desde, cli });
    await apuntarSolapes(cli, id, nueva.id, solapes);
    return nueva;
  }));
}

/**
 * LO QUE `cambiarSituacion` COMPRUEBA ANTES DE ESCRIBIR, SOLO LEYENDO (14/12/2026,
 * para que la IA prepare el cambio sin tocar nada). Es la MISMA comprobación
 * —cambiarSituacion la llama—, no una copia. Lanza el mismo error que la
 * pantalla, o devuelve lo que hace falta para escribir: el catálogo, la vuelta,
 * el tipo de permiso, los dos días que libra, si una baja recortaría unas
 * vacaciones y si es la baja en la empresa (`finContrato`: va por su puerta).
 */
async function comprobarSituacion(id, { estado, desde, hastaPrevisto, tipoPermiso, libraDias } = {}, { libraOpcional } = {}) {
  if (!estado) throw new Error('Falta la situación');
  const cat = (await db.consulta(
    `SELECT codigo, etiqueta, fin_previsible, es_fin_contrato
       FROM cat_estado_conductor WHERE codigo = $1`, [estado])).rows[0];
  if (!cat) throw new Error(`No existe la situación "${estado}"`);

  // IRSE NO ES UNA SITUACIÓN EN LA QUE SE ESTÉ: es el final del contrato.
  //
  // Pero la gente la busca aquí, en la lista de situaciones, que es donde tiene
  // sentido buscarla. Así que se sigue ofreciendo y hace EXACTAMENTE lo mismo
  // que el botón de al lado —cierra empleo, turno, libranzas y asignaciones—,
  // no algo parecido. Dos puertas, un solo camino.
  //
  // Antes escribía una fila de estado y ya: la ficha decía "Baja en la empresa"
  // con el contrato abierto, y el resto del sistema seguía contando con esa
  // persona. Dos pantallas respondiendo cosas distintas porque se les preguntaba
  // por cosas distintas.
  // Con fecha futura se programa, como desde el botón (db/191).
  if (cat.es_fin_contrato) return { cat, finContrato: true };

  // LA FECHA DE VUELTA ES OBLIGATORIA en lo que tiene vuelta (vacaciones,
  // permiso). Sin ella la ausencia no termina NUNCA: se guardaba `hasta` en NULL
  // y todas las pantallas —cobertura, planificador, bitácora— leen eso como "está
  // fuera indefinidamente". Pasó de verdad: unas vacaciones del 13/09 sin cerrar
  // dejaron a esa persona de vacaciones hasta fin de año.
  //
  // En una baja médica sigue SIN PEDIRSE, que ahí la fecha la pone el alta y no
  // nosotros. Pero si LA HAY, se guarda: `fin_previsible` decide si la fecha es
  // OBLIGATORIA, nunca si está permitida.
  //
  // Antes esta línea era `cat.fin_previsible ? (hastaPrevisto || null) : null` y
  // TIRABA la fecha escrita en cualquier ausencia sin fin previsible. Pasó de
  // verdad el 09/09: dos partes que decían "del 08 al 10" y "hasta el jueves"
  // se guardaron abiertos, y esas dos personas se quedaban fuera del cuadrante
  // indefinidamente. Un parte de UN DÍA no tenía forma de entrar por aquí.
  const previsto = hastaPrevisto || null;
  if (cat.fin_previsible && !previsto) {
    throw new Error(`Hace falta la fecha de vuelta: unas ${cat.etiqueta.toLowerCase()} sin fecha de fin no terminan nunca ` +
      'y esa persona desaparece del cuadrante indefinidamente.');
  }
  // Un parte de un solo día (del 08 al 08) es válido y corriente: se comprueba
  // que no sea ANTERIOR, no que sea posterior.
  if (previsto && desde && previsto < desde) {
    throw new Error('La vuelta no puede ser anterior al día en que empieza la ausencia');
  }

  const tipo = await tipoDePermiso(estado, tipoPermiso);
  const libra = libraDeVacaciones(estado, libraDias, libraOpcional);
  // Unas vacaciones encima de otras: «Cambiar situación» reemplaza lo vigente y
  // se llevaría por delante las que ya hay (con su ticket), saltándose la regla
  // de «solo a futuro». Para moverlas está «Corregir» (o «Cambiar las fechas»).
  if (estado === 'vacaciones') {
    const pisa = (await db.consulta(
      `SELECT to_char(desde, 'DD/MM/YYYY') AS d, to_char(hasta, 'DD/MM/YYYY') AS h FROM conductor_estado_hist
        WHERE conductor_id = $1 AND estado = 'vacaciones'
          AND desde <= COALESCE($3::date, 'infinity'::date) AND COALESCE(hasta, 'infinity'::date) >= COALESCE($2::date, CURRENT_DATE)
        ORDER BY desde LIMIT 1`, [id, desde || null, previsto])).rows[0];
    if (pisa) {
      throw new Error(`Ya tiene vacaciones del ${pisa.d}${pisa.h ? ' al ' + pisa.h : ''}: para cambiarlas usa «Corregir» en ese tramo ` +
        '(o «Cambiar las fechas» en Vacaciones), que las deja unidas a su ticket.');
    }
  }
  // Una baja encima de unas vacaciones (db/292): la baja manda, como al añadirla.
  // Antes, `reemplazar` las recortaba sin decir nada (y perdía lo de después).
  // La baja por paternidad o maternidad (db/325), igual: el art. 21 del convenio
  // da derecho a coger después las vacaciones que coincidan con ella.
  const conSolapes = (estado === 'baja_medica' || estado === 'nacimiento') && await haySolapes();
  return { cat, finContrato: false, previsto, tipo, libra, conSolapes };
}

/**
 * LO QUE TOCARÍA «Cambiar situación» desde `desde` (hasta `hasta`, o abierta),
 * solo leyendo, para decirlo ANTES de hacerlo (14/12/2026, la IA): reemplazar
 * cierra la víspera lo que sigue vigente ese día y quita lo que empieza dentro
 * del tramo nuevo (vigencia.reemplazar). Sin `desde`, hoy. Fechas AAAA-MM-DD.
 * → { seCierran: [{ id, estado, etiqueta, desde, hasta }], seQuitan: [...] }
 */
async function loQueReemplaza(id, { desde, hasta } = {}) {
  const r = await db.consulta(
    `SELECT h.id::text AS id, h.estado, COALESCE(c.etiqueta, h.estado) AS etiqueta,
            to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta,
            (h.desde < COALESCE($2::date, CURRENT_DATE)) AS se_cierra
       FROM conductor_estado_hist h
       LEFT JOIN cat_estado_conductor c ON c.codigo = h.estado
      WHERE h.conductor_id = $1
        AND ((h.desde < COALESCE($2::date, CURRENT_DATE)
              AND (h.hasta IS NULL OR h.hasta >= COALESCE($2::date, CURRENT_DATE)))
          OR (h.desde >= COALESCE($2::date, CURRENT_DATE) AND ($3::date IS NULL OR h.desde <= $3::date)))
      ORDER BY h.desde`, [Number(id), desde || null, hasta || null]);
  const fila = x => ({ id: x.id, estado: x.estado, etiqueta: x.etiqueta, desde: x.desde, hasta: x.hasta || null });
  return { seCierran: r.rows.filter(x => x.se_cierra).map(fila), seQuitan: r.rows.filter(x => !x.se_cierra).map(fila) };
}

/**
 * LOS DÍAS QUE LIBRA EN UNAS VACACIONES (06/11/2026, db/233; de 2 a 6 desde el
 * 17/12/2026, db/332). Camilo, el 06/11: «Sí o
 * sí tienen que ser dos días obligatoriamente; cuando vaya a colocar vacaciones
 * en la situación de la plantilla o por tickets, debe de poner los días que debe
 * de librar según las vacaciones … solo por el periodo de vacaciones». Unas
 * vacaciones no entran sin ellos; cualquier otra ausencia no los lleva.
 *
 * `opcional` (23/12/2026): la gente de BARCELONA. Los días que libra están para
 * contar las vacaciones con las reglas de Madrid, y Barcelona tiene otro
 * convenio: allí se guardan si vienen, pero no se exigen. Lo decide el servicio
 * (plantilla.service), nunca lo que manda la pantalla.
 */
function libraDeVacaciones(estado, libraDias, opcional = false) {
  if (estado !== 'vacaciones') return null;
  if (opcional && !(Array.isArray(libraDias) ? libraDias : String(libraDias == null ? '' : libraDias).split(',')).some(x => String(x).trim())) return null;
  return diasLibra(libraDias);
}
/** Sin la migración db/233 la columna no existe: se dice cuál falta, no un error de SQL. */
async function conLibraDias(fn) {
  try { return await fn(); } catch (e) {
    if (e && e.code === '42703' && /libra_dias/.test(e.message || '')) {
      throw new Error('Falta aplicar la migración db/233 (los dos días que libra en las vacaciones) en /migraciones.');
    }
    // De 2 a 6 días (17/12/2026): hasta aplicar db/332 la base solo admite dos.
    if (e && e.code === '23514' && /ck_estado_libra_dias/.test(`${e.constraint || ''} ${e.message || ''}`)) {
      throw new Error('Para que libre más de dos días en unas vacaciones falta aplicar la migración db/332 en /migraciones. Con dos días ya se puede.');
    }
    throw e;
  }
}

/**
 * DEJA SITIO A UNA AUSENCIA EN EL «ACTIVO» DE FONDO (ver `anadirAusencia`): el
 * trozo de antes se recorta a la víspera y el de después se reabre al día
 * siguiente de la vuelta. Solo recibe filas que NO son ausencias: dos
 * ausencias que se pisan son un error de verdad y se avisa antes.
 */
async function partirFondos(cli, id, fondos, desde, fin) {
  for (const f of fondos) {
    // El trozo de ANTES se recorta a la víspera. Si no hay trozo de antes
    // —el fondo empezaba el mismo día o después— esa fila sobra entera.
    if (vig.dia(f.desde) < desde) {
      await cli.query(
        `UPDATE conductor_estado_hist SET hasta = ($2::date - 1) WHERE id = $1`, [f.id, desde]);
    } else {
      await cli.query('DELETE FROM conductor_estado_hist WHERE id = $1', [f.id]);
    }
    // Y el de DESPUÉS vuelve a abrirse al día siguiente de la vuelta, con el
    // mismo estado: la persona sigue activa cuando se reincorpora. Sin fecha
    // de vuelta no hay "después" que reabrir.
    const seguia = !f.hasta || vig.dia(f.hasta) > (fin || '9999-12-31');
    if (fin && seguia) {
      await cli.query(
        `INSERT INTO conductor_estado_hist
           (conductor_id, estado, desde, hasta, motivo, usuario_id)
         VALUES ($1, $2, ($3::date + 1), $4::date, $5, $6)`,
        [id, f.estado, fin, f.hasta || null, f.motivo || null, f.usuario_id || null]);
    }
  }
}

/**
 * AÑADE un tramo de ausencia suelto, sin tocar nada de lo que ya hay.
 *
 * Es lo que hace falta cuando alguien pide las vacaciones partidas: 13 días
 * este mes y 3 en noviembre. `cambiarSituacion` no sirve para el segundo,
 * porque esa REEMPLAZA —cierra lo vigente el día antes—, y registrar el de
 * noviembre le cerraría hoy la baja médica que tenga abierta.
 *
 * Aquí no se cierra ni se recorta nada: o el tramo cabe en un hueco libre, o se
 * dice cuál es el que estorba. Nada se pierde en silencio.
 */
async function anadirAusencia(id, { estado, desde, hasta, motivo, ticketId, tipoPermiso, libraDias }, { usuarioId, libraOpcional } = {}) {
  const { cat, fin, tipo, libra, vacPisadas, fondos } =
    await comprobarAusencia(id, { estado, desde, hasta, tipoPermiso, libraDias }, { libraOpcional });

  // TODO JUNTO O NADA. Partir el fondo y meter la ausencia son tres escrituras;
  // a medias quedaría alguien sin ningún tramo —o con dos— y eso lo leen la
  // bitácora, el cuadrante y la nómina.
  return conLibraDias(() => db.transaccion(async cli => {
    const solapes = vacPisadas.length ? await recortarVacaciones(cli, id, desde, fin) : [];
    await partirFondos(cli, id, fondos, desde, fin);

    // Quién la abrió queda en `usuario_id`, que es la pregunta que de verdad se
    // hace: "¿quién le puso estas vacaciones?". Y si vino de un ticket, se
    // apunta CUÁL: desde ahí se llega al motivo que escribió el conductor y al
    // justificante que subió, sin copiar ninguno de los dos. Unas vacaciones
    // llevan además sus dos días de libranza (db/233); el resto, no.
    const r = await cli.query(
      `INSERT INTO conductor_estado_hist
         (conductor_id, estado, desde, hasta, hasta_previsto, motivo, usuario_id, ticket_id, leave_type_code${libra ? ', libra_dias' : ''})
       VALUES ($1, $2, $3::date, $4::date, $5::date, $6, $7, $8, $9${libra ? ', $10::smallint[]' : ''}) RETURNING *`,
      [id, estado, desde, fin, cat.fin_previsible ? fin : null, motivo || null,
       usuarioId || null, ticketId || null, tipo, ...(libra ? [libra] : [])]);
    await apuntarSolapes(cli, id, r.rows[0].id, solapes);
    return { anadida: r.rows[0], fondoPartido: fondos.length, solapes: solapes.length };
  }));
}

/**
 * LO QUE `anadirAusencia` COMPRUEBA ANTES DE ESCRIBIR, SOLO LEYENDO (14/12/2026,
 * para que la IA prepare el cambio sin tocar nada). Es la MISMA comprobación
 * —anadirAusencia la llama—, no una copia: si cambia la regla, cambia en los
 * dos sitios a la vez. Lanza el mismo error que la pantalla, o devuelve lo que
 * hace falta para escribir y para contarlo: el catálogo de la situación, la
 * vuelta, el tipo de permiso, los dos días que libra, las vacaciones que una
 * baja recortaría y los «Activo» de fondo que se parten.
 */
async function comprobarAusencia(id, { estado, desde, hasta, tipoPermiso, libraDias } = {}, { libraOpcional } = {}) {
  if (!estado) throw new Error('Falta la situación');
  if (!desde) throw new Error('Falta el día en que empieza');
  const cat = (await db.consulta(
    `SELECT codigo, etiqueta, fin_previsible, es_fin_contrato, es_ausencia
       FROM cat_estado_conductor WHERE codigo = $1`, [estado])).rows[0];
  if (!cat) throw new Error(`No existe la situación "${estado}"`);

  // Irse de la empresa no es un tramo: es el final del contrato, y tiene su
  // propio camino. Y "activo" tampoco: no se planifica estar trabajando.
  if (cat.es_fin_contrato) throw new Error('La baja en la empresa no es un tramo: usa "Cambiar situación".');
  if (!cat.es_ausencia) throw new Error('Aquí solo se añaden ausencias. Para volver al trabajo usa "Cambiar situación".');

  const fin = hasta || null;
  if (cat.fin_previsible && !fin) {
    throw new Error(`Hace falta la fecha de vuelta: unas ${cat.etiqueta.toLowerCase()} sin fecha de fin no terminan nunca ` +
      'y esa persona desaparece del cuadrante indefinidamente.');
  }
  if (fin && fin < desde) throw new Error('La vuelta no puede ser anterior al día en que empieza la ausencia');
  const tipo = await tipoDePermiso(estado, tipoPermiso);
  const libra = libraDeVacaciones(estado, libraDias, libraOpcional);

  // El hueco se comprueba aquí para poder decir CUÁL estorba. La base también
  // lo impide —hay una restricción de exclusión—, pero su error no dice nada.
  const pisa = (await db.consulta(
    `SELECT h.id, h.desde, h.hasta, h.estado, h.motivo, h.usuario_id,
            COALESCE(c.etiqueta, h.estado) AS etiqueta,
            COALESCE(c.es_ausencia, true) AS es_ausencia
       FROM conductor_estado_hist h
       LEFT JOIN cat_estado_conductor c ON c.codigo = h.estado
      WHERE h.conductor_id = $1
        AND h.desde <= COALESCE($3::date, 'infinity'::date)
        AND COALESCE(h.hasta, 'infinity'::date) >= $2::date
      ORDER BY h.desde`, [id, desde, fin])).rows;

  // UN TRAMO "ACTIVO" ABIERTO NO ESTORBA: ES EL FONDO.
  //
  // Estar trabajando es el estado por defecto y la mayoría de las fichas no
  // tienen ninguna fila que lo diga. Pero al volver de una baja,
  // `cambiarSituacion` deja escrito un tramo "Activo" ABIERTO, y a partir de
  // ahí esa persona no admitía ninguna ausencia: la comprobación veía el
  // "Activo" sin fecha de vuelta y contestaba "mientras siga así no cabe ningún
  // tramo después". Le pasaba a once personas —Soufyane El Hadri entre ellas— y
  // la lista crecía sola: uno más cada vez que alguien se reincorpora.
  //
  // Así que el fondo SE PARTE para dejar sitio: se cierra la víspera de la
  // ausencia y se vuelve a abrir al día siguiente de la vuelta. Lo que NO se
  // parte es otra ausencia: dos bajas solapadas sí son un error de verdad, y
  // ahí el aviso tiene que seguir saltando.
  // UNA BAJA ENCIMA DE UNAS VACACIONES (db/292, módulo 2): la baja manda. Las
  // vacaciones que pisa se recortan (o se parten) y los días quedan apuntados
  // para que RR. HH. decida si vuelven al saldo. Sin la migración, como antes:
  // el aviso de qué estorba.
  const vacPisadas = (estado === 'baja_medica' || estado === 'nacimiento') && await haySolapes()
    ? pisa.filter(x => x.estado === 'vacaciones') : [];
  const estorban = pisa.filter(x => x.es_ausencia && !vacPisadas.includes(x));
  if (estorban.length) {
    const choca = estorban[0];
    throw new Error(`Esas fechas pisan otro tramo suyo: ${choca.etiqueta}, `
      + (choca.hasta
          ? `del ${vig.dia(choca.desde)} al ${vig.dia(choca.hasta)}.`
          // Una ausencia SIN FIN lo tapa todo hacia adelante, así que no hay
          // hueco posible mientras siga abierta. Se dice, en vez de dejar al
          // otro probando fechas a ver cuál le entra.
          : `abierta desde el ${vig.dia(choca.desde)} y sin fecha de vuelta: mientras siga así `
            + 'no cabe ningún tramo después. Ponle primero cuándo vuelve.'));
  }
  const fondos = pisa.filter(x => !x.es_ausencia);
  return { cat, fin, tipo, libra, vacPisadas, fondos };
}

/**
 * ¿Está la tabla de los solapes de vacaciones y baja (db/292)? En cuanto está,
 * se recuerda; mientras no, se vuelve a mirar (la migración se aplica sin reiniciar).
 */
let haySolapesYa = false;
async function haySolapes() {
  if (!haySolapesYa) {
    haySolapesYa = (await db.consulta(`SELECT to_regclass('public.vacaciones_solape') IS NOT NULL AS hay`)).rows[0].hay;
  }
  return haySolapesYa;
}

/**
 * LA BAJA MANDA (db/292): recorta, parte o quita las vacaciones de la persona
 * que pisa una baja de `desde` a `fin` (sin fin = abierta), y devuelve lo que
 * pisó, para apuntarlo. Va en la transacción de la baja, antes de meterla.
 *   · empiezan antes y acaban después: se parten en dos (el trozo de después
 *     conserva su ticket y sus dos días de libranza);
 *   · empiezan antes: acaban la víspera de la baja;
 *   · acaban después: empiezan el día siguiente al alta;
 *   · enteras dentro: se quitan (lo que eran queda en el apunte).
 */
async function recortarVacaciones(cli, id, desde, fin) {
  const vs = (await cli.query(
    `SELECT id, to_char(desde, 'YYYY-MM-DD') AS d, to_char(hasta, 'YYYY-MM-DD') AS h, ticket_id, libra_dias, motivo, usuario_id
       FROM conductor_estado_hist
      WHERE conductor_id = $1 AND estado = 'vacaciones'
        AND desde <= COALESCE($3::date, 'infinity'::date) AND COALESCE(hasta, 'infinity'::date) >= $2::date
      ORDER BY desde`, [id, desde, fin || null])).rows;
  const out = [];
  for (const v of vs) {
    const antes = v.d < desde;
    const despues = !!fin && (!v.h || v.h > fin);
    if (antes && despues) {
      await cli.query(`UPDATE conductor_estado_hist SET hasta = $2::date - 1, hasta_previsto = $2::date - 1 WHERE id = $1`, [v.id, desde]);
      await cli.query(
        `INSERT INTO conductor_estado_hist (conductor_id, estado, desde, hasta, hasta_previsto, motivo, usuario_id, ticket_id, libra_dias)
         VALUES ($1, 'vacaciones', $2::date + 1, $3::date, $3::date, $4, $5, $6, $7)`,
        [id, fin, v.h, v.motivo, v.usuario_id, v.ticket_id, v.libra_dias]);
    } else if (antes) {
      await cli.query(`UPDATE conductor_estado_hist SET hasta = $2::date - 1, hasta_previsto = $2::date - 1 WHERE id = $1`, [v.id, desde]);
    } else if (despues) {
      await cli.query(`UPDATE conductor_estado_hist SET desde = $2::date + 1 WHERE id = $1`, [v.id, fin]);
    } else {
      await cli.query(`DELETE FROM conductor_estado_hist WHERE id = $1`, [v.id]);
    }
    out.push({
      vacacionesDesde: v.d, vacacionesHasta: v.h, ticketId: v.ticket_id, libraDias: v.libra_dias,
      desde: antes ? desde : v.d, hasta: fin && (!v.h || v.h > fin) ? fin : v.h,
    });
  }
  return out;
}

/** Apunta los días que pisó la baja `bajaId`, pendientes de que RR. HH. decida. */
async function apuntarSolapes(cli, id, bajaId, solapes) {
  for (const s of solapes || []) {
    await cli.query(
      `INSERT INTO vacaciones_solape (conductor_id, baja_id, vacaciones_desde, vacaciones_hasta, ticket_id, libra_dias, desde, hasta)
       VALUES ($1, $2, $3::date, $4::date, $5, $6, $7::date, $8::date)`,
      [id, bajaId, s.vacacionesDesde, s.vacacionesHasta, s.ticketId, s.libraDias, s.desde, s.hasta]);
  }
}

/**
 * CORRIGE una ausencia que ya está puesta: sus fechas o su motivo.
 *
 * `cambiarSituacion` no sirve para esto: esa abre una situación NUEVA desde una
 * fecha y cierra la de antes, que es lo correcto cuando algo cambia de verdad
 * (alguien vuelve antes, alguien se pone malo). Pero cuando lo que hay es un
 * ERROR —el 13 en vez del 15, unas vacaciones a quien no le tocaban— lo que
 * hace falta es tocar esa fila, no apilar otra encima. Hasta ahora eso solo se
 * podía por base de datos.
 */
async function editarAusencia(id, filaId, { desde, hasta, motivo, tipoPermiso, libraDias, estado }, { usuarioId } = {}) {
  const { fila, cambios, sinCambios } = await cambiosDeAusencia(id, filaId, { desde, hasta, motivo, tipoPermiso, libraDias, estado });
  if (sinCambios) return { sinCambios: true };

  cambios.usuario_id = usuarioId || null;

  // EL «ACTIVO» DE FONDO SE PARTE, igual que al añadirla (16/10/2026). Al poner
  // una ausencia a quien volvió de una baja, su tramo «Activo» abierto se parte
  // alrededor; luego, alargar o mover esas fechas chocaba con el trozo de
  // después («pisan otro tramo suyo») y no había forma de corregirlas. Otra
  // AUSENCIA en medio sí sigue siendo un error: la avisa `vig.editar`.
  const nd = vig.dia(cambios.desde || fila.desde);
  const nh = 'hasta' in cambios ? (cambios.hasta ? vig.dia(cambios.hasta) : null) : (fila.hasta ? vig.dia(fila.hasta) : null);
  return db.transaccion(async cli => {
    const fondos = (await cli.query(
      `SELECT h.id, h.desde, h.hasta, h.estado, h.motivo, h.usuario_id
         FROM conductor_estado_hist h
         JOIN cat_estado_conductor c ON c.codigo = h.estado AND NOT c.es_ausencia
        WHERE h.conductor_id = $1 AND h.id <> $2
          AND h.desde <= COALESCE($4::date, 'infinity'::date)
          AND COALESCE(h.hasta, 'infinity'::date) >= $3::date
        ORDER BY h.desde`, [id, filaId, nd, nh])).rows;
    await partirFondos(cli, id, fondos, nd, nh);
    const r = await conLibraDias(() => vig.editar('situacion', filaId, id, cambios, { cli }));
    return { editada: r.despues || r, fondoPartido: fondos.length };
  });
}

/**
 * LO QUE `editarAusencia` COMPRUEBA ANTES DE ESCRIBIR, SOLO LEYENDO (14/12/2026,
 * para la IA): los mismos cambios que se harían (`cambiosDeAusencia`, que es lo
 * que usa editarAusencia) y el choque que `vig.editar` encontraría con otra
 * AUSENCIA suya —los «Activo» de fondo se parten, no chocan—. Lanza el mismo
 * error que la pantalla. → { fila, cambios, sinCambios, desde, hasta }
 */
async function comprobarEdicionAusencia(id, filaId, datos = {}) {
  const r = await cambiosDeAusencia(id, filaId, datos);
  if (r.sinCambios) return { ...r, desde: vig.dia(r.fila.desde), hasta: r.fila.hasta ? vig.dia(r.fila.hasta) : null };
  const nd = vig.dia(r.cambios.desde || r.fila.desde);
  const nh = 'hasta' in r.cambios ? (r.cambios.hasta ? vig.dia(r.cambios.hasta) : null) : (r.fila.hasta ? vig.dia(r.fila.hasta) : null);
  if (nh && nh < nd) throw new Error('La fecha de fin no puede ser anterior a la de inicio');
  const choca = (await db.consulta(
    `SELECT h.desde, h.hasta FROM conductor_estado_hist h
       JOIN cat_estado_conductor c ON c.codigo = h.estado AND c.es_ausencia
      WHERE h.conductor_id = $1 AND h.id <> $2
        AND h.desde <= COALESCE($4::date, 'infinity'::date)
        AND COALESCE(h.hasta, 'infinity'::date) >= $3::date
      ORDER BY h.desde LIMIT 1`, [id, filaId, nd, nh])).rows[0];
  if (choca) {
    throw new Error(`Esas fechas pisan otro tramo suyo (${vig.dia(choca.desde)} → ${vig.dia(choca.hasta)}). `
      + 'Cambia primero ese o ajusta las fechas.');
  }
  return { ...r, desde: nd, hasta: nh };
}

/**
 * Los cambios que pide una corrección de una ausencia ya puesta, comprobados
 * contra su fila (sin escribir nada). Lo usan editarAusencia y su comprobación.
 * → { fila, cambios, sinCambios }
 */
async function cambiosDeAusencia(id, filaId, { desde, hasta, motivo, tipoPermiso, libraDias, estado } = {}) {
  const fila = (await db.consulta(
    `SELECT h.*, c.fin_previsible, c.etiqueta
       FROM conductor_estado_hist h
       LEFT JOIN cat_estado_conductor c ON c.codigo = h.estado
      WHERE h.id = $1 AND h.conductor_id = $2`, [filaId, id])).rows[0];
  if (!fila) throw new Error('Esa ausencia no existe (o no es de esta persona)');

  const cambios = {};
  // OTRO TIPO DE AUSENCIA EN LA MISMA FILA (24/11/2026): unas vacaciones que en
  // realidad fueron una libranza excepcional. La fila es la misma (conserva su
  // ticket y quién la puso); cambian la situación y lo que solo vale en ella:
  // los dos días que libra son cosa de vacaciones, y el tipo de permiso, de un
  // permiso. Quién puede hacerlo lo decide plantilla.service.
  if (estado !== undefined && estado !== fila.estado) {
    const cat = (await db.consulta(
      'SELECT codigo, etiqueta, es_ausencia, es_fin_contrato, fin_previsible FROM cat_estado_conductor WHERE codigo = $1',
      [String(estado || '')])).rows[0];
    if (!cat || !cat.es_ausencia || cat.es_fin_contrato) throw new Error(`Esa situación no vale para una ausencia: «${estado}»`);
    cambios.estado = cat.codigo;
    if (cat.codigo !== 'vacaciones' && fila.libra_dias) cambios.libra_dias = null;
    cambios.leave_type_code = await tipoDePermiso(cat.codigo, tipoPermiso);
    fila.fin_previsible = cat.fin_previsible;
    fila.etiqueta = cat.etiqueta;
  }
  if (desde !== undefined) cambios.desde = desde || fila.desde;
  if (motivo !== undefined) cambios.motivo = motivo || null;
  // Los dos días que libra en unas vacaciones (db/233): solo en vacaciones, y
  // siempre dos. Si son los mismos, no es un cambio.
  if (libraDias !== undefined && fila.estado === 'vacaciones' && !('estado' in cambios)) {
    const libra = diasLibra(libraDias);
    if (String(libra) !== String((fila.libra_dias || []).map(Number))) cambios.libra_dias = libra;
  }
  // El tipo de un permiso se puede corregir (los de asuntos propios ya no son
  // un permiso: tienen su situación, db/225).
  if (tipoPermiso !== undefined && fila.estado === 'permiso' && !('estado' in cambios)) {
    const tipo = await tipoDePermiso('permiso', tipoPermiso);
    if ((tipo || null) !== (fila.leave_type_code || null)) cambios.leave_type_code = tipo;
  }
  if (hasta !== undefined) {
    const h = hasta || null;
    // La misma regla que al crearla: lo que tiene vuelta la necesita, o esa
    // persona se queda fuera del cuadrante para siempre.
    if (fila.fin_previsible && !h) {
      throw new Error(`Unas ${String(fila.etiqueta || fila.estado).toLowerCase()} sin fecha de vuelta no terminan nunca: `
        + 'esa persona desaparecería del cuadrante. Pon cuándo vuelve.');
    }
    cambios.hasta = h;
    // `hasta_previsto` acompaña SIEMPRE al fin real, también en una baja médica:
    // si no, corregir un parte de "hasta el 15" a "hasta el 10" dejaba la ficha
    // enseñando las dos fechas a la vez, la vieja como prevista.
    cambios.hasta_previsto = h;
  }
  return { fila, cambios, sinCambios: !Object.keys(cambios).length };
}

/** Un tramo del historial con sus fechas en 'AAAA-MM-DD' (o null si no es de esta persona). */
async function ausenciaDe(id, filaId) {
  const r = await db.consulta(
    `SELECT *, to_char(desde, 'YYYY-MM-DD') AS desde, to_char(hasta, 'YYYY-MM-DD') AS hasta
       FROM conductor_estado_hist WHERE id = $1 AND conductor_id = $2`, [filaId, id]);
  return r.rows[0] || null;
}

/** De qué es un tramo del historial de situaciones (o null si no es de esta persona). */
async function situacionDe(id, filaId) {
  const r = await db.consulta(
    'SELECT estado FROM conductor_estado_hist WHERE id = $1 AND conductor_id = $2', [filaId, id]);
  return r.rows[0] ? r.rows[0].estado : null;
}

/** Borra una ausencia entera. Para lo que se metió por error y NO pasó. */
async function borrarAusencia(id, filaId, { usuarioId } = {}) {
  const fila = await vig.borrar('situacion', filaId, id);
  // Que quede constancia: la fila se va, pero el que la borró no.
  const f = vig.dia;
  await audit.registrar({
    tabla: 'conductor', id, usuarioId,
    cambios: [{ campo: 'situacion',
      antes: `${fila.estado} ${f(fila.desde)} → ${f(fila.hasta)}`, ahora: null }],
  });
  return { borrada: fila };
}

/** Cambia el turno. Cierra el anterior el día antes; nunca se solapan. */
async function cambiarTurno(id, { turnoId, desde }, { usuarioId } = {}) {
  if (!turnoId) throw new Error('Falta el turno');
  return vig.reemplazar('turnoConductor', id,
    { turno_id: Number(turnoId), origen: 'manual', usuario_id: usuarioId || null }, { desde });
}

/**
 * Guarda el patrón de libranza: qué días de la semana libra (1 = lunes).
 *
 * Cambiarlo abre un patrón NUEVO y cierra el anterior, no reescribe el que
 * había. Si se reescribiera, la cobertura de las semanas pasadas se recalcularía
 * con la libranza de hoy y dejaría de cuadrar con lo que de verdad pasó.
 */
async function guardarLibranza(id, dias, { desde, usuarioId } = {}) {
  const limpios = [...new Set((dias || []).map(Number))]
    .filter(d => Number.isInteger(d) && d >= 1 && d <= 7)
    .sort((a, b) => a - b);
  if (limpios.length >= 7) throw new Error('No puede librar los siete días');

  return db.transaccion(async cli => {
    const patron = await vig.reemplazar('libranza', id,
      { usuario_id: usuarioId || null }, { desde, cli });
    for (const d of limpios) {
      await cli.query('INSERT INTO patron_libranza_dia (patron_id, dia_semana) VALUES ($1,$2)', [patron.id, d]);
    }
    // El patrón queda en el historial aunque no libre ningún día: "no libra" es
    // una decisión, no la ausencia de una.
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'libranza', antes: null, ahora: limpios.join(' ') || '(ninguna)' }],
    });
    return { patronId: patron.id, dias: limpios };
  });
}

/**
 * Enlaza una cuenta de BOLT. Delega en el cazamiento y añade la constancia en
 * la ficha, que es lo propio de este módulo.
 *
 * `cuentaId` es el id de la fila que da `v_bolt_libres`.
 */
/**
 * El primer dia en que esa cuenta de BOLT rodo, en hora peninsular.
 *
 * Sirve para saber DESDE CUANDO hay que rehacer la bitacora cuando la cuenta
 * cambia de manos: sellar de mas es lento, sellar de menos deja horas en tierra.
 * Devuelve null si esa cuenta no ha rodado nunca, y entonces no hay nada que
 * rehacer.
 */
async function primerDiaDeCuenta(cuentaId) {
  const r = await db.consulta(
    `SELECT to_char(min((t.desde AT TIME ZONE 'Europe/Madrid')::date), 'YYYY-MM-DD') AS dia
       FROM conductor_externo ce
       JOIN fv_tramo t ON t.conductor_uuid = ce.externo_id
      WHERE ce.id = $1`, [Number(cuentaId)]);
  return (r.rows[0] || {}).dia || null;
}

async function enlazarBolt(id, cuentaId, { usuarioId } = {}) {
  const r = await bolt.enlazar({ cuentaId, conductorId: id, usuarioId });
  await audit.registrar({
    tabla: 'conductor', id, usuarioId,
    cambios: [{ campo: 'cuenta_bolt', antes: null, ahora: r.externo_id }],
  });
  return { externoId: r.externo_id, nombreEnBolt: r.externo_nombre };
}

/** Suelta la cuenta: vuelve a la bolsa de IDs libres. */
async function soltarBolt(id, cuentaId, { usuarioId } = {}) {
  const r = await bolt.desenlazar({ cuentaId, usuarioId });
  await audit.registrar({
    tabla: 'conductor', id, usuarioId,
    cambios: [{ campo: 'cuenta_bolt', antes: r.externo_id, ahora: null }],
  });
  return true;
}

/** Añade o sustituye el teléfono principal. */
async function guardarTelefono(id, e164, { origen = 'manual', usuarioId, desde } = {}) {
  const limpio = telefonoEnLimpio(e164);
  return db.transaccion(async cli => {
    await nadieMasTieneElTelefono(cli, id, limpio);

    await vig.reemplazar('telefono', id,
      { e164: limpio, origen, principal: true }, { desde, cli });
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'telefono', antes: null, ahora: limpio }],
    });
    return limpio;
  });
}

/** El teléfono como se guarda (dígitos y el +), o el error de la pantalla si no lo parece. */
function telefonoEnLimpio(e164) {
  const limpio = String(e164 || '').replace(/[^0-9+]/g, '');
  if (limpio.replace(/\D/g, '').length < 9) throw new Error('El teléfono no parece válido');
  return limpio;
}

/**
 * El sufijo de 9 dígitos es único entre los vigentes: si ya es de otro, la base
 * lo rechaza. Se comprueba antes para poder decir de quién es. `q` es el
 * cliente de la transacción o la base (para comprobarlo sin escribir).
 */
async function nadieMasTieneElTelefono(q, id, limpio) {
  const duenio = (await q.query(
    `SELECT t.conductor_id, ${NOMBRE} AS nombre
       FROM conductor_telefono t JOIN conductor c ON c.id = t.conductor_id
      WHERE t.vigente_hasta IS NULL AND t.sufijo9 = right(regexp_replace($1,'[^0-9]','','g'), 9)
        AND t.conductor_id <> $2`, [limpio, id])).rows[0];
  if (duenio) throw new Error(`Ese teléfono ya es de ${duenio.nombre}`);
}

/**
 * LO QUE `guardarTelefono` COMPRUEBA, SOLO LEYENDO (14/12/2026, la IA): que el
 * número lo parezca y que no sea ya de otra persona. → el teléfono en limpio y
 * el que tiene ahora (o null).
 */
async function comprobarTelefono(id, e164) {
  const limpio = telefonoEnLimpio(e164);
  await nadieMasTieneElTelefono({ query: (sql, p) => db.consulta(sql, p) }, Number(id), limpio);
  const r = await db.consulta(
    `SELECT e164 FROM conductor_telefono WHERE conductor_id = $1 AND vigente_hasta IS NULL ORDER BY vigente_desde DESC LIMIT 1`, [Number(id)]);
  return { limpio, actual: r.rows[0] ? r.rows[0].e164 : null };
}

/**
 * Crea a una persona NUEVA y la contrata, todo en una transacción.
 *
 * Lo mínimo es el nombre y la fecha de alta. Los ETT entran así de justos a
 * propósito: se les puede planificar antes de existir en BOLT y antes de que
 * llegue su papeleo, que es como funciona de verdad una incorporación urgente.
 *
 * El DNI, si viene, se comprueba ANTES de crear nada: la base ya lo impide con
 * un índice único, pero un error de PostgreSQL no dice de quién era el DNI y
 * eso es justo lo que hace falta saber.
 */
/**
 * Comprueba que ni el DNI ni el telefono sean ya de otra persona.
 *
 * Devuelve el telefono limpio, que es lo unico que hace falta despues.
 */
async function comprobarChoques(d) {
  // Un choque de DNI o de teléfono casi nunca es un error de quien escribe: es
  // que esa persona YA EXISTE. Puede estar trabajando (y entonces el dato está
  // mal) o estar de baja (y entonces lo que toca es volver a darle de alta, no
  // crear un duplicado).
  //
  // Por eso el error no es solo un texto: lleva de quién se trata y en qué
  // situación está, para que la pantalla pueda ofrecer el paso siguiente en vez
  // de dejar a alguien delante de un mensaje sin salida.
  const choque = (fila, campo) => {
    // Una ficha de Barcelona (db/319): su contrato se lleva allí, no se le da de alta en Madrid.
    const otraSede = fila.sede && fila.sede !== 'madrid' ? fila.sede : null;
    const e = new Error(
      `Ese ${campo} ya es de ${fila.quien}` +
      (otraSede
        ? `, de la plantilla de ${otraSede.charAt(0).toUpperCase() + otraSede.slice(1)}. Su contrato se lleva allí.`
        : fila.empleo_vigente
          ? ', que está de alta ahora mismo.'
          : ', que está de baja. Lo que toca es volver a darle de alta, no crear otra ficha.'));
    e.conflicto = { id: fila.id, quien: fila.quien, empleoVigente: fila.empleo_vigente, campo, ...(otraSede ? { sede: otraSede } : {}) };
    return e;
  };
  const colSede = await sedeFicha.columna('c');

  const dni = String(d.dni_nie || '').trim().toUpperCase() || null;
  if (dni) {
    const ya = (await db.consulta(
      `SELECT c.id, ${NOMBRE} AS quien, c.empleo_vigente, ${colSede} FROM conductor c
        WHERE upper(btrim(c.dni_nie)) = $1`, [dni])).rows[0];
    if (ya) throw choque(ya, 'DNI');
  }

  // El teléfono también: si ya es de otra persona vigente, la base lo rechaza y
  // el alta entera se caería después de haber creado a medias.
  const tel = String(d.telefono || '').replace(/[^0-9+]/g, '');
  if (tel) {
    const duenio = (await db.consulta(
      `SELECT c.id, ${NOMBRE} AS quien, c.empleo_vigente, ${colSede}
         FROM conductor_telefono t
         JOIN conductor c ON c.id = t.conductor_id
        WHERE t.vigente_hasta IS NULL
          AND t.sufijo9 = right(regexp_replace($1, '[^0-9]', '', 'g'), 9)`, [tel])).rows[0];
    if (duenio) throw choque(duenio, 'teléfono');
  }

  return tel;
}

/**
 * Crea a la PERSONA, sin contratarla.
 *
 * Existir en el sistema y estar contratado son dos cosas distintas, y hasta
 * ahora estaban pegadas: `crear` exigia una fecha de alta, asi que no habia
 * forma de meter a un candidato de Seleccion, que todavia no tiene contrato.
 *
 * Alguien sin ningun periodo de empleo es exactamente eso: una persona que
 * conocemos y que aqui no ha trabajado. Y desde el primer momento tiene las
 * garantias de la base: su DNI no se puede repetir y su telefono no puede ser
 * el de otro.
 *
 * Acepta un `cli` para poder ir dentro de una transaccion mayor, que es como la
 * usa `crear`.
 *
 * `sede` (db/320, 02/12/2026): el candidato que entra por la Seleccion de
 * Barcelona nace con la ficha de alli. Sin decirla, de Madrid, como siempre.
 */
async function crearPersona(datos, { usuarioId, rol, cli, sede } = {}) {
  const d = datos || {};
  const nombre = String(d.nombre || '').trim();
  if (!nombre) throw new Error('Falta el nombre');
  const tel = await comprobarChoques(d);

  const hacer = async cli => {
    // Solo los campos que el rol pueda tocar, con la misma regla que editar.
    const permitidos = new Set(camposDe(rol));
    const cols = ['nombre'], vals = [nombre];
    for (const [k, v] of Object.entries(d)) {
      if (k === 'nombre' || !CAMPOS[k] || !permitidos.has(k)) continue;
      if (v === '' || v === null || v === undefined) continue;
      cols.push(k);
      vals.push(CAMPOS[k].tipo === 'numero' ? Number(String(v).replace(',', '.')) : v);
    }
    if (sede && sede !== 'madrid') { cols.push('sede'); vals.push(sede); }

    const r = await cli.query(
      `INSERT INTO conductor (${cols.join(', ')})
       VALUES (${cols.map((_, i) => '$' + (i + 1)).join(', ')}) RETURNING id`, vals);
    const id = r.rows[0].id;

    if (tel) {
      await cli.query(
        `INSERT INTO conductor_telefono (conductor_id, e164, origen, principal)
         VALUES ($1,$2,'manual',TRUE)`, [id, tel]);
    }
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'ficha', antes: null, ahora: nombre }],
    });
    return { id, nombre };
  };

  return cli ? hacer(cli) : db.transaccion(hacer);
}

/**
 * EL BLOQUEO DE MOTOR, ENCENDIDO DESDE EL PRIMER DÍA (26/10/2026). Camilo: «que
 * los nuevos que entren en la plantilla ya lleguen con el bloqueo de motor
 * activo». Un coche solo entra en el ciclo si TODOS los que lo llevan lo tienen
 * (services/fichaje.decidirBloqueo): con uno solo sin él, se queda libre. Va en
 * el alta nueva (`crear`) y en la vuelta (`darDeAlta`), dentro de su misma
 * transacción, y queda escrito quién lo encendió. A RRHH se le pide que le dé la
 * inducción o le mande el vídeo del bot (conductores.service.AVISO_INDUCCION).
 */
async function encenderBloqueoAlEntrar(cli, id, usuarioId) {
  await cli.query(
    `UPDATE conductor SET ficha_coche = TRUE, ficha_coche_at = now(), ficha_coche_por = $2
      WHERE id = $1 AND NOT ficha_coche`, [id, usuarioId || null]);
}

/**
 * SIN DNI O NIE NO HAY ALTA (16/12/2026). Camilo, al ver 25 conductores de la
 * ETT trabajando sin el número en su ficha: «a Víctor le envían siempre ese
 * dato, pon ese dato obligatorio, no la foto o documento sino el campo que se
 * escribe a mano». Entraron por el «Alta rápida» de /ett (ya quitado), que solo
 * pedía nombre y teléfono, y sin él no pueden entrar al portal ni pasar a
 * plantilla propia.
 *
 * Es el NÚMERO de la ficha (`dni_nie`), no la foto del documento: esa sigue
 * siendo un papel más del expediente. Se mira en los dos sitios donde nace un
 * contrato en Madrid —el alta nueva (`crear`) y la vuelta (`darDeAlta`, por la
 * que pasan también Selección y la ETT)—, dentro de su transacción, así que
 * ningún camino lo esquiva. Barcelona lo mira en su plantilla.
 */
const FALTA_DOCUMENTO = 'Falta el DNI o NIE: sin él no se puede dar de alta.';
const EN_SU_FICHA = ' Escríbelo en su ficha (Número de documento) y vuelve a darle de alta.';
async function exigirDocumento(cli, id) {
  const r = (await cli.query('SELECT btrim(COALESCE(dni_nie, \'\')) AS doc FROM conductor WHERE id = $1', [id])).rows[0];
  if (r && !r.doc) throw new Error(FALTA_DOCUMENTO + EN_SU_FICHA);
}

/**
 * Crea a alguien Y le abre su periodo de empleo. Es el alta de toda la vida:
 * la persona y el contrato en el mismo acto.
 */
async function crear(datos, { usuarioId, rol } = {}) {
  const d = datos || {};
  if (!d.alta) throw new Error('Falta la fecha de alta');
  // Antes de crear nada: el formulario lo dice en el momento, y la de dentro de
  // la transacción (exigirDocumento) cubre el rol que no puede escribirlo.
  if (!String(d.dni_nie || '').trim()) throw new Error(FALTA_DOCUMENTO);
  const tipo = d.tipo === 'ett' ? 'ett' : 'propia';
  if (tipo === 'ett' && !String(d.ettNombre || '').trim()) throw new Error('Falta el nombre de la ETT');
  const jor = jornada.parseJornada(d.jornadaHoras);

  return db.transaccion(async cli => {
    const { id, nombre } = await crearPersona(datos, { usuarioId, rol, cli });
    await exigirDocumento(cli, id);

    // `empleo_vigente` no se toca a mano: lo mantiene el disparador
    // `tg_empleo_vigente` en cuanto cambia un periodo. Escribirlo aquí además
    // era lo que permitía que se desincronizara cuando alguien cerraba un
    // periodo por otra vía.
    await cli.query(
      `INSERT INTO conductor_periodo_empleo
         (conductor_id, tipo, ett_nombre, alta, fecha_antiguedad, jornada_horas, jornada_dias,
          fin_periodo_prueba, usuario_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [id, tipo, tipo === 'ett' ? String(d.ettNombre).trim() : null, d.alta,
       d.antiguedad || null, jor.horas, jor.dias, d.finPrueba || null, usuarioId || null]);
    await encenderBloqueoAlEntrar(cli, id, usuarioId);

    if (d.turnoId) {
      await vig.reemplazar('turnoConductor', id,
        { turno_id: Number(d.turnoId), origen: 'manual', usuario_id: usuarioId || null },
        { desde: d.alta, cerrarAnterior: false, cli });
    }
    if (Array.isArray(d.libranzas) && d.libranzas.length) {
      const patron = await vig.reemplazar('libranza', id, { usuario_id: usuarioId || null },
        { desde: d.alta, cerrarAnterior: false, cli });
      for (const dia of [...new Set(d.libranzas.map(Number))].filter(x => x >= 1 && x <= 7)) {
        await cli.query('INSERT INTO patron_libranza_dia (patron_id, dia_semana) VALUES ($1,$2)',
          [patron.id, dia]);
      }
    }

    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'alta', antes: null, ahora: `${nombre} · ${tipo} · ${d.alta}` }],
    });
    return { id, nombre };
  });
}

/** Da de alta a alguien: abre su periodo de empleo. */
async function darDeAlta(id, { tipo = 'propia', ettNombre, alta, antiguedad,
                              jornadaHoras, finPrueba }, { usuarioId } = {}) {
  if (!alta) throw new Error('Falta la fecha de alta');
  if (tipo === 'ett' && !ettNombre) throw new Error('Falta el nombre de la ETT');
  const jor = jornada.parseJornada(jornadaHoras);
  return db.transaccion(async cli => {
    const abierto = await vig.abierta('empleo', id);
    if (abierto) throw new Error('Esta persona ya está de alta');
    await exigirDocumento(cli, id);
    const r = await cli.query(
      `INSERT INTO conductor_periodo_empleo
         (conductor_id, tipo, ett_nombre, alta, fecha_antiguedad, jornada_horas, jornada_dias,
          fin_periodo_prueba, usuario_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`,
      [id, tipo, tipo === 'ett' ? ettNombre : null, alta, antiguedad || null,
       jor.horas, jor.dias, finPrueba || null, usuarioId || null]);
    await encenderBloqueoAlEntrar(cli, id, usuarioId);
    return r.rows[0].id;
  });
}

// Las jornadas que se ofrecen en el desplegable. Ya NO son "las que existen":
// la relacion de contratos de la ETT trajo jornadas de 18, 21, 24, 27 y 29
// horas, asi que la lista cerrada era un dato disfrazado de codigo. Lo que
// manda es el CHECK de la base (db/130): un entero de 1 a 40.
//
// Esta lista se queda porque un desplegable tiene que ofrecer algo, y ofrece lo
// habitual — pero ya no decide que es valido. La pinta la ficha de Plantilla
// (`plantilla.service.paraLaPantalla`); hasta el 01/10/2026 la vista llevaba su
// propia copia escrita a mano.
const JORNADAS = [18, 20, 21, 24, 25, 27, 29, 30, 32, 35, 40];
const TOPE_JORNADA = 40;   // el maximo legal de la jornada ordinaria

/**
 * Cambia las horas del contrato ABIERTO (32, 40…).
 *
 * Toca la fila que hay, no abre un periodo nuevo: pasar de 40 a 32 horas es una
 * novación del mismo contrato, no un contrato distinto —la antigüedad, el
 * número y la relación laboral siguen siendo los mismos—, y partir el periodo
 * dejaría dos altas donde solo hubo una.
 *
 * Queda en el historial de la ficha quién lo cambió y de qué a qué, que es lo
 * que se preguntará el día que una nómina no cuadre.
 */
async function cambiarJornada(id, { jornadaHoras }, { usuarioId } = {}) {
  // «40», «40x5», «40x4» o una jornada sin modalidad. Lo que vale lo dice jornada.js.
  const jor = jornada.parseJornada(jornadaHoras);
  if (!jor.horas) throw new Error('Elige la jornada');
  const etiq = v => (/x/.test(v) ? v : v + ' h');   // «40x4» o «32 h», para el historial
  return db.transaccion(async cli => {
    const e = (await cli.query(
      `SELECT id, jornada_horas, jornada_dias FROM conductor_periodo_empleo
        WHERE conductor_id = $1 AND baja IS NULL`, [id])).rows[0];
    if (!e) throw new Error('Esta persona no tiene ningún contrato abierto');
    const antes = e.jornada_horas == null ? null : jornada.valorJornada(e.jornada_horas, e.jornada_dias);
    const ahora = jornada.valorJornada(jor.horas, jor.dias);
    if (antes === ahora) return { sinCambios: true, jornadaHoras: jor.horas, jornadaDias: jor.dias };

    await cli.query(
      'UPDATE conductor_periodo_empleo SET jornada_horas = $2, jornada_dias = $3 WHERE id = $1',
      [e.id, jor.horas, jor.dias]);
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'jornada_horas',
        antes: antes == null ? null : etiq(antes),
        ahora: etiq(ahora) }],
    });
    return { jornadaHoras: jor.horas, jornadaDias: jor.dias, antes: e.jornada_horas };
  });
}

/** El contrato abierto de una persona: { id, tipo, alta, jornadaHoras }, o null. */
async function contratoAbierto(id) {
  const r = await db.consulta(
    `SELECT id, tipo, ett_nombre, to_char(alta, 'YYYY-MM-DD') AS alta, jornada_horas, jornada_dias
       FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [Number(id)]);
  const e = r.rows[0];
  return e ? { id: Number(e.id), tipo: e.tipo, ettNombre: e.ett_nombre || null, alta: e.alta,
               jornadaHoras: e.jornada_horas, jornadaDias: e.jornada_dias,
               jornadaValor: jornada.valorJornada(e.jornada_horas, e.jornada_dias) } : null;
}

/**
 * CORRIGE EL TIPO del contrato abierto (13/10/2026): el MISMO contrato, con la
 * misma alta. Es para un contrato mal tipificado desde el primer día —Aaron
 * Borja entró por InfoJobs y el «Alta rápida» de /ett se lo abrió como ETT—,
 * no para quien pasa de la ETT a plantilla propia: eso es otro contrato y va
 * por «Pasar a propia» (`alta.convertirAPropia`), que cierra el de la ETT.
 * Queda en el registro de cambios de la ficha.
 */
async function corregirTipoContrato(id, { tipo, ettNombre } = {}, { usuarioId } = {}) {
  if (!['propia', 'ett'].includes(tipo)) throw new Error('El tipo de contrato es «propia» o «ett»');
  const nombreEtt = tipo === 'ett' ? (String(ettNombre || '').trim() || process.env.ETT_NOMBRE || 'GiGroup') : null;
  return db.transaccion(async cli => {
    const e = (await cli.query(
      `SELECT id, tipo, ett_nombre FROM conductor_periodo_empleo
        WHERE conductor_id = $1 AND baja IS NULL FOR UPDATE`, [Number(id)])).rows[0];
    if (!e) throw new Error('Esta persona no tiene ningún contrato abierto');
    if (e.tipo === tipo) return false;
    await cli.query('UPDATE conductor_periodo_empleo SET tipo = $2, ett_nombre = $3 WHERE id = $1', [e.id, tipo, nombreEtt]);
    const nombre = t => (t.tipo === 'ett' ? `ETT · ${t.ett_nombre || ''}`.trim() : 'Plantilla propia');
    await audit.registrar({
      tabla: 'conductor', id: Number(id), usuarioId, cli,
      cambios: [{ campo: 'contrato', antes: nombre(e), ahora: `${nombre({ tipo, ett_nombre: nombreEtt })} (corregido desde su alta)` }],
    });
    return true;
  });
}

// «HA TRABAJADO» quiere decir lo mismo que en la nómina: tiempo efectivo en
// BOLT (viaje o espera, `fv_cat_situacion.efectivo`) con alguna de sus cuentas.
// Devuelve el primer día (dd/mm/aaaa en Madrid) desde $2 y, con $3, antes de $3.
const SQL_PRIMER_TRABAJO = `
  SELECT to_char(min(t.desde) AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY') AS dia
    FROM fv_tramo t
    JOIN fv_cat_situacion s   ON s.codigo = t.situacion AND s.efectivo
    JOIN conductor_externo ce ON ce.sistema = 'bolt' AND ce.externo_id = t.conductor_uuid
   WHERE ce.conductor_id = $1::bigint
     AND COALESCE(t.hasta, now()) > ($2::date)::timestamp AT TIME ZONE 'Europe/Madrid'
     AND ($3::date IS NULL OR t.desde < ($3::date)::timestamp AT TIME ZONE 'Europe/Madrid')`;

const aEs = iso => String(iso || '').slice(0, 10).split('-').reverse().join('/');

/**
 * Cambia la FECHA DE ALTA del contrato abierto (Camilo, 08/10/2026: «a los que
 * ya les dimos de alta y no han trabajado, que se pueda editar su fecha de alta
 * para regenerar la ficha»).
 *
 * Es corregir un dato, no un contrato nuevo: se toca la misma fila, como la
 * jornada. Lo que no puede es dejar días trabajados FUERA de su contrato. Dos
 * casos:
 *
 *   · Un alta suelta: la nueva fecha puede ir COMO MUCHO HASTA SU PRIMER DÍA CON
 *     HORAS (16/11/2026; hasta entonces, solo a quien no había trabajado nada).
 *     Camilo: «Alejandro, dado de alta el 12/11, trabajó a partir del 15/11: la
 *     fecha puede ser válida hasta el 15/11, a partir de ahí no». Adelantarla se
 *     puede siempre: lo trabajado sigue dentro. Si tenía un contrato anterior,
 *     la nueva no puede caer dentro.
 *   · El paso de la ETT a plantilla propia (el contrato anterior acaba justo el
 *     día antes): la frontera se mueve con él —el de la ETT acaba el día antes
 *     del nuevo alta— y lo que no puede tener es trabajo en los días que
 *     cambiarían de contrato. Su antigüedad sigue siendo la de la ETT.
 *
 * La antigüedad de un alta suelta se mueve con ella si era la misma fecha. Queda
 * en el historial de la ficha quién lo cambió y de qué a qué.
 */
async function cambiarAlta(id, { alta }, { usuarioId } = {}) {
  const dia = String(alta == null ? '' : alta).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dia)) throw new Error('Falta la nueva fecha de alta.');
  return db.transaccion(async cli => {
    const e = (await cli.query(
      `SELECT id, to_char(alta, 'YYYY-MM-DD') AS alta, to_char(fecha_antiguedad, 'YYYY-MM-DD') AS antiguedad
         FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [id])).rows[0];
    if (!e) throw new Error('Esta persona no tiene ningún contrato abierto');
    if (e.alta === dia) return { sinCambios: true, alta: dia };

    const prev = (await cli.query(
      `SELECT id, to_char(alta, 'YYYY-MM-DD') AS alta, to_char(baja, 'YYYY-MM-DD') AS baja,
              (baja = $2::date - 1) AS seguido
         FROM conductor_periodo_empleo
        WHERE conductor_id = $1 AND baja IS NOT NULL AND id <> $3
        ORDER BY baja DESC LIMIT 1`, [id, e.alta, e.id])).rows[0] || null;
    const seguido = !!(prev && prev.seguido);
    const [menor, mayor] = e.alta < dia ? [e.alta, dia] : [dia, e.alta];

    if (seguido) {
      if (dia <= prev.alta) throw new Error(`No puede ser el ${aEs(prev.alta)} ni antes: ese día empezó su contrato anterior.`);
      const w = (await cli.query(SQL_PRIMER_TRABAJO, [id, menor, mayor])).rows[0];
      if (w && w.dia) throw new Error(`Trabajó el ${w.dia}, entre una fecha y otra: ese día cambiaría de contrato. No se puede mover el alta.`);
    } else {
      if (prev && dia <= prev.baja) throw new Error(`No puede ser el ${aEs(prev.baja)} ni antes: ese día aún seguía su contrato anterior.`);
      // Retrasarla: ningún día trabajado puede quedarse antes de la nueva fecha,
      // así que vale hasta su primer día con horas, incluido. Adelantarla, siempre.
      if (dia > e.alta) {
        const w = (await cli.query(SQL_PRIMER_TRABAJO, [id, e.alta, dia])).rows[0];
        if (w && w.dia) {
          throw new Error(`Trabajó el ${w.dia}: la fecha de alta puede ir como mucho hasta ese día, para que lo trabajado quede dentro de su contrato.`);
        }
      }
    }

    const conAntiguedad = !seguido && e.antiguedad != null && e.antiguedad === e.alta;
    await cli.query(
      `UPDATE conductor_periodo_empleo
          SET alta = $2::date,
              fecha_antiguedad = CASE WHEN $3::boolean THEN $2::date ELSE fecha_antiguedad END
        WHERE id = $1`, [e.id, dia, conAntiguedad]);
    const cambios = [{ campo: 'alta', antes: aEs(e.alta), ahora: aEs(dia) }];
    // LO QUE COLGABA DEL ALTA SE MUEVE CON ELLA (15/10/2026). Hasta aquí solo se
    // movía el contrato, y el turno, las plazas del planificador y el inicio
    // previsto de Selección se quedaban en la fecha vieja. A Daniela Durán le
    // pasaron el alta del 15 al 16/10 y el 15 seguía planificada de correturnos
    // en el 1096MJY; a Alejandro Duarte, del 13 al 14/10, igual. Con el contrato
    // anterior seguido no se toca nada: lo de antes es de ese contrato.
    const movidos = seguido ? [] : await moverConElAlta(cli, id, { antes: e.alta, ahora: dia, periodoId: e.id, tope: prev ? prev.baja : null });
    const antesDe = dia > e.alta ? `antes del ${aEs(dia)}` : `desde el ${aEs(e.alta)}`;
    movidos.forEach(m => cambios.push({ campo: m.que, antes: antesDe,
      ahora: (m.quitadas ? 'quitadas' : `desde el ${aEs(dia)}`) + (m.n > 1 ? ` (${m.n})` : '') }));
    if (seguido) {
      const r = await cli.query(
        `UPDATE conductor_periodo_empleo SET baja = ($2::date - 1) WHERE id = $1 RETURNING to_char(baja, 'YYYY-MM-DD') AS baja`,
        [prev.id, dia]);
      cambios.push({ campo: 'baja del contrato anterior', antes: aEs(prev.baja), ahora: aEs(r.rows[0].baja) });
    }
    await audit.registrar({ tabla: 'conductor', id, usuarioId, cli, cambios });
    return { alta: dia, antes: e.alta, seguido, movidos };
  });
}

// ── ANULAR EL ALTA DE QUIEN NO HA LLEGADO A TRABAJAR (05/11/2026) ─────────────
//
// Camilo: «Habilita un botón para los nuevos, solo para la gente en plantilla en
// la cual el sistema sepa si ha hecho horas o no: si Jordan Stiven Mojica Moreno
// se dio de alta ayer el 4 y no tiene horas ni el 4 ni el 5, entonces se le
// anula el alta con ese botón».
//
// ANULAR NO ES DAR DE BAJA. Una baja deja un contrato de uno o dos días en su
// historial, en la nómina y en lo que se le manda a la gestoría. Anular es que
// el alta no llegó a existir: se borra su contrato y lo que colgaba de él
// (plazas del planificador, turno, situación, libranzas y el contrato del
// convenio), como ya hacía `darDeBaja` con un alta futura. La persona, su
// documentación y sus cuentas de BOLT se quedan. Queda en el historial de la
// ficha quién la anuló, cuándo y por qué.
//
// Por eso SOLO a quien seguro que no ha trabajado:
//   · el sistema tiene que poder saberlo: una cuenta de BOLT suya o prestada
//     (sin cuenta, sus horas no se ven) —salvo un alta que aún no ha empezado—;
//   · cero segundos de trabajo efectivo (viaje o espera, como la nómina) desde
//     su alta, con sus cuentas y con las prestadas en sus días;
//   · un alta de hace 30 días como mucho (la ventana de «Corregir contrato»):
//     más vieja ya no es un alta por error;
//   · que no venga de otro contrato seguido (el paso de la ETT a propia): ahí sí
//     trabajó, con el contrato de antes;
//   · y que su contrato del convenio no tenga nada de la nómina apuntado.
// Que las horas de BOLT estén al día lo mira el servicio (services/ingesta).

const DIAS_PARA_ANULAR = 30;

// El trabajo efectivo desde el alta: con sus cuentas, y con las prestadas
// (cuenta_fantasma) en los días del préstamo. { dia: dd/mm/aaaa, seg }.
const SQL_TRABAJO_DESDE_ALTA = `
  WITH ini AS (SELECT ($2::date)::timestamp AT TIME ZONE 'Europe/Madrid' AS t)
  SELECT to_char(min(greatest(t.desde, ini.t)) AT TIME ZONE 'Europe/Madrid', 'DD/MM/YYYY') AS dia,
         COALESCE(round(sum(extract(epoch FROM (COALESCE(t.hasta, now()) - greatest(t.desde, ini.t))))), 0)::int AS seg
    FROM fv_tramo t
    JOIN fv_cat_situacion s ON s.codigo = t.situacion AND s.efectivo
    CROSS JOIN ini
   WHERE COALESCE(t.hasta, now()) > ini.t
     AND (t.conductor_uuid IN (SELECT externo_id FROM conductor_externo WHERE conductor_id = $1 AND sistema = 'bolt')
          OR EXISTS (
            SELECT 1 FROM cuenta_fantasma f JOIN conductor_externo ce ON ce.id = f.cuenta_id
             WHERE f.conductor_id = $1 AND f.anulado_at IS NULL AND ce.externo_id = t.conductor_uuid
               AND t.desde < ((COALESCE(f.hasta, 'infinity'::date) + 1)::timestamp AT TIME ZONE 'Europe/Madrid')
               AND COALESCE(t.hasta, now()) > (f.desde::timestamp AT TIME ZONE 'Europe/Madrid')))`;

// Lo de la nómina que cuelga del contrato del convenio: si hay algo, no se anula.
const NOMINA_DEL_CONTRATO = ['liquidacion', 'incidencia_economica', 'variable_nomina', 'regularizacion',
  'ejecucion_bonus', 'cierre_conciliacion'];

/**
 * Lo que hace falta para decidir si su alta se puede anular. null si no hay
 * nada que anular (sin contrato abierto, o ya no es un alta nueva).
 */
async function estadoParaAnular(id, { cli } = {}) {
  const q = (s, p) => (cli ? cli.query(s, p) : db.consulta(s, p));
  const e = (await q(
    `SELECT id, tipo, ett_nombre, to_char(alta, 'YYYY-MM-DD') AS alta,
            ((now() AT TIME ZONE 'Europe/Madrid')::date - alta) AS dias
       FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [id])).rows[0];
  if (!e || Number(e.dias) > DIAS_PARA_ANULAR) return null;
  const seguido = (await q(
    `SELECT 1 FROM conductor_periodo_empleo
      WHERE conductor_id = $1 AND id <> $2 AND baja = $3::date - 1`, [id, e.id, e.alta])).rows.length > 0;
  const cuentas = Number((await q(
    `SELECT (SELECT count(*) FROM conductor_externo WHERE conductor_id = $1 AND sistema = 'bolt')
          + (SELECT count(*) FROM cuenta_fantasma WHERE conductor_id = $1 AND anulado_at IS NULL
              AND COALESCE(hasta, 'infinity'::date) >= $2::date) AS n`, [id, e.alta])).rows[0].n);
  const futura = Number(e.dias) < 0;
  const trabajo = futura ? { dia: null, seg: 0 } : (await q(SQL_TRABAJO_DESDE_ALTA, [id, e.alta])).rows[0];
  // Las tablas de la nómina que existan (una base sin el convenio no las tiene todas).
  const hay = (await q(`SELECT t FROM unnest($1::text[]) t WHERE to_regclass(t) IS NOT NULL`, [NOMINA_DEL_CONTRATO])).rows.map(r => r.t);
  const nomina = hay.length ? Number((await q(
    `SELECT ${hay.map(t => `(SELECT count(*) FROM ${t} WHERE contrato_id IN (SELECT id FROM contrato WHERE periodo_empleo_id = $1))`).join(' + ')} AS n`,
    [e.id])).rows[0].n) : 0;
  return { periodoId: Number(e.id), tipo: e.tipo, ettNombre: e.ett_nombre || null, alta: e.alta, dias: Number(e.dias),
    futura, seguido, cuentas, trabajoDia: trabajo.dia || null, trabajoSeg: Number(trabajo.seg) || 0, nomina };
}

/** Por qué NO se puede anular, o null si se puede. Una sola redacción para la ficha y para el servidor. */
function porQueNoSeAnula(x) {
  if (!x) return 'Solo se puede anular el alta de un contrato abierto de hace 30 días como mucho.';
  if (x.seguido) return 'Viene de su contrato anterior sin un día de corte (el paso de la ETT a propia): ese ya trabajó. Si se va, dale de baja.';
  if (!x.futura && !x.cuentas) return 'No tiene ninguna cuenta de BOLT enlazada: el sistema no puede saber si ha trabajado. Enlázale su cuenta primero.';
  if (x.trabajoSeg > 0) {
    const min = Math.max(1, Math.round(x.trabajoSeg / 60));
    return `Ya ha trabajado: ${min >= 60 ? `${Math.floor(min / 60)} h ${min % 60} min` : `${min} min`} desde su alta, el primero el ${x.trabajoDia}. Si se va, dale de baja.`;
  }
  if (x.nomina) return 'Su contrato ya tiene apuntes de la nómina: no se puede anular. Dale de baja.';
  return null;
}

/**
 * ANULA SU ALTA: borra su contrato abierto y lo que colgaba de él, como si no
 * se le hubiera dado de alta. Vuelve a comprobarlo todo dentro de la
 * transacción, con el contrato bloqueado. { anulada: 'AAAA-MM-DD', tipo, quitado: [{ que, n }] }.
 */
async function anularAlta(id, { motivo } = {}, { usuarioId } = {}) {
  motivo = String(motivo || '').trim();
  if (!motivo) throw new Error('Falta el motivo: queda en su historial por qué se anuló el alta.');
  if (motivo.length > 255) throw new Error(`El motivo admite como mucho 255 caracteres y tiene ${motivo.length}: abrévialo.`);
  return db.transaccion(async cli => {
    const abierto = (await cli.query(
      'SELECT id FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL FOR UPDATE', [id])).rows[0];
    if (!abierto) throw new Error('Esta persona no está de alta');
    const x = await estadoParaAnular(id, { cli });
    const no = porQueNoSeAnula(x);
    if (no) throw new Error(no);

    const NOMBRES = { asignacion: 'plazas del planificador', conductor_turno_hist: 'turno',
      conductor_estado_hist: 'situación', patron_libranza: 'patrón de libranza' };
    const quitado = [];
    for (const [tabla, que] of Object.entries(NOMBRES)) {
      // Lo que empieza en su alta o después nunca existió; lo que la cruza
      // (no debería haber nada) acaba el día antes.
      const b = await cli.query(`DELETE FROM ${tabla} WHERE conductor_id = $1 AND desde >= $2::date`, [id, x.alta]);
      const u = await cli.query(
        `UPDATE ${tabla} SET hasta = $2::date - 1
          WHERE conductor_id = $1 AND desde < $2::date AND (hasta IS NULL OR hasta >= $2::date)`, [id, x.alta]);
      if (b.rowCount + u.rowCount) quitado.push({ que, n: b.rowCount + u.rowCount });
    }
    const k = await cli.query('DELETE FROM contrato WHERE periodo_empleo_id = $1', [x.periodoId]);
    if (k.rowCount) quitado.push({ que: 'contrato del convenio', n: k.rowCount });
    // Su baja programada, si la tenía, se va con él (ON DELETE CASCADE).
    await cli.query('DELETE FROM conductor_periodo_empleo WHERE id = $1', [x.periodoId]);

    const contrato = x.tipo === 'ett' ? `ETT${x.ettNombre ? ' · ' + x.ettNombre : ''}` : 'plantilla propia';
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'alta', antes: `${contrato} · ${aEs(x.alta)}`, ahora: `anulada, no llegó a trabajar · ${motivo}` }],
    });
    return { anulada: x.alta, tipo: x.tipo, quitado };
  });
}

/**
 * Mueve con el alta lo que empezaba en ella. Devuelve [{ que, n }] de lo movido.
 *
 *   · El alta se RETRASA: nada puede empezar antes de que entre. Lo que acababa
 *     antes del alta nueva se borra (nunca llegó a existir) y lo que la cruza
 *     empieza ese día: plazas del planificador, turno, situación y patrón de
 *     libranza. Es lo mismo que hace `recortar` al dar de baja, pero por el
 *     otro extremo.
 *   · El alta se ADELANTA: el turno, el «Activo» y el patrón que arrancaban en
 *     el alta vieja arrancan en la nueva. Las plazas NO: adelantarlas sería
 *     planificarle días que nadie ha decidido; eso se hace en el planificador.
 *   · En los dos casos, el contrato del convenio de este periodo y el inicio
 *     previsto de su candidatura, si eran el alta vieja.
 *
 * `tope` es la baja de su contrato anterior: lo que empieza ese día o antes es
 * de aquel contrato y no se toca.
 */
async function moverConElAlta(cli, id, { antes, ahora, periodoId, tope }) {
  const t = tope || '-infinity';
  const out = [];
  const apunta = (que, n, quitadas) => { if (n) out.push({ que, n, ...(quitadas ? { quitadas: true } : {}) }); };
  const NOMBRES = {
    asignacion: 'plazas del planificador', conductor_turno_hist: 'turno',
    conductor_estado_hist: 'situación', patron_libranza: 'patrón de libranza',
  };
  if (ahora > antes) {
    for (const tabla of Object.keys(NOMBRES)) {
      const b = await cli.query(
        `DELETE FROM ${tabla} WHERE conductor_id = $1 AND desde > $3::date AND hasta < $2::date`, [id, ahora, t]);
      const u = await cli.query(
        `UPDATE ${tabla} SET desde = $2
          WHERE conductor_id = $1 AND desde > $3::date AND desde < $2::date
            AND (hasta IS NULL OR hasta >= $2::date)`, [id, ahora, t]);
      apunta(NOMBRES[tabla], u.rowCount);
      apunta(NOMBRES[tabla], b.rowCount, true);   // las que acababan antes del alta nueva
    }
  } else {
    for (const [tabla, cond] of [['conductor_turno_hist', ''], ['conductor_estado_hist', " AND estado = 'activo'"], ['patron_libranza', '']]) {
      const u = await cli.query(`UPDATE ${tabla} SET desde = $3 WHERE conductor_id = $1 AND desde = $2${cond}`, [id, antes, ahora]);
      apunta(NOMBRES[tabla], u.rowCount);
    }
  }
  apunta('contrato del convenio', (await cli.query(
    `UPDATE contrato SET desde = $3 WHERE conductor_id = $1 AND periodo_empleo_id = $4 AND desde = $2`,
    [id, antes, ahora, periodoId])).rowCount);
  apunta('inicio previsto (Selección)', (await cli.query(
    `UPDATE candidatura SET inicio_previsto = $3 WHERE conductor_id = $1 AND inicio_previsto = $2`,
    [id, antes, ahora])).rowCount);
  return out;
}

/**
 * Da de baja: cierra el empleo, la situación, el turno y las asignaciones.
 *
 * Lo importante es que se cierra TODO en la misma transacción. Dejar una
 * asignación abierta de alguien que ya no está haría que su coche siguiera
 * apareciendo cubierto.
 */
async function darDeBaja(id, { fecha, motivo, causa = null, comunicada = null }, { usuarioId, cli } = {}) {
  const dia = fecha || new Date().toISOString().slice(0, 10);
  // Se puede llamar dentro de una transacción que ya esté abierta —los
  // cargadores lo hacen— o suelta. Lo que NO puede es haber dos definiciones de
  // qué significa dar de baja, que es como se llega a que una pantalla cierre
  // cosas que la otra deja abiertas.
  const hazlo = async cli => {
    // El periodo abierto y si su ALTA es FUTURA (aún no ha arrancado).
    const abierto = (await cli.query(
      `SELECT id, to_char(alta, 'YYYY-MM-DD') AS alta
         FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL`, [id])).rows[0];
    if (!abierto) throw new Error('Esta persona no está de alta');

    // CERRAR NO BASTA: HAY QUE BORRAR LO QUE EMPIEZA DESPUÉS.
    //
    // Un tramo que arranca el 21 no se puede "cerrar el 14": la base lo prohíbe
    // (hasta >= desde) y el error que devuelve no lo entiende nadie. Y tiene
    // razón, porque eso no es un tramo que termine antes, es un tramo QUE NUNCA
    // EXISTIÓ. Le pasó a Cristian Jiménez: dado de alta el 14, planificado para
    // el 21, y al darle de baja el mismo 14 la pantalla se quedaba en el error
    // de la restricción sin decir qué estorbaba.
    //
    // Así que lo que empieza después de la baja se borra, y lo que ya estaba en
    // marcha se recorta a ese día. Vale igual para un alta que nunca arrancó y
    // para una baja con fecha atrasada: una sola definición de dar de baja.
    const suyo = async () => {
      await recortar(cli, 'asignacion', id, dia);            // asignacion_dia cae en cascada
      await recortar(cli, 'conductor_estado_hist', id, dia);
      await recortar(cli, 'conductor_turno_hist', id, dia);
      await recortar(cli, 'patron_libranza', id, dia);
    };
    // Si tenía la baja programada, ya está dada (`aplicarBajasProgramadas`, o
    // alguien la ha dado a mano antes de su día).
    const sinProgramada = async () => {
      if ((await cli.query("SELECT to_regclass('conductor_baja_programada') IS NOT NULL AS hay")).rows[0].hay) {
        await cli.query('DELETE FROM conductor_baja_programada WHERE periodo_id = $1', [abierto.id]);
      }
    };

    // Un alta que aún no ha empezado NO se puede dar de baja antes del alta (lo
    // prohíbe la base: baja >= alta). Es un contrato que nunca arrancó -típico de
    // una prueba o un alta cancelada-, así que se CANCELA en vez de cerrarse.
    if (abierto.alta > dia) {
      await suyo();
      await sinProgramada();
      await cli.query('DELETE FROM conductor_periodo_empleo WHERE id = $1', [abierto.id]);
      await audit.registrar({
        tabla: 'conductor', id, usuarioId, cli,
        cambios: [{ campo: 'baja', antes: null, ahora: `alta futura cancelada (era ${abierto.alta})` }],
      });
      return true;
    }

    // Baja normal: se cierra TODO a la fecha de baja, en la misma transacción.
    await cli.query(
      `UPDATE conductor_periodo_empleo SET baja = $2, motivo_baja = $3, usuario_id = $4 WHERE id = $1`,
      [abierto.id, dia, motivo || null, usuarioId || null]);
    // La causa de una lista y, si es voluntaria, el día en que la comunicó (db/297).
    if ((causa || comunicada) && await hayCausaBaja()) {
      await cli.query(`UPDATE conductor_periodo_empleo SET causa_baja = $2, baja_comunicada = $3::date WHERE id = $1`,
        [abierto.id, causa || null, comunicada || null]);
    }
    await suyo();
    await sinProgramada();

    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'baja', antes: null, ahora: `${dia}${motivo ? ' · ' + motivo : ''}` }],
    });
    return true;
  };
  return cli ? hazlo(cli) : db.transaccion(hazlo);
}

/** Lo que empieza después de `dia` se borra; lo que lo cruza, se recorta a ese día. */
async function recortar(cli, tabla, id, dia) {
  await cli.query(`DELETE FROM ${tabla} WHERE conductor_id = $1 AND desde > $2`, [id, dia]);
  await cli.query(
    `UPDATE ${tabla} SET hasta = $2
      WHERE conductor_id = $1 AND desde <= $2 AND (hasta IS NULL OR hasta > $2)`, [id, dia]);
}

// ── LA BAJA CON FECHA FUTURA SE PROGRAMA (13/10/2026, db/191) ─────────────────
//
// Camilo: «a los que les demos de baja por ejemplo el 15, hoy estamos a 13, no
// les quites la plaza hasta ese día, que siga planificado; simplemente el
// sistema sabe que lo quita automáticamente ese día y lo pone de baja, no lo
// pone de baja de una vez».
//
// Dar de baja cerraba el contrato en el acto aunque la fecha fuera futura, y
// casi todo el sistema decide quién está de alta por «contrato sin fecha de
// baja»: desde ese momento la persona desaparecía del planificador y del bot.
// Ahora, con fecha futura, el contrato SIGUE ABIERTO y la baja se apunta en
// `conductor_baja_programada`. Lo único que se toca ya son sus PLAZAS: siguen
// suyas hasta ese día y quedan libres desde el siguiente, para que Tráfico vea
// el hueco y busque relevo. Su turno, libranzas y situación los cierra la baja
// de verdad, cuando llega (`aplicarBajasProgramadas`, cada hora).
//
// Sin db/191 no hay tabla: leerla da vacío (y la pantalla se ve como siempre)
// y programar lo dice.

const SIN_TABLA_PROGRAMADA = e => e && e.code === '42P01';

/** Las bajas programadas de contratos aún abiertos: Map conductorId → { fecha, motivo }. */
async function bajasProgramadas() {
  try {
    const r = await db.consulta(
      `SELECT p.conductor_id, to_char(p.fecha, 'YYYY-MM-DD') AS fecha, p.motivo
         FROM conductor_baja_programada p
         JOIN conductor_periodo_empleo e ON e.id = p.periodo_id AND e.baja IS NULL`);
    return new Map(r.rows.map(x => [Number(x.conductor_id), { fecha: x.fecha, motivo: x.motivo || '' }]));
  } catch (e) {
    if (SIN_TABLA_PROGRAMADA(e)) return new Map();
    throw e;
  }
}

/**
 * Da de baja YA o la PROGRAMA, según la fecha. La puerta de «Dar de baja» y de
 * elegir «Baja en la empresa» como situación.
 *
 * - Fecha de hoy o pasada: la baja de siempre.
 * - Fecha futura: se programa.
 * - Antes de que empiece su contrato: se cancela el alta ya (`darDeBaja`), que
 *   un contrato que nunca arranca no tiene nada que esperar.
 */
async function bajaOProgramada(id, { fecha, motivo, causa = null, comunicada = null } = {}, { usuarioId } = {}) {
  if ((await modoDeBaja(id, fecha)) !== 'programar') return { dado: await darDeBaja(id, { fecha, motivo, causa, comunicada }, { usuarioId }) };
  return { programada: await programarBaja(id, { fecha, motivo, causa, comunicada }, { usuarioId }) };
}

/**
 * QUÉ HARÍA `bajaOProgramada` con esa fecha, solo leyendo: 'programar' (fecha
 * futura con el contrato ya empezado) o 'dar' (hoy, pasada o sin fecha; si es
 * antes del alta, darDeBaja cancela ese alta). La misma pregunta que se hace al
 * dar la baja —bajaOProgramada la usa—, para poder decirlo antes (la IA).
 */
async function modoDeBaja(id, fecha) {
  if (!fecha) return 'dar';
  const r = (await db.consulta(
    `SELECT $2::date > (now() AT TIME ZONE 'Europe/Madrid')::date AS futura,
            (SELECT alta > $2::date FROM conductor_periodo_empleo
              WHERE conductor_id = $1 AND baja IS NULL) AS antes_del_alta`, [id, fecha])).rows[0];
  return !r.futura || r.antes_del_alta ? 'dar' : 'programar';
}

/** La baja programada que tiene pendiente (de su contrato abierto), o null. → { fecha, motivo } */
async function bajaProgramadaDe(id) {
  return (await expedienteBajas(Number(id))).filter(x => x.estado === 'pendiente')
    .map(x => ({ fecha: x.fecha, motivo: x.motivo_baja || '' }))[0] || null;
}

/**
 * LOS TRAMOS DE SITUACIÓN DE UNA PERSONA, para elegir cuál se corrige o se
 * quita (14/12/2026, la IA). SIN el motivo ni el tipo de permiso a propósito:
 * el motivo de una baja médica es texto libre que puede llevar un diagnóstico,
 * y el tipo de permiso dice si murió un familiar. Lo justo para saber qué tramo
 * es: qué situación, sus fechas, si tiene ticket y sus dos días de libranza.
 * Los más nuevos primero; `desde` (AAAA-MM-DD) deja fuera lo que acabó antes.
 */
async function situacionesDe(id, { desde = null, limite = 60 } = {}) {
  const r = await db.consulta(
    `SELECT h.id::text AS id, h.estado, COALESCE(c.etiqueta, h.estado) AS etiqueta,
            COALESCE(c.es_ausencia, false) AS es_ausencia,
            to_char(h.desde, 'YYYY-MM-DD') AS desde, to_char(h.hasta, 'YYYY-MM-DD') AS hasta,
            to_char(h.hasta_previsto, 'YYYY-MM-DD') AS hasta_previsto,
            h.libra_dias, t.codigo AS ticket
       FROM conductor_estado_hist h
       LEFT JOIN cat_estado_conductor c ON c.codigo = h.estado
       LEFT JOIN ticket t ON t.id = h.ticket_id
      WHERE h.conductor_id = $1 AND ($2::date IS NULL OR COALESCE(h.hasta, 'infinity'::date) >= $2::date)
      ORDER BY h.desde DESC
      LIMIT $3`, [Number(id), desde, Math.min(Math.max(Number(limite) || 60, 1), 200)]);
  return r.rows.map(x => ({ ...x, libra_dias: x.libra_dias ? x.libra_dias.map(Number) : null }));
}

/**
 * ¿Están la causa de la baja y el día en que se comunicó (db/297)? En cuanto
 * están, se recuerda; mientras no, se vuelve a mirar (la migración se aplica sin reiniciar).
 */
let hayCausaBajaYa = false;
async function hayCausaBaja() {
  if (!hayCausaBajaYa) {
    hayCausaBajaYa = (await db.consulta(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                       WHERE table_name = 'conductor_periodo_empleo' AND column_name = 'causa_baja') AS hay`)).rows[0].hay;
  }
  return hayCausaBajaYa;
}

/**
 * Programa la baja del contrato abierto para `fecha` (último día de contrato).
 * El MOTIVO es obligatorio (13/10/2026): si luego se cancela, es la mitad del
 * expediente (db/193).
 */
async function programarBaja(id, { fecha, motivo, causa = null, comunicada = null } = {}, { usuarioId } = {}) {
  motivo = String(motivo || '').trim();
  if (!motivo) throw new Error('Para programar la baja hace falta el motivo: si luego se cancela, queda en su expediente.');
  if (motivo.length > 255) throw new Error(`El motivo admite como mucho 255 caracteres y tiene ${motivo.length}: abrévialo.`);
  return db.transaccion(async cli => {
    const abierto = (await cli.query(
      `SELECT id FROM conductor_periodo_empleo WHERE conductor_id = $1 AND baja IS NULL FOR UPDATE`, [id])).rows[0];
    if (!abierto) throw new Error('Esta persona no está de alta');
    try {
      await cli.query(
        `INSERT INTO conductor_baja_programada (periodo_id, conductor_id, fecha, motivo, usuario_id)
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (periodo_id) DO UPDATE
           SET fecha = EXCLUDED.fecha, motivo = EXCLUDED.motivo,
               usuario_id = EXCLUDED.usuario_id, creado_at = now()`,
        [abierto.id, id, fecha, motivo || null, usuarioId || null]);
      if ((causa || comunicada) && await hayCausaBaja()) {
        await cli.query(`UPDATE conductor_baja_programada SET causa = $2, comunicada = $3::date WHERE periodo_id = $1`,
          [abierto.id, causa || null, comunicada || null]);
      }
    } catch (e) {
      if (SIN_TABLA_PROGRAMADA(e)) throw new Error('Para dar de baja con fecha futura hay que aplicar antes la migración db/191.');
      throw e;
    }
    // SUS PLAZAS, hasta ese día: desde el siguiente quedan libres en el planificador.
    await recortar(cli, 'asignacion', id, fecha);
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'baja programada', antes: null, ahora: `${fecha}${motivo ? ' · ' + motivo : ''}` }],
    });
    return fecha;
  });
}

/**
 * CANCELA una baja programada (13/10/2026, db/193): no se le da de baja y
 * sigue de alta sin fecha de salida. No se borra sin más: queda en su
 * EXPEDIENTE (`conductor_baja_cancelada`) con POR QUÉ SE IBA A DAR DE BAJA y
 * POR QUÉ SE CANCELÓ, los dos obligatorios. Camilo: «que se guarde como
 * expediente con su respectiva observación […], obligatoriamente las dos».
 *
 * El motivo de la baja es el que se puso al programarla; si no se puso (las de
 * antes de que fuera obligatorio), hay que darlo ahora (`motivoBaja`).
 *
 * Sus plazas a partir de ese día ya se liberaron al programarla y no vuelven
 * solas: puede que ya estén dadas a otro. Devuelve la fecha que tenía, o null
 * si no tenía ninguna.
 */
async function cancelarBajaProgramada(id, { motivo, motivoBaja } = {}, { usuarioId } = {}) {
  const porQue = String(motivo || '').trim();
  if (!porQue) throw new Error('Di por qué se cancela la baja: queda en su expediente.');
  return db.transaccion(async cli => {
    const p = (await cli.query(
      `SELECT p.periodo_id, to_char(p.fecha, 'YYYY-MM-DD') AS fecha, p.motivo, p.usuario_id, p.creado_at
         FROM conductor_baja_programada p
         JOIN conductor_periodo_empleo e ON e.id = p.periodo_id AND e.baja IS NULL
        WHERE p.conductor_id = $1
          FOR UPDATE OF p`, [id])).rows[0];
    if (!p) return null;
    const porQueBaja = String(p.motivo || '').trim() || String(motivoBaja || '').trim();
    if (!porQueBaja) throw new Error('Di también por qué se iba a dar de baja: no se apuntó al programarla y el expediente lleva los dos motivos.');
    try {
      await cli.query(
        `INSERT INTO conductor_baja_cancelada
           (conductor_id, periodo_id, fecha, motivo_baja, programada_por, programada_at, motivo_cancelacion, cancelada_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, p.periodo_id, p.fecha, porQueBaja, p.usuario_id, p.creado_at, porQue, usuarioId || null]);
    } catch (e) {
      if (SIN_TABLA_PROGRAMADA(e)) throw new Error('Para cancelar una baja hay que aplicar antes la migración db/193 (su expediente).');
      throw e;
    }
    await cli.query('DELETE FROM conductor_baja_programada WHERE periodo_id = $1', [p.periodo_id]);
    await audit.registrar({
      tabla: 'conductor', id, usuarioId, cli,
      cambios: [{ campo: 'baja programada', antes: `${p.fecha} · ${porQueBaja}`, ahora: `cancelada: ${porQue}` }],
    });
    return p.fecha;
  });
}

/**
 * El EXPEDIENTE de bajas programadas de una persona, para su ficha: la que
 * tiene pendiente y las que se cancelaron, con sus motivos y quién y cuándo.
 * Sin db/191 o db/193, lo que haya.
 */
async function expedienteBajas(id) {
  const tolera = p => p.then(r => r.rows).catch(e => { if (SIN_TABLA_PROGRAMADA(e)) return []; throw e; });
  const quien = col => `(SELECT btrim(concat_ws(' ', u.nombre, u.apellidos)) FROM usuario u WHERE u.id = ${col})`;
  const [pendiente, canceladas] = await Promise.all([
    tolera(db.consulta(
      `SELECT 'pendiente' AS estado, to_char(p.fecha, 'YYYY-MM-DD') AS fecha, p.motivo AS motivo_baja,
              ${quien('p.usuario_id')} AS programada_por, p.creado_at AS programada_at,
              NULL::text AS motivo_cancelacion, NULL::text AS cancelada_por, NULL::timestamptz AS cancelada_at
         FROM conductor_baja_programada p
         JOIN conductor_periodo_empleo e ON e.id = p.periodo_id AND e.baja IS NULL
        WHERE p.conductor_id = $1`, [id])),
    tolera(db.consulta(
      `SELECT 'cancelada' AS estado, to_char(c.fecha, 'YYYY-MM-DD') AS fecha, c.motivo_baja,
              ${quien('c.programada_por')} AS programada_por, c.programada_at,
              c.motivo_cancelacion, ${quien('c.cancelada_por')} AS cancelada_por, c.cancelada_at
         FROM conductor_baja_cancelada c
        WHERE c.conductor_id = $1
        ORDER BY c.cancelada_at DESC`, [id])),
  ]);
  return [...pendiente, ...canceladas];
}

/**
 * Las bajas programadas cuyo día YA HA TERMINADO. La jornada va de 05:00 a
 * 05:00: quien hace la noche del 15 sigue en su coche hasta la madrugada del
 * 16, así que su baja del 15 no se da hasta las 05:00 del 16.
 */
async function bajasVencidas() {
  try {
    const r = await db.consulta(
      `SELECT p.conductor_id, to_char(p.fecha, 'YYYY-MM-DD') AS fecha, p.motivo, p.usuario_id,
              to_jsonb(p) ->> 'causa' AS causa, to_jsonb(p) ->> 'comunicada' AS comunicada
         FROM conductor_baja_programada p
         JOIN conductor_periodo_empleo e ON e.id = p.periodo_id AND e.baja IS NULL
        WHERE p.fecha < ((now() AT TIME ZONE 'Europe/Madrid') - INTERVAL '5 hours')::date
        ORDER BY p.fecha, p.conductor_id`);
    return r.rows.map(x => ({ conductorId: Number(x.conductor_id), fecha: x.fecha, motivo: x.motivo || null, usuarioId: x.usuario_id,
      causa: x.causa || null, comunicada: x.comunicada || null }));
  } catch (e) {
    if (SIN_TABLA_PROGRAMADA(e)) return [];
    throw e;
  }
}

/**
 * La misma persona en dos coches el mismo día. Sale de la vista, que es la
 * ÚNICA definición de esta regla en todo el sistema.
 */
async function doblePlaza({ momento } = {}) {
  const r = await db.consulta(`
    SELECT d.*, ${NOMBRE} AS nombre_completo
      FROM v_conductor_doble_plaza d
      JOIN conductor c ON c.id = d.conductor_id
     WHERE COALESCE($1::date, CURRENT_DATE) BETWEEN d.solapa_desde AND d.solapa_hasta
     ORDER BY 8, d.dia_semana`, [momento || null]);
  return r.rows;
}

/**
 * La plantilla tal como la espera la gestoria.
 *
 * SOLO PLANTILLA PROPIA. La ETT NUNCA sale: esas personas las contrata la
 * agencia y sus altas y bajas las lleva ella, asi que mandarselas a nuestra
 * gestoria seria pedirle que tramite a gente que no es nuestra. No es un filtro
 * que se pueda quitar desde la pantalla, es una condicion del listado.
 *
 * `estado` decide a quien se manda:
 *   'alta'   solo los que siguen (periodo sin fecha de baja)
 *   'baja'   solo los que ya se fueron
 *   'todos'  los dos
 *
 * Una persona con DOS periodos —se fue y volvio— sale DOS VECES, una por
 * periodo, que es como lo ve la gestoria: son dos contratos distintos.
 */
async function paraGestoria({ estado = 'alta' } = {}) {
  const sinP = await pruebas.fuera('c');
  const donde = estado === 'alta' ? 'AND pe.baja IS NULL'
    : estado === 'baja' ? 'AND pe.baja IS NOT NULL' : '';
  const r = await db.consulta(`
    SELECT c.legajo, c.nombre_ss, c.nombre, c.apellidos, c.dni_tipo, c.dni_nie,
           c.centro_codigo, ct.nombre AS centro_nombre,
           to_char(c.fecha_nacimiento, 'DD/MM/YYYY') AS nacimiento,
           c.naf_provincia, c.naf_numero, c.naf_control,
           c.sexo, c.estado_civil,
           c.pais_nacimiento_codigo, c.pais_nacimiento,
           c.via_tipo, c.via_nombre, c.via_numero, c.escalera, c.piso, c.puerta,
           c.localidad, c.codigo_postal, c.provincia, c.pais_codigo, c.pais,
           tel.e164 AS telefono, c.email,
           -- COMO TEXTO, no como DATE. El driver devuelve un DATE como
           -- medianoche LOCAL, y esa medianoche en UTC cae el dia ANTERIOR: al
           -- escribirla en el Excel salia el 20 en vez del 21. Se saca ya
           -- formateada y el generador la reconstruye en UTC.
           to_char(pe.alta, 'YYYY-MM-DD') AS alta,
           to_char(pe.baja, 'DD/MM/YYYY') AS baja,
           to_char(pe.fecha_antiguedad, 'DD/MM/YYYY') AS antiguedad,
           pe.jornada_horas, pe.jornada_dias
      FROM conductor c
      JOIN conductor_periodo_empleo pe ON pe.conductor_id = c.id AND pe.tipo = 'propia'
      LEFT JOIN cat_centro_trabajo ct ON ct.codigo = c.centro_codigo
      LEFT JOIN LATERAL (
        SELECT e164 FROM conductor_telefono t
         WHERE t.conductor_id = c.id AND t.principal AND t.vigente_hasta IS NULL
         ORDER BY t.id LIMIT 1) tel ON TRUE
     WHERE NOT c.es_centinela${sinP} ${donde}
     -- Por legajo, que es la numeracion de la propia gestoria. Quien no lo
     -- tenga (alta reciente) va al final y no mezclado por un hueco.
     ORDER BY (c.legajo IS NULL), c.legajo, c.apellidos, c.nombre`);
  return r.rows;
}

/**
 * ¿QUIÉN ES ESTA PERSONA? Por su nombre de BOLT, su DNI o su teléfono.
 *
 * Lo pregunta la ticketera: un conductor manda un formulario y hay que saber a
 * quién aplicarle las vacaciones. El formulario a veces trae el ID_BOLT, a veces
 * solo el DNI, y a veces solo el número desde el que escribe.
 *
 * EL ORDEN NO ES CAPRICHOSO. Primero el DNI, que es lo único que identifica a
 * una persona por ley y no se repite. Después el teléfono, por los 9 últimos
 * dígitos, que es como se guardan. El nombre de BOLT va el ÚLTIMO y solo si es
 * exacto: hay homónimos en el padrón —tres en el real— y casar a alguien por
 * nombre le imputa las vacaciones a otro.
 *
 * Devuelve null si no lo tiene claro, que es mejor que acertar de casualidad.
 */
async function buscarPersona({ nombreBolt, dni, telefono } = {}) {
  const limpio = v => String(v == null ? '' : v).trim();
  const tel9 = limpio(telefono).replace(/\D/g, '').slice(-9);
  const dniL = limpio(dni).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const nb = limpio(nombreBolt);

  const r = await db.consulta(
    `SELECT c.id, c.empleo_vigente,
            COALESCE(NULLIF(btrim(c.nombre_bolt), ''),
                     NULLIF(btrim(COALESCE(c.apellidos || ', ', '') || c.nombre), ''),
                     'Conductor ' || c.id) AS nombre,
            -- Por qué se le encontró: sirve para poder decirlo cuando falla.
            CASE WHEN $1 <> '' AND upper(regexp_replace(COALESCE(c.dni_nie, ''), '[^A-Za-z0-9]', '', 'g')) = $1 THEN 1
                 WHEN $2 <> '' AND EXISTS (SELECT 1 FROM conductor_telefono t
                                            WHERE t.conductor_id = c.id AND t.vigente_hasta IS NULL
                                              AND t.sufijo9 = $2) THEN 2
                 ELSE 3 END AS por
       FROM conductor c
      WHERE NOT c.es_centinela${await sedeFicha.deMadrid('c')}
        AND ( ($1 <> '' AND upper(regexp_replace(COALESCE(c.dni_nie, ''), '[^A-Za-z0-9]', '', 'g')) = $1)
           OR ($2 <> '' AND EXISTS (SELECT 1 FROM conductor_telefono t
                                     WHERE t.conductor_id = c.id AND t.vigente_hasta IS NULL
                                       AND t.sufijo9 = $2))
           OR ($3 <> '' AND btrim(COALESCE(c.nombre_bolt, '')) = $3) )
      ORDER BY por, c.empleo_vigente DESC, c.id`,
    [dniL, tel9.length === 9 ? tel9 : '', nb]);

  if (!r.rows.length) return null;
  // Dos personas distintas con la misma pista: no se elige, se dice que no.
  if (r.rows.length > 1 && r.rows[0].por === r.rows[1].por) return null;
  const x = r.rows[0];
  return { id: Number(x.id), nombre: x.nombre, empleoVigente: !!x.empleo_vigente,
           por: { 1: 'dni', 2: 'telefono', 3: 'nombre_bolt' }[x.por] };
}

// ── BUSCAR A ALGUIEN CON LO QUE SE TENGA A MANO (14/12/2026, asistentes de IA) ─
// La caja de Plantilla filtra EN EL NAVEGADOR sobre la lista entera, y
// `buscarPersona` solo casa exacto y da una persona o nada. Un asistente de IA
// necesita lo de en medio: «Pérez», «el del 600…», «la ficha 57», y unos pocos
// CANDIDATOS para que la persona elija, porque el nombre no identifica (hay
// homónimos). Recorrer `listar()` en cada búsqueda es caro (libranzas, papeles
// y calificación de cada fila: coste 199.083 en EXPLAIN contra unos 10.000-20.000
// de esto), así que aquí va una consulta propia que primero encuentra y luego
// trae lo justo de los pocos que encontró.

/** Un texto como se compara al buscar: sin tildes, en minúsculas, solo letras y cifras separadas por un espacio. */
const textoDeBusqueda = s => String(s == null ? '' : s).normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/**
 * Las pistas de una búsqueda, en limpio. Llegan { nombre, dni, telefono, ficha,
 * legajo, matricula } (cualquiera, todas opcionales) y salen como se comparan;
 * lo que no tiene forma de lo que dice ser se descarta en vez de buscar a
 * ciegas. null si no queda ninguna. Lo usa también la búsqueda de Barcelona:
 * la misma regla, no una copia.
 */
function pistasEnLimpio(pistas = {}) {
  const p = pistas || {};
  const sinCeros = s => s.replace(/^0+(?=.)/, '');
  const palabras = textoDeBusqueda(p.nombre).split(' ').filter(Boolean).slice(0, 8);
  const doc = String(p.dni == null ? '' : p.dni).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const tel = String(p.telefono == null ? '' : p.telefono).replace(/\D/g, '');
  const ficha = Number(p.ficha);
  let legajo = '';
  try { legajo = p.legajo == null || p.legajo === '' ? '' : (legajoEnLimpio.normalizar(p.legajo) || ''); } catch (_) { legajo = ''; }
  const mat = String(p.matricula == null ? '' : p.matricula).toUpperCase().replace(/[^A-Z0-9]/g, '');
  const limpias = {
    palabras,
    // El DNI con su letra se compara entero; solo con cifras (un DNI sin letra), por las cifras.
    dni: doc.length >= 5 && /[A-Z]/.test(doc) && /\d/.test(doc) ? sinCeros(doc) : '',
    dniCifras: /^\d{5,9}$/.test(doc) ? sinCeros(doc) : '',
    telefono: tel.length >= 9 ? tel.slice(-9) : '',
    ficha: Number.isSafeInteger(ficha) && ficha > 0 ? ficha : null,
    legajo,
    matricula: mat.length >= 4 && mat.length <= 12 ? mat : '',
  };
  const hay = limpias.palabras.length || limpias.dni || limpias.dniCifras || limpias.telefono
    || limpias.ficha || limpias.legajo || limpias.matricula;
  return hay ? limpias : null;
}

// Por qué casó cada uno, de lo más seguro a lo menos. El orden es el de la lista.
const COINCIDE_POR = { 1: 'ficha', 2: 'dni', 3: 'telefono', 4: 'legajo', 5: 'matricula', 6: 'nombre', 7: 'nombre_parcial', 8: 'telefono_anterior' };

/**
 * Los candidatos de Madrid para unas pistas (ver pistasEnLimpio): vale con que
 * case una. El nombre casa si TODAS sus palabras están en alguno de sus nombres
 * (el de BOLT, el suyo, apellidos, el de la Seguridad Social); primero los que
 * las tienen al principio de una palabra («ana» → Ana antes que Mariana). El
 * teléfono, por los 9 últimos dígitos: primero el vigente, y al final quien lo
 * tuvo antes. La matrícula, la del coche que lleva HOY.
 *
 * Fuera: la centinela, la ficha de pruebas y las de Barcelona (tienen su
 * búsqueda en su plantilla). Por omisión salen también las bajas, detrás de los
 * de alta: «¿este trabajó aquí?» es una pregunta de todos los días.
 *
 * Devuelve como mucho `limite` + 1 filas (la de más dice que hay más), solo
 * con lo que hace falta para elegir: ni DNI, ni teléfono, ni correo, ni nada
 * del domicilio. Las fechas, ya en AAAA-MM-DD.
 */
async function buscar(pistas = {}, { incluirBajas = true, limite = 10 } = {}) {
  const p = pistasEnLimpio(pistas);
  if (!p) return [];
  const tope = Math.min(Math.max(Number(limite) || 10, 1), 50);
  const r = await db.consulta(`
    WITH ref AS (SELECT CURRENT_DATE AS dia),
    hallados AS (
      SELECT c.id, m.por, ${NOMBRE_BOLT} AS nombre
        FROM conductor c
        CROSS JOIN ref
        LEFT JOIN LATERAL (
          SELECT externo_nombre FROM conductor_externo
           WHERE conductor_id = c.id AND sistema = 'bolt' AND visto_hasta IS NULL
           ORDER BY (estado_externo = 'active') DESC, visto_desde DESC LIMIT 1) bolt ON TRUE
        -- Todos sus nombres en un texto, como textoDeBusqueda: ' ana perez lopez '.
        CROSS JOIN LATERAL (
          SELECT CASE WHEN cardinality($1::text[]) > 0
                      THEN ' ' || regexp_replace(unaccent(lower(concat_ws(' ', c.nombre_bolt, c.nombre, c.apellidos,
                                 c.nombre_ss, bolt.externo_nombre))), '[^a-z0-9]+', ' ', 'g') || ' ' END AS texto) n
        CROSS JOIN LATERAL (
          SELECT CASE
            WHEN $5::bigint IS NOT NULL AND c.id = $5::bigint THEN 1
            WHEN $2 <> '' AND ltrim(upper(regexp_replace(COALESCE(c.dni_nie, ''), '[^A-Za-z0-9]', '', 'g')), '0') = $2 THEN 2
            WHEN $3 <> '' AND ltrim(regexp_replace(COALESCE(c.dni_nie, ''), '[^0-9]', '', 'g'), '0') = $3 THEN 2
            WHEN $4 <> '' AND EXISTS (SELECT 1 FROM conductor_telefono t
                                       WHERE t.conductor_id = c.id AND t.sufijo9 = $4 AND t.vigente_hasta IS NULL) THEN 3
            WHEN $6 <> '' AND c.legajo = $6 THEN 4
            WHEN $7 <> '' AND EXISTS (
                   SELECT 1 FROM asignacion a
                     JOIN plaza p    ON p.id = a.plaza_id
                     JOIN vehiculo v ON v.id = p.vehiculo_id
                    WHERE a.conductor_id = c.id AND v.matricula_norm = $7
                      AND a.desde <= ref.dia AND (a.hasta IS NULL OR a.hasta >= ref.dia)) THEN 5
            WHEN n.texto IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM unnest($1::text[]) w WHERE position(' ' || w IN n.texto) = 0) THEN 6
            WHEN n.texto IS NOT NULL
             AND NOT EXISTS (SELECT 1 FROM unnest($1::text[]) w WHERE position(w IN n.texto) = 0) THEN 7
            WHEN $4 <> '' AND EXISTS (SELECT 1 FROM conductor_telefono t
                                       WHERE t.conductor_id = c.id AND t.sufijo9 = $4) THEN 8
          END AS por) m
       WHERE NOT c.es_centinela${await pruebas.fuera('c')}${await sedeFicha.deMadrid('c')}
         AND ($8::boolean OR c.empleo_vigente)
         AND m.por IS NOT NULL
       ORDER BY m.por, c.empleo_vigente DESC, 3
       LIMIT $9)
    SELECT c.id, h.por, h.nombre, ${NOMBRE} AS nombre_legal, c.empleo_vigente,
           EXISTS (SELECT 1 FROM conductor_periodo_empleo x WHERE x.conductor_id = c.id) AS tuvo_contrato,
           e.tipo, e.ett_nombre, to_char(e.alta, 'YYYY-MM-DD') AS alta, to_char(e.baja, 'YYYY-MM-DD') AS baja,
           COALESCE(e.alta > ref.dia, FALSE) AS aun_no_empieza,
           ultimo.tipo AS ultimo_tipo, ultimo.ett_nombre AS ultimo_ett_nombre,
           to_char(ultimo.alta, 'YYYY-MM-DD') AS ultimo_alta, to_char(ultimo.baja, 'YYYY-MM-DD') AS fecha_baja,
           -- La situación y su etiqueta, con la regla de listar(): el contrato manda sobre el estado.
           CASE WHEN NOT c.empleo_vigente THEN 'baja_empresa' ELSE COALESCE(s.estado, 'activo') END AS situacion,
           CASE WHEN NOT c.empleo_vigente THEN 'Baja en la empresa'
                WHEN e.alta > ref.dia     THEN 'Entra el ' || to_char(e.alta, 'DD/MM')
                ELSE COALESCE(ce.etiqueta, 'Activo') END AS situacion_etiqueta,
           coche.matricula, coche.rol, coche.turno
      FROM hallados h
      JOIN conductor c ON c.id = h.id
      CROSS JOIN ref
      LEFT JOIN LATERAL (
        SELECT tipo, ett_nombre, alta, baja FROM conductor_periodo_empleo
         WHERE conductor_id = c.id AND (baja IS NULL OR baja >= ref.dia)
         ORDER BY (baja IS NULL) DESC, alta DESC NULLS LAST LIMIT 1) e ON TRUE
      LEFT JOIN LATERAL (
        SELECT tipo, ett_nombre, alta, baja FROM conductor_periodo_empleo
         WHERE conductor_id = c.id AND baja IS NOT NULL
         ORDER BY baja DESC LIMIT 1) ultimo ON NOT c.empleo_vigente
      LEFT JOIN LATERAL (
        SELECT estado FROM conductor_estado_hist
         WHERE conductor_id = c.id AND desde <= ref.dia AND (hasta IS NULL OR hasta >= ref.dia)
         ORDER BY desde DESC, id DESC LIMIT 1) s ON TRUE
      LEFT JOIN cat_estado_conductor ce ON ce.codigo = s.estado
      LEFT JOIN LATERAL (
        SELECT string_agg(DISTINCT v.matricula, ' + ' ORDER BY v.matricula) AS matricula,
               string_agg(DISTINCT sl.rol, ', ' ORDER BY sl.rol)           AS rol,
               string_agg(DISTINCT tt.etiqueta, ' + ' ORDER BY tt.etiqueta) AS turno
          FROM asignacion a
          JOIN plaza p     ON p.id = a.plaza_id
          JOIN cat_slot sl ON sl.slot = p.slot
          JOIN vehiculo v  ON v.id = p.vehiculo_id
          LEFT JOIN turno tt ON tt.id = sl.turno_id
         WHERE a.conductor_id = c.id
           AND a.desde <= ref.dia AND (a.hasta IS NULL OR a.hasta >= ref.dia)) coche ON TRUE
     ORDER BY h.por, c.empleo_vigente DESC, h.nombre`,
  [p.palabras, p.dni, p.dniCifras, p.telefono, p.ficha, p.legajo, p.matricula, incluirBajas !== false, tope + 1]);

  // La baja programada (db/191) se dice como en la lista: sigue de alta y se va ese día.
  const programadas = r.rows.some(x => x.empleo_vigente) ? await bajasProgramadas() : new Map();
  return r.rows.map(x => ({
    id: Number(x.id), nombre: x.nombre, nombre_legal: x.nombre_legal, empleo_vigente: x.empleo_vigente,
    tuvo_contrato: x.tuvo_contrato, tipo: x.tipo, ett_nombre: x.ett_nombre, alta: x.alta, baja: x.baja,
    aun_no_empieza: x.aun_no_empieza, ultimo_tipo: x.ultimo_tipo, ultimo_ett_nombre: x.ultimo_ett_nombre,
    ultimo_alta: x.ultimo_alta, fecha_baja: x.fecha_baja, situacion: x.situacion, situacion_etiqueta: x.situacion_etiqueta,
    baja_prevista: x.empleo_vigente ? ((programadas.get(Number(x.id)) || {}).fecha || null) : null,
    matricula: x.matricula, rol: x.rol, turno: x.turno,
    coincide_por: COINCIDE_POR[x.por],
  }));
}

/**
 * LA FICHA PARA LEERLA (14/12/2026, asistentes de IA): la fila de Plantilla
 * (la MISMA `listar({ id })` de la pantalla: situación, contrato, coche,
 * libranzas, lo que le falta) y sus contratos, sin lo que `ficha` añade para
 * la pantalla y sus botones —c.* entero con el domicilio, los historiales de
 * situaciones con los tickets de las bajas, las cuentas, los alias—.
 *
 * Primero mira de qué sede es: una ficha de Barcelona tiene su contrato en
 * sede_contrato y por aquí saldría «Baja en la empresa». De esas solo devuelve
 * { sede }, para que se lea en su plantilla. La centinela y la de pruebas no
 * son personas: null, como una ficha que no existe.
 */
async function fichaDeConsulta(id) {
  const [c] = (await db.consulta(
    `SELECT ${await sedeFicha.columna('c')}, ${await pruebas.columna('c')}, c.es_centinela
       FROM conductor c WHERE c.id = $1`, [Number(id)])).rows;
  if (!c || c.es_centinela || c.es_prueba) return null;
  if (c.sede !== 'madrid') return { sede: c.sede };
  const [[fila], empleos] = await Promise.all([listar({ id: Number(id) }), vig.historial('empleo', Number(id))]);
  return fila ? { sede: 'madrid', fila, empleos } : null;
}

// El PIN de Ballenoil (guardarlo, la lista de a quién ponérselo y leerlo desde
// el bot) se quitó el 24/09/2026: ya no se trabaja con Ballenoil. Las columnas
// `pin_ballenoil` y `obs_ballenoil` se quedan en la base por lo ya escrito.
// ── El IBAN ─────────────────────────────────────────────────────────────────
// Va CIFRADO y nunca sale en claro hacia la pantalla. Lo escriben Selección y
// Plantilla —la ficha de alta lo exige—, y por eso la regla está aquí, una vez.

/**
 * Cómo se enseña uno ya guardado: solo el final. Sin guardar, null.
 *
 * Si está guardado pero no se puede leer —sin la clave en ese servidor, o
 * cifrado con otra—, se dice que HAY uno: contestar null haría creer que no
 * tiene cuenta, y alguien la volvería a pedir o la pisaría.
 */
function ibanEnmascarado(cifrado) {
  if (!cifrado) return null;
  let iban = null;
  try { iban = require('../../services/cripto').descifrar(cifrado); } catch (_) { iban = null; }
  return iban ? '•••• ' + String(iban).slice(-4) : 'guardada (no se puede leer aquí)';
}

/**
 * Guarda el IBAN de alguien. Vacío lo BORRA. Sin clave de cifrado en el
 * servidor no se guarda: se avisa, en vez de escribirlo en claro «de momento».
 * En la auditoría queda que cambió y sus cuatro últimas cifras, nunca entero.
 */
async function guardarIban(id, valor, { usuarioId } = {}) {
  const cripto = require('../../services/cripto');
  const iban = String(valor == null ? '' : valor).replace(/\s+/g, '').toUpperCase();
  if (iban && !cripto.configurada()) {
    throw new Error('No se puede guardar el IBAN: falta la clave de cifrado en el servidor');
  }
  const antes = (await db.consulta('SELECT iban_cifrado FROM conductor WHERE id = $1', [Number(id)])).rows[0];
  if (!antes) throw new Error('No existe ese conductor');
  await db.consulta('UPDATE conductor SET iban_cifrado = $2 WHERE id = $1',
    [Number(id), iban ? cripto.cifrar(iban) : null]);
  await audit.registrar({
    tabla: 'conductor', id: Number(id), usuarioId,
    cambios: [{ campo: 'iban', antes: antes.iban_cifrado ? 'guardado' : null,
                ahora: iban ? '•••• ' + iban.slice(-4) : 'borrado' }],
  }).catch(() => {});
}

// ── LOS LEGAJOS (db/284, 25/11/2026): el código de la gestoría ─────────────
// La lógica vive en legajos.service.js; aquí, solo los datos.

/** Todas las personas con DNI, con su legajo y su empleo de hoy: con ellas se cruza un fichero. */
async function personasParaLegajos() {
  const r = await db.consulta(
    `SELECT c.id, btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS nombre, c.dni_nie, c.legajo,
            c.empleo_vigente, e.tipo AS empleo_tipo
       FROM conductor c
       LEFT JOIN conductor_periodo_empleo e ON e.conductor_id = c.id AND e.baja IS NULL
      WHERE NOT c.es_centinela AND c.dni_nie IS NOT NULL AND btrim(c.dni_nie) <> ''${await pruebas.fuera('c')}${await sedeFicha.deMadrid('c')}`);
  return r.rows;
}

/**
 * Pone los legajos, solo a quien no tiene (si alguien se lo puso entretanto,
 * no se pisa). Dentro de la transacción firmada `cli`. Devuelve cuántos.
 */
async function ponerLegajos(cli, lista) {
  let n = 0;
  for (const { id, legajo } of lista) {
    const r = await cli.query(
      `UPDATE conductor SET legajo = $2, actualizado_at = now() WHERE id = $1 AND legajo IS NULL`, [Number(id), legajo]);
    n += r.rowCount;
  }
  return n;
}

/** La plantilla propia en alta sin legajo: lo que hay que pedir a la gestoría. */
async function propiaSinLegajo() {
  const r = await db.consulta(
    `SELECT c.id::text AS id, btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS nombre,
            to_char(e.alta, 'YYYY-MM-DD') AS alta, c.dni_nie IS NOT NULL AS tiene_dni
       FROM conductor c
       JOIN conductor_periodo_empleo e ON e.conductor_id = c.id AND e.baja IS NULL AND e.tipo = 'propia'
      WHERE c.empleo_vigente AND c.legajo IS NULL AND NOT c.es_centinela${await pruebas.fuera('c')}
      ORDER BY e.alta DESC, 2`);
  return r.rows;
}

/** El legajo de una ficha: el valor, null si no tiene, undefined si la ficha no existe. */
async function legajoDe(id) {
  const r = await db.consulta('SELECT legajo FROM conductor WHERE id = $1', [Number(id)]);
  return r.rows.length ? r.rows[0].legajo : undefined;
}

/** De quién es un legajo (para decir con quién choca). */
async function duenoDeLegajo(legajo, menosId = null, cli = null) {
  const q = `SELECT c.id::text AS id, btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS nombre
               FROM conductor c WHERE c.legajo = $1 AND ($2::bigint IS NULL OR c.id <> $2) LIMIT 1`;
  const r = cli ? await cli.query(q, [legajo, menosId]) : await db.consulta(q, [legajo, menosId]);
  return r.rows[0] || null;
}

module.exports = {
  personasParaLegajos, ponerLegajos, propiaSinLegajo, duenoDeLegajo, legajoDe,
  paraGestoria, buscarPersona,
  // La búsqueda y la ficha de leer de los asistentes de IA (14/12/2026).
  buscar, pistasEnLimpio, textoDeBusqueda, fichaDeConsulta,
  ibanEnmascarado, guardarIban,
  JORNADAS, TOPE_JORNADA, OPCIONES_JORNADA: jornada.OPCIONES_JORNADA,
  cambiarJornada, contratoAbierto, corregirTipoContrato, cambiarAlta,
  estadoParaAnular, porQueNoSeAnula, anularAlta, DIAS_PARA_ANULAR,
  campos,
  crearPersona,
  listar, ficha, resumen, catalogos, boltLibres, faltantesDe,
  CAMPOS, camposDe, GENERADAS,
  crear, actualizar, cambiarSituacion, anadirAusencia, editarAusencia, borrarAusencia, situacionDe, ausenciaDe, tiposPermiso, catalogoPermisos, permisosEntre, tramosEntre,
  cambiarTurno, guardarLibranza,
  enlazarBolt, soltarBolt, primerDiaDeCuenta, guardarTelefono,
  darDeAlta, darDeBaja, doblePlaza,
  // Sin DNI o NIE no hay alta (16/12/2026): el texto, para que Barcelona diga lo mismo.
  FALTA_DOCUMENTO, EN_SU_FICHA,
  bajaOProgramada, cancelarBajaProgramada, bajasVencidas,
  // Las comprobaciones de solo lectura de lo que escribe la ficha (14/12/2026):
  // las usan sus propias funciones de escribir y los asistentes de IA para
  // preparar un cambio sin tocar nada.
  comprobarAusencia, comprobarSituacion, loQueReemplaza, comprobarEdicionAusencia, modoDeBaja, bajaProgramadaDe, situacionesDe, historialDeSituaciones,
  comprobarTelefono,
};
