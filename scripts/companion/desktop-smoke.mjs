import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import { createCompanionServer } from './server.mjs'
import { main as runWindowsClient } from './windows-client.mjs'

const execute = promisify(execFile)
const pluginDirectory = fileURLToPath(new URL('./dsh-plugin/', import.meta.url))
const doneText = '协同宿主测试已完成'

function resolveCli(explicit, scope, filename) {
  if (explicit) return resolve(explicit)
  const root = dirname(process.execPath)
  const candidates = [join(root, 'node_modules', scope, filename), join(root, '..', 'lib', 'node_modules', scope, filename)]
  return candidates.find(candidate => existsSync(candidate))
}

function toolResult(request, id) {
  return request.messages?.flatMap(message => Array.isArray(message.content) ? message.content : [])
    .find(block => block.type === 'tool_result' && block.tool_use_id === id)
}

function streamMessage(response, model, block) {
  const isTool = block.type === 'tool_use'
  const events = [
    { type: 'message_start', message: { id: 'msg_local', type: 'message', role: 'assistant', model, content: [], usage: { input_tokens: 1, output_tokens: 0 } } },
    { type: 'content_block_start', index: 0, content_block: isTool ? { ...block, input: {} } : { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: isTool
      ? { type: 'input_json_delta', partial_json: JSON.stringify(block.input) }
      : { type: 'text_delta', text: block.text } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: isTool ? 'tool_use' : 'end_turn' }, usage: { output_tokens: 1 } },
    { type: 'message_stop' },
  ]
  response.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8' })
  response.end(events.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''))
}

function modelServer(content) {
  const updated = `${content}-updated`
  const steps = [
    { name: 'companion_devices', input: {}, expected: ['pc-files', 'windows-inbox', 'windows'] },
    { name: 'companion_list_files', input: { workspaceId: 'pc-files' }, expected: ['succeeded', 'report.txt'] },
    { name: 'companion_read_file', input: { workspaceId: 'pc-files', relativePath: 'report.txt' }, expected: ['succeeded', content] },
    { name: 'companion_send_text', input: { relativePath: 'received.txt', platform: 'windows', content }, expected: ['succeeded', 'received.txt'] },
    { name: 'companion_replace_file', input: data => {
      const read = toolResult(data, 'toolu_local_companion_read_file')
      const taskId = JSON.stringify(read.content).match(/tsk_[a-z0-9]+/u)?.[0]
      assert.ok(taskId, '读取回执缺少任务标识')
      return { readTaskId: taskId, content: updated }
    }, expected: ['succeeded', 'report.txt'] },
  ]
  let verified = false
  let failure
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== 'POST' || request.url !== '/v1/messages') {
        response.writeHead(404).end()
        return
      }
      const chunks = []
      let size = 0
      for await (const chunk of request) {
        size += chunk.length
        if (size > 2 * 1024 * 1024) throw new Error('模拟模型收到过大的请求')
        chunks.push(chunk)
      }
      const data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
      if (!data.tools?.some(tool => tool.name === 'companion_read_file')) {
        // 标题等辅助生成无工具，保持主对话工具验证的状态不变。
        streamMessage(response, data.model, { type: 'text', text: '协同验收' })
        return
      }
      for (const { name, input, expected } of steps) {
        const id = 'toolu_local_' + name
        const result = toolResult(data, id)
        if (!result) {
          assert.ok(data.tools.some(tool => tool.name === name), `DSH 未注册工具 ${name}`)
          streamMessage(response, data.model, { type: 'tool_use', id, name, input: typeof input === 'function' ? input(data) : input })
          return
        }
        assert.equal(result.is_error ?? false, false, `工具 ${name} 执行失败`)
        const rendered = JSON.stringify(result.content)
        for (const value of expected) assert.ok(rendered.includes(value), `工具 ${name} 的回执缺少预期结果`)
      }
      verified = true
      streamMessage(response, data.model, { type: 'text', text: doneText })
    } catch (error) {
      failure ??= error
      response.writeHead(400, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { type: 'invalid_request_error', message: '宿主验收请求未通过校验' } }))
    }
  })
  return {
    server,
    verify() {
      if (failure) throw failure
      assert.equal(verified, true, '模型未收到全部协同工具回执')
    },
  }
}

function childEnvironment(temporary) {
  // 独立目录和最小环境阻止验收读取个人模型供应商配置。
  const allowed = new Set(['path', 'systemroot', 'systemdrive', 'windir', 'comspec', 'pathext', 'lang', 'lc_all'])
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => allowed.has(key.toLowerCase())))
  return { ...env, DSH_HOME: join(temporary, 'dsh-home'), USERPROFILE: temporary,
    APPDATA: temporary, LOCALAPPDATA: temporary, TEMP: temporary, TMP: temporary,
    NPM_CONFIG_USERCONFIG: join(temporary, 'npmrc'), NPM_CONFIG_CACHE: join(temporary, 'npm-cache') }
}

async function smoke() {
  const dsh = resolveCli(process.argv[2] || process.env.DSH_COMPANION_SMOKE_DSH, '@deepseek-ai/dsh', 'lib/bin.js')
  const npm = resolveCli(process.env.DSH_COMPANION_SMOKE_NPM, 'npm', 'bin/npm-cli.js')
  if (!dsh || !npm) throw new Error('找不到 DSH 或 npm 的 Node.js 入口，请传入 DSH 入口路径或设置 DSH_COMPANION_SMOKE_NPM')
  const temporary = await mkdtemp(join(tmpdir(), 'dsh-companion-desktop-'))
  const env = childEnvironment(temporary)
  const runNode = (entry, args, values = {}) => execute(process.execPath, [entry, ...args], {
    cwd: temporary, env: { ...env, ...values }, timeout: 45_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
  })
  const content = 'dsh-companion-' + randomBytes(12).toString('hex')
  const token = randomBytes(32).toString('base64url')
  const model = modelServer(content)
  const controller = new AbortController()
  let companion
  let worker
  try {
    const { stdout: versionOutput } = await runNode(dsh, ['--version'])
    const version = versionOutput.trim()
    assert.match(version, /^0\.2\.[12]-rc\.5$/u, 'DSH 版本未列入插件兼容范围')
    const { stdout: packageOutput } = await runNode(npm, ['pack', pluginDirectory, '--pack-destination', temporary, '--json', '--offline'])
    const [{ filename }] = JSON.parse(packageOutput)
    await runNode(dsh, ['plugin', '--profile', 'headless', 'add', join(temporary, filename), '--offline'])
    const { stdout: config } = await runNode(dsh, ['--profile', 'headless', '--dump-config'])
    assert.match(config, /id: companion-tools/u)

    const workspace = join(temporary, 'workspace')
    const inbox = join(temporary, 'inbox')
    await Promise.all([mkdir(workspace), mkdir(inbox)])
    await writeFile(join(workspace, 'report.txt'), content, 'utf8')
    companion = createCompanionServer({ stateDir: join(temporary, 'companion'), token,
      stateKey: randomBytes(32).toString('base64url') })
    const { url } = await companion.start()
    const ready = Promise.withResolvers()
    worker = runWindowsClient([
      'run', '--server', url, '--registration-token', token, '--workspace', workspace,
      '--workspace-id', 'pc-files', '--inbox', inbox, '--workspace-write', '--poll-ms', '50',
    ], { signal: controller.signal, onReady: ready.resolve })
    await Promise.race([
      ready.promise,
      worker.then(() => { throw new Error('Windows 伴随端尚未就绪便已退出') }),
      delay(8000, undefined, { ref: false }).then(() => { throw new Error('等待 Windows 伴随端就绪超时') }),
    ])
    await new Promise((resolveListen, rejectListen) => {
      model.server.once('error', rejectListen)
      model.server.listen(0, '127.0.0.1', resolveListen)
    })
    const baseUrl = 'http://127.0.0.1:' + model.server.address().port
    const { stdout } = await runNode(dsh, ['--profile', 'headless', '使用协同工具读取和发送验收文件'], {
      DEEPSEEK_API_KEY: 'sk-' + randomBytes(16).toString('hex'),
      DEEPSEEK_BASE_URL: baseUrl,
      DSH_COMPANION_ENDPOINT: url,
      DSH_COMPANION_ENROLLMENT_TOKEN: token,
    })
    model.verify()
    assert.ok(stdout.includes(doneText), '真实 DSH 对话未正常结束')
    assert.equal(await readFile(join(inbox, 'received.txt'), 'utf8'), content)
    assert.equal(await readFile(join(workspace, 'report.txt'), 'utf8'), `${content}-updated`)
    console.log(`DSH ${version} 宿主通过设备查询、目录列举、文件读取、收件和原文件修改验收。`)
  } finally {
    controller.abort()
    try {
      await worker?.catch(() => {})
      if (model.server.listening) await new Promise(resolveClose => {
        model.server.close(resolveClose)
        model.server.closeAllConnections()
      })
      await companion?.close()
    } finally {
      // 只清理本次 mkdtemp 创建的独立目录。
      await rm(temporary, { recursive: true, force: true })
    }
  }
}

try {
  await smoke()
} catch (error) {
  // 子进程异常会带命令和输出，避免直接打印对象，输出限于本地验收上下文。
  console.error(error.message)
  if (error.stderr) console.error(error.stderr.trim())
  process.exitCode = 1
}
