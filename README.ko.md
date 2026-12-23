# DeepSeek Harness Android

[English](README.en.md) · [简体中文](README.md) · [繁體中文](README.zh-TW.md) · [日本語](README.ja.md)

[![최신 정식 버전](https://img.shields.io/github/v/release/dphmoblie/deepseek-harness-android?label=%EC%B5%9C%EC%8B%A0%20%EC%A0%95%EC%8B%9D%20%EB%B2%84%EC%A0%84&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)
[![다운로드](https://img.shields.io/github/downloads/dphmoblie/deepseek-harness-android/total?label=%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C&logo=github)](https://github.com/dphmoblie/deepseek-harness-android/releases)
[![라이선스](https://img.shields.io/github/license/dphmoblie/deepseek-harness-android?label=%EB%9D%BC%EC%9D%B4%EC%84%A0%EC%8A%A4)](LICENSE)
[![최근 커밋](https://img.shields.io/github/last-commit/dphmoblie/deepseek-harness-android?label=%EC%B5%9C%EA%B7%BC%20%EC%BB%A4%EB%B0%8B)](https://github.com/dphmoblie/deepseek-harness-android/commits)
[![PR 환영](https://img.shields.io/badge/PR-%ED%99%98%EC%98%81-brightgreen.svg)](https://github.com/dphmoblie/deepseek-harness-android/pulls)
[![Android 8.0+](https://img.shields.io/badge/Android-8.0%2B-3DDC84?logo=android&logoColor=white)](https://developer.android.com/)
[![arm64-v8a](https://img.shields.io/badge/ABI-arm64--v8a-3DDC84?logo=arm&logoColor=white)](https://developer.android.com/ndk/guides/abis)
[![Kotlin](https://img.shields.io/badge/Kotlin-7F52FF?logo=kotlin&logoColor=white)](https://kotlinlang.org/)
[![QQ 그룹](https://img.shields.io/badge/QQ%20%EA%B7%B8%EB%A3%B9-1108895375-12B7F5?style=for-the-badge)](#qq-group)
[![Discord](https://img.shields.io/badge/Discord-%EC%BB%A4%EB%AE%A4%EB%8B%88%ED%8B%B0-5865F2?style=for-the-badge&logo=discord&logoColor=white)](https://discord.gg/4fWdNYntve)

<p align="center"><img src="docs/images/app-icon-512.png" width="256" alt="DeepSeek Harness Android 앱 아이콘"></p>

**스마트폰에서 바로 쓰는 로컬 AI 워크벤치입니다.** [DeepSeek Harness](https://github.com/deepseek-ai/dsh), Ubuntu 실행 환경, 채팅 세션, 플러그인, 파일 관리를 하나의 Android 앱에 담았습니다. 원할 경우 권한을 허용해 Shizuku로 기기 셸 작업을 실행하거나, 접근성 서비스로 지정한 앱을 조작할 수도 있습니다.

루팅은 필요하지 않습니다. 일반 Android 기기에서 [PRoot](https://github.com/proot-me/proot)로 Ubuntu 환경을 로컬 실행하고, 내장 WebView로 콘솔을 표시합니다. 모델 추론에는 직접 설정한 API 공급자나 DeepSeek 계정을 사용합니다.

| 항목 | 내용 |
| --- | --- |
| 패키지 이름 | `io.deepseekharness.mobile` |
| 지원 OS | Android 8.0(API 26) 이상 |
| 대상 앱 가상 화면 | Android 10(API 29) 이상(Shizuku 연동 필요) |
| 지원 아키텍처 | `arm64-v8a`(64비트 ARM) 전용 |
| 런타임 | Ubuntu 24.04 ARM64 · Node.js 24.23.0 · `@deepseek-ai/dsh` 0.2.2-rc.5 |
| 라이선스 | MIT(내장 런타임 구성 요소는 각 라이선스를 따르며, 자세한 내용은 [라이선스](#라이선스) 참조) |

> 이 페이지는 현재 브랜치의 기능을 소개합니다. 설치한 버전의 기능은 [릴리스 노트](https://github.com/dphmoblie/deepseek-harness-android/releases)를 확인하세요.

## 목차

- [마스코트 스티커](#마스코트-스티커)
- [화면 미리보기](#화면-미리보기)
- [주요 기능](#주요-기능)
- [동작 원리](#동작-원리)
- [설치 및 초기 설정](#설치-및-초기-설정)
- [모델 공급자](#모델-공급자)
- [Shizuku 연동 및 기기 자동화(선택 사항)](#shizuku-연동-및-기기-자동화선택-사항)
- [대상 앱 가상 화면](#대상-앱-가상-화면)
- [소스에서 빌드하기](#소스에서-빌드하기)
- [보안 및 개인정보](#보안-및-개인정보)
- [기여하기](#기여하기)
- [프로젝트 지표](#프로젝트-지표)
- [라이선스](#라이선스)
- [관련 문서](#관련-문서)

## 마스코트 스티커

> 스마트폰에서 Ubuntu & DeepSeek Harness를 실행하는 여정을 함께하는 마스코트 스티커 ✨

| 반가워요 | 터미널 작업 | 준비 완료 | 보안 수호 | 궁금해요 FAQ | Star 응원 |
| :---: | :---: | :---: | :---: | :---: | :---: |
| <img src="docs/images/stickers/welcome.png" width="112" alt="반가워요"> | <img src="docs/images/stickers/coding.png" width="112" alt="터미널 작업"> | <img src="docs/images/stickers/ready.png" width="112" alt="준비 완료"> | <img src="docs/images/stickers/shield.png" width="112" alt="보안 수호"> | <img src="docs/images/stickers/thinking.png" width="112" alt="궁금해요 FAQ"> | <img src="docs/images/stickers/cheer.png" width="112" alt="Star 응원"> |
| 루팅 불필요 | `>_` 로컬 실행 | SHA-256 검증 완료 | 권한 기본 비활성화 | FAQ 확인하기 | Star 눌러주세요! |

## 화면 미리보기

| 홈 및 세션 | 플러그인 관리 | 설정 | 화면 및 테마 |
| :---: | :---: | :---: | :---: |
| <img src="docs/images/screenshots/home.png" width="200" alt="홈 및 세션"> | <img src="docs/images/screenshots/plugins.png" width="200" alt="플러그인 관리"> | <img src="docs/images/screenshots/settings.png" width="200" alt="설정"> | <img src="docs/images/screenshots/appearance.png" width="200" alt="화면 및 테마"> |

## 주요 기능

### 로컬 실행과 모바일 최적화

- **루팅 없이 실행하는 완전한 Linux 환경**: PRoot를 통해 기기 안에서 직접 Ubuntu 24.04를 실행합니다. 클라우드 서버나 원격 데스크톱, 별도의 앱 계정 가입이 필요하지 않습니다.
- **두 가지 APK에서 같은 런타임을 사용합니다.** 런처 버전은 최초 설정 시 런타임을 다운로드하며 이어받기와 SHA-256 검증을 지원합니다. 오프라인 버전에는 검증된 `rootfs.bundle`이 포함됩니다.
- **모바일 화면에 맞춘 인터페이스**: 하단 탭(홈 · 플러그인 · 설정) 중심으로 기능을 정리하고, 좁은 화면·가로 모드·노치 안전 영역에 맞춰 레이아웃을 최적화했습니다. 대화 세션 관리도 홈 화면에 통합되어 있습니다.
- **터미널과 브라우저**: Ubuntu 터미널과 선택 사항인 Shizuku 기기 터미널을 사용할 수 있습니다. 서비스를 시작한 뒤 **설정 → 실행 및 네트워크 → 네트워크 및 브라우저**에서 시스템 브라우저로 대화를 열 수 있습니다.
- **대화 시작 시간 단축**: 내장 Harness는 검증한 모듈 경로를 재사용합니다. 첫 로컬 연결이 지연되면 한 번 재연결을 시도합니다. **실행 및 네트워크 → 백그라운드 유지 및 플로팅 볼**에서 서비스 미리 시작을 켤 수 있습니다. 기본값은 꺼짐이며 대화 화면은 자동으로 열리지 않습니다.
- **테마 및 배경 커스터마이징**: 이미지·동영상 배경을 지정하고 카드 색상, 투명도, 블러, 강조 색상을 조절할 수 있으며, 테마와 배경을 DSH 콘솔에도 그대로 동기화할 수 있습니다.

### 모델, 플러그인 및 파일 관리

- **주요 모델 공급자와 DeepSeek 로그인**: DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, xAI, Mistral을 기본 지원하며, OpenAI 호환 사용자 지정 엔드포인트와 DeepSeek 공식 계정 로그인도 사용할 수 있습니다.
- **유연한 플러그인 관리**: npm 패키지 이름, HTTPS 압축 파일 URL, `git+https` 저장소에서 플러그인을 설치하고 패키지 및 하위 플러그인을 개별 제어할 수 있습니다. 업데이트 시 데이터를 보존하며 이전 버전으로 롤백할 수 있습니다(네이티브 빌드 등 제약 사항은 [플러그인 관리](docs/design/插件管理.md) 참조).
- **통합 파일 관리 및 공유**: 「파일 관리」 화면에서 기본 폴더(`inbox` / `outbox`)와 사용자가 추가한 공유 디렉터리를 한곳에서 탐색하고, 폴더 생성, 작업 공간 아카이브 가져오기/내보내기, 다른 앱으로 파일 공유·열기를 수행할 수 있습니다.
- **암호화 백업 및 복원**: 세션, 설정, 모델 자격 증명, 스킬, 첨부 파일을 백업하고 복원할 수 있으며, 정식 빌드에서는 파일별로 Android Keystore 암호화가 적용됩니다.

### 백그라운드 편의 기능과 자가 진단

- **플로팅 볼과 시스템 어시스턴트**: 기본 모양은 화면 가장자리에 반쯤 보이는 고래입니다. 탭하면 메뉴가, 길게 누르면 대화 미니 창이 열립니다. 작업 완료 말풍선을 설정하거나 지원 기기에서 기본 어시스턴트로 선택할 수 있습니다. 백그라운드 유지는 별도 설정이며 절전 정책의 영향을 받습니다.
- **기기 협업**: PC의 DSH에서 초대를 만들고 휴대폰의 **설정 → 기기 협업**에서 스캔합니다. DSH 사이드바에서 공유한 대화의 작업은 원래 기기에서 실행됩니다. 파일 편집과 원격 명령에는 별도의 권한이 필요합니다.
- **17개 항목 앱 내 자가 진단 및 원클릭 복구**: 명령어를 직접 입력하지 않아도 런타임 상태를 점검할 수 있습니다. bash, Node.js, Landlock 샌드박스, PTY 터미널, 디렉터리 쓰기 권한, ripgrep, C / Make / Python 빌드 도구, 그리고 기기 측 플러그인 링크·접근성·오버레이 권한·시스템 WebView까지 확인하며, 실행 권한이나 폴더 누락은 그 자리에서 복구합니다. 여유 공간이 512 MB 미만일 때는 경고를 표시합니다.
- **문제 신고**: 설정에서 진단 및 실행 로그를 확인합니다. 피드백 자료를 복사해도 자동 전송되지 않습니다. 공유하기 전에 첨부할 실행 로그를 포함해 내용을 확인하세요.

## 동작 원리

앱은 다음 세 계층으로 구성됩니다.

1. **관리 UI(Capacitor + React)**: 런타임 설치 및 버전 관리, 서비스 제어, 모델 설정, 내장 터미널, 파일 관리를 담당합니다.
2. **네이티브 제어 계층(Kotlin)**: 이미지 검증 및 압축 해제, PRoot 러너 관리, Harness 및 PTY 프로세스 감시, 권한·고위험 작업 승인, 사용자 허가 후 Shizuku 연결을 담당합니다.
3. **Ubuntu 런타임(PRoot)**: Ubuntu 24.04 내부에서 허용된 고정 진입점으로 `dsh web`을 실행하고 루프백 주소(`127.0.0.1`)만 수신합니다. 시작할 때마다 생성되는 일회성 토큰을 Node.js 프리로드가 모든 요청에서 검증하며, 내장 WebView도 동일 오리진으로 제한됩니다.

전체 아키텍처와 보안 경계는 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)를 참조하세요.

## 설치 및 초기 설정

1. [최신 정식 버전](https://github.com/dphmoblie/deepseek-harness-android/releases/latest)에서 아래 표의 APK를 선택하고 릴리스 노트를 확인합니다. 같은 릴리스 페이지에 두 APK가 함께 제공됩니다. 새 기능을 미리 사용하려면 [릴리스 목록](https://github.com/dphmoblie/deepseek-harness-android/releases)에서 **Pre-release(테스트 버전)** 표시가 있는 버전을 선택하세요.
2. 기기에 APK를 설치합니다(시스템 안내에 따라 신뢰할 수 있는 출처의 앱 설치 허용).
3. 처음 실행하면 3단계 안내에 따라 초기 설정을 진행합니다(**무료·오픈소스 안내 → 모델 설정 → 런타임 설치**).
   - **무료·오픈소스 안내**: 이 앱은 완전 무료 오픈소스 소프트웨어이며 공식 배포 채널은 GitHub Releases뿐입니다. 유료 버전이나 유료 설치 대행은 존재하지 않습니다.
   - **모델 설정**: DeepSeek API 키를 저장하거나 이 단계를 건너뛰고 대화 화면에서 로그인합니다. 처음 입력할 때는 키가 보이므로 화면 공유나 캡처를 피하세요.
   - **런타임 설치**: **런타임 설치**를 누릅니다. 오프라인 버전은 APK에 포함된 이미지를 읽고, 다운로드 버전은 해당 빌드에 고정된 원격 매니페스트와 이미지를 받으므로 Wi-Fi를 권장합니다. 중단된 다운로드는 다시 시도하면 이어받으며, 검증을 마친 뒤 압축을 풉니다.
4. 설정을 마친 뒤 홈 화면으로 돌아와 **대화 열기**를 누르면 바로 시작할 수 있습니다.

| 새 릴리스의 APK | 용도 |
| --- | --- |
| `app-release.apk` | 권장 런처 APK. 최초 런타임 설치 시 인터넷이 필요합니다. |
| `app-offline-release.apk` | 오프라인 버전. 런타임 이미지가 포함되어 오프라인으로 설치할 수 있습니다. |

새 릴리스의 `app-remote-release.apk`는 동일한 런처 APK이며 v0.4.8의 앱 내 업데이트에 사용됩니다. v0.4.8 릴리스에서 런처 버전은 `app-remote-release.apk`, 오프라인 버전은 `app-release.apk`입니다. 그 이전 버전은 해당 릴리스 노트를 확인하세요.

앱 업데이트는 런처만 설치합니다. 둘 다 업데이트하려면 앱을 먼저 업데이트하고 다시 연 뒤 서비스를 중지하세요. **설정 → 버전 관리 → Ubuntu 런타임**에서 이전 버전을 포함한 온라인 버전을 선택할 수 있습니다.

두 버전은 같은 런타임, 애플리케이션 ID, 서명 인증서와 기능을 사용합니다. 기존 사용자는 Android 업데이트로 덮어 설치하여 전환할 수 있습니다. 설치된 런타임, 대화, 설정과 파일은 유지되므로 앱을 삭제하거나 런타임을 다시 설치할 필요가 없습니다.

특정 대화를 계속하려면 홈에서 선택하세요. 공급자는 **설정 → 모델과 키**에서 변경합니다. 자세한 내용은 [초기 설정 안내](docs/operations/首次配置.md)를 참조하세요.

### 요구 사항

- Android 8.0 이상, **arm64-v8a**(64비트 ARM) 프로세서 기기
- 압축 해제된 Ubuntu 환경과 세션 데이터를 저장할 수 GB 단위의 여유 공간
- PRoot 게스트에서 쓰기 가능한 디렉터리라도 Android가 하드 링크 생성을 거부할 수 있습니다(`link` 또는 `linkat`이 `EACCES` 반환). 하드 링크가 필요한 플러그인은 백업 생성이나 잠금 획득에 실패할 수 있습니다. [하드 링크와 플러그인 유지 관리 잠금(중국어)](docs/design/插件管理.md#访客硬链接与插件维护锁)을 참고하세요.
- 모델 요청에는 호환 서비스나 계정이 필요하지만, 런타임을 설치하거나 대화 화면을 열 때는 API 키를 미리 입력할 필요가 없습니다.
- 오프라인 버전은 인터넷 없이 런타임을 설치할 수 있으며, 다운로드 버전은 최초 런타임 설치 시 인터넷이 필요합니다. 설치 후에는 모두 기기 내 런타임을 사용하며, 모델 서비스의 네트워크 요구 사항은 별개입니다.

## 모델 공급자

- **기본 지원**: DeepSeek, OpenAI, Anthropic, Google Gemini, OpenRouter, Groq, xAI, Mistral
- **사용자 지정 공급자**: OpenAI 호환 API라면 기본 URL, API 키, 모델 목록을 자유롭게 추가할 수 있습니다.
- **모델 목록 불러오기**: **모델 가져오기**를 누르면 공급자에서 사용 가능한 모델 목록을 불러와 기본 항목을 자동으로 채우며, 이미 직접 수정한 모델 옵션과 컨텍스트 길이는 유지합니다.

저장한 키는 Android Keystore로 암호화합니다. 실행 시 `~/.dsh/.credentials.yaml`을 우선 사용하며 안전하게 갱신할 수 없으면 비공개 환경 파일을 사용합니다. 두 파일 모두 권한은 `0600`이며 관리 API는 저장한 키를 반환하지 않습니다.

### DeepSeek 계정 로그인

**설정 → 모델 및 키**에서 **DeepSeek 계정 로그인**을 누르면 Harness가 열리며, 사이드바의 **더 보기** 메뉴에서 공식 로그인을 진행할 수 있습니다. 완료 후 설정 화면으로 돌아오면 로그인 상태가 자동 갱신되고 저장 전 API 키 초안도 유지됩니다. 계정 로그인과 API 키는 서로 독립적으로 동작합니다.

시스템 브라우저 이동은 공식 `https://platform.deepseek.com/dsh/authorize` 주소만, 콜백은 `/oauth/callback`만 허용하며 앱이 계정 토큰을 읽거나 전달하지 않습니다.

## Shizuku 연동 및 기기 자동화(선택 사항)

Shizuku는 완전히 선택 사항이며 앱에 함께 설치되지 않습니다.

1. [Shizuku](https://shizuku.rikka.app/) 공식 안내에 따라 앱을 설치하고 서비스를 실행합니다(예: 무선 디버깅 활용).
2. 본 앱에서 Shizuku 권한을 허용합니다. Shizuku가 실행 중이고 권한이 유효하면 자동으로 다시 연결되며, 실패 시 **Shizuku 연결** 버튼으로 재시도할 수 있습니다.
3. **설정 → 기기 제어 → Shizuku와 기기 Shell**에서 연결을 확인한 뒤 필요한 경우에만 AI의 Shell 사용을 허용합니다.

활성화하면 AI가 Shizuku의 일반 Android Shell 권한으로 파일 입출력이나 앱 상태 조회를 수행할 수 있습니다. **Shizuku는 일반 셸 권한이지 루트 권한이 아닙니다.** 루팅된 기기에서 고급 루트 채널을 별도로 켠 경우에도 위험도가 높은 명령은 단계별 승인 절차와 네이티브 경고 화면으로 보호되며, 민감한 파일·명령을 차단하는 전용 보호 설정도 제공됩니다. 명령 내용과 출력은 진단 로그에 남지 않지만, 문자·연락처·비밀번호·토큰 같은 민감한 정보를 AI에게 읽히지 않도록 주의하세요.

- **자동화**: 시스템 접근성 서비스를 켜고 **자동화 → 접근성 및 허용 목록**에서 필요한 앱만 허용한 뒤 저장하는 것이 좋습니다. 잠금 화면과 민감한 화면 제한은 유지됩니다. **실행 제어 및 규칙**에서 보조 화면 동작을 녹화하거나 단계와 OCR 규칙을 편집한 뒤 실행, 일시 중지, 계속 또는 중지할 수 있습니다.
- **오류 격리**: Shizuku가 꺼져 있거나 권한이 없어도 기기 연동 도구만 오류를 반환할 뿐 Ubuntu 런타임과 일반 대화는 정상 동작합니다.
- **Shizuku 업데이트 후 연결 시간 초과**: 이전 서비스가 계속 실행 중이면 Shizuku에서 서비스를 다시 시작하고 연결하세요.

## 대상 앱 가상 화면

**설정 → 자동화 → 대상 앱 보조 화면**에서 앱을 선택하면 별도의 가상 디스플레이에서 해당 앱을 실행하고, 앱 내 미리보기나 드래그 가능한 미니 창으로 확인하고 조작할 수 있습니다(AI 채팅 미니 창과는 별도 기능입니다).

- **사용 조건**: Android 10 이상, Shizuku 권한 부여 및 연결 완료, AI Shell 활성화가 필요합니다. 화면이 잠기거나 꺼지면 읽기와 입력이 자동으로 일시 중지됩니다.
- **지원 기능**: 상태 및 성능 지표 조회, PNG 화면 캡처, 가상 디스플레이 전용 접근성 트리 조회 및 스크린샷 없는 UI 변경 감지, 탭·스와이프·뒤로 가기, 다국어 텍스트 입력(접근성 입력 + 클립보드 대체), 15/30/60 fps 등 프레임 레이트 설정, 세션 종료를 지원합니다. 화면은 동영상 스트리밍이 아닌 프레임 단위 캡처 방식입니다.
- **호환성**은 기기와 OS, 대상 앱에 따라 다릅니다. 도구가 없다면 권한과 플러그인, 런타임 버전을 확인하세요. [대상 앱 보조 화면 안내](docs/design/目标应用副屏.md)를 참조하세요.

## 소스에서 빌드하기

### 사전 준비

- Node.js `^22.19.0` 또는 `>=24.0.0`, [pnpm](https://pnpm.io/) 11
- Android SDK 35, NDK, CMake 3.22.1, JDK 21, Gradle 8.11.1
- Operit2 툴체인에서 제공하는 고정 버전 ARM64 PRoot 러너 및 로더(`libdsh_proot.so`, `libdsh_proot_loader.so`) — 정확한 업스트림 버전과 해시는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 참조
- 오프라인 자체 포함 APK 빌드 시 같은 소스에서 생성한 `runtime-manifest.json` 및 `rootfs.bundle`

### Web 및 Android 빌드

```bash
git submodule update --init --recursive
pnpm install --frozen-lockfile
pnpm run build          # TypeScript 타입 검사 + Vite 프로덕션 빌드
pnpm run android:sync   # 웹 산출물을 Android 프로젝트로 동기화
pnpm run android:open   # Android Studio에서 열기(또는 Gradle로 직접 빌드)
```

다운로드 버전을 로컬에서 빌드하려면 `DSH_RUNTIME_DISTRIBUTION=remote`를 설정하고 `DSH_RUNTIME_MANIFEST_URL`과 `DSH_RUNTIME_MANIFEST_SHA256`을 모두 제공하여 원격 매니페스트를 고정합니다. 기본 오프라인 버전의 이미지 파일은 `android/app/src/main/assets/runtime/`에 준비합니다. CI는 두 APK를 빌드하여 같은 릴리스에 첨부합니다. 전체 빌드 및 서명 안내는 [docs/android.md](docs/android.md)를 참고하세요.

### 검사 및 테스트

```bash
pnpm test          # Vitest 단위 테스트
pnpm --dir scripts/runtime-profile install --frozen-lockfile --ignore-scripts  # 플러그인 테스트 의존성 설치
pnpm run test:scripts
pnpm lint          # ESLint 검사(경고 0개 필수)
```

## 보안 및 개인정보

- **데이터 전송 범위**: 콘솔이 기기 안에서 실행된다고 해서 AI 모델까지 오프라인으로 동작하는 것은 아닙니다. 대화 내용, AI 도구가 읽은 파일, 스크린샷은 설정한 모델 서비스로 전송될 수 있습니다(로컬 가상 화면 미리보기 자체는 이미지를 업로드하지 않습니다). 작업에 필요한 최소한의 권한과 데이터만 허용하세요.
- **로컬 서비스**: Harness는 `127.0.0.1`에서만 수신합니다. 내장 대화 화면의 외부 리소스 접근은 설정을 따릅니다. 기기 협업은 별도 연결을 사용합니다.
- **임시 인증**: HTTP와 WebSocket 인증 정보는 서비스를 시작할 때마다 바뀝니다. 외부 브라우저의 임시 링크는 서비스를 중지하면 만료됩니다. 다른 사람에게 공유하지 마세요.
- **자격 증명 암호화 격리**: API 키는 Android Keystore로 보호되며 실행 시에도 `0600` 권한의 비공개 파일로만 Harness에 전달됩니다.
- **검증 가능한 런타임 공급망**: 매니페스트와 루트 파일 시스템은 스키마 검증과 SHA-256 고정 검증을 거칩니다. HTTPS 다운로드 강제, 사설 IP DNS 차단, 압축 해제 시 경로 탈출 및 장치 노드 방어를 적용하며 오류 시 불완전한 파일을 사용하지 않고 안전하게 중단합니다.
- **개인정보를 보호하는 감사 로그**: 네이티브 감사 로그는 백업에서 제외된 앱 전용 디렉터리에 저장되며 UTC 기준으로 매일 순환해 90일간 보관됩니다. 고정된 이벤트·결과 코드만 기록하며 URL, 명령 본문, 토큰, 터미널 출력은 절대 포함하지 않습니다.
- **계정·광고·추적 없음**: 자체 회원 가입, 광고, 원격 분석(텔레메트리) 수집이 전혀 없습니다.

## 기여하기

<https://github.com/dphmoblie/deepseek-harness-android> 에서 Issue와 Pull Request를 환영합니다.

PR을 올리기 전에 변경 범위를 명확히 유지하고, 새 기능에 대한 테스트를 추가한 뒤 `pnpm lint`와 `pnpm test` 통과 여부를 확인해 주세요. 보안 관련 변경은 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)의 경계(루프백 격리, 해시 검증, 진입점 허용 목록, Shizuku UserService 계약 등)를 반드시 유지해야 합니다.

### 기여자

[![기여자](https://contrib.rocks/image?repo=dphmoblie/deepseek-harness-android)](https://github.com/dphmoblie/deepseek-harness-android/graphs/contributors)

많은 개발자분들의 참여를 기다립니다.

<a id="qq-group"></a><a id="community-qq-group"></a>
### 커뮤니티

- **QQ 그룹: 1108895375** — 질문, 피드백 공유, 새 버전 릴리스 소식을 받아 보실 수 있습니다.
- **Discord 커뮤니티: [DSA & AI Discussion Group](https://discord.gg/4fWdNYntve)** — 중국어/영어 이중 언어 커뮤니티로 설치 및 설정, 플러그인, 모델 API, Shizuku 자동화, 개발 논의를 다룹니다.

## 프로젝트 지표

![GitHub 스타 및 다운로드 누적 추이](docs/images/star-download-history.svg)

노란 선은 GitHub 스타 누적 추이, 파란 선은 전체 릴리스 자산의 누적 다운로드 수(릴리스 날짜 기준 집계)를 나타냅니다. 차트는 `stats-chart` 워크플로가 매일 자동으로 갱신하며, 로컬에서 `pnpm run chart:stats`로 직접 다시 생성할 수도 있습니다.

## 라이선스

이 저장소의 애플리케이션 코드는 [MIT 라이선스](LICENSE)로 배포됩니다.

앱과 런타임은 PRoot(GPL-2.0-or-later), Operit2 런타임 툴체인(AGPL-3.0), Ubuntu 24.04 패키지, Node.js, 그리고 MIT 라이선스의 DeepSeek Harness 런타임 및 프런트엔드 등 서드파티 구성 요소를 각 라이선스에 따라 재배포합니다. 오프라인 버전은 APK에 런타임을 포함하며, 다운로드 버전은 런타임 설치 시 받습니다. 구성 요소 출처, 정확한 업스트림 버전, 해시, 라이선스 전문은 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) 및 APK 내 `assets/legal/` 디렉터리에서 확인할 수 있습니다.

## 관련 문서

- [초기 설정 가이드(3단계로 시작하기)](docs/operations/首次配置.md)
- [대화, 외관, 자동화 및 문제 신고(중국어)](docs/operations/使用指南.md)
- [PC 플러그인 설치와 기기 협업(중국어)](docs/operations/设备协同.md)
- [대상 앱 가상 화면 및 테스트 범위](docs/design/目标应用副屏.md)
- [앱 정보 읽기 및 접근성 자동화](docs/design/应用自动化能力.md)
- [플러그인 설치, 데이터 보존 및 롤백](docs/design/插件管理.md)
- [파일 공유 및 저장소 권한](docs/design/存储权限与导入落点.md)
- [아키텍처 및 보안 경계](docs/ARCHITECTURE.md)
- [모바일 플러그인 호환성 설계](docs/mobile-plugin-compat.md)
- [프로젝트 현황 및 실기기 테스트 기록](docs/项目状态.md)
- [릴리스 체크리스트](docs/RELEASE_CHECKLIST.md)
- [Android 빌드 가이드](docs/android.md)
- [서드파티 라이선스 고지](THIRD_PARTY_NOTICES.md)
