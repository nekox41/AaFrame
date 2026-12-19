const modelLabels={ready:'已就绪',starting:'加载中',busy:'识别中',idle:'未加载',stopping:'卸载中',closed:'已停止',error:'异常'}
let modelChecking=false,modelTimer
function paintModel(state,info){
 const button=$('modelStatus')
 const label=modelLabels[state]||'未知'
 button.querySelector('b').textContent=label
 button.classList.toggle('synced',['ready','busy'].includes(state))
 button.title=info
 $('modelInfo').textContent=info
 $('modelRetry').disabled=busy||['busy','starting','stopping'].includes(state)
}
function paintModelBusy(){paintModel('busy','正在本机处理截图…')}
async function checkModel(restart=false){
 if(modelChecking)return
 clearTimeout(modelTimer)
 if(!window.__TAURI__){
  paintModel('idle','请在桌面客户端中使用本地识别。')
  $('modelRetry').disabled=true
  return
 }
 modelChecking=true
 if(restart)paintModel('starting','正在重新加载模型…')
 let delay=5000
 try{
  const {model,worker}=await window.__TAURI__.core.invoke('model_status',{restart})
  $('modelName').textContent=model+' · ONNX · CPU'
  const state=worker.state
  if(busy)paintModelBusy()
  else if(state==='idle')paintModel(state,'模型尚未加载或已释放。可重新加载，或在下一次识别时自动启动。')
  else paintModel(state,[modelLabels[state],worker.privateBytes?Math.round(worker.privateBytes/1048576)+' MB':'','本次已处理 '+worker.completed+' 次推理'].filter(Boolean).join(' · '))
  if(['starting','busy','stopping'].includes(state))delay=650
 }catch(e){
  paintModel('error',String(e))
  delay=30000
 }finally{
  modelChecking=false
  modelTimer=setTimeout(checkModel,delay)
 }
}
$('modelStatus').onclick=()=>{$('modelDialog').showModal();checkModel()}
$('modelClose').onclick=()=>$('modelDialog').close()
$('modelOpen').onclick=()=>{$('modelDialog').close();go(6)}
$('modelRetry').onclick=()=>{if(!busy)checkModel(true)}
checkModel()
