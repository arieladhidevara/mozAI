// Public material assets only; no user image or OpenAI credentials leave mozAI.
const HOSTS=new Set(['ambientcg.com','www.ambientcg.com','acg-img.sfo3.cdn.digitaloceanspaces.com','acg-img.sfo3.digitaloceanspaces.com','acg-media.struffelproductions.com','f003.backblazeb2.com','cdn.polyhaven.com','cdn.polyhaven.org','dl.polyhaven.org','dl.polyhaven.com']);
function imageURL(value){
  try{const u=new URL(value);return u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&HOSTS.has(u.hostname)&&(u.hostname!=='f003.backblazeb2.com'||/^\/file\/ambientCG-Web\/media\/surface-preview\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+_Color\.(?:jpg|png)$/i.test(u.pathname))&&( !/^cdn\.polyhaven\./.test(u.hostname)||u.pathname.startsWith('/asset_img/'))&&(!/^dl\.polyhaven\./.test(u.hostname)||u.pathname.startsWith('/file/ph-assets/Textures/'))&&/\.(?:jpe?g|png|webp)$/i.test(u.pathname)?u.href:null}catch{return null}
}
function images(value,path='',out=[]){
  if(typeof value==='string'){const url=imageURL(value);if(url)out.push({url,path:path+' '+url});}
  else if(value&&typeof value==='object')for(const [key,item] of Object.entries(value))images(item,path+' '+key,out);
  return out;
}
function chooseImage(list,flat=false){
  const candidates=list.filter(x=>!/normal|roughness|displacement|metalness|opacity|ambientocclusion/i.test(x.path));
  const score=x=>(flat&&/flat|albedo|base.?color|diffuse|_color\b|color.?map/i.test(x.path)?100:0)+(/512|1024/i.test(x.path)?10:0)+(/preview|thumbnail/i.test(x.path)?2:0);
  return [...candidates].sort((a,b)=>score(b)-score(a))[0]?.url||null;
}
function flatColorURL(asset){
  // v3 provides the actual preview map URLs inside the PBR viewer URL fragment.
  for(const preview of Array.isArray(asset.previews)?asset.previews:[]){
    try{
      const viewer=new URL(preview.url);
      if(viewer.protocol!=='https:'||viewer.hostname!=='releases.pbr.one')continue;
      const p=new URLSearchParams(viewer.hash.slice(1));
      const names=(p.get('texture_name')||'').split(','),urls=(p.get('texture_url')||'').split(',');
      const index=names.findIndex(n=>/^(color|base.?color|albedo|diffuse)$/i.test(n));
      const value=p.get('color_url')||(index>=0?urls[index]:null);
      const url=imageURL(value);if(url&&/_Color\.(?:jpg|png|webp)(?:\?|$)/i.test(url))return url;
    }catch{}
  }
  const maps=images({maps:asset.maps,mapData:asset.mapData,previewData:asset.previewData,imageData:asset.imageData});
  return chooseImage(maps.filter(x=>/albedo|base.?color|diffuse|_color\b|color.?map/i.test(x.path)),true);
}
function physicalSize(width,height,factor){
  if(typeof width!=='number'||typeof height!=='number'||!Number.isFinite(width)||!Number.isFinite(height)||width<=0||height<=0)return null;
  const w=width*factor,h=height*factor;if(w<0.001||h<0.001||w>1000||h>1000)return null;
  return {widthM:Number(w.toPrecision(6)),heightM:Number(h.toPrecision(6))};
}
function ambientSize(asset){return physicalSize(asset.dimensions?.width,asset.dimensions?.height,0.01)||physicalSize(asset.dimensionX,asset.dimensionY,0.01);}
function polySize(asset){return Array.isArray(asset.dimensions)?physicalSize(asset.dimensions[0],asset.dimensions[1],0.001):null;}
function normalize(raw){
  const rows=Array.isArray(raw)?raw:raw.assets||raw.foundAssets||raw.results||raw.data?.assets||raw.data;
  if(!Array.isArray(rows))throw Error('Unexpected ambientCG response');
  return rows.flatMap(asset=>{
    const id=asset.id||asset.assetId;
    if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,80}$/.test(id))return [];
    const thumbnails=images({thumbnails:asset.thumbnails,thumbnail:asset.thumbnail,thumbnailData:asset.thumbnailData});
    const previews=images({previews:asset.previews,previewData:asset.previewData,imageData:asset.imageData});
    const maps=images({maps:asset.maps,mapData:asset.mapData});
    const flatMaps=maps.filter(x=>/albedo|base.?color|diffuse|_color\b|color.?map/i.test(x.path));
    const thumbnail=imageURL(asset.thumbnails?.['256-PNG'])||imageURL(asset.thumbnails?.['512-PNG'])||chooseImage(thumbnails)||chooseImage(previews)||chooseImage(flatMaps,true);
    const reference=flatColorURL(asset);
    if(!thumbnail)return [];
    const title=typeof asset.title==='string'?asset.title:typeof asset.displayName==='string'?asset.displayName:id;
    const size=ambientSize(asset);
    return [{id,title:title.slice(0,120),thumbnail,reference,...(size?{size}:{})}];
  });
}
async function request(url){const response=await fetch(url,{signal:AbortSignal.timeout(12000),redirect:'error',headers:{'User-Agent':'mozAI/1.0 (https://mozai.cc)'}});if(!response.ok)throw Error('Material provider returned '+response.status);return response;}
let polyCatalog=null,polyExpires=0,polyPending=null;
async function polyJSON(path){return (await request('https://api.polyhaven.com'+path)).json();}
async function catalog(){
  if(polyCatalog&&Date.now()<polyExpires)return polyCatalog;
  if(!polyPending)polyPending=polyJSON('/assets?t=textures').then(data=>{
    if(!data||Array.isArray(data)||typeof data!=='object')throw Error('Invalid catalog');
    polyCatalog=data;polyExpires=Date.now()+3600000;return data;
  }).catch(error=>{if(polyCatalog)return polyCatalog;throw error}).finally(()=>{polyPending=null});
  return polyPending;
}
function polyItem(slug,asset,reference=null){
  if(!/^[a-z0-9_-]{1,72}$/i.test(slug)||!asset||asset.type!==1&&asset.type!=='1')return null;
  const thumbnail=imageURL(asset.thumbnail_url)||imageURL('https://cdn.polyhaven.com/asset_img/thumbs/'+slug+'.png?width=256&height=256');
  if(!thumbnail)return null;
  const size=polySize(asset);
  return {id:'ph_'+slug,title:String(asset.name||slug.replace(/_/g,' ')).slice(0,120),thumbnail,reference,...(size?{size}:{})};
}
function polyMatches(data,q){
  const terms=q.toLowerCase().split(/\s+/).filter(Boolean);
  return Object.entries(data).flatMap(([slug,a])=>{
    const item=polyItem(slug,a);if(!item)return [];
    const title=(item.title+' '+slug.replace(/_/g,' ')).toLowerCase();
    const tags=[a.category,...(Array.isArray(a.categories)?a.categories:[]),...(Array.isArray(a.tags)?a.tags:[]),a.description,JSON.stringify(a.attributes||{})].filter(Boolean).join(' ').toLowerCase();
    if(!terms.every(t=>title.includes(t)||tags.includes(t)))return [];
    const rank=terms.reduce((n,t)=>n+(title.includes(t)?4:1),0);
    return [{item,rank,popularity:Number(a.download_count)||0}];
  }).sort((a,b)=>b.rank-a.rank||b.popularity-a.popularity||a.item.id.localeCompare(b.item.id)).map(x=>x.item);
}
function polyColor(files){
  for(const [key,values] of Object.entries(files||{})){
    if(!/^(diff|diffuse|base.?color|albedo|color)$/i.test(key))continue;
    for(const resolution of ['1k','2k','512','4k']){
      const v=values?.[resolution];
      for(const ext of ['jpg','jpeg','webp','png']){
        const record=v?.[ext];const url=imageURL(record?.url);
        if(url&&(!record.size||record.size<4000000))return url;
      }
    }
  }
  return null;
}
async function ambientPage(q,offset,limit){
  const query=new URLSearchParams({type:'material',sort:'popular',q,offset:String(offset),limit:String(limit),include:'title,thumbnails,previews,maps,dimensions'});
  let raw,items;
  try{raw=await (await request('https://ambientcg.com/api/v3/assets?'+query)).json();items=normalize(raw);}
  catch{const old=new URLSearchParams({type:'Material',sort:'Popular',q,offset:String(offset),limit:String(limit),include:'previewData,imageData,mapData,displayData,dimensionsData'});raw=await (await request('https://ambientcg.com/api/v2/full_json?'+old)).json();items=normalize(raw);}
  const rows=raw.assets||raw.foundAssets||raw.results||raw.data?.assets||raw.data||raw;
  return {items,hasMore:typeof raw.totalResults==='number'?offset+limit<raw.totalResults:Array.isArray(rows)&&rows.length>=limit};
}
function combineMaterials(ambient,poly,q){
  const terms=q.toLowerCase().split(/\s+/).filter(Boolean);
  const exact=item=>terms.length&&terms.every(t=>item.title.toLowerCase().includes(t));
  const preferred=[],restA=[],restP=[];
  for(const item of ambient)(exact(item)?preferred:restA).push(item);
  for(const item of poly)(exact(item)?preferred:restP).push(item);
  const result=[...preferred];for(let i=0;i<Math.max(restA.length,restP.length);i++){if(restP[i])result.push(restP[i]);if(restA[i])result.push(restA[i]);}
  return result;
}
async function handler(req,res){
  if(req.method!=='GET')return res.status(405).json({error:'Method not allowed'});
  try{
    const params=new URL(req.url||'/','http://localhost').searchParams;
    for(const key of ['image','q','offset','asset'])if(!params.has(key)&&typeof req.query?.[key]==='string')params.set(key,req.query[key]);
    if(params.has('asset')){
      const id=params.get('asset');if(!/^[A-Za-z0-9_-]{1,80}$/.test(id))return res.status(400).json({error:'Invalid material ID'});
      if(id.startsWith('ph_')){
        const slug=id.slice(3);
        const [data,files]=await Promise.all([catalog(),polyJSON('/files/'+encodeURIComponent(slug))]);
        const reference=polyColor(files),item=polyItem(slug,data[slug],reference);
        if(!item||!reference)return res.status(404).json({error:'Flat color texture unavailable'});
        res.setHeader('Cache-Control','public, max-age=3600');
        return res.status(200).json({items:[item]});
      }
      const query=new URLSearchParams({id,type:'material',include:'title,previews,thumbnails,maps,dimensions'});
      const data=await (await request('https://ambientcg.com/api/v3/assets?'+query)).json();
      const items=normalize(data);
      if(items.length&&!items[0].size&&!data.assets?.[0]?.dimensions){
        try{
          const old=new URLSearchParams({id,include:'dimensionsData'});
          const v2=await (await request('https://ambientcg.com/api/v2/full_json?'+old)).json();
          const row=v2.foundAssets?.find(a=>a.assetId===id);
          const size=row&&ambientSize(row);
          if(size)items[0].size=size;
        }catch{/* Unknown physical dimensions must not prevent the material from loading. */}
      }
      res.setHeader('Cache-Control','public, max-age=3600');
      return res.status(200).json({items});
    }
    if(params.has('image')){
      const url=imageURL(params.get('image'));if(!url)return res.status(400).json({error:'Invalid material image'});
      const response=await request(url),type=(response.headers.get('content-type')||'').split(';')[0];
      if(!/^image\/(jpeg|png|webp)$/.test(type))throw Error('Unsupported material image');
      const max=8*1024*1024;
      if(Number(response.headers.get('content-length'))>max)throw Error('Material image too large');
      const reader=response.body.getReader(),chunks=[];let bytes=0;
      while(true){const {done,value}=await reader.read();if(done)break;bytes+=value.byteLength;if(bytes>max){await reader.cancel();throw Error('Material image too large')}chunks.push(Buffer.from(value))}
      res.setHeader('Content-Type',type);res.setHeader('Cache-Control','public, max-age=86400, immutable');return res.end(Buffer.concat(chunks));
    }
    const q=(params.get('q')||'').trim().slice(0,120),offset=Math.min(10000,Math.max(0,parseInt(params.get('offset'),10)||0)),limit=24;
    const [a,p]=await Promise.allSettled([ambientPage(q,offset,limit),catalog().then(data=>polyMatches(data,q))]);
    if(a.status==='rejected'&&p.status==='rejected')throw Error('Both material providers are unavailable');
    const ambient=a.status==='fulfilled'?a.value:{items:[],hasMore:false};
    const poly=p.status==='fulfilled'?p.value:[];
    const items=combineMaterials(ambient.items,poly.slice(offset,offset+limit),q);
    res.setHeader('Cache-Control','public, max-age=300, s-maxage=900');
    return res.status(200).json({items,hasMore:ambient.hasMore||poly.length>offset+limit,nextOffset:offset+limit,partial:a.status==='rejected'||p.status==='rejected'});
  }catch(error){return res.status(502).json({error:'Material library unavailable: '+error.message});}
}
module.exports=handler;
module.exports.normalize=normalize;
module.exports.imageURL=imageURL;

module.exports.polyMatches=polyMatches;
module.exports.polyColor=polyColor;
module.exports.combineMaterials=combineMaterials;
