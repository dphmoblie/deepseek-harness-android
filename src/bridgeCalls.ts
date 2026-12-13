/**
 * 启动链状态读取的超时。
 *
 * 门屏是否结束只取决于 `getState()` 是否返回。它若卡死，`booting` 永远为真，
 * 用户面对的是一个没有任何按钮的加载页——连「重试」都点不到。
 */
export const BOOT_STATE_TIMEOUT_MS = 15_000

/**
 * 从桥调用抛出的异常里取出原生错误码；取不到就回 `undefined`。
 *
 * 为什么不能写成 `error instanceof Error && error.code === 'RUNTIME_CLOSED'`：
 * 原生侧的错误码挂在 Capacitor 的 `CapacitorException` 上（`@capacitor/core` 里
 * `this.code = code`），它在真实设备上**未必**是 `Error` 的实例，只保证「是个带 `code` 的对象」。
 * [errorMessage] 早就按后者判断（`'code' in error`），这里必须与它同一口径——
 * 两边对「什么算有码的错误」判断不一致时，会出现「文案认得这个码、重试却不认得」的诡异分裂。
 */
export function bridgedRuntimeCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null || !('code' in error)) return undefined
  const code = error.code
  return typeof code === 'string' ? code : undefined
}

/**
 * 给可能长时间不返回的系统交互加超时兜底。
 * 只在“超时后可安全降级”的场景使用。
 */
export function withTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T | null> {
  return new Promise(resolve => {
    const timer = window.setTimeout(() => resolve(null), milliseconds)
    promise.then(
      value => {
        window.clearTimeout(timer)
        resolve(value)
      },
      () => {
        window.clearTimeout(timer)
        resolve(null)
      },
    )
  })
}

/**
 * 把桥调用抛出的任意拒绝值规整成 `Error`，并**保留 `code`**。
 *
 * 两个约束必须同时满足：`prefer-promise-reject-errors` 要求拒绝值是 Error；但原生侧的
 * `CapacitorException` 未必是 Error 实例（见 [bridgedRuntimeCode] 的解释），
 * 而 [errorMessage] 正是靠 `'code' in error` 认出它的。直接 `new Error(reason)` 会把 code
 * 丢掉，用户看到的就从「运行时已关闭，旧连接已失效；已尝试重新连接，请再试一次」
 * 退化成一句通用失败文案——比原样透传更糟。
 */
function toErrorWithCode(reason: unknown): Error {
  if (reason instanceof Error) return reason
  const code = bridgedRuntimeCode(reason)
  return Object.assign(new Error(code ?? 'BRIDGE_CALL_FAILED'), code === undefined ? {} : { code })
}

/**
 * 超时即**失败**的桥调用包装。
 *
 * [withTimeout] 走的是「超时降级成 null」的路线，只适合调用方本来就把 null 当成正常结果
 * （权限询问被系统悄悄吞掉时就该按未授予处理）。启动链上的状态读取不能用那个口径：
 * 「读不到」必须是一条可见的错误，不能伪装成「没有状态」——否则门屏会在没有任何提示的
 * 情况下停在加载页。超时拒绝的错误带 `code`，由 [errorMessage] 统一翻成文案。
 */
export function withBridgeTimeout<T>(promise: Promise<T>, milliseconds: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(Object.assign(new Error('BRIDGE_TIMEOUT'), { code: 'BRIDGE_TIMEOUT' }))
    }, milliseconds)
    promise.then(
      value => {
        window.clearTimeout(timer)
        resolve(value)
      },
      error => {
        window.clearTimeout(timer)
        reject(toErrorWithCode(error))
      },
    )
  })
}
