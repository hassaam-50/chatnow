import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
class Element {
  constructor(){this.listeners=new Map();this.hidden=false;this.disabled=false;this.textContent='';}
  addEventListener(name,fn){this.listeners.set(name,fn);}
  emit(name,detail={}){this.listeners.get(name)?.(detail);}
  focus(){}
}
const root={classList:{add(){}}},elements=new Map();
for(const id of ['ios-install-dialog','close-ios-install','ios-notifications','ios-push-toggle','ios-push-status'])elements.set(id,new Element());
const dialog=elements.get('ios-install-dialog'),install=new Element();
dialog.showModal=()=>{dialog.open=true;};dialog.close=()=>{dialog.open=false;dialog.emit('close');};
const events=new Element(),document={documentElement:root,hidden:false,getElementById:id=>elements.get(id),querySelectorAll:()=>[install],addEventListener:events.addEventListener.bind(events)};
const endpoints=[],writes=new Map(),notification={permission:'default'};
let subscription=null,insideTap=false;
const device={endpoint:'https://web.push.apple.com/test',toJSON(){return {endpoint:this.endpoint,keys:{auth:'auth',p256dh:'key'}};},async unsubscribe(){subscription=null;return true;}};
const registration={pushManager:{
  async getSubscription(){return subscription;},
  async subscribe(){assert.equal(insideTap,true,'Safari push subscribe must start in a direct tap');notification.permission='granted';subscription=device;return subscription;}
}};
const navigator={userAgent:'iPhone',standalone:true,serviceWorker:{register:async()=>registration,ready:Promise.resolve(registration)}};
const window={matchMedia:()=>({matches:true}),navigator,PushManager:function(){},Notification:notification};
const fetch=async(url,opts)=>{endpoints.push({url,body:opts.body});return {ok:true,async json(){return {publicKey:'BAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'};}};};
const localStorage={getItem:k=>writes.get(k)||null,setItem:(k,v)=>writes.set(k,v),removeItem:k=>writes.delete(k)};
vm.runInNewContext(readFileSync(new URL('../public/ios.js',import.meta.url),'utf8'),{window,navigator,document,Notification:notification,fetch,atob,Uint8Array,localStorage});
install.emit('click');assert.equal(dialog.open,true);
elements.get('close-ios-install').emit('click');assert.equal(dialog.open,false);
const button=elements.get('ios-push-toggle'),drain=()=>new Promise(r=>setImmediate(r));
events.emit('chatnow:account',{detail:'alice'});await drain();assert.equal(button.textContent,'Enable');assert.equal(button.disabled,false);
insideTap=true;button.emit('click');insideTap=false;await drain();
assert.equal(button.textContent,'Disable');assert.equal(endpoints.filter(e=>e.url.endsWith('/subscribe')).length,1);
button.emit('click');await drain();assert.equal(button.textContent,'Enable');assert.equal(endpoints.filter(e=>e.url.endsWith('/remove')).length,1);
assert.equal(writes.get('chatnow-ios-push-disabled'),'1');
events.emit('chatnow:account',{detail:null});assert.equal(elements.get('ios-notifications').hidden,true);
console.log('PASS: iOS install dialog, notification activation directly from tap, subscribe/disable, and logout UI.');
