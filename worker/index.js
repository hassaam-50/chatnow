// ChatNow API; the HTML/CSS/JS are embedded at build time.
const assets=__CHAT_ASSETS__;
const encoder=new TextEncoder();
const TTL=7*24*60*60*1000;
const PASSWORD_ROUNDS=100000; // Workers Web Crypto per-call ceiling.
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff',...extra}});
const fail=(message,status=400,code)=>json({error:message,...(code?{code}:{})},status);
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const unhex=s=>Uint8Array.from(s.match(/../g)||[],b=>parseInt(b,16));
const randomHex=n=>hex(crypto.getRandomValues(new Uint8Array(n)));
const digest=async s=>hex(await crypto.subtle.digest('SHA-256',encoder.encode(s)));
const validName=s=>typeof s==='string'&&/^[A-Za-z0-9_.-]{2,24}$/.test(s.trim());
const keyOf=s=>validName(s)?s.trim().toLowerCase():null;
const pair=(a,b)=>a<b?[a,b]:[b,a];
const publicUser=u=>({key:u.username_key,username:u.username});
function token(req){return (req.headers.get('cookie')||'').match(/(?:^|;\s*)chat_session=([a-f0-9]{64})(?:;|$)/)?.[1]||'';}
function cookie(req,value,age){return 'chat_session='+value+'; Path=/; HttpOnly; SameSite=Lax; Max-Age='+age+(new URL(req.url).protocol==='https:'?'; Secure':'');}
async function readBody(req){
  if(!req.headers.get('content-type')?.includes('application/json'))throw Object.assign(new Error('Expected JSON.'),{status:400});
  const text=await req.text();
  if(encoder.encode(text).length>16000)throw Object.assign(new Error('Request is too large.'),{status:413});
  try{return JSON.parse(text);}catch{throw Object.assign(new Error('Invalid request.'),{status:400});}
}
async function passwordHash(password,salt,env){
  if(typeof env.AUTH_PEPPER!=='string'||env.AUTH_PEPPER.length<32)throw new Error('Authentication configuration missing.');
  // HMAC with a server-only pepper prevents a database-only leak from exposing
  // directly testable password hashes. PBKDF2 then uses a unique random salt.
  const pepperKey=await crypto.subtle.importKey('raw',encoder.encode(env.AUTH_PEPPER),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const secret=await crypto.subtle.sign('HMAC',pepperKey,encoder.encode(password));
  const base=await crypto.subtle.importKey('raw',secret,'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:PASSWORD_ROUNDS},base,256));
}
function equalHash(a,b){
  if(typeof a!=='string'||typeof b!=='string'||a.length!==64||b.length!==64)return false;
  let diff=0;for(let i=0;i<64;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
async function authAttempt(req,db,key){
  const ip=req.headers.get('cf-connecting-ip')||'local';
  const bucket=await digest('auth:'+key+':'+ip);
  const now=Date.now(),start=now-5*60*1000;
  const row=await db.prepare('INSERT INTO auth_attempts(attempt_key,window_start,attempts) VALUES(?,?,1) ON CONFLICT(attempt_key) DO UPDATE SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END RETURNING attempts').bind(bucket,now,start,start).first();
  return {allowed:row.attempts<=12,bucket};
}
async function currentUser(req,db){
  const value=token(req);if(!value)return null;
  return db.prepare('SELECT u.username_key,u.username FROM sessions s JOIN users u ON s.username_key=u.username_key WHERE s.token_hash=? AND s.expires_at>? AND s.password_authenticated=1 AND u.password_hash IS NOT NULL').bind(await digest(value),Date.now()).first();
}
async function authenticate(req,env,creating){
  const db=env.DB, input=await readBody(req), username=typeof input?.username==='string'?input.username.trim():'',password=input?.password;
  if(!validName(username))return fail('Use 2–24 letters, numbers, dots, hyphens or underscores.');
  if(typeof password!=='string'||password.length<8||password.length>128||encoder.encode(password).length>512)return fail('Password must be 8–128 characters.');
  const key=keyOf(username),attempt=await authAttempt(req,db,key);
  if(!attempt.allowed)return fail('Too many attempts. Try again in five minutes.',429);
  let user=await db.prepare('SELECT username_key,username,password_hash,password_salt FROM users WHERE username_key=?').bind(key).first();
  if(creating){
    if(user){
      const match=!!user.password_hash&&!!user.password_salt&&equalHash(await passwordHash(password,user.password_salt,env),user.password_hash);
      if(match){await db.prepare('DELETE FROM auth_attempts WHERE attempt_key=?').bind(attempt.bucket).run();return fail('That account already exists. Log in with your username and password.',409,'exists_match');}
      return fail('That username already exists. Choose a different username or log in.',409,'exists');
    }
    const salt=randomHex(16),hash=await passwordHash(password,salt,env);
    const result=await db.prepare('INSERT INTO users(username_key,username,created_at,password_salt,password_hash) VALUES(?,?,?,?,?) ON CONFLICT(username_key) DO NOTHING').bind(key,username,Date.now(),salt,hash).run();
    if(!result.meta.changes){
      user=await db.prepare('SELECT username_key,username,password_hash,password_salt FROM users WHERE username_key=?').bind(key).first();
      const match=!!user?.password_hash&&!!user.password_salt&&equalHash(await passwordHash(password,user.password_salt,env),user.password_hash);
      return match?fail('That account already exists. Please log in.',409,'exists_match'):fail('That username already exists.',409,'exists');
    }
    user={username_key:key,username};
  }else{
    const hash=await passwordHash(password,user?.password_salt||'00000000000000000000000000000000',env);
    if(!user?.password_hash||!equalHash(hash,user.password_hash))return fail('Username or password is incorrect.',401,'invalid_login');
  }
  const now=Date.now(),value=randomHex(32),old=token(req),queries=[
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(now),
    db.prepare('DELETE FROM auth_attempts WHERE attempt_key=? OR window_start<?').bind(attempt.bucket,now-24*60*60*1000),
    db.prepare('INSERT INTO sessions(token_hash,username_key,expires_at,password_authenticated) VALUES(?,?,?,1)').bind(await digest(value),user.username_key,now+TTL)
  ];
  if(old)queries.unshift(db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(old)));
  await db.batch(queries);
  return json({user:publicUser(user)},200,{'set-cookie':cookie(req,value,TTL/1000)});
}
async function lookup(db,key){
  return db.prepare('SELECT username_key,username FROM users WHERE username_key=? AND password_hash IS NOT NULL').bind(key).first();
}
async function friendship(db,a,b){
  const [x,y]=pair(a,b);
  return db.prepare('SELECT * FROM friendships WHERE user_a=? AND user_b=?').bind(x,y).first();
}
async function friendsList(db,key){
  const result=await db.prepare(`SELECT f.user_a,f.user_b,f.requested_by,f.status,f.updated_at,u.username_key AS key,u.username,
    m.body AS last_message,m.created_at AS last_at,m.sender_key AS last_sender,
    CASE WHEN f.status='accepted' THEN (SELECT COUNT(*) FROM private_messages p WHERE p.user_a=f.user_a AND p.user_b=f.user_b AND p.sender_key<>? AND p.id>CASE WHEN f.user_a=? THEN f.a_read_id ELSE f.b_read_id END) ELSE 0 END AS unread
    FROM friendships f JOIN users u ON u.username_key=CASE WHEN f.user_a=? THEN f.user_b ELSE f.user_a END
    LEFT JOIN private_messages m ON f.status='accepted' AND m.id=(SELECT id FROM private_messages WHERE user_a=f.user_a AND user_b=f.user_b ORDER BY id DESC LIMIT 1)
    WHERE (f.user_a=? OR f.user_b=?) AND f.status IN ('pending','accepted') AND u.password_hash IS NOT NULL
    ORDER BY COALESCE(m.created_at,f.updated_at) DESC`).bind(key,key,key,key,key).all();
  const out={friends:[],incoming:[],outgoing:[]};
  for(const row of result.results){
    const item={key:row.key,username:row.username,updated_at:row.updated_at};
    if(row.status==='accepted'){out.friends.push({...item,last_message:row.last_message,last_at:row.last_at,last_sender:row.last_sender,unread:Number(row.unread)||0});}
    else if(row.requested_by===key)out.outgoing.push(item);else out.incoming.push(item);
  }
  return json(out);
}
async function sendRequest(req,db,key){
  const input=await readBody(req),other=keyOf(input?.username);
  if(!other)return fail('Enter an exact username.');
  if(other===key)return fail('You cannot add yourself.');
  const target=await lookup(db,other);
  if(!target)return fail('No account found with that username.',404);
  const [a,b]=pair(key,other),now=Date.now();
  const result=await db.prepare(`INSERT INTO friendships(user_a,user_b,requested_by,status,updated_at) VALUES(?,?,?,'pending',?)
    ON CONFLICT(user_a,user_b) DO UPDATE SET requested_by=excluded.requested_by,status='pending',updated_at=excluded.updated_at WHERE status='declined' AND updated_at<=?`).bind(a,b,key,now,now-60000).run();
  if(!result.meta.changes){
    const row=await friendship(db,key,other);
    if(row?.status==='accepted')return fail('You are already friends.',409);
    if(row?.status==='pending')return fail(row.requested_by===key?'Request already sent.':'They already sent you a request. Open Requests to accept it.',409);
    return fail('Please wait a minute before sending another request.',429);
  }
  return json({ok:true,username:target.username},201);
}
async function respondRequest(req,db,key){
  const input=await readBody(req),other=keyOf(input?.username),action=input?.action;
  if(!other||other===key||!['accept','decline','cancel'].includes(action))return fail('Invalid request.');
  const [a,b]=pair(key,other),status=action==='accept'?'accepted':'declined';
  const comparison=action==='cancel'?'=':'<>';
  const result=await db.prepare(`UPDATE friendships SET status=?,updated_at=? WHERE user_a=? AND user_b=? AND status='pending' AND requested_by ${comparison} ?`).bind(status,Date.now(),a,b,key).run();
  if(!result.meta.changes)return fail('This request is no longer pending.',409);
  return json({ok:true,status});
}
async function getMessages(req,db,key,url){
  const other=keyOf(url.searchParams.get('with'));
  if(!other||other===key)return fail('Choose a friend first.');
  const row=await friendship(db,key,other);
  if(row?.status!=='accepted')return fail('You must be friends before chatting.',403);
  const after=Number(url.searchParams.get('after')||0),before=Number(url.searchParams.get('before')||0);
  if(![after,before].every(n=>Number.isSafeInteger(n)&&n>=0)||(after&&before))return fail('Invalid message cursor.');
  const [a,b]=pair(key,other);
  const base='SELECT m.id,m.sender_key AS username_key,u.username,m.body,m.created_at FROM private_messages m JOIN users u ON m.sender_key=u.username_key WHERE m.user_a=? AND m.user_b=? ';
  let query,desc=true;
  if(after){query=db.prepare(base+'AND m.id>? ORDER BY m.id ASC LIMIT 100').bind(a,b,after);desc=false;}
  else if(before)query=db.prepare(base+'AND m.id<? ORDER BY m.id DESC LIMIT 100').bind(a,b,before);
  else query=db.prepare(base+'ORDER BY m.id DESC LIMIT 100').bind(a,b);
  const result=await query.all(),messages=desc?result.results.reverse():result.results;
  return json({messages,hasMore:messages.length===100});
}
// Device tokens are bound to authenticated sessions. The private FCM service account is a server-only secret.
const PUSH_SCOPE='https://www.googleapis.com/auth/firebase.messaging';
const PUSH_OAUTH='https://oauth2.googleapis.com/token';
let pushAccess=null;
const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/,'').replace(/\+/g,'-').replace(/\//g,'_');
async function pushAccessToken(env){
  const sa=JSON.parse(env.FCM_SERVICE_ACCOUNT);
  if(!/^[a-z][a-z0-9-]{4,29}$/.test(sa.project_id)||typeof sa.client_email!=='string'||typeof sa.private_key!=='string')throw new Error('Invalid push configuration.');
  if(pushAccess?.email===sa.client_email&&pushAccess.expires>Date.now()+60000)return pushAccess;
  const now=Math.floor(Date.now()/1000);
  const part=x=>b64url(encoder.encode(JSON.stringify(x)));
  const assertion=part({alg:'RS256',typ:'JWT'})+'.'+part({iss:sa.client_email,scope:PUSH_SCOPE,aud:PUSH_OAUTH,iat:now,exp:now+3600});
  const der=Uint8Array.from(atob(sa.private_key.replace(/-----[^-]+-----|\s/g,'')),c=>c.charCodeAt(0));
  const key=await crypto.subtle.importKey('pkcs8',der,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['sign']);
  const signature=b64url(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',key,encoder.encode(assertion)));
  const response=await fetch(PUSH_OAUTH,{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:assertion+'.'+signature}),signal:AbortSignal.timeout(8000)});
  if(!response.ok)throw new Error('Push authorization failed.');
  const data=await response.json();
  if(typeof data.access_token!=='string')throw new Error('Push authorization failed.');
  return pushAccess={email:sa.client_email,project:sa.project_id,token:data.access_token,expires:Date.now()+Math.max(0,Number(data.expires_in)||0)*1000};
}
async function registerPush(req,db,user,env){
  if(!env.FCM_SERVICE_ACCOUNT)return fail('Android notifications are not configured.',503);
  const input=await readBody(req),fcm=input?.token;
  if(typeof fcm!=='string'||fcm.length<20||fcm.length>4096||!/^[-_:A-Za-z0-9.]+$/.test(fcm))return fail('Invalid device token.');
  const hash=await digest(token(req));
  // The INSERT selects an active session again to avoid races with logout.
  const result=await db.prepare(`INSERT INTO push_devices(fcm_token,session_hash,username_key,registered_at)
    SELECT ?,s.token_hash,s.username_key,? FROM sessions s WHERE s.token_hash=? AND s.username_key=? AND s.expires_at>? AND s.password_authenticated=1
    ON CONFLICT(fcm_token) DO UPDATE SET session_hash=excluded.session_hash,username_key=excluded.username_key,registered_at=excluded.registered_at`).bind(fcm,Date.now(),hash,user.username_key,Date.now()).run();
  return result.meta.changes?json({ok:true}):fail('Please log in again.',401);
}
async function unregisterPush(req,db,user){
  const input=await readBody(req),fcm=input?.token;
  if(typeof fcm!=='string'||fcm.length>4096)return fail('Invalid device token.');
  await db.prepare('DELETE FROM push_devices WHERE fcm_token=? AND username_key=? AND session_hash=?').bind(fcm,user.username_key,await digest(token(req))).run();
  return json({ok:true});
}
async function notifyRecipient(db,env,recipient,sender){
  if(!env.FCM_SERVICE_ACCOUNT)return;
  const rows=await db.prepare(`SELECT d.fcm_token,d.session_hash FROM push_devices d JOIN sessions s ON s.token_hash=d.session_hash
    WHERE d.username_key=? AND s.username_key=? AND s.expires_at>? AND s.password_authenticated=1
    ORDER BY d.registered_at DESC LIMIT 10`).bind(recipient,recipient,Date.now()).all();
  if(!rows.results.length)return;
  const auth=await pushAccessToken(env);
  await Promise.allSettled(rows.results.map(async device=>{
    const response=await fetch('https://fcm.googleapis.com/v1/projects/'+auth.project+'/messages:send',{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+auth.token},
      body:JSON.stringify({message:{token:device.fcm_token,notification:{title:'ChatNow',body:'New message from '+sender},android:{priority:'HIGH',ttl:'86400s',notification:{channel_id:'chatnow_messages',icon:'ic_notification',visibility:'PRIVATE',sound:'default'}}}}),signal:AbortSignal.timeout(8000)});
    if(!response.ok){
      const data=await response.json().catch(()=>null);
      if(data?.error?.details?.some(d=>d.errorCode==='UNREGISTERED')){
        await db.prepare('DELETE FROM push_devices WHERE fcm_token=? AND session_hash=?').bind(device.fcm_token,device.session_hash).run();
      }else console.warn('Push delivery returned status',response.status);
    }
  }));
}
async function postMessage(req,db,user,env,ctx){
  const key=user.username_key;
  const input=await readBody(req),other=keyOf(input?.username),message=typeof input?.message==='string'?input.message.trim():'';
  if(!other||other===key)return fail('Choose a friend first.');
  if(!message||message.length>2000)return fail('Message must be 1–2000 characters.');
  const [a,b]=pair(key,other),row=await friendship(db,key,other);
  if(row?.status!=='accepted')return fail('You must be friends before chatting.',403);
  const now=Date.now();
  const result=await db.prepare(`INSERT INTO private_messages(user_a,user_b,sender_key,body,created_at) SELECT ?,?,?,?,?
    WHERE EXISTS (SELECT 1 FROM friendships WHERE user_a=? AND user_b=? AND status='accepted')
    AND NOT EXISTS (SELECT 1 FROM private_messages WHERE sender_key=? AND created_at>?)`).bind(a,b,key,message,now,a,b,key,now-500).run();
  if(!result.meta.changes)return fail('Slow down a little before sending again.',429);
  if(env.FCM_SERVICE_ACCOUNT){
    const task=notifyRecipient(db,env,other,user.username).catch(()=>console.warn('ChatNow push delivery failed.'));
    if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
  }
  return json({ok:true},201);
}
async function markRead(req,db,key){
  const input=await readBody(req),other=keyOf(input?.username),id=Number(input?.lastId);
  if(!other||other===key||!Number.isSafeInteger(id)||id<1)return fail('Invalid read position.');
  const [a,b]=pair(key,other),col=key===a?'a_read_id':'b_read_id';
  const r=await db.prepare(`UPDATE friendships SET ${col}=MAX(${col},COALESCE((SELECT MAX(id) FROM private_messages WHERE user_a=? AND user_b=? AND id<=?),0)) WHERE user_a=? AND user_b=? AND status='accepted'`).bind(a,b,id,a,b).run();
  return r.meta.changes?json({ok:true}):fail('You must be friends before chatting.',403);
}
async function api(req,env,url,ctx){
  const db=env.DB,path=url.pathname,method=req.method;
  if(method==='POST'&&req.headers.get('origin')&&req.headers.get('origin')!==url.origin)return fail('Invalid origin.',403);
  if(method==='POST'&&path==='/api/create')return authenticate(req,env,true);
  if(method==='POST'&&path==='/api/login')return authenticate(req,env,false);
  if(method==='POST'&&path==='/api/logout'){
    const value=token(req);if(value)await db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(value)).run();
    return json({ok:true},200,{'set-cookie':cookie(req,'',0)});
  }
  const user=await currentUser(req,db);
  if(method==='GET'&&path==='/api/session')return json({user:user?publicUser(user):null});
  if(!user)return fail('Please log in again.',401);
  const key=user.username_key;
  if(method==='POST'&&path==='/api/push-device')return registerPush(req,db,user,env);
  if(method==='POST'&&path==='/api/push-device/remove')return unregisterPush(req,db,user);
  if(method==='GET'&&path==='/api/friends')return friendsList(db,key);
  if(method==='POST'&&path==='/api/friend-request')return sendRequest(req,db,key);
  if(method==='POST'&&path==='/api/friend-response')return respondRequest(req,db,key);
  if(method==='POST'&&path==='/api/read')return markRead(req,db,key);
  if(path==='/api/messages'&&method==='GET')return getMessages(req,db,key,url);
  if(path==='/api/messages'&&method==='POST')return postMessage(req,db,user,env,ctx);
  return fail('Not found.',404);
}
export default {
  async fetch(req,env,ctx){
    const url=new URL(req.url);
    if(url.pathname.startsWith('/api/')){
      try{return await api(req,env,url,ctx);}
      catch(err){if(!err.status)console.error('Chat API error:',err?.message||err);return fail(err.status?err.message:'Something went wrong. Please try again.',err.status||500);}
    }
    if(url.pathname==='/downloads/ChatNow.apk'&&(req.method==='GET'||req.method==='HEAD')){
      // The hosted API-only Worker leaves the downloadable binary on Netlify.
      if(!assets['downloads/ChatNow.apk'])return Response.redirect('https://chatnow-in.netlify.app/downloads/ChatNow.apk',302);
      const bytes=Uint8Array.from(atob(assets['downloads/ChatNow.apk']),c=>c.charCodeAt(0));
      return new Response(req.method==='HEAD'?null:bytes,{headers:{'content-type':'application/vnd.android.package-archive','content-disposition':'attachment; filename="ChatNow.apk"','cache-control':'public, max-age=0, must-revalidate','x-content-type-options':'nosniff','content-length':String(bytes.byteLength)}});
    }
    const file=url.pathname==='/'?'index.html':url.pathname.slice(1);
    const types={'index.html':'text/html; charset=utf-8','style.css':'text/css; charset=utf-8','app.js':'application/javascript; charset=utf-8'};
    if(req.method!=='GET'||!Object.hasOwn(types,file))return new Response('Not found',{status:404});
    return new Response(assets[file],{headers:{'content-type':types[file],'cache-control':'no-cache','x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
  }
};
