-- ============================================================
-- 322 — MERCEDES, EN LOS CANALES PRIVADOS DE DAIANE
-- ============================================================
-- Sigue a db/321 («Todo lo que hacía Daiane ahora lo hace Mercedes»). Daiane
-- está en tres canales privados del chat donde Mercedes no estaba: martes-10am,
-- escalaciones-lorenzo y efectivo (visto en producción, en solo lectura, el
-- 02/12/2026). Camilo, sabiendo que al entrar se lee lo escrito antes: «Sí,
-- métela».
--
-- Como el botón «Añadir» del chat (chat.repo.meter): entra con lo de antes
-- marcado como leído (lo puede leer, pero no le salen como nuevos), añadida por
-- Camilo. Si salió de alguno, vuelve. Solo si el canal es ese (id y nombre),
-- privado, no archivado ni eliminado, y Mercedes existe y está activa.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/322', true),
       set_config('telecab.usuario_id', '7', true);

INSERT INTO chat_miembro (canal_id, usuario_id, anadido_por, ultimo_leido_id)
SELECT k.id, u.id, 7, COALESCE((SELECT max(m.id) FROM chat_mensaje m WHERE m.canal_id = k.id), 0)
  FROM chat_canal k
  JOIN (VALUES (18, 'martes-10am'), (19, 'escalaciones-lorenzo'), (24, 'efectivo')) AS c (id, nombre)
    ON c.id = k.id AND c.nombre = k.nombre
  JOIN usuario u ON u.id = 17 AND u.nombre = 'Mercedes' AND u.estado = 'activo'
 WHERE k.tipo = 'privado' AND k.archivado_at IS NULL AND k.eliminado_at IS NULL
ON CONFLICT (canal_id, usuario_id) DO UPDATE
   SET salido_at = NULL, salido_por = NULL, desde_at = now(), anadido_por = EXCLUDED.anadido_por
 WHERE chat_miembro.salido_at IS NOT NULL;

COMMIT;
