const test=require('node:test')
const assert=require('node:assert/strict')
const {match,unique,changes}=require('../ui/notifications.js')
test('平原提前和准时共用键，赏金关键词与裂缝组合条件独立匹配',()=>{
 const c={cycle:true,region:0,phase:'夜晚',advance:5,bounty:true,keyword:'库,救援',fissure:true,group:'钢铁裂缝',type:'捕获',era:'后纪',location:'地球'}
 const s={cycles:[['白昼','夜晚',300000,6000000]],regionName:'夜灵平野',jobs:[{name:'救援',id:1},{name:'防御',id:2}],fissures:[{group:'钢铁裂缝',type:'捕获',era:'后纪',place:'地球 · A',id:'a'}]}
 const seen=new Set()
 assert.equal(unique(match(c,s,0),seen).length,3)
 s.cycles=[['夜晚','白昼',3000000,3000000]]
 assert.deepEqual(unique(match(c,s,300000),seen),[])
 assert.deepEqual(match({...c,cycle:false,bounty:false,location:'金星'},s,300000),[])
})
test('市场变动以账号隔离，首次同步不推送，重复事件只推送一次',()=>{
 const a={user:'a',orders:[{id:1,platinum:20,quantity:1,visible:true}]}
 const b={user:'a',orders:[{...a.orders[0],platinum:21}]}
 assert.deepEqual(changes(null,a),[])
 assert.deepEqual(changes(a,{...b,user:'b'}),[])
 assert.deepEqual(changes(a,a),[])
 assert.equal(unique([...changes(a,b),...changes(a,b)],new Set()).length,1)
 assert.equal(changes(a,{user:'a',orders:[]}).length,1)
})

