const account=window.MosaicAccount,$=id=>document.getElementById(id);
let view='overview',page=1,more=false,loading=0,detailId=null;
const titles={overview:'Overview',users:'Users',projects:'Projects',invitations:'Invitations',generations:'BYOK usage',events:'Activity',benchmark:'Object ID Lab',user:'User projects',project:'Project usage'};
function element(tag,text,className){const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(className)e.className=className;return e}
function invitationForm(host){
  const form=element('form',undefined,'invite-form');
  for(const [name,title,type,value] of [['label','Label','text',''],['email','Email (optional)','email',''],['days','Expires in days','number','7'],['maxUses','Maximum uses','number','1']]){
    const label=element('label',title),input=element('input');input.name=name;input.type=type;input.value=value;input.maxLength=name==='email'?254:64;
    if(type==='number'){input.min='1';input.max=name==='days'?'30':'100';input.required=true}label.append(input);form.append(label);
  }
  const submit=element('button','Create invitation','btn btn-premium');submit.type='submit';form.append(submit);host.append(form);
  form.onsubmit=async event=>{
    event.preventDefault();submit.disabled=true;
    try{
      const values=Object.fromEntries(new FormData(form)),result=await account.request('/api/admin',{method:'POST',body:{action:'invite',...values}});
      const box=element('div',undefined,'invitation-link'),input=element('input');input.readOnly=true;input.value=location.origin+'/#invite='+result.token;input.setAttribute('aria-label','New invitation link');
      const copy=element('button','Copy link','btn btn-outline');copy.type='button';copy.onclick=async()=>{try{await navigator.clipboard.writeText(input.value);copy.textContent='Copied'}catch{input.select()}};box.append(input,copy);
      const status=result.delivery?.status;
      const note=status==='sent'
        ?'Invitation email submitted to '+values.email+'. The link is shown only once.'
        :status==='not_requested'
          ?'No email specified. Copy and share this link now. It is shown only once.'
          :'Email was not sent. Copy and share this link manually. It is shown only once.';
      await load();$('adminContent').prepend(box,element('p',note,'usage-note'));
    }catch(error){$('adminError').textContent=error.message}finally{submit.disabled=false}
  };
}
function table(host,rows){
  if(!rows.length){host.append(element('p','No records in this environment yet.','admin-empty'));return}
  const fields=Object.keys(rows[0]).filter(key=>!key.startsWith('_')),wrap=element('div',undefined,'admin-table-wrap'),t=element('table'),head=element('thead'),header=element('tr'),body=element('tbody');
  fields.forEach(key=>{const th=element('th',key==='last_modified'?'Last Modified':key.replaceAll('_',' '));header.append(th)});if(['users','user','projects','invitations'].includes(view))header.append(element('th','Action'));head.append(header);
  for(const row of rows){
    const tr=element('tr');for(const key of fields){let value=row[key];if(value===null||value===undefined)value='—';else if(typeof value==='boolean')value=value?'On':'Off';const cell=element('td',String(value));if(row._details)cell.title=row._details;tr.append(cell)}
    if(view==='users'||view==='user'||view==='projects'){
      const td=element('td'),button=element('button',view==='users'?'View projects':'View usage','btn btn-outline compact');
      button.onclick=()=>{view=view==='users'?'user':'project';detailId=view==='user'?(row._id||row.user_id||row.id):row.id;page=1;void load()};
      td.append(button);tr.append(td);
    }
    if(view==='invitations'){
      const td=element('td'),button=element('button',row.revoked_at?'Revoked':'Revoke','btn btn-quiet compact');button.disabled=Boolean(row.revoked_at);
      button.onclick=async()=>{try{await account.request('/api/admin',{method:'POST',body:{action:'revoke',id:row.id}});await load()}catch(error){$('adminError').textContent=error.message}};td.append(button);tr.append(td);
    }
    body.append(tr);
    if(row._children?.length){
      const children=row._children.map(child=>{const r=element('tr',undefined,'admin-operation-child');r.hidden=true;for(const key of fields){const td=element('td',String(child[key]??'—'));if(child._details)td.title=child._details;r.append(td)}return r});
      const action=tr.cells[fields.indexOf('action')],toggle=element('button','▸ '+row.action,'btn btn-quiet compact admin-operation-toggle');toggle.type='button';toggle.setAttribute('aria-expanded','false');action.replaceChildren(toggle);
      toggle.onclick=()=>{const open=toggle.getAttribute('aria-expanded')!=='true';toggle.setAttribute('aria-expanded',String(open));toggle.textContent=(open?'▾ ':'▸ ')+row.action;for(const r of children)r.hidden=!open};body.append(...children);
    }
  }
  t.append(head,body);wrap.append(t);host.append(wrap);
}

const prettyNumber=value=>value===null||value===undefined?'—':Number(value).toLocaleString('en-US');
const prettyMoney=value=>value===null||value===undefined?'—':'$'+Number(value).toFixed(5);
function costSummary(row){
 const amount=prettyMoney(row.estimated_cost_usd),unknown=row.unknown_cost_records||0,upper=row.upper_estimate_records||0;
 return amount+(unknown?' + unknown ('+unknown+')':'')+(upper?' · '+upper+' no-cache estimates':'');
}
// Keep provider timestamps in UTC in storage. Render table timestamps in the
// viewer's browser time zone, including automatic daylight-saving changes.
function localTime(value,timeZone=Intl.DateTimeFormat().resolvedOptions().timeZone){
 if(value==null||value==='')return '—';
 const date=new Date(value);
 if(!Number.isFinite(date.getTime()))return '—';
 return new Intl.DateTimeFormat('en-US',{timeZone,month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit',second:'2-digit',hour12:true,timeZoneName:'short'}).format(date);
}
function usageRow(g){
 const d=g.usage_details||{},response=d.responses_api===1,phase=d.response_phase;
 const operation=phase===1?'Response anchor':phase===2?'Response branch':
   ({edit:'Masking',master:'Master',harmonize:'Harmonize',sam3:'SAM3',chat:'AI chat','object-map':'Object map'})[g.operation]||g.operation;
 const oldController=g.operation==='edit-context'&&String(g.model).startsWith('gpt-5.4-mini');
 const image=String(g.model||'').startsWith('gpt-image-');

 const cached=d.input_tokens_details?.cached_tokens??d.cached_tokens??(Number.isSafeInteger(d.input_tokens_details?.cached_image_tokens)&&Number.isSafeInteger(d.input_tokens_details?.cached_text_tokens)?d.input_tokens_details.cached_image_tokens+d.input_tokens_details.cached_text_tokens:null);
 const type=oldController&&!phase?'Response controller (legacy)':operation;
 const api=response||oldController?'Responses (historical)':image?'Direct':'—';
 const usage=prettyNumber(g.total_tokens);
 const cost=g.estimated_cost_usd==null?'Unreported':prettyMoney(g.estimated_cost_usd)+(d.cost_upper_estimate===1?' (standard rates)':'');
 return {time:localTime(g.created_at),action:type+(g.status&&g.status!=='success'?' · '+g.status:'')+(image&&g.quality?' · '+g.quality:''),
  model:g.model,api,
  tokens:usage,cached:prettyNumber(cached),estimated_cost:cost,
  duration:g.duration_ms==null?'—':(g.duration_ms/1000).toFixed(2)+'s',
  _details:'Status: '+(g.status||'—')+' | Input: '+prettyNumber(g.input_tokens)+' | Output: '+prettyNumber(g.output_tokens)+' | Cached: '+prettyNumber(cached)+' | Cost basis: '+(g.estimated_cost_usd==null?'Unreported':d.cost_upper_estimate===1?'Standard rates; cache unknown':'Reported usage estimate')};
}
function operationRow(group){
  const label=({edit:'Masking',master:'Master',harmonize:'Harmonize',sam3:'SAM3',chat:'AI chat','object-map':'Object map'})[group.operation]||group.operation;
  const status=group.status&&group.status!=='success'?' · '+group.status:'';
  const historical=group.link==='historical'?' · estimated grouping':group.link==='unlinked'?' · unlinked':'';
  const row={time:localTime(group.created_at),action:label+status+historical+' ('+group.calls.length+' calls)',model:'—',api:'—',tokens:prettyNumber(group.total_tokens),cached:prettyNumber(group.cached_tokens),
    estimated_cost:costSummary(group),duration:group.duration_ms==null?'—':(group.duration_ms/1000).toFixed(2)+'s',
    _details:'Sum of API durations, not wall-clock time. '+(group.pending?group.pending+' pending calls. ':'')+(group.link==='historical'?'Historical grouping inferred from adjacent requests. ':'')+'Expand for individual provider calls.',
    _children:group.calls.map(usageRow),_operation:group.operation,_sort:{time:Date.parse(group.created_at),cost:group.estimated_cost_usd,tokens:group.total_tokens,duration:group.duration_ms},_search:group.calls.flatMap(c=>[c.operation,c.model,c.status])};
  return row;
}
const averageNumber=value=>value==null?'—':Number(value).toLocaleString('en-US',{maximumFractionDigits:2});
function averageCards(host,averages,scope='overview'){
  if(!averages)return;
  const {mask,project,user}=averages;
  const heading=element('div',undefined,'admin-section-title');heading.append(element('h3','Unit economics'),element('span','All-time · USD'));host.append(heading);
  const grid=element('div',undefined,'admin-unit-grid');
  const entries=[['Per AI mask',mask,'mask attempts'],...(scope==='project'?[]:[['Per project',project,'projects']]),...(scope==='overview'?[['Per user',user,'registered users']]:[])];
  for(const [title,row,unit] of entries){
    const box=element('section',undefined,'admin-unit-card');
    box.append(element('h3',title),element('strong',prettyMoney(row.cost),'admin-average-cost'),element('p','Known average · '+prettyNumber(row.count)+' '+unit,'admin-unit-base'));
    const facts=[['Reported tokens',row.tokens],['API calls',row.calls],...(title==='Per AI mask'?[]:[['AI masks',row.masking],['Harmonize',row.harmonize],['Master',row.master],['SAM3',row.sam3],['AI chat',row.chat]]),...(title==='Per user'?[['Projects',row.projects]]:[])];
    for(const [name,value] of facts){const line=element('div',undefined,'admin-average-line');line.append(element('span',name),element('b',averageNumber(value)));box.append(line)}
    if(row.unknown_cost_records||row.pending)box.append(element('small',row.unknown_cost_records+' unpriced · '+row.pending+' pending','admin-cost-coverage'));
    grid.append(box);
  }
  host.append(grid);
  const more=element('details',undefined,'admin-average-notes');more.append(element('summary','Calculation & additional averages'),element('p','Known cost divided by all mask attempts, projects or registered users in scope. Empty projects and inactive users count in the denominator. Unknown charges are not free; unassigned calls are excluded from project averages. '+mask.historical_groups+' estimated historical mask groups; '+mask.unlinked_groups+' unlinked masks.','usage-note'));
  if(scope!=='project')for(const [title,row] of [['Per project',project],...(scope==='overview'?[['Per user',user]]:[])])more.append(element('p',title+': '+averageNumber(row.wand)+' Wand · '+averageNumber(row.auto_create)+' Auto Create · '+averageNumber(row.mask_edits)+' mask adjustments · '+averageNumber(row.analyses)+' supporting analyses · '+averageNumber(row.exports)+' exports','usage-note'));
  host.append(more);
}
function numericOrder(rows,key,desc=true){
  return [...rows].sort((a,b)=>{
    const x=a._sort?.[key],y=b._sort?.[key];
    if(x==null||!Number.isFinite(x))return y==null||!Number.isFinite(y)?0:1;
    if(y==null||!Number.isFinite(y))return -1;
    return desc?y-x:x-y;
  });
}
function searchableTable(host,rows,{placeholder='Search…',sorts=[],initialSort='',filter=false,limit=50}={}){
  const toolbar=element('div',undefined,'admin-list-tools'),search=element('input'),select=element('select'),count=element('span',undefined,'admin-result-count'),results=element('div'),pager=element('div',undefined,'admin-list-pager');
  search.type='search';search.placeholder=placeholder;search.setAttribute('aria-label',placeholder);
  select.setAttribute('aria-label','Sort results');
  for(const [value,label] of sorts){const opt=element('option',label);opt.value=value;select.append(opt)}select.value=initialSort||sorts[0]?.[0]||'';
  toolbar.append(search);
  let kind=null;if(filter){kind=element('select');kind.setAttribute('aria-label','Filter operation');for(const [v,label] of [['','All operations'],['edit','Masking'],['harmonize','Harmonize'],['master','Master'],['other','Supporting / other']]){const opt=element('option',label);opt.value=v;kind.append(opt)}toolbar.append(kind)}
  if(sorts.length)toolbar.append(select);toolbar.append(count);host.append(toolbar,results,pager);
  let localPage=1;
  function draw(){
    const q=search.value.trim().toLowerCase();
    let filtered=rows.filter(row=>(!q||[...Object.entries(row).filter(([key])=>!key.startsWith('_')).map(([,v])=>v),...(row._search||[])].join(' ').toLowerCase().includes(q))&&(!kind?.value||(kind.value==='other'?!['edit','harmonize','master'].includes(row._operation):row._operation===kind.value)));
    if(select.value)filtered=numericOrder(filtered,select.value);
    const pages=Math.max(1,Math.ceil(filtered.length/limit));localPage=Math.min(localPage,pages);
    count.textContent=filtered.length+' of '+rows.length;results.replaceChildren();table(results,filtered.slice((localPage-1)*limit,localPage*limit));pager.replaceChildren();
    if(pages>1){const prev=element('button','Previous','btn btn-outline compact'),next=element('button','Next','btn btn-outline compact');prev.disabled=localPage<=1;next.disabled=localPage>=pages;prev.onclick=()=>{localPage--;draw()};next.onclick=()=>{localPage++;draw()};pager.append(prev,element('span','Page '+localPage+' / '+pages),next)}
  }
  search.oninput=select.onchange=()=>{localPage=1;draw()};if(kind)kind.onchange=()=>{localPage=1;draw()};draw();
}
function projectRows(projects,global=false){
  return projects.map(p=>({id:p.id,...(global?{user:p.user_email||p.user_id}:{}),last_modified:localTime(p.last_modified_at||p.created_at),AI_masks:p.masking,harmonize:p.harmonize,master:p.master,
    tokens:prettyNumber(p.total_tokens),estimated_USD:costSummary(p),_sort:{modified:Date.parse(p.last_modified_at||p.created_at),cost:p.estimated_cost_usd,tokens:p.total_tokens,masks:p.masking},_search:[p.id,p.user_email||'']}));
}
const projectSorts=[['modified','Last modified · newest'],['cost','Cost · highest'],['tokens','Tokens · highest'],['masks','Masks · most']];
const userSorts=[['cost','Cost · highest'],['tokens','Tokens · highest'],['masks','Masks · most'],['active','Last active · newest'],['projects','Projects · most']];
function userRows(users){
 return users.map(u=>({_id:u.id,email:u.email,last_active:localTime(u.last_active_at),projects:u.projects,AI_masks:u.masking,Harmonize:u.harmonize,Auto_Create:u.auto_create,tokens:prettyNumber(u.total_tokens),estimated_USD:costSummary(u),_sort:{cost:u.estimated_cost_usd,tokens:u.total_tokens,masks:u.masking,active:Date.parse(u.last_active_at),projects:u.projects}}));
}
function scopeHeadline(host,s){
  const grid=element('div',undefined,'admin-kpi-grid');
  for(const [title,value,detail] of [
    ['Estimated API cost',prettyMoney(s.estimated_cost_usd),s.cost_records+' / '+s.edits+' priced calls'],
    ['Reported tokens',prettyNumber(s.total_tokens),s.token_records+' / '+s.edits+' reported calls'],
    ['AI masks',prettyNumber(s.masking),prettyNumber(s.harmonize)+' Harmonize · '+prettyNumber(s.master)+' Master'],
    ['API requests',prettyNumber(s.edits),prettyNumber(s.failed)+' failed · '+prettyNumber(s.pending)+' pending']
  ]){const item=element('div',undefined,'admin-kpi');item.append(element('span',title),element('strong',value),element('small',detail));grid.append(item)}
  host.append(grid);
}
function diagnostics(host,s){
  const panel=element('details',undefined,'admin-diagnostics');panel.append(element('summary','Detailed usage, services & cost coverage'));usageCards(panel,s);host.append(panel);
}
function metrics(host,values){
  const grid=element('div',undefined,'admin-metrics');
  for(const [title,value] of Object.entries(values)){const card=element('div',undefined,'admin-metric');card.append(element('span',title),element('strong',String(value)));grid.append(card)}
  host.append(grid);
}
function backTo(target,id=null){
  const button=element('button','← Back to '+(target==='users'?'users':'projects'),'btn btn-outline compact');
  button.onclick=()=>{view=target;detailId=id;page=1;void load()};return button;
}
function usageCards(host,summary){
  metrics(host,{'SAM3 calls':prettyNumber(summary.sam3),'AI chat calls':prettyNumber(summary.chat),'Supporting analyses':prettyNumber(summary.analyses),'AI mask edits':prettyNumber(summary.masking),'Harmonize':prettyNumber(summary.harmonize),
    'Master':prettyNumber(summary.master),'Wand selections':prettyNumber(summary.wand),
    'Auto Create runs':prettyNumber(summary.auto_create),'Mask adjustments':prettyNumber(summary.mask_edits),
    'Selections created':prettyNumber(summary.selections),
    'Known API cost estimate':costSummary(summary),'Unreported image costs':prettyNumber(summary.unknown_image_cost_records)});
  host.append(element('p',prettyNumber(summary.success)+' successful · '+prettyNumber(summary.failed)+' failed · '+prettyNumber(summary.pending)+' pending. '+
    summary.cost_records+'/'+summary.edits+' requests have cost estimates; '+prettyNumber(summary.total_tokens)+' known tokens. Unreported image costs are excluded from the known subtotal, not zero. Standard-rate estimates without cache breakdown may overstate the charge. Controller and image-tool costs are separate; only provider billing can confirm the exact total. Wand runs locally; its selections are not OpenAI image-generation charges.','usage-note'));
  if(summary.services?.length){const panel=element('section',undefined,'admin-chart');panel.append(element('h3','Usage by service'));table(panel,summary.services.map(s=>({service:s.model,calls:s.calls,failed:s.failed,provider_tokens:prettyNumber(s.tokens),known_estimated_usd:prettyMoney(s.known_cost),average_ms:prettyNumber(s.average_ms)})));host.append(panel)}
  const note=element('p',undefined,'usage-note'),link=element('a','OpenAI standard token rates');link.href='https://developers.openai.com/api/docs/pricing';link.target='_blank';link.rel='noopener noreferrer';
  note.append('API costs are approximate user-paid BYOK costs, calculated from provider-reported usage and ',link,'. SAM GPU billing and missing provider usage remain unknown; wall-clock duration is not GPU time. Supporting model costs remain unknown until a verified tariff is configured. Tool tracking starts with this release; earlier Wand and manual edits cannot be reconstructed.');host.append(note);
}
const operationLabels={masking:'AI mask edits',master:'Master',harmonize:'Harmonize',wand:'Wand',auto_create:'Auto Create',mask_edits:'Mask adjustments',sam3:'SAM3',chat:'AI chat',analyses:'Supporting analyses',total_tokens:'Reported tokens'};
const chartColors={masking:'#a28bf1',master:'#72b7ef',harmonize:'#69d2b2',wand:'#c3a7ff',auto_create:'#e3bd80',mask_edits:'#ea91b3',total_tokens:'#a28bf1',sam3:'#f2b86d',chat:'#82badb',analyses:'#b9a1e6',estimated_cost_usd:'#69d2b2'};
function usageCharts(host,summary,daily=[]){
  const grid=element('div',undefined,'admin-chart-grid admin-trend-grid'),breakdown=element('section',undefined,'admin-chart'),trend=element('section',undefined,'admin-chart');
  breakdown.append(element('h3','Activity by action'),element('p','All recorded actions in this scope','chart-subtitle'));
  const actionKeys=Object.keys(operationLabels).filter(key=>key!=='total_tokens');
  const max=Math.max(1,...actionKeys.map(key=>Number(summary[key]||0)));
  for(const key of actionKeys){const label=operationLabels[key];
    const row=element('div',undefined,'admin-bar-row'),name=element('span',label),track=element('div',undefined,'admin-bar-track'),bar=element('span'),value=Number(summary[key]||0);
    bar.style.width=value/max*100+'%';bar.style.background=chartColors[key];track.append(bar);row.append(name,track,element('strong',prettyNumber(value)));breakdown.append(row);
  }
  const heading=element('div',undefined,'chart-heading'),select=element('select');select.setAttribute('aria-label','Daily chart metric');
  for(const [value,label] of [['generations','Image generations'],['services','AI services'],['tokens','Reported tokens'],['tools','Tool activity'],['cost','Estimated cost']]){const option=element('option',label);option.value=value;select.append(option)}
  const period=element('select');period.setAttribute('aria-label','Chart period');for(const [v,label] of [['30','30 days'],['7','7 days']]){const opt=element('option',label);opt.value=v;period.append(opt)}select.value='cost';
  const chartControls=element('div',undefined,'admin-chart-controls');chartControls.append(select,period);heading.append(element('h3','Usage trend'),chartControls);trend.append(heading,element('p','Daily totals · UTC · chart period only','chart-subtitle'));
  const plot=element('div',undefined,'admin-chart-plot'),legend=element('div',undefined,'chart-legend');trend.append(plot,legend);
  const ns='http://www.w3.org/2000/svg',svgNode=(name,attrs)=>{const node=document.createElementNS(ns,name);for(const [key,value] of Object.entries(attrs))node.setAttribute(key,String(value));return node};
  function draw(){
    const keys=select.value==='tokens'?['total_tokens']:select.value==='services'?['sam3','chat','analyses']:select.value==='tools'?['wand','auto_create','mask_edits']:select.value==='cost'?['estimated_cost_usd']:['masking','master','harmonize'];
    const series=daily.slice(-Number(period.value||30)),values=series.map(day=>keys.reduce((sum,key)=>sum+Number(day[key]||0),0));
    const ceiling=Math.max(select.value==='cost'?.01:1,...values),svg=svgNode('svg',{viewBox:'0 0 640 245',role:'img','aria-label':'Daily '+select.options[select.selectedIndex].text+' for the last '+period.value+' days'});
    const title=svgNode('title',{});title.textContent=svg.getAttribute('aria-label');svg.append(title);
    for(let i=0;i<=3;i++){const y=185-i*52,line=svgNode('line',{x1:56,y1:y,x2:626,y2:y,stroke:'#383746'}),label=svgNode('text',{x:48,y:y+4,'text-anchor':'end',fill:'#b9b2cb','font-size':11});label.textContent=select.value==='cost'?'$'+(ceiling*i/3).toFixed(3):String(Math.round(ceiling*i/3));svg.append(line,label)}
    const step=570/Math.max(1,series.length);
    series.forEach((day,index)=>{
      let y=185;
      for(const key of keys){const value=Number(day[key]||0),height=value/ceiling*156;if(!height)continue;
        y-=height;const bar=svgNode('rect',{x:57+index*step,y,width:Math.max(3,step-4),height,rx:2,fill:chartColors[key]||'#a28bf1',tabindex:0});
        const description=day.date+' · '+(operationLabels[key]||'Known estimated cost')+': '+(key==='estimated_cost_usd'?prettyMoney(value):value);
        const tooltip=svgNode('title',{});tooltip.textContent=description;bar.setAttribute('aria-label',description);bar.append(tooltip);svg.append(bar);
      }
      if(index===0||index===series.length-1||(index%7===0&&index<series.length-4)){const label=svgNode('text',{x:57+index*step,y:211,fill:'#b9b2cb','font-size':11});label.textContent=day.date.slice(5);svg.append(label)}
    });
    if(!values.some(Boolean)){const empty=svgNode('text',{x:340,y:110,'text-anchor':'middle',fill:'#b9b2cb','font-size':13});empty.textContent=select.value==='cost'?'No known cost data in this period':'No recorded activity in this period';svg.append(empty)}
    plot.replaceChildren(svg);legend.replaceChildren();
    keys.forEach(key=>{const item=element('span'),dot=element('i');dot.style.background=chartColors[key];item.append(dot,operationLabels[key]||'Known estimated cost');legend.append(item)});
  }
  select.onchange=period.onchange=draw;draw();grid.append(trend,breakdown);host.append(grid);
}
function showUser(host,data){
  host.append(backTo('users'),element('h2',data.user.email||data.user.user_id||data.user.id));
  scopeHeadline(host,data.summary);averageCards(host,data.averages,'user');
  host.append(element('h3','Projects ('+data.projects.length+')'),element('p','Last Modified reflects the latest recorded project activity.','usage-note'));
  searchableTable(host,projectRows(data.projects),{placeholder:'Find project ID…',sorts:projectSorts,initialSort:'modified'});
  usageCharts(host,data.summary,data.daily);diagnostics(host,data.summary);
  if(data.unassigned_edits)host.append(element('p',data.unassigned_edits+' edit requests are not linked to a project.','usage-note'));
  if(data.truncated)host.append(element('p','Large history: up to 500 most recently active projects shown; activity totals may be limited.','usage-note'));
}
function showProject(host,data){
  host.append(backTo('user',data.project.user_id),
    element('h2','Project '+data.project.id.slice(0,8)),
    element('p','Project ID: '+data.project.id+' · '+(data.user?.email||data.project.user_id),'usage-note'));
  scopeHeadline(host,data.summary);averageCards(host,data.averages,'project');
  host.append(element('h3','Operation history'),element('p','One row per recorded operation. Expand to see each provider call. Historical groupings are estimates; unmatched calls remain separate. Duration is summed API time.','usage-note'));
  searchableTable(host,data.operation_groups?data.operation_groups.map(operationRow):data.generations.map(usageRow),{placeholder:'Find operation or model…',sorts:[['time','Newest first'],['cost','Cost · highest'],['tokens','Tokens · highest'],['duration','API duration · longest']],initialSort:'time',filter:Boolean(data.operation_groups)});
  usageCharts(host,data.summary,data.daily);diagnostics(host,data.summary);
  if(data.truncated)host.append(element('p','Only the first 1,000 generation records are shown.','usage-note'));
  host.append(element('p','Images and prompts remain in the user browser or saved .moz files, not admin analytics. Only metadata is available.','usage-note'));
}
function actualBillingCard(host){
  const panel=element('section',undefined,'admin-chart');
  const heading=element('div',undefined,'chart-heading'),period=element('select');
  period.setAttribute('aria-label','Actual billing period');
  for(const [value,label] of [['1','Today (UTC)'],['7','Last 7 days'],['30','Last 30 days']]){
    const option=element('option',label);option.value=value;period.append(option);
  }
  period.value='7';heading.append(element('h3','Actual OpenAI billing'),period);
  const amount=element('strong','—','admin-average-cost'),note=element('p','','usage-note');
  panel.append(heading,amount,note);host.append(panel);
  let version=0;
  async function refresh(){
    const ticket=++version;amount.textContent='—';note.textContent='Retrieving provider billing…';
    try{
      const response=await account.request('/api/admin?view=actual-billing&days='+period.value);
      if(ticket!==version)return;
      const b=response.data;
      if(b?.status==='available'){
        amount.textContent='
  const version=++loading,content=$('adminContent');content.replaceChildren(element('p','Loading...'));$('adminError').textContent='';$('adminPages').hidden=true;
  try{
    if(view==='benchmark'){
      content.replaceChildren();$('adminTitle').textContent='Object ID Lab';
      $('adminEnvironment').textContent='Admin-only image model benchmark · user-paid API calls';
      window.MosaicBenchmark.render(content);more=false;return;
    }
    const url='/api/admin?view='+(['overview','users','projects'].includes(view)?'analytics':view)+'&page='+page+((view==='user'||view==='project')?'&id='+encodeURIComponent(detailId||''):'');
    const result=await account.request(url);if(version!==loading)return;
    content.replaceChildren();$('adminTitle').textContent=titles[view];$('adminEnvironment').textContent='Environment: '+result.environment+' · All-time recorded usage';$('adminUpdated').textContent='Updated '+new Date().toLocaleTimeString();
    document.querySelectorAll('#adminNav [data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===(view==='user'?'users':view==='project'?'projects':view)));
    if(result.data.migration_required)content.append(element('p','Tool tracking is not enabled on this deployment yet. Existing generation history and costs remain available; tool counts include only stored events.','usage-note admin-tracking-note'));
    if(result.data.truncated)content.append(element('p','This view includes a limited history. Totals may be incomplete.','usage-note'));
    if(view==='user'){showUser(content,result.data);more=false;
    }else if(view==='project'){showProject(content,result.data);more=false;
    }else if(view==='overview'){
      const s=result.data.summary;
      actualBillingCard(content);
      scopeHeadline(content,s);
      const context=element('div',undefined,'admin-context-strip');context.append(element('span',prettyNumber(s.users)+' registered users'),element('span',prettyNumber(s.projects)+' projects'),element('span',prettyNumber(s.exports)+' exports'),element('span',s.unknown_cost_records+' unpriced calls'));content.append(context);
      averageCards(content,result.data.averages);usageCharts(content,s,result.data.daily);
      const usersHeading=element('div',undefined,'admin-section-title'),allUsers=element('button','View all users →','btn btn-outline compact');allUsers.onclick=()=>{view='users';page=1;void load()};usersHeading.append(element('h3','Top users by known cost'),allUsers);content.append(usersHeading);
      const rows=[...result.data.users].sort((a,b)=>(b.estimated_cost_usd??-1)-(a.estimated_cost_usd??-1)).slice(0,8);
      const list=element('div',undefined,'admin-user-summary');
      for(const user of rows){const item=element('button',undefined,'admin-user-row');item.type='button';item.append(element('strong',user.email),element('span',prettyNumber(user.total_tokens)+' tokens · '+user.masking+' masks · '+user.projects+' projects'),element('b',costSummary(user)));item.onclick=()=>{view='user';detailId=user.id;page=1;void load()};list.append(item)}content.append(list);diagnostics(content,s);
    }else if(view==='projects'){
      scopeHeadline(content,result.data.summary);content.append(element('h3','Project directory'));
      searchableTable(content,projectRows(result.data.projects||[],true),{placeholder:'Search project ID or user…',sorts:projectSorts,initialSort:'modified'});
      if(result.data.project_list_truncated)content.append(element('p','Showing the 500 most recently active projects.','usage-note'));
    }else if(view==='users'){
      scopeHeadline(content,result.data.summary);content.append(element('h3','User directory'));
      searchableTable(content,userRows(result.data.users),{placeholder:'Search email…',sorts:userSorts,initialSort:'cost'});
      more=false;
    }else{
      if(view==='invitations')invitationForm(content);
      if(view==='generations')content.append(element('p','Estimated user-paid OpenAI API cost (BYOK). Costs are estimated from reported image and text token usage at current standard rates. Missing usage stays unknown. API keys, images, and prompts are never stored in analytics.','usage-note'));
      table(content,view==='generations'?result.data.rows.map(usageRow):result.data.rows);more=result.data.hasMore;$('adminPages').hidden=false;$('adminPrevious').disabled=page===1;$('adminNext').disabled=!more;$('adminPage').textContent='Page '+page;
    }
  }catch(error){if(version!==loading)return;content.replaceChildren();$('adminError').textContent=error.message}
}
$('adminNav').onclick=event=>{const button=event.target.closest('[data-view]');if(!button)return;view=button.dataset.view;detailId=null;page=1;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b===button));void load()};
$('adminRefresh').onclick=()=>void load();$('adminPrevious').onclick=()=>{if(page>1){page--;void load()}};$('adminNext').onclick=()=>{if(more){page++;void load()}};
$('resetLocalData').onclick=async()=>{
  if(!confirm('Reset only local development records? Saved .moz files are preserved.'))return;
  try{await account.request('/api/admin',{method:'POST',body:{action:'reset'}});await load()}catch(error){$('adminError').textContent=error.message}
};
async function openAdmin(){
  const user=account.current();if(!user)return;
  if(user.role!=='admin'){$('adminContent').replaceChildren();$('adminError').textContent='Administrator access is required.';return}
  $('localDataControls').hidden=user.auth!=='development';void load();
}
window.addEventListener('mosaic:account',()=>void openAdmin());void account.ready().then(openAdmin);
+Number(b.total_usd).toFixed(5);
        note.textContent='OpenAI reported charges for the configured dedicated project and API key only. UTC billing days · retrieved '+localTime(b.retrieved_at)+'. Recent charges may not be posted yet. Not a total for all BYOK users; per-operation costs below remain estimates.';
      }else if(b?.status==='not_configured'){
        note.textContent='Not connected. Configure the server-side OpenAI admin key, dedicated billing project ID and API key ID.';
      }else note.textContent='Provider billing unavailable. No estimate is substituted for actual cost.';
    }catch{if(ticket===version)note.textContent='Provider billing unavailable. Retry using Refresh.'}
  }
  period.onchange=()=>void refresh();void refresh();
}
async function load(){
  const version=++loading,content=$('adminContent');content.replaceChildren(element('p','Loading...'));$('adminError').textContent='';$('adminPages').hidden=true;
  try{
    if(view==='benchmark'){
      content.replaceChildren();$('adminTitle').textContent='Object ID Lab';
      $('adminEnvironment').textContent='Admin-only image model benchmark · user-paid API calls';
      window.MosaicBenchmark.render(content);more=false;return;
    }
    const url='/api/admin?view='+(['overview','users','projects'].includes(view)?'analytics':view)+'&page='+page+((view==='user'||view==='project')?'&id='+encodeURIComponent(detailId||''):'');
    const result=await account.request(url);if(version!==loading)return;
    content.replaceChildren();$('adminTitle').textContent=titles[view];$('adminEnvironment').textContent='Environment: '+result.environment+' · All-time recorded usage';$('adminUpdated').textContent='Updated '+new Date().toLocaleTimeString();
    document.querySelectorAll('#adminNav [data-view]').forEach(b=>b.classList.toggle('active',b.dataset.view===(view==='user'?'users':view==='project'?'projects':view)));
    if(result.data.migration_required)content.append(element('p','Tool tracking is not enabled on this deployment yet. Existing generation history and costs remain available; tool counts include only stored events.','usage-note admin-tracking-note'));
    if(result.data.truncated)content.append(element('p','This view includes a limited history. Totals may be incomplete.','usage-note'));
    if(view==='user'){showUser(content,result.data);more=false;
    }else if(view==='project'){showProject(content,result.data);more=false;
    }else if(view==='overview'){
      const s=result.data.summary;
      scopeHeadline(content,s);
      const context=element('div',undefined,'admin-context-strip');context.append(element('span',prettyNumber(s.users)+' registered users'),element('span',prettyNumber(s.projects)+' projects'),element('span',prettyNumber(s.exports)+' exports'),element('span',s.unknown_cost_records+' unpriced calls'));content.append(context);
      averageCards(content,result.data.averages);usageCharts(content,s,result.data.daily);
      const usersHeading=element('div',undefined,'admin-section-title'),allUsers=element('button','View all users →','btn btn-outline compact');allUsers.onclick=()=>{view='users';page=1;void load()};usersHeading.append(element('h3','Top users by known cost'),allUsers);content.append(usersHeading);
      const rows=[...result.data.users].sort((a,b)=>(b.estimated_cost_usd??-1)-(a.estimated_cost_usd??-1)).slice(0,8);
      const list=element('div',undefined,'admin-user-summary');
      for(const user of rows){const item=element('button',undefined,'admin-user-row');item.type='button';item.append(element('strong',user.email),element('span',prettyNumber(user.total_tokens)+' tokens · '+user.masking+' masks · '+user.projects+' projects'),element('b',costSummary(user)));item.onclick=()=>{view='user';detailId=user.id;page=1;void load()};list.append(item)}content.append(list);diagnostics(content,s);
    }else if(view==='projects'){
      scopeHeadline(content,result.data.summary);content.append(element('h3','Project directory'));
      searchableTable(content,projectRows(result.data.projects||[],true),{placeholder:'Search project ID or user…',sorts:projectSorts,initialSort:'modified'});
      if(result.data.project_list_truncated)content.append(element('p','Showing the 500 most recently active projects.','usage-note'));
    }else if(view==='users'){
      scopeHeadline(content,result.data.summary);content.append(element('h3','User directory'));
      searchableTable(content,userRows(result.data.users),{placeholder:'Search email…',sorts:userSorts,initialSort:'cost'});
      more=false;
    }else{
      if(view==='invitations')invitationForm(content);
      if(view==='generations')content.append(element('p','Estimated user-paid OpenAI API cost (BYOK). Costs are estimated from reported image and text token usage at current standard rates. Missing usage stays unknown. API keys, images, and prompts are never stored in analytics.','usage-note'));
      table(content,view==='generations'?result.data.rows.map(usageRow):result.data.rows);more=result.data.hasMore;$('adminPages').hidden=false;$('adminPrevious').disabled=page===1;$('adminNext').disabled=!more;$('adminPage').textContent='Page '+page;
    }
  }catch(error){if(version!==loading)return;content.replaceChildren();$('adminError').textContent=error.message}
}
$('adminNav').onclick=event=>{const button=event.target.closest('[data-view]');if(!button)return;view=button.dataset.view;detailId=null;page=1;document.querySelectorAll('[data-view]').forEach(b=>b.classList.toggle('active',b===button));void load()};
$('adminRefresh').onclick=()=>void load();$('adminPrevious').onclick=()=>{if(page>1){page--;void load()}};$('adminNext').onclick=()=>{if(more){page++;void load()}};
$('resetLocalData').onclick=async()=>{
  if(!confirm('Reset only local development records? Saved .moz files are preserved.'))return;
  try{await account.request('/api/admin',{method:'POST',body:{action:'reset'}});await load()}catch(error){$('adminError').textContent=error.message}
};
async function openAdmin(){
  const user=account.current();if(!user)return;
  if(user.role!=='admin'){$('adminContent').replaceChildren();$('adminError').textContent='Administrator access is required.';return}
  $('localDataControls').hidden=user.auth!=='development';void load();
}
window.addEventListener('mosaic:account',()=>void openAdmin());void account.ready().then(openAdmin);
