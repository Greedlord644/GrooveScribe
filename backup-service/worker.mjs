// Private R2 API for GrooveScribe. No public object URLs and no delete endpoint.
// Each request requires a short-lived owner JWT or an authorized browser signature.
import { assertManifest, counts, CHUNK_SIZE, MAX_BACKUP } from './backup_data.js';
import { hasTrustedBrowser, registerBrowser, verifyBrowser, revokeBrowser } from './device_auth.js';
const ORIGIN='https://greedlord644.github.io';
const JSON_LIMIT=12*1024*1024;
const hashPattern=/^[a-f0-9]{64}$/;
const idPattern=/^\d{13}-[0-9a-f-]{36}\.json$/;
const jwksCache=new Map();
const b64=data=>Uint8Array.from(atob(data.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(data.length/4)*4,'=')),s=>s.charCodeAt(0));
const decode=data=>JSON.parse(new TextDecoder().decode(b64(data)));
const ERR=(message,status=400)=>Object.assign(Error(message),{status});
export async function verifyAccess(token,env,{fetcher=fetch,now=Date.now()/1000}={}){
  const issuer=env.ACCESS_ISSUER?.replace(/\/$/,'');
  const audience=env.ACCESS_AUD,owner=env.OWNER_EMAIL?.trim().toLowerCase();
  if(!issuer||!/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(issuer)||!audience||!owner)throw ERR('Backup login is not configured.',503);
  if(!token||token.length>16000)throw ERR('Sign in to restore cloud access.',401);
  try{
    const bits=token.split('.');if(bits.length!==3)throw Error('JWT');
    const header=decode(bits[0]),payload=decode(bits[1]);
    if(header.alg!=='RS256'||typeof header.kid!=='string'||payload.iss!==issuer||
      !(Array.isArray(payload.aud)?payload.aud:[payload.aud]).includes(audience)||
      typeof payload.email!=='string'||payload.email.toLowerCase()!==owner||
      !Number.isFinite(payload.exp)||payload.exp<=now||Number(payload.nbf||0)>now+30||
      (payload.type&&payload.type!=='app'))throw Error('JWT claims');
    let cached=jwksCache.get(issuer);
    if(!cached||cached.until<now||!cached.keys.some(k=>k.kid===header.kid)){
      const response=await fetcher(issuer+'/cdn-cgi/access/certs',{headers:{Accept:'application/json'}});
      if(!response.ok)throw Error('Signing keys unavailable');
      const data=await response.json();if(!Array.isArray(data.keys))throw Error('Signing keys');
      cached={keys:data.keys,until:now+3600};jwksCache.set(issuer,cached);
    }
    const jwk=cached.keys.find(k=>k.kid===header.kid&&k.kty==='RSA');
    if(!jwk)throw Error('Unknown key');
    const key=await crypto.subtle.importKey('jwk',jwk,{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
    if(!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',key,b64(bits[2]),new TextEncoder().encode(bits.slice(0,2).join('.'))))throw Error('Signature');
    return payload;
  }catch{throw ERR('Sign in again to restore cloud access.',401);}
}
function json(value,status=200){return new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json; charset=utf-8'}});}
function cors(response){
  const headers=new Headers(response.headers);
  headers.set('Access-Control-Allow-Origin',ORIGIN);
  headers.set('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');
  headers.set('Access-Control-Allow-Headers','Authorization, Content-Type');
  headers.set('Access-Control-Max-Age','600');
  headers.set('Cache-Control','no-store, private');
  headers.set('X-Content-Type-Options','nosniff');
  headers.set('Vary','Origin');
  return new Response(response.body,{status:response.status,headers});
}
async function scan(bucket){
  const objects=[];let cursor,round=0;
  do{
    if(++round>35)throw ERR('Storage inventory is too large to safely verify. No writes made.',507);
    const r=await bucket.list({cursor,limit:1000,include:['customMetadata']});
    objects.push(...r.objects);cursor=r.truncated?r.cursor:undefined;
    if(r.truncated&&!cursor)throw ERR('Incomplete storage inventory.',503);
  }while(cursor);
  const bytes=objects.reduce((n,o)=>n+o.size,0);
  const chunks=new Map(objects.filter(o=>o.key.startsWith('audio/')).map(o=>[o.key.slice(6),o.size]));
  const versions=objects.filter(o=>o.key.startsWith('snapshots/')).map(o=>({
    id:o.key.slice(10),createdAt:o.customMetadata?.createdAt||o.uploaded.toISOString(),
    fingerprint:o.customMetadata?.fingerprint||'',grooves:Number(o.customMetadata?.grooves||0),groups:Number(o.customMetadata?.groups||0),
    tracks:Number(o.customMetadata?.tracks||0),loops:Number(o.customMetadata?.loops||0),bytes:Number(o.customMetadata?.bytes||0)
  })).sort((a,b)=>a.id.localeCompare(b.id));
  return {bytes,chunks,versions};
}
async function locked(bucket,fn){
  // Serializes quota checks across tabs/devices; never steal an expired lock.
  // If a server invocation dies, an administrator can remove only this
  // transient lock after confirming no write is running.
  const key='_backup_write_lock';
  const lock=await bucket.put(key,crypto.randomUUID(),{onlyIf:new Headers({'If-None-Match':'*'})});
  if(!lock)throw ERR('Another backup write is in progress. Try again shortly.',409);
  try{return await fn();}finally{await bucket.delete(key);}
}
function checkQuota(used,added){if(used+added>MAX_BACKUP)throw ERR('Cloud backup capacity limit reached. Existing backups are safe. Download a local ZIP.',507);}
async function bodyJSON(req){
  const len=Number(req.headers.get('Content-Length')||0);
  if(len>JSON_LIMIT)throw ERR('Backup metadata is too large.',413);
  const text=await req.text();if(text.length>JSON_LIMIT)throw ERR('Backup metadata is too large.',413);
  try{return JSON.parse(text);}catch{throw ERR('Invalid JSON.');}
}
function idFor(now=Date.now()){return String(9_999_999_999_999-now).padStart(13,'0')+'-'+crypto.randomUUID()+'.json';}
export async function handleData(request,bucket){
  const url=new URL(request.url),path=url.pathname,method=request.method;
  if(path==='/status'&&method==='GET'){
    const s=await scan(bucket);
    // Keep every completed revision; return the newest revisions plus all
    // older daily/monthly representatives so history remains accessible.
    const daily=new Set(),monthly=new Set();
    const versions=s.versions.filter((v,i)=>{
      const d=v.createdAt.slice(0,10),m=d.slice(0,7);
      const keep=i<50||!daily.has(d)||!monthly.has(m);
      daily.add(d);monthly.add(m);return keep;
    });
    return json({used:s.bytes,limit:MAX_BACKUP,freeTier:10_000_000_000,versions,latest:s.versions[0]||null,versionCount:s.versions.length});
  }
  if(path==='/missing'&&method==='POST'){
    const body=await bodyJSON(request);
    if(!Array.isArray(body.parts)||body.parts.length>2000||body.parts.some(p=>!hashPattern.test(p?.hash)||!Number.isSafeInteger(p.size)||p.size<=0||p.size>CHUNK_SIZE))throw ERR('Invalid chunk list.');
    const s=await scan(bucket),missing=body.parts.filter(p=>s.chunks.get(p.hash)!==p.size);
    checkQuota(s.bytes,missing.reduce((n,p)=>n+p.size,0));
    return json({missing:missing.map(p=>p.hash),used:s.bytes,latest:s.versions[0]||null});
  }
  const chunk=path.match(/^\/audio\/([a-f0-9]{64})$/);
  if(chunk){
    const hash=chunk[1],key='audio/'+hash;
    if(method==='GET'){
      const object=await bucket.get(key);if(!object)throw ERR('Backup audio not found.',404);
      return new Response(object.body,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(object.size)}});
    }
    if(method==='PUT'){
      // An authenticated client cannot bypass the cap with chunked data or
      // a false length. The R2 write verifies the supplied SHA-256 itself.
      const len=Number(request.headers.get('Content-Length'));
      if(!Number.isSafeInteger(len)||len<=0||len>CHUNK_SIZE||!request.body)throw ERR('Invalid audio chunk size.',413);
      return locked(bucket,async()=>{
        const old=await bucket.head(key);
        if(old){if(old.size!==len)throw ERR('Audio chunk conflict.',409);return json({stored:false});}
        const s=await scan(bucket);checkQuota(s.bytes,len);
        const object=await bucket.put(key,request.body,{sha256:hash,onlyIf:new Headers({'If-None-Match':'*'}),storageClass:'Standard',httpMetadata:{contentType:'application/octet-stream'}});
        if(!object)throw ERR('Audio chunk changed during upload.',409);
        if(object.size!==len)throw ERR('Upload size changed.',422);
        return json({stored:true});
      });
    }
  }
  if(path==='/snapshots'&&method==='POST'){
    const {manifest,parent}=await bodyJSON(request);
    let sizes;
    try{sizes=await assertManifest(manifest);}catch(e){throw ERR(e.message);}
    return locked(bucket,async()=>{
      const s=await scan(bucket),latest=s.versions[0]||null;
      if(latest?.fingerprint===manifest.fingerprint)return json({version:latest,unchanged:true,used:s.bytes});
      if((latest?.id||null)!==(parent||null))throw ERR('Cloud has a newer backup. Review it before uploading this browser.',409);
      for(const [hash,size] of sizes)if(s.chunks.get(hash)!==size)throw ERR('An audio chunk is missing. Backup was not published.',422);
      const body=JSON.stringify(manifest),length=new TextEncoder().encode(body).length;
      checkQuota(s.bytes,length);
      const createdAt=new Date().toISOString(),id=idFor(),summary=counts(manifest);
      const customMetadata=Object.fromEntries(Object.entries({createdAt,fingerprint:manifest.fingerprint,...summary}).map(([k,v])=>[k,String(v)]));
      const saved=await bucket.put('snapshots/'+id,body,{sha256:await crypto.subtle.digest('SHA-256',new TextEncoder().encode(body)),onlyIf:new Headers({'If-None-Match':'*'}),customMetadata,storageClass:'Standard',httpMetadata:{contentType:'application/json'}});
      if(!saved)throw ERR('Snapshot could not be published.',409);
      return json({version:{id,createdAt,fingerprint:manifest.fingerprint,...summary},used:s.bytes+saved.size});
    });
  }
  const snap=path.match(/^\/snapshots\/(.+)$/);
  if(snap&&idPattern.test(snap[1])&&method==='GET'){
    const object=await bucket.get('snapshots/'+snap[1]);if(!object)throw ERR('Backup version not found.',404);
    return new Response(object.body,{headers:{'Content-Type':'application/json; charset=utf-8'}});
  }
  throw ERR('Not found.',404);
}
export default {async fetch(request,env){
  const origin=request.headers.get('Origin');
  if(origin&&origin!==ORIGIN)return new Response('Forbidden',{status:403,headers:{'Cache-Control':'no-store'}});
  if(request.method==='OPTIONS')return cors(new Response(null,{status:204}));
  try{
    if(origin!==ORIGIN)throw ERR('Use the GrooveScribe backup page.',403);
    if(!env.BACKUPS)throw ERR('Backup storage is not configured.',503);
    const authorization=request.headers.get('Authorization')||'',path=new URL(request.url).pathname;
    const token=authorization.match(/^Bearer (.+)$/)?.[1];
    if(path==='/device/enroll'&&request.method==='POST'){
      const owner=await verifyAccess(token,env);
      return cors(json(await registerBrowser(env.BACKUPS,await bodyJSON(request),owner.email)));
    }
    if(authorization.startsWith('Device ')){
      const device=await verifyBrowser(request,env.BACKUPS);
      if(path==='/device/revoke'&&request.method==='POST')return cors(json(await revokeBrowser(env.BACKUPS,device.id)));
      if(path.startsWith('/device/'))throw ERR('Not found.',404);
    }else{
      // Compatibility for already-running old tabs only before a browser is enrolled.
      await verifyAccess(token,env);
      if(await hasTrustedBrowser(env.BACKUPS))throw ERR('Use the authorized browser. Sign in to replace it.',401);
      if(path.startsWith('/device/'))throw ERR('Not found.',404);
    }
    return cors(await handleData(request,env.BACKUPS));
  }catch(e){return cors(json({error:e.status?e.message:'Cloud backup request failed. Existing data was not replaced.'},e.status||500));}
}};
