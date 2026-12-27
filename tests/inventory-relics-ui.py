"""Offline regression: open the real Inventory > Relics entry point with a synthetic snapshot."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

with sync_playwright() as p:
    exe = os.environ.get('AA_UI_CHROMIUM')
    browser = p.chromium.launch(headless=True, **({'executable_path':exe, 'args':['--no-sandbox']} if exe else {'channel':'msedge'}))
    page = browser.new_page(viewport={'width':1280, 'height':840})
    page.route('https://**/*', lambda route: route.abort())
    page.add_init_script("""window.__TAURI__={event:{listen:async()=>()=>{}},core:{invoke:async(cmd)=>{
      if(cmd==='market_fetch_batch')return {ok:false,status:503,error:'offline'}
      if(cmd==='model_status')return {worker:{state:'ready'}}
      return {}
    }}}""")
    page.goto((Path(__file__).resolve().parents[1]/'ui/index.html').as_uri())
    page.evaluate("""()=>{
      acceptStock({source:'手动导入',updated:1000,items:[{name:'Lith A1 Radiant',category:'relics',count:3}]})
      const items={}
      for(const [name,price,source] of [['Akstiletto Prime Blueprint',17,'wm_ducats'],['Braton Prime Barrel',88,'warframe_market_live_legacy']]){
        const id=Object.keys(wmItems).find(k=>wmItems[k][2]===rewardCatalog[name].slug)
        items[MarketHistory.buildVariantKey(id)]={estimate:{price,source,observedAt:Date.now()}}
      }
      wmMarket.store.loadSnapshot({estimates:{items}})
    }""")
    page.click('#nav [data-go="1"]')
    page.locator('#stockTabs').get_by_role('button',name='遗物',exact=True).click()
    q=page.locator('#stockQuery')
    total=page.locator('#stockTotal')
    full=total.inner_text()
    q.fill('史提托双枪 Prime 枪管')
    expected=page.evaluate("Object.keys(masteryData.relics).filter(k=>'Akstiletto Prime Barrel' in masteryData.relics[k]).sort()")
    expect(total).to_have_text(f'{len(expected)} 项')
    result=[]
    while True:
        result+=page.locator('[data-relic]').evaluate_all('els=>els.map(e=>e.dataset.relic)')
        if page.locator('#stockNext').is_disabled(): break
        page.click('#stockNext')
    assert sorted(result)==expected
    q.fill('AKSTILETTO PRIME BARREL')
    expect(total).to_have_text(f'{len(expected)} 项')
    q.fill('Lith A1 Radiant')
    card=page.get_by_role('button',name='查看 古纪 A1 光辉 的掉落与价格')
    card.focus()
    page.keyboard.press('Enter')
    dialog=page.get_by_role('dialog',name='古纪 A1 光辉')
    expect(dialog.locator('tbody tr')).to_have_count(6)
    expect(dialog.get_by_role('row',name='Akstiletto Prime Blueprint',exact=False)).to_contain_text('10%')
    expect(dialog.get_by_role('row',name='Akstiletto Prime Blueprint',exact=False)).to_contain_text('17 白金')
    expect(dialog.get_by_role('row',name='Braton Prime Barrel',exact=False)).to_contain_text('旧价参考：88 白金')
    expect(dialog.get_by_role('row',name='Forma Blueprint',exact=False)).to_contain_text('不可交易')
    expect(dialog.get_by_role('row',name='Vasto Prime Receiver',exact=False)).to_contain_text('暂无行情')
    page.evaluate('window.refreshStockPrices()')
    page.keyboard.press('Escape')
    expect(card).to_be_focused()
    q.fill('Lith A1 Intact')
    page.locator('[data-relic]').click()
    dialog=page.get_by_role('dialog',name='古纪 A1 完整')
    expect(dialog.get_by_role('row',name='Akstiletto Prime Blueprint',exact=False)).to_contain_text('2%')
    dialog.get_by_role('button',name='关闭遗物详情').click()
    q.fill('史提托双枪 Prime 蓝图')
    page.select_option('#stockOwned',label='已拥有')
    expect(total).to_have_text('1 项')
    expect(page.locator('[data-relic]')).to_have_attribute('data-relic','Lith A1 Radiant')
    page.select_option('#stockOwned',label='全部物品')
    q.fill('不存在的掉落')
    expect(page.locator('#stockEmpty')).to_be_visible()
    q.fill('Lith Relic')
    page.locator('[data-relic="Lith Relic"]').click()
    expect(page.locator('#stockRelicBody')).to_have_text('此遗物暂无掉落数据。')
    page.keyboard.press('Escape')
    q.fill('')
    expect(total).to_have_text(full)
    # Reopen with a due public batch, then switch refinement before the response.
    # The second dialog shares the single request and alone receives its completion.
    page.evaluate("""()=>{
      const previous=window.__TAURI__.core.invoke
      window.batchCalls=[]
      window.__TAURI__.core.invoke=async(cmd,args)=>{
       if(cmd!=='market_fetch_batch')return previous(cmd,args)
       batchCalls.push(args.source)
       if(args.source!=='ducats')return {ok:false,status:404}
       return new Promise(resolve=>{window.finishDucats=()=>{
        const item=Object.keys(wmItems).find(k=>wmItems[k][2]===rewardCatalog['Vasto Prime Receiver'].slug)
        resolve({ok:true,body:JSON.stringify({payload:{previous_day:[{item,datetime:new Date().toISOString(),median:27,volume:30}]}})})
       }})
      }
      wmMarket.store.loadSnapshot({metadata:{ducats:{retryAfter:0,fetchedAt:0,status:'idle'},relicsRun:{retryAfter:0,status:'idle'}}})
    }""")
    q.fill('Lith A1 Radiant')
    page.locator('[data-relic]').click()
    expect(page.locator('#stockRelicStatus')).to_contain_text('正在检查')
    page.keyboard.press('Escape')
    q.fill('Lith A1 Intact')
    page.locator('[data-relic]').click()
    expect(page.locator('#stockRelicStatus')).to_contain_text('正在检查')
    page.evaluate('finishDucats()')
    dialog=page.get_by_role('dialog',name='古纪 A1 完整')
    expect(dialog.get_by_role('row',name='Vasto Prime Receiver',exact=False)).to_contain_text('27 白金')
    expect(dialog.get_by_role('row',name='Akstiletto Prime Blueprint',exact=False)).to_contain_text('2%')
    expect(page.locator('#stockRelicStatus')).to_have_text('')
    assert page.evaluate("batchCalls.filter(x=>x==='ducats').length")==1
    browser.close()
