import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';

class Element {
  constructor(tag='div'){this.tag=tag;this.listeners=new Map();this.attributes={};this.childNodes=[];this.hidden=false;this.disabled=false;this.value='';this.textContent='';this.style={};this.scrollHeight=100;this.scrollTop=0;this.clientHeight=100;this.classes=new Set();this.classList={add:(...names)=>names.forEach(n=>this.classes.add(n)),remove:(...names)=>names.forEach(n=>this.classes.delete(n)),toggle:(n,v)=>v?this.classes.add(n):this.classes.delete(n),contains:n=>this.classes.has(n)};}
  addEventListener(name,fn){this.listeners.set(name,fn);}
  emit(name,detail={}){return this.listeners.get(name)?.({preventDefault(){},...detail});}
  setAttribute(name,value){this.attributes[name]=value;}
  focus(){}
  append(...nodes){for(const node of nodes)this.childNodes.push(...(node.tag==='fragment'?node.childNodes:[node]));}
  prepend(...nodes){this.childNodes.unshift(...nodes.flatMap(n=>n.tag==='fragment'?n.childNodes:[n]));}
  replaceChildren(...nodes){this.childNodes=[];this.append(...nodes);}
  querySelector(){return new Element();}
  get children(){return this.childNodes;}
  showModal(){this.open=true;}
  close(){this.open=false;}
}
const source=readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
const ids=new Map([...source.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
const $=id=>{assert.ok(ids.has(id),'Missing HTML element: '+id);return ids.get(id);};
const loginButton=new Element(),usersButton=new Element(),groupsButton=new Element();
loginButton.dataset={mode:'login'};usersButton.dataset={adminKind:'users'};groupsButton.dataset={adminKind:'groups'};
const document={documentElement:new Element(),hidden:false,getElementById:$,querySelectorAll:selector=>selector==='[data-mode]'?[loginButton]:selector==='[data-admin-kind]'?[usersButton,groupsButton]:[],createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),dispatchEvent(){},addEventListener(){}};

let admin=false;const called=[];
const fetch=async(url,options)=>{
  called.push(url);let result={};
  if(url==='/api/admin/session')result={admin};
  else if(url==='/api/session')result={user:null};
  else if(url==='/api/admin/login'){assert.equal(JSON.parse(options.body).username,'admin@example.test');admin=true;result={admin:true};}
  else if(url.startsWith('/api/admin/directory?')){
    assert.equal(admin,true);
    const kind=new URL('https://example.test'+url).searchParams.get('kind');
    result={kind,items:kind==='users'?[{username:'Alice',created_at:Date.now()}]:[{name:'Study',creator:'Alice',member_count:3,created_at:Date.now()}],usersCount:1,groupsCount:1,total:1,offset:0,limit:50};
  }else if(url==='/api/admin/password-reset'){
    assert.equal(admin,true);assert.equal(JSON.parse(options.body).username,'Alice');assert.equal(JSON.parse(options.body).adminPassword,'fixture-password');
    result={code:'abcdef0123456789abcdef0123456789',expiresAt:Date.now()+1800000};
  }else if(url==='/api/password-reset'){
    assert.equal(admin,false);assert.deepEqual(JSON.parse(options.body),{username:'Alice',code:'abcdef0123456789abcdef0123456789',password:'new-fixture-password'});
    result={ok:true};
  }else if(url==='/api/admin/logout'){admin=false;result={ok:true};}
  return {ok:true,status:200,json:async()=>result};
};
vm.runInNewContext(readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),{document,navigator:{userAgent:'Android wv'},window:{matchMedia:()=>({matches:true})},fetch,setTimeout:()=>1,clearTimeout(){},AbortController,CustomEvent:class{},Date,console});
const drain=()=>new Promise(r=>setImmediate(r));
await drain();await drain();
loginButton.emit('click');$('username').value='admin@example.test';$('password').value='fixture-password';
await $('auth-form').emit('submit');await drain();
assert.equal($('admin-workspace').hidden,false);assert.equal($('messenger').hidden,true);
assert.equal($('admin-user-count').textContent,'1');
assert.equal($('admin-table-body').children[0].children[0].textContent,'Alice');
const resetButton=$('admin-table-body').children[0].children[2].children[0];
assert.equal(resetButton.textContent,'Reset password');resetButton.emit('click');assert.equal($('admin-reset-dialog').open,true);
$('admin-verify-password').value='fixture-password';await $('admin-reset-form').emit('submit');
assert.equal($('admin-reset-result').hidden,false);assert.equal($('admin-generated-code').value,'abcdef0123456789abcdef0123456789');
$('admin-reset-close').emit('click');assert.equal($('admin-generated-code').value,'');assert.equal($('admin-verify-password').value,'');
groupsButton.emit('click');await drain();
assert.equal($('admin-list-title').textContent,'Groups');assert.equal($('admin-table-body').children[0].children[0].textContent,'Study');
$('admin-search').value='study';await $('admin-search-form').emit('submit');await drain();
assert.ok(called.some(s=>s.includes('q=study')));
await $('admin-logout').emit('click');assert.equal($('admin-workspace').hidden,true);assert.equal($('admin-table-body').children.length,0);
assert.equal($('entry').hidden,false);
$('username').value='Alice';$('forgot-password').emit('click');assert.equal($('recovery-dialog').open,true);
$('recovery-code').value='abcdef0123456789abcdef0123456789';$('recovery-password').value='new-fixture-password';$('recovery-confirm').value='wrong';
await $('recovery-form').emit('submit');assert.match($('recovery-feedback').textContent,/match/);
$('recovery-confirm').value='new-fixture-password';await $('recovery-form').emit('submit');
assert.equal($('recovery-dialog').open,false);assert.equal($('recovery-password').value,'');assert.match($('auth-feedback').textContent,/Password reset/);
console.log('PASS: admin login route, dedicated workspace, user and group directory switching, search, and clearing on logout.');
