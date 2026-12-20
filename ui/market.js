const wmAccount=(()=>{
 const states={online:'在线',ingame:'游戏中',invisible:'隐身'}
 let account={},orders=null,busy=false,error='',stamp=''
 const button=$('wmStatus'),menu=$('wmMenu')
 function close(){menu.hidden=true;button.setAttribute('aria-expanded','false')}
 function header(){
  wmOrders.presence(account.status)
  button.textContent=(account.user||'WM')+' · '+(!account.connected?'登录':states[account.status]||'连接中')
  button.dataset.status=account.status||''
  button.title=account.user||'Warframe Market'
  button.disabled=busy
  if(!account.connected)close()
 }
 async function call(action,fields={}){
  const data=await window.__TAURI__.core.invoke('wm_account',{action,...fields})
  account=data
  if(!data.connected)wmOrders.reset()
  if(!data.connected){orders=null;stamp=''}
  if(data.orders){orders=data.orders;stamp=new Date().toLocaleTimeString('zh-CN',{hour12:false})}
  if(data.error||data.warning)error=data.error||data.warning
  header()
 }
 async function act(action,fields){
  if(busy)return
  busy=true;error='';close();header()
  if($('wmSubmit')){$('wmSubmit').disabled=true;$('wmSubmit').textContent='正在登录…'}
  if($('wmReload'))$('wmReload').disabled=true
  try{
   await call(action,fields)
   if(action==='login'&&account.connected)await call('orders')
  }catch{error='无法连接 WM 服务，请稍后再试'}
  finally{
   busy=false;header()
   if(current===7&&($('wmForm')||$('wmRows')))render(false)
   else if(error){menu.textContent=error;menu.hidden=false;button.setAttribute('aria-expanded','true')}
  }
 }
 button.onclick=()=>{
  if(!account.connected){go(7);render();return}
  if(!menu.hidden)return close()
  menu.innerHTML='<b>'+safe(account.user)+'</b>'+Object.entries(states).map(([s,label])=>'<button data-state="'+s+'" aria-pressed="'+(s===account.status)+'" '+(!account.status?'disabled':'')+'>'+label+'</button>').join('')+'<div class="wmExit"><button data-state="logout"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M10 4H4v16h6M9 12h12m-5-5 5 5-5 5"/></svg>退出登录</button></div>'
  menu.hidden=false;button.setAttribute('aria-expanded','true')
 }
 menu.onclick=e=>{const item=e.target.closest('button[data-state]');if(item&&!item.disabled)act(item.dataset.state)}
 document.addEventListener('click',e=>{if(!e.target.closest('#wmControl'))close()})
 document.addEventListener('keydown',e=>{if(e.key==='Escape')close()})
 setInterval(async()=>{
  if(busy||!account.connected)return
  const old=account.status
  try{await call('state');if(!account.connected&&current===7&&$('wmRows'))render(false)
   if(old!==account.status&&!menu.hidden)close()
  }catch{account.status='';header()}
 },4000)
 function render(refresh=true){
  wmHome.select(true)
  $('wmContent').oninput=null
  if(!account.connected){
   $('wmContent').innerHTML=`<article class="wmLogin"><div class="wmLogo">WM</div><h2>登录 Warframe Market</h2><form id="wmForm"><label>邮箱<input type="email" id="wmEmail" autocomplete="username" required maxlength="254"></label><label>密码<input type="password" id="wmPassword" required maxlength="512" autocomplete="current-password"></label><small>登录会话由 Windows 加密保存，退出登录后清除。</small><p role="alert">${safe(error)}</p><button id="wmSubmit" class="pink" ${busy?'disabled':''}>${busy?'正在登录…':'登录并查看订单'}</button></form></article>`
   $('wmForm').onsubmit=e=>{
    e.preventDefault()
    const email=$('wmEmail').value.trim(),password=$('wmPassword').value
    $('wmPassword').value=''
    act('login',{email,password})
   }
   return
  }
  wmOrders.render(orders||[],account,stamp,error,()=>act('orders'))
  if(refresh)act('orders')
 }
 call('restore').then(()=>{if(account.connected&&current===7&&$('wmForm'))render()}).catch(()=>{})
 return {render(){wmHome.bar(()=>render());wmHome.home()}}
})()
