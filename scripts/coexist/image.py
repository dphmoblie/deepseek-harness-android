"""从可信 Android 归档派生只读 Linux 盘。只在本次新建的空白镜像内写入。"""
from common import HERE, LAB, REPO, OUT as STANDARD_OUT, Path, check, require, save, sha, source, BUNDLE, MANIFEST
import hashlib
import io
import json
import os
import subprocess as sp
import tarfile
import tempfile
import time

# 仅鸿蒙制盘、冒烟和打包使用这个枚举，不接受任意输出路径，也不影响 Android 构建。
VARIANT = os.environ.get('DSH_HARMONY_VARIANT', 'coexist')
require(VARIANT in ('coexist', 'pluginlab'), '未知的鸿蒙构建类型')
PLUGIN_LAB = VARIANT == 'pluginlab'
OUT = REPO / 'output/harmony-pluginlab' if PLUGIN_LAB else STANDARD_OUT
OUT.mkdir(exist_ok=True, parents=True)
if PLUGIN_LAB:
    require(OUT.resolve() == REPO / 'output/harmony-pluginlab', '实验输出目录不能重定向')

VM = LAB / 'resources/rawfile/vm'
KERNEL = VM / 'kernel_aarch64'
QEMU = LAB / 'qemu/qemu-system-aarch64.exe'
IMG = LAB / 'qemu/qemu-img.exe'
MOBILE = {'@deepseek-harness/dsh-mobile-shizuku', 'dshmarket'}
PROFILE = 'root/.dsh/profiles/web/'
TOOLS = {'usr/local/bin/dsh-device', 'usr/local/lib/dsh-mobile-auth.cjs',
         'usr/local/lib/dsh-mobile-session-publish.py'}


def core(n):
    return n.startswith(('opt/dsh/', 'opt/node/', 'root/.dsh/profiles/node_modules/')) or n in (
        'usr/local/bin/dsh', PROFILE + 'package.json', PROFILE + 'pnpm-workspace.yaml')


def excluded(n):
    parts = n.split('/')
    return n in TOOLS or (core(n) and ('dsh-mobile-shizuku' in parts or 'dshmarket' in parts
            or any(p.startswith('dshmarket@') for p in parts)))


def derive(n, raw):
    # 仅反向去掉 Android 构建时注入的两项声明。独立 npm 安装树不参与。
    if n == PROFILE + 'package.json':
        obj = {'dsh': {'profile': {'bundles': ['@deepseek-ai/dsh-base', '@deepseek-ai/dsh-web-app']}}}
    elif n == 'opt/dsh/package.json' or n.endswith('/node_modules/@deepseek-ai/dsh/package.json'):
        obj = json.loads(raw)
        for name in MOBILE:
            del obj['dependencies'][name]
    else:
        return raw
    return (json.dumps(obj, indent=2) + '\n').encode()


def inspect(path, target=None):
    before, after, removed = {}, {}, []
    with tarfile.open(path, 'r:*') as tf:
        for t in tf:
            n = t.name.removeprefix('./').rstrip('/')
            require(not n.startswith('/') and '..' not in n.split('/') and '\n' not in n
                    and t.type in (b'0', b'1', b'2', b'5'), '归档成员无效')
            raw = tf.extractfile(t).read() if t.isfile() else None
            def row():
                if t.issym():
                    return ['L', t.linkname]
                require(t.isfile(), '核心不允许特殊条目')
                return ['F', t.mode & 0o777, t.size, hashlib.sha256(raw).hexdigest()]
            if core(n) and not t.isdir():
                require(n not in before, '核心有重复条目')
                before[n] = row()
            if target:
                if excluded(n):
                    removed.append(n)
                    continue
                if t.isfile():
                    raw = derive(n, raw)
                    t.size = len(raw)
                    if n.startswith(PROFILE):
                        t.mode = 0o600
                target.addfile(t, io.BytesIO(raw) if raw is not None else None)
                if n in before:
                    after[n] = row()
            tf.members.clear()
    return before, after, removed


def blank(path, mb, format_disk=True):
    # 只允许新建工作子目录中的普通文件，绝不接受设备路径或已有文件。
    require(path.resolve().parent.parent == OUT.resolve() and path.suffix == '.raw', '镜像路径不合规')
    with path.open('xb') as file:
        file.truncate(mb * 1024 * 1024)
    if format_disk:
        tools = Path(os.getenv('ANDROID_HOME', 'D:/android-sdk')) / 'platform-tools'
        sp.run([tools / 'mke2fs.exe', '-t', 'ext4', '-b', '4096', '-m', '1', '-F', path],
               env={**os.environ, 'MKE2FS_CONFIG': str(tools / 'mke2fs.conf')}, check=True)


def guest_files(lab):
    files = {name: HERE / 'guest' / name for name in ('init.sh', 'user.sh', 'service.cjs')}
    if lab:
        files['plugin-lab.cjs'] = HERE / 'guest/plugin-lab.cjs'
        files['plugin-manager.cjs'] = check(REPO / 'android/app/src/main/assets/support/plugin-manager.cjs',
            'fe550eb49c6a16e6172a06205d1e3fb75db951baadcbfdec26eea736df02d91a')
    return files


def guest_payload(lab):
    # 只对客体脚本统一 Linux 换行。共用管理器要能与 Android 包内文件逐字节直接比对。
    return {name: path.read_bytes() if name == 'plugin-manager.cjs' else path.read_text(encoding='utf8').encode()
            for name, path in guest_files(lab).items()}


def prepare(work):
    script = (HERE / 'setup.sh').read_text(encoding='utf8').encode() + b'\nexit\n'
    (work / 'script.raw').write_bytes(script.ljust(65536, b'\0'))
    with tarfile.open(work / 'guest.raw', 'x', format=tarfile.GNU_FORMAT) as files:
        guest = {}
        for name, raw in guest_payload(PLUGIN_LAB).items():
            guest[name] = hashlib.sha256(raw).hexdigest()
            header = tarfile.TarInfo(name)
            header.size = len(raw)
            files.addfile(header, io.BytesIO(raw))
    args = [QEMU, '-machine', 'virt', '-cpu', 'max,sve=off', '-accel', 'tcg,thread=multi', '-smp', '2',
            '-display', 'none', '-nodefaults', '-no-reboot', '-monitor', 'none', '-serial', 'stdio', '-nic',
            'none', '-kernel', KERNEL, '-m', '1152M', '-append',
            'root=/dev/vda rootfstype=ext4 rootwait console=ttyAMA0 init=/bin/sh panic=2 loglevel=4']
    files = [VM / 'rootfs_aarch64.qcow2', work / 'script.raw', work / 'linux.raw', LAB / 'sandbox.raw',
             work / 'system.raw', work / 'export.raw', work / 'guest.raw']
    for i, path in enumerate(files):
        require(',' not in str(path), '不支持含逗号的路径')
        fmt = 'qcow2,snapshot=on' if not i else ('raw' if i in (4, 5) else 'raw,readonly=on')
        args.extend(['-drive', f'if=none,id=d{i},file={path},format={fmt}', '-device', f'virtio-blk-pci,drive=d{i}'])
    log = OUT / 'prepare.log'
    with log.open('wb') as stream:
        p = sp.Popen(args, stdin=sp.PIPE, stdout=stream, stderr=sp.STDOUT, creationflags=sp.CREATE_NO_WINDOW)
        try:
            for _ in range(90):
                time.sleep(.25)
                if p.poll() is not None or b'# ' in log.read_bytes():
                    break
            time.sleep(.65)
            for ch in b'sh /dev/vdb\n':
                p.stdin.write(bytes([ch]))
                p.stdin.flush()
                time.sleep(.035)
            require(p.wait(timeout=540) == 0 and b'PREPARED_OK' in log.read_bytes(), '制盘失败，检查 prepare.log')
        finally:
            if p.poll() is None:
                p.terminate()
                p.wait(10)
    return guest


def build(work):
    manifest = source()
    check(KERNEL, '592eb21f5938b8f90b0ff7adfed424c212c1c8d0d0793b97d7d1813ff234f9e3')
    check(VM / 'rootfs_aarch64.qcow2', '367962e0df197e75dfed6f89cafd231bd4dadcdd5eb77d0a2d2f320cf660c834')
    check(LAB / 'sandbox.raw', '0347e6fcf54e48f407c88fc1ed4dccbd7bb4646531090b1346a9cff7bdf378d7')
    with tarfile.open(work / 'linux.raw', 'x', format=tarfile.GNU_FORMAT) as out:
        original, expected, removed = inspect(BUNDLE, out)
    require(len(original) == 39698 and TOOLS <= set(removed), '输入布局不符')
    same = {n: v for n, v in expected.items() if original[n] == v}
    changes = sorted(expected.keys() - same.keys())
    require(len(changes) == 4, '派生差异超出预期')
    print('核心相同', len(same), '已排除', len(removed), '变更', changes, flush=True)
    blank(work / 'system.raw', 2560)
    blank(work / 'export.raw', 960, False)
    blank(work / 'seed.raw', 1024)
    guest = prepare(work)
    actual = inspect(work / 'export.raw')[0]
    require(expected == actual, '只读挂载回导与派生清单不符')
    images = {}
    for name in ['system', 'seed']:
        raw = work / (name + '.raw')
        compressed = work / (name + '.qcow2')
        sp.run([IMG, 'convert', '-f', 'raw', '-O', 'qcow2', '-o', 'compression_type=zstd,cluster_size=65536',
                '-c', raw, compressed], check=True, timeout=300)
        sp.run([IMG, 'compare', '-f', 'raw', '-F', 'qcow2', raw, compressed], check=True, timeout=200)
        compressed.replace(OUT / compressed.name)
        images[name] = sha(OUT / compressed.name)
    save(OUT / 'common-core.json', same)
    save(OUT / 'identity.json', dict(schema=1, variant=VARIANT, guest=guest, runtime=manifest['version'], manifest=sha(MANIFEST),
         bundle=manifest['rootfs']['sha256'], original=len(original), shared=len(same), core=sha(OUT / 'common-core.json'),
         verified=len(actual), changes=changes, excluded=sorted(removed), kernel=sha(KERNEL), **images))
    print(images)


if __name__ == '__main__':
    with tempfile.TemporaryDirectory(dir=OUT) as tmp:
        build(Path(tmp))
