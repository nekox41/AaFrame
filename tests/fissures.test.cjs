const test=require('node:test')
const assert=require('node:assert/strict')
const {parse,filter,missionTypes}=require('../ui/fissures.js')

test('裂缝按难度和风暴分类并遵守生效区间',()=>{
 const m={Node:'SolNode1',MissionType:'MT_CAPTURE',Modifier:'VoidT1',Expiry:{$date:{$numberLong:'200'}}}
 const list=parse({ActiveMissions:[m,{...m,Hard:true,Modifier:'VoidT6',Node:'Unknown',MissionType:'MT_VOID_CASCADE'},{...m,Expiry:100},{...m,Activation:101}],VoidStorms:[{ActiveMissionTier:'VoidT4',Node:'CrewBattleNode534',Expiry:250},{...m,Expiry:99}]},100,{SolNode1:['Galatea','海王星'],CrewBattleNode534:['卢帕星道','土星比邻星域','前哨战']})
 assert.deepEqual(list.map(x=>[x.group,x.era,x.type,x.place]),[['普通裂缝','古纪','捕获','海王星 · Galatea'],['钢铁裂缝','全能','虚空覆涌','Unknown'],['九重天','后纪','前哨战','土星比邻星域 · 卢帕星道']])
 assert.deepEqual(parse(null),[])
})

test('裂缝支持按分组、纪元与任务类型组合筛选',()=>{
 const rows=[
  {group:'普通裂缝',era:'古纪',type:'捕获',id:'1'},
  {group:'普通裂缝',era:'古纪',type:'歼灭',id:'2'},
  {group:'普通裂缝',era:'中纪',type:'捕获',id:'3'},
  {group:'钢铁裂缝',era:'古纪',type:'生存',id:'4'}
 ]
 assert.deepEqual(missionTypes(rows,'普通裂缝'),['捕获','歼灭'])
 assert.deepEqual(filter(rows,{group:'普通裂缝',era:'古纪'}).map(x=>x.id),['1','2'])
 assert.deepEqual(filter(rows,{group:'普通裂缝',missionType:'捕获'}).map(x=>x.id),['1','3'])
 assert.deepEqual(filter(rows,{group:'普通裂缝',era:'古纪',missionType:'捕获'}).map(x=>x.id),['1'])
 assert.deepEqual(filter(rows,{group:'钢铁裂缝',missionType:'捕获'}),[])
})
