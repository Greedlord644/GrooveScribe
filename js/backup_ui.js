import {localValues,readTracks,makeSnapshot,materialize,applySnapshot,counts,assertManifest,sha256} from './backup_data.js?v=1';
import {snapshotZip,readSnapshotZip} from './backup_zip.js?v=1';
import {BACKUP_API,BACKUP_LOGIN} from './backup_config.js?v=2';
const STATE='gsbackup.state.v1', TOKEN='gsbackup.session.v1';
const saved=()=>{try{return JSON.parse(localStorage.getItem(STATE)||'{}')||{};}catch{return {};}};
const save=patch=>localStorage.setItem(STATE,JSON.stringify({...saved(),...patch}));
const session=()=>{try{return JSON.parse(localStorage.getItem(TOKEN)||'null');}catch{return null;}};
const getToken=()=>{const s=session();return s?.expires>Date.now()+30000?s.token:null;};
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
async function api(path,method='GET',body){
  const token=getToken();
  if(!token)throw Error('Sign in to enable cloud backup.');
  const headers={Authorization:'Bearer '+token};
  if(body!==undefined&&!(body instanceof Blob)){headers['Content-Type']='application/json';body=JSON.stringify(body);}
  const r=await fetch(BACKUP_API+path,{method,headers,body,credentials:'omit',cache:'no-store',redirect:'error'});
  if(!r.ok){
    if(r.status===401)localStorage.removeItem(TOKEN);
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
      <div class="gsb-actions"><button type="button" id="gsb-signin">Sign in</button><button type="button" id="gsb-signout" hidden>Sign out</button><button type="button" id="gsb-now">Back Up Now</button></div>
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
    const token=getToken(),config=saved(),connected=available&&!!token;
    el('signin').hidden=connected;el('signout').hidden=!connected;
    el('badge').textContent=!available?'Not set up':connectionError?'Attention needed':connected?(busy?'Working…':'Connected'):'Not connected';
    el('badge').classList.toggle('gsb-good',connected&&!connectionError);
    el('account').textContent=available?(connected?'Signed in as '+session().email:'Sign in to enable private cloud backups.'):'Cloud connection is not configured yet. Local ZIP backup is available.';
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
    el('signin').disabled=busy||!available;el('now').disabled=busy||!connected;el('auto').disabled=busy||!connected;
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
    if(!getToken()||!available){remote=null;render();return;}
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
    if(!getToken()||!available)return;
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
        save({base:latest.id,last:latest});connectionError='';status('Backup is up to date.');return;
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
  window.addEventListener('message',async event=>{
    if(!available||event.origin!==new URL(BACKUP_LOGIN).origin||event.source!==loginWindow||
      event.data?.type!=='gs-backup-login'||event.data.state!==loginState||typeof event.data.token!=='string')return;
    loginState='';loginWindow=null;
    try{
      localStorage.setItem(TOKEN,JSON.stringify(loadSession(event.data.token)));
      await refresh();status('Signed in. '+(remote.latest?'Choose Restore Selected or Back Up Now.':'Choose Back Up Now to create your first backup.'));
      if(remote.latest&&saved().base===remote.latest.id&&saved().auto)void backUp(false);
      else if(!remote.latest&&saved().auto)void backUp(false);
    }catch(e){localStorage.removeItem(TOKEN);status(e.message,true);render();}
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
  el('signout').onclick=()=>{localStorage.removeItem(TOKEN);save({auto:false});remote=null;connectionError='';status('Signed out. Cloud backups are retained.');render();};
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
  launcher?.addEventListener('click',()=>{if(!dialog.open){dialog.showModal();render();if(getToken()&&available)void task(async()=>{await refresh();},{quiet:true});}});
  launcher?.addEventListener('keydown',e=>{if((e.key===' '||e.key==='Enter')&&launcher.tagName!=='BUTTON'){e.preventDefault();e.stopPropagation();launcher.click();}});
  function autoCheck(){
    if(!available||!saved().auto||busy||isPlaying()||document.visibilityState==='hidden')return;
    if(!getToken()){connectionError='Automatic backup needs sign-in.';render();return;}
    // Do not repeatedly upload an unchanged snapshot. This timer also covers
    // IndexedDB track/loop changes in the current tab.
    if(Date.now()-lastProbe<60000)return;lastProbe=Date.now();
    if(Date.now()-(saved().lastAutoAttempt||0)<AUTO_INTERVAL)return;
    void backUp(false);
  }
  setInterval(autoCheck,60000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible')autoCheck();});
  window.addEventListener('online',autoCheck);
  window.addEventListener('storage',e=>{if(e.key===STATE||e.key===TOKEN)render();});
  render();setTimeout(autoCheck,3000);
}
