// A logical composition is identified by the ordered, active Option graph.
// No click counters, prompts, pending Options or encoded JPEG/PNG enter the key.
// Pixel checks are a separate safety guard for in-place paint, repairs and
// transformations that may retain an Option/source ID.
export function historyDescriptor(groups,patches,excluded,crop){
 const active=[];
 for(const g of groups||[]){
  if(!g.active||excluded?.has(g.id)||g.reconstructionHidden)continue;
  const p=patches.get(g.active);
  if(!p||p.awaitingResult||p.createCleanupPending)continue;
  active.push([g.id,p.id,p.sourceId]);
 }
 return ['mozai-option-history-v1',crop.imageWidth,crop.imageHeight,
  crop.x,crop.y,crop.width,crop.height,active];
}
const hex=buffer=>Array.from(new Uint8Array(buffer),v=>v.toString(16).padStart(2,'0')).join('');
async function digest(value,cryptoImpl){return hex(await cryptoImpl.subtle.digest('SHA-256',value))}
export async function captureHistory(descriptor,frames,cryptoImpl=globalThis.crypto){
 if(!cryptoImpl?.subtle)return null;
 try{
  // Frames are private frozen render inputs, not live project canvases.
  // Hash decoded pixels, including dimensions, not JPEG/PNG container bytes.
  const entries=await Promise.all(['target','base','context','mask'].map(async name=>{
   const frame=frames[name];
   if(!frame||!frame.width||!frame.height)throw Error('Incomplete history frame');
   const data=frame.getContext('2d',{willReadFrequently:true}).getImageData(0,0,frame.width,frame.height).data;
   return [name,{width:frame.width,height:frame.height,pixels:await digest(data,cryptoImpl)}];
  }));
  const guards=Object.fromEntries(entries);
  // The mask identifies the target independently of the newly created option.
  const stateId=await digest(new TextEncoder().encode(JSON.stringify([descriptor,guards.mask])),cryptoImpl);
  return {version:1,stateId,guards};
 }catch{return null} // Never block a paid edit when history capture is unavailable.
}
