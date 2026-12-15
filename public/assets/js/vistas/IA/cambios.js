// modules/IA/vistas/ia-cambios.ejs — los cambios que prepara la IA (db/328, 15/12/2026).
//
// El asistente de IA de quien mira (Claude Code, Codex…) PREPARA cambios con su
// usuario; aquí se ven y se dice que sí o que no. Arriba, lo que espera su «sí»,
// con el resumen que dio la IA y lo que se enseña además; abajo, cómo acabaron
// los últimos. «Confirmar» lo HACE en ese momento, con la misma función que su
// pantalla y firmado a su nombre; «Rechazar» lo descarta. La pantalla no decide
// nada: el servidor solo deja tocar lo de esta persona y vuelve a mirar el
// permiso al confirmar.
//
// Se refresca sola cuando cambia el número de pendientes (Contadores: la IA
// prepara uno nuevo, se confirma en el chat…) y cuenta los minutos que le
// quedan a cada uno sin preguntar al servidor; al caducar uno, recarga.
(function (global) {
  const { destacado: DESTACADO } = Casa.datos();
  const $ = s => document.querySelector(s);
  const esc = Casa.esc;
  const p2 = n => String(n).padStart(2, '0');

  let filas = [];
  let destacadoVisto = false;
  let cargando = null;

  // ── Fechas y textos ──────────────────────────────────────────────────────
  function fechaHora(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return `${p2(d.getDate())}/${p2(d.getMonth() + 1)}/${d.getFullYear()} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
  }
  function hace(iso) {
    const min = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
    if (min < 1) return 'ahora mismo';
    if (min < 60) return `hace ${min} min`;
    const h = Math.floor(min / 60);
    return h < 24 ? `hace ${h} h` : fechaHora(iso);
  }
  function quedan(iso) {
    const ms = new Date(iso).getTime() - Date.now();
    if (ms <= 0) return 'caducado';
    const min = Math.ceil(ms / 60000);
    return `caduca en ${min} min`;
  }
  const TONO = { pendiente: 'aviso', ejecutando: 'azul', hecha: 'verde', fallida: 'rojo' };
  const pastilla = f => `<span class="tc-pastilla${TONO[f.estado] ? ' tc-pastilla--' + TONO[f.estado] : ''}">${esc(f.estado_texto || f.estado)}</span>`;

  // Lo que la herramienta enseña además del resumen (`detalle`): un objeto
  // cualquiera, pintado como lista de «clave: valor». Fechas AAAA-MM-DD en
  // dd/mm/aaaa. Todo escapado.
  const etiquetaDe = k => {
    const t = String(k).replace(/_/g, ' ').trim();
    return t.charAt(0).toUpperCase() + t.slice(1);
  };
  function valor(v, prof) {
    if (v === null || v === undefined || v === '') return '<span class="text-telecab-muted">—</span>';
    if (typeof v === 'boolean') return v ? 'Sí' : 'No';
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return esc(`${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}`);
    if (Array.isArray(v)) {
      if (!v.length) return '<span class="text-telecab-muted">—</span>';
      const mas = v.length > 50 ? `<li class="text-telecab-muted">y ${v.length - 50} más</li>` : '';
      return `<ul class="list-disc pl-5 space-y-0.5">${v.slice(0, 50).map(x => `<li>${valor(x, prof + 1)}</li>`).join('')}${mas}</ul>`;
    }
    if (typeof v === 'object') {
      if (prof > 2) return esc(JSON.stringify(v));
      return `<dl class="grid grid-cols-1 sm:grid-cols-3 gap-x-3 gap-y-1">${Object.entries(v).map(([k, x]) =>
        `<dt class="text-telecab-muted">${esc(etiquetaDe(k))}</dt><dd class="sm:col-span-2 text-telecab-text min-w-0 break-words">${valor(x, prof + 1)}</dd>`).join('')}</dl>`;
    }
    return esc(String(v));
  }
  const hayDetalle = d => d !== null && d !== undefined && !(typeof d === 'object' && !Array.isArray(d) && !Object.keys(d).length);
  const textoHecho = r => (r && typeof r === 'object' && typeof r.hecho === 'string' ? r.hecho : '');

  // ── Pintar ───────────────────────────────────────────────────────────────
  function tarjetaPendiente(f) {
    const marcado = DESTACADO === f.id;
    const botones = f.estado === 'pendiente' ? `
      <div class="flex flex-wrap justify-end gap-2 mt-4">
        <button type="button" class="tc-boton" data-rechazar="${esc(f.id)}" aria-label="Rechazar el cambio ${esc(f.id)}">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i> Rechazar</button>
        <button type="button" class="tc-boton tc-boton--principal" data-confirmar="${esc(f.id)}" aria-label="Confirmar el cambio ${esc(f.id)}">
          <i class="fa-solid fa-check" aria-hidden="true"></i> Confirmar</button>
      </div>`
      : '<p class="mt-3 text-xs text-telecab-muted"><i class="fa-solid fa-spinner fa-spin mr-1" aria-hidden="true"></i>Haciéndose: en un momento sabrás cómo acabó.</p>';
    return `
      <article id="cambio-${esc(f.id)}" tabindex="-1" aria-labelledby="cambio-${esc(f.id)}-r"
        class="bg-telecab-card border rounded-2xl p-4 ${marcado ? 'border-telecab-gold ring-2 ring-telecab-gold/40' : 'border-telecab-border'}">
        <div class="flex flex-wrap items-center gap-2 text-xs text-telecab-muted">
          ${pastilla(f)}
          <span class="font-semibold text-telecab-text">${esc(f.accion)}</span>
          <span>· ${esc(f.programa || 'Asistente de IA')} · ${esc(hace(f.creada))}</span>
          ${f.estado === 'pendiente' ? `<span class="ml-auto" data-caduca="${esc(f.caduca)}" title="Si no se confirma antes, se descarta solo y hay que pedírselo otra vez a la IA.">${esc(quedan(f.caduca))}</span>` : ''}
        </div>
        <p id="cambio-${esc(f.id)}-r" class="mt-2 text-base text-telecab-text">${esc(f.resumen)}</p>
        ${hayDetalle(f.detalle) ? `
        <details class="mt-3 rounded-xl border border-telecab-border bg-telecab-card2/30 px-3 py-2" ${marcado ? 'open' : ''}>
          <summary class="text-xs font-semibold text-telecab-text cursor-pointer">Más detalle</summary>
          <div class="mt-2 text-xs">${valor(f.detalle, 0)}</div>
        </details>` : ''}
        ${botones}
      </article>`;
  }

  function filaUltimo(f) {
    const marcado = DESTACADO === f.id;
    const hecho = f.estado === 'hecha' ? textoHecho(f.resultado) : '';
    const confirmado = f.canal === 'chat' ? 'en el chat' : f.canal === 'erp' ? 'en el ERP' : '';
    return `
      <li id="cambio-${esc(f.id)}" tabindex="-1"
        class="rounded-xl border px-3 py-2.5 ${marcado ? 'border-telecab-gold ring-2 ring-telecab-gold/40' : 'border-telecab-border'} bg-telecab-card2/30">
        <div class="flex flex-wrap items-center gap-2 text-[11px] text-telecab-muted">
          ${pastilla(f)}
          <span class="font-semibold text-telecab-text">${esc(f.accion)}</span>
          <span>· ${esc(f.programa || 'Asistente de IA')} · ${esc(fechaHora(f.resuelta || f.creada))}${confirmado && ['hecha', 'fallida', 'rechazada'].includes(f.estado) ? ' · ' + esc(confirmado) : ''}</span>
        </div>
        <p class="mt-1 text-sm text-telecab-text">${esc(f.resumen)}</p>
        ${hecho ? `<p class="mt-1 text-xs text-telecab-green">${esc(hecho)}</p>` : ''}
        ${f.error ? `<p class="mt-1 text-xs ${f.estado === 'fallida' ? 'text-telecab-red' : 'text-telecab-muted'}">${esc(f.error)}</p>` : ''}
      </li>`;
  }

  function pintar() {
    const abiertas = filas.filter(f => f.estado === 'pendiente' || f.estado === 'ejecutando');
    const cerradas = filas.filter(f => !(f.estado === 'pendiente' || f.estado === 'ejecutando'));
    $('#ic-pendientes').innerHTML = abiertas.length
      ? `<div class="space-y-3">${abiertas.map(tarjetaPendiente).join('')}</div>`
      : `<div class="bg-telecab-card border border-telecab-border rounded-2xl p-5 text-sm text-telecab-muted">
           No tienes ningún cambio por confirmar. Cuando tu asistente prepare uno, aparecerá aquí
           (y te llegará un aviso si tienes las notificaciones activadas en <a class="text-telecab-gold hover:underline" href="/configuracion">Configuración</a>).
         </div>`;
    $('#ic-ultimos').innerHTML = cerradas.length
      ? `<ul class="space-y-2">${cerradas.map(filaUltimo).join('')}</ul>`
      : '<p class="text-xs text-telecab-muted">Todavía no hay cambios de la IA en los últimos 30 días.</p>';

    $('#ic-pendientes').querySelectorAll('[data-confirmar]').forEach(b => b.addEventListener('click', () => confirmar(b)));
    $('#ic-pendientes').querySelectorAll('[data-rechazar]').forEach(b => b.addEventListener('click', () => rechazar(b)));
  }

  // El cambio del enlace (/ia/cambios/<id>): a la vista y con el foco, una vez.
  async function irAlDestacado() {
    if (!DESTACADO || destacadoVisto) return;
    destacadoVisto = true;
    const el = document.getElementById('cambio-' + DESTACADO);
    if (el) {
      el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
      return;
    }
    // No está en la lista: o es más viejo de 30 días, o no es de esta persona.
    try {
      const r = await Api.get(`/ia/cambios/api/${DESTACADO}`);
      filas = [r.cambio, ...filas.filter(f => f.id !== r.cambio.id)];
      pintar();
      const otra = document.getElementById('cambio-' + DESTACADO);
      if (otra) { otra.scrollIntoView({ block: 'center' }); otra.focus({ preventScroll: true }); }
    } catch (e) {
      Dialogo.aviso({ titulo: 'Ese cambio no está', texto: e.message, tono: 'aviso' });
    }
  }

  async function cargar() {
    if (cargando) return cargando;
    cargando = (async () => {
      try {
        const r = await Api.get('/ia/cambios/api/lista');
        filas = r.filas || [];
        if (r.caducaMin) $('#ic-caduca').textContent = r.caducaMin;
        pintar();
        await irAlDestacado();
      } catch (e) {
        $('#ic-pendientes').innerHTML = `<p class="text-sm text-telecab-red">No se pudieron cargar los cambios: ${esc(e.message)}</p>`;
      } finally {
        cargando = null;
      }
    })();
    return cargando;
  }

  // ── Confirmar y rechazar ─────────────────────────────────────────────────
  async function confirmar(boton) {
    const id = boton.getAttribute('data-confirmar');
    try {
      const r = await Api.post(`/ia/cambios/api/${id}/confirmar`, {}, { boton });
      Dialogo.hecho(textoHecho(r.resultado) || 'Hecho.', { segundos: 4 });
    } catch (e) {
      // El cambio no se ha hecho: el motivo es el del ERP (ya no tienes
      // permiso, caducó, el dato cambió mientras tanto…).
      await Dialogo.aviso({ titulo: 'No se ha hecho', texto: e.message, tono: 'error' });
    }
    cargar();
    if (global.Contadores) global.Contadores.refrescar();
  }

  async function rechazar(boton) {
    const id = boton.getAttribute('data-rechazar');
    try {
      await Api.post(`/ia/cambios/api/${id}/rechazar`, {}, { boton });
      Dialogo.hecho('Rechazado: no se ha hecho nada.', { tono: 'info' });
    } catch (e) {
      await Dialogo.aviso({ titulo: 'No se pudo rechazar', texto: e.message, tono: 'aviso' });
    }
    cargar();
    if (global.Contadores) global.Contadores.refrescar();
  }

  // ── Que esté al día sin preguntar a cada rato ────────────────────────────
  // Los minutos que quedan se cuentan aquí; al caducar uno, se recarga (el
  // servidor lo da por caducado al leerlo).
  setInterval(() => {
    let caducoAlguno = false;
    document.querySelectorAll('[data-caduca]').forEach(el => {
      const iso = el.getAttribute('data-caduca');
      el.textContent = quedan(iso);
      if (new Date(iso).getTime() <= Date.now()) caducoAlguno = true;
    });
    if (caducoAlguno) cargar();
  }, 20000);

  // Un pendiente nuevo, o uno confirmado en el chat: cambia su número del menú.
  let ultimoN = null;
  if (global.Contadores) {
    global.Contadores.alCambiar(v => {
      const n = v['ia.pendientes'] ? v['ia.pendientes'].n : 0;
      if (ultimoN !== null && n !== ultimoN) cargar();
      ultimoN = n;
    });
  }

  cargar();
})(window);
