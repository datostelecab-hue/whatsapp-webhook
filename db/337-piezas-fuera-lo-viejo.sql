-- ============================================================
-- 337 · FUERA LOS ESTADOS DE PIEZAS DE ANTES DEL 16/12/2026
-- ============================================================
-- El 30/12/2026 empezó la revisión general de los coches, y parte de lo que
-- había apuntado en el dibujo de las piezas (db/158) estaba mal. Se pidió
-- empezar de nuevo: se conserva lo apuntado en las dos últimas semanas (desde el
-- 16/12/2026 incluido) y se borra lo anterior.
--
-- ── LA FECHA VA ESCRITA ────────────────────────────────────────────────────
-- Es el 16/12/2026 a las 00:00 de Madrid, NO «hace dos semanas»: esto se aplica
-- el día que se aplique, y con una resta se llevaría por delante apuntes buenos
-- hechos entre medias. Por lo mismo, los daños de la revisión que se apunten
-- antes de aplicarla no corren peligro.
--
-- ── QUÉ CAMBIA EN LA PANTALLA ──────────────────────────────────────────────
-- El estado de ahora de una pieza es su última fila, y una pieza sin filas está
-- en buen estado. Lo que se borra, visto en producción ese día, son 125 filas de
-- 50 coches y ninguna es el mal estado vigente de una pieza: se vacía el
-- historial viejo y el dibujo se queda igual.
--
-- ── SE PUEDE DESHACER ──────────────────────────────────────────────────────
-- Antes se copian a una tabla de archivo, y se borra SOLO lo que está copiado.
-- Para recuperarlas (el id es GENERATED ALWAYS):
--   INSERT INTO vehiculo_pieza_estado OVERRIDING SYSTEM VALUE
--   SELECT * FROM vehiculo_pieza_estado_archivo_20261230;
--
-- Se puede pasar dos veces: la segunda no encuentra nada que copiar ni borrar.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/337', true),
       set_config('telecab.usuario_id', '7', true);

CREATE TABLE IF NOT EXISTS vehiculo_pieza_estado_archivo_20261230 AS
SELECT pe.*
  FROM vehiculo_pieza_estado pe
 WHERE pe.creado_at < timestamptz '2026-12-16 00:00:00 Europe/Madrid';

COMMENT ON TABLE vehiculo_pieza_estado_archivo_20261230 IS
  'Copia de los estados de piezas de antes del 16/12/2026, borrados al empezar la revisión general de los coches (db/337)';

DELETE FROM vehiculo_pieza_estado pe
 USING vehiculo_pieza_estado_archivo_20261230 a
 WHERE a.id = pe.id
   AND pe.creado_at < timestamptz '2026-12-16 00:00:00 Europe/Madrid';

COMMIT;
