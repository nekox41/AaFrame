const names=['总览','库存管理','铸造厂','精通进度','资源规划','遗物规划','截图识别','市场交易','紫卡管理','配装与 MOD','设置','仲裁']
const paths=['M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z','M3 7l9-5 9 5v10l-9 5-9-5zM3 7l9 5 9-5M12 12v10','M4 20L16 8M10 5l4-3 8 8-3 4zM3 21l3-1-2-2z','M12 2l3 6 7 1-5 5 1 7-6-3-6 3 1-7-5-5 7-1z','M2 7l10-5 10 5-10 5zM2 12l10 5 10-5M2 17l10 5 10-5','M12 2l9 10-9 10-9-10zM12 2l4 10-4 10-4-10z','M3 9V3h6M15 3h6v6M3 15v6h6M15 21h6v-6M4 12h16','M3 7h17l-4-4M21 17H4l4 4','M6 3h12l3 9-9 10-9-10zM3 12h18M6 3l6 9 6-9','M3 4h18v16H3zM7 8h3v8H7zM14 8h3v8h-3z','M3 6h5m4 0h9M3 18h10m4 0h4M8 4h4v4H8zM13 16h4v4h-4z']
paths.push('M12 2l8 4v6q0 6-8 10-8-4-8-10V6zM8 12l3 3 5-6')
const icon=i=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round" stroke-linecap="round"><path d="${paths[i]}"/></svg>`
const modules={
7:['商品|订单类型|白金单价','Wisp Prime 套装|卖出|72','绝路 Prime 套装|买入|45','充沛赋能|买入|28','狂暴化|卖出|8']}
let current=0,stars=new Set(JSON.parse(localStorage.stars||'[]')),only=false
const navButton=i=>`<button data-go="${i}">${icon(i)}${names[i]}</button>`
$('nav').innerHTML=[0,1,2,3,4,5,6,7,8,9,11].map(i=>({0:'',1:'装备与成长',5:'裂缝与交易',11:'世界轮换'}[i]?`<small>${({1:'装备与成长',5:'裂缝与交易',11:'世界轮换'})[i]}</small>`:'')+navButton(i)).join('')
$('foot').innerHTML=navButton(10)
$('prefs').innerHTML=icon(10)
$('prefs').onclick=()=>go(10)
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
 if(locked(i))return openStock()
 current=i;only=false
 $('results').hidden=true;$('search').value=''
 $('title').textContent=names[i]
 document.querySelectorAll('aside button').forEach(b=>b.classList.toggle('active',+b.dataset.go===i))
 $('ocr').hidden=i!==6
 $('page').innerHTML=''
 window.scrollTo(0,0)
 if(inventoryTabs.has(i))return renderInventory(i)
 if(!i)return dashboard()
 if(i===11)return showArbitration()
 if(i===6)return
 if(i===10){
 $('page').innerHTML='<article><h2>外观主题</h2><div class="row"><button data-palette="dark">深色</button><button data-palette="light">浅色</button></div><h2>本地偏好</h2><p>设置保存在这台设备上。库存同步请使用侧栏状态按钮。</p><label><input id="remember" type="checkbox"> 自动识别前台游戏中的遗物奖励</label><label><input id="compact" type="checkbox"> 紧凑列表</label><button data-go="6">打开截图识别</button></article>'
 applyTheme(document.documentElement.dataset.theme)
 $('remember').checked=$('auto').checked
 $('remember').onchange=()=>{$('auto').checked=$('remember').checked;$('auto').onchange()}
 $('compact').checked=document.body.classList.contains('compact')
 $('compact').onchange=()=>{localStorage.compact=$('compact').checked;document.body.classList.toggle('compact',$('compact').checked)}
 return
 }
 $('page').innerHTML=`<article><div class="bar"><h2>${names[i]}</h2>${tag}</div><div class="row"><input type="search" id="query" placeholder="筛选当前列表"><button id="fav">☆ 仅收藏</button>${[5,8].includes(i)?'<button class="pink" id="recognize">截图识别</button>':''}</div>${table(i)}<p id="empty" hidden>没有符合条件的记录</p><p>此页用于预览，未连接游戏账户或实时服务。</p></article>`
 $('query').oninput=filter
 $('fav').onclick=()=>{only=!only;$('fav').classList.toggle('pink',only);filter()}
 if($('recognize'))$('recognize').onclick=()=>{$('mode').value=i===8?'riven':'reward';go(6)}
}
$('auto').checked=localStorage.auto==='true'
$('auto').onchange=()=>localStorage.auto=$('auto').checked
document.body.classList.toggle('compact',localStorage.compact==='true')
function show(key){
 const [i,j]=key.split('-').map(Number)
 if(locked(i))return openStock()
 if(!modules[i])return
 const row=modules[i][j+1].split('|')
 $('detail').innerHTML=`<div class="bar"><h2>${row[0]}</h2>${tag}</div>${modules[i][0].split('|').map((t,k)=>'<p>'+t+'　'+row[k]+'</p>').join('')}<div class="bar"><button data-star="${key}">${stars.has(key)?'取消收藏':'加入收藏'}</button><button class="pink" onclick="this.closest('dialog').close()">关闭</button></div>`
 $('detail').showModal()
}
$('search').oninput=()=>{
 const q=$('search').value.trim().toLowerCase()
 $('results').hidden=!q
 if(!q)return
 let html=names.map((n,i)=>n.includes(q)?navButton(i):'').join('')
 for(const [i,rows] of Object.entries(modules))rows.slice(1).forEach((r,j)=>{
 if(r.toLowerCase().includes(q))html+=`<button data-item="${i}-${j}">${names[i]} · ${r.split('|')[0]}</button>`
 })
 if(stock.snapshot)for(const item of stock.snapshot.items.filter(x=>x.name.toLowerCase().includes(q)).slice(0,15)){
  html+='<button data-stock-result>'+safe(item.name)+'</button>'
 }
 $('results').innerHTML=html||'<p>没有匹配结果</p>'
}
document.addEventListener('click',e=>{
 const b=e.target.closest('[data-go],[data-star],[data-item]')
 if(!e.target.closest('#results,#search'))$('results').hidden=true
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
 if(e.ctrlKey&&e.key.toLowerCase()==='k'){e.preventDefault();$('search').focus()}
 if(e.key==='Escape')$('results').hidden=true
 if(e.key==='Enter'&&e.target===$('search')&&!$('results').hidden)$('results').querySelector('button')?.click()
})
go(0)
startStock()
