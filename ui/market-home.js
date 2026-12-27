function nextSearchIndex(index,key,length){
 return (index+(key==='ArrowDown'?1:-1)+length)%length
}
const wmHome=(()=>{
 const read=(action,slug,force=false,pause=false)=>window.__TAURI__.core.invoke('wm_account',{action,slug,force,pause}).catch(()=>({error:'WM 服务不可用'}))
 const inflight=new Map()
 function readCoalesced(action,slug,force=false){
  const key=action+'|'+slug
  if(!force&&inflight.has(key))return inflight.get(key)
  const p=read(action,slug,force).finally(()=>{if(inflight.get(key)===p)inflight.delete(key)})
  inflight.set(key,p)
  return p
 }
 const normal=s=>s.toLowerCase().replace(/[\s_·-]/g,'')
 const index=Object.entries(wmItems).map(([id,[zh,en]])=>[id,normal(zh),normal(en)])
 const thumb=id=>{
  const [,name,,path]=wmItems[id]||[]
  const img=(typeof wmImages!=='undefined'&&wmImages[id])||['misc','recipes','frames','weapons','relics','companions'].map(k=>stockData[k+'|'+name]?.[3]).find(Boolean)
  const url=img?'https://cdn.warframestat.us/img/'+encodeURIComponent(img):path?'https://warframe.market/static/assets/'+path:''
  return url?'<img loading="lazy" referrerpolicy="no-referrer" onerror="this.hidden=true" src="'+safe(url)+'" alt="">':''
 }
 const label=id=>safe(wmItems[id]?.[0]||id)
 const states={online:'在线',ingame:'游戏中',offline:'离线',invisible:'离线'}
 let feed=[],last=0,live=false,pulling=false
 function merge(rows){
  feed=[...new Map([...rows,...feed].filter(x=>x.visible!==false).map(x=>[x.id,x])).values()].sort((a,b)=>Date.parse(b.createdAt)-Date.parse(a.createdAt)).slice(0,240)
 }
 function search(q){
  const words=q.toLowerCase().trim().split(/\s+/).map(normal).filter(Boolean)
  if(!words.length)return []
  return index.filter(([,zh,en])=>words.every(w=>zh.includes(w)||en.includes(w))).sort((a,b)=>score(a)-score(b)).slice(0,12).map(x=>x[0])
  function score([,zh,en]){return Math.min(...[zh,en].map(s=>s===words.join('')?0:(s.startsWith(words[0])?1:100)+s.length))}
 }
 const tabs=new Map()
 let active='',toast
 function showTabs(){
  $('wmOpen').innerHTML=[...tabs.keys()].map(id=>'<span><button aria-pressed="'+(active===id)+'" data-tab="'+id+'">'+label(id)+'</button><button data-close="'+id+'" aria-label="关闭标签">×</button></span>').join('')
 }
 function whisper(o){
  const item=wmItems[o.itemId]?.[1],user=o.user?.ingameName
  if(!item||!user)return ''
  return '/w '+user+' Hi! I want to '+(o.type==='sell'?'buy':'sell')+': "'+item+'"'+(o.rank!=null?' (rank '+o.rank+')':'')+(o.subtype?' ('+o.subtype+')':'')+' for '+o.platinum+' platinum. (warframe.market)'
 }
 async function copy(text){
  if(!text)return
  const message=$('wmToast')
  try{await navigator.clipboard.writeText(text);message.textContent='私聊内容已复制'}
  catch{message.textContent=text}
  message.hidden=false;clearTimeout(toast);toast=setTimeout(()=>message.hidden=true,4500)
 }
 function bar(mine){
  $('page').innerHTML=`<div class="wmTabs"><button id="wmHome">市场首页</button><button id="wmMine">我的订单</button><div class="wmFinder"><input id="wmFind" type="search" autocomplete="off" placeholder="搜索物品 · 中文 / English"><div id="wmHits" hidden></div></div></div><div id="wmOpen"></div><div id="wmToast" hidden></div><div id="wmContent"></div>`
  $('wmOpen').onclick=e=>{
   const {tab,close}=e.target.dataset
   if(tab)return detail(tab)
   if(close){
    tabs.delete(close)
    if(active===close)return home()
    showTabs()
   }
  }
  $('wmHome').onclick=home
  $('wmMine').onclick=mine
  const box=$('wmFind'),hits=$('wmHits')
  let ids=[],cursor=0
  box.oninput=()=>{
   ids=search(box.value);cursor=0;hits.hidden=!box.value.trim()
   hits.innerHTML=ids.map(id=>`<button data-open="${id}">${thumb(id)}<span>${label(id)}<small>${safe(wmItems[id][1])}</small></span></button>`).join('')||'<p>未找到物品</p>'
   hits.firstElementChild?.classList.add('focus')
  }
  box.onkeydown=e=>{
   if(e.key==='Escape'){hits.hidden=true;return}
   if(!ids.length||hits.hidden)return
   if(e.key==='Enter')return detail(ids[cursor])
   if(!['ArrowDown','ArrowUp'].includes(e.key))return
   e.preventDefault()
   hits.children[cursor].classList.remove('focus')
   cursor=nextSearchIndex(cursor,e.key,ids.length)
   hits.children[cursor].classList.add('focus');hits.children[cursor].scrollIntoView({block:'nearest'})
  }
  hits.onclick=$('wmContent').onclick=e=>{
   const chat=e.target.closest('[data-chat]')
   if(chat)return copy(chat.dataset.chat)
   const id=e.target.closest('[data-open]')?.dataset.open
   if(id)detail(id)
  }
  box.onfocus=()=>box.oninput()
  box.onblur=()=>setTimeout(()=>hits.hidden=true,180)
 }
 function columns(rows,book=false){
  return ['sell','buy'].map(side=>{
   const group=book?wmOrders.quotes(rows,side).slice(0,10):rows.filter(o=>o.type===side)
   return `<article><h2>${side==='sell'?'出售':'收购'} <small>${group.length}</small></h2><div class="wmStream">${group.map(o=>{
    const u=o.user||{}
    return `<button class="wmOffer ${book&&!wmOrders.online(o)?'wmOffline':''}" ${book?'title="复制游戏私聊" data-chat="'+safe(whisper(o))+'"':'data-open="'+safe(o.itemId)+'"'}>${book?'':thumb(o.itemId)}<span><b>${book?safe(u.ingameName):label(o.itemId)}</b><small>${book?'声望 '+safe(u.reputation??'—'):safe(u.ingameName)} · ${states[u.status]||'未知'}${o.rank!=null?' · R'+safe(o.rank):''}${o.subtype?' · '+safe(o.subtype):''}</small></span><span><strong>${safe(o.platinum)} <img src="Platinum.png" alt="白金"></strong><small>× ${safe(o.quantity)}${o.perTrade>1?' · 每笔 '+safe(o.perTrade):''}</small></span>${book?'':'<span class="wmCopy" title="复制游戏私聊" data-chat="'+safe(whisper(o))+'">复制</span>'}</button>`
   }).join('')||'<p>暂无匹配订单</p>'}</div></article>`
  }).join('')
 }
 function tools(){
  return '<div class="wmFilters"><select id="wmOnline"><option value="">全部状态</option><option value="active">在线及游戏中</option><option value="ingame">游戏中</option></select><input type="number" min="0" id="wmLow" placeholder="最低价"><input type="number" min="0" id="wmHigh" placeholder="最高价"></div><div class="wmColumns" id="wmColumns"></div>'
 }
 function paint(rows,book=false){
  const status=$('wmOnline').value,min=$('wmLow').value,max=$('wmHigh').value
  const grid=$('wmColumns')
  const positions=[...grid.querySelectorAll('.wmStream')].map(x=>x.scrollTop)
  grid.innerHTML=columns(rows.filter(o=>o.visible!==false&&(!status||o.user?.status==='ingame'||status==='active'&&o.user?.status==='online')&&(!min||o.platinum>=+min)&&(!max||o.platinum<=+max)),book)
  grid.querySelectorAll('.wmStream').forEach((x,i)=>x.scrollTop=positions[i]||0)
 }
 function select(mine){
  active=typeof mine==='string'?mine:''
  showTabs()
  $('wmHome').setAttribute('aria-pressed',!mine)
  $('wmMine').setAttribute('aria-pressed',mine===true)
 }
 function home(){
  select(false)
  $('wmContent').innerHTML='<div class="bar"><h2>最新订单</h2><span id="wmLive">正在连接…</span></div>'+tools()
  $('wmContent').oninput=()=>paint(feed)
  paint(feed);pull()
 }
 async function pull(){
  if(pulling)return
  const shouldPause=typeof document!=='undefined'&&document.hidden&&typeof current!=='undefined'&&current!==7
  if(shouldPause){
   read('feed',null,false,true).catch(()=>{})
   return
  }
  if(!$('wmLive'))return
  pulling=true
  try{
   const event=await read('feed')
   live=event.live
   if(event.activity)window.marketQuotes?.recordActivity?.(event.activity)
   let changed=!!event.rows?.length
   if(changed){
    merge(event.rows)
    // Mark currently open item tab book cache for revalidation (never 1-HTTP-per-WS-message).
    if(active&&tabs.has(active)){
     const hit=event.rows.some(r=>r?.itemId===active)
     if(hit&&tabs.get(active).cache.book)tabs.get(active).cache.book.needsRevalidation=true
    }
   }
   if(Date.now()-last>60000){
    last=Date.now()
    const result=await read('recent')
    if(result.rows){merge(result.rows);changed=true}
   }
   if(!$('wmLive'))return
   $('wmLive').textContent=live?'● 实时更新':'正在重连 · 最近订单'
   if(changed&&(!$('wmColumns').querySelector('.wmOffer')||!$('wmColumns').matches(':hover,:focus-within')))paint(feed)
   else if(changed)$('wmColumns').onmouseleave=()=>{if($('wmLive'))paint(feed)}
  }finally{pulling=false}
 }
 setInterval(pull,1500)
 function detail(id){
  if(!wmItems[id])return
  if(!tabs.has(id))tabs.set(id,{mode:'book',range:'90days',cache:{}})
  const tab=tabs.get(id)
  select(id)
  $('wmOpen').querySelector('[aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'})
  $('wmHits').hidden=true
  $('wmFind').value=''
  const [zh,en,slug]=wmItems[id]
  const content=$('wmContent')
  content.oninput=null
  content.innerHTML=`<article class="wmProduct">${thumb(id)}<div><h2>${safe(zh)}</h2><small>${safe(en)}</small></div><button id="wmBook">订单</button><button id="wmHistory">统计信息</button><button id="wmRefresh">刷新</button></article><div id="wmDetail"></div>`
  const panel=$('wmDetail'),cache=tab.cache
  let seq=0,mode='book'
  async function load(action,force=false){
   const turn=++seq
   tab.mode=mode=action
   $('wmBook').setAttribute('aria-pressed',action==='book')
   $('wmHistory').setAttribute('aria-pressed',action==='history')
   panel.innerHTML='<p>正在读取…</p>'
   const ttl=action==='book'?25000:24*3600000
   const cached=cache[action]
   const valid=!force&&cached&&cached.expires>Date.now()&&!cached.needsRevalidation
   const result=valid?cached:await readCoalesced(action,slug,force)
   if(!panel.isConnected||turn!==seq)return
   if(result.error){
    if(cached?.rows){panel.textContent=result.error+'（保留上次结果）';return}
    panel.textContent=result.error;return
   }
   if(!valid){result.expires=Date.now()+ttl;result.needsRevalidation=false}
   cache[action]=result
   if(action==='book'){
    // Update isolated live quote store (never touches statistical estimates).
    const sells=wmOrders.quotes(result.rows,'sell').filter(o=>wmOrders.online(o))
    const buys=wmOrders.quotes(result.rows,'buy').filter(o=>wmOrders.online(o))
    window.marketQuotes?.setLiveQuote?.(id,{
     lowestSell:sells.length?sells[0].platinum:null,
     highestBuy:buys.length?buys[0].platinum:null,
     verifiedAt:Date.now(),
     status:result.rows.length?'ok':'empty'
    })
    panel.innerHTML=tools()
    panel.onchange=null
    for(const id of ['wmOnline','wmLow','wmHigh'])$(id).value=tab[id]||''
    panel.oninput=()=>{
     for(const id of ['wmOnline','wmLow','wmHigh'])tab[id]=$(id).value
     paint(result.rows,true)
    }
    panel.oninput()
   }else{
    panel.oninput=null
    if(!valid)window.marketQuotes?.recordHistory?.(id,result)
    chart(panel,result.history,tab)
   }
  }
  $('wmBook').onclick=()=>load('book')
  $('wmHistory').onclick=()=>load('history')
  $('wmRefresh').onclick=()=>load(mode,true)
  load(tab.mode)
 }
 function chart(panel,data,tab){
  const ranks=[...new Set(Object.values(data).flat().map(x=>x.mod_rank).filter(x=>x!=null))]
  panel.innerHTML=`<article><div class="wmFilters"><h2>成交均价与成交量</h2><select id="wmRange"><option value="90days">90 天</option><option value="48hours">48 小时</option></select>${ranks.length?'<select id="wmRank">'+ranks.map(n=>'<option value="'+safe(n)+'">等级 '+safe(n)+'</option>').join('')+'</select>':''}</div><div id="wmPlot"></div></article>`
  $('wmRange').value=tab.range
  if($('wmRank')&&tab.rank!=null)$('wmRank').value=tab.rank
  panel.onchange=()=>{
   tab.range=$('wmRange').value
   tab.rank=$('wmRank')?.value
   const rows=(data[$('wmRange').value]||[]).filter(x=>!ranks.length||x.mod_rank===+$('wmRank').value).sort((a,b)=>Date.parse(a.datetime)-Date.parse(b.datetime))
   if(!rows.length){$('wmPlot').textContent='暂无成交数据';return}
   const prices=rows.map(x=>Number(x.avg_price)),hi=Math.max(...prices),lo=Math.min(...prices),vol=Math.max(1,...rows.map(x=>x.volume))
   const px=i=>45+720*i/Math.max(1,rows.length-1),py=i=>25+150*(hi-prices[i])/(hi-lo||1)
   const date=x=>new Date(x.datetime).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})
   $('wmPlot').innerHTML=`<div class="bar"><b>最新均价 ${prices.at(-1).toFixed(2)} 白金</b><span>区间 ${lo.toFixed(2)} – ${hi.toFixed(2)}</span><span>累计成交 ${rows.reduce((s,x)=>s+Number(x.volume),0)}</span></div>
   <svg viewBox="0 0 795 275"><text x="0" y="29">${hi.toFixed(1)}</text><text x="0" y="175">${lo.toFixed(1)}</text><path d="M45 25H770M45 175H770M45 62.5H770M45 100H770M45 137.5H770" stroke="var(--line)"/><polygon fill="var(--rose)" opacity=".09" points="45,175 ${rows.map((x,i)=>px(i)+','+py(i)).join(' ')} ${px(rows.length-1)},175"/><polyline fill="none" stroke="var(--rose)" stroke-width="2" points="${rows.map((x,i)=>px(i)+','+py(i)).join(' ')}"/>${rows.map((x,i)=>`<g><rect x="${px(i)-2}" y="${245-50*x.volume/vol}" width="4" height="${50*x.volume/vol}" fill="#49a99d"/><circle cx="${px(i)}" cy="${py(i)}" r="2" fill="var(--rose)"/><rect x="${px(i)-4}" width="8" height="250" fill="transparent"><title>${date(x)} · ${prices[i]} 白金 · 成交 ${Number(x.volume)}</title></rect></g>`).join('')}<text x="45" y="268">${date(rows[0])}</text><text x="765" y="268" text-anchor="end">${date(rows.at(-1))}</text></svg>`
  }
  panel.onchange()
 }
 return {bar,home,select,search,merge,thumb,whisper,detail}
})()
