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
