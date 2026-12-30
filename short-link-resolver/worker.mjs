// Resolve only legacy GrooveScribe share redirects. No general-purpose proxy,
// no user data storage, no upstream cookies, and never fetch the groove page.
const EDITOR_ORIGIN = 'https://greedlord644.github.io';
const SHORT_HOSTS = new Set(['gscribe.com', 'www.gscribe.com', 'goo.gl']);
const EDITOR_PATHS = new Map([
  ['www.mikeslessons.com', /^\/groove(?:\/|\/index\.html)?$/i],
  ['mikeslessons.com', /^\/groove(?:\/|\/index\.html)?$/i],
  ['greedlord644.github.io', /^\/GrooveScribe(?:\/|\/index\.html|\/GrooveEmbed\.html)?$/i],
  ['montulli.github.io', /^\/GrooveScribe(?:\/|\/index\.html|\/GrooveEmbed\.html)?$/i],
]);
function safeURL(raw) {
  const url = new URL(raw);
  if (url.protocol !== 'https:' || url.username || url.password || url.port) throw Error('Unsupported URL');
  return url;
}
function isShort(url) {
  return SHORT_HOSTS.has(url.hostname) && !url.search && !url.hash && (url.hostname === 'goo.gl'
    ? /^\/[A-Za-z0-9_-]{1,128}\/?$/.test(url.pathname)
    : /^\/share\/[A-Za-z0-9_-]{1,128}\/?$/.test(url.pathname));
}
function isEditor(url) {
  return EDITOR_PATHS.get(url.hostname)?.test(url.pathname) && /(?:^\?|&)(?:H|S|K|B|T[1-4]|Stickings)=/i.test(url.search) && url.href.length < 100000;
}
export async function expandShort(raw, fetcher = fetch) {
  let current = safeURL(raw);
  if (!isShort(current)) throw Error('Only GrooveScribe short links are supported');
  const visited = new Set();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  try {
    for (let i = 0; i < 6; i++) {
      if (visited.has(current.href)) throw Error('Redirect loop');
      visited.add(current.href);
      if (!isShort(current)) throw Error('Unexpected redirect');
      const response = await fetcher(current.href, {redirect:'manual', signal:controller.signal, headers:{Accept:'text/html'}});
      const location = response.headers.get('Location');
      // Do not download the destination or parse arbitrary upstream HTML.
      if (![301,302,303,307,308].includes(response.status) || !location) throw Error('The original link did not return a redirect');
      const target = safeURL(new URL(location, current).href);
      if (isEditor(target)) return target.href;
      if (!isShort(target)) throw Error('Unexpected redirect destination');
      current = target;
    }
    throw Error('Too many redirects');
  } finally { clearTimeout(timeout); }
}
function json(body, status = 200) {
  return Response.json(body,{status,headers:{'Access-Control-Allow-Origin':EDITOR_ORIGIN,'Access-Control-Allow-Methods':'POST, OPTIONS','Access-Control-Allow-Headers':'Content-Type','Vary':'Origin','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'}});
}
export default {
  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/' && request.method === 'GET') return new Response('GrooveScribe short-link resolver. No groove storage.',{headers:{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
    if (path !== '/resolve') return json({error:'Not found'},404);
    if (request.headers.get('Origin') !== EDITOR_ORIGIN) return json({error:'Unsupported origin'},403);
    if (request.method === 'OPTIONS') return json({ok:true});
    if (request.method !== 'POST') return json({error:'Method not allowed'},405);
    if (!request.headers.get('Content-Type')?.startsWith('application/json')) return json({error:'JSON expected'},415);
    try {
      const reader = request.body?.getReader();
      if (!reader) return json({error:'JSON expected'},400);
      let bytes = 0, text = '';
      const decoder = new TextDecoder();
      while (true) {
        const {value, done} = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 1024) {
          await reader.cancel();
          return json({error:'Link too long'},413);
        }
        text += decoder.decode(value,{stream:true});
      }
      text += decoder.decode();
      const input = JSON.parse(text);
      if (typeof input.url !== 'string' || input.url.length > 512) return json({error:'Invalid link'},400);
      return json({url:await expandShort(input.url)});
    } catch { return json({error:'Could not resolve this short link. Check that the original link still opens.'},422); }
  }
};
