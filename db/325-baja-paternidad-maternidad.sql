-- ============================================================
-- 325 — «BAJA POR PATERNIDAD O MATERNIDAD», UNA SITUACIÓN PROPIA
-- ============================================================
-- Camilo, 11/12/2026: «Hay que crear un nuevo estado llamado baja por
-- paternidad o maternidad». Hasta hoy se apuntaba como «Permiso retribuido» o
-- como «Baja médica», y ninguna de las dos es: lo paga la Seguridad Social, no
-- es una IT ni un permiso del convenio.
--
-- QUÉ ES, POR LEY. El permiso por nacimiento y cuidado del menor del artículo
-- 48.4 del Estatuto de los Trabajadores. Desde el Real Decreto-ley 42/2026, de 24
-- de noviembre (BOE del 25/11/2026, en vigor el 26/11/2026), son 20 semanas
-- para cada progenitor (34 en familias monoparentales): 6 obligatorias e
-- ininterrumpidas tras el parto, 11 hasta que el niño cumple 12 meses (la madre
-- biológica puede adelantar hasta 4 antes del parto) y 3 hasta los 8 años. Para
-- los nacidos antes del 26/11/2026 eran 19 (Real Decreto-ley 9/2025). El
-- convenio VTC de Madrid (BOCM 24/08/2024) no lo amplía: se remite al Estatuto
-- (art. 21, vacaciones) y solo dice que interrumpe el periodo de prueba (art. 10).
--
-- LO QUE ELIGIÓ CAMILO (11/12/2026):
--   · NO suma horas en la nómina ni en el portal: lo paga la Seguridad Social
--     (el 100 %), no la empresa. El objetivo del mes y el tope del salario se
--     prorratean sin esos días (nominas.service), como los días sin contrato.
--   · SÍ genera vacaciones, como un día trabajado, con el tope del mes (es lo
--     que dice la ley, art. 38.3 ET, y lo que ya se hizo con la ficha 23).
--   · LIBERA LA PLAZA, como las vacaciones: su coche y su turno salen como
--     hueco que cubrir mientras dure.
--   · Los tramos de paternidad ya apuntados con otra situación pasan a esta.
--
-- En la Bitácora es una «N» (nacimiento): no es una falta y no baja la media.
-- Tiene fecha de vuelta (fin previsible), como las vacaciones. En el convenio
-- (/convenio) resta de la jornada del mes con su propio tipo de asiento,
-- BIRTH_CHILDCARE: no lo paga la empresa y no es absentismo.
-- ============================================================

BEGIN;

SELECT set_config('telecab.origen', 'migración db/325', true),
       set_config('telecab.usuario_id', '7', true),
       set_config('telecab.libro_motivo', 'Baja por paternidad o maternidad: situación propia (db/325)', true);

-- ── 1. Su tipo de asiento en el convenio ────────────────────────────────────
-- Resta de la obligación del mes (no se le exigen horas esos días), no lo paga
-- la empresa y no cuenta como tiempo trabajado. Coste estructural: no es
-- absentismo (db/51).
INSERT INTO ledger_entry_type
  (entry_type_code, category, obligation_effect, is_paid, counts_as_worked_time,
   requires_approval, requires_evidence, precedence, article_ref, notes, modulo_responsable)
VALUES
  ('BIRTH_CHILDCARE', 'ABSENCE', 'REDUCES', FALSE, FALSE, FALSE, TRUE, 21, 'Art. 48.4 ET',
   'Nacimiento y cuidado del menor (paternidad o maternidad). Lo paga la Seguridad Social al 100 %. Reserva de puesto. Genera vacaciones (art. 38.3 ET y art. 21 del convenio)',
   'estructural')
ON CONFLICT (entry_type_code) DO UPDATE SET
  category = EXCLUDED.category, obligation_effect = EXCLUDED.obligation_effect, is_paid = EXCLUDED.is_paid,
  counts_as_worked_time = EXCLUDED.counts_as_worked_time, requires_evidence = EXCLUDED.requires_evidence,
  article_ref = EXCLUDED.article_ref, notes = EXCLUDED.notes, modulo_responsable = EXCLUDED.modulo_responsable;

-- ── 2. Su letra en la Bitácora: la «N» ──────────────────────────────────────
-- Una ausencia que no cuenta como trabajado, como la «B» o la «V». Rosa, para
-- no confundirse con ninguna de las otras.
INSERT INTO cat_marca_dia (codigo, etiqueta, es_ausencia, cuenta_como_trabajado, horas_equivalentes_seg, color_hex)
VALUES ('N', 'Paternidad o maternidad', TRUE, FALSE, NULL, '#F472B6')
ON CONFLICT (codigo) DO UPDATE SET
  etiqueta = EXCLUDED.etiqueta, es_ausencia = EXCLUDED.es_ausencia,
  cuenta_como_trabajado = EXCLUDED.cuenta_como_trabajado, color_hex = EXCLUDED.color_hex;

-- ── 3. La situación ─────────────────────────────────────────────────────────
-- Va detrás de «Baja médica» (orden 6) en las listas.
UPDATE cat_estado_conductor SET orden = orden + 1
 WHERE orden >= 7
   AND NOT EXISTS (SELECT 1 FROM cat_estado_conductor WHERE codigo = 'nacimiento');

INSERT INTO cat_estado_conductor
  (codigo, etiqueta, es_ausencia, libera_plaza, fin_previsible, marca_bitacora, orden, es_fin_contrato, ledger_tipo)
VALUES
  ('nacimiento', 'Baja por paternidad o maternidad', TRUE, TRUE, TRUE, 'N', 7, FALSE, 'BIRTH_CHILDCARE')
ON CONFLICT (codigo) DO UPDATE SET
  etiqueta = EXCLUDED.etiqueta, es_ausencia = EXCLUDED.es_ausencia, libera_plaza = EXCLUDED.libera_plaza,
  fin_previsible = EXCLUDED.fin_previsible, marca_bitacora = EXCLUDED.marca_bitacora,
  es_fin_contrato = EXCLUDED.es_fin_contrato, ledger_tipo = EXCLUDED.ledger_tipo;

-- ── 4. Las paternidades que ya estaban apuntadas con otra situación ─────────
-- Seis tramos de cuatro fichas, con sus mismas fechas. Cada uno se reconoce por
-- su id, su ficha, su situación y su primer día: si alguno ya no es así (lo han
-- corregido, o esta base no es la de producción), no se toca.
--   · ficha 23:  dos permisos seguidos, del 05/01 al 22/02 y del 23/02 al
--                17/05/2026 (19 semanas, la paternidad de docs/modulos/Vacaciones.md);
--   · ficha 322: baja médica del 16/09 al 07/10 y permiso del 08/10 al 08/11/2026;
--   · ficha 99:  baja médica del 10/10/2026 al 17/01/2027;
--   · ficha 317: baja médica desde el 19/10/2026, todavía sin fecha de vuelta.
-- Un permiso no lleva aquí su tipo del convenio (leave_type_code): se quita.
UPDATE conductor_estado_hist h
   SET estado = 'nacimiento', leave_type_code = NULL
  FROM (VALUES
    (459, 23,  'permiso',     DATE '2026-01-05'),
    (460, 23,  'permiso',     DATE '2026-02-23'),
    (160, 322, 'baja_medica', DATE '2026-09-16'),
    (232, 322, 'permiso',     DATE '2026-10-08'),
    (233, 99,  'baja_medica', DATE '2026-10-10'),
    (377, 317, 'baja_medica', DATE '2026-10-19')
  ) AS v (id, conductor_id, estado, desde)
 WHERE h.id = v.id AND h.conductor_id = v.conductor_id AND h.estado = v.estado AND h.desde = v.desde;

COMMIT;
