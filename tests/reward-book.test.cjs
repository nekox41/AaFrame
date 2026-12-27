const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')

const priceDeps=['market-policy','market-history','market-cache','prices']

test('live rounds persist, duplicate candidates count separately and choices can be changed',async()=>{
 const store=new Map()
 function boot(){
  const nodes={}
  const element=()=>({children:[],style:{},append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els},setAttribute(){}})
  const getElementById=id=>nodes[id]??=element()
  const ctx=vm.createContext({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},document:{getElementById,createElement:element},window:{__TAURI__:{event:{listen(){}},core:{invoke:async()=>ctx.response}}}})
  for(const file of ['relic-guide','app','reward-book'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
  return {ctx,nodes}
 }
 const {ctx,nodes}=boot()
 ctx.response={}
 assert.equal(await ctx.scan('','reward'),false)
 assert.equal(store.size,0)
 ctx.response={replacements:['A','','B','A'],labels:['甲','','乙','甲']}
 await ctx.scan('sample.png','reward')
 assert.equal(store.size,0)
 for(let i=0;i<2;i++)assert.equal(await ctx.scan('','reward'),true)
 const click=i=>nodes.roundList.children[0].children[1].children[0].children[i-1].onclick()
 click(2)
 assert.match(nodes.roundStats.textContent,/2 轮.*6 个候选.*已选 1.*待确认 1/)
 click(1)
 const restored=boot().nodes
 assert.match(restored.roundStats.textContent,/已选 1/)
 assert.deepEqual(require(path.join(root, 'ui', 'reward-book.js')).summarize(JSON.parse(store.get('relicRounds.v1'))).rows[0],{name:'甲',seen:4,chosen:1})
 click(1)
 assert.match(nodes.roundStats.textContent,/已选 0/)
})

test('EE event respects toggle, forwards trigger time and commits once before overlay',async()=>{
 const nodes={},events={},calls=[]
 const getElementById=id=>nodes[id]??={replaceChildren(){},append(){}}
 const ctx=vm.createContext({document:{getElementById,createElement:()=>({style:{}})},window:{
  recordRound:()=>calls.push('record'),
  __TAURI__:{event:{listen:(name,callback)=>events[name]=callback},core:{invoke:async(cmd,args)=>{
   if(cmd==='reward_status')return
   calls.push(cmd)
   if(cmd==='recognize'){
    assert.equal(args.trigger,1000)
    assert.equal(args.path,'')
    return {replacements:['A','B']}
   }
  }}}
 }})
 for(const file of ['relic-guide','app'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 getElementById('auto').checked=false
 await events.reward({payload:999})
 assert.deepEqual(calls,[])
 nodes.auto.checked=true
 await Promise.all([events.reward({payload:1000}),events.reward({payload:1000})])
 await events.reward({payload:1000})
 assert.deepEqual(calls,['recognize','record','overlay'])
})

test('reward dashboard filters and batch prices use canonical names',async()=>{
 const nodes={},store=new Map()
 const element=()=>({children:[],style:{},append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els}})
 const ctx=vm.createContext({setTimeout,clearTimeout,
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  document:{createElement:element},
  wmItems:{id_vad:['瓦德雅 Prime 枪机','Vadarya Prime Receiver','vadarya_prime_receiver']},
  window:{__TAURI__:{core:{invoke:async(cmd,args)=>{
   if(cmd==='market_cache_load')return {ok:true,metadata:{},estimates:{version:1,items:{}}}
   if(cmd==='market_cache_save')return {ok:true}
   if(cmd==='market_fetch_batch'&&args.source==='relics_run'){
    return {ok:true,fetchedAt:Date.now(),body:JSON.stringify({'Vadarya Prime Receiver':[{order_type:'closed',item_id:'id_vad',datetime:new Date().toISOString(),median:12,volume:10}]})}
   }
   return {ok:false,status:404}
  }}}},
  $:id=>nodes[id]??=element()
 })
 for(const file of ['reward-data','reward-book',...priceDeps])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 await new Promise(resolve=>setTimeout(resolve,20))
 ctx.window.recordRound([{name:'Vadarya Prime Receiver',displayName:'瓦德雅 Prime 枪机'},{name:'Cernos Prime Grip',displayName:'西诺斯 Prime 弓身'},{name:'Forma Blueprint',displayName:'Forma 蓝图'}])
 assert.deepEqual(nodes.medals.children.map(x=>x.children[1].textContent),[0,0,0,0])
 assert.deepEqual(nodes.medals.children.map(x=>x.children[2].textContent),['共遇到 0','共遇到 1','共遇到 1','共遇到 1'])
 nodes.roundList.children[0].children[1].children[0].children[0].onclick()
 assert.equal(nodes.medals.children[1].children[1].textContent,1)
 assert.equal(nodes.roundDucats.textContent,'45')
 assert.equal(nodes.roundPlat.textContent,'12')
 nodes.gradeFilter.value='银';nodes.typeFilter.value='武器';nodes.lowPrice.value='40';nodes.lowPrice.oninput()
 assert.equal(nodes.roundList.children.length,1)
 assert.match(nodes.roundList.children[0].children[1].children[0].children[0].children[1].textContent,/45 杜卡德/)
 nodes.currency.value='白金';nodes.currency.oninput()
 assert.equal(nodes.roundList.children.length,0)
 nodes.lowPrice.value='10';nodes.lowPrice.oninput()
 assert.equal(nodes.roundList.children.length,1)
 nodes.resetRewards.onclick()
 assert.equal(nodes.roundList.children.length,1)
 assert.equal(nodes.roundList.children[0].children[1].children[0].children.length,3)
 for(let i=0;i<5;i++)ctx.window.recordRound([{name:'Forma Blueprint',displayName:'Forma 蓝图'}])
 assert.equal(nodes.roundList.children.length,5)
 nodes.roundNext.onclick()
 assert.equal(nodes.roundList.children.length,1)
 assert.equal(nodes.roundPage.textContent,'2 / 2')
 assert.equal(nodes.roundPlat.textContent,'12')
 nodes.roundPrev.onclick()
 assert.equal(nodes.roundPage.textContent,'1 / 2')
})

test('OCR reward overlay uses local cache only with 0 wm_price calls and no timestamps',async()=>{
 const calls=[],nodes={},store=new Map()
 const wmItems={
  id_a:['甲','Item A','item_a'],
  id_b:['乙','Item B','item_b'],
  id_c:['丙','Item C','item_c']
 }
 const rewardCatalog={A:{slug:'item_a',ducats:45,grade:'银'},B:{slug:'item_b',ducats:100,grade:'金'},C:{slug:'item_c',ducats:15,grade:'铜'},'Forma Blueprint':{ducats:null,grade:'铜'}}
 const savedEstimates={
  version:1,
  items:{
   'id_a|0|':{itemId:'id_a',name:'Item A',estimate:{price:50,source:'wm_ducats',basis:'day_median',observedAt:Date.now(),fetchedAt:Date.now(),volume:20}},
   'id_b|0|':{itemId:'id_b',name:'Item B',estimate:{price:5,source:'relics_run',basis:'closed_median',observedAt:Date.now(),fetchedAt:Date.now(),volume:15}}
  }
 }
 const ctx=vm.createContext({
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  wmItems,rewardCatalog,
  document:{getElementById:id=>nodes[id]??={style:{},replaceChildren(){},append(){}},createElement:()=>({style:{},append(){},replaceChildren(){}})},
  $:id=>nodes[id]??={style:{},replaceChildren(){},append(){}},
  window:{refreshRewards(){},__TAURI__:{event:{listen(){}},core:{invoke:async(cmd,args)=>{
   calls.push([cmd,args])
   if(cmd==='market_cache_load')return {ok:true,metadata:{relicsRun:{observedDate:new Date().toISOString().slice(0,10),itemCount:2},ducats:{fetchedAt:Date.now(),itemCount:2}},estimates:savedEstimates}
   if(cmd==='recognize')return {replacements:['A','B','C','Forma Blueprint'],labels:['甲','乙','丙','Forma 蓝图']}
   if(cmd==='overlay')return 42
   if(cmd==='wm_price')throw Error('wm_price must never be called during OCR')
   return {ok:false}
  }}}}
 })
 for(const file of ['relic-guide','app',...priceDeps])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 await new Promise(resolve=>setTimeout(resolve,20))
 calls.length=0
 assert.equal(await ctx.scan('','reward'),true)
 await new Promise(resolve=>setTimeout(resolve,20))
 assert.deepEqual(calls.map(x=>x[0]),['recognize','overlay'])
 assert.equal(calls.filter(x=>x[0]==='wm_price').length,0)
 assert.equal(calls.filter(x=>x[0]==='refresh_overlay').length,0)
 const labels=calls[1][1].labels
 assert.equal(labels[0].plat,50)
 assert.equal(labels[0].bestPlat,true)
 assert.equal(labels[0].knownOnlyPlat,true)
 assert.equal(labels[1].bestDucats,true)
 assert.equal(labels[2].plat,null)
 assert.equal(labels[3].forma,true)
 assert.ok(labels.every(c=>!('updated' in c)&&!('quoteState' in c)))
})

test('mouse guesses stay in their own round and never replace a manual selection or cancellation',()=>{
 const nodes={},store=new Map()
 const element=()=>({children:[],append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els}})
 const ctx=vm.createContext({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},document:{createElement:element},window:{},$:id=>nodes[id]??=element()})
 vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'reward-book.js'),'utf8'),ctx)
 const round=()=>ctx.window.recordRound([{name:'A',displayName:'甲'},{name:'A',displayName:'甲'}])
 const read=()=>JSON.parse(store.get('relicRounds.v1'))
 const old=round(),latest=round()
 old(1);latest(null);latest(2)
 assert.deepEqual(read().map(r=>r.pick),[null,1])
 assert.equal(read()[1].inferred,true)
 const click=()=>nodes.roundList.children[0].children[1].children[0].children[0].onclick()
 click();latest(1)
 assert.equal(read()[0].pick,0)
 click();latest(1)
 assert.equal(read()[0].pick,null)
})

test('four rewards share one row and duplicate Forma slots remain independently selectable',()=>{
 const nodes={},store=new Map()
 const element=()=>({children:[],append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els}})
 const ctx=vm.createContext({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},document:{createElement:element},window:{},$:id=>nodes[id]??=element()})
 for(const file of ['reward-data','reward-book'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 const infer=ctx.window.recordRound(['Paris Prime String','Gyre Prime Chassis Blueprint','Forma Blueprint','Forma Blueprint'].map(name=>({name,displayName:name})))
 const tags=()=>nodes.roundList.children[0].children[1].children[0].children
 const pick=()=>JSON.parse(store.get('relicRounds.v1'))[0].pick
 assert.equal(nodes.roundList.children.length,1)
 assert.deepEqual(tags().map(b=>b.className),['roundTag m2','roundTag m1','roundTag m3','roundTag m3'])
 infer(1)
 tags()[1].onclick()
 assert.equal(pick(),1)
 assert.equal(nodes.roundList.children[0].children[2].textContent,'已确认')
 tags()[2].onclick()
 assert.equal(pick(),2)
 tags()[3].onclick()
 assert.equal(pick(),3)
 assert.match(tags()[3].className,/chosen/)
 assert.doesNotMatch(tags()[2].className,/chosen/)
 tags()[3].onclick()
 assert.equal(pick(),null)
})

test('historical reward snapshot prices stay immutable after subsequent market updates',async()=>{
 const store=new Map()
 let ducatsPrice=20
 const wmItems={id_a:['甲','Item A','item_a']}
 const rewardCatalog={A:{slug:'item_a',ducats:45}}
 const nodes={}
 const el=()=>({style:{},append(){},replaceChildren(){}})
 const ctx=vm.createContext({setTimeout,clearTimeout,
  wmItems,rewardCatalog,
  $:id=>nodes[id]??=el(),document:{createElement:el},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
  window:{__TAURI__:{core:{invoke:async(cmd,args)=>{
   if(cmd==='market_cache_load')return {ok:true,metadata:{},estimates:{version:1,items:{}}}
   if(cmd==='market_cache_save')return {ok:true}
   if(cmd==='market_fetch_batch'&&args.source==='relics_run')return {ok:true,body:JSON.stringify({'Item A':[{order_type:'closed',median:20,volume:10,datetime:args.date+'T00:00:00Z'}]})}
   if(cmd==='market_fetch_batch'&&args.source==='ducats'){
    return {ok:true,fetchedAt:Date.now(),body:JSON.stringify({payload:{previous_day:[{item:'id_a',datetime:new Date().toISOString(),median:ducatsPrice,volume:20}]}})}
   }
   return {ok:false,status:404}
  }}}}
 })
 for(const file of ['reward-book',...priceDeps])vm.runInContext(fs.readFileSync(path.join(root,'ui',file+'.js'),'utf8'),ctx)
 await new Promise(resolve=>setTimeout(resolve,20))
 const pick=ctx.window.recordRound([{name:'A',displayName:'甲'}])
 pick(0)
 assert.equal(nodes.roundPlat.textContent,'20')
 ducatsPrice=30
 await ctx.window.marketQuotes.refresh({ducats:true})
 assert.equal(ctx.window.rewardPrices.A,30)
 // Historical round must still report the price recorded at drop time (20).
 assert.equal(JSON.parse(store.get('relicRounds.v1'))[0].priceSnapshots[0].price,20)
 assert.equal(nodes.roundPlat.textContent,'20')
})
