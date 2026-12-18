/**
 * 错误文案后面的原始错误码。
 *
 * 前端只登记了原生全部受控码的一部分，命中不了就落到「运行环境操作失败，请重试；若仍然失败，
 * 请查看「诊断与日志」。」这句通用文案上，用户照着截图反馈时也说不清是哪一条。把码原样附在
 * 后面，下一次报障就能直接定位（诊断日志里的 `RUNTIME_PHASE|phase=error|code=…` 同一口径）。
 */
export function RuntimeErrorCode({ code }: { code: string | undefined }) {
  if (code === undefined) return null
  return <> <code className="error-code">{code}</code></>
}
