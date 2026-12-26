const test=require('node:test')
const assert=require('node:assert/strict')
const {parse}=require('../ui/fissures.js')
test('裂缝按难度和风暴分类并遵守生效区间',()=>{
 const m={Node:'SolNode1',MissionType:'MT_CAPTURE',Modifier:'VoidT1',Expiry:{$date:{$numberLong:'200'}}}
 const list=parse({ActiveMissions:[m,{...m,Hard:true,Modifier:'VoidT6',Node:'Unknown',MissionType:'MT_VOID_CASCADE'},{...m,Expiry:100},{...m,Activation:101}],VoidStorms:[{ActiveMissionTier:'VoidT4',Node:'CrewBattleNode534',Expiry:250},{...m,Expiry:99}]},100,{SolNode1:['Galatea','海王星'],CrewBattleNode534:['卢帕星道','土星比邻星域','前哨战']})
 assert.deepEqual(list.map(x=>[x.group,x.era,x.type,x.place]),[['普通裂缝','古纪','捕获','海王星 · Galatea'],['钢铁裂缝','全能','虚空覆涌','Unknown'],['九重天','后纪','前哨战','土星比邻星域 · 卢帕星道']])
 assert.deepEqual(parse(null),[])
})

