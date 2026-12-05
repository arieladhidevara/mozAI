/* Local, opt-in diagnostics. No network calls or project contents. */
(function(root){
  'use strict';
  const samples=new Map(),maxSamples=256;
  const allowed=new Set(['render','regional-encode','full-encode','master-encode','project-save','project-open','recovery-save']);
  let enabled=false;
  const now=()=>root.performance.now();
  function start(){return enabled?now():null;}
  function end(name,started){
    if(!enabled||started===null||!allowed.has(name))return;
    const elapsed=now()-started;
    if(!Number.isFinite(elapsed)||elapsed<0)return;
    let values=samples.get(name);
    if(!values){values=[];samples.set(name,values);}
    if(values.length===maxSamples)values.shift();
    values.push(elapsed);
  }
  function report(){
    return Object.fromEntries([...samples].map(([name,values])=>{
      const sorted=[...values].sort((a,b)=>a-b),q=p=>sorted[Math.ceil(sorted.length*p)-1];
      return [name,{samples:sorted.length,p50Ms:q(.5),p95Ms:q(.95),maxMs:sorted[sorted.length-1]}];
    }));
  }
  root.MozAIPerformance=Object.freeze({enable(){enabled=true;},disable(){enabled=false;},clear(){samples.clear();},start,end,report});
})(globalThis);
