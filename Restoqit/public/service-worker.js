                                                                                
                                                                     
const VERSION = '2.0.7';
const STATIC = `restoqit-static-${VERSION}`;
const PAGES = `restoqit-pages-${VERSION}`;
const META = '/__restoqit_offline_scope__';
const OFFLINE = '/offline.html';
const PAGE_PATHS = new Set(['/', '/grocery-list', '/expired', '/expiring', '/low-stock']);
const ASSETS = [
    `/css/style.css?v=${VERSION}`, `/js/main.js?v=${VERSION}`,
    `/js/grocery.js?v=${VERSION}`, `/js/login-phrase.js?v=${VERSION}`,
    '/assets/icon.png', '/assets/logo.png', '/manifest.json', OFFLINE
];
const assetPaths = new Set(ASSETS);
let generation = 0, queue = Promise.resolve();
function serial(fn) { const result = queue.then(fn, fn); queue = result.catch(() => {}); return result; }
function sameOrigin(url) { return new URL(url, self.location.origin).origin === self.location.origin; }
function pathOf(url) { const u = new URL(url, self.location.origin); return u.pathname + u.search; }
async function scopeOf(cache) { const meta = await cache.match(META); return meta ? meta.text() : ''; }
async function reset() {
    generation++;
    await serial(async () => { await caches.delete(PAGES); });
}
async function remember(response, pathname, started) {
    if (started !== generation) return;
    const scope = response.headers.get('X-Restoqit-Offline-Scope');
    const clear = response.headers.get('X-Restoqit-Offline-Reset') === '1';
    if (clear) { await reset(); return; }
    if (!scope) return;
    await serial(async () => {
        if (started !== generation) return;
        let cache = await caches.open(PAGES);
        const previous = await scopeOf(cache);
        if (previous !== scope) {
            await caches.delete(PAGES);
            cache = await caches.open(PAGES);
            await cache.put(META, new Response(scope));
            generation++;
        }
        if (response.ok && !response.redirected && PAGE_PATHS.has(pathname) &&
            response.headers.get('X-Restoqit-Offline-Page') === '1' &&
            (response.headers.get('Content-Type') || '').includes('text/html')) {
                                                                                                           
            const headers = new Headers(response.headers);
            headers.set('X-Restoqit-Saved-At', new Date().toISOString());
            headers.delete('Content-Encoding'); headers.delete('Content-Length');
            await cache.put(pathname, new Response(await response.text(), {headers}));
        }
    });
}
async function savedPage(pathname, expectedScope) {
    const started = generation;
    const cache = await caches.open(PAGES);
    const scope = await scopeOf(cache);
    if (!scope || (expectedScope && scope !== expectedScope)) return null;
    const saved = await cache.match(pathname);
    if (!saved) return null;
    const headers = new Headers(saved.headers);
    headers.delete('Content-Length');
    const stamp = saved.headers.get('X-Restoqit-Saved-At') || '';
    const safeStamp = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(stamp) ? stamp : '';
    const html = (await saved.text()).replace('<head>', `<head><meta name="restoqit-offline" content="${safeStamp}">`);
    return started === generation ? new Response(html, {status: 200, headers}) : null;
}
async function fallback() {
    return (await (await caches.open(STATIC)).match(OFFLINE)) || new Response('Restoqit is offline. Reconnect to load the app.', {status:503, headers:{'Content-Type':'text/plain'}});
}
async function network(request, ms = 7000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ms);
    try { return await fetch(request, {signal: controller.signal, cache:'no-store'}); }
    finally { clearTimeout(timer); }
}
async function navigate(request, pathname) {
    const started = generation;
                                                                                  
    if (pathname === '/login' || pathname === '/logout') {
        await reset();
        try { return await network(request); } catch { return fallback(); }
    }
    let response;
    try { response = await network(request); }
    catch { return (PAGE_PATHS.has(pathname) && await savedPage(pathname)) || fallback(); }
    try { await remember(response.clone(), pathname, started); } catch (error) { console.warn('Offline snapshot not saved:', error); }
                                                                               
                                                                       
    if ([502, 503, 504].includes(response.status) && PAGE_PATHS.has(pathname) && response.headers.get('X-Restoqit-Offline-Reset') !== '1' && response.headers.get('X-Restoqit-Offline-Scope')) {
        return await savedPage(pathname, response.headers.get('X-Restoqit-Offline-Scope')) || response;
    }
    return response;
}
self.addEventListener('install', event => {
    event.waitUntil((async () => {
        const cache = await caches.open(STATIC);
        await cache.addAll(ASSETS.map(url => new Request(url, {cache:'reload'})));
        await self.skipWaiting();
    })());
});
self.addEventListener('activate', event => {
    event.waitUntil((async () => {
                                                                      
        for (const name of await caches.keys()) {
            if ((name.startsWith('restoqit-static-') || name.startsWith('restoqit-pages-') || name.startsWith('restoqit-cache-')) && name !== STATIC && name !== PAGES) await caches.delete(name);
        }
        await self.clients.claim();
    })());
});
self.addEventListener('fetch', event => {
    const request = event.request;
    if (!sameOrigin(request.url)) return;
    const url = new URL(request.url);
                                                                                            
    if (request.method !== 'GET') {
        if (url.pathname === '/login') event.waitUntil(reset());
        return;
    }
    if (url.pathname.startsWith('/api/')) return;
    if (request.mode === 'navigate') {
                                                                                      
                                                                                     
        if (request.destination === 'iframe' || request.destination === 'frame') {
            if (url.pathname === '/login' || url.pathname === '/logout') event.waitUntil(reset());
            return;
        }
        event.respondWith(navigate(request, url.pathname));
        return;
    }
    if (assetPaths.has(pathOf(url))) event.respondWith((async () => {
        const cache = await caches.open(STATIC);
        return await cache.match(request) || fetch(request);
    })());
});
                                                                              
                                                                              
self.addEventListener('message', event => {
    if (!event.source || !sameOrigin(event.source.url)) return;
    if (event.data?.type === 'CLEAR_PRIVATE') { event.waitUntil(reset()); return; }
    if (event.data?.type !== 'PREPARE_PAGE') return;
    const pathname = new URL(event.source.url).pathname;
    if (!PAGE_PATHS.has(pathname)) return;
    event.waitUntil((async () => {
        const started = generation;
        try {
            const cache = await caches.open(PAGES);
            if (await cache.match(pathname)) { event.ports?.[0]?.postMessage({ready:true}); return; }
            const response = await network(new Request(new URL(pathname,self.location.origin), {credentials:'same-origin'}));
            await remember(response, pathname, started);
            event.ports?.[0]?.postMessage({ready:!!(await (await caches.open(PAGES)).match(pathname))});
        } catch {                                          }
    })());
});
