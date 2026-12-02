import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Script } from 'node:vm'
import react from '@vitejs/plugin-react'
import { build } from 'vite'
import { assertClassicModuleSyntax, routeLegacyEntry } from './legacy-webview-entry.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dist = join(root, 'dist')
const indexPath = join(dist, 'index.html')
const entryName = 'assets/android8-shell.js'
const cssName = 'assets/android8-shell.css'
const loaderName = 'assets/webview-entry.js'

// 现代入口保留原有按需加载策略。旧入口可独立执行，无需浏览器解析模块。
await build({ root })
const legacy = await build({
  root,
  configFile: false,
  plugins: [react()],
  publicDir: false,
  // 旧入口已内联词典，构建时移除现代入口用于重试的原生模块加载。
  define: { 'import.meta.env.LEGACY_SHELL': 'true' },
  base: './',
  build: {
    outDir: dist,
    write: false,
    target: 'chrome58',
    cssTarget: 'chrome58',
    sourcemap: false,
    cssCodeSplit: false,
    rollupOptions: {
      input: join(root, 'src/android8Shell.ts'),
      output: {
        format: 'iife',
        inlineDynamicImports: true,
        entryFileNames: entryName,
        assetFileNames: asset => asset.names.includes('style.css') ? cssName : 'assets/[name]-[hash][extname]',
      },
    },
  },
})

const entry = !Array.isArray(legacy) && 'output' in legacy
  ? legacy.output.find(file => file.type === 'chunk' && file.fileName === entryName)
  : undefined
if (!entry || Array.isArray(legacy) || !('output' in legacy) ||
    !legacy.output.some(file => file.type === 'asset' && file.fileName === cssName)) {
  throw new Error('外壳缺少 Android 8 入口或样式')
}
if (entry.imports.length || entry.dynamicImports.length) {
  throw new Error('Android 8 外壳入口不能依赖浏览器加载模块')
}
new Script(entry.code, { filename: entryName })
assertClassicModuleSyntax(entry.code)
const route = routeLegacyEntry(await readFile(indexPath, 'utf8'), {
  startupPath: './' + loaderName,
  legacyPath: './' + entryName,
  legacyStylesPath: './' + cssName,
})
for (const file of legacy.output) {
  await writeFile(join(dist, file.fileName), file.type === 'chunk' ? file.code : file.source)
}
await writeFile(join(dist, loaderName), route.startupCode)
await writeFile(indexPath, route.html)
