# DeepSeek Harness for Android

[简体中文](README.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md) · [日本語](README.ja.md)

[![Latest stable release](https://img.shields.io/github/v/release/dphmoblie/deepseek-harness-android?label=Latest%20stable%20release&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)
[![Total downloads](https://img.shields.io/github/downloads/dphmoblie/deepseek-harness-android/total?label=downloads&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases)
[![License](https://img.shields.io/github/license/dphmoblie/deepseek-harness-android?label=license)](LICENSE)
[![Last commit](https://img.shields.io/github/last-commit/dphmoblie/deepseek-harness-android?label=last%20commit)](https://github.com/dphmoblie/deepseek-harness-android/commits)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](https://github.com/dphmoblie/deepseek-harness-android/pulls)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](https://developer.android.com/)
[![arm64-v8a](https://img.shields.io/badge/ABI-arm64--v8a-3DDC84?logo=arm&logoColor=white)](https://developer.android.com/ndk/guides/abis)
[![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![QQ group](https://img.shields.io/badge/QQ%20group-1108895375-12B7F5?style=for-the-badge)](#qq-group)
[![Discord](https://img.shields.io/badge/Discord-Join%20Community-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/4fWdNYntve)

<p align="center"><img src="docs/images/app-icon-512.png" width="256" alt="DeepSeek Harness for Android app icon"></p>

**A local AI workbench right on your Android phone.** It brings [DeepSeek Harness](https://github.com/deepseek-ai/dsh), an Ubuntu runtime, chat sessions, plugins, and file management into a single Android app. When you opt in and grant permissions, the AI can also run device shell tasks via Shizuku or assist with selected apps through Android's accessibility service.

No root access required. Ubuntu runs in userspace via [PRoot](https://github.com/proot-me/proot) on standard Android devices, the web console renders inside a bundled WebView, and model inference connects to whichever API provider or DeepSeek account you configure.

| | |
| --- | --- |
| Package name | `io.deepseekharness.mobile` |
| Minimum Android | Android 8.0 (API 26) or later |
| Target-app virtual display | Android 10 (API 29) or later, requires Shizuku |
| Architecture | `arm64-v8a` only (64-bit ARM) |
| Runtime | Ubuntu 24.04 ARM64 · Node.js 24.23.0 · `@deepseek-ai/dsh` 0.2.2-rc.5 |
| License | MIT (bundled runtime components keep their own licenses; see [License](#license)) |

> This page describes the current branch. Check the [release notes](https://github.com/dphmoblie/deepseek-harness-android/releases) for your installed version.

## Contents

- [Mascot Stickers](#mascot-stickers)
- [Screenshots](#screenshots)
- [Features](#features)
- [How It Works](#how-it-works)
- [Installation and First-Time Setup](#installation-and-first-time-setup)
- [Model Providers](#model-providers)
- [Optional Shizuku and Automation](#optional-shizuku-and-automation)
- [Target-App Virtual Display](#target-app-virtual-display)
- [Building from Source](#building-from-source)
- [Security and Privacy](#security-and-privacy)
- [Contributing](#contributing)
- [Project Stats](#project-stats)
- [License](#license)
- [Related Documentation](#related-documentation)

## Mascot Stickers

> Our whale-maid mascot cheering you on as you run Ubuntu & DeepSeek Harness on Android ✨

| Hello Android | Terminal Coding | Ready to Go | Privacy Shield | Curious FAQ | Star & Cheer |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/stickers/welcome.png" width="112" alt="Hello Android"> | <img src="docs/images/stickers/coding.png" width="112" alt="Terminal Coding"> | <img src="docs/images/stickers/ready.png" width="112" alt="Ready to Go"> | <img src="docs/images/stickers/shield.png" width="112" alt="Privacy Shield"> | <img src="docs/images/stickers/thinking.png" width="112" alt="Curious FAQ"> | <img src="docs/images/stickers/cheer.png" width="112" alt="Star & Cheer"> |
| No Root Needed | `>_` Local Ubuntu | SHA-256 Verified | Opt-In Permissions | Ask Anything | Leave a Star! |

## Screenshots

| Home & Sessions | Plugins | Settings | Appearance |
| :---: | :---: | :---: | :---: |
| <img src="docs/images/screenshots/home.png" width="200" alt="Home & Sessions"> | <img src="docs/images/screenshots/plugins.png" width="200" alt="Plugins"> | <img src="docs/images/screenshots/settings.png" width="200" alt="Settings"> | <img src="docs/images/screenshots/appearance.png" width="200" alt="Appearance"> |

## Features

### Local Runtime and Mobile Experience

- **Full Linux environment without root**: Runs Ubuntu 24.04 locally on your phone via PRoot—no cloud servers, remote desktop, or mandatory app account needed.
- **Two APK editions with the same runtime.** The launcher downloads the runtime during initial setup, with resumable downloads and SHA-256 verification. The offline edition includes a verified `rootfs.bundle`.
- **Designed for mobile screens**: Organized around three bottom tabs—Home, Plugins, and Settings—with layouts adapted for narrow screens, landscape orientation, and display cutouts, and session management built into Home.
- **Terminals and browser**: Use the Ubuntu terminal or the optional Shizuku device terminal. To open a running chat in the system browser, go to **Settings → Runtime & Network → Network & Browser**.
- **Faster chat startup**: Bundled Harness can reuse verified module lookups. If the first local connection stalls, the app tries to reconnect once. Optional prewarming under **Runtime & Network → Keep-Alive & Floating Ball** starts the service without opening chat. It is off by default.
- **Custom themes and backgrounds**: Choose an image or video background, tweak card color, transparency, blur, and accent colors, and sync your theme and background directly to the DSH console.

### Models, Plugins, and Files

- **Multiple providers plus DeepSeek login**: Built-in support for DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, xAI, and Mistral, alongside any OpenAI-compatible custom endpoint and official DeepSeek account sign-in.
- **Flexible plugin management**: Install plugins from npm package names, HTTPS archives, or `git+https` repositories, toggle packages and sub-plugins individually, preserve data across updates, and roll back to the previous version. See [Plugin Management](docs/design/插件管理.md) for limitations on native compilation and install scripts.
- **Unified file management and sharing**: Browse the built-in transfer folders (`inbox` / `outbox`) and user-selected shared directories from one screen, create folders, import/export workspace archives, and share or open workspace files with other Android apps.
- **Encrypted backups**: Back up and restore sessions, settings, model credentials, skills, and attachments, encrypted per file with Android Keystore in production builds.

### Background Experience and Diagnostics

- **Floating ball and system assistant**: The shortcut defaults to a whale peeking from the screen edge. Tap for shortcuts, hold for a chat window, or enable completion bubbles. On supported devices you can select the app as your system assistant. Background keep-alive is separate and subject to Android power limits.
- **Device collaboration**: Generate an invitation in desktop DSH and scan it under **Settings → Device collaboration**. Share a session from the DSH sidebar. Tasks run on the original device; file editing and remote commands need separate permissions.
- **17-point in-app self-check with one-tap repair**: Diagnose runtime issues without touching bash. Checks cover bash, Node.js, the Landlock sandbox, PTY terminals, writable guest directories, ripgrep, C/Make/Python build tools, and device checks (plugin links, accessibility, overlay permission, and system WebView). Missing execute bits or directories can be repaired in place, with a low-storage warning below 512 MB.
- **Feedback**: View diagnostic and runtime logs in Settings. Copying a feedback bundle does not upload it. Review the contents before sharing, especially if you attach runtime logs.

## How It Works

The app is built in three layers:

1. **Management UI (Capacitor + React)**: Handles runtime installation and versioning, service lifecycle, model settings, built-in terminals, and file management.
2. **Native runtime layer (Kotlin)**: Verifies and extracts the rootfs archive, manages the PRoot runner, supervises Harness and PTY processes, enforces permission and command approvals, and connects to Shizuku when authorized.
3. **Ubuntu runtime (PRoot)**: Launches `dsh web` inside Ubuntu 24.04 via a fixed allowlisted entry point, bound strictly to `127.0.0.1`. A Node.js preload script verifies a fresh per-launch access token on every request, and the bundled WebView stays confined to the same loopback origin.

For full architectural and security details, see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## Installation and First-Time Setup

1. Choose an APK from the table below on the [latest stable release](https://github.com/dphmoblie/deepseek-harness-android/releases/latest) and review its release notes. Both APKs are attached to the same release. To try upcoming changes, choose a release marked **Pre-release** from the [release list](https://github.com/dphmoblie/deepseek-harness-android/releases).
2. Install the APK (allow installation from trusted sources when prompted by Android).
3. Open the app and follow the 3-step onboarding flow: **Free & Open-Source Notice → Model Setup → Runtime Setup**:
   - **Notice**: This app is completely free and open source, distributed exclusively through GitHub Releases. There is no paid edition or paid installation service.
   - **Model setup**: Save a DeepSeek API key or skip this step and sign in from chat later. The initial key field displays plain text. Avoid screenshots and screen sharing.
   - **Runtime Setup**: Tap **Install runtime**. The offline APK reads its bundled image; the download APK uses the remote manifest and image pinned by that build, so Wi-Fi is recommended. Retrying an interrupted download resumes it; extraction starts only after verification.
4. Once setup is complete, return to the Home screen and tap **Open chat** to start.

| APK in new releases | When to choose it |
| --- | --- |
| `app-release.apk` | Recommended launcher APK. Initial runtime setup requires a network connection. |
| `app-offline-release.apk` | Offline edition with a bundled runtime image for offline setup. |

New releases also provide an identical launcher under `app-remote-release.apk` for in-app updates from v0.4.8. The v0.4.8 release uses `app-remote-release.apk` for the launcher and `app-release.apk` for the offline edition. For earlier versions, see the notes for that release.

Both editions use the same runtime, application ID, and signing certificate, with the same features. Existing users can switch by installing one over the other as an Android update. The installed runtime, sessions, settings, and files are preserved; no uninstall or runtime reinstallation is needed.

App Update installs only the launcher. To update both, install the app first, reopen it, stop the service and select an online version under **Settings → Version management → Ubuntu runtime**. Older versions can also be downloaded there.

To resume a specific chat, select it on Home. Configure providers under **Settings → Models and keys**. See the [setup guide](docs/operations/首次配置.md) for details.

### Requirements

- Android 8.0 or later on an **arm64-v8a** (64-bit ARM) device.
- Several GB of free storage for the extracted Ubuntu environment and session data.
- Android can deny hard links in a writable PRoot guest directory (`link` or `linkat` returns `EACCES`). Plugins that require hard links may fail to create backups or acquire locks. See [hard links and plugin maintenance locks (Chinese)](docs/design/插件管理.md#访客硬链接与插件维护锁).
- A compatible provider or account is needed for model requests, not to install the runtime or open the chat page.
- The offline edition installs its runtime without a network connection; the download edition needs one for initial runtime setup. Both use the installed local runtime afterward; model services have separate network requirements.

## Model Providers

- **Built-in providers**: DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, xAI, and Mistral.
- **Custom providers**: Add any OpenAI-compatible endpoint with its own base URL, API key, and model list.
- **Fetch model lists**: Tap **Fetch models** to pull available models directly from the provider and populate a default choice while preserving any custom model parameters you already configured.

Android Keystore protects saved API keys. Harness normally reads `~/.dsh/.credentials.yaml`; a private environment file is used if the credentials document cannot be safely updated. Both use mode `0600`. The management API does not return saved keys.

### DeepSeek Account Sign-In

Tapping **Sign in with DeepSeek** under **Settings → Models & Keys** opens Harness so you can sign in through the sidebar **More** menu. Returning to Settings refreshes your login status without discarding unsaved API key drafts; account sign-in and API keys work independently.

Only the official `https://platform.deepseek.com/dsh/authorize` URL is handed off to the system browser, and only `/oauth/callback` is permitted for login completion. The app never reads or forwards your account tokens.

## Optional Shizuku and Automation

Shizuku is completely optional and is never bundled with the app:

1. Install and start [Shizuku](https://shizuku.rikka.app/) by following its official instructions (for example, via Wireless Debugging).
2. Grant Shizuku permission inside the app. Whenever Shizuku is running and authorized, the app reconnects automatically; you can also tap **Connect Shizuku** manually.
3. Under **Settings → Device Control → Shizuku and Device Shell**, confirm the connection and enable AI Shell only if needed.

With Shell enabled, the AI can read or write authorized files and inspect app processes and activity states using Shizuku's standard Android shell privileges—**not root**. If you separately enable the advanced root channel on a rooted device, high-risk actions are gated by tiered approvals and native confirmation dialogs, alongside dedicated guardrails for sensitive files and commands. Command text and output are never written to diagnostic logs; even so, avoid letting the AI read sensitive data such as SMS messages, contacts, passwords, or tokens.

- **Automation**: Enable the Android accessibility service and limit it to the apps you need under **Automation → Accessibility & Whitelist**. Save the list. Screen locks and sensitive-page checks still apply. Under **Run Control & Rules**, record a virtual display workflow or edit steps and OCR rules, then run, pause, resume or stop it.
- **Failure isolation**: If Shizuku is stopped, unauthorized, or disconnected, only device tools report an error—the Ubuntu runtime and normal chat keep working unaffected.
- **Shizuku connection timeouts**: If an older service is still running after an update, restart the service in Shizuku and reconnect.

## Target-App Virtual Display

Select an app under **Settings → Automation → Target app virtual display** to run it on an isolated virtual display and interact with it through the in-app preview or a draggable mini window (separate from the AI chat floating window).

- **Requirements**: Android 10 or later, authorized and connected Shizuku, and AI Shell enabled. Reading and input automatically pause when the screen is locked or off.
- **Capabilities**: Live status and performance metrics, PNG frame capture, virtual-display accessibility tree inspection with screenshot-free UI diffing, tap/swipe/back gestures, CJK/Unicode text input (via accessibility with clipboard fallback), selectable frame-rate tiers (15/30/60 fps and higher), and session teardown. Frames are captured individually rather than video-streamed.
- **Compatibility** varies by device, OS version and app. If tools are missing, check permissions, enabled plugins and the installed runtime. See the [virtual display guide](docs/design/目标应用副屏.md).

## Building from Source

### Prerequisites

- Node.js `^22.19.0` or `>=24.0.0`, and [pnpm](https://pnpm.io/) 11
- Android SDK 35, NDK, CMake 3.22.1, JDK 21, Gradle 8.11.1
- Pinned ARM64 PRoot runner and loader binaries from the Operit2 toolchain (`libdsh_proot.so`, `libdsh_proot_loader.so`)—see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for exact versions and hashes
- For offline self-contained APKs: `runtime-manifest.json` and `rootfs.bundle` built from the same commit

### Web and Android Builds

```bash
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm run build          # TypeScript check + Vite production build
pnpm run android:sync   # Build and sync web assets into the Android project
pnpm run android:open   # Open in Android Studio, or build directly with Gradle
```

To build the download edition locally, set `DSH_RUNTIME_DISTRIBUTION=remote` and provide both `DSH_RUNTIME_MANIFEST_URL` and `DSH_RUNTIME_MANIFEST_SHA256` to pin the remote manifest. The default offline edition stages its runtime assets in `android/app/src/main/assets/runtime/`. CI builds both APKs and attaches them to the same release. See [docs/android.md](docs/android.md) for complete build and signing instructions.

### Checks and Tests

```bash
pnpm test          # Vitest unit tests
pnpm --dir scripts/runtime-profile install --frozen-lockfile --ignore-scripts  # Install plugin test dependencies
pnpm run test:scripts
pnpm lint          # ESLint (zero warnings allowed)
```

## Security and Privacy

- **Clear data boundaries**: Running the console locally does not mean the AI model runs offline. Conversations, files read by AI tools, and screenshots may be sent to your configured model provider; simply viewing the local virtual-display preview does not upload images. Grant only the permissions and data each task needs.
- **Local service**: Harness listens on `127.0.0.1`. Settings control which external resources the embedded chat page may access. Paired devices use a separate gateway.
- **Temporary access**: HTTP and WebSocket credentials rotate on each service start. The external browser link grants temporary access until the service stops. Never share or publish it.
- **Encrypted credential isolation**: API keys are protected with Android Keystore and supplied to Harness only through `0600` private files, never returned to the WebView.
- **Verified runtime supply chain**: Manifests and rootfs archives undergo schema validation and SHA-256 pinning. Downloads enforce HTTPS, block DNS resolution to private IP ranges, guard archive extraction against path traversal and device nodes, and abort cleanly on malformed range responses.
- **Privacy-preserving audit logs**: Native audit logs are stored in a private, backup-excluded directory, rotated daily (UTC) for 90 days, and record only fixed event/result codes—never URLs, command bodies, tokens, or terminal output.
- **No app accounts, no ads, no telemetry**: The app requires no proprietary account, shows no ads, and collects no analytics.

## Contributing

Issues and pull requests are welcome at <https://github.com/dphmoblie/deepseek-harness-android>.

Please keep pull requests focused, add tests for new behavior, and verify that `pnpm lint` and `pnpm test` pass before submitting. Security-sensitive changes must preserve the boundaries defined in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)—in particular loopback isolation, hash verification, entry-point allowlists, and the Shizuku UserService contract.

### Contributors

[![Contributors](https://contrib.rocks/image?repo=dphmoblie/deepseek-harness-android)](https://github.com/dphmoblie/deepseek-harness-android/graphs/contributors)

More contributors are always welcome—we'd love to see your name here too.

<a id="qq-group"></a><a id="community-qq-group"></a>
### Community

- **QQ Group: 1108895375** — Ask questions, share feedback, and get release updates.
- **Discord Community: [DSA & AI Discussion Group](https://discord.gg/4fWdNYntve)** — Bilingual (Chinese / English) community for setup, plugins, model APIs, Shizuku automation, and development discussion.

## Project Stats

![Cumulative stars and downloads](docs/images/star-download-history.svg)

The yellow line tracks cumulative GitHub stars over time, while the blue line shows cumulative release asset downloads grouped by each release's publish date. The chart refreshes daily via the `stats-chart` workflow and can also be regenerated locally with `pnpm run chart:stats`.

## License

The application source code in this repository is licensed under the [MIT License](LICENSE).

The app and its runtime redistribute third-party components under their respective licenses, including PRoot (GPL-2.0-or-later), the Operit2 runtime toolchain (AGPL-3.0), Ubuntu 24.04 packages, Node.js, and the MIT-licensed DeepSeek Harness runtime and frontend. The offline edition bundles the runtime in its APK; the download edition fetches it during runtime setup. Full component origins, pinned versions, artifact hashes, and license texts are documented in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) and bundled inside the APK under `assets/legal/`.

## Related Documentation

- [First-Time Setup Guide](docs/operations/首次配置.md)
- [Chat, appearance, automation and feedback (Chinese)](docs/operations/使用指南.md)
- [Desktop setup and device collaboration (Chinese)](docs/operations/设备协同.md)
- [Target-App Virtual Display & Testing Scope](docs/design/目标应用副屏.md)
- [App Inspection & Accessibility Automation](docs/design/应用自动化能力.md)
- [Plugin Import, Data Retention & Rollback](docs/design/插件管理.md)
- [File Transfer & Storage Permissions](docs/design/存储权限与导入落点.md)
- [Architecture & Security Boundaries](docs/ARCHITECTURE.md)
- [Mobile Plugin Compatibility](docs/mobile-plugin-compat.md)
- [Project Status & On-Device Verification](docs/项目状态.md)
- [Release Checklist](docs/RELEASE_CHECKLIST.md)
- [Android Build Guide](docs/android.md)
- [Third-Party Notices](THIRD_PARTY_NOTICES.md)
