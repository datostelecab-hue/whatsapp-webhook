-- ============================================================
-- 318 — CAJA: MERCEDES TAMBIÉN RECIBE EFECTIVO
-- ============================================================
-- Camilo, 01/12/2026: «¿Por qué no sale el nombre de Mercedes al darle en
-- "Recibido por"? Sale solo Daiane e Ignacio; ella también puede recibir
-- efectivo». La lista sale de la función «Recibe efectivo» (caja_receptor,
-- db/248 y db/314), que viene del puesto (Administración y Dirección de
-- operaciones; el CEO de suplente). Mercedes (usuario 17) está en otro
-- puesto: se le da a ella, a mano, como titular. A ella sola: no a todo su puesto.
--
-- Y su primer cobro: el 443 (01/12/2026, 470 €) lo apuntó ella («Recibido por
-- Mercedes» en la observación) y, como no estaba en la lista, quedó a nombre de
-- Ignacio. Pasa a ella. El comprobante se hace al pedirlo, así que ya sale con
-- su nombre.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/318', true),
       set_config('telecab.usuario_id', '7', true);

INSERT INTO usuario_funcion (usuario_id, funcion, suplente, nota, creado_por)
SELECT u.id, 'caja_receptor', FALSE, 'También recibe efectivo: decisión del 01/12/2026', 7
  FROM usuario u
 WHERE u.id = 17 AND u.nombre = 'Mercedes'
   AND NOT EXISTS (SELECT 1 FROM usuario_funcion x
                    WHERE x.usuario_id = u.id AND x.funcion = 'caja_receptor' AND x.anulado_at IS NULL);

UPDATE recaudacion_movimiento m SET recibido_por = 17
 WHERE m.id = 443 AND m.usuario_id = 17 AND m.recibido_por = 1 AND m.importe = 470
   AND EXISTS (SELECT 1 FROM usuario u WHERE u.id = 17 AND u.nombre = 'Mercedes');

COMMIT;
