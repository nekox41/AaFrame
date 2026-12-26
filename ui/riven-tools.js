const rvTools=(()=>{
 const price=r=>r.buyout_price??r.starting_price
 const present=x=>x!==''&&x!=null
 function filters(v){
  const out={online:v.online||'',roll:v.roll||''}
  for(const k of ['min','max'])if(present(v[k])){
   if(!Number.isSafeInteger(+v[k])||+v[k]<0||+v[k]>900000)throw Error('请输入有效价格')
   out[k]=+v[k]
  }
  if(out.min>out.max)throw Error('最低价不能超过最高价')
  return out
 }
 function matches(r,c){
  const x=r.item,p=price(r),s=r.owner.status
  if(c.weapon&&x.weapon_url_name!==c.weapon)return false
  if(c.online&&s!=='ingame'&&!(c.online==='online'&&s==='online'))return false
  if(c.roll==='zero'&&x.re_rolls!==0||c.roll==='rolled'&&!(x.re_rolls>0))return false
  if(!Number.isFinite(p)||p<c.min||p>c.max)return false
  if(!c.stats?.length)return true
  const grader=typeof module==='undefined'?rvGrade:require('./riven-grade.js')
  const {details}=grader.grade(x,c.type)
  return c.stats.every(t=>x.attributes.some((a,i)=>a.url_name===t.slug&&a.positive===t.positive&&
   (!present(t.value)||(a.positive?details[i].max+1e-9>=t.value:Math.abs(details[i].max)<=t.value+1e-9))))
 }
 const fields=`<select name="online" aria-label="在线状态"><option value="">全部状态</option><option value="ingame">仅游戏中</option><option value="online">在线及游戏中</option></select>
 <select name="roll" aria-label="是否循环"><option value="">全部循环状态</option><option value="zero">未循环（0 洗）</option><option value="rolled">已循环（&gt;0 洗）</option></select>
 <input type="number" min="0" max="900000" name="min" placeholder="最低价 · 白金"><input type="number" min="0" max="900000" name="max" placeholder="最高价 · 白金">`
 const weapon='<div class="rvCombo"><input name="weapon" role="combobox" aria-expanded="false" aria-autocomplete="list" required autocomplete="off" placeholder="武器中文名 / English"><div role="listbox" hidden></div></div>'
 const label=x=>(x.zh||x.slug)+' · '+(x.en||x.slug)
 const norm=s=>String(s||'').toLowerCase().replace(/[\s_·-]/g,'')
 const names=x=>[x.zh,x.en,x.slug,label(x)].filter(Boolean).map(norm)
 const resolve=(rows,v)=>rows.find(x=>names(x).includes(norm(v)))?.slug
 let serial=0
 function combo(form,rows){
  const input=form.elements.weapon,box=input.nextElementSibling
  let index=-1,hits=[]
  box.id='rvList'+(++serial);input.setAttribute('aria-controls',box.id)
  function close(){box.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant')}
  function choose(i){if(hits[i])input.value=label(hits[i]);close()}
  function show(){
   const q=norm(input.value)
   hits=rows.filter(x=>names(x).some(n=>n.includes(q)))
   index=-1
   box.innerHTML=hits.map((x,i)=>`<button type="button" role="option" tabindex="-1" id="${box.id}-${i}" data-index="${i}">${safe(x.zh||x.slug)}<small>${safe(x.en||x.slug)}</small></button>`).join('')||'<small>无匹配武器</small>'
   box.hidden=false;input.setAttribute('aria-expanded','true')
  }
  input.onfocus=input.oninput=input.onclick=show
  input.onblur=close
  box.onmousedown=e=>e.preventDefault()
  box.onclick=e=>{const b=e.target.closest('button');if(b)choose(+b.dataset.index)}
  input.onkeydown=e=>{
   if(e.key==='Escape'&&!box.hidden){e.preventDefault();e.stopPropagation();close();return}
   if(e.key==='Enter'&&!box.hidden&&hits.length){e.preventDefault();choose(Math.max(index,0));return}
   if(!['ArrowDown','ArrowUp'].includes(e.key))return
   e.preventDefault()
   if(box.hidden)show()
   if(!hits.length)return
   box.children[index]?.setAttribute('aria-selected','false')
   index=index<0?(e.key==='ArrowDown'?0:hits.length-1):(index+(e.key==='ArrowDown'?1:-1)+hits.length)%hits.length
   const b=box.children[index];b.setAttribute('aria-selected','true');input.setAttribute('aria-activedescendant',b.id);b.scrollIntoView({block:'nearest'})
  }
 }
 return {price,filters,matches,fields,weapon,label,resolve,combo}
})()
if(typeof module!=='undefined')module.exports=rvTools
