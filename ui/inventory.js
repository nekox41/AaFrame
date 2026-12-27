const stockGate=StockConsent.createReadGate({duration:3000})
const CONSENT_KEY='inventoryConsentV1'
const inventoryTabs=new Set([1,2,3,4,8,12,10])
const stock={
 snapshot:null,
 busy:false,
 relaunching:false,
 status:{},
 syncState:'idle',
 lastError:'',
 progress:{visible:false,memory:'idle',fetch:'idle',parse:'idle',message:''},
 last:0,
 message:'请阅读风险说明，满 3 秒后勾选同意再同步。',
}
const categories={allParts:'部件',relics:'遗物',mods:'MOD',arcanes:'赋能',misc:'资源与杂项',recipes:'蓝图',frames:'战甲',weapons:'武器',companions:'同伴',gear:'消耗品',cosmetics:'外观',rivens:'紫卡',crafting:'制作中'}
const inventoryFilters={2:['recipes','crafting','allParts'],3:['frames','weapons','companions'],4:['misc','gear'],8:['rivens']}
const locked=i=>inventoryTabs.has(+i)&&!stock.snapshot
const stateIcons={
 synced:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>',
 error:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 8v5m0 3h.01"/></svg>',
 syncing:'<svg class="spin" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" aria-hidden="true"><path d="M21 12a9 9 0 1 1-3.2-6.9"/></svg>',
 idle:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>',
}
const stateLabels={synced:'已同步',error:'同步失败',syncing:'同步中',idle:'未同步'}
function readConsent(){
 try{
  if(typeof localStorage.getItem==='function')return localStorage.getItem(CONSENT_KEY)==='1'
  return localStorage[CONSENT_KEY]==='1'
 }catch{return false}
}
function persistConsent(){
 try{
  if(typeof localStorage.setItem==='function')localStorage.setItem(CONSENT_KEY,'1')
  else localStorage[CONSENT_KEY]='1'
 }catch{}
}
function stockTimeText(){
 const snap=stock.snapshot
 return snap?new Date(snap.updated).toLocaleString('zh-CN',{hour12:false}):'--'
}
function stockCountText(){
 const snap=stock.snapshot
 return snap?Number(snap.items.length).toLocaleString()+' 项':'0'
}
function stockLabel(){
 const snap=stock.snapshot
 return snap?[snap.source,stockTimeText(),snap.items.length+' 条记录'].join(' · '):'没有可用库存'
}
function consentReady(){
 return readConsent()||(stockGate.isReady()&&$('riskAccepted').checked)
}
function resetConsent(message){
 $('riskAccepted').checked=false
 $('riskAccepted').disabled=true
 stockGate.arm()
 if(message)stock.message=message
}
function resetProgress(){
 stock.progress={visible:false,memory:'idle',fetch:'idle',parse:'idle',message:''}
}
function applySyncStage(payload){
 if(!payload||typeof payload!=='object')return
 const stage=String(payload.stage||'')
 const msg=typeof payload.message==='string'?payload.message:''
 stock.progress.visible=true
 stock.progress.message=msg
 if(stage==='reading_memory'||stage==='retrying_memory'){
  stock.progress.memory='active';stock.progress.fetch='idle';stock.progress.parse='idle'
 }else if(stage==='memory_done'){
  stock.progress.memory='done'
 }else if(stage==='fetching_api'){
  stock.progress.memory='done';stock.progress.fetch='active';stock.progress.parse='idle'
 }else if(stage==='fetch_done'){
  stock.progress.memory='done';stock.progress.fetch='done'
 }else if(stage==='parsing'){
  stock.progress.memory='done';stock.progress.fetch='done';stock.progress.parse='active'
 }else if(stage==='done'){
  stock.progress.memory='done';stock.progress.fetch='done';stock.progress.parse='done'
 }else if(stage==='error'){
  const failed=payload.failedStage
  if(failed==='memory')stock.progress.memory='error'
  else if(failed==='fetch'){stock.progress.memory='done';stock.progress.fetch='error'}
  else if(failed==='parse'){stock.progress.memory='done';stock.progress.fetch='done';stock.progress.parse='error'}
  else if(stock.progress.parse==='active')stock.progress.parse='error'
  else if(stock.progress.fetch==='active')stock.progress.fetch='error'
  else stock.progress.memory='error'
 }
 updateStock()
}
function currentStateKey(){
 if(stock.busy)return 'syncing'
 if(stock.syncState==='error')return 'error'
 if(stock.snapshot)return 'synced'
 return 'idle'
}
let searchSnapshot=null
function updateStock(){
 const ready=!!stock.snapshot
 const nonAdmin=stock.status?.isAdmin===false
 const savedConsent=readConsent()
 $('stockStatus').classList.toggle('synced',ready)
 $('stockStatus').innerHTML='<i></i>库存 <b>'+(ready?'游戏内存':'未同步')+'</b>'
 $('stockStatus').title=stockLabel()
 document.querySelectorAll('#nav [data-go]').forEach(b=>{b.hidden=+b.dataset.go!==1&&locked(b.dataset.go)})
 document.querySelectorAll('#nav [data-nav-group]').forEach(group=>{
  let item=group.nextElementSibling
  while(item?.dataset.go!==undefined&&item.hidden)item=item.nextElementSibling
  group.hidden=item?.dataset.go===undefined
 })
 const menu=$('planMenu')
 if(menu){
  if(!ready)menu.hidden=true
  if(menu.firstElementChild)menu.firstElementChild.hidden=locked(12)
 }
 const profileButton=$('profileBtn')
 if(profileButton){
  profileButton.hidden=!ready
  profileButton.textContent=stock.snapshot?.profile?.displayName||'个人资料'
  profileButton.title=profileButton.textContent
 }
 if(searchSnapshot!==stock.snapshot){
  searchSnapshot=stock.snapshot
  const search=$('search')
  if(search?.value)search.oninput?.()
 }
 const stateKey=currentStateKey()
 const stateText=stateLabels[stateKey]
 const stateBadge=$('stockStateBadge')
 if(stateBadge){
  if(stateBadge.dataset)stateBadge.dataset.state=stateKey
  stateBadge.title=stateKey==='error'&&stock.lastError?stateText+'：'+stock.lastError:stateText
  stateBadge.setAttribute?.('aria-label','同步状态：'+stateBadge.title)
  stateBadge.innerHTML=stateIcons[stateKey]+'<b>'+stateText+'</b>'
 }
 const timeBadge=$('stockTimeBadge')
 if(timeBadge){
  const t=stockTimeText()
  timeBadge.setAttribute?.('aria-label','上次同步时间：'+t)
  timeBadge.title='上次同步时间：'+t
  const span=timeBadge.querySelector?.('span')
  if(span)span.textContent=t
  else timeBadge.textContent=t
 }
 const countBadge=$('stockCountBadge')
 if(countBadge){
  const c=stockCountText()
  countBadge.setAttribute?.('aria-label','记录数量：'+c)
  countBadge.title='记录数量：'+c
  const span=countBadge.querySelector?.('span')
  if(span)span.textContent=c
  else countBadge.textContent=c
 }
 const adminNotice=$('adminNotice')
 if(adminNotice)adminNotice.hidden=!nonAdmin
 const relaunchBtn=$('relaunchAdmin')
 if(relaunchBtn)relaunchBtn.disabled=stock.busy||stock.relaunching
 const warning=$('syncWarning')
 if(warning)warning.classList.toggle('consented',savedConsent)
 $('stockNote').textContent=stock.message
 const gateReady=stockGate.isReady()
 if(!savedConsent&&!gateReady)$('riskAccepted').checked=false
 $('riskAccepted').disabled=savedConsent||!gateReady||stock.busy
 $('consentText').textContent=gateReady?'我已阅读并同意上述风险说明':'请先完整阅读风险说明（'+Math.max(1,stockGate.secondsLeft())+' 秒后可同意）'
 const accepted=consentReady()
 $('stockConsent').hidden=savedConsent
 $('stockConsent').classList.toggle('waiting',!savedConsent&&!gateReady)
 $('scanStock').textContent=stock.busy?'同步中…':'从游戏内存同步'
 $('scanStock').disabled=stock.busy||stock.relaunching||nonAdmin||!accepted
 $('viewStock').hidden=!ready
 const progressBox=$('syncProgress')
 if(progressBox){
  progressBox.hidden=!stock.progress.visible
  const steps=progressBox.querySelectorAll?.('[data-step]')||[]
  for(const el of steps){
   const k=el.dataset.step
   const st=stock.progress[k]||'idle'
   el.dataset.state=st
  }
 }
 const stageText=$('syncStageText')
 if(stageText)stageText.textContent=stock.progress.message||''
}
const stockApi=(action,input=null)=>window.__TAURI__.core.invoke('inventory',{action,input})
async function refreshStockStatus(){
 if(!window.__TAURI__)return
 try{
  const status=await stockApi('status')
  if(status&&typeof status==='object')stock.status=status
  updateStock()
 }catch{}
}
function openStock(){
 if(readConsent()){
  stockGate.disarm()
  stock.message=stock.status?.isAdmin===false
   ?'当前为普通权限模式，请先以管理员身份重启后再同步。'
   :(stock.snapshot?'已授权内存同步，点击「从游戏内存同步」即可更新库存。':'已授权内存同步，点击「从游戏内存同步」开始读取。')
 }else{
  stock.message=stock.snapshot?'首次使用新版授权，请阅读风险说明满 3 秒后勾选同意。':'请阅读风险说明，满 3 秒后勾选同意再同步。'
  resetConsent(stock.message)
 }
 $('results').hidden=true
 updateStock()
 if(!$('stockDialog').open)$('stockDialog').showModal()
 refreshStockStatus()
}
async function relaunchAdmin(){
 if(stock.busy||stock.relaunching||!window.__TAURI__)return
 stock.relaunching=true
 stock.message='正在请求管理员权限并重启…'
 updateStock()
 try{
  await stockApi('relaunch_admin')
 }catch(e){
  stock.message=String(e.message||e)
 }finally{
  stock.relaunching=false
  updateStock()
 }
}
async function syncStock(action='memory',input=null,approved=false){
 if(stock.busy||!window.__TAURI__)return
 if(action==='memory'&&!approved)return
 if(action==='memory'&&stock.status?.isAdmin===false){
  stock.message='当前为普通权限模式，请先以管理员身份重启后再同步。'
  updateStock()
  return
 }
 stock.busy=true
 if(action==='memory'){
  stock.syncState='syncing'
  stock.lastError=''
  stock.progress={visible:true,memory:'active',fetch:'idle',parse:'idle',message:'正在扫描游戏内存…'}
  stock.message='正在读取游戏内存并请求官方库存接口…'
 }
 updateStock()
 try{
  if(action==='init'){
   stock.status=await stockApi('status')
   if(stock.status.saved){
    const saved=await stockApi('load')
    acceptStock(saved)
    stock.message=readConsent()?'已加载上次保存的库存，可直接同步更新。':'已加载上次保存的库存；首次同步请先阅读风险说明并勾选同意。'
   }else{
    stock.message=readConsent()?'点击「从游戏内存同步」即可读取库存。':'请阅读风险说明，满 3 秒后勾选同意再同步。'
   }
   return
  }
  const doc=await stockApi('memory',input)
  if(doc)acceptStock(doc)
 }catch(e){
  const msg=String(e.message||e)
  if(action==='memory'){
   stock.syncState='error'
   stock.lastError=msg
   if(stock.progress.visible&&stock.progress.memory!=='error'&&stock.progress.fetch!=='error'&&stock.progress.parse!=='error'){
    applySyncStage({stage:'error',message:msg})
   }
  }
  stock.message=msg+(stock.snapshot?' · 保留上次快照':'')
 }finally{stock.busy=false;updateStock()}
}
async function syncAfterConsent(action='memory'){
 if(!consentReady()||stock.status?.isAdmin===false)return
 if(!readConsent()){
  persistConsent()
  stockGate.disarm()
 }
 await syncStock(action,null,true)
}
function acceptStock(doc){
 if(!Array.isArray(doc?.items)||!doc.items.length||!Number.isFinite(doc.updated))throw Error('无有效库存')
 const mastery=doc.items.find(x=>x.category==="mastery")
 if(mastery)doc={...doc,mastery,items:doc.items.filter(x=>x.category!=="mastery")}
 const profile=doc.items.find(x=>x.category==='profile')
 if(profile)doc={...doc,profile,items:doc.items.filter(x=>x.category!=='profile')}
 const rivens=doc.items.filter(x=>x.category==='riven_card')
 doc={...doc,rivens,items:doc.items.filter(x=>x.category!=='riven_card')}
 stock.snapshot=doc
 stock.syncState='synced'
 stock.lastError=''
 updateStock()
 setGuideSnapshot(doc)
 stock.last=doc.updated
 stock.message='库存已同步，数据保存在本机。'
 if(inventoryTabs.has(current))renderInventory(current)
}
function renderInventory(i){
 const doc=stock.snapshot
 if(!doc){
  $('page').innerHTML='<article><h2>库存未同步</h2><p>从游戏内存同步后可查看持有量、紫卡与 MOD。</p><div class="row"><button class="pink" id="stockManage">从游戏内存同步</button></div></article>'
  $('stockManage').onclick=openStock
  return
 }
 if(+i===1||+i===2)return stockGrid.show(doc,+i===2)
 if(+i===4||+i===12)return planner.render(doc,+i===12)
 if(+i===8)return ownedRivenView.mount(doc)
 if(+i===10)return renderProfile(doc)
 if(+i===3)return renderMastery(doc)
 const items=doc.items.filter(x=>!inventoryFilters[i]||inventoryFilters[i].includes(x.category))
 const q=$('stockQuery')?.value||''
 $('page').innerHTML=`<article><div class="bar"><h2>${names[i]}</h2><button id="stockManage">管理同步</button></div><p id="asOf"></p>
 <div class="row"><input type="search" id="stockQuery" placeholder="搜索持有物品或类别"><span class="tag" id="stockTotal"></span></div>
 <table><thead><tr><th>物品</th><th>类别</th><th>持有量</th></tr></thead><tbody id="stockRows"></tbody></table>
 <p id="stockEmpty"></p><button class="link" id="moreStock">加载更多</button></article>`
 $('asOf').textContent=stockLabel()+(i===1?'':' · 仅展示快照中相关的持有物品')
 $('stockManage').onclick=openStock
 let limit=100
 function draw(){
  const term=$('stockQuery').value.trim().toLowerCase()
  const list=items.filter(item=>(item.name+' '+categories[item.category]).toLowerCase().includes(term))
  $('stockTotal').textContent=list.length+' 项'
  $('stockRows').innerHTML=list.slice(0,limit).map(item=>'<tr><td>'+safe(item.name)+'</td><td>'+safe(categories[item.category])+'</td><td>'+Number(item.count).toLocaleString()+'</td></tr>').join('')
  $('moreStock').hidden=limit>=list.length
  $('stockEmpty').textContent=list.length?'':items.length?'没有匹配项':names[i]+' · 此快照未提供相关数据，不能据此判断持有量。'
 }
 $('stockQuery').value=q
 $('stockQuery').oninput=()=>{limit=100;draw()}
 $('moreStock').onclick=()=>{limit+=100;draw()}
 draw()
}
function startStock(){
 $('stockStatus').onclick=openStock
 $('stockDialog').onclick=e=>{if(e.target.closest('[data-close-stock]'))$('stockDialog').close()}
 $('stockDialog').addEventListener('close',()=>{
  if(!readConsent()){
   $('riskAccepted').checked=false
   stockGate.disarm()
  }
  updateStock()
 })
 $('viewStock').onclick=()=>{$('stockDialog').close();go(1)}
 $('riskAccepted').onchange=updateStock
 $('scanStock').onclick=()=>syncAfterConsent('memory')
 const relaunchBtn=$('relaunchAdmin')
 if(relaunchBtn)relaunchBtn.onclick=relaunchAdmin
 window.__TAURI__?.event?.listen?.('inventory-sync-stage',e=>applySyncStage(e?.payload))
 $('results').addEventListener('click',e=>{
  const b=e.target.closest('[data-stock-result]')
  if(!b||!stock.snapshot)return
  go(1);$('stockQuery').setInventoryQuery(b.textContent,true)
 })
 updateStock()
 syncStock('init')
 setInterval(()=>{if($('stockDialog').open&&!readConsent())updateStock()},200)
}
