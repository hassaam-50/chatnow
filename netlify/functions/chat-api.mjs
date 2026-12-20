// The hosted frontend uses the existing online chat database via this fixed API relay.
// No database credentials or access tokens are exposed to the browser.
// Defaults are public deployment addresses, not secrets. Environment overrides
// allow other deployments without making the production relay depend on build-time injection.
const backend = (process.env.CHATNOW_BACKEND_URL || 'https://online-chat-room-c5un67.spirit-2615.chatgpt.site').replace(/\/$/,'');
const publicOrigin = process.env.CHATNOW_PUBLIC_ORIGIN || 'https://chatnow-in.netlify.app';
const endpoints = new Map([
  ['/api/admin/login','POST'], ['/api/admin/logout','POST'], ['/api/admin/session','GET'], ['/api/admin/directory','GET'],
  ['/api/admin/password-reset','POST'], ['/api/password-reset','POST'],
  ['/api/create','POST'], ['/api/login','POST'], ['/api/logout','POST'],
  ['/api/web-push/key','GET'], ['/api/web-push/subscribe','POST'], ['/api/web-push/remove','POST'],
  ['/api/push-device','POST'], ['/api/push-device/remove','POST'],
  ['/api/group-create','POST'], ['/api/group-add','POST'], ['/api/group-leave','POST'], ['/api/group-read','POST'], ['/api/group-messages','GET POST'],
  ['/api/session','GET'], ['/api/messages','GET POST'], ['/api/friends','GET'],
  ['/api/friend-request','POST'], ['/api/friend-response','POST'], ['/api/read','POST']
]);
function error(message,status) {
  return Response.json({error:message},{status,headers:{'cache-control':'no-store'}});
}
export default async function handler(request) {
  if (!backend) return error('Chat backend is not configured.',503);
  const url = new URL(request.url);
  if (!endpoints.has(url.pathname)) return error('Not found.',404);
  if (!endpoints.get(url.pathname).split(' ').includes(request.method)) return error('Method not allowed.',405);
  if (request.method==='POST') {
    const origin=request.headers.get('origin');
    const fetchSite=request.headers.get('sec-fetch-site');
    if ((origin && origin!==publicOrigin && origin!==url.origin) ||
        (fetchSite && fetchSite!=='same-origin' && fetchSite!=='none')) return error('Invalid origin.',403);
  }
  const headers=new Headers({'accept':'application/json'});
  const admin=url.pathname.startsWith('/api/admin/');
  if(admin&&request.headers.get('sec-fetch-site')==='cross-site')return error('Invalid origin.',403);
  const cookieName=admin?'chat_admin_session':'chat_session';
  const session=(request.headers.get('cookie')||'').match(admin?/(?:^|;\s*)chat_admin_session=([a-f0-9]{64})(?:;|$)/:/(?:^|;\s*)chat_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(session) headers.set('cookie',cookieName+'='+session);
  let body;
  if(request.method==='POST') {
    headers.set('origin',backend);
    headers.set('content-type',request.headers.get('content-type')||'application/json');
    body=await request.text();
    if (new TextEncoder().encode(body).length>16000) return error('Request too large.',413);
  }
  try {
    const response=await fetch(backend+url.pathname+url.search,{
      method:request.method,headers,body,redirect:'manual',signal:AbortSignal.timeout(20000)
    });
    if (response.status>=300 && response.status<400) return error('Chat backend is not reachable.',502);
    const out=new Headers({'content-type':response.headers.get('content-type')||'application/json','cache-control':'no-store','x-content-type-options':'nosniff'});
    // The upstream response may also include Cloudflare cookies for chatgpt.site.
    // Never forward those cookies or their Domain attributes to netlify.app.
    if(response.ok && (url.pathname==='/api/login' || url.pathname==='/api/create' || url.pathname==='/api/admin/login')) {
      const cookieHeaders=typeof response.headers.getSetCookie==='function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')||''];
      const token=cookieHeaders.map(value=>value.match(admin?/(?:^|,\s*)chat_admin_session=([a-f0-9]{64})(?=;|,|$)/:/(?:^|,\s*)chat_session=([a-f0-9]{64})(?=;|,|$)/)?.[1]).find(Boolean);
      if(!token) return error('Login succeeded, but no valid session was returned. Please try again.',502);
      out.set('set-cookie',cookieName+'='+token+(admin?'; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=28800; Secure':'; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure'));
    } else if(response.ok && (url.pathname==='/api/logout'||url.pathname==='/api/admin/logout')) {
      out.set('set-cookie',cookieName+(admin?'=; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age=0; Secure':'=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure'));
    }
    return new Response(response.body,{status:response.status,headers:out});
  } catch(err) {
    console.error('Chat backend relay failed:',err.message);
    return error('Could not connect to the chat. Try again shortly.',502);
  }
}
export const config={path:'/api/*'};
