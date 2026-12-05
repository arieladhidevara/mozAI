/* Dedicated alpha bounds scan; input bitmap belongs exclusively to this worker. */
self.onmessage=event=>{
  const {id,bitmap}=event.data;
  try{
    const w=bitmap.width,h=bitmap.height;
    const canvas=new OffscreenCanvas(w,h),ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(bitmap,0,0);
    const rgba=ctx.getImageData(0,0,w,h).data;
    let minX=w,minY=h,maxX=-1,maxY=-1;
    for(let y=0;y<h;y++)for(let x=0;x<w;x++)if(rgba[(y*w+x)*4+3]){
      minX=Math.min(minX,x);minY=Math.min(minY,y);maxX=Math.max(maxX,x);maxY=Math.max(maxY,y);
    }
    self.postMessage({id,box:maxX<0?null:{x:minX,y:minY,w:maxX-minX+1,h:maxY-minY+1}});
  }catch{self.postMessage({id,error:true});}
  finally{bitmap.close();}
};
