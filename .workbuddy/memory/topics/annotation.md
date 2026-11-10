# 单图调整的标注画布（AI 调整 → 画布标注 → 右栏写要求 / 图上写评论）

> 入口：`panel-gen/PanelImageAdjustModal.vue`（AI 调整 tab）→ `PanelAnnotateCanvas.vue` + `AnnotateToolbar.vue`
> 数据/文案层：`utils/panelAnnotation.ts`（纯函数，22 例单测）
> 提示词落点：`utils/panelImageAdjust.ts` 的 `buildCommentSection` → `buildAdjustDescription` **第三段**；`buildAdjustExtras({ annotated })` 管参考图说明

## 0. 口径（2026-11-10 第六版）

用户原话：「不用把模式固定下来」「评论直接在图片上输入」「右侧自己输入调整要求」「不要改成勾选框」「不是所有操作都填入输入框，我们只需要填充序号标记的评论，像仓库一样」。

- 画布**不锁工具**：选择 / 画笔 / 矩形 / 椭圆 / 箭头 / 文字 / 评论标记随时切，没有子模式。
- **整体要求写在右栏「调整要求」输入框**；**逐处要求写在图上气泡里**（点评论标记就地弹出输入框）。
- 🔴 评论**不做右栏列表**（第二版做过又被否）：用户要的是参考项目那种「贴在标记点旁边」的就地输入，不是回列表里对号。
- 🔴 🔴 **只有评论标记（`pin`）的文字进提示词**（第六版，用户纠正）：
  - 框 / 涂抹 / 箭头 / 文字**只出现在合成图上**，不写进提示词 —— 图形自己会表达「改这里」，语言只需要说「改成什么」。所以这些形状**不编号**（`index = 0`），编号只属于评论。
  - 输入框里不塞可编辑文本：评论以**只读标记**（`① 这里加一盏路灯`）显示在输入框上半部，用户改不了。第七版做过的「自动填进输入框 + 可编辑」被推翻。
  - 提示词段**大幅简化**：不再有「只修改标注范围内 / 框线绝不能画进成图 / 范围外原样一致」那几句。约束归参考图 label（那里还留着「绝不能画进成图」）。
- 撤销用 **fabric 全量快照**（选择态能移动/缩放/旋转，引用栈盖不住）；标注是纯矢量，快照只有几 KB。

### 参考项目（gpt_image_playground）到底怎么发

查过源码，结论对我们有用：

| 环节 | 参考项目做法 | 我方对应 |
|---|---|---|
| 图形标注（框/笔画/文字） | 存成透明 markup 图层；接口支持 `markup` 就单独发，**不支持就合成进第一张图**（`composeMarkupDataUrl`） | 一律合成副本替代当前图（四个 apiSource 都不支持 markup） |
| 评论 | **不进图片**，作为 `ImageComment[]`（归一化 x/y + text）挂在参考图对象上，写进 prompt 的 `@图N 评论` 胶囊 | `annoComment` 挂在 fabric 对象上，拼成【标注评论】第三段 |
| 最终 prompt | `expandImageCommentMentions` 把胶囊展开成文本段 | 同思路，我们更短（无额外约束句） |

它展开后的原文格式（可直接对照）：

```
@图1 notes:
1. (X=52%, Y=41%) 换成红色真皮单椅
2. (X=22%, Y=74%) 这里加一盏路灯
```

即：**参考项目的评论也是靠提示词发出去的，没有别的通道**。所以「完全不给标注说明」意味着评论丢失，
但纯框选 + 右侧一句话仍然成立（框本身就在图上）。


## 1. 发送形态：合成副本替代当前图，绝不烧录原图

- 参考项目优先走 `markup` 参数发透明标注层，我们**没有这个参数**：grsai / duomi / agnes / openai 四个 apiSource 都只有 `prompt + images[]`。硬发透明层 = 两张弱相关图，模型得自己跨图对齐，小框必错位。
- 因此：点「按此调整生成」时把「原图 + 标注」合成一张**临时副本**，**替代** `currentImage` 发出。
  - 图数与图号顺序不变（`buildAdjustExtras` 的 `annotated` 只换文案，不增项）。
  - 原图不动：库里、弹窗里、`selectedImageId` 全都是原图；副本只活在这一次请求里，不落库。
- 真 mask（`/v1/images/edits` 的 `mask`）只在 OpenAI 官方通道可用，中转站普遍不认 → P3，不做默认。

## 2. 画布工具与交互

| 工具 | 说明 | 提示词 kind |
|---|---|---|
| 选择 | 拖动 / 缩放 / 旋转已画对象，Delete 删除，改颜色/粗细直接作用于选中对象 | — |
| 画笔 | fabric `PencilBrush` 自由涂抹，带笔宽圆环预览；单击产生的圆点会被丢弃 | `brush` |
| 矩形 | 拖拽框选，Shift 出正方形 | `rect` |
| 椭圆 | 拖拽框选，Shift 出正圆 | `ellipse` |
| 箭头 | 拖拽方向 + 箭头头部，Shift 吸附 45° | `arrow` |
| 文字 | 点一下就地输入（fabric IText），双击再编辑，空文本自动删除 | `text` |
| 评论 | 点一下位置 → **气泡图标 + 数字**（`Rect` 圆角 + `Triangle` 尾巴 + `FabricText`，一个 Group）+ 就地弹出评论框 | `pin` |

- **只有评论进提示词**：`rect/ellipse/brush/arrow/text` 画完就只活在合成图上，`decorate(x, kind, 0)` 记 `index = 0`；`nextAnnotationIndex` 也只数 `kind === 'pin'`，否则框会把圈号顶到「评论④」。
- **评论图标而不是圆点**（第六版用户要求）：圆点看起来像「第几步」，气泡才一眼认出是评论。工具栏用 lucide `MessageSquare`；气泡头部标题是「评论①」。
- **工具条竖排**（`w-8`）：横排会吃掉画面顶部一整条；调色板/粗细的 popover 向右展开（`left-8 top-0`）。
  - 🔴 **贴在图片左边缘，不是画布区左边缘**（第九版）：它是 flex 行里的一列（`w-8` + `mr-1.5`），图在剩下的空间里居中。以前 `absolute left-2` 参照整个画布区，图一居中工具条就被甩到最左边。
  - 这一列**两种模式都保留**（自由编辑里空着），因为 `displaySize` 已经按 `TOOLBAR_COLUMN = 38` 扣过宽度：模式相关地显隐会让画框在切模式时跳一下。列上 `relative z-20`，调色板弹层才压在图上面。
- **画完自动切回选择**：矩形/椭圆/箭头/文字/评论完成或退出编辑后 `emit('update:tool', 'select')` 并选中刚创建的对象（`selectCreated`），想挪位置不用再点工具。**只有画笔不切** —— 涂抹要连着几笔，每笔切回去反而更累。评论也切：这样「再点一下标记」正好就是打开它的评论。
- **文字字号** `max(28, 笔宽*6)`：原来 3 倍笔宽，缩到 700px 显示时只有十几屏幕像素，看不清。
- 评论气泡标记尺寸：`radius = max(28, 图宽*2.8%)`，气泡宽 `2.2r`、高 `1.7r`。
- **没有橡皮擦**：fabric 6 不再提供 `EraserBrush`，「画错了」走撤销 / 选中删除。
- 工具默认是**选择**（打开弹窗第一件事多半是看图写要求，一碰就画反而碍事）。
- 视口：`Alt`/`Ctrl` + 滚轮以光标为锚点缩放（1~8x），`Alt` 或中键拖动平移，右下角显示百分比 + 复位；平移在**捕获阶段** `stopPropagation`，否则 fabric 会顺手把底下的对象也拖走。
- 快捷键：`Ctrl+Z` / `Ctrl+Shift+Z` / `Ctrl+Y`，`Delete`/`Backspace` 删选中，`Esc` 取消选中。焦点在输入框（含 fabric 隐藏 textarea / 评论气泡）时不响应。

## 3. 就地评论气泡（DOM，不是 canvas 对象）

- 气泡是标注层里的 **DOM 浮层**（`.comment-bubble`，宽 208）：真实输入框才能用中文输入法；画在 canvas 里没法编辑。
- **输入框随文字撑高**：`COMMENT_MIN_HEIGHT = 44`（两行），最多 **3 倍 = 132px**，再多就在框内滚动。
  用 JS 读 `scrollHeight` 撑（textarea 没有按内容自适应的 CSS）；先归零再读，否则删字后高度不回落。
  高度一变要 `measureBubble()`：气泡整体高度参与定位计算，写死高度会让气泡顶出可视区。
- 位置 = `(标记中心 scene * zoom + offset) * (displaySize.w / naturalSize.w)` —— 与 `<img>`/canvas 同一套几何，缩放平移后仍贴着标记点。
  - 🔴 `viewportVersion` 是必需的：`offset` 是普通对象不是 ref，缩放/平移后 computed 不会自己重算。`applyViewport()` 与 `object:modified` 里 `+= 1`。
  - 🔴 **以标记半径 + 10px 为间距**，右 → 左 → 下 → 上依次找位置；夹取范围是**左栏 `bounds`（boxSize）而不是图片**，
    所以贴边标记的评论框会站到图外的留白上，标记始终露出来（用户第 3 条诉求）。
    为此 `.annotate-layer`、舞台、`boxRef` 三层的 `overflow-hidden` 都去掉了（左栏那层保留，防止气泡盖到右栏输入框）。
    左栏可用尺寸由 `bounds` prop 传入，组件不自己查 DOM。
- 打开时机：编号工具点一下即开；**选择工具下单击编号标记**也开（`mouse:down` 记候选 → `mouse:up` 位移 > 5px 就不算单击，免得拖动时弹窗）；双击仍可（`mouse:dblclick` 兜底）。
  - 按下时如果这个标记的评论本来开着，抬手只当「保存并关闭」，不会再弹一次（`clickWasOpen`）。
- 保存语义：Enter / 保存按钮 / **点画布任意处**（`onMouseDown` 先 `commitComment`）都算保存，不静默丢字；Esc（焦点不在气泡时也能关）与 × 是取消。空串 = 删掉这条评论。换到另一处之前也会先提交上一处。
- 评论存在 fabric 对象元属性 `annoComment` 上，**必须进 `toObject` 列表**，否则撤销一次评论就空了。
- 数据层 `syncShapes()` 会检查「气泡对着的那处是否还在」，被删/被撤销时自动关气泡。

## 4. 坐标零换算

- 标注画布 `backstore` 直接 `setDimensions({ width: 原图宽, height: 原图高 })`，再把 CSS 压到 `displaySize`（与自由编辑画布同一套几何）。fabric 的 `scenePoint` 已含 `viewportTransform` → **不存在**「屏幕坐标 → 原图坐标」那一步。
- 对外统一 `AnnotationShape.x/y/w/h` 归一化 0~1；提示词里转百分比整数（`describeAnnotationPosition`）。
- 几何来源是 fabric 对象的 `getBoundingRect()`，对象被移动/缩放/旋转后仍然对。
- 导出前把 `viewportTransform` 临时复位成单位矩阵，否则放大后的合成图会被裁掉一块。

## 5. 数据模型与提示词

```ts
interface AnnotationShape {
  id: string
  kind: 'rect' | 'ellipse' | 'brush' | 'arrow' | 'pin' | 'text'
  x: number; y: number; w: number; h: number  // 归一化 0~1
  index: number                                // 圈号；**只有 pin 有**，其余是 0
  comment: string                              // 评论内容；只有 pin 会进提示词
  label?: string                               // 仅 text：图上的文字内容（也不进提示词）
}
```

三段提示词，评论段排**最后**（末尾段落对约束类指令最有效）：

```
基准描述
【本次调整要求】
用户填的整体要求
【标注评论】
图1 上共 2 条评论，圈号对应图上的评论标记：
① 图宽 50%、图高 30%：换成红色真皮单椅
② 图宽 20%、图高 70%：这里加一盏路灯
```

- `buildCommentSection` 无评论时返回**空串**，保证「只画框 / 不标注」的请求与加功能前一字不差（有单测守卫）。
- 🔴 **只有 `kind === 'pin'` 且 `comment` 非空**的才算（`annotationComments`），按 `index` 排序 —— 提示词里的 ①② 必须和图上数字一致。
- 🔴 **评论段不进 `instruction`**（第六版）：输入框里它只是只读标记。父级 `runAdjustedGenerate` 用
  `buildAdjustDescription(base, instruction, payload.annotationNote ?? '')` 拼三段。
  - 第七版做过的 `mergeAnnotationNote` / `stripAnnotationNote` / `【标注说明】` 标题全部删除（用户否掉「自动填进输入框」）。
  - `canAdjust`：有手写要求 **或** 有评论就能发。摆了评论标记却没写内容时按钮 hint 会指出来（`pinCount`）。
- **图号**：`annotationImageLabel({ current, previous, uploads })` 按 `buildAdjustExtras` 的实际顺序数 `role === 'current'` 的位置。现在恒为「图1」，但让调用方算而不写死，顺序一变图号自动跟着变。
- 有标注时「当前结果图」开关**自动打开并锁住**（`mustSendCurrent`）：标注画在它上面，不发等于标注无处落地；`totalRefCount` 也要算进去，否则显示张数与实际发送对不上。
- 🔴 合成图的 extra label 必须换成「已叠加上本次的编辑标注 / 绝不能画进成图」的版本：**这是唯一还在提醒模型「别把框线画进成图」的地方**（正文里已经删掉那句），判断依据是 `payload.annotated`，不是 `annotationNote` 是否为空。
- 右栏「调整要求」块的形状：外层一个带边框的容器（`focus-within` 变青边），上半是只读评论行（`① 内容`，最多 84px 滚动），下半是 `textarea`（透明底、无边框）。视觉上像「输入框里标了几个评论」，但评论不可编辑。

## 6. 撤销：fabric 全量快照

```ts
canvas.toObject(['annoId', 'annoKind', 'annoIndex', 'annoComment'])
```

- **`annoId` 必须一起序列化**：丢了它 `currentShapes()` 会过滤掉所有对象，表现为「撤销后标注还在画布上、但提示词里的标注说明空了」。
- `loadFromJSON` 会触发一堆 add/modified → 用 `restoring` 屏蔽历史；恢复期间忽略连点（异步，两次恢复会交叉）。
- 恢复后 `lastSnapshot = snapshot()`（不是恢复用的那串 JSON），否则下一次操作会多压一条内容相同的记录。
- 上限 50 步；连续样式操作（调色板、粗细、打字）合并成一条历史（320ms 防抖）。

## 7. 失效规则

- 标注只画在「当前结果图」上：切到上一结果图时工具条与画布一起禁用并隐藏（坐标系已不是那张图）。
- 换底图（切图 / 出新图 / 保存副本）走 `annotateRef.reset()`：**清空 + 丢掉历史**。只 `clearAll()` 的话，撤销一步会把上一张的标注搬回来、坐标全错。
- 不落库，与 `uploads` 同口径：只作用于这一次调整。

## 8. 已知取舍 / 下一步

- 气泡不跟随拖动（还没有「按住标题拖走」）；但已经靠圆点半径偏移 + 允许溢出图片，不再盖住编号。
- 没做橡皮擦、套索、多选：收益低于复杂度，等实际手感反馈再补。
- 真要提精度：已有 Alt 滚轮缩放；下一步可做「框选后缩放到该区域」。
- 若之后发现「关掉说明后模型不认框」，优先试**只发坐标、不发约束段**的精简版（对齐参考项目 `@图N notes` 格式），而不是把整段又默认打开。

## 9. 右栏三处收口（2026-11-10 第八版）

用户对着截图提的四条，都落在右栏：

1. **圈号与文字对齐**：只读评论行的圈号改为「`h-4 w-3.5` + `items-center justify-center` + 10px」的独立盒子，不再用 `mt-px` 跟正文同基线 —— 圈字符的墨迹比正文高，同基线会显得「① 比字高半头」。
2. **「查看提示词」文字按钮**（输入框标题行右侧）→ 只读预览弹窗，正文由 `composeFinalPrompt(description, [], { images: [], entries: [] }, buildAdjustExtras(...), { attachShared: false })` 现算。
   - 🔴 与父级 `runAdjustedGenerate` **必须是同一条**：单图调整不带共用属性、不带项目参考图（空清单 + `attachShared: false`）。`tests/features/panelImageAdjust.test.ts` 的「最终提示词」用例锁了四段顺序，改任一端都会红。
   - 预览的 `annotated` 用 `mustSendCurrent`（画了就有），与实发一致；预览弹窗是 body 层独立 Teleport（`z-175`，高于主弹窗 170、低于确认弹窗 180），关主弹窗时要一起关掉。
3. **删掉「已标注 N 处，会合成到这张图上一起发出…（图1）」整段**：同一句信息在「发送顺序」和参考图 label 里都有了，正文里只是噪音。
4. **「发送 N 张参考图」从底部上移到「参考图」标题行，并加「发送顺序」标签行**：`sendOrder` 直接由 `buildAdjustExtras` 的数组顺序生成（图1 当前图（含标注） → 图2 上一结果图/上一分镜 → 图3 附加图 N），短名进标签、完整说明进 `title`。底部只留「标注 N 处 / N 字要求」。

## 10. 成图对比（滑动分界线，2026-11-10 第十版）

用户原话：「生成的图片可以切换模式和原图进行底图比较，就是中间一个滑动的线，左右移动看差别」；
第十版收紧口径：「不再跟上一结果图对比，只有本镜两张以上才能比，可下拉选比哪两张」。

- **只比本镜自己的成图**：`canCompare = images.length > 1`。第九版用 `previousImage` 当底图是错的 ——
  上一结果图多半是上一个分镜的图，跟这一镜画面不是一回事，比出来的差异没有意义。
- 左右两张各一个 `<select>`（`compareLeftIndex` / `compareRightIndex`），默认右 = 当前图、左 = 它的前一张
  （当前是第 1 张时左取第 2 张）；两个索引撞同一张时自动把另一侧挪到别的张。
- 选择器条放**底部居中**，对比期间把缩略图条收起（`images.length > 1 && !compareActive`），避免两层控件叠着；
  图上左右角标改成「第 N 张」而不是「原图 / 新生成」。
- 仍然：`clipPath: inset(0 0 0 ratio*100%)` 裁右图、pointer capture 拖拽、`touch-none`、进入时 ratio 归 0.5、
  对比期间标注层与工具条禁用（`annotateLayerActive` 加 `!compareActive`）。
- 重置点：打开弹窗、切模式、`images.length` 掉到 1 以下（watch 里直接退出对比并夹回索引）。

**本镜还没成图时的只读回退**：`previewImage` 在 `!currentImage` 时返回 `previousImage`，
左栏照常显示上一结果图，左上角挂「本镜还没有成图 · 只读查看上一结果图/上一分镜成图」；
此时 `canEditImage`（= 有 `currentImage`）为 false → 「自由编辑」页签禁用、`switchMode('edit')` 直接 return、
标注层与工具条不出现、生成按钮禁用并提示「先用开始生成出一张」。两个图都没有 → 空态（`hasAnyImage`）。

**顺带两处收口**：① 输入框标题行右侧显示 `模型 · 比例 · 分辨率 · 质量`（父级 `imageGenSummary` 传入，
与 `generatePanelImage` 的四个入参同源；质量为空则省略），不再需要开抽屉核对；
② 删掉「必填 / 可留空」提示（有评论即可留空这件事在按钮 hint 里已覆盖）。

### 10.1 控件移到图片右侧（第十一版）

用户原话：「对比和切换当前结果图/上一结果图按钮放在图片右侧，垂直排列；选择图片的按钮不放在图片底部，点击对比按钮后出现在对比按钮下面」。

- 右上角那组 absolute 控件撤掉，改成 flex 行里的**右侧一列**（`w-[92px]` + `ml-1.5`，`justify-center`），
  顺序自上而下：当前结果图 → 上一结果图 → 对比 → （对比中）左 `select` / 右 `select` / 拖动中线。
  理由和左侧工具条同一个坑：`absolute right-2` 参照整个画布区，图一居中控件就离图很远。
- **两列都要在 `stageBox` 里扣掉**：`TOOLBAR_COLUMN = 38`、`SIDE_COLUMN = 98`，否则图会被挤出 `overflow-hidden`。
  列容器按 `images.length` 常驻、内容按 `mode === 'ai'` 显隐 —— 切模式画框不变，图不跳。
- 列在生成遮罩（stage 内 `absolute inset-0`）之外，所以**必须自己 `:disabled="generating"`**，
  否则生成中还能点对比/切换（第九版靠「生成中整块 v-if 收起」规避，现在是常驻列）。
- 缩略图条跟着改 `stageCenterStyle`：`left: calc(50% + (38-98)/2 px)`，按**图片中心**对齐（两侧列不对称，直接用 50% 会偏左 30px）。

### 10.2 两侧列顶对齐 + 对比选择器去注释（第十二版）

- **两列都从图片顶部开始**：列本身 `h-full`，靠 `:style="{ paddingTop: stageTopOffset }"` 推下去——
  `stageTopOffset = (boxSize.h - displaySize.h) / 2`，正好等于图片在画布区里垂直居中的留白。
  左侧 `flex-col items-start`（原来是 `items-center` 竖居中），右侧 `justify-start`（原 `justify-center`）。
- **对比选择器只剩两个裸下拉**：删掉「左 / 右」文字前缀、「拖动中线」提示，以及图上左右角的「第 N 张」标签
  （`compareLeftLabel/RightLabel` 保留，仅用于 `<img alt>`）。
- **生图参数小字挪位**：从「调整要求」标题行 → **参考图 section 最底部左侧**（`本次使用 nano-banana-2 · 3:4 · 1K`，
  10px muted、值 `truncate` + `title`）。标题行只剩「查看提示词」。

### 11. 自由编辑：左工具条 + 右栏面板化（第十三版）

用户原话：「自由编辑我们改为工具栏放在图片左侧，点击后出现对应的东西在图片上，且右侧可编辑；点击文字右侧出现文字设置，水印右侧出现水印设置，贴纸右侧展示默认贴纸和自定义上传贴纸保存（后续可快速使用，也可以删除）」。

- **左侧列复用**：AI 模式挂 `AnnotateToolbar`、编辑模式挂新的 `EditToolbar.vue`，同一个 `w-8` 列（`TOOLBAR_COLUMN=38`）。
  按模式常驻、不等 `canvasReady`，否则切过去第一帧工具条缺席、闪一下。
- **右栏一个状态 `editPanel: 'none' | 'sticker' | 'object'`**，取代原来的多个布尔开关。
  372px 一屏只放一块内容；几块同时开着必然要滚、用户还得判断哪块在管什么。
- 左侧 `文字` = 一次性动作（`addText` 后右栏切 `object`）；`贴纸` = 切换面板；撤销 / 重做 / 删除直接执行。
- 🔴 **水印功能已整体删除**（用户口径「只保留文字和贴纸」）：工具条项、右栏面板、`addWatermark` / `watermarkOffset` 全部移除。
  删除前的结论留档：白字 + 35% 透明 + 无描边压在白底漫画上**完全不可见**（headless Chrome 实测两侧对比），是当时「点了没显示」的真正原因。
- **画布选中反切面板**：`selection:created` / `selection:updated` → `editPanel='object'`；
  `selection:cleared` / `removeSelected` / `restoreHistory` / 切图 时若停在 `object` 则收回 `none`（否则剩一块空壳）。
- 🔴 **`addObject(obj, { keepPanel })`**：`canvas.setActiveObject` 会**同步**触发 `selection:created`，
  会把贴纸库顶成属性面板。用 `suppressPanelSwitch` 包住这三行；
  贴纸 `keepPanel: true`（连着加几个是常见动作），
  文字走默认（加完就是要改它）。
- **我的贴纸**：`utils/panelEditStickers.ts` 纯函数（解析 / 增 / 删 / 校验 / id）+ `localStorage['comic-adjust-stickers']`。
  上传 → 先入库再贴图；`dataUrl` 判重；40 张封顶、单张 ≈512KB；配额满时 toast 明说「先删几个旧的」，不静默丢。
  删除只删库，已贴到画布上的对象不受影响（那是画布内容，不是素材库）。
- 删除叉用 scoped `.sticker-cell:hover .sticker-del`，不用 Tailwind `group-hover`（本项目 purge 会摇掉 group）。

### 11.1 层级四方向 + 水印删除（第十四版）

用户原话：「文字和水印等上下移动不生效，水印点击了根本没显示」→ 随后「这里删除水印操作，只保留文字和贴纸功能」。

- 🔴 **层级「不生效」的真因**：`bringObjectForward` / `sendObjectBackwards` 在画布只有**一个**对象时返回 `false`，静默无变化；
  而水印看不见 → 画布上实际只有一个文字 → 两个方向都动不了。
  现在改成四方向（`front/up/down/back` 对应 `bringObjectToFront` / `bringObjectForward` / `sendObjectBackwards` / `sendObjectToBack`），
  并用 `toast.warning` 说明原因（没选中对象 / 只有一个元素 / 已在最上层 / 已在最下层）—— 不再静默失败。
- 层级按钮改用**文字**（置顶/上移/下移/置底），另起一行放「复制一份 / 删除」；`ArrowUp`/`ArrowDown` 图标随之不再引用。
- 🔴 **水印「点了没显示」的真因**（已实测）：`white + 0.35 opacity + 无描边` 压在白底漫画上**肉眼完全不可见**
  （headless Chrome 用本地 fabric 渲染 600×800 白底页，左右两版对比：旧参数整块空白，新参数（黑描边 + 55%）才看得见）。
  另一层：点「水印」工具原来只打开右侧表单、图上不落东西，用户点完只看到几行参数。
  修复思路（现已被删除，留档）：点工具即插入 + 深色描边 + 面板参数实时同步到刚插入的对象。
- 水印最终**整块删除**：`EditToolbar` 的第三项、右栏 `editPanel==='watermark'` 面板、`watermark` reactive、`addWatermark` /
  `watermarkOffset` / `recentWatermarks` 及两个 watch、`EditPanel` 联合类型里的 `'watermark'`。
