// ============================================================
// ¿YA ESTÁ ESA COLUMNA? — el código llega antes que su migración
// ============================================================
// Camilo sube el código y DESPUÉS aplica la migración en /migraciones. Entre
// una cosa y otra, lo que ya funcionaba no se puede caer por nombrar una
// columna que todavía no existe. Quien la necesita pregunta aquí.
//
// Una vez que está, ya no se vuelve a mirar (una columna no desaparece). Si no
// está, se vuelve a mirar como mucho una vez por minuto: así entra sola en
// cuanto se aplica la migración, sin reiniciar nada.
//
// Lo usa Selección con db/320 (02/12/2026): la sede de las tandas de la ETT y
// la zona de Barcelona de una candidatura.
'use strict';

const db = require('../db');

const REMIRAR_MS = 60 * 1000;
const sabido = new Map();   // 'tabla.columna' → { hay, mirado, mirando }

async function hay(tabla, columna) {
  const k = `${tabla}.${columna}`;
  const s = sabido.get(k) || { hay: false, mirado: 0, mirando: null };
  sabido.set(k, s);
  if (s.hay) return true;
  if (Date.now() - s.mirado < REMIRAR_MS) return false;
  if (!s.mirando) {
    s.mirando = db.consulta(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1 AND column_name = $2`, [tabla, columna])
      .then(r => { s.hay = r.rows.length > 0; })
      .catch(() => { s.hay = false; })
      .finally(() => { s.mirado = Date.now(); s.mirando = null; });
  }
  await s.mirando;
  return s.hay;
}

module.exports = { hay, _olvidar: () => sabido.clear() };
