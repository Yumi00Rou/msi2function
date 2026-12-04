# Windows 开发版（2026-12-03）

用 Windows 开发和演示，同一套代码以后在 Mac 上 `wails build -platform darwin/universal`。这一版的后端不是 micromamba，而是本机 R。

## 怎么用

| 操作 | 命令 |
|---|---|
| 双击启动 | `scripts\MSI2Function_dev.bat` |
| 构建 exe | `.\scripts\dev_windows.ps1 -Mode build` → `build\bin\MSI2Function.exe` |
| 开发模式（改代码自动重载；浏览器打开 http://localhost:34115 也能调 Go） | `.\scripts\dev_windows.ps1 -Mode dev` |
| 重建示例项目 | `.\scripts\dev_windows.ps1 -Mode seed` |

exe 必须带脚本里的环境变量才会进入"本机 R"模式，所以请用 `.bat` 或 `-Mode run` 启动，不要直接双击 exe。

## 目录（都在 `D:\MSI2Function_dev\`，不在仓库里）

| 目录 | 内容 |
|---|---|
| `toolchain\` | Go 1.26.11 + wails v2.17.1（Wails 2.17 要求 Go ≥ 1.26） |
| `Rlib\` | 打过补丁的 msidataset 0.2.1.9000 + massdataset 0.99.3；其余依赖用本机 R 4.5.2 默认库。默认库里的 msidataset 0.2.0 没有动 |
| `root\` | 数据根目录（项目、运行记录、缓存）；`projects\example` 是合成示例 |
| `reference_stub\` | 空的参考资源占位，只够跑第 01–03 步 |

## 本机 R 模式（`internal/devmode`）

由环境变量开启：`MSI2FUNCTION_RSCRIPT`（必需）、`MSI2FUNCTION_R_LIBS`、`MSI2FUNCTION_RUN_STAGE`、`MSI2FUNCTION_REF_ROOT`。开启后工具页把"分析环境"显示为已安装（版本 `… (local R)`），设置了 REF_ROOT 时"参考资源"也显示为已安装；运行命令变成 `Rscript run_stage.R --config … --outdir …`，并加上 `R_LIBS`。发布版不设这些变量，行为不变。

## 已验证

- `wails build` 出 exe（约 12 MB），启动后窗口标题 MSI2Function。
- 通过 `wails dev` + 无头 Chrome 驱动真实后端：示例项目点第 03 步"运行此步"，自动先跑 01、02，真实 R 24 秒跑完 s1–s3；结果表、火山图来自真实的 `de_features.tsv`。截图：`docs/screenshots/e2e/`。
- `go vet`、`go test ./internal/...` 全部通过。

## 今天顺带修的问题

- Go `ListRuns("")` 原来拒绝空项目编号；现在空编号表示全部项目（前端启动时就这样调）。
- 前端原来不让直接运行"等待中"的步骤；现在和 Go 一致：自动把上游未完成的步骤排在前面。

## 限制

- 第 04 步谱库匹配到第 06 步要真的参考资源包；占位目录下会在谱库匹配时报"缺少资源"。
- Windows 上谱库匹配并行数固定为 1（mclapply 不能分叉）。
- "添加数据""导入标注"会弹系统文件对话框；CSV 还需要 m/z 列表文件（示例项目已预先配好）。
- 正式 Windows 版的环境（bioconda 不支持 Windows）仍是未解决的风险，见开发指南第 13 节。
