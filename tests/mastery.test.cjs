const path = require('node:path')
const root = path.resolve(__dirname, '..')
const test=require('node:test'),assert=require('node:assert/strict')
const {threshold,calculate}=require(path.join(root, 'ui', 'mastery.js'))
const data={gear:[{id:'a',name:'A',zh:'甲',parts:{Part:2},cap:30,rate:200}],relics:{'Lith A1 Intact':{Part:.5}}}
const items=[{name:'Lith A1 Intact',category:'relics',count:3}]
test('rank thresholds include legendary ranks',()=>{
 assert.deepEqual([0,1,30,31,32].map(threshold),[0,2500,2250000,2397500,2545000])
 assert.equal(calculate({items,mastery:{xp:2397500}},data,{}).rank,31)
})
test('ownership alone does not imply mastery and sold items still count',()=>{
 const old=calculate({items:[{name:'A',category:'frames',count:1}]},data,{})
 assert.equal(old.rows[0].left,null)
 assert.equal(old.xp,null)
 const sold=calculate({items,mastery:{history:true,levels:{a:30},sources:[100,0,1000]}},data,{})
 assert.equal(sold.xp,7100)
 assert.equal(sold.rows[0].left,0)
 assert.equal(sold.rows[0].has,false)
})
test('duplicate parts use binomial chance and unknown prices stay unknown',()=>{
 const x=calculate({items},data,{}).rows[0]
 assert.equal(x.prob,.5)
 assert.equal(x.cost,null)
 const y=calculate({items:[...items,{name:'Part',category:'misc',count:1}]},data,{Part:5}).rows[0]
 assert.equal(y.prob,.875)
 assert.equal(y.cost,5)
})
