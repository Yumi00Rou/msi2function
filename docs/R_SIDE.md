# R 端说明（2026-12-03）

范围：`tools/msidataset/`（run_stage.R、tool.yaml、environment.yml、vendor/、example/、locks/）。

## 1. 源码与补丁

- 上游：`git@github.com:tidymass/msidataset.git`，tag `v0.2.1`，提交 `abb701748471910e5cc9cbfd03cf249cceffd86a`（2026-11-25）。
- 补丁 `msidataset-msi2function.patch`，SHA-256 `b408ac19…b2e1f4`：`git apply --check` 通过，打上后版本 0.2.1.9000（改 13 个文件，新增 `tests/testthat/test-app-options.R`）。
- massdataset：本机默认库是 0.99.2（`7f41b76`）。0.99.3 是 GitHub HEAD `24c895a`，和 0.99.2 相比 R/、NAMESPACE 无改动，DESCRIPTION 只改了版本号。msidataset 只用到 `create_mass_dataset()`，所以两版没有区别；两版都跑过测试，结果相同。

## 2. 已验证（Windows，R 4.5.2，私有库，没动默认库）

```
R CMD build --no-build-vignettes msidataset_src     # 本机没有 pandoc，vignette 不能构建
R CMD INSTALL -l <scratch>/rlib msidataset_0.2.1.9001.tar.gz
R CMD INSTALL -l <scratch>/rlib massdataset_0.99.3.tar.gz
```

| 测试 | 结果 |
|---|---|
| test-app-options.R | 31 项全部通过，0 失败，0 跳过 |
| 全部 testthat（21 个文件、46 个测试） | 191 项：通过 182，error 3，跳过 8，warning 1 |
| 未打补丁的 v0.2.1 对照 | 160 项：通过 151，同样 3 个 error、8 个跳过 |

3 个 error 打补丁前后都有，是环境问题，不是补丁造成的：
- `test-imzml-mass-matching.R:12`、`test-imzml-read.R:75`：本机 Cardinal 3.12.0 不能把 `MSImagingExperiment` 转成 `MSProcessedImagingExperiment`，测试里造数据这一步就失败了。
- `test-imzml-read.R:52`：Windows 文件系统不区分大小写，`.ibd → .IBD` 改名失败。
- 8 个跳过都需要参考资源或 `MSIDATASET_RUN_REFERENCE_*`。
- 读 imzML 的测试要在 macOS 上、按锁定版本的 Cardinal 再跑一遍。

vendor 里的源码包（本机构建，包里带时间戳，CI 重建后哈希会变）：
- `msidataset_0.2.1.9001.tar.gz`：`b59b43c3…1065e53`（2026-12-09 加 `msidataset-imzml-cardinalio.patch`：imzML 改用 `CardinalIO::parseImzML()` 解析；Cardinal 3.12 的 `readMSIData(parse.only = TRUE)` 对所有文件都报 `no slot of name "continuous"`）
- `massdataset_0.99.3.tar.gz`：`d4474ae9…680ec3`

## 3. 冒烟测试（example/，合成数据 80×60 像素、24 个特征）

`R_LIBS=<scratch>/rlib Rscript run_stage.R --config cfg.json --outdir runs/<x>/outputs`

| 运行 | 退出码 | 说明 |
|---|---|---|
| s1 / s2 / s3 依次 | 0 / 0 / 0 | 前面的阶段显示 `cached`；s3 有 10/24 个差异特征，12 个分块 |
| s3 再跑一次 | 0 | 3 个阶段全部 `cached` |
| s4，`to=generate_pseudo_ms2` | 0 | 得到 21 对 pseudo_ms2_pairs.tsv |
| s4，`to=match_spectral_library` | 1 | `ERROR: Missing resource: ms2_library…`（本机没有参考资源） |
| 区域名不在标注里 | 3 | manifest：`status: UNRESOLVED_REGIONS`，`details.missing_regions` |
| 输入文件不存在 | 1 | `ERROR: input data file not found: …` |

```
##PROGRESS 0.333 cached read_msi_data
##PROGRESS 0.667 cached define_roi
##PROGRESS 0.667 start detect_de_features
##PROGRESS 1.000 done detect_de_features
```

fraction 是相对本次 `to` 的比例（index/total）。本机和 D:\msidataset_models 都没有参考资源，所以 s4 的谱库匹配到 s6 没有跑。

## 4. config.json 的实际结构

以打过补丁的 `run_pipeline()` 为准：

```json
{
  "step": "s3", "to": "detect_de_features", "cache_dir": "<root>/projects/<id>/cache",
  "pipeline": {
    "input": {"path": "<abs>/pixels.csv", "format": "csv", "mz": "<abs>/mz.tsv"},
    "labels": "<abs>/labels.tsv",
    "de": {"regions": ["<reference>", "<comparison>"], "exclude": ["VESSEL"]},
    "ion_mode": "negative",
    "spectral": {"workers": 4},
    "vector_library": "<ref root>/vector_library",
    "evidence": {"hmdb_pathways": "<abs>", "reactome_mapping": "<abs>"},
    "resources": null
  },
  "versions": {"tool": "msidataset 0.2.1.9000", "reference": "2026.12"}
}
```

- `input` 原样传给 `read_msi_data()`，imzML 写 `{"path": "...imzML", "format": "imzml"}`。CSV 文件里没有 m/z，要用 `mz` 另外给：可以是数字数组，也可以是一个文件（含 `mz` 列，或每行一个数）；不给的话 s4 会因为没有 m/z 失败。
- `de.regions[1]` 是参照区，`[2]` 是对比区，log2FC = 对比 / 参照。`exclude` 每次都要写，空的就写 `[]`：省略时默认排除 `VESSEL`。
- `spectral.output_dir`、`mfc_output_dir`、`evidence.output_dir` 不写时，run_stage.R 默认放到 `<cache_dir>/work/…`。这些路径会进入缓存键，所以不能按 run 变化。
- run_stage.R 也接受 CONTRACT v0 里的 `data` 和 `pathways`，会自动改成 `input` 和 `evidence`。

manifest.json 在 CONTRACT §7 的基础上多了这些字段：`to`、`skipped[{name,reason}]`、`counts`（如 de_features、n_tiles、pseudo_ms2_pairs）、`details`（如 missing_regions）、`versions`。出错时也会写一个 manifest：`{"status": "ERROR", "error": "<一句话>"}`。每步只写本步阶段的文件。

## 5. 待解决

1. CONTRACT §5 的键名要改：`data` 改成 `input`，`pathways` 改成 `evidence`；CSV 要加 `input.mz`；`de.exclude` 必须显式给出。
2. `UNRESOLVED_REGIONS` 不在 `res$status` 里，记在 detect_de_features 阶段的 result 里。run_stage.R 会去这里取，并按退出码 3 处理。
3. 差异特征为 0 时，只有跑到 `embed_features` 以后 `run_pipeline()` 才会给出 INSUFFICIENT_FEATURES；s3–s5 退出码是 0，manifest 里 `counts.de_features = 0`。s4、s5 不依赖差异特征，所以 s3 不标 insufficient。
4. project.json 里的 `s6.kMin/kMax` 包里不支持：`select_k()` 写死了 k = 2..8。
5. 上游小 bug：config 里一个存在的文件都没有时，`run_pipeline()` 报 `invalid 'file' argument`（`file.exists(NULL)`）。run_stage.R 会先检查输入文件来避开。
6. 跑 test-app-options 时 R 打印了两次 `stack imbalance` 警告（测试本身通过），在 macOS / conda 环境里复查。
7. lock 文件、Cardinal 在 osx-arm64 能否安装、vignette 构建（要 pandoc）、imzML 测试、s4–s6 端到端，都要在 Mac / CI 上做。
