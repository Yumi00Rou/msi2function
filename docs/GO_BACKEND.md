# Go 后端说明（2026-12-03）

Go + Wails v2.17.1（要求 Go ≥ 1.26）。约定以 `docs/CONTRACT.md` v0.1 为准，本文只写实现情况。

## 包结构

| 位置 | 作用 |
|---|---|
| `main.go` | 窗口（TitleBarHiddenInset、Aqua、最小 1200×760）、菜单（App / 文件 / 编辑 / 窗口 / 帮助）、嵌入 `frontend/dist` |
| `app.go` | `App` 绑定对象：CONTRACT §8 的 22 个方法 + `CancelImport`；OnBeforeClose 确认、OnShutdown 杀掉全部子进程 |
| `internal/apperr` | 错误 `{message, detail}`；`Error()` 返回这段 JSON，前端 `toApiError` 直接解析 |
| `internal/events` | 事件名与 payload；`Emitter` 接口（测试用 `Recorder`） |
| `internal/paths` | 数据根目录（默认 `~/MSI2Function` / `C:\MSI2Function`，拒绝空格）、micromamba、settings.json、锁定文件名 |
| `internal/settings` | 首选项读写（字段与前端 `Settings` 一致，另有 `referenceSource`） |
| `internal/sysinfo` | 内存大小、磁盘剩余空间（darwin / linux / windows） |
| `internal/proc` | 子进程树管理：unix 用进程组（SIGTERM，5 秒后 SIGKILL）；Windows 用 Job Object；darwin 上 `caffeinate -i -w`、`xattr -dr com.apple.quarantine` |
| `internal/project` | project.json 读写、步骤定义、过期传播、ready/blocked/off 推导、`plan` 保存 |
| `internal/importer` | imzML + ibd 配对（接受 .IBD，复制后统一为 .ibd）、带进度/取消/大小核对的复制、磁盘空间检查、标注 TSV 校验 |
| `internal/runner` | config.json 生成、`##PROGRESS` 解析与 100 ms 节流、退出码映射、`ERROR:` 行、manifest 读取、单任务队列、ListRuns/GetRunLog/GetResult |
| `internal/tools` | `msi`（锁定文件建环境 + R CMD INSTALL vendor 包 + 试跑）、`ref`（下载/解压/MANIFEST.tsv 逐个 SHA-256/试跑）、卸载、取消 |
| `internal/shiny` | 127.0.0.1 空闲端口启动 `shiny::runApp`，每 300 ms 探测、30 秒超时，按进程组停止 |

## 已实现的规则

- **过期**：改 s2 区域或 s4 离子模式、重新导入数据或标注 → s1–s6 中已有结果（done/insufficient）的全部标 stale；改 s4 workers → s4 及下游；`SaveParams(id, "plan", {plan})` 只存计划。
- **运行**：`RunSteps` 自动把上游未 done 的步骤排进队列（run_pipeline 本来就从头跑）；同一时间只有一个任务；某步不是 done 就停止后续步骤。pipeline 块对每一步都相同（只有 step/to 不同），保证检查点哈希不变。
- **config.json**：`input{path,format,mz}`，CSV 必须有 mz（`data.mzFile` 或 `data.mz`）；`de.exclude` 始终发送（空时 `[]`）；不写 work 目录；Windows 上 workers 强制为 1；正离子时 `resources` 指向 `positive/resources.yaml`。
- **收尾**：0 → done，3 → insufficient，其他 → failed，用户停止 → stopped。failed 时取 stderr 最后一条 `ERROR: …` 写进 `steps.sN.error`；manifest 的 status/details 写进 `steps.sN.note`（如 `UNRESOLVED_REGIONS: missing_regions=a, b`；差异特征为 0 时 `de_features: 0`）。另写 `runs/<id>/run.json`（ListRuns 用）。
- **GetResult(runId, name)**：table 返回前 500 行 + `total`；json 返回解析后的 `data`；image 返回 `data`（data URL）和 `path`。

## TODO

1. 参考资源下载地址未定：`settings.DefaultReferenceSource` 为空，现在只能在首选项 `referenceSource` 填 URL 或本地 .tar.gz 路径（开发时也可用环境变量 `MSI2FUNCTION_REFERENCE_SOURCE`）。
2. `msi` 安装的试跑只做 `library(msidataset)`；指南 M2 要求用 example/ 跑到 generate_pseudo_ms2，等 R 端 example 定下来再补。micromamba 输出没有可解析的进度，安装阶段的 fraction 发 `-1`（不确定）。
3. 标注“坐标顺序与数据一致”只能核对行数（读 s1 的 summary.json）；需要 s1 输出像素坐标后再逐行比对。
4. Shiny 应用（sha/shb/shc）放哪、用哪个环境未定：暂定 `<root>/tools/shiny/<id>/`，环境优先 `envs/<id>`，否则用 msidataset 环境。
5. Windows：Job Object 在子进程启动后才加入（极短的逃逸窗口）；防睡眠（SetThreadExecutionState）未做；`conda-win-64.lock` 不存在时工具页显示“暂不支持”。
6. 清理缓存 / 清理 mamba/pkgs、导出证据、内存估算提示尚未做绑定方法。
7. release.yml：micromamba 版本和 SHA-256 待定；环境预打包和 R 包构建的 job 未写；Wails 需要 `build/appicon.png`（现在只有 `build/darwin/appicon.svg`），打包前要导出 1024×1024 PNG。
8. 完整 Wails 构建只在 Windows 上 `go build .` 编译通过过；macOS 版需要在 Mac 上 `wails build` 验证（cgo + WebKit）。

## 怎么测试

```sh
# 不需要前端构建
go vet ./internal/...
GOOS=darwin go vet ./internal/...
go test ./internal/...
# 整个 app（需要 frontend/dist）：
npm --prefix frontend run build && go vet . && wails dev
```

runner 的测试用测试二进制自身充当 `run_stage.R`（`TestHelperProcess`）：打印 `##PROGRESS`、写 manifest、按模式退出 3 / 退出 1 带 `ERROR:` 行 / 长时间睡眠后被停止。proc 测试检查停止后孙进程不残留；tools 测试用临时生成的参考资源包验证安装、篡改一个字节时校验失败、`../` 路径被拒绝；shiny 测试用一个本地 HTTP 子进程代替 Shiny。

开发用环境变量：`MSI2FUNCTION_DATA_ROOT`、`MSI2FUNCTION_SETTINGS`、`MSI2FUNCTION_MICROMAMBA`、`MSI2FUNCTION_TOOLS_SRC`、`MSI2FUNCTION_REFERENCE_SOURCE`。

## 建议修改 CONTRACT.md

1. **§4 project.json**：删去示例里的 `params.s6`（§5 v0.1 已说明不再有）；`steps.sN` 增加 `error`（失败原因）、`note`；`data` 增加 `mzFile` / `mz`（CSV 的 m/z 列表）；GetProject 返回的 `steps.sN` 还带 `reason`（blocked 的原因代码：`tool:msi`、`tool:ref`、`data`、`labels`、`params:s2`、`upstream`）。
2. **§8 run:done** 增加可选字段 `error`（failed 时的 `ERROR:` 句子）和 `stageStatus`（insufficient 时的 manifest status）。
3. **§8 tool:progress** 允许 `fraction = -1` 表示不确定进度（micromamba 建环境、R CMD INSTALL）；tool:done 的 `error` 是 `{message, detail}` 的 JSON 字符串，成功时为空串。
4. **§8 新增**：`CancelImport(projectId)`（大文件复制要能取消）；菜单事件 `menu:new-project`、`menu:add-data`、`menu:preferences`、`menu:help`（payload 为空），前端监听后执行对应操作。
5. **§8 ListRuns** 的返回结构写进约定（现按前端 `RunRecord`：`id, projectId, stepId, status, started, durationSec, exit, params, versions`，另有 `jobId, finished, error, note`）；`GetRunLog(runId)` 返回 `string[]`（最后 2 MB）。
6. **§3** 写明 `runs/<runId>/run.json`、`<root>/tools/msidataset/installed.json`、`<root>/reference/installed.json`，以及参考资源实际路径 `reference/<ver>/msidataset-reference-<ver>/`（即 `MSIDATASET_REFERENCE_ROOT`）。
7. **§5** 写明通路文件在参考资源包内的相对路径（Go 现在用 `pathways/hmdb_pathways.tsv`、`pathways/hmdb_reactome.tsv`，来自指南 §7.5 的打包命令），以及：参考资源未安装时 `vector_library`、`evidence` 为 null——安装参考资源后 pipeline 块会变化，s1–s3 的检查点会失效一次，建议 R 端把这两个键排除在 s1–s3 的缓存键之外，或界面提示先装参考资源。
8. **§8 Settings** 增加 `referenceSource`（参考资源下载地址或本地路径），直到有固定下载地址。
