const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),fsp=require('node:fs/promises'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {randomUUID}=require('node:crypto');
const read=name=>fs.readFileSync(path.join(__dirname,'..',name),'utf8');
test('Base encodings reuse only the current immutable reference and resolution',()=>{
  const source=read('premium.js');
  const fragment=source.slice(source.indexOf('const baseFrameCache='),source.indexOf('function transparentEditMask('));
  const reference={},other={},state={reference};let encodes=0;
  const ctx=vm.createContext({state,resizedFrame:()=>++encodes});
  vm.runInContext(fragment+';globalThis.encode=encodedBaseFrame;',ctx);
  assert.equal(ctx.encode(reference,100,100),1);
  assert.equal(ctx.encode(reference,100,100),1);
  assert.equal(ctx.encode(reference,120,120),2);
  assert.equal(ctx.encode(other,100,100),3);
  assert.equal(ctx.encode(other,100,100),4);
  state.reference={};
  assert.equal(ctx.encode(state.reference,100,100),5);
});
test('PNG preflight rejects oversized dimensions before image allocation',()=>{
  const source=read('project-file.js');
  const fragment=source.slice(source.indexOf('function projectPNGSize('),source.indexOf('async function decodeImages('));
  const ctx=vm.createContext({atob});
  vm.runInContext(fragment+';globalThis.size=projectPNGSize;',ctx);
  const png=(width,height)=>{
    const header=Buffer.alloc(24);Buffer.from([137,80,78,71,13,10,26,10]).copy(header);
    header.writeUInt32BE(13,8);header.write('IHDR',12);header.writeUInt32BE(width,16);header.writeUInt32BE(height,20);
    return 'data:image/png;base64,'+header.toString('base64');
  };
  assert.equal(ctx.size(png(2048,1024)).width,2048);
  assert.throws(()=>ctx.size(png(8193,1)),/dimensions/);
  assert.throws(()=>ctx.size(png(0,20)),/dimensions/);
  assert.throws(()=>ctx.size('data:image/png;base64,AAAA'),/Corrupted/);
});
test('portable save warns about oversized backups without dropping data',()=>{
  const source=read('project-file.js');
  assert.match(source,/blob\.size>MAX_PORTABLE_BYTES/);
  assert.match(source,/Backup downloaded, but exceeds the current 300 MB reopen limit/);
  assert.match(source,/recovery\?MAX_RECOVERY_BYTES:MAX_PORTABLE_BYTES/);
});
test('opt-in diagnostics are bounded and ignore arbitrary metric names',()=>{
  let time=0;const ctx=vm.createContext({performance:{now:()=>time}});
  vm.runInContext(read('performance-monitor.js'),ctx);
  const d=ctx.MozAIPerformance;
  assert.equal(d.start(),null);
  d.enable();
  for(let i=0;i<300;i++){const t=d.start();time+=2;d.end('render',t);}
  d.end('secret',d.start());d.disable();
  const report=d.report();assert.equal(report.render.samples,256);assert.equal(report.render.p95Ms,2);
  assert.equal(report.secret,undefined);assert.equal(d.start(),null);
});
test('duplicate transport request is rejected atomically, usage group can contain multiple steps',async t=>{
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'mozai-idempotency-'));
  t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
  const store=require('../lib/data-store').createStore(path.join(dir,'db.json'));
  const actor={id:randomUUID(),auth:'development',environment:'development',role:'admin'};
  const values={operation:'edit',model:'gpt-image-2.6-sunburst',quality:'medium',preserveOriginalGeometry:true,usageOperationId:randomUUID(),requestId:randomUUID()};
  const results=await Promise.allSettled([store.startGeneration(actor,values),store.startGeneration(actor,values)]);
  assert.equal(results.filter(x=>x.status==='fulfilled').length,1);
  const failure=results.find(x=>x.status==='rejected');
  assert.equal(failure.reason.code,'GENERATION_ALREADY_SUBMITTED');
  const next=await store.startGeneration(actor,{...values,requestId:randomUUID()});
  assert.ok(next.id);
  assert.equal(next.usage_details.usage_operation_id,values.usageOperationId);
});

test('compact V2 archive round-trips exact PNG bytes and reads metadata without images',async()=>{
  const archive=require('../project-archive.js');
  const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jB2kAAAAASUVORK5CYII=','base64');
  const project={format:'MOSAIC_PROJECT',version:1,state:{local:'untouched'},premium:{},images:[{id:0,blob:new Blob([png],{type:'image/png'})}]};
  const file=await archive.encode(project);
  assert.equal(await archive.isBinary(file),true);
  const decoded=await archive.read(file);
  assert.deepEqual(decoded.state,project.state);
  assert.deepEqual(Buffer.from(await decoded.images[0].blob.arrayBuffer()),png);
  const metadata=await archive.read(file,{metadataOnly:true});
  assert.equal(metadata.images[0].blob,undefined);
  assert.equal(metadata.images[0].length,png.length);
  await assert.rejects(()=>archive.read(file.slice(0,-1)),/asset range/);
  assert.equal(await archive.read(new Blob(['{"version":1}'])),null);
});
test('reference-only Base handles cannot cross project, user, key or expiration',()=>{
  const {makeHandle,verifyHandle}=require('../lib/base-image-reference');
  const req={account:{id:randomUUID(),environment:'preview'},body:{projectId:randomUUID()},openAiApiKey:'sk-'+randomUUID()};
  const reference={id:'file-test123',expires:Date.now()+60000};
  const token=makeHandle(req,{type:'png',bytes:Buffer.from('source')},reference,{w:1024,h:768});
  assert.equal(verifyHandle(req,token).id,reference.id);
  assert.equal(verifyHandle({...req,body:{projectId:randomUUID()}},token),null);
  assert.equal(verifyHandle({...req,account:{...req.account,id:randomUUID()}},token),null);
  assert.equal(verifyHandle({...req,openAiApiKey:'sk-'+randomUUID()},token),null);
  assert.equal(verifyHandle(req,token,reference.expires+1),null);
  assert.equal(verifyHandle(req,token.replace('.1024.','.2048.')),null);
});

test('semantic context cache coalesces exact inputs but isolates changes and failures',async()=>{
  const {create}=require('../semantic-context-cache');let clock=0,calls=0;
  const c=create({now:()=>clock,ttl:100}),input={image:'exact',prompt:'wood',selectedObjects:['chair']};
  const load=async()=>{calls++;return {confidence:.95,targetObject:'chair'};};
  await Promise.all([c.resolve('project1',input,load),c.resolve('project1',input,load)]);
  assert.equal(calls,1);
  await c.resolve('project1',{...input,prompt:'metal'},load);
  await c.resolve('project2',input,load);assert.equal(calls,3);
  clock=101;await c.resolve('project1',input,load);assert.equal(calls,4);
  await assert.rejects(c.resolve('project3',input,async()=>{throw Error('offline')}),/offline/);
  await c.resolve('project3',input,load);assert.equal(calls,5);
  c.clear();assert.equal(c.stats().entries,0);
});
test('versioned key rotation keeps legacy and previous encrypted envelopes readable',async()=>{
  const vault=require('../lib/credential-store');
  const keys=['MOSAIC_KEY_ENCRYPTION_SECRET','MOSAIC_KEY_ENCRYPTION_RING','MOSAIC_KEY_ENCRYPTION_ACTIVE'];
  const previous=Object.fromEntries(keys.map(k=>[k,process.env[k]]));
  const a={id:randomUUID(),environment:'preview',auth:'supabase'},key='sk-test-versioned-credential';
  try{
    process.env.MOSAIC_KEY_ENCRYPTION_SECRET='ab'.repeat(32);
    delete process.env.MOSAIC_KEY_ENCRYPTION_RING;delete process.env.MOSAIC_KEY_ENCRYPTION_ACTIVE;
    const legacy=await vault.seal(a,key);
    process.env.MOSAIC_KEY_ENCRYPTION_RING=JSON.stringify({old:'cd'.repeat(32),next:'ef'.repeat(32)});
    process.env.MOSAIC_KEY_ENCRYPTION_ACTIVE='old';
    const old=await vault.seal(a,key);assert.match(old,/^v2\.old\./);
    process.env.MOSAIC_KEY_ENCRYPTION_ACTIVE='next';
    const next=await vault.seal(a,key);assert.match(next,/^v2\.next\./);
    for(const envelope of [legacy,old,next])assert.equal(await vault.unseal(a,envelope),key);
    await assert.rejects(vault.unseal({...a,id:randomUUID()},old),/cannot be decrypted/);
  }finally{for(const k of keys){if(previous[k]===undefined)delete process.env[k];else process.env[k]=previous[k];}}
});

test('lazy V2 planner never defers active, shared, selected or history-dependent assets',()=>{
  const {plan}=require('../project-lazy-assets');
  const png='data:image/png;base64,AAAA';
  const source=id=>({canvas:{$canvas:id},crop:{x:0,y:0,width:4,height:4},revealComplete:true});
  const data={state:{sources:{$map:[['active',source(0)],['inactive',source(1)],['shared',source(2)],['history',source(3)],['selected',source(4)]]},
    patches:{$map:[['p0',{sourceId:'active'}],['p1',{sourceId:'inactive'}],['p2',{sourceId:'shared'}],['p3',{sourceId:'history'}],['p4',{sourceId:'selected'}]]},
    groups:[{active:'p0'}],selectedPatchId:'p4',undo:[{patchId:'p3'}],extra:{$canvas:2}},
    premium:{},queue:[],ui:{optionThumbnails:Object.fromEntries(['p0','p1','p2','p3','p4'].map(p=>[p,png]))},
    images:Array.from({length:5},(_,id)=>({id,blob:new Blob(['data'])}))};
  assert.deepEqual(plan(data),[{sourceId:'inactive',imageId:1}]);
  delete data.ui.optionThumbnails.p1;
  assert.deepEqual(plan(data),[]);
});
test('workspace state and option revision ownership remain independent',async()=>{
  const {createWorkspaceState,createChoiceRegistry}=await import('../workspace-state.mjs');
  const a=createWorkspaceState(),b=createWorkspaceState();
  a.groups.push({id:'object'});assert.equal(b.groups.length,0);
  const group={},other={},registry=createChoiceRegistry();
  const old=registry.begin(group);assert.equal(registry.ticket(group),old);
  registry.invalidate(group);assert.notEqual(registry.ticket(group),old);
  assert.equal(registry.version(group),1);assert.equal(registry.version(other),0);
});

test('generation reconciliation exposes only owned metadata and never invents billing status',async t=>{
  const dir=await fsp.mkdtemp(path.join(os.tmpdir(),'mozai-status-'));t.after(()=>fsp.rm(dir,{recursive:true,force:true}));
  const store=require('../lib/data-store').createStore(path.join(dir,'data.json'));
  const actor={id:randomUUID(),auth:'development',environment:'development',role:'user'};
  const project=await store.createProject(actor),requestId=randomUUID();
  const input={projectId:project.id,requestId,operation:'edit',model:'test',quality:'medium',preserveOriginalGeometry:true};
  const row=await store.startGeneration(actor,input);
  assert.equal((await store.generationStatus(actor,input)).status,'pending');
  await store.finishGeneration(actor,row.id,{status:'failed',error_code:'PROVIDER_TIMEOUT_UNCERTAIN'});
  const status=await store.generationStatus(actor,input);
  assert.equal(status.status,'uncertain');assert.equal(status.billingKnown,false);assert.equal(status.imageRetained,false);
  await assert.rejects(store.generationStatus({...actor,id:randomUUID()},input),/Project access denied/);
});
