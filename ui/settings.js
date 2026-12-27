// No dynamic markup from the network or cache. Diagnostics display only a closed vocabulary.
window.AaSettings=(()=>{
 const sources={ducats:'Warframe Market · Ducats',relicsRun:'Relics.run · 每日行情',wfinfo:'WFInfo · 备用估值'}
 const labels={ok:'成功',not_published:'归档尚未发布',timeout:'连接超时',network_error:'网络连接失败或超时',http_error:'HTTP 请求失败',
  rate_limited:'请求受限',bandwidth_limited:'带宽受限',server_error:'服务端错误',not_found:'资源不存在',invalid_content:'响应不是预期内容',
  invalid_structure:'响应格式不符',no_items:'无可用条目',abnormally_small:'数据量异常',older_date:'数据比缓存旧',response_limit:'响应读取异常',request_failed:'请求未完成',unknown:'原因未记录'}
 const time=ms=>ms?new Date(ms).toLocaleString('zh-CN',{hour12:false}):'—'
 const why=(x)=>[labels[x.code]||'原因未记录',x.http?'HTTP '+x.http:''].filter(Boolean).join(' · ')
 function node(tag,text){const el=document.createElement(tag);el.textContent=text;return el}
 const btn=$('priceOffline')
 btn.onclick=()=>window.marketQuotes?.refresh({force:true})
 $('settingsNotify').onclick=()=>$('notifyBtn').click()
 $('compactLayout').checked=localStorage.compact==='true'
 $('compactLayout').onchange=e=>{document.body.classList.toggle('compact',e.target.checked);localStorage.compact=e.target.checked}
 function paint(){
  if($('settings').hidden||!window.marketQuotes?.getDiagnostics)return
  const st=window.marketQuotes.getDiagnostics()
  btn.disabled=!!st.stageText||st.busy
  const main=[st.ducats,st.relicsRun],bad=main.filter(x=>x.status==='error').length
  const summary=st.stageText||(bad===2?'两个主要行情源均未更新':bad?'部分行情源更新失败':st.relicsRun.code==='not_published'?'每日归档尚未发布':st.relicsRun.status==='cached'?'较新归档未通过校验，已保留有效归档':st.lastFetchedAt?'已读取行情':'尚无成功更新')
  $('priceTitle').textContent=summary+' · 本地缓存 '+st.itemCount+' 件'
  const cards=Object.entries(sources).map(([key,name])=>{
   const m=st[key],box=document.createElement('section'),status=m.status==='error'?why(m):m.status==='ok'?'上次成功':m.status==='cached'?'沿用有效归档 · '+why(m):m.status==='unpublished'?'归档尚未发布':'未请求'
   box.append(node('strong',name),node('small',status),node('small','上次尝试：'+time(m.lastAttemptAt)),node('small','上次成功：'+time(m.fetchedAt)))
   if(m.observedDate)box.append(node('small','统计日期：'+m.observedDate))
   if(m.retryAfter>Date.now())box.append(node('small','下次自动尝试不早于 '+time(m.retryAfter)))
   return box
  })
  $('marketSources').replaceChildren(...cards)
  const events=st.journal.slice().reverse().map(x=>node('li',[time(x.at),sources[x.source],x.date,why(x)].filter(Boolean).join(' · ')))
  $('marketJournal').replaceChildren(...(events.length?events:[node('li','暂无逐次记录；旧缓存仅保留部分汇总。')]))
  $('marketDiskState').textContent=st.diskState==='save_failed'?'本地缓存写入失败，本次结果仅在当前会话可用。':st.diskState==='load_failed'?'本地行情缓存读取失败。':''
 }
 paint()
 return {paint}
})()
