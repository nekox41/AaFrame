const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test'),assert=require('node:assert/strict')
const {recommend,rewards}=require(path.join(root, 'ui', 'relic-guide.js'))
test('era, goal and quantity',()=>{
 const items=['古纪 A1','Lith B2','Axi C3','Lith D4'].map((name,i)=>({name,count:i+1,category:'relics'}))
 assert.deepEqual(recommend('Lith',items,'a1').map(x=>x.count),[1,4,2])
 assert.deepEqual(recommend('',items),[])
})
test('reward cards rank currencies independently, retain ties and ignore inventory',()=>{
 const vm=require('node:vm'),fs=require('node:fs')
 const ctx=vm.createContext({window:{rewardPrices:{A:5,B:9,C:9}},rewardCatalog:{A:{ducats:100},B:{ducats:15},C:{ducats:45}}})
 vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'relic-guide.js'),'utf8'),ctx)
 const cards=vm.runInContext("RelicGuide.rewards(['A','B','C','Forma Blueprint'].map(name=>({name,displayName:name})))",ctx)
 assert.deepEqual(Array.from(cards,c=>c.bestPlat),[false,true,true,false])
 assert.deepEqual(Array.from(cards,c=>c.bestDucats),[true,false,false,false])
 assert.ok(cards.every(c=>!('count' in c)&&!('detail' in c)))
 assert.ok(cards[3].forma)
})
test('refinement requires owned relics and checks incremental trace costs',()=>{
 const {refine}=require(path.join(root, 'ui', 'relic-guide.js'))
 const relic={category:'relics',name:'Lith A1 (Exceptional)',count:2}
 const traces={name:'虚空光体',count:75}
 assert.deepEqual(refine('Lith',null),[])
 assert.deepEqual(refine('Lith',[traces,{...relic,count:0}]),[])
 assert.match(refine('Lith',[relic,traces])[0].detail,/光辉 · 75/)
 assert.match(refine('Lith',[relic,{...traces,count:74}])[0].detail,/无暇 · 25/)
 assert.match(refine('Lith',[relic])[0].detail,/光体未知/)
 assert.match(refine('Lith',[{...relic,name:'古纪 A1'},traces])[0].detail,/品质未知/)
})
test('manual and OCR recommendations stay locked until a usable snapshot arrives',async()=>{
 const vm=require('node:vm'),fs=require('node:fs')
 const nodes={},calls=[]
 const getElementById=id=>nodes[id]??={value:'',replaceChildren(){},append(){}}
 const ctx=vm.createContext({document:{getElementById,createElement:()=>({style:{}})},window:{__TAURI__:{event:{listen(){}},core:{invoke:async cmd=>calls.push(cmd)}}}})
 for(const file of ['relic-guide','app'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 await nodes.run.onclick()
 assert.ok(nodes.guideShow.disabled&&nodes.guideRefine.disabled&&nodes.run.disabled)
 await nodes.guideShow.onclick()
 await nodes.guideRefine.onclick()
 await ctx.scan('','refinement')
 assert.deepEqual(calls,[])
 vm.runInContext("const stock={snapshot:{updated:1,items:[{name:'古纪 A1 完整',category:'relics',count:1}]}};setGuideSnapshot(stock.snapshot)",ctx)
 nodes.guideEra.value='Lith'
 assert.equal(nodes.run.disabled,false)
 await nodes.guideShow.onclick()
 await nodes.guideRefine.onclick()
 assert.deepEqual(calls,['overlay','overlay'])
})
