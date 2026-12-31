// A trusted browser has one non-exportable signing key. Neither the private
// key nor the login token is contained in an exported practice backup.
const DB='gsbackup.device.v1', STORE='keys';
const enc=new TextEncoder();
const b64url=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/g,'');
export const deviceId=id=>typeof id==='string'&&/^[a-f0-9]{64}$/.test(id);
export async function deviceHash(value){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',typeof value==='string'?enc.encode(value):value)),x=>x.toString(16).padStart(2,'0')).join('');}
export function deviceMessage(id,method,path,time,nonce,digest){return enc.encode(['GrooveScribe device v1',id,method,path,String(time),nonce,digest].join('\n'));}
export async function createDevice(){
  const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},false,['sign','verify']);
  const publicKey=await crypto.subtle.exportKey('jwk',pair.publicKey);
  const id=await deviceHash(JSON.stringify([publicKey.kty,publicKey.crv,publicKey.x,publicKey.y]));
  return {id,publicKey,privateKey:pair.privateKey};
}
export async function deviceAuthorization(record,method,path,body,{now=Date.now(),nonce=crypto.randomUUID()}={}){
  // The R2 upload endpoint verifies the SHA-256 digest embedded in its path.
  const digest=method==='PUT'&&/^\/audio\/[a-f0-9]{64}$/.test(path)?path.slice(7):body===undefined?'-':await deviceHash(body);
  const sig=await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},record.privateKey,deviceMessage(record.id,method,path,now,nonce,digest));
  return `Device ${record.id}.${now}.${nonce}.${b64url(sig)}`;
}
function dbAction(mode,fn){return new Promise((resolve,reject)=>{
  const open=indexedDB.open(DB,1);
  open.onupgradeneeded=()=>open.result.createObjectStore(STORE);
  open.onerror=()=>reject(open.error);open.onblocked=()=>reject(Error('Browser authorization storage is blocked.'));
  open.onsuccess=()=>{const db=open.result;let tx,req,result;
    try{tx=db.transaction(STORE,mode);req=fn(tx.objectStore(STORE));}catch(e){db.close();reject(e);return;}
    req.onsuccess=()=>{result=req.result;};tx.oncomplete=()=>{db.close();resolve(result);};
    tx.onerror=tx.onabort=()=>{db.close();reject(tx.error||Error('Browser authorization storage failed.'));};
  };
});}
export async function readDevice(slot='active'){
  const key=await dbAction('readonly',s=>s.get(slot));
  return key&&deviceId(key.id)&&key.privateKey?.type==='private'&&key.privateKey.extractable===false?key:null;
}
export function saveDevice(record,slot='active'){return dbAction('readwrite',s=>s.put(record,slot));}
export function removeDevice(slot='active'){return dbAction('readwrite',s=>s.delete(slot));}
