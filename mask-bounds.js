/* Lazy worker with an exact synchronous fallback on unsupported browsers. */
(function(root){
  'use strict';
  let worker=null,serial=0,idle=null,disabled=false;
  const pending=new Map();
  function stop(){
    if(idle)clearTimeout(idle);idle=null;
    worker?.terminate();worker=null;
    for(const job of pending.values()){clearTimeout(job.timer);job.reject(Error('Worker unavailable.'));}
    pending.clear();
  }
  function start(){
    if(worker)return worker;
    worker=new Worker('/mask-bounds-worker.js');
    worker.onmessage=event=>{
      const {id,box,error}=event.data,job=pending.get(id);if(!job)return;
      pending.delete(id);clearTimeout(job.timer);
      if(error)job.reject(Error('Mask scan unavailable.'));else job.resolve(box);
      if(!pending.size){clearTimeout(idle);idle=setTimeout(stop,15000);}
    };
    worker.onerror=()=>{disabled=true;stop();};
    return worker;
  }
  async function bounds(mask,fallback){
    if(disabled||!root.Worker||!root.OffscreenCanvas||!root.createImageBitmap||mask.width*mask.height<1000000)return fallback(mask);
    let bitmap;
    try{
      bitmap=await root.createImageBitmap(mask);
      const instance=start();clearTimeout(idle);idle=null;
      const id=++serial;
      return await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{disabled=true;stop();},5000);
        pending.set(id,{resolve,reject,timer});
        try{instance.postMessage({id,bitmap},[bitmap]);bitmap=null;}
        catch(error){pending.delete(id);clearTimeout(timer);reject(error);}
      });
    }catch{return fallback(mask);}
    finally{bitmap?.close?.();}
  }
  root.MozAIMaskBounds={bounds};
})(globalThis);
