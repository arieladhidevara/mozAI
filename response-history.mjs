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

export const validContextToken=t=>typeof t==='string'&&t.length<=700&&/^resp_[A-Za-z0-9_-]+\.[a-f0-9]{64}\.\d+\.[a-f0-9]{64}(?:\.[a-f0-9]{96}(?:\.[a-f0-9]{64})?)?$/.test(t);
const tokenState=t=>t.split('.')[5]||null;
export function cleanContextTokens(tokens,now=Date.now()){
 const unique=new Map();
 for(const token of Array.isArray(tokens)?tokens:[]){
  if(!validContextToken(token)||Number(token.split('.')[2])<=now)continue;
  const key=token.split('.')[1];
  if(!unique.has(key))unique.set(key,token);
 }
 return [...unique.values()];
}
export function rememberContextToken(tokens,token,now=Date.now()){
 return cleanContextTokens([token,...tokens],now);
}
export function contextCandidates(tokens,history,bodyLength=0,now=Date.now()){
 const stateId=history?.stateId||null;
 const relevant=cleanContextTokens(tokens,now).filter(t=>tokenState(t)===stateId);
 // Bound only the HTTP request size, not the stored project history.
 // Reserve headroom for request metadata, UTF-8 prompts and platform limits.
 let budget=Math.max(0,3900000-bodyLength*1.05);
 const selected=[];
 for(const token of relevant){
  const bytes=token.length+3;
  if(bytes>budget)break;
  selected.push(token);budget-=bytes;
 }
 return selected;
}
