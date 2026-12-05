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
// One group per user action, with exact IDs for new requests. For historical
// rows, only infer contiguous naming/context/edit sequences within two minutes.
function operationGroups(rows){
  const scopes=new Map(),exact=new Map(),groups=[];
  const stamp=r=>Date.parse(r.created_at)||0;
  const primary=new Set(['edit','master','harmonize']);
  const order=(a,b)=>stamp(a)-stamp(b)||String(a.id).localeCompare(String(b.id));
  function finish(calls,link){
    calls.sort(order);
    const root=calls.find(r=>primary.has(r.operation))||calls[0];
    const totals=summary(calls);
    const knownDuration=calls.filter(r=>Number.isFinite(r.duration_ms));
    const cached=calls.map(r=>{const d=r.usage_details||{};return d.input_tokens_details?.cached_tokens??d.cached_tokens??(Number.isSafeInteger(d.input_tokens_details?.cached_image_tokens)&&Number.isSafeInteger(d.input_tokens_details?.cached_text_tokens)?d.input_tokens_details.cached_image_tokens+d.input_tokens_details.cached_text_tokens:null)}).filter(Number.isFinite);
    groups.push({operation:root.operation,created_at:root.created_at,quality:root.quality,status:root.status,link,calls,...totals,
      duration_ms:knownDuration.length?knownDuration.reduce((n,r)=>n+r.duration_ms,0):null,
      cached_tokens:cached.length?cached.reduce((n,v)=>n+v,0):null});
  }
  for(const row of rows){
    const scope=JSON.stringify([row.user_id??null,row.project_id??null]);
    const id=row.usage_details?.usage_operation_id;
    if(typeof id==='string'&&/^[0-9a-f-]{36}$/i.test(id)){
      const key=JSON.stringify([scope,id]);if(!exact.has(key))exact.set(key,[]);exact.get(key).push(row);
    }else{
      if(!scopes.has(scope))scopes.set(scope,[]);scopes.get(scope).push(row);
    }
  }
  for(const calls of exact.values()){
    // Never combine two independent image edits even if a malformed client reused an ID.
    if(calls.filter(r=>primary.has(r.operation)).length>1){for(const row of calls)finish([row],'unlinked');}
    else finish(calls,'linked');
  }
  for(const list of scopes.values()){
    list.sort(order);
    let pending=[];
    function flush(){for(const row of pending)finish([row],'unlinked');pending=[]}
    for(const row of list){
      if(['option-name','edit-context'].includes(row.operation)&&row.project_id){pending.push(row);continue;}
      if(row.operation==='edit'&&pending.length&&pending.length<=2&&pending.at(-1).operation==='edit-context'&&new Set(pending.map(r=>r.operation)).size===pending.length&&stamp(row)-stamp(pending[0])<=120000&&pending.every(r=>stamp(r)>0)&&stamp(row)>0){
        finish([...pending,row],'historical');pending=[];
      }else{flush();finish([row],'unlinked');}
    }
    flush();
  }
  return groups.sort((a,b)=>stamp(b)-stamp(a));
}
function usageAverages(projects,users,generations,events){
  const groups=operationGroups(generations);
  const masks=groups.filter(g=>g.operation==='edit');
  const linkedProjects=new Set(projects.map(p=>p.id));
  const projectRows=generations.filter(r=>linkedProjects.has(r.project_id));
  const projectEvents=events.filter(r=>linkedProjects.has(r.project_id));
  const userIds=new Set(users.map(u=>u.user_id||u.id));
  const userRows=generations.filter(r=>userIds.has(r.user_id)),userEvents=events.filter(r=>userIds.has(r.user_id));
  const ratio=(n,d)=>n==null||!d?null:n/d;
  function average(rows,evts,count){
    const s=summary(rows,evts);
    return {count,cost:ratio(s.estimated_cost_usd,count),unknown_cost_records:s.unknown_cost_records,known_cost_records:s.cost_records,pending:s.pending,
      tokens:ratio(s.total_tokens,count),calls:ratio(s.edits,count),masking:ratio(s.masking,count),harmonize:ratio(s.harmonize,count),master:ratio(s.master,count),
      sam3:ratio(s.sam3,count),chat:ratio(s.chat,count),analyses:ratio(s.analyses,count),wand:ratio(s.wand,count),auto_create:ratio(s.auto_create,count),mask_edits:ratio(s.mask_edits,count),exports:ratio(s.exports,count)};
  }
  const maskCalls=masks.flatMap(g=>g.calls);
  return {mask:{...average(maskCalls,[],masks.length),historical_groups:masks.filter(g=>g.link==='historical').length,unlinked_groups:masks.filter(g=>g.link==='unlinked').length},
    project:average(projectRows,projectEvents,projects.length),
    user:{...average(userRows,userEvents,users.length),projects:ratio(projects.filter(p=>userIds.has(p.user_id)).length,users.length)}};
}
function analytics(data,{userId=null,projectId=null,now=new Date()}={}){
  const matches=row=>(!userId||row.user_id===userId)&&(!projectId||row.project_id===projectId);
  const generations=data.generations.filter(matches),events=data.events.filter(matches);
  const index=(rows,key)=>{const map=new Map();for(const row of rows){const id=key(row);if(!map.has(id))map.set(id,[]);map.get(id).push(row);}return map;};
  const gDay=index(generations,r=>r.created_at?.slice(0,10)),eDay=index(events,r=>r.created_at?.slice(0,10));
  const gUser=index(generations,r=>r.user_id),eUser=index(events,r=>r.user_id);
  const daily=[];
  for(let days=29;days>=0;days--){
    const date=new Date(now);date.setUTCDate(date.getUTCDate()-days);
    const key=date.toISOString().slice(0,10);
    daily.push({date:key,...summary(gDay.get(key)||[],eDay.get(key)||[])});
  }
  const scopeProjects=data.projects.filter(p=>(!userId||p.user_id===userId)&&(!projectId||p.id===projectId));
  const scopeUsers=data.users.filter(u=>!userId||(u.user_id||u.id)===userId);
  const pUser=index(scopeProjects,p=>p.user_id);
  const users=scopeUsers.map(user=>{
    const id=user.user_id||user.id;
    const g=gUser.get(id)||[],e=eUser.get(id)||[];
    const latest=[user.last_active_at,user.created_at,...g.map(r=>r.created_at),...e.map(r=>r.created_at)].map(Date.parse).filter(Number.isFinite);
    return {id,email:user.email,role:user.role,status:user.status,last_active_at:latest.length?new Date(Math.max(...latest)).toISOString():null,projects:(pUser.get(id)||[]).length,
      ...summary(g,e)};
  });
  const result={summary:{...summary(generations,events),users:users.length,projects:data.projects.filter(row=>(!userId||row.user_id===userId)&&(!projectId||row.id===projectId)).length},daily,users};
  result.averages=usageAverages(scopeProjects,scopeUsers,generations,events);
  if(!projectId){
    const projects=projectSummaries(scopeProjects,generations,events);
    const emails=new Map(users.map(u=>[u.id,u.email]));
    result.projects=projects.slice(0,500).map(p=>{const {services,...compact}=p;return {...compact,user_email:emails.get(p.user_id)||null}});
    result.project_list_truncated=projects.length>500;
    result.unassigned_edits=generations.filter(g=>!g.project_id).length;
  }
  return result;
}
module.exports={summary,analytics,projectSummaries,operationGroups,usageAverages};
