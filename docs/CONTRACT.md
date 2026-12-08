# MSI2Function 接口约定（v0 · 2026-12-03）

前端、Go 外壳、R 入口脚本三方共用这份约定。改动任何一项都要先改这里。
来源：《MSI2Function macOS 版开发指南》第 3.1、6、8 节。

## 1. 步骤与 msidataset 阶段

| stepId | 界面名称（中 / EN） | run_pipeline `to` | 包含的阶段 |
|---|---|---|---|
| s1 | 01 导入数据 / Import data | read_msi_data | read_msi_data |
| s2 | 02 区域标注 / Regions | define_roi | define_roi |
| s3 | 03 区域差异 / Region differences | detect_de_features | detect_de_features |
| s4 | 04 伪 MS2 与谱库匹配 / Pseudo-MS2 & library | match_spectral_library | generate_pseudo_ms2, match_spectral_library |
| s5 | 05 候选代谢物 / Candidates (MFC) | calculate_mfc | calculate_mfc |
| s6 | 06 模块与证据 / Modules & evidence | build_llm_evidence | embed_features, select_k, cluster_features, select_representatives, retrieve_neighbors, build_llm_evidence |

共 12 个阶段。s4–s6 需要已安装的参考资源（工具 id `ref`）。

## 2. 步骤状态

`ready | running | done | insufficient | stale | blocked | failed | stopped | off`

- `insufficient`：退出码 3，显示为“已完成，但没有可继续分析的特征”，灰色，不是红色。
- `stale`：上游参数或数据变了。改 s2 区域或 s4 离子模式时，s1–s6 全部标为 stale（指南 8.3）。
- `blocked`：上游没完成。

## 3. 数据根目录（默认 `~/MSI2Function`，Windows `C:\MSI2Function`）

```
<root>/
  tools/  envs/msidataset/  reference/<ver>/  mamba/
  projects/<projectId>/
    project.json
    data/        # <name>.imzML + <name>.ibd，或 pixels.csv；labels.tsv
    cache/       # run_pipeline 检查点
    runs/<runId>/
      config.json  run.log  outputs/
```

runId 格式：`YYYYMMDD-HHMMSS-<stepId>`。

## 4. project.json

```json
{
  "id": "liver-demo", "name": "Liver demo", "desc": "", "created": "2026-12-03T10:00:00Z",
  "data": {"format": "imzml", "files": ["data/sample.imzML", "data/sample.ibd"], "bytes": 0},
  "labels": {"file": "data/labels.tsv", "regions": [{"name": "periportal", "pixels": 1200}]},
  "params": {
    "s2": {"reference": "periportal", "comparison": "pericentral", "exclude": ["VESSEL"]},
    "s4": {"ionMode": "negative", "workers": 4}
  },
  "steps": {"s1": {"status": "done", "lastRun": "20261203-101500-s1", "exit": 0}},
  "plan": ["s1", "s2", "s3", "s4", "s5", "s6"]
}
```

## 5. config.json（Go 写，run_stage.R 读）

```json
{
  "step": "s3",
  "to": "detect_de_features",
  "cache_dir": "<root>/projects/<id>/cache",
  "pipeline": {
    "input": {"path": "<abs>/sample.imzML", "format": "imzml", "mz": null},
    "labels": "<abs>/labels.tsv",
    "de": {"regions": ["<reference>", "<comparison>"], "exclude": []},
    "ion_mode": "negative",
    "spectral": {"workers": 4},
    "vector_library": "<reference root>/vector_library",
    "evidence": {"hmdb_pathways": "<abs>", "reactome_mapping": "<abs>"},
    "resources": null
  },
  "versions": {"tool": "msidataset 0.2.1.9000", "reference": "2026.12"}
}
```

v0.1 修订（2026-12-03，R 端实测后）：
- `pipeline.input` 原样传给 `read_msi_data()`。CSV 输入必须带 `input.mz`：数值数组或 m/z 列表文件路径，否则 s4 无法运行。
- `de.regions` 固定为 `[参照区, 对比区]`，log2FC = 对比区 / 参照区。
- `de.exclude` 必须始终发送，没有排除区时发 `[]`；省略时包会默认排除 "VESSEL"。
- 谱库匹配、MFC、证据的工作目录默认是 `<cache_dir>/work/…`。这些路径属于缓存键，Go 端不要逐次改动。
- 第 06 步的 k 由 `select_k()` 固定在 2..8，界面不提供 k 范围参数。project.json 里不再有 `params.s6.kMin/kMax`。

## 6. run_stage.R 命令行

```
micromamba run -p <env> Rscript run_stage.R --config <runs/<id>/config.json> --outdir <runs/<id>/outputs>
```

环境变量：`MSIDATASET_REFERENCE_ROOT`、`LANG=en_US.UTF-8`、`LC_ALL=en_US.UTF-8`。

标准输出中的进度行（每个阶段 cached / start / done 各一行）：

```
##PROGRESS <fraction 0-1, 3 位小数> <event: cached|start|done> <stage>
```

退出码：`0` 完成；`3` 完成但不能继续（res$status 非空，如 INSUFFICIENT_FEATURES；或 s3 返回 UNRESOLVED_REGIONS，由 run_stage.R 从 detect_de_features 结果里读出）；其他 = 失败（stderr 末行 `ERROR: <一句话>`）。
s3–s5 差异特征为 0 时退出码仍是 0，manifest 里 `counts.de_features = 0`，界面应据此提示。
`fraction` 是相对本次运行的 `to` 阶段计算的。

## 7. outputs/ 文件（界面只读这些）

每步都写 `outputs/manifest.json`：

```json
{"step": "s3", "status": null, "files": [
  {"name": "de_features.tsv", "kind": "table", "rows": 3391, "title": "Differential features"},
  {"name": "volcano.png", "kind": "plot", "title": "Volcano plot"}
], "to": "detect_de_features", "skipped": [{"name": "...", "reason": "..."}],
 "counts": {"de_features": 10}, "details": {}, "versions": {}}
```

`status` 取值：`null`（正常）、阶段状态字符串（如 `UNRESOLVED_REGIONS`、`INSUFFICIENT_FEATURES`，此时 `details` 里给出原因，如 `missing_regions`）、`"ERROR"`（此时有 `error` 字段）。

| step | 文件 |
|---|---|
| s1 | summary.json（pixels, features, mz_min, mz_max, mz_axis） |
| s2 | regions.tsv（region, pixels, role: reference/comparison/excluded） |
| s3 | de_features.tsv（feature, mz, log2fc, p, fdr, direction, is_de）；volcano.png |
| s4 | pseudo_ms2_pairs.tsv；spectral_hits.tsv |
| s5 | mfc_candidates.tsv（含 kept / excluded 与原因） |
| s6 | k_selection.tsv；modules.tsv（module, feature, stability）；neighbors.tsv；evidence/<module>.json |

## 8. Go ⇄ 前端

绑定方法（立即返回）：`ListProjects, GetProject, CreateProject, RenameProject, DeleteProject, AddData, ImportLabels, SaveParams, RunSteps, StopRun, ListTools, InstallTool, UninstallTool, CancelToolJob, LaunchShiny, StopShiny, ListRuns, GetRunLog, GetResult, GetSettings, SaveSettings, Env`。

事件（Go 推送）：

| 事件 | payload |
|---|---|
| import:progress | {projectId, copied, total} |
| run:progress | {jobId, stepId, fraction, stage, event} |
| run:log | {jobId, line} |
| run:done | {jobId, stepId, status: done/failed/stopped/insufficient, exit} |
| tool:progress | {toolId, phase: download/extract/verify/trial, fraction} |
| tool:done | {toolId, ok, error} |

错误统一为 `{message: "一句人话", detail: "原始错误"}`。

签名补充（v0.1，按前端实现定）：
- `CreateProject(name, desc)`；`CancelToolJob(toolId)`。
- 运行计划用 `SaveParams(projectId, "plan", {plan: [...]})` 保存，不改上游状态。
- `AddData(projectId)` 在复制完成后返回更新后的 project；`ImportLabels(projectId)` 返回更新后的 project。
- `GetResult(runId, name)` 返回 `{kind: "table"|"json"|"image", columns?, rows?, total?, data?, path?}`，表格最多返回前 N 行，同时给出 `total`。
- 步骤附加信息写在 `steps.sN.note`（如 UNRESOLVED_REGIONS、缺失区域名），界面用它显示灰色提示。

工具 id：`msi`（msidataset 分析环境）、`ref`（参考资源）、`sha/shb/shc`（Shiny 应用，待定）。

## 9. 待并入的修订（v0.2 候选，2026-12-03 Go 端提出，尚未在三端统一实现）

1. §4 增加 `steps.sN.error`（失败时 `ERROR:` 行）、`steps.sN.reason`（blocked 原因）、`data.mzFile` / `data.mz`。（Go 端已实现）
2. run:done 增加可选 `error`、`stageStatus`；tool:progress 允许 `fraction = -1`（不确定进度）；tool:done 的 `error` 为 `{message, detail}` JSON 字符串，成功时为 `""`。
3. 新增 `CancelImport(projectId)`；菜单事件 `menu:new-project`、`menu:add-data`、`menu:preferences`、`menu:help`（前端尚未监听）。
4. `ListRuns` 返回 RunRecord 数组；`GetRunLog` 返回 `string[]`。
5. 目录补充：`runs/<id>/run.json`、工具与参考资源各自的 `installed.json`、参考资源根 `reference/<ver>/msidataset-reference-<ver>/`，通路文件位于 `pathways/hmdb_pathways.tsv`、`pathways/hmdb_reactome.tsv`。
6. **已定（2026-12-03，用户）**：参考资源必须先装好才能运行任何步骤（含 s1）。界面在未安装时禁止运行并给出安装按钮；Go 端 `RunSteps` 同样拒绝。这样 pipeline 配置从第一次运行起就包含 `vector_library` 和 `evidence`，不会因后装参考资源让 s1–s3 检查点失效。
7. Settings 增加 `referenceSource`（下载地址确定前使用）。
8. `RunSteps` 会自动把上游未完成的步骤排进队列。
9. `ListRuns("")` 表示全部项目的运行记录（新到旧）。（2026-12-03 已实现）
10. 运行一个"等待中"的步骤时，前端和 Go 都会先把上游未完成（非 done / insufficient）的步骤排进队列。（2026-12-03 已实现）
11. Settings 增加 `theme`："system"（默认）| "light" | "dark"。前端在 `<html>` 上设 `data-theme`，颜色全部走 `index.css` 里的 `--color-*` 变量。这一条推翻了指南 §11.1 的"只做浅色"，macOS 窗口不再固定 Aqua 外观。（2026-12-04，用户要求，已实现）
12. 各步新增输出 `viz.json`（manifest 里 kind 为 `"viz"`），供「图表」标签画空间图。图像为按像素网格行优先排列的 uint8，base64 编码；0 表示没有像素，1–255 为按该图 99 分位数缩放的强度。各步内容：s1 为 `tic`、`spectrum`（前 3000 个特征的平均强度）和 `images`（平均强度前 30）；s2 为 `regions`（区域编码加图例）；s3 为 `images`（每个方向显著性前 8）；s6 为 `modules`（每个模块的平均空间图）。离子强度先按 TIC 归一化。旧的运行没有这个文件，界面会提示重新运行。（2026-12-08 已实现）
13. 新增 Go 绑定 `CreateDemoProject()`：用 App 内置的负离子示例数据建一个参数已填好的项目，数据来自 `tools/msidataset/demo_negative/`。（2026-12-08 已实现）
14. 结果表只有表头时，Go 也发送 `rows: []`；前端加了错误边界，单个视图出错不再白屏。（2026-12-08 已实现）
