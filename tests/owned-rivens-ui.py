"""Offline smoke through the actual '我的紫卡' navigation. No account, game or network."""
import ast, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
tree=ast.parse((root/'tests/ui-issues.py').read_text(encoding='utf-8'))
bridge=next(ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and any(getattr(t,'id','')=='bridge' for t in n.targets))
card=dict(weapon_url_name='demo',weapon_name='布莱顿',weapon='/Lotus/Weapons/Tenno/Rifle/Rifle',category='riven_card',re_rolls=42,mastery_level=12,polarity='naramon',name='Visi-test',riven_type='rifle',mod_rank=8,disposition=1,variant='基础型',attributes=[
 dict(url_name='critical_chance',label='暴击几率',value=148.49,roll=0.5,positive=True,unit='%'),dict(url_name='multishot',label='多重射击',value=89.1,roll=0.5,positive=True,unit='%')])
def listing(item):
    return {'item':item,'starting_price':20,'buyout_price':45}
mock="""
const orig=window.__TAURI__.core.invoke;
window.__TAURI__.core.invoke=async(cmd,args={})=>{
 if(cmd==='wm_account'&&args.action==='rivenItems')return {rows:[{slug:'demo',en:'Braton',zh:'布莱顿'}]};
 if(cmd==='wm_account'&&args.action==='rivenAttrs')return {rows:[]};
 if(cmd==='wm_account'&&args.action==='rivenSearch'){window.lastQuery=args.change;return window.reply}
 return orig(cmd,args);
};
"""
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=os.getenv('CHROME_BIN'))
    page=browser.new_page(viewport={'width':850,'height':590})
    page.route('**/*',lambda r:r.continue_() if r.request.url.startswith('file:') else r.abort())
    errors=[]
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.add_init_script(bridge+';\n'+mock)
    page.goto((root/'ui/index.html').as_uri())
    page.evaluate("acceptStock({source:'手动导入',updated:1000,items:[{category:'rivens',name:'RawRifleRandomMod',count:7}]})")
    page.locator('#nav [data-go="8"]').click()
    scope=page.locator('#ownedRivens')
    expect(scope).to_contain_text('暂无数据')
    expect(scope.locator('[data-cards] section,input[type=file],[data-entry],[data-import]')).to_have_count(0)
    page.evaluate("localStorage.setItem('aa.ownedRivens.manual.v1',JSON.stringify([{}]))")
    page.evaluate("items=>acceptStock({source:'手动导入',updated:1000,items})",[card])
    expect(scope.locator('[data-cards] section')).to_have_count(0)
    page.evaluate("items=>acceptStock({source:'游戏内存',updated:2000,items})",[card,dict(card,name='Other Affix')])
    rows=scope.locator('[data-cards] section');expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text('布莱顿 Visi-test')
    expect(rows.first).to_contain_text('+148.49%')
    expect(rows.first.locator('.rvGrade')).to_have_text(['B','B'])
    scope.get_by_role('searchbox').fill('Visi');expect(rows).to_have_count(1)
    compare=rows.first.get_by_role('button',name='查询 WM 同词条紫卡')
    page.evaluate('(x)=>window.reply=x',{'rows':[listing(card),listing(dict(card,name='Wrong extra',attributes=card['attributes']+[dict(url_name='zoom',positive=False,value=-1)]))]})
    compare.focus();page.keyboard.press('Enter')
    dlg=scope.get_by_role('dialog')
    expect(dlg.locator('section')).to_have_count(1);expect(dlg.locator('.rvPrice')).to_contain_text('45')
    assert page.evaluate('window.lastQuery')==dict(weapon_url_name='demo',positive_stats=['critical_chance','multishot'],negative_stats='',sort_by='price_asc')
    page.keyboard.press('Escape');expect(dlg).not_to_be_visible()
    for reply,msg in [({'rows':[]},'未返回'),({'error':'离线'},'离线')]:
        page.evaluate('(x)=>window.reply=x',reply);compare.click();expect(dlg).to_contain_text(msg);page.keyboard.press('Escape')
    expect(rows.first.locator('.rvMeta>span')).to_have_count(4)
    expect(rows.first.locator('.rvMeta')).to_contain_text('42')
    expect(rows.first.locator('.rvMeta [role=img]')).to_have_attribute('aria-label','极性 naramon')
    expect(rows.first.locator('.rvTitle .rvGrade')).to_have_count(0)
    page.evaluate("acceptStock({source:'游戏内存',updated:3000,items:[{name:'RawRifleRandomMod',count:9,category:'rivens'}]})")
    expect(rows).to_have_count(0)
    expect(scope).to_contain_text('暂无数据')
    assert not errors,errors
    browser.close()
    print('PASS synced-only cards, empty state, grades, search and public comparison')
