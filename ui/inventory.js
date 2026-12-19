const inventoryTabs=new Set([1,2,3,4,5,8,9])
const stock={snapshot:null,mode:localStorage.inventoryMode==='manual'?'manual':'auto',enabled:localStorage.stockConsentV1==='yes'&&localStorage.inventoryMode==='auto',busy:false,status:{},last:0,message:'正在检查本地库存…'}
const categories={allParts:'部件',relics:'遗物',mods:'MOD',arcanes:'赋能',misc:'资源与杂项',recipes:'蓝图',frames:'战甲',weapons:'武器',companions:'同伴',gear:'消耗品',cosmetics:'外观',rivens:'紫卡',crafting:'制作中'}
const inventoryFilters={2:['recipes','crafting','allParts'],3:['frames','weapons','companions'],4:['misc','gear'],5:['relics'],8:['rivens'],9:['mods','arcanes']}
const locked=i=>inventoryTabs.has(+i)&&!stock.snapshot
function stockLabel(){
 const snap=stock.snapshot
 return snap?[snap.source,new Date(snap.updated).toLocaleString('zh-CN',{hour12:false}),snap.items.length+' 条记录'].join(' · '):'没有可用库存'
}
function updateStock(){
 const ready=!!stock.snapshot
 $('stockStatus').classList.toggle('synced',ready)
 $('stockStatus').innerHTML='<i></i>库存 <b>'+(ready?'已同步':'未同步')+'</b>'
 $('stockStatus').title=stockLabel()
 document.querySelectorAll('#nav [data-go]').forEach(b=>{
  b.classList.toggle('locked',locked(b.dataset.go))
  b.title=locked(b.dataset.go)?'需要先同步库存':''
 })
 $('stockSummary').textContent=stockLabel()
 $('stockNote').textContent=stock.message
 const accepted=$('riskAccepted').checked
 $('stockConsent').hidden=stock.enabled
 $('scanStock').textContent=stock.enabled?'停止自动同步':'启用自动同步'
 $('scanStock').disabled=stock.busy||(!stock.enabled&&!accepted)
 $('chooseStock').disabled=stock.busy||!accepted
 $('stockPath').textContent=stock.status.folder||'%LOCALAPPDATA%\\AaWarframe'
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.setAttribute('aria-pressed',b.dataset.stockMode===stock.mode))
 $('viewStock').hidden=!ready
 $('manualSource').hidden=stock.mode!=='manual'
 $('scanStock').hidden=stock.mode==='manual'
 $('autoSource').hidden=stock.mode!=='auto'
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.disabled=stock.busy)
}
const stockApi=(action,input=null)=>window.__TAURI__.core.invoke('inventory',{action,input})
function openStock(){
 $('riskAccepted').checked=false
 $('results').hidden=true
 updateStock()
 if(!$('stockDialog').open)$('stockDialog').showModal()
}
async function syncStock(action=stock.mode,input=null){
 if(stock.busy||!window.__TAURI__)return
 if(action==='auto'&&!stock.enabled)return
 if(action==='import'&&!$('riskAccepted').checked)return
 stock.busy=true
 updateStock()
 try{
  if(action==='init'){
   stock.status=await stockApi('status')
   if(stock.status.saved){
    const saved=await stockApi('load')
    acceptStock(saved)
   }
   if(!stock.enabled){
    if(!stock.snapshot)stock.message='请确认来源后再同步。'
    return
   }
   action='auto'
  }
  const doc=await stockApi(action,input??String(stock.last))
  if(doc){
   if(action==='import'){
    $('riskAccepted').checked=false
   }
   acceptStock(doc)
  }
 }catch(e){
  stock.message=String(e.message||e)+(stock.snapshot?' · 保留上次快照':'')
 }finally{stock.busy=false;updateStock()}
}
function acceptStock(doc){
 if(!Array.isArray(doc?.items)||!doc.items.length||!Number.isFinite(doc.updated))throw Error('无有效库存')
 stock.snapshot=doc
 stock.last=doc.updated
 stock.message='库存已同步，数据保存在本机。'
 if(inventoryTabs.has(current))renderInventory(current)
 if($('search').value)$('search').oninput()
}
function renderInventory(i){
 const doc=stock.snapshot
 if(!doc)return openStock()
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
  $('stockEmpty').textContent=list.length?'':items.length?'没有匹配项':'此快照未提供本页数据，不能据此判断持有量。'
 }
 $('stockQuery').value=q
 $('stockQuery').oninput=()=>{limit=100;draw()}
 $('moreStock').onclick=()=>{limit+=100;draw()}
 draw()
}
function startStock(){
 $('stockStatus').onclick=openStock
 $('stockDialog').onclick=e=>{if(e.target.closest('[data-close-stock]'))$('stockDialog').close()}
 $('viewStock').onclick=()=>{$('stockDialog').close();go(1)}
 $('riskAccepted').onchange=updateStock
 function setAuto(on){
  stock.enabled=on
  localStorage.stockConsentV1=on?'yes':'no'
  $('riskAccepted').checked=false
  stock.message=on?'正在检查库存文件…':'自动同步已停止，原快照保留。'
  updateStock()
 }
 $('scanStock').onclick=()=>{
  if(stock.enabled)return setAuto(false)
  if(!$('riskAccepted').checked)return
  localStorage.inventoryMode='auto'
  setAuto(true);stock.last=0;syncStock('auto')
 }
 document.querySelectorAll('[data-stock-mode]').forEach(b=>b.onclick=()=>{
  if(stock.busy||stock.mode===b.dataset.stockMode)return
  stock.mode=b.dataset.stockMode
  localStorage.inventoryMode=stock.mode;stock.last=0
  setAuto(false)
  stock.message='请确认来源后再同步。';updateStock()
 })
 $('chooseStock').onclick=()=>$('jsonFile').click()
 $('jsonFile').onchange=async e=>{
  const f=e.target.files[0];e.target.value=''
  if(!f)return
  try{
   if(f.size>32*1024*1024)throw Error('文件超过 32 MB')
   await syncStock('import',await f.text())
  }catch(err){stock.message=String(err);updateStock()}
 }

 $('results').addEventListener('click',e=>{
  const b=e.target.closest('[data-stock-result]')
  if(!b||!stock.snapshot)return
  go(1);$('stockQuery').value=b.textContent;$('stockQuery').oninput()
 })
 updateStock()
 syncStock('init')
 setInterval(()=>{if(stock.enabled)syncStock('auto')},5000)
}
