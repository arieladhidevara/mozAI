'use strict';
const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
function normalize(raw){
 if(!raw||typeof raw!=='object')return null;
 const input=count(raw.input_tokens),output=count(raw.output_tokens),total=count(raw.total_tokens);
 // Tool families can report zero counts when usage is unavailable. A real image
 // generation cannot have zero output tokens; do not turn such rows into $0.
 if(!(output>0))return null;
 const detail=raw.input_tokens_details||{},cache=raw.cached_tokens_details||detail.cached_tokens_details||{};
 const image=count(detail.image_tokens),text=count(detail.text_tokens);
 const cached=count(raw.cached_tokens??detail.cached_tokens);
 const ci=count(cache.cached_image_tokens??cache.image_tokens??detail.cached_image_tokens);
 const ct=count(cache.cached_text_tokens??cache.text_tokens??detail.cached_text_tokens);
 const outImage=count(raw.output_tokens_details?.image_tokens),outText=count(raw.output_tokens_details?.text_tokens);
 const normalized={input_tokens:input,output_tokens:output,total_tokens:total??(input!==null?input+output:null),input_tokens_details:{image_tokens:image,text_tokens:text}};
 if(cached!==null)normalized.input_tokens_details.cached_tokens=cached;
 if(ci!==null)normalized.input_tokens_details.cached_image_tokens=ci;
 if(ct!==null)normalized.input_tokens_details.cached_text_tokens=ct;
 if(outImage!==null||outText!==null)normalized.output_tokens_details={image_tokens:outImage,text_tokens:outText};
 return normalized;
}
function extract(data){
 const calls=(Array.isArray(data?.output)?data.output:[]).filter(x=>x.type==='image_generation_call');
 // Aggregate usage covers the whole hosted tool family; never sum it again
 // with the per-call breakdown. Prefer the official response-level field.
 const aggregate=normalize(data?.tool_usage?.image_gen);
 const item=calls.length===1?normalize(calls[0].usage):null;
 if(aggregate){
  // If only one image was invoked, a complete item-level record can supply
  // otherwise omitted fields, but only when the provider totals agree.
  if(item&&aggregate.input_tokens===item.input_tokens&&aggregate.output_tokens===item.output_tokens&&aggregate.total_tokens===item.total_tokens){
   for(const [key,value] of Object.entries(item.input_tokens_details)){
    if(aggregate.input_tokens_details[key]==null&&value!=null)aggregate.input_tokens_details[key]=value;
   }
   if(!aggregate.output_tokens_details&&item.output_tokens_details)aggregate.output_tokens_details=item.output_tokens_details;
  }
  return {usage:aggregate,source:1};
 }
 if(item)return {usage:item,source:2};
 return {usage:null,source:0};
}
module.exports={extract,normalize};
