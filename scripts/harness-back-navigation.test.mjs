import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import test from 'node:test'

const appRoot = resolve(import.meta.dirname, '..')

test('Harness 返回不遍历 WebView 历史', async () => {
  const activity = await readFile(resolve(
    appRoot,
    'android/app/src/main/java/io/deepseekharness/mobile/HarnessActivity.kt',
  ), 'utf8')
  const policy = await readFile(resolve(
    appRoot,
    'android/app/src/main/java/io/deepseekharness/mobile/HarnessExitConfirmationPolicy.kt',
  ), 'utf8')

  assert.match(activity, /private fun handleExitBack\(\)[\s\S]*?exitConfirmationPolicy\.onBackPressed\(SystemClock\.elapsedRealtime\(\)\)/u)
  assert.match(activity, /dialog\.onBackPressedDispatcher\.addCallback\(dialog/u)
  assert.doesNotMatch(activity, /webView\.canGoBack\(\)|webView\.goBack\(\)/u)
  assert.doesNotMatch(activity, /setOnCancelListener\s*\{/u)
  assert.doesNotMatch(policy, /canGoBack|WEB_BACK/u)
})
