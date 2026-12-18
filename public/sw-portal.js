// ============================================================
// EL SERVICE WORKER DEL PORTAL DE CONDUCTORES — solo los avisos (db/333)
// ============================================================
// Se sirve en /sw.js del dominio del portal (modules/Portal/portal.controller.js)
// para que su alcance sea todo el portal. Lo registra
// public/assets/js/portal/avisos.js al pulsar «Activar avisos».
//
// NO GUARDA NADA EN CACHÉ ni intercepta peticiones (no hay 'fetch'): el portal
// se sigue cargando siempre del servidor. Solo:
//   · 'push': enseña el aviso que manda el servidor (sus turnos, por ahora);
//   · 'notificationclick': abre la página del aviso (o la trae delante);
//   · 'pushsubscriptionchange': si el navegador cambia la dirección, la apunta.
'use strict';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));

self.addEventListener('push', e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch (_) { d = { cuerpo: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.titulo || 'Telecab', {
    body: d.cuerpo || '',
    icon: '/assets/iconos/icono-192.png',
    badge: '/assets/iconos/insignia-96.png',
    lang: 'es',
    // La misma etiqueta sustituye a la anterior (y vuelve a sonar), en vez de amontonarse.
    tag: d.etiqueta || undefined,
    renotify: !!d.etiqueta,
    timestamp: d.en || Date.now(),
    data: { url: d.url || '/' },
  }));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const destino = new URL((e.notification.data && e.notification.data.url) || '/', self.location.origin);
  if (destino.origin !== self.location.origin) return;   // solo páginas del portal
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    // Si el portal ya está abierto, esa ventana va a la página del aviso; si no, una nueva.
    const abierta = ventanas.find(v => new URL(v.url).origin === destino.origin);
    if (abierta && 'navigate' in abierta) {
      await abierta.navigate(destino.href).catch(() => {});
      return abierta.focus();
    }
    return self.clients.openWindow(destino.href);
  })());
});

const bytesDe = b64 => {
  const t = (b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(t), c => c.charCodeAt(0));
};

self.addEventListener('pushsubscriptionchange', e => {
  e.waitUntil((async () => {
    try {
      const est = await (await fetch('/avisos/estado', { credentials: 'same-origin' })).json();
      if (!est.clave) return;
      const sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytesDe(est.clave) });
      await fetch('/avisos/activar', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ suscripcion: sub.toJSON(), dispositivo: null }),
      });
    } catch (_) { /* sin sesión o sin red: se volverá a activar desde el portal */ }
  })());
});
