const path = require('node:path')
const root = path.resolve(__dirname, '..')
const assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs')
const code=['jobs','world'].map(n=>fs.readFileSync(path.join(root, 'ui', n+'.js'),'utf8')).join('\n')
const {phases,snapshot,jobName,stamp}=vm.runInNewContext(code+'\n;({phases,snapshot,jobName,stamp})',{setInterval(){}})
const date=n=>({$date:{$numberLong:String(n)}})
const first={Tag:'CetusSyndicate',Activation:date(0),Expiry:date(9000000)}
const second={...first,Activation:date(9000000),Expiry:date(18000000)}
const feed={SyndicateMissions:[second,first],EndlessXpSchedule:[first]}
assert.equal(snapshot(feed,5999999).cycles[0][0],'白昼')
assert.equal(snapshot(feed,6000000).cycles[2][0],'Vome')
assert.equal(snapshot(feed,9000000).groups[0],second)
assert.equal(snapshot(feed,9000000).week,undefined)
assert.equal(snapshot(feed,18000000).cycles[0],null)
assert.equal(phases(Date.parse('2026-02-04T19:46:48Z')+400000)[1][0],'寒冷')
assert.equal(phases(7200052000)[3][0],'悲伤')
assert.equal(phases(7207252000)[3][0],'恐惧')
assert.notEqual(jobName({jobType:'/jobs/AttritionBountyExt'}),jobName({jobType:'/jobs/Narmer/AttritionBountyExt'}))
if(process.env.WORLD_FIXTURE){
 const w=JSON.parse(fs.readFileSync(process.env.WORLD_FIXTURE))
 const {groups,week}=snapshot(w,w.Time*1000)
 assert.ok(groups.every((m,i)=>i<3?m?.Jobs.length:Number.isInteger(m?.Seed)))
 assert.ok(week.CategoryChoices.every(c=>c.Choices.length))
 for(const m of groups.slice(0,3))console.log(m.Tag,m.Jobs.map(jobName).join(' / '))
}
