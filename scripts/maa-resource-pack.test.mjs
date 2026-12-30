import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { inspect, main } from './maa-resource-pack.mjs'

function makeSamplePackage() {
  const root = mkdtempSync(join(tmpdir(), 'dsh-maa-test-'))
  mkdirSync(join(root, 'resource', 'tasks'), { recursive: true })
  mkdirSync(join(root, 'resource', 'pipeline'), { recursive: true })
  writeFileSync(join(root, 'interface.json'), JSON.stringify({
    interface_version: 2,
    name: 'sample',
    import: ['resource/tasks/daily.json'],
  }))
  writeFileSync(join(root, 'resource', 'tasks', 'daily.json'), JSON.stringify({
    group: [{ name: 'daily' }],
    preset: [{ name: '日常', task: [{ name: '签到', enabled: true }] }],
    task: [{ name: '签到', entry: 'Start', option: ['开关'] }],
    option: {
      开关: { type: 'switch', default_case: 'Yes', cases: [{ name: 'Yes' }, { name: 'No' }] },
    },
  }))
  writeFileSync(join(root, 'resource', 'pipeline', 'daily.json'), JSON.stringify({
    Start: {
      recognition: { type: 'Custom', param: { custom_recognition: 'Count', custom_recognition_param: { target: 1 } } },
      next: ['Ext'],
    },
    Ext: {
      recognition: { type: 'Custom', param: { custom_recognition: 'my_python_ext' } },
      action: { type: 'StopTask' },
    },
  }))
  return root
}

test('maa-resource-pack validates, bundles and supports push-test dry-run', () => {
  const root = makeSamplePackage()
  const outZip = join(root, 'out.zip')
  try {
    const { report } = inspect(root)
    assert.equal(report.tasks, 1)
    assert.equal(report.options, 1)
    assert.equal(report.nodes, 2)
    assert.equal(report.builtinNodes, 1)
    assert.equal(report.externalNodes, 1)
    assert.deepEqual(report.external, ['my_python_ext'])

    const bundled = main(['bundle', '--source', root, '--out', outZip])
    assert.ok(bundled.zipBytes > 0)

    const dry = main(['push-test', '--source', root, '--dry-run'])
    assert.equal(dry.dryRun, true)
    assert.equal(dry.target, 'io.deepseekharness.mobile.test')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
