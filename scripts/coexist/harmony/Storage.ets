import { common } from '@kit.AbilityKit';
import fs from '@ohos.file.fs';
import engine from 'libcoexist.so';
import hash from '@ohos.file.hash';
import { SYSTEM, KERNEL, SEED, PLUGIN_LAB } from './Identity';

// 不从网络装盘，不执行下载的原生代码。每次新进程先校验只读输入。
async function install(ctx: common.UIAbilityContext, name: string, sha: string, experiment: boolean = false): Promise<void> {
  const path = ctx.filesDir + '/' + (experiment ? 'pluginlab.qcow2' : name);
  if (fs.accessSync(path) && (await hash.hash(path, 'sha256')).toLowerCase() === sha) return;
  const next = path + '.part';
  const descriptor = await ctx.resourceManager.getRawFd(name);
  try {
    if (descriptor.length < 1 || descriptor.length > 600 * 1024 * 1024 || descriptor.offset < 0) throw new Error('SIZE');
    const file = fs.openSync(next, fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
    try {
      if (engine.protect(file.fd) !== 'OK') throw new Error('MODE');
      const buf = new ArrayBuffer(1024 * 1024);
      let at = 0;
      while (at < descriptor.length) {
        const length = Math.min(buf.byteLength, descriptor.length - at);
        const n = await fs.read(descriptor.fd, buf, { offset: descriptor.offset + at, length: length });
        if (n <= 0 || n > length || await fs.write(file.fd, buf, { length: n }) !== n) throw new Error('COPY');
        at += n;
      }
      await fs.fsync(file.fd);
    } finally { fs.closeSync(file); }
  } finally { await ctx.resourceManager.closeRawFd(name); }
  if ((await hash.hash(next, 'sha256')).toLowerCase() !== sha) throw new Error('HASH');
  await fs.rename(next, path);
}

// 同一代直接重开。不同代只从已成功打开的旧代克隆，不把新写入倒灌给旧版。
export async function prepare(ctx: common.UIAbilityContext, experiment: boolean): Promise<void> {
  if (experiment && !PLUGIN_LAB) throw new Error('MODE');
  await install(ctx, 'kernel.bin', KERNEL);
  await install(ctx, 'system.qcow2', SYSTEM);
  if (experiment) {
    // 每次从已校验的空白盘开始，不读取活动指针，不克隆或写入任何一代对话盘。
    await install(ctx, 'seed.qcow2', SEED, true);
    return;
  }
  const base = ctx.filesDir + '/';
  const target = base + 'data-' + SYSTEM + '.qcow2';
  if (fs.accessSync(target)) {
    if (fs.statSync(target).size < 65536) throw new Error('DATA');
    return;
  }
  const current = base + 'active-v1';
  let source: string;
  let expected: string;
  if (fs.accessSync(current)) {
    if (fs.statSync(current).size !== 64) throw new Error('INDEX');
    const previous = fs.readTextSync(current);
    if (!/^[a-f0-9]{64}$/.test(previous) || previous === SYSTEM) throw new Error('INDEX');
    source = base + 'data-' + previous + '.qcow2';
    if (!fs.accessSync(source) || fs.statSync(source).size < 65536) throw new Error('DATA');
    expected = (await hash.hash(source, 'sha256')).toLowerCase();
  } else {
    if (fs.listFileSync(ctx.filesDir).some((name: string) => /^data-.*\.qcow2$/.test(name))) throw new Error('INDEX');
    await install(ctx, 'seed.qcow2', SEED);
    source = base + 'seed.qcow2';
    expected = SEED;
  }
  const copy = target + '.part';
  await fs.copyFile(source, copy);
  const file = fs.openSync(copy, fs.OpenMode.READ_WRITE);
  try {
    if (engine.protect(file.fd) !== 'OK') throw new Error('MODE');
    await fs.fsync(file.fd);
  } finally { fs.closeSync(file); }
  if ((await hash.hash(copy, 'sha256')).toLowerCase() !== expected || fs.accessSync(target)) throw new Error('CLONE');
  await fs.rename(copy, target);
}

export function promote(ctx: common.UIAbilityContext): void {
  const path = ctx.filesDir + '/active-v1';
  const file = fs.openSync(path + '.part', fs.OpenMode.CREATE | fs.OpenMode.TRUNC | fs.OpenMode.WRITE_ONLY);
  try {
    if (engine.protect(file.fd) !== 'OK') throw new Error('MODE');
    if (fs.writeSync(file.fd, SYSTEM) !== 64) throw new Error('INDEX');
    fs.fsyncSync(file.fd);
  } finally { fs.closeSync(file); }
  fs.renameSync(path + '.part', path);
}
