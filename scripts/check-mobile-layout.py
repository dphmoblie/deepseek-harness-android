"""浏览器布局回归：外壳使用本地预览，DSH 设置使用官方样式和结构夹具。
需要安装 Python playwright，并运行 pnpm run preview -- --port 4173。
可选：--matrix 同时跑浅色/深色/自动化工作台截图与对比度检查；--axe-script 指定本地 axe.min.js。
截图和测试报告仅保存在忽略的 output 目录。
"""
import argparse
import json
from pathlib import Path
import re
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / 'output' / 'mobile-layout'
OUT.mkdir(parents=True, exist_ok=True)

# 检查纯色背景上的按钮文字对比度（仅计算不透明背景，避免半透明叠加误报）。
CONTRAST_AUDIT_JS = r"""() => {
  const parseRgb = value => {
    const m = /^rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([0-9.]+))?\)$/.exec(value || '');
    if (!m) return null;
    const a = m[4] === undefined ? 1 : Number(m[4]);
    return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a };
  };
  const lum = ({ r, g, b }) => {
    const chan = c => {
      const s = c / 255;
      return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * chan(r) + 0.7152 * chan(g) + 0.0722 * chan(b);
  };
  const ratio = (a, b) => {
    const la = lum(a), lb = lum(b);
    return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
  };
  const issues = [];
  for (const el of document.querySelectorAll('button, [role="button"], .workflow-step-index')) {
    const style = getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || el.disabled) continue;
    const rect = el.getBoundingClientRect();
    if (rect.width < 12 || rect.height < 12) continue;
    const bg = parseRgb(style.backgroundColor);
    const fg = parseRgb(style.color);
    if (!bg || !fg || bg.a < 0.95 || fg.a < 0.95) continue;
    const text = (el.innerText || el.textContent || '').trim();
    if (!text) continue;
    const c = ratio(bg, fg);
    const large = parseFloat(style.fontSize) >= 18 || (parseFloat(style.fontSize) >= 14 && Number(style.fontWeight) >= 700);
    const limit = large ? 3.0 : 4.5;
    if (c < limit) {
      issues.push({ text: text.slice(0,32), ratio: Number(c.toFixed(2)), limit, fg: style.color, bg: style.backgroundColor });
    }
  }
  return issues;
}"""


def check(condition, message):
    if not condition:
        raise AssertionError(message)


def official_fixture():
    files = list((ROOT / 'scripts/runtime-profile/node_modules/.pnpm').glob(
        '@deepseek-ai+dsh-client-ui-*/node_modules/@deepseek-ai/dsh-client-ui-settings-general/lib/client.js'))
    if not files:
        return None
    source = files[0].read_text(encoding='utf-8')
    css = next((json.loads(match.group(1)) for match in re.finditer(
        r'const css(?:\$\d+)? = ("(?:[^"\\]|\\.)*");', source) if '_navList' in match.group(1)), None)
    if not css:
        return None
    prefix_match = re.search(r'\.([A-Za-z0-9]+)_navList', css)
    if not prefix_match:
        return None
    prefix = prefix_match.group(1)
    tabs = ''.join(f'<button class="{prefix}_navCell">{name}</button>' for name in
                   ['常规设置', '模型供应商', '插件管理', '设备工具', '权限设置', '高级设置'])
    fields = ''.join(f'<label style="display:block;margin:16px 0">配置项目 {index}'
                    f'<input style="display:block;width:100%" value="示例设置"></label>' for index in range(25))
    html = f'''<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
      <style>:root {{--dsw-alias-bg-layer-2:white;--dsw-alias-label-primary:#17202b}}
      body {{font:16px sans-serif;background:#eef2f8}} input {{box-sizing:border-box}} {css}</style></head>
      <body><div class="{prefix}_overlay" role="presentation"><div class="{prefix}_mask"></div>
      <div class="{prefix}_panel" role="dialog" aria-modal="true" aria-labelledby="settings-title">
      <nav class="{prefix}_nav"><div class="{prefix}_navTitle" id="settings-title">设置</div>
      <div class="{prefix}_navList">{tabs}</div></nav><div class="{prefix}_content">
      <div class="{prefix}_header"><span>常规设置</span><button id="close" aria-label="关闭设置">关闭</button></div>
      <div class="{prefix}_options"><section data-slot="settings.section">{fields}
      <button id="save">保存设置</button></section></div></div></div></div></body></html>'''
    return html


def run_a11y_audit(page, axe_script):
    issues = {'contrast': page.evaluate(CONTRAST_AUDIT_JS)}
    if axe_script:
        page.add_script_tag(path=str(axe_script))
        axe_result = page.evaluate('() => window.axe.run(document, { runOnly: ["wcag2a", "wcag2aa"] })')
        issues['axe'] = [
            {'id': v['id'], 'impact': v.get('impact'), 'nodes': len(v.get('nodes', []))}
            for v in axe_result.get('violations', [])
        ]
    return issues


def check_automation(page, width, height, tag, axe_script):
    auto_entry = page.get_by_role('button', name=re.compile(r'^自动化'))
    if auto_entry.count() == 0:
        return None
    auto_entry.first.click()
    page.get_by_role('heading', name='自动化', exact=True).wait_for()
    params_entry = page.get_by_role('button', name=re.compile(r'运行控制与规则'))
    if params_entry.count() == 0:
        return None
    params_entry.first.click()
    page.get_by_role('heading', name='运行控制与规则', exact=True).wait_for()
    check(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), f'自动化工作台出现横向溢出（{tag}）')
    page.screenshot(path=str(OUT / f'shell-automation-{tag}-{width}x{height}.png'))
    audit = run_a11y_audit(page, axe_script)
    for sub in ['新建 / 录制工作流', '已保存的应用自动化']:
        btn = page.get_by_role('button', name=sub)
        if btn.count() > 0:
            btn.first.click()
            page.wait_for_timeout(120)
            check(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), f'自动化子页「{sub}」出现横向溢出（{tag}）')
            slug = 'create' if '新建' in sub else 'library'
            page.screenshot(path=str(OUT / f'shell-automation-{slug}-{tag}-{width}x{height}.png'))
            page.get_by_role('button', name='返回').first.click()
            page.get_by_role('heading', name='运行控制与规则', exact=True).wait_for()
    return audit


ONBOARDING_TEXTS = ['继续 / Continue', '下一步', '跳过引导', '开始使用', '完成', '开始对话', '同意并继续']


def advance_onboarding(page, nav_selector):
    page.wait_for_function(
        f'() => document.querySelector({json.dumps(nav_selector)}) !== null || '
        '[...document.querySelectorAll("button")].some(b => ["继续 / Continue", "同意并继续"].includes((b.textContent || "").trim()))'
    )
    for _ in range(12):
        clicked = False
        for label in ONBOARDING_TEXTS:
            btn = page.get_by_role('button', name=label, exact=True)
            if btn.count() > 0 and btn.first.is_visible():
                if label == '同意并继续' and btn.first.is_disabled():
                    box = page.locator('input[type="checkbox"]').first
                    if box.count() > 0 and box.is_visible() and not box.is_checked():
                        box.check()
                        page.wait_for_timeout(120)
                if not btn.first.is_disabled():
                    btn.first.click()
                    page.wait_for_timeout(250)
                    clicked = True
                    break
        if not clicked:
            break


def shell(page, url, width, height, tag, include_automation, axe_script):
    failures = []
    page.on('pageerror', lambda error: failures.append(str(error)))
    page.goto(url, wait_until='networkidle')
    mobile = width < 900
    nav_selector = '.bottom-navigation' if mobile else '.sidebar-nav'
    advance_onboarding(page, nav_selector)
    nav = page.locator(nav_selector)
    try:
        nav.first.wait_for(state='visible', timeout=10000)
    except Exception:
        buttons = page.evaluate('[...document.querySelectorAll("button")].map(b => (b.textContent || "").trim()).filter(Boolean)')
        raise AssertionError(f'预期导航没有显示；当前按钮：{buttons}')
    check(nav.is_visible(), '预期导航没有显示')
    if mobile:
        check(nav.locator('button').count() == 3, '手机底栏必须恰好三个图标')
        check(not page.locator('.app-sidebar').is_visible(), '手机不应保留侧栏')
    page.get_by_role('button', name='设置' if mobile else '应用设置', exact=True).first.click()
    page.get_by_role('heading', name='设置', exact=True).wait_for()
    check(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), '设置页出现整体横向溢出')
    suffix = '' if tag == 'default' else f'-{tag}'
    page.screenshot(path=str(OUT / f'shell-settings{suffix}-{width}x{height}.png'))
    audit = {'settings': run_a11y_audit(page, axe_script)}
    if include_automation:
        auto_audit = check_automation(page, width, height, tag, axe_script)
        if auto_audit is not None:
            audit['automation'] = auto_audit
    page.get_by_role('button', name='插件' if mobile else '插件管理', exact=True).first.click()
    page.get_by_role('heading', name='插件管理', exact=True).wait_for()
    check(page.evaluate('document.documentElement.scrollWidth <= innerWidth + 1'), '插件页出现整体横向溢出')
    page.screenshot(path=str(OUT / f'shell-plugins{suffix}-{width}x{height}.png'))
    check(not failures, f'页面出现运行错误：{failures}')
    return audit


def settings_dialog(page, width, height):
    fixture = official_fixture()
    if not fixture:
        return '跳过（未找到官方设置结构夹具样式）'
    page.set_content(fixture)
    page.add_style_tag(path=str(ROOT / 'harness-web/android.css'))
    dialog = page.get_by_role('dialog')
    box = dialog.bounding_box()
    check(box['x'] >= 0 and box['y'] >= 0 and box['x'] + box['width'] <= width + 1
          and box['y'] + box['height'] <= height + 1, '设置弹窗越出视口')
    options = page.locator('[class$=_options]')
    check(options.bounding_box()['width'] >= (width - 48 if width < 900 else 580), '设置正文被侧栏挤压')
    nav = page.locator('[class$=_navList]')
    check(nav.evaluate('(e) => getComputedStyle(e).flexDirection') == ('row' if width < 900 else 'column'), '分类导航方向错误')
    if width == 363:
        check(nav.evaluate('(e) => e.scrollWidth > e.clientWidth'), '窄屏分类应可横向滚动')
        nav.get_by_role('button', name='高级设置').click()
    page.locator('#save').click()
    check(options.evaluate('(e) => e.scrollTop > 0'), '底部设置没有滚动到可操作位置')
    close = page.get_by_role('button', name='关闭设置')
    close.click()
    check(close.is_visible(), '关闭按钮必须持续可见')
    page.screenshot(path=str(OUT / f'dsh-settings-fixture-{width}x{height}.png'))
    return '通过'


def main():
    parser = argparse.ArgumentParser(description='检查横竖屏设置、插件与多主题布局')
    parser.add_argument('--url', default='http://127.0.0.1:4173/')
    parser.add_argument('--channel', default='msedge')
    parser.add_argument('--matrix', action='store_true', help='同时检查 light 与 dark 系统偏好及自动化工作台')
    parser.add_argument('--include-automation', action='store_true', help='额外巡检自动化工作台与子页')
    parser.add_argument('--axe-script', type=Path, default=None, help='可选：本地 axe.min.js 路径（不联网）')
    args = parser.parse_args()
    themes = ['light', 'dark'] if args.matrix else ['default']
    include_automation = args.matrix or args.include_automation
    report = []
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(channel=args.channel, headless=True)
        for width, height in [(363, 800), (800, 363), (1280, 900)]:
            entry = {'width': width, 'height': height, '外壳': '通过', '官方设置结构夹具': '通过'}
            audits = {}
            for theme in themes:
                options = {
                    'viewport': {'width': width, 'height': height},
                    'has_touch': width < 900,
                    'is_mobile': width < 900,
                    'device_scale_factor': 1,
                }
                if theme in ('light', 'dark'):
                    options['color_scheme'] = theme
                context = browser.new_context(**options)
                page = context.new_page()
                audits[theme] = shell(page, args.url, width, height, theme, include_automation, args.axe_script)
                if theme == themes[0]:
                    entry['官方设置结构夹具'] = settings_dialog(page, width, height)
                context.close()
            if args.matrix or include_automation or args.axe_script:
                entry['audit'] = audits
            report.append(entry)
        browser.close()
    (OUT / 'report.json').write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(report, ensure_ascii=False))


if __name__ == '__main__':
    main()
