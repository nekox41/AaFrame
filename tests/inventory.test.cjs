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
  dataset:{stockMode:id.replace('mode-','')},
  classList:{toggle(name,force){if(force===undefined){classes.has(name)?classes.delete(name):classes.add(name)}else if(force)classes.add(name);else classes.delete(name)},contains(name){return classes.has(name)}},
  addEventListener(){},showModal(){this.open=true},close(){this.open=false},setAttribute(name,value){this[name]=value},
 }
}

async function bootInventory(clock){
 const nodes=new Map()
 const get=id=>{if(!nodes.has(id))nodes.set(id,makeElement(id));return nodes.get(id)}
 const modeAuto=makeElement('mode-auto');modeAuto.dataset.stockMode='auto'
 const modeManual=makeElement('mode-manual');modeManual.dataset.stockMode='manual'
 const modeMemory=makeElement('mode-memory');modeMemory.dataset.stockMode='memory'
 const calls=[]
 const context={
  console,localStorage:{inventoryMode:'memory'},
  StockConsent:{createReadGate(options){return consent.createReadGate({...options,now:()=>clock.now})}},
  $:get,
  document:{
   getElementById:get,
   querySelectorAll(selector){
    if(selector==='[data-stock-mode]')return [modeMemory,modeAuto,modeManual]
    return []
   },
  },
  window:{__TAURI__:{core:{invoke:async(...args)=>{calls.push(args);return null}}}},
 }
 vm.createContext(context)
 vm.runInContext(fs.readFileSync(path.join(root,'ui','inventory.js'),'utf8'),context,{filename:'inventory.js'})
 return {get,calls,run:code=>vm.runInContext(code,context)}
}

test('memory sync stays blocked until three seconds of reading plus explicit agreement',async()=>{
 const clock={now:1000}
 const app=await bootInventory(clock)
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
 assert.equal(app.calls.length,0)

 clock.now=4000
 app.run('updateStock()')
 assert.equal(app.get('riskAccepted').disabled,false)
 assert.equal(app.get('scanStock').disabled,true)
 assert.equal(app.get('riskAccepted').checked,false)

 app.get('riskAccepted').checked=true
 app.run('updateStock()')
 assert.equal(app.get('scanStock').disabled,false)
 await app.run('syncAfterConsent("memory")')
 assert.equal(app.calls.length,1)
 assert.equal(app.calls[0][0],'inventory')
 assert.equal(app.calls[0][1].action,'memory')
 assert.equal(app.calls[0][1].input,null)
 assert.equal(app.get('riskAccepted').checked,false)
 assert.equal(app.get('riskAccepted').disabled,true)
 assert.equal(app.get('scanStock').disabled,true)
 assert.equal(app.run('stockGate.isReady()'),false)
})

test('reopening or switching source restarts the reading period',async()=>{
 const clock={now:5000}
 const app=await bootInventory(clock)
 app.run('openStock()')
 clock.now=8000
 app.run('updateStock()')
 app.get('riskAccepted').checked=true
 app.run('updateStock()')
 assert.equal(app.get('scanStock').disabled,false)

 app.run('openStock()')
 assert.equal(app.get('riskAccepted').checked,false)
 assert.equal(app.get('riskAccepted').disabled,true)
 assert.equal(app.get('scanStock').disabled,true)

 clock.now=11000
 app.run('updateStock()')
 app.get('riskAccepted').checked=true
 app.run('updateStock()')
 app.run('stock.mode="manual"')
 app.run('stockGate.disarm(); resetConsent(); updateStock()')
 assert.equal(app.get('riskAccepted').checked,false)
 assert.equal(app.get('chooseStock').disabled,true)
 assert.equal(app.run('stockGate.isReady()'),false)
})
