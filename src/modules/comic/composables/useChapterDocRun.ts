import { ref, type Ref } from 'vue'
import { stripScriptLineContinuation } from '@comic/utils/scriptParagraphs'
import { v4 as uuidv4 } from 'uuid'
import { buildAnalysisPrompt, buildScriptPrompt, runChapterDoc } from '@comic/services/chapterDocService'
import { LONG_CHAPTER_STAGE_ORDER } from '@comic/types'
import type {
  ChapterDocKind,
  ComicProject,
  LongChapterStage,
  LongProjectChapterDoc,
  ModelConfig,
  PromptTemplate,
} from '@comic/types'

/** 文档类型 → longProjectData 存储字段。 */
const docKey: Record<ChapterDocKind, 'chapterAnalyses' | 'chapterScripts'> = {
  analysis: 'chapterAnalyses',
  script: 'chapterScripts',
}

/** 环节完成后的章节阶段。 */
const stageOnComplete: Record<ChapterDocKind, LongChapterStage> = {
  analysis: 'analysis-ready',
  script: 'script-ready',
}

function wordCount(content: string): number {
  return content.replace(/\s/g, '').length
}

/**
 * 章节级文档生成 composable：原文分析 / 漫画剧本两个环节的执行与持久化。
 * 文档每章一份（upsert 覆盖旧版），running → 调用模型 → completed/failed；
 * 同时推进章节 stage（只升不降）。模型/模板选择默认值也收编在此。
 */
export function useChapterDocRun(options: {
  project: Ref<ComicProject | null>
  mutateLongProjectData: (mutate: (data: NonNullable<ComicProject['longProjectData']>) => void) => Promise<void>
}) {
  const running = ref(false)
  const selectedModelByKind = ref<Record<ChapterDocKind, string>>({ analysis: '', script: '' })
  const selectedTemplateByKind = ref<Record<ChapterDocKind, string>>({ analysis: '', script: '' })

  /** 从模型/模板配置列表初始化两个环节的默认选择。 */
  function initDefaults(models: ModelConfig[], templates: PromptTemplate[]) {
    const defaultModelId = models.filter((model) => model.category === 'llm')[0]?.id ?? ''
    selectedModelByKind.value = { analysis: defaultModelId, script: defaultModelId }
    selectedTemplateByKind.value = {
      analysis: templates.find((template) => template.type === 'analysis')?.id ?? '',
      script: templates.find((template) => template.type === 'script')?.id ?? '',
    }
  }

  /** 获取指定章节的文档（每章一份，取当前生效版本）。 */
  function getDoc(kind: ChapterDocKind, chapterId: string): LongProjectChapterDoc | undefined {
    const docs = options.project.value?.longProjectData?.[docKey[kind]] ?? []
    return docs.find((doc) => doc.chapterId === chapterId)
  }

  /** 组装指定环节的最终发送提示词。 */
  function buildPrompt(kind: ChapterDocKind, templateContent: string, chapterContent: string, analysis?: string): string {
    return kind === 'analysis'
      ? buildAnalysisPrompt(templateContent, chapterContent)
      : buildScriptPrompt(templateContent, chapterContent, analysis)
  }

  /**
   * 剧本正文进库前的规范化。
   *
   * 有些模型把「一行一个语义单元」当成 Markdown 硬换行，给每行末尾补 `\`（Markdown 规范：
   * 行尾反斜杠＝强制换行）。这符号在聊天窗口里看不见，复制粘贴才暴露，然后一路带进剧本、
   * 分镜、画面描述。这里统一清掉，用户不必再手动处理。只清行尾，行内反斜杠不动。
   * 原文分析不处理（它的 `##` 结构本身是 Markdown，行尾不会出现续行符）。
   */
  function normalizeDocContent(kind: ChapterDocKind, content: string): string {
    return kind === 'script' ? stripScriptLineContinuation(content) : content
  }

  /**
   * 保存文档编辑内容（右侧编辑区失焦/切回预览时回写）。
   * upsert：本章尚无文档且内容非空时创建一份 handwritten 完成态文档
   * （支持"从剧本开始"章节直接手写剧本），并推进章节 stage（只升不降）。
   * @param sourceContent 新建文档时的原文快照（已有文档不变更该字段）
   */
  async function saveDocContent(kind: ChapterDocKind, chapterId: string, content: string, sourceContent = '') {
    const next = normalizeDocContent(kind, content)
    await options.mutateLongProjectData((data) => {
      const list = data[docKey[kind]] ?? []
      const existing = list.find((item) => item.chapterId === chapterId)
      if (existing) {
        data[docKey[kind]] = list.map((item) =>
          item.chapterId === chapterId ? { ...item, content: next, updatedAt: Date.now() } : item)
        return
      }
      if (!next.trim()) return
      const now = Date.now()
      const doc: LongProjectChapterDoc = {
        id: uuidv4(), chapterId, content: next,
        modelId: '', templateId: '', prompt: '',
        sourceContent, sourceWordCount: wordCount(sourceContent),
        status: 'completed', source: 'handwritten', createdAt: now, updatedAt: now,
      }
      data[docKey[kind]] = [...list, doc]
      const nextStage = stageOnComplete[kind]
      data.nodes = (data.nodes ?? []).map((node) =>
        node.id === chapterId && LONG_CHAPTER_STAGE_ORDER.indexOf(node.stage ?? 'empty') < LONG_CHAPTER_STAGE_ORDER.indexOf(nextStage)
          ? { ...node, stage: nextStage, updatedAt: now }
          : node)
    })
  }

  /**
   * 执行文档生成：先落一份 running 文档（页面刷新后可恢复为 failed），
   * 模型返回后回写内容并推进章节 stage；失败时记录错误信息。
   */
  async function runDoc(kind: ChapterDocKind, params: {
    chapterId: string
    model: ModelConfig
    templateId: string
    prompt: string
    sourceContent: string
  }) {
    if (running.value) return
    running.value = true
    const now = Date.now()
    const doc: LongProjectChapterDoc = {
      id: uuidv4(), chapterId: params.chapterId, content: '',
      modelId: params.model.id, templateId: params.templateId, prompt: params.prompt,
      sourceContent: params.sourceContent, sourceWordCount: wordCount(params.sourceContent),
      status: 'running', createdAt: now, updatedAt: now,
    }
    try {
      await options.mutateLongProjectData((data) => {
        const list = data[docKey[kind]] ?? []
        data[docKey[kind]] = [...list.filter((item) => item.chapterId !== params.chapterId), doc]
      })
      const content = normalizeDocContent(kind, await runChapterDoc({ model: params.model, prompt: params.prompt }))
      await options.mutateLongProjectData((data) => {
        data[docKey[kind]] = (data[docKey[kind]] ?? []).map((item) =>
          item.id === doc.id ? { ...item, content, status: 'completed', error: undefined, updatedAt: Date.now() } : item)
        data.nodes = (data.nodes ?? []).map((node) => {
          if (node.id !== params.chapterId) return node
          const nextStage = stageOnComplete[kind]
          return LONG_CHAPTER_STAGE_ORDER.indexOf(node.stage ?? 'empty') < LONG_CHAPTER_STAGE_ORDER.indexOf(nextStage)
            ? { ...node, stage: nextStage, updatedAt: Date.now() }
            : { ...node, updatedAt: Date.now() }
        })
      })
    } catch (error) {
      const message = error instanceof Error ? error.message : '生成失败，请重试'
      await options.mutateLongProjectData((data) => {
        data[docKey[kind]] = (data[docKey[kind]] ?? []).map((item) =>
          item.id === doc.id ? { ...item, status: 'failed', error: message, updatedAt: Date.now() } : item)
      })
      throw error
    } finally {
      running.value = false
    }
  }

  /** 异常恢复：页面加载时残留 running 的文档标记为失败，避免界面永远转圈。 */
  async function recoverInterrupted() {
    const hasRunning = (['analysis', 'script'] as const).some((kind) =>
      (options.project.value?.longProjectData?.[docKey[kind]] ?? []).some((doc) => doc.status === 'running'))
    if (!hasRunning) return
    await options.mutateLongProjectData((data) => {
      for (const kind of ['analysis', 'script'] as const) {
        data[docKey[kind]] = (data[docKey[kind]] ?? []).map((doc) =>
          doc.status === 'running'
            ? { ...doc, status: 'failed' as const, error: '上次生成被中断，请重新生成', updatedAt: Date.now() }
            : doc)
      }
    })
  }

  /**
   * 手动导入结果（外部 AI 代跑）：直接写入一份 completed 文档，跳过模型调用。
   * upsert 覆盖本章已有文档；复用 stage 推进逻辑（只升不降）。
   */
  async function importDoc(kind: ChapterDocKind, params: { chapterId: string; content: string; sourceContent: string }) {
    const now = Date.now()
    const doc: LongProjectChapterDoc = {
      id: uuidv4(), chapterId: params.chapterId, content: normalizeDocContent(kind, params.content),
      modelId: '', templateId: '', prompt: '',
      sourceContent: params.sourceContent, sourceWordCount: wordCount(params.sourceContent),
      status: 'completed', source: 'manual', createdAt: now, updatedAt: now,
    }
    await options.mutateLongProjectData((data) => {
      const list = data[docKey[kind]] ?? []
      data[docKey[kind]] = [...list.filter((item) => item.chapterId !== params.chapterId), doc]
      data.nodes = (data.nodes ?? []).map((node) => {
        if (node.id !== params.chapterId) return node
        const nextStage = stageOnComplete[kind]
        return LONG_CHAPTER_STAGE_ORDER.indexOf(node.stage ?? 'empty') < LONG_CHAPTER_STAGE_ORDER.indexOf(nextStage)
          ? { ...node, stage: nextStage, updatedAt: now }
          : { ...node, updatedAt: now }
      })
    })
  }

  return { running, selectedModelByKind, selectedTemplateByKind, initDefaults, getDoc, buildPrompt, saveDocContent, runDoc, importDoc, recoverInterrupted }
}
