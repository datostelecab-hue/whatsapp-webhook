// ============================================================
// EL RASTRO DE LA IA — el SQL de ia_llamada (db/327)
// ============================================================
// Cada herramienta que usa la IA deja aquí una fila: quién (la persona y su
// conexión), cuál, con qué argumentos y cómo acabó. Es lo que permite contestar
// «¿qué consultó la IA de Fulano el martes?», igual que el libro de auditoría
// contesta quién cambió qué. Lo escribe mcp.service.js después de cada llamada,
// fuera del contexto de solo lectura (la guarda de services/db.js no deja
// escribir dentro), y si falla no rompe la respuesta.
'use strict';

const db = require('../../services/db');

/** Apunta una llamada. Los argumentos ya llegan recortados (≤ 2 KB). */
async function apuntar({ conexionId, usuarioId, herramienta, argumentos, resultado, ms, detalle }) {
  await db.consulta(
    `INSERT INTO ia_llamada (conexion_id, usuario_id, herramienta, argumentos, resultado, ms, detalle)
     VALUES ($1, $2, $3, $4::jsonb, $5, $6, $7)`,
    [conexionId, usuarioId, String(herramienta || '?').slice(0, 64),
      argumentos === undefined ? null : JSON.stringify(argumentos),
      resultado, Number.isFinite(ms) ? Math.round(ms) : null, detalle ? String(detalle).slice(0, 300) : null]);
}

module.exports = { apuntar };
