# 提示词工作台（src/features/prompt-studio/）

## 🔴 本地校验与交付门禁已整体下线（2026-11-06，用户决定）

- 用户判断：**本地静态校验没有意义**（关键词猜语义，既误报又降级），要求直接删除，底部只显示字数。
- 已删除：`services/promptLint.ts` 整个文件（17 项检查：模糊词 / 缺段落 / 阻断式前置 / 变量位置 / 绝对化承诺 / long-paragraph …）、`types.ts` 的 `PromptLintIssue` / `DeliveryGrade` / `DeliveryAssessment` / `DELIVERY_GRADE_META`、`promptDomain` 的 `resolveFramework` / `frameworkForDomain` / `isConcreteDomain`（只为定检查口径而存在）、`tests/features/promptStudioLint.test.ts`。
- 界面：生成 / 优化的「最终稿」底部只剩一行 `字数`（`content.replace(/\s/g,'').length`，右对齐、`h-6`、`text-[10px]`）；评分弹窗里的「可交付 / 可评审」徽章与原因列表一并去掉。
- 🔴 **采用门槛已变**：`PromptReviewDialog.canAdopt` 不再要求「交付等级 ≥ 可交付」，改为「候选稿已生成 + 复评完成 + 与原文不同」。原因：本地 block 常误报（如「首次输出前需确认」被当成阻断式前置），会把好候选稿永久锁在不能采用。要恢复门槛，请基于 AI 评分的 `blockers` 而不是本地关键词。
- 保留：`promptTemplate.parseTemplate`（变量弹窗的位置/重复检查，属确定性语法检查，见 `tests/features/promptTemplateVars.test.ts`）、AI 评分 + 试跑对比、规则文本里关于变量与异常的约束（规则仍然要求，只是不再本地拦截）。
- 别再往回加：底部状态条、等级徽章、"可交付才能保存/采用" 的判断。写得好不好由 AI 评分（六维 + blockers）负责。

## 引导对话提问密度（2026-11-06，RULES_VERSION 10 → 11）

- 🔴 **一轮一组、1-3 问**，不再是「一轮一个槽位、只问一个问题」。原因：`round` 是用户消息总数（含首条需求，`GeneratePanel.vue` 里 `round = 用户消息数`），上限 8；6 个槽位 + 1 次收尾正好顶满，任何追问都会挤掉后面的槽位。且拆开问会让模型看不到同组答案间的冲突（例：「200 字」与「覆盖 5 个方面」）。
- 三组划分：**要什么**（目标+完成定义+受众）/ **怎么做**（输入材料+方法+工具证据）/ **交付边界**（约束禁令+异常处理+输出验收）→ 3-4 轮覆盖完，8 轮内留 4 次容错。
- 四条护栏（缺一条就退化成问卷）：① 数量按实际缺口定，简单需求只问 1 个；② 每个问题独立成行 + `1./2./3.` 编号，一个编号只允许一个问号，禁止追加「如果没有…那就…」式条件追问；③ 允许部分回答——只补问缺的那几个，不重问已回答的；④ 问不出来就按默认值推进（与 `requirementRules` 第 8/9 条的 suggest 口径一致），硬问只浪费轮次。
- ⚠️ 第 9 条已改写为「不要长篇总结或复述整段对话（问题按编号列出不算罗列清单）」——旧文案「不要罗列清单」会与多问要求直接冲突。
- 🔴 **三处「可判定结构」（v11，实跑两轮补的，都是模型可以不说导致的漏）**：
  1. 组内越界 → 不靠列举范围，靠判定问句「这个问题不被回答，会影响本组要定的那件事吗？不影响就留到那一组」；
  2. 部分回答 → 强制两行对账 **「已确认：」/「还缺：」**，并给判定边界「答案必须直接回应才算已确认；只是相关/只能推出方向仍记为还缺，但写成『我按 X 理解，不对请纠正』继续推进」——不加这条边界会在「必须重提」和「不要硬问」之间死锁；
  3. 有「还缺」的那一轮**只补缺口，不得引入其它组的问题**（实测 v10 时第 2 轮补缺口顺手问了第三组的输出偏好）。
- 另加：不得向用户说出分组名（「要什么」「怎么做」），换组用问题本身过渡。
- 改规则文本必须 bump `RULES_VERSION`（现为 12），否则存量自定义规则继续生效，表现为「改了没效果」。

## 通用设计规则融合（2026-11-06，RULES_VERSION 9）

- 来源：用户提供的外部「10 条通用提示词设计规则 + 10 段框架 + 五原则」。**不做整体替换**，只吸收真实增量——现有体系在角色禁令、阻断式前置、变量块、独立评分 + 试跑对比上已强于通用版，退回去是降级。
- 🔴 **核心增量：文本契约补 `# Exceptions` 段**（structured / generic）。判断依据：`code` 有 `Error Handling`、`agent`/`persona` 有 `Failure Handling`，唯独最常用的两个骨架没有，异常只能挤进 `Context & Inputs` 的句子（这正是变量被写进描述句的诱因之一）。顺序：Rules → **Exceptions** → Output → Check。
- 权责：`requirementRules.failurePolicy` 的产出**必须落进 Exceptions 段**（写成「条件 → 动作」），不许塞进 Context 或只进 Rules。
- 其余吸收：Rules 增加「判断标准」（事实vs推测、按影响而非出现顺序、冲突取舍）；Check 增加「能程序/工具验证的优先客观验证，别把『再读一遍』当验证」；`systemRules` 加五原则总纲 + #11 异常先定分支 + #12 自检≠客观正确；禁止绝对化承诺（100%/彻底杜绝/零错误）；禁止为凑格式虚构。
- 故意**不采纳**：① 把 Context/Inputs 拆两段、Done 后置（骨架固定段落才能机器校验，拆细只让短提示词变臃肿）；② 「按复杂度决定写几段」的强度选项（v6 已删，会让评分尺度不可比）——只保留 Perspective 可选 + Exceptions 可写「无特殊异常」；③ 「角色是辅助」的宽松表述（我们直接禁角色段，更硬）。
- 本地检查（**该服务已于 2026-11-06 整体下线，见顶部**）：当时给 `promptLint` 加过 `missing-exceptions`（info）与 `absolute-claim`（warn），随文件一起删除；这两条现在只存在于规则文本里。
- 评分：维度 label 保持 `约束与边界` 不变（`promptStudioService.REVIEW_DIMENSIONS` 按 label 补齐权重，改 label 要同步改常量与测试），只在维度描述里加异常段要求。

## 变量占位规范（2026-11-06，RULES_VERSION 8 → 12）

- 🔴 **花括号 = 插入点，不是变量名引用**。`{{章节原文}}` 的含义是「这里插入整段内容」，所以占位符**必须独占一行**、**每个变量全文只出现一次**。
- 正文其它位置要指代变量时，只写变量名本身：`若章节原文为空则终止` ✅ / `若{{章节原文}}长度为0则终止` ❌（替换后这半句说明会被几千字原文冲坏）。
- 🔴 **v12 删掉「说明行」**（用户判定生成的「（说明：待分析的小说章节完整正文。若为空…）」解释段没必要）：变量旁不再要求、也不再生成任何解释段，「裸变量」概念取消，变量名自解释即可；空值/异常判断不再写进说明行——异常处理本就有独立的 Exceptions 段承接。重复占位从「说明行注明另一次即可例外」改为「只出现一次，不例外」。
- 三层同改（v12 时全部同步）：`generateRules`（骨架模板变量节 + 第 15 条正误对照）、`systemRules` 第 10 条、`thinkingRules` 指令要求、`reviewRules`（前提 + 维度2 扣分项三类：固定要求变量化 / 句内嵌占位符或同行 / 重复占位）、`adviceRules`（「变量位置」「变量次数」检查项 + 发现多余解释段建议整段删掉）、`optimizeRules`/`applyRules`（占位符原样保留，不再提说明行）。
- 本地检查（`promptLint` 已下线）：`parseTemplate`（VariableDialog 用）保留 `inline` / `repeated` 提示，属语法位置检查。
- 改完必须 bump `RULES_VERSION`（现为 12），否则存量自定义规则继续生效，表现为「改了没效果」。

## 禁止「阻断式前置」（2026-11-05）

- 🔴 **把疑问写进提示词，模型就真的会停下来提问**（与「把读者的认知过程当画面元素写，模型就会画出来」同类错误）。判定：凡是要求「先向用户确认／待确认后再输出／请逐项答复」才能开始产出的内容，一律改写成默认取值 + 标注假设，或触发条件 + 兜底分支。
- 三层同改：`generateRules`（初稿禁令）、`adviceRules`（发现即建议改默认值，不许改得更严谨）、`applyRules`（阻断式前置优先于「未提及段落逐字保留」），外加 `reviewRules` blocker（原 `promptLint` 的 `pending-confirmation` 本地 block 已随服务下线）。
- **需求报告的口径闭环**：`unknowns` 每条**必须带 `suggest`（可执行默认取值）**；报告尾部固定 `## 口径与默认取值` 小节（`services/requirementReport.ts`）；`runPipeline` 出完报告若仍有未答条目就 `awaitingAnswers` 暂停，由 `RequirementAnswers.vue` 逐条补答或一键用默认值，再 `continueAfterAnswers()` 往下走。**未回答 ≠ 可以跳过**，未回答的会被写成「默认取值执行」。
- 改规则文本要同步 bump `RULES_VERSION`（否则存量自定义规则继续生效，表现为「改了没效果」）。

## 🔴 输入框锁死： busy 类状态只能锁「发送/按钮」，不能锁「打字」

用户反复实报「重启后／删除会话后所有输入框不能输入」。根因与结论：

- 任何 `busy`（`reviewBusy` / `optimizeBusy` / `stages.status.running`）都可能**残留成永久 true**，用它禁输入框 = 留一把打不开的锁。
- `usePromptReviewFlow` 的 `finally` 曾用 `active(token, sessionId)` 复位 busy，而 `active()` 还要求 `store.activeSessionId === sessionId` → 切/删/新建会话后旧请求返回时永不复位。**复位走 `release(token)`（只认是否最新请求），结果写入才走 `active()` 双校验**。
- 可编辑状态只能由**内存态**决定，不能由持久化的 `stages.status` 决定；恢复快照时过 `clearRunningStageStatus`。
- `GeneratePanel` 对话输入框**不再绑定 disabled**（流式中也能起草下一条）；发送由 `canSend`（含 `!busy`）与 `handleSend` 内部双重把守。右侧正文在流式期间仍禁编辑（会与 `draftContent += chunk` 冲突），其 `running` 只取宿主传入的实时内存值。
- 会话栏/模块切换/版本条的导航守卫只用 `generationBusy`（真流式），评分中允许切换，旧结果由 `active()` 丢弃。
- 会话改名要有「点得到」的出口（✓/✕ 按钮 + Enter/Esc）：只靠 blur 提交时，若页面按钮全 disabled，点 disabled 元素不移走焦点 → 永远卡在编辑态。会话被删或切换时自动退出编辑态。
- 回归测试：`tests/e2e/promptStudioSessions.spec.ts`（真实 Electron，覆盖删当前/删唯一/删非当前/优化模式/来回切换五条路径）。

## 版本与评分

- 单阶段重跑最终稿**保留原项目并追加版本**；只有 `runPipeline` 全新流程才 `emit('reset', true)` 解除项目关联。
- 评分弹窗「放弃候选稿」只标记 decision，不改正文不建版本；「版本对比」是独立 `compareOpen` 开关（不要用 `comparePair` 恒真 computed 当开关）。
- 试跑最多并排 2 个模型，勾选即出结果栏；版本对比弹窗两 tab（文本差异 / 同模型输出），口径在 `services/promptRunCompare.ts`。
- 🔴 **试跑只发两条消息**：`system` = 正文（`draftContent`），`user` 固定 `「请按提示词要求开始。」`；**不传 temperature**（用模型默认）。温度与用户消息输入框已按用户要求删除（2026-11-06），不要再加回来——试跑只比较正文本身。
- 🔴 **试跑不做变量替换**：`{{变量}}` 会原样进 system。带未填变量时面板显示提示行、点试跑先出确认条（「先去填写 / 仍然发送」）；填写值只用于本次发送（`renderedForRun`），**不写回正文**，正文改动后自动作废。变量弹窗为此加了 `applyLabel` prop（试跑显示「用于本次试跑」）。
- 骨架判定单一事实源 `services/promptDomain.ts`（`other` 不返回 `generic`）；本地校验服务已下线，`frameworkKey` 只用于生成时选骨架。

## 提示词广场口径（2026-11-05 最终态）

- **定位**：广场 = 资产卡片库（不是版本浏览器），卡片要能一眼判断「这是什么、值不值得优化」。
- 🔴 **顶部只有一行**（`h-10`，`pl-6 pr-3`）：左边「提示词广场」+ 一句小字，右边 `ml-auto` 放「搜索框（仅标题）+ 模板开关 + 收藏开关」。
  - 小字走 `headerHint` computed，优先级：操作回执 `note` > `筛出 N / M 个项目` > 默认说明 `N 个项目 · 点卡片看详情，点「优化」以该版再优化`。
  - 筛选态且无回执时才在计数后出现「清空条件」（`resetFilters()` 一次清空关键词 + 两个开关）。
- 🔴 **搜索只匹配标题**（`project.title.toLowerCase().includes(query)`）：`PromptProject.description` 是纯存量字段，不展示、不搜索、不参与匹配，别为它加控件。
- **已删除、不要再加回来**：排序（最新/热门）、导入/导出图标、标签编辑、说明编辑。连带已清：`SORT_OPTIONS`、`sortMode`、`appliedKeyword`、`fileInput`、`watch(keyword)` 防抖、`matchesQuery`、`handleImport`、`isAssetBundle`、`exportAssets`。
- 现存的 `keyword` 是 `v-model` 直连的 `ref('')`，**不需要防抖**（纯内存过滤）；`filteredProjects` 在 `sortedProjects`（`updatedAt` 降序）基础上叠加三个条件。
- `store.buildAssetBundle` / `importAssetBundle` 仍保留在 store 里，但**已无 UI 调用方**（导入导出入口全删）；恢复导出要重新加按钮。
- **卡片**：`sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5`；标题 scoped `.clamp-2` 定高（Tailwind line-clamp 依赖插件，别用）；信息顺序 = 领域徽章 + V 序号 + 模板标记 + 收藏/克隆 → 标题 → 标签(≤3) → 版本/试跑/时间 → 底部操作条（复制/详情/删除/优化）。
- **交互红线**：卡片整体点击 = 打开详情弹层；底部操作条必须 `@click.stop` 包一层，否则「想看全文」会误触优化。
- **详情弹层**：可改标题（唯一可编辑元信息，失焦落库且内容没变不写）、切 tab 看版本并改备注（`updateVersionNote` 不产生新版本）、复制当前版本、标记模板；**没有**删除/导出/优化/标签编辑/基线按钮。Esc 关闭，`role="dialog"` + `aria-modal`。
- **对照参考**：Y-Prompt 线上站 `yprompt.252035.xyz` 的 `CommunityView` / `PromptDetailView` 前端产物；fork 仓库 `dikoweii/Y-Prompt` 的 main 只有个人库，没有 community 模块，别再去找。

## 详情弹窗版本区：tab 切换（2026-11-05）

- 详情里**不要**把全部版本竖向铺开（每版都带备注 + 正文 + 按钮），版本一多滚动很长、正文被压成几行。
- 口径：`detailVersions` → 横向 tab 条（`overflow-x-auto`，每个 tab `shrink-0`，tab 上带 `V序号 + 来源`（基线已删除）），下面只渲染 `activeVersion` 一个面板；正文 `max-h-[42vh] min-h-[7rem]`。
- 状态：`activeVersionId` 在 `openDetail` 默认取最新版；`activeVersion` 必须 computed 兜底回落 `detailVersions[0]`，否则版本增删后可能空白。关闭/载入时清空。
- 🔴 面板容器要 `:key="activeVersion.id"`：备注输入是 `:value` + `@change`，不重建 DOM 会残留上一版文本。

## 载入工作台的语义（2026-11-05，已按用户口径定稿）

- 「载入工作台」= **以该版本为原文新开一条优化会话**：`handleSquareSelect` → `mode='optimize'` + `createSession('optimize')` + `draftContent=版本内容` + **`session.optimize.feedback=版本内容`（原文直接预填进左侧输入框）**，并显式清 `optimizePayload` / `optimizeStage='analysis'`。
- 🔴 **第三页签固定「优化结果」，不要改成「正文」**——用户明确要求改回（2026-11-05 实报），动态标签方案已废弃。`OptimizeResultTabs` 的 TABS 保持常量。
- 🔴 原文预填进反馈框后直接点发送，不能把原文当诉求再发一遍：`OptimizePanel` 里 `isSourceEcho`（feedback.trim() === source.trim()）命中时，改用 `RAW_OPTIMIZE_REQUEST` 常量诉求，版本备注写「载入原文后整体优化」。
- 预填命中时输入框上方显示「已载入这版原文：直接发送即按通用最佳实践整体优化，也可以改成具体诉求。」，避免用户对着"说说哪里不好用"的标题发懵。
- **按钮文案就是「优化」**（卡片与详情版本面板都叫这个，2026-11-05 用户指定），title 写「以最新版本为原文，到优化里再优化一次」。
- 🔴 **载入后右侧三个页签一律不填数据**：`PromptStudioView` 的 `blankOptimizeContent` 在 `await restoreSession()` **之后**置 true（restoreSession 内部会复位，顺序错了就失效），传给 `OptimizeResultTabs` 的 `contentVisible`。`payload` 出现或「应用并保存」后自动恢复显示正文。`contentVisible` 用 `withDefaults` 默认 true，别改成 falsy 默认值，否则手动进优化模式也没正文。

## 详情弹窗布局（2026-11-05 最终态）

- 结构自上而下：头部（领域徽章 + V 序号 + 版本数/试跑数 + **可编辑标题**）→ 版本 tab 条 → 当前版本面板（版本徽章 + 来源 + 基线 + 时间 → 备注输入 → 正文 pre）。
- 🔴 **已删除且不要再加回来**（用户框选要求）：标签输入行（含标签 chips）、版本区标题行（「版本 / 点 tab 切换查看… / 共 N 版」）、版本面板底部按钮行。
- 操作全部收进 footer 右侧：`ml-auto`「复制 / 标记模板 / 关闭」。复制作用于**当前 tab 选中的版本**（`activeVersion` 为空则 disabled）。
- 详情里没有「优化」「导出该项目」「删除项目」按钮（2026-11-05 用户要求删除）：优化在卡片底部，删除也在卡片上，导出只有顶部工具栏的全局导出。

## 基线（baselineVersionId）已彻底删除（2026-11-05）

- 原因：它只是纯标记（tab 上「基线」、VersionStrip 上 ★），**没有任何逻辑消费**——优化/载入/试跑全取最新版。用户确认「直接删掉」。
- 删除清单：`PromptProject.baselineVersionId` 字段、`store.setBaseline`、广场 tab 与面板 meta 的「基线」标记、footer「设为基线」按钮、`VersionStrip` 的 ★ 与「设为基线」按钮、clone/import 里的映射。
- `load()` 里加了旧数据清洗：`delete project.baselineVersionId`，下次落盘旧字段消失。
- 保留的相邻概念别混：`isTemplate`（模板标记）有真实用途——广场「模板」筛选 + 卡片徽章；`items-baseline` 是 Tailwind 类；`LongProjectStoryboardTab` 的「页级绑定基线」是绑定概念，与版本基线无关。

## 删除入口与确认（2026-11-05）

- 删除**只在卡片底部操作条**（复制 / 详情 / 删除 / 优化），详情弹窗里不再有删除入口。
- 🔴 必须走确认弹层，不能直接删：`deleteTarget` 存待删项目 → `Teleport` 的 `section[aria-label="删除项目确认"]`（`.square-modal` 实色底、`w-[min(340px,92vw)]`、4px 圆角）→ 确认才 `store.deleteProject`。文案带上版本数「…的 N 个版本与试跑记录会一起删除，不能恢复。」
- Esc 优先级：先关删除确认，再关详情（`handleKeydown` 里判断顺序）。
- 单一项目导出入口已消失（`exportAssets()` 改为无参全量导出），要恢复得重新在卡片/详情加按钮。

## 变量弹窗布局口径（2026-11-06 晚）

- 🔴 **左栏是「变量切换条 + 单个大输入框」**，不是「每个变量一个 input」的纵向列表。变量多时纵向列表会把输入框压到很矮、下方留大片空白。
- 切换条：横向 wrap 的 chip，选中 `border-cyan-500/60 + bg-cyan-500/10`；`×N` 表示该变量在正文重复次数；未填给琥珀点（1.5px）。**变量数 ≤ 1 时整行隐藏**——下方 metadata 行已显示变量名，不必重复占一行。
- 输入框：`textarea` + `min-h-0 flex-1 resize-none` 撑满剩余高度；`v-model="values[activeItem.name]"` 必须配 `:key="activeItem.name"`，否则切换变量时 textarea 复用旧值。textaera 用正文字体（不是 mono），chips 与变量名才用 mono。
- metadata 行：变量名 /「替换正文 N 处」（仅 count>1）/ 右对齐「N 字」，与结果区底栏字数同口径。
- stale / issues 收进底部 `max-h-[4.5rem] overflow-y-auto` 小块，不参与撑高。

## 试跑发送内容可见性（2026-11-06 晚）

- 「查看提示词」= `RunPromptDialog`，只读展示真正发出去的两段：系统提示词（`renderedForRun || content`）+ 固定用户消息 `EMPTY_INPUT`，外加模型名和字数，可整段复制。
- 🔴 不存「上次发送快照」：正文一改 `renderedForRun` 立刻作废，弹窗展示的始终是「现在点开始试跑会发的东西」，避免看到过期内容还以为是当前。
- 🔴 无变量 ≠ 缺一个输入框：**正文整段就是系统提示词**，没有额外输入（用户已明确删掉用户消息输入框）。想改内容改正文；弹窗副标要明确写出这一点，别让用户找输入口。

## 版本对比弹窗口径（2026-11-06 晚，已与试跑对齐）

- 🔴 「同模型输出」不再有**测试输入框和温度**：两版都用固定 `EMPTY_INPUT`，不传 temperature，`addRun` 写 `{ params: {}, input: '' }`。改之前那两个旋钮会让「差异来自版本」这个结论失去前提。
- 每栏 header 有眼睛按钮 → 复用 `RunPromptDialog`（`title` prop 传「V1 发送的提示词」；副标说该版含几个占位符或没有变量），主按钮「用这个版本跑一次」关弹窗后走 `runSide(side)`。
- 🔴 预览弹窗必须放在对比弹窗 `Teleport` 内、`<section>` 之后：section 带 `overflow-hidden`，放里面会被裁；两者同为 `z-50`，靠 DOM 顺序压上去。
- 历史 `run.input` 可能还有旧值，但已不展示也不写入；`sameRunInput` 函数保留（别处/测试可能用），只是版本对比不再调用。

## 版本对比：输入与变量（2026-11-06 晚，修正上一轮删过头）

- 🔴 **对比弹窗必须有输入口**：顶部「测试输入」= 用户消息，两栏共用一句（留空用 `EMPTY_INPUT`）。正文没有变量时，它是唯一能写测试内容的地方——别再按「正文即全部输入」的理由把它删掉。
- 🔴 **变量按并集填一次**：给 `VariableDialog` 传虚拟占位符列表（不是拼接两版正文，否则触发「重复出现」告警），apply 回传 `values`，父级对左右各自 `renderTemplate`。值只用于本次补跑。
- `VariableDialog` 的可选 prop：`showTemplate=false`（隐藏「保存为模板」，避免误改项目标记）、`hint`（替换副标，默认跟着 `applyLabel` 变，别再硬编码「应用到正文」）。
- 每栏 header 用**文字按钮「提示词」**而不是纯图标——图标太小没人点得到。

## 多份模板的变量口径（2026-11-06 晚，版本对比）

- 🔴 **「一份值填两份」不能靠拼接正文**：把两版正文拼起来再 `parseTemplate` 会让同一个 `{{章节原文}}` 被算成「重复出现」，误报。用 `mergeTemplateVariables(contents)`：按份解析后合并，`sources` 记来源下标。
- `VariableDialog` 的 `sources` prop 是这条口径的入口：变量并集、chip 标「两份 / V1 / V2」、右侧按份 tab 预览。`content` 在多份场景传 `''` 且被忽略；单份场景行为完全不变。
- 🔴 状态说明要带分母：`paneNote` 必须按「该版已填 / 该版总数」算。只判断「有没有填过任何一个」就报「N 个变量已替换」，会在只填 1 个时谎报 2 个。
- 发送是两次独立调用 → 预览必须并排（`ComparePromptDialog`），不要做成单栏 tab；副标要写清「同一模型、同一测试输入、两次请求」。连跑按钮串行，避免同时打两个请求。

## 发送按钮口径（2026-11-06 晚）

- 🔴 每个能发起的界面都要有**明确叫「开始试跑」的主按钮**，不要只留「运行 / 跑这份 / 两份都跑一次」这类自造词——用户会找不到发送入口。
- 分工：面板主按钮「开始试跑」= 两份依次都跑；预览弹窗主按钮同名；每栏「只跑这份」= 单份补跑；变量弹窗「填好并试跑」= 填完立刻发车。
- `VariableDialog.runLabel` 是「填完直接开跑」的统一入口（`applyAndRun` 事件）：传了 `runLabel` 时 `applyLabel` 自动降为次要按钮（名称建议「仅填入」），并要补 `hint` 说明值不写回正文。
- 试跑面板的 `apply-and-run` 必须走同一条 `requestRun`，未填变量的确认条照样要弹，别绕过去。

## 多份试跑一律并发（2026-11-06 晚）

- 🔴 「两份都跑」用 `Promise.all`，**不要串行**。串行没有收益（两份互不依赖、状态各存 `live[side]`），只会让耗时翻倍。
- 并发前提已具备：`llmService.call` 无全局实例状态/AbortController；`store.persist()` 有 `saveSeq` 写队列；`runSide` 各自 try/catch，一侧失败不影响另一侧。
- 文案别写「按 V1 → V2 顺序调用两次」，写「两份同时发出，共 2 次并发请求」。

## 变量值的保存口径（2026-11-06 晚）

- 🔴 变量填写值**存 localStorage**（`prompt-studio:vars:<projectId>`），不进 `prompt-studio.json`：它是填稿、含用户粘贴的长文本，进项目库会让每次 persist 都搬运长文。
- 范围只按**项目**，不区分结果区/试跑/对比——同名变量填一次到处通用。用户明确要「默认保存在输入框内」，所以打开弹窗必须自动带出。
- 🔴 `persistVariableValues` 必须是**合并写**：只覆盖 `activeNames`（当前正文的变量）内的键，其余键保留。直接整体覆盖会把别的模板的值抹掉。
- 读的时候用 `pickVariableValues` 过滤成当前存在的变量名，否则旧值会立刻触发「这些值已不在正文里」提醒。
- 删除项目时要 `clearVariableValues(projectId)`。

## 设置模板 ⇄ 工作台联动：去生成 / 代入优化（2026-11-06 晚）

- 联动口径（用户定稿）：**不新增概念，模板就是工作台的输入之一**。不做发布闸门/回写模板库/溯源字段/变量白名单校验——模板只进不出，满意的内容手动复制回设置页。
- 交接走 `services/promptStudioHandoff.ts`（sessionStorage 一次性读走即清，key `prompt-studio:template-handoff`）；不走 URL query——模板内容可能带设置页未保存编辑且太长。
- `TemplateEditorForm` footer 两个按钮「去生成 / 代入优化」，内容取**当前表单**（所见即所带，规避 dirty 纠纷），带之前 `normalizeTemplateVariables` 归一旧占位符。
- 🔴 「去生成」的落点是**左侧对话输入框**（`buildRequirementReport` 以首条消息为需求底稿）：用 GeneratePanel 已有的 `restore(text)` 预填（已补进 defineExpose），点发送即以模板为底稿走生成管线；不是预填右侧 draftContent。
- 「代入优化」= 原文进**左侧反馈框**（`session.optimize.feedback`，与广场「载入工作台」同一套语义：框内内容 === 右侧优化对象时按「原文回显」处理，发送即 `RAW_OPTIMIZE_REQUEST` 整体优化，用户想改诉求直接改框内文字）+ `draftContent` 承载优化对象 + 右侧页签 `blankOptimizeContent=true`（还没跑，不能把原文当结果）；会话标题取模板名 + `titleEdited=true` 防自动命名覆盖，`draftOrigin='imported'`。
- 🔴 2026-11-07 实报踩坑：先做成「右侧优化结果页签显示模板原文」——用户要的是**左侧输入框**。优化模式的正文位是「待优化对象」不是「优化结果」，原文必须落在用户可以改写诉求的那一侧。

## 会话内容丢失红线（2026-11-06 晚）

- 🔴 **不允许「原地清空会话」**：任何「新对话/新回合」语义都必须落到**新开一条会话**（flushSession → createSession → restoreSession → 预填代发），绝不能在当前会话上清 messages 再靠 800ms 快照覆盖——那会把对话连同阶段产物从盘上抹掉，且右侧 draftContent 不受影响，形成「左丢右留」的假象。
- 已完成（completed）会话再发送 = `GeneratePanel` emit `newConversation`，宿主新开会话承接；旧会话保持 completed，可反复切回。
- 排查会话丢失先看 `userData/prompt-studio.json`：projects 完好而 sessions 空 → 写入路径正常，是内存状态被清后照常落盘；projects 也空 → 才是存储层问题。

## 规则方法层演进：v14 决策点 → v15 样板先行（2026-11-07 晚）

用户两次要求重做生成侧规则，最终版参考 Y-Prompt 的产出纪律，改成「先立样板，再倒推约束」。

- **v14（决策点）为什么不够**：D1-D6 只是缺陷分类，模型学会了给段落贴标签，却没有实物可对照，
  产出的格式与语气仍会漂。段落齐全 ≠ 输出合用。
- **v15 三道工序**：立样板（5-15 行真实成品，禁「示例略」）→ 倒推装配（每条约束必须解释样板的一处）
  → 过六道闸（样板 / 判据 / 分支 / 事实 / 替换 / 纯净）+ **遮挡测试**（遮住 Example 能否复现同类示例）。
- **模板新增 `# Example` 段**：structured / code / agent / persona / generic 都有，排在 Output 之后、Check 之前；
  visual 不设（画面提示词本身就是样板，用具体名词替代形容词）。
- **施工说明标记从 `D1 ·` 改为 `〔装配〕`**，纯净闸 grep 它；不再有「D1-D6 残留」这条自检。
- **需求报告里 acceptanceCases 改义为样板**：第一条必须是真实成品片段，与 outputContract 逐项一致，冲突时改样板。
  这是「样板先行」能落地的前提——样板在需求阶段就该有，不是生成阶段现编。
- **引导对话收紧**：4 轮问完、6 轮硬上限（原 8 轮上限实际会用满）；连续两次模糊回答直接收尾，不再让用户确认方案。
- **关键指令**：每条要能原句抄进提示词，且必须指向样板的一处；指不出来的删掉（它只是复述需求）。
- **优化建议**：先查样板在不在、与 Output 对不对得上，再查 D1-D6。没有实物对照时其他建议无法验收。
- 🔴 D1-D6 保留，但只用于**验收**（评分/建议/优化/系统规则查漏），不再充当写作提纲；review 维度名未改，服务常量不用动。
- `RULES_VERSION` 14→15，旧自定义规则回落到新默认（既定约定）。
