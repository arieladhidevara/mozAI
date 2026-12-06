/* Exact-input, session-only context reuse. Never cache a generated image. */
(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MozAISemanticContext=api;
})(globalThis,function(){
  function create({maxBytes=8*1024*1024,ttl=15*60*1000,now=()=>Date.now()}={}){
    const entries=new Map();let bytes=0;
    function drop(key){const v=entries.get(key);if(v){bytes-=v.size;entries.delete(key);}}
    function clear(){entries.clear();bytes=0;}
    async function resolve(scope,input,load){
      if(!scope)return load();
      // Exact comparison of the actual encoded crop, prompt, and labels.
      // No similarity guesses and no cross-project or cross-account reuse.
      const key=JSON.stringify([scope,input.image,input.prompt,input.selectedObjects]);
      const size=key.length*2;
      const existing=entries.get(key);
      if(existing&&existing.expires>now()){
        entries.delete(key);entries.set(key,existing);return existing.promise;
      }
      drop(key);
      if(size>maxBytes)return load();
      while(bytes+size>maxBytes&&entries.size)drop(entries.keys().next().value);
      const entry={size,expires:now()+ttl,promise:null};
      entry.promise=Promise.resolve().then(load).then(result=>{
        if(!(result?.confidence>=.8&&typeof result.targetObject==='string'&&result.targetObject.trim())){
          if(entries.get(key)===entry)drop(key);
        }
        return result;
      },error=>{if(entries.get(key)===entry)drop(key);throw error;});
      entries.set(key,entry);bytes+=size;return entry.promise;
    }
    return {resolve,clear,stats:()=>({entries:entries.size,bytes})};
  }
  return {create};
});
