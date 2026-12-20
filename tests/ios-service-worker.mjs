import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const listeners=new Map(),shown=[],focus=[],opened=[],stored=[];
const client={url:'https://chatnow.example/',async focus(){focus.push(this.url);}};
let clients=[client];
const self={location:{origin:'https://chatnow.example'},addEventListener(type,fn){listeners.set(type,fn);},
  registration:{async showNotification(title,opts){shown.push({title,opts});}},
  clients:{async matchAll(){return clients;},async openWindow(url){opened.push(url);},async claim(){}},async skipWaiting(){}};
const caches={async open(){return {async add(url){stored.push(url);}};},async keys(){return ['chatnow-offline-old','other-cache'];},async delete(){},async match(){return new Response('Offline');}};
vm.runInNewContext(readFileSync(new URL('../public/sw.js',import.meta.url),'utf8'),{self,caches,URL,Response,fetch:async()=>{throw Error('offline');}});
async function event(type,payload={}){let waited;listeners.get(type)({...payload,waitUntil(p){waited=p;}});await waited;}
await event('install');assert.deepEqual(stored,['/offline.html']);
await event('push',{data:{json:()=>({body:'New message from Alice'})}});
assert.equal(shown[0].title,'ChatNow');assert.equal(shown[0].opts.body,'New message from Alice');
let closed=false;const note={close(){closed=true;}};
await event('notificationclick',{notification:note});assert.equal(closed,true);assert.equal(focus.length,1);
clients=[];await event('notificationclick',{notification:note});assert.deepEqual(opened,['/']);
let intercepted=false;
listeners.get('fetch')({request:{method:'GET',mode:'cors',url:'https://chatnow.example/api/messages'},respondWith(){intercepted=true;}});
assert.equal(intercepted,false);
console.log('PASS: iPhone service worker displays notification, focuses/opens app on tap, and never intercepts chat API.');
