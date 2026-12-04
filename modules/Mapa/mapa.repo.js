// ============================================================
// MAPA — consultas contra PostgreSQL
// ============================================================
// El mapa no llama a Mapon ni a BOLT: lee de la base, como todas las pantallas.
// Quien habla con fuera es la vuelta de `services/flotaViva/posiciones`, y esa
// es la única puerta por la que entra la posición.
//
// LAS DOS MITADES DEL MAPA:
//
//   · DÓNDE está el coche  → `fv_posicion`: esta consulta.
//   · QUIÉN lo lleva y en qué está en BOLT → la FOTO DEL AHORA
//     (services/flotaViva/ahora.js), la misma que lee En directo de Control.
//     Hasta el 25/09/2026 esa mitad se calculaba también aquí, con su propia
//     copia de la regla, y el mapa y Control decían cosas distintas del mismo
//     conductor. Se cruzan en el servicio, por matrícula.

const db = require('../../services/db');

/**
 * Los coches de la flota que el GPS sabe situar, con lo que BOLT dice de cada
 * uno.
 *
 * SOLO LOS COCHES DE LA CASA, Y SOLO DE LAS SEDES QUE SE PIDEN.
 *
 * La primera versión pintaba las 108 unidades que devuelve la cuenta de Mapon,
 * y eso incluía catorce que no son coches del ERP —equipos de otra cosa,
 * matrículas que nunca se dieron de alta, hasta un `1159283703`— más los de
 * Barcelona. Con casi treinta puntos que no son tuyos, los que sí lo son dejan
 * de verse. Por eso el JOIN con `vehiculo` es INNER y no LEFT.
 *
 * Lo que se pierde a cambio: un equipo rodando que no casa con ningún coche del
 * maestro deja de salir. Se cuentan aparte (`fuera`) y se dicen en la cinta,
 * para que desaparezcan a la vista y no en silencio.
 *
 * `antiguedad` y `rodandoDesde` los calcula la BASE y no el navegador: el reloj
 * del que mira puede ir mal, y de ellos depende que un coche se pinte apagado o
 * que suene un aviso.
 */
async function coches(sedes, { diasMuerto = 7 } = {}) {
  const filtro = Array.isArray(sedes) && sedes.length ? sedes : null;
  // `rele_corte` y `motor_cortado` los crea el esquema de Flota viva al arrancar.
  // Si el mapa se pide antes de que esté puesto, espera a que lo esté en vez de
  // fallar; si no se puede poner, la consulta dirá por qué.
  await require('../../services/flotaViva/db').preparar().catch(() => {});
  const r = await db.consulta(`
    SELECT p.mapon_unit, v.matricula, v.id AS vehiculo_id,
           -- Si Mapon conoce el equipo del coche aunque no de posicion. Es lo
           -- que separa "no hay NADA en Mapon" de "Mapon no dice donde esta".
           fvv.mapon_unit                                            AS unidad_conocida,
           p.lat, p.lng, p.velocidad, p.rumbo, p.estado_mapon,
           EXTRACT(EPOCH FROM (now() - p.visto_at))::int             AS antiguedad,
           EXTRACT(EPOCH FROM (now() - p.estado_desde))::int         AS lleva_asi,
           v.sede,
           -- En qué estado está el coche para la casa. Sirve para leer un gris:
           -- uno "En taller" lleva días callado y es normal; uno "Operativo"
           -- callado tres meses es un equipo que hay que ir a mirar.
           ev.etiqueta                                               AS estado_vehiculo,
           ev.es_operativo                                           AS coche_operativo,
           -- EL ÚLTIMO QUE LO LLEVÓ EN BOLT, sin las doce horas de arriba: la
           -- lista enseña a la persona, y de un coche parado desde ayer lo que
           -- se quiere saber es quién lo tuvo. El índice idx_bsl_vehiculo_dia
           -- lo deja en ~8 ms para toda la flota.
           ult.nombre                                                AS ultimo_conductor,
           EXTRACT(EPOCH FROM (now() - ult.ocurrido_at))::int        AS ultimo_hace,
           -- DÓNDE DEJÓ AL ÚLTIMO PASAJERO (db/156), y cuánto ha rodado desde
           -- entonces según el odómetro. Con esto el mapa dice si un coche que
           -- espera fuera de la M-30 está volviendo o dando vueltas.
           ud.destino                                                AS destino,
           ud.destino_lat, ud.destino_lng,
           ud.dejado_ts                                              AS dejado_at,
           EXTRACT(EPOCH FROM (now() - ud.dejado_ts))::int           AS dejado_hace,
           kd.metros                                                 AS metros_desde_dejado,
           -- UN VIAJE ACABA DE TERMINAR Y SU PEDIDO AÚN NO HA LLEGADO: el último
           -- has_order del coche empezó después de cualquier pedido suyo que
           -- tengamos. Sin esto, la ficha enseñaba el viaje de ANTES como si
           -- fuera el último (el 1208MJY en Aranjuez con «Tres Cantos»).
           (ho.t IS NOT NULL AND NOT EXISTS (
              SELECT 1 FROM bolt_order b2
               WHERE b2.matricula_norm = v.matricula_norm
                 AND b2.creado_ts BETWEEN ho.t - interval '5 minutes' AND ho.t + interval '2 minutes'
                 AND b2.estado NOT IN ('driver_did_not_respond', 'driver_rejected')))  AS viaje_sin_llegar,
           -- QUIÉN TIENE EL COCHE EN EL BOT (04/11/2026): su turno abierto en
           -- fichaje_turno. El nombre, el de su ficha; si no tiene (un usuario
           -- de oficina en un viaje, una cuenta de BOLT de Barcelona), el que
           -- guardó el bot al abrir. nombre_bolt y conductor_id son para
           -- compararlo con quien sale en BOLT (mapa.service, fichajeDe).
           ft.id                                                     AS ft_id,
           ft.tipo                                                   AS ft_tipo,
           ft.conductor_id                                           AS ft_conductor_id,
           COALESCE(NULLIF(btrim(concat_ws(' ', fc.nombre, fc.apellidos)), ''),
                    NULLIF(btrim(concat_ws(' ', fu.nombre, fu.apellidos)), ''),
                    NULLIF(btrim(ft.nombre), ''))                    AS ft_nombre,
           NULLIF(btrim(ft.nombre), '')                              AS ft_nombre_bot,
           NULLIF(btrim(fc.nombre_bolt), '')                         AS ft_nombre_bolt,
           ft.inicio                                                 AS ft_inicio,
           -- EL CORTE DE MOTOR (04/11/2026): lo que dice Mapon del relé en la
           -- vuelta de posiciones, y la última orden del ciclo de bloqueo. Con
           -- eso se sabe si un coche parado y sin nadie en el bot está bloqueado,
           -- o suelto y por qué (mapa.service, motorDe).
           p.rele_corte, p.motor_cortado,
           om.accion                                                 AS om_accion,
           om.hecho                                                  AS om_hecho,
           om.respuesta                                              AS om_respuesta,
           om.motivo                                                 AS om_motivo,
           (om.usuario_id IS NOT NULL)                               AS om_trafico,
           om.usuario                                                AS om_usuario,
           om.creado_at                                              AS om_at
      -- SE PARTE DE NUESTRA FLOTA, NO DE MAPON (24/09/2026). Antes era al
      -- reves -de fv_posicion hacia vehiculo- y un coche que Mapon no conoce
      -- no salia en el mapa ni avisaba de nada: sencillamente no existia. Lo
      -- pidio Camilo: los coches son los NUESTROS, esten en taller o donde
      -- esten, y si de alguno no hay nada en Mapon, eso es una alerta.
      FROM vehiculo v
      -- UN EQUIPO MUERTO NO SE PINTA (18/11/2026). Un coche puede llevar
      -- dos equipos de Mapon, y salen los dos; pero el que lleva más de
      -- una semana (o lo que diga mapa.equipo_muerto_dias) sin hablar cuando el coche tiene otro que habla después es
      -- un equipo que se quitó o se cambió: su punto es de cuando se calló.
      -- El 5886LBZ salía dos veces: el bueno en Coslada y el viejo (898080),
      -- mudo desde el 29/09, congelado en el norte de Madrid.
      LEFT JOIN fv_posicion p ON p.matricula = v.matricula
       AND NOT (COALESCE(p.visto_at, '-infinity') < now() - make_interval(days => $2::int)
                AND EXISTS (SELECT 1 FROM fv_posicion q
                             WHERE q.matricula = p.matricula AND q.mapon_unit <> p.mapon_unit
                               AND COALESCE(q.visto_at, '-infinity') > COALESCE(p.visto_at, '-infinity')))
      LEFT JOIN cat_estado_vehiculo ev ON ev.codigo = v.estado_operativo
      -- Sin los archivos de una matrícula que BOLT cambió: son historia (flotaViva/matriculas.js).
      LEFT JOIN fv_vehiculo fvv ON fvv.matricula = v.matricula AND fvv.archivo_de IS NULL
      LEFT JOIN LATERAL (
        SELECT uc.nombre, l.ocurrido_at
          FROM bolt_state_log l
          JOIN fv_conductor uc ON uc.uuid = l.driver_uuid
         WHERE l.vehiculo_uuid = fvv.uuid
           AND l.driver_uuid IS NOT NULL
         ORDER BY l.ocurrido_at DESC
         LIMIT 1) ult ON TRUE
      -- Doce horas, como el apunte de arriba: un destino de ayer ya no dice
      -- nada de hacia dónde va ahora.
      LEFT JOIN LATERAL (
        SELECT bo.destino, bo.destino_lat, bo.destino_lng, bo.dejado_ts
          FROM bolt_order bo
         WHERE bo.matricula_norm = v.matricula_norm
           -- SOLO LOS QUE HIZO. BOLT también manda los pedidos que le
           -- ofrecieron y NO cogió (driver_did_not_respond, driver_rejected), y
           -- muchos traen la hora de bajada de quien sí los hizo: el 1208MJY
           -- salía «dejado en Tres Cantos» por uno que ni aceptó.
           AND bo.estado = 'finished'
           AND bo.dejado_ts IS NOT NULL
           AND bo.dejado_ts > now() - interval '12 hours'
         ORDER BY bo.dejado_ts DESC
         LIMIT 1) ud ON TRUE
      -- El último viaje que EMPEZÓ, según los apuntes de BOLT (llegan cada 10 s).
      LEFT JOIN LATERAL (
        SELECT max(l.ocurrido_at) AS t
          FROM bolt_state_log l
         WHERE l.vehiculo_uuid = fvv.uuid AND l.estado = 'has_order'
           AND l.ocurrido_at > now() - interval '12 hours') ho ON TRUE
      LEFT JOIN LATERAL (
        SELECT sum(o.metros)::int AS metros
          FROM fv_odometro o
         WHERE o.unit_id = p.mapon_unit AND o.inicio >= ud.dejado_ts
        HAVING count(*) > 0) kd ON ud.dejado_ts IS NOT NULL
      -- El turno abierto del coche. Por su vehículo y, si el bot no lo enlazó,
      -- por la matrícula normalizada (el bot guarda la que resolvió Mapon). La
      -- base no deja dos abiertos para un coche (uq_ft_coche_abierto); el LIMIT
      -- es por si uno casa por id y otro por matrícula.
      LEFT JOIN LATERAL (
        SELECT t.id, t.tipo, t.conductor_id, t.usuario_id, t.nombre, t.inicio
          FROM fichaje_turno t
         WHERE t.estado = 'abierto'
           AND (t.vehiculo_id = v.id
                OR upper(regexp_replace(t.matricula, '[^A-Za-z0-9]', '', 'g')) = v.matricula_norm)
         ORDER BY t.inicio DESC
         LIMIT 1) ft ON TRUE
      LEFT JOIN conductor fc ON fc.id = ft.conductor_id
      LEFT JOIN usuario fu ON fu.id = ft.usuario_id
      -- La última orden de motor del coche: quién lo bloqueó o lo soltó, y si
      -- salió. La misma que lee Bloqueo de motor (idx_fom_coche).
      LEFT JOIN LATERAL (
        SELECT o.accion, o.hecho, o.respuesta, o.motivo, o.usuario_id, o.creado_at,
               NULLIF(btrim(concat_ws(' ', u.nombre, u.apellidos)), '') AS usuario
          FROM fichaje_orden_motor o
          LEFT JOIN usuario u ON u.id = o.usuario_id
         WHERE o.matricula = v.matricula_norm
         ORDER BY o.creado_at DESC, o.id DESC
         LIMIT 1) om ON TRUE
     WHERE v.baja_at IS NULL
       AND ($1::varchar[] IS NULL OR v.sede = ANY($1::varchar[]))
     ORDER BY v.matricula`, [filtro, Math.max(1, Math.round(Number(diasMuerto) || 7))]);
  return r.rows;
}

/**
 * Cuándo se refrescó por última vez y cuántas unidades se quedan fuera.
 *
 * Las de fuera se cuentan para poder DECIRLO. Un mapa que enseña 88 de 106
 * equipos sin avisar es un mapa en el que un día falta un coche y nadie sabe
 * por qué.
 */
async function frescura(sedes, { diasMuerto = 7 } = {}) {
  const filtro = Array.isArray(sedes) && sedes.length ? sedes : null;
  const r = await db.consulta(`
    SELECT max(p.refrescado_at)                                        AS refrescado_at,
           EXTRACT(EPOCH FROM (now() - max(p.refrescado_at)))::int      AS hace,
           -- LA OTRA MITAD DEL MAPA, y la que se cae en silencio. La posición se
           -- refresca cada 30 s; lo de BOLT entra por DOS tuberías distintas y
           -- basta con que una vaya al día:
           --
           --   la ingesta   cada 10 min, escribe bolt_state_log. Tonta y dura.
           --   el motor     cada  5 min, construye los tramos. Listo y frágil.
           --
           -- Se mira la MÁS FRESCA de las dos. Si las dos van viejas, lo que
           -- sabemos de BOLT es viejo y el mapa tiene que decirlo en vez de
           -- acusar a nadie: el 23/09/2026 el motor estuvo dos horas parado y la
           -- pantalla siguió pareciendo viva porque los puntos sí se movían.
           LEAST(
             (SELECT EXTRACT(EPOCH FROM (now() - max(empezada_at)))::int
                FROM ingesta_ejecucion WHERE tarea = 'state_logs_bolt' AND ok),
             (SELECT EXTRACT(EPOCH FROM (now() - max(terminada_at)))::int
                FROM fv_vuelta WHERE error IS NULL))                     AS bolt_hace,
           count(*) FILTER (WHERE v.id IS NOT NULL
                              AND ($1::varchar[] IS NULL
                                   OR v.sede = ANY($1::varchar[])))::int AS dentro,
           count(*) FILTER (WHERE v.id IS NULL)::int                     AS sin_ficha,
           count(*) FILTER (WHERE v.id IS NOT NULL
                              AND $1::varchar[] IS NOT NULL
                              AND NOT (v.sede = ANY($1::varchar[])))::int AS otra_sede
      FROM fv_posicion p
      LEFT JOIN vehiculo v ON v.matricula = p.matricula AND v.baja_at IS NULL
     -- Sin los equipos muertos de un coche que tiene otro (ver coches()).
     WHERE NOT (COALESCE(p.visto_at, '-infinity') < now() - make_interval(days => $2::int)
                AND EXISTS (SELECT 1 FROM fv_posicion q
                             WHERE q.matricula = p.matricula AND q.mapon_unit <> p.mapon_unit
                               AND COALESCE(q.visto_at, '-infinity') > COALESCE(p.visto_at, '-infinity')))`,
    [filtro, Math.max(1, Math.round(Number(diasMuerto) || 7))]);
  return r.rows[0] || { refrescado_at: null, hace: null, bolt_hace: null, dentro: 0, sin_ficha: 0, otra_sede: 0 };
}

/**
 * LOS COCHES DE UNAS PERSONAS EN EL PLANIFICADOR, HOY (18/11/2026): conductor_id
 * → Set de matrículas. Fijo o correturnos, le toque hoy o no. Para el «coche
 * cambiado en BOLT»: si alguien trabaja en BOLT con un coche que Mapon tiene
 * parado y uno de SUS coches rueda sin nadie en BOLT, va en ese.
 */
async function cochesDePersonas(ids) {
  const lista = [...new Set((ids || []).map(Number).filter(Number.isFinite))];
  if (!lista.length) return new Map();
  const r = await db.consulta(
    `SELECT a.conductor_id, v.matricula
       FROM asignacion a
       JOIN plaza p ON p.id = a.plaza_id AND p.baja_at IS NULL
       JOIN vehiculo v ON v.id = p.vehiculo_id AND v.baja_at IS NULL
      WHERE a.conductor_id = ANY($1::bigint[])
        AND a.desde <= (now() AT TIME ZONE 'Europe/Madrid')::date
        AND (a.hasta IS NULL OR a.hasta >= (now() AT TIME ZONE 'Europe/Madrid')::date)`, [lista]);
  const m = new Map();
  r.rows.forEach(x => {
    const k = Number(x.conductor_id);
    if (!m.has(k)) m.set(k, new Set());
    m.get(k).add(x.matricula);
  });
  return m;
}

/**
 * De quién es cada cuenta de BOLT en el ERP: uuid → conductor_id.
 *
 * Es lo que deja comparar PERSONAS y no nombres al cruzar el bot con BOLT: el
 * nombre de BOLT lo escribe el conductor al darse de alta allí y casi nunca es
 * el de su ficha. Solo las cuentas que salen ahora en el mapa (un `= ANY`).
 * Las que dejaron de verse (`visto_hasta`) cuentan igual: siguen siendo suyas.
 */
async function personasDeBolt(uuids) {
  const lista = [...new Set((uuids || []).filter(Boolean))];
  if (!lista.length) return new Map();
  const r = await db.consulta(`
    SELECT externo_id, conductor_id
      FROM conductor_externo
     WHERE sistema = 'bolt' AND externo_id = ANY($1::varchar[])`, [lista]);
  return new Map(r.rows.map(x => [x.externo_id, Number(x.conductor_id)]));
}

module.exports = { coches, frescura, personasDeBolt, cochesDePersonas };
