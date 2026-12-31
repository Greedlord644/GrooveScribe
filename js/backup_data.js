// Complete, portable snapshots of the existing localStorage and IndexedDB.
export const FORMAT = 'groovescribe-backup-v1';
export const CHUNK_SIZE = 8 * 1024 * 1024;
export const MAX_BACKUP = 9_500_000_000;
export const TRACK_DB = 'groovescribe.backingTracks.v1';
export const secretKey = key => !/^groovescribe\.[a-zA-Z0-9.]+$/.test(key) || /^groovescribe\.(backup|auth|token)/i.test(key);
const hex = arr => Array.from(new Uint8Array(arr), n=>n.toString(16).padStart(2,'0')).join('');
export const sha256 = async data => hex(await crypto.subtle.digest('SHA-256', data instanceof Blob ? await data.arrayBuffer() : typeof data==='string'?new TextEncoder().encode(data):data));
export function canonical(value) {
  if(Array.isArray(value))return '['+value.map(canonical).join(',')+']';
  if(value!==null&&typeof value==='object')return '{'+Object.keys(value).sort().map(k=>JSON.stringify(k)+':'+canonical(value[k])).join(',')+'}';
  return JSON.stringify(value);
}
export function localValues(storage=localStorage){
  const values=Object.create(null);
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i);
    if(key&&!secretKey(key)){const value=storage.getItem(key);if(value!==null)values[key]=value;}
  }
  return values;
}
function dbOpen(name=TRACK_DB){
  return new Promise((resolve,reject)=>{
    const req=indexedDB.open(name,1);
    req.onupgradeneeded=()=>req.result.createObjectStore('tracks',{keyPath:'id'});
    req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);req.onblocked=()=>reject(Error('Close other GrooveScribe tabs and try again.'));
  });
}
export async function readTracks(name=TRACK_DB){
  const db=await dbOpen(name);
  try{return await new Promise((resolve,reject)=>{
    const tx=db.transaction('tracks','readonly'),req=tx.objectStore('tracks').getAll();
    tx.oncomplete=()=>resolve(req.result);tx.onerror=tx.onabort=()=>reject(tx.error||req.error);
  });}finally{db.close();}
}
export async function replaceTracks(tracks,name=TRACK_DB){
  const db=await dbOpen(name);
  try{await new Promise((resolve,reject)=>{
    const tx=db.transaction('tracks','readwrite'),store=tx.objectStore('tracks');
    tx.oncomplete=resolve;tx.onerror=tx.onabort=()=>reject(tx.error||Error('Track write failed.'));
    store.clear();
    try{for(const t of tracks)store.put(t);}catch(e){tx.abort();reject(e);}
  });}finally{db.close();}
}
export function writeValues(values,storage=localStorage){
  // Write new values before removing obsolete keys. Never touch other origins
  // or backup/login state. The caller rolls back on any error.
  for(const [key,value] of Object.entries(values))if(!secretKey(key))storage.setItem(key,value);
  for(const key of Object.keys(localValues(storage)))if(!Object.hasOwn(values,key))storage.removeItem(key);
}
const isHash=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
export function validateManifest(m){
  if(!m||m.format!==FORMAT||typeof m.createdAt!=='string'||!Number.isFinite(Date.parse(m.createdAt))||
    !isHash(m.fingerprint)||!m.settings||typeof m.settings!=='object'||Array.isArray(m.settings)||!Array.isArray(m.tracks))throw Error('Not a valid GrooveScribe backup.');
  let settingsBytes=0;
  for(const [key,value] of Object.entries(m.settings)){
    if(secretKey(key)||typeof value!=='string')throw Error('Invalid settings in backup.');
    settingsBytes+=key.length+value.length;
  }
  if(settingsBytes>6_000_000||m.tracks.length>5000)throw Error('Backup metadata is too large.');
  const ids=new Set(),sizes=new Map();
  let total=0;
  for(const t of m.tracks){
    if(!t||!t.meta||typeof t.meta.id!=='string'||!t.meta.id||typeof t.meta.name!=='string'||ids.has(t.meta.id)||Object.hasOwn(t.meta,'file'))throw Error('Invalid or duplicate track.');
    ids.add(t.meta.id);
    const f=t.audio;
    if(!f||typeof f.name!=='string'||typeof f.type!=='string'||!Number.isSafeInteger(f.size)||f.size<=0||f.size>100*1024*1024||!Number.isFinite(f.lastModified)||!Array.isArray(f.parts)||!f.parts.length)throw Error('Invalid audio metadata.');
    let n=0;
    for(const p of f.parts){
      if(!p||!isHash(p.hash)||!Number.isSafeInteger(p.size)||p.size<=0||p.size>CHUNK_SIZE||(sizes.has(p.hash)&&sizes.get(p.hash)!==p.size))throw Error('Invalid audio chunk.');
      sizes.set(p.hash,p.size);n+=p.size;
    }
    if(n!==f.size)throw Error('Audio size mismatch.');
    total+=n;
  }
  if(total>MAX_BACKUP)throw Error('Backup exceeds the supported size.');
  return sizes;
}
export async function fingerprint({settings,tracks}){
  return sha256(canonical({settings,tracks}));
}
export async function assertManifest(manifest){
  const sizes=validateManifest(manifest);
  if(await fingerprint(manifest)!==manifest.fingerprint)throw Error('Backup metadata checksum does not match.');
  return sizes;
}
export function counts(m) {
  let grooves=0,groups=0,loops=0;
  try {const l=JSON.parse(m.settings['groovescribe.personalGrooves.v1']||'[]');grooves=(Array.isArray(l)?l:l.items||[]).length;groups=(l.groups||[]).length;}catch{}
  for(const t of m.tracks)loops+=(t.meta.presets||[]).length;
  return {grooves,groups,tracks:m.tracks.length,loops,bytes:m.tracks.reduce((n,t)=>n+t.audio.size,0)};
}
const yieldUI=()=>new Promise(resolve=>setTimeout(resolve,0));
export async function makeSnapshot(settings,tracks,{cache=new Map(),progress=()=>{},shouldContinue=()=>true}={}){
  const entries=[],chunks=new Map();
  let done=0;
  const total=tracks.reduce((n,t)=>n+(t.file?.size||0),0);
  for(const track of [...tracks].sort((a,b)=>a.id.localeCompare(b.id))){
    const {file,...meta}=track;
    if(!(file instanceof Blob))throw Error('Audio data is missing for '+track.name+'. Backup not changed.');
    const name=file.name||track.name, type=file.type||'',lastModified=file.lastModified||0;
    // Imported tracks have immutable original audio and a stable unique ID.
    // The per-session cache avoids rehashing a large library for every setting.
    const cacheKey=JSON.stringify([track.id,name,file.size,lastModified,type]);
    const old=cache.get(cacheKey);
    const parts=[];
    for(let i=0;i<file.size;i+=CHUNK_SIZE){
      if(!shouldContinue())throw Error('Backup postponed until practice stops.');
      const blob=file.slice(i,Math.min(file.size,i+CHUNK_SIZE)),size=blob.size;
      const hash=old?.[parts.length]?.size===size?old[parts.length].hash:await sha256(blob);
      parts.push({hash,size});if(!chunks.has(hash))chunks.set(hash,blob);
      done+=size;progress(done,total);await yieldUI();
    }
    cache.set(cacheKey,parts);
    entries.push({meta:JSON.parse(JSON.stringify(meta)),audio:{name,type,lastModified,size:file.size,parts}});
  }
  const manifest={format:FORMAT,createdAt:new Date().toISOString(),settings,tracks:entries};
  manifest.fingerprint=await fingerprint(manifest);
  validateManifest(manifest);
  return {manifest,chunks};
}
export async function materialize(manifest,getChunk,progress=()=>{}){
  const sizes=await assertManifest(manifest), verified=new Map();
  let done=0;const total=[...sizes.values()].reduce((a,b)=>a+b,0);
  for(const [hash,size] of sizes){
    const blob=await getChunk(hash);
    if(!(blob instanceof Blob)||blob.size!==size||await sha256(blob)!==hash)throw Error('Backup audio checksum failed. No data was changed.');
    verified.set(hash,blob);done+=size;progress(done,total);await yieldUI();
  }
  return manifest.tracks.map(t=>({...t.meta,file:new File(t.audio.parts.map(p=>verified.get(p.hash)),t.audio.name,{type:t.audio.type,lastModified:t.audio.lastModified})}));
}
// Verify all incoming data before modifying any browser data. Preserve an
// independent rollback snapshot in memory until both stores are committed.
export async function applySnapshot(manifest,tracks,{storage=localStorage,load=readTracks,replace=replaceTracks}={}){
  await assertManifest(manifest);
  const oldSettings=localValues(storage),oldTracks=await load();
  try{
    await replace(tracks);writeValues(manifest.settings,storage);
  }catch(error){
    let rollbackError;
    try{await replace(oldTracks);writeValues(oldSettings,storage);}catch(e){rollbackError=e;}
    if(rollbackError)throw Error('Restore failed and rollback could not finish. Do not clear the browser; use your recovery ZIP.');
    throw Error('Restore failed. Previous data was restored. '+error.message);
  }
}
