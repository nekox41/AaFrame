const path = require('node:path')
const root = path.resolve(__dirname, '..')
const vm=require('node:vm'),fs=require('node:fs'),assert=require('node:assert/strict')
const {tents,challenges,studyHtml,bountyHtml,period,ayaHtml,bountyRows,stageDrops,rewardDetail}=vm.runInNewContext(['rotation-data','jobs','drop-data','activities','world'].map(f=>fs.readFileSync(path.join(root, 'ui', f+'.js'),'utf8')).join('\n')+';({tents,challenges,studyHtml,bountyHtml,period,ayaHtml,bountyRows,stageDrops,rewardDetail})',{setInterval(){}})
const monday=Date.parse('2026-12-21T00:00Z')
assert.notEqual(period(monday-1,false),period(monday,false))
assert.equal(period(monday+6*86400000,false),period(monday,false))
assert.equal(tents(90405).length,3)
assert.ok(tents(90405).every(a=>a.length===3&&a.every(j=>j.name)))
assert.equal(ayaHtml(90405).match(/data-open=/g).length,3)
if(process.env.CHALLENGE_REFERENCE){
 const {seed,response}=JSON.parse(fs.readFileSync(process.env.CHALLENGE_REFERENCE))
 for(const [key,tag] of [['sanctum','EntratiLabSyndicate'],['hex','HexSyndicate'],['zariman','ZarimanSyndicate']]){
  const expected=response.bounties[tag]
  const got=challenges(key,seed)
  for(const k of ['node','challenge','ally'])assert.deepEqual(Array.from(got,x=>x[k]),expected.map(x=>x[k]))
 }
}
if(process.env.WORLD_FIXTURE){
 const w=JSON.parse(fs.readFileSync(process.env.WORLD_FIXTURE))
 for(const c of w.Conquests){
  const html=studyHtml(c)
  assert.equal((html.match(/class="missionCard"/g)||[]).length,3)
  assert.ok(!html.includes('说明暂缺'))
  assert.ok(html.includes('个人变量')&&!html.includes('undefined'))
 }
 for(const [i,tag] of ['Cetus','Solaris','Entrati','Hex','Zariman','TauFornax','EntratiLab'].entries()){
  const html=bountyHtml(w.SyndicateMissions.find(m=>m.Tag===tag+'Syndicate'),i,true)
  assert.ok(!/undefined|NaN/.test(html))
  if(i!==5){
   const rows=bountyRows(w.SyndicateMissions.find(m=>m.Tag===tag+'Syndicate'),i,true)
   assert.equal((html.match(/class="bountyTag pay"/g)||[]).length,rows.length)
   if(i===3||i===4||i===6){
    assert.equal((html.match(/class="bountyGoal"/g)||[]).length,rows.length)
    for(const row of rows)assert.ok(row.objective&&!row.objective.includes('|'))
   }
   const levels=Array.from(rows,r=>r.maxEnemyLevel)
   for(const row of rows){
    const drops=stageDrops(row)
    assert.equal(drops.length,row.isVault||row.challenge?1:row.xpAmounts.length)
    for(const [index,pool] of drops.entries()){
     assert.ok(Math.abs(pool.reduce((sum,[,p])=>sum+p,0)-1)<0.01)
     assert.ok(rewardDetail(row,i,index).includes('单次概率'))
    }
   }
   assert.ok(levels.length>0)
   assert.deepEqual(levels,[...levels].sort((a,b)=>b-a))
  }
 }
}

for(const tab of [0,1]){
 const m={Jobs:[{jobType:'/jobs/Narmer/AttritionBountyExt',minEnemyLevel:50,maxEnemyLevel:70,xpAmounts:[100]}]}
 const html=bountyHtml(m,tab,tab===0)
 assert.ok(html.includes('class="bountyTag narmer"'))
 assert.equal(html.split('合一众').length,2)
 assert.ok(!bountyHtml(m,tab,tab!==0).includes('合一众'))
}
const sanctum={Seed:51369}
assert.equal(bountyRows(sanctum,6,true).length,5)
assert.equal((bountyHtml(sanctum,6,true).match(/bountyGoal/g)||[]).length,5)
