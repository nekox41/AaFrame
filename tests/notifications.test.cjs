const test=require('node:test')
const assert=require('node:assert/strict')
const {match,unique}=require('../ui/notifications.js')
test('平原提前和准时共用键，赏金关键词与裂缝组合条件独立匹配',()=>{
 const c={cycle:true,region:0,phase:'夜晚',advance:5,bounty:true,keyword:'库,救援',fissure:true,group:'钢铁裂缝',type:'捕获',era:'后纪',location:'地球'}
 const s={cycles:[['白昼','夜晚',300000,6000000]],regionName:'夜灵平野',jobs:[{name:'救援',id:1},{name:'防御',id:2}],fissures:[{group:'钢铁裂缝',type:'捕获',era:'后纪',place:'地球 · A',id:'a'}]}
 const seen=new Set()
 assert.equal(unique(match(c,s,0),seen).length,3)
 s.cycles=[['夜晚','白昼',3000000,3000000]]
 assert.deepEqual(unique(match(c,s,300000),seen),[])
 assert.deepEqual(match({...c,cycle:false,bounty:false,location:'金星'},s,300000),[])
})
test('旧的个人订单订阅会迁移，不产生挂单轮询或通知，其他设置与历史保留',()=>{
 const fs=require('node:fs'),vm=require('node:vm')
 const config={market:true,cycle:false,bounty:false,fissure:false,keyword:'救援',region:'0'}
 const store=new Map([['aa.notify.config',JSON.stringify(config)],['aa.notify.history','[]']])
 const calls=[],timers=[],handlers={},nodes={}
 const $=id=>nodes[id]??={lastElementChild:{},showModal(){this.open=true}}
 const ctx={document:{},$,safe:String,moods:[],regions:['夜灵平野'],fissures:{groups:[],eras:[],types:{}},fissureNodes:{},
   localStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v)},world:{last:Date.now(),busy:true},
   window:{__TAURI__:{core:{invoke:(...a)=>calls.push(a)},event:{listen:(k,f)=>handlers[k]=f}}},
   setInterval:f=>timers.push(f)}
 vm.runInNewContext(fs.readFileSync(require.resolve('../ui/notifications.js'),'utf8'),ctx)
 const {market:_,...rest}=config
 assert.deepEqual(JSON.parse(store.get('aa.notify.config')),{phase:'夜晚',advance:'5',...rest})
 $('notifyBtn').onclick()
 assert.doesNotMatch($('notifyCenter').innerHTML,/name="market"|WM 订单/)
 for(const k of ['cycle','bounty','fissure'])assert.match($('notifyCenter').innerHTML,new RegExp('name="'+k+'"'))
 assert.equal($('notifyBtn').lastElementChild.hidden,true)
 timers[0]();handlers['background-tick']()
 assert.deepEqual(calls,[])
 assert.equal(store.get('aa.notify.history'),'[]')
})
