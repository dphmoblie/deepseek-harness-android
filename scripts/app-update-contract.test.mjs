import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')
const plugin = (await readFile(resolve(root, 'android/app/src/main/java/io/deepseekharness/mobile/MobileRuntimePlugin.kt'), 'utf8')).replace(/\r\n/gu, '\n')
const catalog = (await readFile(resolve(root, 'android/app/src/main/java/io/deepseekharness/mobile/runtime/AppReleaseCatalog.kt'), 'utf8')).replace(/\r\n/gu, '\n')
const gradle = (await readFile(resolve(root, 'android/app/build.gradle'), 'utf8')).replace(/\r\n/gu, '\n')
const workflow = (await readFile(resolve(root, '.github/workflows/android-build.yml'), 'utf8')).replace(/\r\n/gu, '\n')

function method(name) {
  const start = plugin.indexOf(`    fun ${name}(call: PluginCall)`)
  assert.ok(start >= 0, `缺少桥接方法 ${name}`)
  const end = plugin.indexOf('\n    @PluginMethod', start)
  assert.ok(end > start, `找不到 ${name} 的后续方法边界`)
  return plugin.slice(start, end)
}

test('应用更新写操作共用进程级更新锁，只读查询与纯本地读不互相阻塞且不占运行时审计锁', async () => {
  const companion = plugin.slice(plugin.indexOf('    companion object {'), plugin.indexOf('    override fun load('))
  const shared = await readFile(new URL('../android/app/src/main/java/io/deepseekharness/mobile/runtime/AppUpdateOperations.kt', import.meta.url), 'utf8')
  assert.match(shared, /object AppUpdateOperations \{\s*val lock = ReentrantLock\(\)/u)
  assert.match(shared, /lock\.withLock/u)
  assert.match(companion, /private val appUpdateOperationLock = io\.deepseekharness\.mobile\.runtime\.AppUpdateOperations\.lock/u)
  for (const name of ['setAppUpdateChannel', 'downloadAppUpdate', 'installAppUpdate', 'openAppUpdateInstallSettings']) {
    assert.match(method(name), /audited\(AuditEvent\.APP_UPDATE, appUpdateOperationLock\)/u, name)
  }
  assert.match(method('getAppUpdateState'), /auditedUnlocked\(AuditEvent\.APP_UPDATE\)/u)
  const localState = method('getAppUpdateLocalState').split('\n    }')[0]
  assert.doesNotMatch(localState, /appUpdateOperationLock|auditedOperationLock/u)
  assert.match(localState, /localState\(/u)
  assert.match(plugin, /private fun <T> audited\(event: AuditEvent, lock: ReentrantLock = auditedOperationLock, operation: \(\) -> T\): T \{\s*return lock\.withLock/u)
})

test('启动与打开在桥后台队列前检查长操作，启动审计不持有全局操作锁', () => {
  for (const name of ['startHarness', 'openHarness', 'openHarnessExternal']) {
    const body = method(name)
    const gate = body.indexOf('checkStartOperationIdle(call')
    assert.ok(gate >= 0 && gate < body.indexOf('execute(call)'), name)
  }
  const start = method('startHarness')
  assert.match(start, /auditedUnlocked\(AuditEvent\.RUNTIME_START\)/u)
  assert.doesNotMatch(start, /audited\(/u)
})

test('频道切换先同步落盘，远端刷新失败时返回新频道本地态而不丢弃选择或泄露旧候选', () => {
  const change = method('setAppUpdateChannel')
  const save = change.indexOf('AppUpdateChannel.save(context, channel)')
  const check = change.indexOf('cache.state(installed, installAllowed, channel, forceRefresh = true)')
  const fallback = change.indexOf('cache.localState(installed, installAllowed, channel, refreshFailed = true)')
  assert.ok(save >= 0 && check > save && fallback > check)
})

test('测试版 APK 构建注入 -mobile- 构建后缀，正式版保持无后缀', () => {
  assert.match(gradle, /System\.getenv\('DSH_APP_VERSION_SUFFIX'\)/u)
  assert.match(gradle, /versionNameSuffix appVersionSuffix/u)
  assert.match(workflow, /export DSH_APP_VERSION_SUFFIX=""/u)
  assert.match(workflow, /export DSH_APP_VERSION_SUFFIX="-mobile-\$\{GITHUB_RUN_NUMBER\}"/u)
})

test('应用更新桥接保留原生缓存兼容默认值', () => {
  const state = method('getAppUpdateState')
  assert.match(state, /\} else false/u)
})

test('安装权限查询只读取本地状态，不触发远端更新检查', () => {
  const permission = method('getAppUpdateInstallPermission').split('\n    }')[0]
  assert.match(permission, /JSObject\(\)\.put\("granted", AppReleaseCatalog\.installAllowed\(context\)\)/u)
  assert.doesNotMatch(permission, /AppUpdateCache|requireAppUpdate\(/u)
})

test('安装必须核对当前发布，并只读取对应版本的已下载包', () => {
  const install = method('installAppUpdate')
  assert.match(method('downloadAppUpdate'), /val release = requireAppUpdate\(call\)/u)
  assert.match(method('downloadAppUpdate'), /AppUpdateStorage\.partialFile\(context\.cacheDir, release\.version, release\.sha256\)/u)
  assert.match(method('downloadAppUpdate'), /AppUpdateStorage\.commit\(context\.cacheDir, release\.version, release\.sha256\)/u)
  assert.match(install, /val release = requireAppUpdate\(call\)/u)
  assert.match(install, /AppUpdateInstallPolicy\.requireInstallable\(\s*AppReleaseCatalog\.installAllowed\(context\),\s*AppUpdateStorage\.downloaded\(context\.cacheDir, release\.version, release\.sha256\),\s*release,/u)
  assert.ok(install.indexOf('requireAppUpdate(call)') < install.indexOf('AppUpdateInstallPolicy.requireInstallable('))
  assert.match(plugin, /AppUpdateInstallPolicy\.requireCandidate\(release, call\.data\.opt\("version"\), call\.data\.opt\("sha256"\)\)/u)
})

test('测试频道在更新后有独立的冗余持久化与恢复路径', () => {
  assert.match(catalog, /private const val PREFS_NAME = "dsh-app-update-channel"/u)
  assert.match(catalog, /private const val BACKUP_FILE_NAME = "\.dsh-app-update-channel"/u)
  assert.match(catalog, /Files\.isRegularFile\(path, LinkOption\.NOFOLLOW_LINKS\)/u)
  assert.match(catalog, /readBackup\(app\)/u)
  assert.match(catalog, /edit\(\)\.putString\(KEY_CHANNEL, recovered\.id\)\.commit\(\)/u)
  assert.match(catalog, /output\.fd\.sync\(\)/u)

  const loadStart = catalog.indexOf('fun load(context: Context)')
  const storedRead = catalog.indexOf('val stored =', loadStart)
  const backupRead = catalog.indexOf('val recovered =', loadStart)
  assert.ok(loadStart >= 0 && storedRead > loadStart && backupRead > storedRead, 'SharedPreferences 应先于副本作为主存储读取')

  const saveStart = catalog.indexOf('fun save(context: Context, channel: AppUpdateChannel)')
  const prefsCommit = catalog.indexOf('val ok = prefs.edit().putString(KEY_CHANNEL, channel.id).commit()', saveStart)
  const backupWrite = catalog.indexOf('runCatching { writeBackup(app, channel) }', saveStart)
  assert.ok(saveStart >= 0 && prefsCommit > saveStart && backupWrite > prefsCommit, '主存储提交成功后才更新副本')
})

test('主存储优先，避免陈旧副本覆盖用户刚保存的频道，并加同步互斥', () => {
  const load = catalog.slice(catalog.indexOf('fun load(context: Context)'))
  assert.ok(load.indexOf('val stored =') < load.indexOf('val recovered ='), 'load 必须先读 SharedPreferences')
  assert.match(catalog, /@Synchronized\s*\n\s*fun load\(context: Context\)/u)
  assert.match(catalog, /@Synchronized\s*\n\s*fun save\(context: Context, channel: AppUpdateChannel\)/u)
  assert.match(load, /defaultForInstalled\(/u)
  const save = catalog.slice(catalog.indexOf('fun save(context: Context, channel: AppUpdateChannel)'))
  assert.ok(save.indexOf('prefs.edit().putString(KEY_CHANNEL, channel.id).commit()') < save.indexOf('runCatching { writeBackup(app, channel) }'), 'save 必须先提交主存储')
})
