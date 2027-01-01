"""仅在本机 QEMU 使用副本做无密钥端到端冒烟，控制台严格只输出固定状态。"""
import http.client
import json
import re
import shutil
import subprocess as sp
import tempfile
import time
from threading import Timer
from common import check, save
from image import QEMU, KERNEL, OUT, require, Path, VARIANT, PLUGIN_LAB

LAB_EVENTS = ['COEX_BOOT', 'COEX_LINKS', 'COEX_UPDATED', 'COEX_ROLLBACK', 'COEX_GUARDED', 'COEX_DONE', 'COEX_CLEAN']


def request(cookie=''):
    client = http.client.HTTPConnection('127.0.0.1', 3189, timeout=12)
    try:
        client.request('GET', '/', headers={'Cookie': cookie} if cookie else {})
        resp = client.getresponse()
        return resp.status, b'<html' in resp.read().lower()
    finally:
        client.close()


def command(data, lab):
    require(not lab or PLUGIN_LAB, '普通镜像不能启用插件实验')
    require(',' not in str(data) and ',' not in str(OUT), '不支持含逗号的路径')
    network = ['-nic', 'none'] if lab else ['-device', 'virtio-net-pci,netdev=net,romfile=', '-netdev',
              'user,id=net,restrict=on,hostfwd=tcp:127.0.0.1:3189-:3189']
    boot = 'root=/dev/vda rootfstype=ext4 rootwait ro console=ttyAMA0 init=/coexist/init.sh panic=2 loglevel=4'
    if lab:
        boot += ' coexist.pluginlab=1'
    args = [QEMU, '-machine', 'virt', '-cpu', 'max,sve=off', '-accel', 'tcg,thread=multi', '-smp', '2',
            '-display', 'none', '-nodefaults', '-no-reboot', '-monitor', 'none', '-serial', 'stdio',
            *network, '-kernel', KERNEL, '-m', '768M', '-append', boot,
            '-drive', f'if=none,id=os,file={OUT / "system.qcow2"},format=qcow2,readonly=on',
            '-device', 'virtio-blk-pci,drive=os', '-drive', f'if=none,id=data,file={data},format=qcow2',
            '-device', 'virtio-blk-pci,drive=data']
    return args


def smoke(data, reopen, lab=False):
    args = command(data, lab)
    start = time.monotonic()
    p = sp.Popen(args, stdin=sp.PIPE, stdout=sp.PIPE, stderr=sp.STDOUT, creationflags=sp.CREATE_NO_WINDOW)
    timer = Timer(360, p.kill)
    timer.start()
    flags, elapsed = [], []
    expected = LAB_EVENTS if lab else ['COEX_BOOT', 'COEX_REOPEN' if reopen else 'COEX_NEW',
                'COEX_SANDBOX', 'COEX_SHELL', 'COEX_PTY', 'COEX_SPAWN', 'COEX_AUTH', 'COEX_DONE', 'COEX_CLEAN']
    try:
        for line in p.stdout:
            text = line.decode(errors='replace').strip()
            if text.startswith('COEX_SESSION '):
                require(not lab, '离线实验不能产生对话会话')
                cookie = text[13:]
                require(re.fullmatch(r'dsh-auth-[\w-]{43}=v1\.[\w-]{30,1024}\.[\w-]{43}', cookie), '会话格式异常')
                require(request()[0] == 401 and request(cookie) == (200, True), '转发鉴权失败')
                text = 'COEX_AUTH'
                p.stdin.write(b'STOP\n')
                p.stdin.flush()
            if re.fullmatch('COEX_[A-Z]+', text):
                require(text in expected or text == 'COEX_FAILED', '未知的客体事件')
                elapsed.append(round((time.monotonic() - start) * 1000))
                print(text, elapsed[-1], 'ms', flush=True)
                flags.append(text)
        require(p.wait(timeout=15) == 0 and flags == expected, '客体验收未通过')
        return dict(zip(flags, elapsed, strict=True))
    finally:
        timer.cancel()
        if p.poll() is None:
            p.terminate()
            p.wait(10)


if __name__ == '__main__':
    identity = json.loads((OUT / 'identity.json').read_bytes())
    require(identity.get('variant', 'coexist') == VARIANT, '制盘类型不匹配')
    check(KERNEL, identity['kernel'])
    for name in ('system', 'seed'):
        check(OUT / (name + '.qcow2'), identity[name])
    with tempfile.TemporaryDirectory(dir=OUT) as folder:
        runs = {}
        if PLUGIN_LAB:
            scratch = Path(folder) / 'pluginlab.qcow2'
            shutil.copyfile(OUT / 'seed.qcow2', scratch)
            runs['lab'] = smoke(scratch, False, True)
        disk = Path(folder) / 'test.qcow2'
        shutil.copyfile(OUT / 'seed.qcow2', disk)
        runs['new'] = smoke(disk, False)
        runs['reopen'] = smoke(disk, True)
        if PLUGIN_LAB:
            save(OUT / 'guest-smoke.json', dict(system=identity['system'], seed=identity['seed'],
                 kernel=identity['kernel'], elapsed_ms=runs))
