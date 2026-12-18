import { appendFile, lstat, mkdir, readdir, realpath, unlink } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, join, normalize, parse, relative, resolve, sep } from 'node:path'
import { assert, CompanionError, requestId as requestIdPattern } from './rpc.mjs'
import { validateShellScript } from './shell.mjs'

const EXECUTION_MS = 60_000
const CLEANUP_MS = 4_000
const STREAM_BYTES = 4096
const DAY_MS = 86_400_000
const RETENTION_DAYS = 90
const FILE_DATE = /^(\d{4}-\d{2}-\d{2})\.jsonl$/u
const KEEP_ENV = new Set(['PATH', 'PATHEXT', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'TMP', 'WINDIR'])
const POWERSHELL_COMMAND = Buffer.from([
  '$encoding = [System.Text.UTF8Encoding]::new($false)',
  '[Console]::InputEncoding = $encoding',
  '[Console]::OutputEncoding = $encoding',
  '$OutputEncoding = $encoding',
  '$ErrorActionPreference = "Stop"',
  '$ProgressPreference = "SilentlyContinue"',
  '$global:LASTEXITCODE = $null',
  '& ([ScriptBlock]::Create([Console]::In.ReadToEnd()))',
  '$shellSucceeded = $?',
  'if ($null -ne $LASTEXITCODE) { exit $LASTEXITCODE }',
  'if (-not $shellSucceeded) { exit 1 }',
].join('\n'), 'utf16le').toString('base64')

function inside(parent, path) {
  const suffix = relative(parent, path)
  return suffix === '' || !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep)
}

async function workspaceDirectory(input, protectedDirectories) {
  assert(typeof input === 'string' && /^[a-z]:[\\/]/iu.test(input) && !/[\x00-\x1f]/u.test(input),
    'SHELL_WORKSPACE_INVALID', '所选会话没有可用的本机工作目录')
  const normalized = normalize(input).replace(/[\\/]+$/u, '')
  const directory = await realpath(input).catch(() => null)
  const identity = directory && await lstat(directory, { bigint: true }).catch(() => null)
  assert(directory && parse(directory).root !== directory && directory.toLowerCase() === normalized.toLowerCase() &&
    identity?.isDirectory(),
  'SHELL_WORKSPACE_INVALID', '请在电脑上选择实际存在的本地工作目录')
  for (const path of protectedDirectories) {
    const protectedPath = await realpath(path).catch(() => path)
    assert(!inside(directory, protectedPath) && !inside(protectedPath, directory),
      'SHELL_WORKSPACE_INVALID', '请为协同命令选择独立于 DSH 配置和审计数据的工作目录')
  }
  return { directory, identity }
}

function createAudit(directory) {
  let prunedDay
  return async ({ id, state, exitCode, errorCode }) => {
    const at = new Date().toISOString()
    const day = at.slice(0, 10)
    const path = join(directory, day + '.jsonl')
    try {
      await mkdir(directory, { recursive: true, mode: 0o700 })
      assert((await lstat(directory)).isDirectory(), 'SHELL_AUDIT_UNAVAILABLE', '电脑无法保存命令审计')
      const existing = await lstat(path).catch(error => {
        if (error.code !== 'ENOENT') throw error
      })
      assert(!existing || existing.isFile(), 'SHELL_AUDIT_UNAVAILABLE', '电脑无法保存命令审计')
      await appendFile(path, JSON.stringify({ at, request_id: id, state, exit_code: exitCode, error_code: errorCode }) + '\n',
        { encoding: 'utf8', mode: 0o600 })
    } catch {
      throw new CompanionError('SHELL_AUDIT_UNAVAILABLE', '电脑无法保存命令审计')
    }
    if (day === prunedDay) return
    prunedDay = day
    const cutoff = Date.now() - RETENTION_DAYS * DAY_MS
    const files = await readdir(directory, { withFileTypes: true }).catch(() => [])
    // 文件覆盖完整的 UTC 自然日，只清理当天最后一条记录也已超期的审计文件。
    for (const file of files) {
      const date = FILE_DATE.exec(file.name)?.[1]
      if (date && file.isFile() && Date.parse(date) + DAY_MS <= cutoff) await unlink(join(directory, file.name)).catch(() => {})
    }
  }
}

function processEnvironment() {
  const env = Object.fromEntries(Object.keys(process.env)
    .filter(key => !KEEP_ENV.has(key.toUpperCase()) || key.toUpperCase() === 'PATH')
    .map(key => [key, undefined]))
  // 本机工具可从绝对 PATH 查找。空项、相对目录和远端提供的环境变量均不进入执行环境。
  env.PATH = (process.env.PATH ?? '').split(';')
    .map(entry => entry.trim().replace(/^"|"$/gu, ''))
    .filter(entry => /^[a-z]:[\\/]/iu.test(entry))
    .join(';')
  for (const key of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY', 'NODE_USE_ENV_PROXY']) env[key] = undefined
  return env
}

function runnerFailed(exitCode, stderr, rules) {
  if (exitCode === null || exitCode === 0) return false
  const lines = stderr.toLowerCase().split(/\r?\n/u)
  return rules.some(rule => (!rule.allowedExitCodes || rule.allowedExitCodes.includes(exitCode)) &&
    rule.fatalSignatures.some(signature => signature.trim() && lines.some(line =>
      line.includes(signature.toLowerCase()) &&
      !rule.informationalLines?.some(info => line === info.toLowerCase()))))
}

export function createDesktopShell({ sandbox, subprocess } = {}) {
  if (process.platform !== 'win32' || typeof sandbox?.confine !== 'function' || typeof subprocess?.spawn !== 'function') return
  const dshDirectory = resolve(process.env.DSH_HOME || join(homedir(), '.dsh'))
  const stateDirectory = resolve(process.env.DSH_COMPANION_LAN_STATE_DIR || join(dshDirectory, 'companion-gateway'))
  const audit = createAudit(join(stateDirectory, 'shell-audit'))

  async function execute({ script, cwd }, signal) {
    validateShellScript(script)
    const timeout = AbortSignal.timeout(EXECUTION_MS)
    const operation = signal ? AbortSignal.any([signal, timeout]) : timeout
    operation.throwIfAborted()
    const { directory, identity } = await workspaceDirectory(cwd, [dshDirectory, stateDirectory])
    const windows = process.env.SystemRoot || 'C:\\Windows'
    const program = join(windows, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const argv = [program, '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', POWERSHELL_COMMAND]
    let prepared
    try {
      // 由 DSH 的本机受限令牌提供进程权限。脚本正文通过标准输入传递，不进入进程参数。
      prepared = await sandbox.confine(argv, { mode: 'workspace-write', workspaceRoot: directory }, operation)
    } catch {
      if (signal?.aborted) throw signal.reason
      if (timeout.aborted) throw new CompanionError('SHELL_TIMEOUT', '电脑命令运行超时')
      throw new CompanionError('SHELL_SANDBOX_UNAVAILABLE', '电脑无法启动受限命令环境')
    }
    assert((prepared?.enforcement === 'partial' || prepared?.enforcement === 'full') &&
      typeof prepared.argv?.[0] === 'string' && isAbsolute(prepared.argv[0]) &&
      normalize(prepared.argv[0]).toLowerCase() !== program.toLowerCase(),
    'SHELL_SANDBOX_UNAVAILABLE', '电脑无法启动受限命令环境')
    // 准备沙箱期间工作区可能被移动或替换，启动前再核对同一目录对象。
    const current = await lstat(directory, { bigint: true }).catch(() => null)
    assert(current?.isDirectory() && current.dev === identity.dev && current.ino === identity.ino,
      'SHELL_WORKSPACE_INVALID', '会话工作目录已变化，请在执行设备重新选择')
    operation.throwIfAborted()

    let handle
    let outcome
    try {
      handle = subprocess.spawn({
        argv: prepared.argv, cwd: directory, signal: operation, graceMs: 250,
        env: processEnvironment(),
        stdio: { stdin: { data: script }, stdout: { maxBytes: STREAM_BYTES }, stderr: { maxBytes: STREAM_BYTES } },
      })
      outcome = await handle.done
    } catch {
      if (signal?.aborted) throw signal.reason
      if (timeout.aborted) throw new CompanionError('SHELL_TIMEOUT', '电脑命令运行超时')
      throw new CompanionError('SHELL_EXECUTION_FAILED', '电脑无法执行协同命令')
    } finally {
      // 命令自己退出后也回收剩余子进程。确认进程树已经停止再返回执行回执。
      if (handle) {
        let empty = false
        try {
          handle.terminate()
          empty = await handle.waitForExit(AbortSignal.timeout(CLEANUP_MS))
        } catch {
          // 宿主无法终止或观察进程时，取消信号本身不能证明进程树已清空。
        }
        assert(empty === true, 'SHELL_CLEANUP_UNCONFIRMED', '电脑未能确认命令的子进程已全部停止')
      }
    }
    signal?.throwIfAborted()
    assert(!timeout.aborted, 'SHELL_TIMEOUT', '电脑命令运行超时')
    assert(Number.isSafeInteger(outcome.exitCode) && outcome.exitCode >= 0,
      'SHELL_EXECUTION_FAILED', '电脑命令已中断')
    const output = handle.collected.stdout.readFrom(0)
    const diagnostics = handle.collected.stderr.readFrom(0)
    assert(!runnerFailed(outcome.exitCode, diagnostics.text, prepared.runnerFailureRules ?? []),
      'SHELL_SANDBOX_UNAVAILABLE', '电脑无法启动受限命令环境')
    return {
      exit_code: outcome.exitCode,
      text: [output.text, diagnostics.text].filter(Boolean).join('\n'),
      truncated: output.lossy || diagnostics.lossy,
    }
  }

  return async function executeDesktopShell(request, signal) {
    const id = request.requestId
    assert(typeof id === 'string' && requestIdPattern.test(id), 'SHELL_INVALID', '命令任务标识无效')
    await audit({ id, state: 'started' })
    let result
    try {
      result = await execute(request, signal)
    } catch (error) {
      const errorCode = error instanceof CompanionError ? error.code : 'SHELL_EXECUTION_FAILED'
      const cancelled = signal?.aborted && errorCode !== 'SHELL_CLEANUP_UNCONFIRMED'
      try {
        await audit({ id, state: cancelled ? 'cancelled' : 'failed', errorCode })
      } catch (auditError) {
        if (errorCode !== 'SHELL_CLEANUP_UNCONFIRMED') throw auditError
      }
      throw error
    }
    await audit({ id, state: 'finished', exitCode: result.exit_code })
    return result
  }
}
