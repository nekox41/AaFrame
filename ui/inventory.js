const stockGate=StockConsent.createReadGate({duration:3000})
const inventoryTabs=new Set([1,2,3,4,8,12,10])
const stockModes=new Set(['memory','auto','manual'])
const stock={snapshot:null,mode:stockModes.has(localStorage.inventoryMode)?localStorage.inventoryMode:'memory',enabled:false,busy:false,status:{},last:0,message:'请阅读风险说明，满 3 秒后勾选同意再同步。'}
const categories={allParts:'部件',relics:'遗物',mods:'MOD',arcanes:'赋能',misc:'资源与杂项',recipes:'蓝图',frames:'战甲',weapons:'武器',companions:'同伴',gear:'消耗品',cosmetics:'外观',rivens:'紫卡',crafting:'制作中'}
const inventoryFilters={2:['recipes','crafting','allParts'],3:['frames','weapons','companions'],4:['misc','gear'],8:['rivens']}
const locked=i=>inventoryTabs.has(+i)&&!stock.snapshot
function stockLabel(){
 const snap=stock.snapshot
 return snap?[snap.source,new Date(snap.updated).toLocaleString('zh-CN',{hour12:false}),snap.items.length+' 条记录'].join(' · '):'没有可用库存'
}
function consentReady(){
 return stockGate.isReady()&&$('riskAccepted').checked
}
function resetConsent(message){
 $('riskAccepted').checked=false
 $('riskAccepted').disabled=true
 stockGate.arm()
 if(message)stock.message=message
}
let searchSnapshot=null
function updateStock(){
 const ready=!!stock.snapshot
 $('stockStatus').classList.toggle('synced',ready)
 $('stockStatus').innerHTML='<i></i>库存 <b>'+(ready?(['游戏内存','手动导入','自动导入'].includes(stock.snapshot.source)?stock.snapshot.source:'已同步'):'未同步')+'</b>'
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
 $('stockSummary').textContent=stockLabel()
 $('stockNote').textContent=stock.message
 const gateReady=stockGate.isReady()
 if(!gateReady)$('riskAccepted').checked=false
 $('riskAccepted').disabled=!gateReady||stock.busy||stock.enabled
 $('consentText').textContent=gateReady?'我已阅读并同意上述风险说明':'请先完整阅读风险说明（'+Math.max(1,stockGate.secondsLeft())+' 秒后可同意）'
 const accepted=consentReady()
 $('stockConsent').hidden=stock.enabled
 $('stockConsent').classList.toggle('waiting',!gateReady)
 const actionLabels={memory:'从游戏内存同步',auto:stock.enabled?'停止自动同步':'启用自动同步',manual:'选择库存 JSON'}
 $('scanStock').textContent=actionLabels[stock.mode]||'继续'
 $('scanStock').disabled=stock.busy||(!stock.enabled&&!accepted)
 $('chooseStock').disabled=stock.busy||!accepted
 $('stockPath').textContent=stock.status.folder||'%LOCALAPPDATA%\\AaWarframe'
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.stockMode===stock.mode))
 $('viewStock').hidden=!ready
 $('manualSource').hidden=stock.mode!=='manual'
 $('scanStock').hidden=stock.mode==='manual'
 $('autoSource').hidden=stock.mode!=='auto'
 $('memorySource').hidden=stock.mode!=='memory'
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.disabled=stock.busy)
}
const stockApi=(action,input=null)=>window.__TAURI__.core.invoke('inventory',{action,input})
function openStock(){
 stock.message=stock.snapshot?'请重新阅读风险说明；同意后选择同步方式更新库存。':'请阅读风险说明，满 3 秒后勾选同意再同步。'
 resetConsent(stock.message)
 $('results').hidden=true
 updateStock()
 if(!$('stockDialog').open)$('stockDialog').showModal()
}
function startAuto(){
 stock.enabled=true
 $('riskAccepted').checked=false
 stockGate.disarm()
 stock.last=0
 stock.message='正在检查库存文件…'
 updateStock()
 syncStock('auto')
}
function stopAuto(){
 stock.enabled=false
 stockGate.disarm()
 resetConsent('自动同步已停止，原快照保留。')
 updateStock()
}
async function syncStock(action=stock.mode,input=null,approved=false){
 if(stock.busy||!window.__TAURI__)return
 if(action==='auto'&&!stock.enabled)return
 if((action==='memory'||action==='import')&&!approved)return
 stock.busy=true
 if(action==='memory')stock.message='正在读取游戏内存并请求官方库存接口…'
 else if(action==='import')stock.message='正在导入所选库存文件…'
 updateStock()
 try{
  if(action==='init'){
   stock.status=await stockApi('status')
   if(stock.status.saved){
    const saved=await stockApi('load')
    acceptStock(saved)
    stock.message='已加载上次保存的库存；请重新阅读风险说明后选择同步方式更新。'
   }else{
    stock.message='请阅读风险说明，满 3 秒后勾选同意再同步。'
   }
   return
  }
  const payload=action==='memory'?null:(input??String(stock.last))
  const doc=await stockApi(action,payload)
  if(doc)acceptStock(doc)
 }catch(e){
  stock.message=String(e.message||e)+(stock.snapshot?' · 保留上次快照':'')
 }finally{stock.busy=false;updateStock()}
}
async function syncAfterConsent(action){
 if(!consentReady())return
 resetConsent()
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
 updateStock()
 setGuideSnapshot(doc)
 stock.last=doc.updated
 stock.message='库存已同步，数据保存在本机。'
 if(inventoryTabs.has(current))renderInventory(current)
}
function renderInventory(i){
 const doc=stock.snapshot
 if(!doc){
  $('page').innerHTML='<article><h2>库存未同步</h2><p>同步后可查看持有量、紫卡与 MOD。选择来源后，请阅读风险说明并手动同意。</p><div class="row"><button class="pink" id="stockFile">导入本地文件</button><button id="stockManage">查看其他来源</button></div></article>'
  $('stockFile').onclick=()=>{openStock();document.querySelector('[data-stock-mode="manual"]').click()}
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
  $('riskAccepted').checked=false
  if(!stock.enabled)stockGate.disarm()
  updateStock()
 })
 $('viewStock').onclick=()=>{$('stockDialog').close();go(1)}
 $('riskAccepted').onchange=updateStock
 $('scanStock').onclick=async()=>{
  if(stock.mode==='memory')return syncAfterConsent('memory')
  if(stock.mode==='auto'){
   if(stock.enabled)return stopAuto()
   if(!consentReady())return
   localStorage.inventoryMode='auto'
   startAuto()
  }
 }
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.onclick=()=>{
  if(stock.busy||stock.mode===b.dataset.stockMode)return
  stock.enabled=false
  stock.mode=b.dataset.stockMode
  localStorage.inventoryMode=stock.mode
  stock.last=0
  stockGate.disarm()
  resetConsent('已切换数据来源，请重新完整阅读风险说明。')
  updateStock()
 })
 $('chooseStock').onclick=()=>$('jsonFile').click()
 $('jsonFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f)return
  try{
   if(f.size>32*1024*1024)throw Error('文件超过 32 MB')
   if(!consentReady())throw Error('请先完整阅读风险说明满 3 秒并勾选同意')
   resetConsent()
   await syncStock('import',await f.text(),true)
  }catch(err){stock.message=String(err);updateStock()}
 }

 $('results').addEventListener('click',e=>{
  const b=e.target.closest('[data-stock-result]')
  if(!b||!stock.snapshot)return
  go(1);$('stockQuery').setInventoryQuery(b.textContent,true)
 })
 updateStock()
 syncStock('init')
 setInterval(()=>{if($('stockDialog').open)updateStock()},200)
 setInterval(()=>{if(stock.enabled)syncStock('auto')},5000)
}
