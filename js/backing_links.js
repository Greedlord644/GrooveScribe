const KEY='groovescribe.backingGrooveLinks.v1';
export function readBackingLinks() {
  try { const data=JSON.parse(localStorage.getItem(KEY)||'{}'); return data&&typeof data==='object'&&!Array.isArray(data)?data:{}; }
  catch { return {}; }
}
function write(links){ localStorage.setItem(KEY,JSON.stringify(links)); }
export function linkBacking(grooveId, track, preset) {
  const links=readBackingLinks();
  links[grooveId]={trackId:track.id,loopId:preset.id,trackName:track.name,loopName:preset.name};
  write(links);
}
export function unlinkBacking(grooveId) { const links=readBackingLinks(); delete links[grooveId]; write(links); }
export function removeBackingLinks(trackId, loopId=null) {
  const links=readBackingLinks();
  for(const [id,l] of Object.entries(links)) if(l.trackId===trackId&&(!loopId||l.loopId===loopId)) delete links[id];
  write(links);
}
export function updateBackingLinkNames(track,presets) {
  const links=readBackingLinks();
  for(const [id,l] of Object.entries(links)){
    if(l.trackId!==track.id) continue;
    const preset=presets.find(p=>p.id===l.loopId);
    if(!preset) delete links[id]; else {l.trackName=track.name;l.loopName=preset.name;}
  }
  write(links);
}
export function savedGrooves() {
  try { const raw=JSON.parse(localStorage.getItem('groovescribe.personalGrooves.v1')||'[]'); return (Array.isArray(raw)?raw:raw.items||[]).filter(i=>i&&typeof i.id==='string'&&typeof i.name==='string'); }
  catch {return [];}
}
