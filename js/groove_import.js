// Import GrooveScribe links without depending on the original editor's storage.
import { constant_MAX_MEASURES } from './constants.js';
import { getGrooveDataFromUrlString, getQueryStringFromGrooveData } from './urlSerialization.js?v=6';

const fields = ['TimeSig','Div','Title','Author','Comments','Tempo','Swing','Measures','MetronomeFreq',
  'H','S','K','T1','T2','T3','T4','Stickings'];
const keyMap = new Map(fields.map(key => [key.toLowerCase(), key]));
keyMap.set('comment','Comments');
keyMap.set('b','K');
const noteFields = new Set(['H','S','K','T1','T2','T3','T4','Stickings']);
const noteChars = {
  H: /^[-xX+orRcbBsmnN]+$/, S: /^[-oOgbBfxd]+$/, K: /^[-oxX]+$/,
  T1: /^[-ox]+$/, T2: /^[-o]+$/, T3: /^[-o]+$/, T4: /^[-ox]+$/,
  Stickings: /^[-rRlLbBc]+$/,
};
function readParams(search) {
  const values = new Map();
  for (const pair of search.replace(/^\?/, '').split('&')) {
    if (!pair) continue;
    const at = pair.indexOf('=');
    if (at < 0) continue;
    const key = decodeURIComponent(pair.slice(0,at)).toLowerCase();
    const canonical = keyMap.get(key);
    if (!canonical || values.has(canonical)) continue;
    const raw = pair.slice(at+1);
    // A literal + is a closed hi-hat in the original GrooveScribe format.
    // URLSearchParams would incorrectly turn that note into a space.
    const decoded = decodeURIComponent(noteFields.has(canonical) ? raw : raw.replace(/\+/g,' '));
    values.set(canonical, decoded);
  }
  return values;
}
function intParam(values, key, fallback, min, max) {
  if (!values.has(key)) return fallback;
  const raw = values.get(key);
  if (!/^\d+$/.test(raw)) throw Error('Invalid '+key+' in the groove link.');
  const value = Number(raw);
  if (value < min || value > max) throw Error(key+' is outside the supported range ('+min+'–'+max+').');
  return value;
}
export function parseGrooveQuery(search) {
  const values = readParams(search);
  if (![...noteFields].some(key => values.has(key))) throw Error('This link does not contain groove notes.');
  const signature = (values.get('TimeSig') || '4/4').match(/^(\d+)\/(2|4|8|16)$/);
  if (!signature || Number(signature[1]) < 1 || Number(signature[1]) > 32) throw Error('Unsupported time signature.');
  const div = intParam(values,'Div',16,4,48);
  if (![4,6,8,12,16,24,32,48].includes(div)) throw Error('Unsupported note division.');
  const slots = div * Number(signature[1]) / Number(signature[2]);
  if (!Number.isInteger(slots) || slots < 1) throw Error('The division does not fit the time signature.');
  if(values.has('Tempo')){
    const raw=values.get('Tempo'),n=Number(raw);
    if(!/^\d+(?:\.\d{1,2})?$/.test(raw)||n<20||n>400)throw Error('Invalid Tempo in the groove link.');
  }
  intParam(values,'Swing',0,0,100);
  intParam(values,'Measures',1,1,constant_MAX_MEASURES);
  if (![0,4,8,16].includes(intParam(values,'MetronomeFreq',0,0,16))) throw Error('Unsupported metronome frequency.');
  const params = [];
  for (const key of fields) {
    if (!values.has(key)) continue;
    const value = values.get(key);
    if (noteFields.has(key)) {
      const notes = value.replace(/[:!()\[\]|]/g,'');
      if (!notes || !noteChars[key].test(notes)) throw Error('Unrecognized note data in '+key+'.');
      if ((key === 'T2' || key === 'T3') && /[^-]/.test(notes)) throw Error('This editor does not support a separate '+key+' lane.');
    } else if (['Title','Author','Comments'].includes(key) && /[\u0000-\u001f\u007f]/.test(value)) {
      throw Error('The link contains an unsupported control character in '+key+'.');
    }
    params.push(key+'='+(key==='TimeSig'?value:encodeURIComponent(value)));
  }
  const data = getGrooveDataFromUrlString('?'+params.join('&'),{viewMode:false,debugMode:false,grooveDBAuthoring:false});
  // Canonicalize through the same parser and serializer used by the editor,
  // so importing a link and opening a saved groove are equivalent.
  return { kind:'groove', query:getQueryStringFromGrooveData(data), title:data.title,
    legend:false, tempo:data.tempo, measures:data.numberOfMeasures };
}
export function parseGrooveLink(input, depth = 0) {
  const text = String(input).trim();
  if (!text || text.length > 100000) throw Error('Paste a valid GrooveScribe link.');
  if (text.startsWith('?') || /^[a-zA-Z0-9]+=.*/.test(text)) return parseGrooveQuery(text.startsWith('?')?text:'?'+text);
  let url;
  try { url = new URL(text); } catch { throw Error('Paste a complete GrooveScribe URL.'); }
  if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw Error('Only http/https groove links are supported.');
  const host = url.hostname.toLowerCase();
  const isShortHost = ['gscribe.com','www.gscribe.com','goo.gl'].includes(host);
  // Long-form Firebase links sometimes include the whole destination inline.
  if (isShortHost && depth < 2 && url.searchParams.has('link')) return parseGrooveLink(url.searchParams.get('link'),depth+1);
  if (url.search && [...readParams(url.search).keys()].some(key=>noteFields.has(key))) return parseGrooveQuery(url.search);
  if (isShortHost && (/^\/share\/[^/]+\/?$/.test(url.pathname) || (host==='goo.gl' && /^\/[^/]+\/?$/.test(url.pathname)))) {
    return {kind:'short',url:url.href};
  }
  throw Error('This URL does not contain groove data. Open the groove and copy the full URL from the address bar.');
}

// A same-origin destination can be read after a redirect in a sandboxed
// iframe. We never run the remote site's scripts or read cross-origin pages.
function resolveInFrame(url, timeout = 6500) {
  return new Promise((resolve,reject)=>{
    const frame=document.createElement('iframe');
    frame.hidden=true;frame.setAttribute('sandbox','allow-same-origin');frame.referrerPolicy='no-referrer';
    const finish=(error,result)=>{clearTimeout(timer);frame.remove();error?reject(error):resolve(result);};
    const timer=setTimeout(()=>finish(Error('The short link could not be expanded automatically.')),timeout);
    frame.addEventListener('load',()=>{
      try {
        const destination=frame.contentWindow.location.href;
        if (destination==='about:blank') return;
        const parsed=parseGrooveLink(destination);
        if (parsed.kind==='groove') finish(null,parsed);
        else finish(Error('The link did not resolve to a groove.'));
      } catch {
        finish(Error('The browser cannot read the redirected page.'));
      }
    });
    frame.src=url;
    document.body.append(frame);
  });
}
const SHORT_LINK_RESOLVER = 'https://groovescribe-link-resolver.pages.dev/resolve';

async function resolveOnServer(url, fetcher) {
  const short = new URL(url);
  short.protocol = 'https:';
  short.search = '';
  short.hash = '';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetcher(SHORT_LINK_RESOLVER, {
      method: 'POST',
      headers: {'Content-Type':'application/json'},
      body: JSON.stringify({url:short.href}),
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (!response.ok) throw Error('The resolver could not expand this link.');
    const body = await response.json();
    if (typeof body.url !== 'string') throw Error('The resolver did not return a groove URL.');
    const parsed = parseGrooveLink(body.url);
    if (parsed.kind !== 'groove') throw Error('The resolver did not return a groove.');
    return parsed;
  } finally { clearTimeout(timer); }
}

export async function resolveGrooveLink(input, {fetcher = globalThis.fetch, frameResolver = resolveInFrame, serverResolver = resolveOnServer}={}) {
  const parsed = parseGrooveLink(input);
  if (parsed.kind==='groove') return parsed;
  // The user's own stateless Cloudflare Worker resolves legacy links whose
  // cross-origin redirect cannot be accessed directly by the browser.
  try { return await serverResolver(parsed.url, fetcher); }
  catch { /* Retain the former direct and same-origin approaches if unavailable. */ }
  // Only short-link hostnames explicitly recognized above are requested.
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(),3500);
  try {
    const response = await fetcher(parsed.url,{redirect:'follow',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal});
    if (response.ok && response.url) {
      const result = parseGrooveLink(response.url);
      if (result.kind==='groove') return result;
    }
  } catch { /* Many original domains do not permit cross-origin fetch. */ }
  finally {clearTimeout(timer);}
  try {return await frameResolver(parsed.url);}
  catch {
    const err = Error('Open the short link, then copy and paste the full address of the loaded groove.');
    err.shortURL=parsed.url;
    throw err;
  }
}
export function nextImportName(title, items) {
  const name = (title.trim() || 'Imported groove').slice(0,100);
  const taken = new Set(items.map(item=>item.name.toLocaleLowerCase()));
  if (!taken.has(name.toLocaleLowerCase())) return name;
  for (let i=2;;i++) {
    const suffix=' ('+i+')',candidate=name.slice(0,100-suffix.length)+suffix;
    if (!taken.has(candidate.toLocaleLowerCase())) return candidate;
  }
}
