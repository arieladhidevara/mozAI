'use strict';
// Experimental, explicit admin opt-in. A context anchor holds only the exact
// ordered image inputs, never earlier generated options or edit instructions.
// Saved references are signed and scoped to the authenticated BYOK project.
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const telemetry=require('./provider-telemetry');
const CONTROLLER='gpt-5.4-mini-2026-03-17',TTL=29*86400000,MAX=64;
const ENDPOINT='https://api.openai.com/v1/responses';
const idPattern=/^resp_[A-Za-z0-9_-]{5,200}$/;
function enabled(req){
 return process.env.MOZAI_RESPONSES_API!=='off'&&req.account?.role==='admin'&&req.body?.imageApi==='responses'&&Boolean(req.body?.projectId);
}
// Fingerprint the actual encoded inputs, not the displayed canvas, object ID,
 // bounding box alone, or a similarity threshold. Roles are explicit so moving
 // identical bytes from one input slot to another also invalidates the anchor.
 // Mask remains an active tool argument, NOT another image in the stored root.
function contextParts(p,regional,mode,options){
 const crop=p.crop?['x','y','width','height','imageWidth','imageHeight'].map(k=>p.crop[k]):null;
 const mask=options.mask?.image_url??options.mask?.file_id??null;
 const roles=[
  ['target',mode==='master'?p.base?.url:p.current?.url],
  ['original_base',mode==='master'?null:p.base?.url],
  ['full_context',regional?p.context?.url:null],
  ['placement_guide',p.placementGuide?.url],
  ['markup',p.markup?.url],
  ['active_mask',mask],
  ...p.references.map((image,index)=>['reference_'+index,image.url])
 ];
 const header=['mozai-response-context-v2',mode,Boolean(regional),CONTROLLER,options.model,Boolean(p.createObject),p.editIntent||null,crop];
 const values=roles.map(([role,value])=>[role,value==null?null:createHash('sha256').update(value).digest('hex')]);
 const hash=createHash('sha256').update(JSON.stringify(header));
 for(const pair of values)hash.update(JSON.stringify(pair));
 return {hash:hash.digest('hex'),components:[header,...values.slice(0,6),values.slice(6)]};
}
function hashContext(p,regional,mode,options){return contextParts(p,regional,mode,options).hash}
// State history is used for normal regional edits. Older clients and other
// operations retain the original strict encoded-input path. A history key
// identifies the active Option graph and mask; raw-frame guards detect real
// changes independent of JPEG/PNG re-encoding.
function historyParts(req,p,regional,mode,options){
 const h=req.body?.imageHistory;
 if(!regional||mode!=='edit'||p.createObject||!p.context||!p.crop||!options.mask||h?.version!==1||!/^[a-f0-9]{64}$/.test(h.stateId||''))return null;
 const names=['target','base','context','mask'];
 const objects=[p.current,p.base,p.context,p.mask];
 function dimensions(image){
  // Use the same validated image dimensions as image-provider. Check all
  // actual dimensions rather than trusting a client-supplied frame size.
  return require('./image-provider').dimensions(image);
 }
 for(let i=0;i<names.length;i++){
  const g=h.guards?.[names[i]],d=dimensions(objects[i]);
  if(!g||!d||g.width!==d.w||g.height!==d.h||!/^[a-f0-9]{64}$/.test(g.pixels||''))return null;
 }
 const exact=contextParts(p,regional,mode,options);
 const header=['mozai-option-history-v1',h.stateId,exact.components[0]];
 const role=(name,key)=>[name,h.guards[key]];
 const components=[header,role('target','target'),role('original_base','base'),role('full_context','context'),
  exact.components[4],exact.components[5],role('active_mask','mask'),exact.components[7]];
 return {stateId:h.stateId,components,hash:createHash('sha256').update(JSON.stringify(components)).digest('hex')};
}
// Short keyed fingerprints are for diagnostics only. The full SHA-256 and
// project/account/key signature still decide whether an anchor can be reused.
function diagnosticTag(req,parts){
 return parts.components.map(value=>createHmac('sha256',req.openAiApiKey)
  .update(JSON.stringify(['mozai-context-diagnostic-v1',req.account.id,req.account.environment,req.body.projectId,value]))
  .digest('hex').slice(0,12)).join('');
}
function signature(req,id,hash,expires,tag=null,stateId=null){
 const fields=['mozai-response-anchor-v1',req.account.id,req.account.environment,req.body.projectId,id,hash,expires];
 if(tag!==null)fields.push(tag);
 if(stateId!==null)fields.push(stateId);
 return createHmac('sha256',req.openAiApiKey).update(JSON.stringify(fields)).digest('hex');
}
function sign(req,id,hash,expires=Date.now()+TTL,tag=null,stateId=null){
 return [id,hash,expires,signature(req,id,hash,expires,tag,stateId),...(tag===null?[]:[tag]),...(stateId===null?[]:[stateId])].join('.');
}
function inspect(req,token,now=Date.now()){
 if(typeof token!=='string'||token.length>700)return {reason:4};
 const [id,h,e,mac,tag=null,stateId=null,...rest]=token.split('.'),expires=Number(e);
 if(rest.length||!idPattern.test(id)||!/^[a-f0-9]{64}$/.test(h||'')||!Number.isSafeInteger(expires)||expires>now+TTL||!/^[a-f0-9]{64}$/.test(mac||'')||(tag!==null&&!/^[a-f0-9]{96}$/.test(tag))||(stateId!==null&&(!tag||!/^[a-f0-9]{64}$/.test(stateId))))return {reason:4};
 const expected=signature(req,id,h,expires,tag,stateId);
 if(!timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(expected,'hex')))return {reason:5};
 if(expires<=now)return {reason:3};
 return {reason:0,id,hash:h,expires,tag,stateId,token};
}
function verify(req,token,hash,now=Date.now()){
 const candidate=inspect(req,token,now);
 return candidate.reason===0&&candidate.hash===hash?{id:candidate.id,token}:null;
}
function selectAnchor(req,tokens,parts,tag){
 const candidates=tokens.map(token=>inspect(req,token));
 const match=candidates.find(c=>c.reason===0&&c.stateId===(parts.stateId||null)&&c.hash===parts.hash);
 if(match)return {anchor:{id:match.id,token:sign(req,match.id,parts.hash,match.expires,tag,parts.stateId||null)},reason:0,count:tokens.length,changes:0};
 const valid=candidates.filter(c=>c.reason===0&&c.stateId===(parts.stateId||null));
 if(valid.length){
  // Report differing components against the closest valid previous context.
  // A zero bitmask on legacy candidates means component diagnostics unavailable.
  let best=null;
  for(const c of valid){
   if(!c.tag)continue;
   let mask=0,count=0;
   for(let i=0;i<8;i++)if(c.tag.slice(i*12,i*12+12)!==tag.slice(i*12,i*12+12)){mask|=1<<i;count++}
   if(!best||count<best.count)best={mask,count};
  }
  return {anchor:null,reason:2,count:tokens.length,changes:best?.mask??0};
 }
 return {anchor:null,reason:!tokens.length?(parts.stateId?7:1):candidates.some(c=>c.reason===3)?3:candidates.some(c=>c.reason===5)?5:4,count:tokens.length,changes:0};
}
function imageInputs(p,regional,mode){
 return (mode==='master'?[p.base]:[p.current,p.base,...(regional&&p.context?[p.context]:[]),p.placementGuide,p.markup]).filter(Boolean).concat(p.references).map(x=>x.url);
}
function failure(data,status,message){
 const error=Error(message||String(data?.error?.message||'OpenAI Responses API failed.').slice(0,280));
 error.status=[400,401,403,429].includes(status)?status:502;
 error.code='RESPONSES_IMAGE_FAILED';return error;
}
async function request(req,payload,signal){
 return telemetry.measure(req,'edit-context',CONTROLLER,async()=>{
  const response=await fetch(ENDPOINT,{method:'POST',headers:{Authorization:'Bearer '+req.openAiApiKey,'Content-Type':'application/json'},body:JSON.stringify(payload),signal});
  const data=await response.json().catch(()=>({}));
  return {data,ok:response.ok,statusCode:response.status,usage:data.usage,
   usageDetails:{responses_api:1,response_phase:payload.tools?2:1},providerStatus:response.ok&&data.status!=='failed'?'success':'failed'};
 });
}
function stale(result){
 const e=result.data?.error||{};
 return !result.ok&&[400,404].includes(result.statusCode)&&!result.data?.usage&&
  (e.param==='previous_response_id'||/previous.response.id|previous response.*(?:expired|not found|invalid)/i.test(String(e.message||'')));
}
async function createAnchor(req,images,hash,signal,tag,stateId=null){
 const result=await request(req,{model:CONTROLLER,store:true,reasoning:{effort:'none'},max_output_tokens:32,
  input:[{role:'user',content:[...images.map(image_url=>({type:'input_image',image_url,detail:'high'})),
   {type:'input_text',text:'These ordered images are the fixed reference inputs for a later independent architectural edit. Image 1 is the editable target. Acknowledge with OK only. Do not generate an image or describe the images.'}]}]},signal);
 if(!result.ok||result.data.status!=='completed'||!idPattern.test(result.data.id||''))throw failure(result.data,result.statusCode,'Could not initialize the Responses image context. Use Direct Images mode if your API account does not support stored responses.');
 return {id:result.data.id,token:sign(req,result.data.id,hash,Date.now()+TTL,tag,stateId)};
}
function branchPayload(anchor,prompt,options){
 const tool={type:'image_generation',model:options.model,action:'edit',quality:options.quality,size:options.size,output_format:options.output_format,
 ...(options.background?{background:options.background}:{}),
 ...(options.output_compression!==undefined?{output_compression:options.output_compression}:{}),
 ...(options.mask?{input_image_mask:options.mask}:{})};
 return {model:CONTROLLER,store:false,previous_response_id:anchor.id,reasoning:{effort:'none'},tools:[tool],tool_choice:{type:'image_generation'},
  input:[{role:'user',content:[{type:'input_text',text:'Perform exactly one image edit on Image 1 from the fixed reference context. Use the other images only as specified. Do not revise the design intent or invent previous choices. '+prompt}]}]};
}
async function generate(req,p,regional,mode,options){
 const images=imageInputs(p,regional,mode),parts=historyParts(req,p,regional,mode,options)||contextParts(p,regional,mode,options),hash=parts.hash,tag=diagnosticTag(req,parts);
 const tokens=Array.isArray(req.body.imageContextAnchors)?req.body.imageContextAnchors.slice(0,MAX):[];
 const selected=selectAnchor(req,tokens,parts,tag);
 let anchor=selected.anchor,reused=Boolean(anchor),missReason=selected.reason;
 const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),235000);
 try{
  if(!anchor)anchor=await createAnchor(req,images,hash,ctrl.signal,tag,parts.stateId||null);
  let result=await request(req,branchPayload(anchor,options.prompt,options),ctrl.signal);
  // Rebuild only on an explicitly rejected previous ID, not ambiguous/time-out failures.
  if(stale(result)){
   anchor=await createAnchor(req,images,hash,ctrl.signal,tag,parts.stateId||null);reused=false;missReason=6;
   result=await request(req,branchPayload(anchor,options.prompt,options),ctrl.signal);
  }
  const {usage,source}=require('./responses-image-usage').extract(result.data);
  const pricing=require('./model-cost').usageFromModel(usage,options.model);
  const usageDetails={responses_api:1,image_usage_reported:usage?1:0,image_usage_source:source,context_reused:reused?1:0,
   history_lookup:parts.stateId?1:0,anchor_miss_reason:missReason,anchor_candidates:selected.count,anchor_changed_fields:selected.changes,cache_cost_known:pricing.cache_cost_known?1:0,cost_upper_estimate:pricing.estimated_cost_usd!==null&&!pricing.cache_cost_known?1:0};
  if(!result.ok)throw Object.assign(failure(result.data,result.statusCode),{usage,usageDetails});
  const calls=(result.data.output||[]).filter(x=>x.type==='image_generation_call');
  const call=calls.length===1?calls[0]:null;
  if(!call||call.status!=='completed'||typeof call.result!=='string'||!call.result)throw Object.assign(failure(result.data,502,'Responses API did not return exactly one completed image. No automatic regeneration was attempted.'),{usage,usageDetails});
  // Controller usage is recorded independently; image tool counts come from
  // tool_usage.image_gen or a single explicit per-call image usage record.
  return {image:call.result,mimeType:options.output_format==='png'?'image/png':'image/jpeg',model:options.model,
   usage,imageApi:'responses',imageContextAnchor:anchor.token,contextReused:reused,usageDetails};
 }catch(e){if(e.name==='AbortError')throw Object.assign(Error('Responses image generation timed out. No automatic regeneration was attempted.'),{code:'TIMEOUT',status:504});throw e}
 finally{clearTimeout(timer)}
}
module.exports={enabled,hashContext,contextParts,historyParts,diagnosticTag,selectAnchor,sign,verify,imageInputs,branchPayload,generate,CONTROLLER};
