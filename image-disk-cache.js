/* mozAI durable working-project assets.
 * IndexedDB holds lossless project PNGs; decoded canvases/textures are the
 * disposable cache. Portable .moz snapshots embed all referenced PNGs.
 * Each live workspace owns its assets, independent of account/recovery TTL.
 */
(() => {
  'use strict';
  const core = window.MosaicCore;
  const premium = window.MosaicPremium;
  if (!core || !premium) return;

  // Separate durable assets from the legacy disposable cache database.
  const DB = 'mozai-project-assets-v2';
  const workspaceId = crypto.randomUUID();
  const STORE = 'images';
  const MAX_BYTES = 750 * 1024 * 1024;
  const IDLE_DELAY = 15000;
  const SCAN_INTERVAL = 60000;
  const BATCH = 6;
  const RECENT_MS = 10000;
  let dbPromise = null;
  let timer = null;
  let sweeping = null;
  let blocked = 0;
  let projectEpoch = 0;
  let bytes = 0;
  let cacheAvailable = true;
  let initialized = false;
  let notice = '';
  const recentlyUsed = new WeakMap();
  // Canvas restored from a PNG is unchanged until callers replace the canvas.
  // Reuse its existing file instead of writing a duplicate every time it goes idle.
  let hydratedCanvas = new WeakMap();
  // Several Material Options may share one immutable canvas. Backing up the
  // same object multiple times would waste IndexedDB as well as RAM.
  let savedCanvasKeys=new WeakMap();
  const decoding=new Map(); // In-flight decode shared across callers.
  const hydratedKeys=new Map(); // Disk key -> weak canvas reference, no RAM pin.

  const hasCanvas = value => !!value && typeof value.toBlob === 'function' &&
    Number.isFinite(value.width) && Number.isFinite(value.height);
  const marker = field => field + 'DiskKey';
  const belongs = record => record?.workspaceId === workspaceId;
  const validAsset = record => belongs(record) && !!record.blob;
  const archive = () => premium.exportProjectState?.() || {};
  const history = () => {
    const nodes = [], seen = new Set();
    for(let node = archive().root; node && !seen.has(node); node = node.parent) {
      nodes.push(node); seen.add(node);
    }
    return nodes;
  };
  const throttle = message => {
    if(message === notice) return;
    notice = message;
    console.warn('[mozAI:disk-cache]', message);
  };
  function openDB() {
    if (!('indexedDB' in window)) return Promise.reject(Error('IndexedDB unavailable'));
    if (!dbPromise) dbPromise = new Promise((resolve,reject)=>{
      const req = indexedDB.open(DB,1);
      req.onupgradeneeded = () => {
        if(!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || Error('Disk cache unavailable'));
    }).catch(error => { dbPromise = null; throw error; });
    return dbPromise;
  }
  async function dbOperation(mode,operation) {
    const db=await openDB();
    return new Promise((resolve,reject)=>{
      const tx=db.transaction(STORE,mode);
      let result;
      tx.oncomplete=()=>resolve(result);
      tx.onerror=()=>reject(tx.error||Error('Disk cache write failed'));
      tx.onabort=()=>reject(tx.error||Error('Disk cache transaction aborted'));
      const req=operation(tx.objectStore(STORE));
      if(req) {
        req.onsuccess=()=>{result=req.result;};
        req.onerror=()=>reject(req.error||Error('Disk cache read failed'));
      }
    });
  }
  const read = id => dbOperation('readonly',store=>store.get(id));
  const write = record => dbOperation('readwrite',store=>store.put(record,record.id));
  const remove = id => dbOperation('readwrite',store=>store.delete(id));
  const list = () => dbOperation('readonly',store=>store.getAll());
  function toBlob(canvas) {
    return new Promise((resolve,reject)=>{
      try {
        canvas.toBlob(blob => blob ? resolve(blob) : reject(Error('Cannot encode image for disk cache')),'image/png');
      } catch(error) { reject(error); }
    });
  }
  async function decode(blob) {
    // Canvas pixels are reconstructed exactly from the lossless PNG.
    const image = await createImageBitmap(blob);
    try {
      const canvas = document.createElement('canvas');
      canvas.width=image.width;canvas.height=image.height;
      canvas.getContext('2d').drawImage(image,0,0);
      return canvas;
    } finally { image.close?.(); }
  }
  function dataURI(blob) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>resolve(reader.result);
      reader.onerror=()=>reject(reader.error||Error('Could not read stored image'));
      reader.readAsDataURL(blob);
    });
  }
  function pins() {
    const active = new Set();
    const state=core.state;
    for(const group of state.groups) {
      const patch=state.patches.get(group.active);
      if(patch) active.add(patch.sourceId);
    }
    for(const id of [state.pendingSourceId,state.editingPatchId,state.selectedPatchId]) {
      if(!id) continue;
      if(state.sources.has(id)) active.add(id);
      const patch=state.patches.get(id);
      if(patch) active.add(patch.sourceId);
    }
    for(const patch of state.patches.values())
      if(patch.generating || patch.awaitingResult) active.add(patch.sourceId);
    return active;
  }

  async function offload(target,field,{check=()=>false,onEvict=()=>{}}={}) {
    const canvas=target?.[field];
    if(!hasCanvas(canvas) || check() || !cacheAvailable || blocked) return false;
    const epoch=projectEpoch;
    const prior=hydratedCanvas.get(target)?.[field];
    const known=savedCanvasKeys.get(canvas);
    const sharedKey=prior?.canvas===canvas?prior.key:known?.key;
    const stillCurrent=()=>!check() && target[field]===canvas &&
      epoch===projectEpoch && !blocked;
    try {
      // A stale pointer is not a backup. Verify the durable PNG exists before
      // releasing the last decoded copy; if missing, write a replacement.
      if(sharedKey && validAsset(await read(sharedKey))){
        if(!stillCurrent())return false;
        target[marker(field)]=sharedKey;
        target[field]=null;
        delete hydratedCanvas.get(target)?.[field];
        onEvict();
        return true;
      }
      if(!stillCurrent())return false;
      const blob=await toBlob(canvas);
      if(!stillCurrent()) return false;
      if(bytes + blob.size > MAX_BYTES) { throttle('Working-project image budget reached; kept remaining assets in RAM.');return false; }
      const id=workspaceId+':'+crypto.randomUUID();
      await write({id,workspaceId,blob,size:blob.size,createdAt:Date.now()});
      bytes+=blob.size;
      // Do not change the live graph until the lossless file has been persisted.
      if(!stillCurrent()) return false;
      savedCanvasKeys.set(canvas,{key:id});
      target[marker(field)]=id;
      target[field]=null;
      delete hydratedCanvas.get(target)?.[field];
      onEvict();
      return true;
    } catch(error) {
      cacheAvailable = false;
      throttle('Cannot offload images: '+String(error?.message||error));
      return false;
    }
  }
  async function ensure(target,field) {
    if(!target) return null;
    if(hasCanvas(target[field])) {
      recentlyUsed.set(target,Date.now());
      return target[field];
    }
    const key=target[marker(field)];
    if(!key) throw Error('This image has no working-project asset.');
    const epoch=projectEpoch;
    let pending=decoding.get(key);
    if(!pending){
      pending=(async()=>{
        const record=await read(key);
        if(!validAsset(record))throw Error('A working-project image is missing. Open an intact .moz backup.');
        const canvas=hydratedKeys.get(key)?.deref?.()||await decode(record.blob);
        if(epoch===projectEpoch){
          if(typeof WeakRef==='function')hydratedKeys.set(key,new WeakRef(canvas));
          savedCanvasKeys.set(canvas,{key});
        }
        return canvas;
      })();
      decoding.set(key,pending);
    }
    let canvas;
    try{canvas=await pending;}finally{if(decoding.get(key)===pending)decoding.delete(key);}
    if(epoch!==projectEpoch||target[marker(field)]!==key) {
      if(hasCanvas(target[field]))return target[field];
      throw Error('The workspace changed while loading this image.');
    }
    // A newer image may have arrived while the disk version was decoding.
    if(!hasCanvas(target[field])){
      target[field]=canvas;
      const history=hydratedCanvas.get(target)||{};
      history[field]={canvas,key};
      hydratedCanvas.set(target,history);
    }
    recentlyUsed.set(target,Date.now());
    return target[field];
  }
  async function hydrateArchive(node,{all=false,flattened=false}={}) {
    if(!node)return;
    if(flattened){await ensure(node,'output');return;}
    await ensure(node,'base');
    if(all) await ensure(node,'output');
    const active=new Set(node.groups.filter(g=>g.active).map(g=>g.active));
    for(const group of node.groups) {
      if((all || group.active) && (group.footprint || group.footprintDiskKey))
        await ensure(group,'footprint');
      // An archived object may be showing its original appearance instead of an Option.
      // Repair layers also require the original mask when an Option is active.
      if(group.objectOriginal) {
        if(group.objectOriginal.mask || group.objectOriginal.maskDiskKey)
          await ensure(group.objectOriginal,'mask');
        if((all || !group.active) && (group.objectOriginal.appearance ||
          group.objectOriginal.appearanceDiskKey))
          await ensure(group.objectOriginal,'appearance');
      }
    }
    for(const [id,patch] of node.patches) {
      if(all || active.has(id)) await ensure(patch,'mask');
    }
    const ids=all ? [...node.sources.keys()] : [...active].map(id=>node.patches.get(id)?.sourceId).filter(Boolean);
    for(const id of new Set(ids)) {
      const source=node.sources.get(id);
      if(source) await ensure(source,'canvas');
    }
  }
  async function fillRegistry(registry,{binary=false}={}) {
    for(const item of registry) {
      if(item.data !== null || !item.diskKey) continue;
      const record=await read(item.diskKey);
      if(!validAsset(record))
        throw Error('A working-project image is missing; cannot create a complete .moz backup.');
      if(binary)item.blob=record.blob;
      else item.data=await dataURI(record.blob);
      delete item.diskKey;
    }
  }
  // Staging never mutates the currently open project. If import fails, the
  // caller removes only these newly written blobs.
  async function stageBlob(blob){
    if(!cacheAvailable||!initialized||!blob||bytes+blob.size>MAX_BYTES)return null;
    const id=workspaceId+':'+crypto.randomUUID();
    bytes+=blob.size;
    try{await write({id,workspaceId,blob,size:blob.size,createdAt:Date.now()});return id;}
    catch(error){bytes=Math.max(0,bytes-blob.size);throw error;}
  }
  async function releaseStaged(id){
    const record=await read(id);if(!belongs(record))return;
    await remove(id);bytes=Math.max(0,bytes-record.size);
  }
  function invalidateSource(id) {
    core.releaseSourceTexture?.(id);
  }
  function candidates() {
    const items=[];
    const state=core.state;
    const active=pins();
    for(const [id,source] of state.sources) {
      if(!hasCanvas(source.canvas) || active.has(id)) continue;
      if(Date.now()-(recentlyUsed.get(source)||0)<RECENT_MS) continue;
      items.push({target:source,field:'canvas',check:()=>pins().has(id),onEvict:()=>invalidateSource(id)});
    }
    const snapshot=archive();
    const versions=snapshot.masterVersions||[];
    const dialog=document.getElementById('sourcePreviewDialog');
    for(const version of versions.slice(0,-1)) {
      if(!hasCanvas(version.image))continue;
      items.push({target:version,field:'image',check:()=>Boolean(dialog?.open)||Boolean(document.getElementById('harmonizeDialog')?.open)});
    }
    const previewId=snapshot.previewNode;
    for(const node of history()) {
      if(node.id===previewId) continue;
      const check=()=>archive().previewNode===node.id;
      for(const field of ['base','output']) if(hasCanvas(node[field]))items.push({target:node,field,check});
      for(const [id,source] of node.sources||[])
        if(hasCanvas(source.canvas))items.push({target:source,field:'canvas',check,
          onEvict:()=>{for(const patch of node.patches?.values()||[])
            if(patch.sourceId===id)core.releasePatchTexture?.(patch);}});
      for(const group of node.groups||[]) {
        if(hasCanvas(group.footprint))items.push({target:group,field:'footprint',check});
        const original=group.objectOriginal;
        if(original)for(const field of ['mask','appearance'])
          if(hasCanvas(original[field]))items.push({target:original,field,check});
      }
      for(const patch of node.patches?.values()||[])
        if(hasCanvas(patch.mask))items.push({target:patch,field:'mask',check,
          onEvict:()=>core.releasePatchTexture?.(patch)});
    }
    return items;
  }
  async function sweep() {
    if(sweeping) return sweeping;
    if(blocked || !cacheAvailable || !core.state.master || core.state.busy ||
      window.MosaicSourceEditor?.isEditing?.() ||
      [...core.state.patches.values()].some(p=>p.generating))return;
    sweeping=(async()=>{
      let done=0;
      const items=candidates();
      for(const item of items) {
        if(done>=BATCH || blocked || !cacheAvailable) break;
        if(await offload(item.target,item.field,item))done++;
      }
      if(done && items.length>done) schedule(3500);
    })().finally(()=>{sweeping=null;});
    return sweeping;
  }
  function schedule(delay=IDLE_DELAY) {
    if(timer || blocked || !cacheAvailable) return;
    timer=setTimeout(()=>{timer=null;void sweep();},delay);
  }
  function pause() {blocked++; return ()=>{blocked=Math.max(0,blocked-1);schedule();};}
  // Only call after explicitly discarding this live workspace. Never clear
  // by account: other tabs can have unsaved Options in their own workspaces.
  async function clearWorkspace() {
    blocked++;
    projectEpoch++;
    clearTimeout(timer);timer=null;
    try {
      if(sweeping)await sweeping;
      const records=await list();
      for(const record of records)
        if(belongs(record)) {await remove(record.id);bytes=Math.max(0,bytes-record.size);}
      savedCanvasKeys=new WeakMap();hydratedCanvas=new WeakMap();hydratedKeys.clear();decoding.clear();
    } finally {blocked=Math.max(0,blocked-1);}
  }
  const stats=()=>({ready:initialized,bytes,maxBytes:MAX_BYTES,available:cacheAvailable});

  async function init() {
    try {
      const records=await list();
      bytes=records.filter(belongs).reduce((sum,entry)=>sum+(Number(entry.size)||0),0);
      initialized=true;
      schedule();
    } catch(error) {
      cacheAvailable=false;
      throttle('IndexedDB cache unavailable: '+String(error?.message||error));
    }
  }
  window.MosaicDiskCache={ensure,hydrateArchive,fillRegistry,pause,sweep,schedule,stageBlob,releaseStaged,
    clearWorkspace,stats};
  window.addEventListener('mosaic:projectloaded',()=>{projectEpoch++;schedule();});
  window.addEventListener('mosaic:projectreset',()=>{projectEpoch++;schedule();});
  document.addEventListener('pointerup',()=>schedule(),{passive:true});
  setInterval(()=>schedule(),SCAN_INTERVAL);
  void window.MosaicAccount?.ready?.().then(init).catch(error=>throttle(String(error)));
})();
