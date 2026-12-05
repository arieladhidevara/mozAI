'use strict';
const store=require('./data-store');
const numeric=value=>Number.isSafeInteger(value)&&value>=0?value:null;
function details(value,depth=0){
  if(depth>3||!value||typeof value!=='object'||Array.isArray(value))return null;
  return Object.fromEntries(Object.entries(value).filter(([key,v])=>/^[a-z_]{1,60}$/.test(key)&&(numeric(v)!==null||v&&typeof v==='object')).map(([key,v])=>[key,numeric(v)??details(v,depth+1)]));
}
function withOperationId(record,usage){
  const id=record?.usage_details?.usage_operation_id;
  return id?{...(usage||{}),usage_operation_id:id}:usage;
}
function tokens(usage,model){
  return require('./model-cost').accountUsage(usage,model);
}
async function measure(req,operation,model,work){
  if(!req?.account)return work();
  let record;const started=Date.now();
  try{record=await store.startGeneration(req.account,{projectId:req.body?.projectId,usageOperationId:req.body?.usageOperationId,operation,model,quality:'low',preserveOriginalGeometry:true})}
  catch{console.error('[mozAI:telemetry_unavailable]',operation)}
  async function finish(values){if(record)try{await store.finishGeneration(req.account,record.id,{duration_ms:Date.now()-started,...values,...(Object.hasOwn(values,'usage_details')?{usage_details:withOperationId(record,values.usage_details)}:{})})}catch{console.error('[mozAI:telemetry_finish_failed]',operation)}}
  try{
    const result=await work();
    let usage=result?.usage,status=result?.providerStatus==='failed'?'failed':'success';
    if(typeof result?.clone==='function'){
      const data=await result.clone().json().catch(()=>({}));usage=data.usage;status=result.ok?'success':'failed';
    }
    await finish({status,...tokens(usage,model),usage_details:details(result?.usageDetails?{...usage,...result.usageDetails}:usage),error_code:status==='failed'?'PROVIDER_HTTP_ERROR':null});return result;
  }catch(error){await finish({status:'failed',error_code:/^[A-Z0-9_]{1,80}$/.test(error.code||'')?error.code:error.name==='AbortError'?'TIMEOUT':'PROVIDER_ERROR'});throw error}
}
function observedFetch(req,operation,model,...args){return measure(req,operation,model,()=>fetch(...args))}
module.exports={measure,observedFetch,tokens,details,withOperationId};
