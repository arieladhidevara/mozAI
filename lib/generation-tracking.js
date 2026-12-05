const store=require('./data-store');
function usageFrom(value,model='gpt-image-2.6-sunburst'){
  return require('./model-cost').accountUsage(value,model);
}
async function trackGeneration(req,operation,generate){
  const body=req.body||{},quality=operation==='master'?'high':body.quality??(operation==='edit'?'medium':'high');
  if(!['low','medium','high'].includes(quality))throw new (require('./supabase').AppError)(400,'Quality must be low, medium or high.');
  const record=await store.startGeneration(req.account,{
    projectId:body.projectId,usageOperationId:body.usageOperationId,requestId:body.requestId,operation,model:'gpt-image-2.6-sunburst',quality,
    preserveOriginalGeometry:true
  });
  const started=Date.now();
  try{
    const result=await generate();let recorded=true;
    try{await store.finishGeneration(req.account,record.id,{status:'success',duration_ms:Date.now()-started,...usageFrom(result.usage,result.model),usage_details:require('./provider-telemetry').withOperationId(record,require('./provider-telemetry').details(result.usageDetails?{...result.usage,...result.usageDetails}:result.usage))})}
    catch{recorded=false;console.error('[mozAI:usage_write_failed]',record.id)}
    return {...result,generationId:record.id,usageRecorded:recorded};
  }catch(error){
    const status=Number.isInteger(error.status)&&error.status>=400&&error.status<=599?error.status:500;
    const code=error.name==='AbortError'?'TIMEOUT':String(error.code||'GENERATION_FAILED').replace(/[^A-Z0-9_]/gi,'').slice(0,32)||'GENERATION_FAILED';
    // Never record user email, image data, prompt, credentials, or raw provider error text.
    console.error('[mozAI:generation_failed]',JSON.stringify({operation,status,code,durationMs:Date.now()-started}));
    try{await store.finishGeneration(req.account,record.id,{status:'failed',duration_ms:Date.now()-started,error_code:code,...((error.usage||error.usageDetails)?{...usageFrom(error.usage),usage_details:require('./provider-telemetry').withOperationId(record,require('./provider-telemetry').details({...error.usage,...error.usageDetails}))}:{})})}catch{console.error('[mozAI:usage_write_failed]',record.id)}
    throw error;
  }
}
module.exports={trackGeneration,usageFrom};
