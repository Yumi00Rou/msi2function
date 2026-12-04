# MSI2Function 开发计划（2026-12-03 起）

依据：设计稿《MSI2Function · 简洁版界面示意》、《MSI2Function macOS 版开发指南》、`msidataset-msi2function.patch`、`pack_msidataset_reference.py`。

## 今天（12-03）：初步框架

| 工作线 | 产出 | 位置 |
|---|---|---|
| 接口约定 | 步骤↔阶段、状态、project.json、config.json、进度行、退出码、输出文件、Go 绑定与事件 | docs/CONTRACT.md |
| 前端 | React 19 + Vite + Tailwind v4，假数据模式下 8 个页面可点，流程 6 步含进度/日志/结果区 | frontend/ |
| Go 外壳 | Wails 入口、菜单、绑定方法、internal/ 各包骨架与单元测试 | main.go, app.go, internal/ |
| R 端 | 补丁在 v0.2.1 上打通并测试，run_stage.R + write_outputs，环境配方，合成示例数据 | tools/msidataset/ |

在 Windows 上能做的验证：前端构建与截图、Go 纯逻辑单元测试、R 补丁测试与 s1–s3 冒烟。只能在 Mac 上做的：wails build、签名公证、osx-arm64 依赖 dry-run。

## 之后按指南里程碑

- **M0 风险排查**（需要 Mac + 服务器）：osx-arm64 dry-run（Cardinal、ComplexHeatmap）；服务器上跑打包脚本出参考资源包；肝脏参考流程回归；正离子资源与真实数据；最小 Wails + Shiny 内嵌验证。
- **M1** 外壳加载前端，Mac 标题栏、菜单、⌘ 快捷键。
- **M2** 工具页安装环境与参考资源（SHA-256 校验）。
- **M3** 真实 imzML 跑通 6 步，停止无残留子进程，过期/复用正确。
- **M4** 运行记录、缓存清理、Shiny 内嵌、导出证据。
- **M5** 签名公证 DMG，干净 Mac 零终端验收，CI 自动发版。

## 第二版：大模型注释，模型提供方可配置（12-04 加入）

第一版不调用大模型，只把第 06 步每个模块的证据 JSON 导出。第二版在 App 里加"模块注释"，并允许用户选择由哪个模型来写注释。

### 现状

- msidataset 的 `annotate_clusters()` 调本机 llama.cpp（gpt-oss-20b MXFP4，`reasoning_effort` low），走 OpenAI 兼容接口 `/v1/chat/completions`。
- 请求里有 `response_format`（json_schema，strict），还有 `top_k`、`seed` 这类非标准参数。
- 代码只接受本机地址（正则 `^http://(localhost|127\.0\.0\.1|\[::1\])`），所以数据不会离开电脑。
- 在开发机上每个模块约 2 分钟。

### 目标

1. 默认不变：本机模型，数据不出电脑。
2. 用户可以换本机模型，包括换服务（llama.cpp / Ollama / vLLM / LM Studio）、换模型（Qwen3 系列、gpt-oss-120b 等），不用改代码。
3. 用户主动开启后，可以用云端模型。第一个支持 Claude（Anthropic Messages API），其他 OpenAI 兼容的云服务（通义千问、DeepSeek 等）走同一个通用入口。

### 配置（App 偏好设置 → 写入 config.json 的 `llm` 段）

```yaml
llm:
  provider: local            # local | openai_compatible | anthropic
  base_url: http://127.0.0.1:8080
  model: gpt-oss-20b
  api_key_ref: ""            # 只存钥匙串条目名，不存密钥本身
  allow_remote: false        # 非本机地址必须为 true，界面开关打开时才写入
  timeout_s: 300
```

- **密钥**放系统钥匙串（macOS Keychain / Windows 凭据管理器），不写进 project.json、config.json 或日志。Go 在启动 Rscript 时用环境变量把密钥传进去，运行结束后就不再保留。
- **记录**：每次注释都把 provider、model、base_url 写入 manifest.json，这样结果可以追溯是哪个模型写的。

### 各层改动

| 层 | 改动 |
|---|---|
| R（msidataset 补丁） | ① 把"只允许本机地址"改成：`allow_remote = TRUE` 时允许 https 远端地址，否则仍只认本机。② 请求参数按 provider 组装：本机保留 `top_k`/`seed`；通用云端只发标准参数。③ 新增 `provider = "anthropic"`：直接调 Messages API（R 没有官方 SDK，用 httr2 发 HTTP），默认模型 `claude-opus-5-5`，用 `output_config.format` 约束 JSON 输出，不发 `temperature`/`top_k`（新模型会报 400）。④ 三种 provider 共用同一个输出 schema 和校验，格式不对就重试一次，再不对就标记该模块失败。 |
| Go | ① 偏好设置的读写与校验。② 钥匙串存取。③ "测试连接"绑定：发一个最小请求，返回模型名和延迟。④ 运行时注入环境变量。 |
| 前端 | ① 偏好设置新增"注释模型"区：提供方、地址、模型名、密钥、测试连接。② 选云端时弹出确认，写明"每个模块的证据 JSON（m/z、候选代谢物、通路、区域统计）会发送到 ××，不含原始图像"，用户勾选后才生效。③ 第 06 步结果区新增"生成注释"按钮和每个模块的注释卡片，标明所用模型。 |
| 文档 | CONTRACT.md 加 `llm` 配置段和 manifest 字段；用户手册写隐私说明。 |

### 验收

- 本机 gpt-oss-20b 的注释结果与现有 `annotate_clusters()` 一致，保证不回退。
- 换 Ollama 加 Qwen3 模型后，只改偏好设置就能跑通。
- Claude 跑通 `example_full` 的 4 个模块，输出全部通过 schema 校验。
- 未开启 `allow_remote` 时，填入远端地址会被 R 和 Go 双重拒绝。
- 日志、manifest 和崩溃报告中搜不到密钥。
- 用同一批真实数据的模块，对比本机 20b、更大的本机模型和 Claude 的注释质量，由算法负责人打分，结果决定默认推荐哪个模型。

### 时间

放在 M4（导出证据）之后，作为 M6。R 补丁部分需要和补丁合并人一起改。

## 待用户 / 老师决定（来自指南第 15 节）

补丁合并人；正离子加成离子；参考资源包托管位置与再分发许可；Shiny 页挂哪些工具；签名账号；是否支持 Intel Mac。

第二版大模型相关：是否允许云端模型（实验室数据政策）；如允许，用哪家、谁付费、API 密钥由谁管理；本机默认模型是否升级（取决于用户电脑显存）。
