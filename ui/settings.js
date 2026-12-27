// No dynamic markup from the network or cache. Diagnostics display only a closed vocabulary.
window.AaSettings=(()=>{
 const sources={relicsRun:'Relics.run',ducats:'WM · Ducats',statistics:'WM · 单品统计'}
 const labels={ok:'成功',not_published:'归档尚未发布',timeout:'请求超时',dns_error:'域名解析失败',tls_config:'TLS 初始化失败',
  tls_error:'TLS 握手失败',connect_error:'连接失败',read_error:'响应读取失败',network_error:'网络连接失败或超时',http_error:'HTTP 请求失败',
  rate_limited:'请求受限',bandwidth_limited:'带宽受限',server_error:'服务端错误',not_found:'资源不存在',invalid_content:'响应不是预期内容',
  invalid_structure:'响应格式不符',no_items:'无可用条目',abnormally_small:'数据量异常',older_date:'数据比缓存旧',response_limit:'响应超出大小限制',request_failed:'请求未完成',unknown:'原因未记录'}
 const time=ms=>ms?new Date(ms).toLocaleString('zh-CN',{hour12:false}):'—'
 const why=(x)=>[labels[x.code]||'原因未记录',x.http?'HTTP '+x.http:''].filter(Boolean).join(' · ')
 function node(tag,text){const el=document.createElement(tag);el.textContent=text;return el}
 $('settingsNotify').onclick=()=>$('notifyBtn').click()
 $('marketLog').onclick=()=>$('marketLogDialog').showModal()
 function paint(){
  if($('settings').hidden||!window.marketQuotes?.getDiagnostics)return
  const st=window.marketQuotes.getDiagnostics(),q=st.queue
  const initialized=st.initialized
  const health=$('marketHealth')
  const busy=st.stageText||q?.active
  const failed=Object.keys(sources).filter(k=>st[k].status==='error')
  health.dataset.state=busy?'idle':failed.length||st.diskState?'warn':initialized?'ok':'idle'
  health.textContent=busy?'更新中':failed.length||st.diskState?'更新异常':initialized?'正常':'待初始化'
  health.title=failed.map(k=>sources[k]+' · '+why(st[k])).join('\n')
  if(q?.pending.length)health.textContent+=' · '+q.pending.length+' 项排队'
  $('cacheCount').textContent=st.itemCount.toLocaleString('zh-CN')
  const cards=Object.entries(sources).map(([key,name])=>{
   const m=st[key],box=document.createElement('section')
   const failed=m.status==='error',state=failed?'error':m.fetchedAt?'ok':'idle'
   const stamp=node('span',m.fetchedAt?time(m.fetchedAt):failed?'更新失败':'未更新')
   stamp.dataset.state=state
   const tip=[failed?why(m):m.fetchedAt?'更新成功':'',m.observedDate?'统计日 '+m.observedDate:'',m.retryAfter>Date.now()?'重试 '+time(m.retryAfter):''].filter(Boolean).join(' · ')
   stamp.title=tip
   stamp.setAttribute('aria-label',[tip,m.fetchedAt?'最近成功 '+time(m.fetchedAt):stamp.textContent].filter(Boolean).join(' · '))
   box.append(node('strong',name),stamp)
   if(key==='relicsRun'){
    const retry=node('button','↻')
    retry.id='priceOffline'
    retry.title=initialized?'刷新 Relics.run 昨日统计':'重试初始化'
    retry.setAttribute('aria-label',retry.title)
    retry.disabled=!!busy||st.busy
    retry.onclick=()=>window.marketQuotes.refresh({archive:true})
    box.append(retry)
   }
   return box
  })
  $('marketSources').replaceChildren(...cards)
  const events=st.journal.slice().reverse().map(x=>node('li',[time(x.at),sources[x.source],x.date,why(x),x.elapsedMs!=null?x.elapsedMs+' ms':'',x.bytes!=null?x.bytes.toLocaleString()+' B':''].filter(Boolean).join(' · ')))
  $('marketJournal').replaceChildren(...(events.length?events:[node('li','暂无记录')]))
  $('marketDiskState').textContent=st.diskState==='save_failed'?'缓存未写入':st.diskState==='load_failed'?'读取缓存失败':''
 }
 paint()
 return {paint}
})()
