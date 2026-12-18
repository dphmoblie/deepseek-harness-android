# 移动端 DSH 插件兼容、对话 UI 与轻量化部署设计

> 本文区分当前入口和移动端适配目标。兼容矩阵列的是设计目标，不代表每个桌面插件都已验证。实际安装、升级和回退见[插件管理](design/插件管理.md)。

## 1. 运行结构与入口

- 启动器使用 Capacitor 管理界面；`HarnessActivity` 加载本机 `dsh web`。官方前端和运行时插件均由受控构建提供，DSH 组件版本以 `scripts/runtime-profile` 和锁文件为准。
- 点击「打开对话」启动或复用服务，点选历史会话才明确指定会话。可选预启动不会自行打开页面。

- **桌面插件生态**（本机桌面 profile 实测在装）：@linxin666/dsh-web-ui-all（task-board/
  git-graph/pet/remote-web-ui/live-stats/web-ui-settings/aionui-panel/ssh/liangshen/skins/
  skin-center/describe-image）、dshmarket、modlens、archify、distill、notify、dsh-browser。
- **参考插件机制**：dsh web app 客户端插件经 `window.__ModuleLoader__.load({id, factory})`
  注册 React 模块；布局核心是 @deepseek-ai/dsh-client-ui-layout 的三栏 AppFrame
  （sidebar/center/details）；responsive 插件以 Mobile 形态替换 AppFrame
  （<640px：抽屉侧栏、bottom-sheet 详情、顶栏、safe-area），并注入
  @deepseek-ai/dsh-client-runtime + dsh-client-ui-theme。

## 2. 插件兼容矩阵（目标：全部可用 + 移动形态）

| 桌面插件 | 移动形态方案 | 优先级 |
|---|---|---|
| dsh-client-ui-layout（三栏） | 替换为移动 AppFrame（<640px 抽屉/bottom-sheet；三列求解器沿用 computeColumns 纯函数思路） | P0 |
| aionui-panel（Explorer/Preview/SCM） | 底部三 tab（文件/预览/变更），Preview 全宽，拖拽改 sheet 高度（220-500px 区间适配屏幕 40%） | P0 |
| dsh-task-board | 单列全宽 + 卡片横滑切换列（swipeable columns） | P1 |
| dsh-ssh | 表单重排单列；终端 tab 全宽 | P1 |
| dshmarket | 网格 2 列 → 单列卡片流 | P1 |
| dsh-liangshen（preset） | 入口并入 Harness 设置页，不占用对话首屏 | P2 |
| modlens / describe-image | 图片预览全宽 + 底部操作条 | P2 |
| skins/skin-center | 皮肤中心 2 列网格 | P2 |
| pet / live-stats / git-graph / notify | 悬浮组件禁用或收进详情 sheet（防误触） | P2 |
| dsh-browser / browser 类 | 桌面浏览器桥不可用；手机端由内嵌 WebView 方案替代（见 §5） | 替换 |

## 3. UI 布局适配方案（移动 AppFrame，参考 responsive 编译产物）

1. **断点**：<640px 启用 Mobile 形态；640-1024px 侧栏自动折叠为 56px rail（沿用
   SIDEBAR_AUTO_COLLAPSE=1024 的成熟阈值）。
2. **三列求解器**：sidebar（56/264-420）、center（min 640 桌面；移动时全宽）、details
   （300-520 / bottom-sheet）——纯函数（viewport, preferences)→宽度，无迟滞，
   回宽自动恢复（沿用上游 computeColumns 思路，移动分支 center=viewport）。
3. **移动交互**：抽屉侧栏（左滑）、bottom-sheet 详情（上滑、拖拽把手）、顶栏
   （标题+菜单）、safe-area（env(safe-area-inset-*) 适配刘海/手势条）。
4. **主题桥**：沿用 theme-bridge（system dark 同步 + 首帧深色），移动 WebView 的
   matchMedia 卡 light 问题已在壳侧 H1 修复思路内（preload token 之外同样适用）。
5. **实现载体**：`harness-web` 仅保留官方前端发行文件的 Android 打包适配层，官方
   `index.html` 直接作为唯一根入口。自写对话页面与 `/plugin-workbench/` 加载器已移除；
   适配层只追加安全区与触控尺寸样式，不改 Harness 后端。

## 4. 应用入口与管理

首次引导允许跳过模型密钥配置，安装环境后从首页打开对话。底部「插件」管理插件包与子插件；「设置 → 版本管理」负责环境、独立 Harness 与备份。对话页仍由官方前端管理消息、工作区和插件界面。返回启动器不会触发循环重开。

## 5. 分发与网络

默认发布的启动器版在首次安装时下载固定清单和镜像；离线版内置同一份镜像。应用内更新不会自动替换已安装的运行时。镜像校验、断点续传和版本管理见[Android 构建说明](android.md)。本机网页服务受临时鉴权保护，页面的外部资源访问遵循用户设置。

## 6. 当前实现

- `harness-web` 将 Android 适配后的官方前端写入运行时。保留官方插件加载机制，并适配窄屏、安全区、触控、外观同步和文件预览分享。
- 拉取相邻目录的上游源码不会更改 APK 依赖。升级打包版本时同时核对客户端、运行时、插件与认证协议。
- 发布运行时使用浅层依赖布局，旧环境保留兼容路径。独立 Harness 或第三方插件不使用内置模块解析缓存。设备工具仍依赖相应授权，不因插件启用而自动开放。

## 7. 边界与风险

- **dsh 全家桶必须整族锁同一版本**（当前 `0.2.2-rc.5`，并在
  `scripts/runtime-profile/pnpm-workspace.yaml` 用 `overrides` 兜底）。dsh 的服务靠 Symbol
  作为 key 挂在 cordis 注册表上（如 `dsh-tools` 的 `TOOL_RUNTIME_SCHEDULER`），而 Symbol 是
  每个物理模块副本各造一个；树里出现两份 `dsh-tools` 就会让 `ctx.tools[symbol]` 变成
  `undefined`，所有工具调用在 `.prepare` 上抛 `Cannot read properties of undefined`。
  成因、判定方式与永久护栏见 `docs/ARCHITECTURE.md` 的「运行时依赖版本钉与 Symbol 身份」一节；
  快速自检用 `node scripts/check-runtime-dedupe.mjs`。
- 不改桌面插件与桌面 DSH 核心（只新增客户端适配层与移动 profile 配置）；
- 插件在移动端的禁用/替换需在设置页明示（透明性）；
- 16KB/PRoot 运行器两个作者钉死件不因本分支变更（运行时安装依赖不变）；
- MIT/GPL/AGPL 义务不变（新增代码 MIT，与仓库一致）。
