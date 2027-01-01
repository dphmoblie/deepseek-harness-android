"""离线复核两个安装包、两个数据分支与模拟器记录。不会读取设备、模型配置或签名材料。"""
import hashlib
import json
import statistics
import struct
import zipfile
from pathlib import Path


def require(ok, label):
    if not ok:
        raise ValueError(label)


def digest(stream):
    with stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def read(p):
    return json.loads(p.read_bytes())


def check_runs(folder, identity, hap_sha):
    previous = None
    cold = []
    for name in ('back', 'return', 'cold1', 'cold2', 'cold3'):
        r = read(folder / (name + '.json'))
        before, after, events = r['before'], r['after'], r['events']
        generation = after['active']
        require(len(before['images']) == 2 and before['images'].keys() == after['images'].keys(), '数据盘集合')
        require(previous is None or previous == before, '两次启动之间数据不一致')
        require(generation in after['images'], '指针指向缺失分支')
        for branch in before['images']:
            if branch != generation:
                require(before['images'][branch] == after['images'][branch], '非活动分支被改写')
        require(r['editorTyping'] is True, '实际输入')
        if name == 'back':
            require(before['active'] == identity['system'] and generation != before['active'], '未切至旧盘')
            require(r['workspace'] == ['coexist741'], '旧代出现新代数据')
        else:
            require(r['package'] == hap_sha and generation == identity['system'] and r['localOnly'], '受测包或监听异常')
            require(r['workspace'] == ['after741', 'coexist741'], '未保留两代工作区')
        order = ['BEGIN', 'VERIFIED', 'BOOT', 'REOPEN', 'SANDBOX', 'SHELL', 'PTY', 'SPAWN', 'AUTH',
                 'COMMITTED', 'EDITOR', 'DONE', 'CLEAN', 'EXIT']
        times = [events[key] for key in order]
        require(times == sorted(times) and times[0] == 0 and times[-1] > 0, '阶段异常')
        if name.startswith('cold'):
            cold.append(events)
        previous = after
    for key in ['VERIFIED', 'SPAWN', 'AUTH', 'COMMITTED', 'EDITOR']:
        values = [v[key] for v in cold]
        print(key, values, '中位数（毫秒）', statistics.median(values))


def verify(root, records):
    identity = read(records / 'identity.json')
    core = records / 'common-core.json'
    require(digest(core.open('rb')) == identity['core'], '核心摘要不符')
    items = read(core)
    require(len(items) == identity['shared'] == 39546 and identity['verified'] == 39550, '核心数目不符')
    require(not any('dshmarket' in k or 'dsh-mobile-shizuku' in k for k in items), '平台项混入共用层')
    apk = root / 'DSH-Android-741-arm64.apk'
    hap = root / 'DSH-Harmony-741-unsigned.hap'
    require(digest(apk.open('rb')) == read(records / 'android-install.json')['signedApk'], '实机 APK 不符')
    with zipfile.ZipFile(apk) as z:
        m = json.loads(z.read('assets/runtime/runtime-manifest.json'))
        require(m['entrypoints']['harness'][-1] == '3188' and m['harnessUrl'] == 'http://127.0.0.1:3188/', '安卓端口不符')
        require(digest(z.open('assets/runtime/rootfs.bundle')) == m['rootfs']['sha256'] == identity['bundle'], '原包不一致')
        require(m['version'] == identity['runtime'] and m['profileLinks'] == 585, '版本或链接数')
        for name in ['lib/arm64-v8a/libdsh_proot.so', 'lib/arm64-v8a/libdsh_proot_loader.so',
                     'assets/public/assets/android8-shell.js', 'assets/public/assets/webview-entry.js',
                     'assets/support/mobile-auth-preload.cjs']:
            require(z.getinfo(name).file_size > 0, '缺少 Android 兼容资源')
    with zipfile.ZipFile(hap) as z:
        meta = json.loads(z.read('module.json'))
        require(meta['app']['bundleName'] == 'io.deepseekharness.mobile.coexist', '鸿蒙包名')
        for abi, cpu in [('arm64-v8a', 183), ('x86_64', 62)]:
            for lib in ['libcoexist.so', 'libqemu-system-aarch64.so', 'libslirp.so.0', 'libc++_shared.so']:
                with z.open(f'libs/{abi}/{lib}') as stream:
                    head = stream.read(20)
                require(head[:5] == b'\x7fELF\x02' and struct.unpack('<H', head[18:20])[0] == cpu, '引擎架构不符')
        for name in ['kernel.bin', 'system.qcow2', 'seed.qcow2']:
            info = z.getinfo('resources/rawfile/' + name)
            require(info.compress_type == zipfile.ZIP_STORED and digest(z.open(info)) == identity[name.split('.')[0]], '镜像不符')
    check_runs(records, identity, digest(hap.open('rb')))
    print('共存测试包与实测记录一致。此检查不是签名认证或真机验收。')


if __name__ == '__main__':
    here = Path(__file__).resolve().parent
    if (here / 'identity.json').is_file():
        verify(here.parent, here)
    else:
        path = here.parents[1] / 'output/coexist'
        verify(path, path)
