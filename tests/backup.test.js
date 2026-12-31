import {describe,it,expect} from 'vitest';
import {makeSnapshot,materialize,applySnapshot,counts,assertManifest,localValues,sha256,MAX_BACKUP} from '../js/backup_data.js';
import {snapshotZip,readSnapshotZip,openZip} from '../js/backup_zip.js';
import {handleData,verifyAccess} from '../backup-service/worker.mjs';
function storage(initial={}){const m=new Map(Object.entries(initial));return{get length(){return m.size;},key:i=>[...m.keys()][i],getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v),removeItem:k=>m.delete(k)};}
const sourceTrack=()=>({id:'local-a',name:'Practice Track',bpm:145,start:0.03,cuts:[{start:2,end:3}],presets:[{id:'p1',name:'Chorus',range:{start:0,end:32}}],file:new File([new Uint8Array([0,5,255,1,7])],'play.mp3',{type:'audio/mpeg',lastModified:12345})});
const sourceSettings={'groovescribe.personalGrooves.v1':JSON.stringify({items:[{id:'g1',name:'Practice',query:'?Tempo=145'}],groups:[{id:'gr1',name:'A',members:['g1']}]}),'groovescribe.stickHighestBpm.v1':'[100,120]','groovescribe.backingGrooveLinks.v1':'{"g1":{"trackId":"local-a","loopId":"p1"}}'};
class Bucket {
  objects=new Map();
  async put(key,value,options={}){
    if(options.onlyIf&&this.objects.has(key))return null;
    const blob=value instanceof Blob?value:typeof value==='string'?new Blob([value]):value instanceof ReadableStream?await new Response(value).blob():new Blob([value]);
    if(options.sha256){
      const expected=typeof options.sha256==='string'?options.sha256:Array.from(new Uint8Array(options.sha256),n=>n.toString(16).padStart(2,'0')).join('');
      if(await sha256(blob)!==expected)throw Error('checksum');
    }
    const o={key,size:blob.size,uploaded:new Date(),customMetadata:options.customMetadata||{},blob};this.objects.set(key,o);return o;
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
