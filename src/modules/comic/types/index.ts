/**
 * Comic 模块类型定义
 * 从 comic-gen-ai 迁移，保持业务类型不变
 */

/** 共用属性插入到 Prompt JSON 的位置 */
export type PromptInsertPosition = 'front' | 'back'

/** 描述区输入来源 */
export type BlockContentSource = 'manual' | 'style_template'

/**
 * 项目级共用提示属性块
 */
export interface SharedPromptBlock {
  id: string
  name: string
  description: string
  enableRefImages: boolean
  referenceImages: string[]
  storageMode?: 'cloud' | 'local'
  insertPosition: PromptInsertPosition
  sortOrder: number
  contentSource?: BlockContentSource
  styleTemplateId?: string
}

export interface ImageGenConfig {
  id?: string
  imageModelId: string
  aspectRatio: string
  resolution: string
  quality?: string
  sharedBlocks?: SharedPromptBlock[]
  /**
   * 「动态参考图」清单的用途描述模板，按资产类型三段（人物 / 场景 / 道具）。
   * `图N`、资产名、`（状态名）`、格号由代码算；这里只写 `资产名（状态）` 之后那整句，
   * 可用 `{类型}`（人物/场景/道具）与 `{格号}`（第1、3格 / 整镜）占位符。
   * 留空 = 用内置默认文案（见 `services/refUsage.ts` 的 `DEFAULT_REF_USAGE`）。
   */
  refUsage?: Partial<Record<LongProjectAssetType, string>>
  /**
   * 批量生图并发数（分镜与资产生图**共用这一份**项目级设置，缺省 15）。
   *
   * 放在绘图配置里而不是各类资产配置里：并发是「一次批量同时压几个请求」的接口层参数，
   * 与某一类资产长什么样无关；按类型各配一份会让混合批次不知道听谁的。
   */
  concurrency?: number
  /** @deprecated 兼容旧数据 */
  paintingStyle?: string
  /** @deprecated 兼容旧数据 */
  styleReferenceImages?: string[]
  /** @deprecated 兼容旧数据 */
  styleReferenceDescription?: string
  /** @deprecated 兼容旧数据 */
  styleStorageMode?: 'cloud' | 'local'
  /** @deprecated 兼容旧数据 */
  promptPrefix?: string
  /** @deprecated 兼容旧数据 */
  promptSuffix?: string
}

export type ComicProjectType = 'short' | 'long'

export type LongProjectNodeType = 'folder' | 'chapter'
/** 章节起笔模式：source = 从原文开始（默认，走完整管线）；script = 从剧本开始（跳过原文，隐藏原文页签）。 */
export type LongChapterStartMode = 'source' | 'script'
export type LongChapterStage = 'empty' | 'source-ready' | 'analysis-ready' | 'script-ready' | 'storyboard-ready' | 'assets-ready' | 'prompts-ready' | 'completed'
/**
 * 章节阶段推进顺序（与创作管线一致：原文 → 分析 → 剧本 → 资产 → 分镜）。
 * 2026-09-18 起资产提取先于分镜生成（分镜需要注入本章资产清单）；顺序只升不降，
 * 旧数据的 stage 值不重排（indexOf 比较仍成立）；`prompts-ready` / `completed` 为预留终态。
 */
export const LONG_CHAPTER_STAGE_ORDER: LongChapterStage[] = ['empty', 'source-ready', 'analysis-ready', 'script-ready', 'assets-ready', 'storyboard-ready', 'prompts-ready', 'completed']
export type LongProjectAssetType = 'character' | 'scene' | 'prop'
export type AssetAttributeValueType = 'text' | 'tags' | 'number' | 'select'

/** 工作流为资产补充的业务字段。核心身份与视觉字段不在这里定义。 */
export interface AssetCustomFieldDefinition {
  key: string
  label: string
  appliesTo: LongProjectAssetType[]
  valueType: AssetAttributeValueType
  options?: string[]
  showInSummary?: boolean
}

/**
 * 一条可切换的候选提示词（资产生图 / 分镜绘图的输入框共用）。
 *
 * 「有多个输入框、选哪个就发哪个」：每条自带正文与开关，互不干扰。
 * 图号按**这一条实际会发出的图片数组**实时重编（见 `slotRefManifest`），
 * 因此关掉某个开关后剩下的图会重新从「图1」开始编号。
 */
export interface GenPromptSlot {
  id: string
  /** 提示词正文。 */
  text: string
  /**
   * 条名（2026-10-25）：空 = 界面按序号显示「提示词 N」；有值就用它当按钮文字。
   *
   * 目前只有**机位图条**会给名（`'机位图'`）—— 它是场景视觉状态里的一条资料性提示词，
   * 用户要能在提示词条那一行一眼认出来，而不是「提示词 3」。判定也以它为准（见 `cameraSheetSpec`）。
   */
  label?: string
  /**
   * 基准参考图（2026-10-25，**仅资产侧读**）：机位图条用哪一张参考图当空间基准。
   *
   * ⚠️ 它**只是引用**，不是存放位置 —— 图本身在视觉状态的「参考图」里
   * （`variant.referenceImageIds`），也就是用户能看见、能删、会真的发给模型的那一排。
   * 在选图弹窗里选完后由 `AssetVariantCard` 把图**加进参考图区**，再把地址记到这里。
   *
   * 为什么记个 id 而不是复制一份图：图号必须和参考图顺序一致 ——
   * 正文里存 `{基准图}` 占位符（`cameraSheetSpec.CAMERA_SHEET_REF_TOKEN`），
   * 显示与拼接时都靠本字段在 `referenceImageIds` 里的位置现算成「图3」。
   * 图被从参考图里删掉后本字段会悬空 → 图号降级成「指定的参考图」（不谎报编号）。
   */
  baseImageId?: string
  /**
   * 是否拼接共用属性（前置 + 后置）。
   * 关掉 = 共用属性的文字不拼、共用属性的图也不进这次请求。
   */
  attachShared: boolean
  /**
   * 仅分镜：是否使用资产参考图。
   * 关掉 = 资产生成图不进这次请求，「动态参考图」里也不写资产行。
   * 资产侧不读这个字段（资产的参考图就是它自己，没有「别人家的资产图」可用）。
   */
  useAssetRefs?: boolean
  /**
   * 仅分镜：本条自己上传的参考图，**不限张**。
   * 资产侧不读这个字段 —— 资产的上传参考图挂在视觉状态上（`referenceImageIds`），各条共用。
   */
  uploadedRefs?: string[]
}

/**
 * 视觉状态的**出处**（2026-11-25）：该状态在剧本里的逐字证据 + 所在行号。
 *
 * 用途：资产提取确认时把「这个状态出现在哪一镜」一并记下来，分镜绑定就不必再调一次模型判定
 * —— 拿分镜那一行的原文对位即可（`panelEvidenceService`）。
 *
 * 两条定位依据的分工（与 `storyboardSync.syncPanelsFromScript` 同款口径）：
 * - `scriptLine`（1 基）是**快路**：模型能数对就一步命中，省一次全章搜索；
 * - `text` 是**真凭据**：行号会因剧本插行/删行/合并而位移，也可能被模型数错，
 *   所以对位前先确认「这一行真的含这句话」，不含就按文本重新定位，找不到才丢弃。
 *
 * 绝不写进画面描述与最终提示词 —— 它只是绑定依据。
 */
export interface LongProjectEvidenceRef {
  /** 出处所属章节（变体跨章复用时必须有，否则第二章的行号会去对第一章的分镜） */
  chapterId?: string
  /** 剧本行号（1 基）。缺省 = 只知道原文、不知道行，靠文本定位。 */
  scriptLine?: number
  /**
   * 区间终点（1 基，含）。缺省或等于 `scriptLine` = 单点（只知道这一镜）。
   *
   * 为什么要有区间：出场是「段」不是「点」，只给点就得靠间隔阈值猜段（猜宽绑错、猜窄漏绑）。
   * 提取时直接写「分镜 3-11｜原句」，绑定层就是查表，不再猜。
   */
  endLine?: number
  /** 剧本/原文里的逐字连续片段（不改标点、不压缩）。区间只有一条锚句，锚在起点。 */
  text: string
}

export interface LongProjectAssetVariant {
  id: string
  name: string
  description?: string
  /** 剧情锚点：该状态何时/因何切换生效（提取候选 state.anchor 确认时带入），供分镜环节判断状态起止与延续。 */
  anchor?: string
  /** 当前视觉状态首次在何处确认，适用范围用于按章节生成分镜时自动推荐。 */
  firstAppearanceChapterId?: string
  chapterRange?: { startChapterId: string; endChapterId?: string }
  tags?: string[]
  imagePrompt?: string
  /**
   * AI 生成的图片。分镜绑定、分镜参考图清单、缩略图候选只认「生成图 + 自上传图」
   * （见 `panelPromptService.effectiveVariantRefImages`）：没有这两份 = 分镜侧无参考图。
   */
  generatedImageIds?: string[]
  /**
   * 本视觉状态**自行上传**的成品图（2026-09-23）。
   * 与生成图一起构成「当前资产」区，同样可被分镜取用 —— 它是这一状态的成品，不是给模型看的输入。
   * 与 `referenceImageIds`（参考图，只发给模型生图）语义不同，别混用。
   */
  uploadedImageIds?: string[]
  /**
   * 机位图产出的图（2026-10-25）。
   *
   * 机位图现在是**视觉状态里的一条提示词**（`genPrompts` 里 `label === '机位图'` 那条），
   * 用户要求生成结果仍然存进这个视觉状态（`generatedImageIds`），所以图墙里能直接看到九宫格。
   *
   * 这里只是**来源标记**：分镜取图（`resolvePanelRefImage`）会把这些图排除 ——
   * 九宫格是资料图，绝不能当场景参考图塞进漫画格。图墙、资产库缩略图不受影响（照常显示）。
   */
  cameraSheetImageIds?: string[]
  /**
   * 用户上传的参考图，只作为「给这个视觉状态自己生图」的参数发给模型，
   * 不进入分镜参考图清单，也不算「被分镜取用」。
   */
  referenceImageIds: string[]
  /**
   * 参考描述（2026-10-24）：从资产库选图时一并写的话术，说明这几张图该怎么用
   * （典型：「图2 只取脸，发型严格照参考」）。
   *
   * 生图时由 `buildRefNoteSection` 渲染成一段，标题按资产类型给
   * （人物＝`【人物角色一致性】`、场景＝`【场景一致性】`、道具＝`【道具一致性】`，见 `assetSectionTitles`），
   * 拼在**共用属性（插入最前）之后**；纯文字，不参与图号计算（图号由清单现算）。
   * 存在状态上而不是配置里：不同状态选的参考图不同，话术也该各自管各自的。
   */
  referenceNote?: string
  /**
   * 可切换的多条候选提示词；选中哪条（`activeGenPromptId`）就发哪条。
   * 为空表示还没建过条 —— 界面按「一条默认槽」展示，正文取 `imagePrompt`。
   */
  genPrompts?: GenPromptSlot[]
  /** 当前选中用于生图的提示词条 id。 */
  activeGenPromptId?: string
  /**
   * 视觉状态的来源（2026-10-05）：`manual` = 不由「资产提取」产出，而是用户手工新建或
   * 程序按机械规则补建（典型：场景 3×3 九宫格「机位图」空间锚定资料）。
   *
   * **重新提取确认时会被保留**：确认流程按候选状态整表重建变体，`extract` 模板永远
   * 不会输出「机位图」这类资料性状态，若不豁免会在下一次提取确认时被静默删除。
   * 缺省（旧数据 + 提取产出）一律按 `extraction` 处理，照旧可被重建删除。
   */
  origin?: 'extraction' | 'manual'
  /**
   * 该视觉状态在剧本里的出处（2026-11-25）：分镜绑定的**唯一默认依据**。
   *
   * 跨章累积（新增时按 `scriptLine + 归一化文本` 去重），绑定只取当前章的那几条；
   * 重新提取确认时**只合并、不清空**——同一状态可能被多章引用，清空会让别章的绑定一起失效。
   */
  evidence?: LongProjectEvidenceRef[]
  sourceChapterIds: string[]
  createdAt: number
  updatedAt: number
}

export interface LongProjectAsset {
  id: string
  type: LongProjectAssetType
  name: string
  /** 资产完整信息，保留提取结果中的 Markdown 内容。 */
  content?: string
  aliases: string[]
  description?: string
  fixedTraits: string[]
  /**
   * 参考图用途描述（可选，覆盖项目级 `ImageGenConfig.refUsage`）。
   * 「动态参考图」清单里 `图N = 资产名（状态）` 之后那整句；可用 `{类型}` / `{格号}` 占位符。
   * 留空表示沿用项目级按类型的默认文案。
   */
  refUsage?: string
  /** 由提取工作流定义的扩展信息，例如门派、职业、身份谜团。 */
  attributes?: Record<string, string | string[] | number>
  attributeSchema?: AssetCustomFieldDefinition[]
  sourceChapterIds: string[]
  variants: LongProjectAssetVariant[]
  status: 'pending' | 'confirmed' | 'conflict'
  /** 章节提取结果默认是 chapter，显式同步后才进入 project 公共库。 */
  scope?: 'chapter' | 'project'
  createdAt: number
  updatedAt: number
}

/** 章节对项目资产及其视觉状态的引用。章节不复制资产本体，只记录本章采用的状态和原文依据。 */
export interface LongProjectChapterAsset {
  id: string
  chapterId: string
  assetId: string
  variantId?: string
  appearance: 'introduced' | 'reused' | 'changed'
  evidence: string[]
  chapterNote?: string
  sourceExtractionRunId?: string
  /**
   * 引用来源（2026-09-23）：`manual` = 用户手工「引用其他章节的图」建立，
   * **重新提取确认时会被保留**（默认只重建 extraction 来源的引用，手工引用会被清掉）。
   * 缺省（旧数据）一律按 `extraction` 处理。
   */
  origin?: 'extraction' | 'manual'
  createdAt: number
  updatedAt: number
}

export type AssetExtractionCandidateDecision = 'pending' | 'create' | 'merge' | 'ignore'
export type AssetExtractionRunStatus = 'running' | 'completed' | 'failed' | 'confirmed'

/**
 * 章节级 AI 文档（原文分析 / 漫画剧本）：每章一份，可编辑，作为后续环节的上下文输入。
 * sourceContent 记录生成时的原文快照，用于检测"原文已变更"。
 */
export type ChapterDocKind = 'analysis' | 'script'

export interface LongProjectChapterDoc {
  id: string
  chapterId: string
  /** 当前内容（Markdown，可编辑） */
  content: string
  modelId: string
  templateId: string
  /** 实际发送的最终提示词快照（发送前确认可修改） */
  prompt: string
  /** 生成时的章节原文快照，用于检测原文已变更 */
  sourceContent: string
  sourceWordCount: number
  status: 'running' | 'completed' | 'failed'
  error?: string
  /** 来源：llm = 内置大模型生成；manual = 手动粘贴外部 AI 结果导入；handwritten = 本地直接手写。缺省视为 llm（旧数据兼容）。 */
  source?: 'llm' | 'manual' | 'handwritten'
  createdAt: number
  updatedAt: number
}

/** 单次提取出的一个视觉状态候选，含与项目已有状态的匹配建议。 */
export interface LongProjectExtractedState {
  id: string
  name: string
  description?: string
  /** 剧情锚点：该状态何时/因何切换生效（如「雨夜遇袭后斗篷破损，直至章末」），供分镜环节判断状态起止。 */
  anchor?: string
  /**
   * 出处（2026-11-25）：提取阶段让模型给每个状态标出「出自哪一镜、原文哪一句」，
   * 确认时落到 `variant.evidence`，分镜绑定默认按它做文本对位，不再需要 AI 判定。
   */
  evidence?: LongProjectEvidenceRef[]
  imagePrompt?: string
  tags?: string[]
  /** 匹配到的项目已有视觉状态 id，确认时按该 id 归属。 */
  suggestedVariantId?: string
  /** model 表示模型沿用已有状态名精确命中；new 表示需要新建。 */
  matchSource: 'model' | 'new'
}

/** AI 从单个章节中识别出的资产候选项，确认前不会进入项目资产库。 */
export interface LongProjectAssetExtractionCandidate {
  id: string
  type: LongProjectAssetType
  name: string
  /** 资产完整信息，保留模型返回的 Markdown 内容。 */
  content: string
  aliases: string[]
  importance: 'major' | 'minor'
  description?: string
  evidence: string[]
  /** 本次提取出的全部视觉状态；旧数据只有 visualVersion 时按单状态兼容。 */
  states?: LongProjectExtractedState[]
  visualVersion?: {
    name: string
    description?: string
    imagePrompt?: string
    tags?: string[]
  }
  attributes?: Record<string, string | string[] | number>
  suggestedAssetId?: string
  decision: AssetExtractionCandidateDecision
  /** 该候选（名称/别名）在本章文本中的出现数（有分镜按分镜数、暂无分镜按剧本行数），确定性计算，供审核页参考重要性。 */
  panelAppearances?: number
}

export interface LongProjectStoryboardAssetBinding {
  assetId?: string
  assetName: string
  visualVersionId?: string
  visualVersionName?: string
  /**
   * 绑定来源，同时就是**优先级**（高 → 低）：
   * `manual`（用户点选，永不被覆盖）> `model`（AI 批量/单镜判定结果）> `evidence`（提取时记的状态出处，默认路径）
   * > `span`（由出处声明展开的出场清单，见 `panelEvidenceService.buildAppearanceSpans`）
   * > `chapter-range`（章节范围推荐）> `auto-text`（名字命中 / 状态延续）> `unmatched`（名册外的占位）。
   * 低优先级**不得**给已有高优先级绑定的同一资产再加一条（见 `promptAssetService` 的「权威来源」判断）。
   */
  matchSource: 'model' | 'evidence' | 'span' | 'chapter-range' | 'manual' | 'auto-text' | 'unmatched'
  referenceImageIds?: string[]
  /**
   * 本镜使用的参考图（**单选，至多一个元素**；在分镜资产卡里点选后写入）。
   * 为空 = 从未手动选过 → 取该视觉状态的**第一张**；选中的图被从资产里删除后同样回落第一张。
   * 之所以不物化「默认 = 第一张」这个结果，是为了让资产内的图换序/删除后本镜能自动跟随。
   * 与 referenceImageIds（绑定时的快照，仅作兜底）分开，避免"快照"与"本镜选择"两种语义混在一个字段。
   * 解析口径统一走 `resolvePanelRefImage`。
   */
  selectedImageIds?: string[]
}

/**
 * 页内一格（一张漫画图里的一个分格）。
 * 页块格式：一格一行 `①【镜头】画面`，台词行另行归属最近的格。
 */
export interface LongProjectStoryboardCell {
  /** 景别（远景/中景/近景/特写/POV/过肩/仰拍），画面描述层的占比与景深推导锚点 */
  shot?: string
  /** 运镜 / 机位（v4「镜头」字段），如「从角色A侧脸下摇至小臂」 */
  camera?: string
  /** 这一格画面上能看到什么（谁 + 在做什么 + 神态/情绪） */
  content: string
  /** 本格画面内出现的角色（多人用、分隔） */
  cast?: string
  /** 本格肢体动作 */
  action?: string
  /** 本格神态与情绪 */
  expression?: string
  /** 本格音效 */
  sfx?: string
  /** 本格光效 */
  lighting?: string
  /** 本格备注（画面上必须画出来的关键点） */
  note?: string
  /** 说话人：对白/心声/画外的角色名；无人称旁白时为空 */
  speaker?: string
  /** 台词方式：缺省 = 对白；心声 = 内心独白；画外 = 说话人不在画面内 */
  delivery?: '心声' | '画外'
  /** 本格台词（不含说话人前缀与引号） */
  dialogue?: string
  /** 本格无人称旁白 */
  narration?: string
  /**
   * 本格出场资产（v4「出场资产」字段，模型逐格声明 `资产名(状态名)`）。
   * 解析/编辑保存时汇总到页级 `panel.assetBindings`（同资产多格声明取最后一格 = 镜末状态）；
   * 系统还会逐格扫描画面、人物、动作、表情与备注，补齐模型漏写的 auto-text 绑定；
   * 两条通道在页级汇总，生图参考图与画面描述按格级状态并集消费。
   */
  assetBindings?: LongProjectStoryboardAssetBinding[]
}

/**
 * 页级台词/旁白条目（**按原文出现顺序**）。
 *
 * 页级协议不产 `cells`，而 `dialogue` / `narration` 是两个分桶，
 * 「旁白 → 对白 → 旁白」这种交错顺序会在分桶时丢失，气泡先后就排错了。
 * 所以解析时额外按行序落一份有序列表，画面描述层按它决定气泡顺序。
 */
export interface LongProjectStoryboardSpeech {
  kind: '对白' | '画外' | '心声' | '旁白'
  /** 说话人；旁白为空 */
  speaker?: string
  /** 台词/旁白正文（已剥掉引号与【】包装） */
  text: string
}

export interface LongProjectStoryboardPanel {
  id: string
  order: number
  /**
   * 这一页对应的**剧本文本行**（原文，不是画面描述）。
   *
   * 🔴 分镜没有自己的文本协议（2026-11-25 起）：一页就是剧本的一行，
   * `content` 与 `scriptLine` 指向的那一行逐字一致，由 `services/storyboardSync` 维护。
   */
  content: string
  /**
   * 该页在剧本里的行号（0 起，空行不计）。行同步的对位依据之一。
   * 仅为定位提示：真正认页靠文本优先、行号兜底（见 `syncPanelsFromScript`）。
   */
  scriptLine?: number
  shot?: string
  /** 对白：角色台词，由分镜解析器从 LLM 输出中提取 */
  dialogue?: string
  /** 旁白：叙述性文字，由分镜解析器从 LLM 输出中提取 */
  narration?: string
  imagePrompt?: string
  /**
   * ⚠️ **已退役（2026-11-25）**：分镜一页 = 剧本一行，分格（切几格、怎么排）
   * 完全下移到画面描述层，这里只在读历史数据时可能非空，新数据恒为 `undefined`。
   */
  cells?: LongProjectStoryboardCell[]
  /**
   * 页头 `·` 后面的页标题（`## 分镜 25 · 撕下外皮` → 「撕下外皮」）。
   *
   * 与 `cellLabel` 是两个槽：结构名（双格／悬浮散格）已从分镜协议移除，
   * 页头这一位现在只放标题；旧数据里若这一位是结构名，仍归 `cellLabel`。
   */
  title?: string
  /**
   * 旧协议的结构名槽位（单格满版／上下错位双格／悬浮散格…）。
   * 新数据不再写入；展示与画面层按 `resolvePanelCellLabel` 回落 `cellCountHint`。
   */
  cellLabel?: string
  /** 本页建议格数（`格数建议：2`）。只是参考，画面描述层可增减。 */
  cellCountHint?: number
  /** 页级台词/旁白，按原文顺序；无台词时缺省 */
  speech?: LongProjectStoryboardSpeech[]
  /**
   * ⚠️ **已退役（2026-11-25）**：页块协议的原文载体，新数据恒为 `undefined`。
   *
   * 现在一页的文本就是 `content`（= 剧本那一行原文），编辑框读写都是它；
   * 程序不再往分镜文本里插任何「出场资产：」行，绑定只存 `assetBindings`。
   */
  blockText?: string
  assetBindings: LongProjectStoryboardAssetBinding[]
  /**
   * 用户在「本镜资产」里**手动移除**过的身份键（`bindingIdentityKey`：`资产::状态`）。
   *
   * 自动绑定（出处对位 / 区间 / 名字扫描）每次重算都会把这些身份重新算出来，
   * 不记一笔就会「删了下一次改剧本又回来」。重新勾选同一身份时由写入方清掉。
   * 只影响自动层，`manual` / `model` 绑定本身不看这个字段。
   */
  mutedBindingKeys?: string[]
  /**
   * 描述文本里**每一处**资产名选了哪个视觉状态（2026-12-03）。
   *
   * 为什么单开一份而不是塞进 `assetBindings`：绑定按「资产 + 状态」去重（生图取图用），
   * 而界面上每个 tag 要能各自显示、各自改——同一资产出现两次、选了不同状态时，
   * `assetBindings` 里有两条，但无法知道「第 1 处是哪个、第 2 处是哪个」。
   *
   * 分工：
   * - 本字段按**出现次序**记每一处的选择（只服务 UI 与手动编辑）；
   * - `assetBindings` 是它按状态去重后的投影（决定带几张参考图）。
   * 所以「两处都选便装」→ 这里有两条、绑定只有一条（一张图）；
   * 「一处便装一处黑甲」→ 这里两条、绑定也两条（两张图）。
   */
  assetMentions?: LongProjectAssetMention[]
}

/** 描述文本中一处资产名的视觉状态选择（按出现次序定位，与字符偏移无关，改字不会错位）。 */
export interface LongProjectAssetMention {
  assetId: string
  /** 该资产在描述文本里的第几次出现（0 基） */
  occurrence: number
  /** 这一处使用的视觉状态；没选过则为空（按默认/延续推断） */
  visualVersionId?: string
}

export interface LongProjectStoryboardRun {
  id: string
  chapterId: string
  sourceContent: string
  modelId: string
  templateId: string
  prompt: string
  status: 'running' | 'completed' | 'failed'
  panels: LongProjectStoryboardPanel[]
  rawResponse?: string
  error?: string
  /** 来源：llm = 内置大模型生成；manual = 手动粘贴外部 AI 结果导入。缺省视为 llm。 */
  source?: 'llm' | 'manual'
  createdAt: number
  updatedAt: number
}

/** 章节资产提取任务：保留输入快照，便于内容变更后重新核对。 */
export interface LongProjectAssetExtractionRun {
  id: string
  chapterId: string
  sourceContent: string
  sourceWordCount: number
  modelId: string
  templateId: string
  /** 实际发送给模型的最终提示词，可能在发送前确认时被临时修改。 */
  prompt: string
  status: AssetExtractionRunStatus
  candidates: LongProjectAssetExtractionCandidate[]
  rawResponse?: string
  error?: string
  /** 来源：llm = 内置大模型生成；manual = 手动粘贴外部 AI 结果导入。缺省视为 llm。 */
  source?: 'llm' | 'manual'
  createdAt: number
  updatedAt: number
}

export type PanelPromptStatus = 'none' | 'pending' | 'running' | 'done' | 'failed' | 'stale'
export type PanelGenStatus = 'none' | 'running' | 'done' | 'failed'

/**
 * 分镜画面：按分镜 panelId 关联的推导描述与成图。
 * 独立于 storyboardRuns 快照存储——重跑分镜不会丢掉已推导描述与成图（内容变化时标记 stale）。
 */
export interface LongProjectPanelArtwork {
  /** 对应 LongProjectStoryboardPanel.id */
  panelId: string
  chapterId: string
  /** 依次推导（或人工编辑）出的画面描述 */
  imagePrompt?: string
  promptSource?: 'inferred' | 'manual'
  promptStatus: PanelPromptStatus
  /**
   * @deprecated 手动排序已下线（右栏不再提供上移/下移，界面上看不见却会影响图号，出问题难排查）。
   * 清单已**不再消费**这个值，图号恒定按默认顺序：共用属性 → 人物 → 场景 → 道具。
   * 保留字段只为兼容旧库读取，`sweepProjectData` 会清掉它。
   */
  referenceImageOrder?: string[]
  /**
   * 可切换的多条候选提示词；选中哪条（`activeGenPromptId`）就发哪条。
   * 为空表示还没建过条 —— 界面按「一条默认槽」展示，正文取 `imagePrompt`。
   * **第 1 条的正文与 `imagePrompt` 互为镜像**（推导 / 导入 / 编辑第 1 条都会同时写两处），
   * 因为绑定扫描与过期判定只认 `imagePrompt`；第 2 条及以后只写自己，不参与绑定。
   */
  genPrompts?: GenPromptSlot[]
  /** 当前选中用于生图的提示词条 id。 */
  activeGenPromptId?: string
  /** 成图暂存：候选图列表，采纳后写 selectedImageId */
  generatedImageIds?: string[]
  selectedImageId?: string
  genStatus: PanelGenStatus
  updatedAt: number
}

/** 资产生图任务：基于视觉状态的参考图生成记录。 */
export interface AssetGenTask {
  id: string
  projectId: string
  chapterId?: string
  assetId: string
  variantId: string
  prompt: string
  refImages: string[]
  taskId?: string
  status: 'pending' | 'running' | 'done' | 'failed'
  resultImageUrl?: string
  error?: string
  createdAt: number
  updatedAt: number
}

/**
 * 单一资产类型（人物 / 场景 / 道具）的生图配置。
 *
 * 三类资产**各管一套**：模型、比例、分辨率、质量、共用属性、版式都分开。
 * 想改哪一类就只改那一类，另外两类不受影响（配置抽屉里可以「同步到其他类型」一键复制）。
 */
export interface AssetTypeGenConfig {
  /** 生图模型 id（与分镜绘图配置的 imageModelId 相互独立） */
  imageModelId: string
  aspectRatio: string
  resolution: string
  quality?: string
  /**
   * 本类型的共用属性（插入最前 / 插入最后）。
   * 与分镜 `ImageGenConfig.sharedBlocks` **不是同一份数据**：改这边不会动分镜绘图配置，反之亦然。
   */
  sharedBlocks?: SharedPromptBlock[]
  /**
   * 本类型的设定图版式（单段文字），生图前拼在
   * **共用属性（插入最前）与参考描述之后、绘画提示词之前**，套 `【人物版式】` 之类标签。
   *
   * **只在资产生图侧生效**：分镜绘图配置没有这个字段，`composeFinalPrompt` 也不读它。
   * 留空 = 该类型不拼接版式（**不回落内置兜底**，清空即不要版式）；
   * 首次配置时预填推荐文本（见 `services/assetLayoutSpecs.ts`）。
   *
   * ⚠️ 这里是**纯文字**，不挂参考图、不参与 `getSharedRefImages` 的图号计算 ——
   * 因此按类型分段**不会**造成「文字里的图N 与实际发送的图错位」。
   */
  layoutPrompt?: string
  /** 批量生图并发数 */
  concurrency?: number
}

/**
 * 资产生图配置：项目级默认值。
 *
 * 2026-10-25 起**按资产类型分开配置**（`byType`）：人物的模型/比例/共用属性/版式与场景、道具互不影响，
 * 最终拼接的提示词也按类型各拼各的（`【人物版式】` 只拼人物那一套）。
 *
 * 旧的扁平字段（`imageModelId` / `sharedBlocks` / `layoutPrompts` …）**保留只读兼容**：
 * 老项目没有 `byType` 时由 `resolveTypeGenConfig` 回落到这些字段，升级后行为不变；
 * 抽屉保存时一律写 `byType`，不再更新扁平字段。
 */
export interface AssetGenConfig {
  /** 按资产类型分开的配置；缺某一类时回落到下面的旧扁平字段。 */
  byType?: Partial<Record<LongProjectAssetType, AssetTypeGenConfig>>
  /** @deprecated 旧版单一模型 id，仅作 `byType` 缺失时的回落。 */
  imageModelId?: string
  /** 提示词生成用 LLM 模型 id（批量/单条绘画提示词弹窗记住的上次选择，不在生图配置抽屉里填） */
  promptModelId?: string
  /** 提示词模板 id（同上，只给绘画提示词弹窗用） */
  promptTemplateId?: string
  /** @deprecated 旧版单一比例，仅作回落。 */
  aspectRatio?: string
  /** @deprecated 旧版单一分辨率，仅作回落。 */
  resolution?: string
  /** @deprecated 旧版单一质量，仅作回落。 */
  quality?: string
  /** @deprecated 旧版单一共用属性，仅作回落。 */
  sharedBlocks?: SharedPromptBlock[]
  /** @deprecated 旧版按类型三段版式，仅作回落。 */
  layoutPrompts?: Partial<Record<LongProjectAssetType, string>>
  /** 批量生图并发数（三类共用） */
  concurrency?: number
}

export interface LongProjectNode {
  id: string
  type: LongProjectNodeType
  name: string
  parentId: string | null
  order: number
  content?: string
  stage?: LongChapterStage
  /** 起笔模式：缺省视为 source（旧数据兼容）。script 模式下主页面隐藏「原文」页签。 */
  startMode?: LongChapterStartMode
  createdAt: number
  updatedAt: number
}

export interface LongProjectData {
  nodes: LongProjectNode[]
  /** 项目级资产库，章节解析结果最终汇总到这里 */
  assets?: LongProjectAsset[]
  /** 每章实际采用的资产和视觉状态，用于章节管理与分镜生成。 */
  chapterAssets?: LongProjectChapterAsset[]
  /** 各章节待审核或已确认的资产提取任务 */
  assetExtractionRuns?: LongProjectAssetExtractionRun[]
  storyboardRuns?: LongProjectStoryboardRun[]
  /** 分镜画面（描述推导 + 成图），按 panelId 关联分镜 */
  panelArtworks?: LongProjectPanelArtwork[]
  /** 资产生图配置（项目级默认） */
  assetGenConfig?: AssetGenConfig
  /** 每章一份的原文分析文档（管线第一环节产物） */
  chapterAnalyses?: LongProjectChapterDoc[]
  /** 每章一份的漫画剧本文档（管线第二环节产物） */
  chapterScripts?: LongProjectChapterDoc[]
  /**
   * 画面描述提示词里「资产名册」末尾的说明段（项目级，整段可改写）。
   *
   * 缺省/空串 = 用 `DEFAULT_ASSET_ROSTER_NOTES`；支持 `{{本镜}}` / `{{编号}}` 占位符，
   * 逐镜与整章共用同一份文案（整章没有「本镜」概念，那行会自动消失）。
   */
  assetRosterNotes?: string
}

/* ============================================================
 * 长篇「导出发布」的批量处理设置
 *
 * 全部是**相对量**（字号、边距、线距都按图片宽度的百分比），
 * 因为同一批里各张成图分辨率不一定一样；写死像素会让水印在大图上变小、小图上变大。
 * 这些设置只影响导出，不改动成图本身；真正执行发生在点「开始导出」那一刻。
 * ============================================================ */

/** 文字块吸附位置（九宫格）。`free` 表示自由拖放过，坐标看 `freeX/freeY`。 */
export type LongExportAnchor =
  | 'top-left'
  | 'top-center'
  | 'top-right'
  | 'middle-left'
  | 'middle-center'
  | 'middle-right'
  | 'bottom-left'
  | 'bottom-center'
  | 'bottom-right'

/** 叠加文字的位置 */
export interface LongExportPosition {
  /** anchor = 九宫格 + 边距；free = 预览里拖到哪算哪 */
  mode: 'anchor' | 'free'
  anchor: LongExportAnchor
  /** 距边缘的百分比（mode=anchor 时生效） */
  marginXPct: number
  marginYPct: number
  /** 自由位置：**文字块中心**的相对坐标 0~1（mode=free 时生效） */
  freeX: number
  freeY: number
}

/**
 * 一层叠加文字（水印 / 页码都按层存）。
 *
 * 为什么是数组而不是单条：用户会「复制一份」，比如角落一条署名 + 中间一条大字水印；
 * 页码同样可能左上角一个、右下角再来一个。每层的位置、字体、颜色、描边、阴影、背景
 * 完全独立，**透明度分别可调**（文字 / 描边 / 阴影 / 背景各一个），不能合成一个整体 opacity ——
 * 那会让「白底黑字但底衬半透明」这种最常见的效果做不出来。
 */
export interface LongExportTextLayer extends LongExportPosition {
  id: string
  /** 水印文案（页码层忽略它，页码文字来自模板） */
  text: string
  /**
   * 字体：预设字体 id（见 `EXPORT_FONT_OPTIONS`），或 `custom:字体名` 形式的自定义字体。
   * 自定义字体不做嵌入，预览与导出都依赖本机已安装的同名字体。
   */
  fontFamily: string
  /** 字号 = 图宽 × 该百分比（图宽 1000px 时 3.2 ≈ 32px） */
  fontSizePct: number
  /** 填充色 */
  color: string
  /** 填充不透明度 0.02~1 */
  opacity: number
  bold: boolean
  /** 描边：文字轮廓，压在任何画面上都读得清 */
  strokeEnabled: boolean
  strokeColor: string
  strokeOpacity: number
  /** 描边宽度 = 字号 × 该比例 */
  strokeWidthPct: number
  /** 阴影：同字形偏移副本 + 由细到粗的多层描边模拟柔边 */
  shadowEnabled: boolean
  shadowColor: string
  shadowOpacity: number
  /** 阴影偏移 = 字号 × 该比例 */
  shadowOffsetPct: number
  /** 阴影模糊 = 字号 × 该比例（0 = 硬阴影，纯偏移副本） */
  shadowBlurPct: number
  /** 文字底衬色块（页码常配白底黑字） */
  bgEnabled: boolean
  bgColor: string
  bgOpacity: number
  /** 底衬内边距 = 字号 × 该比例 */
  bgPaddingPct: number
  /** 底衬圆角 = 字号 × 该比例 */
  bgRadiusPct: number
  /** 旋转角度（度，顺时针为正） */
  rotation: number
}

export interface LongExportWatermark {
  enabled: boolean
  /**
   * 随机散落：只取第一层有字的图层做模板，按这些参数复制一批、随机位置/角度/字号/透明度。
   * 结果由 `seed` 纯函数推导 —— 种子不变，预览与真实导出完全一致；点「重新随机」只换种子。
   */
  random: LongExportWatermarkRandom
  /** 文字层，至少一层；可复制多份（随机散落模式下它是模板层） */
  layers: LongExportTextLayer[]
}

export interface LongExportWatermarkRandom {
  enabled: boolean
  /** 散落份数 */
  count: number
  /** 旋转角度区间（度，顺时针为正） */
  angleMin: number
  angleMax: number
  /** 字号区间（% 图宽） */
  fontSizeMinPct: number
  fontSizeMaxPct: number
  /** 不透明度区间 0.02~1 */
  opacityMin: number
  opacityMax: number
  /** 每页换一批：同一页内位置固定（预览/导出同一页一致），翻页时按页码换种子 */
  perPage: boolean
  /** 随机种子：换一个就换一批散落结果 */
  seed: number
}

export interface LongExportPageNumber {
  enabled: boolean
  /** 模板：`{n}` 换成页码，`{total}` 换成总页数 */
  template: string
  startAt: number
  step: number
  /** 文字层，至少一层；同一页码可出现在多个位置 */
  layers: LongExportTextLayer[]
}

/** 暗部手绘纹理：只压在暗部，模拟网点/排线的印刷感 */
export interface LongExportTexture {
  enabled: boolean
  /** 强度 0~1 */
  strength: number
  /** 线距千分比（图宽 × density/1000） */
  density: number
  /** 排线角度 */
  angle: number
  /** true = 只压暗部；false = 整张铺 */
  darkOnly: boolean
  /** 颗粒强度 0~1（与排线叠加） */
  grain: number
}

/**
 * 物理清洗档位。
 *
 * - `invisible`：只动编码层与元数据层（噪声压到看不出 + 不旋转 + 不改尺寸），画面与原图无差；
 * - `strong`：再加颗粒、微旋转、尺寸抖动，能打更多指纹但画面会变；
 * - `custom`：手动调过参数。
 *
 * 🔴 **不落库**：档位由参数反推（`matchSanitizeProfile`），存下来只会跟参数打架。
 */
export type LongExportSanitizeProfile = 'invisible' | 'strong' | 'custom'

/** 物理清洗：让成图不像「批量生成 / AI 出图」 */
export interface LongExportSanitize {
  enabled: boolean
  /** 非均匀噪声 0~1（默认 0.08 ≈ ±2 灰阶，肉眼看不出、体积也不涨） */
  noise: number
  /** 微旋转 ±0.3°（破坏空间频率指纹） */
  microRotate: boolean
  /** 尺寸抖动百分比 0~1.5 */
  resizeJitterPct: number
  /** 重编码质量 60~100（对 PNG 无效） */
  quality: number
  /**
   * 色度子采样 4:2:0（true）还是 4:4:4（false）。
   *
   * 🔴 以前是跟着 `enabled` 走的（开清洗就 4:2:0），等于「想去掉元数据指纹就得
   * 接受色度减半」，两件事被绑死。手机直出确实几乎都是 4:2:0，但漫画里的红色
   * 细线 / 肤色渐变会轻微溢出 —— 想要画面原样就得能单独关掉它。
   */
  chromaSubsample: boolean
  /** 重写 EXIF 拍摄时间（每张不同，按 timeSpanDays 分摊到过去） */
  spoofTime: boolean
  /** 写入手机相机 EXIF（Make / Model / Software） */
  spoofDevice: boolean
  /** 时间分摊到过去多少天 */
  timeSpanDays: number
  /** 文件名随机（不再是从 001 开始的整齐编号） */
  randomFileName: boolean
}

/** 画布比例：`original` 跟随原图（只填底色、缩小图片），其余是固定宽高比 */
export type LongExportCanvasRatio = 'original' | '3:4' | '4:3' | '1:1' | '9:16' | '16:9'

/**
 * 画布背景（导出时最底下的一层）。
 *
 * 用途：漫画页本身是 3:4 的，但不同批次的成图尺寸/比例不一致，直接导出放到一起会参差不齐；
 * 而且纯白边、彩色边框这类「卡片式」排版需要图外有地方上色。
 *
 * 三层结构（从下往上）：**画布底色 → 图片（可缩小/偏移/圆角/投影）→ 水印页码**。
 *
 * 🔴 一旦启用，**输出尺寸变成画布尺寸**，水印/页码的百分比、字号全部按画布算（不是按原图），
 * 否则贴边位置会整体偏掉。
 */
export interface LongExportCanvas {
  enabled: boolean
  ratio: LongExportCanvasRatio
  /** 底色（图片缩小后露出来的部分） */
  color: string
  /** 图片缩放 0.3~1：1 = 在画布内按 contain 取最大（旋转会让可用上限下降） */
  imageScale: number
  /** 图片中心相对画布中心的横向偏移 -0.4~0.4（正数往右） */
  offsetX: number
  /** 图片中心相对画布中心的纵向偏移 -0.4~0.4（正数往下） */
  offsetY: number
  /** 图片旋转角度 -180~180（0 = 正放，负数逆时针） */
  rotation: number
  /** 图片圆角 = 图宽 × 该百分比 */
  radiusPct: number
  /** 图片投影（压在底色上像一张贴上去的卡片） */
  shadow: boolean
  shadowOpacity: number
  /** 投影模糊 = 图宽 × 该百分比 */
  shadowBlurPct: number
  /** 投影纵向偏移 = 图宽 × 该百分比 */
  shadowOffsetYPct: number
  /** 图片描边（沿圆角外扩一圈，像相框） */
  border: boolean
  borderColor: string
  /** 描边宽度 = 图宽 × 该百分比（外扩，不占图片本身） */
  borderWidthPct: number
}

/**
 * 封面比例：`宽:高` 字符串。
 *
 * 常用值见 `COVER_RATIO_OPTIONS`；也允许用户自定义（如 `5:7`），
 * 因此这里不写成固定联合类型。
 */
export type LongExportCoverRatio = string

/**
 * 章节封面（导出时作为第一张）。
 *
 * 封面属于**章节内容**而不是视觉方案：存 `exportSettingsByChapter[chapterId].cover`，
 * 保存导出方案时会被剔除。
 */
export interface LongExportCover {
  enabled: boolean
  ratio: LongExportCoverRatio
  /** 最终封面 PNG；保存设置时由主进程外置成 `app-image://` 引用 */
  coverImage: string
  /** fabric 工程 JSON，用来再次进入编辑器继续改 */
  design?: string
  /**
   * 本地上传过的封面素材（按章保存，重进还能继续选）。
   * 内联 dataURL 会在保存设置时由主进程外置成 `app-image://` 引用。
   */
  uploadedImages?: string[]
  /** AI 生成过的候选图（远程地址，按章保留，重进还能继续挑） */
  aiImages?: string[]
  /**
   * AI 候选生成时用的比例（如 `3:4`）。
   * 重进时候选卡按它展示 —— 否则会跟着封面比例（常见 16:9）跑偏。
   */
  aiRatio?: string
  updatedAt: number
}

/** 长篇导出设置（整份存进项目，下次进来原样恢复） */
export interface LongExportSettings {
  /** 4 = 画布可编辑图片（旋转/描边/横向偏移）；3 = 只有画布背景；2 = 多图层；1 = 单层老数据 */
  version: 4
  /** 最底层：画布背景 */
  canvas: LongExportCanvas
  watermark: LongExportWatermark
  pageNumber: LongExportPageNumber
  texture: LongExportTexture
  sanitize: LongExportSanitize
  /** 输出格式 */
  format: 'jpg' | 'png'
  /** 输出方式：文件夹 / 压缩包 */
  output: 'folder' | 'zip'
  /** 文件名前缀，留空用项目名 */
  namePrefix: string
  /** 章节封面（可选；导出时并入第一张，且不套水印/页码） */
  cover?: LongExportCover
}

export interface ComicProject {
  id: string
  name: string
  /** 旧项目没有该字段时按短篇处理 */
  projectType?: ComicProjectType
  longProjectData?: LongProjectData
  description?: string
  coverImage?: string
  comicConfig?: {
    premise: string
    paintingStyle: string
    worldSetting: string
    basicFormat: string
  }
  imageGenConfig?: ImageGenConfig
  pageData?: {
    title: string
    summary: string
    pages: Record<string, unknown>[]
    assetDefinitions?: {
      人物设定?: unknown[]
      场景设定?: unknown[]
      物品设定?: unknown[]
    }
  }
  publishData?: {
    title: string
    tags: string[]
    creativeNotes: Record<string, string>
  }
  /** 同步至公众号的编辑数据（PageSync 页面持久化） */
  syncData?: ComicSyncData
  generatedImages?: Record<string, string>
  pageModelOverrides?: Record<string, string>
  pageRefImages?: Record<number, { character: string[]; scene: string[]; prop: string[] }>
  /**
   * 长篇「导出发布」的批量处理设置（水印 / 页码 / 纹理 / 清洗）。
   *
   * 单独放在项目顶层而不是 `longProjectData` 里：导出页是**独立路由**，只读成图、只写这一小块，
   * 没必要为了存几个开关把整份长篇数据搬一遍。写盘走 `saveProjectExportSettings`（主进程合并写入）。
   *
   * 这里存的是「上一次用的那套」，作为新章节的默认值；真正按章生效的是 `exportSettingsByChapter`。
   */
  exportSettings?: LongExportSettings
  /**
   * 按章节存的导出设置（章节 id → 设置）。
   *
   * 导出是**按章**的：一次只导当前章节，水印/页码/纹理也只作用于这一章。
   * 所以设置天然该跟着章节走 —— 第 1 章要打「第一章」水印、第 2 章不要，共用一份就没法表达。
   */
  exportSettingsByChapter?: Record<string, LongExportSettings>
  /**
   * 可复用的「导出方案」：把某一章调好的整套设置（水印/页码/纹理/清洗/输出）存下来，
   * 换成另一章时一键套用。
   *
   * 存在**项目级**而不是章节级：方案的意义就是跨章节共享；放进 `exportSettingsByChapter`
   * 就会变成「这一章自己的一份方案」，别的章节根本看不到。
   */
  exportPresets?: LongExportPreset[]
  createdAt: number
  updatedAt: number
}

/** 一套具名的导出方案（设置快照 + 名字，本身不含章节信息） */
export interface LongExportPreset {
  id: string
  name: string
  /** 保存时间戳，列表按它倒序展示 */
  createdAt: number
  settings: LongExportSettings
}

export type ModelCategory = 'llm' | 'image' | 'video'
export type ApiFormat = 'openai' | 'gemini' | 'claude'
/** 图片接口来源。agnes 使用 Agnes Image generations API。 */
export type ApiSource = 'grsai' | 'duomi' | 'openai' | 'agnes'

export interface ModelConfig {
  id: string
  name: string
  apiFormat?: ApiFormat
  apiSource?: ApiSource
  model: string
  baseUrl: string
  apiKey: string
  category: ModelCategory
  /**
   * 绕过系统代理，强制直连。
   * 用于本机代理（Clash / v2ray 等）对某个 API 域名线路不通的场景 ——
   * 那种情况下请求会以 `net::ERR_CONNECTION_CLOSED` 失败，而直连正常。
   */
  bypassProxy?: boolean
  aspectRatios?: string
  resolutions?: string
  qualities?: string
  openaiExtraParams?: string
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export interface OpenAIImageParams {
  outputFormat?: 'png' | 'jpeg' | 'webp'
  n?: number
  moderation?: 'auto' | 'low'
  outputCompression?: number
  compatibleMode?: boolean
  /**
   * 返回格式：url（图片链接）或 b64_json（Base64）。
   *
   * 对应 OpenAI Images API 的 `response_format`，是请求体的顶层字段；
   * 编辑接口（multipart）里则是同名表单字段。默认 b64_json。
   */
  responseFormat?: 'url' | 'b64_json'
}

/**
 * 生图接口响应里「实际生效」的参数。
 * 与请求参数分开保存，便于在工作台/画夹详情里做对比：
 * 例如请求写了 `auto`，网关可能实际按 `1024x1024` 出图。
 */
export interface ImageActualParams {
  /** 实际尺寸，如 1024x1024 */
  size?: string
  /** 实际质量，如 low / medium / high */
  quality?: string
  /** 实际输出格式，如 png / webp */
  outputFormat?: string
  /** 模型改写后的提示词（OpenAI 系接口会返回） */
  revisedPrompt?: string
  /** 本次响应实际返回的图片张数 */
  imageCount?: number
  /** 异步任务的最终状态 */
  status?: string
  /** 异步任务进度（0-100） */
  progress?: number
  /** duomi 等网关返回的文件名 */
  fileName?: string
  /** 服务端任务 id */
  taskId?: string
}

/**
 * 提示词模板类型。顺序按业务流水线排列（漫画工作台 → 公用 → 单篇项目）。
 * 显示名 / 分组 / 说明见 `services/templateTypeMeta.ts`（那边才是 UI 的事实来源）。
 */
export type TemplateType =
  | 'analysis'
  | 'script'
  | 'extract'
  | 'asset-prompt'
  | 'panel-prompt'
  | 'panel-prompt-chapter'
  | 'style'
  | 'story'

export interface PromptTemplate {
  id: string
  name: string
  type: TemplateType
  description: string
  /**
   * 提示词内容，也是**唯一的提示词来源**：变量、写作要求、返回格式约定全部写在这里。
   * 以前单独的 `outputProtocol` 字段已废弃 —— 返回格式（统一 Markdown）直接写进本字段，
   * 由推荐模板自带（见 promptTemplateRegistry 的 OUTPUT_FORMAT_SPECS）。
   */
  content: string
  sortOrder: number
  createdAt: number
  updatedAt: number
}

export type AssetType = 'character' | 'scene' | 'prop' | 'outfit'

export interface Outfit {
  id: string
  name: string
  description: string
  referenceImage: string
  referenceImageDesc: string
  syncedToLibrary?: boolean
}

export interface MaterialItem {
  id: string
  projectId: string
  url: string
  name: string
  assetType: AssetType
  sourceAssetId?: string
  sourceOutfitId?: string
  createdAt: number
}

export interface ProjectAsset {
  id: string
  projectId: string
  type: AssetType
  code: string
  name: string
  description: string
  prompt: string
  referenceImages: string[]
  referenceImageDescs?: string[]
  useGlobalDesc?: boolean
  globalDesc?: string
  generatedImages: string[]
  aiGenerated: boolean
  sortOrder: number
  outfits?: Outfit[]
  insertOutfitDescription?: boolean
  insertCharacterDescription?: boolean
  createdAt: number
  updatedAt: number
}

/** 生图任务记录 */
export interface GenerationTask {
  id: string
  projectId: string
  pageIndex: number
  prompt: string
  refImages: string[]
  taskId?: string
  status: 'pending' | 'running' | 'done' | 'failed'
  resultImageUrl?: string
  error?: string
  createdAt: number
  updatedAt: number
}

// ========== 同步至公众号（PageSync） ==========

/** 内容块类型（结构对齐 src/types ContentBlock，保持 comic 模块类型自包含） */
export interface ComicContentBlock {
  id: string
  type: 'image' | 'html' | 'text' | 'empty'
  content: string
  html?: string
  imagePath?: string
  imageName?: string
  align?: 'left' | 'center' | 'right'
  styleInsertPosition?: 'header' | 'between' | 'footer'
}

/** 样式插入配置（单篇） */
export interface ComicStyleInsertItem {
  enabled: boolean
  position: 'header' | 'between' | 'footer'
  templateIds: string[]
}

/** 封面裁剪矩形 */
export interface ComicCropRect {
  x: number
  y: number
  w: number
  h: number
}

/**
 * 同步至公众号的编辑数据
 * 用于 PageSync 页面，持久化到 ComicProject.syncData
 */
export interface ComicSyncData {
  /** 文章标题 */
  title: string
  /** 文章摘要 */
  subtitle: string
  /** 原文链接 */
  sourceUrl?: string
  /** 封面配置 */
  cover: {
    templateId: string
    selectedImageIds: string[]
    pic_crop_235_1?: string
    pic_crop_1_1?: string
    generatedCoverImage?: string
    generatedCoverImagePath?: string
    imageCropRects?: Record<number, ComicCropRect>
  }
  /** 排版配置 */
  layout: {
    templateId: string
  }
  /** 样式插入配置 */
  styleInsert: {
    header: ComicStyleInsertItem
    footer: ComicStyleInsertItem
    between: ComicStyleInsertItem
  }
  /** 正文内容块（用户编辑后） */
  contentBlocks: ComicContentBlock[]
  /** 正文容器样式 */
  containerStyle: Record<string, string>
  /** 上次使用的公众号账号 ID */
  wechatAccountId?: string
  /** 上次保存时的图片路径签名（用于检测重新解析/生图后图片是否变化） */
  imageSignature?: string
}
