import './app.js';
import './premium.js';
const core=window.MosaicCore,{state,canvas}=core;
const $=id=>document.getElementById(id);
const panel=$('materialsPanel'),viewport=$('viewport'),projectGrid=$('projectMaterialGrid'),library=$('libraryMaterialGrid');
const api='/api/materials',mime='application/x-mozai-material';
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
  let touchPointer=null;
  handle.addEventListener('pointerdown',e=>{if(e.pointerType==='mouse')return;e.preventDefault();e.stopPropagation();touchPointer=e.pointerId;handle.setPointerCapture(e.pointerId);startDrag(asset);showTouchGhost(img,e);});
  handle.addEventListener('pointermove',e=>{if(touchPointer!==e.pointerId||!drag)return;e.preventDefault();e.stopPropagation();moveGhost(e);updateDrag(pointerTarget(e));});
  handle.addEventListener('pointerup',e=>{if(touchPointer!==e.pointerId)return;e.preventDefault();e.stopPropagation();touchPointer=null;void completeDrop(pointerTarget(e));});
  handle.addEventListener('pointercancel',()=>{touchPointer=null;clearDrag()});
  handle.addEventListener('lostpointercapture',()=>{if(touchPointer!==null){touchPointer=null;clearDrag()}});
  b.addEventListener('dragstart',e=>{
    startDrag(asset);e.dataTransfer.effectAllowed='copy';e.dataTransfer.setData(mime,asset.id);
    if(img.complete&&img.naturalWidth){const node=makeGhost(img);node.style.left='0px';node.style.top='0px';e.dataTransfer.setDragImage(node,24,24);}
  });
  b.addEventListener('dragend',clearDrag);return b;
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
    library.append(...items.map(tile));offset=start+24;
    status.textContent=library.childElementCount?'':'No materials found.';
    button.classList.toggle('hidden',!data.hasMore);
  }catch(error){if(version===requestVersion){status.textContent=error.message;button.textContent='Retry';button.classList.remove('hidden');button.dataset.retry='1';}}
}
$('materialSearch').addEventListener('input',()=>{requestVersion++;clearTimeout(searchTimer);searchTimer=setTimeout(()=>{ $('materialLoadMore').textContent='Load more';delete $('materialLoadMore').dataset.retry;void load(false)},250)});
$('materialLoadMore').addEventListener('click',()=>{const b=$('materialLoadMore');const retry=b.dataset.retry;delete b.dataset.retry;b.textContent='Load more';void load(retry?offset>0:true)});
function makeGhost(img){
  ghost=document.createElement('canvas');ghost.width=48;ghost.height=48;ghost.className='material-drag-ghost';
  const c=ghost.getContext('2d');c.beginPath();c.arc(24,24,23,0,Math.PI*2);c.clip();c.drawImage(img,0,0,48,48);document.body.append(ghost);return ghost;
}
function moveGhost(e){if(ghost){ghost.style.left=(e.clientX-24)+'px';ghost.style.top=(e.clientY-52)+'px';}}
function showTouchGhost(img,e){if(img.complete&&img.naturalWidth){makeGhost(img);moveGhost(e);}}
function startDrag(asset){
  clearDrag();drag=asset;previewImage=new Image();const current=previewImage;
  current.onload=()=>{if(previewImage===current&&drag===asset)drawHover()};
  void resolveFlat(asset).then(item=>{if(drag===asset&&previewImage===current)current.src=imagePath(item.reference)}).catch(()=>{});
}
function pointerTarget(e){return {target:document.elementFromPoint(e.clientX,e.clientY)||document.body,clientX:e.clientX,clientY:e.clientY};}
function clearPreview(){hover=null;preview.classList.add('hidden');if(preview.width)preview.getContext('2d').clearRect(0,0,preview.width,preview.height);}
function setPrompt(form){if(promptTarget===form)return;promptTarget?.classList.remove('material-drop-target');promptTarget=form;promptTarget?.classList.add('material-drop-target');}
function clearDrag(){drag=null;previewImage=null;ghost?.remove();ghost=null;clearPreview();setPrompt(null);}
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
function onDragOver(e){
  if(!drag)return;
  e.preventDefault();e.stopImmediatePropagation();const valid=updateDrag(e);e.dataTransfer.dropEffect=valid?'copy':'none';
}
function updateDrag(e){const {form,group}=targetAt(e);setPrompt(form||null);if(group!==hover){clearPreview();hover=group||null;if(hover)drawHover();}return Boolean(form||group);}
async function materialFile(asset){
  asset=await resolveFlat(asset);
  const response=await fetch(imagePath(asset.reference));if(!response.ok)throw Error('Could not load material reference.');
  const blob=await response.blob();if(!/^image\/(jpeg|png|webp)$/.test(blob.type)||!blob.size)throw Error('Invalid material reference.');
  const ext=blob.type==='image/jpeg'?'jpg':blob.type.split('/')[1];
  const file=new File([blob],asset.id+'.'+ext,{type:blob.type});file.mozMaterial=asset;return file;
}
async function onDrop(e){
  if(!drag)return;
  e.preventDefault();e.stopImmediatePropagation();return completeDrop(e);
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
document.addEventListener('dragover',onDragOver,true);
document.addEventListener('drop',onDrop,true);
document.addEventListener('dragend',clearDrag,true);
document.addEventListener('dragleave',e=>{if(drag&&!e.relatedTarget){clearPreview();setPrompt(null)}},true);
window.addEventListener('mosaic:projectloaded',()=>{clearDrag();refreshProject()});
window.MosaicMaterials={refreshProject,recordUsed,setTab};
if(window.MosaicMobile?.isMobile())setTab(window.MosaicMobile.active()==='materials');
