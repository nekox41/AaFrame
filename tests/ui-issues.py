"""Offline Windows UI regression. Run with Python Playwright and installed Edge."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

ui = Path(__file__).resolve().parents[1] / 'ui'
bridge = """
window.listeners={}
window.__TAURI__={
 event:{listen:(name,fn)=>listeners[name]=fn},
 core:{invoke:async(cmd,args)=>{
  if(cmd==='wm_price')throw Error('wm_price should not be called')
  if(cmd==='market_cache_load'){
   try{return JSON.parse(localStorage.getItem('__mockMarketCache'))||{ok:true,metadata:{},estimates:{version:1,items:{}}}}
   catch{return {ok:true,metadata:{},estimates:{version:1,items:{}}}}
  }
  if(cmd==='market_cache_save'){
   const prior=JSON.parse(localStorage.getItem('__mockMarketCache')||'{}')
   localStorage.setItem('__mockMarketCache',JSON.stringify({ok:true,metadata:args.metadata??prior.metadata,estimates:args.estimates??prior.estimates}))
   return {ok:true}
  }
  if(cmd==='market_fetch_batch'){
   (window.batches??=[]).push(args.source)
   if(window.offline)return {ok:false,status:0,error:'offline'}
   if(!window.ready)return new Promise(resolve=>window.resumePrice=resolve)
   if(args.source==='ducats')return {ok:true,fetchedAt:Date.now(),body:JSON.stringify({payload:{previous_day:[{item:'54a73e65e779893a797fff50',datetime:new Date().toISOString(),median:8,volume:20}]}})}
   return {ok:false,status:404}
  }
  if(cmd==='inventory')return {saved:false}
  if(cmd==='recognize')return new Promise((resolve,reject)=>Object.assign(window,{resolve,reject}))
  if(cmd==='model_status')return {worker:{state:'ready'}}
  return {}
 }}
}
"""
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, **({'executable_path':os.environ['CHROME_BIN']} if os.getenv('CHROME_BIN') else {'channel':'msedge'}))
    page = browser.new_page(viewport={'width':850,'height':590})
    page.set_default_timeout(3500)
    page.route('https://**/*', lambda route: route.abort())
    page.add_init_script(bridge)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.goto((ui/'index.html').as_uri())
    key = page.keyboard.press
    query = page.locator('#search')
    def search(text):
        key('Control+k')
        query.fill(text)
    search('库存')
    key('Enter')
    assert page.is_visible('#stockFile')
    page.click('#stockFile')
    assert page.is_disabled('#riskAccepted') and page.is_disabled('#chooseStock')
    key('Escape')
    page.evaluate('go(6)')
    assert page.inner_text('#roundState') == '未触发'
    page.evaluate('void listeners.reward({payload:1})')
    assert '识别中' in page.inner_text('#roundState')
    page.evaluate("reject('截图不可用')")
    page.evaluate('go(0);go(6)')
    assert '截图不可用 · 不计入记录' in page.inner_text('#roundState')
    assert page.locator('#roundList tr').count() == 0
    page.click('#roundDiag')
    assert page.is_visible('#modelDialog')
    key('Escape')
    page.evaluate('void listeners.reward({payload:2})')
    page.evaluate("resolve({replacements:['A','B','C','D']})")
    assert '识别成功' in page.inner_text('#roundState')
    assert page.locator('#roundList tr').count() == 1

    def check_filters():
        for width,height in ((850,590),(1280,840)):
            page.set_viewport_size({'width':width,'height':height})
            for theme in ('light','dark'):
                page.evaluate('applyTheme',theme)
                assert page.evaluate("""() => ['rewardSearch','gradeFilter','typeFilter','pickFilter','currency','lowPrice','highPrice'].every(id=>{
                 const el=$(id),r=el.getBoundingClientRect()
                 return document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===el
                })""")
                assert page.locator('#roundList tr').first.bounding_box()['y'] < height
    check_filters()
    page.evaluate('window.offline=true;resumePrice({ok:false,status:0,error:"offline"})')
    check_filters()
    assert page.locator('#rounds #auto, #rounds #rewardGoal, #rounds #priceDock').count()==0
    search('行情诊断')
    key('Enter')
    assert page.inner_text('#title')=='设置'
    page.wait_for_function("document.getElementById('priceTitle').textContent.includes('更新异常')")
    assert '请求未完成' in page.get_attribute('#marketSources [data-state=error]','title')
    assert page.locator('#marketHealth[data-state=warn]').count()==1
    assert page.locator('#settings details,#settings summary,#compactLayout').count()==0
    assert page.evaluate("Array.from(document.querySelectorAll('#settings>article')).every((el,i,a)=>!i||el.getBoundingClientRect().top>=a[i-1].getBoundingClientRect().bottom)")
    assert page.evaluate("new Set(Array.from(document.querySelectorAll('[data-palette]'),el=>el.getBoundingClientRect().y)).size===1")
    assert page.is_visible('#auto') and page.is_visible('#rewardGoal')
    page.select_option('#rewardGoal','ducats')
    page.uncheck('#auto')
    page.evaluate('localStorage.compact="true"')
    page.evaluate('window.offline=false;window.ready=true')
    assert page.evaluate('batches')==['relics_run']
    assert page.locator('#refreshParts').text_content()==''
    page.evaluate('go(6)')
    page.click('#refreshParts')
    page.wait_for_function("document.getElementById('refreshParts').dataset.result==='ok'")
    page.evaluate('go(15)')
    page.wait_for_function("document.getElementById('priceTitle').textContent.includes('缓存 1 件') && !document.getElementById('priceOffline').disabled")
    assert page.evaluate('batches')==['relics_run','ducats']
    page.click('#priceOffline')
    page.wait_for_function("document.querySelector('#marketSources [data-state=error]')?.title.includes('归档尚未发布')")
    assert '归档尚未发布' in page.get_attribute('#marketSources [data-state=error]','title')
    page.evaluate('go(6)')
    check_filters()
    page.reload()
    page.locator('#nav [data-go="15"]').click()
    assert not page.is_checked('#auto') and page.input_value('#rewardGoal')=='ducats'
    assert not page.evaluate("document.body.classList.contains('compact')")
    page.wait_for_function("document.getElementById('priceTitle').textContent.includes('缓存 1 件')")
    page.click('#marketLog')
    assert 'HTTP 404' in page.inner_text('#marketJournal')
    key('Escape')
    # Metadata-only save must not drop the last good estimates on an all-error attempt.
    page.evaluate('window.offline=true')
    page.click('#settingsParts')
    page.wait_for_function("document.getElementById('settingsParts').dataset.result==='error'")
    assert page.evaluate('batches')==['ducats']
    assert '缓存 1 件' in page.inner_text('#priceTitle')
    page.reload()
    page.locator('#nav [data-go="15"]').click()
    page.wait_for_function("document.getElementById('priceTitle').textContent.includes('更新异常')")
    assert '缓存 1 件' in page.inner_text('#priceTitle')
    page.click('#settingsNotify'); assert page.is_visible('#notifyCenter'); key('Escape')
    page.check('#auto')
    page.evaluate('go(6)')
    check_filters()
    page.evaluate("acceptStock({source:'手动导入',updated:1000,items:[{category:'misc',name:'测试资源',count:7}]})")
    assert '手动导入' in page.inner_text('#stockStatus')
    assert '1970' in page.get_attribute('#stockStatus','title')
    page.evaluate("acceptStock({...stock.snapshot,source:'游戏内存'})")
    assert '游戏内存' in page.inner_text('#stockStatus')
    page.focus('#theme')
    search('规划')
    key('ArrowUp')
    assert query.get_attribute('aria-activedescendant') == 'search-option-1'
    key('ArrowDown')
    key('ArrowDown')
    assert page.inner_text('#results [aria-selected=true]') == '铸造规划'
    key('Enter')
    assert page.inner_text('#title') == '铸造规划'
    assert page.evaluate("document.activeElement.id") == 'theme'
    search('规划')
    key('ArrowDown')
    query.fill('不存在的功能')
    key('ArrowDown')
    key('Enter')
    assert not query.get_attribute('aria-activedescendant')
    query.fill('规划')
    assert query.get_attribute('aria-activedescendant') == 'search-option-0'
    key('Escape')
    assert page.is_hidden('#results') and page.evaluate("document.activeElement.id") == 'theme'
    for gone in ['遗物规划','配装与 MOD','MOD 与赋能库存']:
        search(gone)
        assert not page.locator('#results [data-go]').count()
        key('Escape')
    for name in ['紫卡管理','我的紫卡']:
        search(name)
        key('Enter')
        assert page.inner_text('#title') == '我的紫卡'
    search('测试资')
    page.click('[data-stock-result]')
    assert page.input_value('#stockQuery') == '测试资源'
    assert '测试资源' in page.inner_text('#stockGrid')
    page.evaluate('go(7)')
    market = page.locator('#wmFind')
    market.fill('prime')
    key('ArrowDown')
    assert page.locator('#wmHits button').nth(1).evaluate("el=>el.classList.contains('focus')")
    key('Escape')
    assert page.is_hidden('#wmHits')
    # Upgrading a populated cache must not trigger another automatic archive request.
    page.evaluate("""() => {
      const saved=JSON.parse(localStorage.__mockMarketCache)
      saved.metadata.relicsRun={status:'error',code:'network_error',observedDate:'2026-12-25',
        fetchedAt:Date.now()-10000,retryAfter:Date.now()+60000,itemCount:1}
      saved.metadata.ducats.status='ok'
      localStorage.__mockMarketCache=JSON.stringify(saved)
    }""")
    page.reload()
    page.locator('#nav [data-go="15"]').click()
    page.wait_for_function("document.getElementById('marketHealth').textContent==='正常'")
    assert page.evaluate('window.batches || []') == []
    page.click('#priceOffline')
    page.wait_for_function('!!window.resumePrice')
    page.evaluate("resumePrice({ok:false,status:0,kind:'tls_error',elapsedMs:31,bytes:0})")
    page.wait_for_function("document.getElementById('marketJournal').textContent.includes('TLS 握手失败')")
    assert '31 ms' in page.text_content('#marketJournal')
    assert page.evaluate('batches') == ['relics_run']
    page.goto((ui/'overlay.html').as_uri())
    for width in (740,972,1296):
        page.set_viewport_size({'width':width,'height':156})
        for goal in ('plat','ducats'):
            page.evaluate("""goal=>{
             localStorage.rewardGoal=goal
             listeners.cards({payload:{id:1,labels:['甲','乙'.repeat(45),'丙','丁'].map((title,i)=>({
              reward:true,title,grade:['金','银','铜','银'][i],plat:[92,3,92,null][i],ducats:[45,100,15,15][i],
              bestPlat:i===0||i===2,tiePlat:true,bestDucats:i===1
             }))}})
            }""",goal)
            assert page.locator('strong').all_text_contents() == ['甲','乙'*45,'丙','丁']
            assert page.locator('.metric:first-child b').first.inner_text() == ('92' if goal=='plat' else '45')
            assert page.evaluate("""new Set(Array.from(document.querySelectorAll('.metric:first-child b'),b=>b.getBoundingClientRect().y)).size===1""")
            body = page.inner_text('body')
            assert all(s in body for s in ['白金并列最高','杜卡德最高','—'])
            assert '暂无报价' not in body
    assert not errors, errors
    browser.close()
    print('Offline UI regression passed')
