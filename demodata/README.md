# SpatialMetabo 演示数据（模拟）

这些都是**模拟数据**，不是真实测量。模拟的是一张肾脏切片：皮质（cortex）、髓质（medulla）和血管（VESSEL）三个区域，每个区域的代谢物丰度不同。用来演示和测试软件，不能用于下结论。

| 文件夹 | 离子模式 | 像素 | m/z 数 | 区域 |
|---|---|---|---|---|
| `negative/` | 负离子 | 98 × 73，共 5,311 | 88 | cortex 3,072 · medulla 2,134 · VESSEL 105 |
| `positive/` | 正离子 | 80 × 60，共 4,800 | 88 | cortex 2,340 · medulla 2,347 · VESSEL 113 |

每个文件夹里的文件：

| 文件 | 内容 |
|---|---|
| `pixels.csv` | 像素表，无表头：x、y、TIC，之后每列对应 `mz.tsv` 中的一个 m/z |
| `mz.tsv` | m/z 列表（列名 `mz`） |
| `labels.tsv` | 区域标注：`x`、`y`、`region` |
| `kidney_*.imzML` + `.ibd` | 同一份数据的 imzML 格式（continuous、centroided，并写明离子模式） |
| `compounds.tsv` | 模拟时使用的化合物（HMDB），即“标准答案”，可用来核对结果 |

## 在流程（Workflow）中跑完 6 步

1. 新建项目。
2. 第 01 步「添加数据」：选择 `negative/pixels.csv`，软件会要求再选 m/z 列表，选同一文件夹里的 `mz.tsv`。
3. 第 02 步「导入区域标注」：选择 `labels.tsv`。参照区选 cortex，对比区选 medulla，VESSEL 会被自动排除。
4. 点「全部运行」。第 04–06 步需要先在「首选项 → 组件」中安装参考资源。
5. 用正离子数据时，选 `positive/` 文件夹，并在第 04 步把离子模式设为正离子。参考资源里需要有正离子资源。

也可以在第 01 步直接选择 `kidney_negative.imzML`（同一文件夹要有 `.ibd`），这样不需要 m/z 列表。

已验证（2026-12-09，按软件实际使用的配置跑完全部 12 个阶段）：

| 输入 | 用时 | 结果 |
|---|---|---|
| `negative/pixels.csv` + `mz.tsv` | 约 6 分钟 | 7 个功能模块 |
| `negative/kidney_negative.imzML` | 约 2.5 分钟 | 7 个功能模块 |
| `positive/kidney_positive.imzML` | 约 2 分钟 | 6 个功能模块 |

imzML 读取依赖 msidataset 0.2.1.9001。旧版本在 Cardinal 3.12 下读不了 imzML；如果分析环境是旧的，「首选项 → 组件」会提示更新。

## 在工具（Tools）中使用

在工具页点「载入 imzML…」，选择 `negative/kidney_negative.imzML` 或 `positive/kidney_positive.imzML`。载入约 1–2 秒，离子模式会自动识别。

- **离子图**：可以试 m/z 338.3428（负离子数据中的 Docosanamide），或在「平均谱」中点击任意峰。
- **空间分区**：k = 3 时大致能分出皮质、髓质和血管。
- **差异标志物**：先用「ROI 统计」圈出皮质和髓质两个区域，或者直接用空间分区的结果作为分组。按标注的皮质和髓质比较，88 个特征中有 64 个显著。

## 重新生成

在 `msi2function` 文件夹下运行：

```
Rscript demodata/make_demodata.R
```

需要 Cardinal 3。CSV 文件来自 `tools/msidataset/demo_negative` 和 `tools/msidataset/example_full/positive`。
