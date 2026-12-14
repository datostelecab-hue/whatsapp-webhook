// views/configuracion.ejs — la tarjeta «Asistentes de IA» (MCP, db/327, 14/12/2026).
//
// Los programas (Claude Code, Codex) que entran al ERP con el usuario de quien
// mira: cuándo se conectaron, cuándo se usaron por última vez y «Desconectar».
// Como en «Sesiones abiertas», la pantalla no decide nada: el servidor solo
// devuelve y solo deja cerrar las conexiones de esta persona.
//
// Sin ninguna conectada, la tarjeta explica cómo conectar, con la dirección de
// ESTE ERP (la de producción, o localhost en el entorno local) para copiarla.
(function () {
  const $ = s => document.querySelector(s);
  const esc = Casa.esc;
  if (!$('#card-asistentes')) return;

  const fechaLarga = iso => !iso ? '—' : new Date(iso).toLocaleString('es-ES',
    { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  /** "hace 3 min", "hace 2 h", "hace 4 días". */
  function hace(iso) {
    if (!iso) return 'todavía no se ha usado';
    const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 2) return 'usado ahora mismo';
    if (m < 60) return 'usado hace ' + m + ' min';
    const h = Math.round(m / 60);
    if (h < 24) return 'usado hace ' + h + ' h';
    const d = Math.round(h / 24);
    return 'usado hace ' + d + (d === 1 ? ' día' : ' días');
  }

  function aviso(txt, tono) {
    const e = $('#a-msg');
    e.textContent = txt;
    e.className = 'text-xs mt-3 block ' + (tono === 'error' ? 'text-telecab-red' : tono === 'ok' ? 'text-telecab-green' : 'text-telecab-muted');
  }

  /** Una orden para copiar, con su botón. */
  function orden(texto) {
    return `<div class="flex items-center gap-2 rounded-lg border border-telecab-border bg-telecab-card2/40 px-2.5 py-1.5">
      <code class="text-[11px] text-telecab-text break-all flex-1">${esc(texto)}</code>${Copiar.boton(texto, 'Copiar la orden')}</div>`;
  }

  function pintarComo(direccion, hayConexiones) {
    const caja = $('#a-como');
    if (!direccion) { caja.classList.add('hidden'); return; }
    caja.innerHTML = `
      <details class="rounded-xl border border-telecab-border bg-telecab-card2/30 px-3 py-2.5" ${hayConexiones ? '' : 'open'}>
        <summary class="text-xs font-semibold text-telecab-text cursor-pointer">Cómo conectar un asistente</summary>
        <div class="mt-3 space-y-3 text-xs text-telecab-muted">
          <div>
            <p class="mb-1.5"><b class="text-telecab-text">Claude Code</b>: añade el ERP una vez y conecta con tu usuario.</p>
            <div class="space-y-1.5">${orden('claude mcp add --transport http erp ' + direccion)}${orden('claude mcp login erp')}</div>
          </div>
          <div>
            <p class="mb-1.5"><b class="text-telecab-text">Codex</b>: lo mismo con sus órdenes.</p>
            <div class="space-y-1.5">${orden('codex mcp add erp --url ' + direccion)}${orden('codex mcp login erp')}</div>
          </div>
          <p>Se abre el ERP en el navegador: entra con tu usuario y pulsa «Permitir». La conexión aparecerá aquí.</p>
        </div>
      </details>`;
    caja.classList.remove('hidden');
  }

  function pintar(d) {
    const lista = d.conexiones || [];
    $('#a-lista').innerHTML = lista.length ? lista.map(x => `
      <div class="flex items-center gap-3 flex-wrap rounded-xl border border-telecab-border bg-telecab-card2/30 px-3 py-2.5">
        <i class="fa-solid fa-terminal text-telecab-muted" aria-hidden="true"></i>
        <div class="min-w-0 flex-1">
          <div class="text-sm font-medium text-telecab-text truncate">${esc(x.programa)}</div>
          <div class="text-[11px] text-telecab-muted">Conectado el ${esc(fechaLarga(x.creadaEn))} · ${esc(hace(x.ultimoUso))}</div>
        </div>
        <button type="button" data-desconectar="${esc(x.id)}" data-programa="${esc(x.programa)}"
          aria-label="Desconectar ${esc(x.programa)}"
          class="px-3 py-1.5 rounded-lg border border-telecab-border text-xs text-telecab-muted hover:border-telecab-red hover:text-telecab-red transition whitespace-nowrap">
          <i class="fa-solid fa-link-slash mr-1" aria-hidden="true"></i>Desconectar</button>
      </div>`).join('')
      : '<p class="text-xs text-telecab-muted">No tienes ningún asistente conectado.</p>';

    $('#a-lista').querySelectorAll('[data-desconectar]').forEach(b =>
      b.addEventListener('click', () => desconectar(b)));
    pintarComo(d.direccion, lista.length > 0);
  }

  async function desconectar(boton) {
    const programa = boton.dataset.programa || 'el asistente';
    const ok = await Dialogo.confirmar({
      titulo: 'Desconectar ' + programa,
      texto: `${programa} dejará de entrar al ERP con tu usuario. Para volver a usarlo tendrás que conectarlo otra vez y pulsar «Permitir».`,
      si: 'Desconectar', no: 'Cancelar', tono: 'peligro',
    });
    if (!ok) return;
    try {
      const d = await Api.post('/configuracion/mis-asistentes/desconectar', { id: boton.dataset.desconectar }, { boton });
      pintar(d);
      aviso(programa + ' desconectado.', 'ok');
    } catch (e) {
      aviso(e.message || 'No se ha podido desconectar', 'error');
    }
  }

  Api.get('/configuracion/mis-asistentes')
    .then(pintar)
    .catch(e => {
      $('#a-lista').innerHTML = '';
      aviso(e.message || 'No se han podido cargar los asistentes', 'error');
    });
})();
