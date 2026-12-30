"""只导出未签名工程的固定输入，禁止复制构建缓存、个人配置、用户盘和签名资料。"""
import json
import hashlib
import subprocess as sp
import tempfile
from pathlib import Path
from zipfile import ZipFile, ZIP_STORED
from common import require, sha, check
from hap import ABIS, LIBS, PROJECT, OUT, VARIANT, NAME, PLUGIN_LAB, BUNDLE, NDK


def inputs():
    yield from ['hvigor/hvigor-config.json5', 'build-profile.json5', 'hvigorfile.ts', 'oh-package.json5',
                'AppScope/app.json5', 'AppScope/resources/base/element/string.json',
                'AppScope/resources/base/media/icon.svg', 'entry/hvigorfile.ts', 'entry/oh-package.json5',
                'entry/build-profile.json5']
    for name in ['module.json5', 'cpp/engine.c', 'cpp/identity.h', 'cpp/types/libcoexist/oh-package.json5',
                 'cpp/types/libcoexist/index.d.ts', 'ets/entryability/EntryAbility.ets', 'ets/pages/Index.ets',
                 'ets/pages/Storage.ets', 'ets/pages/Identity.ets', 'resources/base/profile/main_pages.json',
                 'resources/base/element/color.json', 'resources/rawfile/kernel.bin',
                 'resources/rawfile/system.qcow2', 'resources/rawfile/seed.qcow2']:
        yield 'entry/src/main/' + name
    for abi in ABIS:
        for name in (*LIBS, 'libcoexist.so'):
            yield f'entry/libs/{abi}/{name}'


def verify_lab(project_zip, prefix):
    # 只比较白名单内的三个镜像资源和八个原生库，不扫描用户目录。
    target = OUT / (NAME + '-unsigned.hap')
    with ZipFile(target) as hap, ZipFile(project_zip) as project:
        meta = json.loads(hap.read('module.json'))
        require(meta['app']['bundleName'] == BUNDLE and set(meta['module']['deviceTypes']) == {'phone', 'tablet'},
                '应用身份或设备类型不符')
        require(set(project.namelist()) == {prefix + name for name in inputs()}, '工程存在意外成员')
        for name in inputs():
            if not name.startswith(('entry/libs/', 'entry/src/main/resources/rawfile/')):
                continue
            entry = name.removeprefix('entry/').removeprefix('src/main/')
            with hap.open(entry) as left, project.open(prefix + name) as right:
                require(hashlib.file_digest(left, 'sha256').digest() == hashlib.file_digest(right, 'sha256').digest(),
                        '工程与 HAP 原生资源不一致：' + entry)
    paths = [target, project_zip, OUT / 'guest-smoke.json', OUT / 'identity.json']
    (OUT / 'SHA256SUMS.txt').write_text(''.join(f'{sha(p)}  {p.name}\n' for p in paths), encoding='ascii')


def export():
    config = json.loads((PROJECT / 'build-profile.json5').read_bytes())
    require(config['app']['signingConfigs'] == [], '不要从已配置签名的工程导出')
    identity = json.loads((OUT / 'identity.json').read_bytes())
    require(identity.get('variant', 'coexist') == VARIANT and
            json.loads((PROJECT / 'AppScope/app.json5').read_bytes())['app']['bundleName'] == BUNDLE,
            '请先构建对应的鸿蒙工程')
    package = OUT / (NAME + '-DevEco.zip')
    prefix = 'DSH-PluginLab/' if PLUGIN_LAB else 'DSH-Coexist/'
    with tempfile.TemporaryDirectory(dir=OUT) as tmp, ZipFile(package, 'w', compression=ZIP_STORED) as bundle:
        for name in inputs():
            file = PROJECT / name
            require(file.resolve(strict=True).is_relative_to(PROJECT.resolve()) and file.is_file(), '工程文件异常')
            if '/rawfile/' in name:
                check(file, identity[file.stem])
            if PLUGIN_LAB and name.endswith('/libcoexist.so'):
                # 与鸿蒙打包器相同，去掉桥库符号表；只在临时副本上操作，保留原始调试库。
                stripped = Path(tmp) / (file.parent.name + '.so')
                sp.run([NDK / 'llvm/bin/llvm-strip.exe', '--strip-all', '-o', stripped, file], check=True)
                file = stripped
            bundle.write(file, prefix + name)
    with ZipFile(package) as z:
        require(z.testzip() is None and len(z.namelist()) == len(list(inputs())), '工程包损坏')
    if PLUGIN_LAB:
        verify_lab(package, prefix)
    print('未签名调试工程', sha(package), package.stat().st_size)


if __name__ == '__main__':
    export()
