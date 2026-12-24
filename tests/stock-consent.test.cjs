const path = require('node:path')
const root = path.resolve(__dirname, '..')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const test=require('node:test')
const {createReadGate}=require(path.join(root, 'ui', 'stock-consent.js'))

test('risk reading gate stays closed for the full 3 seconds',()=>{
 let now=1000
 const gate=createReadGate({duration:3000,now:()=>now})
 assert.equal(gate.duration,3000)
 assert.equal(gate.isReady(),false)
 assert.equal(gate.remaining(),3000)
 gate.arm()
 assert.equal(gate.isReady(),false)
 assert.equal(gate.secondsLeft(),3)
 now=3999
 assert.equal(gate.isReady(),false)
 assert.equal(gate.secondsLeft(),1)
 now=4000
 assert.equal(gate.isReady(),true)
 assert.equal(gate.remaining(),0)
 assert.equal(gate.secondsLeft(),0)
})

test('arming again always requires a fresh reading period',()=>{
 let now=0
 const gate=createReadGate({duration:3000,now:()=>now})
 gate.arm()
 now=3500
 assert.equal(gate.isReady(),true)
 gate.arm()
 assert.equal(gate.isReady(),false)
 assert.equal(gate.remaining(),3000)
 now=6499
 assert.equal(gate.isReady(),false)
 now=6500
 assert.equal(gate.isReady(),true)
 gate.disarm()
 assert.equal(gate.isReady(),false)
 assert.equal(gate.secondsLeft(),3)
})

test('stock dialog starts with consent disabled and loads the gate first',()=>{
 const html=fs.readFileSync(path.join(root,'ui','index.html'),'utf8')
 assert.match(html,/<input type="checkbox" id="riskAccepted" disabled>/)
 assert.ok(html.indexOf('src="stock-consent.js"')>=0)
 assert.ok(html.indexOf('src="stock-consent.js"')<html.indexOf('src="inventory.js"'))
 assert.match(html,/data-stock-mode="memory"/)
 assert.match(html,/id="memorySource"/)
})
