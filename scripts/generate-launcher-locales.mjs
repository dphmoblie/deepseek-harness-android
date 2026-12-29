// 构建时从现有词典中只抽取原生入口的静态文案。解析语法树，不执行词典代码或读取网页产物。
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import ts from 'typescript'

const root = resolve(import.meta.dirname, '..')
const main = join(root, 'android/app/src/main')
const directory = join(main, 'java/io/deepseekharness/mobile/launcher')
const terms = JSON.parse(readFileSync(join(main, 'assets/launcher/disclaimer.json'), 'utf8'))
const automation = JSON.parse(readFileSync(join(main, 'assets/launcher/automation.json'), 'utf8'))
const required = [...terms.points, ...automation.points, '免责条款', '我已完整阅读、充分理解并同意以上免责条款', '同意并继续', '不同意并退出']
// 分类标题以权限策略为唯一来源，不在原生面板抄第二份列表。
const policy = readFileSync(join(directory, '../shizuku/HighRiskPermissionPolicy.kt'), 'utf8')
for (const [, title] of policy.matchAll(/"([^"\n]+)",\s*RootCommandGuard\.RiskTier\./gu)) required.push(title)
const keys = new Set(required)
for (const file of readdirSync(directory).filter(name => name.endsWith('.kt'))) {
  const kotlin = readFileSync(join(directory, file), 'utf8')
  for (const [, value] of kotlin.matchAll(/"([^"\n$]*[\u3400-\u9fff][^"\n$]*)"/gu)) keys.add(value)
}
const out = join(main, '../../build/generated/assets/nativeLauncher/launcher')
mkdirSync(out, { recursive: true })
for (const language of ['zh-TW', 'en', 'ja', 'ko']) {
  const path = join(root, `src/locales/${language}.ts`)
  const source = ts.createSourceFile(path, readFileSync(path, 'utf8'), ts.ScriptTarget.Latest)
  const dictionary = Object.create(null)
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const { initializer } of statement.declarationList.declarations) {
      if (!initializer || !ts.isObjectLiteralExpression(initializer)) continue
      for (const item of initializer.properties) {
        if (!ts.isPropertyAssignment(item) || !ts.isStringLiteralLike(item.name) || !ts.isStringLiteralLike(item.initializer)) continue
        if (keys.has(item.name.text) && item.initializer.text.trim()) dictionary[item.name.text] = item.initializer.text
      }
    }
  }
  // 启动器新增文案单独存放；旧词典有同名项时优先复用旧词典的翻译。
  const native = JSON.parse(readFileSync(join(main, 'launcher-locales', `${language}.json`), 'utf8'))
  for (const [key, value] of Object.entries(native)) {
    if (typeof value !== 'string' || !value.trim() || !keys.has(key)) throw new Error(`${language} 含无效或未使用的启动器文案：${key}`)
    dictionary[key] ??= value
  }
  if (!required.every(key => dictionary[key])) throw new Error(`${language} 缺少原生免责条款文案`)
  writeFileSync(join(out, `${language}.json`), JSON.stringify(dictionary))
}
