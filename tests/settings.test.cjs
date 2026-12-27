const test=require('node:test')
const assert=require('node:assert/strict')
const fs=require('node:fs')
const path=require('node:path')
const ui=path.join(__dirname,'../ui')
test('settings use short labels, icon actions and no compact control',()=>{
 const html=fs.readFileSync(path.join(ui,'index.html'),'utf8')
 for(const text of ['奖励推荐','Overlay 排序','市场数据'])assert.ok(html.includes(text))
 assert.doesNotMatch(html,/compactLayout|紧凑布局/)
 for(const id of ['refreshParts','settingsParts']){
  const button=html.match(new RegExp('<button id="'+id+'"[^>]*>.*?</button>'))[0]
  assert.match(button,/aria-label=/)
  assert.equal(button.replace(/<[^>]*>/g,'').trim(),'')
 }
})
test('no native disclosure widgets in page or dialog templates',()=>{
 for(const name of fs.readdirSync(ui).filter(n=>/\.(html|js)$/.test(n))){
  const source=fs.readFileSync(path.join(ui,name),'utf8')
  assert.doesNotMatch(source,/<\/?(?:details?|summary)\b|createElement\(['"](?:details?|summary)['"]/i,name)
 }
})
