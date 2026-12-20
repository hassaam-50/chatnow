'use strict';
// Only the offline notice is cached. Chat messages, account data and API
// responses always go to the network and never enter the service-worker cache.
const CACHE='chatnow-offline-v1';
self.addEventListener('install',event=>event.waitUntil((async()=>{
  const cache=await caches.open(CACHE);
  await cache.add('/offline.html');
  await self.skipWaiting();
})()));
self.addEventListener('activate',event=>event.waitUntil((async()=>{
  for(const key of await caches.keys())if(key.startsWith('chatnow-offline-')&&key!==CACHE)await caches.delete(key);
  await self.clients.claim();
})()));
self.addEventListener('fetch',event=>{
  const request=event.request,url=new URL(request.url);
  if(request.method==='GET'&&request.mode==='navigate'&&url.origin===self.location.origin&&url.pathname==='/'){
    event.respondWith(fetch(request).catch(async()=>await caches.match('/offline.html')||new Response('ChatNow requires an internet connection.',{status:503})));
  }
});
self.addEventListener('push',event=>{
  let body='You have a new message.';
  try{const data=event.data?.json();if(typeof data?.body==='string')body=data.body.slice(0,150);}catch{}
  // iOS requires a visible notification for each received Web Push event.
  event.waitUntil(self.registration.showNotification('ChatNow',{body,icon:'/icons/chatnow-192.png',data:{url:'/'}}));
});
self.addEventListener('notificationclick',event=>{
  event.notification.close();
  event.waitUntil((async()=>{
    const windows=await self.clients.matchAll({type:'window',includeUncontrolled:true});
    for(const window of windows){
      if(new URL(window.url).origin===self.location.origin&&'focus' in window){await window.focus();return;}
    }
    await self.clients.openWindow('/');
  })());
});
