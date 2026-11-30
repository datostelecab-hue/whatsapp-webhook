// modules/Administracion/vistas/caja.ejs — la caja (ítem 12, db/314, 30/11/2026).
//
// Cada lunes se cuenta la caja, billete a billete, y se compara con lo que dice
// el ERP: RECAUDADO (cobrado en mano desde el último conteo), ATESORADO (lo que
// debería haber en el cajón) y DISPONIBLE (atesorado menos el fondo de cambio).
// Lo firma otra persona; si esa persona recibió efectivo esa semana, firma
// también un testigo. El arqueo mensual lleva la validación de Angie. Cualquier
// diferencia crea una tarea de investigación y un aviso urgente.

(function () {
  const { puede: PUEDE } = Casa.datos();
  const P = PUEDE || {};
  const { esc, etiqueta } = Listado.fmt;
  let ESTADOS = {}, TIPOS = {}, DEN = [], AHORA = null;
  const est = a => ESTADOS[a.estado] || { etiqueta: a.estado, tono: 'muted' };
  const dmy = iso => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
  const dmyh = s => (s ? `${dmy(s.slice(0, 10))} ${s.slice(11, 16)}` : '');
  const eur = n => Number(n || 0).toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const etDen = c => (c >= 100 ? `${c / 100} €` : `0,${String(c).padStart(2, '0')} €`);
  const dif = n => (Math.abs(n) < 0.005 ? etiqueta('Cuadra', 'green') : etiqueta(`${n > 0 ? 'Sobran' : 'Faltan'} ${eur(Math.abs(n))}`, 'red'));
  const falta = a => {
    if (a.estado !== 'contado') return '';
    if (a.tipo === 'mensual') return 'Falta la validación';
    const f = [];
    if (!a.firmado_el) f.push('la firma');
    if (a.requiere_testigo && !a.testigo) f.push('el testigo');
    return f.length ? `Falta ${f.join(' y ')}` : '';
  };

  Listado.montar({
    raiz: '#modulo',
    titulo: 'Caja',
    icono: 'fa-cash-register',
    clave: 'id',
    origen: '/caja/api/lista',
    vacio: 'Todavía no se ha contado la caja.',
    buscar: { texto: 'Buscar…', campos: ['contado_por_nombre', 'firmado_por_nombre', 'nota'] },

    subtitulo: (v, t) => (v.length === t.length ? `${t.length} conteos` : `${v.length} de ${t.length} conteos`),

    cifras: (filas, extra) => {
      if (extra && extra.estados) ESTADOS = extra.estados;
      if (extra && extra.tipos) TIPOS = extra.tipos;
      if (extra && extra.denominaciones) DEN = extra.denominaciones;
      if (extra && extra.ahora) AHORA = extra.ahora;
      const a = AHORA || {};
      return [
        { valor: eur(a.atesorado), etiqueta: 'atesorado: lo que debería haber en el cajón', tono: 'gold' },
        { valor: eur(a.recaudado), etiqueta: `recaudado desde el último conteo (${a.cobros || 0} cobros)` },
        { valor: eur(a.disponible), etiqueta: `disponible (fondo de cambio: ${eur(a.fondo)})` },
        { valor: filas.filter(f => f.estado === 'contado').length, etiqueta: 'por firmar', tono: 'warn', filtro: { id: 'estado', valor: 'contado' } },
      ];
    },

    nota: (filas, extra) => [
      ...(extra && extra.sinTabla ? [{ tono: 'aviso', icono: 'fa-database', texto: 'Falta aplicar la migración db/314 en Migraciones.' }] : []),
      { icono: 'fa-circle-info', texto: 'Cada lunes se cuenta la caja y se compara con el ERP; lo firma otra persona y, si esa persona recibió efectivo esa semana, también un testigo. Cualquier diferencia crea una tarea de investigación y un aviso urgente.' },
    ],

    filtros: [
      { id: 'estado', etiqueta: 'Estado', campo: 'estado', textoTodos: 'Cualquier estado',
        opciones: () => Object.entries(ESTADOS).map(([valor, e]) => ({ valor, texto: e.etiqueta })) },
      { id: 'tipo', etiqueta: 'Tipo', campo: 'tipo', textoTodos: 'Los dos',
        opciones: () => Object.entries(TIPOS).map(([valor, t]) => ({ valor, texto: t })) },
      { id: 'cuadra', etiqueta: 'Diferencia', textoTodos: 'Todos',
        opciones: () => [{ valor: 'no', texto: 'No cuadra' }, { valor: 'si', texto: 'Cuadra' }],
        pasa: (f, v) => (v === 'no' ? Math.abs(f.diferencia) >= 0.005 : Math.abs(f.diferencia) < 0.005) },
    ],

    acciones: [
      ...(P.contar ? [{ texto: 'Contar la caja', icono: 'fa-coins', onClick: lst => contar(lst, 'semanal') }] : []),
      ...(P.firmar ? [{ texto: 'Arqueo mensual', icono: 'fa-calendar-check', onClick: lst => contar(lst, 'mensual') }] : []),
    ],

    columnas: [
      { titulo: 'Día', campo: 'fecha', clase: 'whitespace-nowrap tabular-nums', pinta: (v, f) => `${esc(dmy(v))}<span class="block text-xs text-telecab-muted">${esc(TIPOS[f.tipo] || f.tipo)}</span>` },
      { titulo: 'Contado', campo: 'contado', clase: 'text-right tabular-nums whitespace-nowrap', pinta: v => esc(eur(v)) },
      { titulo: 'El ERP decía', campo: 'atesorado', clase: 'text-right tabular-nums whitespace-nowrap', pinta: v => esc(eur(v)) },
      { titulo: 'Diferencia', campo: 'diferencia', clase: 'whitespace-nowrap', pinta: v => dif(v) },
      { titulo: 'Contó', campo: 'contado_por_nombre' },
      { titulo: 'Estado', valor: f => est(f).etiqueta,
        pinta: (v, f) => etiqueta(v, est(f).tono) + (falta(f) ? `<span class="block text-xs text-telecab-warn">${esc(falta(f))}</span>` : '') },
    ],

    detalle: {
      origen: id => `/caja/api/arqueo/${encodeURIComponent(id)}`,
      titulo: d => `${TIPOS[d.tipo] || d.tipo} del ${dmy(d.fecha)}`,
      subtitulo: d => `Contado ${eur(d.contado)} · el ERP decía ${eur(d.atesorado)}`,
      acciones: [
        { texto: 'Firmar', icono: 'fa-signature', principal: true,
          visible: d => d.puede.firmar && d.tipo === 'semanal' && d.estado === 'contado' && !d.firmado_el, onClick: (d, l) => accion(d, l, 'firmar', {}, 'Firmado') },
        { texto: 'Firmar como testigo', icono: 'fa-user-shield', principal: true,
          visible: d => d.puede.testigo && d.requiere_testigo && !d.testigo && d.estado === 'contado', onClick: (d, l) => accion(d, l, 'testigo', {}, 'Firmado como testigo') },
        { texto: 'Apuntar un testigo sin usuario', icono: 'fa-pen',
          visible: d => (d.puede.contar || d.puede.firmar) && d.requiere_testigo && !d.testigo && d.estado === 'contado', onClick: (d, l) => externo(d, l, 'testigo') },
        { texto: 'Registrar la validación', icono: 'fa-check-double', principal: true,
          visible: d => d.puede.firmar && d.tipo === 'mensual' && d.estado === 'contado', onClick: (d, l) => externo(d, l, 'validar') },
        { texto: 'Anular', icono: 'fa-ban', visible: d => (d.puede.contar || d.puede.firmar) && d.estado !== 'anulado', onClick: (d, l) => anular(d, l) },
      ],
      bloques: [
        { titulo: 'El conteo', icono: 'fa-coins', campos: [
          { etiqueta: 'Estado', html: true, valor: d => etiqueta(est(d).etiqueta, est(d).tono) + (falta(d) ? ` <span class="text-xs text-telecab-warn">${esc(falta(d))}</span>` : '') },
          { etiqueta: 'Contado', valor: d => eur(d.contado) },
          { etiqueta: 'Diferencia', html: true, valor: d => dif(d.diferencia) },
          { etiqueta: 'Atesorado (lo que debería haber)', valor: d => eur(d.atesorado) },
          { etiqueta: 'Recaudado desde el conteo anterior', valor: d => eur(d.recaudado) },
          { etiqueta: 'Disponible', valor: d => `${eur(d.disponible)} (fondo de cambio: ${eur(d.fondo)})` },
          { etiqueta: 'Contó', valor: d => `${d.contado_por_nombre || ''} · ${dmyh(d.contado_el)}` },
          { etiqueta: 'Nota', visible: d => !!d.nota, valor: d => d.nota, ancho: 'sm:col-span-2' },
        ] },
        { titulo: 'El recuento', icono: 'fa-money-bill-wave', visible: d => !!d.desglose && Object.keys(d.desglose).length > 0, pinta: (d, hueco) => {
          hueco.className = 'p-5 text-sm';
          const filas = Object.entries(d.desglose).map(([c, n]) => ({ c: Number(c), n: Number(n) })).sort((a, b) => b.c - a.c);
          hueco.innerHTML = `<ul class="grid grid-cols-2 sm:grid-cols-3 gap-1 tabular-nums">${filas.map(f => `<li>${f.n} × ${esc(etDen(f.c))} = <b>${esc(eur((f.c * f.n) / 100))}</b></li>`).join('')}</ul>`;
        } },
        { titulo: 'Las firmas', icono: 'fa-signature', campos: [
          { etiqueta: 'Firma', visible: d => d.tipo === 'semanal', valor: d => (d.firmado_el ? `${d.firmado_por_nombre || ''} · ${dmyh(d.firmado_el)}` : 'Pendiente') },
          { etiqueta: 'Testigo', visible: d => d.tipo === 'semanal',
            valor: d => (!d.requiere_testigo ? 'No hace falta: quien firma no recibió efectivo esa semana'
              : d.testigo ? `${d.testigo}${d.testigo_externo ? ' (sin usuario: apuntado en el ERP)' : ''} · ${dmyh(d.testigo_el)}` : 'Pendiente: quien firma recibió efectivo esa semana') },
          { etiqueta: 'Validación', visible: d => d.tipo === 'mensual',
            valor: d => (d.validado_externo ? `${d.validado_externo} · ${dmyh(d.validado_el)} (apuntada por ${d.validado_apuntado_por_nombre || '—'})` : 'Pendiente') },
          { etiqueta: 'Anulado', visible: d => !!d.anulado_el, valor: d => `${d.anulado_por_nombre || ''} · ${dmyh(d.anulado_el)}: ${d.anulado_motivo || ''}`, ancho: 'sm:col-span-2' },
        ] },
      ],
    },
  });

  async function post(d, que, cuerpo) {
    return Api.post(`/caja/api/arqueo/${encodeURIComponent(d.id)}/${que}`, cuerpo || {}, { aviso: 'No se ha podido hacer', bloquea: true });
  }
  async function accion(d, lst, que, cuerpo, hecho) {
    const r = await post(d, que, cuerpo);
    if (r) { Dialogo.hecho(r.estado === 'firmado' ? `${hecho}: conteo completo` : `${hecho}${r.faltaTestigo ? ': falta el testigo' : ''}`); await lst.recargar(); }
  }

  async function externo(d, lst, que) {
    const v = await Dialogo.formulario(que === 'validar' ? 'La validación del arqueo mensual' : 'Un testigo sin usuario', [
      { id: 'externo', etiqueta: 'Quién firma', tipo: 'texto', obligatorio: true, max: 80, marcador: 'Su nombre' },
      { id: 'nota', etiqueta: 'Nota (opcional)', tipo: 'texto-largo', max: 500 },
    ], { textoBoton: 'Apuntar', nota: 'No tiene usuario en el ERP: queda apuntado con tu nombre y la hora.' });
    if (!v) return;
    const r = await post(d, que, { externo: v.externo, nota: v.nota });
    if (r) { Dialogo.hecho(r.estado === 'firmado' ? 'Apuntado: conteo completo' : 'Apuntado'); await lst.recargar(); }
  }

  async function anular(d, lst) {
    const v = await Dialogo.formulario('Anular el conteo', [{ id: 'motivo', etiqueta: 'Por qué se anula', tipo: 'texto-largo', obligatorio: true, minimo: 3, max: 2000 }],
      { textoBoton: 'Anular', nota: 'No se borra: queda anulado con su motivo y se puede volver a contar.' });
    if (v && await post(d, 'anular', { motivo: v.motivo })) { Dialogo.hecho('Anulado'); await lst.recargar(); }
  }

  async function contar(lst, tipo) {
    const a = AHORA || {};
    const v = await Dialogo.formulario(tipo === 'mensual' ? 'Arqueo mensual' : 'Contar la caja', [
      ...DEN.map(c => ({ id: `d${c}`, etiqueta: etDen(c), tipo: 'texto', marcador: '0' })),
      { id: 'nota', etiqueta: 'Nota (opcional)', tipo: 'texto-largo', max: 2000 },
    ], { textoBoton: 'Guardar el conteo', ancho: 'max-w-2xl',
      nota: `Cuántos billetes y monedas de cada hay en el cajón. El ERP dice ahora ${eur(a.atesorado)}; si no cuadra al céntimo, se crea la tarea de investigación y el aviso.` });
    if (!v) return;
    const desglose = {};
    for (const c of DEN) {
      const n = Number(String(v[`d${c}`] || '').trim() || 0);
      if (!Number.isInteger(n) || n < 0) return Dialogo.aviso({ titulo: 'Revisa el recuento', texto: `«${etDen(c)}» tiene que ser un número entero.`, tono: 'aviso' });
      if (n) desglose[String(c)] = n;
    }
    const r = await Api.post('/caja/api/arqueo', { tipo, desglose, nota: v.nota }, { aviso: 'No se ha podido guardar', bloquea: true });
    if (!r) return;
    if (Math.abs(r.diferencia) >= 0.005) {
      await Dialogo.aviso({ titulo: 'La caja no cuadra', tono: 'aviso',
        texto: `Contado ${eur(r.contado)} y el ERP decía ${eur(r.atesorado)}: ${r.diferencia > 0 ? 'sobran' : 'faltan'} ${eur(Math.abs(r.diferencia))}. Tienes la tarea de investigarlo en tu tablero, y le ha llegado un aviso urgente a quien firma la caja.` });
    } else Dialogo.hecho(`Cuadra: ${eur(r.contado)}${r.requiereTestigo ? '. Hará falta testigo' : ''}`);
    await lst.recargar();
    lst.abrir(r.id);
  }
})();
