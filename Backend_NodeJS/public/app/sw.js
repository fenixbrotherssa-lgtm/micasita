// AMETRA OS — service worker de la app PWA (/app/).
// - Pantalla (index.html): primero la red, así cada actualización del servidor llega sola; sin red, la copia guardada.
// - Archivos con hash (assets/): de la caché (no cambian nunca; un build nuevo trae nombres nuevos).
// - /api y /socket.io: NUNCA pasan por la caché (datos clínicos siempre del servidor; lo offline lo maneja IndexedDB).
// - Notificaciones Web Push (sin Firebase) y apertura de la pantalla que corresponde al tocarlas.
const VERSION = 'ametra-os-pwa-0.2.0-20261210064152';
const BASE = new URL('./', self.location).pathname;   // "/app/"
const PRECARGA = [BASE, BASE + 'index.html', BASE + 'manifest.webmanifest', BASE + 'icons/icono-192.png', BASE + 'assets/base-C88MKAJV.js', BASE + 'assets/casrodsoft-logo-Dg0eAoYF.png', BASE + 'assets/index-BsSYIrHL.js', BASE + 'assets/index-BTuPvpHT.js', BASE + 'assets/index-Cl-3a9XE.js', BASE + 'assets/index-Cs226NNd.js', BASE + 'assets/index-Dav8boAa.js', BASE + 'assets/logo-Beg2PWlT.png', BASE + 'assets/native-BAj23uYw.js', BASE + 'assets/web-0SPDWKgi.js', BASE + 'assets/web-D1PdbtKG.js', BASE + 'assets/web-D7lZGGnD.js'];

self.addEventListener('install', (event) => {
    event.waitUntil(caches.open(VERSION).then((c) => c.addAll(PRECARGA)).catch(() => {}));
    self.skipWaiting();
});

self.addEventListener('activate', (event) => {
    event.waitUntil((async () => {
        const nombres = await caches.keys();
        await Promise.all(nombres.filter((n) => n.startsWith('ametra-os-pwa-') && n !== VERSION).map((n) => caches.delete(n)));
        await self.clients.claim();
    })());
});

self.addEventListener('fetch', (event) => {
    const req = event.request;
    if (req.method !== 'GET') return;
    const url = new URL(req.url);
    if (url.origin !== self.location.origin) return;
    if (!url.pathname.startsWith(BASE)) return;          // /api, /socket.io, /uploads… nunca por aquí

    if (req.mode === 'navigate') {
        event.respondWith((async () => {
            try {
                const resp = await fetch(req, { cache: 'no-store' });
                if (resp.ok) { const c = await caches.open(VERSION); c.put(BASE + 'index.html', resp.clone()); }
                return resp;
            } catch (_) {
                const c = await caches.open(VERSION);
                return (await c.match(BASE + 'index.html')) || (await c.match(BASE)) || Response.error();
            }
        })());
        return;
    }

    if (url.pathname.startsWith(BASE + 'assets/') || url.pathname.startsWith(BASE + 'icons/')) {
        event.respondWith((async () => {
            const c = await caches.open(VERSION);
            const guardado = await c.match(req);
            if (guardado) return guardado;
            const resp = await fetch(req);
            if (resp.ok) c.put(req, resp.clone());
            return resp;
        })());
    }
});

// ---------- Notificaciones ----------
const DESTINOS = { cita: 'agenda', firma_pendiente: 'firmador', prueba: 'agenda' };

self.addEventListener('push', (event) => {
    let datos = {};
    try { datos = event.data ? event.data.json() : {}; } catch (_) { datos = { body: event.data ? event.data.text() : '' }; }
    const titulo = datos.title || 'AMETRA OS';
    const extra = datos.data || {};
    event.waitUntil(self.registration.showNotification(titulo, {
        body: datos.body || '',
        icon: BASE + 'icons/icono-192.png',
        badge: BASE + 'icons/icono-192.png',
        tag: extra.tipo ? 'ametra-' + extra.tipo + (extra.id_cita || extra.id_documento || '') : undefined,
        data: extra,
        lang: 'es'
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const destino = DESTINOS[(event.notification.data || {}).tipo] || 'agenda';
    event.waitUntil((async () => {
        const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const v of ventanas) {
            if (new URL(v.url).pathname.startsWith(BASE)) {
                v.postMessage({ tipo: 'ametra-ir', destino });
                return v.focus();
            }
        }
        return self.clients.openWindow(BASE + '#ir=' + destino);
    })());
});
