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
const document={documentElement:new Element(),hidden:false,getElementById:$,querySelectorAll:()=>[],createElement:tag=>new Element(tag),createDocumentFragment:()=>new Element('fragment'),dispatchEvent(){},addEventListener(){}};
const user={key:'alice',username:'Alice'};
const friends=['bob','carol','david'].map(key=>({key,username:key[0].toUpperCase()+key.slice(1),unread:0}));
const group={id:'a'.repeat(32),name:'Study group',members:[user,...friends.slice(0,2)],unread:0,joined_at:Date.now()};
const sent=[],calls=[];let groups=[],tooMany=false;
const fetch=async(url,opts)=>{
  const body=opts.body?JSON.parse(opts.body):null;calls.push({url,body});let result={ok:true},status=200;
  if(url==='/api/session')result={user};
  else if(url==='/api/friends')result={friends,incoming:[],outgoing:[],groups};
  else if(url==='/api/group-create'){assert.deepEqual(body,{name:'Study group',members:['bob','carol']});status=201;groups=[group];result={id:group.id};}
  else if(url==='/api/group-add'){assert.deepEqual(body,{groupId:group.id,members:['david']});if(tooMany){status=409;result={error:'A group can have up to 10 people, including you.',code:'group_full'};}else group.members.push(friends[2]);}
  else if(url==='/api/group-messages'){assert.equal(body.groupId,group.id);sent.push(body.message);}
  else if(url.startsWith('/api/group-messages?'))result={messages:[],hasMore:false};
  return {ok:status<400,status,json:async()=>JSON.parse(JSON.stringify(result))};
};
vm.runInNewContext(readFileSync(new URL('../public/app.js',import.meta.url),'utf8'),{document,navigator:{userAgent:'Android wv'},window:{confirm:()=>true,matchMedia:()=>({matches:true})},fetch,setTimeout:()=>1,clearTimeout(){},AbortController,CustomEvent:class{},Date,console});
const drain=()=>new Promise(r=>setImmediate(r));
await drain();await drain();
$('new-group').emit('click');assert.equal($('group-dialog').open,true);
assert.equal($('group-friend-options').children.length,3);
$('group-name').value='Study group';
for(const row of $('group-friend-options').children.slice(0,2)){const checkbox=row.children[2];checkbox.checked=true;checkbox.emit('change');}
assert.equal($('group-selection').textContent,'2 selected');
await $('group-form').emit('submit');await drain();
assert.equal($('group-dialog').open,false);
assert.equal($('conversation-title').textContent,'Study group');
assert.equal($('conversation-handle').textContent,'3 members');
assert.equal($('group-members-toggle').hidden,false);
$('message-input').value='Hi group';$('message-input').emit('input');await $('composer').emit('submit');
assert.deepEqual(sent,['Hi group']);
$('group-members-toggle').emit('click');assert.equal($('group-member-list').children.length,3);
$('group-add-people').emit('click');assert.equal($('group-friend-options').children.length,1);
const check=$('group-friend-options').children[0].children[2];check.checked=true;check.emit('change');
assert.equal($('group-feedback').hidden,true);tooMany=true;
await $('group-form').emit('submit');assert.equal($('group-feedback').hidden,false);assert.match($('group-feedback').textContent,/10 people/);
tooMany=false;await $('group-form').emit('submit');assert.equal($('conversation-handle').textContent,'4 members');
console.log('PASS: shared client creates and opens a group, sends messages, shows member list, invites friends, and only displays a capacity error on attempted addition.');
