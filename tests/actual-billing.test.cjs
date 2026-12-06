'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const {actualBilling}=require('../lib/actual-billing');
const env={OPENAI_ADMIN_KEY:'test-only',MOZAI_BILLING_PROJECT_ID:'proj_test',MOZAI_BILLING_API_KEY_ID:'key_test'};
const now=Date.UTC(2026,11,6,12);
const row=value=>({project_id:'proj_test',api_key_id:'key_test',amount:{value,currency:'usd'}});
const page=(data,has_more=false,next_page=null)=>({ok:true,json:async()=>({data,has_more,next_page})});
test('missing credentials do not call provider or report zero',async()=>{
  assert.deepEqual(await actualBilling(1,{env:{},fetcher:()=>{throw Error('unexpected')}}),{status:'not_configured'});
});
test('scoped billing aggregates paginated results, not estimated token prices',async()=>{
  let calls=0;
  const result=await actualBilling(7,{env,now,fetcher:async(url,opts)=>{
    const p=new URL(url).searchParams;
    assert.equal(p.get('project_ids'),'proj_test');assert.equal(p.get('api_key_ids'),'key_test');
    assert.equal(opts.headers.Authorization,'Bearer test-only');
    if(++calls===1)return page([{start_time:1796515200,results:[row(.2)]}],true,'next');
    assert.equal(p.get('page'),'next');
    return page([{start_time:1796601600,results:[row(.05)]}]);
  }});
  assert.equal(result.status,'available');assert.equal(result.total_usd,.25);assert.equal(calls,2);
});
test('scope mismatch, provider errors and invalid currency fail closed',async()=>{
  for(const fetcher of [async()=>page([{start_time:1,results:[{...row(.25),api_key_id:'other'}]}]),async()=>({ok:false}),async()=>page([{start_time:1,results:[{...row(.25),amount:{value:.25,currency:'eur'}}]}])]){
    assert.deepEqual(await actualBilling(1,{env,now,fetcher}),{status:'unavailable'});
  }
});
test('successful empty provider result is distinct from unavailable',async()=>{
  assert.equal((await actualBilling(1,{env,now,fetcher:async()=>page([])})).total_usd,0);
});
