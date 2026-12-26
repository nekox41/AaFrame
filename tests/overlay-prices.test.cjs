const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs'),vm=require('node:vm'),path=require('node:path')
const read=file=>fs.readFileSync(path.join(__dirname,'../ui',file),'utf8')

test('page initialization resolves cached platinum and ducats independently for four rewards',()=>{
 const names=['Alternox Prime Barrel','Zhuge Prime String','Caliban Prime Chassis Blueprint','Braton Prime Barrel']
 const ctx=vm.createContext({window:{},$:()=>null,names})
 const scripts=['wm-items.js','market-policy.js','market-history.js','market-cache.js','reward-data.js','relic-guide.js','prices.js']
 for(const [,file] of read('index.html').matchAll(/<script src="([^"]+)"/g)){
  if(scripts.includes(file))vm.runInContext(read(file),ctx,{filename:file})
 }
 const cards=vm.runInContext(`(()=>{
  const items={}
  names.forEach((name,i)=>{
   const id=Object.keys(wmItems).find(k=>wmItems[k][2]===rewardCatalog[name].slug)
   if(!id)throw Error(name)
   items[MarketHistory.buildVariantKey(id)]={estimate:{price:[4,10,3,3][i],observedAt:Date.now()}}
  })
  wmMarket.store.loadSnapshot({estimates:{items}})
  return RelicGuide.rewards(names.map(name=>({name,displayName:name})))
 })()`,ctx)
 assert.deepEqual(Array.from(cards,c=>c.plat),[4,10,3,3])
 assert.deepEqual(Array.from(cards,c=>c.ducats),[45,15,15,15])
 assert.equal(cards.findIndex(c=>c.bestPlat),1)
 assert.equal(cards.findIndex(c=>c.bestDucats),0)
})
