// Device authorization is permanent until explicitly replaced or revoked.
// A single R2 record contains the public key only; private keys stay in Chrome.
const DEVICE_KEY='_auth/trusted-browser.json';
const DEVICE_ORIGIN='https://greedlord644.github.io';
const deviceHex=/^[a-f0-9]{64}$/;
const deviceNonce=/^[a-f0-9-]{36}$/;
const deviceEncode=new TextEncoder();
const deviceError=(message,status=401)=>Object.assign(Error(message),{status});
const deviceDecode=s=>Uint8Array.from(atob(s.replace(/-/g,'+').replace(/_/g,'/').padEnd(Math.ceil(s.length/4)*4,'=')),c=>c.charCodeAt(0));
const deviceDigest=async s=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',deviceEncode.encode(s))),x=>x.toString(16).padStart(2,'0')).join('');
const signMessage=(id,method,path,time,nonce,digest)=>deviceEncode.encode(['GrooveScribe device v1',id,method,path,String(time),nonce,digest].join('\n'));
async function readRegistration(bucket){
  const object=await bucket.get(DEVICE_KEY);if(!object)return {object:null,record:null};
  let record;try{record=JSON.parse(await new Response(object.body).text());}catch{throw deviceError('Browser authorization record needs administrator attention.',503);}
  if(!record||!deviceHex.test(record.id)||typeof record.revoked!=='boolean'||(!record.revoked&&!record.publicKey))throw deviceError('Browser authorization record needs administrator attention.',503);
  return {object,record};
}
// Includes revoked registrations: legacy bearer access must stay disabled.
export async function hasTrustedBrowser(bucket){const {record}=await readRegistration(bucket);return !!record;}
async function writeRegistration(bucket,old,record){
  const body=JSON.stringify(record),onlyIf=new Headers(old?{'If-Match':old.httpEtag}:{'If-None-Match':'*'});
  if(!await bucket.put(DEVICE_KEY,body,{onlyIf,storageClass:'Standard',httpMetadata:{contentType:'application/json'}}))throw deviceError('Browser authorization changed. Retry sign-in.',409);
}
export async function registerBrowser(bucket,body,ownerEmail){
  const {id,publicKey,replace}=body||{};
  if(typeof id!=='string'||!deviceHex.test(id)||!publicKey||publicKey.kty!=='EC'||publicKey.crv!=='P-256'||typeof publicKey.x!=='string'||typeof publicKey.y!=='string'||!(/^[A-Za-z0-9_-]{43}$/.test(publicKey.x))||!(/^[A-Za-z0-9_-]{43}$/.test(publicKey.y))||publicKey.d!==undefined)throw deviceError('Invalid browser public key.',400);
  const key={kty:'EC',crv:'P-256',x:publicKey.x,y:publicKey.y};
  if(await deviceDigest(JSON.stringify([key.kty,key.crv,key.x,key.y]))!==id)throw deviceError('Browser identifier does not match the key.',400);
  try{await crypto.subtle.importKey('jwk',key,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);}catch{throw deviceError('Invalid browser public key.',400);}
  const {object,record}=await readRegistration(bucket);
  // A retry after a broken connection is safe and does not create another write.
  if(record&&!record.revoked&&record.id===id)return {id,createdAt:record.createdAt,email:ownerEmail};
  if(record&&!record.revoked&&replace!==true)throw deviceError('Another browser is already authorized. Confirm replacement to continue.',409);
  const createdAt=new Date().toISOString();
  await writeRegistration(bucket,object,{id,publicKey:key,createdAt,revoked:false});
  return {id,createdAt,email:ownerEmail};
}
export async function verifyBrowser(request,bucket,{now=Date.now()}={}){
  const header=request.headers.get('Authorization')||'';
  const match=header.match(/^Device ([a-f0-9]{64})\.(\d{13})\.([a-f0-9-]{36})\.([A-Za-z0-9_-]{86})$/);
  if(!match||request.headers.get('Origin')!==DEVICE_ORIGIN)throw deviceError('Authorize this browser to access your backups.');
  const [,id,timeText,nonce,signature]=match,time=Number(timeText),url=new URL(request.url),path=url.pathname+url.search;
  // Time-bounded signed requests, not a long-lived reusable bearer secret.
  if(!deviceNonce.test(nonce)||Math.abs(now-time)>120000)throw deviceError('Browser clock is out of sync. Check your computer clock and try again.',400);
  const {record}=await readRegistration(bucket);
  if(!record||record.revoked||record.id!==id)throw deviceError('This browser is no longer authorized. Sign in again.');
  let digest='-';
  if(request.method==='PUT'&&/^\/audio\/[a-f0-9]{64}$/.test(path)){digest=path.slice(7);}
  else if(request.body){
    const len=Number(request.headers.get('Content-Length')||0);if(len>12*1024*1024)throw deviceError('Backup metadata is too large.',413);
    const body=await request.clone().text();if(body.length>12*1024*1024)throw deviceError('Backup metadata is too large.',413);
    digest=await deviceDigest(body);
  }
  try{
    const key=await crypto.subtle.importKey('jwk',record.publicKey,{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
    if(!await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,deviceDecode(signature),signMessage(id,request.method,path,time,nonce,digest)))throw Error('Signature');
  }catch{throw deviceError('Browser signature could not be verified. Sign in again.');}
  return record;
}
export async function revokeBrowser(bucket,id){
  const {object,record}=await readRegistration(bucket);
  if(!record||record.id!==id||record.revoked)throw deviceError('Browser authorization has already changed.',401);
  // CAS prevents an old browser from revoking a concurrently enrolled new one.
  await writeRegistration(bucket,object,{id,createdAt:record.createdAt,revoked:true,revokedAt:new Date().toISOString()});
  return {revoked:true};
}
