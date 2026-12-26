"""Offline stale-price overlay regression. Requires Playwright and Edge or explicit Chromium."""
from pathlib import Path
import os
from playwright.sync_api import sync_playwright

ui = Path(__file__).resolve().parents[1] / 'ui'
with sync_playwright() as p:
    executable = os.environ.get('AA_UI_CHROMIUM')
    launch = {'executable_path': executable, 'args': ['--no-sandbox']} if executable else {'channel': 'msedge'}
    browser = p.chromium.launch(headless=True, **launch)
    page = browser.new_page(viewport={'width': 740, 'height': 156})
    page.route('https://**/*', lambda route: route.abort())
    # Exercise the real desk, cache, inventory renderer and persisted reward path.
    page.set_viewport_size({'width': 1280, 'height': 840})
    page.add_init_script("""window.listeners={};window.__TAURI__={event:{listen:(n,f)=>listeners[n]=f},core:{}}
    window.__TAURI__.core.invoke=async(cmd,args)=>{
     if(cmd==='market_cache_load')return {ok:true,metadata:{},estimates:{items:{}}}
     if(cmd==='market_fetch_batch')return {ok:false,status:503,error:'offline'}
     if(cmd==='inventory')return {saved:false}
     if(cmd==='recognize')return {replacements:['Alternox Prime Barrel','Zhuge Prime String']}
     if(cmd==='model_status')return {worker:{state:'ready'}}
     return {}
    }
    if(location.pathname.endsWith('index.html'))localStorage.setItem('relicRounds.v1',JSON.stringify([
     {time:1000, keys:['Alternox Prime Barrel'], names:['Alternox Prime Barrel'],pick:0,
      market:[20],priceSnapshots:[{price:20,priceSource:'wm_ducats',observedAt:1000}]}
    ]))""")
    page.goto((ui/'index.html').as_uri())
    page.wait_for_function("typeof wmMarket!=='undefined' && typeof window.recordRound==='function'")
    page.evaluate("""()=>{
     const items={}
     for(const [name,price,source,observedAt] of [
       ['Alternox Prime Barrel',50,'warframe_market_live_legacy',Date.UTC(2026,10,21)],
       ['Zhuge Prime String',8,'wm_ducats',Date.now()]
     ]){
      const id=Object.keys(wmItems).find(k=>wmItems[k][2]===rewardCatalog[name].slug)
      items[MarketHistory.buildVariantKey(id)]={estimate:{price,source,observedAt}}
     }
     wmMarket.store.loadSnapshot({estimates:{items}})
     acceptStock({source:'手动导入',updated:1000,items:[{name:'Alternox Prime Barrel',category:'misc',count:7}]})
    }""")
    page.keyboard.press('Control+k')
    page.locator('#search').fill('Alternox Prime Barrel')
    page.click('[data-stock-result]')
    tile = page.locator('.stockTile').first
    assert all(s in tile.inner_text() for s in ('— 白金', '旧价参考'))
    assert all(s in tile.get_attribute('title') for s in ('50 白金', '2026'))
    page.evaluate("go(6);void listeners.reward({payload:42})")
    page.wait_for_function("JSON.parse(localStorage.getItem('relicRounds.v1')).length===2")
    rounds = page.evaluate("JSON.parse(localStorage.getItem('relicRounds.v1'))")
    assert rounds[0]['priceSnapshots'][0]['price'] is None and rounds[0]['market'] == [None,8]
    assert '50 白金' in rounds[0]['quotes'][0]['history']
    assert rounds[0]['quotes'][0]['updated'] and rounds[1]['market'] == [20]
    assert rounds[1]['priceSnapshots'][0]['price'] == 20
    page.goto((ui/'overlay.html').as_uri())
    for width in (740, 972, 1296):
        page.set_viewport_size({'width': width, 'height': 156})
        for theme in ('light', 'dark'):
            page.evaluate("theme=>{localStorage.setItem('aa.theme',theme);applyTheme(theme)}", theme)
            for goal in ('plat', 'ducats'):
                page.evaluate("""goal=>{localStorage.rewardGoal=goal;listeners.cards({payload:{id:1,labels:[
                  {reward:true,title:'A',plat:null,referencePlat:50,referenceObservedAt:Date.UTC(2026,10,21),ducats:100,bestDucats:true},
                  {reward:true,title:'B',plat:8,bestPlat:true,tiePlat:true,knownOnlyPlat:true,ducats:15},
                  {reward:true,title:'C',plat:8,bestPlat:true,tiePlat:true,knownOnlyPlat:true,ducats:45},
                  {reward:true,title:'D',plat:null,ducats:15}
                ]}})}""", goal)
                old = page.locator('section').nth(0).locator('.metric.reference')
                assert old.count() == 1
                assert all(s in old.inner_text() for s in ('白金旧参考', '2026', '50'))
                assert not old.evaluate("el=>el.classList.contains('best')")
                assert page.locator('section').nth(0).locator('.best').inner_text().startswith('杜卡德最高')
                assert page.get_by_text('白金已知并列最高').count() == 2
                assert page.locator('section').nth(3).locator('b').all_text_contents().count('—') == 1
                assert page.evaluate("""() => Array.from(document.querySelectorAll('.metric.reference, .metric.best'))
                   .every(e=>e.scrollWidth<=e.clientWidth+1&&e.scrollHeight<=e.clientHeight+1)""")
    browser.close()
    print('reference overlay: all 12 width/theme/goal combinations pass')
