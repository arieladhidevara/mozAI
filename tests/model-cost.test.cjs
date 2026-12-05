const test=require('node:test');
const assert=require('node:assert/strict');
const {MODELS,usageFromModel}=require('../lib/model-cost');
test('Object ID Lab includes 1.5, 2, 2.5 and 2.6',()=>{
  assert.deepEqual(MODELS,['gpt-image-1.5','gpt-image-2','gpt-image-2.5-sunburst','gpt-image-2.6-sunburst']);
});
test('each model is priced with its own published image token rates',()=>{
  const usage={input_tokens:1200,output_tokens:300,total_tokens:1500,input_tokens_details:{image_tokens:1000,text_tokens:200}};
  const actual=usageFromModel(usage,'gpt-image-1.5');
  assert.equal(actual.estimated_cost_usd,.0186);
  assert.equal(actual.image_input_cost_usd,.008);
  assert.equal(actual.text_input_cost_usd,.001);
  assert.equal(actual.image_output_cost_usd,.0096);
  assert.equal(actual.input_tokens,1200);
  assert.equal(actual.output_tokens,300);
  assert.equal(usageFromModel(usage,'gpt-image-2').estimated_cost_usd,.009);
  assert.equal(usageFromModel(usage,'gpt-image-2.5-sunburst').estimated_cost_usd,.018);
  assert.equal(usageFromModel(usage,'gpt-image-2.6-sunburst').estimated_cost_usd,.018);
});
test('missing modality breakdown is unknown, never estimated as zero',()=>{
  const result=usageFromModel({input_tokens:1200,output_tokens:300,total_tokens:1500},'gpt-image-2');
  assert.equal(result.estimated_cost_usd,null);
  assert.equal(result.image_input_cost_usd,null);
  assert.equal(result.image_output_cost_usd,null);
});

test('cached image costs use explicit modality counts and never discard a complete standard estimate',()=>{
 const {accountUsage}=require('../lib/model-cost');
 const usage={input_tokens:1200,output_tokens:300,total_tokens:1500,input_tokens_details:{image_tokens:1000,text_tokens:200,cached_tokens:900,cached_image_tokens:800,cached_text_tokens:100}};
 assert.equal(accountUsage(usage,'gpt-image-2.6-sunburst').estimated_cost_usd,.012825);
 delete usage.input_tokens_details.cached_image_tokens;delete usage.input_tokens_details.cached_text_tokens;
 assert.equal(accountUsage(usage,'gpt-image-2.6-sunburst').estimated_cost_usd,.018);
});
test('supporting GPT calls include cached inputs and outputs at standard model rates',()=>{
 const {accountUsage}=require('../lib/model-cost');
 assert.equal(accountUsage({input_tokens:10000,output_tokens:1000,input_tokens_details:{cached_tokens:6000}},'gpt-4.1-mini').estimated_cost_usd,.0038);
 assert.equal(accountUsage({input_tokens:10000,output_tokens:1000},'unknown').estimated_cost_usd,null);
});

test('Responses controller model is priced separately from image generation',()=>{
 const {accountUsage}=require('../lib/model-cost');
 assert.equal(accountUsage({input_tokens:10000,output_tokens:1000,input_tokens_details:{cached_tokens:6000}},'gpt-5.4-mini-2026-03-17').estimated_cost_usd,.00795);
});
