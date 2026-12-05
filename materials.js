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
  if(isFlat(asset))return asset;
  if(!resolvedAssets.has(asset.id))resolvedAssets.set(asset.id,(async()=>{
    const response=await fetch(api+'?asset='+encodeURIComponent(asset.id));const data=await response.json();
    const item=cleanAsset(data.items?.find(x=>x.id===asset.id));
    if(!response.ok||!item||!isFlat(item))throw Error('No flat color texture available for '+asset.title+'.');
    return item;
  })().catch(error=>{resolvedAssets.delete(asset.id);throw error}));
  return resolvedAssets.get(asset.id);
}
let loaded=false,requestVersion=0,offset=0,searchTimer=null,drag=null,hover=null,previewImage=null,promptTarget=null,ghost=null;
const preview=document.createElement('canvas');preview.id='materialHoverCanvas';preview.className='hidden';$('canvasWrap').append(preview);
function cleanAsset(asset){
  return asset&&typeof asset.id==='string'&&typeof asset.title==='string'&&typeof asset.thumbnail==='string'&&(asset.reference===null||typeof asset.reference==='string')?{id:asset.id,title:asset.title,thumbnail:asset.thumbnail,reference:asset.reference}:null;
}
function projectItems(){return Array.isArray(state.projectMaterials)?state.projectMaterials.map(cleanAsset).filter(Boolean):[];}
function tile(asset){
  const b=document.createElement('button');b.type='button';b.className='material-tile';b.draggable=true;b.title=asset.title+' — drag onto an object or prompt';
  const img=document.createElement('img');img.loading='lazy';img.alt='';img.draggable=false;img.src=imagePath(asset.thumbnail);
  img.addEventListener('error',()=>{if(img.dataset.fallback)return;img.dataset.fallback='1';img.src=asset.thumbnail;});
  const label=document.createElement('span');label.textContent=asset.title;b.append(img,label);
  const handle=document.createElement('span');handle.className='material-touch-handle';handle.textContent='⤧';handle.setAttribute('aria-hidden','true');b.append(handle);
  // Do not let Safari/Chrome generate their own rectangular snapshot of the tile.
  // A pointer-controlled ghost is rendered independently of the browser drag UI.
  b.draggable=false;
  b.addEventListener('dragstart',e=>{e.preventDefault();e.stopImmediatePropagation()});
  b.addEventListener('contextmenu',e=>{if(e.target.closest('.material-touch-handle')||e.target===img)e.preventDefault()});
  let pointer=null;
  b.addEventListener('pointerdown',e=>{
    if(!e.isPrimary||e.button!==0||pointer)return;
    if(e.pointerType!=='mouse'&&!e.target.closest('.material-touch-handle'))return;
    e.preventDefault();e.stopPropagation();
    pointer={id:e.pointerId,x:e.clientX,y:e.clientY,touch:e.pointerType!=='mouse',started:false};
    b.setPointerCapture(e.pointerId);
  });
  b.addEventListener('pointermove',e=>{
    if(pointer?.id!==e.pointerId)return;
    if(pointer.started&&!drag){pointer=null;return;}
    if(!pointer.started){
      if(Math.hypot(e.clientX-pointer.x,e.clientY-pointer.y)<4)return;
      pointer.started=true;startDrag(asset);makeGhost(img);document.body.classList.add('material-dragging');
    }
    e.preventDefault();e.stopPropagation();moveGhost(e,pointer.touch);updateDrag(pointerTarget(e));
  });
  b.addEventListener('pointerup',e=>{
    if(pointer?.id!==e.pointerId)return;
    const started=pointer.started;pointer=null;
    if(b.hasPointerCapture(e.pointerId))b.releasePointerCapture(e.pointerId);
    if(started){e.preventDefault();e.stopPropagation();void completeDrop(pointerTarget(e))}
  });
  const cancel=e=>{if(pointer?.id!==e.pointerId)return;pointer=null;clearDrag()};
  b.addEventListener('pointercancel',cancel);b.addEventListener('lostpointercapture',cancel);
  return b;
}
function refreshProject(){
  const items=projectItems();
  $('projectMaterialSection').hidden=!items.length;
  projectGrid.replaceChildren(...items.map(tile));
}
function recordUsed(assets){
  const incoming=(assets||[]).map(cleanAsset).filter(Boolean);if(!incoming.length)return;
  const used=new Set(incoming.map(x=>x.id));
  state.projectMaterials=[...new Map(incoming.map(x=>[x.id,x])).values(),...projectItems().filter(x=>!used.has(x.id))];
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
function makeGhost(img){
  ghost=document.createElement('img');ghost.alt='';ghost.draggable=false;
  ghost.className='material-drag-ghost';ghost.src=img.currentSrc||img.src;
  document.body.append(ghost);return ghost;
}
function moveGhost(e,touch=false){if(ghost){ghost.style.left=(e.clientX-24)+'px';ghost.style.top=(e.clientY-(touch?54:24))+'px';}}
function startDrag(asset){
  clearDrag();drag=asset;previewImage=new Image();const current=previewImage;
  current.onload=()=>{if(previewImage===current&&drag===asset)drawHover()};
  void resolveFlat(asset).then(item=>{if(drag===asset&&previewImage===current)current.src=imagePath(item.reference)}).catch(()=>{});
}
function pointerTarget(e){return {target:document.elementFromPoint(e.clientX,e.clientY)||document.body,clientX:e.clientX,clientY:e.clientY};}
function clearPreview(){hover=null;preview.classList.add('hidden');if(preview.width)preview.getContext('2d').clearRect(0,0,preview.width,preview.height);}
function setPrompt(form){if(promptTarget===form)return;promptTarget?.classList.remove('material-drop-target');promptTarget=form;promptTarget?.classList.add('material-drop-target');}
function clearDrag(){drag=null;previewImage=null;ghost?.remove();ghost=null;document.body.classList.remove('material-dragging');clearPreview();setPrompt(null);}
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
window.addEventListener('blur',clearDrag);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&drag)clearDrag()});
window.addEventListener('mosaic:projectloaded',()=>{clearDrag();refreshProject()});
window.MosaicMaterials={refreshProject,recordUsed,setTab};
if(window.MosaicMobile?.isMobile())setTab(window.MosaicMobile.active()==='materials');
