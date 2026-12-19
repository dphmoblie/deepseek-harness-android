// 作为预览版说明确认方法内的局部函数使用。新运行时构建与已安装旧版修补共用这一份。
async function dshSaveWelcomeNotice() {
  let timer
  try {
    // 保存可能因连接中断一直没有结果。超时只恢复重试，迟到的写入仍由原订阅回读确认。
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error('welcome_save_timeout')), 15000)
    })
    await Promise.race([this.scope.set(WELCOME_NOTICE_ACK_FIELD, WELCOME_NOTICE_VERSION), deadline])
    return true
  } catch (error) {
    this.store.update(state => {
      state.status = 'error'
      state.error = 'welcome_save_failed'
    })
    return false
  } finally {
    clearTimeout(timer)
    this.saving = false
  }
}
