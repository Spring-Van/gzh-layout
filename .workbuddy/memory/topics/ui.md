# 专题：UI 布局与视觉约定

> 主文件 `MEMORY.md` 只留跨域红线；这里放**具体的布局口径与踩坑细节**。
> 涉及：滚动 / 弹窗层级 / 按钮与 Toast / 颜色 / 资产三个子 tab / 图片墙叠牌 / 生图工作台两栏。

## 滚动与弹窗

- `custom-scrollbar` 只改外观不设 `overflow`；能滚三件套：父链一路 `min-h-0` + `flex-1` + `overflow-y-auto`。
- 弹窗统一 `fixed inset-0` + Teleport 到 body；**Teleport 浮层必须自己写 `position: fixed`**。
- z-index 谱系：z-40 菜单｜**z-50** 常规弹窗｜z-100/101 全屏抽屉｜z-120 覆盖确认｜**z-[130]/z-[131] 抽屉内子弹窗**｜z-140 导入弹窗｜z-150 导入覆盖确认｜z-200 大图预览｜z-[210] 预览内删除确认｜**z-[9999] Toast**（Tailwind 裸值 `z-130` 无效）。通用组件用 `zIndexClass` prop。
- 🔴 **`TabBar` 自身是 `z-30` 堆叠上下文 → 它内部的浮层 z-index 再高也出不去**。长篇项目的章节工具条是 `relative z-30` 且 DOM 在后，**同层级按 DOM 顺序**画在上面 → 顶栏「+」菜单上半截被整块盖住（用户实报）。所以 TabBar 的下拉/右键菜单必须 **Teleport 到 body + `fixed` + `z-[60]`**（坐标按按钮 `getBoundingClientRect()` 现算）；同理任何「挂在 z-30 顶栏里的浮层」都不许用 `absolute`。
  Teleport 后 `outerRef.contains(target)` 判定失效 —— 点击外部关闭要**分别判断触发元素与浮层 ref**，否则点菜单项会先被关掉。
- 组件 scoped 样式（0,2,0）压过 Tailwind 工具类（0,1,0）—— 局部覆盖必须在 scoped 里写同层级类，且定义在基类之后。
- ⚠️ **Tailwind `group` / `peer` 不可用**（无 `safelist`，构建时被 purge）。「父行 hover 才显形子按钮」写 **scoped CSS**（`.row:hover .row-action`）。
- ⚠️ `.fade-*` 过渡在本项目**没有全局定义**（各组件自己 scoped 里写），新弹窗用 `<Transition name="fade">` 要自己补四个类。

## 按钮 / Toast / 颜色

- ⚠️ **按钮尺寸**：`primary-button` / `secondary-button` 全局默认是「大号」。**弹窗底部/顶栏按钮组必须显式写尺寸**：次要 `h-9 px-3 text-xs`、主 `h-9 px-4 text-xs`（36px / 12px）。同一按钮组内不许混排（卡片内 `h-6`/`h-7` 是刻意紧凑）。
- ⚠️ **Toast**：`useToastProvider` 必须 provide **ref 本身**（`{ instance }`），写成 `.value` 注入 null 快照 → 全站提示静默丢弃。`useToast` 四方法要**透传 id**（支持「进行中→结果」替换）。设置页落库统一走 `runSave(action, msg?)`，失败必须弹具体原因。
- 主题色：`darkMode: 'class'` + CSS 变量；语义色 `-700 dark:-300`；状态色只加标题元素不加容器；`bg-x/50` 对 `var(--...)` 不生效。
- 用户 UI 偏好：极简风、小圆角 4px、无多余装饰；大图用 `object-contain` 不裁切。
- **禁止假保存提示**：只有用户主动写入才点亮「已保存✓」。多条目共用卡片实例加 `:key="item.id"`。
- AI 结果一律人工确认后才写回；有结果未填充时关闭弹窗二次确认。`item.text` / `item.result` 分字段存。

## 资产三个子 tab

- **分工不能混**：**信息** = 识别与建档（提取审核 + 资产增删）｜**生图工作台** = 生产（提示词/参考图）｜**图片** = 浏览。三 tab **同一过滤口径 = 本章 `chapterAssets` 引用**，零引用 = 空态，**不许回退全项目 assets 兜底**（§7.13）。
- 左栏分镜列表状态**只反映生图维度**（生图中/失败/已成图/未生图）—— 一栏不塞两套状态。

## 图片 tab = 纯生成图墙

- 只出 `generatedImageIds`，**没有生成图就一张卡都不出**（不放占位卡、不做建档）。
- 🔴 **布局 =「折叠叠牌 → 点击开弹窗」**（`LongProjectChapterAssets.vue` + `AssetShotsWallModal.vue`）：
  - 页面**只有折叠态**：一个资产收成一叠 —— 第一张 `relative` 撑尺寸，其余 `absolute` +
    `translate(i*PEEK, …) rotate(i*1.2deg)`、`z-index = n-i`；**牌堆宽度必须用 `padding-right` 补出 (n-1)*PEEK**，
    否则溢出的卡片会压到下一个资产。hover 用 `--grow` 再散开一点暗示可点。折叠图口径 = **固定图高 300/350 + 宽度跟比例**。
  - 点击 → `AssetShotsWallModal`（`fixed inset-0 z-50`，面板 **`w-[min(920px,94vw)]`**，图高 **344px**）：
    内部**必须 `flex flex-wrap` 横向流**，不能用 `columns` 瀑布流（竖向填充 + 列高平衡 → 图少时「一行只放 2 张」，用户实报）；
    面板宽度与图高**是一对**，内容区 = 面板 − 32，`一行张数 = floor((内容区+12)/(单张宽+12))`，只加高不放宽会退回少列。
    下载与点击看大图（`AssetImagePreviewModal` z-200）都在弹窗里。

## 大图预览：只有两个组件，缩放逻辑只有一份

- 点图看大图的入口全落在这两个组件上：`ImagePreviewModal`（通用版，项目资产 / 页面预览 / 页面导出 /
  内容面板 / 分镜参考图 / 共用属性 / 共用属性图配置）与 `AssetImagePreviewModal`（资产版，多「删除」与左右切换，
  用于生图工作台 / 分镜页 / 图墙弹窗 / 长期资产库）。
- ⚠️ 另有 **3 处页面内联**的预览没走共用组件：`ExtractView`（提取审核）、`image-studio/RightPanel`、`PageSync`。
  统一加能力时记得它们不在覆盖范围内。
- 缩放逻辑唯一实现：`composables/useImageZoom.ts`（滚轮 / 拖动 / 双击 / 工具栏 ± / `+ - 0`）。
  两边只负责把 `viewport` / `imageEl` 两个 ref、`transform`、事件挂上去。
- 🔴 **缩放只改 `<img>` 的 `transform`，不动布局尺寸**（缩回 1x 永远是适配尺寸，不累积误差）。
  尺寸基准取 **`<img>.offsetWidth/offsetHeight`**（布局盒，不受 transform 影响），
  **不能取外层容器**：容器是 `w-fit`，遇「`img` 的 `max-width:100%` 依赖容器宽」这种循环时会按图片
  **内在宽度**定格，比实际显示的图宽一圈 —— 拿它算边界，放大后就能在图片之外的空白里空拖。
- 🔴 **滚轮按 `deltaY` 指数映射**（`exp(-deltaY * 0.0016)`，倍率夹 0.7~1.4），不用「每个事件固定 ×1.15」：
  触控板一次滑动会连续触发十几个 `wheel`，固定步长会瞬间顶到 8x。
- 缩放锚点 = 光标 / 双击点：`O' = A - (A - O)·r`，锚点原点取**图片布局中心**（= 视觉中心 − 当前平移量，
  因为 `transform` 以元素中心为原点）。不锚定的话想看细节得「放大 → 再拖回去」。
- **`Esc` 故意不绑**：预览经常叠在图墙弹窗 / 抽屉之上，Esc 会被两层同时收到，
  关预览的同时把底层弹窗也关掉。只绑 `+ - 0`。
- 拖动用 pointer events + `setPointerCapture`：指针移出视口（放大后图占满视口）仍能继续拖；
  `dragging` 时把 `transition` 关掉，否则拖影。
  - **不要再回到「原地展开 + 收起」**（用户明确否掉）；也不要回到 `columns` 瀑布流或「固定小图高 + 一行一个资产」。
  - 弹窗存 **assetId**（`activeGroup` 由 computed 从 `groups` 取），不存对象快照 —— 弹窗开着时图变动要能反映。
- 下载走主进程 `downloadService.downloadSingle`（认 `app-image://comic/` 直接读盘）。
- ⚠️ **别给图片地址加前缀白名单**：`app-image:` 不在 `https?/data/blob/file` 那套白名单里，筛一遍图就整批消失（旧代码踩过）。
- **排序口径在 `services/chapterAssetShots.ts`**（有单测）：三层 = 资产类型(人物→场景→道具) → 资产自身 `variants` 顺序 → `generatedImageIds` 顺序。**不能直接用章的 `chapterAssets` 顺序铺**：那是引用列表，确认时按候选出现顺序写，两个角色的状态会交错，同资产的图会被拆散。分组（`groupChapterAssetShots`）**顺次切分同一份排好序的结果**，不另算一套顺序 —— 否则排序与分组会各说一套。

## 生图工作台（`AssetVariantCard.vue`）= lg 起左右两栏

- 🔴 **用 `flex` 两栏，绝不用 grid 行定位**。历史写法是「状态头 `col-span-2` + 左栏两块各占一行 + 右栏 `col-start-2 row-start-2 row-span-2`」，三个病灶（用户一次全报）：
  1. 右栏图片高度会**拉高左侧的行**，`items-start` 下两块各自贴行首 → 提示词与参考图之间凭空多出一大段空白（「他俩应该上下排列」）；
  2. 状态头占掉整整一行 → 右栏顶部**对不齐**左栏名称，`border-l` 也从内容区起算 →「分隔线没到顶」；
  3. 右栏盒子高度 = 自身内容 > 不在两行合计高度里 → 右下角空出一大块。
- 现在的结构：外层 `flex flex-col lg:flex-row lg:items-stretch lg:gap-0` → **左栏一个纵向容器**（名称 + 提示词 + 参考图，`gap-2.5` 天然紧挨，右栏再高也拉不开）+ 右栏。
- 左栏 `flex-1 min-w-0 lg:pr-4`，**名称留在左栏顶部**（不再跨两栏），右栏顶部就和名称同一水平线。
- 右栏 `lg:w-[var(--asset-col-w)] lg:shrink-0 lg:border-l lg:pl-4` + **`lg:-my-3 lg:py-3`**：负边距抵掉卡片自身的 `p-3`，`border-l` 才能从卡片顶端画到底端。
  🔴 **栏宽不能写死**（写死 `clamp(260px,32%,340px)`、放到 400 都被用户退回：右侧永远空一条）：改成**由图片比例倒推**
  `--asset-col-w = clamp(240, naturalRatio × 490, 370)px`，图片 `w-full` → 恰好铺满整栏、零横向留白。
  比例由 `<img @load>` 里的 `naturalWidth/naturalHeight` 记（默认 3:4 兜底），所以换图后栏宽会跟着变。
  ⚠️ 想让图更大必须**两个常量一起改**（`ASSET_IMAGE_MAX_HEIGHT` + `ASSET_COL_MAX`）：只抬前者会被栏宽上限反卡住，看起来「改了没效果」。
  🔴 **没图的状态也算这套栏宽，但不许用固定默认值**（2026-10-26 用户实报「占位比生成出来的图宽」）：
  写死 0.75 → 0.75×490≈367 几乎顶到上限 370，而实际场景图多在 0.55~0.7 → 空态比图宽一大截。
  现在空态沿用**全页最近一张量到的比例**（`services/assetAspectMemory.ts` 的模块级 `ref`，卡片 `ownAssetAspect || lastKnown`）——
  必须用 `ref` 而不是普通变量：卡片挂载时图片还没 load，只读一次会定死在初始值。
  ⚠️ 空态占位的**尺寸 = 一张真图**（`w-full` + `aspect-ratio: 图片比例` + `max-h-[490px]`）：16:9 就矮、竖图就 490，
  所以出图前后高度不跳、底部按钮也不动（2026-10-26 用户口径：占位高度 = 生成出来的图片高度）。
- 底部「上传图片 / 引用其他章节 / 移出本章」条**固定在卡片底边**：靠图区 `flex-1` 吃掉剩余高度实现，
  **不写 `mt-auto`**（图区吃完就没剩余可分配了）。按钮 `h-[22px] px-2 text-[11px]`（图标 12px）+ `border-t` 上方 `pt-1`，不要 `pt-2`。
  （试过 `h-[18px] text-[10px]` 压到一半，用户嫌小 → 回到 22px 这档。）
- 动作按钮在**左栏提示词标题行右侧**，不放状态头 —— 它们改的就是这一栏的内容。
  顺序固定 **AI 重写 → 查看提示词 → 生成图片 → 放大编辑（图标，最右）**：放大是次要操作，不许插在三个主操作中间（用户实报过）。
  图标用 `Maximize`（四角），**不是 `Maximize2`**（两根斜箭头，用户否掉「只有两个角」）。
- 🔴 **右栏 = 单张直出，不再折叠**（叠牌方案被用户否掉：图太小）。只显示当前那张：
  - 🔴 **三段式：标题贴顶 / 图区居中 / 按钮固定底部**（2026-10-26 用户定稿，**推翻了早先的「图区不许 `flex-1`」**）：
    用户要的是「底部按钮固定在底、中间图片垂直居中」—— 16:9 这类扁图就该上下都留白，而不是紧贴标题。
    图区 `flex-1` + 内容 `items-center`；⚠️ **不加 `min-h-0`**（留着 `min-height: auto` 的内容保护，图才不会被 flex 压扁）。
  - 横向 **`justify-start`（左对齐）**：图左边缘与上面「当前资产」、下面「上传 / 引用」同一条竖线（图 `w-full` 后自然成立）。
  - 宽度上限用常量兜底 `max-h-[490px]`（= `ASSET_IMAGE_MAX_HEIGHT`），只在极端高瘦图（比例 < 0.49、栏宽被 240 下限撑宽）时才生效。
    ⚠️ 别再给图区加 `[container-type:size]`：容器改成自适应高度后，`size` 语义会把高度算成 0。
  - 图片外面再套一层 `relative`（高度自适应图片）→ 序号 / 来源 / 删除 / ←→ 贴的是**图片边缘**，窄图时不悬空。
  - 多张时 `group-hover` 才浮出 ← →（循环）；点图放大（`preview` 事件 → `AssetImagePreviewModal` z-200）。
- 🔴 **右栏的图必须「裸图直摆」**：不加边框、不加 `bg-elevated` 灰底、不加投影（用户否掉：「不要放到灰色容器里」）。
- 🔴 **左栏绘画提示词框 = 可直接编辑的 `textarea`**（`h-[281px]`，由 312px 再 −10%；配色保持 `bg-input-bg` + `border-border-subtle`）：
  - `@input` **只改草稿 + 起 600ms 节流**（写放大红线：禁止逐字写库）；`flushPromptSave()` 统一落库，
    触发点 = 失焦 / 切提示词条 / 增删条 / 卸载（`onBeforeUnmount`）/ 弹窗保存。
  - `imagePrompt` ≡ 第 1 条正文，**只有第 1 条**改正文才 emit `update:prompt`。
  - 弹窗只剩「写长提示词」一个用途 → 入口收成标题行最左边的 `Maximize2` 图标按钮；**弹窗里的编辑不挂节流**（「取消」要能整体丢弃）。
  - 新增提示词条前也必须先 flush，否则 `persistSlots` 会把上一条的旧正文一起写回去。
- 预览只记**下标**不记地址（图被删/重生成要能落点），图变多自动跳最新、变少夹回最后一页。
- 🔴 **资产左列（信息 tab 的「本次识别」/ 生图工作台的资产列表）按类型做顶部 tab**（`角色/场景/道具`），一层只显示一类，**不再把三段竖着堆**：
  - tab 条必须放在滚动区**外面**（`aside` 改 `flex flex-col`：定高头 + `custom-scrollbar flex-1 overflow-y-auto` 名单），跟着名单滚走就失去切换意义。
  - 工作台 tab 上的数字用**该类型真实总数**（`group.total`，不受「缺图」筛选影响）；`visibleGroups` 同时给 `total`（全量）与 `items`（筛选后）。
  - 🔴 **左侧计数分两层，不许互相冒充**（2026-10-26 用户指出「一个资产有多个视觉状态」后重做）：
    **tab 数字 = 资产数**（它数的是「列表会有几行」）；**下面那行进度 = 视觉状态数**
    （`已生成 1 / 8`，一个资产可能好几个状态、每个状态各一张图，这才是生图的真实工作量）。
    「缺图 N」同样是**状态**数 → 勾选后列表条数可以**小于 N**（一个资产缺 2 个状态），
    差异由每行尾部 `有图/总`（如 `0/2`）摊开、逐行相加等于进度行的分子分母，tooltip 里把两层都写明。
    全齐时进度行换「已全部生成」并染绿（空类是灰字，绿色别用在「暂无」上）。
  - 🔴 缺图判定用 `storyboardVariantImages`（**排除机位图九宫格产出**），不能用 `effectiveVariantRefImages`：
    九宫格是资料图、分镜不取它，算成「已出图」会出现「左列表绿点 + 分镜报缺参考图」的假绿。
  - 左列表资产名前的点：橙 = 有状态缺图 / 绿 = 齐图；**正在生成时换成转圈**（读工作台级 `genBusyIds` / `promptBusyIds`，
    卡片卸载不清 → 切走还能看见谁在跑；批量生图时逐条往下一格挪）。点与转圈套在 `h-3 w-3` 定宽盒里，切换标记时名字不左右跳。
    该类有资产在生成 → tab 数字染青（tab 仅 ~70px 宽，塞转圈会挤掉类型名）。
  - 切 tab = `activeType` + 选中项落到该类第一条；反向也要同步（外部跳转 selectedAssetId / 删空后回落第一个有内容的类型）。
- 🔴 **中栏视觉状态 tab 与资产名称同一行**（`LongProjectAssetWorkbench.vue`），行高**固定 `h-10`**、tab `h-6 text-[11px]`：
  有没有 tab 这一条都一样高（用户实报「有 tab 比没 tab 高一些」）。名称 `max-w-[15rem] shrink-0 truncate` + 竖分隔 + tab 区 `min-w-0 flex-1 overflow-x-auto`；只有 1 个状态时没有 tab，回落显示「N 个视觉状态」。**不要再拆成独占一行的 tab 条**。
- **资产成品图缩略口径（两处各自独立，别顺手同步）**：图片 tab 折叠堆 = **固定图高 300/350 + 宽度跟比例**（牌堆宽度由第一张宽决定，跟着改整叠就跳）；
  生图工作台右栏 = **宽度由图片比例倒推（零横向留白）+ 高度按原比例 + 与上下文字紧挨（图区不 `flex-1`）**。
  用户否掉过「固定图高 + `w-auto`」（各比例大小差太多）、「`aspect-[3/4]` + `object-cover`」（裁切 + 看着不舒服）、
  「右栏叠牌折叠」（图太小）、「图区 `flex-1` 居中」（图和上下文字之间空一大截）。
- 🔴 **模板里插值「数量」时，computed 必须返回数字**：`xxxCount` 这类命名的 computed 若直接返回数组（如
  `getSharedRefImages(blocks)` → `string[]`），模板会把整个数组 toString 插进文案（用户实报：共用属性标题变成
  `道具共用 ["app-image://…", …] 张参考图`）。所有 `Count / Total / length` 语义的 computed 结尾必须落 `.length`。
- 🔴 **剧本页签 = 一张表，一行 = 纯文本的一行**（`LongProjectScriptTab` + `long-script/ScriptParagraphCard`）：
  按**换行**切行，一行一条（`## 场景 S01`、`- 旁白：雨` 各成一行，前缀原样显示、不解析），空行不产行。
  为什么不是「空行分段」：剧本生成返回的就是逐行 Markdown、全篇没有空行，按空行切整章只有一条（用户实报"导入后没有拆分"就是踩这个）。
  改动一律走 `utils/scriptParagraphs.ts` 的 `serializeParagraphs` 回写，`before`/`after` 保存原始空白（含 CRLF 的 `\r`）保证往返逐字节一致。
  🔴 **合并必须拼成一行**（`prev.text + cur.text`，不能留 `\n`）：留换行等于没合并，切一次纯文本再切回来又变回两条。
  空行只在渲染层存在（序列化成多一个换行，重解析即收敛）。
- 🔴 **每行两列：左「行号 + textarea」，右「操作按钮」**（`grid-template-columns: 2rem minmax(0,1fr) auto`）。
  **输入框常驻**，不做「`<p>` 阅读态 ⇄ 点击换 textarea」——那版有三个副作用：DOM 替换让高度跳一下（闪动）、hover 浮出的按钮绝对定位压在文字上（鼠标一移就闪）、换到 textarea 后要自己算 caret 偏移（点开头常跳末尾）。常驻后点击定位交给浏览器，三个问题一起消失。
  操作列**常驻**（`opacity .5` → hover/focus 时 1），宽度写死 `94px`（4×22 + 3×2）；表头「操作」列必须用同一数值，否则 `1fr` 内容列的右边界会与表体错开。
- 🔴 **两层结构：外框只画边框/圆角（不滚），表头是外框的普通子项（不 sticky、不滚），滚动只在表体 `.para-body`**。
  原因：用户明确要求「滚动条不要超过表头，只在表体滚动」。单层（外框自己滚）永远做不到 ——
  滚动条竖在 padding box 里，一定从表头顶上贯穿下来，还会把 `clientWidth` 扣掉 4px 把表头挤窄留一条空白
  （试过 `margin-right:-4px; padding-right:+4px` 让表头盖住滚动条槽，用户仍然判定「还是存在」，别再回头走）。
  ⚠️ 两层唯一代价是**列对齐**：表体 `clientWidth` 比表头少一个滚动条槽，所以
  `.para-table { --para-sb: 4px }`（=`style.css` 里 `.custom-scrollbar::-webkit-scrollbar` 的 width）+
  `.para-head { padding-right: calc(.5rem + var(--para-sb)) }` 补回来；表体再 `scrollbar-gutter: stable`
  让槽常驻，否则「内容超出/没超出」两种状态一半对齐一半错开。老实现错 8px 是没补 padding，不是这条路不可行。
  ⚠️ `.para-table` 用 `overflow: hidden` 裁上下圆角（表头不再 sticky，所以不怕被裁）。
- 🔴 **表头必须写实色底**（浅色 `#f6f7f8` / 暗色 `html.dark #131a26`），不能 `--bg-surface`/`--bg-elevated`：暗色下这两个是 `rgba(255,255,255,.05/.07)`，混色出来仍然透明，滚动时行内容会从表头背后透出来，用户看到的描述是「滚动后表头上方被遮挡」。
- 「操作」列名与行内按钮组**同为 94px、同一 `text-align`**（列名居左，贴着按钮组左边缘），列宽或对齐一变两边就错位；e2e 用 `head-act.left` 与 `.para-actions.left` 的差值 ≤2px 锁死。表头高度 ≥30px（`padding .5rem` + `font-size 12px`），别退回 11px 的单薄一行。
- 🔴 **表头右端不能空出一条**：这已由上面的两层结构解决（表头宽度 = 外框内宽，滚动条只属于表体）。
  e2e 用 `head.right ≈ 外框 right - clientLeft`、`body.top = head.bottom`、`table.scrollTop === 0`（外框不滚）
  三条锁死，别再改回「外框自己滚 + 负 margin 盖住滚动条槽」。
- 🔴 **textarea 自动高度在 `display:none` 的页签里挂载会读出 `scrollHeight === 0`** → 写进 `height:0px`，切过来时整行文字不可见（用户会报"文字没了"）。修法三件套：`scrollHeight` 为 0 就不写 inline 高度、CSS 兜 `min-height: 1.7em`、`ResizeObserver` 只在**宽度**变化时重算（只看高度会自激循环）。

## 分镜左列表**不显示资产标签**（2026-11-26 用户否决）

- 列表每项只有三件：缩略图 / `P01` + 生图状态 / 剧本行摘要。**不要往列表里塞资产标签**——
  用户明确说「左侧列表每一个不显示标签」；`panelAssetSummary.ts` 与 `open-assets` emit 已一并删除。
- 资产反查/替换只有两个入口：中栏「＋资产」、右栏底部「已绑定 N 项 · 查看/替换」，
  都走 `openPanelAssets(index)`（先切当前镜，再开 `PanelAssetsModal`）。
- `PanelAssetsModal`：全章名册**人物/场景/道具 三个 tab 切换**（+ 有名册外绑定时多一个「名册外」tab），
  每条 tab 上带「已绑/可用」计数；搜索跨分类，当前 tab 无匹配但别处有时给「其他分类还有 N 项匹配」。
  勾选框 = 绑默认状态/清空该资产，状态 chip 独立开关（多状态各一张参考图）；名册外绑定单独一组可移除。
  打开时默认落在「已绑数 > 0」的分类（否则第一个有资产的），切镜会重置。
  **本地预选 + 底部保存**（用户选的口径，与参考图抽屉一致），保存一次写库。
