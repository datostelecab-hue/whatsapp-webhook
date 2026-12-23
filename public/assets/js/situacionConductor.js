// ============================================================
// LA SITUACIÓN DE UNA PERSONA — vacaciones, bajas, permisos… (23/12/2026)
// ============================================================
// Lo usan las fichas de la Plantilla de Madrid y la de Barcelona. Estaba escrito
// dentro de la de Madrid y, al pedirlo Camilo en Barcelona («los mismos que hay
// en Madrid»), se sacó aquí: dos copias de lo mismo envejecen cada una por su lado.
//
// ── LO QUE HACE ────────────────────────────────────────────────────────────
//   · «Situación»: abre una nueva desde un día y cierra la anterior.
//   · «Añadir tramo»: apunta unos días sin tocar lo que ya hay (las vacaciones
//     partidas: 13 días este mes y 3 en noviembre).
//   · Corregir y borrar un tramo del historial.
//   · El bloque «Historial de situaciones» de la ficha, para el Listado.
//
// Las reglas las decide el servidor; aquí solo se avisa antes de lo que se sabe
// que va a pedir. Lo que cambia de una sede a otra llega en las opciones: el
// convenio es el de cada una.
//
// Uso:
//   const SIT = SituacionConductor.crear({
//     base: '/plantilla',                 // la API: <base>/api/conductor/:id/situacion…
//     catalogo: { situaciones, tiposPermiso },
//     vacaciones: { puede, quien },       // si quien mira las aprueba (y quién lo hace)
//     enviar: (url, metodo, cuerpo) => …, // manda y devuelve lo que conteste, o lanza
//     hacer: fn => …,                     // la ejecuta, refresca la ficha y dice el error
//     alDarDeBaja: (d, desde, motivo) => …,  // «Baja en la empresa» no es una situación
//     libranzas: (d, desde) => ({ propuestos, texto }),  // sin ella no se preguntan los días que libra
//     notaSituacion, notaPermiso,         // lo que dice debajo cada formulario
//   });
//   SIT.cambiar(d) · SIT.tono(codigo) · SIT.bloque({ puede: d => … })
(function (global) {
  'use strict';

  const TONO = {
    activo: 'green', vacaciones: 'gold', baja_medica: 'warn',
    permiso: 'violet', asuntos_propios: 'azul', excedencia: 'muted', baja_empresa: 'red',
    nacimiento: 'azul',
  };
  const tono = c => TONO[c] || 'muted';

  const DIA_NOMBRE = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
  const nombresLibra = l => { const n = (l || []).map(x => DIA_NOMBRE[x - 1]).filter(Boolean); return n.length > 1 ? n.slice(0, -1).join(', ') + ' y ' + n.at(-1) : (n[0] || ''); };
  // Desde el 17/12/2026 (db/332) de 2 a 6: «muchos libran más de 2».
  const NOTA_LIBRA = 'De 2 a 6 días: los que libre de verdad. Solo valen para estas vacaciones: esos días no cuentan como vacaciones y, al volver, libra lo que diga el planificador.';

  // Las vacaciones aprobadas solo se cambian a futuro (16/10/2026). El día de
  // cada fecha, como lo pinta `fecha()`: en hora de aquí.
  const diaLocal = v => { const d = new Date(v), p = n => String(n).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
  const hoyLocal = () => diaLocal(new Date());
  const vacPasadas = f => !!f.hasta && diaLocal(f.hasta) < hoyLocal();
  const vacEmpezadas = f => diaLocal(f.desde) <= hoyLocal();

  function crear({ base, catalogo, vacaciones, enviar, hacer, alDarDeBaja, libranzas = null, notaSituacion = '', notaPermiso = '' }) {
    const { fecha, etiqueta, esc } = Listado.fmt;
    const pedirDatos = Dialogo.formulario;
    const CAT = catalogo || {};
    const VAC = vacaciones || { puede: false };
    // LAS VACACIONES LAS APRUEBA UNA SOLA PERSONA (09/10/2026, db/189). Quien no
    // tiene la llave las ve, pero no las pone, ni las corrige ni las borra. El
    // candado de verdad está en el servidor; aquí solo no se ofrece.
    const sinVacaciones = lista => (VAC.puede ? lista : lista.filter(x => x.codigo !== 'vacaciones'));
    const notaVacaciones = VAC.puede ? '' : ` Las vacaciones solo las pone ${VAC.quien || 'quien tiene la llave de aprobarlas'}.`;
    const catDe = codigo => (CAT.situaciones || []).find(x => x.codigo === codigo);
    const url = (d, resto) => `${base}/api/conductor/${encodeURIComponent(d.id)}/${resto}`;

    /** Manda; si el servidor pide algo (un motivo), lo pregunta y lo vuelve a mandar. Cancelar no guarda. */
    async function conLoQuePide(u, metodo, cuerpo) {
      try { return await enviar(u, metodo, cuerpo); }
      catch (e) {
        const pide = e.pide || (e.respuesta && e.respuesta.pide);
        if (!pide) throw e;
        const extra = await Dialogo.loQuePide(pide);
        return extra ? enviar(u, metodo, { ...(cuerpo || {}), ...extra }) : null;
      }
    }

    // QUÉ PERMISO ES (14/10/2026), con los tipos del convenio. Los de asuntos
    // propios no salen aquí: desde el 29/10/2026 son su propia situación.
    // Devuelve el código, 'OTRO', o null si se cancela. Con lo que da cada uno
    // si el catálogo lo trae (módulo 1): «Matrimonio · 15 días naturales…».
    const opcionesPermiso = () => (CAT.tiposPermiso || []).map(x => ({ valor: x.codigo, texto: x.regla ? `${x.etiqueta} · ${x.regla}` : x.etiqueta }))
      .concat([{ valor: 'OTRO', texto: 'Otro (ninguno de estos)' }]);
    const tipoPermisoTxt = c => ((CAT.tiposPermiso || []).find(x => x.codigo === c) || {}).etiqueta || '';
    async function pedirTipoPermiso(valor) {
      const v = await pedirDatos('¿Qué permiso es?', [
        { id: 'tipoPermiso', etiqueta: 'Tipo de permiso', tipo: 'lista', obligatorio: true, valor: valor || '',
          opciones: opcionesPermiso(), buscador: { tope: 20 } },
      ], { textoBoton: 'Seguir', nota: notaPermiso });
      return v ? v.tipoPermiso : null;
    }

    // LOS DÍAS QUE LIBRA EN SUS VACACIONES (06/11/2026, db/233). Camilo: «sí o
    // sí tienen que ser dos días obligatoriamente … solo es por el periodo de
    // vacaciones: cuando vuelva debe de tener de nuevo los días de libranza que le
    // pone el planificador». Se proponen los del planificador (si son dos o
    // menos) y se eligen a mano. Devuelve [n, n], o null si se cancela.
    async function pedirLibranzas(d, desde) {
      let sug = { propuestos: [], texto: '' };
      try { sug = (await libranzas(d, desde)) || sug; } catch (e) { /* sin propuesta: se eligen igual */ }
      const v = await pedirDatos(`Qué días libra ${d.nombre_completo} en sus vacaciones`, [
        { id: 'libraDias', etiqueta: 'Libra', tipo: 'semana', entre: [2, 6], valor: sug.propuestos || [], ayuda: sug.texto || '' },
      ], { textoBoton: 'Poner las vacaciones', nota: NOTA_LIBRA });
      return v ? v.libraDias : null;
    }

    /** Lo que falta por preguntar según la situación elegida. false = se canceló. */
    async function completar(d, v) {
      if (v.estado === 'permiso') {
        const t = await pedirTipoPermiso();
        if (t === null) return false;
        v.tipoPermiso = t;
      }
      if (v.estado === 'vacaciones' && libranzas) {
        const l = await pedirLibranzas(d, v.desde);
        if (!l) return false;
        v.libraDias = l;
      }
      return true;
    }

    async function cambiar(d) {
      const v = await pedirDatos(`Cambiar la situación de ${d.nombre_completo}`, [
        { id: 'estado', etiqueta: 'Situación', tipo: 'lista', valor: d.situacion_hoy || d.situacion,
          opciones: sinVacaciones(CAT.situaciones || []).map(x => ({ valor: x.codigo, texto: x.etiqueta })) },
        { id: 'desde', etiqueta: 'Desde', tipo: 'fecha', valor: fecha(new Date()),
          ayuda: 'Se cierra la situación anterior el día antes.' },
        { id: 'hastaPrevisto', etiqueta: 'Último día fuera', tipo: 'fecha',
          ayuda: 'El último día que NO viene; al siguiente vuelve al cuadrante solo. Puede ser el mismo '
               + 'que el de inicio: un parte de un día se pone del 08 al 08. OBLIGATORIO en vacaciones y '
               + 'permisos. En una baja médica, si el parte dice hasta cuándo, ponlo; si no se sabe, '
               + 'déjalo vacío y sigue abierta hasta el alta.' },
        { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo' },
      ], { nota: notaSituacion + notaVacaciones });
      if (!v) return;

      // Se avisa AQUÍ y no después del viaje al servidor: el que la pone es quien
      // sabe la fecha, y volver a abrir el formulario con todo escrito molesta.
      const cat = catDe(v.estado);
      if (cat && cat.fin_previsible && !v.hastaPrevisto) {
        await Dialogo.aviso({
          titulo: 'Falta la fecha de vuelta',
          texto: `Unas ${cat.etiqueta.toLowerCase()} sin fecha de vuelta no terminan nunca: esa persona `
               + 'desaparecería del cuadrante indefinidamente. Pon cuándo se le espera de vuelta.',
          tono: 'aviso',
        });
        return cambiar(d);
      }

      // "Baja en la empresa" está en esta lista porque es donde se busca, pero no
      // es una situación en la que se esté: es el final del contrato. Así que
      // elegirla hace EXACTAMENTE lo que el botón de dar de baja, con la misma
      // confirmación y con la fecha que se acaba de poner en "Desde".
      //
      // Antes escribía un estado y ya: la ficha decía "Baja en la empresa" y el
      // contrato seguía abierto, así que el resto del sistema seguía contando con
      // esa persona.
      if (cat && cat.es_fin_contrato) return alDarDeBaja(d, v.desde, v.motivo);

      if (!await completar(d, v)) return;

      // Una ausencia no cierra su asignación, así que aquí no se toca nada del
      // coche. Está decidido en el esquema y esto solo lo respeta.
      await hacer(() => conLoQuePide(url(d, 'situacion'), 'POST', v));
    }

    /**
     * AÑADE un tramo de ausencia sin tocar lo que ya hay. Para las vacaciones
     * partidas: 13 días este mes y 3 en noviembre.
     */
    async function anadir(d) {
      const aus = sinVacaciones((CAT.situaciones || []).filter(x => x.es_ausencia && !x.es_fin_contrato));
      const v = await pedirDatos(`Añadir un tramo a ${d.nombre_completo}`, [
        { id: 'estado', etiqueta: 'Situación', tipo: 'lista', valor: (aus[0] || {}).codigo,
          opciones: aus.map(x => ({ valor: x.codigo, texto: x.etiqueta })) },
        { id: 'desde', etiqueta: 'Desde', tipo: 'fecha' },
        { id: 'hasta', etiqueta: 'Hasta', tipo: 'fecha',
          ayuda: 'El último día fuera. Al siguiente vuelve al cuadrante solo.' },
        { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo' },
      ], { nota: 'Esto NO cambia su situación de hoy: solo apunta ese tramo en su historial. '
               + (VAC.puede ? 'Es lo que se usa para las vacaciones partidas.' : notaVacaciones.trim()) });
      if (!v) return;
      const cat = catDe(v.estado);
      if (cat && cat.fin_previsible && !v.hasta) {
        await Dialogo.aviso({ titulo: 'Falta la fecha de vuelta', tono: 'aviso',
          texto: `Unas ${cat.etiqueta.toLowerCase()} sin fecha de vuelta no terminan nunca: `
               + 'esa persona desaparecería del cuadrante.' });
        return anadir(d);
      }
      if (!await completar(d, v)) return;
      await hacer(() => conLoQuePide(url(d, 'ausencia'), 'POST', v));
    }

    /**
     * CORRIGE una ausencia que ya está puesta. No es lo mismo que cambiar la
     * situación: aquella abre una nueva desde hoy y cierra la anterior —lo
     * correcto cuando alguien vuelve antes o se pone malo—; esta toca la fila que
     * hay, que es lo que hace falta cuando la fecha se metió mal.
     */
    async function editar(fila, d) {
      const cat = catDe(fila.estado) || {};
      const v = await pedirDatos(`Corregir: ${cat.etiqueta || fila.estado}`, [
        { id: 'desde', etiqueta: 'Desde', tipo: 'fecha', valor: fecha(fila.desde) },
        { id: 'hasta', etiqueta: cat.fin_previsible ? 'Vuelve el' : 'Hasta', tipo: 'fecha',
          valor: fila.hasta ? fecha(fila.hasta) : '',
          ayuda: cat.fin_previsible
            ? 'Obligatoria: el día que vuelve al cuadrante. Sin ella la ausencia no termina nunca.'
            : 'Vacía mientras siga de baja. Se rellena el día del alta.' },
        { id: 'motivo', etiqueta: 'Motivo', tipo: 'texto-largo', valor: fila.motivo || '' },
      ].concat(fila.estado === 'permiso' ? [
        { id: 'tipoPermiso', etiqueta: 'Tipo de permiso', tipo: 'lista', obligatorio: true,
          valor: fila.leave_type_code || 'OTRO', opciones: opcionesPermiso(), buscador: { tope: 20 }, ayuda: notaPermiso },
      ] : []).concat(libranzas && fila.estado === 'vacaciones' && (!vacEmpezadas(fila) || !(fila.libra_dias || []).length) ? [
        // Los días que libra (db/233; de 2 a 6 desde db/332), mientras no hayan empezado.
        { id: 'libraDias', etiqueta: 'Libra en estas vacaciones', tipo: 'semana', entre: [2, 6],
          valor: (fila.libra_dias || []).map(Number), ayuda: NOTA_LIBRA },
      ] : []), { nota: fila.estado === 'vacaciones'
                 ? (vacEmpezadas(fila)
                    ? `Empezaron el ${fecha(fila.desde)}: ese día ya pasó y se queda. Solo se puede cambiar la vuelta (como pronto, hoy).`
                    : 'Unas vacaciones aprobadas solo se mueven a días que aún no han llegado: como pronto, desde mañana.')
                 : 'Esto CORRIGE este tramo, no abre uno nuevo. Si lo que pasa es que vuelve antes de tiempo, '
                   + 'usa "Cambiar situación" y ponlo activo desde el día que vuelve.' });
      if (!v) return;
      if (cat.fin_previsible && !v.hasta) {
        await Dialogo.aviso({ titulo: 'Falta la fecha de vuelta', tono: 'aviso',
          texto: `Unas ${String(cat.etiqueta || fila.estado).toLowerCase()} sin fecha de vuelta no terminan nunca: `
               + 'esa persona desaparecería del cuadrante.' });
        return editar(fila, d);
      }
      await hacer(() => conLoQuePide(url(d, `situacion/${encodeURIComponent(fila.id)}`), 'PUT', v));
    }

    /** Borra una ausencia entera: la que se metió por error y NO llegó a pasar. */
    async function borrar(fila, d) {
      const cat = catDe(fila.estado) || {};
      const f = x => (x ? fecha(x) : 'sin fin');
      const ok = await Dialogo.confirmar({
        titulo: '¿Borrar este tramo del historial?',
        texto: `${cat.etiqueta || fila.estado}, del ${f(fila.desde)} al ${f(fila.hasta)}.\n\n`
             + 'Solo para lo que se metió por error. Si de verdad estuvo ausente, corrige las fechas '
             + 'en vez de borrarlo: el historial es lo que explica sus horas de esos días.',
        si: 'Sí, borrar', no: 'Cancelar', tono: 'peligro',
      });
      if (!ok) return;
      await hacer(() => enviar(url(d, `situacion/${encodeURIComponent(fila.id)}`), 'DELETE'));
    }

    /**
     * El bloque «Historial de situaciones» de la ficha, para `detalle.bloques`
     * del Listado. `puedeAnadir` y `puedeTocar`: d => boolean (quién ve «Añadir
     * tramo», y el lápiz y la papelera de cada fila).
     */
    const bloque = ({ puedeAnadir = () => true, puedeTocar = () => true } = {}) => ({
      titulo: 'Historial de situaciones', icono: 'fa-clock-rotate-left',
      // Añadir un tramo va AQUÍ y no arriba con "Cambiar situación": no es
      // lo mismo cambiar lo de hoy que apuntar unos días de noviembre.
      acciones: [
        { texto: 'Añadir tramo', icono: 'fa-plus', visible: puedeAnadir, onClick: anadir },
      ],
      tabla: {
        datos: d => d.situaciones,
        vacio: 'Nunca ha estado ausente.',
        columnas: [
          { titulo: 'Situación', campo: 'etiqueta',
            pinta: (v, f) => etiqueta(v || f.estado, tono(f.estado)) + (f.estado === 'permiso'
              ? `<span class="block text-[11px] text-telecab-muted mt-0.5">${esc(tipoPermisoTxt(f.leave_type_code) || 'Sin tipo')}</span>` : '') },
          { titulo: 'Desde', campo: 'desde', pinta: v => fecha(v) },
          { titulo: 'Hasta', campo: 'hasta',
            // "Sigue" en ámbar y no en verde: una ausencia sin fecha de fin
            // no es una buena noticia, es alguien fuera del cuadrante
            // indefinidamente. En verde parecía que estaba bien.
            pinta: (v, f) => v ? fecha(v)
              : `<span class="text-telecab-warn" title="Sin fecha de vuelta: no termina nunca">
                   <i class="fa-solid fa-triangle-exclamation mr-1"></i>Sin fin</span>` },
          { titulo: 'Días', pinta: (v, f) => {
              if (!f.hasta) return '';
              const dd = Math.round((new Date(f.hasta) - new Date(f.desde)) / 86400000) + 1;
              // Unas vacaciones con sus dos días de libranza a mano (db/233).
              const libra = f.estado === 'vacaciones' && (f.libra_dias || []).length
                ? `<span class="block text-[11px] text-telecab-muted whitespace-nowrap" title="Los días que libra en estas vacaciones: no cuentan">libra ${esc(nombresLibra(f.libra_dias.map(Number)))}</span>` : '';
              return `<span class="text-telecab-muted">${dd}</span>${libra}`;
            } },
          // DE DONDE SALIO ESTE TRAMO. Las tres preguntas que se hacen
          // justo despues de ver "Baja medica, del 18 al 20" son quien la
          // puso, por que, y donde esta el justificante. Antes habia que
          // abrir la ticketera y buscar a mano; ahora el tramo se acuerda
          // del ticket y desde el se llega a las tres.
          //
          // El enlace de Drive NO se copia aqui: se lee del ticket cada vez
          // que se pinta. Si el conductor vuelve a subir el certificado
          // corregido, esto ensena el bueno sin que nadie lo toque.
          { titulo: 'Motivo', campo: 'motivo', pinta: (v, f) => {
              const t = f.ticket;
              // Si el motivo es solo "Ticket RH-…", la pastilla de abajo ya
              // lo dice: repetirlo seria el mismo codigo dos veces.
              const texto = t && String(v || '').trim() === 'Ticket ' + t.codigo
                ? '' : esc(v || '');
              if (!t) return texto;
              const papeles = (t.enlaces || []).map(e =>
                `<a href="${esc(e.url)}" target="_blank" rel="noopener noreferrer"
                    title="${esc(e.nombre)} · ${esc(e.url)}"
                    class="px-1.5 py-0.5 rounded-md text-[10px] border border-telecab-border
                           text-telecab-gold hover:border-telecab-gold transition">
                   <i class="fa-solid fa-paperclip mr-1"></i>${esc(e.nombre || 'Justificante')}</a>`).join('');
              return `${texto}<div class="flex flex-wrap items-center gap-1 ${texto ? 'mt-1' : ''}">
                  <a href="/ticketera?ticket=${encodeURIComponent(t.codigo)}"
                     title="Abrir el ticket del que salio esta ausencia"
                     class="px-1.5 py-0.5 rounded-md text-[10px] border border-telecab-border
                            text-telecab-muted hover:text-telecab-gold hover:border-telecab-gold transition">
                    <i class="fa-solid fa-ticket mr-1"></i>${esc(t.codigo)}</a>${papeles}
                </div>`;
            } },
          // El responsable. Sale de quien tenia la sesion abierta al
          // aplicarlo, venga de la ficha o de la ticketera: no se escribe a
          // mano, asi que no se puede poner el nombre de otro.
          { titulo: 'Quién lo puso', campo: 'quien', clase: 'text-telecab-muted',
            pinta: v => v ? esc(v) : '<span class="text-telecab-muted">—</span>' },
        ],
        // Corregir aquí y no por base de datos. Las fechas mal puestas son
        // lo que deja a alguien de vacaciones hasta fin de año, y quien lo
        // sabe es quien está mirando esta tabla.
        acciones: [
          // Las de vacaciones, solo quien las aprueba (db/189), y solo a
          // futuro (16/10/2026): sin lápiz las que ya pasaron, sin papelera
          // las que ya empezaron. El servidor lo vuelve a mirar.
          { icono: 'fa-pen', titulo: 'Corregir las fechas', onClick: editar,
            visible: (f, d) => puedeTocar(d) && (f.estado !== 'vacaciones' || (VAC.puede && !vacPasadas(f))) },
          { icono: 'fa-trash', titulo: 'Borrar (solo si se metió por error)', onClick: borrar,
            visible: (f, d) => puedeTocar(d) && (f.estado !== 'vacaciones' || (VAC.puede && !vacEmpezadas(f))) },
        ],
      },
    });

    return { cambiar, anadir, editar, borrar, bloque, tono };
  }

  global.SituacionConductor = { crear, tono };
})(window);
