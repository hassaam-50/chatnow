'use strict';
// The installed Android app already has a launcher; only the website needs APK links.
if(/Android/i.test(navigator.userAgent)&&/\bwv\b/i.test(navigator.userAgent)) document.documentElement.classList.add('android-webview');
const $=id=>document.getElementById(id);
const entry=$('entry'),messenger=$('messenger'),username=$('username'),password=$('password'),messages=$('messages'),list=$('message-list'),input=$('message-input');
let mode='create',user=null,view='chats',state={friends:[],incoming:[],outgoing:[],groups:[]},active=null,epoch=0,chatEpoch=0,refreshTimer=null,refreshing=false,chatBusy=false,firstId=0,lastId=0,readSent=0,markBusy=false,sending=false,toastTimer=null;
let rendered=new Set();
function el(tag,cls,text){const node=document.createElement(tag);if(cls)node.className=cls;if(text!==undefined)node.textContent=text;return node;}
function avatar(node,name){
  let index=0;for(const c of name.toLowerCase())index=(index*31+c.charCodeAt(0))>>>0;
  node.textContent=name.slice(0,2).toUpperCase();for(let i=0;i<6;i++)node.classList.remove('av'+i);node.classList.add('av'+index%6);
}
function feedback(node,text='',success=false){node.textContent=text;node.hidden=!text;node.classList.toggle('success',success);}
function toast(text){clearTimeout(toastTimer);$('toast').textContent=text;$('toast').hidden=false;toastTimer=setTimeout(()=>$('toast').hidden=true,3500);}
async function request(path,data){
  const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),25000);
  const options={cache:'no-store',credentials:'same-origin',signal:controller.signal};
  if(data!==undefined)Object.assign(options,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(data)});
  let response;try{response=await fetch('/api/'+path,options);}finally{clearTimeout(timeout);}
  let payload;try{payload=await response.json();}catch{throw Object.assign(new Error('Could not reach ChatNow.'),{status:response.status});}
  if(!response.ok)throw Object.assign(new Error(payload.error||'Something went wrong.'),{status:response.status,code:payload.code});
  return payload;
}
function setMode(next){
  mode=next;document.querySelectorAll('[data-mode]').forEach(b=>{b.classList.toggle('active',b.dataset.mode===mode);b.setAttribute('aria-pressed',String(b.dataset.mode===mode));});
  $('auth-title').textContent=mode==='create'?'Make yourself at home.':'Welcome back.';
  $('auth-description').textContent=mode==='create'?'Choose a username and password to join ChatNow.':'Log in to continue your conversations.';
  $('auth-submit').textContent=mode==='create'?'Create account':'Log in';
  $('forgot-password').hidden=mode!=='login';$('username-hint').hidden=mode==='login';username.maxLength=mode==='create'?24:128;
  password.autocomplete=mode==='create'?'new-password':'current-password';$('password-hint').hidden=mode==='login';
  feedback($('auth-feedback'));$('switch-login').hidden=true;
}
document.querySelectorAll('[data-mode]').forEach(b=>b.addEventListener('click',()=>setMode(b.dataset.mode)));
$('switch-login').addEventListener('click',()=>{setMode('login');password.focus();});
$('toggle-password').addEventListener('click',()=>{const showing=password.type==='password';password.type=showing?'text':'password';$('toggle-password').textContent=showing?'Hide':'Show';$('toggle-password').setAttribute('aria-label',showing?'Hide password':'Show password');});
$('auth-form').addEventListener('submit',async e=>{
  e.preventDefault();const submit=$('auth-submit');if(submit.disabled)return;
  const action=mode;submit.disabled=true;submit.textContent=action==='create'?'Creating…':'Logging in…';feedback($('auth-feedback'));
  try{
    const result=await request(action==='login'&&username.value.includes('@')?'admin/login':action,{username:username.value,password:password.value});
    password.value='';if(result.admin)openAdmin();else openMessenger(result.user);
  }
  catch(err){
    if(err.code==='exists_match'){setMode('login');feedback($('auth-feedback'),err.message,true);password.focus();}
    else {feedback($('auth-feedback'),err.message);if(err.code==='exists')$('switch-login').hidden=false;}
  }finally{submit.disabled=false;submit.textContent=mode==='create'?'Create account':'Log in';}
});
function setConnection(connected,initial=false){$('connection').classList.toggle('offline',!connected);$('connection-text').textContent=connected?'Connected':initial?'Connecting':'Reconnecting…';}
function openMessenger(account){
  epoch++;user=account;state={friends:[],incoming:[],outgoing:[],groups:[]};active=null;view='chats';refreshing=false;sending=false;
  document.dispatchEvent(new CustomEvent('chatnow:account',{detail:account.key}));
  entry.hidden=true;messenger.hidden=false;messenger.classList.remove('chat-open');$('chat-placeholder').hidden=false;$('conversation').hidden=true;
  $('my-username').textContent=user.username;$('my-handle').textContent='@'+user.username;avatar($('my-avatar'),user.username);
  $('search-friends').value='';$('add-panel').hidden=true;$('add-toggle').setAttribute('aria-expanded','false');feedback($('add-feedback'));feedback($('request-feedback'));
  switchView('chats');renderLists();setConnection(false,true);poll();
}
function closeMessenger(message=''){
  document.dispatchEvent(new CustomEvent('chatnow:account',{detail:null}));
  closeGroupDialog();epoch++;chatEpoch++;user=null;active=null;clearTimeout(refreshTimer);refreshing=false;chatBusy=false;sending=false;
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
const conversations=()=>[...state.friends,...state.groups].sort((a,b)=>(b.last_at||b.joined_at||b.updated_at||0)-(a.last_at||a.joined_at||a.updated_at||0));
const isGroup=chat=>chat?.kind==='group';
const groupCount=chat=>chat.members.length+' member'+(chat.members.length===1?'':'s');
function chatPath(chat,suffix=''){return (isGroup(chat)?'group-messages?id='+encodeURIComponent(chat.id):'messages?with='+encodeURIComponent(chat.username))+suffix;}
function chatPayload(chat,extra){return {...(isGroup(chat)?{groupId:chat.id}:{username:chat.username}),...extra};}
function renderLists(){
  badge($('unread-total'),conversations().reduce((n,f)=>n+f.unread,0));badge($('request-total'),state.incoming.length);
  renderFriends();renderRequests();
}
function renderFriends(){
  const search=$('search-friends').value.toLowerCase().trim();
  const rows=conversations().filter(f=>f.username.toLowerCase().includes(search)),container=$('friend-list'),fragment=document.createDocumentFragment();
  for(const friend of rows){
    const button=el('button','friend-row'+(active?.key===friend.key?' selected':'')+(friend.unread?' unread':''));button.type='button';button.setAttribute('aria-label',(isGroup(friend)?'Open group ':'Chat with ')+friend.username+(friend.unread?', '+friend.unread+' unread messages':''));
    const icon=el('span','avatar'+(isGroup(friend)?' group-avatar':''));avatar(icon,friend.username);
    const info=el('div','friend-info'),top=el('div','friend-info-top'),name=el('strong','',friend.username);
    top.append(name,el('time','friend-time',dateShort(friend.last_at)));
    const meta=el('div','friend-meta'),preview=el('span','friend-preview',friend.last_message?(friend.last_sender===user?.key?'You: ':isGroup(friend)?(friend.last_sender_name||'Member')+': ':'')+friend.last_message:isGroup(friend)?'Group · '+groupCount(friend):'Start a conversation');
    meta.append(preview);if(friend.unread)meta.append(el('span','badge',friend.unread>99?'99+':friend.unread));
    info.append(top,meta);button.append(icon,info);button.addEventListener('click',()=>chooseFriend(friend));fragment.append(button);
  }
  container.replaceChildren(fragment);$('friends-empty').hidden=rows.length>0;
  $('friends-empty').querySelector('strong').textContent=search?'No matching conversations':'No conversations yet';
  $('friends-empty').querySelector('p').textContent=search?'Try another name.':'Add a friend by username to start chatting.';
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
  results.groups=(results.groups||[]).map(g=>({...g,kind:'group',key:'group:'+g.id,username:g.name}));
  const changed=JSON.stringify(state)!==JSON.stringify(results);state=results;
  if(changed)renderLists();
  if(active){const latest=conversations().find(f=>f.key===active.key);if(!latest)closeConversation();else{active=latest;updateChatHeader();}}
  if(changed&&groupDialog.open&&groupMode==='manage')renderGroupMembers();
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
  if(groupDialog.open&&groupMode!=='create')closeGroupDialog();
  chatEpoch++;active=null;chatBusy=false;markBusy=false;messenger.classList.remove('chat-open');$('conversation').hidden=true;$('chat-placeholder').hidden=false;renderFriends();
}
$('back').addEventListener('click',()=>{messenger.classList.remove('chat-open');switchView('chats');});
function updateChatHeader(){
  if(!active)return;
  $('conversation-title').textContent=active.username;
  $('conversation-handle').textContent=isGroup(active)?groupCount(active):'@'+active.username;
  $('private-label').hidden=isGroup(active);$('group-members-toggle').hidden=!isGroup(active);
  for(const id of ['friend-avatar','greeting-avatar']){avatar($(id),active.username);$(id).classList.toggle('group-avatar',isGroup(active));}
}
function chooseFriend(friend){
  if(!user)return;switchView('chats');messenger.classList.add('chat-open');
  if(active?.key===friend.key){bottom();return;}
  chatEpoch++;active=friend;chatBusy=false;markBusy=false;firstId=lastId=readSent=0;sending=false;rendered.clear();list.replaceChildren();$('history-wrap').hidden=true;$('message-empty').hidden=false;$('new-wrap').hidden=true;feedback($('send-feedback'));
  $('chat-placeholder').hidden=true;$('conversation').hidden=false;
  updateChatHeader();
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
  else if(err.status===403){closeConversation();toast(err.message);}
  else{setConnection(false);feedback($('send-feedback'),err.message);}
}
async function loadMessages(initial=false){
  if(!active||chatBusy)return;
  const current=chatEpoch,friend=active,starting=!lastId;
  chatBusy=true;
  try{
    let data=await request(chatPath(friend,lastId?'&after='+lastId:''));
    if(current!==chatEpoch||!active)return;
    if(starting)$('history-wrap').hidden=!data.hasMore;
    renderMessages(data.messages);
    while(!starting&&data.hasMore){data=await request(chatPath(friend,'&after='+lastId));if(current!==chatEpoch||!active)return;renderMessages(data.messages);}
    if(initial)bottom();
    if(nearBottom())markRead();
  }catch(err){if(current===chatEpoch)throw err;}
  finally{if(current===chatEpoch)chatBusy=false;}
}
async function markRead(){
  if(!active||!visibleChat()||!nearBottom()||lastId<=readSent||markBusy)return;
  const current=chatEpoch,position=lastId,friend=active;markBusy=true;
  try{await request(isGroup(friend)?'group-read':'read',chatPayload(friend,{lastId:position}));if(current===chatEpoch){readSent=position;const f=conversations().find(f=>f.key===friend.key);if(f&&f.unread){f.unread=0;renderLists();}}}
  catch{}finally{if(current===chatEpoch)markBusy=false;}
}
$('older').addEventListener('click',async()=>{
  if(!active||!firstId)return;
  const current=chatEpoch,button=$('older'),friend=active;button.disabled=true;
  try{const data=await request(chatPath(friend,'&before='+firstId));if(current!==chatEpoch)return;renderMessages(data.messages,true);$('history-wrap').hidden=!data.hasMore;}
  catch(err){if(current===chatEpoch)handleChatError(err);}
  finally{button.disabled=false;}
});
function resizeInput(){input.style.height='auto';input.style.height=Math.min(input.scrollHeight,140)+'px';$('char-count').textContent=input.value.length+' / 2000';$('send').disabled=sending||!active||!input.value.trim();}
input.addEventListener('input',resizeInput);input.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();if(!$('send').disabled)$('composer').requestSubmit();}});
$('composer').addEventListener('submit',async e=>{
  e.preventDefault();const body=input.value.trim();if(!active||!body||sending)return;
  const current=chatEpoch,friend=active;sending=true;resizeInput();feedback($('send-feedback'));
  try{await request(isGroup(friend)?'group-messages':'messages',chatPayload(friend,{message:body}));if(chatEpoch!==current)return;if(input.value.trim()===body)input.value='';await loadMessages();bottom();await refreshFriends();}
  catch(err){if(current===chatEpoch)handleChatError(err);}
  finally{if(current===chatEpoch){sending=false;resizeInput();input.focus();}}
});
// Group creation, member management and invitations are shared by every client.
const groupDialog=$('group-dialog');
let groupMode='create',groupTarget=null,groupSelected=new Set();
const currentGroup=()=>state.groups.find(g=>g.id===groupTarget);
function closeGroupDialog(){if(groupDialog.open)groupDialog.close();}
function renderGroupMembers(){
  const group=currentGroup();if(!group){closeGroupDialog();return;}
  $('group-dialog-title').textContent=group.name;
  $('group-dialog-description').textContent=groupCount(group);
  const fragment=document.createDocumentFragment();
  for(const member of group.members){
    const row=el('div','group-person'),icon=el('span','avatar');avatar(icon,member.username);
    row.append(icon,el('strong','',member.username+(member.key===user?.key?' (you)':'')));fragment.append(row);
  }
  $('group-member-list').replaceChildren(fragment);
}
function renderGroupOptions(){
  const excluded=new Set((currentGroup()?.members||[]).map(m=>m.key)),query=$('group-search').value.toLowerCase().trim();
  const eligible=state.friends.filter(f=>!excluded.has(f.key));
  const fragment=document.createDocumentFragment();
  for(const friend of eligible.filter(f=>f.username.toLowerCase().includes(query))){
    const row=el('label','group-person'),icon=el('span','avatar');avatar(icon,friend.username);
    const check=el('input');check.type='checkbox';check.checked=groupSelected.has(friend.key);
    check.addEventListener('change',()=>{if(check.checked)groupSelected.add(friend.key);else groupSelected.delete(friend.key);updateGroupSelection();});
    row.append(icon,el('strong','',friend.username),check);fragment.append(row);
  }
  if(!fragment.childNodes.length)fragment.append(el('p','small-empty',eligible.length?'No matching friends.':'No friends available to add.'));
  $('group-friend-options').replaceChildren(fragment);updateGroupSelection();
}
function updateGroupSelection(){$('group-selection').textContent=groupSelected.size?groupSelected.size+' selected':'';}
function showGroupDialog(next,id=null){
  groupMode=next;groupTarget=id;groupSelected=new Set();
  $('group-form').hidden=next==='manage';$('group-manage').hidden=next!=='manage';
  $('group-name-wrap').hidden=next!=='create';$('group-name').required=next==='create';$('group-name').value='';$('group-search').value='';
  feedback($('group-feedback'));feedback($('group-manage-feedback'));$('group-submit').disabled=false;$('group-leave').disabled=false;
  if(next==='manage')renderGroupMembers();
  else{
    $('group-dialog-title').textContent=next==='create'?'New group':'Add people';
    $('group-dialog-description').textContent=next==='create'?'Choose friends to start a group conversation.':(currentGroup()?.name||'');
    $('group-submit').textContent=next==='create'?'Create group':'Add people';renderGroupOptions();
  }
  if(!groupDialog.open)groupDialog.showModal();
}
$('new-group').addEventListener('click',()=>{if(user)showGroupDialog('create');});
$('group-members-toggle').addEventListener('click',()=>{if(isGroup(active))showGroupDialog('manage',active.id);});
$('group-close').addEventListener('click',closeGroupDialog);
$('group-add-people').addEventListener('click',()=>showGroupDialog('add',groupTarget));
$('group-search').addEventListener('input',renderGroupOptions);
$('group-form').addEventListener('submit',async e=>{
  e.preventDefault();if(!user||$('group-submit').disabled)return;
  const creating=groupMode==='create',target=groupTarget,members=[...groupSelected],button=$('group-submit'),current=epoch;
  if(members.length<(creating?2:1)){feedback($('group-feedback'),creating?'Choose at least two friends.':'Choose someone to add.');return;}
  button.disabled=true;feedback($('group-feedback'));
  try{
    const result=await request(creating?'group-create':'group-add',creating?{name:$('group-name').value,members}:{groupId:target,members});
    if(epoch!==current)return;
    closeGroupDialog();toast(creating?'Group created.':'People added.');
    await refreshFriends();
    const group=state.groups.find(g=>g.id===(creating?result.id:target));if(group&&user)chooseFriend(group);
  }catch(err){if(epoch!==current)return;if(err.status===401)closeMessenger('Your session expired. Please log in again.');else if(groupDialog.open)feedback($('group-feedback'),err.message);else toast(err.message);}
  finally{button.disabled=false;}
});
$('group-leave').addEventListener('click',async()=>{
  if(!user||!currentGroup()||$('group-leave').disabled||!window.confirm('Leave this group? A group member will need to add you again.'))return;
  const id=groupTarget,current=epoch,button=$('group-leave');button.disabled=true;
  try{await request('group-leave',{groupId:id});if(epoch!==current)return;closeGroupDialog();if(active?.id===id)closeConversation();await refreshFriends();toast('You left the group.');}
  catch(err){if(epoch!==current)return;if(err.status===401)closeMessenger('Your session expired. Please log in again.');else feedback($('group-manage-feedback'),err.message);}
  finally{button.disabled=false;}
});
// The administrator directory has its own session, UI and data path.
const adminWorkspace=$('admin-workspace');
let adminActive=false,adminKind='users',adminOffset=0,adminQuery='',adminRequest=0,adminLimit=50;
const adminDate=ms=>new Date(ms).toLocaleString(undefined,{year:'numeric',month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});
function clearAdminData(){
  $('admin-table-body').replaceChildren();$('admin-table-head').replaceChildren();
  $('admin-user-count').textContent='—';$('admin-group-count').textContent='—';$('admin-total').textContent='';$('admin-range').textContent='';
  $('admin-empty').hidden=true;$('admin-prev').disabled=true;$('admin-next').disabled=true;
}
function openAdmin(){
  adminActive=true;adminKind='users';adminOffset=0;adminQuery='';$('admin-search').value='';
  entry.hidden=true;messenger.hidden=true;adminWorkspace.hidden=false;clearAdminData();selectAdminKind('users');
}
function closeAdmin(message=''){
  closeAdminReset();adminActive=false;adminRequest++;adminWorkspace.hidden=true;clearAdminData();
  $('admin-search').value='';entry.hidden=false;password.value='';setMode('login');feedback($('auth-feedback'),message);username.focus();
}
function selectAdminKind(kind){
  adminKind=kind;adminOffset=0;adminQuery='';$('admin-search').value='';
  document.querySelectorAll('[data-admin-kind]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.adminKind===kind)));
  $('admin-list-title').textContent=kind==='users'?'Users':'Groups';
  $('admin-search').placeholder=kind==='users'?'Search usernames':'Search groups or creators';
  loadAdmin();
}
async function loadAdmin(){
  if(!adminActive)return;
  const current=++adminRequest,kind=adminKind,offset=adminOffset;
  $('admin-table-body').replaceChildren();$('admin-table-head').replaceChildren();$('admin-empty').hidden=true;
  $('admin-total').textContent='Loading…';$('admin-range').textContent='';$('admin-prev').disabled=true;$('admin-next').disabled=true;$('admin-refresh').disabled=true;
  feedback($('admin-feedback'));
  try{
    const data=await request('admin/directory?kind='+kind+'&offset='+offset+'&q='+encodeURIComponent(adminQuery));
    if(current!==adminRequest||!adminActive)return;
    $('admin-user-count').textContent=String(data.usersCount);$('admin-group-count').textContent=String(data.groupsCount);
    const header=el('tr');
    for(const title of kind==='users'?['Username','Registered','Actions']:['Group name','Creator','Members','Created']){const cell=el('th','',title);cell.scope='col';header.append(cell);}
    $('admin-table-head').replaceChildren(header);
    const fragment=document.createDocumentFragment();
    for(const row of data.items){
      const tr=el('tr');
      const values=kind==='users'?[row.username,adminDate(row.created_at)]:[row.name,row.creator,String(row.member_count),adminDate(row.created_at)];
      for(let i=0;i<values.length;i++){const cell=el('td',i===0?'admin-cell-name':'',values[i]);tr.append(cell);}
      if(kind==='users'){
        const cell=el('td','admin-action-cell'),button=el('button','secondary reset-action','Reset password');
        button.type='button';button.setAttribute('aria-label','Reset password for '+row.username);
        button.addEventListener('click',()=>showAdminReset(row.username));cell.append(button);tr.append(cell);
      }
      fragment.append(tr);
    }
    $('admin-table-body').replaceChildren(fragment);
    $('admin-empty').hidden=!!data.items.length;
    $('admin-total').textContent=data.total+' '+(kind==='users'?'user':'group')+(data.total===1?'':'s');
    $('admin-range').textContent=data.total&&data.items.length?(offset+1)+'–'+(offset+data.items.length)+' of '+data.total:'0 results';
    adminLimit=data.limit;$('admin-prev').disabled=offset===0;$('admin-next').disabled=offset+data.items.length>=data.total||!data.items.length;
  }catch(err){
    if(current!==adminRequest||!adminActive)return;
    if(err.status===401){closeAdmin('Your admin session expired. Log in again.');return;}
    $('admin-total').textContent='';feedback($('admin-feedback'),err.message);
  }finally{if(current===adminRequest)$('admin-refresh').disabled=false;}
}
document.querySelectorAll('[data-admin-kind]').forEach(b=>b.addEventListener('click',()=>selectAdminKind(b.dataset.adminKind)));
$('admin-search-form').addEventListener('submit',e=>{e.preventDefault();adminQuery=$('admin-search').value.trim();adminOffset=0;loadAdmin();});
$('admin-refresh').addEventListener('click',loadAdmin);
$('admin-prev').addEventListener('click',()=>{adminOffset=Math.max(0,adminOffset-adminLimit);loadAdmin();});
$('admin-next').addEventListener('click',()=>{adminOffset+=adminLimit;loadAdmin();});
$('admin-logout').addEventListener('click',async()=>{
  const button=$('admin-logout');button.disabled=true;
  try{await request('admin/logout',{});closeAdmin();}
  catch(err){feedback($('admin-feedback'),err.message);}
  finally{button.disabled=false;}
});
// Account recovery: no impersonation or direct admin-set passwords.
const recoveryDialog=$('recovery-dialog'),adminResetDialog=$('admin-reset-dialog');
let resetTarget='',resetRevision=0,recoveryRevision=0;
function clearRecovery(){
  recoveryRevision++;
  for(const id of ['recovery-code','recovery-password','recovery-confirm'])$(id).value='';
  feedback($('recovery-feedback'));$('recovery-submit').disabled=false;
}
function closeRecovery(){if(recoveryDialog.open)recoveryDialog.close();clearRecovery();}
$('forgot-password').addEventListener('click',()=>{
  clearRecovery();$('recovery-username').value=username.value.includes('@')?'':username.value;
  if(!recoveryDialog.open)recoveryDialog.showModal();
});
$('recovery-close').addEventListener('click',closeRecovery);
recoveryDialog.addEventListener('close',clearRecovery);
$('recovery-form').addEventListener('submit',async e=>{
  e.preventDefault();const submit=$('recovery-submit');if(submit.disabled)return;
  const name=$('recovery-username').value.trim(),code=$('recovery-code').value.trim(),next=$('recovery-password').value;
  if(next!==$('recovery-confirm').value){feedback($('recovery-feedback'),'Passwords do not match.');return;}
  const current=++recoveryRevision;submit.disabled=true;feedback($('recovery-feedback'));
  try{
    await request('password-reset',{username:name,code,password:next});
    if(current!==recoveryRevision)return;
    closeRecovery();setMode('login');username.value=name;password.value='';
    feedback($('auth-feedback'),'Password reset. Log in with your new password.',true);password.focus();
  }catch(err){if(current===recoveryRevision)feedback($('recovery-feedback'),err.message);}
  finally{if(current===recoveryRevision)submit.disabled=false;}
});
function clearAdminReset(){
  resetRevision++;resetTarget='';
  $('admin-verify-password').value='';$('admin-generated-code').value='';$('admin-reset-target').textContent='';
  $('admin-reset-form').hidden=false;$('admin-reset-result').hidden=true;$('admin-reset-submit').disabled=false;
  $('admin-code-status').textContent='';feedback($('admin-reset-feedback'));
}
function closeAdminReset(){if(adminResetDialog.open)adminResetDialog.close();clearAdminReset();}
function showAdminReset(name){
  if(!adminActive)return;clearAdminReset();resetTarget=name;$('admin-reset-target').textContent='For @'+name;
  if(!adminResetDialog.open)adminResetDialog.showModal();
}
$('admin-reset-close').addEventListener('click',closeAdminReset);
adminResetDialog.addEventListener('close',clearAdminReset);
$('admin-reset-form').addEventListener('submit',async e=>{
  e.preventDefault();const button=$('admin-reset-submit');
  if(!adminActive||!resetTarget||button.disabled)return;
  const current=++resetRevision,target=resetTarget;button.disabled=true;feedback($('admin-reset-feedback'));
  const adminPassword=$('admin-verify-password').value;$('admin-verify-password').value='';
  try{
    const result=await request('admin/password-reset',{username:target,adminPassword});
    if(current!==resetRevision||!adminActive)return;
    $('admin-generated-code').value=result.code;$('admin-reset-form').hidden=true;$('admin-reset-result').hidden=false;
    $('admin-generated-code').focus();
  }catch(err){
    if(current!==resetRevision)return;
    if(err.status===401){closeAdmin('Your admin session expired. Log in again.');return;}
    feedback($('admin-reset-feedback'),err.message);
  }finally{if(current===resetRevision)button.disabled=false;}
});
$('admin-copy-code').addEventListener('click',async()=>{
  const code=$('admin-generated-code');if(!code.value)return;
  try{await navigator.clipboard.writeText(code.value);$('admin-code-status').textContent='Recovery code copied.';}
  catch{code.focus();code.select();$('admin-code-status').textContent='Select and copy the recovery code.';}
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&user){clearTimeout(refreshTimer);poll();markRead();}});
(async()=>{const submit=$('auth-submit');submit.disabled=true;try{const admin=await request('admin/session');if(admin.admin){openAdmin();return;}const result=await request('session');if(result.user)openMessenger(result.user);}catch{feedback($('auth-feedback'),'Could not connect to ChatNow. Try logging in again.');}finally{submit.disabled=false;}})();
