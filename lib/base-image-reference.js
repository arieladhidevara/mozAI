'use strict';
// Files API references reduce repeated uploads, NOT necessarily billed tokens.
// Scoped to a verified project, exact image contents and the current BYOK key.
// OpenAI automatically expires uploaded source files after one hour.
const {createHash,createHmac,timingSafeEqual}=require('node:crypto');
const TTL=3600, MAX=64;
const pending=new Map();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const fileId=/^file[-_][A-Za-z0-9_-]{3,200}$/;
function scope(req,base){
  if(process.env.MOZAI_BASE_FILE_REUSE==='off'||!req.account?.id||!uuid.test(req.body?.projectId||''))return null;
  const hash=createHash('sha256').update(base.type).update(base.bytes).digest('hex');
  return JSON.stringify([req.account.id,req.account.environment,req.body.projectId,hash]);
}
function signature(key,scope,id,expires){return createHmac('sha256',key).update(JSON.stringify(['mozai-base-v1',scope,id,expires])).digest('hex')}
function verify(token,key,context,now=Date.now()){
  if(typeof token!=='string'||token.length>400)return null;
  const [id,exp,mac,...rest]=token.split('.');
  const expires=Number(exp);
  if(rest.length||!fileId.test(id)||!Number.isSafeInteger(expires)||expires<=now+10000||expires>now+TTL*1000||! /^[a-f0-9]{64}$/.test(mac||''))return null;
  return timingSafeEqual(Buffer.from(mac,'hex'),Buffer.from(signature(key,context,id,expires),'hex'))?{id,expires,token}:null;
}
async function upload(key,context,base,signal){
  const form=new FormData();
  form.append('purpose','user_data');
  form.append('expires_after[anchor]','created_at');
  form.append('expires_after[seconds]',String(TTL));
  form.append('file',new Blob([base.bytes],{type:'image/'+base.type}),'mozai-base.'+base.type);
  const response=await fetch('https://api.openai.com/v1/files',{method:'POST',headers:{Authorization:'Bearer '+key},body:form,signal});
  if(!response.ok)return null;
  const data=await response.json();
  if(!fileId.test(data.id||''))return null;
  const expires=Math.min(Date.now()+(TTL-60)*1000,Number.isFinite(data.expires_at)?data.expires_at*1000-10000:Infinity);
  if(expires<=Date.now()+10000)return null;
  return {id:data.id,expires,token:data.id+'.'+expires+'.'+signature(key,context,data.id,expires)};
}
async function getReference(req,base){
  const context=scope(req,base);
  if(!context)return null;
  const key=req.openAiApiKey,cacheKey=signature(key,context,'pending',0);
  const supplied=verify(req.body.baseImageReference,key,context);
  if(supplied)return supplied;
  const previous=pending.get(cacheKey);
  if(previous&&previous.until>Date.now())return previous.promise;
  if(previous)pending.delete(cacheKey);
  while(pending.size>=MAX)pending.delete(pending.keys().next().value);
  const entry={until:Date.now()+15000,promise:null};
  const ctrl=new AbortController(),timer=setTimeout(()=>ctrl.abort(),12000);
  entry.promise=upload(key,context,base,ctrl.signal).catch(()=>null).then(value=>{
    if(value)entry.until=value.expires-10000;
    else if(pending.get(cacheKey)===entry)pending.delete(cacheKey);
    return value;
  }).finally(()=>clearTimeout(timer));
  pending.set(cacheKey,entry);
  return entry.promise;
}
function invalidate(req,base){
  const context=scope(req,base);
  if(context)pending.delete(signature(req.openAiApiKey,context,'pending',0));
}
module.exports={getReference,invalidate,verify,signature};
