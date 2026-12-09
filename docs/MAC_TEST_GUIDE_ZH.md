# MSI2Function Mac 版：配置并跑通示例数据（给 Claude 的执行指南）

> 给在 Mac 上运行的 Claude（Claude Code 或桌面版）。按顺序做，每一步都有**检查命令**和**通过标准**，不通过就停下，按第 9 节排错，把结果写进第 10 节的报告。
> 写于 2026-12-08，对应修复提交「Mac test fixes」（见 `git log`）。更早的 DMG 有已知问题，不要用。

## 0. 目标与通过标准

在一台 Apple 芯片 Mac 上，从零开始：

1. 装好 App，并装好分析环境（R + Cardinal + msidataset）和参考资源包；
2. 用负离子示例数据跑完第 01–06 步：内置示例和手动导入的 CSV 各跑一次；
3. 第 06 步得到约 7 个模块，其中有一个**有机酸模块大多在 medulla 更高**，一个**脂质模块大多在 cortex 更高**。

需要用户配合的只有三件事：Hugging Face token（下载 DMG 和参考资源包），或者 GitHub 登录加上参考资源包文件；以及在系统弹出的对话框里点按钮（安装 Xcode 命令行工具、选择文件）。界面操作可以用 computer use；文件选择框可以按 ⌘⇧G 输入路径。

## 1. 先检查这台 Mac

```bash
uname -m                      # 必须是 arm64（Intel Mac 暂不支持分析环境）
sw_vers -productVersion       # ≥ 13.0
xcode-select -p && xcrun --show-sdk-path   # 两行都有输出才行
df -h ~                       # 可用空间 ≥ 20 GB（环境约 2 GB，参考资源解压后 12 GB，压缩包 1.6 GB）
curl -sI https://conda.anaconda.org | head -1   # 能联网
```

- **xcrun 报错**：运行 `xcode-select --install`，让用户在弹窗里点「安装」，等它装完（约 5–10 分钟）再继续。Cardinal 要从源码编译，没有它会失败。App 现在安装前会先检查这一项。
- 数据根目录默认是 `~/MSI2Function`，路径里不能有空格。

## 2. 拿到 App

### 2-0. 从 Hugging Face 下载（最简单）

私有数据集仓库 `NanyangTechnologicalUniversity/msi2function` 里有 DMG、参考资源包和示例数据。需要用户的 Hugging Face 账号有该仓库的读权限，并在 Mac 上登录（`pip install -U huggingface_hub && hf auth login`，token 由用户自己输入）：

```bash
hf download NanyangTechnologicalUniversity/msi2function --repo-type dataset --local-dir ~/Downloads/m2f
ls ~/Downloads/m2f/app ~/Downloads/m2f/reference ~/Downloads/m2f/demo
```

`app/MSI2Function-0.1.0-a4b060e-macos.dmg` 的 SHA-256 是 `850b16a9a5c8de7731f1391ade224f454149c17aa3c5d8d6231f95c63c5e0c3a`。下载后跳到 2A 的「安装」部分，并跳过第 3 节的下载，参考资源包已经在 `~/Downloads/m2f/reference/` 里。

### 2A. 下载 CI 构建的 DMG

```bash
gh auth status || gh auth login          # 需要用户登录 GitHub
gh run list -R Yumi00Rou/msi2function -w macos-build -L 5
# 选最新一次 conclusion = success、且 headSha 不早于「Mac test fixes」提交的运行
gh run download <run-id> -R Yumi00Rou/msi2function -n MSI2Function-macos-dmg -D ~/Downloads/m2f
ls ~/Downloads/m2f              # MSI2Function-<ver>-<sha>-macos.dmg，sha 要与上面的 headSha 对应
```

如果没有 gh：让用户在浏览器打开 `https://github.com/Yumi00Rou/msi2function/actions/workflows/macos-build.yml`，进入最新的成功运行，在页面底部 Artifacts 里下载 `MSI2Function-macos-dmg`（zip，解压得到 DMG）。

安装：

```bash
DMG=$(ls ~/Downloads/m2f/*.dmg | head -1)
hdiutil attach "$DMG" -nobrowse -mountpoint /Volumes/m2f
rm -rf /Applications/MSI2Function.app
cp -R /Volumes/m2f/MSI2Function.app /Applications/
hdiutil detach /Volumes/m2f
xattr -dr com.apple.quarantine /Applications/MSI2Function.app   # 未正式签名时必须
ls /Applications/MSI2Function.app/Contents/Resources/tools/msidataset/locks/   # 必须有 conda-osx-arm64.lock
/Applications/MSI2Function.app/Contents/Resources/bin/micromamba --version      # 2.3.0
```

**通过标准**：lock 文件存在、micromamba 能打印版本号。没有 lock 文件说明那次 CI 的环境求解失败了，换一次构建。

### 2B. 从源码构建（只在 2A 不可用时）

步骤与 `.github/workflows/macos-build.yml` 相同：

```bash
brew install go node            # Go ≥ 1.26，Node 20+
go install github.com/wailsapp/wails/v2/cmd/wails@v2.17.1
git clone https://github.com/Yumi00Rou/msi2function.git ~/src/msi2function && cd ~/src/msi2function
# 生成锁文件（约 5–10 分钟）
curl -fsSL -o /tmp/mm https://github.com/mamba-org/micromamba-releases/releases/download/2.3.0-1/micromamba-osx-arm64 && chmod +x /tmp/mm
export MAMBA_ROOT_PREFIX=/tmp/mmroot
/tmp/mm create -y -p /tmp/m2f-env -f tools/msidataset/environment.yml
mkdir -p tools/msidataset/locks && /tmp/mm env export -p /tmp/m2f-env --explicit --md5 > tools/msidataset/locks/conda-osx-arm64.lock
# 编译并打包
~/go/bin/wails build -platform darwin/arm64 -clean
APP=build/bin/MSI2Function.app; RES=$APP/Contents/Resources
mkdir -p $RES/bin $RES/tools && cp /tmp/mm $RES/bin/micromamba
rsync -a --exclude example_full tools/msidataset $RES/tools/
codesign --force --deep --sign - $APP
rm -rf /Applications/MSI2Function.app && cp -R $APP /Applications/
```

## 3. 准备参考资源包（1.63 GB）

需要的文件是 `msidataset-reference-2026.12.1.tar.gz`，SHA-256 为 `4ee6a020485599876c0e278f9bddb45038f95a1651be52f301207f9eef8dc566`。下载地址还没定，用下面任一来源：

- 用户的 Windows 电脑：`D:\MSI2Function_dev\downloads\msidataset-reference-2026.12.1.tar.gz`（U 盘或共享拷过来）；
- 实验室服务器（需要用户的 SSH 密钥）：`scp xiaoyu@10.88.131.121:/public4/xiaoyu/msidataset_pkg_data/msi2function_reference/build_v3/msidataset-reference-2026.12.1.tar.gz ~/Downloads/`

```bash
REF=~/Downloads/msidataset-reference-2026.12.1.tar.gz
shasum -a 256 "$REF"            # 必须与上面的值一致
```

## 4. 第一次启动，配置参考资源来源

App 默认从私有 Hugging Face 仓库下载参考资源，需要 token；本地有压缩包时也可以直接选文件。两种方式选一种：

- **从 Hugging Face 下载（推荐）**：用户在 https://huggingface.co/settings/tokens 创建一个 Read token，账号要有 NanyangTechnologicalUniversity/msi2function 的读权限。在「首选项 → 数据与存储 → Hugging Face token」里粘贴，点「保存」，应显示「已保存在 MSI2Function · …xxxx · 用户名」。如果 Mac 上已经运行过 `hf auth login`，App 会直接用那个 token，显示「来自 hf auth login」。这时第 3 节可以跳过。
- **本地文件**：按下面的说明选第 3 节准备好的文件。

```bash
open /Applications/MSI2Function.app
```

- 应该直接进主页。如果提示「无法打开」，回到 2A 执行 `xattr`。
- 进「首选项 → 数据与存储」：「参考资源包」一栏点「选择文件…」，选第 3 步的文件。也可以直接把路径粘进输入框，点别处即保存。下面两行「工具与环境」「项目」应显示大小（不是 `[size]`）。

不想点界面也可以：先退出 App，再改设置文件：

```bash
S="$HOME/Library/Application Support/MSI2Function/settings.json"
python3 - "$S" "$REF" <<'EOF'
import json, sys; p, ref = sys.argv[1], sys.argv[2]
s = json.load(open(p)); s["referenceSource"] = ref; json.dump(s, open(p, "w"), indent=2)
EOF
```

## 5. 安装分析环境（10–25 分钟）

「工具」页 → **msidataset 分析环境** → 安装。进度条在建环境和编译时显示为来回移动的条，不显示百分比，这是正常的。

另开终端看进度：

```bash
tail -f ~/MSI2Function/tools/msidataset/install.log
```

依次会看到：`micromamba create`（下载约 1–2 GB）→ `install_cardinal.R`（编译 Cardinal、EBImage 等，最慢）→ `R CMD INSTALL`（massdataset、msidataset）→ 试运行。

**通过标准**：

```bash
cat ~/MSI2Function/tools/msidataset/installed.json      # 有 version: "msidataset 0.2.1.9001"
MM=/Applications/MSI2Function.app/Contents/Resources/bin/micromamba
MAMBA_ROOT_PREFIX=~/MSI2Function/mamba $MM run -p ~/MSI2Function/envs/msidataset \
  Rscript -e 'library(Cardinal); library(msidataset); cat("OK", as.character(packageVersion("Cardinal")), "\n")'
```

## 6. 安装参考资源（5–10 分钟）

「工具」页 → **msidataset 参考资源** → 安装。从 Hugging Face 下载时先显示下载进度（1.63 GB），然后：解压（约 12 GB）→ 逐个校验 SHA-256 → 检查目录结构。没有 token 时会提示，并提供「打开首选项」按钮。

**通过标准**：

```bash
cat ~/MSI2Function/reference/installed.json   # version 2026.12.1，root 指向 .../reference/2026.12.1/msidataset-reference-2026.12.1
```

参考资源只在第 04–06 步需要。没装时第 01–03 步也能跑，「全部运行」只跑 01–03。

## 7. 跑示例数据

### 7A. 内置示例（最快）

主页 →「载入示例数据」→ 自动进入「流程」页，区域和离子模式都已填好 → 点「全部运行」。

- 第 01 步的数据卡片应显示文件列表，**不应**停在「正在复制到项目… 100%」。
- 全部完成约 5–10 分钟。看日志：`ls -t ~/MSI2Function/projects/*/runs/ | head`，再 `tail -f ~/MSI2Function/projects/<id>/runs/<run-id>/run.log`。

### 7B. 手动导入 CSV（测导入路径）

2026-12-09 起示例数据在 `tools/demo/workflow/`（imzML + ibd，见 `tools/demo/README.md`），也可以在「新建项目」里选「示例（负离子）」直接带入。下面手动导入 CSV 的步骤用 `test_data_mac/` 里的副本。

1. 主页 →「新建项目」→ 名字随意 → 创建。**应直接进入「流程」页，不崩溃**（之前崩溃的提示是 *Right side of assignment cannot be destructured*）。
2. 第 01 步「添加数据…」→ 选 `pixels.csv` → 第二个对话框选 `mz.tsv`。
3. 第 02 步「导入区域标注…」→ 选 `labels.tsv`。导入后会**自动选好**：参照 cortex、比较 medulla、排除 VESSEL（右侧参数面板可改）。
4. 第 04 步的离子模式默认就是负离子，不用改。
5. 点「全部运行」。

### 预期结果（两条路径都一样）

| 步骤 | 看什么 |
|---|---|
| 01 | 5311 个像素、88 个特征；图表页有 TIC 图和离子图 |
| 02 | 区域图：cortex 3072、medulla 2134、VESSEL 105 |
| 03 | 约 72 个差异特征，cortex 和 medulla 各约 36 个，火山图两侧都有点 |
| 04 | 点 `spectral_hits.tsv` 正常显示表格（或「没有数据」），**不白屏** |
| 06 | 约 7 个模块；能找到「有机酸，多数在 medulla 更高」和「脂质，多数在 cortex 更高」两类模块 |

## 8. 顺带复查这些上次报告的问题（2026-12-08 已修）

| # | 上次的问题 | 现在应该是 |
|---|---|---|
| 1 | 新建项目后「流程」页崩溃 | 正常显示，提示先添加数据 |
| 2 | 参考资源装不上，没地方填地址 | 首选项可填可选；安装时没填会弹出文件选择框 |
| 3 | 没装参考资源时 6 步全锁死 | 01–03 可以运行，04–06 显示「需要参考资源」 |
| 4 | 报错弹窗显示原始 JSON，而且英文界面显示中文报错 | 只显示一句话，语言跟随界面（切到 English 后故意触发一次错误验证，例如未设路径时装参考资源后点取消） |
| 5 | 下载进度显示「-100%」 | 进度未知时显示来回移动的条和「…」 |
| 6 | 四处占位符 | 工具简介是真实文字；首选项显示实际大小；新建项目路径显示「<创建时自动生成>」；示例数据卡片不再停在 100% |
| 7 | 样例与内置示例不一致 | `shasum` 两份 `pixels.csv` 相同（原因是 Windows 签出时换行符变成了 CRLF，已用 `.gitattributes` 固定为 LF） |

「介绍」页里实验室简介和引用格式仍是占位，等实验室提供文字，不算问题。

## 9. 排错

| 现象 | 查哪里 | 处理 |
|---|---|---|
| App 打不开 | — | `xattr -dr com.apple.quarantine /Applications/MSI2Function.app` |
| 安装分析环境提示要装 Xcode 命令行工具 | — | `xcode-select --install`，装完重试 |
| 建环境失败 | `~/MSI2Function/tools/msidataset/install.log` 末尾 | 多半是网络问题，重试；如果是 solver 报错，记下缺的包名 |
| Cardinal 编译失败 | 同上，搜 `ERROR` / `error:` | 记下第一个编译错误；确认 `xcrun --show-sdk-path` 正常 |
| 参考资源校验失败 | 弹窗 | 重新核对第 3 步的 SHA-256 |
| 某一步失败 | 「流程」页红框和日志；`runs/<run-id>/run.log` 最后的 `ERROR:` 行 | 把 run.log 最后 40 行写进报告 |
| 界面异常 | `~/Library/Logs/MSI2Function/` | 附上最新日志 |

想**绕开界面**确认分析引擎本身没问题（与 CI 冒烟测试相同）：

```bash
MM=/Applications/MSI2Function.app/Contents/Resources/bin/micromamba
T=~/MSI2Function/tools/msidataset; D=/Applications/MSI2Function.app/Contents/Resources/tools/demo/workflow/kidney_neg
REFROOT=$(python3 -c 'import json,os;print(json.load(open(os.path.expanduser("~/MSI2Function/reference/installed.json")))["root"])')
W=/tmp/m2f-smoke; rm -rf $W; mkdir -p $W
cat > $W/config.json <<EOF
{"step": "s6", "to": "build_llm_evidence", "cache_dir": "$W/cache",
 "pipeline": {"input": {"path": "$D/kidney_neg.imzML", "format": "imzml", "mz": null},
              "labels": "$D/labels.tsv",
              "de": {"regions": ["cortex", "medulla"], "exclude": ["VESSEL"]},
              "ion_mode": "negative", "spectral": {"workers": 4},
              "vector_library": "$REFROOT/vector_library",
              "evidence": {"hmdb_pathways": "$REFROOT/pathways/hmdb_pathways.tsv",
                           "reactome_mapping": "$REFROOT/pathways/hmdb_reactome.tsv"}}}
EOF
MAMBA_ROOT_PREFIX=~/MSI2Function/mamba MSIDATASET_REFERENCE_ROOT=$REFROOT LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 \
  $MM run -p ~/MSI2Function/envs/msidataset Rscript $T/run_stage.R --config $W/config.json --outdir $W/out
echo "exit $?"; cat $W/out/manifest.json | head -c 600
```

没装参考资源时，把 `step`/`to` 改成 `"s3"`/`"detect_de_features"`，并去掉 `vector_library` 和 `evidence` 两项。

## 10. 报告

在仓库或 `test_data_mac/` 里新建 `problem_<日期>.txt`，写：

1. 机器：芯片、macOS 版本，Xcode 命令行工具是否预装；
2. DMG 来源：构建编号和 sha；
3. 第 5、6 节各用了多长时间，是否成功；
4. 7A 和 7B 的结果，与预期表逐行对照；
5. 第 8 节每一行：通过或不通过；
6. 新发现的问题：按严重程度排序，每条写清复现步骤、看到什么、日志摘录；
7. 留在电脑上的测试项目名（可以在「项目」页删除）。
