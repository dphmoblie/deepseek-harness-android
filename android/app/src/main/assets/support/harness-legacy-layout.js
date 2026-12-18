/* 启动器和运行时入口传入同一份随包样式。只检查布局标记，不读取正文、输入值或会话信息。 */
(function installLegacyLayout(css) {
  if (typeof document === 'undefined' || typeof window === 'undefined' || window.top !== window) return

  function supports(property, value) {
    try {
      return value === undefined ? CSS.supports(property) : CSS.supports(property, value)
    } catch (error) {
      return false
    }
  }

  var needsLayout = !supports('selector(:has(> *))')
  var needsColors = !supports('color', 'color-mix(in srgb, red, blue)')
  if (!needsLayout && !needsColors && supports('height', '100dvh')) return

  var left = '[data-shell-overlay], [data-side="sidebar"]'
  var right = '[data-rightbar-col], [data-side="rightbar"]'
  var navigation = '[class*="_navList"]'
  var anchors = left + ', ' + right + ', ' + navigation
  var frame = 'data-dsh-legacy-frame'
  var settings = 'data-dsh-legacy-settings'
  var overlay = 'data-dsh-legacy-settings-overlay'

  // 左右锚点必须是同一层的兄弟。上游自带抽屉时，首子元素是可点击的遮罩。
  function checkFrame(parent) {
    var hasLeft = false
    var hasRight = false
    for (var child = parent.firstElementChild; child; child = child.nextElementSibling) {
      if (child.matches(left)) hasLeft = true
      if (child.matches(right)) hasRight = true
    }
    if (hasLeft && hasRight && !parent.hasAttribute('data-sidebar-drawer')) parent.setAttribute(frame, '')
    else parent.removeAttribute(frame)
  }

  function checkDialog(dialog) {
    var panel = dialog.parentElement
    var nav = dialog.querySelector(navigation)
    if (nav && nav.closest('[role="dialog"]') === dialog && nav.parentElement.parentElement === dialog) {
      dialog.setAttribute(settings, '')
      if (panel && panel.matches('[class*="_overlay"]')) panel.setAttribute(overlay, '')
    } else {
      dialog.removeAttribute(settings)
      if (panel) panel.removeAttribute(overlay)
    }
  }

  function inspect(node) {
    if (node.matches(navigation)) {
      var dialog = node.closest('[role="dialog"]')
      if (dialog) checkDialog(dialog)
    } else if (node.parentElement) {
      checkFrame(node.parentElement)
    }
  }

  function scan(node) {
    if (node.nodeType !== 1) return
    if (node.matches(anchors)) inspect(node)
    if (!node.firstElementChild) return
    var found = node.querySelectorAll(anchors)
    for (var i = 0; i < found.length; i++) inspect(found[i])
  }

  function install() {
    // 文档开始、派生入口及页面加载完成可能依次执行。每份文档只安装一次。
    if (!document.head || document.getElementById('dsh-legacy-layout')) return
    var style = document.createElement('style')
    style.id = 'dsh-legacy-layout'
    style.textContent = css
    document.head.appendChild(style)
    var root = document.documentElement
    if (needsColors) root.setAttribute('data-dsh-legacy-colors', '')
    if (!needsLayout) return
    root.setAttribute('data-dsh-legacy-layout', '')
    scan(root)
    // 流式回复只检查新增元素。收起、展开和全屏交给 CSS，不监听正文、样式或通用类名。
    var observer = new MutationObserver(function (records) {
      for (var i = 0; i < records.length; i++) {
        var record = records[i]
        var target = record.target
        if (record.type === 'attributes' || target.hasAttribute(frame)) checkFrame(target)
        if (record.removedNodes.length) {
          if (target.hasAttribute(overlay) && !target.querySelector('[data-dsh-legacy-settings]')) target.removeAttribute(overlay)
          if (target.hasAttribute(settings)) checkDialog(target)
          else if (target.parentElement && target.parentElement.hasAttribute(settings)) checkDialog(target.parentElement)
        }
        for (var j = 0; j < record.addedNodes.length; j++) scan(record.addedNodes[j])
      }
    })
    observer.observe(root, { childList: true, subtree: true, attributeFilter: ['data-sidebar-drawer'] })
  }

  if (document.head) install()
  else document.addEventListener('DOMContentLoaded', install, { once: true })
})
