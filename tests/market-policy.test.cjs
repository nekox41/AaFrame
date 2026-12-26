const test=require('node:test'),assert=require('node:assert/strict')
const path=require('node:path')
const P=require(path.resolve(__dirname,'..','ui','market-policy.js'))

test('personal heat deduplicates same item within one round and decays over time',()=>{
 const now=Date.parse('2026-12-26T12:00:00Z')
 const rounds=[
  {time:now-P.HOUR,keys:['A','A','B'],pick:0},
  {time:now-2*P.HOUR,keys:['A'],pick:null},
  {time:now-40*P.DAY,keys:['A'],pick:0}
 ]
 const heat=P.computePersonalHeat(rounds,now)
 const a=heat.get('A')
 assert.equal(a.seenTotal,4)
 assert.equal(a.seenRounds24h,2)
 assert.equal(a.seenRounds7d,2)
 assert.equal(a.seenRounds30d,2)
 assert.equal(a.pickedTotal,2)
})

test('volatility requires both absolute delta >= 3P and relative change >= 15%',()=>{
 assert.equal(P.isVolatile(2,3),false)
 assert.equal(P.isVolatile(100,102),false)
 assert.equal(P.isVolatile(10,14),true)
 assert.equal(P.isVolatile(50,40),true)
 assert.equal(P.isVolatile(0,10),false)
})

test('TTL policy respects untradeable, category and high frequency floor of 6h',()=>{
 assert.equal(P.itemTtl({name:'Forma Blueprint'}),Infinity)
 assert.equal(P.itemTtl({name:'Ayatan Anasa Sculpture'}),7*P.DAY)
 assert.equal(P.itemTtl({name:'Ash Prime Blueprint'},{seenRounds24h:12,seenRounds30d:12},true),6*P.HOUR)
})
