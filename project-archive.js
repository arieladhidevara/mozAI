/* Portable binary .moz archive: header, UTF-8 manifest, lossless PNG blobs.
   No compression of already compressed PNGs. No credentials or remote storage. */
(function(root,factory){
  const api=factory();
  if(typeof module==='object'&&module.exports)module.exports=api;
  else root.MozAIArchive=api;
})(globalThis,function(){
  'use strict';
  const MAGIC='MOZAI2\r\n',HEADER=12,MAX_MANIFEST=64*1024*1024,MAX_IMAGES=3000;
  const prefix='data:image/png;base64,';
  async function pngBlob(entry){
    if(entry.blob instanceof Blob)return entry.blob;
    if(typeof entry.data!=='string'||!entry.data.startsWith(prefix))throw Error('Missing project PNG asset.');
    // Decode one asset at a time, avoiding a second full-size JSON string.
    const chunks=[];
    for(let pos=prefix.length;pos<entry.data.length;pos+=65536){
      const raw=atob(entry.data.slice(pos,pos+65536));
      chunks.push(Uint8Array.from(raw,c=>c.charCodeAt(0)));
    }
    return new Blob(chunks,{type:'image/png'});
  }
  const digests=new WeakMap();
  async function checksum(blob){
    if(!globalThis.crypto?.subtle)return null;
    let promise=digests.get(blob);
    if(!promise){promise=(async()=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',await blob.arrayBuffer())),b=>b.toString(16).padStart(2,'0')).join(''))();digests.set(blob,promise);promise.catch(()=>digests.delete(blob));}
    return promise;
  }
  async function encode(project){
    if(!Array.isArray(project.images)||project.images.length>MAX_IMAGES)throw Error('Invalid image registry.');
    const blobs=[],images=[];
    for(const [id,entry] of project.images.entries()){
      if(entry.id!==id)throw Error('Invalid image registry.');
      const blob=await pngBlob(entry);if(blob.size<24)throw Error('Invalid PNG asset.');
      const sha256=await checksum(blob);blobs.push(blob);images.push({id,length:blob.size,...(sha256?{sha256}:{})});
    }
    const manifest=new TextEncoder().encode(JSON.stringify({...project,version:2,images}));
    if(manifest.byteLength>MAX_MANIFEST)throw Error('Project metadata is too large.');
    const header=new Uint8Array(HEADER);
    header.set(new TextEncoder().encode(MAGIC));
    new DataView(header.buffer).setUint32(8,manifest.byteLength);
    return new Blob([header,manifest,...blobs],{type:'application/octet-stream'});
  }
  async function isBinary(file){
    if(!file||file.size<HEADER)return false;
    return new TextDecoder().decode(await file.slice(0,8).arrayBuffer())===MAGIC;
  }
  async function read(file,{metadataOnly=false}={}){
    if(!await isBinary(file))return null;
    const header=await file.slice(0,HEADER).arrayBuffer();
    const length=new DataView(header).getUint32(8);
    if(!length||length>MAX_MANIFEST||HEADER+length>file.size)throw Error('Invalid project manifest size.');
    const manifest=JSON.parse(await file.slice(HEADER,HEADER+length).text());
    if(manifest?.format!=='MOSAIC_PROJECT'||manifest.version!==2||!manifest.state||!manifest.premium||!Array.isArray(manifest.images)||manifest.images.length>MAX_IMAGES)
      throw Error('Invalid binary project manifest.');
    let offset=HEADER+length;
    const images=manifest.images.map((entry,id)=>{
      if(entry?.id!==id||!Number.isSafeInteger(entry.length)||entry.length<24||offset+entry.length>file.size)throw Error('Invalid project asset range.');
      const start=offset;offset+=entry.length;
      const sha256=typeof entry.sha256==='string'&&/^[a-f0-9]{64}$/.test(entry.sha256)?entry.sha256:null;
      return metadataOnly?{id,length:entry.length,sha256}:{id,sha256,blob:file.slice(start,offset,'image/png')};
    });
    if(offset!==file.size)throw Error('Unexpected trailing project data.');
    return {...manifest,version:1,images};
  }
  return {encode,read,isBinary,pngBlob,checksum};
});
