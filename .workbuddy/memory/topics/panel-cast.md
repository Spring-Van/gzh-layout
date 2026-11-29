# 专题：分镜资产绑定（panel-cast 判定环节）

> 2026-11-25 定稿。取代「按名字子串扫正文 + 状态靠猜」的旧口径。

## 为什么走独立通道

- 曾想让画面描述顺手输出「出场资产：」行 → 那一行会随 `artwork.imagePrompt` 进生图正文，
  而写描述的路径有四条（整章推导 / 单镜推导 / 导入 / 人工编辑），剥离逻辑守不住。
- 结论：**绑定不写在画面描述里**，独立一次判定调用，回 JSON。
- 依赖方向必须单向：`资产提取（名册）→ 判定绑定 → 推导画面（用绑定当出场资产）`。
  反过来「先画面再绑定」不行：`panel-prompt` 模板硬要求「人物用『出场资产』里的资产名指代」，
  先画面就没名字可指代，只能写「男人」「桌上的东西」。

## 名册（唯一可绑对象）

- `buildCastRoster(assets)`：人物 `A1/A2…`、场景 `S1…`、道具 `P1…`；状态编号 `A1-2`。
- **编号只在一次判定内有效**，不落库、不进任何持久字段。
- 无视觉状态的资产也要进名册（否则永远绑不上）。

## 校验五关（`toCastBindings`）

1. 编号必须在名册里 → 否则 `unknown-asset`
2. `evidence` 去掉空白与全部标点后必须能在**该镜窗口文本**里找到 → 否则 `evidence-missing`（防幻觉）
3. 状态编号必须命中，命不中丢该状态（`unknown-state`），不丢整条
4. 单资产单镜 ≤3 状态，超了截断（`too-many-states`）
5. `states` 为空 → 沿用上一镜同资产状态 → 回落章节默认（`fallbackVariant`）

`matchSource: 'model'`；`mergeCastBindings` 只替换 model 绑，`manual` / `chapter-range` / `unmatched`
保留且排前面（图号不因重判整体跳位）。

## 返回格式：纯 JSON 数组（不再「分段 + JSON」混搭）

- 口径：整段一个 JSON 数组，一镜一个对象，靠 `panel` 字段对位；**禁止** `## 分镜 N` 分段、Markdown、
  ```json 围栏、表格、数组外任何文字。（用户明确否掉「分段 + 段内 JSON」的混搭写法）
- 不用 Markdown 表格：多状态要数组、evidence 里有顿号与括号，表格分隔符会被正文吃掉。
- 解析器只是**容错**，不是第二种口径：容忍围栏、前后一句废话、多个并列对象/数组（逐个抠、按 `panel` 合并、
  同镜以先出现为准）、全角引号、行尾逗号、`{panels:[...]}` 包一层。
- 拿不到「哪些镜坏了」——改成传 `expectedOrders` 算 `missingOrders` 差集（`mode: 'json' | 'none'`）。

## 执行层（P2 已落地）

- `composables/usePanelCastRun.ts`：拼请求 → 调 LLM → 解析 → 校验 → 交回**一批** patch。
  参数：`resolveRoster`（现算名册）/ `resolveFallbackVariant`（章节默认）/ `applyCast`（一批一次落库）/
  `request`（缺省 `inferPanelPrompt`，单测注入桩）。
- 分批：`CAST_BATCH_SIZE = 15`（定义在 `panelCastService`，弹窗文案与执行层共用）。
- 上下文窗口：`CAST_CONTEXT_BEFORE = 5` / `CAST_CONTEXT_AFTER = 2`；**单镜也只判这一镜，但上下文按全章切**，
  否则代词消解退化。`buildCastTargets(panels)` 是纯函数。
- 状态延续：`bindingsByOrder` 初始取库里现有绑定（含 manual），判定后逐镜前推；跨批也成立。
- 失败语义：某批请求抛错 → 只这批计 failed、原绑定不动、后续批继续；模型漏写某镜 → 同批其它镜照写。
- 取消：`cancel()` 只置标记，不再发新请求，在跑的这批跑完（与批量生图同语义）。
- 落库 `applyCastPatches`（tab 内）：读 `data.storyboardRuns` 里本次 run 的**最新** panels，
  `mergeCastBindings(panel.assetBindings, cast)` —— 只替换 model 绑，手工锚点保留且排前面。

## 入口（P2）

| 入口 | 位置 | 粒度 |
|---|---|---|
| 批量绑定资产 | 分镜阶段顶栏（`data-cast-batch`），在「批量推导画面」左边 | 整章分批，进度 `done/total`，可取消 |
| 判定本镜资产 | 右栏「分镜」底部（`data-panel-cast-single`），显示「已绑定 N 项」 | 单镜，弹窗内 prompt 可改 |

- 弹窗 `components/panel-gen/PanelCastGenerateModal.vue`：模型 + 模板（panel-cast）+ 提示词预览 +
  复制；批量只读首批预览，单镜可编辑。
- 名册来源 `castRosterAssets`：本章 `chapterAssets` 引用优先，没有引用时退回全部 `confirmed` 资产。
- 按钮在「无分镜 / 无资产名册 / 正在批量任务」时禁用并给 title。
- `config.castModelId` / `castTemplateId` 与画面描述的 `promptModelId` / `promptTemplateId` **分开记**
  （两件事互不抢记忆），存 localStorage。

## 与旧扫描的关系（关键收敛）

- `syncPanelsAutoBindings` 的**无 cells 分支**（cells 已退役，实际只剩这条）加了「AI 判定优先」：
  某资产已有 `matchSource: 'model'` 绑定 → 过滤掉这一镜该资产的 `auto-text` 绑定。
  不做这一步，判定完一推导画面，自动扫描就会给同一人物再造一条 auto-text，参考图变两张。
- cells 分支保持原样（历史「格级便装 + 页级战斗服」两条并存的测试仍锁着）；cells 已退役，不实际走到。
- 扫描仍负责兜底：**判定没提的资产**，扫描命中了照样绑（`auto-text`）。

## 分期

- P1（已做）：`TemplateType 'panel-cast'` + 推荐模板 + `panelCastService.ts`（纯函数）+ 单测。
- P2（已做）：执行层 `usePanelCastRun` + 两个入口 + 写库 + 进度/取消 + 扫描收敛；单测
  `tests/features/panelCast.test.ts`（21）、`tests/features/panelCastRun.test.ts`（9）。
- P3：出场表矩阵（行=分镜、列=资产）。
- P4：画面生成后的校核（画面提到但未绑 → 待核对区）。
- 待定：判定前后的**整批撤销**（现在只有「重判覆盖」，没有快照回滚 —— 用户还没提需求）。
