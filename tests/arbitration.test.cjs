const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test')
const assert=require('node:assert/strict')
const vm=require('node:vm'),fs=require('node:fs')
const ctx=vm.createContext({setInterval(){},localStorage:{getItem:()=>null}})
const {arb,arbEntry,parseArbitrations,arbRange,arbMatches,arbDate}=vm.runInContext(
 ['arb-data','arbitration'].map(n=>fs.readFileSync(path.join(root, 'ui', n+'.js'),'utf8')).join('\n')+
 '\n;({arb,arbEntry,parseArbitrations,arbRange,arbMatches,arbDate})',ctx)
const {start,slots,ids}=arb.data,h=3600000
test('hour boundaries and schedule coverage',()=>{
 assert.equal(arbEntry(start-1),null)
 assert.equal(arbEntry(start+h-1).start,start)
 assert.equal(arbEntry(start+h).start,start+h)
 assert.equal(arbEntry(start+slots.length*h),null)
 assert.ok(slots.every(i=>ids[i]))
})
test('reject malformed and noncontiguous schedules',()=>{
 assert.throws(()=>parseArbitrations('html'))
 assert.throws(()=>parseArbitrations('1727884800,SolNode1\n1727892000,SolNode2'))
 assert.equal(arbEntry(start,parseArbitrations('1727884800,SolNode99999')).name,'SolNode99999')
})
test('ranges and combined filters',()=>{
 const r=arbEntry(start)
 assert.equal(arbRange(start+1)[1],start+24*h)
 arb.span='168'
 assert.equal(arbRange(start+1)[1],start+168*h)
 arb.span='date';arb.date='2026-12-20'
 const [a,b]=arbRange(start)
 assert.equal(arbDate(a),arb.date)
 assert.equal(arbDate(b),'2026-12-21')
 Object.assign(arb,{q:r.planet+' '+r.id.toUpperCase(),type:r.type,grade:r.grade,faction:r.faction})
 assert.ok(arbMatches(r))
 arb.grade='X'
 assert.ok(!arbMatches(r))
})
if(process.env.ARB_FIXTURE)test('reference data matches all bundled hours',()=>{
 const data=parseArbitrations(fs.readFileSync(process.env.ARB_FIXTURE,'utf8'))
 assert.equal(data.start,start)
 assert.deepEqual(data.slots,slots)
})
test('leaderboard uses best run grades and preserves data on partial updates',()=>{
 const api=vm.runInContext('({applyArbRanks,arbData,arbRate})',ctx)
 const nodes=api.arbData.nodes
 assert.equal(nodes.SolNode450[2],'镜像防御')
 assert.equal(nodes.SolNode711[4],'S')
 assert.equal(api.arbRate({}),'暂无记录')
 const before=JSON.stringify(nodes)
 assert.throws(()=>api.applyArbRanks([{total:2,rows:[{nodeId:'SolNode711',grade:'A+',perHour:800}]}]))
 assert.equal(JSON.stringify(nodes),before)
 if(process.env.ARB_BOARD){
  api.applyArbRanks([1,2].map(i=>require(path.join(root, 'target', 'overall'+i+'.json'))))
  assert.equal(JSON.stringify(nodes),before)
 }
})
test('arbitration pages clamp after filtering and cover all 24 hours',()=>{
 const nodes={}
 const scope=vm.createContext({setInterval(){},localStorage:{getItem:()=>null},safe:String,Date:class extends Date{static now(){return start}},$:id=>nodes[id]??={}})
 vm.runInContext(['arb-data','arbitration'].map(n=>fs.readFileSync(path.join(root, 'ui', n+'.js'),'utf8')).join('\n'),scope)
 scope.drawArbList()
 assert.equal(nodes.arbPage.textContent,'1 / 3')
 assert.equal(nodes.arbRows.innerHTML.match(/<tr /g).length,10)
 vm.runInContext('arb.page=3;drawArbList()',scope)
 assert.equal(nodes.arbRows.innerHTML.match(/<tr /g).length,4)
 assert.equal(nodes.arbNext.disabled,true)
 vm.runInContext("arb.q='no-match';drawArbList()",scope)
 assert.equal(nodes.arbPage.textContent,'1 / 1')
})
