// The hosted frontend uses the existing online chat database via this fixed API relay.
// No database credentials or access tokens are exposed to the browser.
const backend = process.env.CHATNOW_BACKEND_URL?.replace(/\/$/,'');
const publicOrigin = process.env.CHATNOW_PUBLIC_ORIGIN;
const endpoints = new Map([
  ['/api/create','POST'], ['/api/login','POST'], ['/api/logout','POST'],
  ['/api/push-device','POST'], ['/api/push-device/remove','POST'],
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
  const session=(request.headers.get('cookie')||'').match(/(?:^|;\s*)chat_session=([a-f0-9]{64})(?:;|$)/)?.[1];
  if(session) headers.set('cookie','chat_session='+session);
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
    if(response.ok && (url.pathname==='/api/login' || url.pathname==='/api/create')) {
      const cookieHeaders=typeof response.headers.getSetCookie==='function'
        ? response.headers.getSetCookie()
        : [response.headers.get('set-cookie')||''];
      const token=cookieHeaders.map(value=>value.match(/(?:^|,\s*)chat_session=([a-f0-9]{64})(?=;|,|$)/)?.[1]).find(Boolean);
      if(!token) return error('Login succeeded, but no valid session was returned. Please try again.',502);
      out.set('set-cookie','chat_session='+token+'; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800; Secure');
    } else if(response.ok && url.pathname==='/api/logout') {
      out.set('set-cookie','chat_session=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0; Secure');
    }
    return new Response(response.body,{status:response.status,headers:out});
  } catch(err) {
    console.error('Chat backend relay failed:',err.message);
    return error('Could not connect to the chat. Try again shortly.',502);
  }
}
export const config={path:'/api/*'};
