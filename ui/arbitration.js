const HOUR_MS=3600000
const arbIds=Object.keys(arbData.nodes)
const arbHour=t=>Math.floor(t/HOUR_MS)*HOUR_MS
const arbPad=n=>String(n).padStart(2,'0')
function arbDate(t){
 const d=new Date(t)
 return [d.getFullYear(),arbPad(d.getMonth()+1),arbPad(d.getDate())].join('-')
}
function arbClock(t){
 const d=new Date(t)
 return arbPad(d.getHours())+':'+arbPad(d.getMinutes())
}
function parseArbitrations(text){
 const slots=[],ids=[...arbIds],lookup=new Map(ids.map((k,i)=>[k,i]))
 let start
 for(const line of text.trim().split(/\r?\n/)){
  const match=/^(\d{10}),([a-z]+Node\d+)$/i.exec(line.trim())
  if(!match)throw Error('格式错误')
  const time=Number(match[1])*1000,id=match[2]
  start??=time
  if(arbHour(time)!==time||time!==start+slots.length*HOUR_MS)throw Error('排期不连续')
  if(!lookup.has(id)){lookup.set(id,ids.length);ids.push(id)}
  slots.push(lookup.get(id))
 }
 return {start,ids,slots}
}
const arb={page:1,size:10,data:{...arbData,ids:arbIds},busy:false,source:'内置排期',updated:0,attempt:0,failed:false,span:'24',date:'',q:'',type:'',grade:'',faction:''}
function arbEntry(time,data=arb.data){
 const start=arbHour(time),id=data.ids[data.slots[(start-data.start)/HOUR_MS]]
 if(!id)return null
 const [name,planet,type,faction,grade="未评级",perHour]=arbData.nodes[id]||[id,'未知星球','未收录','未收录']
 return {start,id,name,planet,type,faction,grade,perHour}
}
function arbValid(data){
 return Array.isArray(data?.ids)&&Array.isArray(data.slots)&&data.ids.every(id=>/^[a-z]+Node\d+$/i.test(id))&&
  !!arbEntry(Date.now(),data)&&!!arbEntry(Date.now()+168*HOUR_MS,data)
}
try{
 const cache=JSON.parse(localStorage.getItem('aa.arbitration'))
 if(cache&&arbValid(cache.data))Object.assign(arb,{data:cache.data,source:'本地缓存',updated:cache.updated})
}catch{}
const arbGrades=['S','A+','A','A-','B','C','D','F','未评级']
let arbRankSource='内置成绩'
function applyArbRanks(pages){
 const rows=pages.flatMap(p=>p.rows)
 if(!rows.length||pages.some(p=>p.total!==rows.length)||new Set(rows.map(r=>r.nodeId)).size!==rows.length||
    rows.some(r=>!arbGrades.includes(r.grade)||!Number.isFinite(r.perHour)||r.perHour<0))throw Error('榜单不完整')
 const ranks=new Map(rows.map(r=>[r.nodeId,[r.grade,r.perHour]]))
 for(const [id,n] of Object.entries(arbData.nodes))n.splice(4,2,...(ranks.get(id)||[]))
}
async function refreshArbRanks(){
 try{
  const pages=await Promise.all([1,2].map(async page=>JSON.parse(await window.__TAURI__.core.invoke('arbitration_schedule',{page}))))
  applyArbRanks(pages)
  arbRankSource='在线成绩'
  if($('arbBoard'))drawArbitrations()
 }catch{arbRankSource='榜单更新失败，保留已有成绩'}
 updateArbSource()
}
async function refreshArbitrations(){
 if(arb.busy||!window.__TAURI__)return
 arb.busy=true;arb.attempt=Date.now();const ranks=refreshArbRanks();updateArbSource()
 try{
  const data=parseArbitrations(await window.__TAURI__.core.invoke('arbitration_schedule'))
  if(!arbValid(data))throw Error('缺少近期排期')
  arb.data=data;arb.updated=Date.now();arb.source='在线排期';arb.failed=false
  try{localStorage.setItem('aa.arbitration',JSON.stringify({data,updated:arb.updated}))}catch{}
  if($('arbBoard'))drawArbitrations()
 }catch{arb.failed=true}
 finally{await ranks;arb.busy=false;updateArbSource()}
}
function updateArbSource(){
 if(!$('arbBoard'))return
 $('arbRefresh').title=arb.failed?'排期更新失败':arbRankSource
 $('arbRefresh').disabled=arb.busy
 $('arbRefresh').textContent=arb.busy?'更新中…':'↻ 更新数据'
}
function arbRange(now){
 if(arb.span!=='date')return [arbHour(now),arbHour(now)+Number(arb.span)*HOUR_MS]
 const date=new Date(arb.date+'T00:00:00')
 const start=Math.ceil(+date/HOUR_MS)*HOUR_MS
 date.setDate(date.getDate()+1)
 return [start,+date]
}
function arbMatches(r){
 const text=[r.name,r.planet,r.type,r.faction,r.id].join(' ').toLowerCase()
 return (!arb.type||arb.type===r.type)&&(!arb.grade||arb.grade===r.grade)&&(!arb.faction||arb.faction===r.faction)&&arb.q.trim().toLowerCase().split(/\s+/).every(term=>text.includes(term))
}
const arbBadge=grade=>`<span class="arbRank rank${grade[0]}">${grade}</span>`
const arbRate=r=>r.perHour==null?'暂无记录':r.perHour.toFixed(1)
function arbCard(r,next){
 const title=next?'下一场':'当前仲裁'
 if(!r)return '<article><h2>'+title+'</h2><p>暂无排期</p></article>'
 return `<article class="arbCard"><div class="bar"><span>${title}</span><em ${next?'':'id="arbLeft"'}>${next?arbClock(r.start)+' 开始':duration(r.start+HOUR_MS-Date.now())}</em></div>
 <h2>${safe(r.type)} ${arbBadge(r.grade)} <small>最佳生息/h <b>${arbRate(r)}</b></small></h2>
 <div class="bountyTags"><span>${safe(r.planet)} · ${safe(r.name)}</span><span class="bountyTag pay">${safe(r.faction)}</span><span class="source">${arbClock(r.start)} – ${arbClock(r.start+HOUR_MS)}</span></div></article>`
}
function drawArbList(){
 const now=Date.now(),[start,end]=arbRange(now)
 const rows=[]
 let available=0
 for(let t=start;t<end;t+=HOUR_MS){
  const r=arbEntry(t)
  if(!r)continue
  available++
  if(!arbMatches(r))continue
  const active=t===arbHour(now)
  rows.push(`<tr class="${active?'arbActive':''}"><td><strong>${safe(r.type)}</strong></td><td>${arbDate(t).slice(5).replace('-','/')}　${arbClock(t)} ${active?'<em>当前</em>':''}</td><td>${arbBadge(r.grade)}</td><td class="rate">${arbRate(r)}</td><td>${safe(r.faction)}</td><td class="place">${safe(r.planet)} · ${safe(r.name)}</td></tr>`)
 }
 $('arbCount').textContent=rows.length+' 场'
 const pages=Math.max(1,Math.ceil(rows.length/arb.size))
 arb.page=Math.max(1,Math.min(arb.page,pages))
 $('arbPager').hidden=rows.length<=5
 $('arbPrev').disabled=arb.page===1
 $('arbNext').disabled=arb.page===pages
 $('arbPage').textContent=arb.page+' / '+pages
 $('arbRows').innerHTML=rows.slice((arb.page-1)*arb.size,arb.page*arb.size).join('')||'<tr><td colspan="6">'+(available?'没有符合条件的仲裁，请调整筛选。':'此日期暂无排期，请更新或切换日期。')+'</td></tr>'
}
function drawArbitrations(){
 const now=Date.now()
 $('arbCards').innerHTML=arbCard(arbEntry(now),false)+arbCard(arbEntry(now+HOUR_MS),true)
 $('arbBoard').dataset.hour=arbHour(now)
 $('arbDate').min=arbDate(arb.data.start)
 $('arbDate').max=arbDate(arb.data.start+(arb.data.slots.length-1)*HOUR_MS)
 drawArbList()
}
function showArbitration(){
 const options=(label,list)=>'<option value="">全部'+label+'</option>'+[...new Set(list)].map(x=>'<option>'+safe(x)+'</option>').join('')
 const nodes=Object.values(arbData.nodes)
 $('page').innerHTML=`<div id="arbBoard">
 <div class="bar worldHead"><h2>仲裁查询</h2><button id="arbRefresh">更新排期</button></div>
 <div id="arbCards"></div>
 <article><div class="bar"><h2>仲裁排期</h2><span class="tag" id="arbCount"></span></div>
 <div class="row arbRange"><button data-span="24">未来 24 小时</button><button data-span="168">未来 7 天</button><div class="arbPicker"><button id="arbChoose"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 2v6m10-6v6M3 11h18"/></svg><span id="arbDay"></span></button><input aria-label="指定日期" type="date" id="arbDate" tabindex="-1"></div></div>
 <div class="row arbFilters"><input id="arbQuery" type="search" placeholder="搜索任务、星球或节点" aria-label="搜索仲裁">
 <select id="arbType" aria-label="任务类型">${options('任务',nodes.map(n=>n[2]))}</select>
 <select id="arbFaction" aria-label="敌对阵营">${options('阵营',nodes.map(n=>n[3]))}</select>
 <select id="arbGrade" aria-label="评级">${options('评级',arbGrades)}</select><button id="arbReset" class="link">重置</button></div>
 <div class="arbTable"><table><thead><tr><th>任务类型</th><th>开始时间</th><th>评级</th><th>最佳生息/h</th><th>阵营</th><th>星球 · 节点</th></tr></thead><tbody id="arbRows"></tbody></table></div><div id="arbPager"><select id="arbSize" aria-label="每页场次"><option value="5">5 场 / 页</option><option value="10">10 场 / 页</option><option value="20">20 场 / 页</option></select><button id="arbPrev">上一页</button><span id="arbPage"></span><button id="arbNext">下一页</button></div></article></div>`
 $('arbChoose').onclick=()=>$('arbDate').showPicker()
 $('arbSize').value=arb.size
 $('arbSize').onchange=e=>{arb.size=Number(e.target.value);arb.page=1;drawArbList()}
 function turn(delta){
  arb.page+=delta
  drawArbList()
  $('arbCount').closest('article').scrollIntoView({block:'start'})
 }
 $('arbPrev').onclick=()=>turn(-1)
 $('arbNext').onclick=()=>turn(1)
 const range=()=>{
  arb.page=1
  $('arbChoose').setAttribute('aria-pressed',arb.span==='date')
  $('arbDay').textContent=arb.span==='date'?arb.date.replaceAll('-',' / '):'选择日期'
  document.querySelectorAll('#arbBoard [data-span]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.span===arb.span))
  $('arbDate').value=arb.span==='date'?arb.date:''
 }
 document.querySelectorAll('#arbBoard [data-span]').forEach(b=>b.onclick=()=>{arb.span=b.dataset.span;range();drawArbList()})
 $('arbDate').onchange=e=>{arb.date=e.target.value;arb.span=arb.date?'date':'24';range();drawArbList()}
 for(const [id,key] of Object.entries({arbQuery:'q',arbType:'type',arbFaction:'faction',arbGrade:'grade'})){
  $(id).value=arb[key]
  $(id).oninput=e=>{arb[key]=e.target.value;arb.page=1;drawArbList()}
 }
 $('arbReset').onclick=()=>{Object.assign(arb,{span:'24',q:'',type:'',grade:'',faction:''});showArbitration()}
 $('arbRefresh').onclick=refreshArbitrations
 range();drawArbitrations();updateArbSource()
}
setInterval(()=>{
 const board=document.getElementById('arbBoard')
 if(!board)return
 const now=Date.now(),hour=arbHour(now)
 if(+board.dataset.hour!==hour)drawArbitrations()
 if($('arbLeft'))$('arbLeft').textContent=duration(hour+HOUR_MS-now)
 if(now-Math.max(arb.updated,arb.attempt)>HOUR_MS)refreshArbitrations()
},1000)
