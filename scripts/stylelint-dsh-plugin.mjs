import stylelint from 'stylelint'

const { createPlugin, utils } = stylelint

const ON_BLUE_RULE = 'dsh/on-blue-fallback'
const COLOR_MIX_RULE = 'dsh/color-mix-supports'

const onBlueMessages = utils.ruleMessages(ON_BLUE_RULE, {
  missing: () => 'var(--on-blue) 必须回退到 var(--on-accent)，不能省略或写死纯色（深色预设下白字压亮色会失对比度）。',
})

const colorMixMessages = utils.ruleMessages(COLOR_MIX_RULE, {
  unguarded: () => 'color-mix() 必须包在 @supports (color: color-mix(...)) 内并提供纯色兜底，以兼容 Chromium 74。',
})

function insideColorMixSupports(node) {
  let current = node.parent
  while (current) {
    if (current.type === 'atrule' && current.name.toLowerCase() === 'supports' && /color-mix\s*\(/i.test(current.params)) {
      return true
    }
    current = current.parent
  }
  return false
}

function readBalancedVarCalls(value) {
  const argsList = []
  const marker = /var\s*\(/gi
  let match
  while ((match = marker.exec(value)) !== null) {
    let depth = 1
    let index = marker.lastIndex
    while (index < value.length && depth > 0) {
      if (value[index] === '(') depth += 1
      else if (value[index] === ')') depth -= 1
      index += 1
    }
    if (depth === 0) {
      argsList.push(value.slice(marker.lastIndex, index - 1).trim())
    }
  }
  return argsList
}

const onBluePlugin = createPlugin(ON_BLUE_RULE, primary => (root, result) => {
  if (!primary) return
  root.walkDecls(decl => {
    if (!/--on-blue\b/i.test(decl.value)) return
    for (const rawArgs of readBalancedVarCalls(decl.value)) {
      const commaIndex = rawArgs.indexOf(',')
      const name = (commaIndex === -1 ? rawArgs : rawArgs.slice(0, commaIndex)).trim()
      if (name !== '--on-blue') continue
      const fallback = commaIndex === -1 ? '' : rawArgs.slice(commaIndex + 1).trim()
      if (!/^var\(\s*--on-accent\s*\)$/i.test(fallback)) {
        utils.report({
          ruleName: ON_BLUE_RULE,
          result,
          node: decl,
          message: onBlueMessages.missing(),
        })
      }
    }
  })
})

const colorMixPlugin = createPlugin(COLOR_MIX_RULE, primary => (root, result) => {
  if (!primary) return
  root.walkDecls(decl => {
    if (!/color-mix\s*\(/i.test(decl.value)) return
    if (!insideColorMixSupports(decl)) {
      utils.report({
        ruleName: COLOR_MIX_RULE,
        result,
        node: decl,
        message: colorMixMessages.unguarded(),
      })
    }
  })
})

export default [onBluePlugin, colorMixPlugin]
