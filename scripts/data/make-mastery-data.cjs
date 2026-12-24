const path = require('node:path')
const root = path.resolve(__dirname, '../..')
// Extract @wfcd/items@1.1276.74 into target/catalog and warframe-public-export-plus@0.6.15 into target.
const fs=require('node:fs')
const read=n=>require('../../target/catalog/package/data/json/'+n+'.json')
const zh=read('i18n/zh'),gear=[],names={},relics={},regions={}
for(const r of read('Relics')){
 const drops={}
 for(const {item,chance} of r.rewards||[]){
  if(!item?.uniqueName||!item.name)continue
  names[item.uniqueName]=item.name
  drops[item.name]=chance/100
 }
 names[r.uniqueName]=r.name
 relics[r.name]=drops
}
for(const [id,r] of Object.entries(require('../../target/package/ExportRegions.json'))){
 if(r.missionType==='MT_JUNCTION')regions[id]=[1000,1]
 else if(r.masteryExp>0)regions[id]=[r.masteryExp,0]
}
const groups={Warframes:'战甲',Primary:'主要武器',Secondary:'次要武器',Melee:'近战', 'Arch-Gun':'重武器','Arch-Melee':'Archwing 近战',Archwing:'Archwing',Pets:'宠物',Sentinels:'守护',SentinelWeapons:'守护武器',Misc:'组合枪'}
for(const [file,label] of Object.entries(groups))for(const x of read(file)){
 if(!x.masterable||x.uniqueName.endsWith('/TnDoppelgangerGrimoire')||gear.some(y=>y.id===x.uniqueName))continue
 const id=x.uniqueName,name=x.name
 names[id]=name
 const group=['Voidrig','Bonewidow'].includes(name)?'殁世机甲':file==='Misc'&&!['Catchmoon','Gaze','Rattleguts','Tombfinger'].includes(name)?'K 式悬浮板':label
 const rate=['战甲','殁世机甲','守护','宠物','K 式悬浮板','Archwing'].includes(group)?200:100
 const parts={}
 if(name.endsWith(' Prime'))for(const c of x.components||[]){
  const path=c.uniqueName,part=names[path]||names[path.replace(/Component$/,'Blueprint')]
  if(part?.startsWith(name+' ')){
   parts[part]=c.itemCount||1
   if(!names[path])names[path]=part.replace(/ Blueprint$/,'')
  }
 }
 gear.push({id,name,zh:zh[id]?.name||name,group,rate,cap:group==='殁世机甲'?40:x.maxLevelCap||30,mr:x.masteryReq||0,parts:Object.keys(parts).length>=3?parts:{}})
}
fs.writeFileSync(path.join(root, 'ui', 'mastery-data.js'),'const masteryData='+JSON.stringify({gear,names,relics,regions})+'\n')
fs.writeFileSync(path.join(root, 'ui', 'MASTERY-LICENSE.txt'),['catalog/package','package'].map((p,i)=>(i?'warframe-public-export-plus':'@wfcd/items')+'\n'+fs.readFileSync(path.join(root, 'target', p, 'LICENSE'),'utf8')).join('\n'))
console.log(gear.length,gear.filter(x=>Object.keys(x.parts).length).length,gear.find(x=>x.name==='Ash Prime'),Object.keys(relics).slice(0,4))
