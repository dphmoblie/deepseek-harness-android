import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

const bash = process.platform === 'win32'
  ? [process.env.ProgramFiles, 'C:/Program Files']
    .filter(Boolean).map(root => join(root, 'Git/bin/bash.exe')).find(existsSync) ?? 'bash'
  : 'bash'

test('沙箱运行器执行浅层布局的启动器并兼容旧隔离布局', async t => {
  const root = await mkdtemp(join(tmpdir(), 'dsh-sandbox-runner-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const script = await readFile(new URL('../android/app/src/main/assets/support/sandbox-runner.sh', import.meta.url), 'utf8')
  const input = script.replaceAll('\r\n', '\n').replaceAll('/opt/dsh/', './opt/dsh/')
  const stage = async (relative, label) => {
    const target = join(root, 'opt/dsh/node_modules', relative, 'bin/landlock-run')
    await mkdir(dirname(target), { recursive: true })
    await writeFile(target, `#!/bin/sh\nprintf '%s\\n' '${label}'\n`, { mode: 0o755 })
  }
  const run = () => spawnSync(bash, ['--noprofile', '--norc', '-s', '--', '--', '/bin/true'], {
    cwd: root,
    encoding: 'utf8',
    env: { ...process.env, DSH_MOBILE_LANDLOCK_RUN: '', DSH_MOBILE_NATIVE_LIB: '/dev' },
    input,
  })

  await stage('.pnpm/@deepseek-ai+node-addon-system-linux-arm64@0.1.0/node_modules/@deepseek-ai/node-addon-system-linux-arm64', 'isolated')
  const isolated = run()
  assert.equal(isolated.status, 0, isolated.error?.message ?? isolated.stderr)
  assert.equal(isolated.stdout.trim(), 'isolated')

  await stage('@deepseek-ai/node-addon-system-linux-arm64', 'hoisted')
  const hoisted = run()
  assert.equal(hoisted.status, 0, hoisted.error?.message ?? hoisted.stderr)
  assert.equal(hoisted.stdout.trim(), 'hoisted')
})
