const CACHE = 'nivaops-static-v5';
const OFFLINE_URL = '/offline.html';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.add(new Request(OFFLINE_URL, { cache: 'reload' }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(key => key !== CACHE && (key.startsWith('stayops-') || key.startsWith('nivaops-static-')))
      .map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request, { cache: 'no-store' }).catch(async () =>
      (await caches.match(OFFLINE_URL)) ?? Response.error()
    ));
    return;
  }

  // Vite gives production assets a new URL whenever their content changes.
  if (!url.pathname.startsWith('/assets/')) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
      await cache.put(request, response.clone()).catch(() => {});
    }
    return response;
  })());
});

self.addEventListener('push', event => {
  let payload={};
  try{payload=event.data?.json()||{}}catch{}
  // Do not display resident contact or payment details in a lock-screen preview.
  const title=typeof payload.title==='string'?payload.title.slice(0,80):'NivaOps enquiry alert';
  const body=typeof payload.body==='string'?payload.body.slice(0,220):'Review new enquiries in NivaOps.';
  const tag=payload.tag==='stayb-test'?'stayb-test':'stayb-enquiry';
  event.waitUntil(self.registration.showNotification(title,{body,tag,icon:'/icon-192.png',badge:'/icon-192.png',data:{url:payload.url==='/?enquiries=1&view=waiting'?'/?enquiries=1&view=waiting':'/?enquiries=1'}}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  const path=event.notification.data?.url==='/?enquiries=1&view=waiting'?'/?enquiries=1&view=waiting':'/?enquiries=1';
  const url=new URL(path,self.location.origin).href;
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const client=windows.find(w=>new URL(w.url).origin===self.location.origin);
    if(client){try{await client.navigate(url);await client.focus();return;}catch{}}
    await self.clients.openWindow(url);
  })());
});
