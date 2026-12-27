"""Offline smoke through the actual '我的紫卡' navigation. No account, game or network."""
import ast, json, os
from pathlib import Path
from playwright.sync_api import sync_playwright, expect

root=Path(__file__).resolve().parents[1]
tree=ast.parse((root/'tests/ui-issues.py').read_text(encoding='utf-8'))
bridge=next(ast.literal_eval(n.value) for n in tree.body if isinstance(n,ast.Assign) and any(getattr(t,'id','')=='bridge' for t in n.targets))
card=dict(weapon_url_name='demo',weapon_name='测试步枪',name='Visi-test',riven_type='rifle',mod_rank=8,disposition=1,variant='基础型',attributes=[
 dict(url_name='critical_chance',label='暴击几率',value=148.49,positive=True,unit='%'),dict(url_name='multishot',label='多重射击',value=89.1,positive=True,unit='%')])
def listing(item):
    return {'item':item,'starting_price':20,'buyout_price':45}
mock="""
const orig=window.__TAURI__.core.invoke;
window.__TAURI__.core.invoke=async(cmd,args={})=>{
 if(cmd==='wm_account'&&['rivenItems','rivenAttrs'].includes(args.action))return {rows:[]};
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
    expect(scope.locator('[data-counts]')).to_contain_text('RawRifleRandomMod × 7')
    expect(scope.locator('[data-cards] section')).to_have_count(0)
    f=scope.locator('input[type=file]')
    f.set_input_files({'name':'sample.json','mimeType':'application/json','buffer':json.dumps({'rivens':[card,dict(card,name='Other Affix')]}).encode()})
    rows=scope.locator('[data-cards] section');expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text('测试步枪 · Visi-test')
    expect(rows.first).to_contain_text('+148.49%')
    expect(rows.first.locator('.rvGrade')).to_have_text(['B','B'])
    scope.get_by_role('searchbox').fill('Visi');expect(rows).to_have_count(1)
    compare=rows.first.get_by_role('button',name='查询 WM 同词条紫卡')
    page.evaluate('(x)=>window.reply=x',{'rows':[listing(card),listing(dict(card,name='Wrong extra',attributes=card['attributes']+[dict(url_name='zoom',positive=False,value=-1)]))]})
    compare.focus();page.keyboard.press('Enter')
    dlg=scope.get_by_role('dialog')
    expect(dlg.locator('section')).to_have_count(1);expect(dlg).to_contain_text('45 白金')
    assert page.evaluate('window.lastQuery')==dict(weapon_url_name='demo',positive_stats=['critical_chance','multishot'],negative_stats='',sort_by='price_asc')
    page.keyboard.press('Escape');expect(dlg).not_to_be_visible()
    for reply,msg in [({'rows':[]},'未返回'),({'error':'离线'},'离线')]:
        page.evaluate('(x)=>window.reply=x',reply);compare.click();expect(dlg).to_contain_text(msg);page.keyboard.press('Escape')
    f.set_input_files({'name':'bad.json','mimeType':'application/json','buffer':b'{}'})
    expect(scope).to_contain_text('需要包含');expect(rows).to_have_count(1)
    page.evaluate("acceptStock({source:'手动导入',updated:2000,items:[{category:'rivens',name:'RawRifleRandomMod',count:9}]})")
    expect(rows).to_have_count(2)
    page.reload()
    page.evaluate("acceptStock({source:'手动导入',updated:3000,items:[{category:'rivens',name:'RawRifleRandomMod',count:9}]})")
    page.locator('#nav [data-go="8"]').click()
    expect(rows).to_have_count(2)
    expect(rows.first).to_contain_text('暴击几率')
    expect(rows.first).to_contain_text('手动维护（非同步）')
    rows.first.get_by_role('button',name='修改').click()
    editor=scope.get_by_role('dialog',name='手动录入紫卡')
    editor.get_by_label('紫卡词缀').fill('Corrected Affix')
    editor.get_by_role('button',name='保存修改').click()
    expect(rows.first).to_contain_text('测试步枪 · Corrected Affix')
    expect(rows.first).to_contain_text('暴击几率')
    page.once('dialog',lambda d:d.accept())
    rows.first.get_by_role('button',name='删除').click()
    expect(rows).to_have_count(1)
    page.once('dialog',lambda d:d.accept())
    scope.locator('[data-clear]').click();expect(rows).to_have_count(0)
    scope.locator('[data-entry]').click()
    editor=scope.get_by_role('dialog',name='手动录入紫卡')
    editor.get_by_label('武器',exact=True).fill('demo')
    editor.get_by_label('紫卡词缀').fill('Manually entered')
    editor.get_by_label('词条 1 标识').fill('critical_chance')
    editor.get_by_label('词条 1 正负').select_option('+')
    editor.get_by_label('词条 1 数值').fill('100')
    editor.get_by_role('button',name='加入明细').click()
    expect(rows).to_have_count(1);expect(rows.first).to_contain_text('Manually entered')
    expect(rows.first).to_contain_text('无法精确查询')
    assert not errors,errors
    browser.close()
    print('PASS owned card entry, aggregate-only, two individual cards, grades, search, exact public listings, error/empty/invalid import and clear')
