import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { tmpdir } from 'node:os'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import assert from 'node:assert/strict'

const appRoot = resolve(import.meta.dirname, '..')
const publishEvent = 'patch:{"draft":false,"tag_name":"v0.0.0","target_commitish":"' + 'a'.repeat(40) + '"}'
const bash = process.platform === 'win32'
  ? [process.env.ProgramFiles, 'C:/Program Files']
    .filter(Boolean).map(root => join(root, 'Git/bin/bash.exe')).find(existsSync) ?? 'bash'
  : 'bash'

// Execute the real workflow shell steps in order; only network/build tools are mocked.
// In particular, command failures must exercise Bash's real set -e / pipefail behavior.
function releaseSteps(workflow, releaseType) {
  const job = workflow.split('  publish-release:\n')[1]?.split('  gates:\n')[0]
  assert.ok(job, 'publish-release job is required')
  return [...job.matchAll(/^      - name: (.+)\n([\s\S]*?)(?=^      - |$(?![\s\S]))/gmu)]
    .flatMap(([, name, body]) => {
      const script = body.split('        run: |\n')[1]
      if (!script) return []
      return [{
        name,
        onFailure: /^        if: failure\(\)(?: \|\| cancelled\(\))?$/mu.test(body),
        script: script.split('\n').map(line => line.replace(/^          /u, '')).join('\n')
          .replace(/\$\{\{ github\.repository \}\}/gu, 'example/release-fixture')
          .replace(/\$\{\{ github\.event\.inputs\.release_type \}\}/gu, releaseType)
          .replace(/\$\{\{ github\.run_number \}\}/gu, '1')
          .replaceAll('/tmp/', '${DSH_RELEASE_TEST_TMP}/'),
      }]
    })
}

const mocks = String.raw`
aapt2() {
  [ "$1 $2" = 'dump badging' ] && [ -f "$3" ] || return 96
  if [ "$DSH_RELEASE_SCENARIO" = apk-unreadable ]; then return 1; fi
  local version="$DSH_APK_VERSION"
  if [[ "$3" = */app-remote-release.apk ]]; then
    case "$DSH_RELEASE_SCENARIO" in
      remote-apk-mismatch) version='0.0.1' ;;
      remote-apk-unreadable) return 1 ;;
    esac
  fi
  if [[ "$3" = */app-offline-release.apk ]]; then
    case "$DSH_RELEASE_SCENARIO" in
      offline-apk-mismatch) version='0.0.1' ;;
      offline-apk-unreadable) return 1 ;;
    esac
  fi
  printf "package: name='io.deepseekharness.mobile' versionCode='54' versionName='%s'\n" "$version"
}
git() {
  if [ "$1" = log ]; then printf '%s\n' '- fixture change'; fi
  if [ "$1" = ls-remote ]; then
    [ "$*" = 'ls-remote origin refs/tags/v0.0.0 refs/tags/v0.0.0^{}' ] || return 96
    case "$DSH_RELEASE_SCENARIO" in
      tag-mismatch) printf 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\trefs/tags/v0.0.0\n' ;;
      annotated-tag)
        printf 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\trefs/tags/v0.0.0\n'
        printf '%s\trefs/tags/v0.0.0^{}\n' "$GITHUB_SHA" ;;
      tag-query-failed) return 1 ;;
      *)
        if [ -f "$DSH_RELEASE_TAG_STATE" ]; then
          if [ "$DSH_RELEASE_SCENARIO" = tag-moved-after-publication ] && [ "$(<"$DSH_RELEASE_STATE")" = false ]; then
            printf 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\trefs/tags/v0.0.0\n'
          else
            printf '%s\trefs/tags/v0.0.0\n' "$(<"$DSH_RELEASE_TAG_STATE")"
          fi
        fi ;;
    esac
  fi
}
jq() {
  local last
  for last; do :; done
  if [ "$1" = -r ]; then
    local response
    read -r response
    if [[ "$response" = *'"id":123'* ]]; then printf '123\n'; else printf 'null\n'; fi
  elif [ "$1" = -e ]; then
    local release
    read -r release
    [ "$release" = '{"draft":false,"tag_name":"v0.0.0"}' ]
  elif [[ "$last" = *'draft:true'* ]]; then
    printf '{"draft":true}\n'
  else
    [ "$2 $3 $4 $5 $6 $7" = "--arg tag v0.0.0 --arg sha $GITHUB_SHA" ] || return 97
    printf '{"draft":false,"tag_name":"v0.0.0","target_commitish":"%s"}\n' "$GITHUB_SHA"
  fi
}
curl() {
  local method='' body='' url='' assetFile='' arg
  while [ "$#" -gt 0 ]; do
    arg="$1"; shift
    case "$arg" in
      -X) method="$1"; shift ;;
      -d) body="$1"; shift ;;
      -H) shift ;;
      --data-binary) assetFile="$(printf '%s' "$1" | cut -c2-)"; shift ;;
      https://*) url="$arg" ;;
    esac
  done
  if [[ "$url" = */releases && "$method" = POST ]]; then
    printf 'create:%s\n' "$body" >> "$DSH_RELEASE_EVENTS"
    if [ "$DSH_RELEASE_SCENARIO" = existing ]; then return 22; fi
    printf 'true\n' > "$DSH_RELEASE_STATE"
    if [ "$DSH_RELEASE_SCENARIO" = malformed ]; then printf '{"id":null}\n'; else printf '{"id":123}\n'; fi
  elif [[ "$url" = */releases/123/assets?name=* && "$method" = POST ]]; then
    # The ID/tag must survive even failure of the first upload, not just the last one.
    grep -qx 'RELEASE_ID=123' "$GITHUB_ENV" || return 90
    grep -qx "RELEASE_TAG=v$DSH_APK_VERSION" "$GITHUB_ENV" || return 91
    [ "$(<"$DSH_RELEASE_STATE")" = true ] || return 92
    printf 'upload:%s\n' "$(printf '%s' "$url" | cut -d= -f2)" >> "$DSH_RELEASE_EVENTS"
    if [ "$DSH_RELEASE_SCENARIO" = upload ]; then return 22; fi
    cp "$assetFile" "$DSH_RELEASE_ASSETS/$(basename "$assetFile")" || return
    printf '{}\n'
  elif [[ "$url" = */releases/123 && "$method" = PATCH ]]; then
    printf 'patch:%s\n' "$body" >> "$DSH_RELEASE_EVENTS"
    if [[ "$body" = '{"draft":false,'* ]]; then
      printf 'false\n' > "$DSH_RELEASE_STATE"
      if [ "$DSH_RELEASE_SCENARIO" = publish ]; then return 22; fi
      if [ "$DSH_RELEASE_SCENARIO" = wrong-published-tag ]; then
        printf '{"draft":false,"tag_name":"v0.0.1"}\n'
      else
        printf '{"draft":false,"tag_name":"v0.0.0"}\n'
      fi
    else
      printf 'true\n' > "$DSH_RELEASE_STATE"
      printf '{}\n'
    fi
  else
    printf 'unexpected-request:%s:%s\n' "$method" "$url" >> "$DSH_RELEASE_EVENTS"
    return 93
  fi
}
gh() {
  case "$1" in
    release)
      [ "$2 $3" = "download v$DSH_APK_VERSION" ] || return 98
      shift 3
      local destination=''
      while [ "$#" -gt 0 ]; do
        case "$1" in
          --repo) [ "$2" = example/release-fixture ] || return 98; shift 2 ;;
          --dir) destination="$2"; shift 2 ;;
          --pattern) [ "$2" = '*' ] || return 98; shift 2 ;;
          *) return 98 ;;
        esac
      done
      [ -d "$destination" ] || return 98
      printf 'download\n' >> "$DSH_RELEASE_EVENTS"
      cp "$DSH_RELEASE_ASSETS/"* "$destination/" || return
      if [ "$DSH_RELEASE_SCENARIO" = checksum-drift ]; then
        printf 'changed after upload\n' >> "$destination/checksums.txt"
      fi ;;
    api)
      [ "$*" = "api --method POST repos/example/release-fixture/git/refs -f ref=refs/tags/v0.0.0 -f sha=$GITHUB_SHA" ] || return 98
      printf 'create-tag\n' >> "$DSH_RELEASE_EVENTS"
      case "$DSH_RELEASE_SCENARIO" in
        tag-create-failed) return 1 ;;
        tag-create-race)
          printf 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb\n' > "$DSH_RELEASE_TAG_STATE"
          return 1 ;;
        tag-create-race-same-commit)
          printf '%s\n' "$GITHUB_SHA" > "$DSH_RELEASE_TAG_STATE"
          return 1 ;;
        *) printf '%s\n' "$GITHUB_SHA" > "$DSH_RELEASE_TAG_STATE" ;;
      esac ;;
    *) return 99 ;;
  esac
}
python3() {
  if [[ "$1" = *release-manifest.py ]]; then
    shift
    [ "$1" = --version ] && [ "$2" = "$DSH_APK_VERSION" ] || return 96
    printf 'manifest-version:%s\n' "$2" >> "$DSH_RELEASE_EVENTS"
    while [ "$#" -gt 0 ]; do
      if [ "$1" = --out ]; then printf '{}\n' > "$2"; return; fi
      shift
    done
    return 94
  fi
  if [[ "$1" = *create-corresponding-source-manifest.py ]]; then
    shift
    while [ "$#" -gt 0 ]; do
      if [ "$1" = --out ]; then
        shift; printf '{"schemaVersion":1,"assets":[]}' > "$1"; return 0
      fi
      shift
    done
    return 95
  fi
  if [[ "$1" = *verify-corresponding-source.py ]]; then
    return 0
  fi
  printf 'verify\n' >> "$DSH_RELEASE_EVENTS"
  if [ "$DSH_RELEASE_SCENARIO" = verify ]; then return 1; fi
}
`

async function runLifecycle(t, scenario, { releaseType = 'stable', apkVersion = '0.0.0', stopAfterDraft = false } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-release-lifecycle-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  // Git Bash parses the workflow's POSIX paths. Keep the fixture path in that
  // form too; a raw Windows `C:\\...` path is read by tar as a remote target.
  const bashDir = dir.replace(/^([A-Za-z]):[\\/]/u, (_, drive) => `/${drive.toLowerCase()}/`).split('\\').join('/')
  for (const folder of ['apk', 'runtime', 'proot-source', 'git-source', 'uploaded-assets']) await mkdir(join(dir, folder))
  for (const file of [
    'runtime/rootfs.bundle', 'runtime/runtime-manifest.json',
    'proot-source/proot-corresponding-source.tar.gz',
    'git-source/ubuntu-git-corresponding-source.tar.gz',
  ]) {
    await writeFile(join(dir, file), 'fixture')
  }
  await writeFile(join(dir, 'apk/app-release.apk'), 'launcher')
  await writeFile(join(dir, 'apk/app-remote-release.apk'), scenario === 'launcher-alias-mismatch' ? 'Launcher' : 'launcher')
  await writeFile(join(dir, 'apk/app-offline-release.apk'), 'launcher with runtime')
  const eventsPath = join(dir, 'events')
  const statePath = join(dir, 'state')
  const envPath = join(dir, 'github-env')
  await writeFile(eventsPath, '')
  await writeFile(envPath, '')
  const env = {
    ...process.env,
    APP_VERSION: '0.0.0', GH_TOKEN: '', GITHUB_SHA: 'a'.repeat(40),
    GITHUB_WORKSPACE: dir.replaceAll('\\', '/'), GITHUB_ENV: envPath.replaceAll('\\', '/'),
    ANDROID_HOME: bashDir,
    TMPDIR: bashDir,
    DSH_RELEASE_TEST_TMP: bashDir,
    DSH_RELEASE_EVENTS: eventsPath.replaceAll('\\', '/'),
    DSH_RELEASE_ASSETS: `${bashDir}/uploaded-assets`,
    DSH_RELEASE_STATE: statePath.replaceAll('\\', '/'),
    DSH_RELEASE_TAG_STATE: join(dir, 'tag').replaceAll('\\', '/'),
    DSH_RELEASE_SCENARIO: scenario,
    DSH_APK_VERSION: apkVersion,
  }
  const workflow = (await readFile(resolve(appRoot, '.github/workflows/android-build.yml'), 'utf8')).replaceAll('\r\n', '\n')
  const steps = releaseSteps(workflow, releaseType)
  assert.equal(steps.length, 4, 'execute create/upload, verify, publish, failure cleanup')
  let failed = false
  const executed = []
  for (const step of steps) {
    if (step.onFailure !== failed) continue
    const result = spawnSync(bash, ['--noprofile', '--norc'], {
      cwd: appRoot, env, encoding: 'utf8', timeout: 30_000, windowsHide: true,
      input: `${mocks}\n${step.script}`,
    })
    assert.ifError(result.error)
    executed.push({ name: step.name, status: result.status, output: result.stdout + result.stderr })
    failed ||= result.status !== 0
    for (const line of (await readFile(envPath, 'utf8')).trim().split('\n').filter(Boolean)) {
      const split = line.indexOf('=')
      env[line.slice(0, split)] = line.slice(split + 1)
    }
    if (stopAfterDraft) break
  }
  return {
    failed, executed,
    events: (await readFile(eventsPath, 'utf8')).trim().split('\n').filter(Boolean),
    draft: existsSync(statePath) ? (await readFile(statePath, 'utf8')).trim() : undefined,
  }
}

test('release is public only after every draft upload, download and verification succeed', async t => {
  const result = await runLifecycle(t, 'success')
  assert.equal(result.failed, false, JSON.stringify(result.executed))
  assert.deepEqual(result.events, [
    'manifest-version:0.0.0',
    'create:{"draft":true}',
    'upload:app-release.apk', 'upload:app-remote-release.apk', 'upload:app-offline-release.apk',
    'upload:rootfs.bundle', 'upload:runtime-manifest.json',
    'upload:corresponding-source.tar.gz',
    'upload:release-manifest.json', 'upload:checksums.txt',
    'download', 'verify', 'create-tag', publishEvent,
  ])
  assert.equal(result.draft, 'false')
})

test('interrupted first upload preserves a draft with its persisted ID and never verifies or publishes', async t => {
  const result = await runLifecycle(t, 'upload')
  assert.equal(result.failed, true)
  assert.deepEqual(result.events, ['manifest-version:0.0.0', 'create:{"draft":true}', 'upload:app-release.apk', 'patch:{"draft":true}'])
  assert.equal(result.draft, 'true')
})

test('verification failure cannot expose the release', async t => {
  const result = await runLifecycle(t, 'verify')
  assert.equal(result.failed, true)
  assert.deepEqual(result.events.slice(-3), ['download', 'verify', 'patch:{"draft":true}'])
  assert.equal(result.events.includes(publishEvent), false)
  assert.equal(result.draft, 'true')
})

test('downloaded checksums must match the checksums from this build before publishing', async t => {
  const result = await runLifecycle(t, 'checksum-drift')
  assert.equal(result.failed, true)
  assert.deepEqual(result.events.slice(-2), ['download', 'patch:{"draft":true}'])
  assert.equal(result.events.includes('verify'), false, 'checksum drift must fail before asset verification')
  assert.equal(result.events.includes(publishEvent), false)
  assert.equal(result.draft, 'true')
})

test('ambiguous publish response is followed by re-drafting only the newly created release', async t => {
  const result = await runLifecycle(t, 'publish')
  assert.equal(result.failed, true)
  assert.deepEqual(result.events.slice(-2), [publishEvent, 'patch:{"draft":true}'])
  assert.equal(result.draft, 'true')
})

test('an annotated release tag may point at the build commit through its tag object', async t => {
  const result = await runLifecycle(t, 'annotated-tag')
  assert.equal(result.failed, false, JSON.stringify(result.executed))
  assert.equal(result.events.includes('create-tag'), false)
  assert.equal(result.draft, 'false')
})

test('a racing creator of the correct commit can be reused', async t => {
  const result = await runLifecycle(t, 'tag-create-race-same-commit')
  assert.equal(result.failed, false, JSON.stringify(result.executed))
  assert.deepEqual(result.events.slice(-2), ['create-tag', publishEvent])
})

for (const scenario of ['tag-moved-after-publication', 'wrong-published-tag']) {
  test(`a tag that changes during publication returns the release to draft (${scenario})`, async t => {
    const result = await runLifecycle(t, scenario)
    assert.equal(result.failed, true)
    assert.deepEqual(result.events.slice(-2), [publishEvent, 'patch:{"draft":true}'])
    assert.equal(result.draft, 'true')
  })
}

for (const scenario of ['tag-mismatch', 'tag-query-failed', 'tag-create-failed', 'tag-create-race']) {
  test(`publication preserves the draft when its tag cannot be verified (${scenario})`, async t => {
    const result = await runLifecycle(t, scenario)
    assert.equal(result.failed, true)
    assert.equal(result.events.includes(publishEvent), false)
    assert.equal(result.events.at(-1), 'patch:{"draft":true}')
    assert.equal(result.draft, 'true')
  })
}

for (const scenario of ['existing', 'malformed']) {
  test(`creation failure (${scenario}) never looks up or patches another release`, async t => {
    const result = await runLifecycle(t, scenario)
    assert.equal(result.failed, true)
    assert.deepEqual(result.events, ['manifest-version:0.0.0', 'create:{"draft":true}'])
  })
}

test('preview records the versionName from the APK including the CI suffix', async t => {
  const result = await runLifecycle(t, 'preview-version', {
    releaseType: 'preview', apkVersion: '0.0.0-mobile-1', stopAfterDraft: true,
  })
  assert.equal(result.failed, false, JSON.stringify(result.executed))
  assert.deepEqual(result.events.slice(0, 2), ['manifest-version:0.0.0-mobile-1', 'create:{"draft":true}'])
})

for (const scenario of ['apk-mismatch', 'apk-unreadable']) {
  test(`publication stops before creating a draft when the APK version cannot be verified (${scenario})`, async t => {
    const result = await runLifecycle(t, scenario, { apkVersion: '0.0.1' })
    assert.equal(result.failed, true)
    assert.deepEqual(result.events, [])
    assert.equal(result.draft, undefined)
  })
}

for (const variant of ['remote', 'offline']) {
  for (const error of ['mismatch', 'unreadable']) {
    const scenario = `${variant}-apk-${error}`
    test(`every APK must pass the version check before creating a draft (${scenario})`, async t => {
      const result = await runLifecycle(t, scenario)
      assert.equal(result.failed, true)
      assert.deepEqual(result.events, [])
      if (error === 'mismatch') {
        assert.ok(result.executed[0].output.includes(`app-${variant}-release.apk 版本`))
      }
      assert.equal(result.draft, undefined)
    })
  }
}

test('launcher filenames must have identical bytes before creating a draft', async t => {
  const result = await runLifecycle(t, 'launcher-alias-mismatch')
  assert.equal(result.failed, true)
  assert.deepEqual(result.events, [])
  assert.equal(result.draft, undefined)
  assert.match(result.executed[0].output, /两个启动器资产须来自同一份已签名 APK/u)
})
