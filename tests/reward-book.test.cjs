const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm')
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
test('reward dashboard filters and bulk prices use canonical names',async()=>{
 const nodes={},store=new Map()
 const element=()=>({children:[],style:{},append(...els){this.children.push(...els)},replaceChildren(...els){this.children=els}})
 const ctx=vm.createContext({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},document:{createElement:element},window:{__TAURI__:{core:{invoke:async(cmd,{name})=>name==='Vadarya Prime Receiver'?12:null}}},$:id=>nodes[id]??=element()})
 for(const file of ['reward-data','reward-book','prices'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 await new Promise(resolve=>setImmediate(resolve))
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
test('price initialization, periodic refresh and retry preserve cached prices',async()=>{
 let now=1000000,tick,calls=0,fail=false
 const el={},store=new Map()
 const ctx=vm.createContext({Date:class extends Date{static now(){return now}},
  rewardCatalog:{A:{slug:'a'}},$:id=>el[id]??={},localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},
  window:{setInterval:f=>tick=f,refreshRewards(){},__TAURI__:{core:{invoke:async()=>{
   calls++;if(fail)throw Error();return calls
  }}}}})
 vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'prices.js'),'utf8'),ctx)
 const flush=()=>new Promise(resolve=>setImmediate(resolve))
 await flush()
 assert.equal(ctx.window.rewardPrices.A,1)
 now+=6*3600000-1;tick();assert.equal(calls,1)
 fail=true;now++;tick();await flush()
 assert.equal(calls,3);assert.equal(ctx.window.rewardPrices.A,1)
 fail=false;now+=30*60000;tick();await flush()
 assert.equal(ctx.window.rewardPrices.A,4)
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
test('cold start waits for WM, resumes after an outage and uses fresh cache silently',async()=>{
 const store=new Map(),calls=[]
 let offline=true
 function boot(){
  const nodes={}
  const $=id=>nodes[id]??={showModal(){this.open=true},close(){this.open=false}}
  const ctx=vm.createContext({$,rewardCatalog:{A:{slug:'a'},B:{slug:'b'},Forma:{}},
   localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
   window:{refreshRewards(){},__TAURI__:{core:{invoke:async(cmd,args)=>{
    calls.push(args?.name||cmd)
    if(args.name==='B'&&offline)throw Error()
    return args.name==='A'?7:12
   }}}}})
  vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'prices.js'),'utf8'),ctx)
  return nodes
 }
 const flush=()=>new Promise(resolve=>setImmediate(resolve))
 const failed=boot()
 assert.equal(failed.priceInit.open,true)
 await flush()
 assert.equal(failed.priceOffline.hidden,false)
 assert.equal(failed.priceInit.open,true)
 assert.equal(store.has('rewardPrices.v1'),false)
 offline=false
 calls.length=0
 const retried=boot()
 await flush()
 assert.deepEqual(calls,['B'])
 assert.equal(retried.priceInit.open,false)
 assert.deepEqual(JSON.parse(store.get('rewardPrices.v1')).prices,{A:7,B:12})
 calls.length=0
 const cached=boot()
 await flush()
 assert.ok(!cached.priceInit.open)
 assert.deepEqual(calls,[])
})
test('WM initialization can dock, reopen and show completion without blocking navigation',async()=>{
 const els={},store=new Map(),pending=[]
 const $=id=>els[id]??={style:{},showModal(){this.open=true},close(){this.open=false}}
 const ctx=vm.createContext({$,rewardCatalog:{A:{slug:'a'},B:{slug:'b'}},
  localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
  window:{refreshRewards(){},__TAURI__:{core:{invoke:cmd=>{
   assert.equal(cmd,'wm_price')
   return new Promise(resolve=>pending.push(resolve))
  }}}}})
 vm.runInContext(fs.readFileSync(path.join(root, 'ui', 'prices.js'),'utf8'),ctx)
 const flush=()=>new Promise(resolve=>setImmediate(resolve))
 els.priceMin.onclick()
 assert.equal(els.priceInit.open,false)
 pending.shift()(8);await flush()
 assert.equal(els.dockCount.textContent,'1 / 2')
 els.priceDock.onclick()
 assert.equal(els.priceInit.open,true)
 els.priceMin.onclick()
 pending.shift()(3);await flush()
 assert.equal(els.dockState.textContent,'价格已更新')
 assert.equal(els.dockCount.textContent,'2 / 2')
 assert.equal(els.priceDock.hidden,false)
})
test('reward overlay renders cached quotes then updates once for distinct tradable items',async()=>{
 const calls=[],nodes={},store=new Map()
 store.set('rewardPrices.v1',JSON.stringify({time:Date.now(),source:'Warframe Market',prices:{A:5,B:7},times:{A:100,B:200}}))
 const ctx=vm.createContext({localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},rewardCatalog:{A:{slug:'a'},B:{slug:'b'},Forma:{}},
 document:{getElementById:id=>nodes[id]??={}},window:{refreshRewards(){},__TAURI__:{event:{listen(){}},core:{invoke:async(cmd,args)=>{
  calls.push([cmd,args])
  if(cmd==='recognize')return {replacements:['A','B','A','Forma']}
  if(cmd==='overlay')return 42
  if(cmd==='wm_price'){if(args.name==='B')throw Error();return 9}
 }}}}})
 for(const file of ['relic-guide','app','prices'])vm.runInContext(fs.readFileSync(path.join(root, 'ui', file+'.js'),'utf8'),ctx)
 await ctx.scan('','reward')
 await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(calls.map(x=>x[0]),['recognize','overlay','wm_price','wm_price','refresh_overlay'])
 assert.equal(calls[1][1].labels[0].plat,5)
 const refresh=calls[4][1]
 assert.equal(refresh.id,42)
 assert.equal(calls[1][1].labels[0].updated,100)
 assert.ok(refresh.labels[0].updated>100)
 assert.equal(refresh.labels[1].updated,200)

 assert.equal(JSON.parse(store.get('rewardPrices.v1')).times.A,refresh.labels[0].updated)
 assert.equal(refresh.labels[0].plat,9)
 assert.equal(refresh.labels[1].plat,7)
 assert.equal(refresh.labels[2].plat,9)
 assert.deepEqual(JSON.parse(store.get('rewardPrices.v1')).prices,{A:9,B:7})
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
