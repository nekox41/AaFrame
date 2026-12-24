const path = require('node:path')
const root = path.resolve(__dirname, '../..')
// Same extracted WFCD and public export packages as make-mastery-data.cjs.
const fs=require('fs'),read=n=>require('../../target/catalog/package/data/json/'+n+'.json')
const zh=read('i18n/zh'),recipes=require('../../target/package/ExportRecipes.json')
const items=new Map(),out=[]
const groups={Warframes:'战甲',Archwing:'Archwing',Primary:'主要武器',Secondary:'次要武器',Melee:'近战','Arch-Gun':'重武器','Arch-Melee':'Archwing 近战',SentinelWeapons:'守护武器',Pets:'同伴',Sentinels:'同伴',Gear:'消耗品',Resources:'资源',Misc:'其他'}
for(const file of ['Components',...Object.keys(groups)])for(const x of read(file)){
 items.set(x.uniqueName,{...x,label:zh[x.uniqueName]?.name||x.name,group:groups[file]})
}
for(const [path,r] of Object.entries(recipes)){
 const x=items.get(r.resultType)
 if(!x||r.codexSecret)continue
 const parent=r.resultType.includes('/Recipes/')?items.get(x.parentUniqueNames?.[0]):null
 const name=parent?parent.name+' '+x.name:x.name
 const label=parent?parent.label+' '+x.label:x.label
 out.push([path.split('/').pop(),name,label,parent?'部件':x.group||'其他',x.imageName||parent?.imageName||'',r.buildTime||0])
}
fs.writeFileSync(path.join(root, 'ui', 'foundry-data.js'),'const foundryData='+JSON.stringify(out)+'\n')
console.log(out.length,out.filter(x=>x[0]==='AshHelmetBlueprint'||x[0]==='FormaBlueprint'))
