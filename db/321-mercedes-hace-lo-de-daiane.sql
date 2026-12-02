-- ============================================================
-- 321 — MERCEDES HACE LO QUE HACÍA DAIANE
-- ============================================================
-- Camilo, 02/12/2026: «Deja que Mercedes pueda registrar todo lo de recaudación
-- y remesas, también descuentos por nómina» y «Todo lo que hacía Daiane ahora
-- lo hace Mercedes, entonces dale todo a ella».
--
-- Daiane Alves (usuario 9) está bloqueada y era la única del puesto
-- «Administración». A una persona bloqueada no le llega ninguna función, así
-- que las de ese puesto no las tenía nadie. Mercedes (usuario 17) sigue en su
-- puesto (Captación, documentación y altas): lo de Daiane se le da A MANO, a
-- ella sola, como en db/318. Visto en producción, en solo lectura, el 02/12:
--
--   1. LLAVES. De Recaudación y remesas ya tenía todas (/recaudacion,
--      /recaudacion/nomina, /recaudacion/remesas/aprobar y las de Barcelona).
--      De Daiane le faltaban /bitacora/justificar, /cobertura y /puertas. Se le
--      dan todas las de Daiane que no tenga, menos las de una sola persona
--      (/usuarios, /fichaje/revisar, /vacaciones/aprobar), que Daiane no tiene.
--      Y los DESCUENTOS EN NÓMINA (db/298): verlos y proponerlos. Aprobarlos
--      (/descuentos/aprobar) es otra llave que no se pidió.
--   2. FUNCIONES. Las del puesto de Daiane y las que tuviera a mano: hoy
--      caja_arqueo (cuenta la caja el lunes), credenciales_combustible
--      (recoge lo de quien se va), documentacion_vehiculos, multas y
--      reintegros. caja_receptor ya la tenía (db/318).
--   3. TAREAS. Las abiertas a nombre de Daiane pasan a Mercedes (hoy 9: una a
--      mano en curso y 8 de recoger material de bajas), con su evento
--      «reasignada» en la historia, como hace el tablero. Las cerradas se
--      quedan como están. Sus tickets estaban todos cerrados.
--
-- Daiane conserva lo suyo (bloqueada no entra ni recibe nada). Si no existen
-- las dos personas con su nombre, no hace nada.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/321', true),
       set_config('telecab.usuario_id', '7', true);

CREATE TEMP TABLE _relevo ON COMMIT DROP AS
SELECT d.id AS de, d.puesto_codigo AS puesto, m.id AS a
  FROM usuario d, usuario m
 WHERE d.id = 9 AND d.nombre = 'Daiane'
   AND m.id = 17 AND m.nombre = 'Mercedes' AND m.estado = 'activo';

-- ── 1. Llaves ────────────────────────────────────────────────────────────────
INSERT INTO usuario_permiso (usuario_id, clave, usuario_mod)
SELECT r.a, c.clave, NULL::integer
  FROM _relevo r
  JOIN LATERAL (
    SELECT p.clave FROM usuario_permiso p
     WHERE p.usuario_id = r.de
       AND p.clave NOT IN ('/usuarios', '/fichaje/revisar', '/vacaciones/aprobar')
    UNION
    SELECT x.clave FROM (VALUES ('/descuentos'), ('/descuentos/proponer')) AS x (clave)
  ) c ON TRUE
 WHERE NOT EXISTS (SELECT 1 FROM usuario_permiso p WHERE p.usuario_id = r.a AND p.clave = c.clave);

-- ── 2. Funciones ─────────────────────────────────────────────────────────────
INSERT INTO usuario_funcion (usuario_id, funcion, suplente, nota, creado_por)
SELECT r.a, f.funcion, bool_and(f.suplente), 'Hace lo que hacía Daiane: decisión del 02/12/2026', 7
  FROM _relevo r
  JOIN LATERAL (
    SELECT pf.funcion, pf.suplente FROM puesto_funcion pf
     WHERE pf.puesto_codigo = r.puesto AND pf.anulado_at IS NULL
    UNION ALL
    SELECT uf.funcion, uf.suplente FROM usuario_funcion uf
     WHERE uf.usuario_id = r.de AND uf.anulado_at IS NULL
  ) f ON TRUE
 WHERE NOT EXISTS (SELECT 1 FROM usuario_funcion x
                    WHERE x.usuario_id = r.a AND x.funcion = f.funcion AND x.anulado_at IS NULL)
 GROUP BY r.a, f.funcion;

-- ── 3. Tareas abiertas ───────────────────────────────────────────────────────
WITH movidas AS (
  UPDATE tarea t
     SET responsable_id = r.a, asignada_at = now(), actualizada_at = now()
    FROM _relevo r
   WHERE t.responsable_id = r.de
     AND t.estado IN ('por_aprobar', 'por_asignar', 'por_hacer', 'en_curso', 'bloqueada')
  RETURNING t.id)
INSERT INTO tarea_evento (tarea_id, tipo, autor_id, datos, motivo)
SELECT id, 'reasignada', 7, jsonb_build_object('de', 'Daiane Alves', 'a', 'Mercedes'),
       'Daiane ya no está: lo que hacía lo hace Mercedes (Camilo, 02/12/2026)'
  FROM movidas;

COMMIT;
