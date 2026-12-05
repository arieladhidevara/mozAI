function summary(generations=[],events=[]){
  const count=operation=>generations.filter(row=>row.operation===operation).length;
  const event=type=>events.filter(row=>row.type===type).length;
  const known=(field)=>generations.filter(row=>row[field]!==null&&row[field]!==undefined&&Number.isFinite(Number(row[field])));
  const tokens=known('total_tokens'),costs=known('estimated_cost_usd');
  const imageRows=generations.filter(g=>String(g.model||'').startsWith('gpt-image-')&&['edit','master','harmonize','object-map'].includes(g.operation));
  const unknownImage=imageRows.filter(g=>g.estimated_cost_usd==null&&g.status!=='pending');
  const upper=generations.filter(g=>g.usage_details?.cost_upper_estimate===1).length;
  return {unknown_cost_records:generations.filter(g=>g.estimated_cost_usd==null&&g.status!=='pending').length,
    unknown_image_cost_records:unknownImage.length,upper_estimate_records:upper,
    response_sessions_new:generations.filter(g=>g.usage_details?.response_phase===1).length,
    response_sessions_reused:imageRows.filter(g=>g.usage_details?.context_reused===1).length,services:[...new Set(generations.map(g=>g.model||g.operation))].map(model=>{const rows=generations.filter(g=>(g.model||g.operation)===model);const durations=rows.filter(g=>Number.isFinite(g.duration_ms));return {model,calls:rows.length,failed:rows.filter(g=>g.status==='failed').length,tokens:rows.some(g=>g.total_tokens!=null)?rows.reduce((n,g)=>n+(g.total_tokens||0),0):null,known_cost:rows.some(g=>g.estimated_cost_usd!=null)?rows.reduce((n,g)=>n+(g.estimated_cost_usd||0),0):null,average_ms:durations.length?Math.round(durations.reduce((n,g)=>n+g.duration_ms,0)/durations.length):null}}),sam3:count('sam3'),chat:count('chat'),analyses:generations.filter(g=>!['edit','master','harmonize','sam3','chat'].includes(g.operation)).length,edits:generations.length,masking:count('edit'),master:count('master'),harmonize:count('harmonize'),
    success:generations.filter(row=>row.status==='success').length,failed:generations.filter(row=>row.status==='failed').length,
    pending:generations.filter(row=>row.status==='pending').length,
    total_tokens:tokens.length?tokens.reduce((sum,row)=>sum+Number(row.total_tokens),0):null,token_records:tokens.length,
    estimated_cost_usd:costs.length?Math.round(costs.reduce((sum,row)=>sum+Number(row.estimated_cost_usd),0)*1e8)/1e8:null,cost_records:costs.length,
    wand:event('wand_used'),auto_create:event('auto_create_used'),mask_edits:event('mask_edited'),
    selections:event('selection_created'),simplified:event('selection_simplified'),exports:event('image_exported')};
}
// Use already-recorded, project-scoped activity; no client clock or schema migration.
function projectSummaries(projects,generations,events){
  const groups=new Map(projects.map(p=>[p.id,{project:p,last:Date.parse(p.created_at),generations:[],events:[]}]));
  for(const [kind,rows] of [['generations',generations],['events',events]])for(const row of rows){
    const group=groups.get(row.project_id);
    if(!group||row.user_id!==group.project.user_id)continue;
    group[kind].push(row);
    const time=Date.parse(row.created_at);
    if(Number.isFinite(time)&&(!Number.isFinite(group.last)||time>group.last))group.last=time;
  }
  return [...groups.values()].map(({project,last,generations,events})=>({...project,last_modified_at:Number.isFinite(last)?new Date(last).toISOString():null,...summary(generations,events)}))
    .sort((a,b)=>(Date.parse(b.last_modified_at)||0)-(Date.parse(a.last_modified_at)||0)||String(a.id).localeCompare(String(b.id)));
}
function analytics(data,{userId=null,projectId=null,now=new Date()}={}){
  const matches=row=>(!userId||row.user_id===userId)&&(!projectId||row.project_id===projectId);
  const generations=data.generations.filter(matches),events=data.events.filter(matches);
  const daily=[];
  for(let days=29;days>=0;days--){
    const date=new Date(now);date.setUTCDate(date.getUTCDate()-days);
    const key=date.toISOString().slice(0,10);
    daily.push({date:key,...summary(generations.filter(row=>row.created_at?.startsWith(key)),events.filter(row=>row.created_at?.startsWith(key)))});
  }
  const users=data.users.filter(user=>!userId||(user.user_id||user.id)===userId).map(user=>{
    const id=user.user_id||user.id;
    return {id,email:user.email,role:user.role,status:user.status,projects:data.projects.filter(row=>row.user_id===id).length,
      ...summary(generations.filter(row=>row.user_id===id),events.filter(row=>row.user_id===id))};
  });
  const result={summary:{...summary(generations,events),users:users.length,projects:data.projects.filter(row=>(!userId||row.user_id===userId)&&(!projectId||row.id===projectId)).length},daily,users};
  if(userId&&!projectId){
    const projects=projectSummaries(data.projects.filter(p=>p.user_id===userId),generations,events);
    result.projects=projects.slice(0,500);
    result.project_list_truncated=projects.length>500;
    result.unassigned_edits=generations.filter(g=>!g.project_id).length;
  }
  return result;
}
module.exports={summary,analytics,projectSummaries};
