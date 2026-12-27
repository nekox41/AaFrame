// Relic tables are already shipped for mastery. Index only on the first reward search.
const InventoryRelics=(()=>{
 const fold=s=>String(s??'').normalize('NFKC').toLowerCase().replace(/\s+/g,'')
 function create(pools,catalog){
  let index,lastQuery,lastMatches
  function matching(query){
   const q=fold(query)
   if(!q)return null
   if(q===lastQuery)return lastMatches
   if(!index){
    index=new Map()
    for(const [relic,drops] of Object.entries(pools)){
     for(const name of Object.keys(drops)){
      if(!index.has(name))index.set(name,{aliases:[fold(name),fold(catalog[name]?.zh)],relics:[]})
      index.get(name).relics.push(relic)
     }
    }
   }
   const hits=new Set()
   for(const {aliases,relics} of index.values()){
    if(aliases.some(alias=>alias.includes(q)))for(const relic of relics)hits.add(relic)
   }
   lastQuery=q
   return lastMatches=hits
  }
  function rewards(relic){
   return Object.entries(Object.hasOwn(pools,relic)?pools[relic]:{}).map(([name,chance])=>({
    name,label:catalog[name]?.zh||name,chance,listed:!!catalog[name]?.slug
   })).sort((a,b)=>b.chance-a.chance||a.name.localeCompare(b.name))
  }
  return {matching,rewards}
 }
 function priceText(row,info){
  if(info?.untradeable)return '不可交易'
  if(info?.price>0)return info.price+' 白金'
  if(info?.referencePrice>0)return '旧价参考：'+info.referencePrice+' 白金'
  return row.listed?'暂无行情':'无市场条目'
 }
 function dialogHtml(){
  return '<dialog id="stockRelicDetail" aria-labelledby="stockRelicTitle"><div class="activityHead"><div><small>遗物掉落</small><h2 id="stockRelicTitle"></h2></div><button type="button" data-refresh-quotes hidden>刷新行情</button><form method="dialog"><button aria-label="关闭遗物详情" autofocus>×</button></form></div><div id="stockRelicBody"></div><p id="stockRelicStatus" role="status"></p></dialog>'
 }
 function render(rows,market){
  if(!rows.length)return '<p>此遗物暂无掉落数据。</p>'
  return '<table><thead><tr><th>掉落部件</th><th>概率</th><th>市场估价</th></tr></thead><tbody>'+rows.map(row=>{
   const info=market?.getEstimateInfo(row.name)
   const date=info?.observedAt?new Date(info.observedAt).toLocaleDateString('zh-CN'):''
   const basis=[info?.sourceLabel,info?.basisLabel,date].filter(Boolean).join(' · ')
   return '<tr'+(row.listed?' data-quote="'+safe(row.name)+'"':'')+'><th scope="row">'+safe(row.label)+(row.name===row.label?'':'<small>'+safe(row.name)+'</small>')+'</th><td>'+safe(+(row.chance*100).toFixed(2))+'%</td><td>'+safe(priceText(row,info))+(basis?'<small>'+safe(basis)+'</small>':'')+'</td></tr>'
  }).join('')+'</tbody></table><p>本地参考价 · 非实时卖单</p>'
 }
 return {create,priceText,dialogHtml,render}
})()
if(typeof module!=='undefined')module.exports=InventoryRelics
