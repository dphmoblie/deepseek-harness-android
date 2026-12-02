// 仅由旧内核入口加载。先补语言和 DOM API，再执行各页面自己的兼容逻辑。
import 'core-js/modules/es.global-this.js'
import 'core-js/modules/es.object.from-entries.js'
import 'core-js/modules/es.array.flat.js'
import 'core-js/modules/es.array.flat-map.js'
import 'core-js/modules/es.string.match-all.js'
import 'core-js/modules/es.string.trim-start.js'
import 'core-js/modules/es.string.trim-end.js'
import 'core-js/modules/es.promise.finally.js'
import 'core-js/modules/es.symbol.async-iterator.js'
import 'core-js/modules/web.queue-microtask.js'
import 'core-js/modules/web.structured-clone.js'
import 'core-js/modules/es.array.at.js'
import 'abortcontroller-polyfill/dist/polyfill-patch-fetch'
import ResizeObserverFallback from 'resize-observer-polyfill'

if (typeof window.ResizeObserver !== 'function') {
  Object.defineProperty(window, 'ResizeObserver', {
    configurable: true,
    writable: true,
    value: ResizeObserverFallback,
  })
}

// 背景文件检测和加密读入都使用 Blob.arrayBuffer。
if (typeof Blob.prototype.arrayBuffer !== 'function') {
  Object.defineProperty(Blob.prototype, 'arrayBuffer', {
    configurable: true,
    writable: true,
    value(this: Blob): Promise<ArrayBuffer> {
      return new Promise((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => {
          if (reader.result instanceof ArrayBuffer) resolve(reader.result)
          else reject(new Error('文件读取结果无效'))
        }
        reader.onerror = () => reject(reader.error ?? new Error('文件读取失败'))
        reader.onabort = () => reject(new DOMException('文件读取已取消', 'AbortError'))
        reader.readAsArrayBuffer(this)
      })
    },
  })
}
