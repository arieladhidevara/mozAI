const test=require('node:test'),assert=require('node:assert/strict');
const {summary,analytics}=require('../lib/admin-analytics');
test('analytics separates users, tools, paid operations and unknown cost coverage',()=>{
  const date='2026-11-08T10:00:00.000Z';
  const generations=[{user_id:'a',project_id:'p',created_at:date,operation:'edit',status:'success',total_tokens:100,estimated_cost_usd:.03},
    {user_id:'a',project_id:'p',created_at:date,operation:'harmonize',status:'failed',total_tokens:null,estimated_cost_usd:null},
    {user_id:'b',project_id:'q',created_at:date,operation:'master',status:'success',total_tokens:500,estimated_cost_usd:.2}];
  const events=['wand_used','wand_used','auto_create_used','mask_edited','selection_created'].map(type=>({user_id:'a',project_id:'p',created_at:date,type}));
  const data={users:[{id:'a',email:'a@example.test'},{id:'b',email:'b@example.test'}],projects:[{id:'p',user_id:'a'},{id:'q',user_id:'b'}],generations,events};
  const global=analytics(data,{now:new Date(date)}),user=analytics(data,{userId:'a',now:new Date(date)});
  assert.equal(global.summary.edits,3);assert.equal(global.summary.estimated_cost_usd,.23);
  assert.equal(user.summary.edits,2);assert.equal(user.summary.masking,1);assert.equal(user.summary.harmonize,1);
  assert.equal(user.summary.wand,2);assert.equal(user.summary.auto_create,1);assert.equal(user.summary.mask_edits,1);
  assert.equal(user.summary.estimated_cost_usd,.03);assert.equal(user.summary.cost_records,1);
  assert.equal(user.daily.length,30);assert.equal(user.daily.at(-1).wand,2);assert.equal(user.daily.at(-1).edits,2);
  assert.equal(user.users.length,1);assert.equal(user.users[0].email,'a@example.test');
  assert.equal(analytics(data,{userId:'a',projectId:'q',now:new Date(date)}).summary.edits,0);
  assert.equal(summary([{operation:'edit',status:'success'}]).estimated_cost_usd,null);
});
test('activity events deduplicate and only admins can read local per-user analytics',async t=>{
  const fs=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{randomUUID}=require('node:crypto');
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'mozai-analytics-'));t.after(()=>fs.rm(directory,{recursive:true,force:true}));
  const store=require('../lib/data-store').createStore(path.join(directory,'data.json'));
  const actor={id:randomUUID(),role:'admin',auth:'development',environment:'development',email:'admin@example.test'};
  const project=await store.createProject(actor),id=randomUUID();
  for(let i=0;i<2;i++)await store.event(actor,{id,type:'wand_used',projectId:project.id});
  await store.event(actor,{id:randomUUID(),type:'auto_create_used',projectId:project.id});
  const result=await store.adminAnalytics(actor);assert.equal(result.summary.wand,1);assert.equal(result.summary.auto_create,1);
  await assert.rejects(store.adminAnalytics({...actor,role:'user'}),/Administrator/);
  await assert.rejects(store.event(actor,{id:randomUUID(),type:'fake',projectId:project.id}),/Invalid/);
});
test('hosted analytics remains readable before migration and scopes every fallback query',async()=>{
  const store=require('../lib/data-store'),{randomUUID}=require('node:crypto');
  const userId=randomUUID(),projectId=randomUUID(),nativeFetch=global.fetch;
  const values={SUPABASE_URL:'https://analytics.example.test',SUPABASE_PUBLISHABLE_KEY:'test-public',SUPABASE_SECRET_KEY:'test-secret'};
  const before=Object.fromEntries(Object.keys(values).map(key=>[key,process.env[key]]));Object.assign(process.env,values);
  global.fetch=async url=>{
    const u=new URL(url);assert.equal(u.hostname,'analytics.example.test');
    if(u.pathname.includes('/rpc/'))return Response.json({code:'PGRST202'},{status:404});
    assert.equal(u.searchParams.get('environment'),'eq.production');assert.equal(u.searchParams.get('user_id'),'eq.'+userId);
    const table=u.pathname.split('/').at(-1);
    if(table!=='mosaic_members')assert.equal(u.searchParams.get(table==='mosaic_projects'?'id':'project_id'),'eq.'+projectId);
    if(table==='mosaic_members')return Response.json([{user_id:userId,email:'scoped@example.test'}]);
    if(table==='mosaic_projects')return Response.json([{id:projectId,user_id:userId}]);
    if(table==='mosaic_generations')return Response.json([{id:randomUUID(),user_id:userId,project_id:projectId,operation:'harmonize',status:'success',estimated_cost_usd:.1,created_at:new Date().toISOString()}]);
    return Response.json([]);
  };
  try{
    const report=await store.adminAnalytics({id:randomUUID(),role:'admin',auth:'supabase',environment:'production'},{userId,projectId});
    assert.equal(report.migration_required,false);assert.equal(report.summary.harmonize,1);assert.equal(report.summary.estimated_cost_usd,.1);
    assert.equal(report.summary.wand,0);assert.equal(report.truncated,false);
  }finally{global.fetch=nativeFetch;for(const key of Object.keys(values)){if(before[key]===undefined)delete process.env[key];else process.env[key]=before[key]}}
});

test('project last modified uses latest scoped activity or creation, sorted newest first',()=>{
  const {projectSummaries}=require('../lib/admin-analytics');
  const projects=[{id:'old',user_id:'a',created_at:'2026-11-01T00:00:00Z'},{id:'new',user_id:'a',created_at:'2026-12-01T00:00:00Z'},{id:'unused',user_id:'a',created_at:'2026-12-02T00:00:00Z'}];
  const generations=[{user_id:'a',project_id:'new',created_at:'2026-12-03T00:00:00Z',operation:'edit',status:'success',total_tokens:100}];
  const events=[{user_id:'a',project_id:'old',created_at:'2026-12-04T00:00:00Z',type:'project_opened'},{user_id:'b',project_id:'new',created_at:'2026-12-05T00:00:00Z',type:'project_opened'},{user_id:'a',project_id:null,created_at:'2026-12-06T00:00:00Z',type:'session_started'}];
  const rows=projectSummaries(projects,generations,events);
  assert.deepEqual(rows.map(p=>p.id),['old','new','unused']);
  assert.equal(rows[0].last_modified_at,'2026-12-04T00:00:00.000Z');
  assert.equal(rows[1].total_tokens,100);
  assert.equal(rows[2].last_modified_at,'2026-12-02T00:00:00.000Z');
  const scoped=analytics({users:[{id:'a'}],projects,generations,events},{userId:'a'});
  assert.deepEqual(scoped.projects.map(p=>p.id),['old','new','unused']);
});

test('operation groups isolate concurrent masks, keep historical ambiguity visible and count costs once',()=>{
  const {operationGroups,usageAverages}=require('../lib/admin-analytics');
  const a='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',b='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const r=(id,operation,sec,cost,group)=>({id,user_id:'u',project_id:'p',operation,created_at:new Date(Date.UTC(2026,11,5,0,0,sec)).toISOString(),status:'success',estimated_cost_usd:cost,total_tokens:10,...(group?{usage_details:{usage_operation_id:group}}:{})});
  const rows=[r('a1','option-name',1,.01,a),r('b1','option-name',2,.02,b),r('a2','edit-context',3,.02,a),r('b2','edit-context',4,.03,b),r('a3','edit',5,.10,a),r('b3','edit',6,.20,b),
    r('h1','option-name',10,.01),r('h2','edit-context',11,.02),r('h3','edit',12,.07),r('x1','option-name',20,null),r('x2','option-name',21,.01),r('x3','edit-context',22,.01),r('x4','edit',23,.10)];
  const g=operationGroups(rows);
  assert.equal(g.flatMap(x=>x.calls).length,rows.length);
  assert.equal(g.find(x=>x.calls.some(y=>y.id==='a3')).estimated_cost_usd,.13);
  assert.equal(g.find(x=>x.calls.some(y=>y.id==='b3')).calls.length,3);
  assert.equal(g.find(x=>x.calls.some(y=>y.id==='h3')).link,'historical');
  assert.equal(g.find(x=>x.calls.some(y=>y.id==='x4')).calls.length,1);
  const avg=usageAverages([{id:'p',user_id:'u'},{id:'empty',user_id:'u'}],[{id:'u'},{id:'unused'}],rows,[]);
  assert.equal(avg.mask.count,4);assert.equal(avg.project.masking,2);assert.equal(avg.user.masking,2);
  assert.ok(Math.abs(avg.mask.cost-.12-.025)<1e-9);
  assert.equal(avg.project.unknown_cost_records,1);
});

test('overview includes compact project directory, scoped averages and user activity',()=>{const {analytics}=require('../lib/admin-analytics');const d='2026-12-01T00:00:00Z';const data={users:[{id:'u',email:'a@example.test',created_at:d}],projects:[{id:'p',user_id:'u',created_at:d}],generations:[{id:'g',user_id:'u',project_id:'p',created_at:d,operation:'edit',estimated_cost_usd:.1,total_tokens:100}],events:[]};const all=analytics(data);assert.equal(all.projects[0].user_email,'a@example.test');assert.equal(all.users[0].last_active_at,'2026-12-01T00:00:00.000Z');assert.equal(all.averages.project.cost,.1);assert.equal(analytics(data,{userId:'u',projectId:'p'}).averages.mask.tokens,100);});
