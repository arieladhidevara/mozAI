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
    assert.doesNotMatch(sent.prompt,/selected object is described as:|RESOLVED EDIT TARGET/);
    assert.match(sent.prompt,/The mask alone identifies the edit location/);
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
  await t.test('material edits do not leak mistaken labels or earlier material history',async()=>{
    await generate(request({
      targetObject:'Reflective pavement close to water',
      prompt:'Replace the selected floor with light gray concrete',
      projectPrompt:'Create a reflecting pool',
      regions:[{color:'#ff0000',prompt:'Previous dark water option',active:true}]
    }),true);
    assert.match(sent.prompt,/MATERIAL EDIT CONTRACT/);
    assert.match(sent.prompt,/The mask alone identifies the edit location/);
    assert.match(sent.prompt,/Preserve the selected object type, physical function, continuous surface and boundaries/);
    assert.match(sent.prompt,/apply it consistently across the entire selected surface including all parts touching image edges/);
    assert.match(sent.prompt,/Replace the selected floor with light gray concrete/);
    assert.doesNotMatch(sent.prompt,/Reflective pavement close to water|Create a reflecting pool|Previous dark water option/);
    assert.match(sent.prompt,/Never reinterpret a surface appearance, lighting effect, ambiguous visual feature, or image boundary as a different physical object/);
    assert.doesNotMatch(sent.prompt,/\b(?:pool|pond|water)\b/i);
    assert.deepEqual(sent.mask,{image_url:mask});
  });
  await t.test('material semantic isolation does not alter Create, Shape or Remove prompts',async()=>{
    for(const editIntent of ['shape','remove']){
      await generate(request({editIntent,targetObject:'Existing chair',prompt:'Modify selected chair'}),true);
      assert.doesNotMatch(sent.prompt,/MATERIAL EDIT CONTRACT/);
      assert.match(sent.prompt,/Existing chair/);
    }
    await generate(request({createObject:true,prompt:'Create a reflecting pool'}),true);
    assert.doesNotMatch(sent.prompt,/MATERIAL EDIT CONTRACT/);
    assert.match(sent.prompt,/Create a reflecting pool/);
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
  const rawBase=r.body.base;
  delete r.body.base;r.body.baseImageHandle=first.baseImageHandle;
  await generate(r,false,'harmonize');
  assert.equal(requests.filter(x=>x.url.endsWith('/files')).length,1);
  assert.deepEqual(JSON.parse(requests.at(-1).body).images,[{image_url:collage},{file_id:'file-test123'}]);
  delete r.body.baseImageHandle;r.body.base=rawBase;
  r.body.base=image(640,384);
  await generate(r,false,'harmonize');
  assert.equal(requests.filter(x=>x.url.endsWith('/files')).length,2);
});

test('legacy Responses opt-in cannot activate the retired image-generation route',async t=>{
 const original=global.fetch,requests=[];
 t.after(()=>{global.fetch=original});
 global.fetch=async(url,options)=>{
  requests.push(url);
  assert.equal(url,'https://api.openai.com/v1/images/edits');
  return {ok:true,json:async()=>({data:[{b64_json:'mock-image'}],usage:{input_tokens:100,output_tokens:50,total_tokens:150}})};
 };
 // Leave projectId absent so the independent base-file optimization is not used.
 // An old client can still send retired settings: they must never select Responses.
 const r=request({imageApi:'responses',imageContextAnchors:['resp_legacy']});
 r.account={id:'test-user',environment:'test',role:'admin'};
 const result=await generate(r,true);
 assert.deepEqual(requests,['https://api.openai.com/v1/images/edits']);
 assert.equal(result.imageContextAnchor,undefined);
 assert.equal(result.usage.total_tokens,150);
});
