"""构建独立包名的完整外壳，不安装设备、不覆盖工程内的运行时。"""
import argparse
import os
import shutil
import subprocess as sp
import sys
import zipfile
from common import HERE, REPO, OUT, source, require, save, sha, Path


def build(plugin_lab=False):
    out = REPO / 'output/plugin-links-prototype' if plugin_lab else OUT
    out.mkdir(exist_ok=True, parents=True)
    suffix = 'pluginlab' if plugin_lab else 'coexist'
    label = 'DSH 插件实验' if plugin_lab else 'DSH 共存测试'
    port = '3190' if plugin_lab else '3188'
    data = source()
    data['entrypoints']['harness'][-1] = port
    data['harnessUrl'] = f'http://127.0.0.1:{port}/'
    manifest = out / 'runtime-manifest.json'
    save(manifest, data)
    env = {k: v for k, v in os.environ.items() if not k.startswith('DSH_')}
    tools = Path(env.get('ANDROID_HOME', 'D:/android-sdk')) / 'build-tools/35.0.0'
    for script, args in [('node_modules/typescript/bin/tsc', ['-b']), ('scripts/build-shell.mjs', [])]:
        sp.run(['node', script, *args], cwd=REPO, check=True, env=env)
    variant = '-PdshPluginLab=true' if plugin_lab else '-PdshPluginLab=false'
    sp.run([REPO / 'android/gradlew.bat', '-I', HERE / 'isolated.gradle', variant, ':app:assembleDebug', '--max-workers=2', '--offline'],
           cwd=REPO / 'android', env=env, check=True)
    apk = out / 'android-build/outputs/apk/debug/app-debug.apk'
    with zipfile.ZipFile(apk) as z:
        require(z.read('assets/runtime/runtime-manifest.json') == manifest.read_bytes(), '内置清单不符')
        for name in ['android8-shell.js', 'webview-entry.js']:
            require(z.getinfo('assets/public/assets/' + name).file_size, '缺少旧版入口')
        require(z.read('assets/support/mobile-auth-preload.cjs') == (REPO / 'scripts/mobile-auth-preload.cjs').read_bytes(), '预载不符')
        manager = 'assets/support/plugin-manager.cjs'
        require(z.read(manager) == (REPO / 'android/app/src/main' / manager).read_bytes(), '插件管理器不符')
        if plugin_lab:
            require(any(b'--snapshot-links' in z.read(name) for name in z.namelist()
                        if name.startswith('classes') and name.endswith('.dex')), '缺少原生插件快照开关')
    sp.run([sys.executable, REPO / 'scripts/verify-bundle.py', '--apk', apk], check=True)
    sp.run([tools / 'apksigner.bat', 'verify', '--verbose', apk], check=True)
    sp.run([tools / 'zipalign.exe', '-c', '-P', '16', '4', apk], check=True)
    meta = sp.check_output([tools / 'aapt.exe', 'dump', 'badging', apk]).decode('utf8')
    require(f"package: name='io.deepseekharness.mobile.{suffix}'" in meta and 'application-debuggable' not in meta
            and "native-code: 'arm64-v8a'" in meta and label in meta, '包身份或架构不符合预期')
    target = out / ('DSH-PluginLab-741-arm64.apk' if plugin_lab else 'DSH-Android-741-arm64.apk')
    shutil.copyfile(apk, target)
    print(meta.splitlines()[0], sha(target))


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--plugin-lab', action='store_true', help='只构建插件硬链接实验包，不安装到设备')
    build(parser.parse_args().plugin_lab)
