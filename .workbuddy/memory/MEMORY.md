# 项目长期约定 — gzh-layout（漫画/公众号排版工具）

> 主文件只留**跨域红线一句话**，细节按需读专题（`topics/`）：
> - `asset-pipeline.md` — 提取→归属→确认落库→绑定回填／`origin` 豁免(§7.7)／机位图(§7.8)／人物版式(§7.9)／缺图门禁(§7.10)／fixedTraits(§7.11)／气质矩阵(§7.16)／资产提示词拼装与版式(§7.18)／字段化资产(§7.19)／生图配置按类型分开(§7.21)
> - `binding.md` — 绑定身份与多状态／绑定审计与一键补绑／描述写入后同步
> - `ref-manifest.md` — 参考图清单与图号／有效参考图／成图口径／refUsage／资产配色
> - `panel-prompt.md` — 画面描述管线／结构名与排版／knownField 契约／气泡与情绪背景／引导线禁令／POV 拆格／背景与群众／文字零遗漏
> - `annotation.md` — 单图调整的标注/框选：发送形态取舍（合成副本≠烧录原图）／坐标零换算（backstore=原图像素）／逐条评论／对象引用栈撤销／失效规则
> - `multi-prompt.md` — 候选条数据模型／图号重算／写入路径／右栏排布
> - `formats.md` — Markdown v5 输出／长篇分镜格式／模板约定／禁止项落点／叙事连贯与钩子
> - `llm-layer.md` — LLM 调用层／请求传输层／测试连接
> - `local-debug.md` — 本机调试环境／工程校验三件套／工具坑
> - `cleanup.md` — 项目数据清理／引用完整性
> - `storage.md` — 存储分区／图片外置／写放大／瞬时状态归属渲染层
> - `ui.md` — 滚动与弹窗层级／按钮尺寸与 Toast／资产三子 tab／图片墙叠牌与瀑布流／生图工作台两栏(flex)／缩略图口径
> - `prompt-studio.md` — 提示词工作台：阻断式前置禁令／需求报告口径闭环／**busy 只能锁按钮不能锁打字**／版本与评分／**本地校验与交付门禁已下线（底部只显示字数）**／e2e 回归
> - `export-publish.md` — 长篇导出发布页：**三层结构（画布底 → 图片 → 水印页码）**／四个页签内编辑画布与图片（选中即拖·缩放上限按外接盒·描边用 box-shadow）／投影用剪影法／文字换行靠 `resolveTextBlock` 单一口径（textarea + `wrapLines`）／**字宽按字体实测表**（`advances`，旧的 `widthFactor` 单一系数会把数字算窄 6em → 框不住字）／无「看最终成图」（取消选中即最终观感，`deselect` 翻图不重选）／平铺用中心虚拟框可选中可旋转／拖动按整数吸附 `snapToStep`／按章节导出与按章节存设置／设置只存不执行／**方案下拉列状态不列动作**（切章节默认「本章自定义」，选回自定义要还原 `customBackup` 底稿，改一个参数自动回落，比对靠键序无关且跳过 `id` 的 `settingsSignature`，e2e 覆盖）／同一段 SVG 两处用／多图层文字（字体·描边·阴影·背景各带透明度）／页码按选中顺序／暗部纹理与物理清洗／**画面原样但要脱敏 = 只动编码层+元数据层**（`invisible`/`strong` 两档由参数反推不落库；噪声 0.08 不旋转不改尺寸、quality ±2、progressive 随机 15%、EXIF 补曝光组到 ~520B）／EXIF 与文件时间同源

## 跨域红线

- **UI**：能滚三件套 = 父链 `min-h-0` + `flex-1` + `overflow-y-auto`；弹窗 `fixed inset-0` + Teleport 到 body；极简风、圆角 4px、大图 `object-contain`。⚠️ Tailwind `group`/`peer` 被 purge 不可用，hover 显形写 scoped CSS。🔴 `computed` 返回对象时禁止对其属性 `v-model`（setter 永不触发→编辑静默丢失），用 `reactive` 草稿或显式 setter。🔴 **弹窗底色不能用 `bg-app-bg`**：它是 `backgroundImage`（`--bg-app` 暗色是渐变），浅色下等于透明，必须写实色（scoped `.xxx{background:#fff}` + `html.dark .xxx{background:#0f172a}`）。🔴 **Electron 内禁止 `window.confirm`/`alert`**：原生同步阻塞弹窗关闭后会丢窗口键盘焦点，表现为「输入框点得进去却打不了字」；覆盖/删除/重跑确认一律走 `ConfirmDialog`，层级必须高于触发它的弹窗（导入弹窗 z-[140] → 确认 z-[150]），有 `tests/features/noNativeConfirm.test.ts` 静态守卫。
- **单图调整（fabric 画布）**：canvas 读图**必须**过 `toCanvasSafeImageUrl`（`services/imageClipboard.ts`）—— `app-image://` 是私有协议，直接 `drawImage` 会标脏画布，`toDataURL` 直接抛 SecurityError。fabric 只走动态 import（vite `manualChunks` → `image-editor` 块），建画布时关掉 `enableRetinaScaling`，否则「保存的副本」会被悄悄放大一倍。撤销快照**只序列化 objects**、恢复后重贴背景图；画布草稿只活渲染层，只有「保存为副本」才写一次库（`patchArtworkInMemory` + `upsertArtwork`）。
- **章节阶段只升不降**：写 `node.stage` 前必须过 `utils/chapterStage.ts` 算目标值。
- **`origin` 豁免重建**：非提取产出（程序补建的状态）必须过 `applyCandidatesToAsset`／`selectDroppedVariants`／`storyboardService.defaultVariant` 三处，否则静默删状态与已出的图。
- **绑定**：身份键 `(assetId ?? 归一名) :: (visualVersionId ?? '')`；文本是唯一事实来源；写库统一 `applyBindingFix`；扫描口径 `bindingScanPrompt(artwork?)`；写描述必走 `syncBindingsAfterPromptWrite`。缺图门禁由 `services/panelRefReadiness.ts` 补齐，生图前只提示不拦截。
- **参考图清单一律运行时现算**，绝不写进提示词正文或版式（图号会随增删图位移）；图号顺序必须与取图数组同序。分镜与资产的 refUsage 模板两套不可混用；资产侧图号说明只有「共用属性图号行」与「用户手写参考描述」两条路，别再补第三套。拼进最终提示词的每段标题带【】（`assetSectionTitles.ts`），图号行不套。
- **中断恢复**：每个「先落 running 再回写」的环节都要有 recover，否则运行标记永久锁死界面。
- **持久化**：项目根走 `mutateProject`，`longProjectData` 走 `mutateLongProjectData`；一次操作只写一次库，编辑框禁止 `@input` 直连写库；设置在 `comic-settings.json`、项目在 `comic-gen.json`。图片存 `app-image://` 引用，新增图片字段必须进 `IMAGE_FIELD_KINDS`；瞬时状态归渲染层不落库。
- **时间戳**：判断「内容变过」只能用 `createdAt`，`updatedAt` 会被各种修复推高。
- **模板与解析**：改规则三处同改（正文／格式段硬约束／description）+ 补测试；「改了没效果」先查存量自定义模板（让用户填入推荐模板），别先怀疑落盘。解析契约骨架不动，新字段名会变成台词。三层提示词别混：分镜文本 → 画面描述（纯净层）→ 最终提示词（生图那刻拼、不落库）。
- **画面描述**：多格页用悬浮散格不是条带；不画引导线；看东西拆两个视角（拆不拆格归 storyboard）；无场景格补写实背景、群众只用群体词且不起名号；台词旁白一条不少一字不改；禁止项写进正向版式声明，不做固定尾段。
- **genPrompts**：读走 `resolveActiveGenSlot`，写走 `buildOverwriteActiveSlotPatch`，只写 `imagePrompt` 是假写入。
- **并发生图**：批量生图并行（**分镜／资产／短篇三处共用**项目级 `ImageGenConfig.concurrency`，缺省 15、上限 20，入口在「绘图配置」抽屉的「批量并发数」）；批量目标必须**先快照**（`genTargets` 依赖 genStatus／generatedImageIds，出图中会缩水）；落库靠 `mutateLongProjectData` 串行队列 + 同轮 `queueMicrotask` 合批，禁止在并发任务里整体写 `project`；结果补丁必须按**最新** variant 重拼（并发快照拼数组会丢图）；「生图中」只看渲染层 `runningPanelIds`／`genBusyIds`；取消语义 = 不再发新请求、在跑的跑完。
- **导出水印/页码**：预览与导出**共用同一段 SVG**（`buildExportOverlaySvg`），改一边就是改两边；SVG 里 `font-family` 必须单引号包（双引号包双引号会让 librsvg 解析崩）；尺寸一律按图片宽度百分比；`spoofTime` 的 EXIF 与 `fs.utimesSync` 必须同源，否则相册按时间排序会乱；`exportSettings` 落库**不动 `updatedAt`**（改水印不是改内容）。设置**按章节**存（`exportSettingsByChapter`），项目级只当新章节默认值；`resolveTextGeometry` **返回文字块中心**并按旋转后外接盒夹进图内（拖动/命中框/SVG 三处同源），吸附只留正中心。画布上贴纸式操作：选中态 = 「当前页签的当前层」+`selVisible`（不另存 kind/index，否则框与参数会错位）；四角手柄**只改 `fontSizePct`**（等比靠字号线性，不用另存 scale），且必须按「可用半宽 ÷ 外接盒半宽」夹上限，否则一放大就被夹回中间；命中要**反旋转**指针到文字块局部坐标；选中框 = **墨迹盒 + `layerVisualPadding`**（`textInkWidth` 补估宽、`textInkHeight` 去行高留白，四边留白才一致；用 `block.height` 会让上下比左右松）；**估宽必须按字体实测字宽表**（雅黑数字 0.586em，`1` 不是 0.3em，否则长数字水印的框比字窄），**框、夹边、SVG 底衬矩形必须用同一个盒子**（`resolveTextGeometry(..., rotation, padding)`）；`selStyle` 再按屏幕像素 `clampCenter` 兜一道；画布上下留 `HANDLE_ROOM`；**Delete 只在画布已选中该层时才生效**（否则删的是「当前页签的层」，用户不知道删了谁），Backspace 不删层；**图层允许删到 0 层**（0 层 = 不画，语义同开关；`normalizeLongExportSettings` 遇到空数组必须原样保留，否则「删了重进又出现」）。导出方案存在项目级 `exportPresets`（跨章节共享），套用时保留当前 `namePrefix`。**画布背景（v3）**：三层 = 画布底 → 图片 → 水印页码，🔴 **启用后输出尺寸 = 画布尺寸**，水印字号/百分比/夹边/`buildExportOverlaySvg` 的 `size` 全部改用画布（预览里统一走 `canvasSize` computed，别再混 `natural`）；尺寸算法只有 `resolveCanvasLayout` 一处（原图长边为基准、图片 contain×scale、offsetY 先夹中心），主进程与前端共用；合成顺序 图片 resize → 纹理 → 圆角(`dest-in` 遮罩) → 底色 `create` → 投影(`sharp.blur`) → 水印 SVG → 清洗，微旋转补边用画布底色；画布 `stage` **不能加 `overflow-hidden`**（贴顶层旋转手柄会被裁）。
