// ============================================================
// CAZAMIENTO CON BOLT — enlazar cuentas de BOLT con conductores nuestros
// ============================================================
// El nombre NO decide nada. La consulta periódica solo mantiene al día el
// inventario de cuentas de BOLT; quién es quién lo dice una persona.
//
//   · Cuenta de BOLT sin conductor  →  "ID de BOLT libre"
//   · Conductor sin cuenta de BOLT  →  "pendiente de asignar ID de BOLT"
//
// Es a propósito que no haya nada automático: los homónimos existen (hay tres
// en el padrón real) y una cuenta enlazada con la persona equivocada le imputa
// las horas a otro. Más vale una lista de pendientes que un dato falso.

const db = require('../../services/db');
const { cuentaDeLaSedeVigilada } = require('../../services/nucleo');
const sedeFicha = require('../../services/repo/sedeFicha');   // sin las fichas de Barcelona (db/319)

/**
 * Sincroniza el inventario con lo que devuelve BOLT. NO enlaza a nadie.
 * `cuentas` = [{ driver_uuid, nombre, phone, email, state, has_cash_payment, companyId }]
 *
 * `conEmpresa: false` es para cuando aún no está db/174 (no existe
 * `bolt_company_id`): se guarda todo menos la empresa, como antes.
 */
async function sincronizar(cuentas, { conEmpresa = true } = {}) {
  if (!Array.isArray(cuentas) || !cuentas.length) return { vistas: 0, nuevas: 0, cambiadas: 0, desaparecidas: 0 };

  // Una sola fila por cuenta. Si BOLT devolviera la misma dos veces, el
  // ON CONFLICT fallaría con "cannot affect row a second time".
  const porUuid = new Map();
  for (const c of cuentas) {
    const uuid = String(c.driver_uuid || '').trim();
    if (uuid) porUuid.set(uuid, c);
  }
  const filas = [...porUuid.entries()];
  if (!filas.length) return { vistas: 0, nuevas: 0, cambiadas: 0, desaparecidas: 0 };

  const uuids = filas.map(([u]) => u);
  const nombres = filas.map(([, c]) => (c.nombre || '').slice(0, 200));
  const tels = filas.map(([, c]) => (c.phone || '').slice(0, 20) || null);
  const emails = filas.map(([, c]) => (c.email || '').slice(0, 160) || null);
  const estados = filas.map(([, c]) => (c.state || '').toLowerCase() || null);
  // `has_cash_payment`: si BOLT le deja cobrar en mano. Se distingue el `false`
  // del "no vino en la respuesta": lo primero es un dato y lo segundo un hueco,
  // y decir "no tiene efectivo" cuando en realidad no lo sabemos sería peor que
  // no decir nada.
  const efectivos = filas.map(([, c]) =>
    (c.has_cash_payment === true || c.has_cash_payment === false ? c.has_cash_payment : null));
  // La nota del cliente y la puntuacion de BOLT. Un numero que no llega es un
  // hueco, no un cero: se guarda NULL y el UPSERT conserva lo de antes.
  const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  const ratings = filas.map(([, c]) => num(c.rating));
  const scores = filas.map(([, c]) => num(c.score));
  // La empresa de BOLT en la que se ha visto: de ella sale la sede de la cuenta.
  const empresas = filas.map(([, c]) => num(c.companyId));
  // Sin db/174 no hay columna: las cuatro piezas que la nombran se quedan fuera.
  const emp = conEmpresa
    ? { col: ', bolt_company_id', val: ', co', arr: ', $9::int[]', as: ', co',
        set: 'bolt_company_id = COALESCE(EXCLUDED.bolt_company_id, conductor_externo.bolt_company_id),' }
    : { col: '', val: '', arr: '', as: '', set: '' };

  // El estado ANTERIOR se guarda en un CTE aparte porque `EXCLUDED` no se puede
  // mirar desde el RETURNING: allí solo existe la fila tal como queda.
  const r = await db.consulta(`
    WITH antes AS (
      SELECT externo_id, estado_externo
        FROM conductor_externo
       WHERE sistema = 'bolt' AND externo_id = ANY($1::text[])
    ),
    guardadas AS (
      INSERT INTO conductor_externo
        (sistema, externo_id, externo_nombre, externo_telefono, externo_email, estado_externo,
         efectivo_activo, efectivo_at, bolt_rating, bolt_score, bolt_nota_at${emp.col})
      SELECT 'bolt', u, n, t, e, s, ef, CASE WHEN ef IS NOT NULL THEN now() END,
             ra, sc, CASE WHEN ra IS NOT NULL OR sc IS NOT NULL THEN now() END${emp.val}
        FROM unnest($1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::boolean[],
                    $7::numeric[], $8::numeric[]${emp.arr})
             AS x(u, n, t, e, s, ef, ra, sc${emp.as})
      ON CONFLICT (sistema, externo_id) DO UPDATE SET
        -- La empresa, igual que el efectivo: si esta vuelta no la trae, se
        -- conserva la que se sabía.
        ${emp.set}
        externo_nombre   = EXCLUDED.externo_nombre,
        externo_telefono = EXCLUDED.externo_telefono,
        externo_email    = EXCLUDED.externo_email,
        estado_externo   = EXCLUDED.estado_externo,
        -- Si esta vuelta no trajo el dato, se conserva el de antes en vez de
        -- borrarlo: un hueco no desmiente lo que ya se sabía.
        efectivo_activo  = COALESCE(EXCLUDED.efectivo_activo, conductor_externo.efectivo_activo),
        efectivo_at      = COALESCE(EXCLUDED.efectivo_at, conductor_externo.efectivo_at),
        -- La nota y la puntuacion, con el mismo criterio: si esta vuelta no las
        -- trae, se conserva la de antes. Un hueco no desmiente lo que ya se sabia.
        bolt_rating      = COALESCE(EXCLUDED.bolt_rating, conductor_externo.bolt_rating),
        bolt_score       = COALESCE(EXCLUDED.bolt_score, conductor_externo.bolt_score),
        -- Y la fecha SOLO se mueve cuando el numero es otro. visto_at dice
        -- cuando se miro; esta dice desde cuando tiene esa nota, que es lo que
        -- se preguntara en un informe.
        bolt_nota_at     = CASE
          WHEN COALESCE(EXCLUDED.bolt_rating, conductor_externo.bolt_rating)
                 IS DISTINCT FROM conductor_externo.bolt_rating
            OR COALESCE(EXCLUDED.bolt_score, conductor_externo.bolt_score)
                 IS DISTINCT FROM conductor_externo.bolt_score
          THEN now() ELSE conductor_externo.bolt_nota_at END,
        visto_at         = now()
      RETURNING externo_id, (xmax = 0) AS es_nueva, estado_externo
    )
    SELECT count(*) FILTER (WHERE g.es_nueva)::int AS nuevas,
           count(*) FILTER (
             WHERE NOT g.es_nueva
               AND a.estado_externo IS DISTINCT FROM g.estado_externo)::int AS cambiadas
      FROM guardadas g
      LEFT JOIN antes a ON a.externo_id = g.externo_id`,
    [uuids, nombres, tels, emails, estados, efectivos, ratings, scores, ...(conEmpresa ? [empresas] : [])]);

  // El nombre de BOLT se copia a la ficha del conductor enlazado. Vive ahí y no
  // se resuelve por subconsulta porque lo leen 29 consultas repartidas por 15
  // ficheros, algunas sobre cientos de filas: un SELECT por fila se paga.
  // Con varias cuentas manda la ACTIVA; entre varias activas, la vista antes.
  await db.consulta(`
    UPDATE conductor c SET nombre_bolt = x.n
      FROM (
        SELECT DISTINCT ON (e.conductor_id)
               e.conductor_id, btrim(e.externo_nombre) AS n
          FROM conductor_externo e
         WHERE e.sistema = 'bolt' AND e.conductor_id IS NOT NULL
           AND btrim(COALESCE(e.externo_nombre, '')) <> ''
         ORDER BY e.conductor_id, (e.estado_externo = 'active') DESC, e.visto_at DESC
      ) x
     WHERE x.conductor_id = c.id AND c.nombre_bolt IS DISTINCT FROM x.n`);

  // Las que hoy no ha devuelto BOLT y seguían activas: han desaparecido sin
  // pasar por 'deactivated'. Se marcan para que no ensucien el desplegable.
  const desaparecidas = await db.consulta(
    `UPDATE conductor_externo SET estado_externo = 'no_vista'
      WHERE sistema = 'bolt' AND estado_externo = 'active' AND NOT (externo_id = ANY($1::text[]))
      RETURNING id`, [uuids]);

  return {
    vistas: filas.length,
    nuevas: r.rows[0].nuevas,
    cambiadas: r.rows[0].cambiadas,
    desaparecidas: desaparecidas.rowCount,
  };
}

/** IDs de BOLT libres. `q` filtra por nombre o teléfono para el desplegable. */
// Se mandan TODAS, no las primeras cincuenta. Quien elige a mano filtra en la
// pantalla (selector de la casa, diez a la vez): cortarlas aqui hacia que la
// cuenta buscada sencillamente no apareciera, sin decir por que.
async function libres(q, limite = 3000) {
  const busca = String(q || '').trim();
  if (!busca) {
    return (await db.consulta(
      `SELECT * FROM v_bolt_libres ORDER BY nombre_en_bolt LIMIT $1`, [limite])).rows;
  }
  // Búsqueda simple por trozo de nombre o de teléfono: el nombre aquí solo
  // sirve para ENCONTRAR la cuenta, no para decidir de quién es.
  return (await db.consulta(
    `SELECT * FROM v_bolt_libres
      WHERE unaccent(lower(nombre_en_bolt)) LIKE unaccent(lower($1))
         OR regexp_replace(externo_telefono, '[^0-9]', '', 'g') LIKE $2
      ORDER BY nombre_en_bolt LIMIT $3`,
    ['%' + busca + '%', '%' + busca.replace(/\D/g, '') + '%', limite])).rows;
}

/** Conductores pendientes de que se les asigne un ID de BOLT. */
async function pendientes({ soloEmpleados = true } = {}) {
  return (await db.consulta(
    `SELECT * FROM v_conductor_sin_bolt
      WHERE ($1 = FALSE OR empleo_vigente)${await sedeFicha.idDeMadrid('conductor_id')}
      ORDER BY es_ett DESC, quien`, [soloEmpleados])).rows;
}

/**
 * Enlaza una cuenta con un conductor. Lo hace una persona, con su nombre.
 * Falla si la cuenta ya está enlazada: deshacer es un paso aparte y consciente.
 *
 * `cuentaId` es el id de la FILA de conductor_externo (el que trae la vista
 * v_bolt_libres), no el driver_uuid de BOLT. Antes se llamaba `externoId` y
 * eso invitaba a pasarle el uuid, que no habría encontrado nada.
 */
async function enlazar({ cuentaId, conductorId, usuarioId, origen = 'manual' }) {
  if (!cuentaId || !conductorId) throw new Error('Faltan la cuenta o el conductor');
  const r = await db.consulta(
    `UPDATE conductor_externo
        SET conductor_id = $2, enlazado_at = now(), enlazado_por = $3, origen_enlace = $4
      WHERE id = $1 AND sistema = 'bolt' AND conductor_id IS NULL
      RETURNING externo_id, externo_nombre`,
    [cuentaId, conductorId, usuarioId || null, origen]);
  if (!r.rowCount) throw new Error('Esa cuenta no existe o ya está enlazada con alguien');
  return r.rows[0];
}

/**
 * Enlaza AUTOMÁTICAMENTE todas las cuentas de BOLT libres cuyo teléfono casa con una
 * persona (v_bolt_sugerencia). El teléfono es la clave fiable -único por conductor
 * vigente-, así que el cruce es 1:1: no hace falta ir de uno en uno. Lo que NO casa
 * (sin teléfono, teléfono que no está en BOLT…) se devuelve como `pendientes` para
 * resolver a mano. Devuelve { enlazadas, errores, pendientes }.
 */
async function autoEnlazar({ soloEmpleados = true, usuarioId } = {}) {
  const sug = await sugerencias({ soloEmpleados });
  const usados = new Set();
  let enlazadas = 0;
  const errores = [];
  for (const s of sug) {
    // Una persona podría casar con DOS cuentas (dos BOLT con su teléfono): en
    // automático se enlaza solo la primera; el resto se decide a mano.
    if (usados.has(String(s.conductor_id))) continue;
    try {
      await enlazar({ cuentaId: s.cuenta_id, conductorId: s.conductor_id, usuarioId, origen: 'automatico' });
      usados.add(String(s.conductor_id));
      enlazadas++;
    } catch (e) { errores.push({ quien: s.quien, motivo: e.message }); }
  }

  // ── SEGUNDA PASADA: cuentas HERMANAS ──────────────────────────────────────
  // Cuentas libres cuyo teléfono es el de alguien que YA tiene cuenta de BOLT.
  // `v_bolt_sugerencia` las excluye a propósito, así que el automático nunca
  // las cogía: son las cuentas VIEJAS de la misma persona (recontrataciones,
  // altas duplicadas) y sus horas quedaban huérfanas — en la bitácora parecía
  // que esos días no trabajó. Al colgarlas del mismo conductor, las horas se
  // suman solas (la bitácora agrega por conductor_id).
  //
  // Solo se enlaza en automático si el NOMBRE también coincide, con una cuenta
  // ya enlazada o con la ficha: hay teléfonos REUTILIZADOS por otra persona
  // (pasa de verdad) y esos se devuelven como `dudosas` para decidir a mano.
  // Va DESPUÉS del bucle de sugerencias adrede: si a alguien se le acaba de
  // enlazar su primera cuenta, esta pasada ya le ve las hermanas.
  //
  // Las cuentas de otra sede (Barcelona, db/174) no entran: no son de Madrid
  // aunque el teléfono sea el de alguien de aquí. Ni las fichas de Barcelona (db/319).
  const deMadrid = await sedeFicha.deMadrid('c');
  const sqlHermanas = filtroSede =>
    `SELECT ce.id AS cuenta_id, ce.externo_nombre AS nombre_en_bolt,
            ce.estado_externo, ct.conductor_id,
            btrim(COALESCE(c.apellidos || ', ', '') || c.nombre) AS quien,
            (unaccent(lower(ce.externo_nombre)) IN (
               SELECT unaccent(lower(x.externo_nombre)) FROM conductor_externo x
                WHERE x.conductor_id = ct.conductor_id AND x.sistema = 'bolt'
                  AND x.externo_nombre IS NOT NULL)
             OR unaccent(lower(ce.externo_nombre)) = unaccent(lower(btrim(
                  c.nombre || ' ' || COALESCE(c.apellidos, ''))))
             OR unaccent(lower(ce.externo_nombre)) = unaccent(lower(btrim(
                  COALESCE(c.apellidos || ' ', '') || c.nombre)))) AS coincide_nombre
       FROM conductor_externo ce
       JOIN conductor_telefono ct
         ON ct.vigente_hasta IS NULL
        AND ct.sufijo9 = right(regexp_replace(ce.externo_telefono, '[^0-9]', '', 'g'), 9)
       JOIN conductor c ON c.id = ct.conductor_id AND NOT c.es_centinela${deMadrid}
      WHERE ce.sistema = 'bolt' AND ce.conductor_id IS NULL
        AND ce.externo_telefono IS NOT NULL
        AND length(regexp_replace(ce.externo_telefono, '[^0-9]', '', 'g')) >= 9
        AND EXISTS (SELECT 1 FROM conductor_externo x
                     WHERE x.conductor_id = ct.conductor_id AND x.sistema = 'bolt')
        AND ${filtroSede}
      ORDER BY quien`;
  // Sin db/174 todavía no hay cuentas de otra sede: se pregunta sin el filtro.
  const herm = await db.consulta(sqlHermanas(cuentaDeLaSedeVigilada('ce')))
    .catch(e => (e && e.code === '42703' ? db.consulta(sqlHermanas('TRUE')) : Promise.reject(e)));
  let hermanas = 0;
  const dudosas = [];
  for (const h of herm.rows) {
    if (!h.coincide_nombre) { dudosas.push({ quien: h.quien, nombre_en_bolt: h.nombre_en_bolt, estado: h.estado_externo }); continue; }
    try {
      await enlazar({ cuentaId: h.cuenta_id, conductorId: h.conductor_id, usuarioId, origen: 'automatico' });
      hermanas++;
    } catch (e) { errores.push({ quien: h.quien, motivo: e.message }); }
  }

  const pendientes = (await db.consulta(
    `SELECT conductor_id, quien, telefono, es_ett FROM v_conductor_sin_bolt
      WHERE ($1 = FALSE OR empleo_vigente) ORDER BY quien`, [soloEmpleados])).rows;
  return { enlazadas, hermanas, dudosas, errores, pendientes };
}

/** Deshace un enlace equivocado. La cuenta vuelve a la lista de libres. */
async function desenlazar({ cuentaId, usuarioId }) {
  const r = await db.consulta(
    `UPDATE conductor_externo
        SET conductor_id = NULL, enlazado_at = NULL, enlazado_por = $2
      WHERE id = $1 AND sistema = 'bolt' AND conductor_id IS NOT NULL
      RETURNING externo_id`,
    [cuentaId, usuarioId || null]);
  if (!r.rowCount) throw new Error('Esa cuenta no está enlazada');
  return r.rows[0];
}

/**
 * Cuentas libres con dueño PROPUESTO por el teléfono.
 *
 * El teléfono sí identifica: es obligatorio en la ficha de contratación y la
 * cuenta de BOLT se da de alta con ese mismo número. Sigue enlazando una
 * persona — esto solo evita tener que buscar a mano entre cientos de nombres.
 */
async function sugerencias({ soloEmpleados = true } = {}) {
  return (await db.consulta(
    `SELECT * FROM v_bolt_sugerencia
      WHERE ($1 = FALSE OR empleo_vigente)${await sedeFicha.idDeMadrid('conductor_id')}
      ORDER BY coincide_nombre DESC, quien`, [soloEmpleados])).rows;
}

/**
 * Cómo está cada persona respecto a BOLT. Distingue lo que hasta ahora se veía
 * igual: "no tiene cuenta enlazada" (papeleo) de "no está dada de alta en BOLT"
 * (no puede trabajar).
 */
async function altaEnBolt({ soloEmpleados = true, situacion } = {}) {
  return (await db.consulta(
    `SELECT * FROM v_conductor_alta_bolt
      WHERE ($1 = FALSE OR empleo_vigente)${await sedeFicha.idDeMadrid('conductor_id')}
        AND ($2::text IS NULL OR situacion_bolt = $2)
      ORDER BY situacion_bolt, quien`, [soloEmpleados, situacion || null])).rows;
}

/** Resumen para el panel. */
async function estado() {
  const q = await db.consulta(`SELECT
    (SELECT count(*) FROM v_bolt_libres)                                        libres,
    (SELECT count(*) FROM v_bolt_sugerencia WHERE empleo_vigente)                sugeridas,
    (SELECT count(*) FROM v_conductor_alta_bolt
      WHERE empleo_vigente AND situacion_bolt = 'no_esta_en_bolt')               sin_alta_bolt,
    (SELECT count(*) FROM v_conductor_alta_bolt
      WHERE empleo_vigente AND situacion_bolt = 'sin_telefono')                  sin_telefono,
    (SELECT count(*) FROM v_conductor_sin_bolt WHERE empleo_vigente)            pendientes,
    (SELECT count(*) FROM v_conductor_sin_bolt WHERE empleo_vigente AND es_ett) pendientes_ett,
    (SELECT count(*) FROM conductor_externo
      WHERE sistema='bolt' AND conductor_id IS NOT NULL)                        enlazadas,
    (SELECT max(visto_at) FROM conductor_externo WHERE sistema='bolt')          ultima_consulta`);
  return q.rows[0];
}

/**
 * Pregunta a BOLT quién hay y actualiza el inventario.
 *
 * Es lo que hace que existan "IDs de BOLT libres": la carga inicial creó cada
 * cuenta ya pegada a una persona, así que sin esta pasada la lista de libres
 * está vacía y no hay nada que enlazar.
 *
 * NO enlaza a nadie. Solo actualiza qué cuentas existen y en qué estado.
 *
 * Desde db/174 pregunta también a las empresas de OTRAS SEDES (Barcelona), en
 * la MISMA vuelta que a las de Madrid: las cuentas activas que no vuelven se
 * marcan 'no_vista', y si Barcelona fuera en otra vuelta, cada una marcaría
 * como desaparecidas las de la otra.
 */
async function sincronizarDesdeBolt() {
  // Al ADAPTADOR de BOLT directamente. Antes se pedía a `conductoresBolt`,
  // que es un padrón sobre hojas de cálculo con la llamada a la API dentro:
  // así este repositorio arrastraba una dependencia de Sheets sin necesitarla.
  const { traerDrivers, CONFIG_BOLT } = require('../../services/bolt');
  const otras = CONFIG_BOLT.flotasOtrasSedes || [];
  const deOtraSede = new Set(otras.map(f => f.id));
  const porUuid = await traerDrivers([...CONFIG_BOLT.flotas, ...otras]);
  const cuentas = [...porUuid.values()];
  let r;
  let sinEmpresa = false;
  try {
    r = await sincronizar(cuentas);
  } catch (e) {
    if (!e || e.code !== '42703') throw e;
    // db/174 sin aplicar: no hay dónde decir de qué empresa es cada cuenta, y
    // una de Barcelona sin empresa se vería como libre en Madrid. Se guardan
    // solo las de Madrid, como antes; las otras entran en cuanto esté.
    sinEmpresa = true;
    r = await sincronizar(cuentas.filter(c => !deOtraSede.has(c.companyId)), { conEmpresa: false });
  }
  const ajenas = cuentas.filter(c => deOtraSede.has(c.companyId)).length;
  console.log(`🔗 [BOLT] Inventario: ${r.vistas} cuentas · ${r.nuevas} nuevas · ` +
              `${r.cambiadas} con otro estado · ${r.desaparecidas} ya no están` +
              (ajenas ? ` · ${ajenas} de otras sedes${sinEmpresa ? ' sin guardar (falta db/174)' : ''}` : ''));
  return { ...r, otrasSedes: sinEmpresa ? 0 : ajenas };
}

/**
 * TODAS las cuentas de BOLT de Madrid, enlazadas o no, con su estado y su
 * última actividad (15/12/2026, la IA del desarrollador: cuentas_bolt). De
 * Madrid = de una empresa de Madrid, o sin empresa (vistas antes de db/174, que
 * eran todas de Madrid). La última actividad es el último cambio de estado que
 * trajo la ingesta (bolt_state_log, por su índice driver_uuid+ocurrido_at).
 * Filtros: `estado` (el de BOLT: active, deactivated…), `enlazada` (true/false)
 * y `buscar` (un trozo del nombre en BOLT). Sin uuid, teléfono ni correo.
 * → { resumen: [{ estado, n }], cuentas: [...], total, padron }
 */
async function cuentasBolt({ estado = null, enlazada = null, buscar = null, limite = 50 } = {}) {
  const [resumen, lista] = await Promise.all([
    db.consulta(
      `SELECT ce.estado_externo AS estado, count(*)::int AS n,
              to_char(max(ce.visto_at) AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS padron
         FROM conductor_externo ce
         LEFT JOIN flota f ON f.company_id = ce.bolt_company_id
        WHERE ce.sistema = 'bolt' AND COALESCE(f.sede, 'madrid') = 'madrid'
        GROUP BY 1 ORDER BY 2 DESC`),
    db.consulta(
      `SELECT ce.id AS cuenta_id, ce.externo_nombre AS nombre_bolt, ce.estado_externo AS estado,
              ce.conductor_id, NULLIF(btrim(COALESCE(k.nombre, '') || ' ' || COALESCE(k.apellidos, '')), '') AS ficha_nombre,
              to_char(u.ultimo AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS ultima_actividad,
              to_char(ce.visto_at AT TIME ZONE 'Europe/Madrid', 'YYYY-MM-DD HH24:MI') AS visto,
              count(*) OVER ()::int AS total
         FROM conductor_externo ce
         LEFT JOIN flota f ON f.company_id = ce.bolt_company_id
         LEFT JOIN conductor k ON k.id = ce.conductor_id
         LEFT JOIN LATERAL (SELECT max(b.ocurrido_at) AS ultimo FROM bolt_state_log b WHERE b.driver_uuid = ce.externo_id) u ON true
        WHERE ce.sistema = 'bolt' AND COALESCE(f.sede, 'madrid') = 'madrid'
          AND ($1::text IS NULL OR ce.estado_externo = $1)
          AND ($2::boolean IS NULL OR (ce.conductor_id IS NOT NULL) = $2)
          AND ($3::text IS NULL OR unaccent(lower(ce.externo_nombre)) LIKE '%' || unaccent(lower($3)) || '%')
        ORDER BY u.ultimo DESC NULLS LAST, ce.externo_nombre
        LIMIT $4`,
      [estado, enlazada, buscar ? String(buscar).trim() : null, limite]),
  ]);
  return { resumen: resumen.rows, cuentas: lista.rows, total: lista.rows.length ? lista.rows[0].total : 0 };
}

module.exports = {
  sincronizar, sincronizarDesdeBolt, libres, pendientes, sugerencias, autoEnlazar, altaEnBolt,
  enlazar, desenlazar, estado,
  cuentasBolt,
};
