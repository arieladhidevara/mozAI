'use strict';
// Read-only organization billing; never use or expose an administrator key in the editor.
const DAY=86400;
async function actualBilling(days=7,{env=process.env,fetcher=fetch,now=Date.now()}={}){
  if(![1,7,30].includes(days))return {status:'invalid_period'};
  const key=env.OPENAI_ADMIN_KEY,project=env.MOZAI_BILLING_PROJECT_ID,keyId=env.MOZAI_BILLING_API_KEY_ID;
  if(!key||!project||!keyId)return {status:'not_configured'};
  const end=Math.floor(now/1000),start=Math.floor(end/DAY)*DAY-(days-1)*DAY;
  const params=new URLSearchParams({start_time:String(start),end_time:String(end),bucket_width:'1d',limit:String(days)});
  params.append('project_ids',project);params.append('api_key_ids',keyId);
  params.append('group_by','project_id');params.append('group_by','api_key_id');
  const result={status:'available',start_time:start,end_time:end,days,currency:'usd',total_usd:0,daily:[],retrieved_at:new Date(now).toISOString()};
  const byDay=new Map(),seen=new Set();
  const signal=AbortSignal.timeout(12000);
  try{
    for(let page=0;page<30;page++){
      const response=await fetcher('https://api.openai.com/v1/organization/costs?'+params,{headers:{Authorization:'Bearer '+key},signal,cache:'no-store'});
      if(!response.ok)return {status:'unavailable'};
      const data=await response.json();
      if(!Array.isArray(data.data)||typeof data.has_more!=='boolean')return {status:'unavailable'};
      for(const bucket of data.data){
        if(!Number.isSafeInteger(bucket.start_time)||!Array.isArray(bucket.results))return {status:'unavailable'};
        for(const row of bucket.results){
          // Fail closed rather than mislabel organization-wide or unattributed spend.
          if(row.project_id!==project||row.api_key_id!==keyId||row.amount?.currency!=='usd'||!Number.isFinite(row.amount?.value))return {status:'unavailable'};
          byDay.set(bucket.start_time,(byDay.get(bucket.start_time)||0)+row.amount.value);
        }
        if(!byDay.has(bucket.start_time))byDay.set(bucket.start_time,0);
      }
      if(!data.has_more){
        result.daily=[...byDay].sort((a,b)=>a[0]-b[0]).map(([start_time,amount_usd])=>({start_time,amount_usd}));
        result.total_usd=result.daily.reduce((sum,d)=>sum+d.amount_usd,0);
        return result;
      }
      if(typeof data.next_page!=='string'||!data.next_page||seen.has(data.next_page))return {status:'unavailable'};
      seen.add(data.next_page);params.set('page',data.next_page);
    }
  }catch{}
  return {status:'unavailable'};
}
module.exports={actualBilling};
