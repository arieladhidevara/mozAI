import './app.js';
import './premium.js';
const core=window.MosaicCore,{state,canvas}=core;
const $=id=>document.getElementById(id);
const panel=$('materialsPanel'),viewport=$('viewport'),projectGrid=$('projectMaterialGrid'),library=$('libraryMaterialGrid');
const api='/api/materials';
const imagePath=url=>api+'?image='+encodeURIComponent(url);
const isFlat=asset=>Boolean(asset.reference&&asset.reference!==asset.thumbnail&&!/\/thumbnail\//i.test(asset.reference));
const resolvedAssets=new Map();
async function resolveFlat(asset){
  if(isFlat(asset)&&asset.size)return asset;
  if(!resolvedAssets.has(asset.id))resolvedAssets.set(asset.id,(async()=>{
    const response=await fetch(api+'?asset='+encodeURIComponent(asset.id));const data=await response.json();
    const item=cleanAsset(data.items?.find(x=>x.id===asset.id));
    if(!response.ok||!item||!isFlat(item)){if(isFlat(asset))return asset;throw Error('No flat color texture available for '+asset.title+'.');}
    return item;
  })().catch(error=>{resolvedAssets.delete(asset.id);if(isFlat(asset))return asset;throw error}));
  return resolvedAssets.get(asset.id);
}
const MATERIAL_HOLD_MS=650;
let touchHold=null,heldTile=null;
let loaded=false,requestVersion=0,offset=0,searchTimer=null,drag=null,hover=null,previewImage=null,promptTarget=null,ghost=null,activePointer=null;
const materialDialog=$('materialPreviewDialog'),materialImage=$('materialPreviewImage'),materialStatus=$('materialPreviewStatus');
let previewVersion=0;
async function showMaterialPreview(asset){
  const version=++previewVersion;
  $('materialPreviewTitle').textContent=asset.title;
  materialImage.hidden=true;materialImage.removeAttribute('src');$('materialPreviewSize').textContent='';
  materialStatus.hidden=false;materialStatus.textContent='Loading texture…';
  if(!materialDialog.open)materialDialog.showModal();
  try{
    const item=await resolveFlat(asset);
    if(version!==previewVersion||!materialDialog.open)return;
    const src=imagePath(item.reference);
    await new Promise((resolve,reject)=>{
      const image=new Image();image.onload=resolve;image.onerror=()=>reject(Error('Could not load texture.'));image.src=src;
    });
    if(version!==previewVersion||!materialDialog.open)return;
    materialImage.alt=asset.title+' — flat color texture';materialImage.src=src;
    materialImage.hidden=false;materialStatus.hidden=true;
    $('materialPreviewSize').textContent=item.size?'Real-world texture size: '+item.size.widthM+' × '+item.size.heightM+' m':'Real-world texture size unavailable';
  }catch(error){
    if(version===previewVersion&&materialDialog.open){materialStatus.textContent=error.message;materialStatus.hidden=false;}
  }
}
$('materialPreviewClose').addEventListener('click',()=>materialDialog.close());
materialDialog.addEventListener('click',e=>{
  if(e.target!==materialDialog)return;
  const r=materialDialog.getBoundingClientRect();
  if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)materialDialog.close();
});
materialDialog.addEventListener('close',()=>{previewVersion++;materialImage.removeAttribute('src');materialImage.hidden=true;});
const preview=document.createElement('canvas');preview.id='materialHoverCanvas';preview.className='hidden';$('canvasWrap').append(preview);
function cleanAsset(asset){
  return asset&&typeof asset.id==='string'&&typeof asset.title==='string'&&typeof asset.thumbnail==='string'&&(asset.reference===null||typeof asset.reference==='string')?{id:asset.id,title:asset.title,thumbnail:asset.thumbnail,reference:asset.reference,...(asset.size&&Number.isFinite(asset.size.widthM)&&Number.isFinite(asset.size.heightM)&&asset.size.widthM>0&&asset.size.heightM>0?{size:{widthM:asset.size.widthM,heightM:asset.size.heightM}}:{})}:null;
}
function projectItems(){return Array.isArray(state.projectMaterials)?state.projectMaterials.map(cleanAsset).filter(Boolean):[];}
function importedItems(){return Array.isArray(state.importedMaterials)?state.importedMaterials.map(cleanAsset).filter(Boolean):[];}
function importableAsset(asset){
  const clean=cleanAsset(asset);
  if(!clean||!/^[A-Za-z0-9_-]{1,80}$/.test(clean.id))return null;
  const hosts=new Set(['ambientcg.com','www.ambientcg.com','acg-img.sfo3.cdn.digitaloceanspaces.com','acg-img.sfo3.digitaloceanspaces.com','acg-media.struffelproductions.com','f003.backblazeb2.com','cdn.polyhaven.com','cdn.polyhaven.org','dl.polyhaven.org','dl.polyhaven.com']);
  function safe(url){try{const u=new URL(url);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts.has(u.hostname)&&/\.(jpe?g|png|webp)$/i.test(u.pathname)}catch{return false}}
  if(!safe(clean.thumbnail))return null;
  if(clean.reference&&!safe(clean.reference))clean.reference=null;
  clean.title=clean.title.slice(0,120);
  return clean;
}
const importButton=$('importMaterialsBtn'),importInput=$('importMaterialsInput');
importButton.addEventListener('click',()=>importInput.click());
importInput.addEventListener('change',async()=>{
  const file=importInput.files?.[0];importInput.value='';
  if(!file||importButton.disabled)return;
  const project=state.master,base=state.reference,generation=state.selectionGeneration;
  importButton.disabled=true;importButton.textContent='Importing…';
  try{
    const materials=await window.MosaicProjects.readProjectMaterials(file);
    if(state.master!==project||state.reference!==base||state.selectionGeneration!==generation){core.toast('Project changed; import materials again.');return;}
    const used=new Set([...projectItems(),...importedItems()].map(x=>x.id));
    const incoming=[];
    for(const value of materials){const asset=importableAsset(value);if(asset&&!used.has(asset.id)){used.add(asset.id);incoming.push(asset)}}
    if(!incoming.length){core.toast(materials.length?'No new materials to import.':'This project contains no saved materials.');return;}
    state.importedMaterials=[...incoming,...importedItems()];refreshProject();
    core.toast('Imported '+incoming.length+' material'+(incoming.length===1?'':'s')+'.');
  }catch(error){core.toast('Import materials: '+error.message)}
  finally{importButton.disabled=false;importButton.textContent='＋ Import Materials';}
});
function tile(asset){
  const b=document.createElement('button');b.type='button';b.className='material-tile';b.draggable=true;b.title=asset.title+' — click to preview, drag to apply';b.setAttribute('aria-label',asset.title+' — preview flat texture');
  const img=document.createElement('img');img.loading='lazy';img.alt='';img.draggable=false;img.src=imagePath(asset.thumbnail);
  img.addEventListener('error',()=>{if(img.dataset.fallback)return;img.dataset.fallback='1';img.src=asset.thumbnail;});
  const label=document.createElement('span');label.textContent=asset.title;b.append(img,label);
  const handle=document.createElement('span');handle.className='material-touch-handle';handle.textContent='⤧';handle.setAttribute('aria-hidden','true');b.append(handle);
  // Do not let Safari/Chrome generate their own rectangular snapshot of the tile.
  // A pointer-controlled ghost is rendered independently of the browser drag UI.
  b.draggable=false;
  b.addEventListener('dragstart',e=>{e.preventDefault();e.stopImmediatePropagation()});
  b.addEventListener('contextmenu',e=>{if(e.target.closest('.material-touch-handle')||e.target===img)e.preventDefault()});
  b.addEventListener('pointerdown',e=>{
    if((e.pointerType==='touch'&&window.matchMedia('(max-width:850px)').matches)||e.isPrimary===false||e.pointerType==='mouse'&&e.button!==0||activePointer||touchHold)return;
    // Touching a thumbnail or its handle drags; the name and gaps still scroll.
    if(e.pointerType!=='mouse'&&e.target===label)return;
    e.preventDefault();e.stopPropagation();
    activePointer={id:e.pointerId,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse',started:false,tile:b,asset,img};
    try{b.setPointerCapture(e.pointerId)}catch{}
  });
  // Allow native scrolling until a stationary touch has held the swatch.
  b.addEventListener('touchstart',e=>{
    if(!window.matchMedia('(max-width:850px)').matches||e.touches.length!==1||activePointer||touchHold||e.target===label)return;
    const t=e.changedTouches[0];
    const hold={id:t.identifier,x:t.clientX,y:t.clientY,tile:b,asset,img,started:false,timer:null};
    touchHold=hold;
    hold.timer=setTimeout(()=>{
      if(touchHold!==hold)return;
      hold.started=true;startDrag(asset);heldTile=b;b.classList.add('material-picked-up');
      makeGhost(img,true);document.body.classList.add('material-dragging');
      const point={clientX:hold.x,clientY:hold.y};moveGhost(point,true);updateDrag(pointerTarget(point,true));
    },MATERIAL_HOLD_MS);
  },{passive:true});
  // Keyboard activation and touch taps on the label use the native click;
  // pointer-driven taps are handled on pointerup so Safari's preventDefault
  // behavior cannot swallow the preview. Ignore the subsequent synthetic click.
  b.addEventListener('click',e=>{if(e.detail===0||e.target===label&&window.matchMedia('(pointer:coarse)').matches&&!materialDialog.open)void showMaterialPreview(asset)});
  return b;
}
// Document-level capture handles movement even when a browser does not retain
// capture on the source button (e.g. crossing the scrollable material dock).
document.addEventListener('pointermove',e=>{
  const p=activePointer;if(!p||p.id!==e.pointerId)return;
  if(!p.started){
    if(Math.hypot(e.clientX-p.x,e.clientY-p.y)<4)return;
    p.started=true;startDrag(p.asset);makeGhost(p.img,p.touch);document.body.classList.add('material-dragging');
  }
  e.preventDefault();e.stopImmediatePropagation();moveGhost(e,p.touch);updateDrag(pointerTarget(e,p.touch));
},{capture:true,passive:false});
function endMaterialPointer(e,cancel=false){
  const p=activePointer;if(!p||p.id!==e.pointerId)return;
  activePointer=null;
  if(p.started){e.preventDefault();e.stopImmediatePropagation();}
  if(p.tile.hasPointerCapture?.(e.pointerId))p.tile.releasePointerCapture(e.pointerId);
  if(cancel){clearDrag();return;}
  if(!p.started){
    clearDrag();
    if(Math.hypot(e.clientX-p.x,e.clientY-p.y)<4&&p.tile.contains(pointerTarget(e).target))void showMaterialPreview(p.asset);
    return;
  }
  void completeDrop(pointerTarget(e,p.touch));
}
document.addEventListener('pointerup',e=>endMaterialPointer(e),true);
document.addEventListener('pointercancel',e=>endMaterialPointer(e,true),true);
function cancelTouchHold(){
  if(touchHold)clearTimeout(touchHold.timer);
  touchHold=null;clearDrag();
}
function matchingTouch(e){return touchHold&&Array.from(e.changedTouches).find(t=>t.identifier===touchHold.id)}
document.addEventListener('touchmove',e=>{
  const h=touchHold,t=matchingTouch(e);if(!h||!t)return;
  if(e.touches.length!==1){cancelTouchHold();return}
  if(!h.started){
    if(Math.hypot(t.clientX-h.x,t.clientY-h.y)>9)cancelTouchHold();
    return;
  }
  if(!e.cancelable){cancelTouchHold();return}
  e.preventDefault();e.stopImmediatePropagation();
  moveGhost(t,true);updateDrag(pointerTarget(t,true));
},{capture:true,passive:false});
document.addEventListener('touchend',e=>{
  const h=touchHold,t=matchingTouch(e);if(!h||!t)return;
  clearTimeout(h.timer);touchHold=null;
  if(e.cancelable)e.preventDefault();
  e.stopImmediatePropagation();
  if(h.started){void completeDrop(pointerTarget(t,true));return}
  clearDrag();
  if(Math.hypot(t.clientX-h.x,t.clientY-h.y)<=9)void showMaterialPreview(h.asset);
},{capture:true,passive:false});
document.addEventListener('touchcancel',e=>{if(matchingTouch(e))cancelTouchHold()},{capture:true,passive:true});
document.addEventListener('touchstart',e=>{if(touchHold&&e.touches.length!==1)cancelTouchHold()},{capture:true,passive:true});
function cancelMaterialPointer(){
  cancelTouchHold();
  const p=activePointer;activePointer=null;
  if(p?.tile.hasPointerCapture?.(p.id))p.tile.releasePointerCapture(p.id);
  clearDrag();
}
function refreshProject(){
  const items=projectItems();
  $('projectMaterialSection').hidden=!items.length;
  projectGrid.replaceChildren(...items.map(tile));
  const used=new Set(items.map(x=>x.id)),imported=importedItems().filter(x=>!used.has(x.id));
  $('importedMaterialSection').hidden=!imported.length;
  $('importedMaterialGrid').replaceChildren(...imported.map(tile));
}
function recordUsed(assets){
  const incoming=(assets||[]).map(cleanAsset).filter(Boolean);if(!incoming.length)return;
  const used=new Set(incoming.map(x=>x.id));
  state.projectMaterials=[...new Map(incoming.map(x=>[x.id,x])).values(),...projectItems().filter(x=>!used.has(x.id))];
  state.importedMaterials=importedItems().filter(x=>!used.has(x.id));
  refreshProject();
}
function setTab(material){
  $('inspectorPanel').classList.toggle('material-library-active',material);
  panel.classList.toggle('hidden',!material);
  $('objectsTab').setAttribute('aria-pressed',String(!material));$('materialsTab').setAttribute('aria-pressed',String(material));
  if(material){refreshProject();if(!loaded){loaded=true;void load(false)}}
}
$('objectsTab').addEventListener('click',()=>setTab(false));
$('materialsTab').addEventListener('click',()=>setTab(true));
async function load(more){
  const version=++requestVersion,q=$('materialSearch').value.trim();
  if(!more){offset=0;library.replaceChildren();}
  const start=offset,status=$('materialStatus'),button=$('materialLoadMore');button.classList.add('hidden');status.textContent='Loading materials…';
  try{
    const response=await fetch(api+'?'+new URLSearchParams({q,offset:String(start)}));
    const data=await response.json();if(version!==requestVersion)return;
    if(!response.ok)throw Error(data.error||'Could not load materials');
    const items=(data.items||[]).map(cleanAsset).filter(Boolean);
    library.append(...items.map(tile));offset=Number.isFinite(data.nextOffset)?data.nextOffset:start+24;
    status.textContent=data.partial?'Some materials are temporarily unavailable.':library.childElementCount?'':'No materials found.';
    button.classList.toggle('hidden',!data.hasMore);
  }catch(error){if(version===requestVersion){status.textContent=error.message;button.textContent='Retry';button.classList.remove('hidden');button.dataset.retry='1';}}
}
$('materialSearch').addEventListener('input',()=>{requestVersion++;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{ $('materialLoadMore').textContent='Load more';delete $('materialLoadMore').dataset.retry;void load(false)},250)});
$('materialLoadMore').addEventListener('click',()=>{const b=$('materialLoadMore');const retry=b.dataset.retry;delete b.dataset.retry;b.textContent='Load more';void load(retry?offset>0:true)});
function makeGhost(img,touch=false){
  ghost=document.createElement('img');ghost.alt='';ghost.draggable=false;
  ghost.className='material-drag-ghost'+(touch?' material-drag-ghost-touch':'');ghost.src=img.currentSrc||img.src;
  document.body.append(ghost);return ghost;
}
// Keep touch hit-testing at the center of the smaller sphere, not beneath the finger.
function materialDragPoint(e,touch=false){
  return {x:e.clientX-(touch?12:0),y:e.clientY-(touch?64:0)};
}
function moveGhost(e,touch=false){
  if(!ghost)return;
  const p=materialDragPoint(e,touch),radius=touch?16:24;
  ghost.style.left=(p.x-radius)+'px';ghost.style.top=(p.y-radius)+'px';
}
function startDrag(asset){
  clearDrag();drag=asset;previewImage=new Image();const current=previewImage;
  current.onload=()=>{if(previewImage===current&&drag===asset)drawHover()};
  void resolveFlat(asset).then(item=>{if(drag===asset&&previewImage===current)current.src=imagePath(item.reference)}).catch(()=>{});
}
function pointerTarget(e,touch=false){
  const p=materialDragPoint(e,touch);
  return {target:document.elementFromPoint(p.x,p.y)||document.body,clientX:p.x,clientY:p.y};
}
function clearPreview(){hover=null;preview.classList.add('hidden');if(preview.width)preview.getContext('2d').clearRect(0,0,preview.width,preview.height);}
function setPrompt(form){if(promptTarget===form)return;promptTarget?.classList.remove('material-drop-target');promptTarget=form;promptTarget?.classList.add('material-drop-target');}
function clearDrag(){heldTile?.classList.remove('material-picked-up');heldTile=null;drag=null;previewImage=null;ghost?.remove();ghost=null;document.body.classList.remove('material-dragging');clearPreview();setPrompt(null);}
function targetAt(event){
  const form=event.target.closest?.('.reference-prompt-target');
  if(form&&form.getClientRects().length)return {form};
  if(!viewport.contains(event.target)||!core.canCreateSelection()||window.MosaicSourceEditor?.isEditing())return {};
  const r=core.overlay.getBoundingClientRect(),x=(event.clientX-r.left)/r.width*canvas.width,y=(event.clientY-r.top)/r.height*canvas.height;
  if(!r.width||!r.height||x<0||y<0||x>=canvas.width||y>=canvas.height)return {};
  const group=core.findRegionAt({x,y});
  return group&&!group.objectRemoved&&!group.objectMapBatch&&!group.mergedInto?{group}:{};
}
function drawHover(){
  if(!hover||!drag||!previewImage?.complete||!previewImage.naturalWidth)return;
  const crop=core.groupMaskCrop(hover);if(!crop?.mask)return;
  if(preview.width!==canvas.width||preview.height!==canvas.height){preview.width=canvas.width;preview.height=canvas.height;}
  const c=preview.getContext('2d');c.clearRect(0,0,preview.width,preview.height);c.globalCompositeOperation='source-over';
  const x=crop.x,y=crop.y,w=crop.mask.width,h=crop.mask.height;
  c.drawImage(previewImage,x,y,w,h);
  c.globalCompositeOperation='destination-in';c.drawImage(crop.mask,x,y);c.globalCompositeOperation='source-over';
  preview.classList.remove('hidden');
}
function updateDrag(e){const {form,group}=targetAt(e);setPrompt(form||null);if(group!==hover){clearPreview();hover=group||null;if(hover)drawHover();}return Boolean(form||group);}
async function materialFile(asset){
  asset=await resolveFlat(asset);
  const response=await fetch(imagePath(asset.reference));if(!response.ok)throw Error('Could not load material reference.');
  const blob=await response.blob();if(!/^image\/(jpeg|png|webp)$/.test(blob.type)||!blob.size)throw Error('Invalid material reference.');
  const ext=blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1];
  const file=new File([blob],asset.id+'.'+ext,{type:blob.type});file.mozMaterial=asset;return file;
}
async function completeDrop(e){
  if(!drag)return;
  const asset=drag,{form,group}=targetAt(e),project=state.master,base=state.reference,choice=group&&core.groupChoiceVersion(group),active=group?.active,selection=state.selectionGeneration;
  clearDrag();if(!form&&!group)return;
  try{
    const file=await materialFile(asset);
    if(state.master!==project||state.reference!==base)return;
    if(form){if(selection===state.selectionGeneration&&form.isConnected&&form.getClientRects().length)form.dispatchEvent(new CustomEvent('mosaic:materialreference',{detail:{file}}));return;}
    if(!state.groups.includes(group)||group.active!==active||core.groupChoiceVersion(group)!==choice){core.toast('Object changed; drop the material again.');return;}
    await window.MosaicPremium.applyLibraryMaterial(group,file);
  }catch(error){core.toast(error.message);}
}
window.addEventListener('blur',cancelMaterialPointer);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&(activePointer||touchHold))cancelMaterialPointer()});
window.addEventListener('mosaic:projectloaded',()=>{cancelMaterialPointer();refreshProject()});
window.MosaicMaterials={refreshProject,recordUsed,setTab};
if(window.MosaicMobile?.isMobile())setTab(window.MosaicMobile.active()==='materials');
