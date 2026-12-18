// ============================================================
// PORTAL · LOS AVISOS DE LOS TURNOS EN ESTE MÓVIL (db/333, 18/12/2026)
// ============================================================
// La tarjeta [data-avisos] del layout: sale en todas las páginas mientras este
// móvil no tenga los avisos activados. Según el móvil:
//   · se puede: «Activar avisos» → el navegador pide permiso → se apunta;
//   · iPhone sin instalar: cómo añadirlo a la pantalla de inicio (sin eso,
//     Safari no deja recibir avisos);
//   · bloqueados: dónde permitirlos;
//   · navegador sin avisos: que use Chrome.
// Si ya están activos, confirma la sesión de ahora (así siguen llegando tras
// volver a entrar) y no enseña nada.
(function () {
  'use strict';
  const caja = document.querySelector('[data-avisos]');
  if (!caja) return;
  const titulo = caja.querySelector('[data-avisos-titulo]');
  const cuerpo = caja.querySelector('[data-avisos-cuerpo]');
  const boton = caja.querySelector('[data-avisos-activar]');

  const ua = navigator.userAgent || '';
  const esIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const instalado = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  const soporta = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  function pinta(tono, t, c, conBoton) {
    caja.classList.toggle('es-aviso', tono === 'aviso');
    caja.classList.toggle('es-hecho', tono === 'hecho');
    titulo.textContent = t;
    cuerpo.textContent = c;
    boton.hidden = !conBoton;
    caja.hidden = false;
  }

  const bytesDe = b64 => {
    const t = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    return Uint8Array.from(atob(t), ch => ch.charCodeAt(0));
  };

  /** «Chrome en Android»: para reconocer el móvil en la ficha. */
  function dispositivo() {
    const nav = /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Navegador';
    const so = esIOS ? 'iPhone' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'Mac' : 'otro';
    return `${nav} en ${so}${instalado ? ' (instalado)' : ''}`;
  }

  async function post(url, datos) {
    const r = await fetch(url, {
      method: 'POST', credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(datos),
    });
    return r.json().catch(() => ({ ok: false, error: 'No se ha podido. Prueba otra vez en un momento.' }));
  }

  const BLOQUEADOS = ['aviso', 'Tienes los avisos bloqueados',
    'Para recibir tus turnos en el móvil, permite las notificaciones de conductorestelecab.es en los ajustes del navegador y vuelve a esta página.', false];

  async function activar(clave) {
    boton.disabled = true;
    boton.textContent = 'Activando…';
    try {
      const permiso = await Notification.requestPermission();
      if (permiso !== 'granted') return pinta(...BLOQUEADOS);
      const reg = await navigator.serviceWorker.ready;
      const sub = (await reg.pushManager.getSubscription())
        || await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesDe(clave) });
      const r = await post('/avisos/activar', { suscripcion: sub.toJSON(), dispositivo: dispositivo() });
      if (!r.ok) throw new Error(r.error || 'No se ha podido.');
      pinta('hecho', 'Avisos activados', 'Te llegarán a este móvil tus turnos y sus cambios.', false);
      setTimeout(() => { caja.hidden = true; }, 6000);
    } catch (e) {
      pinta('aviso', 'No se han podido activar', `${(e && e.message) || ''} Prueba otra vez en un momento.`.trim(), true);
    } finally {
      boton.disabled = false;
      boton.textContent = 'Activar avisos';
    }
  }

  async function arrancar() {
    if (!soporta) {
      if (esIOS && !instalado) {
        return pinta('aviso', 'Instala el portal para recibir avisos',
          'En el iPhone, toca Compartir (el cuadrado con la flecha hacia arriba) y «Añadir a pantalla de inicio». Luego abre Telecab desde ese icono y activa los avisos.', false);
      }
      return pinta('aviso', 'Este navegador no puede recibir avisos', 'Abre el portal con Chrome para recibir tus turnos en el móvil.', false);
    }
    let est = null;
    try { est = await (await fetch('/avisos/estado', { credentials: 'same-origin' })).json(); } catch (_) { return; }
    if (!est || !est.clave) return;   // el servidor no tiene las claves: no hay nada que ofrecer

    const reg = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    const sub = await reg.pushManager.getSubscription();
    if (Notification.permission === 'granted' && sub) {
      const r = await post('/avisos/confirmar', { suscripcion: sub.toJSON() }).catch(() => null);
      if (r && r.ok && r.estado === 'ok') return;   // ya activos en este móvil
    }
    if (Notification.permission === 'denied') return pinta(...BLOQUEADOS);
    pinta('', 'Activa los avisos de tus turnos', 'Te avisaremos en este móvil cuando tengas tus turnos y cuando cambien.', true);
    boton.onclick = () => activar(est.clave);
  }

  arrancar().catch(() => {});
})();
