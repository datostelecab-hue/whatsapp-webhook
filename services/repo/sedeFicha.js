// ============================================================
// LAS FICHAS DE MADRID: las de Barcelona no salen aquí (02/12/2026, db/319)
// ============================================================
// Desde db/319 hay fichas de Barcelona (`conductor.sede = 'barcelona'`), con su
// contrato aparte (sede_contrato). Lo que cuenta «los de alta» en Madrid ya no
// las ve (no tienen periodo en conductor_periodo_empleo), pero lo que lista o
// busca fichas SIN mirar el contrato (Plantilla con las bajas, la búsqueda por
// teléfono o DNI del alta, Selección, la gestoría, los legajos, el FIE…) las
// encontraría y las trataría como de Madrid: «de baja, vuelve a darle de alta».
// Esas consultas añaden `deMadrid('c')`.
//
// Una ficha de Madrid puede tener además un contrato de Barcelona (gente que
// pasó de una sede a otra): sigue siendo de Madrid y sigue saliendo aquí.
//
// SIN db/319 NO SE CAE NADA: el código se despliega antes de que se aplique la
// migración. Se mira una vez si la columna está: si está, `deMadrid` da el
// filtro; si no, nada (se vuelve a mirar cada minuto hasta que aparezca).
'use strict';

const db = require('../db');

const REMIRAR_MS = 60 * 1000;
let hay = false;
let mirado = 0;
let mirando = null;

async function mirar() {
  if (hay) return true;
  if (Date.now() - mirado < REMIRAR_MS) return hay;
  if (!mirando) {
    mirando = db.consulta(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = 'conductor' AND column_name = 'sede'`)
      .then(r => { hay = r.rows.length > 0; })
      .catch(() => { hay = false; })
      .finally(() => { mirado = Date.now(); mirando = null; });
  }
  await mirando;
  return hay;
}

/** «AND c.sede = 'madrid'» (con el alias de la tabla conductor), o '' sin db/319. */
async function deMadrid(alias = 'c') {
  return (await mirar()) ? ` AND ${alias}.sede = 'madrid'` : '';
}

/** «AND <col> IN (fichas de Madrid)», para las vistas que solo traen el id; o '' sin db/319. */
async function idDeMadrid(col = 'conductor_id') {
  return (await mirar()) ? ` AND ${col} IN (SELECT id FROM conductor WHERE sede = 'madrid')` : '';
}

/** La columna para enseñarla («c.sede»), o 'madrid' sin db/319. */
async function columna(alias = 'c') {
  return (await mirar()) ? `${alias}.sede` : `'madrid'::varchar AS sede`;
}

module.exports = { deMadrid, idDeMadrid, columna, _olvidar: () => { hay = false; mirado = 0; } };
