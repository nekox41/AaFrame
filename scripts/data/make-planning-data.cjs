const path = require('node:path')
const root = path.resolve(__dirname, '../..')
// Same WFCD and ExportRecipes inputs as make-foundry-data.cjs
const fs=require('fs'),read=n=>require('../../target/catalog/package/data/json/'+n+'.json')
const zh=read('i18n/zh'),nodes={},recipes={},gear={}
const exported=require('../../target/package/ExportRecipes.json')
const byId=new Map()
for(const file of ['Components','Misc','Resources','Fish','Gear','Pets','Sentinels','Archwing','Warframes','Primary','Secondary','Melee','Arch-Gun','Arch-Melee','SentinelWeapons']){
 for(const x of read(file))byId.set(x.uniqueName,{...x,file})
}
function include(id){
 if(nodes[id])return
 const x=byId.get(id),parent=id.includes('/Recipes/')&&byId.get(x?.parentUniqueNames?.[0])
 const name=x?.name||id.split('/').pop()
 const label=zh[id]?.name||name
 const resource=id.includes('/MiscItems/')||['Resource','Gem','Plant','Alloy','Fish Part','Ayatan Star'].includes(x?.type)||x?.file==='Fish'
 const equipment=['Warframes','Archwing','Primary','Secondary','Melee','Arch-Gun','Arch-Melee','SentinelWeapons'].includes(x?.file)
 nodes[id]={name:parent?parent.name+' '+name:name,label:parent?(zh[parent.uniqueName]?.name||parent.name)+' '+label:label,img:x?.imageName,resource,equipment}
 if(equipment)gear[name]=id
}
for(const [id,x] of byId)if(!id.includes('/StoreItems/')&&(['Resource','Gem','Plant','Alloy','Fish Part','Ayatan Star'].includes(x.type)||x.file==='Fish'))include(id)
for(const [path,r] of Object.entries(exported)){
 if(!r.resultType||!r.ingredients?.length||r.codexSecret)continue
 const id=r.resultType
 include(id)
 const inputs=r.ingredients.map(x=>[x.ItemType,x.ItemCount])
 for(const [part] of inputs)include(part)
 if(!recipes[id]||path.endsWith('Blueprint'))recipes[id]={inputs,yield:r.num||1,optional:path.endsWith('ResourceBlueprint')}
}
// Reward bundles use the same display name as their individual resource.
const used=new Set(Object.values(recipes).flatMap(r=>r.inputs.map(([id])=>id)))
const canonical=new Map()
for(const [id,x] of Object.entries(nodes).sort(([a],[b])=>Number(used.has(b))-Number(used.has(a))||a.length-b.length)){
 if(!x.resource)continue
 const original=canonical.get(x.name)
 if(original&&!used.has(id)&&!recipes[id]){
  ;(original.aliases??=[]).push(id.split('/').pop())
  delete nodes[id]
 }else if(!original)canonical.set(x.name,x)
}
fs.writeFileSync(path.join(root, 'ui', 'planning-data.js'),'const planningData='+JSON.stringify({nodes,recipes,gear})+'\n')
console.log(Object.keys(recipes).length,Object.keys(gear).length,Object.values(nodes).filter(x=>x.resource).length)
console.log(Object.entries(nodes).filter(([k])=>k.endsWith('/AlloyPlate')||k.endsWith('/Ferrite')))
