import { parseAst } from 'vite'

const SCRIPT_TAG = /<script\b([^>]*)>\s*<\/script\s*>/giu
const LOCAL_PATH = /^(?:\.\/|\/)?(?:[A-Za-z0-9_][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_][A-Za-z0-9_.-]*$/u

function requireLocalPath(path) {
  if (typeof path !== 'string' || !LOCAL_PATH.test(path)) {
    throw new Error('WebView 启动资源必须是同源静态路径')
  }
  return path
}

/** 产物是经典脚本，原生模块语法在旧内核可能使整份响应无法执行。 */
export function assertClassicModuleSyntax(code) {
  const remaining = [parseAst(code)]
  while (remaining.length > 0) {
    const node = remaining.pop()
    if (node.type === 'ImportExpression' || (node.type === 'MetaProperty' && node.meta.name === 'import')) {
      throw new Error('WebView 经典脚本仍包含原生模块语法')
    }
    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        for (const child of value) if (child?.type) remaining.push(child)
      } else if (value?.type) {
        remaining.push(value)
      }
    }
  }
}

/**
 * 用只执行一次的同源外链脚本选择入口。Chromium 61 认识模块标签，但还不具备
 * 新版入口使用的全部模块语法，因此不能用 nomodule 区分。
 */
export function routeLegacyEntry(html, { startupPath, legacyPath, legacyStylesPath, requireStructuredClone = false }) {
  requireLocalPath(startupPath)
  requireLocalPath(legacyPath)
  if (legacyStylesPath !== undefined) requireLocalPath(legacyStylesPath)

  const entries = [...html.matchAll(SCRIPT_TAG)].filter(([, attributes]) =>
    /(?:^|\s)type\s*=\s*['"]module['"](?=\s|$)/iu.test(attributes),
  )
  if (entries.length !== 1) throw new Error('WebView 页面必须有且只有一个模块入口')
  const [tag, attributes] = entries[0]
  const modulePath = requireLocalPath(/(?:^|\s)src\s*=\s*(['"])(.*?)\1(?=\s|$)/iu.exec(attributes)?.[2])
  const entryHtml = `<script defer src="${startupPath}"></script>`
  const position = entries[0].index
  const cloneCheck = requireStructuredClone ? " && typeof window.structuredClone === 'function'" : ''
  const startupCode = `(function () {
  var useModules = typeof Object.fromEntries === 'function' && typeof window.ResizeObserver === 'function'${cloneCheck}
  var stylesPath = ${JSON.stringify(legacyStylesPath ?? null)}
  if (!useModules && stylesPath) {
    var styles = document.createElement('link')
    styles.rel = 'stylesheet'
    styles.href = stylesPath
    document.head.appendChild(styles)
  }
  var entry = document.createElement('script')
  if (useModules) {
    entry.type = 'module'
    entry.crossOrigin = 'anonymous'
  }
  entry.src = useModules ? ${JSON.stringify(modulePath)} : ${JSON.stringify(legacyPath)}
  document.head.appendChild(entry)
}())
`

  return {
    html: html.slice(0, position) + entryHtml + html.slice(position + tag.length),
    modulePath,
    startupCode,
  }
}
