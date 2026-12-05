const {test}=require('node:test');
const assert=require('node:assert/strict');
const {generate}=require('../lib/image-provider');

// Minimal PNG headers are sufficient for the provider's dimension validation.
function image(w=256,h=256){
  const bytes=Buffer.alloc(80);Buffer.from('89504e470d0a1a0a','hex').copy(bytes);
  bytes.writeUInt32BE(w,16);bytes.writeUInt32BE(h,20);
  return 'data:image/png;base64,'+bytes.toString('base64');
}
const collage=image(),base=image(512,384),mask=image();
const request=(body={})=>({headers:{},openAiApiKey:'sk-mosaic-test-placeholder',body:{prompt:'Warm walnut wall',collage,base,mask,...body}});

test('image generation request contract',async t=>{
  const originalFetch=global.fetch;let sent;
  t.after(()=>{global.fetch=originalFetch});
  global.fetch=async(url,options)=>{
    assert.equal(url,'https://api.openai.com/v1/images/edits');
    sent=JSON.parse(options.body);
    return {ok:true,json:async()=>({data:[{b64_json:'mock-image'}]})};
  };
  for(const quality of ['low','medium','high']){
    for(const preserve of [true])await t.test(`Region ${quality}, geometry ${preserve}`,async()=>{
      const result=await generate(request({quality,...(preserve?{base}:{})}),true);
      assert.equal(result.model,'gpt-image-2.6-sunburst');
      assert.equal(sent.quality,quality);assert.equal(sent.size,'auto');
      assert.deepEqual(sent.images,[{image_url:collage},...(preserve?[{image_url:base}]:[])]);
      assert.deepEqual(sent.mask,{image_url:mask});
      assert.equal(sent.prompt.includes('Image 2 is the full original Base'),preserve);
      assert.doesNotMatch(sent.prompt,/colored region guide/i);
      assert.equal(sent.output_format,'jpeg');assert.equal(sent.output_compression,100);assert.equal(sent.n,1);
      assert.deepEqual(Object.keys(sent).sort(),['images','mask','model','n','output_compression','output_format','prompt','quality','size']);
    });
    await t.test(`Harmonize ${quality} sends current composition plus geometry-only Base by default`,async()=>{
      await generate(request({base,quality,preserveOriginalGeometry:false,projectPrompt:'Use brown wood',regions:[{color:'#ff0000',prompt:'Brown wall'}]}),false);
      assert.equal(sent.quality,quality);assert.deepEqual(sent.images,[{image_url:collage},{image_url:base}]);
      assert.match(sent.prompt,/original Base for camera, perspective and unchanged architectural edges ONLY/);
      assert.match(sent.prompt,/Ignore all its colors, materials, lighting, textures and outdated object silhouettes/);
      assert.match(sent.prompt,/CURRENT VISIBLE COMPOSITION/);
      assert.match(sent.prompt,/painted colors, hue, saturation/);
      assert.doesNotMatch(sent.prompt,/Brown wall|Use brown wood|Image 2 is the aligned original Base/);
      assert.equal(sent.mask,undefined);assert.equal(sent.model,'gpt-image-2.6-sunburst');
    });
    await t.test(`Initial Master stays High when requested quality is ${quality}`,async()=>{
      await generate(request({base,quality}),false,'master');
      assert.equal(sent.quality,'high');assert.deepEqual(sent.images,[{image_url:base}]);
      assert.equal(sent.size,'2048x1536');
      assert.equal(sent.mask,undefined);assert.equal(sent.model,'gpt-image-2.6-sunburst');
    });
  }
  await t.test('Region Guide is ignored, including legacy payloads',async()=>{
    await generate(request({guide:'invalid-and-must-not-be-forwarded',references:[base]}),true);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base},{image_url:base}]);
    assert.equal(sent.guide,undefined);assert.equal(sent.quality,'medium');
  });
  await t.test('initial references supply materials and style while Base owns geometry',async()=>{
    const reference=image(384,384);
    await generate(request({references:[reference]}),false,'master');
    assert.deepEqual(sent.images,[{image_url:base},{image_url:reference}]);
    assert.match(sent.prompt,/Image 1 is the sole authority for geometry/);
    assert.match(sent.prompt,/MATERIAL AND STYLE REFERENCES ONLY/);
    assert.match(sent.prompt,/Base always wins/);
  });
  await t.test('Harmonize optional references cannot override current choices by default',async()=>{
    const reference=image(384,384);
    await generate(request({references:[reference]}),false);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base},{image_url:reference}]);
    assert.match(sent.prompt,/current composition always wins unless the TASK explicitly requests/);
  });
  await t.test('Harmonize retains Base and prioritizes current geometry after geometry edits',async()=>{
    const reference=image(384,384);
    await generate(request({hasGeometryEdits:true,useBaseGeometryReference:false,references:[reference]}),false);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base},{image_url:reference}]);
    assert.match(sent.prompt,/CRITICAL GEOMETRY OVERRIDE/);
    assert.match(sent.prompt,/Image 1 is the definitive CURRENT geometry/);
    assert.match(sent.prompt,/never restore missing objects or old shapes/);
    assert.match(sent.prompt,/Do not resurrect inactive historical Options/);
    await generate(request({hasGeometryEdits:false}),false);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base}]);
    assert.doesNotMatch(sent.prompt,/CRITICAL GEOMETRY OVERRIDE/);
    await generate(request({hasGeometryEdits:true,mode:'chat'}),false);
    assert.doesNotMatch(sent.prompt,/CRITICAL GEOMETRY OVERRIDE/);
  });
  await t.test('composition chat sends latest collage, Base, markup and style references in order',async()=>{
    const markup=image(256,256),reference=image(384,384);
    await generate(request({mode:'chat',markup,references:[reference]}),false);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base},{image_url:markup},{image_url:reference}]);
    assert.match(sent.prompt,/FULL COMPOSITION EDIT/);
    assert.match(sent.prompt,/Image 3 is the current composition with user-drawn arrows/);
    assert.match(sent.prompt,/remove every mark/);
    assert.match(sent.prompt,/final 1 images are MATERIAL AND STYLE REFERENCES ONLY/);
    assert.equal(sent.mask,undefined);
  });
  await t.test('masked material edits retain object identity and the current scene context',async()=>{
    const context=image(1000,700),reference=image(384,384);
    await generate(request({context,targetObject:'Door',crop:{x:200,y:100,width:256,height:256,imageWidth:1000,imageHeight:700},references:[reference]}),true);
    assert.deepEqual(sent.images,[{image_url:collage},{image_url:base},{image_url:context},{image_url:reference}]);
    assert.deepEqual(sent.mask,{image_url:mask});
    assert.match(sent.prompt,/selected object is described as: Door/);
    assert.match(sent.prompt,/RESOLVED EDIT TARGET \(scene context\): Door/);
    assert.match(sent.prompt,/transparent part of the input mask means EDIT HERE/);
    assert.match(sent.prompt,/preserve its leaf, frame, opening, handle/);
    assert.match(sent.prompt,/Image 3 is the FULL CURRENT COMPOSITION/);
    assert.match(sent.prompt,/x=200, y=100, width=256, height=256/);
    assert.match(sent.prompt,/output only the crop in Image 1/);
  });
  await t.test('Create requests real RGBA PNG with scene references and a placement guide, without clipping to the original mask',async()=>{
    const scene=image(1000,700),guide=image(256,256);
    const result=await generate(request({
      prompt:'Create a new blue lounge chair',
      createObject:true,context:scene,placementGuide:guide,
      crop:{x:200,y:100,width:256,height:256,imageWidth:1000,imageHeight:700}
    }),true);
    assert.equal(result.mimeType,'image/png');
    assert.equal(sent.background,'transparent');
    assert.equal(sent.output_format,'png');
    assert.equal(sent.output_compression,undefined);
    assert.equal(sent.mask,undefined);
    assert.deepEqual(sent.images,[
      {image_url:collage},{image_url:base},{image_url:scene},{image_url:guide}
    ]);
    assert.match(sent.prompt,/SCENE-CONDITIONED FOREGROUND OBJECT CREATION/);
    assert.match(sent.prompt,/TRUE TRANSPARENT PNG CONTRACT/);
    assert.match(sent.prompt,/PLACEMENT GUIDE: Image 4/);
    assert.match(sent.prompt,/MAXIMUM width and height/);
    assert.doesNotMatch(sent.prompt,/may extend beyond the approximate/);
    assert.match(sent.prompt,/Match the new object to the real scene perspective/);
    assert.doesNotMatch(sent.prompt,/MATERIAL \/ APPEARANCE GEOMETRY LOCK/);
  });
  await t.test('Create transparency does not affect full-image or regular regional edits',async()=>{
    await generate(request({createObject:true}),false);
    assert.equal(sent.output_format,'jpeg');
    assert.equal(sent.background,undefined);
    assert.equal(sent.mask,undefined);
    await generate(request({createObject:false}),true);
    assert.equal(sent.output_format,'jpeg');
    assert.deepEqual(sent.mask,{image_url:mask});
  });
  await t.test('legacy transparent cutout requests are ignored and always return opaque JPEG',async()=>{
    const result=await generate(request({transparentLayer:true,targetObject:'Wall with two door openings'}),true);
    assert.equal(result.mimeType,'image/jpeg');
    assert.equal(sent.background,undefined);
    assert.equal(sent.output_format,'jpeg');
    assert.equal(sent.output_compression,100);
    assert.deepEqual(sent.mask,{image_url:mask});
    assert.doesNotMatch(sent.prompt,/TRANSPARENT OUTPUT CONTRACT/);
    assert.match(sent.prompt,/Render complete, opaque scene pixels inside the edited area/);
  });
  await t.test('shape/create/remove never use transparent cutouts',async()=>{
    for(const editIntent of ['shape','create','remove']){
      const result=await generate(request({transparentLayer:true,editIntent}),true);
      assert.equal(result.mimeType,'image/jpeg');
      assert.equal(sent.output_format,'jpeg');
      assert.equal(sent.background,undefined);
    }
  });
  await t.test('full-image edits remain opaque even if transparency was requested',async()=>{
    const result=await generate(request({transparentLayer:true}),false);
    assert.equal(result.mimeType,'image/jpeg');
    assert.equal(sent.output_format,'jpeg');
    assert.equal(sent.background,undefined);
  });
  await t.test('invalid scene crops fail before a provider request',async()=>{
    await assert.rejects(generate(request({context:base,crop:{x:500,y:0,width:256,height:256,imageWidth:512,imageHeight:384}}),true),/Invalid crop context/);
  });
  await t.test('legacy Harmonize defaults to High; missing Base is rejected',async()=>{
    await generate(request({base}),false);assert.equal(sent.quality,'high');
    await assert.rejects(generate(request({base:undefined}),false),/Missing image/);
  });
  await t.test('invalid quality and mismatched masks fail before sending',async()=>{
    await assert.rejects(generate(request({quality:'ultra'}),true),/Quality must be/);
    await assert.rejects(generate(request({mask:image(128,256)}),true),/Mask dimensions/);
  });
  await t.test('OpenAI errors propagate without returning a false success',async()=>{
    global.fetch=async()=>({ok:false,status:429,json:async()=>({error:{message:'Rate limited'}})});
    await assert.rejects(generate(request(),true),{message:'Rate limited',status:429});
  });
});

test('first Master resolution is independent of Base pixel count and stays on the supported grid',()=>{
  const {target}=require('../master-resolution');
  assert.deepEqual(target(320,240),{width:2048,height:1536});assert.deepEqual(target(240,320),{width:1536,height:2048});
  assert.deepEqual(target(100,100),{width:1920,height:1920});assert.deepEqual(target(6000,4500),target(320,240));
  for(const [w,h] of [[900,600],[1280,720],[100,99],[1,3],[3,1]]){
    const size=target(w,h);assert.equal(size.width%16,0);assert.equal(size.height%16,0);assert(size.width*size.height<=3686400);assert(Math.max(size.width/size.height,size.height/size.width)<=3.01);
  }
  assert.equal(target(600,100),null);assert.equal(target(0,100),null);
});

test('authenticated project reuses the original base file without losing current composition or mask',async t=>{
  const original=global.fetch,requests=[];
  t.after(()=>{global.fetch=original});
  global.fetch=async(url,options)=>{
    requests.push({url,body:options.body});
    if(url.endsWith('/files'))return {ok:true,json:async()=>({id:'file-test123',expires_at:Math.floor(Date.now()/1000)+3600})};
    return {ok:true,json:async()=>({data:[{b64_json:'mock-image'}],usage:{input_tokens:10,output_tokens:3}})};
  };
  const r=request({projectId:'123e4567-e89b-42d3-a456-426614174000'});
  r.account={id:'test-user',environment:'test'};
  const first=await generate(r,true);
  assert.match(first.baseImageReference,/^file-test123\./);
  assert.equal(requests[0].body.get('expires_after[seconds]'),'3600');
  const sent=JSON.parse(requests[1].body);
  assert.deepEqual(sent.images,[{image_url:collage},{file_id:'file-test123'}]);
  assert.deepEqual(sent.mask,{image_url:mask});
  r.body.baseImageReference=first.baseImageReference;
  await generate(r,false,'harmonize');
  assert.equal(requests.filter(x=>x.url.endsWith('/files')).length,1);
  assert.deepEqual(JSON.parse(requests.at(-1).body).images,[{image_url:collage},{file_id:'file-test123'}]);
  r.body.base=image(640,384);
  await generate(r,false,'harmonize');
  assert.equal(requests.filter(x=>x.url.endsWith('/files')).length,2);
});

test('Responses anchors are scoped to exact inputs, project, user, key and expiry; branches do not chain results',async t=>{
 const responses=require('../lib/responses-image-provider'),store=require('../lib/data-store');
 const original=global.fetch,oldStart=store.startGeneration,oldFinish=store.finishGeneration,requests=[],records=[];
 t.after(()=>{global.fetch=original;store.startGeneration=oldStart;store.finishGeneration=oldFinish});
 store.startGeneration=async()=>({id:'record'});store.finishGeneration=async(_a,_id,v)=>records.push(v);
 let roots=0;
 global.fetch=async(url,options)=>{
  assert.equal(url,'https://api.openai.com/v1/responses');
  const body=JSON.parse(options.body);requests.push(body);
  const usage={input_tokens:2000,output_tokens:20,input_tokens_details:{cached_tokens:1000}};
  if(!body.tools)return {ok:true,json:async()=>({id:'resp_root'+(++roots),status:'completed',usage})};
  return {ok:true,json:async()=>({id:'resp_child'+requests.length,status:'completed',usage,tool_usage:{image_gen:{input_tokens:1200,output_tokens:300,total_tokens:1500,input_tokens_details:{image_tokens:1000,text_tokens:200},cached_tokens:900,cached_tokens_details:{cached_image_tokens:800,cached_text_tokens:100}}},output:[{type:'image_generation_call',status:'completed',result:'mock-image'}]})};
 };
 const r=request({projectId:'123e4567-e89b-42d3-a456-426614174000',imageApi:'responses'});
 r.account={id:'test-user',environment:'test',role:'admin'};
 const first=await generate(r,true);
 assert.equal(first.usageDetails.anchor_miss_reason,1);assert.equal(first.usageDetails.anchor_candidates,0);
 assert.equal(roots,1);assert.equal(first.usage.total_tokens,1500);assert.equal(first.usageDetails.image_usage_source,1);assert.equal(first.usageDetails.cache_cost_known,1);assert.equal(first.contextReused,false);
 assert.equal(requests[0].input[0].content[0].image_url,collage);
 assert.equal(requests[0].store,true);assert.equal(requests[1].store,false);
 assert.equal(requests[1].previous_response_id,'resp_root1');
 assert.equal(requests[1].tools[0].input_image_mask.image_url,mask);
 r.body.imageContextAnchors=[first.imageContextAnchor];r.body.prompt='Alternative material';
 const second=await generate(r,true);
 assert.equal(second.usageDetails.anchor_miss_reason,0);assert.equal(second.usageDetails.anchor_candidates,1);
 assert.equal(roots,1);assert.equal(second.contextReused,true);assert.equal(requests.at(-1).previous_response_id,'resp_root1');
 const [id,hash,expires]=first.imageContextAnchor.split('.');
 assert.equal(responses.verify(r,first.imageContextAnchor,hash).id,id);
 assert.equal(responses.verify({...r,account:{...r.account,id:'another'}},first.imageContextAnchor,hash),null);
 assert.equal(responses.verify({...r,body:{...r.body,projectId:'another-project'}},first.imageContextAnchor,hash),null);
 assert.equal(responses.verify({...r,openAiApiKey:'sk-other-key'},first.imageContextAnchor,hash),null);
 assert.equal(responses.verify(r,first.imageContextAnchor,hash,Number(expires)),null);
 // Prompt/quality are branch arguments, not part of the stored image context.
 r.body.quality='high';
 const quality=await generate(r,true);
 assert.equal(roots,1);assert.equal(quality.contextReused,true);
 assert.equal(requests.at(-1).tools[0].quality,'high');
 // Change only mask bytes, retaining the same dimensions and all image inputs.
 const changedMask=Buffer.from(mask.split(',')[1],'base64');changedMask[40]=255;
 r.body.mask='data:image/png;base64,'+changedMask.toString('base64');
 const otherMask=await generate(r,true);
 assert.equal(roots,2);assert.equal(otherMask.contextReused,false);
 assert.equal(otherMask.usageDetails.anchor_miss_reason,2);assert.equal(otherMask.usageDetails.anchor_changed_fields,64);
 assert.equal(requests.at(-1).tools[0].input_image_mask.image_url,r.body.mask);
 assert.equal(requests.at(-2).input[0].content[0].image_url,collage);
 assert(!requests.at(-2).input[0].content.some(x=>x.image_url===r.body.mask));
 r.body.imageContextAnchors=[otherMask.imageContextAnchor,first.imageContextAnchor];
 const sameMask=await generate(r,true);
 assert.equal(roots,2);assert.equal(sameMask.contextReused,true);
 // Undo to the earlier mask uses its old root, not the most recent root.
 r.body.mask=mask;
 const undone=await generate(r,true);
 assert.equal(roots,2);assert.equal(undone.contextReused,true);
 assert.equal(requests.at(-1).previous_response_id,'resp_root1');
 // Current composition must be an exact match, too.
 r.body.context=image(384,256);
 const changed=await generate(r,true);
 assert.equal(roots,3);assert.equal(changed.contextReused,false);
 assert.equal(changed.usageDetails.anchor_changed_fields,8);
 // Moving the same encoded crop to another valid scene location cannot reuse its root.
 r.body.crop={x:0,y:0,width:256,height:256,imageWidth:512,imageHeight:384};
 const placed=await generate(r,true);
 assert.equal(roots,4);assert.equal(placed.contextReused,false);
 r.body.imageContextAnchors=[placed.imageContextAnchor,...r.body.imageContextAnchors];
 r.body.crop.x=1;
 const moved=await generate(r,true);
 assert.equal(roots,5);assert.equal(moved.contextReused,false);
 assert(records.some(v=>v.estimated_cost_usd>0));
});

test('Responses context fingerprint distinguishes every image role and ordered reference',()=>{
 const {hashContext}=require('../lib/responses-image-provider');
 const frame=url=>({url});
 const p={current:frame('crop'),base:frame('base'),context:frame('context'),references:[frame('ref1'),frame('ref2')],
  crop:{x:0,y:0,width:128,height:128,imageWidth:512,imageHeight:512}};
 const options={model:'gpt-image-2.6-sunburst',mask:{image_url:'mask'},prompt:'Red',quality:'low'};
 const key=(value=p,opts=options,regional=true,mode='edit')=>hashContext(value,regional,mode,opts);
 const original=key();
 assert.equal(key({...p,prompt:'Blue'},{...options,prompt:'Blue',quality:'high'}),original);
 for(const prop of ['current','base','context','placementGuide','markup']){
  assert.notEqual(key({...p,[prop]:frame('changed')}),original,prop);
 }
 assert.notEqual(key({...p,references:[...p.references].reverse()}),original);
 assert.notEqual(key({...p,references:[frame('ref3'),p.references[1]]}),original);
 assert.notEqual(key({...p,crop:{...p.crop,x:1}}),original);
 assert.notEqual(key({...p,editIntent:'remove'}),original);
 assert.notEqual(key(p,{...options,mask:{image_url:'different mask'}}),original);
 assert.notEqual(key(p,{...options,mask:undefined}),original);
 assert.notEqual(key(p,{...options,model:'another-model'}),original);
 assert.notEqual(key(p,options,false,'harmonize'),original);
});

test('anchor diagnostics distinguish missing, changed, expired and rejected scope without weakening exact-match validation',()=>{
 const r=require('../lib/responses-image-provider');
 const req={openAiApiKey:'sk-test-key',account:{id:'user',environment:'test'},body:{projectId:'project'}};
 const p={current:{url:'crop'},base:{url:'base'},context:{url:'composition'},references:[]};
 const opts={model:'gpt-image-2.6-sunburst',mask:{image_url:'mask'}};
 const parts=r.contextParts(p,true,'edit',opts),tag=r.diagnosticTag(req,parts);
 const token=r.sign(req,'resp_root1',parts.hash,Date.now()+60000,tag);
 assert.equal(r.selectAnchor(req,[token],parts,tag).reason,0);
 assert.equal(r.selectAnchor(req,[],parts,tag).reason,1);
 const changed=r.contextParts({...p,context:{url:'changed'}},true,'edit',opts),changedTag=r.diagnosticTag(req,changed);
 assert.equal(r.selectAnchor(req,[token],changed,changedTag).changes,8);
 assert.equal(r.selectAnchor(req,[r.sign(req,'resp_root1',parts.hash,Date.now()-1,tag)],parts,tag).reason,3);
 assert.equal(r.selectAnchor(req,['bad'],parts,tag).reason,4);
 assert.equal(r.selectAnchor({...req,body:{projectId:'other'}},[token],parts,tag).reason,5);
 const legacy=r.sign(req,'resp_root2',parts.hash,Date.now()+60000);
 assert.equal(r.selectAnchor(req,[legacy],parts,tag).reason,0);
 assert.equal(r.selectAnchor(req,[legacy],changed,changedTag).reason,2);
});

test('history branches reuse the signed state and raw-frame guards independently of JPEG/PNG encoding',async t=>{
 const store=require('../lib/data-store');
 const original=global.fetch,oldStart=store.startGeneration,oldFinish=store.finishGeneration,requests=[];
 t.after(()=>{global.fetch=original;store.startGeneration=oldStart;store.finishGeneration=oldFinish});
 store.startGeneration=async()=>({id:'record'});store.finishGeneration=async()=>{};
 let roots=0;
 global.fetch=async(url,options)=>{
  const body=JSON.parse(options.body);requests.push(body);
  if(!body.tools)return {ok:true,json:async()=>({id:'resp_history'+(++roots),status:'completed'})};
  return {ok:true,json:async()=>({output:[{type:'image_generation_call',status:'completed',result:'mock-image'}]})};
 };
 const guard=(w,h,p)=>({width:w,height:h,pixels:p.repeat(64)});
 const h=(id,p='a')=>({version:1,stateId:id.repeat(64),guards:{target:guard(256,256,p),base:guard(512,384,'b'),context:guard(256,256,p),mask:guard(256,256,'c')}});
 const r=request({projectId:'123e4567-e89b-42d3-a456-426614174000',imageApi:'responses',context:collage,crop:{x:0,y:0,width:256,height:256,imageWidth:512,imageHeight:384},imageHistory:h('1')});
 r.account={id:'test-user',environment:'test',role:'admin'};
 const originalState=await generate(r,true);
 assert.equal(originalState.usageDetails.history_lookup,1);
 assert.equal(originalState.usageDetails.anchor_miss_reason,7);
 assert.equal(originalState.imageContextAnchor.split('.')[5],'1'.repeat(64));
 r.body.imageHistory=h('2','d');r.body.imageContextAnchors=[];
 const option2=await generate(r,true);
 assert.equal(roots,2);
 r.body.imageHistory=h('3','e');r.body.imageContextAnchors=[];
 const option3=await generate(r,true);
 assert.equal(roots,3);
 // Return to Option 2. Even if the image container bytes differ, identical
 // raw pixel guards and signed history reuse the exact root for Option 2.
 const recoded=Buffer.from(collage.split(',')[1],'base64');recoded[40]=42;
 r.body.collage='data:image/png;base64,'+recoded.toString('base64');
 r.body.imageHistory=h('2','d');r.body.imageContextAnchors=[option3.imageContextAnchor,option2.imageContextAnchor,originalState.imageContextAnchor];
 r.body.prompt='Alternative finish';
 const option4=await generate(r,true);
 assert.equal(roots,3);assert.equal(option4.contextReused,true);
 assert.equal(requests.at(-1).previous_response_id,'resp_history2');
 r.body.imageHistory=h('1');const back=await generate(r,true);
 assert.equal(back.contextReused,true);assert.equal(requests.at(-1).previous_response_id,'resp_history1');
 // Same option ID but altered raw pixels: guard forces a new anchor.
 r.body.imageHistory=h('2','f');const painted=await generate(r,true);
 assert.equal(painted.contextReused,false);assert.equal(roots,4);
 assert.equal(painted.usageDetails.anchor_changed_fields,10);
});

test('anchor selection finds a matching root beyond the former 64-candidate limit',()=>{
 const r=require('../lib/responses-image-provider');
 const req={openAiApiKey:'sk-test-key',account:{id:'user',environment:'test'},body:{projectId:'project'}};
 const p={current:{url:'crop'},base:{url:'base'},context:{url:'composition'},references:[]};
 const opts={model:'gpt-image-2.6-sunburst',mask:{image_url:'mask'}};
 const parts=r.contextParts(p,true,'edit',opts),tag=r.diagnosticTag(req,parts);
 const tokens=Array.from({length:100},(_,i)=>r.sign(req,'resp_root'+i,(i+1).toString(16).padStart(64,'0')));
 tokens.push(r.sign(req,'resp_oldest',parts.hash,Date.now()+60000,tag));
 assert.equal(r.selectAnchor(req,tokens,parts,tag).anchor.id,'resp_oldest');
});
