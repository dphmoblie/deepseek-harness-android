# DeepSeek Harness Android 版

[English](README.en.md) · [简体中文](README.md) · [繁體中文](README.zh-TW.md) · [한국어](README.ko.md)

[![最新の安定版](https://img.shields.io/github/v/release/dphmoblie/deepseek-harness-android?label=%E6%9C%80%E6%96%B0%E3%81%AE%E5%AE%89%E5%AE%9A%E7%89%88&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)
[![ダウンロード](https://img.shields.io/github/downloads/dphmoblie/deepseek-harness-android/total?label=%E3%83%80%E3%82%A6%E3%83%B3%E3%83%AD%E3%83%BC%E3%83%89&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases)
[![ライセンス](https://img.shields.io/github/license/dphmoblie/deepseek-harness-android?label=%E3%83%A9%E3%82%A4%E3%82%BB%E3%83%B3%E3%82%B9)](LICENSE)
[![最終コミット](https://img.shields.io/github/last-commit/dphmoblie/deepseek-harness-android?label=%E6%9C%80%E7%B5%82%E3%82%B3%E3%83%9F%E3%83%83%E3%83%88)](https://github.com/dphmoblie/deepseek-harness-android/commits)
[![PR歓迎](https://img.shields.io/badge/PR-%E6%AD%93%E8%BF%8E-brightgreen.svg)](https://github.com/dphmoblie/deepseek-harness-android/pulls)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](https://developer.android.com/)
[![arm64-v8a](https://img.shields.io/badge/ABI-arm64--v8a-3DDC84?logo=arm&logoColor=white)](https://developer.android.com/ndk/guides/abis)
[![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![QQグループ](https://img.shields.io/badge/QQ%E3%82%B0%E3%83%AB%E3%83%BC%E3%83%97-1108895375-12B7F5?style=for-the-badge)](#qq-group)
[![Discord](https://img.shields.io/badge/Discord-%E3%82%B3%E3%83%9F%E3%83%A5%E3%83%8B%E3%83%86%E3%82%A3-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/4fWdNYntve)

<p align="center"><img src="docs/images/app-icon-512.png" width="256" alt="DeepSeek Harness Android 版アプリアイコン"></p>

**スマートフォンで動くローカル AI ワークベンチ。** [DeepSeek Harness](https://github.com/deepseek-ai/dsh)、Ubuntu 実行環境、チャットセッション、プラグイン、ファイル管理を 1 つの Android アプリに統合しています。必要に応じて権限を許可すると、Shizuku 経由で端末のコマンドを実行したり、ユーザー補助機能を使って指定アプリを操作したりすることもできます。

Root 権限は不要です。通常の Android 端末上で [PRoot](https://github.com/proot-me/proot) を使って Ubuntu 環境を動作させ、内蔵 WebView でコンソールを表示します。モデルの推論には、設定した API プロバイダーまたは DeepSeek アカウントを使用します。

| 項目 | 内容 |
| --- | --- |
| パッケージ名 | `io.deepseekharness.mobile` |
| 対応 OS | Android 8.0（API 26）以上 |
| 対象アプリ用仮想ディスプレイ | Android 10（API 29）以上（Shizuku 連携が必要） |
| 対応アーキテクチャ | `arm64-v8a`（64 ビット ARM）のみ |
| ランタイム | Ubuntu 24.04 ARM64 · Node.js 24.23.0 · `@deepseek-ai/dsh` 0.2.2-rc.5 |
| ライセンス | MIT（同梱ランタイムの各コンポーネントはそれぞれのライセンスに従います。詳細は[ライセンス](#ライセンス)を参照） |

> このページは現在のブランチの機能を紹介しています。インストール済みの版については[リリースノート](https://github.com/dphmoblie/deepseek-harness-android/releases)をご覧ください。

## 目次

- [マスコットステッカー](#マスコットステッカー)
- [スクリーンショット](#スクリーンショット)
- [主な機能](#主な機能)
- [動作の仕組み](#動作の仕組み)
- [インストールと初期設定](#インストールと初期設定)
- [モデルプロバイダー](#モデルプロバイダー)
- [Shizuku 連携と端末自動化（オプション）](#shizuku-連携と端末自動化オプション)
- [対象アプリ用仮想ディスプレイ](#対象アプリ用仮想ディスプレイ)
- [ソースからのビルド](#ソースからのビルド)
- [セキュリティとプライバシー](#セキュリティとプライバシー)
- [コントリビューション](#コントリビューション)
- [プロジェクト指標](#プロジェクト指標)
- [ライセンス](#ライセンス)
- [関連ドキュメント](#関連ドキュメント)

## マスコットステッカー

> スマホで Ubuntu & DeepSeek Harness を動かすあなたを応援する看板娘ステッカー ✨

| ようこそ | ターミナル作業 | 準備完了 | プライバシー保護 | 疑問・FAQ | Star 応援 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/stickers/welcome.png" width="112" alt="ようこそ"> | <img src="docs/images/stickers/coding.png" width="112" alt="ターミナル作業"> | <img src="docs/images/stickers/ready.png" width="112" alt="準備完了"> | <img src="docs/images/stickers/shield.png" width="112" alt="プライバシー保護"> | <img src="docs/images/stickers/thinking.png" width="112" alt="疑問・FAQ"> | <img src="docs/images/stickers/cheer.png" width="112" alt="Star 応援"> |
| Root 不要 | `>_` ローカル実行 | SHA-256 検証済み | 権限は手動許可 | FAQ をチェック | Star よろしくお願いします |

## スクリーンショット

| ホーム・セッション | プラグイン管理 | 設定 | 外観と表示 |
| :---: | :---: | :---: | :---: |
| <img src="docs/images/screenshots/home.png" width="200" alt="ホーム・セッション"> | <img src="docs/images/screenshots/plugins.png" width="200" alt="プラグイン管理"> | <img src="docs/images/screenshots/settings.png" width="200" alt="設定"> | <img src="docs/images/screenshots/appearance.png" width="200" alt="外観と表示"> |

## 主な機能

### ローカル実行とモバイル向け操作性

- **Root 不要で完全な Linux 環境を構築**：PRoot により Ubuntu 24.04 を端末内でローカル実行します。クラウドサーバーやリモートデスクトップ、専用アカウントの登録は不要です。
- **2 種類の APK で同じランタイムを使用できます。** ランチャー版は初回導入時にランタイムをダウンロードし、再開可能なダウンロードと SHA-256 検証に対応しています。オフライン版には検証済みの `rootfs.bundle` が含まれます。
- **スマホ画面に最適化した UI**：画面下部の「ホーム・プラグイン・設定」の 3 タブで機能を整理し、縦長画面・横画面・ノッチ領域に対応。履歴セッション管理もホーム画面に統合しています。
- **ターミナルとブラウザ**：Ubuntu とオプションの Shizuku 端末ターミナルを利用できます。サービス起動後、「設定 → 動作とネットワーク → ネットワークとブラウザ」からシステムブラウザで会話を開けます。
- **会話の起動を短縮**：内蔵 Harness は検証済みのモジュール解決結果を再利用します。最初のローカル接続が進まない場合は一度だけ再接続を試みます。「動作とネットワーク → バックグラウンド維持とフローティングボール」でサービスの事前起動を有効にできます。既定ではオフで、会話は自動で開きません。
- **テーマと背景のカスタマイズ**：画像や動画を背景に設定でき、カードの色・透明度・ぼかし・アクセントカラーを調整可能。テーマと背景を DSH コンソール側へ同期することもできます。

### モデル・プラグイン・ファイル管理

- **主要プロバイダー対応と DeepSeek ログイン**：DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral に標準対応しているほか、OpenAI 互換のカスタムエンドポイントや DeepSeek 公式アカウントでのログインにも対応しています。
- **柔軟なプラグイン管理**：npm パッケージ名、HTTPS アーカイブ URL、`git+https` リポジトリからプラグインを導入でき、パッケージやサブプラグイン単位でオン／オフを切り替えられます。更新時のデータ引き継ぎや前バージョンへのロールバックにも対応しています（ネイティブビルドが必要なパッケージ等の制限は[プラグイン管理](docs/design/插件管理.md)を参照）。
- **統合ファイル管理と共有**：「ファイル管理」画面から組み込みフォルダ（`inbox` / `outbox`）と任意の共有フォルダを一元管理でき、フォルダ作成、ワークスペースのアーカイブ入出力、他アプリへのファイル共有・起動に対応しています。
- **暗号化バックアップ**：セッション、設定、モデル認証情報、スキル、添付ファイルをバックアップ・復元できます。リリースビルドでは Android Keystore によりファイル単位で暗号化されます。

### バックグラウンド動作と診断ツール

- **フローティングボールとシステムアシスタント**：既定では画面端からクジラが顔を出します。タップでメニュー、長押しで会話の小窓を開きます。タスク完了の吹き出しや、対応端末での既定アシスタントを設定できます。バックグラウンド維持は別設定で、省電力設定の影響を受けます。
- **デバイス連携**：パソコンの DSH で招待を作成し、スマートフォンの「設定 → デバイス連携」で読み取ります。DSH のサイドバーで共有した会話の処理は元の端末で実行されます。ファイル編集とリモートコマンドには個別の許可が必要です。
- **17 項目のアプリ内自己診断とワンタップ修復**：コマンドを打たずにランタイムの状態をチェックできます。bash、Node.js、Landlock サンドボックス、PTY、書き込み権限、ripgrep、C / Make / Python のビルドツール、さらに端末側のプラグインリンク・ユーザー補助・オーバーレイ権限・WebView まで一括診断し、権限ビットやディレクトリ欠損はその場で修復可能。空き容量が 512 MB 未満のときは警告を表示します。
- **問題の報告**：設定から診断ログと実行ログを確認できます。報告用データをコピーしても自動送信されません。共有前に、特に添付する実行ログの内容をご確認ください。

## 動作の仕組み

アプリは以下の 3 層で構成されています。

1. **管理 UI（Capacitor + React）**：ランタイムのインストールとバージョン管理、サービス制御、モデル設定、内蔵ターミナル、ファイル管理を担当します。
2. **ネイティブ制御層（Kotlin）**：イメージの検証と展開、PRoot ランナーの管理、Harness や PTY プロセスの監視、権限・高リスク操作の確認、および認可後の Shizuku 接続を担当します。
3. **Ubuntu ランタイム（PRoot）**：Ubuntu 24.04 内で固定エントリから `dsh web` を起動し、ループバックアドレス（`127.0.0.1`）のみを待ち受けます。起動ごとに生成される一時トークンを Node.js プリロードが全リクエストで検証し、内蔵 WebView も同一オリジン内に制限されます。

詳細なアーキテクチャとセキュリティ境界は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) を参照してください。

## インストールと初期設定

1. [最新の安定版](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)で下表の APK を選び、リリースノートを確認します。同じリリースページに両方の APK が添付されています。新機能を試す場合は、[リリース一覧](https://github.com/dphmoblie/deepseek-harness-android/releases)で **Pre-release（プレリリース）** と表示された版を選んでください。
2. 端末に APK をインストールします（必要に応じて不明なアプリのインストールを許可してください）。
3. 初回起動後、3 ステップのガイドに沿って設定を進めます（**無料・オープンソースの案内 → モデル設定 → ランタイム導入**）。
   - **無料・オープンソースの案内**：本アプリは完全無料のオープンソースソフトウェアであり、公式配布元は GitHub Releases のみです。有料版や有料代行インストールは存在しません。
   - **モデル設定**：DeepSeek API キーを保存するか、この手順をスキップして会話画面でログインできます。初回入力時はキーが表示されるため、画面の共有や撮影は避けてください。
   - **ランタイム導入**：「ランタイムをインストール」をタップします。オフライン版は APK 内のイメージを読み込みます。ダウンロード版はそのビルドで固定されたリモートマニフェストとイメージを取得するため、Wi-Fi 接続を推奨します。中断後は再試行でダウンロードを再開でき、検証後に展開します。
4. セットアップが終わったら、ホーム画面に戻って**会話を開く**をタップすれば利用開始できます。

| 新しいリリースの APK | 用途 |
| --- | --- |
| `app-release.apk` | 推奨のランチャー APK。初回のランタイム導入には通信が必要です。 |
| `app-offline-release.apk` | オフライン版。ランタイムイメージを同梱しており、オフラインで導入できます。 |

新しいリリースの `app-remote-release.apk` は同じランチャー APK で、v0.4.8 のアプリ内更新に使われます。v0.4.8 の公開ページではランチャー版が `app-remote-release.apk`、オフライン版が `app-release.apk` です。それ以前の版は各リリースノートをご確認ください。

アプリ更新の対象はランチャーのみです。両方を更新する場合は先にアプリを更新し、開き直してサービスを停止してから「設定 → バージョン管理 → Ubuntu ランタイム」で旧版を含むオンライン版を選びます。

両版のランタイム、アプリ ID、署名証明書、機能は同じです。既存ユーザーは Android の更新として上書きインストールすることで切り替えられます。導入済みのランタイム、会話、設定、ファイルは保持され、アンインストールやランタイムの再導入は不要です。

特定の会話を続けるにはホームで選択します。プロバイダーの変更は「設定 → モデルとキー」から行えます。詳しくは[初期設定ガイド](docs/operations/首次配置.md)をご覧ください。

### 動作環境

- Android 8.0 以上、**arm64-v8a**（64 ビット ARM）対応端末
- 展開後の Ubuntu 環境とセッションデータを保存するための数 GB の空きストレージ
- PRoot ゲスト内の書き込み可能なディレクトリでも、Android がハードリンクの作成を拒否する場合があります（`link` / `linkat` が `EACCES` を返します）。ハードリンクを使うプラグインでは、バックアップの作成やロックの取得に失敗することがあります。詳しくは[ハードリンクとプラグインの保守用ロック（中国語）](docs/design/插件管理.md#访客硬链接与插件维护锁)をご覧ください。
- モデルの利用には対応するサービスやアカウントが必要です。環境のインストールや会話画面を開く際に API キーの事前入力は不要です。
- オフライン版は通信なしでランタイムを導入できます。ダウンロード版は初回導入時に通信が必要です。導入後はどちらも端末内のランタイムを使用し、モデルサービスの通信要件は別途適用されます。

## モデルプロバイダー

- **標準対応**：DeepSeek、OpenAI、Anthropic、Google Gemini、OpenRouter、Groq、xAI、Mistral
- **カスタム対応**：OpenAI 互換 API であればベース URL・API キー・モデル一覧を自由に追加可能
- **モデル一覧の取得**：「モデルを取得」からプロバイダー側のモデル一覧を読み込み、先頭候補をデフォルトとして自動入力できます。手動編集したカスタムモデルのパラメータやコンテキスト長は上書きされません。

保存したキーは Android Keystore で暗号化します。実行時は `~/.dsh/.credentials.yaml` を優先し、安全に更新できない場合は非公開の環境ファイルを使います。どちらも権限は `0600` です。管理 API は保存済みのキーを返しません。

### DeepSeek アカウントでログイン

**設定 → モデルとキー**から「DeepSeek アカウントでログイン」を選ぶと Harness が開くので、サイドバーの「その他」メニューから公式ログインを完了してください。設定画面に戻るとログイン状態が自動更新され、未保存の API キー入力も保持されます。アカウントログインと API キーは独立して利用できます。

システムブラウザへの遷移は公式の `https://platform.deepseek.com/dsh/authorize` のみ、コールバックは `/oauth/callback` のみを許可しており、アプリ側がアカウントトークンを読み取ったり転送したりすることはありません。

## Shizuku 連携と端末自動化（オプション）

Shizuku 連携は完全なオプション機能であり、アプリには同梱されません。

1. [Shizuku](https://shizuku.rikka.app/) の公式手順に従ってインストール・起動します（ワイヤレスデバッグ等）。
2. アプリ内で Shizuku の権限を許可します。Shizuku が稼働中で権限が有効であれば自動で再接続され、失敗した場合は**Shizuku に接続**から再試行できます。
3. **設定 → デバイス制御 → Shizuku とデバイス Shell** で接続を確認し、必要な場合だけ AI の Shell 利用を許可します。

有効化すると、AI は Shizuku の標準 Android Shell 権限を使ってファイルの読み書きやアプリ状態の照会を行えます。**Shizuku が提供するのは通常の Shell 権限であり、Root 権限ではありません。** Root 化済み端末で高度な Root チャネルを別途有効にした場合も、危険度の高い操作は段階的な承認フローとネイティブ警告画面で保護され、高リスクなファイル・コマンド用の専用ガードレールも用意されています。コマンド内容や出力は診断ログに残りませんが、SMS・連絡先・パスワード・トークンなどの機密情報を AI に読ませないようご注意ください。

- **自動化**：システムのユーザー補助を有効にし、「自動化 → ユーザー補助とホワイトリスト」で必要なアプリに限定して保存することを推奨します。画面ロックと機密画面の制限は維持されます。「実行制御とルール」ではサブ画面操作の記録、手順や OCR ルールの編集、実行、一時停止、再開、停止ができます。
- **障害の切り離し**：Shizuku が未起動・未認可・切断状態でも、エラーが出るのは端末連携ツールだけで、Ubuntu 環境や通常のチャットには影響しません。
- **Shizuku 更新後のタイムアウト**：古いサービスが動作している場合は Shizuku でサービスを再起動してから接続し直してください。

## 対象アプリ用仮想ディスプレイ

**設定 → 自動化 → 対象アプリのサブ画面**からアプリを選ぶと、独立した仮想ディスプレイ上で起動し、アプリ内プレビューやドラッグ可能な小窓から表示・操作できます（AI チャット用の小窓とは別の機能です）。

- **利用条件**：Android 10 以上、Shizuku の許可と接続、AI Shell の有効化が必要です。画面ロック中・消灯中は読み取りと入力が自動停止します。
- **主な機能**：状態やフレーム情報の取得、PNG キャプチャ、仮想ディスプレイ専用のユーザー補助ツリー取得とスクリーンショット不要の画面差分検出、タップ／スワイプ／戻る操作、日本語・中国語などのテキスト入力（ユーザー補助経由・クリップボード併用）、フレームレート設定（15/30/60 fps など）、セッション終了。映像は動画ストリームではなくフレーム単位の取得です。
- **互換性**は端末、OS、対象アプリによって異なります。ツールがない場合は権限、プラグイン、ランタイムの版を確認してください。[対象アプリのサブ画面](docs/design/目标应用副屏.md)もご覧ください。

## ソースからのビルド

### 必要なツール

- Node.js `^22.19.0` または `>=24.0.0`、[pnpm](https://pnpm.io/) 11
- Android SDK 35、NDK、CMake 3.22.1、JDK 21、Gradle 8.11.1
- Operit2 ツールチェーン由来の ARM64 PRoot ランナーおよびローダー（`libdsh_proot.so`、`libdsh_proot_loader.so`）——正確なバージョンとハッシュは [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) を参照
- オフライン完結版 APK をビルドする場合は、同一ソースから生成した `runtime-manifest.json` と `rootfs.bundle`

### Web と Android のビルド

```bash
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm run build          # TypeScript 型チェック + Vite 本番ビルド
pnpm run android:sync   # フロントエンド成果物を Android プロジェクトへ同期
pnpm run android:open   # Android Studio で開く（または Gradle で直接ビルド）
```

ダウンロード版をローカルでビルドする場合は `DSH_RUNTIME_DISTRIBUTION=remote` を設定し、`DSH_RUNTIME_MANIFEST_URL` と `DSH_RUNTIME_MANIFEST_SHA256` の両方でリモートマニフェストを固定します。既定のオフライン版は `android/app/src/main/assets/runtime/` にイメージを配置します。CI は両方の APK をビルドして同じリリースに添付します。詳細な手順と署名設定は [docs/android.md](docs/android.md) を参照してください。

### テストと静的解析

```bash
pnpm test          # Vitest 単体テスト
pnpm --dir scripts/runtime-profile install --frozen-lockfile --ignore-scripts  # プラグインテスト用依存パッケージの導入
pnpm run test:scripts
pnpm lint          # ESLint（警告ゼロ必須）
```

## セキュリティとプライバシー

- **データ送信の透明性**：コンソールを端末内で動かしていても、推論モデル自体はオフラインではありません。会話内容、AI ツールが読み込んだファイル、スクリーンショットは設定したモデルサービスへ送信される場合があります（仮想ディスプレイのローカルプレビュー自体は画像を送信しません）。作業に必要な最小限の権限のみ許可してください。
- **ローカルサービス**：Harness は `127.0.0.1` のみで待ち受けます。会話画面の外部リソースへのアクセスは設定に従います。デバイス連携は別の通信経路を使います。
- **一時認証**：HTTP と WebSocket の認証情報はサービス起動ごとに変わります。外部ブラウザ用の一時リンクはサービス停止時に失効します。他人に共有しないでください。
- **認証情報の保護**：API キーは Android Keystore で暗号化され、実行時も `0600` 権限の専用ファイル経由でのみ Harness へ渡されます。
- **検証済みランタイム配布**：マニフェストと rootfs はスキーマ検証と SHA-256 で固定されています。HTTPS ダウンロード強制、プライベート IP への DNS 解決拒否、展開時のパストラバーサル・デバイスノード対策を備え、異常時は中途半端なファイルを使わずに安全に中止します。
- **プライバシー配慮の監査ログ**：ネイティブ監査ログはバックアップ除外のアプリ専用領域に保存され、UTC 日次ローテーションで 90 日間保持されます。記録されるのは固定イベントと結果コードのみで、URL・コマンド・トークン・端末出力は一切含みません。
- **アカウント不要・広告なし・トラッキングなし**：アプリ独自のアカウント登録、広告表示、テレメトリ収集は一切ありません。

## コントリビューション

<https://github.com/dphmoblie/deepseek-harness-android> への Issue や Pull Request を歓迎します。

PR 作成時は変更範囲を絞り、新しい挙動に対するテストを追加したうえで、`pnpm lint` と `pnpm test` が通ることを確認してください。セキュリティに関わる変更は [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) の設計境界（ループバック隔離、ハッシュ検証、エントリ許可リスト、Shizuku UserService 契約など）を維持する必要があります。

### コントリビューター

[![コントリビューター](https://contrib.rocks/image?repo=dphmoblie/deepseek-harness-android)](https://github.com/dphmoblie/deepseek-harness-android/graphs/contributors)

開発へのご参加をお待ちしています。

<a id="qq-group"></a><a id="community-qq-group"></a>
### コミュニティ

- **QQ グループ：1108895375** —— 質問、フィードバック、リリース通知の受け取りにご参加ください。
- **Discord コミュニティ：[DSA & AI Discussion Group](https://discord.gg/4fWdNYntve)** —— 中国語・英語のバイリンガルコミュニティ。導入設定、プラグイン、モデル API、Shizuku 自動化、開発の議論など。

## プロジェクト指標

![スター数とダウンロード数の推移](docs/images/star-download-history.svg)

黄色の線は GitHub スター数の累計推移、青色の線は全リリース資産の累計ダウンロード数（リリース日ごとに集計）を示しています。グラフは `stats-chart` ワークフローで毎日自動更新され、ローカルでも `pnpm run chart:stats` で再生成できます。

## ライセンス

本リポジトリのアプリケーションコードは [MIT ライセンス](LICENSE)の下で公開されています。

本アプリとランタイムは、PRoot（GPL-2.0-or-later）、Operit2 ランタイムツールチェーン（AGPL-3.0）、Ubuntu 24.04 パッケージ、Node.js、および MIT ライセンスの DeepSeek Harness ランタイム／フロントエンドなどを、それぞれのライセンスに従って再配布します。オフライン版は APK 内にランタイムを同梱し、ダウンロード版は導入時に取得します。各コンポーネントの由来、正確なバージョン、ハッシュ値、ライセンス全文は [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) および APK 内の `assets/legal/` に収録されています。

## 関連ドキュメント

- [初期設定ガイド（3 ステップで開始）](docs/operations/首次配置.md)
- [会話、外観、自動化、問題の報告（中国語）](docs/operations/使用指南.md)
- [パソコンへの導入とデバイス連携（中国語）](docs/operations/设备协同.md)
- [対象アプリ用仮想ディスプレイと検証状況](docs/design/目标应用副屏.md)
- [アプリ情報の読み取りとユーザー補助自動化](docs/design/应用自动化能力.md)
- [プラグインの導入・データ引き継ぎ・ロールバック](docs/design/插件管理.md)
- [ファイル共有とストレージ権限](docs/design/存储权限与导入落点.md)
- [アーキテクチャとセキュリティ境界](docs/ARCHITECTURE.md)
- [モバイル向けプラグイン互換設計](docs/mobile-plugin-compat.md)
- [プロジェクト状況と実機テスト記録](docs/项目状态.md)
- [リリースチェックリスト](docs/RELEASE_CHECKLIST.md)
- [Android ビルド手順](docs/android.md)
- [サードパーティライセンス情報](THIRD_PARTY_NOTICES.md)
