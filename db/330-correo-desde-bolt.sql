-- ============================================================
-- 330 — EL CORREO DE LA FICHA, EL DE SU CUENTA DE BOLT (35 fichas de alta)
-- ============================================================
-- Camilo, 16/12/2026: a los de alta en Madrid que no pueden entrar al portal de
-- conductores porque a su ficha le falta el correo, ponerles el que tienen en
-- BOLT, «primero analiza si el correo tiene sentido» (el ejemplo: un correo con
-- su nombre sí; uno como «PruebaBolt@…», no).
--
-- Se revisaron los 38 a mano contra el nombre de la ficha y el de BOLT. Estos 35
-- llevan su nombre, su apellido, un diminutivo o sus iniciales. Se quedaron
-- FUERA, sin tocar, las fichas 381, 504 y 716: su correo de BOLT no se parece a
-- la persona (se piden a RR. HH.).
--
-- En este fichero no va ningún correo (el repositorio es público): se copia de
-- conductor_externo con estas guardas, y si alguna no se cumple esa ficha no
-- cambia:
--   · la ficha sigue sin correo (si RR. HH. ya lo puso, se respeta el suyo);
--   · su cuenta de BOLT tiene UN solo correo, con forma de correo;
--   · se guarda en minúsculas y sin espacios.
-- Va al libro de auditoría (la ficha del conductor está vigilada, db/278).
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/330', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'Correo de la ficha copiado de su cuenta de BOLT, revisado a mano (db/330)', true);

WITH bolt AS (
  SELECT ce.conductor_id, min(lower(trim(ce.externo_email))) AS email
    FROM conductor_externo ce
   WHERE ce.sistema = 'bolt' AND COALESCE(trim(ce.externo_email), '') <> ''
   GROUP BY ce.conductor_id
  HAVING count(DISTINCT lower(trim(ce.externo_email))) = 1
)
UPDATE conductor c
   SET email = b.email
  FROM bolt b
 WHERE b.conductor_id = c.id
   AND c.id IN (286, 313, 317, 365, 374, 382, 430, 434, 439, 453, 454, 457, 469, 471, 472, 482, 489, 501,
                505, 510, 516, 518, 519, 524, 525, 532, 536, 545, 547, 550, 551, 553, 572, 573, 717)
   AND COALESCE(trim(c.email), '') = ''
   AND b.email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$';

COMMIT;
