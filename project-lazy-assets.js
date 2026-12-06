/* Conservative V2 import planning. Only a standalone, inactive appearance
   with complete previews may be deferred; all other graph references stay eager. */
(function(root,factory){
  const api=factory();if(typeof module==='object'&&module.exports)module.exports=api;else root.MozAIProjectLazy=api;
})(globalThis,function(){
  function plan(data){
    const state=data?.state,thumbs=data?.ui?.optionThumbnails;
    if(!state||!thumbs||typeof thumbs!=='object'||!Array.isArray(state.sources?.$map)||!Array.isArray(state.patches?.$map)||!Array.isArray(state.groups))return [];
    const sources=state.sources.$map,patches=new Map(state.patches.$map);
    const pinned=new Set([state.pendingSourceId]);
    for(const group of state.groups){
      if(!group||typeof group!=='object')return [];
      pinned.add(patches.get(group.active)?.sourceId);
    }
    for(const id of [state.editingPatchId,state.selectedPatchId,state.selectionTargetPatchId,state.brushTargetId])pinned.add(patches.get(id)?.sourceId);
    const bySource=new Map();
    for(const [id,p] of patches){
      if(!p||typeof p!=='object')return [];
      if(p.generating||p.awaitingResult||p.createCleanupPending||p.editMode==='shape'||p.editMode==='remove'||p.createObject)pinned.add(p.sourceId);
      if(!bySource.has(p.sourceId))bySource.set(p.sourceId,[]);
      bySource.get(p.sourceId).push(id);
    }
    // A source referenced by undo, redo, reconstruction, or another graph is
    // not an eligible standalone appearance. Conservative string scanning.
    const dependencies=[state.undo,state.redo,state.objectReconstruction,state.cutHistory,data.premium];
    const mentioned=new Set(),counts=new Map();
    const scan=(value,strings=false)=>{
      const stack=[value];
      while(stack.length){
        const x=stack.pop();
        if(typeof x==='string'){if(strings)mentioned.add(x);continue;}
        if(!x||typeof x!=='object')continue;
        for(const [key,v] of Object.entries(x)){
          if(!strings&&(key==='$canvas'||key==='$imageData'))counts.set(v,(counts.get(v)||0)+1);
          else stack.push(v);
        }
      }
    };
    for(const d of dependencies)scan(d,true);
    scan([data.state,data.premium,data.queue]);
    const validThumb=id=>typeof thumbs[id]==='string'&&thumbs[id].length<100000&&/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(thumbs[id]);
    const candidates=[];
    for(const [id,source] of sources){
      const imageId=source?.canvas?.$canvas,ids=bySource.get(id)||[];
      if(!source?.revealComplete||!source.crop||pinned.has(id)||mentioned.has(id)||!ids.length||
         ids.some(p=>mentioned.has(p)||!validThumb(p))||!Number.isInteger(imageId)||counts.get(imageId)!==1||
         !data.images?.[imageId]?.blob)continue;
      candidates.push({sourceId:id,imageId});
    }
    return candidates;
  }
  return {plan};
});
