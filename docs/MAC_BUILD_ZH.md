# macOS 安装包（2026-12-08）

Mac 版只能在 macOS 上编译：Wails 需要 Xcode 的 Cocoa 和 WebKit。Windows 上做不出来，所以用 GitHub Actions 的 macOS 机器来构建。

## 1. 流程

工作流文件是 `.github/workflows/macos-build.yml`。每次推送到 main/master 会自动运行，也可以在 Actions 页面手动点 "Run workflow"。

| 任务 | 机器 | 做什么 |
|---|---|---|
| env-lock | macos-15（Apple 芯片） | 按 `tools/msidataset/environment.yml` 为 osx-arm64 求解并建环境，也就是 M0 的 dry-run；导出锁文件 `conda-osx-arm64.lock`；装入补丁版 massdataset / msidataset；用示例数据跑第 01–03 步做冒烟测试 |
| app | macos-15 | Go 测试；编译通用版 .app（Apple 芯片和 Intel 都能启动）；把 micromamba、`tools/msidataset` 和锁文件放进 `Contents/Resources`；签名；生成 DMG；上传为构建产物 |

DMG 在该次运行页面底部的 Artifacts 里下载（`MSI2Function-macos-dmg`），保留 30 天。

## 2. 签名

工作流会自动判断仓库里有没有签名密钥：

- **有 Developer ID 密钥**：用实验室证书签名，DMG 经过公证并装订（staple），用户双击即可打开。
- **没有**：做临时（ad hoc）签名。用户第一次打开时要右键点 App →「打开」→ 再点「打开」；或者在终端执行一次 `xattr -dr com.apple.quarantine /Applications/MSI2Function.app`。

要启用正式签名，由证书管理人在 GitHub 仓库的 Settings → Secrets and variables → Actions 里添加以下 6 项。证书和密钥不要发给任何人，也不要放进代码仓库。

| Secret | 内容 |
|---|---|
| `MACOS_CERT_P12_BASE64` | Developer ID Application 证书导出的 .p12，再做 base64 |
| `MACOS_CERT_PASSWORD` | .p12 的密码 |
| `MACOS_SIGN_IDENTITY` | 例如 `Developer ID Application: Shen Lab (TEAMID)` |
| `ASC_API_KEY_P8_BASE64` | App Store Connect API 密钥（.p8），base64 |
| `ASC_API_KEY_ID` | 该密钥的 Key ID |
| `ASC_API_ISSUER` | Issuer ID |

## 3. 第一次在 Mac 上使用

1. 打开 DMG，把 MSI2Function 拖进「应用程序」。
2. 在「工具」页安装 **msidataset 分析环境**。安装要联网下载 R 和相关包（约 1–2 GB，几分钟到十几分钟），用的是打包进 App 的锁文件。
3. 在「首选项 → 数据与存储」填写 Hugging Face token，再到「工具」页安装 **参考资源包**（从 Hugging Face 下载 1.63 GB）；也可以选择本地的 `msidataset-reference-2026.12.1.tar.gz`。
4. 主页点「载入示例数据」，再点「全部运行」。

## 4. 目前的限制

- 锁文件只有 Apple 芯片（osx-arm64）版本。Intel Mac 能打开 App，但装分析环境会失败。要支持 Intel，需在工作流里加一个 `macos-13` 任务生成 `conda-osx-64.lock`。
- 参考资源包放在私有 Hugging Face 数据集 `NanyangTechnologicalUniversity/msi2function`（2026-12-08 上传）。App 默认从那里下载，需要用户在首选项里填写有读权限的 token；也可以选择本地文件。
- 锁文件现在每次构建都重新求解。等第一次构建成功、版本确认无误后，应把锁文件提交进仓库，并把版本号写回 `environment.yml`，之后改成只用提交的锁文件（指南 §7.2）。
- **Cardinal（M0 结论，2026-12-08）**：bioconda 没有 osx-arm64 版的 CardinalIO，所以 Cardinal 改为在环境建好后从 Bioconductor 源码编译（`tools/msidataset/install_cardinal.R`，CI 和 App 的安装步骤都用它）。conda 的 R 缺少 CC17 设置，脚本会临时补上；locfit 直接从 conda-forge 装。CI 已验证：环境求解、Cardinal 编译、补丁版 msidataset 安装、示例数据第 01–03 步都在 Apple 芯片上通过。代价是用户第一次安装分析环境会多花几分钟编译。
- 第一个成功的 DMG：构建 47992863896（2026-12-08），约 28 MB，未正式签名。
