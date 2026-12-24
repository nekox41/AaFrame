const path = require('node:path')
const root = path.resolve(__dirname, '../..')
// @wfcd/items 1.1276.74 extracted as for make-mastery-data.cjs
const fs=require('fs'),read=n=>require('../../target/catalog/package/data/json/'+n+'.json')
const zh=read('i18n/zh'),out={},parents={}
const data=JSON.parse(fs.readFileSync(path.join(root, 'ui', 'mastery-data.js'),'utf8').slice('const masteryData='.length))
function add(cat,x,name,label,group='',img=x.imageName){
 const values=[name,label||name,group,img||'']
 for(const key of [name,x.uniqueName.split('/').pop(),label].filter(Boolean))out[cat+'|'+key]=values
}
for(const file of ['Resources','Misc','Fish','Gear','Relics','Warframes','Archwing','Primary','Secondary','Melee','Arch-Gun','Arch-Melee','SentinelWeapons','Sentinels','Pets']){
 for(const x of read(file)){
  const id=x.uniqueName,g=data.gear.find(a=>a.id===id)
  const cat=({Resources:'misc',Fish:'misc',Misc:'misc',Gear:'gear',Relics:'relics',Warframes:'frames',Archwing:'frames',Pets:'companions',Sentinels:'companions'})[file]||'weapons'
  parents[id]=x
  const label=cat==='relics'?x.name.replace(/Lith|Meso|Neo|Axi|Intact|Exceptional|Flawless|Radiant/g,k=>({Lith:'古纪',Meso:'前纪',Neo:'中纪',Axi:'后纪',Intact:'完整',Exceptional:'优良',Flawless:'无暇',Radiant:'光辉'})[k]):zh[id]?.name
  add(cat,x,x.name,label,g?.group)
 }
}
for(const x of read('Components')){
 const parent=x.parentUniqueNames?.map(id=>parents[id]).find(p=>p?.name.endsWith(' Prime'))
 if(!parent)continue
 const name=data.names[x.uniqueName]||parent.name+' '+x.name
 if(!name.includes(' Prime '))continue
 for(const cat of ['misc','recipes','allParts']){
  add(cat,x,name,name,'Prime',x.name==='Blueprint'?parent.imageName:x.imageName)
  if(name!==parent.name+' Blueprint')add(cat,{...x,uniqueName:x.uniqueName+'Blueprint'},name+' Blueprint',name+' Blueprint','Prime',x.imageName)
 }
}
fs.writeFileSync(path.join(root, 'ui', 'stock-data.js'),'const stockData='+JSON.stringify(out)+'\n')
