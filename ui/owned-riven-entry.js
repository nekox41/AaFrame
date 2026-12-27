// Local editor uses public catalogues for autocomplete only. Nothing is published or traded.
const ownedRivenEntry=(()=>{
 const kindNames={rifle:'步枪',shotgun:'霰弹枪',pistol:'手枪',archgun:'重型武器',melee:'近战',zaw:'自制近战',kitgun:'组合枪'}
 const options=(arr)=>arr.map(([v,t])=>'<option value="'+safe(v)+'">'+safe(t)+'</option>').join('')
 const catalogRows=map=>[...map].map(([slug,x])=>[slug,[x.zh,x.en].filter(Boolean).join(' / ')||slug])
 function open(dialog,weapons,attrs,save,ready,existing){
  const trait=(i)=>'<fieldset><legend>词条 '+i+'</legend><input aria-label="词条 '+i+' 标识" name="s'+i+'" list="ownedAttrs" placeholder="词条中文名或 WM 标识"><select name="p'+i+'" aria-label="词条 '+i+' 正负"><option value="">正负方向</option><option value="+">正词条</option><option value="-">负词条</option></select><input name="v'+i+'" aria-label="词条 '+i+' 数值" type="number" step="any" placeholder="实际带符号数值"><select name="u'+i+'" aria-label="词条 '+i+' 单位">'+options(['%','m','s','°','x',''].map(v=>[v,v||'无单位']))+'</select></fieldset>'
  dialog.setAttribute('aria-label','手动录入紫卡')
  dialog.innerHTML='<form><h2>手动录入紫卡</h2><p>每次仅增加一张本地明细。市场目录可用时支持中英文名，离线时可输入 WM 标识。</p><div class="rvFields"><label>武器<input name="weapon" list="ownedWeapons" required></label><label>紫卡词缀<input name="affix" maxlength="128" required></label></div><datalist id="ownedWeapons">'+options(catalogRows(weapons))+'</datalist><datalist id="ownedAttrs">'+options(catalogRows(attrs))+'</datalist>'+[1,2,3,4].map(trait).join('')+'<details><summary>评级信息（可选）</summary><div class="rvFields"><label>武器类别<select name="type"><option value="">未知</option>'+options(Object.entries(kindNames))+'</select></label><label>具体武器变体<input name="variant" placeholder="如基础版或 Prime"></label><label>变体倾向性<input name="disposition" type="number" step="any" min="0.01" max="2"></label><label>MOD 等级<input name="rank" type="number" min="0" max="8"></label></div></details><p role="status"></p><div class="bar"><button type="button">取消</button><button class="pink">加入明细</button></div></form>'
  const f=dialog.querySelector('form'),msg=f.querySelector('[role=status]'),lookup=(map,v)=>map.get(v)||[...map.values()].find(x=>[x.en,x.zh].some(n=>n&&n.toLowerCase()===v.toLowerCase()))
  if(existing){
   f.querySelector('.pink').textContent='保存修改'
   f.elements.weapon.value=existing.weapon_url_name||existing.weapon_name
   f.elements.affix.value=existing.name
   f.elements.type.value=existing.riven_type
   f.elements.variant.value=existing.variant
   f.elements.disposition.value=existing.disposition??''
   f.elements.rank.value=existing.mod_rank??''
   existing.attributes.forEach((a,i)=>{
    const j=i+1
    f.elements['s'+j].value=a.url_name||a.name
    f.elements['p'+j].value=a.positive===null?'':a.positive?'+':'-'
    f.elements['v'+j].value=a.value??''
    f.elements['u'+j].value=a.unit
   })
  }
  ready.then(()=>{if(f.isConnected){
   f.querySelector('#ownedWeapons').innerHTML=options(catalogRows(weapons))
   f.querySelector('#ownedAttrs').innerHTML=options(catalogRows(attrs))
  }})
  f.querySelector('button[type=button]').onclick=()=>dialog.close()
  f.onsubmit=e=>{
   e.preventDefault()
   const v=Object.fromEntries(new FormData(f)),w=lookup(weapons,v.weapon.trim()),rows=[]
   for(let i=1;i<=4;i++){
    const name=v['s'+i].trim(),dir=v['p'+i],val=v['v'+i]
    if(!name&&!dir&&!val)continue
    if(!name||!dir||val===''){msg.textContent='请补全每条属性的名称、正负方向和数值';return}
    const a=lookup(attrs,name)
    const slug=a?.slug||name,previous=existing?.attributes.find(x=>x.url_name?x.url_name===slug:x.name===name)
    rows.push({url_name:slug,label:a?.zh||previous?.name||name,positive:dir==='+',value:Number(val),unit:v['u'+i]})
   }
   if(!rows.length){msg.textContent='请至少填写一个已知词条';return}
   const slug=w?.slug||v.weapon.trim(),sameWeapon=existing&&(existing.weapon_url_name?existing.weapon_url_name===slug:existing.weapon_name===v.weapon.trim())
   const c=ownedRivenData.card({weapon_name:w?.zh||(sameWeapon?existing.weapon_name:'')||v.weapon.trim(),weapon_url_name:slug,name:v.affix.trim(),attributes:rows,
    riven_type:v.type||w?.riven_type||'',mod_rank:v.rank===''?null:Number(v.rank),disposition:v.disposition===''?null:Number(v.disposition),variant:v.variant.trim()})
   if(!c){msg.textContent='请核对紫卡名称与词条';return}
   try{save(c);dialog.close()}catch(e){msg.textContent=e.message}
  }
  dialog.showModal()
 }
 return {open}
})()
