import { common } from '@kit.AbilityKit';
import { webview } from '@kit.ArkWeb';
import { hilog } from '@kit.PerformanceAnalysisKit';
import engine from 'libcoexist.so';
import { prepare, promote } from './Storage';
import { PLUGIN_LAB } from './Identity';

const HOME = 'http://127.0.0.1:3189/';
const LAB_EVENTS: string[] = ['BOOT', 'LINKS', 'UPDATED', 'ROLLBACK', 'GUARDED', 'DONE', 'CLEAN'];
const LAB_STAGES: string[] = ['正在验证跨目录硬链接', '正在升级测试插件', '正在回滚并核对旧数据',
  '正在验证越界链接保护', '正在清理测试目录', '正在卸载实验盘', '正在退出 Linux'];
// 只返回状态枚举，不把页面正文、用户输入或地址带回原生层。
// 与 Android 一样核对真实可点击区域，不把隐藏对话层或被遮住的编辑框判成就绪。
const CHECK = `(() => {
  if (document.visibilityState !== 'visible' || !document.querySelector('script[src]')) return 'WAIT';
  const hit = e => {
    if (e.disabled || e.readOnly || e.closest('[inert], [aria-disabled="true"]')) return false;
    const box = e.getBoundingClientRect();
    if (box.width < 16 || box.height < 5) return false;
    const style = getComputedStyle(e);
    if (style.visibility !== 'visible' || style.opacity === '0') return false;
    const target = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return !!target && e.contains(target);
  };
  const nodes = document.querySelectorAll('[data-phase] [data-composer-input], [data-phase] textarea, [data-composer-input]');
  for (const e of nodes) if ((e.tagName === 'TEXTAREA' || e.isContentEditable) && hit(e)) return 'EDITOR';
  return document.querySelector('[data-phase], [data-composer-input]') ? 'PAGE' : 'WAIT';
})()`;

@Entry
@Component
struct Index {
  @State private stage: string = '等待启动';
  @State private busy: boolean = false;
  @State private experiment: boolean = false;
  private labStep: number = 0;
  @State private visibleWeb: boolean = false;
  @State private online: boolean = false;
  @State private locked: boolean = false;
  @State private elapsed: number = 0;
  @State private details: string = '首次启动会校验系统并创建 1 GiB 独立数据盘。';
  private browser: webview.WebviewController = new webview.WebviewController();
  private timer: number = -1;
  private startAt: number = 0;
  private active: boolean = false;
  private foreground: boolean = false;
  private clean: boolean = false;
  private done: boolean = false;
  private stopping: boolean = false;
  private canStop: boolean = false;
  private accepted: boolean = false;
  private probing: boolean = false;
  private candidate: boolean = false;
  private stoppedAt: number = 0;
  private pageState: string = '';
  private context(): common.UIAbilityContext { return this.getUIContext().getHostContext() as common.UIAbilityContext; }
  private mark(label: string): void {
    hilog.info(0x0000, 'DSHCoexist', 'phase=%{public}s ms=%{public}d', label, Date.now() - this.startAt);
  }
  private async start(experiment: boolean = false): Promise<void> {
    if (this.busy || this.locked || (experiment && !PLUGIN_LAB)) return;
    this.experiment = experiment;
    this.labStep = 0;
    this.startAt = Date.now();
    this.mark(experiment ? 'LAB_BEGIN' : 'BEGIN');
    this.busy = true;
    this.stopping = false;
    this.clean = false;
    this.done = false;
    this.canStop = false;
    this.accepted = false;
    this.candidate = false;
    this.pageState = '';
    this.stage = '正在校验运行盘';
    this.details = '请保持应用在前台，初次解包可能需要一些时间。';
    this.elapsed = 0;
    this.timer = setInterval(() => { this.tick(); }, 250);
    try {
      await prepare(this.context(), experiment);
      this.mark('VERIFIED');
      const mode = engine.start(!experiment && this.online, experiment);
      this.mark(mode);
      if (mode !== 'CHILD' && mode !== 'FOREGROUND') {
        this.finish('引擎未启动：' + mode);
        return;
      }
      this.foreground = mode === 'FOREGROUND';
      this.active = true;
      this.stage = '正在引导 Linux';
      this.details = experiment ? '仅使用空白实验盘；无网卡，不读取对话数据。验证完成后自动关机。' :
        (this.foreground ? '前台单次运行，停止后需重新打开应用进程。' : '独立子进程运行中');
    } catch (_) {
      this.mark('PREPARE_FAILED');
      this.finish('运行盘准备失败，请检查可用空间、包完整性和数据盘。');
    }
  }
  private finish(message: string): void {
    clearInterval(this.timer);
    this.timer = -1;
    this.active = false;
    this.visibleWeb = false;
    this.busy = false;
    this.stage = message;
    this.locked = this.foreground;
    this.details = this.locked ? '请从最近任务划掉测试应用再重开，不要卸载或清数据。' :
      (this.experiment ? '实验与对话盘分离。此结果只针对内置测试插件。' : '数据盘独立保留，不影响其他安装。');
    if (!this.experiment) {
      try { webview.WebCookieManager.clearAllCookiesSync(true); } catch (_) {}
    }
  }
  private stop(): void {
    if (!this.busy || this.stopping) return;
    this.stopping = true;
    this.stoppedAt = Date.now();
    this.visibleWeb = false;
    this.stage = '正在停止服务并保存数据';
    if (this.canStop) engine.stop();
  }
  // 只认可按序完整返回的七个阶段；不接收会话，也不调用对话盘提交流程。
  private labEvent(event: string): void {
    if (event === 'EXIT') {
      const passed = this.labStep === LAB_EVENTS.length;
      this.mark(passed ? 'LAB_PASS' : 'LAB_FAIL');
      this.finish(passed ? '验证通过：硬链接、升级、回滚和越界保护' : '验证未通过，未确认全部步骤和安全卸盘');
    } else if (this.labStep >= 0 && this.labStep < LAB_EVENTS.length && event === LAB_EVENTS[this.labStep]) {
      this.mark(LAB_EVENTS[this.labStep]);
      this.stage = LAB_STAGES[this.labStep];
      this.labStep++;
    } else {
      this.labStep = -1;
      this.stage = '验证异常，正在等待引擎退出';
    }
  }
  private async checkPage(): Promise<void> {
    if (this.probing || !this.visibleWeb || this.pageState === 'EDITOR') return;
    this.probing = true;
    try {
      const result = (await this.browser.runJavaScript(CHECK)).replace(/"/g, '');
      if (!this.visibleWeb || this.stopping || !['PAGE', 'EDITOR'].includes(result)) return;
      const confirmed = this.candidate;
      this.candidate = result === 'EDITOR';
      if (this.candidate && !confirmed) return;
      if (!this.accepted) {
        promote(this.context());
        this.accepted = true;
        this.mark('COMMITTED');
      }
      if (this.pageState !== result) {
        this.pageState = result;
        this.mark(result);
        this.stage = result === 'EDITOR' ? '编辑框可用' : '网页已打开';
      }
    } catch (_) { this.stage = '等待网页或数据盘确认'; }
    finally { this.probing = false; }
  }
  private tick(): void {
    this.elapsed = Math.floor((Date.now() - this.startAt) / 1000);
    if (!this.active) return;
    if (this.experiment) {
      if (this.elapsed > 330) {
        this.labStep = -1;
        this.stage = '验证超时，请从最近任务关闭测试应用后重试';
      }
      const event = engine.event();
      if (event) this.labEvent(event);
      return;
    }
    if (this.visibleWeb && !this.accepted && this.elapsed > 330) this.stage = '网页未就绪，请停止后重试';
    if (this.visibleWeb) this.checkPage();
    if (this.stopping && Date.now() - this.stoppedAt > 30000) {
      this.stage = '未确认安全停止';
      this.details = '仍在等候引擎退出。请勿卸载、覆盖安装或删除数据盘。';
    }
    if (!this.visibleWeb && !this.stopping && this.elapsed > 330) {
      this.stop();
      this.details = '启动超时，请检查设备是否支持当前引擎。';
    }
    for (let i = 0; i < 12; i++) {
      const event = engine.event();
      if (!event) break;
      if (event.startsWith('SESSION ')) {
        if (this.stopping || this.visibleWeb) continue;
        const cookie = event.slice(8);
        if (!/^dsh-auth-[\w-]{43}=v1\.[\w-]{30,1024}\.[\w-]{43}$/.test(cookie)) { this.stop(); return; }
        try {
          webview.WebCookieManager.configCookieSync(HOME, cookie + '; Path=/; HttpOnly; SameSite=Strict', true, true);
          this.mark('AUTH');
          this.visibleWeb = true;
          this.stage = '正在加载网页';
        } catch (_) { this.mark('AUTH_FAILED'); this.stop(); }
        continue;
      }
      this.mark(event);
      if (event === 'EXIT') {
        this.finish(this.clean && this.done ? '已安全停止' : '引擎异常退出，请核对端口、内存和系统兼容性');
        return;
      }
      if (event === 'CLEAN') this.clean = true;
      if (event === 'DONE') this.done = true;
      if (event === 'SPAWN') { this.canStop = true; if (this.stopping) engine.stop(); }
      if (this.stopping) continue;
      if (event === 'BOOT') this.stage = '正在挂载数据盘';
      if (event === 'NEW' || event === 'REOPEN') this.stage = '正在检查命令隔离';
      if (event === 'SANDBOX') this.stage = '正在验证官方终端';
      if (event === 'SPAWN') this.stage = '正在启动 DSH';
      if (event === 'FAILED') this.stage = '启动或运行失败';
    }
  }
  build() {
    Column() {
      if (this.visibleWeb) {
        Row() {
          Text(this.stage).fontSize(13).fontColor('#44556C').layoutWeight(1)
          Button('停止并保存').fontSize(13).height(32).backgroundColor('#1B4952').onClick(() => this.stop())
        }.width('100%').padding({ left: 16, right: 12, top: 6, bottom: 6 })
        Web({ src: HOME, controller: this.browser, incognitoMode: true })
          .javaScriptAccess(true).domStorageAccess(true).fileAccess(false).multiWindowAccess(false)
          .onLoadIntercept((event) => {
            const url = event.data.getRequestUrl();
            return !url.startsWith(HOME) && !url.startsWith('ws://127.0.0.1:3189/') && !url.startsWith('blob:' + HOME);
          })
          .onPageEnd(() => { this.mark('PAGE_END'); this.checkPage(); })
          .layoutWeight(1).width('100%')
      } else {
        Scroll() {
          Column({ space: 18 }) {
            Text('DSH    /    741').fontSize(15).fontWeight(FontWeight.Bold).fontColor('#126558')
            Text('本地对话').fontSize(36).fontWeight(FontWeight.Bold).fontColor('#112D37')
            Text(PLUGIN_LAB ? '插件实验 · Ubuntu 24.04 · ARM64' : '共存测试 · Ubuntu 24.04 · ARM64').fontSize(15).fontColor('#546670')
            Divider().color('#D6E1DF')
            Text(this.stage).fontSize(21).fontWeight(FontWeight.Medium).fontColor('#122F3A')
            Text(this.details).fontSize(15).lineHeight(24).fontColor('#445965')
            if (this.busy) {
              Row({ space: 12 }) {
                LoadingProgress().width(24).height(24).color('#126558')
                Text(`${this.elapsed} 秒`).fontColor('#36515B')
              }
              if (!this.experiment) {
                Button('停止并保存').enabled(!this.stopping).onClick(() => this.stop()).width('100%').backgroundColor('#1B4952')
              }
            } else {
              Row() {
                Text('允许 Linux 联网').layoutWeight(1).fontSize(16).fontColor('#112D37')
                Toggle({ type: ToggleType.Switch, isOn: this.online }).onChange((v: boolean) => { this.online = v; })
              }.width('100%')
              Text('默认仅本机测试。联网后模型和命令可访问网络，含局域网。请用测试数据，不要输入生产密钥。')
                .fontSize(14).lineHeight(22).fontColor('#546670')
              Button('启动并进入对话').width('100%').height(50).fontSize(17).backgroundColor('#126558')
                .enabled(!this.locked).onClick(() => { this.start(); })
              Text('仅使用客体内的官方 Shell，不接入宿主命令。').fontSize(13).fontColor('#546670')
              if (PLUGIN_LAB) {
                Divider().color('#D6E1DF')
                Button('离线验证插件升级').width('100%').height(46).fontSize(16).backgroundColor('#1B4952')
                  .enabled(!this.locked).onClick(() => { this.start(true); })
                Text('使用独立空白盘验证硬链接、升级和回滚。无论上方开关如何，实验均不联网。')
                  .fontSize(14).lineHeight(22).fontColor('#546670')
              }
            }
          }.alignItems(HorizontalAlign.Start).padding(28).width('100%').constraintSize({ maxWidth: 530 })
        }.width('100%').height('100%')
      }
    }.width('100%').height('100%').backgroundColor('#F6F9F8').padding({ top: 34, bottom: 22 })
  }
}
