# MSI2Function 前端

Vite + React 19 + TypeScript + Tailwind v4。正式版跑在 Wails 窗口里；现在可以不启动 Go，单独用假数据跑。

## 运行

```bash
npm install
npm run dev        # http://localhost:5178
npm run build      # tsc 类型检查 + 打包到 dist/（Wails 从这里取文件）
npm run preview    # 预览 dist/，同样是 5178 端口
```

## 假数据模式

- 没有 `window.go.main.App`（浏览器里直接打开）时自动用假数据；在 Wails 里加 `?mock=1` 也会切回假数据。
- 假后端 `src/api/mockBackend.ts` 实现和 Go 相同的方法，并按 CONTRACT §8 推送同样的事件（`run:progress` / `run:log` / `run:done`、`tool:progress` / `tool:done`、`import:progress`），阶段名、`##PROGRESS` 行、退出码 3 都按约定模拟。
- 地址参数（截图、走查用）：
  - `?mock=1&demo=running&step=s4#/workflow`：打开后直接运行第 04 步
  - `?mock=1&step=s3&tab=volcano#/workflow`：第 03 步火山图
  - `demo=noref`：参考资源未安装（全部步骤显示「需要参考资源」，不能运行）
  - `demo=stale`：交换参照区/对比区，第 01–06 步过期
  - `demo=unresolved`：对比区改成像素很少的 VESSEL 再跑第 03 步，得到 UNRESOLVED_REGIONS
  - `lang=en`、`project=brain-b`、`speed=4`（假后端加速）
- 假数据里的规则：第 04 步匹配并行数 > 12 会失败（演示报错和 `ERROR:` 行）；Brain section B 的第 05 步返回 INSUFFICIENT_FEATURES；参考资源包只有负离子资源，所以正离子按钮是灰的。

## 代码在哪

| 位置 | 内容 |
|---|---|
| `src/api/types.ts` | 与 docs/CONTRACT.md 对应的类型、步骤与阶段表、绑定方法接口 `Backend` |
| `src/api/api.ts` | 唯一调用 Go 的地方：`window.go.main.App.*` + `window.runtime.EventsOn`，错误统一成 `{message, detail}` |
| `src/api/mockBackend.ts` | 假后端（同一接口 + 事件模拟） |
| `src/mock/data.ts` | 全部假数据和结果表生成器 |
| `src/store/store.ts` | `AppStore`：全部状态和操作，`store.set()` 写状态；`useStore.ts` 里的 `useAppState()` 订阅 |
| `src/i18n/{en,zh}.ts` | 中英文字符串（zh 的类型强制与 en 同键） |
| `src/components/` | 侧栏、顶栏、命令面板、对话框、日志、结果表、火山图（SVG）、离子图（canvas） |
| `src/pages/` | 主页、项目、流程（`workflow/`）、工具、运行记录、Shiny、介绍、帮助 |

接 Go 时保留 store 的方法名和状态结构，只改 `api.ts` 背后的实现。

## 还是占位的部分

- Shen Lab 标志用的是文字占位，等原始文件。
- 第 01 步离子图是假数据合成的；CONTRACT §7 里还没有离子图输出文件。
- 火山图在前端用 `de_features.tsv` 的前 N 行画（SVG），没有用 `volcano.png`。
- 打开文件夹、添加数据、导入标注的文件选择框由 Go 弹出；假数据模式下直接模拟成功。
- 工具大小、Shiny 应用名称、`tool.yaml` 简介、引用信息、实验室介绍都是 `[...]` 占位。
- Shiny 页在假数据模式下不加载 iframe。
- macOS 菜单栏（编辑菜单、⌘, ⌘W）在 Go 端做；前端只处理快捷键和侧栏顶部 28px 留白。
