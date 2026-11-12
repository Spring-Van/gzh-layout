# 长篇「导出发布」页（按章导出 + 画布/图片编辑 + 多层水印 / 页码 / 纹理 / 物理清洗）

> 入口：分镜页「导出发布」→ `/comic/long-export/:projectId`（与短篇同款整页跳转，不再循环调下载）。
> 核心原则：**一次只导一章**；**设置随便改，图片一张都不处理**；只有点「开始导出」才真正渲染写盘。

## 0. 三层结构（v4：画布内可直接编辑图片）

从下往上：**画布底色 → 图片（可缩放/偏移/圆角/投影）→ 水印页码**。

- 🔴 **上下留白比左右大是几何必然，不是 bug**：等比缩放时留白按画布宽/高各自算，3:4 画布的上下留白 = 左右 × 4/3（1086×1448 + 缩放 92% → 左右 43.4px、上下 57.9px）。同比例的图想四边等宽只能**变形**（2.1%）或**裁边**（左右各 1%），数学上无解；用户已确认这是正常现象，保留 `imageScale` 语义，不要再改成「边距模型」。
- `settings.canvas`（`LongExportCanvas`）：`ratio`（original / 3:4 / 4:3 / 1:1 / 9:16 / 16:9）、`color`、`imageScale 0.3~1`、`offsetX/offsetY -0.4~0.4`、`rotation -180~180`、`radiusPct`、投影三件套、`border + borderColor + borderWidthPct`。版本 `version = 4`。
- 🔴 **启用后输出尺寸 = 画布尺寸**，水印/页码的字号与百分比、预览里的夹边与吸附、`buildExportOverlaySvg` 的 `size` 全部改用画布尺寸（不是原图）。预览里靠 `canvasSize` computed 一处统管，别再混用 `natural`。
- `resolveCanvasLayout(srcW, srcH, canvas)` 是唯一算法（纯函数，主进程也 import）：
  - 输出尺寸以**原图长边**为基准（比例窄按高定、宽按宽定），保证图片 100% 时至少一个方向铺满且**不放大像素**。
  - 图片 `contain × imageScale`：任何比例都不裁画面，只留底色。
  - `offsetY` 先把中心夹进画布再取整 —— 拉满也不会让图片一半跑出去。
  - 未启用时 `imageScale` 强制为 1（没有底色，缩小只会露出「无」）。
- 合成顺序（`comic-export-render.ts`）：图片先 resize 到画布内的矩形（**再压纹理**，周期按宽度千分比所以视觉一致，且比「大图逐像素算完再缩」快一个数量级）→ 圆角（SVG 圆角矩形 + `dest-in` 遮罩，`dest-in` 而不是叠底色，圆角外才是真透明）→ 描边（画一个「图宽+2×描边」的圆角矩形当相框，外圆角 = 内圆角 + 描边宽，图片叠在正中）→ 旋转（`.rotate(angle, {background: 全透明})`，输出是外接盒）→ 放到画布坐标（`placeOnCanvas`，后续都按 top/left=0 合成）→ 底色 `create` → 投影（**剪影法**：黑底 alpha=浓度 + 图片 alpha 做 `dest-in` → 纯黑剪影 → `blur` → 竖直平移）→ 叠 SVG 水印 → 清洗。
- 🔴 投影**必须**用剪影法。旧的「按 rect 画圆角矩形 SVG 再 blur」在图片旋转 45° 时影子还是直角方块，加描边后影子比图片还小一圈 —— 一眼假。`shiftVertically` 负责 ±偏移（负偏移先裁顶部再补透明，保持画布尺寸）。
- 微旋转补边用**画布底色**（原来是白色）：加了底色后白边会露馅。未启用画布时仍用白色。
- 预览层不渲染时用 CSS 拼同三层（`canvasBackground` + `imageStyle` 的 left/top/width/height + `borderRadius` + `boxShadow`）；CSS 的 blur-radius ≈ `2 × sigma`，与 sharp 的 `blur(sigma)` 对齐观感。
- 🔴 画布 `stage` **不能加 `overflow-hidden`**：贴顶图层的旋转手柄在框外 30px，会被裁掉（这就是 `HANDLE_ROOM` 存在的原因）。图片与阴影本来就在画布内，不需要裁。

## 0.5 画布内编辑图片（v4：四个页签 + 选中即改）

预览弹窗右栏从「水印 / 页码」扩成 **画布 / 图片 / 水印 / 页码**，画布参数不再在外层 326px 面板上重复一份（外层只剩开关 + 「画布」「图片」两个入口 + 一行摘要）。

- **选中态 = 当前页签**（延续老口径，不另存 kind/index）：`focus='image'` 时画图片框，`focus` 是水印/页码时画文字框，`focus='canvas'` 无框。`selVisible` 只表示「画布上要不要显示框」，点空白 = false。
- **命中优先级：文字 > 图片 > 空白**。水印压在图上时点它选中的是水印，不会误选图片；文字盒与图片盒都反旋转到局部坐标再比。
- 图片的手柄行为与文字层完全同构：拖四角只改 `imageScale`（等比）、顶部圆点改 `rotation`（15° 吸附）、框内拖动改 `offsetX/offsetY`、方向键微调。图片框尺寸用 `layout.bounds`（**含描边**）。
- 🔴 **画布未启用时图片不可编辑**：用户口径「不启用就是图片本身，加水印和页码就行了」。图片页签只显示引导 + 「开启画布背景」按钮（点了顺手把框亮出来）。
- 🔴 缩放上限必须用 `maxCanvasImageScale()`：`resolveCanvasLayout` 内部会按旋转后外接盒把越界部分压回去，拖角时若只夹 1，会出现「拖了但大小不变」的卡顿感。上限 = `min(1, 画布宽/外接盒宽, 画布高/外接盒高)`。
- 🔴 拖动图片时**不夹 offset**（显示由 layout 按外接盒按住，才跟手），松手在 `onPointerUp` 用 `clampImageOffset()` 写回合法值一次，否则下次拖动会从越界位置起算。
- 🔴 有 `renderedUrl`（开了纹理 / 看最终成图）时，拖图片那几帧要退回 CSS 层（`imageEditing` 标记）：否则拖动期间画面纹丝不动、只有框在动。
- 旋转 + 描边都会撑大外接盒，`resolveCanvasLayout` 里用 `framed = 1 + 2 × borderPct` 一次乘进尺寸再算 `room`（只缩不放），不需要迭代。
- 前端图片层用 `transform: rotate()` + `box-shadow: 0 0 0 Npx` 画描边：`box-shadow` 不占布局，图片矩形与几何完全一致；用 `border` 会把元素撑大 2N，和命中框错位。
- 画布参数也要进「需要重渲染」的 watch 列表：开纹理时 `renderedUrl` 是主进程按画布合成好的整张底图，比例/旋转/描边变了那张图就过期了。

## 1. 数据与设置（v4：按章节 + 按层 + 画布/图片）

- 成图来源与分镜页同口径：`nodes(type=chapter, order)` → 本章 `storyboardRuns` 里 `status==='completed'` 且 `updatedAt` 最大的一条 → `panels(order)` → `panelArtworks[panelId].selectedImageId`。**只认已采纳那张**，不取最新候选。
- 导出**按章节**：顶部章节条切换，左网格只显示当前章，页码每章从 `startAt` 重新数。
- 设置按章节存：`ComicProject.exportSettingsByChapter[chapterId]`；项目级 `exportSettings` 只当「新章节默认值」（= 上一章最后用的那套）。读写走 `comic:db:get/saveExportSettings(projectId, settings, chapterId)`，**不 touch `updatedAt`**（改水印不是改内容）。
- `LongExportSettings.version = 4`：`watermark.layers[]` / `pageNumber.layers[]` 代替 v1 的根字段，`canvas` 为 v3 新增、v4 补 `offsetX/rotation/border*`（老 v2 数据读出来由 `normalizeLongExportSettings` 自动补默认值，不需要迁移分支）。`normalizeLongExportSettings` 负责 v1→v2 迁移：**只看有没有 `layers` 数组**，没有就按老数据把根字段当成一层，缺的字段用**对应类型**的默认层补（页码层的默认外观与水印层不同，别混用 fallback）。
- 前端 `reactive` 单份设置，表单与预览共享同一对象；deep watch 防抖 700ms 落库，`onBeforeUnmount` 补存一次。`hydrated` 要等 `await nextTick()` 再置 true，否则 `Object.assign` 触发的 watch 会把刚读出来的设置原样写回一次；切章节期间用 `switching` 标志压住写盘。

## 2. 预览与导出必须像素级一致

- 水印/页码几何抽成纯函数（`utils/longExport.ts`）：`resolveTextGeometry` + `buildOverlaySvg`。
- **同一段 SVG 字符串两处用**：前端预览当 `<img>` 叠层、主进程 `sharp.composite()` 栅格化。改一边等于两边一起改。
- 🔴 SVG 属性里的 `font-family` 必须用**单引号**包：`font-family='${stack}'`。用 `JSON.stringify` 会生成双引号包双引号，librsvg 直接报 `Opening and ending tag mismatch`。
- 绘制顺序固定 **底衬 → 阴影 → 描边 → 填充**：SVG 的 stroke 以轮廓为中线向两侧展开，描边若画在填充之上会把字压瘦；先描边（`fill=none`）后填充，留在外面的半圈正好是轮廓。
- 阴影不用 `filter`（librsvg 支持看版本）：`blur<=0.5` 时是纯偏移副本；有模糊时叠 3 层由粗到细的同色描边近似柔边。
- 所有尺寸按**图片宽度百分比**（`fontSizePct / marginXPct / bgPaddingPct / tileGapPct / strokeWidthPct / shadowOffsetPct`）：同批成图分辨率不一致，绝对值会大小不一。
- 字体走 `EXPORT_FONT_OPTIONS`（微软雅黑/黑体/宋体/楷体/仿宋/衬线/等宽），**两处都要能命中**：浏览器与 librsvg 都查系统字体。每项带 `widthFactor` 用于字宽估算（`measureTextBlock(lines, fontSize, bold, factor)`），否则底衬色块会明显窄一截。
- 预览用固定种子（`seed: 20261110`）→ 反复拖水印看到的纹理不闪；导出才用 `Date.now()`，重跑得到另一套时间/文件名。

## 3. 页码只按「选中顺序」自增

- `pageNumberMap` 基于 `selectedRows`（不是 `rows`）：取消勾选的那张不占号，后面自动补上；每章都从 `startAt` 重新数（按章导出）。
- 模板支持 `{n}` / `{total}`；模板里没有 `{n}` 时把页码补在后面（`formatPageNumber`）。
- 网格角标：选中显示 `P{n}`，未选显示「未选」并清空页码。

## 3.1 图层与拖动

- 水印/页码各有 `layers[]`，右栏顶部「图层 1 2 3 + 新增 + 复制 + 删除」，最多 8 层。🔴 **允许删到 0 层**：曾经写成「至少留 1 层」，结果只有一层水印时怎么按都删不掉（按钮 disabled + `removeLayer` 里 `length < 2 return`），用户口径就是「选中了但删不掉」。0 层 = 不画水印，语义与开关一致（开关管整组）。删光后 `normalizeLongExportSettings` **必须保留空数组**（`Array.isArray(raw) && !raw.length → []`），否则「删了重进又出现」；右栏显示「无 / 点 + 新建一层」，`hintText` 也要说清是图层被删光而不是未启用。
- 复制 = 深拷贝 + 新 id + 位置右移 12%/下移 60% 一个文字块并切成 `mode:'free'`，复制出来立刻能拖。
- 🔴 `resolveTextGeometry` **返回文字块中心**（不是左右边界），并在返回前用**旋转后的外接盒**（`rotatedBoxSize`）把中心夹进 `[half, size-half]`；盒子比图还大时居中。拖动、DOM 命中框、SVG 三处都用它，才不可能一边在图内一边在图外。
- 吸附**只保留图片正中心的 X/Y 两条中线**（用户口径：辅助线只留中间正中心）；拖到中心附近才出参考线，其余位置自由。
- 图片层拖动同样吸中心：走 `snapImageOffset`，**判 `offsetX/offsetY` 而不是判矩形** —— 旋转绕图片中心、外接盒中心恒等于图片中心，所以转 45° 也吸得上。指针阈值 8 屏幕像素（`8 / scale / 画布尺寸`），方向键阈值半步长（`amount/2`，否则永远差半格到不了 0）。吸附只归零命中的那条轴，另一条跟手走。松手仍走 `clampImageOffset` 收口。
- 🔴 右栏页签用 `v-if / v-else-if` 链，**最后一段绝不能写 `v-else` 兜底**：页码那块曾用 `v-else`，结果「画布 / 图片」页签下也显示页码模板与起始/步长（用户直接看到串味）。
- 命中顺序：当前页签优先、同组内倒序（后画的在上层）。
- 🆕 **平铺水印也要能选中 / 旋转**：`layerBox` 对平铺不再返回 null，而是给一个**画布中心的虚拟框**（尺寸 = 第一层文字块，最多画布 50%×40%），拖圆点旋转（所有块一起转）、拖四角改字号都生效；平移没有意义（位置由网格步进决定），所以平铺命中时**不进入 `move-text`**。命中判定分两步：先正常遍历图层（页码在平铺之上，点页码仍选页码），没命中再拿平铺兜底 —— 平铺铺满整张，点哪儿都该选中。平铺只用第 1 层，`layerBox(index>0)` 直接返回 null，否则点中心会选中一个不参与渲染的隐藏层。
- 🆕 **拖动整数吸附**（`snapToStep(value, step, threshold)`）：所有参数都是百分比，想设 7% 却得到 6.94% 很难受。离整数一步之内（字号 `±0.28`、缩放/位置 `±0.4%`）磁吸到整数，其余位置保持连续 —— 手感是「经过整数咔哒一下」，不是只能按格跳。角度走 `snapAngle`：15°（阈值 2.5°）→ 5°（1.2°）→ 1° 三级。🔴 吸附后**必须再夹一次边界**（`clampCenter` / `maxFontSizePct` / `maxCanvasImageScale`），否则贴边处 99% 会被吸到框外出半个框、松手瞬间跳一下。返回值按 step 的小数位收口并把 `-0` 收成 `0`。

## 3.2 画布上的贴纸式操作

- 点一下就选中并直接可拖（不是「先选中、再拖」两步）；点空白取消选中但**不动任何设置**。
- 四角手柄 = 等比缩放，只改 `fontSizePct`（文字块宽高都与字号线性，改字号就是严格等比，不需要另存 scale）。上限由 `maxFontSizePct` 算：中心固定时「可用半宽 ÷ 当前外接盒半宽」就是还能放大几倍。**不夹住的话一放大就被 `resolveTextGeometry` 顶回中间**，手感像拖不动。
- 顶部圆点 = 绕中心旋转，15° 吸附（差值 <2.5° 才吸），角度归一到 ±180。
- 🔴 命中判定必须把指针**反旋转**回文字块局部坐标（`hitBox`）再比：斜 14° 的长条水印，按 AABB 判会「点旁边空白也中」。
- 🔴 选中态**不另存 `{kind,index}`**：它就是「当前页签的当前层」+ 一个 `selVisible` 开关。框随之跟随，不可能出现「框住第 1 层、参数在改第 2 层」。
- 画布上下各留 34px（`HANDLE_ROOM`）：竖版页会撑满容器高度，不留余量时贴顶那层的旋转手柄会被父级 `overflow-hidden` 裁掉，用户以为没这个功能。
- 🔴 选中框 = **墨迹盒 + 绘制外扩**，四边留白一致：
  - 底：`textInkWidth(blockW)` / `textInkHeight(行数, fontSize, lineHeight)`。**不能用 `block.height`**：文字块高 = 行高 1.32em × 行数，首末行各留 0.16em 空气，框会「上下比左右松」（用户一眼就看出来）。`EXPORT_INK_RATIO = 0.92` → 上下留白 = 内距 + 0.025em，正好「以左右为准加一点点」。
  - 宽：估算 `estimateTextWidth` 对 CJK 准、**对宽符号（© ® ★）算窄**（`© 作者名` 实测 3.93em、估算 3.82em），框会切进字形。`textInkWidth` 补 0.08em（左右各 0.04em）。
  - 外扩 = `max(底衬内距, 0.1em)` + 描边半宽 + 阴影（offset + blur×0.5）；没开底衬也给 0.1em 呼吸空间，否则框贴着字形。
  - 开底衬时框随 `bgPaddingPct` 长大：框与底衬矩形**必须是同一个盒子**（都走 inkW/inkH + pad，`y = 中心 - inkH/2 - pad`，不能按 baseline 倒推）。
  - 🔴 **夹边与框必须用同一个 padding/墨迹盒**：`resolveTextGeometry(..., rotation, padding)`。只按文字块夹 → 贴边时底衬被图边切掉一半，而框「看起来」是贴边的（用户报的「超出图片一点」就是它）。
- 夹取后再做一道**屏幕像素兜底**（`selStyle` 用 `clampCenter(center*s, rotatedBoxSize*scale, 显示尺寸)`）：字号极小时的 12px 下限、以及旋转外接盒的亚像素，都不许让框露到画外。
- 手柄 7px 圆形 + 1px `rgba(34,211,238,.6)` 边框 + 极淡投影：压在漫画页上不抢戏（之前 10px 方块 + 实色边框太重）。字号极小时框给 12px 下限（换算成原图像素），免得四个手柄叠在一起。
- 画布底色**跟随主题**：弹窗 surface 上盖 `bg-black/30`（浅色=浅灰、暗色=深灰），与单图调整 `PanelImageAdjustModal` 同一套做法。顶栏/底栏/按钮一律 `text-text-*` + `--border-subtle`，**不能用 `text-white/*`** —— 浅底上白字直接消失。
- 窄栏数字框统一 `.xp-input-sm`（20px 高、10px 字、`w-11`）+ 隐藏 `::-webkit-inner-spin-button`：44px 宽再带上下箭头，数字就挤没了。label 用 `shrink-0 + whitespace-nowrap` 包一层 `<span>`，否则 `w-full` 的 input 会把中文标签挤到第二行。
- 键盘：方向键微调（0.4%，Shift 2%）、Esc 取消选中；**焦点在 INPUT/TEXTAREA/SELECT 时一律不抢键**。
- 🔴 **Delete 只在画布上已选中该层时才删**（`selBox` 或 `currentLayer` 为 null 直接 return），Backspace 一律不删层。之前没这个门槛：打开弹窗、什么都没点，按一下 Delete 就把「当前页签的层」删了 —— 用户根本不知道删的是哪一层（默认第一层，往往正是刚加的水印）。删除的明确入口是图层行右侧的垃圾桶（`!currentLayer` 时才禁用，不是按层数判）。
- 缩放/旋转时框下方出一个数值药丸（字号 % / 角度），松手后再停 900ms 才消失 —— 松手瞬间才敢确认「是不是要这么大」。

## 3.1.1 文字换行（手动 + 自动折行）

- 🔴 输入框必须是 **`<textarea>`**：原来用 `<input>` 单行，回车根本打不进去，「不能换行」说的就是这个。水印 `rows=2`、`maxlength=200`；页码模板同样换成 textarea（可以两行「第{n}页 / 第x话」）。
- 渲染层 `toLines` **保留中间空行**（`\n\n` = 空一行分段），只裁末尾空行；以前 `filter` 掉所有空行，用户按两次回车发现没用。
- `wrapLines(lines, fontSize, bold, font, maxWidth)`（第 4 参数是字体 id / 字体对象，见 §3.1.2）：**超长单行自动折行**，中文/符号逐字断、拉丁字母数字连成词（不把 Chapter 劈成 Chapt/er），单个词比整行还宽时独占一行（宁可溢出也不切词）。
- 🔴 **`resolveTextBlock(layer, text, canvasWidth)` 是唯一口径**：返回 `lines`（已折行）/ `inkWidth` / `inkHeight` / `padding` / `width` / `height` / `wrapped`。预览的 `layerBox`、拖角上限 `maxFontSizePct`、导出 SVG 的 `layerToOverlay` 三处**全调它**。以前各自 `measureTextBlock(text.split('\n'))`，一引入折行就会出现「框两行、字一行」。
- 可折行宽度 = `画布宽 - 2 × (外扩 + 画布宽 1%)`：保证折行后整块（含底衬）仍然 ≤ 画布宽，这才是「输入超长文字后选中框不再顶出图片」的根治。用户报的「框左右超出」有两个来源：单行文字本身比画布宽（框按文字宽画，`clampCenter` 只能居中不能缩）与文本没折行。
- 平铺块**不自动折行**（格子是固定步进的，折行会撑乱网格），但支持手动 `\n`，步进按多行块的宽高算。
- 面板摘要把 `\n` 压成 ` / `：`© 作者名\n请勿转载` 直接塞进 326px 卡片那行会被撑成三行。

## 3.1.2 字宽估算（框为什么框不住字）

- 🔴 **旧模型把 `1` 当 0.3em**：`charWidth` 里 `/[iIl1.,:;'!|`]/ → 0.3，而雅黑数字统一 **0.586em**。一段 20 位数字的版权水印（`© 作者名1111…`）估算 9.8em、实际 16em —— 选中框和 SVG 底衬都比字窄 6em，字直接顶出框。这类「框不住字」不是夹边问题，是度量问题。
- 根治：`ExportFontOption.advances` 换成**实测字宽表**（Chromium 100px `measureText` 量出来的 em）
  - `full`（汉字/全角标点）、`ascii`（半角兜底）、`asciiTable`（0x20~0x7E 逐字，千分之一 em，**只有比例字体需要**：雅黑、Georgia）、`symbol`（© ® ★ ● ¥ 等非 ASCII 半角符号）、`bold`（加粗只放大**半角**字符，汉字不变宽）。
  - 黑体 / 宋体 / 楷体 / 仿宋的半角一律 0.5em、等宽 0.55em，一个常数就够；Georgia 数字不等宽（1=0.43、0=0.61）必须逐字。
- 签名连带改：`estimateTextWidth/measureTextBlock/wrapLines` 第 4 参数 `widthFactor: number` → `font: ExportFontOption | string`（默认 `'yahei'`）；`OverlayTextLayer.widthFactor` → `fontId`。`widthFactor` 字段已删干净，别再加回来 —— 单一系数无法同时表达「汉字 1em + 数字 0.586em」。
- 实测校验（1000×1400、字号 40、`© 作者名11111111111111111111`）：底衬矩形 675.84px，Chromium 里 `<text>` 的 `getBBox().width` = 639.36px，左右各留 ~18px，字完全在框内。librsvg（真导出）渲染同样落在框内。
- 估宽仍带 `textInkWidth = blockWidth + 0.08em` 的余量：字形墨迹（尤其 © 这类宽符号）比 advance 略宽，留一点才不会切进字形。

## 3.3 样式控件按 tab 分组

- `ExportTextStyleControls` 七组参数折成 tab：字体 / 字号 / 文字 / 描边 / 阴影 / 背景 / 位置，`grid-cols-4` 两行。原来竖排要滚好几屏才摸得到「背景」。
- 启用中的组（描边 / 阴影 / 背景）在 tab 右上角带 4px 小圆点：切走也知道它还生效，不会「以为关了其实开着」。
- tab 状态**不随图层重置**：「把复制出来的那层也调成一样」是最高频操作，每次切回「字体」等于每次多点两下。
- tab 未选中文字用 `--text-secondary` 而不是 `--text-muted`：浅色主题 muted 是 `#94a3b8`，白底上几乎看不出是可点按钮。

## 3.4 导出方案（存 / 套用）

- `ComicProject.exportPresets: LongExportPreset[]`（项目级，上限 40 条，新的在前）。**不放进 `exportSettingsByChapter`**：方案的意义就是跨章节共享，塞进章节分区就变成「这一章自己的方案」，别的章节根本看不到。
- 读写 `comic:db:getExportPresets` / `saveExportPresets`（整份替换，增删都由前端算好一次写）；同样**不动 `updatedAt`**。
- 套用 = `normalizeLongExportSettings(preset.settings)` 后 `Object.assign`，但**保留当前 `namePrefix`**：前缀是「这个项目怎么命名文件」，不属于视觉方案，套别的项目的方案时不该被改名。
- UI 在设置面板**第一张卡片**（先选方案再调参数）：下拉套用 + 删除 + 存为方案（点开是内联命名输入框 —— Electron 里不能用 `window.prompt`）。
- 删除走 `ConfirmDialog`（项目红线：禁止 `window.confirm`）。
- 🔴 **下拉列的是「状态」不是「动作」**（第 14 轮改）：
  - 第一项固定 `本章自定义`（`value=""`），不是「选择方案套用…」；`activePresetId` 由父级 `LongExport.vue` 持有，**切章节一律清空** —— 每一章默认自己的设置，想用方案得自己选一次。只活在页面里不落库（章节设置本身已存，方案只是「当初从哪套来的」）。
  - 选中即套用；选回「本章自定义」只 `drop-preset` 断开关联，**不动设置一个字**。
  - **改一个参数就自动回到自定义**：`presetMatches` = `settingsSignature(normalize(preset.settings))` vs `settingsSignature(settings)`，`namePrefix` 覆盖成当前值再比（套用时本来就保留）。不一致 → `emit('drop-preset')`。用户改完又改回原样，下拉能自己认回方案。
  - `settingsSignature`（`utils/longExport.ts`）：**键序无关**的稳定序列化（键排序、跳过 `undefined`、数组不排序）。直接 `JSON.stringify` 会因为 normalize 新建对象与页面 reactive 代理的键序不同而「明明没改却判成改动」。
  - 「存为方案」后 `activePresetId` 指向新方案（刚存的就是当前这套）；删除当前方案时一并断开。
- 🔴 **「本章自定义」必须有自己的底稿**（第 15 轮补）。只有「断开关联」是不够的：套用方案是 `Object.assign` 整份覆盖，用户自己调的文字/位置一次就没了，再选回自定义只剩方案值 —— 下拉写着「自定义」，内容却不是他的（用户实报）。
  - `customBackup: Map<chapterId, LongExportSettings>`（内存，不落库）：
    - **选方案前**（当前是自定义态）→ 留底；已经在某个方案上就直接换，别用方案值污染底稿。
    - **「存为方案」** 也留底（存之前那套 == 现在这套）。
    - **改参数自动回落** → 当前值（方案 + 微调）成为新的底稿。
    - **选回「本章自定义」** → 还原底稿；**删除当前方案** → 当前值成为底稿（不还原旧的）。
  - `drop-preset`（改参数回落）与 `select-custom`（主动选回自定义）是**两个事件**，语义不同，别合并。
  - 切章节清空 `activePresetId`，但**不清 `customBackup`**：每章一份，切回来还是它。
- 🔴 **`settingsSignature` 必须跳过 `id`**：图层 id 由 `createLayerId()` 现生成，`normalizeLongExportSettings()` 补默认层时也会造一个新的。id 参与比较 → 刚套用的方案立刻被判成「已改动」→ 下拉一路跳回自定义，回落逻辑形同虚设（`tests/e2e/exportPreset.spec.ts` 抓到的就是这个：watch 一次都没触发）。
- 回归用例 `tests/e2e/exportPreset.spec.ts`（真 Electron）：自定义 → 选方案 → 选回自定义 → 方案间来回切 → 方案态改参数自动回落 → 切章节。用「页码模板输入框」当设置探针，比读内部状态稳。

## 4. 纹理与清洗（解决 AI 痕迹）

- `applyHandTexture`（逐像素，`comic-export-render.ts`）：
  - 暗部 mask = `clamp((0.62 - lum) / 0.5)` —— **只压暗部不打亮部**，白区像素必须完全不变（有单测锁这条）。
  - 按「格 + 8px 行段」hash 做断线与粗细抖动，1/5 行断开，深部再叠一层 +63° 交叉线；`stroke *= 0.62 + mask*0.55`。
  - 均匀网点看起来像印刷网点，不像手绘 —— 断续是手绘感的关键。
- `sanitize`（物理清洗）：重编码去 EXIF/量化指纹 + 加噪声（两个均匀数相加近似正态）+ 微旋转 + 长边抖动 + 质量可调 + 随机文件名 + `spoofTime`/`spoofDevice`。
- 🔴 **文件时间与 EXIF 时间同源**：`planSpoofTimes()` 出 `times[]`，主进程 `withMetadata({exif:{IFD0,IFD2}})` 写拍摄时间，再 `fs.utimesSync(filePath, t, t)`。两份不同源的话，资源管理器按修改时间排序就乱序了。
- 时间分布：mulberry32 分布 → 排序 → 强制最小间隔 → 全部 ≤ `now - 1h`（不能出现「未来的照片」）。

### 4.1 视觉代价实测（900×1200 漫画页，与源图逐像素比）

| 配置 | PSNR | 体积 | 肉眼 |
| --- | --- | --- | --- |
| 两项全关（只重编码 q92/4:4:4） | 60.4 dB | 25 KB | 无差 |
| 只开纹理（默认 50%） | 42.7 dB | — | 大面积暗部斜排线 1:1 可见，细节区无感 |
| noise 0.05 / q92 | 50.5 dB | 25 KB | 无感（体积也不涨，源图平时被量化掉了） |
| noise 0.08 / q94 | 49.0 dB | 68 KB | 极难察觉 |
| 清洗全开（0.35 + 微旋转 + 0.6% 抖动） | 28.2 dB | 134 KB | 浅色区颗粒明显、边界位移 2~4px、尺寸变 904×1205 |

- 🔴 **ICC 不会丢**：`withMetadata({ exif })` 默认保 ICC（实测输出仍 480B sRGB）。想「颜色原样」不能删掉这次 `withMetadata`，否则 sharp 会剥 ICC，P3 源图会偏色。
- 三个**当前的批量指纹**（第 16 轮已补齐前两个）：
  - ✅ `progressive: true` 写死 → 开启清洗后按种子随机（**baseline 85% / progressive 15%**；手机直出几乎全是 baseline，一批全 progressive 本身就是指纹）。关清洗时仍固定 true，保证可复现。
  - ✅ `quality` 写死 92 → 开启清洗后 ±2 浮动。**别放大到 ±4**：漫画大面积平色对 quality 极敏感，同一批图体积会差到 5 倍，反而像「参数没统一」。
  - ✅ EXIF 只有 360B / 6 个字段 → `buildExif()` 补齐：IFD0 加 Orientation/XResolution/YResolution/ResolutionUnit，ExifIFD 加 ExposureTime/FNumber/ISOSpeedRatings/FocalLength/LensModel/PixelXDimension/PixelYDimension/WhiteBalance/Flash/MeteringMode/ExposureProgram，实测 **508~528B**。
    - 分辨率必须写**真实输出尺寸**（和 PixelXDimension 对不上的是一眼假）；ISO/快门按种子在设备画像的档位里挑（`EXPORT_DEVICES[i].exposure`），同一台机器不同帧曝光不同才像真的。
    - sharp 能写这些 tag 名（实测 18 个 tag 全部落地，还会自动补 ExifVersion/ColorSpace/ComponentsConfiguration）。
- 同一 seed 编码结果必须完全一致（预览反复刷不闪），有单测锁。

### 4.2 「视觉无损」档（2026-11-11 第 16 轮）

- 用户诉求：**画面保持原样，但要能去 AI 痕迹/批量痕迹**。取向 = 只动**编码层 + 元数据层**，几何与像素层全关。
- `EXPORT_SANITIZE_PROFILES`（`longExport.ts`）：`invisible` = noise 0.08 / 不旋转 / 尺寸抖动 0 / quality **100** / 4:4:4（`chromaSubsample:false`）/ 元数据全开；`strong` = 老那套 0.35 + 0.3° + 0.6% + quality 92 + 4:2:0。
- 🔴 **档位不落库**，由 `matchSanitizeProfile(sanitize)` 从参数反推（`applySanitizeProfile` 负责套用）。存下来只会跟参数打架：显示「视觉无损」但参数其实是强清洗。改任一滑块立刻变 `custom`，改回原值又能认回来；`enabled` 不参与判定。
- **默认值（2026-11-11 第 18 轮定稿）**：`format: 'png'`、`sanitize.enabled: true` + `invisible` 档、`canvas.enabled: false`、`texture.enabled: false`。即「打开就是原样输出 + 去掉元数据/编码指纹」。
  - 🔴 `normalizeLongExportSettings` 的格式回落必须写 `input.format === 'jpg' || input.format === 'png' ? input.format : base.format`。写成 `=== 'png' ? 'png' : 'jpg'` 会把「字段缺失」误判成「明确选了 JPG」，缺字段的老数据永远回不到新默认。
  - `comic-export-render.ts` 里 quality 的 `|| 92` 回落同步改成 `|| 100`。
  - 连带：`randomFileName` 默认 true，文件名从 `前缀001.png` 变成 `IMG_<时间戳>.png`（按分镜顺序递增，排序仍正确）。
  - 已存过设置的章节沿用旧值（章节级 `exportSettingsByChapter` 优先），改默认不影响存量。
- 实测一批 6 张（900×1200 同源图，视觉无损档）：尺寸全部 900×1200、编码 5 baseline + 1 progressive、EXIF 508~528B、6 台设备轮换、PSNR 47.3~47.7dB（无感）。
- 纹理默认仍是关：PSNR 42.7dB，大面积暗部 1:1 能看到斜排线——它是风格化，不是脱敏。
- 🔴 视觉无损档的 noise 0.08（±2 灰阶）会作用在像素层，**纯色像素断言会变 254**：`longExportRender.test.ts` 里测画布几何/描边的用例必须显式 `s.sanitize.enabled = false`，否则被噪点带偏。

## 5. 导出执行

- `exportLongBatch`：并发固定 3（sharp 吃 CPU + 大图内存，压满更慢）；单张失败不中断，记 `failed` 最后一起报。
- 输出目录 `resolveComicDownloadDir()`（复用短篇的目录解析），同名目录加 `_2` 递增，不覆盖上次。
- zip 模式：打包后**删中间目录**（留两份用户分不清哪份新）。
- 文件命名：顺序 `前缀001.jpg`，随机 `IMG_<stamp><2位>.jpg`，撞名加 `_N`。
- 结束后 `shell.showItemInFolder`，失败不影响结果。
- 进度经 `sender.send('comic:longExportProgress')` → preload `onLongExportProgress` 返回 unsubscribe，页面卸载要调。

## 6. 交互约定

- 水印/页码的「编辑与预览」弹窗（`ExportPreviewDialog`，`z-[165]`、Teleport）：左画布原图 + SVG 叠层，选中框四角缩放 / 顶圆点旋转 / 拖动吸附正中心；未勾选的图不能预览（勾上会把后面页码全推后，属于改动而非查看）。
- **没有「看最终成图」了**：它取消选中之后看到的就是同一画面（纹理底图 + 同一段 SVG），多一个按钮只是多一份要维护的分支。预览只走 `stage:'base'`；`final` 只留给真导出。
- **取消选中要能留住**：`deselect()` 是三个入口共用的（点图片外的画布 / 点画布外灰底 / Esc）；翻图**不再**自动选回来（用户主动收起来的框，换一张又冒出来等于操作没生效）。提示文案只说「现在能做什么」一句：未选中时 `点图上的水印可选中`，选中后才列「拖动移位 · 拖角缩放 · 圆点旋转」。
- 右栏 326px：本章范围（图片级全选/清空）、水印、页码、纹理+清洗、输出、底部「开始导出 · N 张」。
- 顶部章节条：横向滚动，`shrink-0` + 名称 `max-w-[150px] truncate`（不设会挤成两行）。
- 🔴 `.xp-input` 底色不能用 `var(--bg-app)`（暗色是渐变），必须 `#fff` + `html.dark` 覆盖成 `rgba(15,23,42,.55)`。
- `.xp-slider` 的标签列固定 30px + `white-space: nowrap`：窄面板里两字标签折行会被看成两行控件。
