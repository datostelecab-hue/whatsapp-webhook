// ============================================================
// PORTAL — MIS HORAS: el reloj que corre y los números que se refrescan
// ============================================================
// La página sale con los números del servidor. Aquí: «Horas con el coche»
// corre cada segundo (desde que vinculó, con la hora del servidor de
// referencia, no la del móvil) y cada 30 s se piden otra vez las horas de su
// turno, las tarjetas y el estado (/horas/vivo). Cada cifra lleva `data-v` (dónde
// está en la respuesta) y `data-f` (cómo se escribe), así que las tarjetas
// desplegadas se quedan abiertas. Si su turno ha vuelto a cero (otra ventana),
// ha vinculado o desvinculado el coche, o las tarjetas aparecen o desaparecen,
// la página se pide entera.
// Con la pestaña escondida no se pide nada; al volver, se pide en el momento.
'use strict';
(function () {
  const vivo = document.querySelector('[data-horas-vivo]');
  const raiz = document.querySelector('[data-horas]');
  const bolt = document.querySelector('[data-bolt]');
  const $ = sel => document.querySelector(sel);
  const pon = (sel, txt) => { const el = $(sel); if (el) el.textContent = txt; };
  const dur = s => { s = Math.max(0, Math.round(Number(s) || 0)); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`; };
  const reloj = s => { s = Math.max(0, Math.floor(Number(s) || 0)); return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`; };
  const km = n => (n == null ? '—' : `${Number(n).toFixed(1).replace('.', ',')} km`);   // null: no se pudieron leer
  // Cómo se escribe cada cifra (las mismas reglas que la página, portalHoras.ejs).
  const FORMA = {
    dur, km, n: v => String(Math.round(Number(v) || 0)),
    pct: v => (v == null ? '—' : `${v} %`),
    kmSub: v => (v == null ? 'km: —' : km(v)),
    kmCliente: v => (v == null ? 'km: —' : `${km(v)} con el cliente`),
    kmFuera: v => (v == null ? 'km: —' : `${km(v)} por fuera`),
  };
  const valor = (j, ruta) => ruta.split('.').reduce((o, k) => (o == null ? undefined : o[k]), j);
  const haceTxt = ms => {
    const s = Math.max(0, Math.round((Date.now() + desfase - ms) / 1000));
    return s < 60 ? 'ahora mismo' : s < 3600 ? `desde hace ${Math.round(s / 60)} min` : `desde hace ${dur(s)}`;
  };

  // La hora del servidor manda: el móvil puede ir adelantado o atrasado.
  let desfase = vivo ? Number(vivo.dataset.ahoraMs) - Date.now() : 0;
  let inicio = raiz ? Number(raiz.dataset.inicioMs) : null;

  function pintarReloj() {
    if (raiz && inicio) pon('[data-con-coche]', reloj((Date.now() + desfase - inicio) / 1000));
    const d = $('[data-bolt-desde]');
    if (d && d.dataset.desdeMs) d.textContent = haceTxt(Number(d.dataset.desdeMs));
  }

  function pintarBolt(b) {
    if (!bolt) return;
    const punto = $('[data-bolt-punto]');
    if (punto) punto.className = `hor-punto hor-${(b && b.situacion) || 'desconectado'}`;
    pon('[data-bolt-etiqueta]', (b && b.etiqueta) || 'Sin datos de BOLT');
    const d = $('[data-bolt-desde]');
    if (d) { d.dataset.desdeMs = b && b.desdeMs ? b.desdeMs : ''; d.textContent = ''; }
  }

  async function refrescar() {
    if (document.hidden) return;
    let j;
    try {
      const r = await fetch('/horas/vivo', { headers: { Accept: 'application/json' }, cache: 'no-store' });
      j = await r.json();
      if (!r.ok || !j.ok) return;
    } catch (e) { return; }
    pintarBolt(j.bolt);
    desfase = Number(j.ahoraMs) - Date.now();
    if (vivo) {
      // Otro turno (ha vuelto a cero) o el coche vinculado/desvinculado mientras
      // miraba: la página cambia entera.
      const turno = (j.turno && j.turno.clave) || '';
      const vinculado = j.vinculado ? '1' : '';
      const tarjetas = j.tarjetas ? '1' : '';
      if (turno !== vivo.dataset.turno || vinculado !== vivo.dataset.vinculado || tarjetas !== vivo.dataset.tarjetas) { location.reload(); return; }
    }
    document.querySelectorAll('[data-v]').forEach(el => {
      const f = FORMA[el.dataset.f] || (v => String(v));
      el.textContent = f(valor(j, el.dataset.v));
    });
    const sp = j.tarjetas && j.tarjetas.esperaSinPosicion;
    const nota = $('[data-sin-posicion]');
    if (nota) nota.hidden = !(sp && (sp.seg > 0 || sp.rechazados || sp.sinContestar));
    const barra = $('[data-barra-viaje]');
    // La de BOLT: viaje sobre viaje + espera (trabajando va con el 75 %).
    if (barra) barra.style.width = `${j.utilizacion || 0}%`;
    const b = $('[data-barra]');
    if (b) b.setAttribute('aria-label', `Viaje ${dur(j.viaje)} y espera ${dur(j.espera)}`);
    if (raiz) inicio = Number(j.inicioMs);
    pintarReloj();
  }

  pintarReloj();
  setInterval(pintarReloj, 1000);
  setInterval(refrescar, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refrescar(); });
})();
