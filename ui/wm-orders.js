const wmOrders=(()=>{
 const auto=new Map(),checked=new Set(),ranks=new Map()
 let category='',sub='',side='',q='',page=1,revision=0,working=false,owner='',checking=false
 const api=(action,change,slug)=>window.__TAURI__.core.invoke('wm_account',{action,change,slug})
 const name=o=>wmItems[o.itemId]?.[0]||o.itemId
 function groups(tags){
  const main=tags.includes('mod')?'MOD':tags.includes('arcane_enhancement')?'赋能':tags.includes('weapon')?'武器':tags.includes('warframe')?'战甲':tags.includes('relic')?'遗物':'其他'
  const type=Object.entries({melee:'近战',rifle:'步枪',shotgun:'霰弹枪',pistol:'手枪',primary:'主要武器',secondary:'次要武器',warframe:'战甲',archwing:'Archwing'}).find(([k])=>tags.includes(k))
  return [main,type?.[1]||'其他']
 }

 const events=[]
 let poll=null
 function showEvents(){
  const box=$('wmEvents')
  if(box)box.innerHTML=events.map(([time,msg])=>'<div><time>'+safe(time)+'</time>'+safe(msg)+'</div>').join('')||'<small>暂无事件</small>'
 }
 function record(msg){
  events.unshift([new Date().toLocaleTimeString('zh-CN',{hour12:false}),msg])
  events.length=Math.min(100,events.length)
  showEvents()
 }
 function quotes(rows,side){
  const all=rows.filter(x=>x.visible!==false&&x.type===side).sort(compare)
  const playing=all.filter(x=>x.user?.status==='ingame')
  return playing.length?playing:all
 }
 const online=x=>['online','ingame'].includes(x.user?.status)
 const priority=x=>x.user?.status==='ingame'?0:x.user?.status==='online'?1:2
 function compare(a,b){
  const dir=a.type==='sell'?1:-1
  return priority(a)-priority(b)||
   dir*(a.platinum/(a.perTrade||1)-b.platinum/(b.perTrade||1))
 }
 const same=(x,o)=>x.visible!==false&&x.itemId===o.itemId&&(x.rank??null)===(o.rank??null)&&(x.subtype||'')===(o.subtype||'')&&(x.perTrade||1)===(o.perTrade||1)
 function position(o,rows){
  const ranked=rows.filter(x=>same(x,o)&&x.type===o.type).sort(compare)
  const peers=ranked.filter(online)
  const pool=quotes(ranked,o.type)
  const displayRank=pool.findIndex(x=>x.id===o.id)+1
  const index=peers.findIndex(x=>x.id===o.id)
  const best=peers.find(x=>x.user?.status==='ingame'&&x.id!==o.id&&(!peers[index]?.user?.id||x.user?.id!==peers[index].user.id))
  return {displayRank,total:pool.length,rows:rows.filter(x=>same(x,o)&&x.id!==o.id).sort((a,b)=>a.type===b.type?compare(a,b):a.type.localeCompare(b.type)),rank:index+1,blocked:!!best&&!!peers[index]&&priority(best)<priority(peers[index]),best:best?.platinum,own:peers[index],count:peers.length}
 }
 function price(o,pos,bound){
  if(pos.own?.user?.status!=='ingame'||pos.blocked||pos.own?.endo||!pos.rank||pos.rank===1||!pos.best||!o.visible||pos.own.platinum!==o.platinum)return null
  const sell=o.type==='sell',next=pos.best+(sell?-1:1)
  return next>0&&next<=900000&&(sell?next>=bound&&next<o.platinum:next<=bound&&next>o.platinum)?next:null
 }
 function reset(){
  events.length=0;poll=null;cache.clear();owner='';auto.clear();checked.clear();ranks.clear();category=sub=side=q='';page=1;revision++
  $('wmDialog')?.remove()
 }
 const cache=new Map()
 async function inspect(o,fresh=false){
  const slug=wmItems[o.itemId]?.[2]
  if(!slug)throw Error('目录暂无此物品')
  const user=owner
  let entry=cache.get(slug)
  if(fresh||!entry||entry.until<Date.now()){
   entry={until:Date.now()+30000,request:api('book',null,slug)}
   cache.set(slug,entry)
  }
  const data=await entry.request
  if(!data.rows)throw Error(data.error||'查询失败')
  const pos=position(o,data.rows)
  if(o.visible&&owner===user&&cache.get(slug)===entry){
   const label=pos.displayRank?'第 '+pos.displayRank+' 位':'未入榜'
   ranks.set(o.id,label)
   if(!entry.logged)entry.logged=new Set()
   if(!entry.logged.has(o.id)){
    entry.logged.add(o.id)
    record(name(o)+' · '+label+(auto.has(o.id)?(ingame?'':' · 置顶暂停'):' · 仅查排名'))
   }
   document.querySelectorAll('.wmCard').forEach(card=>{
    if(card.dataset.id===o.id)card.querySelector('.wmRankText').textContent=label
   })
  }
  return pos
 }
 let ingame=false
 function presence(status){
  if(auto.size&&ingame!==(status==='ingame'))record(status==='ingame'?'恢复置顶轮询':'暂停置顶轮询')
  ingame=status==='ingame'
  document.querySelectorAll('.wmMark:not(:empty)').forEach(el=>el.textContent=ingame?'置顶':'置顶暂停')
 }
 async function cycle(){
  if(!ingame||!auto.size||working||checking)return
  checking=true
  const user=owner
  try{
   record('开始置顶轮询 · '+auto.size+' 单')
   const mine=await api('orders')
   if(mine.status!=='ingame'||!mine.connected||mine.user!==user||!mine.orders){if(owner===user)record('账号状态不可用 · 未调价');return}
   for(const [id,limit] of [...auto]){
    if(owner!==user||working)break
    const o=mine.orders.find(x=>x.id===id)
    if(!o){auto.delete(id);continue}
    if(!o.visible){auto.delete(id);continue}
    if(!ingame)break
    const pos=await inspect(o,true)
    if(owner!==user)break
    const next=price(o,pos,limit)
    if(next==null)record(name(o)+' · 未调价 · '+(!pos.best?'无游戏中对手':pos.rank===1?'已在首位':'限价或状态限制'))
    if(!ingame||next==null||auto.get(id)!==limit||owner!==user||working)continue
    const result=await api('pin',{id,platinum:next})
    if(owner!==user)break
    if(result.paused){record(name(o)+' · 置顶暂停，未调价');break}
    if(!result.ok){auto.delete(id);record(name(o)+' · 调价失败，已停止');break}
    record(name(o)+' · '+o.platinum+' → '+next+' 白金')
    cache.delete(wmItems[o.itemId][2]);ranks.delete(id)
    if($('wmRows')&&!$('wmDialog'))$('wmReload').click()
   }
  }catch{if(owner===user)record('置顶轮询失败')}finally{checking=false}
 }
 if(typeof window!=='undefined')setInterval(async()=>{await cycle();if(!working&&$('wmRows'))poll?.()},90000)
 function render(orders,account,stamp,error,reload){
  if(owner!==account.user)reset()
  if(!orders.some(o=>groups(wmTags[o.itemId]||[])[0]===category))category=sub=''
  owner=account.user
  for(const o of orders)if(!o.visible)auto.delete(o.id)
  const version=++revision
  const root=$('wmContent')
  const kind=o=>groups(wmTags[o.itemId]||[])
  for(const id of checked)if(!orders.some(x=>x.id===id))checked.delete(id)
  const count=(list,key)=>list.reduce((a,o)=>{const k=kind(o)[key];a.set(k,(a.get(k)||0)+1);return a},new Map())
  const tabs=(map,selected)=>[['',Array.from(map.values()).reduce((a,b)=>a+b,0)],...map].map(([k,n])=>`<button data-cat="${k}" aria-pressed="${selected===k}">${k||'全部'} <small>${n}</small></button>`).join('')
  root.innerHTML=`<div class="wmMineBoard"><div class="bar"><h2>我的订单</h2><small>${stamp}</small><button id="wmReload">刷新订单</button></div>
   <div id="wmCats">${tabs(count(orders,0),category)}</div><div id="wmSub"></div>
   <div class="stockTools"><input type="search" id="wmSearch" placeholder="搜索中英文物品"><select id="wmSide"><option value="">全部方向</option><option value="sell">出售</option><option value="buy">收购</option></select>
   <div class="planPager"><button id="wmBack">上一页</button><span id="wmPage"></span><button id="wmNext">下一页</button></div></div>
   <div id="wmBatch"><label><input type="checkbox" id="wmAll"> 全选筛选结果</label><span id="wmCount"></span>
    ${['取消隐藏','隐藏','开启置顶','关闭置顶','删除'].map(x=>'<button>'+x+'</button>').join('')}</div>
   <p id="wmMessage" role="status">${safe(error)}</p><div class="wmLayout"><div id="wmRows"></div><section class="wmLog"><h3>订单事件</h3><div id="wmEvents"></div></section></div></div>`
  showEvents()
  $('wmReload').onclick=reload
  $('wmSearch').value=q;$('wmSide').value=side
  let list=[],paintId=0
  function draw(){
   if(version!==revision||!$('wmRows'))return
   const base=orders.filter(o=>!category||kind(o)[0]===category)
   $('wmSub').innerHTML=['武器','MOD'].includes(category)?tabs(count(base,1),sub):''
   list=base.filter(o=>(!sub||kind(o)[1]===sub)&&(!side||side===o.type)&&
    (wmItems[o.itemId]||[o.itemId]).slice(0,2).join(' ').toLowerCase().includes(q.toLowerCase().trim()))
   const grid=$('wmRows'),size=stockGrid.capacity(grid.clientWidth,innerHeight-grid.getBoundingClientRect().top-scrollY-35).size
   const pages=Math.max(1,Math.ceil(list.length/size))
   page=Math.max(1,Math.min(page,pages))
   $('wmPage').textContent=page+' / '+pages
   $('wmBack').disabled=page===1;$('wmNext').disabled=page===pages
   $('wmCount').textContent='已选 '+checked.size
   $('wmAll').checked=list.length>0&&list.every(o=>checked.has(o.id))
   $('wmBatch').querySelectorAll('button').forEach(b=>b.disabled=!checked.size||working)
   const current=list.slice((page-1)*size,page*size),paint=++paintId
   grid.innerHTML=current.map(o=>`<div class="wmCard ${o.visible?'listed':'unlisted'}" data-id="${safe(o.id)}">
    <input type="checkbox" aria-label="选择 ${safe(name(o))}" ${checked.has(o.id)?'checked':''}>
    <button title="${o.type==='sell'?'出售':'收购'} · ${o.visible?'公开':'隐藏'}"><span class="wmMark">${auto.has(o.id)?(ingame?'置顶':'置顶暂停'):''}</span>
    ${wmHome.thumb(o.itemId)}<b>${safe(name(o))} ${o.rank!=null?'R'+safe(o.rank):''}</b>
    <strong>${safe(o.platinum)} 白金　× ${safe(o.quantity)}</strong><small class="wmRankText">${o.visible?safe(ranks.get(o.id)||'查询排名…'):''}</small></button></div>`).join('')||'<p>暂无匹配订单</p>'
   async function updateRanks(){
    for(const [i,o] of current.entries()){
     if(!o.visible)continue
     if(version!==revision||paint!==paintId||!grid.isConnected)return
     const badge=grid.children[i].querySelector('.wmRankText')
     try{await inspect(o);badge.textContent=ranks.get(o.id)}
     catch{badge.textContent='查询失败';if(version===revision&&grid.isConnected)record(name(o)+' · 排名查询失败')}
    }
   }
   poll=updateRanks
   if(current.some(o=>o.visible)&&!events.length)record('开始排名轮询 · 每 90 秒')
   updateRanks()
  }
  function filter(){page=1;checked.clear();draw()}
  $('wmCats').onclick=e=>{const b=e.target.closest('button');if(b){category=b.dataset.cat;sub='';checked.clear();page=1;render(orders,account,stamp,error,reload)}}
  $('wmSub').onclick=e=>{const b=e.target.closest('button');if(b){sub=b.dataset.cat;filter()}}
  $('wmSearch').oninput=e=>{q=e.target.value;filter()}
  $('wmSide').onchange=e=>{side=e.target.value;filter()}
  $('wmBack').onclick=()=>{page--;draw()};$('wmNext').onclick=()=>{page++;draw()}
  $('wmAll').onchange=e=>{for(const o of list)e.target.checked?checked.add(o.id):checked.delete(o.id);draw()}
  $('wmRows').onclick=e=>{
   const id=e.target.closest('[data-id]')?.dataset.id
   if(!id||working)return
   if(e.target.type==='checkbox'){e.target.checked?checked.add(id):checked.delete(id);draw()}
   else dialog('编辑订单',orders.filter(o=>o.id===id))
  }
  $('wmBatch').onclick=e=>{if(e.target.tagName==='BUTTON')dialog(e.target.textContent,orders.filter(o=>checked.has(o.id)))}
  function dialog(action,items){
   if(!items.length||working)return
   const o=items[0],edit=action==='编辑订单',enable=action==='开启置顶',disable=action==='关闭置顶'
   if(enable)items=items.filter(x=>x.visible)
   if(!items.length){$('wmMessage').textContent='请先取消隐藏再置顶';return}
   const d=document.createElement('dialog')
   d.id='wmDialog';d.classList.toggle('wmEditor',edit)
   const bound=x=>`<label>${x.type==='sell'?'卖价下限':'买价上限'}<input type="number" min="1" max="900000" required data-limit value="${auto.get(x.id)??x.platinum}"></label>`
   d.innerHTML=`<form><div class="wmLeft"><div class="bar"><h2>${action}</h2><button type="button" id="wmCancel">关闭</button></div>
    ${items.map(x=>`<div class="wmReview">${wmHome.thumb(x.itemId)}<div><b>${safe(name(x))}</b><small>${x.type==='sell'?'出售':'收购'} · ${x.platinum} 白金 × ${x.quantity} · ${x.visible?'公开':'隐藏'} ${x.rank!=null?'R'+x.rank:''} ${safe(x.subtype)}</small></div>${edit?'<span id="wmPosition"></span>':''}${enable?bound(x):''}</div>`).join('')}
    ${edit?`
    <div class="wmReview"><label>单价<input name="price" type="number" required min="1" max="900000" value="${o.platinum}"></label><label>数量<input name="qty" type="number" required min="${o.perTrade||1}" step="${o.perTrade||1}" max="9999" value="${o.quantity}"></label></div>
    <button type="button" id="wmVisibility">${o.visible?'隐藏':'取消隐藏'}</button>`:''}
    ${enable?'<p>本次运行仅双方游戏中时每 90 秒竞价。同规格卖单减 1 白金、买单加 1 白金，超过限价则不调整。隐藏订单跳过。</p>':''}
    <p id="wmResult">${action==='删除'?'删除后无法恢复。':''}</p>
    <button class="pink" type="submit">${edit?'保存修改':'确认'+action+' · '+items.length+' 单'}</button></div>${edit?`<div class="wmRight"><h2>同规格市场报价</h2><div id="wmPeers">正在查询…</div><div class="wmPin" ${o.visible?'':'hidden'}>${bound(o)}<button type="button" id="wmAuto" aria-pressed="${auto.has(o.id)}">${auto.has(o.id)?'取消置顶':'置顶'}</button></div></div>`:''}</form>`
   document.body.append(d);d.showModal()
   d.onclose=()=>d.remove()
   d.querySelector('#wmCancel').onclick=()=>d.close()
   if(enable){
    const inputs=d.querySelectorAll('[data-limit]')
    items.forEach((x,i)=>{
     const input=inputs[i]
     input.oninput=()=>input.dataset.touched='yes'
     if(!auto.has(x.id))inspect(x).then(pos=>{
      if(pos.best&&!input.dataset.touched)input.value=pos.best
     }).catch(()=>{})
    })
   }
   if(edit){
    const line=d.querySelector('#wmPosition')
    const limit=d.querySelector('[data-limit]'),pin=d.querySelector('#wmAuto')
    let touched=false
    limit.oninput=()=>touched=true
    inspect(o).then(pos=>{
     if(o.visible)line.textContent=ranks.get(o.id)||'未入榜'
     if(!touched&&!auto.has(o.id))limit.value=pos.best??o.platinum
     d.querySelector('#wmPeers').innerHTML=['sell','buy'].map(side=>{
      const rows=quotes(pos.rows,side).slice(0,10)
      return `<section><b>${side==='sell'?'出售':'收购'} · ${rows.length}</b><div>${rows.map(x=>`<div class="peer ${online(x)?'':'wmOffline'}"><span>${safe(x.user?.ingameName)}<small>${x.user?.status==='ingame'?'游戏中':online(x)?'在线':'离线'} · × ${safe(x.quantity)}</small></span><strong>${safe(x.platinum)}<img src="Platinum.png" alt="白金"></strong></div>`).join('')||'<p>暂无订单</p>'}</div></section>`
     }).join('')
    }).catch(()=>d.querySelector('#wmPeers').textContent='报价暂不可用')
    pin.onclick=()=>{
     if(!o.visible||working)return
     if(auto.has(o.id))auto.delete(o.id)
     else if(limit.reportValidity())auto.set(o.id,+limit.value)
     else return
     record(name(o)+(auto.has(o.id)?(ingame?' · 开启置顶轮询':' · 置顶等待游戏中'):' · 关闭置顶'))
     pin.textContent=auto.has(o.id)?'取消置顶':'置顶'
     pin.setAttribute('aria-pressed',auto.has(o.id))
     draw()
    }
    limit.onchange=()=>{if(auto.has(o.id)&&limit.checkValidity())auto.set(o.id,+limit.value)}
    d.querySelector('#wmVisibility').onclick=async e=>{
     if(working||version!==revision)return
     working=true;e.target.disabled=true
     try{
      const result=await api('edit',{id:o.id,visible:!o.visible})
      if(!result.ok)throw Error(result.error)
      record(name(o)+(o.visible?' · 已隐藏，停止轮询':' · 取消隐藏，开始排名轮询'))
      auto.delete(o.id);ranks.delete(o.id);cache.clear();d.close();reload()
     }catch{e.target.disabled=false;d.querySelector('#wmResult').textContent='可见性修改失败，请刷新重试'}
     finally{working=false}
    }
   }
   d.querySelector('form').onsubmit=async e=>{
    e.preventDefault()
    if(working||version!==revision)return
    if(enable||disable){
     const limits=d.querySelectorAll('[data-limit]')
     items.forEach((x,i)=>enable?auto.set(x.id,+limits[i].value):auto.delete(x.id))
     items.forEach(x=>record(name(x)+' · '+action+(enable&&!ingame?'，等待游戏中':'')))
     d.close();draw();return
    }
    const fields=e.target.elements
    const patch=edit?{platinum:+fields.price.value,quantity:+fields.qty.value}:{visible:action==='取消隐藏'}
    working=true
    d.querySelector('[type=submit]').disabled=true
    if(edit){d.querySelector('#wmAuto').disabled=true;d.querySelector('#wmVisibility').disabled=true}
    let done=0,reason=''
    for(const x of items){
     if(!d.open||version!==revision)break

     try{
      const result=await api(action==='删除'?'delete':'edit',action==='删除'?{id:x.id}:{id:x.id,...patch})
      if(!result.ok){reason=result.error||'请求失败';break}
      if(!edit)auto.delete(x.id)
      record(name(x)+' · '+(edit?'已保存 '+patch.platinum+' 白金 × '+patch.quantity:action==='取消隐藏'?'取消隐藏，开始排名轮询':action))
      cache.clear();ranks.delete(x.id);checked.delete(x.id);done++
      d.querySelector('#wmResult').textContent='已完成 '+done+' / '+items.length
     }catch{reason='请求失败';break}
    }
    working=false
    if(reason)d.querySelector('#wmResult').textContent='已完成 '+done+' / '+items.length+' · '+reason
    else d.close()
    if($('wmRows'))reload()
   }
  }
  draw()
 }
 return {render,reset,presence,position,price,groups,compare,online,quotes}
})()
if(typeof module!=='undefined')module.exports=wmOrders
