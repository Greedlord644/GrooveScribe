// Lossless ZIP (stored entries), including Zip64 offsets for large libraries.
// Only our own manifest/chunk entry names are accepted on import.
const enc=new TextEncoder(),dec=new TextDecoder('utf-8',{fatal:true});
const U32=0xffffffff;
const table=Uint32Array.from({length:256},(_,i)=>{let c=i;for(let j=0;j<8;j++)c=c&1?0xedb88320^(c>>>1):c>>>1;return c>>>0;});
export async function crc32(blob){
  let crc=0xffffffff;
  for(let start=0;start<blob.size;start+=1024*1024){
    const bytes=new Uint8Array(await blob.slice(start,start+1024*1024).arrayBuffer());
    for(const n of bytes)crc=table[(crc^n)&255]^(crc>>>8);
  }
  return (crc^0xffffffff)>>>0;
}
const block=n=>new Uint8Array(n);
const view=a=>new DataView(a.buffer,a.byteOffset,a.byteLength);
const w16=(a,o,n)=>view(a).setUint16(o,n,true);
const w32=(a,o,n)=>view(a).setUint32(o,n,true);
const w64=(a,o,n)=>view(a).setBigUint64(o,BigInt(n),true);
const r16=(a,o)=>view(a).getUint16(o,true);
const r32=(a,o)=>view(a).getUint32(o,true);
const r64=(a,o)=>{const n=Number(view(a).getBigUint64(o,true));if(!Number.isSafeInteger(n))throw Error('ZIP offset is too large.');return n;};
const validName=name=>name==='manifest.json'||/^audio\/[a-f0-9]{64}\.bin$/.test(name);
export async function createZip(entries,progress=()=>{}){
  const body=[],directory=[];let offset=0,dirSize=0,n=0;
  for(const [name,blob] of entries){
    if(!validName(name)||!(blob instanceof Blob)||blob.size>=U32)throw Error('Invalid backup ZIP entry.');
    const nameBytes=enc.encode(name),crc=await crc32(blob),local=block(30),big=offset>=U32,extra=big?block(12):block(0);
    w32(local,0,0x04034b50);w16(local,4,20);w16(local,6,0x800);w16(local,12,0x21);w32(local,14,crc);w32(local,18,blob.size);w32(local,22,blob.size);w16(local,26,nameBytes.length);
    const central=block(46);w32(central,0,0x02014b50);w16(central,4,45);w16(central,6,big?45:20);w16(central,8,0x800);w16(central,14,0x21);w32(central,16,crc);w32(central,20,blob.size);w32(central,24,blob.size);w16(central,28,nameBytes.length);w16(central,30,extra.length);w32(central,42,big?U32:offset);
    if(big){w16(extra,0,1);w16(extra,2,8);w64(extra,4,offset);}
    body.push(local,nameBytes,blob);directory.push(central,nameBytes,extra);
    offset+=local.length+nameBytes.length+blob.size;dirSize+=central.length+nameBytes.length+extra.length;
    progress(++n,entries.length);
  }
  const use64=offset>=U32||dirSize>=U32||n>=65535;
  const end=block(22);w32(end,0,0x06054b50);w16(end,8,use64?65535:n);w16(end,10,use64?65535:n);w32(end,12,use64?U32:dirSize);w32(end,16,use64?U32:offset);
  const tail=[];
  if(use64){
    const e=block(56),l=block(20);
    w32(e,0,0x06064b50);w64(e,4,44);w16(e,12,45);w16(e,14,45);w64(e,24,n);w64(e,32,n);w64(e,40,dirSize);w64(e,48,offset);
    w32(l,0,0x07064b50);w64(l,8,offset+dirSize);w32(l,16,1);tail.push(e,l);
  }
  return new Blob([...body,...directory,...tail,end],{type:'application/zip'});
}
async function bytes(blob,start,end){
  if(start<0||end>blob.size||start>end)throw Error('Truncated ZIP file.');
  return new Uint8Array(await blob.slice(start,end).arrayBuffer());
}
export async function openZip(blob){
  if(!(blob instanceof Blob)||blob.size<22)throw Error('Invalid ZIP file.');
  const tail=await bytes(blob,blob.size-22,blob.size);
  if(r32(tail,0)!==0x06054b50||r16(tail,20)!==0||r16(tail,4)!==0||r16(tail,6)!==0)throw Error('Select an original GrooveScribe backup ZIP.');
  let count=r16(tail,10),size=r32(tail,12),offset=r32(tail,16);
  if(count===65535||offset===U32||size===U32){
    const locator=await bytes(blob,blob.size-42,blob.size-22);
    if(r32(locator,0)!==0x07064b50)throw Error('ZIP64 locator missing.');
    const at=r64(locator,8),entry=await bytes(blob,at,at+56);
    if(r32(entry,0)!==0x06064b50)throw Error('Invalid ZIP64 archive.');
    count=r64(entry,32);size=r64(entry,40);offset=r64(entry,48);
  }
  if(count>20000||size>32*1024*1024||offset+size>blob.size-22)throw Error('Invalid ZIP directory.');
  const dir=await bytes(blob,offset,offset+size),files=new Map();
  let pos=0;
  for(let i=0;i<count;i++){
    if(pos+46>dir.length||r32(dir,pos)!==0x02014b50||r16(dir,pos+10)!==0||(r16(dir,pos+8)&~0x800)!==0)throw Error('Unsupported or invalid ZIP entry.');
    const nameLen=r16(dir,pos+28),extraLen=r16(dir,pos+30),commentLen=r16(dir,pos+32),end=pos+46+nameLen+extraLen+commentLen;
    if(end>dir.length)throw Error('Truncated ZIP directory.');
    const name=dec.decode(dir.slice(pos+46,pos+46+nameLen)),length=r32(dir,pos+24),crc=r32(dir,pos+16);
    let at=r32(dir,pos+42);
    if(!validName(name)||files.has(name)||length!==r32(dir,pos+20)||length>16*1024*1024)throw Error('Invalid backup ZIP entry.');
    if(at===U32){
      const ext=dir.slice(pos+46+nameLen,pos+46+nameLen+extraLen);
      if(ext.length<12||r16(ext,0)!==1||r16(ext,2)<8)throw Error('Invalid ZIP64 offset.');
      at=r64(ext,4);
    }
    const local=await bytes(blob,at,at+30);
    if(r32(local,0)!==0x04034b50||r16(local,8)!==0)throw Error('Invalid local ZIP header.');
    const nameAt=at+30,localNameLen=r16(local,26),start=nameAt+localNameLen+r16(local,28);
    if(dec.decode(await bytes(blob,nameAt,nameAt+localNameLen))!==name||start+length>offset)throw Error('Invalid ZIP entry range.');
    files.set(name,{start,length,crc});pos=end;
  }
  if(pos!==dir.length||!files.has('manifest.json'))throw Error('Backup manifest is missing.');
  return {names:[...files.keys()],async get(name){
    const f=files.get(name);if(!f)throw Error('Backup file is missing: '+name);
    const part=blob.slice(f.start,f.start+f.length);
    if(await crc32(part)!==f.crc)throw Error('ZIP checksum error.');
    return part;
  }};
}
export async function snapshotZip(snapshot,progress){
  const entries=[['manifest.json',new Blob([JSON.stringify(snapshot.manifest)],{type:'application/json'})]];
  for(const [hash,blob] of snapshot.chunks)entries.push(['audio/'+hash+'.bin',blob]);
  return createZip(entries,progress);
}
export async function readSnapshotZip(file){
  const zip=await openZip(file);
  const manifest=JSON.parse(await (await zip.get('manifest.json')).text());
  return {manifest,getChunk:hash=>zip.get('audio/'+hash+'.bin')};
}
