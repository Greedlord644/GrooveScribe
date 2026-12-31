import {localValues,readTracks,makeSnapshot,materialize,applySnapshot,counts,assertManifest,sha256} from './backup_data.js?v=1';
import {snapshotZip,readSnapshotZip} from './backup_zip.js?v=1';
import {BACKUP_API,BACKUP_LOGIN} from './backup_config.js?v=2';
import {createDevice,readDevice,saveDevice,removeDevice,deviceAuthorization} from './backup_device.js?v=1';
const STATE='gsbackup.state.v1', TOKEN='gsbackup.session.v1', DEVICE_SIGNAL='gsbackup.device.signal.v1';
let trustedDevice=null,authReady=false;
const saved=()=>{try{return JSON.parse(localStorage.getItem(STATE)||'{}')||{};}catch{return {};}};
const save=patch=>localStorage.setItem(STATE,JSON.stringify({...saved(),...patch}));
const session=()=>{try{return JSON.parse(localStorage.getItem(TOKEN)||'null');}catch{return null;}};
const legacyToken=()=>{const s=session();return s?.expires>Date.now()+30000?s.token:null;};
const isAuthorized=()=>authReady&&!!trustedDevice;
const signalDevice=()=>localStorage.setItem(DEVICE_SIGNAL,crypto.randomUUID());
const sizeLabel=n=>n>=1e9?(n/1e9).toFixed(2)+' GB':n>=1e6?(n/1e6).toFixed(1)+' MB':Math.round(n/1000)+' KB';
const dateLabel=s=>s?new Date(s).toLocaleString():'—';
const pct=(n,total)=>total?Math.round(n*100/total):100;
const pauseMessage='Backup postponed until practice stops.';
const AUTO_INTERVAL=15*60*1000;
function loadSession(token){
  const payload=JSON.parse(atob(token.split('.')[1].replace(/-/g,'+').replace(/_/g,'/')));
  if(!Number.isFinite(payload.exp)||payload.exp*1000<=Date.now()||typeof payload.email!=='string')throw Error('Sign-in expired. Try again.');
  return {token,expires:payload.exp*1000,email:payload.email};
}
async function api(path,method='GET',body,{token=null,device=trustedDevice}={}){
  const headers={};
  if(body!==undefined&&!(body instanceof Blob)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
  if(token)headers.Authorization='Bearer '+token;
  else{
    if(!device)throw Error('Authorize this browser to access cloud backups.');
    headers.Authorization=await deviceAuthorization(device,method,path,body);
  }
  const r=await fetch(BACKUP_API+path,{method,headers,body,credentials:'omit',cache:'no-store',redirect:'error'});
  if(!r.ok){
    if(r.status===401&&!token&&trustedDevice?.id===device?.id)trustedDevice=null;
    let error;try{error=(await r.json()).error;}catch{}
    throw Object.assign(Error(error||('Cloud backup request failed ('+r.status+').')), {status:r.status});
  }
  return r.headers.get('Content-Type')?.includes('application/json')?r.json():r.blob();
}

function download(blob,name){
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download=name;document.body.append(a);a.click();a.remove();
  // Give the browser time to consume a potentially large object URL.
  setTimeout(()=>URL.revokeObjectURL(url),120000);
}
const filename=(tag='')=>'GrooveScribe-backup-'+new Date().toISOString().replace(/[:.]/g,'-')+tag+'.zip';
const hasPersonal=m=>{const c=counts(m);return c.grooves+c.groups+c.tracks+c.loops>0;};
export function installBackup({isPlaying=()=>false}={}){
  if(document.getElementById('gs-backup'))return;
  const dialog=document.createElement('dialog');dialog.id='gs-backup';dialog.className='gs-backup';
  dialog.innerHTML=`
    <div class="gsb-heading"><h2>Backup &amp; Restore</h2><button type="button" class="gsb-close" aria-label="Close">×</button></div>
    <section class="gsb-section" id="gsb-cloud">
      <div class="gsb-title"><h3>Cloud Backup</h3><span id="gsb-badge">Not connected</span></div>
      <p id="gsb-account">Sign in to keep an independent backup of your practice library.</p>
      <div class="gsb-actions"><button type="button" id="gsb-signin">Sign in</button><button type="button" id="gsb-signout" hidden>Revoke browser access</button><button type="button" id="gsb-now">Back Up Now</button></div>
      <label class="gsb-toggle"><input type="checkbox" id="gsb-auto"> Automatic backup</label>
      <div class="gsb-usage"><div><strong id="gsb-space">—</strong><span> / 10 GB free tier</span></div><div class="gsb-meter"><i id="gsb-bar"></i></div><small id="gsb-cap">New uploads stop at 9.5 GB.</small></div>
      <dl class="gsb-stats"><dt>Last successful backup</dt><dd id="gsb-last">—</dd><dt>Saved versions</dt><dd id="gsb-count">—</dd></dl>
      <p id="gsb-cloud-note" class="gsb-note"></p>
      <label for="gsb-history">Backup history</label><select id="gsb-history"><option value="">No cloud backup loaded</option></select>
      <div class="gsb-actions"><button type="button" id="gsb-restore">Restore Selected</button><button type="button" id="gsb-cloud-download">Download Selected ZIP</button><button type="button" id="gsb-refresh">Refresh</button></div>
    </section>
    <section class="gsb-section"><h3>Local Backup</h3><p>Includes all saved grooves, groups, backing audio, loops and practice settings. Keep the ZIP somewhere outside your browser.</p>
      <div class="gsb-actions"><button type="button" id="gsb-export">Download Full Backup</button><button type="button" id="gsb-import">Restore from ZIP</button><input id="gsb-file" type="file" accept=".zip,application/zip" hidden></div></section>
    <p id="gsb-status" role="status" aria-live="polite"></p>`;
  document.body.append(dialog);
  const el=id=>dialog.querySelector('#gsb-'+id);
  const launcher=document.getElementById('backupMenuItem')||document.getElementById('sc-backup');
  const controls=[...dialog.querySelectorAll('button:not(.gsb-close),input,select')];
  let busy=false,remote=null,cache=new Map(),connectionError='',loginWindow=null,loginState='',lastProbe=0;

  const available=!!(BACKUP_API&&BACKUP_LOGIN);
  function status(message,error=false){
    el('status').textContent=message;el('status').classList.toggle('gsb-error',error);
    if(launcher)launcher.dataset.backupError=String(error);
  }
  function render(){
    const config=saved(),connected=available&&isAuthorized();
    el('signin').hidden=connected;el('signout').hidden=!connected;
    el('badge').textContent=!available?'Not set up':connectionError?'Attention needed':!authReady?'Checking…':connected?(busy?'Working…':'Authorized'):'Not connected';
    el('badge').classList.toggle('gsb-good',connected&&!connectionError);
    el('account').textContent=available?(connected?'Trusted browser · '+trustedDevice.email+' (no expiry)':'Sign in once to authorize this browser for private backups.'):'Cloud connection is not configured yet. Local ZIP backup is available.';
    el('last').textContent=dateLabel(config.last?.createdAt);
    const used=remote?.used;el('space').textContent=Number.isFinite(used)?sizeLabel(used):'—';
    el('bar').style.width=Number.isFinite(used)?Math.min(100,used/1e10*100)+'%':'0%';
    el('bar').classList.toggle('gsb-warning',used>=8e9);
    el('cap').textContent=used>=9.5e9?'Capacity limit reached. Existing backups are kept.':used>=9e9?'More than 90% used. New uploads stop at 9.5 GB.':used>=8e9?'More than 80% used. New uploads stop at 9.5 GB.':'New uploads stop at 9.5 GB.';
    el('count').textContent=remote?String(remote.versionCount??remote.versions.length):'—';
    const conflict=remote?.latest&&config.base!==remote.latest.id;
    el('cloud-note').textContent=connectionError||(!connected&&config.auto?'Automatic backup needs sign-in.':conflict?'Cloud has a backup from another browser or a newer version. Restore it, or explicitly back up this browser as a new version.':connected&&config.auto?'Changes are checked after practice stops. New automatic backups run at most once every 15 minutes.':'');
    el('cloud-note').classList.toggle('gsb-error',!!connectionError||!!conflict);
    el('auto').checked=config.auto===true;
    const selected=el('history').value;
    if(remote){const options=remote.versions.map(v=>{const option=document.createElement('option');option.value=v.id;option.textContent=dateLabel(v.createdAt)+' · '+v.grooves+' grooves · '+v.tracks+' tracks · '+sizeLabel(v.bytes);return option;});el('history').replaceChildren(...(options.length?options:[new Option('No cloud backups yet','')]));if(options.some(o=>o.value===selected))el('history').value=selected;}
    else el('history').replaceChildren(new Option('No cloud backup loaded',''));
    for(const c of controls)c.disabled=busy;
    el('signin').disabled=busy||!available||!authReady;el('now').disabled=busy||!connected;el('auto').disabled=busy||!connected;
    el('refresh').disabled=busy||!connected;el('restore').disabled=busy||!connected||!el('history').value;el('cloud-download').disabled=el('restore').disabled;
    if(launcher){
      const warning=!!connectionError||(config.auto&&!connected);
      launcher.textContent=warning?'Backup & Restore ⚠':'Backup & Restore';
      launcher.title=warning?'Backup needs attention':config.last?.createdAt?'Last successful backup: '+dateLabel(config.last.createdAt):'Backup & Restore';
    }
  }
  function progress(label){return (done,total)=>status(label+' '+pct(done,total)+'%');}
  const shouldContinue=()=>!isPlaying()&&document.visibilityState!=='hidden';
  async function snapshot({automatic=false,cacheHashes=true}={}){
    const settings=localValues(),tracks=await readTracks();
    return makeSnapshot(settings,tracks,{cache:cacheHashes?cache:new Map(),progress:automatic?()=>{}:progress('Reading data…'),shouldContinue:automatic?shouldContinue:()=>!isPlaying()});
  }
  async function refresh(){
    if(!isAuthorized()||!available){remote=null;render();return;}
    remote=await api('/status');connectionError='';render();return remote;
  }
  function guardIdle(){if(isPlaying())throw Error('Pause practice before using backup or restore.');}
  async function task(fn,{quiet=false}={}){
    if(busy)return;
    busy=true;render();
    try{guardIdle();await fn();}
    catch(e){if(e.message===pauseMessage){if(!quiet)status(e.message);return;}
      status(e.message,true);
      if(quiet||e.status===401||e.status===507)connectionError=e.message;
    }finally{busy=false;render();}
  }
  async function lockTask(fn){
    if(navigator.locks?.request)return navigator.locks.request('groovescribe-backup-v1',{ifAvailable:true},async lock=>{
      if(!lock){status('A backup is running in another GrooveScribe tab.');return;}
      await fn();
    });
    return fn();
  }
  async function backUp(manual){
    if(!manual&&(!shouldContinue()||document.querySelector('dialog[open]:not(#gs-backup)')))return;
    if(!isAuthorized()||!available)return;
    await task(()=>lockTask(async()=>{
      const config=saved();
      // A local fingerprint check costs no Worker calls or R2 operations.
      const snap=await snapshot({automatic:!manual});
      if(!manual&&config.base&&config.last?.fingerprint===snap.manifest.fingerprint){
        status('Backup is up to date.');return;
      }
      if(!manual){
        if(Date.now()-(config.lastAutoAttempt||0)<AUTO_INTERVAL)return;
        save({lastAutoAttempt:Date.now()});
      }
      await refresh();
      const latest=remote.latest;
      if(latest&&latest.id!==config.base&&!manual){
        connectionError='Cloud backup is newer or this browser has not been linked. Open Backup & Restore to continue.';
        return;
      }
      if(latest?.fingerprint===snap.manifest.fingerprint){
        save({base:latest.id,last:latest,auto:manual?true:config.auto});connectionError='';status('Backup is up to date.');return;
      }
      if(latest&&!hasPersonal(snap.manifest)&&(latest.grooves+latest.groups+latest.tracks+latest.loops)>0){
        if(!manual){connectionError='Empty browser detected. Existing cloud backup has been preserved.';return;}
        if(!confirm('This browser contains no saved grooves, groups or tracks. Keep the existing cloud version and create an additional empty version?'))return;
      }
      if(latest&&latest.id!==config.base&&manual&&!confirm('This browser differs from the latest cloud backup. Create a NEW version from this browser? All previous versions will be retained.'))return;
      const parts=[...snap.chunks].map(([hash,blob])=>({hash,size:blob.size}));
      const missing=await api('/missing','POST',{parts});
      if((missing.latest?.id||null)!==(latest?.id||null))throw Error('A newer cloud version appeared. Reopen Backup & Restore before saving.');
      let sent=0,sendTotal=missing.missing.reduce((n,h)=>n+snap.chunks.get(h).size,0);
      for(const hash of missing.missing){
        if(!manual&&!shouldContinue())throw Error(pauseMessage);
        guardIdle();
        const blob=snap.chunks.get(hash);
        await api('/audio/'+hash,'PUT',blob);sent+=blob.size;
        status('Uploading new audio… '+pct(sent,sendTotal)+'%');
      }
      if(!manual&&!shouldContinue())throw Error(pauseMessage);
      guardIdle();
      const result=await api('/snapshots','POST',{manifest:snap.manifest,parent:latest?.id||null});
      // Read back the committed manifest before reporting successful backup.
      const committed=await api('/snapshots/'+result.version.id);
      await assertManifest(committed);
      if(committed.fingerprint!==snap.manifest.fingerprint)throw Error('Cloud verification failed. Prior versions are intact.');
      save({base:result.version.id,last:result.version,auto:manual?true:config.auto});
      connectionError='';await refresh();
      status('Backup complete and verified.');
    }),{quiet:!manual});
  }
  function signIn(){
    if(!available)return;
    if(loginWindow&&!loginWindow.closed){loginWindow.focus();return;}
    loginState=crypto.randomUUID();
    loginWindow=window.open(BACKUP_LOGIN+'/?state='+encodeURIComponent(loginState),'gs-backup-login','width=620,height=760');
    if(!loginWindow){status('Allow the sign-in popup and try again.',true);return;}
    status('Complete sign-in in the new window.');
  }
  async function finishEnrollment(token,{migration=false}={}){
    const identity=loadSession(token);
    // Persist the non-exportable key before registration so an interrupted
    // response can be recovered without creating another key or losing data.
    let candidate=await readDevice('pending');
    if(!candidate)candidate=await createDevice();
    candidate={...candidate,email:identity.email};
    await saveDevice(candidate,'pending');
    let registered;
    const body={id:candidate.id,publicKey:candidate.publicKey,replace:false};
    try{registered=await api('/device/enroll','POST',body,{token});}
    catch(e){
      if(e.status!==409||!e.message.startsWith('Another browser'))throw e;
      if(migration)throw Error('A different browser is trusted. Sign in to choose whether to replace it.');
      if(!confirm('Another browser is already authorized. Authorize this browser instead? The previous browser will lose cloud access. All existing backups will be kept.')){
        status('Authorization cancelled. Existing backups and authorization are unchanged.');return false;
      }
      registered=await api('/device/enroll','POST',{...body,replace:true},{token});
    }
    const record={...candidate,email:registered.email,createdAt:registered.createdAt};
    await saveDevice(record);trustedDevice=record;authReady=true;
    await removeDevice('pending');localStorage.removeItem(TOKEN);signalDevice();
    // Best-effort protection against browser storage eviction. User-cleared
    // site data still removes the key, in which case e-mail sign-in recovers access.
    try{await navigator.storage?.persist?.();}catch{}
    await refresh();status('Browser authorized without an expiry date. '+(remote.latest?'Choose Restore Selected or Back Up Now.':'Choose Back Up Now to create your first backup.'));
    return true;
  }
  window.addEventListener('message',async event=>{
    if(!available||event.origin!==new URL(BACKUP_LOGIN).origin||event.source!==loginWindow||
      event.data?.type!=='gs-backup-login'||event.data.state!==loginState||typeof event.data.token!=='string')return;
    loginState='';loginWindow=null;
    if(busy){status('Finish the current operation, then sign in again.',true);return;}
    await task(()=>lockTask(()=>finishEnrollment(event.data.token)));
    if(isAuthorized()&&saved().auto)void backUp(false);
  });
  async function gatherCloud(id){
    const manifest=await api('/snapshots/'+id);
    await assertManifest(manifest);
    return {manifest,getChunk:h=>api('/audio/'+h)};
  }
  async function fullZip(snap,tag=''){
    const blob=await snapshotZip(snap,progress('Building ZIP…'));
    download(blob,filename(tag));return blob;
  }
  async function prepareRestore(source,{id=null}={}){
    const manifest=source.manifest;
    await assertManifest(manifest);
    const c=counts(manifest);
    if(!confirm('Restore backup from '+dateLabel(manifest.createdAt)+'?\n\n'+c.grooves+' grooves, '+c.groups+' groups, '+c.tracks+' backing tracks, '+c.loops+' saved loops.\n\nThis will replace GrooveScribe data in this browser. Close other GrooveScribe tabs first.'))return;
    const tracks=await materialize(manifest,source.getChunk,progress('Verifying backup audio…'));
    const current=await snapshot({cacheHashes:false});
    if(current.manifest.fingerprint===manifest.fingerprint){status('This browser already matches the backup.');if(id)save({base:id,last:remote?.versions.find(v=>v.id===id)||{id,createdAt:manifest.createdAt},auto:id===remote?.latest?.id});return;}
    if(Object.keys(current.manifest.settings).length||current.manifest.tracks.length){
      // A portable independent recovery file is made before replacing anything.
      await fullZip(current,'-before-restore');
      if(!confirm('A recovery ZIP of this browser has been downloaded. Confirm that you saved it, and that all other GrooveScribe tabs are closed. Proceed with restore?'))return;
    }
    guardIdle();
    await applySnapshot(manifest,tracks);
    cache.clear();
    if(id)save({base:id,last:remote?.versions.find(v=>v.id===id)||{id,createdAt:manifest.createdAt},auto:id===remote?.latest?.id});
    else save({base:null,auto:false});
    status('Restore verified. Reloading GrooveScribe…');
    location.reload();
  }
  el('signin').onclick=signIn;
  el('signout').onclick=()=>{
    if(!confirm('Revoke the permanent authorization of this browser? Email sign-in will be required again. Cloud backups will not be deleted.'))return;
    void task(()=>lockTask(async()=>{
      try{await api('/device/revoke','POST');}catch(e){if(e.status!==401)throw e;}
      await removeDevice();await removeDevice('pending');trustedDevice=null;localStorage.removeItem(TOKEN);signalDevice();
      save({auto:false});remote=null;connectionError='';status('Browser access revoked. Cloud backups are retained.');
    }));
  };
  el('auto').onchange=()=>{
    if(el('auto').checked&&(!remote||remote.latest&&saved().base!==remote.latest.id)){
      el('auto').checked=false;status('Back up or restore this browser before enabling automatic backups.',true);return;
    }
    save({auto:el('auto').checked});render();
    if(el('auto').checked)void backUp(false);
  };
  el('now').onclick=()=>void backUp(true);
  el('refresh').onclick=()=>task(async()=>{await refresh();status('Cloud backup status refreshed.');});
  el('history').onchange=render;
  el('export').onclick=()=>task(async()=>{await fullZip(await snapshot({cacheHashes:false}));status('Complete backup ZIP downloaded.');});
  el('import').onclick=()=>el('file').click();
  el('file').onchange=()=>{const file=el('file').files[0];el('file').value='';if(file)void task(()=>lockTask(async()=>prepareRestore(await readSnapshotZip(file))));};
  el('restore').onclick=()=>{const id=el('history').value;if(id)void task(()=>lockTask(async()=>prepareRestore(await gatherCloud(id),{id})));};
  el('cloud-download').onclick=()=>{const id=el('history').value;if(id)void task(async()=>{
    const source=await gatherCloud(id),sizes=await assertManifest(source.manifest),chunks=new Map();let done=0,total=[...sizes.values()].reduce((a,b)=>a+b,0);
    for(const [hash,size] of sizes){guardIdle();const blob=await source.getChunk(hash);if(blob.size!==size||await sha256(blob)!==hash)throw Error('Cloud audio checksum failed.');chunks.set(hash,blob);done+=size;status('Downloading audio… '+pct(done,total)+'%');}
    await fullZip({manifest:source.manifest,chunks},'-cloud');status('Verified cloud backup ZIP downloaded.');
  });};
  dialog.querySelector('.gsb-close').onclick=()=>{if(!busy)dialog.close();};
  dialog.addEventListener('keydown',e=>e.stopPropagation());
  dialog.addEventListener('cancel',e=>{if(busy)e.preventDefault();});
  launcher?.addEventListener('click',()=>{if(!dialog.open){dialog.showModal();render();if(isAuthorized()&&available)void task(async()=>{await refresh();},{quiet:true});}});
  launcher?.addEventListener('keydown',e=>{if((e.key===' '||e.key==='Enter')&&launcher.tagName!=='BUTTON'){e.preventDefault();e.stopPropagation();launcher.click();}});
  function autoCheck(){
    if(!available||!saved().auto||busy||isPlaying()||document.visibilityState==='hidden')return;
    if(!authReady)return;
    if(!isAuthorized()){connectionError='Automatic backup needs browser authorization.';render();return;}
    // Do not repeatedly upload an unchanged snapshot. This timer also covers
    // IndexedDB track/loop changes in the current tab.
    if(Date.now()-lastProbe<60000)return;lastProbe=Date.now();
    if(Date.now()-(saved().lastAutoAttempt||0)<AUTO_INTERVAL)return;
    void backUp(false);
  }
  setInterval(autoCheck,60000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')autoCheck();});
  window.addEventListener('online',autoCheck);
  window.addEventListener('storage',async e=>{
    if(e.key===DEVICE_SIGNAL){try{trustedDevice=await readDevice();connectionError='';remote=null;}catch(err){connectionError=err.message;}render();}
    else if(e.key===STATE||e.key===TOKEN)render();
  });
  async function initializeAuthorization(){
    if(!available){authReady=true;render();return;}
    try{
      trustedDevice=await readDevice();
      if(!trustedDevice){
        const pending=await readDevice('pending');
        if(pending){
          try{await api('/status','GET',undefined,{device:pending});await saveDevice(pending);trustedDevice=pending;await removeDevice('pending');signalDevice();}
          catch(e){if(e.status!==401)throw e;}
        }
      }
      authReady=true;
      if(!trustedDevice&&legacyToken())await task(()=>lockTask(()=>finishEnrollment(legacyToken(),{migration:true})));
      if(trustedDevice&&dialog.open)await task(()=>refresh());
      if(trustedDevice||!legacyToken())localStorage.removeItem(TOKEN);
    }catch(e){connectionError=e.message;status(e.message,true);}
    finally{authReady=true;render();setTimeout(autoCheck,3000);}
  }
  render();void initializeAuthorization();
}
