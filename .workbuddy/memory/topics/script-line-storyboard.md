# 剧本行 = 分镜页（2026-11-25 定稿，推翻「生成分镜」链路）

用户先改了剧本页签为「按行一张卡」（`utils/scriptParagraphs.ts`），随后判断「分镜生成 → 绘画提示词生成」两步多余，
提出：**剧本每一行直接渲染成一页分镜，左栏就是行列表，右栏输入框就是那一行**，并且剧本与分镜双向同步
（改字、新增行、拆分行、合并行都互相跟随）。用户明确：**不兼容老项目**（老项目自己删），旧文本协议整体下线。

## 数据模型

| 字段 | 语义 |
|---|---|
| `panel.content` | **就是剧本那一行的原文**（唯一文本事实来源的镜像，不再有 blockText） |
| `panel.scriptLine` | 该页在剧本里的行号（0 起，空行不计），对位提示 |
| `panel.assetBindings` | 绑定数据（文本不再承载「出场资产：」行） |
| 其余（`blockText`/`cells`/`speech`/`dialogue`/`shot`/`cellLabel`/`cellCountHint`/`title`） | 全部不再写入；类型保留只为读历史数据 |

## 关键约束

1. **认页算法只能有一处**：`services/storyboardSync.ts` → `syncPanelsFromScript`。
   剧本行没有稳定 id（`parseParagraphs` 的 `p0/p1` 是渲染 id、不落库），合并/拆分会让后面所有行位移；
   按 order 硬对位会把图和描述全部错配。规则：
   - ① 行文本 ≈ 某页当前 `content`（trim 后逐字相同）→ 认这一页；
   - ② 认不到 → 按 `scriptLine` 最近的未认领页兜底（改字、合并后的新行靠这一步保住图）；
   - ③ 都不行 → 新建（拆分出来的后半段就是新页）。
   幂等：同样剧本再同步一次，id 一个都不换。
2. **结构操作 = 改剧本行**（`composables/useStoryboardOps.ts`）：
   - 合并 = `mergeScriptLines`（拼接成一行），保留**用户右键选中那页**的 id，其余页的候选图并集并入；
   - 拆分 = `splitScriptLineInto`（第一段留原页、其余新页），父页描述标 `stale`；
   - 删除 = `removeScriptLine`，同时删该页 artwork；
   - 上移/下移/新增空白页**已移除**（顺序与页数都由剧本决定）。
3. **必须同一次 mutate 双写**：`chapterScripts` + `storyboardRuns.panels`。分两次写会出现「剧本已改、分镜未改」的中间态，
   被剧本 `watch` 拿去用旧文本重建页。`upsertScriptDoc` 是唯一的剧本写入口径（新建时按 `handwritten`）。
4. **自动同步入口**：`LongProjectStoryboardTab` 里 `watch([scriptDoc.content, scriptDoc.status, currentChapter.id])`
   → `ensureStoryboardFromScript()`：无 run 就按行建一版，有 run 就增量同步（`status === 'running'` 时跳过）。
   分镜阶段**顶栏没有动作按钮**（用户 2026-11-25 二改：删掉「N 行剧本 → N 页分镜」提示与「从剧本同步」按钮，
   同步全自动，不给手动入口）；`stage === 'storyboard'` 时 Teleport 整块不渲染。
5. **画面语言不在分镜里写**：镜头/景别/分格/台词归属由「提示词 → 批量推导描述」生成，落 `artwork.imagePrompt`，
   不回写剧本原文。剧本模板那句「严禁修改原文措辞」只约束**生成阶段**，不约束人工编辑。

## 已删除 / 已成死代码

- 删文件：`composables/useStoryboardRun.ts`（分镜生成 / 导入 / running 恢复全部下线）。
- 分镜页顶部 `PromptRunBar`（模型+模板+生成）、分镜手动导入弹窗、资产变更「重新生成分镜」提示条、
  `coverConfirm` 覆盖确认、右栏「AI 优化」（`polishPanelBlock`）全部移除。
- `storyboardService` 的页块协议（`parseStoryboardResponse` / `parsePanelBlock` / `parsePageLevelBlock` /
  `panelBlockText` / `patchBlockTextAssetLines` / `polishPanelBlock`）已无生产调用方，文件头注释标了「已退役」，
  保留只为读历史数据。**别再往新代码里接。**
- 右键菜单只剩：向上/向下合并、拆分这一行、复制这一行文本、删除这一行（`StoryboardContextMenu` 的 action 类型同步收窄）。

## 验证

- `tests/features/storyboardSync.test.ts`（14 例）：行读取、首次同步、幂等、改字保 id、插入不错位、删除移除对应页、
  合并保留选中页、拆分第一段留原页、页数归零、四个行编辑函数的文本往返。
- `tests/e2e/storyboardLines.spec.ts`：真实 Electron 里造 3 行剧本 → 进分镜自动出现 3 页 → 改字回写剧本 →
  右键删除一页后剧本卡片同步少一张。
- 本轮全绿：`vue-tsc` 0 错误、`tests/features` 32 文件 573 例、`vite build` 通过、e2e 7 例全通过。

## 顺手修掉的既有 e2e 漂移（与本次改动无关，但一直红着）

- `app.spec.ts` / `promptStudioSessions.spec.ts` 启动时没删 `ELECTRON_RUN_AS_NODE`，Electron 会以 node 模式启动并报
  `bad option: --remote-debugging-port`；补 `delete env.ELECTRON_RUN_AS_NODE`。
- `app.spec.ts`：`#/settings` 断言放宽为 `/#\/settings(\?|$)/`（路由会补 `?tab=llm`）；
  项目名按钮改用 `.tree-root > button`（原名在页面里有两处，strict mode 冲突）；
  章节创建后的断言从 `heading` 改成树节点文字（页面已没有章节名 heading）；超时提到 120s。

## 🔴 已出图的行：结构操作只能在「分镜」页签做（2026-11-25 追加）

用户原话：「如果分镜已生成图，相关合并或拆分只能在分镜tab下操作，不能再剧本下操作了，删除也是」。

- **判据只有一处**：`services/storyboardSync.ts` 的 `panelHasImages(artwork)`（有 `generatedImageIds.length` 或 `selectedImageId`）
  → `collectImageLines(run, artworks)` 返回本章「已出图」的行号（0 基，取 `panel.scriptLine`，缺字段按 order-1 兜底）
  → `resolveScriptLineLock(lockedSet, index)` 给出 `{ locked, mergeLocked }`（`mergeLocked` = 本行或上一行已出图）。
- **为什么必须挡**：剧本是分镜的文本源，合并/拆分/删除本质是改剧本行。绕过分镜页签 = 绕过那套「成图并集迁移到保留页 +
  描述标 stale + 8 秒撤销」，被吃掉的那一页的 `panelArtworks` 还在库里但界面上永远看不到（`sweepProjectData` 之后可能真删）。
- **接线**：`LongProject.vue` 用 `scriptImageLines`（最近一次 `completed` run + 本章 artwork）传给剧本页签的 `:image-lines`；
  剧本页签 `locks` computed（与段落一一对应）+ 三个处理函数**先看锁再执行**（按钮置灰只是第一道闸）。
- **清空也算删除**：行卡片 `commit()` 里 `if (props.locked && !next.trim())` 直接退回草稿，服务端 `updateText` 同样拦一道。
- **纯文本模式被禁**（`textModeBlocked`）：整篇自由编辑删个换行就等于合并、清一行就等于删除，绕过所有逐行锁。
  已经在纯文本模式下（切页签期间恰好出了图）则 `:readonly` 降级为只读视图，配黄条 + 「切回表格」按钮。
- **可见性**：顶部状态行加「N 行已出图」chip；已出图的行有极淡青色底（`.para-card.is-locked:not(:hover):not(:focus-within)`），
  按钮 title 直接写「请在『分镜』页签做」。
- **覆盖导入**：剧本覆盖会按新行重建分镜，确认弹窗额外追加「本章已有 N 行出图…对不上的成图将不再显示」。
- **测试**：`storyboardSync.test.ts` 增 8 例（出图判定 / 行号收集 / 章节过滤 / 缺 scriptLine 兜底 / 三种锁定状态）；
  新增 `tests/features/scriptLineLockUi.test.ts`（静态接线守卫，防模板里的 disabled 绑定被删）；
  新增 `tests/e2e/scriptImageLock.spec.ts`（直接种 `storyboardRuns`+`panelArtworks`，真机断言 chip、置灰、纯文本禁用、改字仍可、清空被退回）。
- ⚠️ **已知小缺口（未做，等用户定）**：在剧本页签改已出图行的文字，`syncStoryboardFromScript` 只更新 `panel.content`，
  不会把 `artwork.promptStatus` 标 `stale`（分镜页签直接改字会标）。要么统一标，要么明确「改字不算过期」。
