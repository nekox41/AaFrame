const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs')
const {calculate}=require(path.join(root, 'ui', 'planning'))
const data=JSON.parse(fs.readFileSync(path.join(root, 'ui', 'planning-data.js'),'utf8').split('planningData=')[1])
test('component stock offsets crafting and blueprints do not replace components',()=>{
 const calc=category=>calculate([{name:'Ash Prime Neuroptics',category,count:1}],data,['Ash Prime'])
 const amount=(category,name)=>calc(category).find(x=>x.name===name).need
 assert.equal(amount('recipes','Alloy Plate')-amount('misc','Alloy Plate'),150)
 assert.equal(calc('misc').find(x=>x.name==='Ash Prime Neuroptics').short,0)
})
test('resource aliases do not send salvage to reward bundles',()=>{
 const rows=calculate([{name:'Salvage',category:'misc',count:200}],data,['Ash Prime']).filter(x=>x.name==='Salvage')
 assert.equal(rows.length,1)
 assert.equal(rows[0].short,800)
 assert.ok(rows[0].total>=1000)
})
test('two targets share materials and batches across subrecipes',()=>{
 const nodes=Object.fromEntries(['A','B','part','ore'].map(name=>[name,{name}]))
 const recipe={yield:1,inputs:[['part',1],['ore',2]]}
 const recipes={A:recipe,B:recipe,part:{yield:2,inputs:[['ore',3]]}}
 const ore=calculate([{name:'ore',count:5,category:'misc'}],{nodes,recipes,gear:{A:'A',B:'B'}},['A','B']).find(x=>x.name==='ore')
 assert.equal(ore.need,7)
 assert.equal(ore.short,2)
})
test('sidebar switches scope and falls back to remaining targets on removal',()=>{
 const vm=require('node:vm'),nodes={},scroll={scrollTop:0}
 const ctx=vm.createContext({planningData:data,localStorage:{getItem:()=> '["Ash Prime","Paris Prime"]',setItem(){}},
  window:{addEventListener(){}},innerHeight:840,scrollY:0,openStock(){},icon:()=>'',safe:String,
  stockGrid:{capacity:()=>({size:100,height:170})},
  $:id=>nodes[id]??={value:'',selectedIndex:0,style:{setProperty(){}},querySelector:()=>scroll,getBoundingClientRect:()=>({top:180})}})
 vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'planning.js'),'utf8')+'\nplanner.render({items:[]},true)',ctx)
 const click=dataset=>nodes.planTargets.onclick({target:{closest:()=>({dataset})}})
 const list=()=>nodes.stockGrid.innerHTML
 assert.match(list(),/Paris Prime Grip/)
 click({target:'Ash Prime'})
 assert.doesNotMatch(list(),/Paris Prime Grip/)
 assert.match(list(),/Ash Prime Systems/)
 click({target:''})
 assert.match(list(),/Paris Prime Grip/)
 click({target:'Ash Prime'})
 click({remove:'Ash Prime'})
 assert.match(list(),/Paris Prime Grip/)
 assert.doesNotMatch(list(),/Ash Prime Systems/)
})
