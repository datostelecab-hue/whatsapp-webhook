// modules/Administracion/vistas/multas.ejs — las multas (ítems 10 y 11, db/313, 30/11/2026).
//
// Daiane las sube (con el PDF) y las identifica en plazo; el ERP propone el
// conductor cruzando BOLT, el cuadrante y el fichaje del turno, y si no sale uno
// solo, o cae en un cambio de turno, la marca dudosa. Si no se puede identificar,
// se escala a Ignacio, que la decide o la atribuye por descarte al planificado
// en ese turno. Diana ve el listado. Solo constancia: no se descuenta nada.

(function () {
  const { puede: PUEDE } = Casa.datos();
  const P = PUEDE || {};
  const { esc, etiqueta } = Listado.fmt;
  let ESTADOS = {}, RESULTADOS = {};
  const est = m => ESTADOS[m.estado] || { etiqueta: m.estado, tono: 'muted' };
  const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const dmyh = s => (s ? `${dmy(s.slice(0, 10))} ${s.slice(11, 16)}` : '');
  const eur = n => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const quien = (cuando, por) => (cuando ? `${dmyh(cuando)}${por ? ` · ${por}` : ''}` : '—');
  const ABIERTAS = ['pendiente', 'escalada'];
  const FUENTE = { bolt: 'BOLT', cuadrante: 'Cuadrante', fichaje: 'Fichaje del turno' };

  const plazo = m => {
    if (!ABIERTAS.includes(m.estado)) return '';
    const txt = m.urgente && m.responder ? `Responder antes del ${dmyh(m.responder)}` : `Identificar antes del ${dmy(m.identificar_antes)}`;
    return `<span class="${m.semaforo === 'rojo' ? 'text-telecab-red font-semibold' : m.semaforo === 'amarillo' ? 'text-telecab-warn font-semibold' : ''}">${esc(txt)}</span>`;
  };

  Listado.montar({
    raiz: '#modulo',
    titulo: 'Multas',
    icono: 'fa-file-invoice',
    clave: 'id',
    origen: '/multas/api/lista',
    vacio: 'No hay multas que coincidan.',
    filtrosIniciales: { estado: 'abiertas' },
    buscar: { texto: 'Buscar expediente, matrícula o conductor…', campos: ['expediente', 'matricula', 'conductor', 'organismo', 'propuesto'] },

    subtitulo: (v, t) => (v.length === t.length ? `${t.length} multas` : `${v.length} de ${t.length} multas`),

    cifras: (filas, extra) => {
      if (extra && extra.estados) ESTADOS = extra.estados;
      if (extra && extra.resultados) RESULTADOS = extra.resultados;
      const n = e => filas.filter(f => f.estado === e).length;
      const urgentes = filas.filter(f => f.estado === 'pendiente' && f.urgente).length;
      const fuera = filas.filter(f => ABIERTAS.includes(f.estado) && f.semaforo === 'rojo').length;
      const med = extra && extra.medida;
      return [
        { valor: n('pendiente'), etiqueta: urgentes ? `por identificar (${urgentes} urgentes)` : 'por identificar', tono: urgentes ? 'red' : 'gold', filtro: { id: 'estado', valor: 'pendiente' } },
        { valor: n('escalada'), etiqueta: 'escaladas', tono: 'warn', filtro: { id: 'estado', valor: 'escalada' } },
        { valor: fuera, etiqueta: 'fuera de plazo', tono: fuera ? 'red' : undefined, filtro: { id: 'plazo', valor: 'rojo' } },
        ...(med && med.gestionadas ? [{ valor: `${Math.round((med.enPlazo / med.gestionadas) * 100)} %`, etiqueta: `resueltas en plazo (${med.enPlazo} de ${med.gestionadas})` }] : []),
      ];
    },

    nota: (filas, extra) => [
      ...(extra && extra.sinTabla ? [{ tono: 'aviso', icono: 'fa-database', texto: 'Falta aplicar la migración db/313 en Migraciones.' }] : []),
      { icono: 'fa-circle-info', texto: 'El ERP propone el conductor cruzando BOLT, el cuadrante y el fichaje del turno. Si no sale una sola persona, o la multa cae en un cambio de turno, queda dudosa. Lo que se mide es si se resuelve en plazo.' },
    ],

    filtros: [
      { id: 'estado', etiqueta: 'Estado', textoTodos: 'Cualquier estado',
        opciones: () => [{ valor: 'abiertas', texto: 'Sin resolver' }, ...Object.entries(ESTADOS).map(([valor, e]) => ({ valor, texto: e.etiqueta }))],
        pasa: (f, v) => (v === 'abiertas' ? ABIERTAS.includes(f.estado) : f.estado === v) },
      { id: 'plazo', etiqueta: 'Plazo', textoTodos: 'Cualquier plazo',
        opciones: () => [{ valor: 'rojo', texto: 'Fuera de plazo' }, { valor: 'amarillo', texto: 'Último día' }, { valor: 'urgente', texto: 'Urgentes' }],
        pasa: (f, v) => (v === 'urgente' ? f.urgente && ABIERTAS.includes(f.estado) : f.semaforo === v) },
      { id: 'dudosa', etiqueta: 'Sugerencia', textoTodos: 'Cualquiera',
        opciones: () => [{ valor: 'si', texto: 'Dudosas' }, { valor: 'no', texto: 'Con propuesta' }],
        pasa: (f, v) => (v === 'si' ? !!f.dudosa : f.dudosa === false) },
    ],

    acciones: P.gestionar ? [{ texto: 'Subir una multa', icono: 'fa-plus', onClick: lst => nueva(lst) }] : [],

    columnas: [
      { titulo: 'Límite', campo: 'limite', clase: 'whitespace-nowrap tabular-nums', pinta: v => esc(dmy(v)) },
      { titulo: 'Multa', campo: 'expediente', clase: 'font-semibold',
        pinta: (v, f) => `${esc(v)}<span class="block text-xs font-normal text-telecab-muted">${esc(f.organismo)}</span>` },
      { titulo: 'Coche y hora', campo: 'matricula', clase: 'whitespace-nowrap',
        pinta: (v, f) => `${esc(v)}<span class="block text-xs text-telecab-muted tabular-nums">${esc(dmyh(f.infraccion))}</span>` },
      { titulo: 'Importe', campo: 'importe', clase: 'text-right tabular-nums whitespace-nowrap', pinta: v => esc(eur(v)) },
      { titulo: 'Conductor', valor: f => f.conductor || f.propuesto || '',
        pinta: (v, f) => (f.conductor ? esc(f.conductor)
          : f.propuesto ? `<span class="text-telecab-muted">Propuesto:</span> ${esc(f.propuesto)}`
            : f.dudosa ? etiqueta('Dudosa', 'warn') : '') },
      { titulo: 'Plazo', valor: f => f.identificar_antes, clase: 'whitespace-nowrap tabular-nums text-xs',
        pinta: (v, f) => (f.urgente && ABIERTAS.includes(f.estado) ? `${etiqueta('Urgente', 'red')} ` : '') + plazo(f) },
      { titulo: 'Estado', valor: f => est(f).etiqueta, pinta: (v, f) => etiqueta(v, est(f).tono) },
    ],

    detalle: {
      origen: id => `/multas/api/multa/${encodeURIComponent(id)}`,
      titulo: d => `${d.organismo} · ${d.expediente}`,
      subtitulo: d => `${d.matricula} · ${dmyh(d.infraccion)} · ${eur(d.importe)}`,
      acciones: [
        { texto: 'Identificar', icono: 'fa-user-check', principal: true, visible: d => d.puede.gestionar && d.estado === 'pendiente', onClick: (d, l) => atribuir(d, l) },
        { texto: 'Escalar', icono: 'fa-arrow-up-right-from-square', visible: d => d.puede.gestionar && d.estado === 'pendiente', onClick: (d, l) => escalar(d, l) },
        { texto: 'Atribuir por descarte', icono: 'fa-user-tag', principal: true, visible: d => d.puede.escalado && d.estado === 'escalada' && !!(d.sugerencia && d.sugerencia.titular),
          onClick: (d, l) => descarte(d, l) },
        { texto: 'Elegir al conductor', icono: 'fa-user-check', visible: d => d.puede.escalado && d.estado === 'escalada', onClick: (d, l) => atribuir(d, l) },
        { texto: 'Volver a calcular', icono: 'fa-rotate', visible: d => (d.puede.gestionar || d.puede.escalado) && ABIERTAS.includes(d.estado), onClick: (d, l) => recalcular(d, l) },
        { texto: 'Anular', icono: 'fa-ban', visible: d => d.puede.gestionar && d.estado !== 'anulada', onClick: (d, l) => anular(d, l) },
      ],
      bloques: [
        { titulo: 'La multa', icono: 'fa-file-invoice', campos: [
          { etiqueta: 'Estado', html: true, valor: d => etiqueta(est(d).etiqueta, est(d).tono) + (d.urgente ? ` ${etiqueta('Urgente', 'red')}` : '') },
          { etiqueta: 'Organismo', valor: d => d.organismo },
          { etiqueta: 'Expediente', valor: d => d.expediente },
          { etiqueta: 'Matrícula', valor: d => d.matricula },
          { etiqueta: 'Infracción', valor: d => dmyh(d.infraccion) },
          { etiqueta: 'Importe', valor: d => eur(d.importe) },
          { etiqueta: 'Fecha límite de identificación', valor: d => dmy(d.limite) },
          { etiqueta: 'Plazo para resolverla', html: true, visible: d => ABIERTAS.includes(d.estado), valor: d => plazo(d),
            ayuda: 'Urgente si quedaban menos de 5 días hábiles al subirla: 24 horas hábiles. Si no, al menos 5 días hábiles antes de la fecha límite (los números están en Parámetros).' },
          { etiqueta: 'Aviso de plazo', visible: d => !!d.avisar_desde, valor: d => (d.avisada ? `Enviado el ${dmyh(d.avisada)}` : `El ${dmy(d.avisar_desde)}`) },
          { etiqueta: 'Lo que dice la denuncia', visible: d => !!d.hecho, valor: d => d.hecho, ancho: 'sm:col-span-2' },
          { etiqueta: 'Subida', valor: d => quien(d.creado, d.subida_por_nombre) },
        ] },
        { titulo: 'El PDF de la multa', icono: 'fa-paperclip', pinta: (d, hueco) => {
          hueco.className = '';
          Adjuntos.montar(hueco, { tipo: 'multa', dueno: d.id, titulo: 'La notificación de la multa',
            puedeAdjuntar: d.puede.gestionar && d.estado !== 'anulada', puedeQuitar: d.puede.gestionar && d.estado !== 'anulada' });
        } },
        { titulo: 'Quién llevaba el coche', icono: 'fa-magnifying-glass', visible: d => !!d.sugerencia, pinta: (d, hueco) => {
          hueco.className = 'p-5 space-y-3 text-sm';
          const s = d.sugerencia;
          const t = s.turno || {};
          const cab = s.dudosa
            ? `<p>${etiqueta('Dudosa', 'warn')} ${esc(s.motivo || '')}</p>`
            : `<p>${etiqueta('Propuesta', 'green')} <b>${esc(s.propuesto.nombre)}</b></p>`;
          const cands = (s.candidatos || []).length
            ? `<ul class="space-y-2">${s.candidatos.map(c => `<li><b>${esc(c.nombre)}</b>
                <ul class="mt-0.5 space-y-0.5 text-xs text-telecab-muted">${c.fuentes.map(f => `<li><span class="font-semibold text-telecab-text">${esc(FUENTE[f.fuente] || f.fuente)}:</span> ${esc(f.texto)}</li>`).join('')}</ul></li>`).join('')}</ul>`
            : '<p class="text-telecab-muted">Ninguna fuente tiene a nadie con este coche a esa hora.</p>';
          const tit = s.titular ? `<p class="text-xs"><b>Titular por descarte:</b> ${esc(s.titular.nombre)}. ${esc(s.titular.texto)}</p>`
            : '<p class="text-xs text-telecab-muted">Sin titular por descarte: el cuadrante no tiene a una sola persona en ese turno.</p>';
          const notas = (s.notas || []).length ? `<ul class="text-xs text-telecab-muted list-disc pl-5">${s.notas.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : '';
          // Todo lo demás (puertas, Mapon, quién lo tuvo antes…), en «¿Quién tenía el coche?», con su llave.
          const inf = String(d.infraccion || '').replace('T', ' ');
          const mas = P.coche && inf.length >= 16
            ? `<p class="text-xs"><a class="text-telecab-gold underline" href="/quien-tenia-el-coche?matricula=${encodeURIComponent(d.matricula)}&fecha=${encodeURIComponent(inf.slice(0, 10))}&hora=${encodeURIComponent(inf.slice(11, 16))}">
                <i class="fa-solid fa-car-side" aria-hidden="true"></i> Ver todo lo que se sabe de este coche a esa hora</a></p>` : '';
          hueco.innerHTML = `${cab}
            <p class="text-xs text-telecab-muted">Turno de ${t.turno === 'dia' ? 'día' : 'noche'} del ${esc(dmy(t.dia))}${t.cambio ? `, a ${t.minutosAlCambio} min del relevo de las ${esc(t.cambioA)}` : ''}. Calculada el ${esc(dmyh((s.calculada || '').replace('T', ' ')))}.</p>
            ${cands}${tit}${notas}${mas}`;
        } },
        { titulo: 'La resolución', icono: 'fa-scale-balanced', visible: d => ['escalada', 'atribuida', 'anulada'].includes(d.estado), campos: [
          { etiqueta: 'Conductor', visible: d => !!d.conductor, html: true,
            valor: d => `${esc(d.conductor)} · <a class="underline" href="/plantilla#${encodeURIComponent(d.conductor_id)}">Abrir en Plantilla</a>` },
          { etiqueta: 'Cómo', visible: d => !!d.resultado, valor: d => RESULTADOS[d.resultado] || d.resultado },
          { etiqueta: 'Evidencia', visible: d => !!d.evidencia, valor: d => d.evidencia, ancho: 'sm:col-span-2' },
          { etiqueta: 'Atribuida', visible: d => !!d.atribuida, valor: d => quien(d.atribuida, d.atribuida_por_nombre) },
          { etiqueta: 'Escalada', visible: d => !!d.escalada, valor: d => quien(d.escalada, d.escalada_por_nombre) },
          { etiqueta: 'Por qué se escaló', visible: d => !!d.escalada_motivo, valor: d => d.escalada_motivo, ancho: 'sm:col-span-2' },
          { etiqueta: 'Resuelta en plazo', visible: d => d.en_plazo !== null && d.en_plazo !== undefined, html: true,
            valor: d => (d.en_plazo ? etiqueta('Sí', 'green') : etiqueta('No', 'red')) },
          { etiqueta: 'Anulada', visible: d => !!d.anulada, valor: d => `${quien(d.anulada, d.anulada_por_nombre)}: ${d.anulada_motivo || ''}`, ancho: 'sm:col-span-2' },
        ] },
        { titulo: 'Sus otras multas', icono: 'fa-clock-rotate-left', visible: d => (d.otras || []).length > 0, pinta: (d, hueco) => {
          hueco.className = 'p-5 text-sm';
          hueco.innerHTML = `<ul class="space-y-1">${d.otras.map(o => `<li><a class="underline" href="/multas#${encodeURIComponent(o.id)}">${esc(dmyh(o.infraccion))}</a>
            · ${esc(o.organismo)} · ${esc(o.expediente)} · ${esc(eur(o.importe))}</li>`).join('')}</ul>`;
        } },
      ],
    },
  });

  async function post(d, que, cuerpo, aviso) {
    return Api.post(`/multas/api/multa/${encodeURIComponent(d.id)}/${que}`, cuerpo || {}, { aviso: aviso || 'No se ha podido hacer', bloquea: true });
  }

  async function atribuir(d, lst) {
    let cat;
    try { cat = await Api.get('/multas/api/personas'); }
    catch (e) { return Dialogo.aviso({ titulo: 'No se pudo cargar', texto: e.message, tono: 'error' }); }
    const s = d.sugerencia || {};
    const ids = new Set((s.candidatos || []).map(c => c.conductorId));
    // Los candidatos del ERP, arriba; luego todos.
    const opciones = [
      ...(s.candidatos || []).map(c => ({ valor: c.conductorId, texto: `${c.nombre} · ${c.fuentes.map(f => FUENTE[f.fuente] || f.fuente).join(', ')}` })),
      ...cat.personas.filter(p => !ids.has(p.id)).map(p => ({ valor: p.id, texto: `${p.nombre}${p.alta ? '' : ' (de baja)'}` })),
    ];
    const propuesto = s.propuesto ? s.propuesto.conductorId : null;
    const v = await Dialogo.formulario(d.estado === 'escalada' ? 'Elegir al conductor' : 'Identificar al conductor', [
      { id: 'conductorId', etiqueta: 'Quién llevaba el coche', tipo: 'opciones', obligatorio: true, opciones,
        valor: propuesto || undefined, buscador: { marcador: 'Buscar…', tope: 12 } },
      { id: 'evidencia', etiqueta: 'Evidencia (opcional si es un candidato del ERP)', tipo: 'texto-largo', max: 2000,
        ayuda: 'Si eliges a alguien que el ERP no propuso, di por qué es esa persona.' },
    ], { textoBoton: 'Atribuir', nota: 'Queda en su historial (número e importe). No se le descuenta nada.', ancho: 'max-w-xl' });
    if (!v || !v.conductorId) return;
    const r = await post(d, 'atribuir', { conductorId: v.conductorId.valor || v.conductorId, evidencia: v.evidencia });
    if (r) { Dialogo.hecho(`Atribuida a ${r.conductor}`); await lst.recargar(); }
  }

  async function escalar(d, lst) {
    const v = await Dialogo.formulario('Escalar la multa', [
      { id: 'motivo', etiqueta: 'Por qué no se puede identificar', tipo: 'texto-largo', obligatorio: true, minimo: 5, max: 2000 },
    ], { textoBoton: 'Escalar', nota: 'Le llega en su tablero a quien decide las escaladas. Si alguien más tiene que saberlo y no tiene usuario, avísale por correo.' });
    if (v && await post(d, 'escalar', { motivo: v.motivo })) { Dialogo.hecho('Escalada'); await lst.recargar(); }
  }

  async function descarte(d, lst) {
    const t = d.sugerencia.titular;
    const v = await Dialogo.formulario('Atribuir por descarte', [
      { id: 'nota', etiqueta: 'Nota (opcional)', tipo: 'texto-largo', max: 2000 },
    ], { textoBoton: 'Atribuir', nota: `Se atribuye al titular del coche en ese turno: ${t.nombre}. ${t.texto} La evidencia queda guardada.` });
    if (!v) return;
    const r = await post(d, 'descarte', { nota: v.nota });
    if (r) { Dialogo.hecho(`Atribuida a ${r.conductor}`); await lst.recargar(); }
  }

  async function recalcular(d, lst) {
    const r = await post(d, 'recalcular', {});
    if (r) { Dialogo.hecho(r.dudosa ? 'Calculada otra vez: sigue dudosa' : 'Calculada otra vez: hay propuesta'); await lst.recargar(); lst.abrir(d.id); }
  }

  async function anular(d, lst) {
    const v = await Dialogo.formulario('Anular la multa', [{ id: 'motivo', etiqueta: 'Por qué se anula', tipo: 'texto-largo', obligatorio: true, minimo: 3, max: 2000 }],
      { textoBoton: 'Anular', nota: 'No se borra: queda anulada con su motivo.' });
    if (v && await post(d, 'anular', { motivo: v.motivo })) { Dialogo.hecho('Anulada'); await lst.recargar(); }
  }

  async function nueva(lst) {
    const v = await Dialogo.formulario('Subir una multa', [
      { id: 'organismo', etiqueta: 'Organismo', tipo: 'texto', obligatorio: true, max: 120, marcador: 'DGT, Ayuntamiento de Madrid…' },
      { id: 'expediente', etiqueta: 'Número de expediente', tipo: 'texto', obligatorio: true, max: 60 },
      { id: 'matricula', etiqueta: 'Matrícula', tipo: 'texto', obligatorio: true, max: 15 },
      { id: 'fecha', etiqueta: 'Día de la infracción', tipo: 'fecha', obligatorio: true },
      { id: 'hora', etiqueta: 'Hora de la infracción', tipo: 'texto', obligatorio: true, marcador: 'hh:mm' },
      { id: 'importe', etiqueta: 'Importe (€)', tipo: 'texto', obligatorio: true, marcador: '200,00' },
      { id: 'limite', etiqueta: 'Fecha límite para identificar al conductor', tipo: 'fecha', obligatorio: true },
      { id: 'hecho', etiqueta: 'Lo que dice la denuncia (opcional)', tipo: 'texto-largo', max: 2000 },
      { id: 'pdf', etiqueta: 'El PDF de la multa', tipo: 'ficheros', ayuda: 'La notificación tal como llegó. También se puede subir después, en su ficha.' },
    ], { textoBoton: 'Subir', nota: 'Al subirla, el ERP calcula el plazo y propone el conductor.', ancho: 'max-w-xl' });
    if (!v) return;
    const r = await Api.post('/multas/api/multa', {
      organismo: v.organismo, expediente: v.expediente, matricula: v.matricula, fecha: v.fecha, hora: v.hora,
      importe: v.importe, limite: v.limite, hecho: v.hecho,
    }, { aviso: 'No se ha podido subir', bloquea: true });
    if (!r) return;
    for (const fichero of v.pdf || []) {
      try { await Adjuntos.subir({ tipo: 'multa', dueno: r.id, fichero }); }
      catch (e) { Dialogo.aviso({ titulo: 'El PDF no se subió', texto: `${fichero.name}: ${e.message}. Súbelo desde su ficha.`, tono: 'aviso' }); }
    }
    const extra = [r.urgente ? 'Es urgente: 24 horas hábiles para resolverla.' : '', r.sinCoche ? 'Esa matrícula no está en la flota.' : '',
      r.deBaja ? 'Ese coche está dado de baja: el cuadrante puede no tenerlo.' : ''].filter(Boolean).join(' ');
    if (extra) await Dialogo.aviso({ titulo: 'Multa subida', texto: extra, tono: r.urgente ? 'aviso' : 'info' });
    else Dialogo.hecho(r.dudosa ? 'Subida: la sugerencia es dudosa' : 'Subida, con conductor propuesto');
    await lst.recargar();
    lst.abrir(r.id);
  }
})();
