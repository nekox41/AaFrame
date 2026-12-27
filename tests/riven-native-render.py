"""Offline actual Riven page smoke for the Rust shared fixture.

Run with CHROME_BIN pointing at Chromium or use Playwright's installed engine.
No live APIs, games or accounts are available to this test.
"""
import ast
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
tree = ast.parse((root / "tests/ui-issues.py").read_text(encoding="utf-8"))
bridge = next(ast.literal_eval(n.value) for n in tree.body if
              isinstance(n, ast.Assign) and any(getattr(t, "id", "") == "bridge" for t in n.targets))
fixture = json.loads((root / "tests/fixtures/riven-malformed-public.json").read_text(encoding="utf-8"))
wrapper = """
(() => {
 const old=window.__TAURI__.core.invoke;
 window.__TAURI__.core.invoke=async (cmd,args={})=>{
  if(cmd==='wm_account'){
   if(args.action==='rivenItems')return {rows:[{slug:'sample',en:'Test Rifle',zh:'测试步枪',riven_type:'rifle'}]};
   if(args.action==='rivenAttrs')return {rows:[{slug:'critical_chance',en:'CC',zh:'暴击率'},{slug:'critical_damage',en:'CD',zh:'暴击伤害'}]};
   if(args.action==='rivenSearch')return window.rivenReply;
   return {connected:false};
  }
  return old(cmd,args);
 };
 window.rivenReply=REPLY;
})();
""".replace("REPLY", json.dumps(fixture["expected"], ensure_ascii=False))
with sync_playwright() as p:
    kwargs = {"headless": True}
    if os.environ.get("CHROME_BIN"):
        kwargs["executable_path"] = os.environ["CHROME_BIN"]
    browser = p.chromium.launch(**kwargs)
    page = browser.new_page(viewport={"width": 1280, "height": 840})
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith("file:") else route.abort())
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.add_init_script(bridge + ";\n" + wrapper)
    page.goto((root/"ui/index.html").as_uri())
    page.evaluate("go(13)")
    weapon = page.locator("[name=weapon]")
    weapon.fill("Test Rifle")
    weapon.press("Tab")
    search = page.locator("#rvFilters button.pink")
    assert page.locator('.rvPoles svg').count()==3
    for pole, box in [('madurai','16.267 16.491'), ('vazarin','13.546 16.345'), ('naramon','18 18')]:
        icon = page.locator(f'.rvPoles input[value="{pole}"] + span svg')
        assert icon.get_attribute('viewBox') == '0 0 ' + box
        assert icon.get_attribute('stroke') == 'none'
        assert icon.locator('path').get_attribute('d').count('M') == (2 if pole == 'vazarin' else 1)
    page.locator('input[name=pol][value=madurai]').check()
    assert page.evaluate("new FormData(document.querySelector('#rvFilters form')).get('pol')")=='madurai'
    page.locator('input[name=pol][value=""]').check()
    search.click()
    page.wait_for_function("document.querySelectorAll('.rvGrid section').length===1")
    assert page.locator(".rvGrid section").count() == 1
    assert not errors, errors
    assert page.locator('.rvCard .rvTitle .rvGrade').count()==0
    assert page.locator('.rvCard .rvMeta>span').count()==4
    assert page.locator('.rvStats .rvPlus').count()==2
    assert '正 ·' not in page.locator('.rvCard').inner_text()
    # Provider error must not be silently labelled an empty market.
    page.evaluate("window.rivenReply={error:'紫卡数据暂不可用'}")
    search.click()
    page.wait_for_function("document.querySelector('#riven p').textContent==='紫卡数据暂不可用'")
    assert page.locator(".rvGrid section").count() == 0
    assert not errors, errors
    browser.close()
    print("PASS actual Riven page go(13): shared sanitized response / error with zero pageerrors")
