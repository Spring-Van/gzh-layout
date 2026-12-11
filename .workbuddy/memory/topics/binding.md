# 专题：资产绑定（身份 / 多状态 / 审计与补绑）

> 从 MEMORY.md 拆出（2026-09-22 定稿为主）。

## 绑定身份 = 资产 + 状态；同资产多状态全链路支持

绑定身份键 `bindingIdentityKey = (assetId ?? 归一名) :: (visualVersionId ?? '')`。
**页级与格级都允许同一资产持有多个视觉状态**（去重口径 `mergeBindingsByIdentity`：资产按首次出现分组、
组内状态按首次出现排序）。「魔石碑格1 三段 + 格2 七段」→ 页级两条 → 生图清单两张图各带各的格号。

- 自动扫描：文本提及的**全部**状态都绑（`variantsMentionedInText` / `scanAssetBindingsForAsset`）；
  **manual 是用户锚点，永不自动改写、不因提及其他状态被覆盖**；未提及时维持现状，
  只在「零绑定 / 唯一一条缺状态」时延续/默认兜底。
- 手选：`applyBindingFix('set-variant')` 按 `fromVariantId` 定位那一条，**绝不抹平其他状态/格级**；
  抽屉有「+ 添加状态 / 移除此状态」。抽屉预选键 = 绑定下标（不是 assetId，否则同资产多卡互相覆盖）。
- 状态提及判定按**完整状态名或 tags**（≥2 字）子串命中 —— 正文写「三段显示」不算提及「萧炎测验·三段显示」。
- `resolvePanelAssetStates` 展开页级多条时按 (资产,状态) 去重；`reapplyVariantContinuation` 对多状态镜整镜跳过。

## 绑定审计与一键补绑 = 待核对区唯一呈现位

- `promptAssetService.buildPanelBindingFixes(panel, index)` 把 `auditPanelAssetBindings` 的 4 类问题翻成
  **带候选的可执行动作**（`add` 补绑 / `set-variant` 选状态 / `remove` 换绑或移除），
  常驻在**中栏资产区顶部**（不再是生图前才弹一次的 toast）。审计只作拦截与提示，**不要再新增第二处呈现位**。
- **判「是否漏绑」以「格级 ∪ 页级」绑定为准**（生图取图看页级 `panel.assetBindings`）。
  只看格级会让「只写页级的旧数据」被逐格误报未绑定。
- 写库统一走 `LongProjectStoryboardTab.applyBindingFix`（add/set-variant/rebind/remove 一个入口）；
  补绑落 `manual` 绑定并触发 `reapplyVariantContinuation`，与抽屉手选状态同语义。
  `setBindingVariant` 只是它的薄封装。
- **画面描述也是绑定依据（2026-09-22 修根因）**：写描述的路径（`runChapterPrompts` 整章推导 /
  `runSinglePrompt` 单镜推导 / 导入外部描述 / `savePromptEdit` 人工编辑）必须统一走
  `syncBindingsAfterPromptWrite(promptOverrides)` —— 描述并入扫描文本 → 重算**整章**绑定 → 一次性写回
  （只取 assetBindings/cells，`imagePrompt` 不落 panel）。分镜生成 / 重新导入则在 `migratePanelArtworks`
  **之后**再同步一次（`syncBindingsWithArtworkPrompts`），否则迁移过来的旧描述里提到的资产会漏。
  **新增写描述路径时务必接上**，否则描述里提到的资产不进绑定也不进参考图清单。
- **可视图层唯一口径 `utils/visualPrompt`（2026-12-11）**：`visualContentRanges` / `visualScanText`
  —— 只认画面描述里的「画面内容」字段，句级剔除转述类子句（消息/聊天/回复/发给/来自/想起/屏幕显示…）；
  照片/视频/直播/画像/倒影里出现仍算出场（与模板的出场资产口径一致）。缺「画面内容」字段的外部文本
  退回旧口径（整段剔除 `文字元素`）；字段存在但为空 = 无可见内容。**不要把“手机/屏幕/界面”单独当转述词**
  （会误杀“贺司然拿着手机”这种真实出场）。**绑定扫描 / 输入框资产高亮 / `[图N]` 标注 / `assetMentions`
  的 occurrence 统计四处共用这一份范围**，否则会出现「扫描说没出场、tag 却标着它」的口径分裂；
  `[图N]` 若标进台词/旁白，会被当正文发给生图模型（历史 bug）。
- **只有 `auto-text` 跟文本走**：名字从画面内容里消失 → 删；`manual` / `model` 不因文本扫不到而删
  （manual 只能由用户移除或重推描述覆盖）。标签浮层里「全部取消」= 移除该资产在本镜的绑定，
  并写入 `mutedBindingKeys`，否则下一轮扫描会绑回来。
- **标签浮层与「本镜资产」是同一份事实的两个视图**：浮层写 `assetMentions` + bindings；
  中栏补绑/移除/换状态/重新检查后由 `mentionsForBindings` 把 `assetMentions` 对齐，
  避免 tag 勾着本镜已经不带的参考图。
- 「描述里提到了但画面上不出现」的资产仍可能被绑上（纯名字匹配的已知代价）：
  2026-12-11 起已剔除转述类子句，但别名/泛称（哥哥、朋友）仍会命中，根治要靠「出场资产」声明化。
- **过期描述不得进入绑定扫描（2026-09-22 定稿）**：唯一口径 `panelPromptService.bindingScanPrompt(artwork?)`
  —— `promptStatus === 'stale'` 或空描述返回 `undefined`。**所有把描述并入扫描文本的地方必须走它**，
  不要再各自读 `artwork.imagePrompt`（原先 5 处各读各的，导致「别人那页的描述」把资产绑到本页：
  实例 P02 绑上「中年测验员」，而该名字只在过期描述里）。
  `syncBindingsAfterPromptWrite` 的 `promptOverrides` 是本批刚写入的新描述，可越过该口径直接用。

## 手动移除要留痕：`panel.mutedBindingKeys`（2026-11-26）

- 自动层（出处 / 区间 / 名字扫描）**每次重算**，用户删掉的绑定下次改剧本还会被算回来。
  因此在 `LongProjectStoryboardPanel` 上记 `mutedBindingKeys: string[]`（`bindingIdentityKey` = `资产::状态`）。
- 出口统一滤：`promptAssetService.syncPanelsAutoBindings` 的三条返回都过 `dropMutedBindings`；
  写方在「任何身份被重新绑上」时必须把它从静音表划掉（`applyBindingFix` 与保存弹层都做）。
- 只影响自动层：`manual` / `model` 不受影响；名册外绑定（无 `assetId`）不记静音（自动层造不出来）。
- 移除入口不止一处，**新增移除路径必须同时写静音键**，否则表现为「删了又回来」。
- 全章名册弹层 `PanelAssetsModal.vue` 是批量入口：本地预选 → 一次 `mutateLongProjectData`
  整份替换绑定 + 写静音 + 对有状态变化的资产跑 `reapplyVariantContinuation`。

### 静音的出口与解除（2026-11-26 补）

- **重新确认本章资产必须按本次出处解除静音**，否则「手改出处 → 重新确认」永远绑不上：
  `assetExtractionConfirm.releaseMutedBindingsByEvidence` 只解除**真区间（终 > 始）明确覆盖**的静音键，
  单点 / 名字扫描 / 状态延续推出来的身份继续静音（那些是推断，删过的不能白回来）。
  ⚠️ 场景自 2026-11-27 起也是**声明清单**（不再有「段常驻」），它的声明同样算数。
  调用点在 `PanelGenAssetTab.confirmExtraction`，顺序：清静音 → `backfillPanelAutoBindings` → `repairDanglingBindings`。
- 静音对用户**必须可见**：`PanelAssetsModal` 里当前分类若有静音键，顶部显示「本镜已移除 N 项」+「全部恢复」，
  对应状态 chip 用虚线删除线（`state-chip--muted`）。不显示的话用户只会看到「怎么没绑上」。
- **无状态强绑定不能挡住出处**：`promptAssetService.resolveStrongBinding` —— `manual`/`model` 绑定
  `visualVersionId` 为空时只算「在场」，状态由 evidence/span 补上（来源仍保留 manual/model）。
  原实现「有 manual/model 就 continue」会让 `分镜 20-40｜高中校服` 永远落不到分镜 20。

## AI 判定层（`model`）要能被显式退回（2026-11-27）

- 优先级 `manual > model > evidence > span > auto-text` 是刻意的：model 是「觉得默认对位不准，
  让模型重判一次」的工具。**但整章重建（重新确认本章资产）必须重置 model 层** ——
  出处在这次重写，旧判定的前提（旧状态、旧出处）已不存在。
  真实事故：沈简 `高中 1-3 / 15-25`、`成年 4-13 / 31-49` 落库完全正确，
  分镜 3 却绑「成年·通勤」—— 分镜 3 上有一条旧 `model` 判定（压过 evidence/span），
  而确认流程只重算后面两层，怎么重新确认都改不动。
  修：`assetExtractionConfirm.resetModelBindings(panels)`（保留 `manual`），
  调用顺序改为「清静音 → **重置判定** → `backfillPanelAutoBindings` → `repairDanglingBindings`」。
- 分镜页顶栏加「**按出处重算**」（`LongProjectStoryboardTab.reapplyEvidenceBindings`）：
  清本章 model 层 + 按出处重建，手选绑定不动。跑过「批量绑定资产」后觉得判错就用它退回，
  不必为此重建一次资产。

## 声明覆盖的两条边界（2026-11-27）

- **区间定状态后，同镜多余 `auto-text` 状态必须清**（`applySpanLayer.dropOtherAutoStates`）：
  否则一镜两套衣服。事故：分镜 25 池年由区间绑「高中·校园装」，历史扫描留的
  `auto-text`「成年·家居衬衫装」还在，两条并存 → 生图取到两张互斥参考图。
- **声明区间之外不算出场**（`syncPanelsAutoBindings` 的 `blockedAutoAssetIds`）：
  该资产本章是 declared 模式（任一状态有真区间）且本镜不在区间内 → 名字扫描**不许补绑**，
  存量挂错的 `auto-text` 也一并清掉。事故：分镜 16「当然是池年了！」只是台词起哄，
  名字扫描把池年当出场，还挑了章节默认状态（成年）。
  人物「全单点才整章连续」的回退不受影响（没有真区间就不进 declared 集合）。
