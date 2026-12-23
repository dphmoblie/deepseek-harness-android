# DeepSeek Harness Android 版

[English](README.en.md) · [简体中文](README.md) · [한국어](README.ko.md) · [日本語](README.ja.md)

[![正式版](https://img.shields.io/github/v/release/dphmoblie/deepseek-harness-android?label=%E6%AD%A3%E5%BC%8F%E7%89%88&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)
[![下載總量](https://img.shields.io/github/downloads/dphmoblie/deepseek-harness-android/total?label=%E4%B8%8B%E8%BC%89%E7%B8%BD%E9%87%8F&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases)
[![授權條款](https://img.shields.io/github/license/dphmoblie/deepseek-harness-android?label=%E6%8E%88%E6%AC%8A%E6%A2%9D%E6%AC%BE)](LICENSE)
[![最近提交](https://img.shields.io/github/last-commit/dphmoblie/deepseek-harness-android?label=%E6%9C%80%E8%BF%91%E6%8F%90%E4%BA%A4)](https://github.com/dphmoblie/deepseek-harness-android/commits)
[![歡迎貢獻](https://img.shields.io/badge/PR-%E6%AD%A1%E8%BF%8E%E8%B2%A2%E7%8D%BB-brightgreen.svg)](https://github.com/dphmoblie/deepseek-harness-android/pulls)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](https://developer.android.com/)
[![arm64-v8a](https://img.shields.io/badge/ABI-arm64--v8a-3DDC84?logo=arm&logoColor=white)](https://developer.android.com/ndk/guides/abis)
[![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![QQ群](https://img.shields.io/badge/QQ%E7%BE%A4-1108895375-12B7F5?style=for-the-badge)](#qq-group)
[![Discord](https://img.shields.io/badge/Discord-%E5%8A%A0%E5%85%A5%E7%A4%BE%E7%BE%A4-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/4fWdNYntve)

<p align="center"><img src="docs/images/app-icon-512.png" width="256" alt="DeepSeek Harness Android 版應用程式圖示"></p>

**裝在手機裡的本機 AI 工作台。** 它將 [DeepSeek Harness](https://github.com/deepseek-ai/dsh)、Ubuntu 執行環境、對話工作階段、外掛系統與檔案管理整合到同一個 Android 應用程式中。在你主動授權後，AI 也能搭配 Shizuku 執行裝置端命令列工作，或透過無障礙服務輔助操作指定的應用程式。

不需要 Root 權限。Ubuntu 環境透過 [PRoot](https://github.com/proot-me/proot) 直接在一般手機上執行，主控台由內建 WebView 呈現，模型推論則連線至你自行設定的模型服務或 DeepSeek 帳號。

| 項目 | 說明 |
| --- | --- |
| 套件名稱 | `io.deepseekharness.mobile` |
| 系統需求 | Android 8.0（API 26）以上 |
| 目標應用副螢幕 | Android 10（API 29）以上，需搭配 Shizuku 使用 |
| CPU 架構 | 僅支援 `arm64-v8a`（64 位元 ARM） |
| 執行環境 | Ubuntu 24.04 ARM64 · Node.js 24.23.0 · `@deepseek-ai/dsh` 0.2.2-rc.5 |
| 開源授權 | MIT（內建執行環境元件沿用各自授權，見[授權條款](#授權條款)） |

> 本頁介紹目前分支的功能。已安裝版本請參考[各版發行說明](https://github.com/dphmoblie/deepseek-harness-android/releases)。

## 目錄

- [看板娘表情包](#看板娘表情包)
- [介面預覽](#介面預覽)
- [功能特色](#功能特色)
- [運作原理](#運作原理)
- [安裝與首次設定](#安裝與首次設定)
- [模型供應商](#模型供應商)
- [選用的 Shizuku 與自動化整合](#選用的-shizuku-與自動化整合)
- [目標應用副螢幕](#目標應用副螢幕)
- [從原始碼建置](#從原始碼建置)
- [安全與隱私](#安全與隱私)
- [參與貢獻](#參與貢獻)
- [專案數據](#專案數據)
- [授權條款](#授權條款)
- [相關文件](#相關文件)

## 看板娘表情包

> 藍鯨看板娘陪你在手機上跑起 Ubuntu 與 DeepSeek Harness ✨

| 歡迎上手 | 終端開發 | 環境就緒 | 隱私守護 | 好奇提問 | 點 Star 歡呼 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/stickers/welcome.png" width="112" alt="歡迎上手"> | <img src="docs/images/stickers/coding.png" width="112" alt="終端開發"> | <img src="docs/images/stickers/ready.png" width="112" alt="環境就緒"> | <img src="docs/images/stickers/shield.png" width="112" alt="隱私守護"> | <img src="docs/images/stickers/thinking.png" width="112" alt="好奇提問"> | <img src="docs/images/stickers/cheer.png" width="112" alt="點 Star 歡呼"> |
| 免 Root 開箱即用 | `>_` Ubuntu 本機執行 | SHA-256 驗證通過 | 高危權限預設關閉 | 有疑問看 FAQ | 歡迎點個 Star |

## 介面預覽

| 首頁與工作階段區 | 外掛管理 | 設定中心 | 外觀與顯示 |
| :---: | :---: | :---: | :---: |
| <img src="docs/images/screenshots/home.png" width="200" alt="首頁與工作階段區"> | <img src="docs/images/screenshots/plugins.png" width="200" alt="外掛管理"> | <img src="docs/images/screenshots/settings.png" width="200" alt="設定中心"> | <img src="docs/images/screenshots/appearance.png" width="200" alt="外觀與顯示"> |

## 功能特色

### 本機執行與行動端體驗

- **免 Root 執行完整 Linux 環境**：透過 PRoot 在手機本機執行 Ubuntu 24.04，不需雲端伺服器或遠端桌面，也不強制註冊應用程式帳號。
- **兩種安裝包使用同一套執行環境**。啟動器版在首次安裝時下載執行環境，支援斷點續傳和 SHA-256 驗證。離線版內建經過驗證的 `rootfs.bundle`。
- **專為手機重新整理的介面**：底部以「首頁、外掛、設定」三大分頁組織功能，調適窄螢幕、橫向與安全區域，並將歷史工作階段管理整合至首頁。
- **終端機與瀏覽器**：可使用 Ubuntu 終端機及選用的 Shizuku 裝置終端機。服務啟動後，可在「設定 → 執行與網路 → 網路與瀏覽方式」用系統瀏覽器開啟對話。
- **加快開啟對話**：內建 Harness 可重用已驗證的模組解析結果，首次本機連線停滯時會嘗試重新連線一次。「執行與網路 → 背景常駐與懸浮球」可選擇預先啟動服務，預設關閉，不會自動進入對話。
- **個人化外觀與主題同步**：支援自訂圖片或影片背景，自由調整卡片底色、透明度、模糊程度與強調色，並可將主題與背景同步至 DSH 主控台。

### 模型、外掛與檔案管理

- **多模型供應商與官方登入**：內建 DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral，同時支援任何 OpenAI 相容的自訂端點；DeepSeek 另支援直接登入官方帳號。
- **彈性的外掛管理**：支援透過 npm 套件名稱、HTTPS 壓縮檔連結或 `git+https` 儲存庫匯入外掛，自由啟用或停用套件與子外掛；更新時會依規則保留資料，並支援一鍵還原至上一版本。涉及原生編譯或特殊相依性的外掛限制詳見[外掛管理](docs/design/插件管理.md)。
- **整合式檔案管理與分享**：內建「檔案管理」頁面統一管理投遞區（inbox / outbox）與自訂共享資料夾，支援建立資料夾、工作區歸檔匯入匯出，以及直接將工作區檔案分享或交由其他應用程式開啟。
- **加密資料備份**：支援備份與還原工作階段、設定、模型憑證、技能與附件，正式環境逐檔透過 Android Keystore 加密保護。

### 背景體驗與排錯工具

- **懸浮球與系統智慧助理**：預設以半露鯨魚貼邊，輕點展開選單，長按開啟對話小窗，可設定任務完成提示。支援的裝置可將應用程式設為預設助理。背景常駐需另外開啟，仍受系統省電策略限制。
- **裝置協作**：在電腦 DSH 產生邀請，手機進入「設定 → 裝置協作」掃碼，再從 DSH 側欄分享工作階段。任務仍在原裝置執行，修改檔案與執行遠端命令需另外授權。
- **17 項應用程式內自我檢查與一鍵修復**：不需手動輸入指令排錯，自檢涵蓋 bash、Node.js、Landlock 沙盒、PTY 終端機、目錄可寫性、ripgrep、C / Make / Python 編譯環境，以及手機端外掛連結、無障礙、懸浮視窗與系統 WebView 狀態；偵測到執行權限或目錄遺失時可就地修復，剩餘空間低於 512 MB 時也會主動提醒。
- **問題回報**：可在設定中檢視診斷及執行記錄。複製回報資料不會自動上傳；分享前請檢查內容，尤其是選擇附加的執行記錄。

## 運作原理

應用程式整體分為三層：

1. **管理介面（Capacitor + React）**：負責環境安裝與版本管理、服務控制、模型設定、內建終端機與檔案管理。
2. **原生執行層（Kotlin）**：負責映像檔驗證與解壓縮、PRoot 執行器管理、Harness 與終端機行程監督、權限與安全審批，以及授權後的 Shizuku 通道連線。
3. **Ubuntu 執行環境（PRoot）**：於 Ubuntu 24.04 內透過固定入口啟動 `dsh web`，僅監聽本機回環位址 `127.0.0.1`。Node.js 預載模組會攔截並驗證每次啟動產生的臨時權杖，內建 WebView 亦限制在相同來源範圍內。

完整架構與安全邊界說明見 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 安裝與首次設定

1. 從[最新正式版](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)選擇下表中的 APK，並閱讀該版本的發行說明。同一發行頁同時提供兩種安裝包。若想試用新功能，可在[測試版發行清單](https://github.com/dphmoblie/deepseek-harness-android/releases)選擇標示為「預先發行」的版本。
2. 在手機上安裝 APK（依系統提示允許安裝來自可信來源的應用程式）。
3. 首次開啟應用程式，依照三步驟引導完成設定：**免費聲明 → 設定模型 → 安裝執行環境**：
   - **免費聲明**：本專案完全免費且開源，官方下載管道僅有本 GitHub Releases；沒有付費版或付費代裝，若遇收費請立即退款並檢舉。
   - **設定模型**：可儲存 DeepSeek API 金鑰，也可略過，進入對話後再登入帳號。首次輸入會顯示明文，請勿截圖或分享螢幕。
   - **安裝執行環境**：點擊「安裝執行環境」。離線版讀取 APK 內建映像檔；下載版使用該次建置固定的遠端清單與映像檔，建議連接 Wi-Fi。下載中斷後重試可續傳，完成驗證後才會解壓縮。
4. 設定完成後，回到首頁點擊**開啟對話**即可開始使用。

| 新版安裝包 | 適用情境 |
| --- | --- |
| `app-release.apk` | 建議使用的啟動器版，首次安裝執行環境需連網。 |
| `app-offline-release.apk` | 離線版，內建執行環境映像檔，可離線安裝執行環境。 |

新版的 `app-remote-release.apk` 與啟動器版內容相同，供 v0.4.8 的應用程式內更新使用。v0.4.8 發行頁的啟動器版為 `app-remote-release.apk`，離線版為 `app-release.apk`。更早版本的檔名請參閱對應的發行說明。

兩版使用相同的執行環境、應用程式套件名稱與簽章，功能相同。既有使用者依 Android 提示直接覆蓋安裝即可切換；已安裝的執行環境、會話、設定與檔案會保留，無需解除安裝或重新安裝執行環境。

「應用程式更新」只下載啟動器。若兩者都需更新，先更新應用程式，重新開啟並停止服務，再到「設定 → 版本管理 → Ubuntu 執行環境」選擇線上版本（含舊版）。

要繼續指定對話，在首頁選擇該會話。供應商可在「設定 → 模型與金鑰」調整。詳見[首次設定指南](docs/operations/首次配置.md)。

### 執行需求

- Android 8.0 以上系統，**arm64-v8a**（64 位元 ARM）處理器裝置。
- 約數 GB 可用儲存空間，用於存放解壓縮後的 Ubuntu 環境與工作階段資料。
- 即使目錄可寫入，Android 仍可能拒絕 PRoot 客體建立硬連結（`link` / `linkat` 傳回 `EACCES`）。依賴硬連結的外掛可能無法備份或上鎖，詳見[客體硬連結與外掛維護鎖](docs/design/插件管理.md#访客硬链接与插件维护锁)。
- 傳送模型請求時才需要可用的服務或帳號；安裝環境與開啟對話頁面不必先填 API 金鑰。
- 離線版可離線安裝執行環境；下載版首次安裝執行環境需連網。兩版安裝完成後均使用本機執行環境，模型服務的網路需求另計。

## 模型供應商

- **內建供應商**：DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral。
- **自訂供應商**：支援新增任何 OpenAI 相容端點（自訂網址、API 金鑰與模型清單）。
- **線上取得模型**：點擊「取得模型」可從上游拉取可用模型清單並自動帶入預設項目，同時保留你手動調整過的自訂模型設定與上下文長度。

管理端使用 Android Keystore 加密儲存金鑰。執行時優先使用 `~/.dsh/.credentials.yaml`，無法安全合併時改用私有環境檔案，權限均為 `0600`。管理介面不會回傳已儲存的金鑰。

### DeepSeek 帳號登入

在 **設定 → 模型與金鑰** 點擊「登入 DeepSeek 帳號」後，應用程式會開啟 Harness，由側邊欄「更多」選單完成官方登入即可。授權完成返回設定頁會自動更新登入狀態，且不會遺失尚未儲存的 API 金鑰草稿；帳號登入與 API 金鑰彼此獨立。

登入流程僅放行官方 `https://platform.deepseek.com/dsh/authorize` 開啟系統瀏覽器，回呼僅放行 `/oauth/callback`，應用程式本身不會讀取或轉傳你的帳號權杖。

## 選用的 Shizuku 與自動化整合

Shizuku 完全選用，不會隨應用程式一同安裝：

1. 先依 [Shizuku](https://shizuku.rikka.app/) 官方指引在手機上安裝並啟動服務（例如透過無線偵錯）。
2. 開啟本應用程式並授予 Shizuku 權限；之後只要 Shizuku 正在執行且授權有效，應用程式會自動重連，失敗時也可手動點擊**連線 Shizuku**。
3. 在 **設定 → 裝置控制 → Shizuku 與裝置 Shell** 確認連線，視需要開啟「允許 AI 呼叫 Shell」。

啟用後，AI 可透過 Shizuku 的 Android Shell 權限讀寫指定檔案、查詢應用程式行程與狀態。**Shizuku 提供的是標準 Shell 權限而非 Root 權限**；若你在已 Root 裝置上額外啟用進階根通道，高風險指令會受到分級審批與原生警告確認頁保護，應用程式內亦提供高風險檔案與指令防護總開關。指令內容與輸出不會寫入診斷日誌，仍請避免讓 AI 讀取簡訊、聯絡人、密碼或權杖等敏感資料。

- **自動化**：在系統中啟用無障礙服務，建議到「自動化 → 無障礙與白名單」限制目標應用程式並儲存。鎖定畫面及敏感頁面限制仍有效。可在「執行控制與規則」錄製副屏操作或手動編排步驟、調整 OCR 規則，再執行、暫停、繼續或停止。
- **故障隔離**：Shizuku 未啟動、未授權或斷線時，僅裝置工具會顯示錯誤，不影響 Ubuntu 執行環境與一般對話。
- **Shizuku 更新後連線逾時**：若舊服務仍在執行，請在 Shizuku 內重新啟動服務後再連線。

## 目標應用副螢幕

在 **設定 → 自動化 → 目標應用副屏** 中選擇目標應用程式，可嘗試將其啟動到獨立的虛擬顯示器中，並透過應用程式內預覽頁或可拖曳小視窗檢視與操作（此小視窗顯示的是目標應用程式畫面，與 AI 對話懸浮視窗互不干擾）。

- **前置條件**：Android 10 以上、已授權並連線 Shizuku、已開啟 AI Shell；螢幕鎖定或關閉時會自動暫停讀取與輸入。
- **支援能力**：檢視副螢幕狀態與效能指標、擷取 PNG 畫面、讀取副螢幕專屬無障礙節點樹與免截圖結構變化偵測、點擊／滑動／返回、中文文字輸入（無障礙寫入並支援剪貼簿備援）、15/30/60 fps 等影格率檔位切換與結束工作階段。畫面採逐幀擷取，並非視訊串流編碼。
- **相容性**：依裝置、系統和目標應用程式而異。缺少工具時先檢查權限、外掛與執行環境版本。詳見[目標應用副屏](docs/design/目标应用副屏.md)。

## 從原始碼建置

### 建置環境

- Node.js `^22.19.0` 或 `>=24.0.0`，以及 [pnpm](https://pnpm.io/) 11
- Android SDK 35、NDK、CMake 3.22.1、JDK 21、Gradle 8.11.1
- 來自 Operit2 工具鏈、與版本對應的 ARM64 PRoot 執行器與載入器（`libdsh_proot.so`、`libdsh_proot_loader.so`），確切版本與雜湊見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)
- 如需建置離線完整版 APK，另需準備同版本產生的 `runtime-manifest.json` 與 `rootfs.bundle`

### 編譯 Web 與 Android 專案

```bash
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm run build          # TypeScript 型別檢查 + Vite 正式建置
pnpm run android:sync   # 同步前端產物至 Android 專案
pnpm run android:open   # 使用 Android Studio 開啟，或直接以 Gradle 建置
```

本機建置下載版時，設定 `DSH_RUNTIME_DISTRIBUTION=remote`，並同時提供 `DSH_RUNTIME_MANIFEST_URL` 與 `DSH_RUNTIME_MANIFEST_SHA256` 固定遠端清單。預設離線版的映像檔資產放在 `android/app/src/main/assets/runtime/`。CI 會建置兩版並附於同一發行頁；完整建置與簽章流程見 [docs/android.md](docs/android.md)。

### 執行檢查與測試

```bash
pnpm test          # Vitest 單元測試
pnpm --dir scripts/runtime-profile install --frozen-lockfile --ignore-scripts  # 安裝外掛測試相依套件
pnpm run test:scripts
pnpm lint          # ESLint 檢查（須零警告通過）
```

## 安全與隱私

- **資料流向透明**：本機執行主控台不等於本機離線大型模型。你的對話、AI 工具讀取的檔案內容與截圖可能會傳送至所選的模型服務；單純在本機預覽副螢幕則不會上傳影像。請僅授權目前工作所需的權限與資料。
- **本機服務**：Harness 僅監聽 `127.0.0.1`。內嵌對話頁面的外部資源存取由設定控制，裝置協作另用配對通道。
- **臨時授權**：每次啟動服務都會更新 HTTP 與 WebSocket 憑證。系統瀏覽器的臨時授權連結在服務停止後失效，請勿轉傳或公開。
- **憑證加密隔離**：管理端 API 金鑰由 Android Keystore 加密保存，執行時僅透過 `0600` 權限私有檔案提供給 Harness，絕不回傳 WebView。
- **可驗證的執行環境供應鏈**：清單與映像檔均經 Schema 驗證與 SHA-256 摘要固定；下載僅允許 HTTPS 並攔截指向內網的 DNS 解析，解壓縮嚴格防範路徑穿越與非法裝置節點，遇到異常即直接中止而不使用殘缺檔案。
- **兼顧隱私的稽核日誌**：原生稽核日誌存放於禁止備份的應用程式私有目錄，依 UTC 日期輪替並保留 90 天，僅記錄固定事件類型與結果狀態，絕不包含 URL、指令原文、權杖或終端機內容。
- **零追蹤、無廣告**：不設應用程式自有帳號系統，不含廣告，也不蒐集任何遙測資料。

## 參與貢獻

歡迎前往 <https://github.com/dphmoblie/deepseek-harness-android> 提交 Issue 與 Pull Request。

送出變更前請盡量保持修改聚焦、為新行為補齊單元測試，並確認 `pnpm lint` 與 `pnpm test` 通過。涉及安全機制的異動必須維持 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) 定義的邊界，不得削弱回環存取控制、雜湊驗證、入口白名單或 Shizuku UserService 契約。

### 貢獻者

[![貢獻者](https://contrib.rocks/image?repo=dphmoblie/deepseek-harness-android)](https://github.com/dphmoblie/deepseek-harness-android/graphs/contributors)

歡迎更多開發者加入，期待在這裡看見你的名字。

<a id="qq-group"></a><a id="community-qq-group"></a>
### 交流社群

- **QQ 交流群：1108895375** —— 歡迎加入提問交流、回報問題與接收新版本發布通知。
- **Discord 社群：[DSA & AI Discussion Group](https://discord.gg/4fWdNYntve)** —— 中英雙語交流社群，涵蓋安裝設定、外掛生態、模型介面、Shizuku 自動化與開發討論。

## 專案數據

![星標與下載量累計折線圖](docs/images/star-download-history.svg)

黃線代表 GitHub Star 累計成長趨勢，藍線代表各版本 Release 資產的累計下載次數（依各版本發布日期累加繪製）。圖表由 `stats-chart` 工作流程每日自動更新，也可在本機執行 `pnpm run chart:stats` 重新產生。

## 授權條款

本儲存庫中的應用程式程式碼採 [MIT 授權條款](LICENSE) 開源。

本應用程式及其執行環境依各自開源授權再散布第三方元件，包含 PRoot（GPL-2.0-or-later）、Operit2 執行環境工具鏈（AGPL-3.0）、Ubuntu 24.04 軟體套件、Node.js，以及採用 MIT 授權的 DeepSeek Harness 執行環境與前端。離線版將執行環境放在 APK 內，下載版於安裝執行環境時下載。完整元件清單、上游版本、驗證雜湊與授權原文見 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)，並隨 APK 內建於 `assets/legal/` 目錄中。

## 相關文件

- [首次設定（三步驟完成並開始對話）](docs/operations/首次配置.md)
- [日常使用、外觀、自動化與回報](docs/operations/使用指南.md)
- [電腦外掛安裝與裝置協作](docs/operations/设备协同.md)
- [目標應用副螢幕與驗證範圍](docs/design/目标应用副屏.md)
- [應用程式讀取與無障礙自動化](docs/design/应用自动化能力.md)
- [外掛匯入、資料保留與還原](docs/design/插件管理.md)
- [投遞區與儲存權限](docs/design/存储权限与导入落点.md)
- [架構與安全邊界](docs/ARCHITECTURE.md)
- [行動裝置外掛相容設計](docs/mobile-plugin-compat.md)
- [專案狀態與實機測試記錄](docs/项目状态.md)
- [發行檢查清單](docs/RELEASE_CHECKLIST.md)
- [Android 平台建置說明](docs/android.md)
- [第三方開源聲明](THIRD_PARTY_NOTICES.md)
