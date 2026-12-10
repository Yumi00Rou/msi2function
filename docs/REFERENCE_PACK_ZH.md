# 参考资源包：登录服务器、查找、打包（2026-12-03）

## 1. 登录服务器

本机已配好免密登录（`~/.ssh/config` 里的别名，密钥 `~/.ssh/id_ed25519`）：

```
ssh msidataset-server          # = ssh xiaoyu@10.88.131.121，端口 22
```

在别的电脑上：把公钥加到服务器 `~/.ssh/authorized_keys`，再在 `~/.ssh/config` 写同样的 Host 段。注意事项：

- 根分区快满了，临时文件放 `/public4/xiaoyu/.tmp`（`.bashrc` 已设 TMPDIR）。
- 如果 ssh 能登录但命令卡住，多半是 /public4 磁盘 I/O 卡住，用 `sftp` 读 `/proc/loadavg` 判断，不要反复重试。

## 2. 资源在哪里

`/public4/xiaoyu/msidataset_pkg_data/release/reference_resources/`（2026-11-25 发布 v0.2.0 时整理）。里面全是指向真实文件的符号链接，真实文件分散在 `msidataset_week_20261105/`、`msidataset_pkg_data/hmdb_full_bge_v2/`、`msidataset_fix_standard_mfc_20260716_130753/` 等目录。

打包按 **msidataset v0.2.1** 的锁定文件（`inst/config/reference_lock.yaml`，SHA-256 `68271ef9…386a`）。服务器仓库 `msidataset_pkg` 当前 HEAD（PKD12d）的锁定文件是另一版（`3af24f96…`），不要用它。

| 锁定项 | 包内路径 | 来源（符号链接目标） |
|---|---|---|
| ms2_library（6.4 GB） | spectral_libraries/lipidblast_hmdb_negative.rds | week/libs/ms2_neg_d15/lipidblast_hmdb_neg_merged.rds |
| ms1_library | ms1_library/derived_library/msi_database_ms1_flat_v2.rds | fix_standard_mfc_20260716/derived_library/ |
| matching_config | ms1_library/matching_config.yaml | fix_standard_mfc_…/03_resolved_config.txt |
| vector_data / ids / meta（1.0 GB） | vector_library/ | pkg_data/hmdb_full_bge_v2/ |
| 肝脏参考流程 13 个文件 | reference_runs/liver/… | week/runs/d15_resume/ 等 |
| 通路（额外） | pathways/hmdb_pathways.tsv、pathways/hmdb_reactome.tsv | week/runs/d14c_common/pathways.tsv、d15r_common/hmdb_reactome.tsv |

正离子：服务器上有 `week/libs/ms2_lipid_d7/hmdb_ms2_pos_lipidblast_merged.rds`（4.3 GB），但没找到配套的正离子匹配配置和 MS1 库，这次**没有**打进去，需要算法负责人确认。

## 3. 打包命令

```
D=/public4/xiaoyu/msidataset_pkg_data/msi2function_reference
R=/public4/xiaoyu/msidataset_pkg_data/release/reference_resources
cd $D
python3 pack_msidataset_reference.py --lock reference_lock_v0.2.1.yaml --search $R \
  --extra pathways/hmdb_pathways.tsv=$R/reference_runs/liver/pathways/hmdb_smpdb.tsv \
  --extra pathways/hmdb_reactome.tsv=$R/reference_runs/liver/pathways/hmdb_reactome.tsv \
  --version 2026.12 --link --out $D/build_v2
```

用时约 15 分钟（哈希 7.7 GB + 压缩）。

## 4. 结果

| 项 | 值 |
|---|---|
| 文件 | `$D/build_v2/msidataset-reference-2026.12.tar.gz` |
| 大小 | 1.31 GB（解压后 7.71 GB，20 个文件） |
| SHA-256 | `303e09f95b6988d7ea08cfe39e50911cf302b388e3f663f333f685d46e36606a` |
| 负离子 | 18/18 个锁定文件全部按 SHA-256 找到 |
| 正离子 | 未包含 |

1.31 GB 小于 GitHub Releases 单文件 2 GB 上限，不需要拆包。

## 5. 打包脚本的修正

原脚本 `--link` 时用 `os.link()` 链接的是**符号链接本身**，`tarfile` 又默认把符号链接存成链接，第一次打出的包只有 4.6 KB、所有文件 0 字节。`scripts/pack_msidataset_reference.py` 已改两处：链接或复制前先 `os.path.realpath()`；写 tar 时 `dereference=True`。`app_design/` 里的原件没有动。第一次的坏包在 `$D/build/`，可以删掉。

## 6. 本机验证（Windows 开发版）

- 下载：`scp` 1.31 GB 用时 118 秒，`.sha256` 校验通过。
- 解压到 `D:\MSI2Function_dev\reference\2026.12\msidataset-reference-2026.12\`，按 MANIFEST.tsv 逐个重算 SHA-256：20/20 通过。
- 用示例数据（合成 80×60）调 `run_stage.R`：
  - 到 s4 `match_spectral_library`：99 秒跑完（含载入 6.4 GB 谱库）。合成数据只有 7 个候选，通过的匹配为 0，属预期。
  - 到 s6 `build_llm_evidence`：12 个阶段全部跑完，49 秒；状态 `INSUFFICIENT_FEATURES`（合成数据只有 10 个差异特征，不够聚类），即退出码 3、界面显示灰色"完成，但没有可继续分析的特征"，不是失败。
- `scripts\dev_windows.ps1` 现在优先用这份真实参考资源；没有时退回空占位目录。
- 还没做：用 `reference_runs/liver/` 的肝脏参考数据跑完整回归（M0 验收项），以及通过工具页"安装"按钮走一遍 Go 端的下载-解压-校验流程。

## 7. 2026.12.1：加入正离子资源

| 资源 | 来源 | 说明 |
|---|---|---|
| 正离子 MS2 谱库 | `week/libs/ms2_lipid_d7/hmdb_ms2_pos_lipidblast_merged.rds`（4.3 GB） | 与负离子谱库同一套结构（5 张核心表列名完全一致），60 万张谱图，polarity 全为 positive |
| 正离子匹配配置 | 负离子 `matching_config.yaml` 只把 `run.ion_mode`、`mfc.ion_mode` 改成 positive | 加合物是 `auto_by_polarity`，按模式自动选 |
| MS1 库 | 共用包里的 `ms1_library/…/msi_database_ms1_flat_v2.rds` | 该库本来就含 136.9 万条正离子行（[M+H]⁺、[M+Na]⁺、[M+K]⁺ 等） |
| 向量库 ID | 共用 `vector_library/ids.tsv` | 与离子模式无关 |

打包脚本新增写法 `--positive KEY=@包内路径`：引用包里已有的文件，`positive/resources.yaml` 写成 `../ms1_library/...`，不重复存放。

```
--positive ms2_library=/public4/xiaoyu/msidataset_week_20261105/libs/ms2_lipid_d7/hmdb_ms2_pos_lipidblast_merged.rds \
--positive matching_config=$D/positive_src/matching_config_positive.yaml \
--positive ms1_library=@ms1_library/derived_library/msi_database_ms1_flat_v2.rds \
--positive ms1_project_root=@ms1_library \
--positive vector_ids=@vector_library/ids.tsv \
--version 2026.12.1 --out $D/build_v3
```

| 项 | 值 |
|---|---|
| 文件 | `$D/build_v3/msidataset-reference-2026.12.1.tar.gz` |
| 大小 | 1.63 GB（解压 12.02 GB，22 个文件），仍小于 2 GB |
| SHA-256 | `4ee6a020485599876c0e278f9bddb45038f95a1651be52f301207f9eef8dc566` |
| 本机 | `D:\MSI2Function_dev\reference\2026.12.1\`，22/22 校验通过；开发版启动脚本优先用它 |

验证（模拟数据，`tools/msidataset/example_full/make_example_full.R <参考资源根> positive`，该脚本 2026-12-10 已删除，现用 `demo_data/scripts/generate_demo_data.R`）：12 个阶段全部跑完，k = 6；候选代谢物的加合物为 [M+Na]⁺ 122、[M+K]⁺ 73、[M+H]⁺ 72（负离子同样数据为 [M+Cl]⁻ 104、[M−H]⁻ 72）。在界面里第 04 步可选正离子，全部运行 6/6 完成。

**仍是待办**：正离子结果只在模拟数据上跑通，还没有用真实正离子 imzML 验证，需要算法负责人确认（开发指南 M0）。
