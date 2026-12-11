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
    data/        # <name>.imzML + <name>.ibd，或 pixels.csv（旧项目还有 labels.tsv）
    regions/     # 第 02 步（2026-12-11）：coords.json（数据像素坐标缓存）
                 # labels_raw.tsv（x, y, region：导入或分割得到，每个数据像素一行，数据顺序，无标签 = unassigned）
                 # labels.tsv（labels_raw.tsv 再套用区域编辑；流程读取它）
                 # regions.tsv（label_id, name, color, pixel_count）；segmentation.json（分割参数与结果）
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
  "labels": {"file": "regions/labels.tsv", "regions": [{"name": "periportal", "pixels": 1200, "labelId": 1, "color": "#0072B2"}],
             "method": "import", "source": "labels.csv", "raw": "regions/labels_raw.tsv", "rawRegions": [...],
             "edits": [{"op": "rename", "from": ["label_1"], "to": "periportal"}, {"op": "merge", "from": ["a", "b"], "to": "ab"}],
             "unassigned": 57, "total": 1775, "unassignedFraction": 0.032, "segParams": {"method": "kmeans", "k": 4, "seed": 1, "r": 1, "s": 3}},
  "params": {
    "s2": {"reference": "periportal", "comparison": "pericentral", "exclude": ["VESSEL"], "method": "import"},
    "s3": {"log2fc": 0.25, "fdr": 0.05, "pAdjust": "BH", "tilePixels": 20, "regionMinPixels": 30},
    "s4": {"ionMode": "negative", "workers": 4, "minRho": 0.8, "minMzGap": 10, "precursorPpm": 10, "fragmentPpm": 15, "minMatchedPeaks": 2},
    "s5": {"ms1Ppm": 10, "minPriorityScore": 0, "weights": {"pseudo": 0.7, "ms1": 0.1, "spatial": 0.2, "cluster": 0.1}},
    "s6": {"kMode": "auto", "kMin": 2, "kMax": 8, "k": 5, "minModuleSize": 5}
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
- ~~第 06 步的 k 由 `select_k()` 固定在 2..8~~（2026-12-11 起 k 范围与固定 k 可调，见 §8「第 03–06 步参数」）。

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

绑定方法（立即返回）：`ListProjects, GetProject, CreateProject, RenameProject, DeleteProject, OpenProjectFolder（在资源管理器 / 访达中打开项目文件夹）, ChooseFolder, StorageInfo（侧边栏存储块与各项目大小）, StepScript / PipelineScript（流程页 R 代码，与 run_stage.R 生成的 pipeline 列表逐项一致）, SaveTextFile, SaveBinaryFile, ToolsChooseData / ToolsLoad / ToolsCurrent / ToolsRun / ToolsCancel / ToolsLog / ToolsCode / ToolsLoadROIs / ToolsSaveROIs（工具页：常驻 R 进程 tools/msidataset/tools_worker.R + msi_tools.R，事件 tools:progress）, AddData, ImportLabels, RegionsInfo, SegmentProject, SetRegionEdits, ToolsMatchingProjects, ToolsSendSegmentation, HELoad, HEChooseImage, HESave, HEMsiImage, HEAutoStatus, HEAuto, HECancelAuto, HEImportGeoJSON, HEApply（第 02 步区域，见下）, SaveParams, RunSteps, StopRun, StepHistory, RestoreRun（运行历史，见下）, ListTools, InstallTool, UninstallTool, CancelToolJob, LaunchShiny, StopShiny, ListRuns, GetRunLog, GetResult, GetSettings, SaveSettings, Env`。

事件（Go 推送）：

| 事件 | payload |
|---|---|
| import:progress | {projectId, copied, total} |
| run:progress | {jobId, stepId, fraction, stage, event} |
| run:log | {jobId, line} |
| run:done | {jobId, stepId, status: done/failed/stopped/insufficient, exit} |
| tool:progress | {toolId, phase: download/extract/verify/trial, fraction} |
| tool:done | {toolId, ok, error} |
| export:progress | {id, fraction, stage}（见 8.1） |

错误统一为 `{message: "一句人话", detail: "原始错误"}`。

签名补充（v0.1，按前端实现定）：
- `CreateProject(name, desc)`；`CancelToolJob(toolId)`。
- 运行计划用 `SaveParams(projectId, "plan", {plan: [...]})` 保存，不改上游状态。
- `AddData(projectId)` 在复制完成后返回更新后的 project；`ImportLabels(projectId)` 返回更新后的 project。

第 02 步区域（2026-12-11，app_regions.go，internal/regions）：
- 三种方式（`params.s2.method`：`segmentation` | `import` | `he`；只是界面设置，不使步骤过期；旧项目有标签时默认 `import`，否则 `segmentation`），输出相同：`regions/labels.tsv` + `regions/regions.tsv`，`labels.file` 指向前者（旧项目的 `data/labels.tsv` 照常读取）。`labels.regions` 不含 unassigned；`labels.unassigned` / `total` / `unassignedFraction` 给出未分配像素。有未分配像素时 config 的 `de.exclude` 自动加上 `"unassigned"`。
- 数据像素坐标：Go 直接流式读取 imzML（每个 `<spectrum>` 的 IMS:1000050 / IMS:1000051，也查 referenceableParamGroup），像素表 CSV 取前两列；按数据文件路径、大小、修改时间缓存在 `regions/coords.json`。网格 = 坐标外接矩形，cell = (y − ymin) × width + (x − xmin)，与 msi_tools.R 相同。
- `ImportLabels(projectId)`：表格（CSV / TSV / 分号，列 x、y、label 或 region）或标签图（PNG / TIFF；灰度、调色板或 16 位，像素值即标签，0 = 未分配，名为 `label_<值>`；彩色图每种颜色一个标签，黑色 / 透明 = 未分配）。标签图必须与数据网格同样大小；坐标不在数据里会报数量与示例。
- `RegionsInfo(projectId)` → `{grid: {width, height, xmin, ymin, pixels} | null, gridError?, segmentation: {params, result} | null}`。
- `SegmentProject(projectId, params)`：`params` 同工具页分割 `{method, k, seed, r, s}`；在工具进程（tools_worker.R + msi_tools.R `mt_segment`）中载入项目自己的数据（像素表 CSV 连同 m/z 列表），类别 → `cluster_1…cluster_k`，返回 project。之后工具进程保留该数据，工具页（前端 `syncToolsDataset`）显示它，其旧结果清空。
- `SetRegionEdits(projectId, edits)`：整体替换编辑列表（`rename` / `merge`，按顺序套用在 labels_raw.tsv 上），参照区 / 对比区 / 排除区随改名合并而改名；撤销 = 去掉最后一项再调用。
- `ToolsMatchingProjects()` → `[{id, name}]`：数据与工具页数据集是同一文件（同路径，或大小相同且同名或内容相同）的项目。`ToolsSendSegmentation(projectId, params, result)`：把工具页的分割结果设为该项目的区域。
- 区域变化（导入、分割、编辑、s2 参数）从第 02 步起标为过期（`MarkStale(p, "s2", false)`）：即将发布的 msidataset 按阶段计算哈希，第 01 步不再受影响。
- 第 02 步 R 代码（`StepScript(id, "s2")`）在 pipeline 前加上区域部分：分割时为 msi_tools.R 的函数与 `mt_segment` 调用及类别 → 标签；导入时为读取标签文件；再加上区域编辑与写出 labels.tsv。
- H&E 配准（2026-12-11，app_he.go，internal/he，tools/he/he_register.py）。文件在 `regions/registration/`：原图（保留原名）、`he_thumb.jpg`（显示用，最长边 2000）、`he_registration.png`（自动配准用，最长边 = max(512, 4 × MSI 网格最长边)，不放大）、`registration.json`；自动配准另写 `msi_image.png`、`auto_request.json`、`auto_result.json`；导入的 GeoJSON 也复制到这里。只支持 JPG / PNG / TIFF，最大 30000 × 30000；SVS、NDPI 等全切片格式报错。
  - 坐标：MSI 网格 (x, y) = (x − xmin, y − ymin)，像素中心为整数；H&E (u, v) 为原图连续坐标，像素 (列 j, 行 i) 覆盖 [j, j+1) × [i, i+1)（与 QuPath 相同）。仿射 `[[a,b,c],[d,e,f]]`：u = a·x + b·y + c，v = d·x + e·y + f。
  - `registration.json`：`{version, image: {original, name, width, height, thumb, thumbWidth, thumbHeight, thumbScale, reg, regWidth, regHeight, regScale}, grid: {width, height, xmin, ymin}, msiImage: {mz|null, tol}, landmarks: [{id, msi: [x,y]|null, he: [u,v]|null}], mode: "landmarks"|"auto", affine, rms, auto: {affine, metric, iterations, stop, tool, version, python, init, msiImage}|null, regions: [{id, name, color}], shapes: [{id, region, kind: "polygon"|"brush", rings?, points?, radius?}], geojson, tool, toolVersion}`。`affine` / `rms` / `tool` 由 Go 重算：landmarks = 完整点对的最小二乘（3 对精确，tool "least squares affine (SpatialMetabo)"，版本 = 应用版本）；auto = `auto.affine`（tool SimpleITK 与其版本）。
  - `HELoad(id)` → `{registration|null, thumb: dataURL}`；`HEChooseImage(id)`（对话框；新图 = 新配准）；`HESave(id, {landmarks, mode, regions, shapes, geojson, msiImage})` → registration；`HEMsiImage(id, mz|null, tol)` → `{width, height, values (0–1，-1 = 无像素), label}`（工具进程 `tic_image` / `ion_image`）；`HEAutoStatus()` → `{available, python, simpleitk, message, detail}`；`HEAuto(id)`（Python 子进程运行 he_register.py，≥ 3 对标志点时以其仿射为 init；成功后 mode = auto）；`HECancelAuto()`；`HEImportGeoJSON(id)` → `{file, regions, shapes}`（QuPath FeatureCollection / Feature 数组，Polygon（含洞）/ MultiPolygon，名称 classification.name → properties.name → "annotation"）；`HEApply(id)` → project（每个数据像素中心经仿射映射到 H&E，属于最后画的包含它的图形的区域，否则 unassigned；method `he`）。
  - Python：开发时 `MSI2FUNCTION_PYTHON`；发布版 `micromamba run -p <env> python`（environment.yml 加 python、simpleitk、numpy）。不可用时自动配准给出提示，标志点照常。
  - R 代码（method `he`）：jsonlite 读 registration.json，仿射（标志点时用 qr.solve 重算），像素中心映射，base R 射线法点在多边形内 / 画笔距离，写 labels.tsv；自动配准时注释写出 he_register.py 命令与 Python / SimpleITK 版本。
- `GetResult(runId, name)` 返回 `{kind: "table"|"json"|"image", columns?, rows?, total?, data?, path?}`，表格最多返回前 N 行，同时给出 `total`。
- 步骤附加信息写在 `steps.sN.note`（如 UNRESOLVED_REGIONS、缺失区域名），界面用它显示灰色提示。

第 03–06 步参数、撤销、运行历史（2026-12-11，spec v4 §3.2–3.6、§4；Go：internal/project/params36.go、internal/runner/history.go）：
- project 视图总是带完整的 `params.s3` / `s4` / `s5` / `s6`（0 = 默认值，Go 归一化后保存；前端 `api.ts` 也补齐）：
  `s3 {log2fc 0.25, fdr 0.05, pAdjust "BH"|"bonferroni"|"holm", tilePixels 20, regionMinPixels 30}`；
  `s4 {ionMode, workers, adducts[]（AdductsFor(ionMode) 的子集，空 = 全部）, minRho 0.8, minMzGap 10, precursorPpm 10, fragmentPpm 15, minMatchedPeaks 2}`；
  `s5 {ms1Ppm 10, minPriorityScore 0, weights {pseudo 0.7, ms1 0.1, spatial 0.2, cluster 0.1}}`（相对权重，会归一化）；
  `s6 {kMode "auto"|"fixed", kMin 2, kMax 8（≤ 15）, k 5, minModuleSize 5}`。
  `SaveParams(projectId, "s3"|"s5"|"s6", v)` 校验范围（错误信息即界面提示），从该步起标为过期；s4 只改 workers 时不过期。范围与前端 `pages/workflow/paramDefs.ts` 相同。
- config.json `pipeline.params`（msidataset ≥ 0.2.1.9002 config$params）由 `runner.pipelineParams` 生成：`de, pseudo_ms2, spectral, adducts?, mfc?（与默认不同才发）, modules（kMode = fixed 时带 k）`。R 代码页（StepScript / PipelineScript）在 pipeline 列表中写出同样的 `params = list(...)`（整数写成 `5L`，与 jsonlite 读 config.json 一致）。
- `StepHistory(projectId, stepId)` → `[{runId, started, status, durationSec, current, changed: [{key: "s3.log2fc", then, now}]}]`，新的在前；`changed` 是这次运行的参数与当前参数的差异（s4 不含 workers）。`RestoreRun(projectId, runId)` → project：该步参数回到那次运行的值、显示那次结果，之后的步骤变为过期；只能恢复 done / insufficient 的运行。
- 每步保留的运行数 = settings.json `historyKeep`（1–20，0 / 缺省 = 3），每次运行后删除更早的（当前显示的运行不删）。运行目录在项目文件夹内，侧边栏 StorageInfo 与首选项 DiskUsage 都计入（DiskUsage 也计入放在数据根目录外的项目）。
- 撤销 / 重做只在前端：每个项目每一步一组栈（store `undo["<projectId>:<stepId>"]`，切换项目或关闭项目时清空），快照为该步面板编辑的参数（s2：参照 / 对比区与区域编辑列表；s3：对比区与 s3）；撤销 = 用快照再调用 SaveParams / SetRegionEdits。工具页 ROI 绘制的撤销栈在组件内。
- 「全部运行」从第一个未完成（通常是第一个过期）的步骤开始，之前完成且有效的步骤不再运行。

工具 id：`msi`（msidataset 分析环境）、`ref`（参考资源）、`sha/shb/shc`（Shiny 应用，待定）。

### 8.1 结果导出（2026-12-11，spec §5；Go `app_export.go` + `internal/exporter`，前端 `src/export/`）

三个入口：结果卡片右上角导出图标（单个图 / 表）；步骤详情标题右侧导出图标（此步 zip）；顶栏 `导出` 按钮（项目导出卡片）。顶栏原 `pipeline.R` 图标已去掉，pipeline.R 放进可重复性包。

绑定方法：

| 方法 | 说明 |
|---|---|
| `ExportBegin(projectId, opts) → {id, path}` | 打开导出会话。`opts = {steps: {sN: {figures, tables, code, params, logs}}, png: 0/300/600, svg, pdf, table: "csv"/"xlsx", repro, report, dest, zip, flat?}`。`dest` 为空 = `<项目>/exports/<YYYYMMDD_HHMM>/`（重名加 `_2`）；为文件夹 = 在其中新建 `<项目名>_<YYYYMMDD_HHMM>`；以 `.zip` 结尾 = 直接写这个 zip。`zip` 为真时输出 `<dest>.zip`。`flat` = 不分步骤子文件夹（单步导出）。 |
| `ExportFigure(id, {step, name, title, svg, png})` | 前端画的图：SVG 必有；PNG（base64，按 opts.png 的 dpi 栅格化）仅在选了 PNG 时给。Go 写 PNG（补 pHYs dpi）、SVG、PDF（SVG 转矢量 PDF）。 |
| `ExportFinish(id) → {path, files}` | 写其余内容并关闭文件夹 / zip；期间发 `export:progress {id, fraction, stage}`（stage：`step:sN`、`repro`、`report`、`close`、`done`）。 |
| `ExportCancel(id)` | 取消并删除已写内容（Finish 进行中也可）。 |
| `ExportChooseZip(name) → path` | 另存为 .zip 对话框（"" = 取消）。 |
| `ShowPath(path)` | 在资源管理器 / 访达中打开文件夹（文件则打开其所在文件夹）。 |
| `SaveFigurePDF(name, svg) → path` | 单个图导出 PDF。 |
| `SaveTable(runId, name, "csv"/"xlsx", fileName) → path` | 单个表导出（整张表，不受界面 500 行限制）。 |

命名：`<项目名>_step<NN>_<内容>.<扩展名>`（项目名中非字母数字的字符替换为 `_`），如 `kidney_neg_step03_volcano.pdf`；R 画的 PNG（manifest `kind: plot`）加 `_r`（`…_step03_volcano_r.png`）。子文件夹：`01_import/ 02_regions/ 03_differences/ 04_pseudo_ms2/ 05_candidates/ 06_modules/`。每步内容：图（前端卡片 + R 图）、表（TSV → CSV，或整个导出一个 XLSX：`<项目名>_tables.xlsx`，每表一个工作表 `NN_<表名>`；非表格 JSON 如 summary.json、evidence/<k>.json 原样复制）、`_code.R`（与 StepScript 相同）、`_params.yaml`（当前参数 + 该次运行 config.json 的 pipeline 列表）、`_run.log`。可重复性包 `reproducibility/`：`<项目名>_pipeline.R`、`<项目名>_params.yaml`、`sessionInfo.txt`（用分析环境的 R 跑 `sessionInfo()`；开发版用 MSI2FUNCTION_RSCRIPT）、`checksums.sha256`（data/ 中输入文件）、`tools.yaml`（SpatialMetabo、msidataset、R、参考资源版本及各步 run id；以后 H&E 配准等工具用 `exporter.RegisterTools` 加入）。汇总报告：`<项目名>_report.html`（单文件，图以 data URI 内嵌）。

## 9. 待并入的修订（v0.2 候选，2026-12-03 Go 端提出，尚未在三端统一实现）

1. §4 增加 `steps.sN.error`（失败时 `ERROR:` 行）、`steps.sN.reason`（blocked 原因）、`data.mzFile` / `data.mz`。（Go 端已实现）
2. run:done 增加可选 `error`、`stageStatus`；tool:progress 允许 `fraction = -1`（不确定进度）；tool:done 的 `error` 为 `{message, detail}` JSON 字符串，成功时为 `""`。
3. 新增 `CancelImport(projectId)`；菜单事件 `menu:new-project`、`menu:add-data`、`menu:preferences`、`menu:help`（前端尚未监听）。
4. `ListRuns` 返回 RunRecord 数组；`GetRunLog` 返回 `string[]`。
5. 目录补充：`runs/<id>/run.json`、工具与参考资源各自的 `installed.json`、参考资源根 `reference/<ver>/msidataset-reference-<ver>/`，通路文件位于 `pathways/hmdb_pathways.tsv`、`pathways/hmdb_reactome.tsv`。
6. **修订（2026-12-08，Mac 实测后）**：只有 s4–s6 需要参考资源，s1–s3 不装也能跑；「全部运行」在未安装时只跑 s1–s3。Go 端 `RunSteps` 只在请求里含 s4–s6 时拒绝。代价：装好参考资源后 pipeline 配置多了 `vector_library` 和 `evidence`，配置哈希变化，第一次跑 s4 时 run_pipeline 会在后台重算 s1–s3 的检查点（示例数据约多 1 分钟）；界面上 s1–s3 仍显示完成。（原 2026-12-03 的"先装参考资源才能跑任何步骤"作废：新用户第一步就被卡住。）
7. Settings 增加 `referenceSource`（下载地址确定前使用）。
8. `RunSteps` 会自动把上游未完成的步骤排进队列。
9. `ListRuns("")` 表示全部项目的运行记录（新到旧）。（2026-12-03 已实现）
10. 运行一个"等待中"的步骤时，前端和 Go 都会先把上游未完成（非 done / insufficient）的步骤排进队列。（2026-12-03 已实现）
11. Settings 增加 `theme`："system"（默认）| "light" | "dark"。前端在 `<html>` 上设 `data-theme`，颜色全部走 `index.css` 里的 `--color-*` 变量。这一条推翻了指南 §11.1 的"只做浅色"，macOS 窗口不再固定 Aqua 外观。（2026-12-04，用户要求，已实现）
12. 各步新增输出 `viz.json`（manifest 里 kind 为 `"viz"`），供「图表」标签画空间图。图像为按像素网格行优先排列的 uint8，base64 编码；0 表示没有像素，1–255 为按该图 99 分位数缩放的强度。各步内容：s1 为 `tic`、`spectrum`（前 3000 个特征的平均强度）和 `images`（平均强度前 30）；s2 为 `regions`（区域编码加图例）；s3 为 `images`（每个方向显著性前 8）；s6 为 `modules`（每个模块的平均空间图）。离子强度先按 TIC 归一化。旧的运行没有这个文件，界面会提示重新运行。（2026-12-08 已实现）
13. ~~`CreateDemoProject()`~~（2026-12-09 删除）；~~`UseDemoData`~~ 与 `CreateProject` 的 start 参数（2026-12-10 删除）：新项目一律为空。测试数据在 `demo_data/`（见其 README，settings.json 的 `demo_data_dir` 可改位置，默认是安装包内的 demo_data，开发时是仓库里的 demo_data）；`ToolsDemo()` 返回 `demo_data_tools` 的数据和预设。导入 imzML 时读取文件里的极性（MS:1000129 / MS:1000130），写入 `data.polarity` 并设为第 04 步的离子模式，用户仍可手动更改。导入 CSV 时 Go 先核对强度列数与 m/z 个数。
14. 结果表只有表头时，Go 也发送 `rows: []`；前端加了错误边界，单个视图出错不再白屏。（2026-12-08 已实现）
15. 项目视图（`ListProjects` / `GetProject` 等的返回值）总是带 `params.s2`（新项目为 `{reference:"", comparison:"", exclude:[]}`）和 `params.s4`；project.json 里仍可以没有 s2。导入区域标注后，如果还没选区域，Go 自动选像素最多的两个区域（大的为参照），名为 VESSEL / background 等的区域放进 exclude。前端 `api.ts` 也会补齐缺失的参数对象。（2026-12-08，修复新项目打开「流程」页崩溃）
16. 错误 JSON 增加 `messageEn`：`{message, messageEn, detail}`。英文表在 `internal/apperr/en.go`，`TestEnglishCoversAllMessages` 保证代码里每条消息都有英文。前端按界面语言选择；tool:done 的 `error` 也按此解析，不再直接显示 JSON。（2026-12-08）
17. 新增 Go 绑定 `ChooseReferencePack()`（选本地 .tar.gz，存进 `settings.referenceSource`，取消返回 ""）和 `DiskUsage()`（`{tools, projects}` 字节数）。下载地址未配置时，「安装参考资源」先弹出文件选择框。首选项「数据与存储」可填写或选择参考资源包。（2026-12-08）
18. macOS 上安装分析环境前先检查 Xcode 命令行工具（`xcrun --show-sdk-path`），并把 `SDKROOT` 传给 Cardinal 和 R 包的源码编译。（2026-12-08）
19. `.gitattributes` 规定 csv/tsv/R/yml 一律 LF。内置示例数据和仓库里的文件在各平台逐字节一致。（2026-12-08）
20. 参考资源默认来源改为私有 Hugging Face 数据集 `NanyangTechnologicalUniversity/msi2function` 的 `reference/msidataset-reference-2026.12.1.tar.gz`（`settings.DefaultReferenceSource`）。下载需要有读权限的 token。Go 端按顺序查找 token：App 内保存的 `<设置目录>/MSI2Function/hf_token`（0600），环境变量 `HF_TOKEN`，`hf auth login` 写的 `~/.cache/huggingface/token`。token 只发给 https 的 huggingface.co / hf.co；重定向到 CDN 时 Go 会去掉 Authorization 头（`download_test.go` 有测试）。新增 Go 绑定 `HFTokenStatus()` 和 `SaveHFToken(token)`：保存前用 whoami-v2 验证，传空字符串表示移除；返回 `{set, source, hint, user}`，token 本身不会传给前端。401/403/404 各有对应的报错。（2026-12-08）

- 2026-12-09：CreateProject(name, location)：location 为空 = <root>/projects；否则建在 <location>/<id>，记录于 <root>/locations.json（id → 绝对路径），删除项目时一并移除。
