const regions=['夜灵平野','奥布山谷','魔胎之境','双衍王境']
const factions=['CetusSyndicate','SolarisSyndicate','EntratiSyndicate','HexSyndicate','ZarimanSyndicate','TauFornaxSyndicate','EntratiLabSyndicate']
const planets=['地球','金星','火卫二','情绪螺旋']
const moods=['悲伤','恐惧','喜悦','愤怒','嫉妒']
const stamp=x=>Number(x?.$date?.$numberLong)
const active=(x,t)=>stamp(x.Activation)<=t&&t<stamp(x.Expiry)
const mod=(x,n)=>(x%n+n)%n
const safe=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const duration=ms=>{
 const s=Math.max(0,Math.ceil(ms/1000)),days=Math.floor(s/86400)
 return (days?days+' 天 ':'')+[Math.floor(s/3600)%24,Math.floor(s/60)%60,s%60].map(n=>String(n).padStart(2,'0')).join(':')
}
// WFCD worldstate-parser 5.5.18 cycle anchors. Cetus and Cambion follow the active bounty.
function phases(now,cetus){
 const left=stamp(cetus?.Expiry)-now
 const day=left>3000000
 const venus=mod(now-Date.parse('2026-02-04T19:46:48Z'),1600000)
 const warm=venus<400000
 const spiral=mod(now-52000,36000000),index=Math.floor(spiral/7200000)
 const shared=(a,b)=>cetus?[day?a:b,day?b:a,day?left-3000000:left,day?6000000:3000000]:null
 return [shared('白昼','夜晚'),[warm?'温暖':'寒冷',warm?'寒冷':'温暖',(warm?400000:1600000)-venus,warm?400000:1200000],
 shared('Fass','Vome'),[moods[index],moods[(index+1)%5],7200000-spiral%7200000,7200000]]
}
function jobName(j){
 if(j.isVault)return '隔离库 · '+({A:'Ⅰ',B:'Ⅱ',C:'Ⅲ'}[j.rewards?.match(/VaultBountyTier([ABC])/)?.[1]]||'赏金')
 const key=(j.jobType||'').toLowerCase().split('/jobs/').pop()
 return jobTitles[key]||jobTitles[key.split('/').pop()]||j.jobType?.split('/').pop()||'未知赏金'
}
function snapshot(w,t){
 const groups=factions.map(tag=>w?.SyndicateMissions?.find(m=>m.Tag===tag&&active(m,t)))
 return {groups,cycles:phases(t,groups[0]),week:w?.EndlessXpSchedule?.find(x=>active(x,t))}
}
const world={section:0,study:0,tab:0,busy:false,last:0,error:'',key:''}
try{world.data=JSON.parse(localStorage.getItem('aa.world'))}catch{}
async function refreshWorld(){
 if(world.busy)return
 world.busy=true
 renderWorld()
 try{
  if(!window.__TAURI__)throw Error('请在桌面客户端中刷新')
  const w=await window.__TAURI__.core.invoke('world_state')
  if(!Number.isFinite(w.Time)||!Array.isArray(w.SyndicateMissions))throw Error('世界状态格式异常')
  world.data=w;world.error='';world.key=''
  try{localStorage.setItem('aa.world',JSON.stringify(w))}catch{}
 }catch(e){world.error=String(e.message||e)}
 finally{world.busy=false;world.last=Date.now();renderWorld()}
}
function dashboard(){
 world.detail=null
 $('page').innerHTML=`<div class="bar worldHead"><h2>开放世界</h2><span id="feed"></span><button id="sync">↻ 刷新</button></div>
 <div class="cycles">${regions.map((name,i)=>`<button class="cycle" data-region="${i}"><span>${planets[i]} · ${name}</span><b></b><time></time><i></i><small></small></button>`).join('')}</div>
 <div class="worldGrid"><article id="bounties"><div id="sections"></div><div id="subtabs"></div><div id="jobs"></div><div id="fissures" hidden><div class="riftList"></div></div></article>
 <div><article id="circuit"><div class="bar"><h2>本周回廊</h2><em id="weekly"></em></div><div id="choices"></div></article>
 <article class="todo" id="todo"></article></div></div>
 `
 fissures.mount()
 mountTasks()
 $('sync').onclick=refreshWorld
 document.querySelectorAll('.cycle').forEach(b=>b.onclick=()=>{
  const i=Number(b.dataset.region)
  if(i===3){$('circuit').scrollIntoView({block:'center',behavior:'smooth'});return}
  world.detail=null;world.section=0;world.tab=i;renderWorld()
 })
 world.key=''
 renderWorld()
 if(Date.now()-world.last>60000)refreshWorld()
}
function renderWorld(){
 if(!$('feed'))return
 const now=Date.now(),w=world.data,{groups,cycles,week}=snapshot(w,now)
 const src=w?new Date(w.Time*1000).toLocaleString('zh-CN',{hour12:false}):''
 const stale=w&&Math.abs(now-w.Time*1000)>300000
 $('feed').textContent=[world.busy?'同步中…':world.error,src?(stale||world.error?'缓存 · ':'更新于 ')+src:''].filter(Boolean).join('　')
 $('sync').disabled=world.busy
 document.querySelectorAll('.cycle').forEach((el,i)=>{
  const phase=cycles[i]
  el.querySelector('b').textContent=phase?.[0]||'暂无数据'
  el.querySelector('time').textContent=phase?duration(phase[2]):'--:--:--'
  el.querySelector('small').textContent=phase?'下一阶段 · '+phase[1]:'等待有效赏金'
  el.style.setProperty('--remaining',phase?Math.min(100,phase[2]/phase[3]*100)+'%':'0%')
  el.setAttribute('aria-pressed',world.section===0&&i<3&&i===world.tab)
 })
 fissures.render(now)
 updateTasks(now)
 renderActivities(groups,cycles,now)
 $('weekly').textContent=week?duration(stamp(week.Expiry)-now)+' 后重置':''
 const key=[stamp(week?.Expiry),world.busy].join('/')
 if(world.key===key)return
 world.key=key
 const empty=world.busy?'正在获取世界状态…':'暂无有效数据，请稍后刷新'
 $('choices').innerHTML=week?['EXC_NORMAL','EXC_HARD'].map((category,i)=>{
 const list=week.CategoryChoices?.find(c=>c.Category===category)?.Choices||[]
 return `<p>${i?'钢铁之路 · 灵化之源':'普通 · 战甲'}</p><div class="choices">${list.map(n=>`<span class="tag" title="${safe(n)}">${safe(weaponLabels[n]||n)}</span>`).join('')||'暂无数据'}</div>`
 }).join(''):`<p>${empty}</p>`
}
setInterval(()=>{
 if(document.getElementById('feed'))renderWorld()
 if(Date.now()-world.last>=60000)refreshWorld()
},1000)

