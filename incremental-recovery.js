/* Incremental local recovery: one project manifest, shared lossless PNG blobs.
   Assets are never shared between accounts. All records remain on this device. */
(function(root){
  'use strict';
  if(!root.indexedDB||!root.crypto?.subtle||!root.MozAIArchive)return;
  const DB='mozai-recovery-assets-v2';
  let opening;
  const digests=new WeakMap();
  function open(){
    if(!opening)opening=new Promise((resolve,reject)=>{
      const req=root.indexedDB.open(DB,1);
      req.onupgradeneeded=()=>{
        const db=req.result;
        const projects=db.createObjectStore('projects');
        projects.createIndex('owner','owner');
        db.createObjectStore('assets');
      };
      req.onsuccess=()=>resolve(req.result);
      req.onerror=()=>reject(req.error||Error('Recovery store unavailable.'));
      req.onblocked=()=>reject(Error('Recovery store upgrade blocked.'));
    }).catch(e=>{opening=null;throw e;});
    return opening;
  }
  const done=tx=>new Promise((resolve,reject)=>{
    tx.oncomplete=resolve;tx.onabort=tx.onerror=()=>reject(tx.error||Error('Recovery transaction failed.'));
  });
  const value=req=>new Promise((resolve,reject)=>{req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error);});
  const projectKey=(owner,id)=>[owner,id];
  const assetKey=(owner,digest)=>[owner,digest];
  async function digest(blob){
    let pending=digests.get(blob);
    if(!pending){
      pending=(async()=>{const bytes=new Uint8Array(await root.crypto.subtle.digest('SHA-256',await blob.arrayBuffer()));return Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');})();
      digests.set(blob,pending);pending.catch(()=>digests.delete(blob));
    }
    return pending;
  }
  async function save(owner,id,project,metadata){
    if(!owner||!id)throw Error('Missing recovery project identity.');
    const assets=new Map(),images=[];
    for(const entry of project.images){
      const blob=await root.MozAIArchive.pngBlob(entry);
      const hash=await digest(blob);
      assets.set(hash,blob);images.push({id:entry.id,hash,length:blob.size});
    }
    const manifest={...project,images};
    // Never report a recovery as saved if its own importer cannot reopen it.
    const total=images.reduce((n,item)=>n+item.length,0)+12+new TextEncoder().encode(JSON.stringify(manifest)).byteLength;
    if(total>500*1024*1024)throw Error('Recovery exceeds 500 MB. Save a permanent project.');
    const record={...metadata,owner,id,manifest,version:2};
    const db=await open(),tx=db.transaction(['projects','assets'],'readwrite'),completion=done(tx);
    const store=tx.objectStore('assets');
    for(const [hash,blob] of assets){
      const key=assetKey(owner,hash),req=store.get(key);
      req.onsuccess=()=>{if(!req.result)store.put(blob,key);};
    }
    tx.objectStore('projects').put(record,projectKey(owner,id));
    await completion;
    return record;
  }
  async function latest(owner){
    const db=await open(),tx=db.transaction('projects','readonly');
    const records=await value(tx.objectStore('projects').index('owner').getAll(owner));
    return records.filter(r=>r.expiresAt>Date.now()).sort((a,b)=>b.updatedAt-a.updatedAt)[0]||null;
  }
  async function materialize(record){
    const db=await open(),tx=db.transaction('assets','readonly'),store=tx.objectStore('assets');
    const images=await Promise.all(record.manifest.images.map(async entry=>{
      const blob=await value(store.get(assetKey(record.owner,entry.hash)));
      if(!blob||blob.size!==entry.length)throw Error('A recovery image is missing; restore a complete backup.');
      return {id:entry.id,blob};
    }));
    return root.MozAIArchive.encode({...record.manifest,images});
  }
  async function remove(owner,id){
    if(!id)return;
    const db=await open(),tx=db.transaction('projects','readwrite'),completion=done(tx);
    tx.objectStore('projects').delete(projectKey(owner,id));await completion;
  }
  // Both stores are locked in one transaction, so a concurrent save cannot
  // publish a manifest pointing to a blob being collected.
  async function collect(owner){
    const db=await open(),tx=db.transaction(['projects','assets'],'readwrite'),completion=done(tx);
    const projects=tx.objectStore('projects'),assets=tx.objectStore('assets');
    const pr=projects.index('owner').getAll(owner),ar=assets.getAllKeys();
    let records,keys;
    const sweep=()=>{
      if(!records||!keys)return;
      const referenced=new Set();
      for(const record of records){
        if(record.expiresAt<=Date.now()){projects.delete(projectKey(owner,record.id));continue;}
        for(const image of record.manifest.images)referenced.add(image.hash);
      }
      for(const key of keys)if(Array.isArray(key)&&key[0]===owner&&!referenced.has(key[1]))assets.delete(key);
    };
    pr.onsuccess=()=>{records=pr.result;sweep();};ar.onsuccess=()=>{keys=ar.result;sweep();};
    await completion;
  }
  root.MozAIRecoveryStore={save,latest,materialize,remove,collect};
})(globalThis);
