const test=require('node:test');
const assert=require('node:assert/strict');
const {normalize,imageURL}=require('../lib/material-library-handler');
const host='https://acg-img.sfo3.cdn.digitaloceanspaces.com/';
test('normalizes library images and prefers a flat color reference',()=>{
  const asset={assetId:'Wood001',title:'Wood',previews:{'512':host+'Wood001.png'},maps:{baseColor:host+'Wood001_Color.jpg'}};
  assert.deepEqual(normalize({assets:[asset]}),[{id:'Wood001',title:'Wood',thumbnail:host+'Wood001.png',reference:host+'Wood001_Color.jpg'}]);
});
test('rejects arbitrary image proxy URLs',()=>{
  for(const url of ['http://ambientcg.com/a.png','https://localhost/a.png','https://ambientcg.com.evil.com/a.png','https://ambientcg.com/a.zip','https://user@ambientcg.com/a.png'])assert.equal(imageURL(url),null);
});
test('v2 metadata fallback and malformed assets',()=>{
  assert.equal(normalize({foundAssets:[{assetId:'Stone001',previewData:{'512-PNG':host+'Stone001.png'}},{assetId:'invalid!',previewData:{url:host+'bad.png'}}]}).length,1);
  assert.throws(()=>normalize({error:'bad'}));
});
