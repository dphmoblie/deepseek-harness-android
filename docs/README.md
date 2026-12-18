# 文档索引

本仓库的文档只有一个根：`docs/`。代码目录、IDE 目录与仓库根不再放第二份说明文档。
新增或移动文档前先读放置规范：[`.agents/rules/docs-layout.md`](../.agents/rules/docs-layout.md)。

## 使用应用

| 想做什么 | 从这里开始 |
| --- | --- |
| 下载、配置模型、安装或切换运行环境 | [首次配置与版本更新](operations/首次配置.md) · [正式版下载](https://github.com/dphmoblie/deepseek-harness-android/releases/latest) · [各版说明](https://github.com/dphmoblie/deepseek-harness-android/releases) |
| 打开历史会话、预启动、调外观、反馈问题 | [日常使用指南](operations/使用指南.md) · [诊断日志](design/诊断日志.md) |
| 在电脑和手机之间继续会话、访问文件 | [电脑插件安装与设备协同](operations/设备协同.md) |
| 使用悬浮球、系统手势及任务提醒 | [悬浮球与内容分享](design/悬浮球与内容分享.md) · [系统智能助理](design/系统智能助理与任务完成提示.md) · [任务通知](design/任务通知.md) |
| 管理插件和文件 | [插件管理](design/插件管理.md) · [存储权限与导入落点](design/存储权限与导入落点.md) |
| 录制与运行自动化 | [工作流操作](operations/使用指南.md#自动化工作流) · [目标应用副屏](design/目标应用副屏.md) · [无障碍自动化](design/应用自动化能力.md) |

使用说明对应当前分支，发行版功能以各版发布说明为准。设计方案、历史计划和测量记录不等于已交付功能。

## 放在哪里

| 路径 | 放什么 | 约定 |
| --- | --- | --- |
| `docs/releases/发布说明-<版本>.md` | 每个版本的发布说明 | 文件名固定：CI 按 `docs/releases/发布说明-${APP_VERSION}.md` 读取并写进 Release 正文；再移动目录要同步改该路径 |
| `docs/ARCHITECTURE.md` | 架构与安全边界总览 | 英文名沿用历史，不改 |
| `docs/RELEASE_CHECKLIST.md` | 发布前门禁清单与坏版本处置口径 | 同上 |
| `docs/mobile-*.md` | 移动端验收、插件兼容等长期契约 | 同上 |
| `docs/design/` | 设计与实现口径（协议、边界、模块设计） | 中文主题名，一个主题一个文件 |
| `docs/measurements/` | 实测、评估、调研与缺陷清单 | 带日期或设备信息的记录放这里，结论回写 `项目状态.md` |
| `docs/operations/` | 使用与发布流程 | 首次配置、更新推送规范等面向操作步骤的文档 |
| `docs/schemas/` | 清单示例与配套样例 | `runtime-manifest.example.json` 由 `scripts/validate-manifests.mjs` 校验 |
| `docs/` 根 | 长期入口：ARCHITECTURE、RELEASE_CHECKLIST、mobile-*、项目状态、android | 其余专题文档按上面的分类进子目录 |
| `docs/android.md` | Android 构建、签名与运行时边界 | 原 `android/` 目录下的 README，已收编 |
| `docs/specs/<主题>/` | 需求与方案（`spec.md` / `tasks.md` / `checklist.md`） | 原仓库根 `specs/`，已收编 |
| `docs/plans/` | 带日期或带背景的历史实施计划 | 从 `.trae/documents/` 收编的计划稿也在这里；文中 `file:///` 绝对链接是历史记录，不随仓库路径变化 |
| `docs/superpowers/plans/` | 工具自动落盘的计划 | 路径由工具约定，不要手改 |
| `docs/images/` | 文档与 README 引用的图片 | `star-download-history.svg` 由 CI 每日刷新并自动提交 |

## 不入库的文档

- `.trae/`：IDE 的本地文档目录，已在 `.gitignore` 中忽略；需要长期保留的内容先收编进 `docs/plans/`。
- `android/app/src/main/assets/legal/ubuntu-packages/` 下的 `inventory.json` 与 `*-copyright.txt`：CI 收集的产物，只有 `README.md` 入库。
- `output/`、`_logs/`：真机截图与 UI 层级 dump，按 `.gitignore` 忽略。

## 例外（不进 `docs/`）

| 文件 | 原因 |
| --- | --- |
| `README.md`、`README.en.md`、`README.ja.md`、`README.ko.md`、`README.zh-TW.md` | GitHub 首页与语言切换约定 |
| `AGENTS.md` | agent 在仓库根发现规则的约定 |
| `LICENSE`、`THIRD_PARTY_NOTICES.md` | 许可证与随 APK 分发的第三方声明，构建脚本按根路径读取 |
| `.github/pull_request_template.md`、`.agents/rules/*.md` | 平台模板与代理规则，不是项目文档 |
| `legal/licenses/*.txt` | 法律原文，`android/app/build.gradle` 按路径打包进 APK |
| `android/app/src/main/assets/legal/ubuntu-packages/README.md` | 随 APK 分发的资产说明 |

根目录完整白名单（含工具入口、锁文件与 Git 配置）见 [`.agents/rules/docs-layout.md`](../.agents/rules/docs-layout.md) 的「仓库根目录白名单」。

## 开发与维护

- [架构与安全边界](ARCHITECTURE.md) · [Android 构建与签名](android.md) · [移动端插件兼容](mobile-plugin-compat.md)
- [项目状态与历史记录](项目状态.md) · [真机缺陷与改进清单](measurements/真机缺陷与改进清单.md)
- [发布清单](RELEASE_CHECKLIST.md) · [移动端验收清单](mobile-acceptance-checklist.md) · [更新推送规范](operations/更新推送规范.md)
- [规格：崩溃与权限审计](specs/crash-permission-audit/spec.md) · [规格：版本管理页移动布局](specs/versions-page-mobile-layout/spec.md) · [历史计划：应用更新测试版频道](plans/应用更新测试版频道.md)
