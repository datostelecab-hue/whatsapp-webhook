-- ============================================================
-- 329 — LA FECHA DE ALTA DE LA FICHA 719 ES EL 15/12/2026
-- ============================================================
-- Camilo, 15/12/2026: el alta de la ficha 719 en la plantilla propia es el
-- 15/12/2026, no el 14/12/2026 con el que entró desde Selección (candidatura
-- 182, el 11/12). Desde el 15 cuenta para la nómina, las vacaciones y el
-- promedio; el 14 queda fuera de contrato.
--
-- QUÉ NO SE TOCA, A PROPÓSITO:
--   · Sus horas de BOLT del 14/12 siguen donde están (fv_tramo, la bitácora):
--     no se borra nada de lo que pasó.
--   · Sus dos asignaciones del cuadrante, que empiezan el 14/12, se quedan como
--     estaban: el planificador es historia y lleva su libro (db/278); el 14
--     sale como planificado fuera de contrato.
--   · La candidatura 182 conserva su inicio previsto.
--
-- Va guardada por el id, la ficha, la fecha de ahora y que siga abierto: si
-- alguien ya lo cambió desde la pantalla, esto no hace nada.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/329', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'Fecha de alta de la ficha 719: el 15/12/2026 (db/329)', true);

UPDATE conductor_periodo_empleo
   SET alta = DATE '2026-12-15'
 WHERE id = 670 AND conductor_id = 719 AND alta = DATE '2026-12-14' AND baja IS NULL;

COMMIT;
