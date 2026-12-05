const MODEL='gpt-image-2.6-sunburst';
function input(data,allowed=['jpeg','png','webp'],maxBytes=2700000){
  if(typeof data!=='string')throw Error('Missing image');
  const m=/^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(data);
  if(!m||!allowed.includes(m[1])||m[2].length>Math.ceil(maxBytes*4/3)+8)throw Error('Invalid image format or size');
  const bytes=Buffer.from(m[2],'base64');
  if(bytes.length>maxBytes||bytes.length<64)throw Error('Invalid image size');
  if(m[1]==='png' && bytes.subarray(0,8).toString('hex')!=='89504e470d0a1a0a')throw Error('Invalid PNG');
  if(m[1]==='jpeg' && bytes.subarray(0,2).toString('hex')!=='ffd8')throw Error('Invalid JPEG');
  if(m[1]==='webp' && bytes.toString('ascii',0,4)!=='RIFF')throw Error('Invalid WEBP');
  return {url:data,type:m[1],bytes};
}
function dimensions(obj){
  const b=obj.bytes;
  if(obj.type==='png')return {w:b.readUInt32BE(16),h:b.readUInt32BE(20)};
  if(obj.type==='jpeg'){
    let i=2;
    while(i+9<b.length){
      if(b[i]!==0xff){i++;continue}
      const mark=b[i+1];i+=2;
      if(mark===0xd9||mark===0xda)break;
      if(mark===0x00||mark===0xff||mark===0x01||(mark>=0xd0&&mark<=0xd7))continue;
      if(i+2>b.length)break;
      const n=b.readUInt16BE(i);
      if(n<2||i+n>b.length)break;
      if([0xc0,0xc1,0xc2,0xc3,0xc5,0xc6,0xc7,0xc9,0xca,0xcb,0xcd,0xce,0xcf].includes(mark))return {w:b.readUInt16BE(i+5),h:b.readUInt16BE(i+3)};
      i+=n;
    }
  }
  return null;
}
function compact(text,limit=4000){return typeof text==='string'?text.trim().slice(0,limit):''}
function annotations(value){
  return (Array.isArray(value)?value:[]).slice(0,24).map((a,i)=>({
    index:i+1,color:/^#[0-9a-f]{6}$/i.test(a.color||'')?a.color:'#a6a6a6',
    prompt:compact(a.prompt,240),active:Boolean(a.active)
  }));
}
function validate(req,regional){
  if(Number(req.headers['content-length']||0)>4400000)throw Error('Request is too large. Try a smaller canvas.');
  const b=typeof req.body==='string'?JSON.parse(req.body):req.body||{};
  if(typeof req.openAiApiKey!=='string'||!/^sk-[\w-]{15,300}$/.test(req.openAiApiKey))throw Error('Connect your OpenAI key in your profile.');
  const current=input(b.collage);
  const handle=!b.base&&b.baseImageHandle?require('./base-image-reference').verifyHandle(req,b.baseImageHandle):null;
  if(!b.base&&b.baseImageHandle&&!handle)throw Object.assign(Error('Base reference expired. Resubmit the original Base.'),{status:409,code:'BASE_REFERENCE_REQUIRED'});
  const base=handle?{handle}:input(b.base);
  const context=regional&&b.context?input(b.context):null;
  const cd=dimensions(current),bd=handle||dimensions(base);
  if(context){const d=dimensions(context);if(!d||d.w<128||d.h<128||d.w>4096||d.h>4096)throw Error('Invalid context image dimensions');}
  let crop=null;
  if(context&&b.crop){
    const c=b.crop;
    if(!['x','y','width','height','imageWidth','imageHeight'].every(k=>Number.isSafeInteger(c[k]))||
      c.x<0||c.y<0||c.width<1||c.height<1||c.imageWidth<1||c.imageHeight<1||
      c.imageWidth>4096||c.imageHeight>4096||c.x+c.width>c.imageWidth||c.y+c.height>c.imageHeight)throw Error('Invalid crop context');
    crop={x:c.x,y:c.y,width:c.width,height:c.height,imageWidth:c.imageWidth,imageHeight:c.imageHeight};
  }
  if(!cd||cd.w<128||cd.h<128||cd.w>4096||cd.h>4096
    ||(base&&(!bd||bd.w<128||bd.h<128||bd.w>4096||bd.h>4096)))throw Error('Invalid image dimensions');
  const target=regional?input(b.mask,['png'],3900000):null;
  if(target){const md=dimensions(target);if(!md||md.w!==cd.w||md.h!==cd.h)throw Error('Mask dimensions must match collage dimensions');}
  const attachments=Array.isArray(b.references)?b.references:[];
  if(attachments.length>3)throw Error('Maximum 3 reference images per request.');
  const references=attachments.map(value=>input(value,['jpeg','png','webp'],750000));
  if(references.reduce((sum,image)=>sum+image.bytes.length,0)>1750000)throw Error('Reference images too large. Upload smaller images.');
  const editIntent=['shape','remove'].includes(b.editIntent)?b.editIntent:null;
  // Create generates an independent foreground object with genuine alpha.
  // Existing material edits continue to return the regular opaque JPG crop.
  const transparentLayer=Boolean(regional&&b.createObject===true);
  const placementGuide=transparentLayer&&b.placementGuide?input(b.placementGuide):null;
  const prompt=compact(b.prompt,6000);
  if(!prompt)throw Error('Edit prompt is required');
  const quality=b.quality??(regional?'medium':'high');
  if(!['low','medium','high'].includes(quality))throw Error('Quality must be low, medium or high.');
  const markup=b.markup?input(b.markup):null;
  return {key:req.openAiApiKey,current,base,hasGeometryEdits:b.hasGeometryEdits===true,context,crop,markup,chat:b.mode==='chat',editIntent,transparentLayer,createObject:transparentLayer,placementGuide,targetObject:compact(b.targetObject,120),mask:target,references,prompt,quality,intent:compact(b.projectPrompt,3000),regions:annotations(b.regions)};
}
const {buildPrompt}=require('./image-prompt');
async function generate(req,regional,mode=regional?'edit':'harmonize'){
  const p=validate(req,regional);
  const references=require('./base-image-reference');
  if(mode==='master'&&p.base.handle)throw Object.assign(Error('Master generation requires Base pixels.'),{status:409,code:'BASE_REFERENCE_REQUIRED'});
  const reference=p.base.handle||await references.getReference(req,p.base);
  const baseInput=reference?{file_id:reference.id}:{image_url:p.base.url};
  const images=mode==='master'?[baseInput]:[{image_url:p.current.url}];
  // Always send Base as a secondary geometry reference; current composition wins on conflicts.
  if(mode!=='master'&&p.base)images.push(baseInput);
  if(regional&&p.context)images.push({image_url:p.context.url});
  if(p.placementGuide)images.push({image_url:p.placementGuide.url});
  if(p.markup)images.push({image_url:p.markup.url});
  const baseSize=mode==='master'?dimensions(p.base):null;
  const masterSize=baseSize?require('../master-resolution').target(baseSize.w,baseSize.h):null;
  // 2.6 accepts custom sizes on a 16px grid. Cropped edits retain auto sizing.
  const payload={model:MODEL,images,prompt:buildPrompt(p,regional,mode),size:masterSize?masterSize.width+'x'+masterSize.height:'auto',quality:mode==='master'?'high':p.quality,output_format:p.createObject?'png':'jpeg',n:1};
  if(p.createObject)payload.background='transparent';
  else payload.output_compression=100;
  // For Create the selection is a placement guide; an edit mask would clip new silhouettes.
  if(regional&&!p.createObject)payload.mask={image_url:p.mask.url};
  for(const reference of p.references)payload.images.push({image_url:reference.url});
  const ctrl=new AbortController(),timeout=setTimeout(()=>ctrl.abort(),235000);
  try{
    const send=()=>fetch('https://api.openai.com/v1/images/edits',{
      method:'POST',headers:{Authorization:'Bearer '+p.key,'Content-Type':'application/json'},body:JSON.stringify(payload),signal:ctrl.signal
    });
    let response=await send(),data=await response.json().catch(()=>({})),usedReference=reference;
    // Only retry an explicitly rejected file reference, never a timeout or an ambiguous billable request.
    if(reference&&!response.ok&&[400,404].includes(response.status)&&!data.usage&&/file[_ -]?id|file reference|file.*(?:expired|not found|does not exist|unsupported|invalid)/i.test(String(data.error?.param||'')+' '+String(data.error?.message||''))){
      if(p.base.handle)throw Object.assign(Error('Base file reference was explicitly rejected. Resubmit the original Base.'),{status:409,code:'BASE_REFERENCE_REQUIRED'});
      references.invalidate(req,p.base);
      payload.images[mode==='master'?0:1]={image_url:p.base.url};
      usedReference=null;response=await send();data=await response.json().catch(()=>({}));
    }
    if(!response.ok){const e=new Error(compact(data.error?.message,280)||'OpenAI image editing failed');e.status=[400,401,403,429].includes(response.status)?response.status:502;e.usage=data.usage;throw e}
    const image=data.data?.[0]?.b64_json;
    if(!image||typeof image!=='string')throw Object.assign(Error('OpenAI did not return an image'),{usage:data.usage});
    const baseImageHandle=usedReference?(p.base.handle?.handle||references.makeHandle(req,p.base,usedReference,dimensions(p.base))):null;
    return {image,mimeType:p.createObject?'image/png':'image/jpeg',model:MODEL,usage:data.usage,...(reference?{baseImageReference:usedReference?.token??null,baseImageHandle}:{})};
  }catch(e){if(e.name==='AbortError')throw Object.assign(Error('AI generation timed out. The provider may still have processed the request; check usage before generating again.'),{status:504,code:'PROVIDER_TIMEOUT_UNCERTAIN'});throw e}
  finally{clearTimeout(timeout)}
}
module.exports={generate,input,dimensions,MODEL,buildPrompt};
