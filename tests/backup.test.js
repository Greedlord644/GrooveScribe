import {describe,it,expect} from 'vitest';
import {makeSnapshot,materialize,applySnapshot,counts,assertManifest,localValues,sha256,MAX_BACKUP} from '../js/backup_data.js';
import {snapshotZip,readSnapshotZip,openZip} from '../js/backup_zip.js';
import worker,{handleData,verifyAccess} from '../backup-service/worker.mjs';
import {createDevice,deviceAuthorization} from '../js/backup_device.js';
import {registerBrowser,verifyBrowser,revokeBrowser,hasTrustedBrowser} from '../backup-service/device_auth.js';
function storage(initial={}){const m=new Map(Object.entries(initial));return{get length(){return m.size;},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};}
const sourceTrack=()=>({id:'local-a',name:'Practice Track',bpm:145,start:0.03,cuts:[{start:2,end:3}],presets:[{id:'p1',name:'Chorus',range:{start:0,end:32}}],file:new File([new Uint8Array([0,5,255,1,7])],'play.mp3',{type:'audio/mpeg',lastModified:12345})});
const sourceSettings={'groovescribe.personalGrooves.v1':JSON.stringify({items:[{id:'g1',name:'Practice',query:'?Tempo=145'}],groups:[{id:'gr1',name:'A',members:['g1']}]}),'groovescribe.stickHighestBpm.v1':'[100,120]','groovescribe.backingGrooveLinks.v1':'{"g1":{"trackId":"local-a","loopId":"p1"}}'};
class Bucket {
  objects=new Map();
  async put(key,value,options={}){
    const old=this.objects.get(key);
    if(options.onlyIf?.get('If-None-Match')==='*'&&old)return null;
    if(options.onlyIf?.has('If-Match')&&options.onlyIf.get('If-Match')!==old?.httpEtag)return null;
    const blob=value instanceof Blob?value:typeof value==='string'?new Blob([value]):value instanceof ReadableStream?await new Response(value).blob():new Blob([value]);
    if(options.sha256){
      const expected=typeof options.sha256==='string'?options.sha256:Array.from(new Uint8Array(options.sha256),n=>n.toString(16).padStart(2,'0')).join('');
      if(await sha256(blob)!==expected)throw Error('checksum');
    }
    const o={key,size:blob.size,uploaded:new Date(),httpEtag:'"'+await sha256(blob)+'"',customMetadata:options.customMetadata||{},blob};this.objects.set(key,o);return o;
  }
  async head(key){return this.objects.get(key)||null;}
  async get(key){const o=await this.head(key);return o?{...o,body:o.blob.stream()}:null;}
  async delete(key){this.objects.delete(key);}
  async list(){return{objects:[...this.objects.values()],truncated:false};}
}
const req=(path,method='GET',body)=>new Request('https://backup.test'+path,{method,body:body===undefined?undefined:body instanceof Blob?body:JSON.stringify(body),headers:body instanceof Blob?{'Content-Length':String(body.size)}:{'Content-Type':'application/json'}});
const data=(bucket,path,method='GET',body)=>handleData(req(path,method,body),bucket);
describe('complete portable backups',()=>{
  it('exports a genuine ZIP with all metadata and bit-identical audio including cuts, presets and links',async()=>{
    const track=sourceTrack(),snap=await makeSnapshot(sourceSettings,[track]);
    const zip=await snapshotZip(snap),source=await readSnapshotZip(zip),tracks=await materialize(source.manifest,source.getChunk);
    expect(source.manifest.settings).toEqual(sourceSettings);
    expect(tracks[0].presets).toEqual(track.presets);expect(tracks[0].cuts).toEqual(track.cuts);expect(tracks[0].file.name).toBe(track.file.name);
    expect(await sha256(tracks[0].file)).toBe(await sha256(track.file));
    expect(counts(source.manifest)).toEqual({grooves:1,groups:1,tracks:1,loops:1,bytes:5});
  });
  it('keeps secrets and unrelated sites out of the backup',()=>{
    const values=localValues(storage({...sourceSettings,'gsbackup.session.v1':'TOKEN','groovescribe.authToken':'TOKEN','test':'other data'}));
    expect({...values}).toEqual(sourceSettings);
  });
  it('detects changed metadata and corrupt audio before restoration',async()=>{
    const snap=await makeSnapshot(sourceSettings,[sourceTrack()]);
    let failed=false;try{await assertManifest({...snap.manifest,settings:{...snap.manifest.settings,'groovescribe.countIn.v1':'false'}});}catch{failed=true;}
    expect(failed).toBe(true);
    failed=false;try{await materialize(snap.manifest,()=>new Blob([new Uint8Array(5)]));}catch{failed=true;}
    expect(failed).toBe(true);
  });
  it('rolls back local settings and all tracks if a restore fails',async()=>{
    const snap=await makeSnapshot(sourceSettings,[sourceTrack()]);
    const old={'groovescribe.countIn.v1':'true'},local=storage(old);
    let tracks=[{...sourceTrack(),id:'old'}],attempts=0,failed=false;
    const realSet=local.setItem;local.setItem=(k,v)=>{if(k==='groovescribe.personalGrooves.v1'&&attempts++===0)throw Error('quota');realSet(k,v);};
    try{await applySnapshot(snap.manifest,[sourceTrack()],{storage:local,load:async()=>tracks,replace:async value=>{tracks=value;}});}catch{failed=true;}
    expect(failed).toBe(true);expect(tracks[0].id).toBe('old');expect({...localValues(local)}).toEqual(old);
  });
});
describe('append-only private backup service',()=>{
  it('does not publish a version with missing chunks; deduplicates and preserves older snapshots',async()=>{
    const bucket=new Bucket(),snap=await makeSnapshot(sourceSettings,[sourceTrack()]);
    let rejected=false;try{await data(bucket,'/snapshots','POST',{manifest:snap.manifest,parent:null});}catch(e){rejected=e.status===422;}
    expect(rejected).toBe(true);
    const [hash,blob]=[...snap.chunks][0];
    const uploaded=await(await data(bucket,'/audio/'+hash,'PUT',blob)).json();
    expect(uploaded.stored).toBe(true);
    expect((await(await data(bucket,'/audio/'+hash,'PUT',blob)).json()).stored).toBe(false);
    const first=await(await data(bucket,'/snapshots','POST',{manifest:snap.manifest,parent:null})).json();
    const unchanged=await(await data(bucket,'/snapshots','POST',{manifest:snap.manifest,parent:first.version.id})).json();
    expect(unchanged.unchanged).toBe(true);
    const next=await makeSnapshot({...sourceSettings,'groovescribe.countIn.v1':'true'},[sourceTrack()]);
    rejected=false;try{await data(bucket,'/snapshots','POST',{manifest:next.manifest,parent:null});}catch(e){rejected=e.status===409;}
    expect(rejected).toBe(true);
    const second=await(await data(bucket,'/snapshots','POST',{manifest:next.manifest,parent:first.version.id})).json();
    const state=await(await data(bucket,'/status')).json();
    expect(state.versionCount).toBe(2);expect(state.latest.id).toBe(second.version.id);
    expect((await(await data(bucket,'/snapshots/'+first.version.id)).json()).fingerprint).toBe(snap.manifest.fingerprint);
    expect([...bucket.objects.keys()].filter(k=>k.startsWith('audio/')).length).toBe(1);
  });
  it('rejects exceeding the application storage cap without deleting anything',async()=>{
    const bucket=new Bucket();bucket.objects.set('existing',{key:'existing',size:MAX_BACKUP-2,uploaded:new Date()});
    const blob=new Blob(['123']),hash=await sha256(blob);
    let rejected=false;try{await data(bucket,'/audio/'+hash,'PUT',blob);}catch(e){rejected=e.status===507;}
    expect(rejected).toBe(true);expect(bucket.objects.has('existing')).toBe(true);expect(bucket.objects.has('audio/'+hash)).toBe(false);
  });
  it('requires a valid signature, correct account issuer, audience and allowed email',async()=>{
    const keys=await crypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
    const jwk=await crypto.subtle.exportKey('jwk',keys.publicKey);jwk.kid='test';
    const env={ACCESS_ISSUER:'https://test.cloudflareaccess.com',ACCESS_AUD:'the-app',OWNER_EMAIL:'owner@example.com'};
    const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
    const token=async(claims={})=>{const h=enc({alg:'RS256',kid:'test'}),p=enc({iss:env.ACCESS_ISSUER,aud:[env.ACCESS_AUD],email:env.OWNER_EMAIL,exp:9999999999,type:'app',...claims});
      const sig=Buffer.from(await crypto.subtle.sign('RSASSA-PKCS1-v1_5',keys.privateKey,new TextEncoder().encode(h+'.'+p))).toString('base64url');return h+'.'+p+'.'+sig;};
    const options={fetcher:async()=>Response.json({keys:[jwk]})};
    expect((await verifyAccess(await token(),env,options)).email).toBe(env.OWNER_EMAIL);
    for(const claims of [{email:'other@example.com'},{aud:['wrong']},{iss:'https://other.cloudflareaccess.com'},{exp:10}]){
      let rejected=false;try{await verifyAccess(await token(claims),env,options);}catch(e){rejected=e.status===401;}expect(rejected).toBe(true);
    }
    let rejected=false;try{await verifyAccess('fake.jwt.token',env,options);}catch(e){rejected=e.status===401;}expect(rejected).toBe(true);
  });
});

const origin='https://greedlord644.github.io';
async function deviceReq(device,path,method='GET',body,opts={}){
  const content=body===undefined||body instanceof Blob?body:JSON.stringify(body);
  const auth=await deviceAuthorization(device,method,path,content,opts);
  return new Request('https://backup.test'+path,{method,body:content,headers:{Origin:origin,Authorization:auth,...(body instanceof Blob?{'Content-Length':String(body.size)}:{'Content-Type':'application/json'})}});
}
async function rejectsStatus(fn,status){let rejected=false;try{await fn();}catch(e){rejected=e.status===status;}expect(rejected).toBe(true);}
describe('permanent trusted browser authorization',()=>{
  it('creates a non-exportable key and signs requests years after enrollment',async()=>{
    const bucket=new Bucket(),device=await createDevice();
    expect(device.privateKey.extractable).toBe(false);
    await registerBrowser(bucket,device,'owner@example.com');
    const yearsLater=Date.now()+5*365*24*60*60*1000;
    const request=await deviceReq(device,'/status','GET',undefined,{now:yearsLater});
    expect((await verifyBrowser(request,bucket,{now:yearsLater})).id).toBe(device.id);
    const persisted=await(await bucket.get('_auth/trusted-browser.json')).blob.text();
    expect(persisted.includes('privateKey')).toBe(false);
    expect(persisted.includes('"d":')).toBe(false);
  });
  it('rejects a foreign key, changed method/path/body, origin and expired signature',async()=>{
    const bucket=new Bucket(),device=await createDevice(),other=await createDevice();
    await registerBrowser(bucket,device,'owner@example.com');
    await rejectsStatus(async()=>verifyBrowser(await deviceReq(other,'/status'),bucket),401);
    await rejectsStatus(async()=>verifyBrowser(await deviceReq(device,'/status','GET',undefined,{now:Date.now()-121000}),bucket),400);
    const req=await deviceReq(device,'/missing','POST',{parts:[]});
    await rejectsStatus(()=>verifyBrowser(new Request('https://backup.test/snapshots',{method:'POST',headers:req.headers,body:'{"parts":[]}'}),bucket),401);
    await rejectsStatus(()=>verifyBrowser(new Request(req.url,{method:'POST',headers:req.headers,body:'{"parts":[1]}'}),bucket),401);
    const headers=new Headers(req.headers);headers.set('Origin','https://other.example.com');
    await rejectsStatus(()=>verifyBrowser(new Request(req.url,{method:'POST',headers,body:'{"parts":[]}'}),bucket),401);
  });
  it('requires explicit replacement, invalidates the previous browser and can revoke without deleting backups',async()=>{
    const bucket=new Bucket(),a=await createDevice(),b=await createDevice();
    await registerBrowser(bucket,a,'owner@example.com');
    const before=await bucket.head('_auth/trusted-browser.json');
    await registerBrowser(bucket,a,'owner@example.com');
    expect((await bucket.head('_auth/trusted-browser.json')).httpEtag).toBe(before.httpEtag);
    await rejectsStatus(()=>registerBrowser(bucket,b,'owner@example.com'),409);
    await bucket.put('snapshots/sentinel','backup data');
    await registerBrowser(bucket,{...b,replace:true},'owner@example.com');
    await rejectsStatus(async()=>verifyBrowser(await deviceReq(a,'/status'),bucket),401);
    expect((await verifyBrowser(await deviceReq(b,'/status'),bucket)).id).toBe(b.id);
    await rejectsStatus(()=>revokeBrowser(bucket,a.id),401);
    await revokeBrowser(bucket,b.id);
    await rejectsStatus(async()=>verifyBrowser(await deviceReq(b,'/status'),bucket),401);
    expect(await hasTrustedBrowser(bucket)).toBe(true); // no legacy bearer fallback after revocation
    expect((await bucket.get('snapshots/sentinel')).size).toBe(11);
  });
  it('accepts signed API backup requests end to end and rejects unauthenticated access or enrollment',async()=>{
    const BACKUPS=new Bucket(),device=await createDevice(),env={BACKUPS,ACCESS_ISSUER:'https://test.cloudflareaccess.com',ACCESS_AUD:'the-app',OWNER_EMAIL:'owner@example.com'};
    const invalid=await worker.fetch(new Request('https://backup.test/device/enroll',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({id:device.id,publicKey:device.publicKey})}),env);expect(invalid.status).toBe(401);
    expect((await worker.fetch(new Request('https://backup.test/status',{headers:{Origin:origin}}),env)).status).toBe(401);
    await registerBrowser(BACKUPS,device,'owner@example.com');
    const snap=await makeSnapshot(sourceSettings,[sourceTrack()]);
    const [hash,blob]=[...snap.chunks][0];
    const response=await worker.fetch(await deviceReq(device,'/audio/'+hash,'PUT',blob),env);expect(response.status).toBe(200);
    const result=await worker.fetch(await deviceReq(device,'/snapshots','POST',{manifest:snap.manifest,parent:null}),env);expect(result.status).toBe(200);
    const state=await(await worker.fetch(await deviceReq(device,'/status'),env)).json();expect(state.latest.fingerprint).toBe(snap.manifest.fingerprint);
    expect((await worker.fetch(await deviceReq(device,'/device/revoke','POST'),env)).status).toBe(200);
    expect((await worker.fetch(await deviceReq(device,'/status'),env)).status).toBe(401);
    expect((await BACKUPS.list()).objects.filter(o=>o.key.startsWith('snapshots/')).length).toBe(1);
  });
});
