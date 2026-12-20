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
    user={username_key:key,username,password_hash:hash};
  }else{
    const hash=await passwordHash(password,user?.password_salt||'00000000000000000000000000000000',env);
    if(!user?.password_hash||!equalHash(hash,user.password_hash))return fail('Username or password is incorrect.',401,'invalid_login');
  }
  const now=Date.now(),value=randomHex(32),old=token(req),queries=[
    db.prepare('DELETE FROM sessions WHERE expires_at<=?').bind(now),
    db.prepare('DELETE FROM auth_attempts WHERE attempt_key=? OR window_start<?').bind(attempt.bucket,now-24*60*60*1000),
    db.prepare('INSERT INTO sessions(token_hash,username_key,expires_at,password_authenticated) SELECT ?,?,?,1 WHERE EXISTS (SELECT 1 FROM users WHERE username_key=? AND password_hash=?)').bind(await digest(value),user.username_key,now+TTL,user.username_key,user.password_hash)
  ];
  if(old)queries.unshift(db.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await digest(old)));
  const results=await db.batch(queries);
  if(!results.at(-1).meta.changes)return fail('Your credentials changed. Please log in again.',401,'invalid_login');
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
  out.groups=await groupsList(db,key);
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
// Group chats use separate rows so private conversations and memberships stay intact.
const GROUP_LIMIT=10;
const groupId=value=>typeof value==='string'&&/^[a-f0-9]{32}$/.test(value)?value:null;
const groupFull=()=>fail('A group can have up to 10 people, including you.',409,'group_full');
function proposedMembers(input,actor){
  if(!Array.isArray(input)||input.length>100)return null;
  const keys=input.map(keyOf);
  if(keys.some(k=>!k||k===actor))return null;
  return [...new Set(keys)];
}
async function groupMembership(db,id,actor){
  return db.prepare(`SELECT g.id,g.name,g.created_by,gm.joined_after_id,gm.read_id FROM group_members gm
    JOIN chat_groups g ON g.id=gm.group_id WHERE gm.group_id=? AND gm.username_key=?`).bind(id,actor).first();
}
async function groupsList(db,key){
  const groups=await db.prepare(`SELECT g.id,g.name,g.created_by,g.created_at,own.joined_at,
    m.body AS last_message,m.created_at AS last_at,m.sender_key AS last_sender,u.username AS last_sender_name,
    (SELECT COUNT(*) FROM group_messages p WHERE p.group_id=g.id AND p.sender_key<>own.username_key
      AND p.id>MAX(own.read_id,own.joined_after_id)) AS unread
    FROM group_members own JOIN chat_groups g ON g.id=own.group_id
    LEFT JOIN group_messages m ON m.id=(SELECT id FROM group_messages WHERE group_id=g.id AND id>own.joined_after_id ORDER BY id DESC LIMIT 1)
    LEFT JOIN users u ON u.username_key=m.sender_key
    WHERE own.username_key=? ORDER BY COALESCE(m.created_at,own.joined_at) DESC,g.id`).bind(key).all();
  const members=await db.prepare(`SELECT gm.group_id,u.username_key AS key,u.username FROM group_members gm
    JOIN users u ON u.username_key=gm.username_key
    WHERE EXISTS (SELECT 1 FROM group_members own WHERE own.group_id=gm.group_id AND own.username_key=?)
    ORDER BY u.username_key`).bind(key).all();
  const byGroup=new Map();
  for(const row of groups.results)byGroup.set(row.id,{...row,unread:Number(row.unread)||0,members:[]});
  for(const member of members.results)byGroup.get(member.group_id)?.members.push({key:member.key,username:member.username});
  return [...byGroup.values()];
}
async function createGroup(req,db,key){
  const input=await readBody(req),name=typeof input?.name==='string'?input.name.trim():'',members=proposedMembers(input?.members,key);
  if(!name||name.length>64||/[\u0000-\u001f\u007f]/.test(name))return fail('Enter a group name of 1–64 characters.');
  if(!members||members.length<2)return fail('Choose at least two of your friends.');
  if(members.length+1>GROUP_LIMIT)return groupFull();
  for(const member of members){
    if((await friendship(db,key,member))?.status!=='accepted')return fail('You can only add your accepted friends.',403);
  }
  const id=randomHex(16),now=Date.now();
  // D1 batch is atomic: a failed member insert cannot leave an incomplete group.
  await db.batch([db.prepare('INSERT INTO chat_groups(id,name,created_by,created_at) VALUES(?,?,?,?)').bind(id,name,key,now),
    ...[key,...members].map(member=>db.prepare('INSERT INTO group_members(group_id,username_key,joined_at) VALUES(?,?,?)').bind(id,member,now))]);
  return json({ok:true,id},201);
}
async function addGroupMembers(req,db,key){
  const input=await readBody(req),id=groupId(input?.groupId),members=proposedMembers(input?.members,key);
  if(!id||!members||!members.length)return fail('Choose friends to add.');
  if(!await groupMembership(db,id,key))return fail('You are not a member of this group.',403);
  if(members.length+1>GROUP_LIMIT)return groupFull();
  // One guarded INSERT makes the membership/limit check atomic under concurrent additions.
  // New members start after the last existing message and cannot read older history.
  const values=members.map(()=>'(?)').join(',');
  const result=await db.prepare(`WITH proposed(username_key) AS (VALUES ${values}),
    newcomers AS MATERIALIZED (SELECT p.username_key FROM proposed p WHERE NOT EXISTS
      (SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.username_key=p.username_key)),
    capacity AS MATERIALIZED (SELECT (SELECT COUNT(*) FROM group_members WHERE group_id=?)+(SELECT COUNT(*) FROM newcomers) AS total),
    snapshot AS MATERIALIZED (SELECT COALESCE(MAX(id),0) AS cursor FROM group_messages WHERE group_id=?)
    INSERT INTO group_members(group_id,username_key,joined_at,joined_after_id,read_id)
    SELECT ?,n.username_key,?,snapshot.cursor,snapshot.cursor FROM newcomers n CROSS JOIN capacity CROSS JOIN snapshot
    WHERE capacity.total<=?
      AND EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id=? AND gm.username_key=?)
      AND NOT EXISTS (SELECT 1 FROM newcomers p WHERE NOT EXISTS
        (SELECT 1 FROM friendships f WHERE f.status='accepted'
         AND ((f.user_a=? AND f.user_b=p.username_key) OR (f.user_b=? AND f.user_a=p.username_key))))`)
    .bind(...members,id,id,id,id,Date.now(),GROUP_LIMIT,id,key,key,key).run();
  if(result.meta.changes)return json({ok:true,added:result.meta.changes},201);
  // Return a precise error if the atomic guard rejects the operation.
  if(!await groupMembership(db,id,key))return fail('You are not a member of this group.',403);
  const current=await db.prepare('SELECT username_key FROM group_members WHERE group_id=?').bind(id).all();
  const existing=new Set(current.results.map(row=>row.username_key)),missing=members.filter(m=>!existing.has(m));
  if(!missing.length)return json({ok:true,added:0});
  if(existing.size+missing.length>GROUP_LIMIT)return groupFull();
  return fail('You can only add your accepted friends.',403);
}
async function leaveGroup(req,db,key){
  const input=await readBody(req),id=groupId(input?.groupId);
  if(!id)return fail('Choose a group.');
  const result=await db.prepare('DELETE FROM group_members WHERE group_id=? AND username_key=?').bind(id,key).run();
  return result.meta.changes?json({ok:true}):fail('You are not a member of this group.',403);
}
async function getGroupMessages(db,key,url){
  const id=groupId(url.searchParams.get('id'));
  if(!id)return fail('Choose a group.');
  if(!await groupMembership(db,id,key))return fail('You are not a member of this group.',403);
  const after=Number(url.searchParams.get('after')||0),before=Number(url.searchParams.get('before')||0);
  if(![after,before].every(n=>Number.isSafeInteger(n)&&n>=0)||(after&&before))return fail('Invalid message cursor.');
  const base=`SELECT m.id,m.sender_key AS username_key,u.username,m.body,m.created_at FROM group_messages m
    JOIN group_members gm ON gm.group_id=m.group_id AND gm.username_key=?
    JOIN users u ON u.username_key=m.sender_key WHERE m.group_id=? AND m.id>gm.joined_after_id `;
  let query,desc=true;
  if(after){query=db.prepare(base+'AND m.id>? ORDER BY m.id ASC LIMIT 100').bind(key,id,after);desc=false;}
  else if(before)query=db.prepare(base+'AND m.id<? ORDER BY m.id DESC LIMIT 100').bind(key,id,before);
  else query=db.prepare(base+'ORDER BY m.id DESC LIMIT 100').bind(key,id);
  const result=await query.all(),messages=desc?result.results.reverse():result.results;
  return json({messages,hasMore:messages.length===100});
}
async function postGroupMessage(req,db,user,env,ctx){
  const input=await readBody(req),id=groupId(input?.groupId),key=user.username_key,message=typeof input?.message==='string'?input.message.trim():'';
  if(!id)return fail('Choose a group.');
  if(!message||message.length>2000)return fail('Message must be 1–2000 characters.');
  const group=await groupMembership(db,id,key);if(!group)return fail('You are not a member of this group.',403);
  const now=Date.now();
  const row=await db.prepare(`INSERT INTO group_messages(group_id,sender_key,body,created_at) SELECT ?,?,?,?
    WHERE EXISTS (SELECT 1 FROM group_members WHERE group_id=? AND username_key=?)
      AND NOT EXISTS (SELECT 1 FROM group_messages WHERE sender_key=? AND created_at>?)
      AND NOT EXISTS (SELECT 1 FROM private_messages WHERE sender_key=? AND created_at>?)
    RETURNING id`).bind(id,key,message,now,id,key,key,now-500,key,now-500).first();
  if(!row)return await groupMembership(db,id,key)?fail('Slow down a little before sending again.',429):fail('You are not a member of this group.',403);
  if(env.FCM_SERVICE_ACCOUNT||env.WEB_PUSH_VAPID){
    const task=(async()=>{
      const recipients=await db.prepare('SELECT username_key FROM group_members WHERE group_id=? AND username_key<>? AND joined_after_id<?').bind(id,key,row.id).all();
      const keys=recipients.results.map(r=>r.username_key);if(!keys.length)return;
      await Promise.allSettled([notifyRecipient(db,env,keys,user.username,group.name),notifyWebPush(db,env,keys,user.username,group.name)]);
    })().catch(()=>console.warn('ChatNow group push delivery failed.'));
    if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
  }
  return json({ok:true},201);
}
async function readGroup(req,db,key){
  const input=await readBody(req),id=groupId(input?.groupId),lastId=Number(input?.lastId);
  if(!id||!Number.isSafeInteger(lastId)||lastId<1)return fail('Invalid read position.');
  const result=await db.prepare(`UPDATE group_members SET read_id=MAX(read_id,COALESCE(
    (SELECT MAX(id) FROM group_messages WHERE group_id=? AND id<=? AND id>group_members.joined_after_id),0))
    WHERE group_id=? AND username_key=?`).bind(id,lastId,id,key).run();
  return result.meta.changes?json({ok:true}):fail('You are not a member of this group.',403);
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
function notificationText(sender,groupName){return 'New message from '+sender+(groupName?' in '+groupName:'');}
async function deliveryBatch(items,fn){for(let i=0;i<items.length;i+=5)await Promise.allSettled(items.slice(i,i+5).map(fn));}
async function notifyRecipient(db,env,recipient,sender,groupName){
  if(!env.FCM_SERVICE_ACCOUNT)return;
  const keys=Array.isArray(recipient)?recipient:[recipient];if(!keys.length)return;
  const slots=keys.map(()=>'?').join(',');
  const rows=await db.prepare(`SELECT fcm_token,session_hash FROM (
    SELECT d.fcm_token,d.session_hash,ROW_NUMBER() OVER (PARTITION BY d.username_key ORDER BY d.registered_at DESC) AS position
    FROM push_devices d JOIN sessions s ON s.token_hash=d.session_hash
    WHERE d.username_key IN (${slots}) AND s.username_key=d.username_key AND s.expires_at>? AND s.password_authenticated=1
    ) WHERE position<=?`).bind(...keys,Date.now(),groupName?2:10).all();
  if(!rows.results.length)return;
  const auth=await pushAccessToken(env);
  await deliveryBatch(rows.results,async device=>{
    const response=await fetch('https://fcm.googleapis.com/v1/projects/'+auth.project+'/messages:send',{
      method:'POST',headers:{'content-type':'application/json','authorization':'Bearer '+auth.token},
      body:JSON.stringify({message:{token:device.fcm_token,notification:{title:'ChatNow',body:notificationText(sender,groupName)},android:{priority:'HIGH',ttl:'86400s',notification:{channel_id:'chatnow_messages',icon:'ic_notification',visibility:'PRIVATE',sound:'default'}}}}),signal:AbortSignal.timeout(8000)});
    if(!response.ok){
      const data=await response.json().catch(()=>null);
      if(data?.error?.details?.some(d=>d.errorCode==='UNREGISTERED')){
        await db.prepare('DELETE FROM push_devices WHERE fcm_token=? AND session_hash=?').bind(device.fcm_token,device.session_hash).run();
      }else console.warn('Push delivery returned status',response.status);
    }
  });
}
// Standards-based Web Push for home-screen apps (RFC 8291 + RFC 8292).
const concatBytes=(...parts)=>{
  const value=new Uint8Array(parts.reduce((n,p)=>n+p.byteLength,0));
  let offset=0; for(const p of parts){value.set(new Uint8Array(p),offset);offset+=p.byteLength;} return value;
};
const decode64=s=>{
  if(typeof s!=='string'||!/^[A-Za-z0-9_-]+$/.test(s))throw new Error('Invalid base64url');
  return Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
};
function webPushConfig(env){
  if(!env.WEB_PUSH_VAPID)return null;
  const config=JSON.parse(env.WEB_PUSH_VAPID);
  if(decode64(config.publicKey).length!==65||config.privateJwk?.kty!=='EC'||config.privateJwk.crv!=='P-256')throw new Error('Invalid web push configuration.');
  return config;
}
function applePushEndpoint(input){
  if(typeof input!=='string'||input.length>2048)return null;
  try {
    const url=new URL(input);
    // No arbitrary destinations, redirects, credentials, non-HTTPS or alternate ports.
    if(url.protocol!=='https:'||url.username||url.password||url.port||url.hash||!url.hostname.endsWith('.push.apple.com')||url.pathname==='/')return null;
    return url.href;
  }catch{return null;}
}
async function registerWebPush(req,db,user,env){
  if(!webPushConfig(env))return fail('iPhone notifications are not configured.',503);
  const input=await readBody(req), endpoint=applePushEndpoint(input?.endpoint), p256dh=input?.keys?.p256dh, auth=input?.keys?.auth;
  try{
    if(!endpoint||typeof p256dh!=='string'||p256dh.length!==87||typeof auth!=='string'||auth.length!==22||decode64(auth).length!==16)throw new Error();
    const publicKey=decode64(p256dh);
    if(publicKey.length!==65||publicKey[0]!==4)throw new Error();
    await crypto.subtle.importKey('raw',publicKey,{name:'ECDH',namedCurve:'P-256'},false,[]);
  }catch{return fail('Invalid iPhone notification subscription.');}
  const session=await digest(token(req)),now=Date.now();
  const result=await db.prepare(`INSERT INTO web_push_devices(endpoint,session_hash,username_key,p256dh,auth,registered_at)
    SELECT ?,s.token_hash,s.username_key,?,?,? FROM sessions s WHERE s.token_hash=? AND s.username_key=? AND s.expires_at>? AND s.password_authenticated=1
    ON CONFLICT(endpoint) DO UPDATE SET session_hash=excluded.session_hash,username_key=excluded.username_key,registered_at=excluded.registered_at
    WHERE web_push_devices.p256dh=excluded.p256dh AND web_push_devices.auth=excluded.auth`).bind(endpoint,p256dh,auth,now,session,user.username_key,now).run();
  if(!result.meta.changes)return fail('Notification subscription could not be connected. Log in again or reinstall the app.',409);
  // Limit stored subscriptions and fan-out for a single account.
  await db.prepare(`DELETE FROM web_push_devices WHERE username_key=? AND endpoint NOT IN
    (SELECT endpoint FROM web_push_devices WHERE username_key=? ORDER BY registered_at DESC,endpoint LIMIT 10)`).bind(user.username_key,user.username_key).run();
  return json({ok:true});
}
async function unregisterWebPush(req,db,user){
  const input=await readBody(req),endpoint=applePushEndpoint(input?.endpoint);
  if(!endpoint)return fail('Invalid iPhone notification subscription.');
  await db.prepare('DELETE FROM web_push_devices WHERE endpoint=? AND username_key=? AND session_hash=?').bind(endpoint,user.username_key,await digest(token(req))).run();
  return json({ok:true});
}
async function hkdf(ikm,salt,info,length){
  const key=await crypto.subtle.importKey('raw',ikm,'HKDF',false,['deriveBits']);
  return new Uint8Array(await crypto.subtle.deriveBits({name:'HKDF',hash:'SHA-256',salt,info},key,length*8));
}
async function encryptWebPush(device,notification){
  const ua=decode64(device.p256dh),auth=decode64(device.auth);
  const peer=await crypto.subtle.importKey('raw',ua,{name:'ECDH',namedCurve:'P-256'},false,[]);
  const ephemeral=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
  const as=new Uint8Array(await crypto.subtle.exportKey('raw',ephemeral.publicKey));
  const shared=new Uint8Array(await crypto.subtle.deriveBits({name:'ECDH',public:peer},ephemeral.privateKey,256));
  const ikm=await hkdf(shared,auth,concatBytes(encoder.encode('WebPush: info\0'),ua,as),32);
  const salt=crypto.getRandomValues(new Uint8Array(16));
  const cek=await hkdf(ikm,salt,encoder.encode('Content-Encoding: aes128gcm\0'),16);
  const nonce=await hkdf(ikm,salt,encoder.encode('Content-Encoding: nonce\0'),12);
  const key=await crypto.subtle.importKey('raw',cek,'AES-GCM',false,['encrypt']);
  const data=concatBytes(encoder.encode(JSON.stringify(notification)),Uint8Array.of(2));
  const ciphertext=new Uint8Array(await crypto.subtle.encrypt({name:'AES-GCM',iv:nonce,tagLength:128},key,data));
  // One final record; record size 4096, uncompressed 65-byte ECDH public key.
  return concatBytes(salt,Uint8Array.of(0,0,16,0,as.length),as,ciphertext);
}
async function vapidAuthorization(config,endpoint){
  const audience=new URL(endpoint).origin;
  const header=b64url(encoder.encode(JSON.stringify({typ:'JWT',alg:'ES256'})));
  const claims=b64url(encoder.encode(JSON.stringify({aud:audience,exp:Math.floor(Date.now()/1000)+3600,sub:'https://chatnow-in.netlify.app/'})));
  const input=header+'.'+claims;
  const key=await crypto.subtle.importKey('jwk',config.privateJwk,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
  const signature=b64url(await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},key,encoder.encode(input)));
  return 'vapid t='+input+'.'+signature+', k='+config.publicKey;
}
async function notifyWebPush(db,env,recipient,sender,groupName){
  const config=webPushConfig(env);if(!config)return;
  const keys=Array.isArray(recipient)?recipient:[recipient];if(!keys.length)return;
  const slots=keys.map(()=>'?').join(',');
  const rows=await db.prepare(`SELECT endpoint,p256dh,auth,session_hash FROM (
    SELECT d.endpoint,d.p256dh,d.auth,d.session_hash,ROW_NUMBER() OVER (PARTITION BY d.username_key ORDER BY d.registered_at DESC) AS position
    FROM web_push_devices d JOIN sessions s ON s.token_hash=d.session_hash
    WHERE d.username_key IN (${slots}) AND s.username_key=d.username_key AND s.expires_at>? AND s.password_authenticated=1
    ) WHERE position<=?`).bind(...keys,Date.now(),groupName?2:10).all();
  await deliveryBatch(rows.results,async device=>{
    const endpoint=applePushEndpoint(device.endpoint);if(!endpoint)return;
    try{
      const authorization=await vapidAuthorization(config,endpoint);
      const body=await encryptWebPush(device,{title:'ChatNow',body:notificationText(sender,groupName)});
      const response=await fetch(endpoint,{method:'POST',headers:{Authorization:authorization,'Content-Encoding':'aes128gcm','Content-Type':'application/octet-stream',TTL:'86400',Urgency:'high'},body,redirect:'error',signal:AbortSignal.timeout(8000)});
      if(response.status===404||response.status===410){
        await db.prepare('DELETE FROM web_push_devices WHERE endpoint=? AND session_hash=?').bind(endpoint,device.session_hash).run();
      }else if(!response.ok){console.warn('iPhone web push returned status',response.status);}
    }catch{console.warn('iPhone web push delivery failed.');}
  });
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
    AND NOT EXISTS (SELECT 1 FROM private_messages WHERE sender_key=? AND created_at>?)
    AND NOT EXISTS (SELECT 1 FROM group_messages WHERE sender_key=? AND created_at>?)`).bind(a,b,key,message,now,a,b,key,now-500,key,now-500).run();
  if(!result.meta.changes)return fail('Slow down a little before sending again.',429);
  if(env.FCM_SERVICE_ACCOUNT){
    const task=notifyRecipient(db,env,other,user.username).catch(()=>console.warn('ChatNow push delivery failed.'));
    if(ctx?.waitUntil)ctx.waitUntil(task);else await task;
  }
  if(env.WEB_PUSH_VAPID){
    const task=notifyWebPush(db,env,other,user.username).catch(()=>console.warn('iPhone web push failed.'));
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
// Administrator credentials live in a server-only secret, never in the users table.
const ADMIN_TTL=8*60*60*1000;
const ADMIN_COOKIE='chat_admin_session';
function adminToken(req){return (req.headers.get('cookie')||'').match(/(?:^|;\s*)chat_admin_session=([a-f0-9]{64})(?:;|$)/)?.[1]||'';}
function adminCookie(req,value,age){return ADMIN_COOKIE+'='+value+'; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age='+age+(new URL(req.url).protocol==='https:'?'; Secure':'');}
function adminVerifier(env){
  const value=env.CHATNOW_ADMIN_VERIFIER,username=env.CHATNOW_ADMIN_USERNAME;
  if(typeof username!=='string'||!/^[-a-z0-9_.]+@[-a-z0-9.]+$/.test(username))return null;
  if(typeof value!=='string'||!/^([a-f0-9]{32}):([a-f0-9]{64})$/.test(value))return null;
  const [salt,hash]=value.split(':');return {salt,hash,username,value:username+':'+value};
}
async function adminPasswordHash(password,salt){
  const base=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveBits']);
  return hex(await crypto.subtle.deriveBits({name:'PBKDF2',hash:'SHA-256',salt:unhex(salt),iterations:PASSWORD_ROUNDS},base,256));
}
async function adminAuthorized(req,env){
  const verifier=adminVerifier(env),value=adminToken(req);if(!verifier||!value)return false;
  return !!await env.DB.prepare('SELECT 1 FROM admin_sessions WHERE token_hash=? AND verifier_digest=? AND expires_at>?')
    .bind(await digest(value),await digest(verifier.value),Date.now()).first();
}
async function checkAdminPassword(db,verifier,password){
  if(typeof password!=='string'||password.length<8||password.length>128||encoder.encode(password).length>512)return {ok:false};
  // Rate-limit against a single reserved bucket across every public origin and IP.
  const bucket=await digest('chatnow:administrator:login'),now=Date.now(),cutoff=now-5*60*1000;
  const attempt=await db.prepare('INSERT INTO auth_attempts(attempt_key,window_start,attempts) VALUES(?,?,1) ON CONFLICT(attempt_key) DO UPDATE SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END RETURNING attempts').bind(bucket,now,cutoff,cutoff).first();
  if(attempt.attempts>5)return {ok:false,limited:true,bucket};
  return {ok:equalHash(await adminPasswordHash(password,verifier.salt),verifier.hash),bucket};
}
async function adminLogin(req,env){
  const verifier=adminVerifier(env),db=env.DB;
  if(!verifier)return fail('Administrator access is not configured.',503);
  const data=await readBody(req),name=typeof data?.username==='string'?data.username.trim().toLowerCase():'',password=data?.password;
  if(name!==verifier.username||typeof password!=='string'||password.length<8||password.length>128||encoder.encode(password).length>512)return fail('Username or password is incorrect.',401,'invalid_login');
  const check=await checkAdminPassword(db,verifier,password);
  if(!check.ok)return fail(check.limited?'Too many attempts. Try again in five minutes.':'Username or password is incorrect.',check.limited?429:401,'invalid_login');
  const bucket=check.bucket,now=Date.now();
  const value=randomHex(32),old=adminToken(req),queries=[
    db.prepare('DELETE FROM admin_sessions WHERE expires_at<=?').bind(now),
    db.prepare('DELETE FROM auth_attempts WHERE attempt_key=?').bind(bucket),
    db.prepare('INSERT INTO admin_sessions(token_hash,verifier_digest,expires_at) VALUES(?,?,?)').bind(await digest(value),await digest(verifier.value),now+ADMIN_TTL)
  ];
  if(old)queries.unshift(db.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(await digest(old)));
  await db.batch(queries);
  return json({admin:true},200,{'set-cookie':adminCookie(req,value,ADMIN_TTL/1000)});
}
async function adminDirectory(env,url){
  const db=env.DB,kind=url.searchParams.get('kind')||'users',q=(url.searchParams.get('q')||'').trim().toLowerCase(),offset=Number(url.searchParams.get('offset')||0),limit=50;
  if(!['users','groups'].includes(kind)||q.length>128||!Number.isSafeInteger(offset)||offset<0||offset>10000000)return fail('Invalid directory filter.');
  const [users,groups]=await Promise.all([
    db.prepare('SELECT COUNT(*) AS count FROM users WHERE password_hash IS NOT NULL').first(),
    db.prepare('SELECT COUNT(*) AS count FROM chat_groups').first()
  ]);
  let count,rows;
  if(kind==='users'){
    const where='WHERE password_hash IS NOT NULL AND instr(lower(username),?)>0';
    [count,rows]=await Promise.all([
      db.prepare('SELECT COUNT(*) AS count FROM users '+where).bind(q).first(),
      db.prepare('SELECT username,created_at FROM users '+where+' ORDER BY created_at DESC,username_key LIMIT ? OFFSET ?').bind(q,limit,offset).all()
    ]);
  }else{
    const from='FROM chat_groups g JOIN users u ON u.username_key=g.created_by WHERE instr(lower(g.name),?)>0 OR instr(lower(u.username),?)>0';
    [count,rows]=await Promise.all([
      db.prepare('SELECT COUNT(*) AS count '+from).bind(q,q).first(),
      db.prepare('SELECT g.id,g.name,g.created_at,u.username AS creator,(SELECT COUNT(*) FROM group_members gm WHERE gm.group_id=g.id) AS member_count '+from+' ORDER BY g.created_at DESC,g.id LIMIT ? OFFSET ?').bind(q,q,limit,offset).all()
    ]);
  }
  return json({kind,items:rows.results,total:Number(count.count),usersCount:Number(users.count),groupsCount:Number(groups.count),offset,limit});
}
// A recovery code is a random one-use secret. Neither the code nor any old
// or new user password is returned by the directory or stored in plaintext.
const RECOVERY_TTL=30*60*1000;
async function issueRecoveryCode(req,env){
  const db=env.DB,verifier=adminVerifier(env),value=adminToken(req),data=await readBody(req),key=keyOf(data?.username);
  if(!key)return fail('Choose a registered user.');
  const check=await checkAdminPassword(db,verifier,data?.adminPassword);
  if(!check.ok)return fail(check.limited?'Too many attempts. Try again in five minutes.':'Administrator password is incorrect.',check.limited?429:403);
  const code=randomHex(16),codeHash=await digest(code),now=Date.now(),expiresAt=now+RECOVERY_TTL;
  // Repeat the session check in the guarded statement so a concurrent logout
  // cannot allow an administrator to issue a new code after losing access.
  const result=await db.prepare(`INSERT INTO password_reset_codes(username_key,code_hash,issued_at,expires_at)
    SELECT u.username_key,?,?,? FROM users u WHERE u.username_key=? AND u.password_hash IS NOT NULL
      AND EXISTS (SELECT 1 FROM admin_sessions a WHERE a.token_hash=? AND a.verifier_digest=? AND a.expires_at>?)
    ON CONFLICT(username_key) DO UPDATE SET code_hash=excluded.code_hash,issued_at=excluded.issued_at,expires_at=excluded.expires_at`)
    .bind(codeHash,now,expiresAt,key,await digest(value),await digest(verifier.value),now).run();
  if(!result.meta.changes)return await adminAuthorized(req,env)?fail('Registered user not found.',404):fail('Administrator login required.',401);
  await db.prepare('DELETE FROM auth_attempts WHERE attempt_key=?').bind(check.bucket).run();
  return json({code,expiresAt},201);
}
async function redeemRecoveryCode(req,env){
  const db=env.DB,data=await readBody(req),key=keyOf(data?.username),
    code=typeof data?.code==='string'?data.code.trim().toLowerCase():'',password=data?.password;
  const invalid=()=>fail('The recovery code is invalid, expired, or already used.',400,'invalid_reset');
  if(!key||! /^[a-f0-9]{32}$/.test(code))return invalid();
  if(typeof password!=='string'||password.length<8||password.length>128||encoder.encode(password).length>512)return fail('Password must be 8–128 characters.');
  const attempt=await authAttempt(req,db,'recovery:'+key);
  if(!attempt.allowed)return fail('Too many attempts. Try again in five minutes.',429);
  const codeHash=await digest(code);
  if(!await db.prepare('SELECT 1 FROM password_reset_codes WHERE username_key=? AND code_hash=? AND expires_at>?').bind(key,codeHash,Date.now()).first())return invalid();
  const salt=randomHex(16),hash=await passwordHash(password,salt,env),now=Date.now();
  // D1 batches are atomic. Each mutation is guarded by this exact current,
  // unexpired code; the final delete makes it unusable even under concurrency.
  const guard='EXISTS (SELECT 1 FROM password_reset_codes WHERE username_key=? AND code_hash=? AND expires_at>?)';
  const queries=[
    db.prepare('UPDATE users SET password_salt=?,password_hash=? WHERE username_key=? AND password_hash IS NOT NULL AND '+guard).bind(salt,hash,key,key,codeHash,now),
    db.prepare('DELETE FROM push_devices WHERE username_key=? AND '+guard).bind(key,key,codeHash,now),
    db.prepare('DELETE FROM web_push_devices WHERE username_key=? AND '+guard).bind(key,key,codeHash,now),
    db.prepare('DELETE FROM sessions WHERE username_key=? AND '+guard).bind(key,key,codeHash,now),
    db.prepare('DELETE FROM auth_attempts WHERE attempt_key=? AND '+guard).bind(attempt.bucket,key,codeHash,now),
    db.prepare('DELETE FROM password_reset_codes WHERE username_key=? AND code_hash=? AND expires_at>?').bind(key,codeHash,now)
  ];
  const result=await db.batch(queries);
  if(!result[0].meta.changes)return invalid();
  return json({ok:true});
}
async function adminApi(req,env,url){
  const path=url.pathname,method=req.method;
  if(method==='POST'&&path==='/api/admin/login')return adminLogin(req,env);
  if(method==='POST'&&path==='/api/admin/logout'){
    const value=adminToken(req);if(value)await env.DB.prepare('DELETE FROM admin_sessions WHERE token_hash=?').bind(await digest(value)).run();
    return json({ok:true},200,{'set-cookie':adminCookie(req,'',0)});
  }
  if(method==='GET'&&path==='/api/admin/session')return json({admin:await adminAuthorized(req,env)});
  if(!await adminAuthorized(req,env))return fail('Administrator login required.',401);
  if(method==='GET'&&path==='/api/admin/directory')return adminDirectory(env,url);
  if(method==='POST'&&path==='/api/admin/password-reset')return issueRecoveryCode(req,env);
  return fail('Not found.',404);
}
async function api(req,env,url,ctx){
  const db=env.DB,path=url.pathname,method=req.method;
  if(method==='POST'&&req.headers.get('origin')&&req.headers.get('origin')!==url.origin)return fail('Invalid origin.',403);
  if(path.startsWith('/api/admin/')){
    if(req.headers.get('sec-fetch-site')==='cross-site')return fail('Invalid origin.',403);
    return adminApi(req,env,url);
  }
  if(method==='GET'&&path==='/api/web-push/key'){
    const config=webPushConfig(env);return config?json({publicKey:config.publicKey}):fail('iPhone notifications are not configured.',503);
  }
  if(method==='POST'&&path==='/api/password-reset')return redeemRecoveryCode(req,env);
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
  if(method==='POST'&&path==='/api/web-push/subscribe')return registerWebPush(req,db,user,env);
  if(method==='POST'&&path==='/api/web-push/remove')return unregisterWebPush(req,db,user);
  if(method==='POST'&&path==='/api/push-device')return registerPush(req,db,user,env);
  if(method==='POST'&&path==='/api/push-device/remove')return unregisterPush(req,db,user);
  if(method==='GET'&&path==='/api/friends')return friendsList(db,key);
  if(method==='POST'&&path==='/api/group-create')return createGroup(req,db,key);
  if(method==='POST'&&path==='/api/group-add')return addGroupMembers(req,db,key);
  if(method==='POST'&&path==='/api/group-leave')return leaveGroup(req,db,key);
  if(method==='POST'&&path==='/api/group-read')return readGroup(req,db,key);
  if(method==='GET'&&path==='/api/group-messages')return getGroupMessages(db,key,url);
  if(method==='POST'&&path==='/api/group-messages')return postGroupMessage(req,db,user,env,ctx);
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
    const types={'index.html':'text/html; charset=utf-8','style.css':'text/css; charset=utf-8','app.js':'application/javascript; charset=utf-8','ios.js':'application/javascript; charset=utf-8','sw.js':'application/javascript; charset=utf-8','offline.html':'text/html; charset=utf-8','manifest.webmanifest':'application/manifest+json','icons/chatnow-180.png':'image/png','icons/chatnow-192.png':'image/png','icons/chatnow-512.png':'image/png'};
    if(!['GET','HEAD'].includes(req.method)||!Object.hasOwn(types,file)||!Object.hasOwn(assets,file))return new Response('Not found',{status:404});
    return new Response(req.method==='HEAD'?null:types[file]==='image/png'?Uint8Array.from(atob(assets[file]),c=>c.charCodeAt(0)):assets[file],{headers:{'content-type':types[file],'cache-control':'no-cache',...(file==='sw.js'?{'service-worker-allowed':'/'}:{}),'x-content-type-options':'nosniff','referrer-policy':'no-referrer','content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self' data:; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
  }
};
