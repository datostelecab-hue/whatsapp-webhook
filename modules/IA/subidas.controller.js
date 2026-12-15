// ============================================================
// ASISTENTES DE IA · PUT /ia/subida/<enlace> — el fichero, desde el disco (db/328)
// ============================================================
// Por aquí entra el fichero que la IA necesita para un cambio (el DNI de un
// candidato, un parte, una factura). La IA no lo mete en la conversación: pide
// un enlace (herramienta pedir_enlace_subida) y el programa lo sube con curl.
// Las reglas —qué tipos, cuánto, cuánto dura— están en ficheros.service.js;
// aquí solo se traduce HTTP.
//
// VA EN app.js ANTES DE cargarSesion, junto a OAuth y /mcp: el ENLACE es la
// llave (32 bytes al azar, un solo uso, 15 min), no la cookie. Con la cookie
// detrás, cualquier página abierta en el navegador de alguien podría colarle un
// fichero con su sesión.
//
// Y FUERA DE LOS PARSERS GLOBALES (app.js: SUBEN_ARCHIVOS y el de formularios):
// el cuerpo son los bytes del fichero tal cual, y aquí lo lee su propio
// express.raw con el tope de 15 MB. El enlace se mira ANTES de leer el cuerpo:
// con un enlace que no vale no se leen 15 MB para nada.
//
// FALLOS POR IP (limiteIntentos): un enlace que no existe, ya usado o caducado
// cuenta; 8 seguidos, 15 min sin poder subir desde esa IP. Así no se pueden ir
// probando enlaces. Un fichero de tipo malo no cuenta: el enlace sigue sirviendo
// para subir el bueno.
//
// Contesta siempre JSON: { ok: true, fichero_id, … } o { ok: false, error }.
'use strict';

const express = require('express');
const contexto = require('../../services/contexto');
const limiteIntentos = require('../../services/limiteIntentos');
const ficheros = require('./ficheros.service');

const router = express.Router();

const claveIp = req => 'ia-subida-ip:' + req.ip;
const json = (res, estado, cuerpo) => res.status(estado).set('Cache-Control', 'no-store').json(cuerpo);

// El enlace es secreto: que no quede en el origen que firma las escrituras
// (services/contexto pone el método y la ruta, con el enlace dentro).
router.use('/ia/subida', (req, res, next) => { contexto.poner({ origen: 'ia · subida de fichero' }); next(); });

/** Antes de leer el cuerpo: la IP, el tamaño que anuncia y el enlace. */
async function antesDeLeer(req, res, next) {
  try {
    const espera = limiteIntentos.segundosBloqueo(claveIp(req));
    if (espera) {
      res.set('Retry-After', String(espera));
      return json(res, 429, { ok: false, error: `Demasiados enlaces que no valen desde esta conexión: espera ${Math.ceil(espera / 60)} min.` });
    }
    const max = ficheros.ajustes().maxBytes;
    const anuncia = Number(req.get('content-length'));
    if (Number.isFinite(anuncia) && anuncia > max) {
      return json(res, 413, { ok: false, error: `El fichero pasa de ${Math.round(max / 1048576)} MB, que es lo máximo que se puede subir.` });
    }
    const c = await ficheros.comprobarEnlace(req.params.enlace);
    if (!c.ok) {
      if (c.fallido) limiteIntentos.registrarFallo(claveIp(req));
      return json(res, c.estado, c.json);
    }
    return next();
  } catch (e) {
    console.error('❌ [IA] subida (antes de leer):', e && e.stack ? e.stack : e);
    return json(res, 500, { ok: false, error: 'No se pudo recibir el fichero. Vuelve a intentarlo.' });
  }
}

// Los bytes tal cual, sean del tipo que digan ser (el tipo lo deciden los
// bytes, en el servicio). Con su propio tope.
const leerCuerpo = (req, res, next) => express.raw({ type: () => true, limit: ficheros.ajustes().maxBytes })(req, res, next);

router.put('/ia/subida/:enlace', antesDeLeer, leerCuerpo, async (req, res) => {
  try {
    // Si otro parser se comió el cuerpo (un formulario), aquí no llegan bytes.
    const contenido = Buffer.isBuffer(req.body) ? req.body : null;
    const r = await ficheros.guardar(req.params.enlace, contenido);
    if (r.fallido) limiteIntentos.registrarFallo(claveIp(req));
    else if (r.estado === 200) limiteIntentos.limpiar(claveIp(req));
    return json(res, r.estado, r.json);
  } catch (e) {
    console.error('❌ [IA] subida:', e && e.stack ? e.stack : e);
    return json(res, 500, { ok: false, error: 'No se pudo guardar el fichero. Vuelve a intentarlo.' });
  }
});

// Solo PUT: un GET a un enlace no debe hacer nada (ni decir si existe).
router.all('/ia/subida/:enlace', (req, res) => {
  res.set('Allow', 'PUT');
  return json(res, 405, { ok: false, error: 'El fichero se sube con PUT (el comando que dio pedir_enlace_subida).' });
});

// Lo que rompe al leer el cuerpo (demasiado grande, cortado a medias): en JSON
// y no la página de error de la casa, que a curl no le dice nada.
router.use('/ia/subida', (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err && err.type === 'entity.too.large') {
    const max = ficheros.ajustes().maxBytes;
    return json(res, 413, { ok: false, error: `El fichero pasa de ${Math.round(max / 1048576)} MB, que es lo máximo que se puede subir.` });
  }
  if (err && (err.type === 'request.aborted' || err.type === 'request.size.invalid')) {
    return json(res, 400, { ok: false, error: 'El fichero llegó cortado: vuelve a subirlo con el mismo enlace.' });
  }
  console.error('❌ [IA] subida (cuerpo):', err && err.message);
  return json(res, 400, { ok: false, error: 'No se pudo leer el fichero.' });
});

module.exports = router;
