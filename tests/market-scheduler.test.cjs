const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const root=path.resolve(__dirname,'..')
const {service,cacheKey}=require(path.join(root,'worker','rivens.cjs'))
const rvWatch=require(path.join(root,'ui','riven-watch.js'))

test('rivenSearch normalizes positive_stats order, caches 20s and coalesces in-flight requests',async()=>{
 let now=100000,calls=0
 const run=service(async()=>{
  calls++
  await new Promise(r=>setTimeout(r,10))
  return {ok:true,json:async()=>({payload:{auctions:[{id:'a'.repeat(24),visible:true,item:{type:'riven'},owner:{ingame_name:'S'}}]}})}
 },'test',()=>now)
 const q1={weapon_url_name:'braton',positive_stats:['multishot','critical_chance'],sort_by:'price_asc'}
 const q2={weapon_url_name:'braton',positive_stats:['critical_chance','multishot'],sort_by:'price_asc'}
 assert.equal(cacheKey(q1),cacheKey(q2))
 const [r1,r2]=await Promise.all([run({action:'rivenSearch',change:q1},{}),run({action:'rivenSearch',change:q2},{})])
 assert.equal(calls,1)
 assert.equal(r1.rows.length,1)
 assert.equal(r2.rows.length,1)
 // Within 20s reuses cache.
 now+=10000
 const r3=await run({action:'rivenSearch',change:q2},{})
 assert.equal(calls,1)
 assert.equal(r3.cached,true)
 // Force bypasses cache.
 await run({action:'rivenSearch',change:q2,force:true},{})
 assert.equal(calls,2)
 // After 20s expires cache.
 now+=25000
 await run({action:'rivenSearch',change:q1},{})
 assert.equal(calls,3)
})

test('riven watch groups equivalent rules with same server query key',()=>{
 const r1={id:'1',weapon:'braton',roll:'',min:0,max:200,stats:[{slug:'multishot',positive:true,value:80}]}
 const r2={id:'2',weapon:'braton',roll:'',min:0,max:200,stats:[{slug:'multishot',positive:true,value:120}]}
 const r3={id:'3',weapon:'torid',roll:'',min:0,max:200,stats:[{slug:'multishot',positive:true,value:80}]}
 const groups=rvWatch.groupEquivalent([r1,r2,r3])
 assert.equal(groups.length,2)
 assert.equal(groups[0].rules.length,2)
 assert.equal(groups[1].rules.length,1)
})
