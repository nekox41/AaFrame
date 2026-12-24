const path = require('node:path')
const root = path.resolve(__dirname, '..')
const assert=require('node:assert/strict')
const nodes=new Map()
global.document={getElementById(id){
 if(!nodes.has(id))nodes.set(id,{replaceChildren(){},append(){}})
 return nodes.get(id)
},createElement:()=>({})}
let response={replacements:['Forma Blueprint','Paris Prime'],labels:['福马蓝图','帕里斯 Prime']}
global.window={__TAURI__:{event:{listen(){}},core:{invoke:async()=>response}}}
require(path.join(root, 'ui', 'app.js'))
const p=window.plugin.get()
function read(){let value;p.GetRelicWindowData(false,(...args)=>value=args);return value}
async function test(){
 assert.equal(read()[0],false)
 let opened=0
 p.onRelicOpenRequest.addListener(()=>opened++)
 await p.SetNewRelicScreenshot('sample.png',false,ok=>assert.ok(ok))
 assert.equal(opened,1)
 const [ok,json,seconds]=read()
 assert.ok(ok&&seconds>0)
 assert.equal(JSON.parse(json).relicRewards[0].displayName,'福马蓝图')
 const now=Date.now
 Date.now=()=>now()+16000
 assert.equal(read()[0],false)
 Date.now=now
 response={}
 await p.SetNewRelicScreenshot('missing.png',false,ok=>assert.equal(ok,false))
 assert.equal(read()[0],false)
 assert.equal(opened,1)
}
test().catch(err=>{console.error(err);process.exitCode=1})
