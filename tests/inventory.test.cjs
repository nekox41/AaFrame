const path = require('node:path')
const root = path.resolve(__dirname, '..')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const test=require('node:test')
const vm=require('node:vm')
const consent=require(path.join(root, 'ui', 'stock-consent.js'))

function makeElement(id){
 const classes=new Set()
 return {
  id,hidden:false,disabled:false,checked:false,textContent:'',innerHTML:'',title:'',open:false,
  dataset:{},
  classList:{toggle(name,force){if(force===undefined){classes.has(name)?classes.delete(name):classes.add(name)}else if(force)classes.add(name);else classes.delete(name)},contains(name){return classes.has(name)}},
  addEventListener(){},showModal(){this.open=true},close(){this.open=false},setAttribute(name,value){this[name]=value},
  querySelector(){return null},querySelectorAll(){return []},
 }
}

async function bootInventory(clock, opts={}){
 const nodes=new Map()
 const get=id=>{if(!nodes.has(id))nodes.set(id,makeElement(id));return nodes.get(id)}
 const calls=[]
 const store=opts.storage||{}
 const isAdmin=opts.isAdmin!==undefined?opts.isAdmin:true
 const context={
  console,
  localStorage:{
   getItem(k){return Object.hasOwn(store,k)?store[k]:null},
   setItem(k,v){store[k]=String(v)},
   removeItem(k){delete store[k]},
  },
  StockConsent:{createReadGate(options){return consent.createReadGate({...options,now:()=>clock.now})}},
  $:get,
  document:{
   getElementById:get,
   querySelectorAll(){return []},
  },
  window:{__TAURI__:{
   core:{invoke:async(cmd,args)=>{
    calls.push([cmd,args])
    if(args?.action==='status')return {saved:false,isAdmin}
    return null
   }},
   event:{listen:async()=>()=>{}},
  }},
 }
 vm.createContext(context)
 vm.runInContext(fs.readFileSync(path.join(root,'ui','inventory.js'),'utf8'),context,{filename:'inventory.js'})
 return {get,calls,store,run:code=>vm.runInContext(code,context)}
}

test('first-time memory sync stays blocked until three seconds of reading plus explicit agreement',async()=>{
 const clock={now:1000}
 const app=await bootInventory(clock,{isAdmin:true})
 app.run('openStock()')
 assert.equal(app.get('stockDialog').open,true)
 assert.equal(app.get('riskAccepted').disabled,true)
 assert.equal(app.get('riskAccepted').checked,false)
 assert.equal(app.get('scanStock').disabled,true)
 assert.match(app.get('consentText').textContent,/3 秒后可同意/)

 clock.now=3999
 app.run('updateStock()')
 assert.equal(app.get('riskAccepted').disabled,true)
 assert.equal(app.get('scanStock').disabled,true)
 await app.run('syncAfterConsent("memory")')
 assert.equal(app.calls.filter(c=>c[1]?.action==='memory').length,0)

 clock.now=4000
 app.run('updateStock()')
 assert.equal(app.get('riskAccepted').disabled,false)
 assert.equal(app.get('scanStock').disabled,true)
 assert.equal(app.get('riskAccepted').checked,false)

 app.get('riskAccepted').checked=true
 app.run('updateStock()')
 assert.equal(app.get('scanStock').disabled,false)
 await app.run('syncAfterConsent("memory")')
 const memoryCalls=app.calls.filter(c=>c[1]?.action==='memory')
 assert.equal(memoryCalls.length,1)
 assert.equal(memoryCalls[0][0],'inventory')
 assert.equal(memoryCalls[0][1].input,null)
 assert.equal(app.store.inventoryConsentV1,'1')
})

test('subsequent open skips reading countdown after one-time consent',async()=>{
 const clock={now:5000}
 const app=await bootInventory(clock,{isAdmin:true,storage:{inventoryConsentV1:'1'}})
 app.run('openStock()')
 assert.equal(app.get('stockConsent').hidden,true)
 assert.equal(app.get('scanStock').disabled,false)
 await app.run('syncAfterConsent("memory")')
 assert.equal(app.calls.filter(c=>c[1]?.action==='memory').length,1)
})

test('non-admin mode displays notice and blocks memory sync',async()=>{
 const clock={now:1000}
 const app=await bootInventory(clock,{isAdmin:false,storage:{inventoryConsentV1:'1'}})
 app.run('stock.status={isAdmin:false}')
 app.run('openStock()')
 assert.equal(app.get('adminNotice').hidden,false)
 assert.equal(app.get('scanStock').disabled,true)
 await app.run('syncAfterConsent("memory")')
 assert.equal(app.calls.filter(c=>c[1]?.action==='memory').length,0)
})

test('sync stage events update 3-step progress state',async()=>{
 const clock={now:1000}
 const app=await bootInventory(clock,{isAdmin:true,storage:{inventoryConsentV1:'1'}})
 app.run('applySyncStage({stage:"reading_memory",message:"正在扫描游戏内存…"})')
 assert.equal(app.run('stock.progress.memory'),'active')
 assert.equal(app.run('stock.progress.fetch'),'idle')
 app.run('applySyncStage({stage:"memory_done",message:"内存读取完成"})')
 assert.equal(app.run('stock.progress.memory'),'done')
 app.run('applySyncStage({stage:"fetching_api",message:"正在请求官方库存接口…"})')
 assert.equal(app.run('stock.progress.fetch'),'active')
 app.run('applySyncStage({stage:"parsing",message:"正在解析并保存库存…"})')
 assert.equal(app.run('stock.progress.parse'),'active')
 app.run('applySyncStage({stage:"done",message:"解析完成"})')
 assert.equal(app.run('stock.progress.parse'),'done')
 app.run('applySyncStage({stage:"error",failedStage:"fetch",message:"请求失败"})')
 assert.equal(app.run('stock.progress.fetch'),'error')
})
