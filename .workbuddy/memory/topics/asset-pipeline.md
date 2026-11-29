# 专题：资产提取 · 归属匹配 · 确认落库（漫画长篇项目）

## 一、提取结果 → 资产的三段链路

`提取`(run，可多次，push 不覆盖) → `审核页`(改 Markdown / 只读归属) → `确认本章资产`(真正落库 + 回填分镜绑定)。

**重新提取 ≠ 覆盖旧结果**：`LongProjectAssetTab.runExtraction()` 每次 push 一条新 run，旧 run 原样留着；信息 tab 固定展示 `chapterRuns[0]`（updatedAt 倒序）。真正生效只在点「确认」那一刻。

### 提取输入 = 漫画剧本（2026-11-26 定稿）

- **只有两个变量**：`{{漫画剧本}}` / `{{已有资产}}`。章节原文与原文分析**已从 `VARIABLE_REGISTRY.extract` 移除**（新管线里资产提取在剧本之后，剧本已承担「出场范围 + 视觉事实」；三份文本同时在场会让模型在「原文有、剧本删了」的对象上反复纠结，也让出处行号失去唯一口径）。
- **剧本段 = 口径说明头 + 每行印好行号**（`buildScriptSourceText`）：头是 `（本章剧本共 N 个分镜：… 每行开头的数字就是这一行的分镜号，直接引用行首那个数字，不要自己数 … 抄原句抄「｜」后面的正文。）`，正文是 `12｜正文` 形态（`SCRIPT_LINE_SEPARATOR`，`formatScriptLineWithNumber`）。N 取 `readScriptLines(script).length`，**与 `panel.scriptLine` 同口径**（实测 50 行剧本 = 50 个 panel）。
  - 🔴 **只写说明头不够**（2026-11-26 用户报「绑定的资产跟分镜没啥关系」后实测）：模型不数行，它**按情节段落估**位置 —— 真实 50 行剧本里高中段实际 `14~25` 被写成 `18~31`、办公室实际 `37~41` 写成 `42~46`、会议室 `42~49` 写成 `47~50`，整体漂 4~6 行。出处一错绑定全错。所以行号必须**印在行首**，让模型只做「引用」不做「计数」。
  - 解析侧必须**反向剥号**：`stripScriptLineNumberPrefix`（`storyboardSync.ts`）在 `parseEvidenceValue` 落库前和 `normalizeEvidenceText` 归一化前各剥一次 —— 模型会把 `12｜` 顺手抄进原句，不剥则归一后带竖线，全章任何一行都匹配不上（出处整条作废 → 绑定全空）。兼容 `分镜 12｜`、`第12行｜`、半角 `|`；正文自己以数字开头（`2020年的冬天`）不误剥。
- `buildExtractionSourceText(原文, 剧本)` 已删除 → `buildScriptSourceText(剧本)`；`extractChapterAssets` 的 `chapterContent/analysis` 参数改为单个 `script`。
- **无剧本时提取禁用**（顶栏「缺剧本」提示）：没有剧本就没有分镜口径，提取出来的出处无处可落。
- **旧自定义模板检测**：模板若仍含 `{{章节原文}}`/`{{原文分析}}`，顶栏显示「模板待更新」——这两段会渲染成空，模型会挑空段较劲。模板没有版本机制，必须让用户去「设置 → 提示词模板 → 长篇章节资产提取」点「填入推荐模板」。
- `chapter_content` 这个 legacy 变量已迁到「漫画剧本」槽位（那本来就是本章底稿的位置）。

## 二、归属匹配算法（`assetExtractionService.ts`，解析时自动跑，只产"建议"不落库）

**资产级** `matchExistingAsset`：候选 `name` + `aliases` 归一化（trim + 小写 + 去所有空白）后与已有资产的 name/aliases **任一相等**，且 `type` 相同 → `suggestedAssetId`；否则视为新建。别名参与比对（"小张"能命中「张三」），**类型必须一致**（person 提取成 scene 不会命中）。

**状态级** `matchVariantForState`：只对命中资产做，四档递进，**任一命中即返回**：

| 档 | 规则 | 例 |
|---|---|---|
| ① | `name.trim()` 完全相等 | 「中学时期」=「中学时期」 |
| ② | 归一化相等（大小写/空白无关） | 「中学 时期」=「中学时期」 |
| ③ | `compactName` 相等（去掉 `·・•-—~_/|,，、;；:：.。()（）[]【】`） | 「中学·时期」=「中学时期」 |
| ④ | 双向包含，**两侧长度都 ≥2** | 「少年期」↔「少年」 |

命中 → `state.suggestedVariantId` + `matchSource:'model'`；未命中 → 留空 = 新状态。

**⚠️ ④ 档是模糊匹配，容易把"本人以为的新状态"判成同名**：已有「校服」，新提「校服冬装」→ 双向包含 → 命中现有状态 → **不新建**，只往旧状态补空缺字段。想让它成为独立状态，要在审核页把名字改到互不包含（如「冬装校服造型」）。

**审核页可编辑**：中列 Markdown 改名后 `patchContent` 重跑一遍上面的匹配（`matchVariantForState`），归属建议随之更新。左列**不再显示任何「沿用 / 新建」状态标记**（2026-09-17 二次决策：确认只有唯一行为，标记无处可用，只会制造噪音）；右列 header 仍显示「N 归属」，归属状态 tag 虚线边 + 紫点（仅供核对归属）。

## 三、确认落库（`assetExtractionConfirm.ts`，**唯一行为：本次结果为准**）

**只有一种落库行为**（`ExtractionApplyMode` 与 merge 模式已于 2026-09-17 **彻底删除**，不是隐藏入口而是删代码）：

**共同前置**：本章 `chapterAssets` 引用**全部清空重建**；`scope='chapter'` 且仅被本章引用、本次候选又没 suggest 的资产**整条丢弃**。

| 项 | 行为 |
|---|---|
| 资产级 content/description | 候选优先（候选为空回退旧值，避免把资产清空） |
| 资产级 attributes | `{...旧, ...候选}`（候选优先） |
| aliases | 始终求并集（身份标识不做取舍） |
| 命中已有状态 | 复用原 variant id（优先 suggestedVariantId，再同名[归一化]）→ 保住已生成的参考图 / 生成图 / 分镜绑定；只补空缺字段 + 追加 chapterId |
| 新状态 | 新建 variant（新 uuid，firstAppearance 与 chapterRange 起点 = 本章） |
| 本次未出现的旧状态 | **一律删除**（严格全删，不做跨章感知） |

### 三之一 · 重建必须按资产归组 + 双重去重（2026-09-17 修 bug）

**症状**：确认本章资产后「视觉状态没被覆盖，反而新增了一条，导致重复」。

**根因（两处，都在整表重建的写法里）**：
1. **同目标重复** —— 两个候选状态经模糊匹配（第 ④ 档双向包含，典型「少年」与「少年期」）都指向同一条已有状态，重建时 `states.map()` 把它们各推一条 → 产出 **两条 id 相同的视觉状态**。表现上就是「原来那条被改名复制了一份」，工作台状态 tab 出现两个一样的条目（且 Vue 同 key 重复）。
2. **逐条覆盖互相冲掉 / 同名候选各造一条资产** —— 同一资产被多个候选命中时逐条 `overrideAssetWithCandidate`，后一条用**自己的** states 整表重建 → 前一条的状态全丢；而两个都判定为"新建"的同名候选会各自 `createAssetFromCandidate` → **两条同名资产**（状态看起来成倍重复）。
   ⚠️ 注意章节引用那一层**本来就有 `chapterEntryKeys` 去重**，正是它掩盖了变体层的重复，让人以为逻辑是对的。

**修法**（`buildExtractionConfirmResult` 重写为三段）：
1. **先定目标资产**：① 解析期 `suggestedAssetId`；② 本次提取里**同 `type + 归一化名`** 的候选复用同一条资产（新增的也登记进 `assetIdByKey`）；③ 都不命中才新建。
2. **按资产归组，一次性重建**：同组所有候选的 states 合并后交给 `applyCandidatesToAsset()`，**去重键 = 命中已有状态用其 id、否则用归一化状态名**，先出现者胜（保序，不会把已有状态改成后一条的名字）。
3. **章节引用**保留 `asset.id:variant.id` 去重，`evidence`/`appearance` 按各自来源候选取（维护 `stateOwners: [{state, candidate}]`，不被同组其他候选串味）。

- 状态名匹配统一改用**归一化比较**（`nameKey` = trim + 小写 + 去空白），比原先的 `trim()` 全等更宽容 —— 「 少年 期 」也能复用「少年期」。
- 回归测试 5 例（`tests/modules/assetExtractionConfirm.test.ts` → `buildExtractionConfirmResult · 状态去重`）：同目标两状态只留一条 / 同名新状态只建一条 / 同名候选合并成一条资产 / 同资产多候选合并不互冲 / 名字只差空格同样视为同一条。

**通用教训**：任何「用本次结果整表重建集合」的逻辑，都必须先**聚合到同一个宿主**（这里=资产）再重建，并在重建时按**最终身份**（id 优先，其次归一化名）去重。逐条重建 = 后写覆盖 + 重复条目。

**为什么只剩一种（2026-09-17 决策）**：用户工作流是「整章重新提取，本次结果即权威版本」。原先 merge/override 两个模式**唯一实际差异就是"本次未出现的旧状态删不删"**（成果保护两边都做），却要用户在每次确认时做一次二选一 —— 是纯负担。现在固定为删除，确认前用明细弹窗（`ConfirmExtractionDialog`）把跨章影响摆出来。

- 删除实现：`overrideAssetWithCandidate`（无 mode 参数）；`mergeCandidateIntoAsset` 已删，`ExtractionApplyMode` 类型已删，`localStorage['comic-long-extract-apply-mode']` 已删，主按钮不再带「（覆盖）」后缀。
- 确认入口：`LongProjectAssetTab` 单个按钮「确认本章资产」→ 打开 `ConfirmExtractionDialog`（z-130）列明细 → 点「确认覆盖」才真正执行。
- **UI 术语退出**：审核页与确认菜单里的「并入 / 归属 / 沿用 / 新建」标记全部退场，只保留「本章资产」这类中性说法。
- **保留口径 `selectDroppedVariants(asset, candidate)`**（`assetExtractionConfirm.ts`）：建议 id 命中、或状态同名 → 算保留，其余算将被删除。审核页底部「本次未出现的旧状态会被删除」提示 + 跨章明细弹窗都调它 —— 同一口径原先散在三处，现在只留一处（测试里有「提示会删几个，就真有几个旧状态没被保留」的回归断言兜底）。
- **删除是严格全删**：不检查其他章节是否还在引用该状态。其他章节的 `chapterAssets` 引用会悬空（`LongProjectChapterAssets` 把它降级成"默认状态"空卡），分镜绑定由 `repairDanglingBindings` 全项目兜底回落。**跨章影响必须在确认弹窗逐条列出**（哪个资产·哪个状态·被哪几章引用·几张图，见 `ConfirmExtractionDialog`）。
- **例外安全阀**：候选一个状态都没有（模型未按格式返回）时**保留旧状态**，否则一次退化返回就清空资产的视觉身份。

## 三之二、孤儿数据清理（2026-09-17 新增）

`findOrphanEntries(assets, chapterAssets)` + `pruneOrphanEntries()`（`assetExtractionConfirm.ts`），入口在工作台左列表顶部（`orphanCount > 0` 才出现，emit `clear-orphans` → `PanelGenAssetTab.clearOrphans()`）：

- **孤儿状态** = 所在资产仍被引用、但该状态没有任何章节引用；**孤儿资产** = `scope='chapter'` 且没有任何章节引用的整条资产。
- **两条豁免**（防误删）：① 资产存在 `variantId` 为空的引用（旧数据语义 = 引用该资产全部状态）→ 该资产全部状态豁免；② `scope='project'` 的资产不动。
- 判定只看章节引用，**不看分镜绑定** → 删除后必须全项目跑 `repairDanglingBindings`（`clearOrphans` 里已做）。
- 执行前 `window.confirm` 列出条数与"其中 N 个已有参考图/生成图"；mutate 内**用队列里的最新数据重算**一次扫描，避免用弹窗打开前的快照误删。

- **例外安全阀**：候选一个状态都没有（模型未按格式返回）时**保留旧状态**，否则一次退化返回就清空资产的视觉身份（见上表下方）；实现里即 `variants.length ? variants : asset.variants`。
- **章节引用**：每个有名字的状态一条 `LongProjectChapterAsset{chapterId, assetId, variantId, appearance}`，去重键 `assetId:variantId`；`variantId` 优先 suggestedVariantId，其次同名兜底；无状态资产保留一条无 variant 引用。**每次确认会先删掉本章全部旧引用**，所以旧状态即使本体还在也不再挂在本章。
- **悬空绑定**：删状态 → 分镜上 `model/manual/chapter-range` 来源绑定的 `visualVersionId` 失效（`syncPanelsAutoBindings` 只重算 auto-text）→ 必须 `repairDanglingBindings` 回落 `defaultVariant`，**全项目范围跑**（悬空即坏数据）。`PanelGenAssetTab.confirmExtraction` 现在**无条件**跑（原先有 `mode === 'override'` 判断）。
- **提示**：候选缺 `suggestedAssetId` 时确认会 toast 报错（防御性分支，当前审核页没有改归属的入口，解析器也不会产出这种组合）。
- **遗留观察（未改）**：`appearance` 按**候选**粒度标（`candidate.suggestedAssetId ? 'reused' : 'introduced'`），所以「复用已有资产但新增了状态」也记 reused，语义略不准。

## 三之三、信息 tab 的手动增删（2026-09-28 新增）

资产 tab 下分三个子视图：**信息**（识别与建档）/ **生图工作台**（生产）/ **图片**（浏览）。手动增删只在**信息** tab，工作台是纯生产视图（已还原，不留入口）。

**新建**：审核页左列底部「＋ 新建资产」→ `AssetCreateModal`（z-130，类型三选一 + 名称 + 描述）→ `PanelGenAssetTab.createAssetManually()`：建 `scope:'chapter'` 资产 + 一条名为「默认」的视觉状态（anchor「全章默认」）+ 本章引用 → 阶段只升不降推到 `assets-ready`。

**⚠️ 建资产写章节引用必须用 `origin: 'extraction'`（或不写 origin），绝不能写 `'manual'`。** `buildExtractionConfirmResult` 重建本章引用时只保留 `origin === 'manual'` 的条目，而 `scope:'chapter'` 的资产本体会被过滤掉 —— 引用写成 manual，下次「确认本章资产」就留下指向已删资产的**悬空引用**，且 manual 引用不参与悬空清理，成为清不掉的死数据。

**删除**：审核页左列**每一行**候选项 hover 出垃圾桶图标（scoped CSS，非 Tailwind `group`）。含义随候选是否命中已有资产而分：

| 情况 | 判定 | 动作 |
|---|---|---|
| 命中已有资产 | `candidate.suggestedAssetId` 能在 `assets` 找到 | emit `delete-asset` → `PanelGenAssetTab.deleteAsset()`：改 `data.assets` 后**基于删完的列表**跑 `repairDanglingChapterAssets` + 全项目 `repairDanglingBindings`。确认文案从 `assetUsage` 列「N 状态 / M 图 / K 章节 / J 绑定」 |
| 纯新识别（未入库） | 找不到对应资产 | emit `remove-candidate` → `removeExtractionCandidate()`：只改 `run.candidates`（`updateRun`），**不动库**。已 `confirmed` 的 run 拒绝并提示重新确认 |

**「确认本章资产」可重复执行**：`canConfirmReview` 放行 `completed` 或 `confirmed`，`confirmExtraction()` 本身幂等（同名状态复用 id、重算绑定），按钮文案随之切「确认」↔「重新确认」。确认成功后 `LongProjectAssetTab.runConfirm()` 自动把视图切到 `workbench`。

**「本次识别」与「本章已有」不做两套清单**（用户明确否掉）：信息 tab 只展示本次识别，未确认时顶部给琥珀色提示条 +「去生图工作台」按钮（`pendingConfirm` = `latestRun.status === 'completed'`）。「识别遗漏的资产」应在提取阶段解决，不靠第二套清单兜底。

## 四、确认后分镜绑定回填

`backfillPanelAutoBindings` → `promptAssetService.syncPanelsAutoBindings`（分镜编辑/合并/拆分也跑同一引擎）：

- 扫描每页 `content + dialogue + narration + imagePrompt`，出现资产名（≥2 字、含别名、长名优先）且未绑定 → 新增 `matchSource:'auto-text'`（视觉状态优先延续上一镜，否则章节范围默认）。
- `auto-text` / `manual` 绑定但名字从文本消失 → 移除（**文本是绑定的事实来源**）；`model/chapter-range/unmatched` 不参与增删。注意 `manual` **不是**「删不掉的豁免」—— 它只表示用户指定过状态（不改状态 + 触发其后各镜延续重算）。
- 所以：**分镜画面写"她"而不是角色名的不会被绑上** —— 设计意图（防误绑），不是 bug。这也是「描述即事实」口径的代价：描述里语义提及但画面上不出现的资产（如「向下方广场人群高喊」）同样会被绑上、进参考图清单。
- **画面描述写完必须回填绑定（2026-09-22 修根因）**：`LongProjectStoryboardTab.syncBindingsAfterPromptWrite(promptOverrides)` 是唯一入口（描述并入扫描文本 → 重算整章 → 一次性写回；只取 assetBindings/cells，`imagePrompt` 不落 panel）。四条路径全接：整章推导 `runChapterPrompts` / 单镜推导 `runSinglePrompt` / 导入外部描述 / 人工编辑 `savePromptEdit`。**新增任何写描述的路径都必须接上**，否则描述里提到的资产不进绑定也不进参考图清单（表现：中栏里该资产消失、取图凭空少图）。分镜生成与重新导入另需在 `migratePanelArtworks` **之后**再同步一次（`useStoryboardRun.syncBindingsWithArtworkPrompts`），否则迁移过来的旧描述会漏。实测某章 13 镜 18 条描述：待核对项 13 → 0。

## 五、资产提示词回填（协议 · 解析器）

- **返回格式写进模板内容，运行时不追加协议段（2026-09-15 最终态）**：结构说明集中在 `OUTPUT_FORMAT_SPECS`，由 `withFormatSpec()` 内联进 `RECOMMENDED_TEMPLATES` 每条 content 末尾【返回格式】段；`renderPromptTemplate` 只做变量替换。设置页**没有「输出协议」编辑框**，只在需要解析的环节底部显示一行提示（`story` 为 JSON）。`outputProtocol` 字段已删，存量值忽略、不做迁移。
  - ⚠️ 代价：格式约定可被用户改坏 → 底部那行提示必须保留。
  - ⚠️ 存量模板 content 无【返回格式】段 → 建议点「填入推荐模板」补齐。
- **谁真需要解析**：`storyboard`（`parseStoryboardResponse`/`parsePanelBlock`）、`extract`（`parseAssetExtractionResponse`）、`asset-prompt` 批量一次性（`parseAssetPromptResponse`）、`story`（旧 JSON）。**不需要**：`analysis`/`script`（整段入库）、`panel-prompt`（**所谓批量是逐镜循环单次**，纯文本落库）、`style`（不调模型）。
- **统一返回 Markdown，批量与逐条同格式**：asset-prompt 用 `ASSET_PROMPT_FORMAT`（`【资产名｜状态名】` + 正文）。逐条/单条重写走 `extractSinglePromptText()`：单目标跑同一管线，命中取正文，未命中剥包装退化整段。
- **单管线多层容错**（`assetPromptParser.ts`）：归一化 → 多形态头识别 → 模糊名字匹配 → JSON/序号容错 → 顺序兜底 → 诊断 `stage: ok|bracket|json|indexed|order|none`。**两遍法**：候选头必须先 resolve 成功才算头，否则正文行会被误判为头。**顺序兜底安全阀**：只有段落数严格等于目标数才 1:1 回填，条数不等不猜。模糊/顺序命中要在 UI 标出让人核对。全失败抛 `AssetPromptParseError`，自带 diagnostics（可查看/复制原始返回）。

## 六、模板类型 × 解析机制（8 类全景）

**只有 3 类需要结构化解析**：`asset-prompt` / `extract` / `storyboard`；其余整段消费零解析。

| | asset-prompt | extract | storyboard |
|---|---|---|---|
| 范式 | 段落切分 + **名字查表** | **标题栈** | **行级分派状态机** |
| 归属依据 | 与预设状态清单比对 | 标题位置 | 当前页/格上下文 |
| 层级容忍 | — | ❌ 严格 1/2/3 个 `#` | ✅ `#{1,6}` 任意 |
| 失败后果 | 整批对不上 | 0 个资产 | 0 页 |

- **闭集 vs 开集**：asset-prompt 是闭集（发 8 个状态必须 8 段对上）→ 本质是**查找问题**，模型名字漂移就整批废，**只有它会报「协议与解析不匹配」**；extract/storyboard 是开集 → **位置即归属**，不比对名字。
- **共同缺口**：三处都不剥 ``` 围栏、都不去前言结语（asset-prompt 有 `normalizeModelOutput`，另两处没有）→ 归一化层待统一。三处都是**正则逐行近似 Markdown、不建 AST**：好处是半吊子 Markdown 也能收，坏处是 `**加粗**` 当标题认不出。

## 七、分镜 ↔ 资产视觉状态绑定（2026-09-17 定稿，当日迭代）

### 7.1 数据模型

`LongProjectStoryboardAssetBinding`（分镜上每个资产一条）：

| 字段 | 语义 |
|---|---|
| `visualVersionId` | 本镜用的视觉状态 id。**全自动推导，无手动切换入口**（见 7.2） |
| `selectedImageIds` | 本镜使用的参考图，**单选、至多一个元素**。为空 = 从未手动选过 → 取该状态**第一张**（见 7.3） |
| `referenceImageIds` | 绑定时的快照，仅作兜底。**与 `selectedImageIds` 分开**，别把"快照"和"本镜选择"混进一个字段 |
| ~~`stateSource`~~ | **已删除**（2026-09-17）：手动切状态的功能整体移除后它永远是空的 |

### 7.2 视觉状态完全自动（手动切换已移除）

状态由 `syncPanelsAutoBindings` 推导（描述写入后由 `syncBindingsAfterPromptWrite` 触发），三档回退：
1. **延续上一镜**（`lastVariantByAsset`，按 order 边扫边累积，不是全局一次算）；
2. **章节范围默认**（`defaultVariant`：`chapterRange.startChapterId` 不晚于当前章的状态里取最晚的那个）；
3. 筛不出 → `variants[0]`。

- 提示词框保存（500ms 防抖）与分镜内容框保存（失焦 → `savePanelEdit` → `autoSyncBindings`）都会重扫，绑定跟着文本走；**推导 / 导入画面描述**写库后同样重扫（`syncBindingsAfterPromptWrite`，2026-09-22 补上）。
- 审计与一键补绑见 `MEMORY.md`「绑定审计与一键补绑 = 待核对区唯一呈现位」段。
- `matchSource` 五态：`model`（字段写了 `资产名（状态名）`）/ `chapter-range`（字段只有名字）/ `auto-text`（文本扫名字，**只有它会被自动增删**）/ `manual` / `unmatched`。
- **已删除**：`setBindingState`、`PanelAssetTabs` 的「切换状态」按钮与状态菜单、作用域 chips、`stateSource` 标记。原先"直接写受影响分镜、不做运行时轨道"的设计随之不再需要。

### 7.3 参考图取用口径（**单选**，五处必须一致）

**`resolvePanelRefImage(variant, binding)`（`panelPromptService.ts`）是全项目唯一实现**：

```
手选过 [X] 且 X 仍在 variant.referenceImageIds 里 → X
否则（未选过 / X 已被删）                          → referenceImageIds[0]
该状态没有参考图                                    → undefined（不带参考图）
```

- ✅ **「未选」不物化写库**：空数组即代表"取第一张"，资产内图换序/删图后本镜自动跟随，不会留过期快照。
- 历史数据里存了多张（旧的勾选子集语义）→ 只认 `[0]`。
- 五处消费点（排查时容易漏掉 2、5）：
  1. `LongProjectStoryboardTab.currentRefGroups`（右栏「参考图设置」）
  2. `LongProjectStoryboardTab.panelRefImages`（**整镜生成**走的路径，原先 flatMap 全部图）
  3. `PanelAssetTabs.selectedImage`
  4. `assetUsageService.buildAssetUsageIndex`（工作台「N 镜」角标）
  5. `AssetVariantCard` 图片角标（消费 4 的结果）
- 锁死语义的回归测试：`tests/modules/panelRefImage.test.ts`。

### 7.4 引用展示（`services/assetUsageService.ts`）

`buildAssetUsageIndex({ assets, chapterAssets, storyboardRuns, chapterNameOf })` → `{ variants: Map<variantId, { chapterNames, panelCount, imagePanelCount }>, assets }`。

- 章节引用来自 `chapterAssets`（`variantId` 为空 = 引用该资产全部状态 → 归给该资产全部状态）；
- 分镜引用来自 `storyboardRuns[].panels[].assetBindings`，按 `panelId` 去重；`visualVersionId` 缺失回落该资产第一个状态；
- 图片级统计走 7.3 口径：**一个分镜一个状态只贡献一张图**（单选），故 `Σ imagePanelCount = panelCount`；
- 展示：`AssetVariantCard` 状态头 chip「被 N 章 · M 镜引用」（M=0 且有章节引用时转琥珀 + 文案「暂无分镜绑定」）；每张参考图左下角「N 镜」角标 + 边框转青色；
- 数据通路：`LongProjectAssetTab`（有 project 全量数据）→ `PanelGenAssetTab`（补 `storyboardRuns` / `chapterNames` 两个 prop）→ `LongProjectAssetWorkbench`（`usage` prop）→ `AssetVariantCard`（取 `usage.variants.get(variant.id)`）。

### 7.5 分镜侧交互（`panel-gen/`）

- `PanelAssetTabs`（中栏底部）：三 tab 展示绑定；**唯一手动干预 = 点缩略图选本镜用哪张图**（单选，已选那张带青色边框 + ✓，右上角放大镜看大图不改变选择）。状态 > 1 时不再有切换入口；「无参考图」按钮跳资产生图工作台；「更换图片」写回资产库（对所有引用分镜生效），与"本镜选哪张"是两件事。
- `PanelPromptPanel` / `PanelContentEditor`：文本内资产名按类型着色高亮 + 悬停出资产卡（**纯展示**：资产名 + 类型 tag + 当前状态名 + 参考图网格，青色框标出本镜实际用的那张，点图看大图）。
  - **已废弃（2026-09-22）**：输入框高亮整套移除（`useAssetHighlight.ts` 已删），此处仅存历史记录。
  - 高亮判定 = **名字命中资产库**（不按 `assetBindings` 过滤）。
  - 分镜内容框**不接** `onPick`（点资产名弹大图会打断定位光标的编辑操作）；提示词框保留。

### 7.6 编辑器往返必须无损（2026-09-21 定稿，**别再踩**）

**铁律：文本里写了什么，`serialize → parse` 往返后还得是什么。**

右栏「分镜内容」输入框走 `parsePanelBlock`（`storyboardService.ts`），它**不带资产上下文**——内部就是
`parseStoryboardResponse('## 分镜 1\n' + text, [], '', {})`，空 assets / 空 chapterId / 空 chapterOrders。
所以编辑器解析出的绑定**必然是 `unmatched`**（`assetId` 空）。此时**必须保留文本原样的状态名**：

```ts
visualVersionName: variant?.name ?? (asset ? undefined : visualVersionName)
```

- 资产**未命中** → 保留原文状态名（唯一依据：让 `serializeBindings` 能原样写回 `资产名（状态名）`）。
- 资产**命中** → 口径不变，只存实际匹配到的状态名（保证「显示状态」与「发送图片」是同一个状态）。

**踩坑后果（2026-09-21 实修）**：丢了状态名 → `serializeBindings` 只写回资产名 →
① 输入框里 `出场资产：测验魔石碑（萧炎测验·三段显示）` 被**悄悄改写成** `出场资产：测验魔石碑`（用户报「输入了之后变成了另外的样子」）；
② `savePanelEdit` 重解析只剩名字 → 状态落到 `defaultVariant()`，而它**同章多状态且无唯一默认时返回 `undefined`**
（判据只有章节级 `chapterRange`/`firstAppearanceChapterId`，同章内切换无法区分）→ `visualVersionId` 为空 →
`resolvePanelBindings` 直接 `continue` → 取图清单 / 中栏里该资产**消失**（表现为「导入没绑定成功」）。
留了名字后，`resolvePanelBindings` 里 `find(item => item.name === visualVersionName)` 的兜底也能救回来。

- 回归测试：`tests/modules/panelEditRoundTrip.test.ts`（7 例，锁死往返无损 + 不悄悄改写文本 + 重解析还原同一 id）。
- **编号不参与持久化**：编辑器保存后 `A1` 前缀会被 `splitVariantCode` 剥掉，这是**预期行为**（落库的始终是资产 id + 状态 id），别当 bug 修。
- 排查同类问题的顺手工具：真实数据在 `%APPDATA%/gzh-layout/comic-gen.json`（project → `longProjectData`），
  可直接读 `storyboardRuns[].panels[].assetBindings` 判定「数据层」是否有责，再决定查 UI 还是查解析。


### 7.7 视觉状态的来源标记 `origin` 与「非提取产出」豁免（2026-10-05 定稿）

`LongProjectAssetVariant` 新增 `origin?: 'extraction' | 'manual'`，语义与 `LongProjectChapterAsset.origin` **完全同款**：
**缺省（旧数据 + 提取产出）一律按 `extraction`**，所以旧库行为不变。

- `manual` = 不由「资产提取」产出：用户手工新建，或程序按规则补建。
  历史生产者是 `cameraSheetSpec.buildCameraSheetVariantDraft`（场景「机位图」状态）——
  **2026-10-25 起机位图改为「状态里的一条提示词」，不再产生 manual 状态**（§7.8），
  但这条豁免必须留着：老项目里的「机位图」状态还在，且新增同类「程序按规则补建的状态」仍要照此办。
- **为什么必须存在**：`assetExtractionConfirm.applyCandidatesToAsset` 的口径是「视觉状态按候选状态**整表重建**，
  本次未出现的旧状态一律删除」，而 `extract` 模板**永远不会输出「机位图」** → 用户下一次确认提取结果时，
  刚生成的九宫格状态连同已出的图会被**静默删除**（无提示、不可恢复）。

三处消费口径（**新增同类状态时必须三处一起过**）：

| 位置 | 口径 |
|---|---|
| `applyCandidatesToAsset` | 重建后**追加保留** manual 状态；同名/同 id 被候选命中的已走正常重建分支，不会重复两条 |
| `selectDroppedVariants` | manual 状态**不算「本次未出现」**（审核页提示 + 影响面统计共用此函数） |
| `storyboardService.defaultVariant` | 只从**非 manual** 状态里挑默认；仅当资产只剩 manual 状态时才退化为全体（此时才可能返回 undefined） |

⚠️ 另有一条**尚未修**的资产级风险：用户**手工新建**的章节资产（`PanelGenAssetTab.vue` 的 createAsset 流程）
在 `buildExtractionConfirmResult` 里会被 `nextAssets` 过滤器整条丢弃（判定只看 `scope`/本章引用/跨章引用/`suggestedAssetId`），
且变体级的 manual 豁免对它无效 —— 属资产级覆盖语义，改动前需先与用户确认。

### 7.8 场景机位图 = **视觉状态里的一条提示词**（2026-10-25 二次改版，最终口径）

**不是新视觉状态**。场景的九宫格机位图现在是场景视觉状态 `genPrompts` 里的一条候选提示词
（`label === '机位图'`）。沿革别改回去：

1. 程序按「出镜 ≥2 页／跨章复用／机位变化」机械补建状态 —— 判不了「会不会穿帮」，`sceneRefSheetNeeds.ts` 已整文件删除；
2. 用户手动新建一个 `origin:'manual'` 的「机位图」状态 —— 九宫格混进场景成品图、多占一个 tab、多一套参考图，用户否掉；
3. 现在 = 一条提示词，同一个状态、同一批成品图。

**口径**（`services/cameraSheetSpec.ts`）：

| 项 | 口径 |
|---|---|
| 入口 | 卡片内**提示词按钮组最左**（输入框上方右侧第一个）的「机位图」按钮；`asset.type === 'scene'` 且**本状态有成品图**才可用（没图就没得选参考图） |
| 参考图 | 点按钮 → 弹窗从**本状态成品图**（生成图 + 自上传图）单选一张 → 记在**这条自己的** `slot.baseImageId` 上，**不进** `variant.referenceImageIds`（2026-10-26 用户拍板）。切到机位图条时参考图区**只显示这一张**（`visibleReferenceImages`），普通条的参考图不发给机位图；上传 / 从资产选择按钮在该条下隐藏，换图只走上面的「机位图」按钮。🔴 **没有「母图」概念**：不拼独立段落、不打角标、没有条级参考图数组 |
| 只生成一个 | 同一状态最多一条机位图条：已存在 → 弹窗预选当前参考图，确定只换图（不新建第二条） |
| 提示词 | 新建时**自动灌模板并填进输入框**（`CAMERA_SHEET_SLOT_PROMPT`），不留空框；之后可自由改 |
| 🔴 图号 | 正文**只存占位符 `{基准图}`**（`CAMERA_SHEET_REF_TOKEN`），不存「图3」。输入框显示与最终提示词拼接都走 `renderCameraSheetPrompt(text, n)` 现算；`n` = 它在本次实际发送数组里的序号。因为机位图只发「共用属性图 + 这一张」，**`n` 恒为「共用属性图数 + 1」**。写回库走 `encodeCameraSheetRef(display, n)` 还原成占位符 —— 否则用户改一个字保存就把当时的图号写死了。算不出（还没选 / 被删）→ 降级成「指定的参考图」，**绝不谎报编号** |
| 模板正文 | 3×3 九宫格 + 9 个固定机位语义 + 每格标数字 + 「以{基准图}所示空间为唯一基准、只改机位」+ 不出现人物 |
| 取图顺序 | 共用属性图（拼了才发）→ **这一张基准图**（`cameraSheetRefImages(shared, slot)`）；普通条仍是「共用属性图 → 状态参考图」。图号与参考图区缩略图上的「图N」角标同源 |
| 参考描述 | 🔴 **机位图条不拼** `variant.referenceNote`：那段话的图号是按「共用属性图 + 状态参考图」算的，而机位图不发那批图 → 拼上去等于描述一张不存在的图（卡片上也隐藏该按钮） |
| 删图清理 | 原图（成品图）被删 / 参考图区点删 → 一并清掉对应条的 `baseImageId`（`withoutCameraBase`），正文自动降级、生图前 `toast` 提示重新选图；批量生图遇到没基准图的机位图条直接跳过并计失败 |
| 默认拼接 | `attachShared: true`（用户指定）：九宫格与场景默认图要同一套画风约束；关掉则共用属性文字与图都不发 |
| 版式豁免 | `resolveLayoutPrompt(config, type, cameraSheet)` 第三参布尔：机位图条不拼场景全景版式（「单张单格、不要多视角」与九宫格正相反） |
| 生成结果 | **存进这个视觉状态**（`generatedImageIds`，用户指定，图墙里直接看得到）+ 同时记 `variant.cameraSheetImageIds` 作来源标记 |
| 分镜 | `resolvePanelRefImage` / `PanelAssetTabs` 走 `storyboardVariantImages`（= `effectiveVariantRefImages` 再排除 `cameraSheetImageIds`）—— 九宫格绝不进漫画格参考图；图墙 / 资产库缩略图照常显示 |
| 自动写入防护 | ① `allPromptTargets` 排除「当前选中条是机位图条」的状态；② 卡片「AI 重写 / 生成提示词」按钮对机位图条**直接隐藏**（`v-if="!isActiveCameraSheet"`，不是禁用 —— 用户指定）；③ `buildOverwriteActiveSlotPatch` 遇到当前选中是机位图条时**落到第 1 条**（提取确认 / 批量 / 导入回填都不会冲掉九宫格规则） |
| 历史数据 | 旧的「机位图**状态**」不删不迁移：`isCameraSheetVariant(name)` 仍用于版式豁免，`origin:'manual'` 提取豁免（§7.7）继续保留 |

⚠️ **新增任何「只服务某类状态」的规则，别再写进系统模板** —— 写成「状态自己的那条提示词 + 新建时自动灌的默认文本」。

⚠️ **字段沿革**：`GenPromptSlot.baseImageId`（基准参考图地址，**这条自己的**一张图）取代了更早的 `refImageIds: string[]`；
`normalizeGenPromptSlot` 读旧数据时把 `refImageIds[0]` 迁移成 `baseImageId` 并不再写回，别让两套字段并存。
2026-10-26 起它**不再是指向 `referenceImageIds` 的指针**，所以 `baseImageId` / `cameraSheetImageIds` 都必须进
`electron/services/comic-database.service.ts` 的 `IMAGE_FIELD_KINDS`（否则内联 base64 永远不外置，
外置后两边 URL 不一致还会让「排除九宫格」的比对失效）。

⚠️ **`slot.text` 存的是占位符、`model.prompt` 存的是渲染后的显示值** —— 卡片里任何「读正文显示」的地方走 `displaySlotText()`、
任何「写回库」的地方走 `storeSlotText()`（`commitDraft` 已改）。还要 watch `sharedImageCount / attachShared`，
换位后重新渲染输入框（非 dirty 时才覆盖）。**状态参考图的增删已经不影响机位图图号**，不用再 watch `referenceImageIds`。
交付命名旧约定 `LOC-<场景名>-机位图.png` 已随模板段删除，不再强制。

### 7.9 人物四联设定版式：**整张图只保留一处高分辨率人脸**（2026-10-05 定稿）

`asset-prompt` 人物版式已从「右侧大脸 + 等宽三视图」改为**横向 1×4 非等宽四联图**：

| 格 | 内容 |
|---|---|
| 1 | **2:3 竖幅**脸部大特写（明显最宽），裁切至锁骨、脸部占该格主要面积、直视镜头 |
| 2 | 正面全身 A-POSE，**画幅从颈部中段以下开始、头部完全在画幅之外** |
| 3 | 3/4 前侧全身 A-POSE，**同样从颈部中段以下开始** |
| 4 | 背面全身 A-POSE，**完整保留头部至脚部**（只给后脑与发型背面），背对镜头看不到脸 |

背景光线：影棚中性灰（18%）无缝背景 + 柔和伦勃朗光（45° 侧上方主光、柔和三角光斑）+ 自然阴影与清晰皮肤细节。**无文字、无标注**（旧版的「基础信息卡」与 `FRONT/SIDE/BACK` 标志已删）。

**为什么**（用户实践结论，属参考图可读性红线）：一张图总像素有限，全身格里再容一个人头，脸只剩几十像素 → 下游分镜生图参考到的是**糊脸**。人脸只在第 1 格以高分辨率出现一次，其余格把画幅让给服装。

⚠️ **写这类「反直觉裁切」版式时必须显式声明「这是刻意的」**：模板里必须有
`这是刻意的版式，把画幅让给服装，不是裁切失误，不要补画头部与五官`。
图像模型见「全身照缺头」会当失误主动补上——**不写这句，机制当天失效**。
同理，背面格要单独说明「完整保留头部，但背对镜头看不到脸」，否则「裁头」规则会被套用到背面格、丢掉发型背面资料。

⚠️ 连带口径（改版式必查这四处，否则同口径留双份自相矛盾）：【转译要求】「最小必要补全」举例、
【禁止项】版式类否定句清单、【自查】、模板 `description`。

### 7.10 缺图门禁 `panelRefReadiness`（2026-10-05 新增模块）

绑定审计**不看图存不存在**：绑定齐全、审计全绿，但该视觉状态没有成品图时，
`buildPanelRefManifest` 的 `if (!image) continue` 会**静默剔除**（少发参考图、零告警）。
补齐者：`src/modules/comic/services/panelRefReadiness.ts` 的 `auditPanelRefReadiness`
（与生图共用 `resolvePanelAssetStates` + `resolvePanelRefImage`，判定必然一致）。

三条口径（新增同类门禁时照此）：
1. **必须独立成模块** —— 依赖方向 `promptAssetService` ← `storyboardService` ← `panelPromptService`，放 `promptAssetService` 会成环；
2. **顺序按 `ASSET_REF_ORDER` 自己再排** —— `resolvePanelAssetStates` 返回的是**绑定声明序**，`buildPanelRefManifest` 才重排编号；
3. 中栏「缺参考图」占位就是它（amber + `ImageOff`），**不要再新增占位种类**。

生图前**只提示不拦截**。

### 7.11 `fixedTraits`（固定特征）是**空字段**

两条生图路径（`buildTargetList` / `buildSingleAssetPrompt`）都读它，但 `assetExtractionConfirm` 写死 `[]`，
**全项目没有任何写入方**。想让它生效需改 5 处。

### 7.12 时间戳语义：判断「内容变过」只能用 `createdAt`

`updatedAt` 会被绑定重算 / 悬空修复 / 覆盖确认反复推高，拿它比对必然误判
（分镜页 `assetsChangedAfterStoryboard` 用 `run.createdAt`）。
一键重推必须复用顶栏链路，不要另写生成逻辑。
### 7.13 生图工作台的资产口径 = **本章引用**（零引用必须空态，不许回退全量）

2026-10-06 修「不同章节的生图工作台是同一组数据」。

- **唯一口径**：`PanelGenAssetTab.workbenchAssets` 与「图片」tab 的 `selectedChapterAssets`
  （`chapterAssets.filter(entry => entry.chapterId === 本章)`）**必须一致** ——
  本章没有引用条目 = **本章没有资产**，走空态（`LongProjectAssetWorkbench` 左「本章暂无资产」+ 右侧指引）。
- **曾经的反面**：`if (!selectedChapterAssets.length) return 全项目 assets` 兜底 ——
  没做过提取的章节（项目「长篇」的「222」）因此在工作台里看到并**能直接操作「111」的资产**
  （改提示词 / 生图 / tab 上的「提示词 x/y」进度也是别章的）。
- **通用判定**：**按章节归属的数据，一律没有「回退全量」这条兜底**。
  兜底只会把「本章还没数据」伪装成「有数据」，症状就是「不同章节显示同一份」。
  零数据要显示空态 + 指向产生数据的入口（这里是「信息」tab 的提取确认）。
- 数据自查：`comic-gen.json → projects[] → longProjectData.chapterAssets`
  里某章一条都没有，就是本章从未提取/确认（也没有手动建资产、没有跨章引用）。

### 7.14 asset-prompt 口径翻转：从「转译器」到「设定稿撰写者」（2026-10-07，用户实报要求）

**用户原话**：模板「不好感觉」，主力场景就是画资产；人物**只需要**「性别、年龄、身高 + 外貌特征 + 详细服装」，
场景道具同理；**除变量提供的也可自行脑补设计出来**，「每一份资产描述设计出来」。

**核心翻转**：删掉旧铁律「**清单是唯一事实源、不得补写清单没有的资产事实**」（`最小必要补全` 整节）——
新的三条硬边界写进模板：

| 边界 | 内容 |
|---|---|
| 【清单怎么读】 | 优先级 **固定特征**（逐字必写）> **资产描述**（身份基准）> **属性字段**（身份/职业/时代/地域）> **视觉描述**（本状态差异点）。⚠️ 这是模板**首次**告诉模型要读「固定特征」与 attributes |
| 【清单优先，脑补补全】 | **必须补**（不补画不出来：颜色/材质/款式/尺寸/磨损）／**克制补**（强身份特征取最合理最不抢戏的值）／**禁止补**（冲突、改时代地域身份、新增清单外实体、情绪动作台词镜头） |
| 跨状态一致 | 同一资产**所有状态共用同一套身份取值**（性别/年龄/身高体型/脸型/发型/肤色/识别锚点）。**零矛盾优先于「写得更丰富」** |

**逐层维度（模板写死顺序）**：人物 = 性别与年龄段 → 身高与体型 → 外貌特征 → 识别锚点 → **详细服装（每件给全 款式＋颜色＋材质＋版型＋装饰细节）** → 妆造与配饰；场景 = 空间类型与用途 → 时代与地域 → 尺度与结构 → 材质 → 固定物件位置 → 光线 → 使用痕迹；道具 = 用途与轮廓 → 各面差异 → 尺寸参照 → 材质纹理 → 结构细节 → 磨损形态。

**改动文件**：`promptTemplateRegistry.ts`（正文 `content` + `ASSET_PROMPT_FORMAT` + `description` 三处同改）／
`assetPromptService.ts`（单条 fallback 的【写作要求】）／`tests/features/promptTemplateRegistry.test.ts`（新增一整组断言，
并把 `清单是唯一事实源`／`清单没写的特征不要编造`／`最小必要补全` 列为**必须归零**的旧口径）。

⚠️ **下游读不读得到**：`buildTargetList` 里 attributes **只取前 8 项**（`src/modules/comic/services/assetPromptService.ts`）。
新口径下模型要「照守属性字段」，被截断的属性它会**脑补**——属性多的项目要留意。

### 7.15 人物「性格」字段：落资产级 attributes，不进视觉描述（2026-10-07，用户实报要求）

> ⚠️ **字段名已被 §7.16 修正为「气质」**；本节其余口径（落 attributes、不进状态视觉描述）不变。

用户要求：人物资产提取要带「性格」（如高冷、开朗）。落点与口径：

- **落 `attributes['性格']`**，写成资产级字段行 `- 性格：高冷、寡言`。
  `parseCandidateContent`（`services/assetExtractionService.ts`）对白名单外的 key 一律收进 `attributes`，
  所以**零代码落地**，提取审核页与资产库「信息」tab 自动显示。
- 🔴 **禁止写进「视觉描述」**：性格是抽象属性，混进视觉描述会诱导生图把它画成一张带情绪的脸，
  而设定图要的是长相与穿着本身。模板正文、格式段、自查三处都写死了这条。
- **下游读取**：`assetPromptService.buildTargetList` 把 `attributes` 前 8 项拼进状态清单 → `asset-prompt` 读得到；
  asset-prompt 的责任是把性格化成**静态可读的气质**（高冷 → 眼神清冷疏离、唇线平直、配色偏冷），
  **不是情绪**——不许写成表情动作与台词。
- ⚠️ **单条路径已补 attributes**（`buildSingleAssetPrompt` 原先不读 attributes → 逐条重写拿不到性格，与批量口径不一致）。
- ⚠️ `attributes` 仍是**前 8 项**截断（人物补充属性通常 5 项：身份／阵营／职业／年龄阶段／性格，够用）。
- ⚠️ 存量模板优先：`extract` 与 `asset-prompt` **两个都要重新「填入推荐模板」**；存量资产要重跑提取才有性格。


### 7.16 「性格」→「气质」，并照 character-casting-studio 补面部张力与人物差异矩阵（2026-10-07，用户口径修正）

用户原话：「也不是性格，应该是气质」，并给出参考 skill
`dacnay816y62-hub/character-casting-studio-skill`（写实人物 casting 设计），要求结合本项目改造。

**口径修正（三处同改）**：

| 位置 | 改前 | 改后 |
|---|---|---|
| 字段名 | `- 性格：高冷、寡言` | `- 气质：清冷、克制、有距离感` |
| 落点 | 只给一个抽象词，下游自己猜 | **拆两处**：基调词 → 资产级字段行；静态落点 → 资产「描述」第 3 维（面部张力） |
| 生图侧 | 「化成静态可读的气质」（容易写成「神情偏淡」这类**表情**） | 「落成**看得见的静态生理结构**」，且**限定四处**：眉眼舒展度/眉头间距、唇角走势、咬肌与下颌松紧、目光状态 |

🔴 **为什么必须限定落点**：旧写法「高冷 → 眼神清冷疏离」会被生图读成一张**当场的表情**，随剧情情绪漂走；
面部张力（间距、走向、松紧）是**长相**，跨状态不变。**通用判定：气质的落点必须写成可测量的结构量，
不能写成形容词。**

**从该 skill 搬过来的两条新规则**：

- **补全的取舍顺序**（写进 `extract`【脑补原则】与 `asset-prompt`【清单优先，脑补补全】）：
  `清单硬事实 > 气质 > 识别锚点 > 面部骨相（脸型/五官结构/颧骨与下颌）> 具体取值（发色/肤色/材质/颜色）> 装饰性细节`。
  出处是它的 `character temperament > identity memory anchors > realistic human bone structure > ...`。
- **人物差异矩阵**（替换原「剪影可辨与体型差」）：同章主要人物**两两至少 5 维**明显不同，
  维度共 12 个（脸型/眼型眼距/眉形眉头间距/鼻型/唇形唇角/下颌线/发长发质/肤色区间/年龄感/体型剪影/气质基调/识别锚点），
  反面样本写死「鹅蛋脸＋黑色直发＋大眼睛＋高鼻梁＋中性表情」。出处是它的 identity matrix（`not sisters, not twins`）。

**骨相维度补齐**：第 2 维补「颧骨的高低与位置、下颌线的走向与宽窄」；第 3 维改名「五官特征与面部张力」。

⛔ **刻意不搬**：① 摄影层（蜡像感/白平衡/焦段/毛孔尺度）——那是「共用属性」的画风职责，写进模板会打架；
② 它的「体态张力」落点——人物版式统一规定 A-POSE，再写体态松紧会与版式冲突。
**气质只落面部四处，不碰躯干与四肢。**

**改动文件**：`promptTemplateRegistry.ts`（`extract` 6 处 ＋ `asset-prompt` 5 处 ＋ `analysis` 人物卡 1 处）／
`assetPromptService.ts`（单条 fallback 的【写作要求】）／`tests/features/promptTemplateRegistry.test.ts`／
`tests/features/promptBuilders.test.ts`。
`analysis` 那处同步是为了**消歧**：它的「气质」原先指「表情、站姿、习惯动作」（叙事层），
现改为「气质基调 ＋ 静态表现 ＋ 叙事表现」三段并列，免得与资产层的「气质」撞名。
⚠️ `script` 模板里的「角色性格」不动——那是指原文里的人物性格，不是资产字段。

⚠️ 存量模板优先：`extract` 与 `asset-prompt` **两个都要重新「填入推荐模板」**；存量资产要重跑提取才有气质。

### 7.17 删除「媒介质感锚」规则（2026-10-07，用户实报）

用户原话：「资产绘画提示词生成最后为啥都有『带有轻微漫画杂志印刷质感。』这种呢，这个规则去掉吧」。

**根因**：`asset-prompt`【去 AI 味】里写着「每条带 1 个媒介质感锚」——
取值空间封闭（纸张颗粒／网点／笔触），模型必然反复选同一个 → **退化成固定尾段**，
与同模板里已经立过的「禁止项不许写成固定尾段」红线自相矛盾；也与 `panel-prompt` 的
「媒介质感归共用属性、这里不要重复描述」**互相打架**（同工程里分镜禁止写、资产要求必写）。

**改法（5 处同改 + 单条路径 + 测试）**：
① 开头总纲与【与共用属性、版式的分工】补入「媒介质感」→ 归共用属性；
② 【去 AI 味】**删掉「每条带 1 个媒介质感锚」**，换成禁令「不写媒介质感与画风词／不给每条结尾挂同一句质感标签」，
   并点明「**去 AI 味的落点是主体自身的具体瑕疵，不是加一句质感描述**」；
③ 【用语要求】扩为「不写绘画风格、渲染画质与**媒介质感**词」；
④ 【自查】改成「有没有在末尾挂媒介质感／画风句（有就是越界）」；
⑤ `description` 括注同步；⑥ `assetPromptService.ts` 单条 fallback 同步；
⑦ 测试：`toContain('媒介质感锚')` → **`not.toContain`** ＋ 断言模板里**不得抄回该句原文**（抄了模型就会照写）。

**通用判定（值得记）**：**「每条都要带 X」只要 X 的取值空间封闭，就一定会退化成固定尾段。**
放行「每条必带」的前提是取值逐条不同且由清单决定（如不完美细节 `人物 ≥2 项`），否则一律改成「由共用属性统一拼接」。

⚠️ 存量模板优先：asset-prompt 要重新「填入推荐模板」；已生成的存量提示词末尾仍带那句，需重跑或手工删。

### 7.18 资产绘画提示词的三层拼装与「版式」归属（2026-10-05 定稿，从主记忆下沉）

**最终提示词 = 共用属性（最前）+ 参考描述 + 本类型版式 + 绘画提示词 + 共用属性（最后）**，在生图那一刻拼、不落库。
（机位图条：正文里有 `{基准图}` 占位符，拼接时渲染成「图3」；**参考描述不拼**、场景版式也不拼，见 §7.8。
它发出去的图也只有「共用属性图 + 自己那张基准图」。）

- `asset-prompt` 模板**只写主体自身**（人物＝外貌与服装／场景＝空间与光线／道具＝轮廓与材质），
  **版式绝不写进提示词正文** —— 写进去就是每条复述一遍，把外貌细节稀释掉。
- 版式住在 `AssetGenConfig.byType[type].layoutPrompt`（**每个类型一段**，旧 `layoutPrompts` 只作回落），
  推荐文本 = `services/assetLayoutSpecs.ts`，UI 在资产生图配置抽屉（先选类型、再进「版式」tab，**只有一个输入框**）。
  改版式**不必重跑提示词**。
- 三条口径：
  ① **机位图是唯一例外** —— `resolveLayoutPrompt` 按 `isCameraSheetVariant(name)` 跳过场景版式，
     那条的九宫格版式写在它自己的绘画提示词里（见 §7.8）；
  ② **字段缺失 = 从没配过 → 用推荐版式兜底**（防升级静默丢版式）；
     **字段存在、哪怕三段全空 = 用户主动清空 → 不拼**；
  ③ 版式是**纯文字、不挂参考图**，因此按类型分段**完全不动图号** ——
     这正是它优于「给共用属性块加适用类型」的原因（后者会让同一块的图号因类型而异，
     文字里的「图N」与实际发送的图错位）。

### 7.19 人物辨识度的取值约束（2026-10-22 初版 → 2026-10-23 修正）

**初版错在哪**：为让「人物鲜明」，加了【三层权重 6:3:1】【服装五步】两整节。用户当场否决——
病根不是「权重不够」，而是**资产产出的是散文、提示词阶段又扩写一遍**；权重段落只会让字更多。
保留下来的是**取值约束**（已并入 §7.20 的字段取值域）：
- 服装先定廓形（H／A／X／O／Y／T），再写领口纽扣，否则比例必失衡；
- 彩色 ≤3 种；主 60%~70%／辅 15%~25%／点缀 ≤10% 且落点固定；主色↔点缀色灰度下不能融成一片；
- 同章主要人物主色相间隔 ≥60°，服装廓形至少一处不同（撞衫比撞脸更高频）；
- 只留 1 处能被身份与处境解释的磨损，不做无意义做旧；
- 标志行同时装「识别锚点 2~3 个 ＋ 母题两处落点 ＋ 1 处视觉反差」；
- 换装＝一个剧情节拍，同一场戏内不换装；跨状态主色相与母题不变。

### 7.20 资产字段化：提取产字段、提示词只直译（2026-10-23）

**数据流**（本次改的是数据流，不是措辞）：
```
extract：固定字段行 → attributes（≤8 项）／状态「视觉描述」单行 14 键
   ↓ buildTargetList 拼成一行清单（属性只取前 8 项）
asset-prompt：按序直译 → 人物 150~220 字，无键名、无解释句、无比喻
```

**字段契约**
| 类型 | 资产级字段（`attributes`） | 状态级 |
|---|---|---|
| 人物 | 8 行：性别年龄／身高体型／脸型／眉眼／鼻唇／皮肤头发／标志／面部张力 | 14 键「键=值｜键=值」 |
| 场景 | 8 行：时代地域／空间类型／尺度／结构原点／材质／固定物件／光线／痕迹 | 写光线变化，无则「同资产字段」 |
| 道具 | 6 行：用途／轮廓各面／尺寸／材质光泽／结构细节／当前状态 | 同资产字段 |

**为什么是 8**：`assetPromptService.buildTargetList` 与单条路径都 `attributes.slice(0, 8)`。
**第 9 个字段起会被静默丢弃**，所以字段数上限是硬约束，不是审美选择。

**零代码依据**：`parseCandidateContent` 的 `else` 分支把任何「- 未知键：值」收进 `result.attributes`，
所以新增字段行不用动解析器。

**状态级为什么必须单行**：解析器只认 7 个固定键（别名/重要性/描述/视觉描述/剧情锚点/状态标签/绘画提示词），
状态块内的**未知键会落进资产级** `attributes` → 两个状态的服装互相覆盖（串层）。所以服装只能挤在
`- 视觉描述：` 一行里，用「｜」分隔。

⚠️ **不改代码的代价（已知残留风险）**：`applyCandidatesToAsset` 的 attributes 是 `{...旧, ...新}` 合并，
旧数据里的「气质」等老键不会自动清掉，会占掉 8 个名额中的一位。重新提取后若发现「面部张力」丢失，
先清掉该资产残留的旧属性键。

**提示词规则**：直译不重写；固定顺序；**不出现字段键名**；禁解释句／比喻／同义反复；字数上限
150~220（人物）／100~160（场景）／60~110（道具）；同一资产多条共用同一套身份字段，只差服装与妆造。

**测试**：`promptTemplateRegistry.test.ts` 重写 5 个用例（字段行结构、气质并入张力、直译与字数上限、
机位图例外、只写自身）；`promptBuilders.test.ts` 单条兜底断言同步。

⚠️ 同样对存量模板无效：用户已存的模板在 `comic-settings.json.promptTemplates` 优先 → 必须重新点「填入推荐模板」。

### 7.21 生图配置按资产类型分开（2026-10-25）

**用户的诉求**：人物的模型/比例和场景、道具不一样，必须**分别控制**；最后拼接的绘画提示词也各拼各的。

- 数据结构：`AssetGenConfig.byType?: Partial<Record<'character'|'scene'|'prop', AssetTypeGenConfig>>`，
  每类含 `imageModelId / aspectRatio / resolution / quality / sharedBlocks / layoutPrompt`。
  旧的扁平字段（`imageModelId` / `sharedBlocks` / `layoutPrompts` / `aspectRatio` …）**保留只读兼容**，
  由 `services/assetTypeGenConfig.ts:resolveTypeGenConfig` 回落 —— 老项目不改数据也不变行为。
- 写：`withTypeGenConfig` / `syncTypeGenConfig` 只写 `byType`，**深拷贝**（复制过去的共用属性块必须是独立对象）。
  ⚠️ 不要写回扁平字段：两套数据并存时以 `byType` 为准，写回去只会让人分不清哪份是真的。
- 读（唯一口径，别自己取字段）：工作台 `typeGenConfig(type)` → `sharedBlocksOf` / `imageModelOf`；
  `composeAssetPrompt` 的共用属性与版式、`genRefImages`、`sharedRefImageCount`、选图弹窗图号起点全部按类型取。
- **批量生图必须在循环内按 `asset.type` 现取模型与参数**：在循环外取一次 = 场景/道具套用人物的模型。
  开跑前先检查待生图的类型是否都配了模型，缺哪个直接点名。
- UI（`AssetImageGenDrawer.vue`）：**抽屉里没有类型 tab**（2026-10-25 二次调整，用户退回「顶部选类型」那版）。
  配置哪一类由 `type` prop 决定 —— 工作台按「当前选中资产的类型」传，按钮与抽屉标题都是
  「人物生图配置 / 场景生图配置 / 道具生图配置」，三个 tab 是「绘画模型 / 共用属性 / **人物版式**」（版式 tab 名随类型）。
  版式 tab **只有一个输入框**；页脚「同步到 场景 / 道具」= 把当前类型的
  **绘画模型（`imageModelId / aspectRatio / resolution / quality`）+ 共用属性（`sharedBlocks`）**深拷贝过去
  （绿色 ✓ 标记，保存时才写；取消整体不生效）。
  🔴 **版式 `layoutPrompt` 绝不跨类型复制**（2026-10-26 用户定）：三类版式是互斥的物理约束
  （人物 1×4 非等宽 / 场景全景「不出现人物与动物」/ 道具三视图「不出现人物、不出现手持」），
  而版式会被拼进最终提示词的 `【X版式】` 段 —— 从道具同步到人物 = 人物生图里写着「不出现人物」，直接画不出人。
  `syncTypeGenConfig` 里目标类型保留自己的 `layoutPrompt`（`undefined`＝没配过→推荐文本、`''`＝主动清空→不拼，
  两种状态都要原样带着）与 `concurrency`。再加字段时先问一句「这个字段能不能跨类型」。
  ⚠️ **「恢复推荐版式」按钮**（版式 tab 右上角，`fillRecommendedLayout`）是这个坑的唯一退路：
  清空后**拿不回推荐文本**（`''` 不是空值、打开抽屉不会预填），被旧版同步覆盖过也只能手写 → 点一下重新填
  `RECOMMENDED_LAYOUT_SPECS[type]`（只改草稿，保存才生效）。
  🔴 **保存只写 `byType[type]`**（`withTypeGenConfig` + `syncTypeGenConfig`）。**绝不能「三份草稿一起提交」**：
  打开人物配置点保存会把场景、道具覆盖成打开那一刻的快照（上一版就是这个坑）；
  而且抽屉里已经不预载其它两类，三份一起写会把它们清空。
- **「生图配置」按钮位置**：从工作台顶部工具行搬到**资产头右侧**（资产名那一行的最右，用户指定），
  文案带当前类型名（用户指定）。父组件 `LongProjectAssetTab` 不再有这颗按钮。
- 提示词生成的「目标生图模型」变量：三类可能各不同、批量又可能跨类 → 取**首个目标所属类型**的模型名（只影响措辞取向）。
