const {test}=require('node:test'),assert=require('node:assert/strict')
const fs=require('node:fs'),path=require('node:path')
const {create,priceText}=require('../ui/inventory-relics')
const data=(file,symbol)=>JSON.parse(fs.readFileSync(path.join(__dirname,'../ui',file),'utf8').split('const '+symbol+'=')[1])
const {relics}=data('mastery-data.js','masteryData'),catalog=data('reward-data.js','rewardCatalog')
const book=create(relics,catalog)
test('reverse lookup across the complete catalogue in either language, never a single page',()=>{
 const name='Akstiletto Prime Barrel'
 const expected=new Set(Object.keys(relics).filter(key=>Object.hasOwn(relics[key],name)))
 assert.ok(expected.size>15)
 for(const q of [name.toUpperCase(),catalog[name].zh.replaceAll(' ',''),'史提托双枪 Prime 枪管'])assert.deepEqual(book.matching(q),expected)
 assert.equal(book.matching('not a real reward').size,0)
 assert.equal(book.matching(' '),null)
})
test('uses the exact refinement table and does not invent missing rewards',()=>{
 const chance=key=>book.rewards(key).find(x=>x.name==='Akstiletto Prime Blueprint').chance
 assert.equal(chance('Lith A1 Intact'),.02)
 assert.equal(chance('Lith A1 Radiant'),.1)
 assert.deepEqual(book.rewards('not a relic'),[])
 assert.deepEqual(book.rewards('Lith Relic'),[])
})
test('legacy prices are references, absent prices are not zero, unlisted is not untradeable',()=>{
 assert.equal(priceText({listed:true},{price:12}),'12 白金')
 assert.equal(priceText({listed:true},{price:null,referencePrice:12}),'旧价参考：12 白金')
 assert.equal(priceText({listed:true},null),'暂无行情')
 assert.equal(priceText({listed:false},null),'无市场条目')
 assert.equal(priceText({listed:false},{untradeable:true}),'不可交易')
})
