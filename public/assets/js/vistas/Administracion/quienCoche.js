// modules/Administracion/vistas/quien-coche.ejs — ¿Quién tenía el coche? (Administración, 02/12/2026).
//
// Una matrícula, un día y una hora. El servidor lee cada fuente (BOLT, el
// cuadrante con el bot de los planificados, los turnos del bot, las puertas y
// el motor, Mapon, repostajes y excesos) y devuelve secciones ya escritas; aquí
// solo se pintan. Arriba, la propuesta (la misma regla que Multas) y lo último
// que se sabe antes de esa hora. «Justificante» descarga lo mismo en PDF.
//
// La consulta va también en la dirección (?matricula=&fecha=&hora=): se puede
// mandar el enlace, y se abre consultada.

(function () {
  const esc = Casa.esc;
  const $ = id => document.getElementById(id);
  const form = $('qc-form'), inMat = $('qc-matricula'), inFecha = $('qc-fecha'), inHora = $('qc-hora');
  const btnPdf = $('qc-pdf'), btnConsultar = $('qc-consultar'), caja = $('qc-resultado');
  const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const iso = d => { const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(d || '').trim()); return m ? `${m[3]}-${m[2]}-${m[1]}` : ''; };
  const pastilla = (texto, tono) => `<span class="tc-pastilla tc-pastilla--${tono}">${esc(texto)}</span>`;
  let ultima = null;   // la última consulta que salió bien, para el justificante

  // La hora se escribe con o sin los dos puntos: «1435» → «14:35». Si quien
  // escribe pone los dos puntos, se respetan: «9:05» se queda (antes daba «90:5»).
  inHora.addEventListener('input', () => {
    const m = /^(\d{1,2}):(\d{0,2})/.exec(inHora.value.replace(/[^\d:]/g, ''));
    if (m) { inHora.value = `${m[1]}:${m[2]}`; return; }
    const d = inHora.value.replace(/\D/g, '').slice(0, 4);
    inHora.value = d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d;
  });
  inMat.addEventListener('input', () => { inMat.value = inMat.value.toUpperCase(); });

  // Elegir el coche de la flota de Madrid (los de baja, al final).
  $('qc-elegir').addEventListener('click', async () => {
    const r = await Api.get('/quien-tenia-el-coche/api/coches', { aviso: 'No se pudo leer la flota' });
    if (!r) return;
    const v = await Dialogo.formulario('Elegir el coche', [{
      id: 'matricula', etiqueta: 'Coche', tipo: 'lista', obligatorio: true, valor: inMat.value,
      buscador: { marcador: 'Buscar matrícula o modelo…', tope: 12 },
      opciones: r.coches.map(c => ({ valor: c.matricula, texto: `${c.matricula}${c.marca ? ` · ${c.marca}` : ''}${c.deBaja ? ' (de baja)' : ''}` })),
    }], { textoBoton: 'Elegir' });
    if (v && v.matricula) { inMat.value = v.matricula; inFecha.focus(); }
  });

  const datos = () => ({ matricula: inMat.value.trim(), fecha: iso(inFecha.value), hora: inHora.value.trim() });
  const query = d => `matricula=${encodeURIComponent(d.matricula)}&fecha=${encodeURIComponent(d.fecha)}&hora=${encodeURIComponent(d.hora)}`;

  async function consultar() {
    const d = datos();
    if (!d.matricula) return Dialogo.aviso({ titulo: 'Falta la matrícula', texto: 'Escribe la matrícula o elígela de la flota.', tono: 'aviso' });
    if (!d.fecha) return Dialogo.aviso({ titulo: 'Falta el día', texto: 'Elige el día.', tono: 'aviso' });
    if (!/^\d{1,2}:\d{2}$/.test(d.hora)) return Dialogo.aviso({ titulo: 'Falta la hora', texto: 'Escribe la hora como hh:mm (por ejemplo 14:35).', tono: 'aviso' });
    caja.innerHTML = '<p class="text-sm text-telecab-muted p-4"><i class="fa-solid fa-spinner fa-spin" aria-hidden="true"></i> Mirando cada fuente…</p>';
    // El justificante es el de lo que hay en pantalla: mientras no la haya, ninguno.
    ultima = null;
    btnPdf.disabled = true;
    const r = await Api.get(`/quien-tenia-el-coche/api/consulta?${query(d)}`, { boton: btnConsultar, aviso: 'No se pudo consultar' });
    if (!r) { caja.innerHTML = ''; return; }
    ultima = d;
    btnPdf.disabled = false;
    history.replaceState(null, '', `${location.pathname}?${query(d)}`);
    pintar(r);
  }
  form.addEventListener('submit', e => { e.preventDefault(); consultar(); });

  // El justificante: se pide por fetch para poder enseñar el error si el servidor se niega.
  btnPdf.addEventListener('click', async () => {
    if (!ultima) return;
    btnPdf.disabled = true;
    try {
      let res;
      try {
        res = await fetch(`/quien-tenia-el-coche/api/justificante?${query(ultima)}`, { credentials: 'same-origin' });
      } catch (_) {
        throw new Error('No hay conexión con el servidor. Comprueba la red y vuelve a intentarlo.');
      }
      // Con la sesión caducada, al login, como cualquier petición de Api.
      if (res.status === 401) { Api.irAlLogin(); return; }
      if (!res.ok || !/pdf/.test(res.headers.get('Content-Type') || '')) {
        const j = await res.json().catch(() => ({}));
        throw new Error(j.msg || `El servidor contestó ${res.status}`);
      }
      const nombre = decodeURIComponent((/filename\*=UTF-8''([^;]+)/.exec(res.headers.get('Content-Disposition') || '') || [])[1] || 'justificante.pdf');
      const url = URL.createObjectURL(await res.blob());
      const a = Object.assign(document.createElement('a'), { href: url, download: nombre });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 30000);
    } catch (e) {
      Dialogo.aviso({ titulo: 'No se pudo descargar el justificante', texto: e.message, tono: 'error' });
    } finally { btnPdf.disabled = !ultima; }
  });

  const FUENTE = { bolt: 'BOLT', cuadrante: 'Cuadrante', fichaje: 'Fichaje del turno' };
  const tarjeta = (titulo, icono, cuerpo, { marca = 'fa-solid' } = {}) => `
    <section class="bg-telecab-card border border-telecab-border rounded-2xl overflow-hidden">
      <h2 class="px-4 py-3 border-b border-telecab-border text-sm font-semibold text-telecab-text flex items-center gap-2">
        <i class="${marca} ${icono} text-telecab-gold w-4 text-center" aria-hidden="true"></i>${esc(titulo)}</h2>
      <div class="p-4 space-y-3 text-sm">${cuerpo}</div>
    </section>`;

  function pintar(r) {
    const c = r.coche, t = r.turno;
    const avisos = [
      t.cambio ? pastilla(`A ${t.minutosAlCambio} min del relevo de las ${t.cambioA}`, 'aviso') : '',
      c.estado ? pastilla(`${c.estado.etiqueta} ese día`, /oper|servicio/i.test(c.estado.etiqueta) ? 'verde' : 'aviso') : '',
      c.baja ? pastilla(`De baja desde el ${dmy(c.baja)}`, 'rojo') : '',
      !c.enFlota ? pastilla('No está en Vehículos', 'aviso') : '',
      !c.enBolt ? pastilla('BOLT no conoce esta matrícula', 'aviso') : '',
      !c.conMapon ? pastilla('Sin equipo de Mapon conocido', 'aviso') : '',
    ].filter(Boolean).join(' ');

    // Lo más probable: la misma regla que Multas.
    const p = r.propuesta;
    let propuesta = '<p class="text-telecab-muted">No se pudo calcular.</p>';
    if (p) {
      const cab = p.dudosa ? `<p>${pastilla('Dudosa', 'aviso')} ${esc(p.motivo || '')}</p>`
        : `<p>${pastilla('Propuesta', 'verde')} <b>${esc(p.propuesto.nombre)}</b></p>`;
      const cands = (p.candidatos || []).length
        ? `<ul class="space-y-2">${p.candidatos.map(k => `<li><b>${esc(k.nombre)}</b><ul class="mt-0.5 space-y-0.5 text-xs text-telecab-muted">${k.fuentes.map(f =>
          `<li><span class="font-semibold text-telecab-text">${esc(FUENTE[f.fuente] || f.fuente)}:</span> ${esc(f.texto)}</li>`).join('')}</ul></li>`).join('')}</ul>`
        : '<p class="text-telecab-muted">Ni BOLT, ni el cuadrante, ni el fichaje tienen a nadie con este coche a esa hora.</p>';
      const tit = p.titular ? `<p class="text-xs"><b>Titular por descarte:</b> ${esc(p.titular.nombre)}. ${esc(p.titular.texto)}</p>` : '';
      const notas = (p.notas || []).length ? `<ul class="text-xs text-telecab-muted list-disc pl-5">${p.notas.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
      propuesta = cab + cands + tit + notas;
    }
    const ultimos = (r.ultimos || []).length
      ? `<ul class="space-y-1.5">${r.ultimos.map((u, i) => `<li>${i === 0 ? pastilla('Lo más reciente', 'oro') + ' ' : ''}<span class="text-telecab-muted">${esc(u.fuente)}:</span> <b>${esc(u.quien)}</b>. ${esc(u.texto)}.</li>`).join('')}</ul>`
      : '<p class="text-telecab-muted">Ninguna fuente tiene a nadie con este coche antes de esa hora.</p>';

    const seccion = s => {
      const filas = s.filas.length ? `
        <div class="overflow-x-auto -mx-4">
          <table class="w-full text-sm">
            <thead><tr class="text-xs text-telecab-muted text-left">
              <th scope="col" class="px-4 py-1.5 font-medium whitespace-nowrap">Cuándo</th>
              <th scope="col" class="px-4 py-1.5 font-medium">Quién</th>
              <th scope="col" class="px-4 py-1.5 font-medium">Qué</th></tr></thead>
            <tbody>${s.filas.map(f => `
              <tr class="border-t border-telecab-border ${f.ahora ? 'bg-telecab-gold/10' : ''} ${f.despues ? 'text-telecab-muted' : ''}"
                  ${f.ahora ? 'title="Cubre la hora consultada"' : f.despues ? 'title="Pasó después de la hora consultada"' : ''}>
                <td class="px-4 py-1.5 whitespace-nowrap align-top tabular-nums">${f.ahora ? '<i class="fa-solid fa-location-crosshairs text-telecab-gold mr-1" role="img" aria-label="A esa hora"></i>' : ''}${esc(f.cuando)}</td>
                <td class="px-4 py-1.5 align-top font-semibold">${esc(f.quien)}</td>
                <td class="px-4 py-1.5 align-top">${esc(f.que)}</td></tr>`).join('')}</tbody>
          </table>
        </div>` : '';
      const mapa = s.mapa ? `<p><a class="text-telecab-gold underline" target="_blank" rel="noopener"
          href="https://www.google.com/maps?q=${encodeURIComponent(`${s.mapa.lat},${s.mapa.lng}`)}"><i class="fa-solid fa-map-location-dot" aria-hidden="true"></i> Ver en el mapa dónde estaba</a></p>` : '';
      return tarjeta(s.titulo, s.icono, `
        <p class="font-semibold text-telecab-text">${esc(s.resumen)}</p>
        ${s.error ? `<p class="text-telecab-red text-xs">${esc(s.error)}</p>` : ''}
        ${(s.notas || []).map(n => `<p class="text-xs text-telecab-muted">${esc(n)}</p>`).join('')}
        ${mapa}${filas}`, { marca: s.marca || 'fa-solid' });
    };

    caja.innerHTML = `
      <div class="space-y-4">
        <div class="bg-telecab-card border border-telecab-border rounded-2xl p-4">
          <p class="text-lg font-bold text-telecab-text">${esc(r.consulta.matricula)}${c.marca ? ` <span class="text-sm font-normal text-telecab-muted">${esc(c.marca)}</span>` : ''}</p>
          <p class="text-sm text-telecab-muted">${esc(r.consulta.texto)} · ${esc(t.texto)} · se mira ${esc(r.consulta.ventana)}</p>
          ${avisos ? `<p class="mt-2 flex flex-wrap gap-1.5">${avisos}</p>` : ''}
        </div>
        <div class="grid gap-4 lg:grid-cols-2">
          ${tarjeta('Lo más probable', 'fa-user-check', propuesta)}
          ${tarjeta('Lo último que se sabe antes de esa hora', 'fa-clock-rotate-left', ultimos)}
        </div>
        ${r.secciones.map(seccion).join('')}
        <p class="text-xs text-telecab-muted">En dorado, lo que cubre la hora consultada; en gris, lo que pasó después. Las horas son de Madrid.</p>
      </div>`;
  }

  // Abierta con una consulta en la dirección: se rellena y se consulta.
  const q = new URLSearchParams(location.search);
  if (q.get('matricula')) inMat.value = q.get('matricula').toUpperCase();
  if (/^\d{4}-\d{2}-\d{2}$/.test(q.get('fecha') || '')) inFecha.value = dmy(q.get('fecha'));
  if (/^\d{1,2}:\d{2}$/.test(q.get('hora') || '')) inHora.value = q.get('hora');
  if (inMat.value && inFecha.value && inHora.value) consultar();
})();
