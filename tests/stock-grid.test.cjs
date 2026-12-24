const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {classify}=require(path.join(root, 'ui', 'stock-grid'))
const data=JSON.parse(fs.readFileSync(path.join(root, 'ui', 'stock-data.js'),'utf8').slice('const stockData='.length))
const item=(category,name)=>classify({category,name,count:3},data,{})
test('inventory grid separates equipment, parts, resources and relics',()=>{
 assert.equal(item('frames','Ash Prime').tab,'战甲')
 assert.equal(item('weapons','Paris Prime').group,'主要武器')
 assert.equal(item('weapons','Sun & Moon').group,'近战')
 assert.equal(item('misc','Paris Prime String').tab,'Prime 部件')
 assert.equal(item('misc','AlloyPlate').label,'合金板')
 assert.equal(item('relics','Lith S8 Intact').label,'古纪 S8 完整')
 assert.equal(item('mods','unknown').tab,'其他')
})
const {capacity,inventory}=require(path.join(root, 'ui', 'stock-grid'))
test('responsive pages fit full rows',()=>{
 assert.equal(capacity(1014,565).size,15)
 assert.equal(capacity(600,380).size,6)
 assert.equal(capacity(100,90).size,1)
})
test('unowned catalog merges aliases without replacing owned counts',()=>{
 const rows=inventory([{name:'Ash Prime',category:'frames',count:2}],data,{},[{name:'Ash Prime'},{name:'Nova Prime'}])
 assert.equal(rows.filter(x=>x.tab==='战甲').length,2)
 assert.equal(rows.find(x=>x.name==='Ash Prime').count,2)
 assert.equal(rows.find(x=>x.name==='Nova Prime').count,0)
})
test('foundry separates queued builds from blueprint stock and handles raw aliases',()=>{
 const data=JSON.parse(fs.readFileSync(path.join(root, 'ui', 'foundry-data.js'),'utf8').split('foundryData=')[1])
 const rows=require(path.join(root, 'ui', 'stock-grid')).foundry([
  {category:'recipes',name:'AshHelmetBlueprint',count:2},
  {category:'crafting',name:'Ash Prime Blueprint',count:1},
  {category:'misc',name:'Forma',count:7}
 ],data)
 assert.equal(rows.find(x=>x.name==='Ash Neuroptics Blueprint').count,2)
 assert.equal(rows.find(x=>x.name==='Ash Prime Blueprint'&&x.tab==='战甲').count,0)
 assert.equal(rows.find(x=>x.tab==='制作中').count,1)
 assert.equal(rows.find(x=>x.name==='Paris Prime Blueprint').tab,'武器')
 assert.equal(rows.filter(x=>x.count>0).length,2)
})
