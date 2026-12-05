'use strict';
/* Published standard token rates, USD per million. Estimates only; not a billing ledger.
   File references do not imply discounted model input. */
const MODELS=['gpt-image-1.5','gpt-image-2','gpt-image-2.5-sunburst','gpt-image-2.6-sunburst'];
const RATES={
  'gpt-image-1.5':{image:8,text:5,output:32,cachedImage:2,cachedText:1.25},
  'gpt-image-2':{image:4,text:2.5,output:15,cachedImage:1,cachedText:.625},
  'gpt-image-2.5-sunburst':{image:8,text:5,output:30,cachedImage:2,cachedText:1.25},
  'gpt-image-2.6-sunburst':{image:8,text:5,output:30,cachedImage:2,cachedText:1.25}
};
const number=v=>Number.isSafeInteger(v)&&v>=0?v:null;
const usd=n=>Math.round(n/1e6*1e8)/1e8;
function baseUsage(usage){
  const input=number(usage?.input_tokens??usage?.total_input_tokens),out=number(usage?.output_tokens??usage?.total_output_tokens);
  return {input_tokens:input,output_tokens:out,total_tokens:number(usage?.total_tokens)??(input!==null&&out!==null?input+out:null)};
}
function usageFromModel(usage,model){
  const totals=baseUsage(usage),detail=usage?.input_tokens_details, rates=RATES[model];
  const image=number(detail?.image_tokens),text=number(detail?.text_tokens),out=totals.output_tokens;
  const outputImage=number(usage?.output_tokens_details?.image_tokens),outputText=number(usage?.output_tokens_details?.text_tokens);
  const complete=Boolean(rates)&&image!==null&&text!==null&&out!==null&&totals.input_tokens===image+text&&
    (totals.total_tokens===null||totals.total_tokens===totals.input_tokens+out)&&
    (outputImage===null||outputImage===out)&&(outputText===null||outputText===0);
  const cached=number(detail?.cached_tokens??usage?.cached_tokens);
  const cacheDetail=usage?.cached_tokens_details??detail?.cached_tokens_details;
  const ci=number(detail?.cached_image_tokens??cacheDetail?.cached_image_tokens??cacheDetail?.image_tokens);
  const ct=number(detail?.cached_text_tokens??cacheDetail?.cached_text_tokens??cacheDetail?.text_tokens);
  // Only apply discounted modality rates when the provider explicitly supplies a valid split.
  // If a positive aggregate cache count has no split, price conservatively at standard rates.
  const split=ci!==null&&ct!==null&&image!==null&&text!==null&&ci<=image&&ct<=text&&(cached===null||ci+ct===cached);
  // A missing or unsplit cache count is not proof of zero cache usage.
  const cacheKnown=complete&&(split||cached===0&&(ci===null||ci===0)&&(ct===null||ct===0));
  const ii=complete?(image-(split?ci:0))*rates.image+(split?ci*rates.cachedImage:0):null;
  const ti=complete?(text-(split?ct:0))*rates.text+(split?ct*rates.cachedText:0):null;
  const oo=complete?out*rates.output:null;
  return {...totals,image_input_tokens:image,text_input_tokens:text,
    image_input_cost_usd:complete?usd(ii):null,text_input_cost_usd:complete?usd(ti):null,image_output_cost_usd:complete?usd(oo):null,
    estimated_cost_usd:complete?usd(ii+ti+oo):null,
    cached_input_tokens:split?ci+ct:cached,cache_cost_known:cacheKnown};
}
function accountUsage(usage,model){
  const totals=baseUsage(usage);
  if(Object.hasOwn(RATES,model))return {...totals,estimated_cost_usd:usageFromModel(usage,model).estimated_cost_usd};
  const textRates=model==='gpt-4.1-mini'||model==='gpt-4.1-mini-2025-04-14'?[.4,.1,1.6]:
    model==='gpt-5.4-mini'||model==='gpt-5.4-mini-2026-03-17'?[.75,.075,4.5]:null;
  if(textRates){
    const input=totals.input_tokens,out=totals.output_tokens,cached=number(usage?.input_tokens_details?.cached_tokens)??0;
    return {...totals,estimated_cost_usd:input!==null&&out!==null&&cached<=input?usd((input-cached)*textRates[0]+cached*textRates[1]+out*textRates[2]):null};
  }
  // Unknown/non-OpenAI providers: retain token totals without inventing prices.
  return {...totals,estimated_cost_usd:null};
}
module.exports={MODELS,RATES,usageFromModel,accountUsage};
