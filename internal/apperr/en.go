package apperr

import (
	"fmt"
	"regexp"
	"strings"
	"sync"
)

// English versions of the user-facing messages. Go code keeps writing the
// Chinese message; Error() adds "messageEn" so the UI can show the message in
// the interface language. Keys with fmt verbs (%s %d %q) are templates: the
// arguments are taken back out of the formatted Chinese message, in order.
// TestEnglishCoversAllMessages fails when a message in the code is missing here.
var en = map[string]string{
	"GeoJSON 文件打不开。": "The GeoJSON file cannot be opened.",
	"GeoJSON 格式不对。":  "The GeoJSON file is malformed.",
	"GeoJSON 格式不对：需要 FeatureCollection（QuPath 导出的标注）。": "The GeoJSON file is malformed: a FeatureCollection is needed (annotations exported from QuPath).",
	"GeoJSON 的坐标格式不对。":                                 "The GeoJSON coordinates are malformed.",
	"GeoJSON 里没有多边形（Polygon / MultiPolygon）。":          "The GeoJSON file has no polygons (Polygon / MultiPolygon).",
	"H&E 图像 %d×%d 太大（最大 %d×%d）。请先缩小后再导入。":              "The H&E image is %d×%d, too large (at most %d×%d). Downscale it first.",
	"H&E 图像只支持 JPG、PNG 或 TIFF。":                        "The H&E image must be JPG, PNG or TIFF.",
	"H&E 图像复制失败。":                                      "Could not copy the H&E image.",
	"H&E 图像太小。":                                        "The H&E image is too small.",
	"H&E 图像打不开。":                                       "The H&E image cannot be opened.",
	"H&E 图像读不出来。":                                      "The H&E image cannot be read.",
	"H&E 图像读不出来。请使用普通的 JPG、PNG 或 TIFF（全切片格式如 SVS、NDPI 不支持）。": "The H&E image cannot be read. Use a plain JPG, PNG or TIFF (whole-slide formats such as SVS or NDPI are not supported).",
	"H&E 缩略图写入失败。":       "Could not write the H&E thumbnail.",
	"MSI 图像的大小与数据网格不一致。": "The MSI image does not match the data grid.",
	"不支持全切片格式（%s）。请在 QuPath 等软件中导出 JPG、PNG 或 TIFF（可先缩小）。": "Whole-slide formats (%s) are not supported. Export a JPG, PNG or TIFF from QuPath or similar (downscaled if needed).",
	"区域不能命名为 unassigned。":          "A region cannot be called unassigned.",
	"区域名称 %s 重复了。":                 "The region name %s is used twice.",
	"区域名称不能为空。":                    "A region name cannot be empty.",
	"无法启动 Python。":                 "Could not start Python.",
	"有图形属于不存在的区域。":                 "A shape belongs to a region that does not exist.",
	"未知的配准方式 %s。":                  "Unknown registration mode %s.",
	"标志点几乎在一条直线上，无法计算仿射变换。":        "The landmarks lie almost on one line; no affine transform can be computed.",
	"画出的区域没有覆盖任何数据像素，请检查配准。":       "The drawn regions cover no data pixel. Check the registration.",
	"自动配准失败，详见日志。":                 "Automatic registration failed. See the log.",
	"自动配准没有写出结果。":                  "Automatic registration wrote no result.",
	"自动配准的结果无效，请先放置几对标志点再试。":       "The automatic registration result is invalid. Place a few landmark pairs first and try again.",
	"至少需要 3 对标志点。":                 "At least 3 landmark pairs are needed.",
	"还没有在 H&E 上画任何区域。":             "No regions have been drawn on the H&E yet.",
	"还没有配准：请先放置至少 3 对标志点，或运行自动配准。": "Not registered yet: place at least 3 landmark pairs or run automatic registration.",
	"配准文件 registration.json 读不出来。": "registration.json cannot be read.",
	"配准文件写入失败。":                    "Could not write the registration files.",
	"配准文件夹无法创建。":                   "Could not create the registration folder.",
	"配准是为另一份数据做的（像素网格不同），请重新配准。":   "The registration was made for other data (a different pixel grid). Register again.",
	"自动配准需要分析环境中的 Python 和 SimpleITK，目前不可用；标志点配准仍可使用。": "Automatic registration needs Python and SimpleITK in the analysis environment, which are not available; landmark registration still works.",
	"请先上传 H&E 图像。":                      "Upload an H&E image first.",
	"自动配准正在运行。":                         "Automatic registration is already running.",
	"找不到这次运行的记录，可能已被清理。":                "This run's record was not found; it may have been cleaned up.",
	"这次运行的记录不完整，无法恢复。":                  "This run's record is incomplete and cannot be restored.",
	"只能恢复成功完成的运行。":                      "Only runs that finished can be restored.",
	"参数 %s 必须大于 %s 且不超过 %s。":            "Parameter %s must be greater than %s and at most %s.",
	"参数 %s 必须在 %s 到 %s 之间。":             "Parameter %s must be between %s and %s.",
	"p 值校正方法只能是 BH、Bonferroni 或 Holm。":  "The p-value correction must be BH, Bonferroni or Holm.",
	"分块边长必须在 2–500 像素之间。":               "The tile size must be 2–500 pixels.",
	"每块最少像素数必须在 1–100000 之间。":           "The minimum pixels per tile must be 1–100000.",
	"最少匹配峰数必须在 1–100 之间。":               "The minimum matched peaks must be 1–100.",
	"pseudo-MS2、空间和聚类三项权重不能全为 0。":       "The pseudo-MS2, spatial and cluster weights cannot all be 0.",
	"k 的设置只能是自动或固定。":                    "k must be automatic or fixed.",
	"k 的搜索范围必须满足 2 ≤ 最小值 ≤ 最大值 ≤ 15。":   "The k search range must satisfy 2 ≤ minimum ≤ maximum ≤ 15.",
	"固定 k 必须在 2–15 之间。":                 "A fixed k must be 2–15.",
	"最小模块大小必须在 1–1000 之间。":              "The minimum module size must be 1–1000.",
	"第 03 步参数格式不对。":                     "The step 03 parameters are malformed.",
	"第 05 步参数格式不对。":                     "The step 05 parameters are malformed.",
	"第 06 步参数格式不对。":                     "The step 06 parameters are malformed.",
	"已经过了撤销时间，项目已移入回收站。":                "The undo time is over; the project is in the recycle bin.",
	"删除项目失败。":                           "Could not delete the project.",
	"原位置已有同名文件夹，无法恢复。":                  "A folder with the same name is already there, so the project cannot be restored.",
	"恢复项目失败。":                           "Could not restore the project.",
	"示例数据缺失。":                           "The demo data is missing.",
	"Shiny 应用 30 秒内没有启动，详见日志。":          "The Shiny app did not start within 30 seconds. See the log.",
	"Shiny 应用启动后马上退出了，详见日志。":            "The Shiny app quit right after starting. See the log.",
	"Shiny 应用启动失败。":                     "The Shiny app could not start.",
	"Shiny 应用编号不合法。":                    "Invalid Shiny app id.",
	"m/z 列表文件读不出来。":                     "The m/z list file could not be read.",
	"下载的参考资源包不完整，请重新下载。":                "The downloaded reference pack is incomplete. Download it again.",
	"像素表 CSV 需要同时提供 m/z 列表，请在第 01 步补上。": "A pixel CSV needs an m/z list. Add it in step 01.",
	"分析环境试运行失败，详细原因见安装日志。":              "The analysis environment failed its trial run. See the install log.",
	"创建分析环境失败，请检查网络后重试；详细原因见安装日志。":      "Could not create the analysis environment. Check the network and try again; see the install log.",
	"删除项目失败，可能有文件正被其他程序占用。":             "Could not delete the project. Another program may be using its files.",
	"区域参数格式不对。":                         "The region parameters are malformed.",
	"卸载失败，可能有文件正被占用。":                   "Uninstall failed. Some files may be in use.",
	"参数格式不对。":                           "The parameters are malformed.",
	"参照区和对比区不能是同一个区域。":                  "The reference and comparison regions must be different.",
	"参考资源包的版本号不合法。":                     "The reference pack has an invalid version.",
	"参考资源包缺少必要的内容。":                     "The reference pack is missing required content.",
	"参考资源的下载地址还没有配置，请在首选项里填写下载地址或本地文件路径。": "No reference pack source is set. Choose the .tar.gz file, or enter a download URL in Preferences.",
	"参考资源里没有正离子资源，第 04 步只能选负离子。":          "The reference pack has no positive-mode resources, so step 04 can only use negative mode.",
	"只支持 .imzML（带同名 .ibd）或像素表 .csv。":      "Only .imzML (with a matching .ibd) or a pixel .csv is supported.",
	"图片读不出来。":               "The image could not be read.",
	"在同一文件夹里没有找到 %s.imzML。": "No %s.imzML was found in the same folder.",
	"复制 m/z 列表失败。":          "Could not copy the m/z list.",
	"复制后的文件大小与原文件不一致，请重试。":  "The copied file size does not match the original. Try again.",
	"复制工具文件失败。":             "Could not copy the tool files.",
	"复制数据文件失败。":             "Could not copy the data files.",
	"复制标注文件失败。":             "Could not copy the label file.",
	"安装 Cardinal 失败，请检查网络后重试；详细原因见安装日志。": "Could not install Cardinal. Check the network and try again; see the install log.",
	"安装 msidataset R 包失败，详细原因见安装日志。":     "Could not install the msidataset R package. See the install log.",
	"导入已取消。":                            "Import cancelled.",
	"工具包里缺少 R 源码包。":                     "The tool bundle is missing an R source package.",
	"已有分析任务在运行，请等它结束或先停止。":              "An analysis is already running. Wait for it to finish or stop it first.",
	"并行数不能超过 64。":                       "Workers cannot exceed 64.",
	"找不到内置的 micromamba，安装包可能不完整。":       "The bundled micromamba is missing. The app install may be incomplete.",
	"找不到参考资源包文件。":                       "The reference pack file was not found.",
	"找不到可用的本机端口。":                       "No free local port was found.",
	"找不到所选文件。":                          "The selected file was not found.",
	"找不到这个结果文件。":                        "This result file was not found.",
	"找不到这个项目，可能已被删除。":                   "This project was not found. It may have been deleted.",
	"找不到这次运行的记录。":                       "The record of this run was not found.",
	"数据目录必须是不含空格的完整路径。":                 "The data folder must be a full path without spaces.",
	"无法写入 micromamba 配置。":               "Could not write the micromamba configuration.",
	"无法准备示例数据。":                         "Could not prepare the demo data.",
	"无法创建临时文件夹。":                        "Could not create a temporary folder.",
	"无法创建参考资源文件夹。":                      "Could not create the reference folder.",
	"无法创建数据目录。":                         "Could not create the data folder.",
	"无法创建项目文件夹，请检查数据目录是否可写。":            "Could not create the project folder. Check that the data folder is writable.",
	"无法创建项目的 data 文件夹。":                 "Could not create the project's data folder.",
	"找不到项目文件夹。":                         "The project folder was not found.",
	"无法打开项目文件夹。":                        "Could not open the project folder.",
	"保存位置必须是完整路径。":                      "The location must be a full path.",
	"这个位置已有同名项目。":                       "Name already exists",
	"分析环境未安装，无法使用工具。":                   "The analysis environment is not installed, so the tools cannot run.",
	"请先在「首选项 → 组件」中安装 msidataset 分析环境。": "Install the msidataset analysis environment in Preferences → Components first.",
	"无法启动工具进程。":                         "Could not start the tools process.",
	"工具进程启动超时。":                         "The tools process took too long to start.",
	"工具进程意外退出。":                         "The tools process stopped unexpectedly.",
	"工具运行出错：%s":                         "The tool failed: %s",
	"请先载入数据集。":                          "Load a dataset first.",
	"未知工具 %s。":                          "Unknown tool %s.",
	"找不到这个文件。":                          "The file was not found.",
	"同一文件夹里没有同名的 .ibd 文件。":              "There is no .ibd file with the same name in that folder.",
	"已取消。":       "Cancelled.",
	"无法生成 R 代码。": "Could not build the R code.",
	"ROI 数据无效。":  "The ROI data is not valid.",
	"ROI 保存失败。":  "Could not save the ROIs.",
	"像素表读不出来。":   "The pixel table could not be read.",
	"像素表有 %d 个强度列，m/z 列表有 %d 个值，两者必须一致。请检查是否选错了 m/z 列表。": "The pixel table has %d intensity columns but the m/z list has %d values; they must match. Check that you chose the right m/z list.",
	"Shiny 应用列表读不出来。":        "The Shiny app list could not be read.",
	"Shiny 应用列表格式不对。":        "The Shiny app list is not valid.",
	"找不到 Shiny 应用 %s。":       "Shiny app %s was not found.",
	"无法创建 Shiny 应用文件夹。":      "Could not create the Shiny app folder.",
	"无法写入 Shiny 请求文件。":       "Could not write the Shiny request file.",
	"无法写入 Shiny 日志。":         "Could not write the Shiny log.",
	"无法启动 R。":                "Could not start R.",
	"这个应用正在安装或运行。":           "This app is installing or running.",
	"这个应用正在安装。":              "This app is installing.",
	"请先安装这个应用。":              "Install this app first.",
	"找不到空闲端口。":               "No free port was found.",
	"保存位置不存在。":               "The location does not exist.",
	"无法在其他位置创建项目。":           "Projects cannot be created in another location.",
	"无法记录项目位置。":              "Could not record the project location.",
	"文件保存失败。":                "Could not save the file.",
	"无法打开文件对话框。":             "Could not open the file dialog.",
	"无法移动参考资源文件。":            "Could not move the reference files.",
	"无法读取所选文件所在的文件夹。":        "Could not read the folder of the selected file.",
	"日志读不出来。":                "The log could not be read.",
	"暂不支持此系统：没有这个平台的环境锁定文件。": "This system is not supported yet: there is no environment lock file for this platform.",
	"有任务在运行，结束后才能更改数据目录。":    "A task is running. Change the data folder after it finishes.",
	"有分析正在运行，请先停止再卸载。":       "An analysis is running. Stop it before uninstalling.",
	"未知工具 %q。":               "Unknown tool %q.",
	"未知步骤 %s。":               "Unknown step %s.",
	"标注文件只有表头，没有像素。":         "The label file has a header but no pixels.",
	"标注文件打不开。":               "The label file could not be opened.",
	"标注文件是空的。":               "The label file is empty.",
	"标注文件有 %d 行，但数据有 %d 个像素，两者必须一一对应。":             "The label file has %d rows but the data has %d pixels; they must match one to one.",
	"标注文件第 %d 行与第 %d 行的坐标重复（x=%d, y=%d）。":          "Label file rows %d and %d have the same coordinates (x=%d, y=%d).",
	"标注文件第 %d 行没有区域名。":                             "Label file row %d has no region name.",
	"标注文件第 %d 行的列数不够（需要 x、y、region 三列，用制表符分隔）。":    "Label file row %d has too few columns (needs x, y, region, tab-separated).",
	"标注文件第 %d 行的坐标不是整数。":                           "Label file row %d has non-integer coordinates.",
	"标注文件读不出来。":                                    "The label file could not be read.",
	"标注文件里没有区域 %q。":                                "The label file has no region %q.",
	"步骤 %s 没有可保存的参数。":                              "Step %s has no parameters to save.",
	"没有正在进行的安装。":                                   "No installation is in progress.",
	"没有要运行的步骤。":                                    "There are no steps to run.",
	"磁盘空间不足：需要约 %s，只剩 %s。":                         "Not enough disk space: about %s needed, %s free.",
	"离子模式只能是负离子或正离子。":                              "Ion mode must be negative or positive.",
	"第 04 步参数格式不对。":                                "The step 04 parameters are malformed.",
	"第 04–06 步需要先在「首选项 → 组件」中安装参考资源。":              "Steps 04–06 need the reference pack. Install it in Preferences → Components.",
	"结果文件不是有效的 JSON。":                              "The result file is not valid JSON.",
	"结果文件名不合法。":                                    "Invalid result file name.",
	"结果文件读不出来。":                                    "The result file could not be read.",
	"结果表读不出来。":                                     "The result table could not be read.",
	"缺少与 %s.imzML 同名的 .ibd 文件，imzML 数据必须两个文件一起导入。": "The .ibd file matching %s.imzML is missing; imzML data needs both files.",
	"请先在「首选项 → 组件」中安装 msidataset 参考资源，再运行分析。":      "Install the msidataset reference pack in Preferences → Components first.",
	"请先在第 01 步添加数据。":                               "Add data in step 01 first.",
	"请选择 .imzML 文件。":                               "Choose an .imzML file.",
	"请选择参照区和对比区。":                                  "Choose the reference and comparison regions.",
	"请选择文件，而不是文件夹。":                                "Choose a file, not a folder.",
	"读取文件大小失败。":                                    "Could not read the file size.",
	"读取标注文件出错。":                                    "Error while reading the label file.",
	"运行编号不合法。":                                     "Invalid run id.",
	"运行计划格式不对。":                                    "The run plan is malformed.",
	"运行记录读不出来。":                                    "The run record could not be read.",
	"这不是 msidataset 参考资源包。":                        "This is not an msidataset reference pack.",
	"这个 Shiny 应用还没有安装。":                            "This Shiny app is not installed.",
	"这个任务已经结束了。":                                   "This task has already finished.",
	"这个参考资源包不完整（缺少负离子资源），请换一个完整的包。":                "This reference pack is incomplete (no negative-mode resources). Use a complete pack.",
	"这个工具正在安装。":                                    "This tool is being installed.",
	"这个工具正在安装，请先取消。":                               "This tool is being installed. Cancel it first.",
	"这个项目有分析正在运行，请先停止。":                            "An analysis is running in this project. Stop it first.",
	"这个项目有分析正在运行，请先停止再改参数。":                        "An analysis is running in this project. Stop it before changing parameters.",
	"这个项目正在导入数据。":                                  "This project is importing data.",
	"这个项目正在导入数据，请等导入结束。":                           "This project is importing data. Wait for the import to finish.",
	"项目名称不能为空。":                                    "The project name cannot be empty.",
	"项目文件保存失败。":                                    "Could not save the project file.",
	"项目文件夹读不出来。":                                   "The project folder could not be read.",
	"项目文件读不出来，可能已损坏。":                              "The project file could not be read. It may be damaged.",
	"项目编号不合法。":                                     "Invalid project id.",
	"需要先安装 Xcode 命令行工具：打开「终端」运行 xcode-select --install，装好后再点安装。":    "Install the Xcode Command Line Tools first: open Terminal, run xcode-select --install, then click Install again.",
	"下载参考资源需要 Hugging Face token：请在首选项「数据与存储」里填写，或选择本地文件。":          "Downloading the reference pack needs a Hugging Face token. Enter it in Preferences → Data and storage, or choose a local file.",
	"Hugging Face 拒绝了下载：这个 token 没有参考资源仓库的读权限，请换一个 token 或联系仓库管理员。": "Hugging Face refused the download: this token cannot read the reference repo. Use another token or ask the repo admin.",
	"下载地址上没有这个参考资源包，请检查首选项里的地址。":                                    "There is no reference pack at this address. Check the address in Preferences.",
	"Hugging Face 不认这个 token，请检查是否复制完整、是否已被删除。":                     "Hugging Face rejected this token. Check that it was copied in full and has not been deleted.",
	"连不上 Hugging Face，无法验证 token，请检查网络后重试。":                         "Could not reach Hugging Face to check the token. Check the network and try again.",
	"首选项保存失败。":                  "Could not save the preferences.",
	"参考资源下载失败，请检查网络后重试。":        "The reference pack download failed. Check the network and try again.",
	"参考资源包解压失败，文件可能已损坏。":        "The reference pack could not be extracted. The file may be damaged.",
	"参考资源校验失败。":                 "The reference pack failed verification.",
	"参考资源校验失败：有文件与清单不一致，请重新下载。": "The reference pack failed verification: some files do not match the manifest. Download it again.",
	// step 02 regions (internal/regions, app_regions.go)
	"数据里没有找到像素坐标。":            "No pixel coordinates were found in the data.",
	"数据坐标范围太大，无法建立像素网格。":      "The data coordinates span too large an area to build a pixel grid.",
	"数据文件打不开。":                "The data file could not be opened.",
	"数据文件读不出来。":               "The data file could not be read.",
	"imzML 第 %d 个谱的像素坐标读不出来。": "The pixel position of spectrum %d in the imzML could not be read.",
	"像素表第 %d 行的 x、y 不是整数。":    "Row %d of the pixel table has non-integer x, y.",
	"找不到项目的数据文件。":             "The project's data file is missing.",
	"标签表缺少列：%s。第一行应是列名 x、y、label（或 region），用制表符、逗号或分号分隔。": "The label table is missing columns: %s. The first line must name the columns x, y and label (or region), separated by tabs, commas or semicolons.",
	"标签表第 %d 行的列数不够（需要 x、y、label 三列）。":                    "Row %d of the label table has too few columns (needs x, y, label).",
	"%d 个坐标不在数据中（例如 x=%d, y=%d）；数据的 x 为 %d–%d，y 为 %d–%d。": "%d coordinates are not in the data (for example x=%d, y=%d); the data spans x %d–%d, y %d–%d.",
	"标签表里没有区域名（全部是 unassigned）。":                          "The label table has no region names (every row is unassigned).",
	"标签图读不出来，请使用 PNG 或 TIFF。":                             "The label image could not be read. Use a PNG or TIFF.",
	"标签图 %d×%d，数据 %d×%d；两者必须一样大（数据坐标的外接矩形）。":              "The label image is %d×%d and the data is %d×%d; they must be the same size (the bounding box of the data coordinates).",
	"标签图里的不同取值超过 %d 个，不像标签图。":                             "The label image has more than %d different values; it does not look like a label image.",
	"标签图在数据像素上全是 0（未分配）。":                                 "The label image is 0 (unassigned) at every data pixel.",
	"分割结果的网格 %d×%d 与数据 %d×%d 不一致，请重新运行分割。":                "The segmentation grid (%d×%d) does not match the data (%d×%d). Run the segmentation again.",
	"分割结果格式不对。":                      "The segmentation result is malformed.",
	"区域名不能为空。":                       "The region name cannot be empty.",
	"%q 是保留名（未分配的像素），请换一个名字。":        "%q is reserved for unassigned pixels. Choose another name.",
	"区域名不能包含制表符或换行。":                 "Region names cannot contain tabs or line breaks.",
	"第 %d 个编辑：没有名为 %q 的区域。":          "Edit %d: there is no region %q.",
	"第 %d 个编辑：区域 %q 出现了两次。":          "Edit %d: region %q appears twice.",
	"已有名为 %q 的区域；要把两个区域合成一个，请用“合并”。": "A region named %q already exists. To combine two regions, use Merge.",
	"重命名只针对一个区域。":                    "Rename works on one region.",
	"合并至少需要两个区域。":                    "Merge needs at least two regions.",
	"未知的区域编辑 %s。":                    "Unknown region edit %s.",
	"未知的区域定义方式 %s。":                  "Unknown region method %s.",
	"还没有区域，无法编辑。":                    "There are no regions to edit yet.",
	"区域文件写入失败。":                      "Could not write the region files.",
	"区域文件读不出来。":                      "The region files could not be read.",
	"工具页正在运行工具，请等它结束。":               "A tool is running on the Tools page. Wait for it to finish.",
	"工具页还没有载入数据集。":                   "No dataset is loaded in Tools.",
	"工具页的数据集与这个项目的数据不是同一个文件。":        "The dataset in Tools is not the same file as this project's data.",
	"分割参数格式不对。":                      "The segmentation parameters are malformed.",

	// results export (app_export.go)
	"没有选择要导出的内容。": "Nothing was chosen to export.",
	"无法创建导出文件夹。":  "Could not create the export folder.",
	"导出已结束或已取消。":  "The export has ended or was cancelled.",
	"图表导出失败。":     "The figure could not be exported.",
	"导出已取消。":      "Export cancelled.",
	"导出失败。":       "Export failed.",
	"找不到导出的文件。":   "The exported file was not found.",
	"无法打开文件夹。":    "Could not open the folder.",
	"PDF 生成失败。":   "Could not make the PDF.",
}

type tmpl struct {
	re *regexp.Regexp
	en string
}

var (
	tmplOnce sync.Once
	tmpls    []tmpl
	verbRe   = regexp.MustCompile(`%[sdq]`)
)

func buildTemplates() {
	for zh, e := range en {
		if !verbRe.MatchString(zh) {
			continue
		}
		parts := verbRe.Split(zh, -1)
		verbs := verbRe.FindAllString(zh, -1)
		var b strings.Builder
		b.WriteString("^")
		for i, p := range parts {
			b.WriteString(regexp.QuoteMeta(p))
			if i < len(verbs) {
				switch verbs[i] {
				case "%d":
					b.WriteString(`(-?\d+)`)
				case "%q":
					b.WriteString(`("(?:[^"\\]|\\.)*")`)
				default:
					b.WriteString(`(.*?)`)
				}
			}
		}
		b.WriteString("$")
		tmpls = append(tmpls, tmpl{regexp.MustCompile(b.String()), verbRe.ReplaceAllString(e, "%s")})
	}
}

// English returns the English version of a Chinese message, or "" if unknown.
func English(msg string) string {
	if e, ok := en[msg]; ok {
		return e
	}
	tmplOnce.Do(buildTemplates)
	for _, t := range tmpls {
		if m := t.re.FindStringSubmatch(msg); m != nil {
			args := make([]any, len(m)-1)
			for i, s := range m[1:] {
				args[i] = s
			}
			return fmt.Sprintf(t.en, args...)
		}
	}
	return ""
}
