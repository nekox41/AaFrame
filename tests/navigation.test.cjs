const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const vm = require('node:vm')
const root = path.resolve(__dirname, '..')

test('snapshot controls navigation, planning flyout, profile and search', () => {
 const nodes = new Map()
 const element = () => ({
  hidden:false, value:'', dataset:{}, style:{}, classList:{toggle(){}}, addEventListener(){},
  getBoundingClientRect:()=>({right:200,top:40})
 })
 const $ = id => {
  if(!nodes.has(id))nodes.set(id,element())
  return nodes.get(id)
 }
 const buttons = [0,1,2,3,4,7,6,8,11,15].map(go=>({...element(),dataset:{go:String(go)}}))
 const groups = [1,7,11,15].map(i=>({...element(),nextElementSibling:buttons.find(b=>+b.dataset.go===i)}))
 buttons.forEach((b,i)=>b.nextElementSibling=groups.find(g=>g.nextElementSibling===buttons[i+1])||buttons[i+1])
 const document = {
  body:{...element(),append(el){nodes.set(el.id,el)}},
  createElement:()=>({...element(),firstElementChild:{dataset:{go:'12'}}}),
  querySelector:()=>buttons[4], addEventListener(){},
  querySelectorAll:s=>s==='#nav [data-go]'?buttons:s==='#nav [data-nav-group]'?groups:[]
 }
 const ctx=vm.createContext({$,document,localStorage:{},window:{scrollTo(){}},
  StockConsent:require(path.join(root,'ui','stock-consent.js')),
  dashboard(){},setInterval(){},clearTimeout(){},rewardStatus(){},setGuideSnapshot(){}})
 const run=code=>vm.runInContext(code,ctx)
 for(const file of ['inventory.js','desk.js'])run(fs.readFileSync(path.join(root,'ui',file),'utf8'))
 assert.doesNotMatch($('nav').innerHTML,/data-go="(?:5|9)"/)
 run('go(5);go(9)')
 assert.equal(run('current'),0)
 assert.equal($('nav').innerHTML.match(/data-nav-group/g).length,4)
 const visible=()=>buttons.filter(b=>!b.hidden).map(b=>+b.dataset.go)
 assert.deepEqual(visible(),[0,1,7,6,11,15])
 assert.deepEqual(groups.map(g=>g.hidden),[false,false,false,false])
 assert.equal($('stockStatus').hidden,false)
 assert.equal($('profileBtn').hidden,true)
 run('openPlanMenu()')
 assert.equal($('planMenu').hidden,true)
 assert.equal($('planMenu').firstElementChild.hidden,true)
 $('search').value='规划'
 $('search').oninput()
 assert.doesNotMatch($('results').innerHTML,/data-go/)
 run("acceptStock({updated:1,items:[{category:'profile',displayName:'Tenno'}]})")
 assert.equal(visible().length,buttons.length)
 assert.ok(groups.every(g=>!g.hidden))
 assert.equal($('profileBtn').hidden,false)
 assert.equal($('profileBtn').textContent,'Tenno')
 assert.match($('results').innerHTML,/data-go="12"/)
 run('openPlanMenu()')
 assert.equal($('planMenu').hidden,false)
 assert.equal($('planMenu').firstElementChild.hidden,false)
 run('stock.snapshot=null;updateStock()')
 assert.doesNotMatch($('results').innerHTML,/data-go/)
 assert.equal($('planMenu').hidden,true)
 assert.equal($('profileBtn').hidden,true)
 assert.deepEqual(visible(),[0,1,7,6,11,15])
})
