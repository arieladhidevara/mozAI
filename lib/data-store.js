const fs=require('node:fs/promises');
const path=require('node:path');
const {randomUUID,randomBytes,createHash}=require('node:crypto');
const {AppError,db,rpc}=require('./supabase');
const {hashToken}=require('./accounts');
const namespace=/^[a-z0-9_-]{1,40}$/.test(process.env.MOSAIC_DEV_DATA_NAMESPACE||'')?process.env.MOSAIC_DEV_DATA_NAMESPACE:'';
const DEFAULT_DATA_FILE=path.resolve(__dirname,'../.mosaic-dev',namespace,'data.json');
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const EVENTS=new Set(['session_started','base_uploaded','master_uploaded','project_opened','project_saved','selection_created','image_exported','wand_used','auto_create_used','mask_edited','selection_simplified']);
function createStore(DATA_FILE=DEFAULT_DATA_FILE){
let writes=Promise.resolve();
function isLocal(actor){return actor.auth==='development'&&actor.environment==='development'}
function empty(){return {version:1,users:[],projects:[],events:[],generations:[],benchmarks:[],invitations:[]}}
async function local(actor,fn){
  if(!isLocal(actor))throw new AppError(403,'Local development data is unavailable.');
  const task=writes.then(async()=>{
    let data;try{data=JSON.parse(await fs.readFile(DATA_FILE,'utf8'))}catch(error){if(error.code!=='ENOENT')throw error;data=empty()}
    if(!Array.isArray(data.benchmarks))data.benchmarks=[];
    if(!data.users.some(user=>user.id===actor.id))data.users.push({...actor,created_at:new Date().toISOString()});
    const result=await fn(data);
    await fs.mkdir(path.dirname(DATA_FILE),{recursive:true});const temporary=DATA_FILE+'.'+randomUUID()+'.tmp';
    await fs.writeFile(temporary,JSON.stringify(data),{mode:0o600});await fs.rename(temporary,DATA_FILE);return result;
  });writes=task.catch(()=>{});return task;
}
async function seed(actor){if(isLocal(actor))await local(actor,()=>{});return actor}
function row(actor,values){return {...values,user_id:actor.id,environment:actor.environment}}
async function createProject(actor){
  const project=row(actor,{id:randomUUID(),created_at:new Date().toISOString()});
  if(isLocal(actor))await local(actor,data=>data.projects.push(project));
  else await db('mosaic_projects',{method:'POST',body:project});
  return project;
}
async function ownProject(actor,id){
  if(!id)return null;
  if(!UUID.test(id))throw new AppError(400,'Invalid project identifier.');
  const exists=isLocal(actor)?await local(actor,data=>data.projects.some(p=>p.id===id&&p.user_id===actor.id)):
    (await db(`mosaic_projects?id=eq.${id}&user_id=eq.${actor.id}&environment=eq.${actor.environment}&select=id`))?.length;
  if(!exists)throw new AppError(403,'Project access denied.');return id;
}
async function event(actor,body){
  if(!EVENTS.has(body.type)||!UUID.test(body.id||''))throw new AppError(400,'Invalid activity event.');
  const project=await ownProject(actor,body.projectId);
  const record=row(actor,{id:body.id,type:body.type,project_id:project,created_at:new Date().toISOString()});
  if(isLocal(actor))await local(actor,data=>{
    if(!data.events.some(e=>e.id===record.id))data.events.push(record);
    const user=data.users.find(u=>u.id===actor.id);user.last_active_at=record.created_at;
  });
  else await rpc('mosaic_record_event',{p_id:record.id,p_user_id:actor.id,p_environment:actor.environment,p_project_id:project,p_type:record.type});
  return {recorded:true,id:record.id};
}
// A transport request ID identifies one image call, not the multi-step usage group.
function requestGenerationId(actor,projectId,operation,requestId){
  if(!requestId)return randomUUID();
  if(!UUID.test(requestId))throw new AppError(400,'Invalid generation request ID.','INVALID_REQUEST_ID');
  const bytes=createHash('sha256').update(JSON.stringify(['mozai-generation-v1',actor.id,actor.environment,projectId,operation,requestId])).digest().subarray(0,16);
  bytes[6]=(bytes[6]&15)|64;bytes[8]=(bytes[8]&63)|128;
  const hex=bytes.toString('hex');
  return [hex.slice(0,8),hex.slice(8,12),hex.slice(12,16),hex.slice(16,20),hex.slice(20)].join('-');
}
async function startGeneration(actor,values){
  const projectId=await ownProject(actor,values.projectId);
  const record=row(actor,{id:requestGenerationId(actor,projectId,values.operation,values.requestId),project_id:projectId,operation:values.operation,model:values.model,quality:values.quality,
    preserve_original_geometry:values.preserveOriginalGeometry,status:'pending',created_at:new Date().toISOString(),duration_ms:null,
    input_tokens:null,output_tokens:null,total_tokens:null,estimated_cost_usd:null,error_code:null,
    ...(UUID.test(values.usageOperationId||'')?{usage_details:{usage_operation_id:values.usageOperationId}}:{})});
  const duplicate=()=>new AppError(409,'This generation request was already submitted. Check its result before starting another.','GENERATION_ALREADY_SUBMITTED');
  if(isLocal(actor))await local(actor,data=>{
    if(data.generations.some(g=>g.id===record.id))throw duplicate();
    data.generations.push(record);
  });
  else if(process.env.MOZAI_DISTRIBUTED_LIMITS==='on'){
    const limit=(name)=>{const raw=process.env[name];if(!/^\d{1,5}$/.test(raw||''))return 0;return Number(raw);};
    const reservation=await rpc('mosaic_reserve_generation_v2',{p_record:record,p_max_pending:limit('MOZAI_MAX_PENDING'),p_max_per_minute:limit('MOZAI_MAX_PER_MINUTE')});
    if(reservation==='duplicate')throw duplicate();
    if(reservation==='denied')throw new AppError(403,'Generation access denied.');
    if(reservation==='busy'||reservation==='rate')throw new AppError(429,'Too many active requests. Try again after an existing generation finishes.','GENERATION_LIMIT');
    if(reservation!=='reserved')throw new AppError(503,'Could not reserve generation.','GENERATION_RESERVATION_FAILED');
  }
  else if(values.requestId){
    // Database primary-key conflict is atomic across serverless instances.
    const inserted=await db('mosaic_generations?on_conflict=id',{method:'POST',headers:{Prefer:'resolution=ignore-duplicates,return=representation'},body:record});
    if(!Array.isArray(inserted))throw new AppError(503,'Could not reserve generation.','GENERATION_RESERVATION_FAILED');
    if(!inserted.length)throw duplicate();
  }else await db('mosaic_generations',{method:'POST',body:record});
  return record;
}
// This is a ledger lookup, not a provider-side job poll. Never store images.
async function generationStatus(actor,{projectId=null,operation,requestId}={}){
  if(!['edit','master','harmonize'].includes(operation)||!UUID.test(requestId||''))throw new AppError(400,'Invalid generation request.');
  projectId=await ownProject(actor,projectId);
  const id=requestGenerationId(actor,projectId,operation,requestId);
  const record=isLocal(actor)?await local(actor,data=>data.generations.find(g=>g.id===id&&g.user_id===actor.id&&g.environment===actor.environment)):
    (await db('mosaic_generations?id=eq.'+id+'&user_id=eq.'+actor.id+'&environment=eq.'+actor.environment+'&select=id,status,created_at,duration_ms,error_code,total_tokens,estimated_cost_usd&limit=1'))?.[0];
  if(!record)return {status:'not_found',billingKnown:false};
  const uncertain=record.error_code==='PROVIDER_TIMEOUT_UNCERTAIN'||(record.status==='pending'&&Date.now()-Date.parse(record.created_at)>300000);
  return {generationId:id,status:uncertain?'uncertain':record.status,createdAt:record.created_at,
    durationMs:record.duration_ms??null,totalTokens:record.total_tokens??null,
    estimatedCost:record.estimated_cost_usd??null,billingKnown:record.estimated_cost_usd!=null,
    imageRetained:false};
}
async function finishGeneration(actor,id,values){
  // Only this server-side pipeline can write generation results or token usage.
  if(isLocal(actor))await local(actor,data=>{const g=data.generations.find(g=>g.id===id&&g.user_id===actor.id);if(g)Object.assign(g,values)});
  else await db(`mosaic_generations?id=eq.${id}&user_id=eq.${actor.id}&environment=eq.${actor.environment}`,{method:'PATCH',body:values});
}

async function recordBenchmark(actor,values){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  const {MODELS}=require('./model-cost');
  if(!MODELS.includes(values.model)||!['low','medium','high'].includes(values.quality))throw new AppError(400,'Invalid benchmark metadata.');
  const runId=UUID.test(values.runId||'')?values.runId:randomUUID(),usage=values.usage||{};
  const fields=['input_tokens','image_input_tokens','text_input_tokens','output_tokens','total_tokens'];
  for(const field of fields)if(usage[field]!==null&&usage[field]!==undefined&&(!Number.isSafeInteger(usage[field])||usage[field]<0))throw new AppError(400,'Invalid benchmark usage.');
  const record=row(actor,{
    id:randomUUID(),run_id:runId,model:values.model,quality:values.quality,
    width:values.width,height:values.height,duration_ms:values.durationMs,
    input_tokens:usage.input_tokens??null,image_input_tokens:usage.image_input_tokens??null,
    text_input_tokens:usage.text_input_tokens??null,output_tokens:usage.output_tokens??null,
    total_tokens:usage.total_tokens??null,
    image_input_cost_usd:usage.image_input_cost_usd??null,text_input_cost_usd:usage.text_input_cost_usd??null,
    image_output_cost_usd:usage.image_output_cost_usd??null,estimated_cost_usd:usage.estimated_cost_usd??null,
    created_at:new Date().toISOString()
  });
  if(isLocal(actor))await local(actor,data=>data.benchmarks.push(record));
  else await db('mosaic_benchmarks',{method:'POST',body:record});
  return record.id;
}
async function listBenchmarks(actor){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  if(isLocal(actor))return local(actor,data=>data.benchmarks
    .filter(item=>item.user_id===actor.id&&item.environment===actor.environment)
    .sort((a,b)=>b.created_at.localeCompare(a.created_at)).slice(0,100));
  return db('mosaic_benchmarks?user_id=eq.'+encodeURIComponent(actor.id)+'&environment=eq.'+
    encodeURIComponent(actor.environment)+'&select=id,run_id,model,quality,width,height,duration_ms,input_tokens,image_input_tokens,text_input_tokens,output_tokens,total_tokens,image_input_cost_usd,text_input_cost_usd,image_output_cost_usd,estimated_cost_usd,created_at&order=created_at.desc&limit=100');
}
async function demoCredits(actor){
  const policy=require('../demo-credits');
  let used;
  if(isLocal(actor))used=await local(actor,data=>data.generations.filter(g=>g.user_id===actor.id&&g.environment===actor.environment&&g.status==='success'&&['master','edit','harmonize','object-map'].includes(g.operation)).reduce((sum,g)=>sum+(policy.costs[g.quality]||0),0));
  else{
    const counts=await Promise.all(Object.entries(policy.costs).map(async([quality,cost])=>{
      const result=await db(`mosaic_generations?user_id=eq.${encodeURIComponent(actor.id)}&environment=eq.${actor.environment}&status=eq.success&operation=in.(master,edit,harmonize,object-map)&quality=eq.${quality}&select=id&limit=1`,{method:'HEAD',headers:{Prefer:'count=exact'},count:true});
      return result.count*cost;
    }));used=counts.reduce((sum,n)=>sum+n,0);
  }
  return {kind:'demo',version:policy.version,initial:policy.initial,used,remaining:Math.max(0,policy.initial-used),costs:policy.costs,openaiBalance:null};
}
function overview(data){
  const succeeded=data.generations.filter(g=>g.status==='success'),failed=data.generations.filter(g=>g.status==='failed');
  const known=data.generations.filter(g=>g.total_tokens!==null);
  return {users:data.users.length,projects:data.projects.length,generations:data.generations.length,exports:data.events.filter(e=>e.type==='image_exported').length,
    successful_generations:succeeded.length,failed_generations:failed.length,total_tokens:known.length?known.reduce((sum,g)=>sum+g.total_tokens,0):null,
    usage_records:known.length,average_duration_ms:succeeded.length?Math.round(succeeded.reduce((sum,g)=>sum+g.duration_ms,0)/succeeded.length):null};
}
async function adminList(actor,kind,page=1){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  if(kind==='analytics')return adminAnalytics(actor);
  const start=(page-1)*50;
  const fields={users:'user_id,email,role,status,environment,created_at,last_active_at',invitations:'id,label,email,max_uses,redemption_count,expires_at,revoked_at,environment,created_at',
    events:'id,user_id,project_id,type,environment,created_at',generations:'id,user_id,project_id,operation,model,quality,preserve_original_geometry,status,duration_ms,input_tokens,output_tokens,total_tokens,estimated_cost_usd,usage_details,error_code,environment,created_at'};
  if(kind!=='overview'&&!fields[kind])throw new AppError(400,'Unknown admin view.');
  if(isLocal(actor))return local(actor,data=>{
    if(kind==='overview')return overview(data);
    const all=[...data[kind]].reverse();return {rows:all.slice(start,start+50).map(item=>{const {token_hash,...safe}=item;return safe}),hasMore:all.length>start+50,page};
  });
  if(kind==='overview')return rpc('mosaic_admin_overview',{p_environment:actor.environment});
  const table=kind==='users'?'mosaic_members':'mosaic_'+kind;
  const rows=await db(`${table}?environment=eq.${actor.environment}&select=${fields[kind]}&order=created_at.desc&offset=${start}&limit=51`);
  return {rows:rows.slice(0,50),hasMore:rows.length>50,page};
}
async function createInvitation(actor,body){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  const days=Number(body.days??7),maxUses=Number(body.maxUses??1),email=String(body.email||'').trim().toLowerCase();
  if(!Number.isInteger(days)||days<1||days>30||!Number.isInteger(maxUses)||maxUses<1||maxUses>100||email.length>254||(email&&!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)))throw new AppError(400,'Invalid invitation settings.');
  const token=randomBytes(32).toString('base64url'),record={id:randomUUID(),created_by:actor.id,environment:actor.environment,token_hash:hashToken(token),
    label:String(body.label||'').trim().slice(0,64),email:email||null,max_uses:maxUses,redemption_count:0,created_at:new Date().toISOString(),
    expires_at:new Date(Date.now()+days*86400000).toISOString(),revoked_at:null};
  if(isLocal(actor))await local(actor,data=>data.invitations.push(record));else await db('mosaic_invitations',{method:'POST',body:record});
  const {token_hash,...safe}=record;return {invitation:safe,token};
}
async function revokeInvitation(actor,id){
  if(actor.role!=='admin'||!UUID.test(id||''))throw new AppError(400,'Invalid invitation.');
  const values={revoked_at:new Date().toISOString()};
  if(isLocal(actor))await local(actor,data=>{const item=data.invitations.find(i=>i.id===id);if(item)Object.assign(item,values)});
  else await db(`mosaic_invitations?id=eq.${id}&environment=eq.${actor.environment}`,{method:'PATCH',body:values});
  return {revoked:true};
}
async function reset(actor){
  if(!isLocal(actor))throw new AppError(403,'Reset is available only for local development data.');
  await local(actor,data=>Object.assign(data,empty()));await seed(actor);return {reset:true};
}

function generationSummary(records){
  return require('./admin-analytics').summary(records);
}
async function adminAnalytics(actor,{userId=null,projectId=null}={}){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  if((userId&&!UUID.test(userId))||(projectId&&!UUID.test(projectId)))throw new AppError(400,'Invalid analytics scope.');
  if(isLocal(actor))return local(actor,data=>require('./admin-analytics').analytics({
    users:data.users.filter(row=>row.environment===actor.environment),projects:data.projects.filter(row=>row.environment===actor.environment),
    generations:data.generations.filter(row=>row.environment===actor.environment),events:data.events.filter(row=>row.environment===actor.environment)
  },{userId,projectId}));
  // Aggregate the ledger in one shared implementation, including supporting providers.
  // A rolling deployment can serve the new UI before the analytics migration.
  // Read existing metadata so the admin portal remains available in that window.
  let truncated=false;
  const read=async(table,fields,projectColumn=null)=>{
    const rows=[],userScope=userId?'&user_id=eq.'+userId:'',projectScope=projectId&&projectColumn?'&'+projectColumn+'=eq.'+projectId:'';
    const key=table==='mosaic_members'?'user_id':'id';
    let cursor='';
    for(let page=0;page<10;page++){
      const batch=await db(table+'?environment=eq.'+actor.environment+userScope+projectScope+'&select='+fields+'&order=created_at.desc,'+key+'.asc&limit=1000'+cursor);
      rows.push(...batch);if(batch.length<1000)return rows;
      const last=batch.at(-1);
      if(!last?.created_at||!UUID.test(last[key]||'')){truncated=true;return rows;}
      const date=encodeURIComponent(last.created_at);
      cursor='&or=(created_at.lt.'+date+',and(created_at.eq.'+date+','+key+'.gt.'+last[key]+'))';
    }
    truncated=true;return rows;
  };
  const [users,projects,generations,events]=await Promise.all([
    read('mosaic_members','user_id,email,role,status,created_at,last_active_at'),read('mosaic_projects','id,user_id,created_at','id'),
    read('mosaic_generations','id,user_id,project_id,operation,model,status,duration_ms,total_tokens,estimated_cost_usd,usage_details,created_at','project_id'),
    read('mosaic_events','id,user_id,project_id,type,created_at','project_id')
  ]);
  const result=require('./admin-analytics').analytics({users,projects,generations,events},{userId,projectId});
  // Exact SQL totals on a large ledger. Grouped historical attribution remains
  // explicitly partial if the compatibility reader reaches its safety budget.
  if(truncated){
    try{
      const totals=await rpc('mosaic_usage_totals_v2',{p_environment:actor.environment,p_user_id:userId,p_project_id:projectId});
      if(totals&&Number.isInteger(totals.edits)) {
        result.summary={...result.summary,...totals};
        result.summary_exact=true;
      }
    }catch{/* Older deployments retain their explicitly truncated report. */}
  }
  return {...result,migration_required:false,truncated};
}
async function adminDetail(actor,kind,id){
  if(actor.role!=='admin')throw new AppError(403,'Administrator access is required.');
  if(!UUID.test(id||''))throw new AppError(400,'Invalid user or project identifier.');
  const env=actor.environment;
  if(kind==='user'){
    const user=isLocal(actor)?(await local(actor,data=>data.users.find(u=>u.id===id&&u.environment===env))):
      (await db('mosaic_members?user_id=eq.'+id+'&environment=eq.'+env+'&select=user_id,email,role,status,environment,created_at,last_active_at&limit=1'))?.[0];
    if(!user)throw new AppError(404,'User not found.');
    const usage=await adminAnalytics(actor,{userId:id});
    return {user,summary:usage.summary,daily:usage.daily,averages:usage.averages,migration_required:usage.migration_required,projects:usage.projects||[],
      truncated:usage.truncated||usage.project_list_truncated||false,unassigned_edits:usage.unassigned_edits||0};
  }
  if(kind==='project'){
    const project=isLocal(actor)?(await local(actor,data=>data.projects.find(p=>p.id===id&&p.environment===env))):
      (await db('mosaic_projects?id=eq.'+id+'&environment=eq.'+env+'&select=id,user_id,environment,created_at&limit=1'))?.[0];
    if(!project)throw new AppError(404,'Project not found.');
    const generations=isLocal(actor)?await local(actor,data=>data.generations.filter(g=>g.project_id===id&&g.environment===env)):
      await db('mosaic_generations?project_id=eq.'+id+'&environment=eq.'+env+'&select=id,user_id,project_id,operation,model,quality,status,duration_ms,input_tokens,output_tokens,total_tokens,estimated_cost_usd,usage_details,created_at&order=created_at.desc&limit=1001');
    const user=isLocal(actor)?(await local(actor,data=>data.users.find(u=>u.id===project.user_id&&u.environment===env))):
      (await db('mosaic_members?user_id=eq.'+project.user_id+'&environment=eq.'+env+'&select=user_id,email&limit=1'))?.[0];
    const ordered=[...generations].sort((a,b)=>String(b.created_at).localeCompare(String(a.created_at)));
    const groups=require('./admin-analytics').operationGroups(ordered.slice(0,1000));
    const usage=await adminAnalytics(actor,{userId:project.user_id,projectId:id});
    return {project,user,summary:usage.summary,daily:usage.daily,averages:usage.averages,migration_required:usage.migration_required,generations:ordered.slice(0,1000),operation_groups:groups,truncated:usage.truncated||ordered.length>1000};
  }
  throw new AppError(400,'Unknown admin detail.');
}
return {DATA_FILE,UUID,EVENTS,seed,createProject,ownProject,event,startGeneration,finishGeneration,generationStatus,recordBenchmark,listBenchmarks,demoCredits,adminList,adminDetail,adminAnalytics,createInvitation,revokeInvitation,reset,overview,generationSummary};
}
module.exports={...createStore(),createStore};
