"""Offline overview interaction regression. Run with Playwright; CHROME_BIN is optional."""
import os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root = Path(__file__).resolve().parents[1]
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.getenv("CHROME_BIN"))
    page = browser.new_page(viewport={"width": 1282, "height": 872})
    page.route("**/*", lambda r: r.continue_() if r.request.url.startswith("file:") else r.abort())
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script("""
      const now=Date.now(), end=now+3600000
      const m=(id,tier,type,extra={})=>({_id:{$oid:id},Node:'Test'+id,Modifier:'VoidT'+tier,
       MissionType:'MT_'+type,Activation:now-100,Expiry:end,...extra})
      const data={Time:Math.floor(now/1000),SyndicateMissions:[],ActiveMissions:[
       m('a',1,'CAPTURE'),m('b',2,'CAPTURE'),m('c',1,'SURVIVAL'),
       m('s',1,'DEFENSE',{Hard:true})],VoidStorms:[m('v',4,'RAILJACK')]}
      localStorage.setItem('aa.world',JSON.stringify(data))
    """)
    page.goto((root/"ui/index.html").as_uri())
    sections = page.locator("#sections button")
    expect(sections).to_have_text(["赏金任务","每周科研","阿耶赏金","虚空裂缝"])
    sections.last.click()
    modes = page.get_by_role("group", name="裂缝模式").get_by_role("button")
    expect(modes).to_have_text(["普通裂缝","钢铁裂缝","九重天"])
    era, task = (page.get_by_role("combobox", name=s) for s in ("筛选裂缝等级","筛选任务类型"))
    count, rows = page.locator("#fissureCount"), page.locator(".riftList > div")
    expect(count).to_have_text("3 个裂缝")
    era.select_option("古纪")
    task.select_option("捕获")
    expect(rows).to_have_count(1)
    expect(rows.first).to_contain_text("Testa")
    modes.nth(1).click()
    expect(modes.nth(1)).to_have_attribute("aria-pressed","true")
    expect(task).to_have_value("")  # invalid mission type for steel
    expect(rows.first).to_contain_text("Tests")
    modes.nth(2).click()
    expect(count).to_have_text("0 个裂缝")
    expect(page.locator(".riftList")).to_have_text("暂无匹配的裂缝")
    era.select_option("")
    expect(count).to_have_text("1 个裂缝")
    expect(rows.first).to_contain_text("Testv")
    for width in (1282, 1024, 850):
        page.set_viewport_size({"width":width,"height":872})
        for el in (modes.first, modes.last, era, task):
            assert el.evaluate("""e=>{const r=e.getBoundingClientRect();
              return r.left>=0 && r.right<=innerWidth &&
               document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}""")
        if width==1282:
            first,last=modes.last.bounding_box(),era.bounding_box()
            assert first["x"]+first["width"]<=last["x"] and abs(first["y"]-last["y"])<8
    for i in range(3):
        sections.nth(i).click()
        expect(page.locator("#fissureFilters")).to_be_hidden()
        expect(page.locator("#jobs")).to_be_visible()
    sections.last.click()
    expect(modes.last).to_have_attribute("aria-pressed","true")
    expect(rows.first).to_contain_text("Testv")
    assert not errors, errors
    browser.close()
