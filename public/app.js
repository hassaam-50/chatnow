'use strict';
// The installed Android app already has a launcher; only the website needs APK links.
if(/Android/i.test(navigator.userAgent)&&/\bwv\b/i.test(navigator.userAgent)) document.documentElement.classList.add('android-webview');
const $=id=>document.getElementById(id);
const entry=$('entry'),messenger=$('messenger'),username=$('username'),password=$('password'),messages=$('messages'),list=$('message-list'),input=$('message-input');
let mode='create',user=null,view='chats',state={friends:[],incoming:[],outgoing:[]},active=null,epoch=0,chatEpoch=0,refreshTimer=null,refreshing=false,chatBusy=false,firstId=0,lastId=0,readSent=0,markBusy=false,sending=false,toastTimer=null;
let rendered=new Set();
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
function avatar(node,name){
  let index=0;for(const c of name.toLowerCase())index=(index*31+c.charCodeAt(0))>>>0;
  node.textContent=name.slice(0,2).toUpperCase();for(let i=0;i<6;i++)node.classList.remove('av'+i);node.classList.add('av'+index%6);
}
function feedback(node,text='',success=false){node.textContent=text;node.hidden=!text;node.classList.toggle('success',success);}
function toast(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3500);}
async function request(path,data){
  const options={cache:'no-store',credentials:'same-origin',signal:AbortSignal.timeout(25000)};
  if(data!==undefined)Object.assign(options,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  const response=await fetch('/api/'+path,options);
  let payload;try{payload=await response.json();}catch{throw Object.assign(new Error('Could not reach ChatNow.'),{status:response.status});}
  if(!response.ok)throw Object.assign(new Error(payload.error||'Something went wrong.'),{status:response.status,code:payload.code});
  return payload;
}
function setMode(next){
  mode=next;document.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('active',b.dataset.mode===mode);b.setAttribute('aria-pressed',String(b.dataset.mode===mode));});
  $('auth-title').textContent=mode==='create'?'Make yourself at home.':'Welcome back.';
  $('auth-description').textContent=mode==='create'?'Choose a username and password to join ChatNow.':'Log in to continue your conversations.';
  $('auth-submit').textContent=mode==='create'?'Create account':'Log in';
  password.autocomplete=mode==='create'?'new-password':'current-password';$('password-hint').hidden=mode==='login';
  feedback($('auth-feedback'));$('switch-login').hidden=true;
}
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
$('switch-login').addEventListener('click',()=>{setMode('login');password.focus();});
$('toggle-password').addEventListener('click',()=>{const showing=password.type==='password';password.type=showing?'text':'password';$('toggle-password').textContent=showing?'Hide':'Show';$('toggle-password').setAttribute('aria-label',showing?'Hide password':'Show password');});
$('auth-form').addEventListener('submit',async e=>{
  e.preventDefault();const submit=$('auth-submit');if(submit.disabled)return;
  const action=mode;submit.disabled=true;submit.textContent=action==='create'?'Creating…':'Logging in…';feedback($('auth-feedback'));
  try{const result=await request(action,{username:username.value,password:password.value});password.value='';openMessenger(result.user);}
  catch(err){
    if(err.code==='exists_match'){setMode('login');feedback($('auth-feedback'),err.message,true);password.focus();}
    else {feedback($('auth-feedback'),err.message);if(err.code==='exists')$('switch-login').hidden=false;}
  }finally{submit.disabled=false;submit.textContent=mode==='create'?'Create account':'Log in';}
});
function setConnection(connected,initial=false){$('connection').classList.toggle('offline',!connected);$('connection-text').textContent=connected?'Connected':initial?'Connecting':'Reconnecting…';}
function openMessenger(account){
  epoch++;user=account;state={friends:[],incoming:[],outgoing:[]};active=null;view='chats';refreshing=false;sending=false;
  entry.hidden=true;messenger.hidden=false;messenger.classList.remove('chat-open');$('chat-placeholder').hidden=false;$('conversation').hidden=true;
  $('my-username').textContent=user.username;$('my-handle').textContent='@'+user.username;avatar($('my-avatar'),user.username);
  $('search-friends').value='';$('add-panel').hidden=true;$('add-toggle').setAttribute('aria-expanded','false');feedback($('add-feedback'));feedback($('request-feedback'));
  switchView('chats');renderLists();setConnection(false,true);poll();
}
function closeMessenger(message=''){
  epoch++;chatEpoch++;user=null;active=null;clearTimeout(refreshTimer);refreshing=false;chatBusy=false;sending=false;
  messenger.hidden=true;messenger.classList.remove('chat-open');entry.hidden=false;
  password.value='';setMode('login');feedback($('auth-feedback'),message);username.focus();
}
$('logout').addEventListener('click',async()=>{try{await request('logout',{});closeMessenger();}catch(err){toast(err.message);}});
$('copy-name').addEventListener('click',async()=>{if(!user)return;try{await navigator.clipboard.writeText(user.username);toast('Username copied.');}catch{toast('Your username: '+user.username);}});
function switchView(next){
  view=next;document.querySelectorAll('[data-view]').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);b.setAttribute('aria-pressed',String(b.dataset.view===view));});
  $('chats-view').hidden=view!=='chats';$('requests-view').hidden=view!=='requests';if(view==='chats')renderFriends();else renderRequests();
}
document.querySelectorAll('[data-view]').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
function showAdd(){
  messenger.classList.remove('chat-open');$('add-panel').hidden=false;$('add-toggle').setAttribute('aria-expanded','true');$('friend-name').focus();feedback($('add-feedback'));
}
$('add-toggle').addEventListener('click',()=>{if($('add-panel').hidden)showAdd();else{$('add-panel').hidden=true;$('add-toggle').setAttribute('aria-expanded','false');}});
$('empty-add').addEventListener('click',showAdd);$('placeholder-add').addEventListener('click',showAdd);
$('add-panel').addEventListener('submit',async e=>{
  e.preventDefault();const submit=$('add-submit');if(submit.disabled)return;
  submit.disabled=true;feedback($('add-feedback'));
  try{const result=await request('friend-request',{username:$('friend-name').value});$('friend-name').value='';feedback($('add-feedback'),'Request sent to '+result.username+'.',true);await refreshFriends();switchView('requests');}
  catch(err){if(err.status===401)closeMessenger('Your session expired. Please log in again.');else feedback($('add-feedback'),err.message);}
  finally{submit.disabled=false;}
});
function dateShort(ms){if(!ms)return '';const date=new Date(ms),now=new Date();return date.toDateString()===now.toDateString()?date.toLocaleTimeString(undefined,{hour:'numeric',minute:'2-digit'}):date.toLocaleDateString(undefined,{month:'short',day:'numeric'});}
function badge(node,count){node.textContent=count>99?'99+':String(count);node.hidden=count<1;}
function renderLists(){
  badge($('unread-total'),state.friends.reduce((n,f)=>n+f.unread,0));badge($('request-total'),state.incoming.length);
  renderFriends();renderRequests();
}
function renderFriends(){
  const search=$('search-friends').value.toLowerCase().trim();
  const rows=state.friends.filter(f=>f.username.toLowerCase().includes(search)),container=$('friend-list'),fragment=document.createDocumentFragment();
  for(const friend of rows){
    const button=el('button','friend-row'+(active?.key===friend.key?' selected':'')+(friend.unread?' unread':''));button.type='button';button.setAttribute('aria-label','Chat with '+friend.username+(friend.unread?', '+friend.unread+' unread messages':''));
    const icon=el('span','avatar');avatar(icon,friend.username);
    const info=el('div','friend-info'),top=el('div','friend-info-top'),name=el('strong','',friend.username);
    top.append(name,el('time','friend-time',dateShort(friend.last_at)));
    const meta=el('div','friend-meta'),preview=el('span','friend-preview',friend.last_message?(friend.last_sender===user?.key?'You: ':'')+friend.last_message:'Start a conversation');
    meta.append(preview);if(friend.unread)meta.append(el('span','badge',friend.unread>99?'99+':friend.unread));
    info.append(top,meta);button.append(icon,info);button.addEventListener('click',()=>chooseFriend(friend));fragment.append(button);
  }
  container.replaceChildren(fragment);$('friends-empty').hidden=rows.length>0;
  $('friends-empty').querySelector('strong').textContent=search?'No matching conversations':'No conversations yet';
  $('friends-empty').querySelector('p').textContent=search?'Try another username.':'Add a friend by username to start chatting.';
  $('empty-add').hidden=!!search;
}
$('search-friends').addEventListener('input',renderFriends);
function renderRequests(){
  $('incoming-count').textContent=state.incoming.length?'· '+state.incoming.length:'';
  $('outgoing-count').textContent=state.outgoing.length?'· '+state.outgoing.length:'';
  for(const type of ['incoming','outgoing']){
    const fragment=document.createDocumentFragment();
    for(const friend of state[type]){
      const row=el('article','request-card'),icon=el('span','avatar');avatar(icon,friend.username);
      const name=el('div','request-name');name.append(el('strong','',friend.username),el('small','',type==='incoming'?'Wants to connect':'Awaiting response'));
      const actions=el('div','request-actions');
      const options=type==='incoming'?[['accept','Accept'],['decline','Decline']]:[['cancel','Cancel request']];
      for(const [action,label] of options){const b=el('button',action,label);b.type='button';b.addEventListener('click',()=>handleResponse(friend,action,actions));actions.append(b);}
      row.append(icon,name,actions);fragment.append(row);
    }
    $(type+'-list').replaceChildren(fragment);$(type+'-empty').hidden=state[type].length>0;
  }
}
async function handleResponse(friend,action,actions){
  for(const b of actions.children)b.disabled=true;feedback($('request-feedback'));
  try{
    await request('friend-response',{username:friend.username,action});
    await refreshFriends();
    if(action==='accept'){switchView('chats');chooseFriend(state.friends.find(f=>f.key===friend.key)||friend);toast('You are now friends.');}
    else if(action==='decline')toast('Request declined.');
    else toast('Request cancelled.');
  }catch(err){if(err.status===401)closeMessenger('Your session expired. Please log in again.');else{feedback($('request-feedback'),err.message);for(const b of actions.children)b.disabled=false;}}
}
async function refreshFriends(){
  if(!user)return;
  const current=epoch,prev=state,results=await request('friends');
  if(epoch!==current||!user)return;
  const changed=JSON.stringify(state)!==JSON.stringify(results);state=results;
  if(changed)renderLists();
  if(active&&!state.friends.some(f=>f.key===active.key))closeConversation();
  if(!active&&prev.outgoing.length){
    const accepted=state.friends.find(f=>prev.outgoing.some(o=>o.key===f.key));
    if(accepted){switchView('chats');chooseFriend(accepted);}
  }
}
function schedule(delay=3000){clearTimeout(refreshTimer);if(user)refreshTimer=setTimeout(poll,delay);}
async function poll(){
  if(!user||refreshing)return;
  const current=epoch;refreshing=true;
  try{await refreshFriends();if(epoch!==current||!user)return;if(active)await loadMessages();setConnection(true);}
  catch(err){if(epoch!==current)return;if(err.status===401){closeMessenger('Your session expired. Please log in again.');return;}setConnection(false);}
  finally{if(epoch===current){refreshing=false;schedule(document.hidden?12000:3000);}}
}
function closeConversation(){
  chatEpoch++;active=null;chatBusy=false;markBusy=false;messenger.classList.remove('chat-open');$('conversation').hidden=true;$('chat-placeholder').hidden=false;renderFriends();
}
$('back').addEventListener('click',()=>{messenger.classList.remove('chat-open');switchView('chats');});
function chooseFriend(friend){
  if(!user)return;switchView('chats');messenger.classList.add('chat-open');
  if(active?.key===friend.key){bottom();return;}
  chatEpoch++;active=friend;chatBusy=false;markBusy=false;firstId=lastId=readSent=0;sending=false;rendered.clear();list.replaceChildren();$('history-wrap').hidden=true;$('message-empty').hidden=false;$('new-wrap').hidden=true;feedback($('send-feedback'));
  $('chat-placeholder').hidden=true;$('conversation').hidden=false;
  $('conversation-title').textContent=friend.username;$('conversation-handle').textContent='@'+friend.username;avatar($('friend-avatar'),friend.username);avatar($('greeting-avatar'),friend.username);
  $('greeting-title').textContent='Say hello to '+friend.username+'!';input.value='';input.placeholder='Message '+friend.username+'…';resizeInput();renderFriends();
  loadMessages(true).catch(handleChatError);
}
const nearBottom=()=>messages.scrollHeight-messages.scrollTop-messages.clientHeight<100;
function bottom(){messages.scrollTop=messages.scrollHeight;$('new-wrap').hidden=true;markRead();}
$('jump-bottom').addEventListener('click',bottom);
messages.addEventListener('scroll',()=>{if(nearBottom()){$('new-wrap').hidden=true;markRead();}});
function visibleChat(){return !document.hidden&&!!active&&(!window.matchMedia('(max-width:620px)').matches||messenger.classList.contains('chat-open'));}
function messageNode(message){
  const row=el('article','message-row'+(message.username_key===user.key?' own':'')),icon=el('span','avatar');avatar(icon,message.username);
  const content=el('div','message-content'),meta=el('div','message-meta'),time=el('time','',dateShort(message.created_at));
  const date=new Date(message.created_at);time.dateTime=date.toISOString();time.title=date.toLocaleString();
  meta.append(el('strong','',message.username),time);content.append(meta,el('div','bubble',message.body));row.append(icon,content);return row;
}
function renderMessages(items,prepend=false){
  const fragment=document.createDocumentFragment(),beforeHeight=messages.scrollHeight,beforeTop=messages.scrollTop,near=nearBottom();let count=0;
  for(const item of items){if(rendered.has(item.id))continue;rendered.add(item.id);fragment.append(messageNode(item));firstId=firstId?Math.min(firstId,item.id):item.id;lastId=Math.max(lastId,item.id);count++;}
  if(prepend){list.prepend(fragment);messages.scrollTop=beforeTop+messages.scrollHeight-beforeHeight;}
  else{list.append(fragment);if(near||items.some(m=>m.username_key===user.key))bottom();else if(count)$('new-wrap').hidden=false;}
  $('message-empty').hidden=rendered.size>0;
}
function handleChatError(err){
  if(err.status===401)closeMessenger('Your session expired. Please log in again.');
  else if(err.status===403){closeConversation();toast('You must be friends to chat.');}
  else{setConnection(false);feedback($('send-feedback'),err.message);}
}
async function loadMessages(initial=false){
  if(!active||chatBusy)return;
  const current=chatEpoch,friend=active,starting=!lastId;
  chatBusy=true;
  try{
    let data=await request('messages?with='+encodeURIComponent(friend.username)+(lastId?'&after='+lastId:''));
    if(current!==chatEpoch||!active)return;
    if(starting)$('history-wrap').hidden=!data.hasMore;
    renderMessages(data.messages);
    while(!starting&&data.hasMore){data=await request('messages?with='+encodeURIComponent(friend.username)+'&after='+lastId);if(current!==chatEpoch||!active)return;renderMessages(data.messages);}
    if(initial)bottom();
    if(nearBottom())markRead();
  }catch(err){if(current===chatEpoch)throw err;}
  finally{if(current===chatEpoch)chatBusy=false;}
}
async function markRead(){
  if(!active||!visibleChat()||!nearBottom()||lastId<=readSent||markBusy)return;
  const current=chatEpoch,position=lastId,friend=active;markBusy=true;
  try{await request('read',{username:friend.username,lastId:position});if(current===chatEpoch){readSent=position;const f=state.friends.find(f=>f.key===friend.key);if(f&&f.unread){f.unread=0;renderLists();}}}
  catch{}finally{if(current===chatEpoch)markBusy=false;}
}
$('older').addEventListener('click',async()=>{
  if(!active||!firstId)return;
  const current=chatEpoch,button=$('older'),friend=active;button.disabled=true;
  try{const data=await request('messages?with='+encodeURIComponent(friend.username)+'&before='+firstId);if(current!==chatEpoch)return;renderMessages(data.messages,true);$('history-wrap').hidden=!data.hasMore;}
  catch(err){if(current===chatEpoch)handleChatError(err);}
  finally{button.disabled=false;}
});
function resizeInput(){input.style.height='auto';input.style.height=Math.min(input.scrollHeight,140)+'px';$('char-count').textContent=input.value.length+' / 2000';$('send').disabled=sending||!active||!input.value.trim();}
input.addEventListener('input',resizeInput);input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!$('send').disabled)$('composer').requestSubmit();}});
$('composer').addEventListener('submit',async e=>{
  e.preventDefault();const body=input.value.trim();if(!active||!body||sending)return;
  const current=chatEpoch,friend=active;sending=true;resizeInput();feedback($('send-feedback'));
  try{await request('messages',{username:friend.username,message:body});if(chatEpoch!==current)return;if(input.value.trim()===body)input.value='';await loadMessages();bottom();await refreshFriends();}
  catch(err){if(current===chatEpoch)handleChatError(err);}
  finally{if(current===chatEpoch){sending=false;resizeInput();input.focus();}}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&user){clearTimeout(refreshTimer);poll();markRead();}});
(async()=>{const submit=$('auth-submit');submit.disabled=true;try{const result=await request('session');if(result.user)openMessenger(result.user);}catch{feedback($('auth-feedback'),'Could not connect to ChatNow. Try logging in again.');}finally{submit.disabled=false;}})();
