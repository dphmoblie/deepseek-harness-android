import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import test from 'node:test'

const service = await readFile(new URL('../android/app/src/main/java/io/deepseekharness/mobile/accessibility/DeepSeekAccessibilityService.kt', import.meta.url), 'utf8')

test('用户开始规则和服务重连都会同步原生规则闸门', () => {
  assert.match(service, /override fun onServiceConnected\(\) \{[^}]*automationEnabled = AutomationControlPolicy\.admits\(automationRuntime\(\)\)/u)
  assert.match(service, /fun applyAutomationRuntime\([^\n]*\{[^}]*automationRuntimeCache = next[^}]*automationEnabled = AutomationControlPolicy\.admits\(next\)/u)
})

function bodyOf(start, end) {
  const from = service.indexOf(start)
  const to = service.indexOf(end, from)
  assert.ok(from >= 0 && to > from, `找不到 ${start} 的函数边界`)
  return service.slice(from, to)
}

test('自我提权护栏在主屏最终动作与副屏读写入口无条件重查', () => {
  const guard = bodyOf('private fun selfPrivilegeGuardReason(', 'private fun containsSelfPrivilegeGuardWindow(')
  assert.match(guard, /RootCommandApprovalActivity\.activeApprovalWindowOpen/u)
  assert.match(guard, /packageName == AccessibilityAutomationPolicy\.SELF_PACKAGE &&/u)
  assert.match(guard, /MainActivity\)\?\.highRiskSettingsVisible == true \|\|\s*containsSelfPrivilegeGuardWindow\(root\)/u)
  assert.doesNotMatch(guard, /allowSensitiveWindows|allowLockscreenAndBurst/u)

  for (const [start, end] of [
    ['private fun executeChecked(', 'private fun observedAction('],
    ['private fun performConfirmedAction(', 'private fun noteAutomationTaskAction('],
    ['internal fun displayRootFor(', 'private fun windowsForDisplay('],
    ['internal fun performNodeActionOnDisplay(', 'private fun findMatchingNodeOnDisplay('],
    ['private fun resolveDisplayInput(', 'private class WriteScope('],
  ]) {
    const body = bodyOf(start, end)
    const guardAt = body.indexOf('selfPrivilegeGuardReason(root)')
    assert.ok(guardAt >= 0, `${start} 必须独立执行自我提权检查`)
    assert.ok(guardAt < body.indexOf('containsSensitiveWindow(root)'), `${start} 的自我提权检查不能随普通敏感窗口权限放开`)
  }
})

test('输入法读取重查应用窗口的自我提权状态并保留普通敏感文本例外', () => {
  const ime = bodyOf('internal fun displayImeRootFor(', 'internal fun injectTextOnDisplay(')
  assert.match(ime, /val applicationRoot = displayWindowRoot\(displayId\) \?: return null/u)
  assert.match(ime, /selfPrivilegeGuardReason\(applicationRoot\)[\s\S]*?finally \{\s*applicationRoot\.recycle\(\)/u)
  assert.ok(ime.indexOf('if (guardReason != null)') < ime.indexOf('val windows = windowsForDisplay(displayId)'))
  assert.doesNotMatch(ime, /containsSensitiveWindow\(/u)
})

test('主屏最终执行按当前权限复核锁屏节流、敏感节点与输入文本', () => {
  const action = bodyOf('private fun performConfirmedAction(', 'private fun noteAutomationTaskAction(')
  assert.match(action, /val burstUnlocked = allowLockscreenAndBurst\(\)/u)
  assert.match(action, /if \(!burstUnlocked && isLockedOrScreenOff\(\)\)/u)
  assert.match(action, /if \(!burstUnlocked && now - lastActionAt < ACTION_INTERVAL_MS\)/u)
  assert.match(action, /val sensitiveUnlocked = allowSensitiveWindows\(\)/u)
  assert.match(action, /if \(!sensitiveUnlocked && containsSensitiveWindow\(root\)\)/u)
  assert.match(action, /node\.packageName\?\.toString\(\) != packageName \|\| \(!sensitiveUnlocked && \(node\.isPassword \|\|\s*AccessibilityAutomationPolicy\.containsSensitiveText\(node\.viewIdResourceName\)\)\)/u)
  assert.match(action, /"setText" -> if \(!node\.isEditable \|\| request\.text == null \|\|\s*\(!sensitiveUnlocked && AccessibilityAutomationPolicy\.containsSensitiveText\(request\.text\)\)/u)
  assert.match(action, /packageName != request\.packageName \|\| !AccessibilityAutomationStore\.packageAllowed\(this, packageName\)/u)
})
