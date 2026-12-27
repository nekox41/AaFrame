// Numeric route IDs are stable; keep retired slots 5 and 9 empty.
const names=['总览','库存管理','铸造厂','精通进度','资源规划',,'开核桃','市场交易','我的紫卡',,'个人资料','仲裁','铸造规划','紫卡交易','紫卡监听','设置']
const paths=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10','M4 20L16 8M10 5l4-3 8 8-3 4zM3 21l3-1-2-2z','M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z','M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5','M12 2l9 10-9 10-9-10zM12 2l4 10-4 10-4-10z','M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8Q3 8 6 4T12 8Q21 8 18 4T12 8','M3 7h17l-4-4M21 17H4l4 4','M6 3h12l3 9-9 10-9-10zM3 12h18M6 3l6 9 6-9','M3 4h18v16H3zM7 8h3v8H7zM14 8h3v8h-3z','M3 6h5m4 0h9M3 18h10m4 0h4M8 4h4v4H8zM13 16h4v4h-4z']
paths.push('M12 2l8 4v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6')
paths.push(paths[2],'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 8 0 0 1 16 0')
paths[10]=paths.pop()
paths[13]='M12 2 3 8l9 14 9-14zM3 8h18M8 8l4 14 4-14-4-6z'
paths[14]='M5 10a7 7 0 0 1 14 0v4l2 3H3l2-3zm4 10q3 3 6 0'
paths[15]='M3 6h18M3 12h18M3 18h18M8 3v6M16 9v6M9 15v6'
const icon=i=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[i]}"/></svg>`
const modules={}
let current=0,stars=new Set(JSON.parse(localStorage.stars||'[]')),only=false
const navButton=i=>`<button data-go="${i}">${icon(i)}${names[i]}</button>`
$('nav').innerHTML=[0,1,2,3,4,7,6,8,11,15].flatMap(i=>i===7?[7,13]:[i]).map(i=>({0:'',1:'装备与成长',7:'裂缝与交易',11:'世界轮换',15:'应用'}[i]?`<small data-nav-group>${({1:'装备与成长',7:'裂缝与交易',11:'世界轮换',15:'应用'})[i]}</small>`:'')+navButton(i)).join('')
const planParent=document.querySelector('#nav [data-go="4"]')
const planMenu=document.createElement('div')
planMenu.id='planMenu'
planMenu.hidden=true
planMenu.innerHTML=navButton(12)
document.body.append(planMenu)
let planTimer
function openPlanMenu(){
 if(locked(12)){planMenu.hidden=true;return}
 clearTimeout(planTimer)
 const rect=planParent.getBoundingClientRect()
 planMenu.style.left=(rect.right-2)+'px'
 planMenu.style.top=rect.top+'px'
 planMenu.hidden=false
}
for(const el of [planParent,planMenu]){
 el.onmouseenter=el.onfocusin=openPlanMenu
 el.onmouseleave=el.onfocusout=()=>{planTimer=setTimeout(()=>planMenu.hidden=true,180)}
}
planParent.onkeydown=e=>{if(e.key==='ArrowRight'&&!locked(12)){openPlanMenu();planMenu.firstElementChild.focus()}}
planMenu.onclick=()=>planMenu.hidden=true
document.addEventListener('keydown',e=>{if(e.key==='Escape')planMenu.hidden=true})
function watchMenu(parent){
 if(!parent||parent===planParent)return
 const menu=document.createElement('div')
 menu.id='rvMenu';menu.innerHTML=navButton(14);menu.hidden=true
 document.body.append(menu)
 let timer
 function open(){
  clearTimeout(timer)
  const rect=parent.getBoundingClientRect()
  menu.style.left=rect.right-2+'px';menu.style.top=rect.top+'px';menu.hidden=false
 }
 for(const el of [parent,menu]){
  el.onmouseenter=el.onfocusin=open
  el.onmouseleave=el.onfocusout=()=>{timer=setTimeout(()=>menu.hidden=true,180)}
 }
 parent.onkeydown=e=>{if(e.key==='ArrowRight'){open();menu.firstElementChild.focus()}}
 menu.onclick=()=>menu.hidden=true
 document.addEventListener('keydown',e=>{if(e.key==='Escape')menu.hidden=true})
}
watchMenu(document.querySelector('#nav [data-go="13"]'))
function tick(){$('clock').textContent=new Date().toLocaleTimeString('zh-CN',{hour12:false})}
tick();setInterval(tick,1000)
const tag='<span class="tag">示例数据</span>'
function table(i,limit=99){
 const [head,...rows]=modules[i]
 return '<table><thead><tr>'+head.split('|').map(x=>'<th>'+x+'</th>').join('')+'<th></th></tr></thead><tbody>'+rows.slice(0,limit).map((r,j)=>`<tr data-item="${i}-${j}">${r.split('|').map(x=>'<td>'+x+'</td>').join('')}<td><button class="link" data-star="${i}-${j}" aria-label="收藏">${stars.has(i+'-'+j)?'★':'☆'}</button></td></tr>`).join('')+'</tbody></table>'
}
function filter(){
 let n=0
 document.querySelectorAll('#page tbody tr').forEach(tr=>{
 tr.hidden=(only&&!stars.has(tr.dataset.item))||!tr.textContent.toLowerCase().includes($('query').value.trim().toLowerCase())
 if(!tr.hidden)n++
 })
 $('empty').hidden=!!n
}
function go(i){
 if(!Number.isInteger(i)||!Object.hasOwn(names,i))return
 if(i!==1&&locked(i))return openStock()
 current=i;only=false
 closeSearch();$('search').value=''
 $('title').textContent=names[i]
 document.querySelectorAll('aside button').forEach(b=>b.classList.toggle('active',+b.dataset.go===(i===12?4:i===14?13:i)))
 $('rounds').hidden=i!==6
 $('settings').hidden=i!==15
 $('page').innerHTML=''
 window.scrollTo(0,0)
 if(i===15){window.AaSettings?.paint();return}
 if(inventoryTabs.has(i))return renderInventory(i)
 if(!i)return dashboard()
 if(i===11)return showArbitration()
 if(i===14)return rvWatch.mount()
 if(i===13)return rivenMarket.mount()
 if(i===7)return wmAccount.render()
 if(i===6)return
 $('page').innerHTML=`<article><div class="bar"><h2>${names[i]}</h2>${tag}</div><div class="row"><input type="search" id="query" placeholder="筛选当前列表"><button id="fav">☆ 仅收藏</button></div>${table(i)}<p id="empty" hidden>没有符合条件的记录</p><p>此页用于预览，未连接游戏账户或实时服务。</p></article>`
 $('query').oninput=filter
 $('fav').onclick=()=>{only=!only;$('fav').classList.toggle('pink',only);filter()}
}
$('auto').checked=localStorage.auto!=='false'
$('auto').onchange=()=>{localStorage.auto=$('auto').checked;rewardStatus($('auto').checked?'enabled':'disabled')}
rewardStatus($('auto').checked?'enabled':'disabled')
document.body.classList.toggle('compact',localStorage.compact==='true')
function show(key){
 const [i,j]=key.split('-').map(Number)
 if(locked(i))return openStock()
 if(!modules[i])return
 const row=modules[i][j+1].split('|')
 $('detail').innerHTML=`<div class="bar"><h2>${row[0]}</h2>${tag}</div>${modules[i][0].split('|').map((t,k)=>'<p>'+t+'　'+row[k]+'</p>').join('')}<div class="bar"><button data-star="${key}">${stars.has(key)?'取消收藏':'加入收藏'}</button><button class="pink" onclick="this.closest('dialog').close()">关闭</button></div>`
 $('detail').showModal()
}
const searchBox=$('search'),resultsBox=$('results')
const aliases={1:'内存',8:'紫卡管理',15:'设置 偏好 日志 行情诊断 自动记录 紧凑 主题'}
let options=[],cursor=0,returnFocus
function highlight(index){
 cursor=index
 options.forEach((b,i)=>b.setAttribute('aria-selected',String(i===index)))
 if(options[index]){
  searchBox.setAttribute('aria-activedescendant',options[index].id)
  options[index].scrollIntoView({block:'nearest'})
 }else searchBox.removeAttribute?.('aria-activedescendant')
}
function closeSearch(restore=false){
 resultsBox.hidden=true
 searchBox.setAttribute?.('aria-expanded','false')
 searchBox.removeAttribute?.('aria-activedescendant')
 options=[]
 const previous=returnFocus
 returnFocus=null
 if(restore)(previous?.isConnected?previous:searchBox).focus()
}
searchBox.onfocus=e=>{returnFocus=e.relatedTarget||returnFocus}
resultsBox.onmouseover=e=>{
 const index=options.indexOf(e.target.closest('button'))
 if(index>=0&&index!==cursor)highlight(index)
}
resultsBox.addEventListener('click',e=>{if(e.target.closest('button'))closeSearch(true)},true)
$('search').oninput=()=>{
 const q=$('search').value.trim().toLowerCase()
 $('results').hidden=!q
 if(!q)return closeSearch()
 searchBox.setAttribute?.('aria-expanded','true')
 let html=names.map((n,i)=>(i===1||!locked(i))&&[n,aliases[i]||''].some(label=>label.toLowerCase().includes(q))?navButton(i):'').join('')
 for(const [i,rows] of Object.entries(modules))if(!locked(i))rows.slice(1).forEach((r,j)=>{
 if(r.toLowerCase().includes(q))html+=`<button data-item="${i}-${j}">${names[i]} · ${r.split('|')[0]}</button>`
 })
 if(stock.snapshot)for(const item of stock.snapshot.items.filter(x=>x.name.toLowerCase().includes(q)).slice(0,15)){
  html+='<button data-stock-result>'+safe(item.name)+'</button>'
 }
 $('results').innerHTML=html||'<p role="status">没有匹配结果</p>'
 options=Array.from(resultsBox.querySelectorAll?.('button')||[])
 options.forEach((b,i)=>{
  b.id='search-option-'+i
  b.tabIndex=-1
  b.setAttribute('role','option')
 })
 highlight(0)
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-go],[data-star],[data-item]')
 if(!e.target.closest('#results,#search'))closeSearch()
 if(!b)return
 const {go:id,star,item}=b.dataset
 if(id!==undefined)return go(+id)
 if(item){$('results').hidden=true;return show(item)}
 if(stars.has(star))stars.delete(star);else stars.add(star)
 localStorage.stars=JSON.stringify([...stars])
 document.querySelectorAll('[data-star]').forEach(el=>{
 if(el.dataset.star===star)el.textContent=el.closest('dialog')?(stars.has(star)?'取消收藏':'加入收藏'):(stars.has(star)?'★':'☆')
 })
 if($('query'))filter()
})
document.addEventListener('keydown',e=>{
 if(document.querySelector('dialog[open]'))return
 if(e.isComposing)return
 if(e.ctrlKey&&e.key.toLowerCase()==='k'){
  e.preventDefault()
  searchBox.focus()
  searchBox.select()
  if(searchBox.value)searchBox.oninput()
  return
 }
 if(e.target!==searchBox)return
 if(e.key==='Escape'){e.preventDefault();closeSearch(true);return}
 if(e.key==='Tab')return closeSearch()
 if(resultsBox.hidden||!options.length)return
 if(e.key==='Enter'){e.preventDefault();options[cursor].click();return}
 if(['ArrowDown','ArrowUp'].includes(e.key)){
  e.preventDefault()
  highlight(nextSearchIndex(cursor,e.key,options.length))
 }
})
go(0)
startStock()
