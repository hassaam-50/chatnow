import assert from 'node:assert/strict';
process.env.CHATNOW_BACKEND_URL='https://backend.example';
process.env.CHATNOW_PUBLIC_ORIGIN='https://frontend.example';
const {default:handler}=await import('../netlify/functions/chat-api.mjs');
const origin='https://frontend.example';
const backend='https://backend.example';
const token='a'.repeat(64);
const cloudflare='__cf_bm=sentinel; Domain=chatgpt.site; Secure; Expires=Sat, 19 Dec 2026 19:45:42 GMT';
function req(path,data,cookie) {
  return new Request(origin+path,{
    method:data?'POST':'GET',
    headers:{origin,'content-type':'application/json',...(cookie?{cookie}:{})},
    ...(data?{body:JSON.stringify(data)}:{})
  });
}
for (const combined of [true,false]) {
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,backend+'/api/login');
    assert.equal(options.headers.get('origin'),backend);
    const headers=new Headers({'content-type':'application/json'});
    const chat='chat_session='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure';
    if(combined) headers.set('set-cookie',cloudflare+', '+chat);
    else {headers.append('set-cookie',chat); headers.append('set-cookie',cloudflare);}
    return new Response(JSON.stringify({user:{username:'Test'}}),{headers});
  };
  const result=await handler(req('/api/login',{username:'Test'}));
  assert.equal(result.status,200);
  assert.equal(result.headers.get('set-cookie'),'chat_session='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure');
}
globalThis.fetch=async(url,options)=>{
  assert.equal(url,backend+'/api/session');
  assert.equal(options.headers.get('cookie'),'chat_session='+token);
  return Response.json({user:{username:'Test'}});
};
const session=await handler(req('/api/session',null,'other_cookie=value; chat_session='+token));
assert.equal((await session.json()).user.username,'Test');
globalThis.fetch=async()=>Response.json({ok:true});
const logout=await handler(req('/api/logout',{},'chat_session='+token));
assert.match(logout.headers.get('set-cookie'),/Max-Age=0/);
const missing=await handler(req('/api/login',{username:'Test'}));
assert.equal(missing.status,502);
console.log('PASS: combined Cloudflare cookie, separate cookies, secure session forwarding, logout, missing cookie.');
for (const path of ['/api/push-device','/api/push-device/remove']) {
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,backend+path);
    assert.equal(options.method,'POST');
    assert.equal(options.headers.get('origin'),backend);
    assert.equal(options.headers.get('cookie'),'chat_session='+token);
    assert.deepEqual(JSON.parse(options.body),{token:'test-device-registration-token'});
    return Response.json({ok:true});
  };
  assert.equal((await handler(req(path,{token:'test-device-registration-token'},'chat_session='+token))).status,200);
  const crossSite=new Request(origin+path,{method:'POST',headers:{origin:'https://other.example','content-type':'application/json'},body:'{}'});
  assert.equal((await handler(crossSite)).status,403);
}
console.log('PASS: authenticated push registration relay and cross-origin rejection.');

for (const path of ['/api/web-push/subscribe','/api/web-push/remove']) {
  const subscription={endpoint:'https://web.push.apple.com/test-token',keys:{auth:'test',p256dh:'test'}};
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,backend+path);assert.equal(options.method,'POST');
    assert.equal(options.headers.get('origin'),backend);
    assert.equal(options.headers.get('cookie'),'chat_session='+token);
    assert.deepEqual(JSON.parse(options.body),subscription);
    return Response.json({ok:true});
  };
  assert.equal((await handler(req(path,subscription,'chat_session='+token))).status,200);
  assert.equal((await handler(new Request(origin+path,{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'}))).status,403);
}
globalThis.fetch=async(url,options)=>{
  assert.equal(url,backend+'/api/web-push/key');assert.equal(options.method,'GET');
  return Response.json({publicKey:'test-key'});
};
assert.equal((await (await handler(req('/api/web-push/key'))).json()).publicKey,'test-key');
console.log('PASS: iPhone notification endpoints are relayed securely.');
for(const path of ['/api/group-create','/api/group-add','/api/group-leave','/api/group-read','/api/group-messages']){
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,backend+path);assert.equal(options.method,'POST');
    assert.equal(options.headers.get('origin'),backend);assert.equal(options.headers.get('cookie'),'chat_session='+token);
    return Response.json({ok:true});
  };
  assert.equal((await handler(req(path,{groupId:'group-test'},'chat_session='+token))).status,200);
  assert.equal((await handler(new Request(origin+path,{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'}))).status,403);
}
globalThis.fetch=async(url,options)=>{
  assert.equal(url,backend+'/api/group-messages?id=test&after=5');
  assert.equal(options.method,'GET');return Response.json({messages:[]});
};
assert.equal((await handler(req('/api/group-messages?id=test&after=5',null,'chat_session='+token))).status,200);
console.log('PASS: group API relay, query preservation and cross-origin rejection.');
// The production relay remains functional if public URL variables are not injected.
delete process.env.CHATNOW_BACKEND_URL;
delete process.env.CHATNOW_PUBLIC_ORIGIN;
const {default:productionHandler}=await import('../netlify/functions/chat-api.mjs?production-defaults');
globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://online-chat-room-c5un67.spirit-2615.chatgpt.site/api/session');
  assert.equal(options.method,'GET');return Response.json({user:null});
};
assert.equal((await productionHandler(new Request('https://chatnow-in.netlify.app/api/session'))).status,200);
console.log('PASS: stable public backend default when Netlify URL environment variables are absent.');

const adminToken='b'.repeat(64),bothCookies='chat_session='+token+'; chat_admin_session='+adminToken;
globalThis.fetch=async(url,options)=>{
  assert.equal(url,backend+'/api/admin/login');
  assert.equal(options.headers.get('cookie'),'chat_admin_session='+adminToken);
  return Response.json({admin:true},{headers:{'set-cookie':cloudflare+', chat_admin_session='+adminToken+'; Path=/api/admin; Secure; HttpOnly'}});
};
const adminLoginRelay=await handler(req('/api/admin/login',{username:'admin@example.test',password:'fixture-password'},bothCookies));
assert.equal(adminLoginRelay.status,200);
assert.equal(adminLoginRelay.headers.get('set-cookie'),'chat_admin_session='+adminToken+'; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=28800; Secure');
globalThis.fetch=async(url,options)=>{
  assert.equal(url,backend+'/api/admin/directory?kind=groups');
  assert.equal(options.headers.get('cookie'),'chat_admin_session='+adminToken);
  return Response.json({items:[]});
};
assert.equal((await handler(req('/api/admin/directory?kind=groups',null,bothCookies))).status,200);
assert.equal((await handler(new Request(origin+'/api/admin/directory',{headers:{'sec-fetch-site':'cross-site'}}))).status,403);
globalThis.fetch=async(url,options)=>{assert.equal(options.headers.get('cookie'),'chat_session='+token);return Response.json({user:null});};
assert.equal((await handler(req('/api/session',null,bothCookies))).status,200);
globalThis.fetch=async()=>Response.json({ok:true});
const adminLogoutRelay=await handler(req('/api/admin/logout',{},bothCookies));
assert.equal(adminLogoutRelay.headers.get('set-cookie'),'chat_admin_session=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0; Secure');
console.log('PASS: administrator-only cookie forwarding, secure scoped cookie, logout and cross-site rejection.');

for(const [path,expectedCookie] of [['/api/admin/password-reset','chat_admin_session='+adminToken],['/api/password-reset','chat_session='+token]]){
  globalThis.fetch=async(url,options)=>{
    assert.equal(url,backend+path);assert.equal(options.method,'POST');
    assert.equal(options.headers.get('cookie'),expectedCookie);assert.equal(options.headers.get('origin'),backend);
    return Response.json({ok:true});
  };
  assert.equal((await handler(req(path,{username:'test'},bothCookies))).status,200);
  assert.equal((await handler(new Request(origin+path,{method:'POST',headers:{origin:'https://evil.example','content-type':'application/json'},body:'{}'}))).status,403);
}
console.log('PASS: reset endpoints use separately scoped cookies and reject cross-origin posts.');
