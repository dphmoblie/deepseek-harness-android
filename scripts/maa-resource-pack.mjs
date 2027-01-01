import { spawnSync } from 'node:child_process'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'
import { parseArgs } from 'node:util'

const custom = {
  recognition: new Set(['Count', 'ResetCount', 'IsTargetWeekday', 'TimeBefore', 'TimeAfter', 'LoopDeadlineExpired', 'OcrConsistency', 'LandladyQaAnswer']),
  action: new Set(['ResetCount', 'EnableNode', 'DisableNode', 'NodeOverride', 'ClearMaxHit', 'LoopDeadlineArm', 'ClickFilteredResults', 'LandladyQaLearnAnswer']),
}
const testPackage = 'io.deepseekharness.mobile.test'
const array = value => value == null ? [] : Array.isArray(value) ? value : [value]
function check(ok, message) { if (!ok) throw new Error(message) }
function object(value) { return value && typeof value === 'object' && !Array.isArray(value) }

// 只收集声明式资源，不打包宿主配置、脚本、模型、日志与链接。按字节确定顺序，固定 ZIP 时间。
export function inspect(source) {
  const files = new Map(), nodes = new Map(), options = new Map(), tasks = new Map()
  const groups = new Set(), presets = new Set(), visited = new Set()
  let total = 0
  function visit(name) {
    const path = join(source, name), stat = lstatSync(path)
    check(!stat.isSymbolicLink() && !/[\\:\x00-\x1f]/u.test(name) && name.length <= 400, '禁止链接或非法路径')
    if (stat.isDirectory()) {
      for (const item of readdirSync(path).sort()) visit(`${name}/${item}`)
      return
    }
    if (!/\.(?:json|png|jpe?g|webp)$/iu.test(name)) return
    check(stat.isFile() && files.size < 12000 && stat.size <= 16 * 1024 ** 2 && (total += stat.size) <= 128 * 1024 ** 2, '资源超过限制')
    const data = readFileSync(path)
    const json = name.endsWith('.json') ? JSON.parse(data.toString('utf8').replace(/^\uFEFF/u, '')) : null
    files.set(name, { data, json })
    if (name.startsWith('resource/pipeline/')) {
      check(object(json), '节点文件格式无效')
      for (const [id, node] of Object.entries(json)) {
        if (id.startsWith('$')) continue
        check(object(node) && !nodes.has(id), `节点重复或无效：${id}`)
        nodes.set(id, node)
      }
    }
  }
  for (const key of ['interface.json', 'resource/default_pipeline.json', 'resource/tasks', 'resource/pipeline', 'resource/image', 'resource/data']) {
    if (existsSync(join(source, key))) visit(key)
  }
  function load(path) {
    const name = path.replace(/^\.\//u, '')
    if (visited.has(name)) return
    visited.add(name)
    const doc = files.get(name)?.json
    check(object(doc) && (name === 'interface.json' ? doc.interface_version === 2 && doc.name : name.startsWith('resource/tasks/')), '需要 v2 接口与有效的导入文件')
    for (const g of doc.group ?? []) groups.add(g.name)
    for (const p of doc.preset ?? []) presets.add(p.name)
    for (const task of doc.task ?? []) {
      check(task.name && nodes.has(task.entry) && !tasks.has(task.name), `无效任务或入口：${task.name}`)
      tasks.set(task.name, task)
    }
    for (const [id, option] of Object.entries(doc.option ?? {})) {
      check(['select','switch','input','checkbox'].includes(option.type ?? 'select'), `选项类型无效：${id}`)
      options.set(id, option)
    }
    for (const entry of doc.import ?? []) load(entry)
  }
  load('interface.json')
  check(tasks.size > 0, '未找到任务')
  const builtin = new Set(), external = new Set(), missing = new Set()
  let builtinNodes = 0, externalNodes = 0
  for (const node of nodes.values()) {
    let supported = true, found = false
    for (const [kind, registry] of Object.entries(custom)) {
      const algo = node[kind]
      if ((algo?.type ?? algo) !== 'Custom') continue
      const id = (algo.param ?? node)[`custom_${kind}`]
      check(typeof id === 'string' && id.length > 0, '缺少扩展标识')
      found = true
      if (registry.has(id)) builtin.add(id)
      else { external.add(id); supported = false }
    }
    if (!supported) externalNodes++
    else if (found) builtinNodes++
    for (const edge of [...array(node.next), ...array(node.interrupt), ...array(node.on_error)]) {
      const dest = (edge.name ?? edge).replace(/^\[JumpBack\]/u, '')
      if (!nodes.has(dest) && !dest.startsWith('[Anchor]')) missing.add(dest)
    }
  }
  return { files, report: { groups: [...groups], presets: [...presets], tasks: tasks.size, options: options.size,
    nodes: nodes.size, builtinNodes, externalNodes, builtin: [...builtin].sort(), external: [...external].sort(),
    missing: [...missing], files: files.size, bytes: total } }
}

// ZIP32：上面的资源上限确保偏移量、长度及条目数不会溢出。
export function bundle(files) {
  const parts = [], central = []
  let offset = 0
  for (const [name, { data }] of files) {
    const bytes = Buffer.from(name), packed = deflateRawSync(data), header = Buffer.alloc(30)
    header.writeUInt32LE(0x04034b50); header.writeUInt16LE(20, 4); header.writeUInt16LE(0x800, 6)
    header.writeUInt16LE(8, 8); header.writeUInt16LE(33, 12); header.writeUInt32LE(crc32(data), 14)
    header.writeUInt32LE(packed.length, 18); header.writeUInt32LE(data.length, 22); header.writeUInt16LE(bytes.length, 26)
    const entry = Buffer.alloc(46)
    entry.writeUInt32LE(0x02014b50); entry.writeUInt16LE(20, 4); header.copy(entry, 6, 4, 30); entry.writeUInt32LE(offset, 42)
    parts.push(header, bytes, packed); central.push(entry, bytes); offset += 30 + bytes.length + packed.length
  }
  const directory = Buffer.concat(central), end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50); end.writeUInt16LE(files.size, 8); end.writeUInt16LE(files.size, 10)
  end.writeUInt32LE(directory.length, 12); end.writeUInt32LE(offset, 16)
  return Buffer.concat([...parts, directory, end])
}

export function main(args) {
  const [mode, ...rest] = args
  const { values: flags } = parseArgs({ args: rest, options: { source: { type: 'string' }, out: { type: 'string' }, serial: { type: 'string' }, 'dry-run': { type: 'boolean' } } })
  check(['validate', 'bundle', 'push-test'].includes(mode) && flags.source, '请指定 validate、bundle 或 push-test 及 --source')
  const { files, report } = inspect(resolve(flags.source))
  if (mode === 'validate') return report
  const zip = bundle(files)
  report.zipBytes = zip.length
  if (mode === 'bundle') {
    check(flags.out?.endsWith('.zip'), '请指定 .zip 输出文件')
    report.path = resolve(flags.out)
    mkdirSync(dirname(report.path), { recursive: true })
    const temp = `${report.path}.${process.pid}.tmp`
    writeFileSync(temp, zip, { flag: 'wx' }); renameSync(temp, report.path)
  } else {
    check(flags.serial == null || /^[A-Za-z0-9._:][A-Za-z0-9._:-]{0,127}$/u.test(flags.serial), '设备序列号无效')
    report.target = testPackage
    report.dryRun = !!flags['dry-run']
    // 只允许固定测试包及固定收件路径。经临时文件推送并由 run-as 原子移入私有目录，避免部分 ROM 的 exec-in 吞流，结束后清理临时文件并校验字节数。
    if (!report.dryRun) {
      const device = flags.serial ? ['-s', flags.serial] : []
      const localTmp = join(tmpdir(), `dsh-maa-${process.pid}.zip`)
      const remoteTmp = `/data/local/tmp/dsh-maa-${process.pid}.zip`
      writeFileSync(localTmp, zip)
      try {
        const pushed = spawnSync('adb', [...device, 'push', localTmp, remoteTmp], { encoding: 'utf8', timeout: 120000 })
        check(pushed.status === 0, `测试包推送失败：${(pushed.stderr || pushed.stdout || '').trim()}`)
        const copy = spawnSync('adb', [...device, 'shell', `chmod 644 ${remoteTmp} && run-as ${testPackage} sh -c 'umask 077; mkdir -p files && cp ${remoteTmp} files/maa.tmp && mv files/maa.tmp files/maa.zip'`], { encoding: 'utf8', timeout: 30000 })
        check(copy.status === 0, `测试包写入私有目录失败：${(copy.stderr || copy.stdout || '').trim()}`)
        const verify = spawnSync('adb', [...device, 'shell', `run-as ${testPackage} stat -c%s files/maa.zip`], { encoding: 'utf8', timeout: 15000 })
        check(verify.status === 0 && Number((verify.stdout || '').trim()) === zip.length, `测试包校验失败：期望 ${zip.length} 字节，实际 ${(verify.stdout || '').trim() || '缺失'}`)
      } finally {
        try { unlinkSync(localTmp) } catch { /* 忽略清理失败 */ }
        spawnSync('adb', [...device, 'shell', 'rm', '-f', remoteTmp], { timeout: 10000 })
      }
    }
  }
  return report
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { console.log(JSON.stringify(main(process.argv.slice(2)), null, 2)) }
  catch (error) { console.error(error.message); process.exitCode = 1 }
}
