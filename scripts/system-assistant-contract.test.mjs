import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

const android = path => readFileSync(new URL(`../android/app/src/main/${path}`, import.meta.url), 'utf8')
const kotlin = path => android(`java/io/deepseekharness/mobile/${path}.kt`)
const manifest = android('AndroidManifest.xml')
const entry = kotlin('AssistantEntryActivity')
const overlay = kotlin('OverlayBallService')

test('助理仅由独立、受系统权限保护的临时入口响应，桌面入口保持原样', () => {
  const activity = manifest.match(/<activity\s+android:name="\.AssistantEntryActivity"[\s\S]*?<\/activity>/u)?.[0]
  assert.ok(activity)
  assert.match(activity, /android:exported="true"/u)
  assert.match(activity, /android:permission="android\.permission\.ACCESS_VOICE_INTERACTION_SERVICE"/u)
  assert.match(activity, /android:noHistory="true"/u)
  assert.match(activity, /android:excludeFromRecents="true"/u)
  assert.match(activity, /android\.intent\.category\.DEFAULT/u)
  assert.match(activity, /android\.intent\.action\.ASSIST"/u)
  assert.doesNotMatch(activity, /LAUNCHER|\.MAIN"/u)
  assert.doesNotMatch(manifest.replace(activity, ''), /android\.intent\.action\.ASSIST"/u)
})

test('唤醒丢弃外部参数，锁屏、离开页面、过期运行周期均不打开小窗', () => {
  assert.match(entry, /savedInstanceState == null && intent\?\.action == Intent\.ACTION_ASSIST && intent\?\.data == null/u)
  assert.match(entry, /setIntent\(Intent\(\)\)/u)
  assert.doesNotMatch(entry, /get\w*Extra\(|\.extras|\.clipData|\.putExtra\(|\.startHarness\(|authorizeHarness|startService\(/u)
  assert.match(entry, /!keyguard\.isDeviceLocked && !keyguard\.isKeyguardLocked && .*\.isInteractive/u)
  assert.match(entry, /onPause\(\)[\s\S]*?finish\(\)/u)
  assert.match(entry, /SystemAssistant\.Status\.OTHER\) return Destination\.Ignore/u)
  assert.match(entry, /Dispatchers\.IO[\s\S]*?isFinishing \|\| isDestroyed \|\| !unlocked\(\)[\s\S]*?!result\.current\(\)[\s\S]*?openForAssistant/u)
  assert.match(kotlin('runtime/MobileRuntimeController'), /!closed\.get\(\) && !operations\.isActive\(\) && currentStartEpoch\(\) == epoch && supervisor\.stillOwnsAccess\(access\)/u)
  assert.match(kotlin('runtime/RuntimeSupervisor'), /stillOwnsAccess\(access: HarnessAccess\): Boolean = harnessAccess === access/u)
})

test('仅复用已授权的悬浮球，重复唤醒保留草稿，失败回到已有内部入口', () => {
  const open = overlay.slice(overlay.indexOf('private fun openAssistantConversation'), overlay.indexOf('private fun showConversation'))
  assert.match(open, /!ballAttached \|\| !Settings\.canDrawOverlays\(this\) \|\| !runtimeStore\.overlayBallEnabled\(\)\) return false/u)
  assert.match(open, /conversationAccess === access[\s\S]*?return true[\s\S]*?detachConversation\(\)[\s\S]*?showConversation\(access\)/u)
  assert.doesNotMatch(open, /toggleConversation|startForeground|startHarness/u)
  assert.match(overlay, /activeService\?\.openAssistantConversation\(access\) == true/u)
  assert.match(entry, /openForAssistant[\s\S]*?startActivity\(Intent\(this@AssistantEntryActivity, KeepAliveEntryActivity::class\.java\)\)/u)
})

test('助理设置限系统导出页面，角色只读，无直接授权或改写系统设置', () => {
  const settings = kotlin('SystemAssistant')
  assert.match(settings, /isRoleHeld\(RoleManager\.ROLE_ASSISTANT\)/u)
  assert.match(settings, /Settings\.ACTION_VOICE_INPUT_SETTINGS, Settings\.ACTION_MANAGE_DEFAULT_APPS_SETTINGS/u)
  assert.match(settings, /MATCH_SYSTEM_ONLY[\s\S]*?it\.exported[\s\S]*?setClassName\(info\.packageName, info\.name\)/u)
  assert.doesNotMatch(settings, /createRequestRoleIntent|Settings\.Secure\.put|addRoleHolder/u)
})

test('完成气泡在代次、轮次和频率检查后派发，只使用现有服务并按时清除', () => {
  const notification = kotlin('runtime/TaskNotification')
  const receipt = notification.slice(notification.indexOf('private fun recordTurn('))
  assert.match(receipt, /parsed\.run != harnessRunId[\s\S]*?turnActivity\.record\([\s\S]*?turnCompletionState\.claim\(now\)[\s\S]*?if \(parsed\.showCompletionBubble\) OverlayBallService\.showTaskCompletion\(now\)/u)
  assert.match(notification, /harnessRunId = runId\s+OverlayBallService\.dismissTaskCompletion\(\)/u)
  const show = overlay.slice(overlay.indexOf('internal fun showTaskCompletion'), overlay.indexOf('internal fun dismissTaskCompletion'))
  assert.match(show, /activeService \?: return[\s\S]*?activeService !== this \|\| !ballAttached \|\| dragInProgress/u)
  assert.match(show, /overlayBallEnabled\(\)[\s\S]*?completionBubble\.show\(/u)
  const bubble = kotlin('overlay/TaskCompletionBubble')
  assert.match(bubble, /setText\(R\.string\.task_notification_turn_completed_title\)/u)
  assert.match(bubble, /FLAG_NOT_FOCUSABLE or WindowManager\.LayoutParams\.FLAG_NOT_TOUCHABLE/u)
  assert.match(bubble, /SCREEN_STATE_OFF[\s\S]*?dismiss\(\)/u)
  assert.match(bubble, /postDelayed\(expire, remaining\)/u)
})
