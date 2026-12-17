// ============================================================
// DIÁLOGOS — avisar, confirmar y elegir, con la cara del sistema
// ============================================================
// Sustituye a `alert()` y `confirm()`, que son los del navegador: salen con el
// dominio arriba ("serverdeprueba-q2wq.onrender.com dice"), no se pueden
// maquetar y no distinguen un aviso de un error de una pregunta.
//
//   await Dialogo.aviso({ titulo, texto, tono })                  → nada
//   await Dialogo.confirmar({ titulo, texto, si, no, tono })      → true / false
//         (con tono 'peligro', Enter cancela; enterCancela: true, con cualquier tono)
//   await Dialogo.elegir({ titulo, texto, opciones })             → el valor elegido, o null
//
// Los tres devuelven una promesa. Es la diferencia importante con `confirm()`,
// que bloquea el navegador entero: aquí se espera con `await`.
//
// `window.alert` se sustituye por el de aquí al cargar. `confirm` NO: devuelve
// un booleano de forma síncrona y ninguna ventana bonita puede hacer eso, así
// que cada llamada hay que convertirla a mano.

(function (global) {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g,
    c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // Cada tono trae su color y su icono. Es lo que hace que un error no se lea
  // igual que una confirmación.
  const TONOS = {
    info:     { color: 'gold',  icono: 'fa-circle-info' },
    ok:       { color: 'green', icono: 'fa-circle-check' },
    aviso:    { color: 'warn',  icono: 'fa-triangle-exclamation' },
    error:    { color: 'red',   icono: 'fa-circle-exclamation' },
    pregunta: { color: 'gold',  icono: 'fa-circle-question' },
    peligro:  { color: 'red',   icono: 'fa-triangle-exclamation' },
  };

  let abierto = null;   // solo uno a la vez: dos ventanas encima no se leen

  /**
   * El diálogo de verdad. Todo lo demás son atajos sobre esto.
   *
   * `opciones` = [{ texto, valor, tono, principal }]. La última es la que se
   * dispara con Enter; Escape y el fondo devuelven `valorAlCerrar`.
   */
  function abrir({ titulo, texto, html, tono = 'info', opciones = [], valorAlCerrar = null, ancho = 'max-w-md' }) {
    if (abierto) { abierto.cerrar(null); }

    return new Promise(resolver => {
      const t = TONOS[tono] || TONOS.info;
      const fondo = document.createElement('div');
      fondo.className = 'dialogo fixed inset-0 z-[120] flex items-center justify-center p-4 ' +
                        'bg-black/60 backdrop-blur-sm';
      // LA CAJA NO PUEDE PASAR DE LA PANTALLA.
      //
      // Sin tope, un diálogo largo —el historial de llamadas de alguien, con
      // diecisiete— crecía por debajo del borde y los botones se quedaban fuera:
      // había que ALEJAR el navegador al 75 % para poder leerlo y darle a
      // "Entendido". Un aviso que obliga a cambiar el zoom del navegador no es
      // un aviso, es un problema.
      //
      // Se capa al 90 % del alto, la caja pasa a ser una columna y lo que crece
      // —el contenido— es lo que lleva la barra. Los botones se quedan abajo,
      // siempre visibles, que es lo que hace que el diálogo se pueda cerrar.
      // El `min-h-0` hace falta: sin él, un hijo de un flex no se deja encoger
      // por debajo de su contenido y la barra no aparece nunca.
      fondo.innerHTML = `
        <div class="dialogo-caja bg-telecab-card border border-telecab-border rounded-2xl shadow-soft
                    w-full ${ancho} max-h-[90vh] flex flex-col" role="alertdialog" aria-modal="true">
          <div class="p-5 flex gap-4 min-h-0 overflow-y-auto">
            <span class="shrink-0 w-10 h-10 rounded-xl flex items-center justify-center
                         bg-telecab-${t.color}/15 text-telecab-${t.color}">
              <i class="fa-solid ${t.icono}"></i>
            </span>
            <div class="min-w-0 flex-1">
              ${titulo ? `<h3 class="font-bold text-base leading-snug">${esc(titulo)}</h3>` : ''}
              <div class="text-sm text-telecab-text/85 mt-1 space-y-2">${html || esc(texto || '').replace(/\n/g, '<br>')}</div>
            </div>
          </div>
          <div class="px-5 pb-5 pt-2 shrink-0 flex flex-wrap items-center justify-end gap-2" data-botones></div>
        </div>`;

      const caja = fondo.querySelector('.dialogo-caja');
      const barra = fondo.querySelector('[data-botones]');

      const cerrar = valor => {
        if (abierto !== ficha) return;
        abierto = null;
        document.removeEventListener('keydown', alTeclado);
        fondo.classList.add('dialogo-saliendo');
        // Se espera a la animación para que no desaparezca de golpe.
        setTimeout(() => fondo.remove(), 120);
        resolver(valor);
      };
      const ficha = { cerrar };
      abierto = ficha;

      // ENTER Y EL FOCO. Van a la opción pedida para Enter (`porEnter`, ver
      // `enterCancela` en confirmar), si no a la principal, si no a la última.
      // SALVO QUE ESA SEA ROJA (03/11/2026, Camilo: «aplícalo a todos los
      // diálogos en rojo»): lo que no tiene vuelta atrás —dar de baja, borrar,
      // cerrar sesiones— no se acepta con Enter por reflejo. Entonces van a la
      // salida segura: la que da lo mismo que cerrar («Cancelar»), o la primera
      // que no sea roja. El botón rojo sigue ahí; hay que pulsarlo.
      const esRoja = o => (TONOS[o.tono] || {}).color === 'red';
      let paraEnter = opciones.find(x => x.porEnter)
        || opciones.find(x => x.principal) || opciones[opciones.length - 1];
      if (paraEnter && esRoja(paraEnter)) {
        paraEnter = opciones.find(x => x.valor === valorAlCerrar && !esRoja(x))
          || opciones.find(x => !esRoja(x)) || null;
      }
      opciones.forEach(o => {
        const tn = TONOS[o.tono] || null;
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'px-4 py-2 rounded-xl text-sm font-semibold transition ' + (
          o.principal
            ? (tn && tn.color !== 'gold'
                ? `bg-telecab-${tn.color}/10 text-telecab-${tn.color} border border-telecab-${tn.color}/40 hover:bg-telecab-${tn.color}/20`
                : 'bg-telecab-gold text-telecab-dark hover:bg-telecab-gold-soft shadow-gold')
            : 'bg-telecab-card2 border border-telecab-border text-telecab-text hover:border-telecab-gold/40');
        b.textContent = o.texto;
        b.addEventListener('click', () => cerrar(o.valor));
        if (o === paraEnter) b.dataset.principal = '1';
        barra.appendChild(b);
      });

      const alTeclado = e => {
        if (e.key === 'Escape') { e.preventDefault(); cerrar(valorAlCerrar); }
        if (e.key === 'Enter' && !e.shiftKey) {
          const p = barra.querySelector('[data-principal]');
          if (p) { e.preventDefault(); p.click(); }
        }
      };
      document.addEventListener('keydown', alTeclado);
      // Pinchar fuera cierra, pero no si se pincha dentro de la caja.
      fondo.addEventListener('mousedown', e => { if (e.target === fondo) cerrar(valorAlCerrar); });

      document.body.appendChild(fondo);
      const p = barra.querySelector('[data-principal]') || barra.querySelector('button');
      if (p) p.focus();
    });
  }

  /** Un aviso: solo informa. Sustituye a `alert()`. */
  const aviso = o => {
    const c = typeof o === 'string' ? { texto: o } : (o || {});
    return abrir({
      tono: 'info', ...c,
      opciones: [{ texto: c.boton || 'Entendido', valor: true, principal: true }],
      valorAlCerrar: true,
    });
  };

  /**
   * Una pregunta de sí o no. Sustituye a `confirm()`, pero con `await`.
   *
   * Con `tono: 'peligro'` el botón sale en rojo y Enter va SOLO a «Cancelar»
   * (ver abrir). `enterCancela: true` hace lo mismo con cualquier otro tono,
   * para lo que no tiene vuelta atrás aunque no se pinte en rojo.
   */
  const confirmar = o => {
    const c = typeof o === 'string' ? { texto: o } : (o || {});
    return abrir({
      tono: 'pregunta', ...c,
      opciones: [
        { texto: c.no || 'Cancelar', valor: false, porEnter: !!c.enterCancela },
        { texto: c.si || 'Aceptar', valor: true, principal: true, tono: c.tono },
      ],
      valorAlCerrar: false,
    });
  };

  /** Varias salidas, no solo sí o no. Devuelve el valor elegido, o null. */
  const elegir = o => abrir({ tono: 'pregunta', valorAlCerrar: null, ...(o || {}) });


  // ── Formulario en una ventana ───────────────────────────────────────────
  //
  // Estaba escrito dentro de la pantalla de Plantilla. En cuanto una segunda
  // pantalla necesito lo mismo quedaba claro que no era suyo: pedir unos datos
  // y devolverlos es de aqui.
  //
  // `campos` = [{ id, etiqueta, tipo: 'texto'|'fecha'|'lista'|'opciones'|'semana'|'texto-largo'|'horas',
  //               opciones, valor, ayuda, grupo, obligatorio, marcador, minimo }]
  //
  // `minimo` (en 'texto' y 'texto-largo'): cuántas letras como poco. Si no
  // llega, la ventana se queda abierta y lo dice, con lo escrito: un motivo de
  // dos letras que el servidor iba a rechazar ya no se pierde (16/11/2026).
  //
  // 'semana' son los siete días (L…D) para marcar: devuelve [1…7]; `exactos: 2`
  // obliga a marcar justo esos (los dos que libra en unas vacaciones de la
  // oficina) y `entre: [2, 6]`, entre esas cifras (los de un conductor, 17/12/2026).
  //
  // 'horas' son dos casillas, horas y minutos (horasMin.js): `minutos` es lo que
  // trae puesto (o `valor` en horas decimales) y devuelve las horas en decimal
  // como cadena, '' si se deja en blanco.
  //
  // 'lista' es el <select> del navegador y 'opciones' es el selector de la casa.
  // Con muchas opciones, 'opciones' admite ademas
  // `buscador: { marcador, tope }`: pinta un filtro, ensena como mucho `tope`
  // (10 por defecto) y dice cuantas quedan fuera.
  // Devuelve los valores, o null si se cancela.

  const DIAS = ['', 'L', 'M', 'X', 'J', 'V', 'S', 'D'];
  // El nombre de cada botón: el día entero, y siempre con la letra que se ve
  // dentro (quien maneja la pantalla por voz dice «pulsa X»).
  const DIA_LARGO = ['', 'Lunes', 'Martes', 'Miércoles (X)', 'Jueves', 'Viernes', 'Sábado', 'Domingo'];
  // Los tipos de campo que son varios controles juntos: su etiqueta no puede
  // llevar `for` y nombra al grupo entero.
  const COMPUESTOS = ['lista', 'opciones', 'items', 'semana', 'horas', 'ficheros'];

  /** dd/mm/aaaa → aaaa-mm-dd, que es lo que entiende la base. */
  const aISO = v => {
    const m = String(v || '').match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    return m ? `${m[3]}-${m[2]}-${m[1]}` : (v || null);
  };

  /**
   * Ventana pequeña para pedir unos datos. Se usa para todas las acciones de la
   * ficha en vez de repetir el mismo modal seis veces.
   *
   * `campos` = [{ id, etiqueta, tipo: 'texto'|'fecha'|'lista'|'semana'|'ficheros', opciones, valor, ayuda }]
   *
   * 'ficheros' (18/11/2026): elegir uno o varios ficheros (o soltarlos encima).
   * Devuelve la lista de File, sin subir: los sube la pantalla, que sabe a
   * dónde (Adjuntos.subir). Con `obligatorio`, sin ninguno no se cierra.
   * `accept` como en el <input>; `multiple: false` para uno solo.
   * Devuelve los valores, o null si se cancela.
   *
   * `textoCancelar`: el botón de cerrar dice «Cancelar», salvo que la acción ya
   * se llame así («Cancelar la baja» al lado de «Cancelar» no se entiende).
   */
  function formulario(titulo, campos, { textoBoton = 'Guardar', textoCancelar = 'Cancelar', nota, ancho = 'max-w-md', columnas = 1 } = {}) {
    return new Promise(resolver => {
      const fondo = document.createElement('div');
      fondo.className = 'fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto bg-black/60 backdrop-blur-sm';
      // Para quien esté debajo (el Panel lateral): con un formulario abierto, Escape es suyo.
      fondo.setAttribute('data-formulario', '');
      fondo.innerHTML = `
        <div class="bg-telecab-card border border-telecab-border rounded-2xl shadow-soft w-full ${ancho} my-8">
          <div class="px-5 py-4 border-b border-telecab-border flex items-start gap-3">
            <div class="min-w-0 flex-1">
              <h3 class="font-bold">${esc(titulo)}</h3>
              ${nota ? `<p class="text-xs text-telecab-muted mt-1">${esc(nota)}</p>` : ''}
            </div>
            <button type="button" data-cerrar aria-label="Cerrar"
                    class="shrink-0 w-8 h-8 rounded-lg text-telecab-muted hover:text-telecab-text
                           hover:bg-telecab-card2 transition">
              <i class="fa-solid fa-xmark"></i>
            </button>
          </div>
          <form novalidate class="p-5 max-h-[70vh] overflow-y-auto grid gap-x-4 gap-y-3 ${
            columnas === 2 ? 'sm:grid-cols-2' : 'grid-cols-1'}">
            ${campos.map((c, i) => {
              // Cabecera de grupo cuando cambia: con treinta campos seguidos no
              // se distingue la dirección de la Seguridad Social.
              const cabecera = c.grupo && (i === 0 || campos[i - 1].grupo !== c.grupo)
                ? `<p class="col-span-full text-[11px] uppercase tracking-wider font-semibold
                             text-telecab-gold border-b border-telecab-border pb-1 pt-2">${esc(c.grupo)}</p>`
                : '';
              const base = 'w-full px-3 py-2 bg-telecab-card2 border border-telecab-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-telecab-gold/40';
              let campo;
              if (c.tipo === 'lista' || c.tipo === 'opciones') {
                // UN SELECTOR CON LA CARA DE LA CASA, no el desplegable del
                // navegador. El <select> nativo se pinta con los colores del
                // sistema operativo —fondo blanco, azul de Windows— y en una
                // pantalla oscura canta: parece de otra aplicación.
                //
                // 'lista' y 'opciones' se ven IGUAL; lo que cambia es lo que
                // devuelven (ver la lectura de vuelta). 'lista' da el valor a
                // secas, como el <select> de siempre, y por eso las treinta y
                // tantas pantallas que ya la usan no hubo que tocarlas.
                //
                // Admite DOS NIVELES: `grupos` pinta primero el tipo (Taller,
                // RRHH, Tráfico…) y debajo solo sus casos. Con treinta casos en
                // una lista plana hay que leerlos todos; agrupados se elige por
                // dónde viene el problema, que es como se piensa al llamar.
                const opsBase = (c.opciones || []).map(o => (typeof o === 'string' ? { valor: o, texto: o } : o));
                // «Sin dato» solo en 'lista' y solo si no es obligatoria: es lo
                // que hacía la opción en blanco del <select>, y sin ella no
                // habría forma de DESELEGIR lo que ya viene puesto.
                const conVacio = (c.tipo === 'lista' && !c.obligatorio && !c.multiple)
                  ? [{ valor: '', texto: '— Sin dato —' }].concat(opsBase)
                  : opsBase;
                // Se guardan para que el enganche de más abajo use EXACTAMENTE
                // estas: recalcularlas allí dejaba fuera el «Sin dato» y el
                // botón no llegaba a existir.
                c._opciones = conVacio;
                const grupos = c.grupos || [{ codigo: '', etiqueta: '', opciones: conVacio }];
                const solo = grupos.length === 1 && !grupos[0].etiqueta;
                // CON MUCHAS OPCIONES, UN BUSCADOR Y UN TOPE. Una lista de mil y
                // pico cuentas no se lee: se busca. Se pintan `tope` como mucho
                // (10 por defecto) y debajo se dice cuántas quedan fuera, para
                // que quede claro que el camino es teclear y no seguir bajando
                // con la rueda. Por debajo de una docena la lista se ve de un
                // vistazo y el buscador sobra.
                const buscador = c.buscador || (conVacio.length > 12 ? { tope: 10 } : null);
                c._buscador = buscador;
                const busca = buscador
                  ? `<input data-buscar type="search" autocomplete="off"
                       placeholder="${esc(buscador.marcador || 'Escribe para filtrar…')}"
                       aria-label="Filtrar: ${esc(c.etiqueta)}"
                       class="w-full mb-2 px-3 py-2 bg-telecab-card2 border border-telecab-border rounded-xl
                              text-sm focus:outline-none focus:ring-2 focus:ring-telecab-gold/40">`
                  : '';
                campo = `<div id="pd-${c.id}" data-opciones>
                  ${solo ? '' : `<div class="flex flex-wrap gap-1.5 mb-2" data-grupos>${grupos.map((g, i) =>
                    `<button type="button" data-g="${esc(g.codigo)}"
                       class="px-2.5 py-1 rounded-lg text-xs font-semibold border transition
                         ${i === 0 ? 'bg-telecab-gold text-telecab-dark border-telecab-gold'
                                   : 'bg-telecab-card2 border-telecab-border text-telecab-muted hover:border-telecab-gold/50'}">
                       ${g.icono ? `<i class="fa-solid ${esc(g.icono)} mr-1"></i>` : ''}${esc(g.etiqueta)}</button>`).join('')}</div>`}
                  ${busca}
                  <div class="grid gap-1 max-h-56 overflow-y-auto" data-casos></div>
                  <p class="hidden text-[11px] text-telecab-muted mt-1" data-vacio></p>
                  <p class="hidden text-[11px] text-telecab-gold mt-1" data-hay-mas></p>
                </div>`;
              } else if (c.tipo === 'items') {
                // UNA LISTA DE COSAS QUE SE MARCAN Y SE COMENTAN, una a una. En
                // una sola llamada se pregunta por TODO lo que tiene abierto, y
                // cada respuesta es distinta: un comentario por cosa, no uno
                // para el montón.
                campo = `<div id="pd-${c.id}" data-items class="space-y-1.5">${(c.items || []).map(it => `
                  <div class="rounded-xl border border-telecab-border bg-telecab-card2/40 px-3 py-2" data-item="${esc(it.codigo)}">
                    <label class="flex items-start gap-2 cursor-pointer">
                      <input type="checkbox" data-marca class="mt-0.5 w-4 h-4 accent-telecab-gold shrink-0">
                      <span class="min-w-0 flex-1">
                        <span class="block text-sm font-medium ${it.tono === 'error' ? 'text-telecab-red' : 'text-telecab-text'}">${esc(it.etiqueta)}</span>
                        ${it.detalle ? `<span class="block text-[11px] text-telecab-muted">${esc(it.detalle)}</span>` : ''}
                      </span>
                    </label>
                    <input data-comentario disabled placeholder="Qué te ha dicho sobre esto…"
                      aria-label="Comentario: ${esc(it.etiqueta)}"
                      class="hidden w-full mt-1.5 px-2.5 py-1.5 bg-telecab-card border border-telecab-border rounded-lg text-sm
                             focus:outline-none focus:ring-2 focus:ring-telecab-gold/40">
                  </div>`).join('') || '<p class="text-xs text-telecab-muted">Nada pendiente.</p>'}</div>`;
              } else if (c.tipo === 'semana') {
                const puestos = c.valor || [];
                campo = `<div class="flex gap-1" id="pd-${c.id}">${[1,2,3,4,5,6,7].map(n =>
                  `<button type="button" data-dia="${n}" aria-label="${DIA_LARGO[n]}" aria-pressed="${puestos.includes(n)}"
                     class="w-9 h-9 rounded-lg text-sm font-semibold transition border
                       ${puestos.includes(n)
                         ? 'bg-telecab-gold text-telecab-dark border-telecab-gold'
                         : 'bg-telecab-card2 text-telecab-muted border-telecab-border'}">${DIAS[n]}</button>`).join('')}</div>`;
              } else if (c.tipo === 'horas') {
                // HORAS Y MINUTOS, no un decimal (29/10/2026): quien justifica
                // pone «0 h 30 min» y no tiene que calcular que eso es 0,5.
                const min = c.minutos != null ? c.minutos : global.HorasMin.deHoras(c.valor);
                campo = global.HorasMin.html({ id: 'pd-' + c.id, minutos: min,
                  clase: 'px-3 py-2 bg-telecab-card2 border border-telecab-border rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-telecab-gold/40' });
              } else if (c.tipo === 'ficheros') {
                campo = `<div id="pd-${c.id}" data-ficheros class="rounded-xl border border-dashed border-telecab-border bg-telecab-card2 p-3">
                  <label class="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-semibold border cursor-pointer transition
                                bg-telecab-card border-telecab-border text-telecab-muted hover:border-telecab-gold/50 hover:text-telecab-gold
                                focus-within:ring-2 focus-within:ring-telecab-gold/40">
                    <i class="fa-solid fa-paperclip" aria-hidden="true"></i>${c.multiple === false ? 'Elegir el fichero' : 'Elegir ficheros'}
                    <input type="file" class="sr-only" data-input${c.multiple === false ? '' : ' multiple'}${c.accept ? ` accept="${esc(c.accept)}"` : ''}
                           aria-label="${esc(c.etiqueta)}">
                  </label>
                  <span class="text-[11px] text-telecab-muted ml-1">o suéltalos aquí</span>
                  <ul data-elegidos class="mt-2 space-y-1"></ul>
                </div>`;
              } else if (c.tipo === 'texto-largo') {
                // El `marcador` también aquí (21/10/2026): se pasaba en varios
                // formularios («Obligatoria si se anula…») y no se pintaba.
                campo = `<textarea id="pd-${c.id}" rows="2" class="${base}"${c.marcador ? ` placeholder="${esc(c.marcador)}"` : ''}${c.max ? ` maxlength="${Number(c.max)}"` : ''}>${esc(c.valor || '')}</textarea>`;
              } else {
                // `max`: lo que cabe en la columna. Más no se deja escribir.
                campo = `<input id="pd-${c.id}" class="${c.tipo === 'fecha' ? 'js-fecha ' : ''}${base}"
                          value="${esc(c.valor || '')}" placeholder="${esc(c.marcador || (c.tipo === 'fecha' ? 'dd/mm/aaaa' : ''))}"${
                          c.max && c.tipo !== 'fecha' ? ` maxlength="${Number(c.max)}"` : ''}>`;
              }
              // `filas`: un campo alto -una lista de opciones en vertical- puede
              // ocupar varias filas de la rejilla, y entonces los siguientes se
              // apilan A SU LADO en vez de dejar un hueco en blanco. Solo con
              // dos columnas: con una, no hay "al lado".
              const alto = c.filas > 1 && columnas === 2 ? ' style="grid-row: span ' + Number(c.filas) + '"' : '';
              // La etiqueta va unida a su campo (`for`) cuando el campo es uno
              // solo; los compuestos la toman como nombre de grupo (más abajo).
              return cabecera + `<div class="${c.tipo === 'texto-largo' ? 'col-span-full' : ''}"${alto}>
                <label id="pd-${c.id}-et"${COMPUESTOS.includes(c.tipo) ? '' : ` for="pd-${c.id}"`}
                       class="block text-xs text-telecab-muted uppercase tracking-wide mb-1">${esc(c.etiqueta)}</label>
                ${campo}
                ${c.ayuda ? `<p id="pd-${c.id}-ayuda" class="text-[11px] text-telecab-muted mt-1">${esc(c.ayuda)}</p>` : ''}
              </div>`;
            }).join('')}
            <p class="hidden text-sm text-telecab-red col-span-full" data-error></p>
            <!-- Los botones, pegados abajo (21/10/2026): con un formulario alto se
                 quedaban dentro de lo que se desplaza, por debajo del borde, y había
                 que bajar para encontrar «Guardar». Le pasó a «Nueva cita del taller»
                 en una pantalla de 729 px. Va a -bottom-5 y no a bottom-0: el relleno
                 del formulario (p-5) cuenta, y con 0 asomaba un campo por debajo. -->
            <div class="sticky -bottom-5 z-10 -mx-5 -mb-5 px-5 pb-5 pt-2 bg-telecab-card flex items-center gap-2 col-span-full">
              <button type="submit" class="flex-1 px-4 py-2.5 rounded-xl bg-telecab-gold text-telecab-dark font-semibold text-sm shadow-gold">${esc(textoBoton)}</button>
              <button type="button" data-cancelar class="px-4 py-2.5 rounded-xl bg-telecab-card2 border border-telecab-border text-sm">${esc(textoCancelar)}</button>
            </div>
          </form>
        </div>`;
      document.body.appendChild(fondo);

      // ── Cada campo con su nombre (04/11/2026) ───────────────────────────
      // Los compuestos (una lista de botones, las casillas, los días, horas y
      // minutos) no son un control que una etiqueta pueda señalar: son un grupo
      // que se llama como ella. La ayuda de debajo se lee al llegar al campo.
      campos.forEach(c => {
        const caja = fondo.querySelector('#pd-' + c.id);
        if (!caja) return;
        if (COMPUESTOS.includes(c.tipo)) {
          caja.setAttribute('role', 'group');
          caja.setAttribute('aria-labelledby', 'pd-' + c.id + '-et');
        }
        if (c.ayuda) caja.setAttribute('aria-describedby', 'pd-' + c.id + '-ayuda');
      });

      // ── Los ficheros (18/11/2026): se eligen o se sueltan, y se quitan ──
      campos.filter(c => c.tipo === 'ficheros').forEach(c => {
        const caja = fondo.querySelector('#pd-' + c.id);
        const input = caja.querySelector('[data-input]');
        const ul = caja.querySelector('[data-elegidos]');
        const elegidos = [];
        caja._ficheros = elegidos;
        const pintar = () => {
          ul.innerHTML = elegidos.map((f, i) => `<li class="flex items-center gap-2 text-sm">
              <i class="fa-solid fa-file text-telecab-muted text-xs" aria-hidden="true"></i>
              <span class="truncate flex-1" title="${esc(f.name)}">${esc(f.name)}</span>
              <span class="text-[11px] text-telecab-muted tabular-nums">${global.Adjuntos ? esc(global.Adjuntos.tamano(f.size)) : ''}</span>
              <button type="button" data-quitar="${i}" aria-label="Quitar ${esc(f.name)}"
                      class="w-6 h-6 rounded-md text-telecab-muted hover:text-telecab-gold"><i class="fa-solid fa-xmark text-xs" aria-hidden="true"></i></button>
            </li>`).join('');
        };
        const poner = lista => {
          if (c.multiple === false) elegidos.length = 0;
          [...lista].slice(0, c.multiple === false ? 1 : 20).forEach(f => elegidos.push(f));
          pintar();
        };
        input.addEventListener('change', () => { poner(input.files); input.value = ''; });
        ul.addEventListener('click', e => {
          const b = e.target.closest('[data-quitar]');
          if (!b) return;
          elegidos.splice(Number(b.dataset.quitar), 1);
          pintar();
          input.focus();
        });
        caja.addEventListener('dragover', e => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); caja.classList.add('border-telecab-gold'); } });
        caja.addEventListener('dragleave', () => caja.classList.remove('border-telecab-gold'));
        caja.addEventListener('drop', e => {
          if (!e.dataTransfer.files.length) return;
          e.preventDefault();
          caja.classList.remove('border-telecab-gold');
          poner(e.dataTransfer.files);
        });
      });

      // ── El selector de la casa: grupo arriba, casos debajo ──────────────
      campos.filter(c => c.tipo === 'opciones' || c.tipo === 'lista').forEach(c => {
        const caja = fondo.querySelector('#pd-' + c.id);
        const grupos = c.grupos || [{ codigo: '', etiqueta: '', opciones: c._opciones || c.opciones || [] }];
        const lista = caja.querySelector('[data-casos]');
        const vacio = caja.querySelector('[data-vacio]');
        const hayMas = caja.querySelector('[data-hay-mas]');
        const buscar = caja.querySelector('[data-buscar]');
        const TOPE = (c._buscador && c._buscador.tope) || 10;
        let grupoSel = grupos[0], elegido = c.multiple ? null : (c.valor || null);
        const norm = o => (typeof o === 'string' ? { valor: o, texto: o } : o);
        // VARIAS A LA VEZ (`multiple: true`, solo en 'lista'; 01/10/2026). Cada
        // pulsación pone o quita, lo elegido lleva su casilla marcada y la ventana
        // devuelve la LISTA de valores, en el orden de las opciones (no en el de
        // los clics). `valor` puede traer las que ya estaban.
        const multi = !!c.multiple && c.tipo === 'lista';
        const elegidos = new Set();
        const guardarElegidos = () => {
          caja.dataset.valores = JSON.stringify((grupos[0].opciones || []).map(norm)
            .map(o => String(o.valor)).filter(v => elegidos.has(v)));
        };
        if (multi) {
          const validos = new Set((grupos[0].opciones || []).map(norm).map(o => String(o.valor)));
          [].concat(c.valor || []).map(String).filter(v => validos.has(v)).forEach(v => elegidos.add(v));
          guardarElegidos();
        }
        const marcado = o => (multi ? elegidos.has(String(o.valor)) : String(o.valor) === String(elegido));
        // LO QUE VIENE ELEGIDO DE ENTRADA SE DEVUELVE (01/10/2026). Desde que la
        // lista dejó de ser el <select> (17/09) el `valor` inicial se pintaba
        // resaltado pero no se escribía en la caja, que es de donde se lee al
        // enviar: si nadie lo tocaba, la ventana devolvía '' (o null en
        // 'opciones') con la opción marcada delante, y una lista obligatoria
        // decía «Elige…». Se escribe aquí, y si está en otro grupo se abre ese.
        if (elegido != null && elegido !== '') {
          const g0 = grupos.find(g => (g.opciones || []).map(norm).some(o => String(o.valor) === String(elegido)));
          if (g0 && g0 !== grupoSel) {
            grupoSel = g0;
            caja.querySelectorAll('[data-g]').forEach(x => {
              x.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold border transition ' +
                (x.dataset.g === String(g0.codigo)
                  ? 'bg-telecab-gold text-telecab-dark border-telecab-gold'
                  : 'bg-telecab-card2 border-telecab-border text-telecab-muted hover:border-telecab-gold/50');
            });
          }
          const o0 = (grupoSel.opciones || []).map(norm).find(o => String(o.valor) === String(elegido));
          if (o0) {
            caja.dataset.valor = String(o0.valor);
            caja.dataset.grupo = grupoSel.codigo || '';
            caja.dataset.texto = o0.texto || String(o0.valor);
          }
        }
        // Sin tildes y en minúsculas: quien busca "Ocana" tiene que encontrar a
        // "Ocaña", y nadie teclea la ñ para filtrar.
        const plano = s => String(s == null ? '' : s)
          .normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

        const pintaCasos = () => {
          const todas = (grupoSel.opciones || []).map(norm);
          const q = plano(buscar ? buscar.value.trim() : '');
          // Se busca en el texto Y en el detalle: el detalle lleva el teléfono,
          // y por teléfono es como se encuentra una cuenta sin dudar.
          const filtradas = q
            ? todas.filter(o => plano(o.texto).includes(q) || plano(o.detalle).includes(q))
            : todas;
          // Lo ya elegido se queda visible aunque el filtro lo deje fuera: si no,
          // parece que se ha desmarcado solo.
          const ops = buscar ? filtradas.slice(0, TOPE) : filtradas;
          if (buscar && elegido && !ops.some(o => String(o.valor) === String(elegido))) {
            const yaEsta = todas.find(o => String(o.valor) === String(elegido));
            if (yaEsta) ops.unshift(yaEsta);
          }
          if (buscar && multi) {
            todas.filter(o => elegidos.has(String(o.valor)) && !ops.includes(o)).reverse().forEach(o => ops.unshift(o));
          }
          if (hayMas) {
            const fuera = filtradas.length - ops.length;
            hayMas.classList.toggle('hidden', fuera <= 0);
            hayMas.textContent = fuera > 0
              ? `Se ven ${ops.length} de ${filtradas.length}. Escribe para afinar y ver el resto.`
              : '';
          }
          lista.innerHTML = ops.map(o => `
            <button type="button" data-o="${esc(o.valor)}" data-texto="${esc(o.texto)}"
              class="w-full text-left px-3 py-2 rounded-lg border text-sm transition
                ${marcado(o)
                  ? 'bg-telecab-gold/15 border-telecab-gold text-telecab-text font-medium'
                  : 'bg-telecab-card2/40 border-telecab-border text-telecab-text hover:border-telecab-gold/50'}">
              ${multi ? `<i class="${marcado(o) ? 'fa-solid fa-square-check text-telecab-gold' : 'fa-regular fa-square text-telecab-muted'} mr-2"></i>` : ''}${esc(o.texto)}${o.detalle ? `<span class="block text-[11px] text-telecab-muted">${esc(o.detalle)}</span>` : ''}
            </button>`).join('');
          vacio.classList.toggle('hidden', ops.length > 0);
          // Decir "no hay casos" cuando lo que pasa es que el filtro no encuentra
          // nada manda a buscar el problema donde no está.
          vacio.textContent = (buscar && buscar.value.trim())
            ? `Nada que coincida con «${buscar.value.trim()}».`
            : (grupoSel.vacio || 'No hay casos para este tipo.');
          lista.querySelectorAll('[data-o]').forEach(b => b.addEventListener('click', () => {
            if (multi) {
              if (elegidos.has(b.dataset.o)) elegidos.delete(b.dataset.o); else elegidos.add(b.dataset.o);
              guardarElegidos();
              pintaCasos();
              return;
            }
            elegido = b.dataset.o;
            caja.dataset.valor = elegido;
            caja.dataset.grupo = grupoSel.codigo || '';
            // El TEXTO DEL CASO, no el del botón. Un caso puede llevar debajo su
            // explicación (las alertas la llevan siempre), y `textContent` las
            // pegaba sin espacio: en la base quedaron resultados como
            // "1 viaje rechazadoLos rechazó ÉL, con el dedo. No se puede…",
            // recortados a 60 caracteres y sin sentido en el informe.
            caja.dataset.texto = b.dataset.texto || b.textContent.trim();
            pintaCasos();
          }));
        };
        if (buscar) {
          buscar.addEventListener('input', pintaCasos);
          // Enter dentro del buscador no puede enviar el formulario: se está
          // filtrando, no confirmando.
          buscar.addEventListener('keydown', ev => { if (ev.key === 'Enter') ev.preventDefault(); });
        }
        caja.querySelectorAll('[data-g]').forEach(b => b.addEventListener('click', () => {
          grupoSel = grupos.find(g => String(g.codigo) === b.dataset.g) || grupos[0];
          // Cambiar de tipo BORRA el caso elegido: un "Buzón" de seguimiento no
          // significa nada bajo Taller, y dejarlo marcado invita a enviarlo.
          elegido = null; delete caja.dataset.valor;
          caja.querySelectorAll('[data-g]').forEach(x => {
            const on = x === b;
            x.className = 'px-2.5 py-1 rounded-lg text-xs font-semibold border transition ' +
              (on ? 'bg-telecab-gold text-telecab-dark border-telecab-gold'
                  : 'bg-telecab-card2 border-telecab-border text-telecab-muted hover:border-telecab-gold/50');
          });
          pintaCasos();
        }));
        pintaCasos();
      });

      // ── La lista de cosas que se marcan y se comentan ───────────────────
      fondo.querySelectorAll('[data-items] [data-item]').forEach(fila => {
        const marca = fila.querySelector('[data-marca]');
        const com = fila.querySelector('[data-comentario]');
        marca.addEventListener('change', () => {
          com.classList.toggle('hidden', !marca.checked);
          com.disabled = !marca.checked;
          fila.classList.toggle('border-telecab-gold/50', marca.checked);
          if (marca.checked) com.focus();
        });
      });

      // Los días de la semana se marcan pinchando.
      fondo.querySelectorAll('[id^="pd-"] [data-dia]').forEach(b => {
        b.addEventListener('click', () => {
          const on = b.classList.toggle('bg-telecab-gold');
          b.setAttribute('aria-pressed', String(on));
          b.classList.toggle('text-telecab-dark', on);
          b.classList.toggle('border-telecab-gold', on);
          b.classList.toggle('bg-telecab-card2', !on);
          b.classList.toggle('text-telecab-muted', !on);
          b.classList.toggle('border-telecab-border', !on);
        });
      });

      const cerrar = v => { fondo.remove(); document.removeEventListener('keydown', esc2); resolver(v); };
      const esc2 = e => { if (e.key === 'Escape') cerrar(null); };
      document.addEventListener('keydown', esc2);
      // EL CLIC FUERA NO CIERRA UN FORMULARIO.
      //
      // Aquí se teclean treinta campos —la ficha entera de una persona— y un
      // clic despistado en el fondo los tiraba todos sin preguntar. Para salir
      // están la X de la cabecera, el botón de cancelar y la tecla Escape, que
      // son tres gestos deliberados. Los avisos y las confirmaciones sí siguen
      // cerrándose con el fondo: ahí no hay nada escrito que perder.
      fondo.querySelector('[data-cerrar]').addEventListener('click', () => cerrar(null));
      fondo.querySelector('[data-cancelar]').addEventListener('click', () => cerrar(null));

      fondo.querySelector('form').addEventListener('submit', async e => {
        e.preventDefault();
        // DOS PASADAS: primero se lee TODO y luego se valida. Con una sola, un
        // campo que depende de otro (el caso, que se da por contestado si hay
        // alertas marcadas) se validaba antes de que el otro existiera.
        const salida = {};
        const fallos = [];
        campos.forEach(c => {
          const el = fondo.querySelector('#pd-' + c.id);
          if (c.tipo === 'semana') {
            salida[c.id] = [...el.querySelectorAll('[data-dia]')]
              .filter(b => b.classList.contains('bg-telecab-gold'))
              .map(b => Number(b.dataset.dia));
          } else if (c.tipo === 'lista') {
            // AQUÍ ESTÁ LA DIFERENCIA con 'opciones', y es la que importa:
            // 'lista' devuelve el valor A SECAS, como cuando era un <select>.
            // Así las treinta y tantas pantallas que ya la usan siguen
            // funcionando sin tocar ni una: cambiar todas a un objeto era
            // treinta oportunidades de olvidar un desenvuelto y mandar
            // "[object Object]" a la base sin que nadie se entere.
            salida[c.id] = c.multiple ? JSON.parse(el.dataset.valores || '[]') : (el.dataset.valor || '');
          } else if (c.tipo === 'opciones') {
            const v = el.dataset.valor || '';
            salida[c.id] = v ? { valor: v, grupo: el.dataset.grupo || '', texto: el.dataset.texto || v } : null;
          } else if (c.tipo === 'items') {
            const marcados = [...el.querySelectorAll('[data-item]')]
              .filter(f => f.querySelector('[data-marca]').checked)
              .map(f => ({
                codigo: f.dataset.item,
                etiqueta: f.querySelector('.font-medium').textContent.trim(),
                comentario: f.querySelector('[data-comentario]').value.trim(),
              }));
            salida[c.id] = marcados;
          } else if (c.tipo === 'ficheros') {
            salida[c.id] = [...(el._ficheros || [])];
          } else if (c.tipo === 'horas') {
            const r = global.HorasMin.leer(el);
            salida[c.id] = r.horas;
            if (r.error) fallos.push(r.error);
          } else {
            salida[c.id] = c.tipo === 'fecha' ? aISO(el.value.trim()) : el.value.trim();
          }
        });
        // ── Segunda pasada: validar con TODO ya leído ──────────────────────
        campos.forEach(c => {
          if (c.tipo === 'opciones' || c.tipo === 'lista') {
            // `obligatorioSalvo` deja que OTRO campo lo dé por contestado.
            // Marcar las alertas y escribir qué dijo de cada una YA ES decir qué
            // ha pasado: pedir además un caso de la lista era hacer repetir lo
            // mismo, y el "elige qué ha pasado" saltaba con la respuesta escrita
            // ahí delante.
            const cubierto = c.obligatorioSalvo && (salida[c.obligatorioSalvo] || []).length > 0;
            const vacio = Array.isArray(salida[c.id]) ? salida[c.id].length === 0 : !salida[c.id];
            if (c.obligatorio && vacio && !cubierto) fallos.push(`Elige ${c.etiqueta.toLowerCase()}.`);
          } else if (c.tipo === 'items' && c.comentarioObligatorio) {
            // UN COMENTARIO POR CADA UNA. Marcar sin escribir nada es decir "ya
            // pregunté" sin dejar la respuesta, y eso es justo lo que hace que
            // el siguiente controlador vuelva a llamar por lo mismo.
            if ((salida[c.id] || []).some(x => !x.comentario)) {
              fallos.push('Escribe qué te ha dicho en cada una de las que marcas.');
            }
          } else if (c.tipo === 'ficheros') {
            if (c.obligatorio && !(salida[c.id] || []).length) fallos.push(`Adjunta «${c.etiqueta}».`);
          } else if (c.tipo === 'semana' && c.exactos && (salida[c.id] || []).length !== c.exactos) {
            // CUÁNTOS DÍAS, EXACTOS (06/11/2026): los que libra en unas
            // vacaciones de la oficina son dos, ni uno ni tres. Se queda abierta y lo dice.
            fallos.push(`Marca ${c.exactos} días en «${c.etiqueta}»: ni más ni menos.`);
          } else if (c.tipo === 'semana' && Array.isArray(c.entre)
                     && ((salida[c.id] || []).length < c.entre[0] || (salida[c.id] || []).length > c.entre[1])) {
            // CUÁNTOS DÍAS, ENTRE DOS CIFRAS (17/12/2026): los que libra un
            // conductor en sus vacaciones van de 2 a 6.
            fallos.push(`Marca de ${c.entre[0]} a ${c.entre[1]} días en «${c.etiqueta}».`);
          } else if (c.obligatorio && c.tipo !== 'semana' && c.tipo !== 'items'
                     && !String(salida[c.id] == null ? '' : salida[c.id]).trim()) {
            // EL TEXTO OBLIGATORIO TAMBIÉN (01/10/2026). Hasta aquí `obligatorio`
            // solo se miraba en las listas: un motivo en blanco cerraba la ventana
            // y cada pantalla tenía que comprobarlo después, a mano y con su propio
            // aviso —o no lo comprobaba—. Ahora se queda abierta y lo dice.
            fallos.push(`Rellena «${c.etiqueta}».`);
          }
          if (c.minimo && (c.tipo === 'texto' || c.tipo === 'texto-largo' || !c.tipo)) {
            const t = String(salida[c.id] == null ? '' : salida[c.id]).trim();
            if (t && t.length < c.minimo) fallos.push(`Escribe al menos ${c.minimo} letras en «${c.etiqueta}».`);
          }
        });

        const aviso = fondo.querySelector('[data-error]');
        if (fallos.length) {
          aviso.textContent = fallos.join(' ');
          aviso.classList.remove('hidden');
          // Que se vea (26/11/2026): en un formulario alto el aviso quedaba abajo,
          // fuera de la vista, y «Guardar» parecía no hacer nada.
          aviso.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return;
        }
        cerrar(salida);
      });

      const primero = fondo.querySelector('input, select, textarea');
      if (primero) primero.focus();
    });
  }


  // ── Confirmacion breve ──────────────────────────────────────────────────
  //
  // Hasta ahora guardar algo era MUDO: la ventana se cerraba y ya. Quien lo hace
  // no distingue "guardado" de "no ha pasado nada", y acaba comprobandolo a mano
  // o guardando otra vez.
  //
  // Un modal para esto seria peor: obliga a un clic mas por cada guardado. Esto
  // aparece abajo, se lee de un vistazo y se va solo.
  function hecho(texto, { tono = 'ok', segundos = 3 } = {}) {
    const t = TONOS[tono] || TONOS.ok;
    const caja = document.createElement('div');
    // Arriba y centrado, debajo de la cabecera. Abajo a la derecha estaba fuera
    // de donde mira nadie: un aviso que no se ve es lo mismo que no darlo.
    caja.className = 'fixed top-20 left-1/2 -translate-x-1/2 z-[130] flex items-center gap-2 '
      + 'px-4 py-3 rounded-xl bg-telecab-card border border-telecab-' + t.color + '/40 '
      + 'shadow-soft text-sm transition-all duration-300';
    caja.innerHTML = '<i class="fa-solid ' + t.icono + ' text-telecab-' + t.color + '"></i>'
      + '<span>' + esc(texto) + '</span>';
    // Si alguien ha pedido menos movimiento, aparece y se va sin gesto.
    const quieto = global.matchMedia && global.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!quieto) caja.style.transform = 'translate(-50%, -12px)';
    if (!quieto) caja.style.opacity = '0';
    document.body.appendChild(caja);
    if (!quieto) {
      // Un fotograma despues, para que el navegador vea el cambio y lo anime.
      requestAnimationFrame(() => {
        caja.style.transform = 'translate(-50%, 0)';
        caja.style.opacity = '1';
      });
    }
    setTimeout(() => {
      if (!quieto) caja.style.opacity = '0';
      setTimeout(() => caja.remove(), quieto ? 0 : 300);
    }, segundos * 1000);
  }

  /**
   * LO QUE PIDE UN ERROR PARA SEGUIR (25/11/2026, módulo 1 de RR. HH.). El
   * servidor contesta `{ status: 'error', pide: { campo, titulo, texto } }`
   * cuando le falta algo que solo puede decir una persona —el motivo de un
   * permiso que se pasa de lo que da el convenio—. Esto lo pregunta y devuelve
   * `{ [campo]: lo escrito }` para reenviar, o null si se cancela.
   *
   *   const extra = await Dialogo.loQuePide(error.pide);
   *   if (extra) await enviar({ ...datos, ...extra });
   */
  async function loQuePide(pide) {
    if (!pide || !pide.campo) return null;
    const v = await formulario(pide.titulo || 'Falta un dato', [
      { id: 'valor', etiqueta: 'Por qué', tipo: 'texto-largo', obligatorio: true, minimo: 3, max: 2000 },
    ], { textoBoton: 'Guardar con este motivo', nota: pide.texto || '' });
    return v && String(v.valor || '').trim() ? { [pide.campo]: String(v.valor).trim() } : null;
  }

  global.Dialogo = { abrir, aviso, confirmar, elegir, formulario, hecho, aISO, TONOS, loQuePide };

  // `alert` se sustituye de una vez para TODAS las pantallas: no devuelve nada,
  // así que ningún código que lo llame se entera del cambio. Con `confirm` no
  // se puede hacer lo mismo — devuelve un booleano al instante y eso una
  // ventana con animación no lo puede fingir.
  const alertNativo = global.alert.bind(global);
  global.alert = mensaje => {
    try {
      const t = String(mensaje == null ? '' : mensaje);
      // Un mensaje que ya empieza con ❌ o ⚠️ trae su tono puesto.
      const tono = /^\s*(❌|✖|Error)/i.test(t) ? 'error'
                 : /^\s*(⚠️|⚠)/.test(t) ? 'aviso'
                 : /^\s*(✅|✔)/.test(t) ? 'ok' : 'info';
      const limpio = t.replace(/^\s*(❌|✖|⚠️|⚠|✅|✔)\s*/, '');
      // La primera línea hace de título si el mensaje tiene varias.
      const lineas = limpio.split('\n');
      const titulo = lineas.length > 1 && lineas[0].length < 80 ? lineas[0] : '';
      aviso({ titulo, texto: titulo ? lineas.slice(1).join('\n').trim() : limpio, tono });
    } catch (e) {
      alertNativo(mensaje);   // si algo falla, mejor el feo que ninguno
    }
  };
})(window);
