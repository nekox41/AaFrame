// The main WebView owns visibility. Rust shares HTTP permits with the order book.
const MarketQueue=(()=>{
 function create({store,read,onChange,onState,now=Date.now,schedule=setTimeout,cancel=clearTimeout}){
  let visible=new Map(),active=null,timer=null,blocked=store.getMarketStatus().statistics.retryAfter||0
  const manual=new Set(),failures=new Map(),overlay=new Map()
  function state(){
   const pending=[],failed=[]
   for(const [key,t] of new Map([...visible,...overlay])){
    if(key===active?.key)continue
    const info=store.getEstimateInfo(t.name,t)
    if(!manual.has(key)&&!info.price&&failures.get(key)>now()){failed.push(key);continue}
    if(manual.has(key)||!info.price)pending.push(t)
   }
   pending.sort((a,b)=>priority(a)-priority(b))
   return {pending,failed,active,blocked,count:visible.size,manualCount:manual.size}
  }
  function priority(t){return manual.has(t.key)?0:overlay.has(t.key)?1:store.getEstimateInfo(t.name,t).referencePrice?3:2}
  function wake(){
   cancel(timer)
   const s=state()
   onState(s)
   if(active)return
   const wait=s.pending.length?Math.max(150,blocked-now()):60000
   if(s.count||s.pending.length)timer=schedule(run,Math.min(wait,60000))
  }
  async function run(){
   if(active)return
   const t=state().pending[0]
   if(!t||blocked>now()){wake();return}
   active=t
   const force=manual.delete(t.key)
   blocked=now()+1000
   onState(state())
   try{
    let result
    try{result=await read(t.slug,force)}catch{result={kind:'network_error'}}
    const update=store.applyStatistics(t,result)
    if(update.changed)failures.delete(t.key)
    else if(update.retryAfter){
     blocked=Math.max(blocked,update.retryAfter)
     if(force&&visible.has(t.key))manual.add(t.key)
    }
    else failures.set(t.key,now()+(update.code==='no_items'?3600000:300000))
    overlay.delete(t.key)
    onChange(update,force)
   }finally{active=null;wake()}
  }
  function targets(names){
   const out=new Map()
   for(const name of names){
    const t=store.target(name)
    if(t)out.set(t.key,t)
   }
   return out
  }
  function view(names,force=false){
   visible=targets(names)
   for(const key of manual)if(!visible.has(key))manual.delete(key)
   if(force)for(const key of visible.keys())if(key!==active?.key)manual.add(key)
   wake()
  }
  function rewards(names){
   overlay.clear()
   for(const [key,t] of targets(names))if(!store.getEstimateInfo(t.name,t).price)overlay.set(key,t)
   wake()
  }
  return {view,rewards,state}
 }

 function observe(queue){
  const nodes=new Set()
  function sync(force=false){
   const modal=document.querySelector('dialog:modal')
   const names=[]
   for(const el of nodes){
    if(!el.isConnected){nodes.delete(el);observer.unobserve(el);continue}
    if(!document.hidden&&(!modal||modal.contains(el))&&el.getClientRects().length)names.push(el.dataset.quote)
   }
   queue.view(names,force)
  }
  const observer=new IntersectionObserver(entries=>{
   for(const e of entries){
    if(e.isIntersecting&&e.intersectionRatio>0)nodes.add(e.target)
    else nodes.delete(e.target)
   }
   sync()
  },{threshold:[0,0.001]})
  function track(root){
   if(root.nodeType!==1)return
   if(root.matches('[data-quote]'))observer.observe(root)
   for(const el of root.querySelectorAll('[data-quote]'))observer.observe(el)
  }
  track(document.body)
  new MutationObserver(changes=>{
   let update=false
   for(const change of changes){
    if(change.type==='attributes')update=true
    for(const el of change.addedNodes)track(el)
    for(const el of change.removedNodes){
     if(el.nodeType!==1||el.isConnected)continue
     const removed=el.querySelectorAll('[data-quote]')
     if(el.matches('[data-quote]')){observer.unobserve(el);update=true}
     for(const child of removed){observer.unobserve(child);update=true}
    }
   }
   if(update)requestAnimationFrame(()=>requestAnimationFrame(()=>sync()))
  }).observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['open']})
  document.addEventListener('visibilitychange',()=>sync())
  document.addEventListener('click',e=>{
   if(e.target.closest('[data-refresh-quotes]'))sync(true)
  })
 }
 return {create,observe}
})()
if(typeof module!=='undefined')module.exports=MarketQueue
