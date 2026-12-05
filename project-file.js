/* Mosaic v1 portable project file (.moz; legacy .mosaic supported).
   Local-only, lossless canvas snapshots; never serializes Premium credentials. */
const core=window.MosaicCore;
const premium=window.MosaicPremium;
if(!core||!premium)throw Error('Mosaic modules must load before project files.');
const {state,canvas,overlay,makeCanvas,toast,render,renderGroups}=core;
const $=id=>document.getElementById(id);
const MAGIC='MOSAIC_PROJECT',VERSION=1;
const MAX_PORTABLE_BYTES=300000000;
const MAX_RECOVERY_BYTES=500*1024*1024;
let fileBusy=false;
const immutableBasePNG=new WeakMap();
function encodeProjectPNG(canvas){
  const reusable=canvas===state.reference;
  let pending=reusable?immutableBasePNG.get(canvas):null;
  if(pending)return pending;
  pending=new Promise((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(Error('Cannot encode a project image.')),'image/png'));
  if(reusable){immutableBasePNG.set(canvas,pending);pending.catch(()=>{if(immutableBasePNG.get(canvas)===pending)immutableBasePNG.delete(canvas);});}
  return pending;
}

function createCodec({binary=false}={}){
  const registry=[],seen=new Map(),seenDisk=new Map(),pending=[];
  const canvasImage=value=>value&&typeof value.toDataURL==='function'&&typeof value.getContext==='function';
  const isImageData=value=>typeof ImageData!=='undefined'&&value instanceof ImageData;
  const offloadedImage=diskKey=>{
    if(seenDisk.has(diskKey))return {$canvas:seenDisk.get(diskKey)};
    const id=registry.length;
    seenDisk.set(diskKey,id);
    registry.push({id,data:null,diskKey});
    return {$canvas:id};
  };
  function pack(value,depth=0){
    if(depth>85)throw Error('Project history is too deeply nested.');
    if(value==null||typeof value==='string'||typeof value==='boolean'||typeof value==='number')return value;
    if(canvasImage(value)){
      if(seen.has(value))return {$canvas:seen.get(value)};
      const id=registry.length;
      seen.set(value,id);
      if(binary&&typeof value.toBlob==='function'){
        const entry={id,data:null};registry.push(entry);
        pending.push(encodeProjectPNG(value).then(blob=>{entry.blob=blob;}));
      }else registry.push({id,data:value.toDataURL('image/png')});
      return {$canvas:id};
    }
    if(isImageData(value)){
      const c=makeCanvas(value.width,value.height);
      c.getContext('2d').putImageData(value,0,0);
      return {$imageData:pack(c,depth+1).$canvas};
    }
    if(value instanceof Map)return {$map:[...value].map(([k,v])=>[pack(k,depth+1),pack(v,depth+1)])};
    if(value instanceof Set)return {$set:[...value].map(v=>pack(v,depth+1))};
    if(Array.isArray(value))return value.map(v=>pack(v,depth+1));
    if(typeof value==='object'){
      const result={};
      for(const [key,val] of Object.entries(value)){
        if(key==='generationQueue'||typeof val==='function'||key.endsWith('DiskKey'))continue;
        const diskKey=value[key+'DiskKey'];
        result[key]=val==null&&typeof diskKey==='string'&&diskKey.length
          ?offloadedImage(diskKey):pack(val,depth+1);
      }
      // Older state copies can contain a DiskKey without an explicit null
      // image field. Preserve that asset too, instead of silently dropping it.
      for(const [key,val] of Object.entries(value)){
        if(!key.endsWith('DiskKey')||typeof val!=='string'||!val.length)continue;
        const field=key.slice(0,-7);
        if(!Object.hasOwn(result,field))result[field]=offloadedImage(val);
      }
      return result;
    }
    return null;
  }
  return {pack,registry,pending};
}
// Reject oversized PNG headers before asking the browser to decode any pixels.
function projectPNGSize(data){
  const prefix='data:image/png;base64,';
  const raw=atob(data.slice(prefix.length,prefix.length+32));
  return pngHeaderSize(raw);
}
function pngHeaderSize(raw){
  if(raw.length<24||raw.slice(0,8)!=='\x89PNG\r\n\x1a\n'||raw.slice(12,16)!=='IHDR')
    throw Error('Corrupted image data in project.');
  const u32=offset=>((raw.charCodeAt(offset)*0x1000000)+(raw.charCodeAt(offset+1)<<16)+(raw.charCodeAt(offset+2)<<8)+raw.charCodeAt(offset+3));
  const width=u32(16),height=u32(20);
  if(!width||!height||width>8192||height>8192)throw Error('Unsupported project image dimensions.');
  return {width,height};
}
async function decodeImages(list,{deferred=new Map()}={}){
  if(!Array.isArray(list)||list.length>3000)throw Error('Invalid image registry.');
  const dimensions=[];
  for(const [i,entry] of list.entries()){
    if(entry?.id!==i)throw Error('Corrupted image data in project.');
    if(entry.blob instanceof Blob){
      const bytes=new Uint8Array(await entry.blob.slice(0,24).arrayBuffer());
      dimensions.push(pngHeaderSize(String.fromCharCode(...bytes)));
    }else{
      if(typeof entry.data!=='string'||!/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(entry.data))throw Error('Corrupted image data in project.');
      dimensions.push(projectPNGSize(entry.data));
    }
  }
  const canvases=[];
  for(let i=0;i<list.length;i++){
    const entry=list[i];
    if(deferred.has(i)){canvases.push(null);continue;}
    const url=entry.blob instanceof Blob?URL.createObjectURL(entry.blob):null;
    try{
      const image=await new Promise((resolve,reject)=>{
        const obj=new Image();
        obj.onload=()=>resolve(obj);obj.onerror=()=>reject(Error('Cannot decode an image in project.'));
        obj.src=url||entry.data;
      });
      if(image.width!==dimensions[i].width||image.height!==dimensions[i].height)
        throw Error('Unsupported project image dimensions.');
      const frame=makeCanvas(image.width,image.height);
      frame.getContext('2d').drawImage(image,0,0);
      image.src='';canvases.push(frame);
    }finally{if(url)URL.revokeObjectURL(url);}
    if(i%8===7&&typeof requestAnimationFrame==='function')await new Promise(resolve=>requestAnimationFrame(resolve));
  }
  return canvases;
}
function unpack(value,images,depth=0){
  if(depth>85)throw Error('Invalid project nesting.');
  if(value==null||typeof value!=='object')return value;
  if(Array.isArray(value))return value.map(v=>unpack(v,images,depth+1));
  if(Object.hasOwn(value,'$canvas')){
    const id=value.$canvas;
    if(!Number.isInteger(id)||!images[id])throw Error('Project refers to a missing image.');
    return images[id];
  }
  if(Object.hasOwn(value,'$imageData')){
    const frame=images[value.$imageData];
    if(!frame)throw Error('Project refers to a missing selection history image.');
    return frame.getContext('2d').getImageData(0,0,frame.width,frame.height);
  }
  if(Object.hasOwn(value,'$map')){
    if(!Array.isArray(value.$map))throw Error('Corrupted layer map.');
    return new Map(value.$map.map(([k,v])=>[unpack(k,images,depth+1),unpack(v,images,depth+1)]));
  }
  if(Object.hasOwn(value,'$set')){
    if(!Array.isArray(value.$set))throw Error('Corrupted project set.');
    return new Set(value.$set.map(v=>unpack(v,images,depth+1)));
  }
  const result={};
  for(const [key,val] of Object.entries(value)){
    if(key==='__proto__'||key==='constructor'||key==='prototype')continue;
    result[key]=unpack(val,images,depth+1);
  }
  return result;
}
function projectState(){
  // Ensure durable .moz storage uses cropped, shared Option masks.
  core.compactAllOptionMasks?.();
  const fields=[
    'reference','rawBase','masterIsBase','alignmentTransforms',
    'sources','groups','patches','pendingSourceId','editingPatchId','selectedPatchId',
    'selectionMask','selectionGeometry','selectionPoints','selectionPaths','selectionTargetPatchId','selectionMode','tool','pendingRevealOnly','serial',
    'draftGroupId','queuedGroupId','selectionGeneration','brushTargetId',
    'undo','redo','zoom','fitZoom','projectTitle','projectTitleManual','brushSize','brushIntensity','maskEditOnly',
    'markups','chatMessages','copilotSession','chatResult','objectMap','objectMaps','autoObjectSelect','featherEnabled','collapsedCategories','objectCollections','objectSelectionParts','objectReconstruction','cutHistory','sceneVersionCounters','sceneTargetSelections','objectMapLocked','projectMaterials','importedMaterials'
  ];
  const result=Object.fromEntries(fields.map(name=>[name,state[name]]));
  // The working canvas is reconstructed from the immutable Base on load.
  result.baseWorkingSize=state.master?{width:state.master.width,height:state.master.height}:null;
  return result;
}
async function encodeQueue(pack){
  const output=[];
  for(const file of state.queue){
    const frame=await core.loadFileToCanvas(file);
    output.push({name:file.name||'Queued image',image:pack(frame)});
  }
  return output;
}
// The same complete, portable snapshot is used for .moz downloads and local recovery.
// A recovery snapshot is never uploaded and never includes account credentials.
async function buildProjectData({binary=false}={}){
  const resume=window.MosaicDiskCache?.pause?.();
  try {
    state.localProjectId??=globalThis.crypto?.randomUUID?.()||null;
    const codec=createCodec({binary});
    const localProjectId=state.localProjectId;
    const projectName=$('projectName').textContent||'Untitled composition';
    const projectIdPromise=window.MosaicAccount?.projectId().catch(()=>null);
    const optionThumbnails=binary?core.projectOptionThumbnails?.()||{}:null;
    const packedState=codec.pack(projectState());
    const packedPremium=codec.pack(premium.exportProjectState());
    const queue=await encodeQueue(codec.pack);
    await Promise.all(codec.pending);
    await window.MosaicDiskCache?.fillRegistry?.(codec.registry,{binary});
    if(codec.registry.some(entry=>(typeof entry.data!=='string'&&!(binary&&entry.blob))||entry.diskKey))
      throw Error('Cannot save an incomplete project: a referenced image is missing.');
    const projectId=await projectIdPromise||null;
    return {
    format:MAGIC,version:VERSION,createdAt:new Date().toISOString(),
    analytics:{projectId},localProjectId,
    app:'mozAI',state:packedState,premium:packedPremium,queue,
    ui:{projectName,...(binary?{optionThumbnails}:{})},
      images:codec.registry
    };
  } finally {resume?.();}
}
async function saveProject({compact=false}={}){
  if(fileBusy)return;
  if(!state.reference&&!state.master){toast('Upload an image before saving a project.');return}
  if(window.MosaicSourceEditor?.isEditing()){toast('Apply or cancel the image transform before saving.');return}
  if([...state.patches.values()].some(p=>p.generating)){toast('Finish the active AI generation before saving the project.');return}
  fileBusy=true;const button=$('saveProjectBtn'),old=button.innerHTML;
  button.disabled=true;button.textContent='Saving…';
  const diagnostic=window.MozAIPerformance?.start();
  try{
    const file=await buildProjectData({binary:compact});
    const blob=compact?await window.MozAIArchive.encode(file):new Blob([JSON.stringify(file)],{type:'application/json'});
    // Preserve the ability to export every asset even if the legacy importer cannot open the archive.
    const exceedsPortableLimit=blob.size>MAX_PORTABLE_BYTES&&(!compact||blob.size>MAX_RECOVERY_BYTES);
    const name=(file.ui.projectName||'mozAI_project').replace(/[^a-z0-9_-]+/gi,'_').slice(0,48)||'mozAI_project';
    const url=URL.createObjectURL(blob),a=document.createElement('a');
    a.href=url;a.download=name+'.moz';document.body.appendChild(a);a.click();a.remove();void window.MosaicAccount?.track('project_saved');
    setTimeout(()=>URL.revokeObjectURL(url),20000);
    if(exceedsPortableLimit){
      toast(compact?'Backup downloaded, but exceeds the compact project reopen limit. Keep this workspace open.':'Backup downloaded, but exceeds the current 300 MB reopen limit. Keep this workspace open.');
    }else{
      toast('Saved '+a.download+' with editable images, masks, Groups and Master history.');
      window.MosaicRecovery?.markSaved?.();
    }
    return true;
  }catch(error){toast('Save project failed: '+error.message);return false}
  finally{window.MozAIPerformance?.end('project-save',diagnostic);fileBusy=false;button.disabled=false;button.innerHTML=old}
}
async function reviveQueue(data,images){
  const output=[];
  for(const item of data||[]){
    const image=unpack(item.image,images);
    if(!image||typeof image.toBlob!=='function')throw Error('Corrupt queued image.');
    const blob=await new Promise((resolve,reject)=>image.toBlob(b=>b?resolve(b):reject(Error('Cannot restore queued image.')),'image/png'));
    output.push(new File([blob],String(item.name||'Queued image.png'),{type:'image/png'}));
  }
  return output;
}
function restoreUI(saved,ui){
  const hasMaster=Boolean(state.master),hasBase=Boolean(state.reference),realMaster=false;
  canvas.width=overlay.width=hasMaster?state.master.width:hasBase?state.reference.width:1;
  canvas.height=overlay.height=hasMaster?state.master.height:hasBase?state.reference.height:1;
  $('selectionDraft').setAttribute('viewBox','0 0 '+canvas.width+' '+canvas.height);
  $('welcome').classList.toggle('hidden',hasMaster);
  $('canvasWrap').classList.toggle('hidden',!hasMaster);
  $('referenceZone').classList.toggle('ready',hasBase);
  $('masterZone').classList.toggle('ready',realMaster);
  $('referenceStatus').textContent=hasBase?'✓':'＋';
  $('masterStatus').textContent=realMaster?'✓':'＋';
  $('referenceTitle').textContent='Base';$('masterTitle').textContent='Master';
  $('referenceInfo').textContent=hasBase?state.reference.width+' × '+state.reference.height:'Original geometry & view';
  $('masterInfo').textContent=realMaster?state.master.width+' × '+state.master.height:hasMaster?'Base-only working draft':'Working canvas';
  $('basePreview').classList.add('hidden');$('welcomeBaseThumb').classList.add('hidden');$('masterPreview').classList.add('hidden');
  if(hasBase){core.setSourcePreview('basePreview',state.reference);core.setSourcePreview('welcomeBaseThumb',state.reference)}
  // Independent Master image has been retired. Base is the sole background.
  state.projectTitle=String(saved.projectTitle||ui?.projectName||'Untitled composition');state.projectTitleManual=Boolean(saved.projectTitleManual);core.setProjectTitle(state.projectTitle);
  state.brushSize=Number(saved.brushSize)||36;state.brushIntensity=Number.isFinite(saved.brushIntensity)?saved.brushIntensity:100;
  $('brushSize').value=state.brushSize;$('brushValue').textContent=state.brushSize;
  $('brushIntensity').value=state.brushIntensity;$('brushIntensityValue').textContent=state.brushIntensity+'%';
  $('projectSize').textContent=hasMaster?canvas.width+' × '+canvas.height:'';
  if(hasMaster)core.updateZoomFit();
  if(hasMaster&&Number.isFinite(saved.zoom)&&saved.zoom>0){
    const z=Math.max(.01,Math.min(4,saved.zoom));
    state.zoom=z;
    $('canvasWrap').style.width=Math.round(canvas.width*z)+'px';
    $('canvasWrap').style.height=Math.round(canvas.height*z)+'px';
  }
  core.selectTool(['select','lasso','rect','ellipse','wand','reveal','erase','transform','zoom','pan'].includes(saved.tool)&&saved.tool!=='zoom'?saved.tool:'select');
  core.setMode(['new','add','subtract'].includes(saved.selectionMode)?saved.selectionMode:'new');
  core.updateSelectionOutline();core.updateApplyButton();
  core.updateSourceActions();renderGroups();render();
  window.MosaicSources?.refresh?.();
}
async function readProjectData(file,{metadataOnly=false}={}){
  if(await window.MozAIArchive?.isBinary(file)){
    if(file.size>MAX_RECOVERY_BYTES&&!metadataOnly)throw Error('Compact project exceeds the supported file size limit.');
    return window.MozAIArchive.read(file,{metadataOnly});
  }
  return JSON.parse(await file.text());
}
// Read only the material lists from the serialized JSON, without decoding any
// project canvas, restoring Premium state, or replacing the current scene.
async function readProjectMaterials(file){
  if(!file||file.size>MAX_PORTABLE_BYTES&&!await window.MozAIArchive?.isBinary(file))throw Error('Project exceeds the supported file size limit.');
  const data=await readProjectData(file,{metadataOnly:true});
  if(data?.format!==MAGIC||data.version!==VERSION||!data.state||typeof data.state!=='object')throw Error('This file is not a supported .moz project.');
  return [...(Array.isArray(data.state.projectMaterials)?data.state.projectMaterials:[]),...(Array.isArray(data.state.importedMaterials)?data.state.importedMaterials:[])];
}
async function loadProjectFile(file,{recovery=false}={}){
  if(fileBusy||!file)return;
  if(file.size>(recovery?MAX_RECOVERY_BYTES:MAX_PORTABLE_BYTES)&&(!await window.MozAIArchive?.isBinary(file)||file.size>MAX_RECOVERY_BYTES)){toast('Project exceeds the supported file size limit.');return false}
  if(window.MosaicSourceEditor?.isEditing()){toast('Apply or cancel the current transform before opening a project.');return}
  if([...state.patches.values()].some(p=>p.generating)){toast('Complete the current AI request before opening another project.');return}
  if(!recovery&&(state.master||state.reference)&&!window.confirm('Open this project and replace the current unsaved project?'))return false;
  fileBusy=true;const button=$('openProjectBtn'),old=button.innerHTML;
  button.disabled=true;button.textContent='Opening…';
  const diagnostic=window.MozAIPerformance?.start();
  const staged=[];let installed=false;
  try{
    const data=await readProjectData(file);
    if(data?.format!==MAGIC||data.version!==VERSION||!data.state||!data.premium)
      throw Error('This file is not a supported .moz project.');
    // Only standalone inactive V2 assets with saved previews may be lazy.
    // Fall back to eager decode if durable local storage cannot accept them.
    const deferred=new Map(),disk=window.MosaicDiskCache;
    if(disk?.stageBlob&&window.MozAIProjectLazy){
      for(const item of window.MozAIProjectLazy.plan(data)){
        const entry=data.images[item.imageId];
        if(!entry.sha256)continue; // Legacy V2 uses the full decode validation path.
        const digest=await window.MozAIArchive.checksum(entry.blob);
        if(!digest)continue;
        if(digest!==entry.sha256)throw Error('Project image checksum does not match.');
        try{
          const key=await disk.stageBlob(entry.blob);
          if(key){staged.push(key);deferred.set(item.imageId,{...item,key});}
        }catch{/* Storage pressure must not prevent opening an otherwise valid file. */}
      }
    }
    // Validate all headers and decode required images before replacing the workspace.
    const images=await decodeImages(data.images,{deferred});
    if(deferred.size)for(const [id,source] of data.state.sources.$map){
      const asset=deferred.get(source?.canvas?.$canvas);
      if(asset&&asset.sourceId===id){source.canvas=null;source.canvasDiskKey=asset.key;}
    }
    const saved=unpack(data.state,images),restoredPremium=unpack(data.premium,images);
    const restoredQueue=await reviveQueue(data.queue,images);
    if(!(saved.sources instanceof Map)||!(saved.patches instanceof Map)||!Array.isArray(saved.groups))
      throw Error('Missing Groups or image layers.');
    if(saved.master&&(!saved.master.width||!saved.master.height))
      throw Error('Invalid Master canvas.');
    if(!saved.master&&!saved.reference)throw Error('Project contains no images.');
    window.MosaicObjects?.reset();
    window.MosaicWorkspace?.reset();
    Object.assign(state,{master:null,rawMaster:null,projectMaterials:[],importedMaterials:[]},saved);
    installed=true;
    state.localProjectId=typeof data.localProjectId==='string'&&/^[a-z0-9-]{1,80}$/i.test(data.localProjectId)?data.localProjectId:globalThis.crypto?.randomUUID?.()||null;
    // Existing .moz files remain readable, but old full-scene Harmonize
    // history metadata is not retained in the working project.
    state.sceneVersionHistory=[];
    // Older .moz versions stored a separate identical mask for every
    // appearance Option. Consolidate them on load without changing geometry.
    core.shareSavedOptionMasks?.();
    state.objectCollections=Array.isArray(saved.objectCollections)?saved.objectCollections:[];state.objectSelectionParts=Array.isArray(saved.objectSelectionParts)?saved.objectSelectionParts:[];
    state.selectionPoints=Array.isArray(saved.selectionPoints)?saved.selectionPoints:[];
    state.selectionPaths=Array.isArray(saved.selectionPaths)?saved.selectionPaths:[];
    state.queue=restoredQueue;
    state.busy=false;state.before=false;state.transformDrag=null;state.maskVertexDrag=null;state.maskMoveDrag=null;state.maskEditOnly=Boolean(saved.maskEditOnly);state.selectionTargetPatchId=saved.selectionTargetPatchId||null;state.drawing=false;
    state.lasso=[];state.hoverPoint=null;state.pointerStart=null;
    state.brushTargetId=null;state.hoveredGroupId=null;
    const originalBase=state.reference||state.master;
    if(originalBase){
      const w=saved.baseWorkingSize?.width||state.master?.width||Math.min(2400,originalBase.width);
      const h=saved.baseWorkingSize?.height||state.master?.height||Math.max(1,Math.round(originalBase.height*w/originalBase.width));
      const working=makeCanvas(w,h);
      working.getContext('2d').drawImage(originalBase,0,0,w,h);
      state.reference=originalBase;state.rawBase=originalBase;
      state.master=working;state.rawMaster=null;state.masterIsBase=true;
      state.objectMapLocked=Boolean(state.groups.length)||state.objectMapLocked;
    }
    state.selectionMask=state.selectionMask||(state.selectionGeometry?null:(state.master?makeCanvas(state.master.width,state.master.height):null));
    premium.restoreProjectState(restoredPremium);
    core.restoreOptionThumbnails?.(data.ui?.optionThumbnails);
    restoreUI(saved,data.ui);window.dispatchEvent(new Event('mosaic:projectloaded'));void window.MosaicAccount?.startProject(true,data.analytics?.projectId);void window.MosaicAccount?.track('project_opened');
    if(!recovery)window.MosaicRecovery?.markLoaded?.();
    toast(recovery?'Recovered your temporary workspace from this device.':'Project restored, including Groups, options, selections and Master history.');
    return true;
  }catch(error){toast((recovery?'Recovery failed: ':'Open project failed: ')+error.message);return false}
  finally{if(!installed)for(const key of staged)await window.MosaicDiskCache?.releaseStaged?.(key).catch(()=>{});window.MozAIPerformance?.end('project-open',diagnostic);fileBusy=false;button.disabled=false;button.innerHTML=old}
}
$('saveProjectBtn').addEventListener('click',()=>void saveProject());
$('saveCompactProjectBtn')?.addEventListener('click',()=>void saveProject({compact:true}));
$('openProjectBtn').addEventListener('click',()=>{
  if(!window.MosaicRecovery?.offerRecovery?.())$('projectOpenInput').click();
});
$('projectOpenInput').addEventListener('change',event=>{
  const file=event.target.files?.[0];event.target.value='';
  if(file)void loadProjectFile(file);
});
$('helpBtn').addEventListener('click',()=>{
  if(!$('helpDialog').open)$('helpDialog').showModal();
});
for(const id of ['helpCloseBtn','helpDoneBtn'])$(id).addEventListener('click',()=>$('helpDialog').close());
window.MosaicProjects={saveProject,loadProjectFile,buildProjectData,readProjectMaterials};
