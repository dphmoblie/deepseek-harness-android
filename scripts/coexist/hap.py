"""生成可由 DevEco 打开并签名的双架构独立工程，不读取个人签名配置。"""
from common import HERE, LAB, Path, require, save, check, sha
from image import KERNEL, OUT, VARIANT, PLUGIN_LAB, guest_payload
import hashlib
import json
import os
import shutil
import subprocess as sp
import zipfile

DEV = Path(os.environ.get('DEVECO_HOME', 'C:/Program Files/Huawei/DevEco Studio'))
NDK = DEV / 'sdk/default/openharmony/native'
PROJECT = OUT / 'DevEco'
APP = PROJECT / 'entry'
MAIN = APP / 'src/main'
SRC = HERE / 'harmony'
BUNDLE = 'io.deepseekharness.mobile.' + VARIANT
NAME = 'DSH-Harmony-PluginLab-741' if PLUGIN_LAB else 'DSH-Harmony-741'
LABEL = 'DSH 插件实验' if PLUGIN_LAB else 'DSH 共存测试'
LIBS = ('libqemu-system-aarch64.so', 'libslirp.so.0', 'libc++_shared.so')
ABIS = {'arm64-v8a': 'aarch64', 'x86_64': 'x86_64'}


def write(base, name, obj):
    p = base / name
    p.parent.mkdir(parents=True, exist_ok=True)
    if isinstance(obj, str):
        p.write_text(obj, encoding='utf8')
    else:
        save(p, obj)


def project():
    write(PROJECT, 'hvigor/hvigor-config.json5', {'modelVersion': '6.1.1', 'dependencies': {}})
    if not (PROJECT / 'build-profile.json5').exists():
        write(PROJECT, 'build-profile.json5', {
            'app': {'signingConfigs': [], 'products': [{'name': 'default', 'targetSdkVersion': '26.0.1',
                'compatibleSdkVersion': '5.1.0(18)', 'runtimeOS': 'HarmonyOS'}],
                'buildModeSet': [{'name': 'debug'}, {'name': 'release'}]},
            'modules': [{'name': 'entry', 'srcPath': './entry', 'targets': [{'name': 'default', 'applyToProducts': ['default']}]}]})
    write(PROJECT, 'AppScope/app.json5', {'app': {'bundleName': BUNDLE, 'vendor': 'local', 'versionCode': 2,
        'versionName': '0.1.1', 'icon': '$media:icon', 'label': '$string:app_name'}})
    write(PROJECT, 'AppScope/resources/base/element/string.json', {'string': [{'name': 'app_name', 'value': LABEL}]})
    write(PROJECT, 'AppScope/resources/base/media/icon.svg', '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#126558"/><path d="M26 29L49 50L26 71M51 71H77" stroke="white" stroke-width="8" fill="none"/></svg>')
    for folder, task in [(PROJECT, 'appTasks'), (APP, 'hapTasks')]:
        write(folder, 'hvigorfile.ts', "import { " + task + " } from '@ohos/hvigor-ohos-plugin';\nexport default {system:" + task + ",plugins:[]};\n")
    write(PROJECT, 'oh-package.json5', {'modelVersion': '6.1.1', 'name': 'coexist', 'version': '0.1.0', 'dependencies': {}})
    write(APP, 'oh-package.json5', {'name': 'entry', 'version': '0.1.0', 'dependencies': {'libcoexist.so': 'file:./src/main/cpp/types/libcoexist'}})
    write(MAIN, 'cpp/types/libcoexist/oh-package.json5', {'name': 'libcoexist.so', 'version': '0.1.0', 'types': './index.d.ts'})
    write(MAIN, 'cpp/types/libcoexist/index.d.ts', 'export const start: (online: boolean, experiment: boolean) => string;\nexport const event: () => string;\nexport const stop: () => string;\nexport const protect: (fd: number) => string;\n')
    write(APP, 'build-profile.json5', {'apiType': 'stageMode', 'buildOption': {}, 'targets': [{'name': 'default'}]})
    write(MAIN, 'module.json5', {'module': {'name': 'entry', 'type': 'entry', 'mainElement': 'EntryAbility',
        'deviceTypes': ['phone', 'tablet'], 'deliveryWithInstall': True, 'installationFree': False,
        'requestPermissions': [{'name': 'ohos.permission.INTERNET'}], 'pages': '$profile:main_pages',
        'abilities': [{'name': 'EntryAbility', 'srcEntry': './ets/entryability/EntryAbility.ets', 'exported': True,
            'icon': '$media:icon', 'label': '$string:app_name', 'startWindowIcon': '$media:icon',
            'startWindowBackground': '$color:white', 'skills': [{'entities': ['entity.system.home'], 'actions': ['ohos.want.action.home']}]}]}})
    write(MAIN, 'resources/base/profile/main_pages.json', {'src': ['pages/Index']})
    write(MAIN, 'resources/base/element/color.json', {'color': [{'name': 'white', 'value': '#F6F9F8'}]})
    for name in ['Index.ets', 'Storage.ets', 'EntryAbility.ets']:
        write(MAIN, 'ets/' + ('entryability/' if name == 'EntryAbility.ets' else 'pages/') + name,
              (SRC / name).read_text(encoding='utf8'))


def binaries(identity):
    raw = MAIN / 'resources/rawfile'
    raw.mkdir(parents=True, exist_ok=True)
    for name, path in [('kernel.bin', KERNEL), ('system.qcow2', OUT / 'system.qcow2'), ('seed.qcow2', OUT / 'seed.qcow2')]:
        digest = identity[name.split('.')[0]]
        check(path, digest)
        if not (raw / name).is_file() or sha(raw / name) != digest:
            shutil.copyfile(path, raw / name)
    write(MAIN, 'ets/pages/Identity.ets', f'export const PLUGIN_LAB: boolean = {str(PLUGIN_LAB).lower()};\n' +
          ''.join(f"export const {k.upper()}: string = '{identity[k]}';\n" for k in ['kernel', 'system', 'seed']))
    write(MAIN, 'cpp/identity.h', f'#define PLUGIN_LAB {int(PLUGIN_LAB)}\n' +
          '#define DATA_FILE "data-' + identity['system'] + '.qcow2"\n')
    shutil.copyfile(SRC / 'engine.c', MAIN / 'cpp/engine.c')
    upstream = check(LAB / 'entry-default-unsigned.hap', '3076b716b0f2a0ac9acf5fa2e4050bdceed7a418a622e003f230885737114c5f')
    with zipfile.ZipFile(upstream) as z:
        for abi, arch in ABIS.items():
            folder = APP / 'libs' / abi
            folder.mkdir(parents=True, exist_ok=True)
            for lib in LIBS:
                (folder / lib).write_bytes(z.read(f'libs/{abi}/{lib}'))
            sp.run([NDK / 'llvm/bin/clang.exe', '--target=' + arch + '-linux-ohos', '--sysroot=' + str(NDK / 'sysroot'),
                    '-fPIC', '-Wall', '-Wextra', '-Werror', '-shared', '-O2', '-fstack-protector-strong', '-Wl,-z,now',
                    '-o', folder / 'libcoexist.so', MAIN / 'cpp/engine.c', '-lace_napi.z', '-lchild_process', '-ldl'], check=True)


def build():
    identity = json.loads((OUT / 'identity.json').read_bytes())
    require(identity.get('variant', 'coexist') == VARIANT, '镜像与应用类型不符')
    if PLUGIN_LAB:
        inputs = {name: hashlib.sha256(data).hexdigest() for name, data in guest_payload(True).items()}
        require(identity['guest'] == inputs, '客体代码已变更，需重新制盘')
        tests = json.loads((OUT / 'guest-smoke.json').read_bytes())
        require(all(tests[k] == identity[k] for k in ('kernel', 'system', 'seed')) and
                set(tests['elapsed_ms']) == {'lab', 'new', 'reopen'}, '实验盘与冒烟记录不符')
    project()
    # 单独的本地调试签名由使用者在 DevEco 中完成，不自动使用个人材料。
    config = json.loads((PROJECT / 'build-profile.json5').read_bytes())
    require(config['app']['signingConfigs'] == [], '当前工程已配置签名，请用单独的空白输出目录')
    binaries(identity)
    env = {**os.environ, 'DEVECO_SDK_HOME': str(DEV / 'sdk'), 'PATH': str(DEV / 'tools/node') + ';' + os.environ['PATH']}
    sp.run([DEV / 'tools/ohpm/bin/ohpm.bat', 'install'], cwd=PROJECT, env=env, check=True)
    sp.run([DEV / 'tools/node/node.exe', DEV / 'tools/hvigor/bin/hvigorw.js', '--mode', 'module', '-p', 'product=default',
            '-p', 'module=entry@default', '-p', 'buildMode=debug', 'assembleHap', '--no-daemon', '--offline'],
           cwd=PROJECT, env=env, check=True)
    hap = APP / 'build/default/outputs/default/entry-default-unsigned.hap'
    with zipfile.ZipFile(hap) as z:
        mod = json.loads(z.read('module.json'))
        require(mod['app']['bundleName'] == BUNDLE, '包名不符')
        require({it['name'] for it in mod['module']['requestPermissions']} == {'ohos.permission.INTERNET'}, '应用权限不符')
        for abi in ABIS:
            for lib in (*LIBS, 'libcoexist.so'):
                with z.open(f'libs/{abi}/{lib}') as stream:
                    header = stream.read(20)
                    require(header[:6] == b'\x7fELF\x02\x01' and int.from_bytes(header[18:20], 'little') ==
                            {'arm64-v8a': 183, 'x86_64': 62}[abi], '引擎架构不符')
        for name in ['kernel.bin', 'system.qcow2', 'seed.qcow2']:
            info = z.getinfo('resources/rawfile/' + name)
            require(info.compress_type == zipfile.ZIP_STORED, '安装资源必须支持直接按偏移读取')
            with z.open(info) as stream:
                require(hashlib.file_digest(stream, 'sha256').hexdigest() == identity[name.split('.')[0]], '包内镜像摘要不符')
            print(name, info.file_size, info.compress_type)
    target = OUT / (NAME + '-unsigned.hap')
    shutil.copyfile(hap, target)
    print('HAP', sha(target), target.stat().st_size)


if __name__ == '__main__':
    build()
