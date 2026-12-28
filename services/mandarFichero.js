// ============================================================
// MANDAR UN FICHERO DEL ALMACÉN AL NAVEGADOR, POR TROZOS
// ============================================================
// Lo que hay entre services/adjuntos.js (qué se manda) y una ruta de Express:
// lee de la petición el trozo que pide el navegador (Range, If-None-Match…),
// escribe la respuesta y suelta el almacén si el navegador se va. Lo usan
// /adjuntos/:id/fichero y el vídeo de un comunicado en el portal (28/12/2026).
//
//   const hay = await mandarFichero(req, res, opciones => adjuntos.servir(id, quien, opciones));
//   if (!hay) …   // `pedir` contestó null: no existe para esta persona
'use strict';

/**
 * `pedir(opciones)` recibe { rango, siNoCoincide, siRango, soloCabeceras, senal }
 * y contesta { estado, cabeceras, cuerpo } o null. → si había algo que mandar.
 * Lanza lo que lance `pedir`, salvo que el navegador ya se haya ido.
 */
async function mandarFichero(req, res, pedir) {
  // SI EL NAVEGADOR SE VA, SE SUELTA EL ALMACÉN. Pasa a menudo: al cerrar el
  // vídeo nada más abrirlo, al arrastrar su barra (cada salto cancela la
  // petición anterior) o al pasar fotos deprisa. Puede irse ANTES de que R2
  // conteste: entonces el 'close' ya pasó y, si no se mira aquí, la conexión
  // con R2 se quedaba colgada para siempre. Con 50 así se paraba R2 entero,
  // también las subidas (revisión del 16/11/2026).
  const corte = new AbortController();
  let cuerpo = null;
  res.on('close', () => {
    if (res.writableFinished) return;
    corte.abort();
    if (cuerpo && typeof cuerpo.destroy === 'function') cuerpo.destroy();
  });
  try {
    const r = await pedir({
      rango: req.headers.range,
      siNoCoincide: req.headers['if-none-match'],
      siRango: req.headers['if-range'],
      soloCabeceras: req.method === 'HEAD',
      senal: corte.signal,
    });
    if (!r) return false;
    if (res.destroyed) {   // se fue mientras se esperaba al almacén
      if (r.cuerpo && typeof r.cuerpo.destroy === 'function') r.cuerpo.destroy();
      return true;
    }
    cuerpo = r.cuerpo;
    res.status(r.estado).set(r.cabeceras);
    if (!r.cuerpo) { res.end(); return true; }
    r.cuerpo.on('error', e => {
      console.error(`❌ [Adjuntos] mandar ${req.path}:`, e.message);
      res.destroy(e);
    });
    r.cuerpo.pipe(res);
    return true;
  } catch (e) {
    if (res.destroyed || corte.signal.aborted) return true;   // ya no hay a quién contestar
    if (e.name === 'NoSuchKey' || e.code === 'ENOENT') {
      throw Object.assign(new Error('El fichero no está en el almacén'), { status: 404 });
    }
    throw e;
  }
}

module.exports = mandarFichero;
