<template>
  <div class="flex h-full flex-col overflow-hidden bg-app-bg">
    <header class="flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-4">
      <div class="flex shrink-0 items-center gap-0.5 rounded-lg border border-border-subtle bg-app-bg p-0.5">
        <button
          v-for="item in modules"
          :key="item.value"
          class="rounded-md px-3 py-1 text-[11px] font-medium transition-colors"
          :class="
            mode === item.value
              ? 'bg-cyan-500/10 text-accent'
              : 'text-text-secondary hover:text-text-primary'
          "
          @click="switchMode(item.value)"
        >
          {{ item.label }}
        </button>
      </div>

      <span v-if="store.error" class="min-w-0 truncate text-[11px] text-rose-400">{{ store.error }}</span>
    </header>

    <main v-if="mode !== 'square'" class="flex min-h-0 flex-1 overflow-hidden">
      <SessionRail
        :sessions="modeSessions"
        :active-id="store.activeSessionId"
        :mode="mode === 'optimize' ? 'optimize' : 'generate'"
        :busy="generationBusy"
        @create="handleCreateSession"
        @select="handleSelectSession"
        @delete="handleDeleteSession"
        @rename="store.renameSession"
      />

      <section class="flex min-w-0 flex-1 flex-col border-r border-border-subtle">
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface pl-6 pr-3">
          <h2 class="shrink-0 text-[11px] font-semibold text-text-primary">
            {{ mode === 'generate' ? '从零生成' : '提示词优化' }}
          </h2>
          <span class="min-w-0 truncate text-[11px] text-text-muted">{{ leftHint }}</span>
          <div class="ml-auto flex shrink-0 items-center gap-1.5">
            <select
              v-model="store.selectedModelId"
              class="w-32 rounded-md border border-border-subtle bg-input-bg px-2 py-0.5 text-[11px] text-text-secondary focus:outline-none"
              title="选择用于生成与优化的模型"
            >
              <option v-if="!store.models.length" :value="null" disabled>未配置模型</option>
              <option v-for="model in store.models" :key="model.id" :value="model.id">{{ model.name }}</option>
            </select>
            <button
              class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
              @click="rulesOpen = true"
            >
              规则
            </button>
          </div>
        </div>

        <GeneratePanel
          ref="generateRef"
          v-show="mode === 'generate'"
          :stages="stages"
          :external-busy="reviewBusy"
          @reset="handleGenerateReset"
          @append="handleGenerateAppend"
          @settled="handleGenerateSettled"
          @analysis="lastAnalysis = $event"
          @new-conversation="handleNewConversation"
        />
        <OptimizePanel
          ref="optimizeRef"
          v-show="mode === 'optimize'"
          :source="draftContent"
          @result="handleOptimizeResult"
          @busy="optimizeBusy = $event"
        />
      </section>

      <section class="flex min-w-0 flex-1 flex-col">
        <div class="flex h-10 shrink-0 items-center gap-2 border-b border-border-subtle bg-surface px-3">
          <input
            :value="draftTitle"
            class="min-w-0 flex-1 bg-transparent text-xs font-semibold text-text-primary placeholder-text-muted focus:outline-none"
            placeholder="保存时自动命名"
            @input="draftTitle = ($event.target as HTMLInputElement).value"
          />
          <span
            v-if="versionLabel"
            class="shrink-0 rounded border border-border-subtle bg-input-bg px-1.5 py-0.5 text-[10px] text-text-secondary"
          >
            {{ versionLabel }}
          </span>
          <span v-if="dirty" class="shrink-0 text-[10px] text-amber-400">未保存</span>

          <div class="ml-auto flex shrink-0 items-center gap-1">
            <template v-if="mode === 'optimize' && optimizePayload">
              <button
                class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
                :disabled="reviewBusy"
                @click="handleBackToFinal()"
              >
                返回正文
              </button>
              <button
                class="rounded-md bg-accent-gradient px-2.5 py-0.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                :disabled="reviewBusy || !optimizePayload.result.changes.length"
                @click="handleApplyCurrent"
              >
                应用并保存
              </button>
            </template>
            <template v-else>
              <button
                class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                :disabled="sessionBusy || !draftContent.trim()"
                @click="tryRunOpen = true"
              >
                试跑
              </button>
              <button
                class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                :disabled="!store.activeProject || store.projectVersions.length < 2"
                @click="openCompare()"
              >
                对比
              </button>
              <button
                class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                :disabled="!draftContent.trim()"
                @click="copyContent"
              >
                复制
              </button>
              <button
                class="rounded-md bg-accent-gradient px-2.5 py-0.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                :disabled="!canSave || sessionBusy"
                @click="handleSave(draftOrigin)"
              >
                保存为新版本
              </button>
            </template>
          </div>
        </div>

        <OptimizeResultTabs
          v-if="mode === 'optimize'"
          :key="store.activeSessionId ?? 'optimize'"
          v-model:activeStage="optimizeStage"
          :payload="optimizePayload"
          :content="draftContent"
          :content-visible="!blankOptimizeContent"
          :loading-stage="optimizeBusy ? 'analysis' : null"
          @update:content="handleContentInput"
        >
          <template #review>
            <PromptReviewControl
              :state="reviewState" :content="draftContent" :session-id="store.activeSessionId"
              :project-id="store.activeProjectId" :origin="draftOrigin"
              :disabled="generationBusy" :adopt="handleReviewAdopt"
              @update:state="handleReviewState" @busy="reviewBusy = $event"
            />
          </template>
        </OptimizeResultTabs>
        <ResultPanel
          v-else
          :key="store.activeSessionId ?? 'generate'"
          v-model:activeStage="resultStage"
          :stages="stages"
          :content="draftContent"
          :has-conversation="hasConversation"
          :review-busy="reviewBusy"
          :running="generationBusy"
          @update:content="handleContentInput"
          @regenerate="handleRegenerate"
          @next="handleNext"
          @feedback-regenerate="handleFeedbackRegenerate"
          @apply-answers="handleApplyAnswers"
        >
          <template #review>
            <PromptReviewControl
              :state="reviewState" :content="draftContent" :session-id="store.activeSessionId"
              :project-id="store.activeProjectId" :origin="draftOrigin"
              :disabled="generationBusy" :adopt="handleReviewAdopt"
              @update:state="handleReviewState" @busy="reviewBusy = $event"
            />
          </template>
        </ResultPanel>
      </section>
    </main>

    <PromptSquarePanel v-else @select="handleSquareSelect" />

    <VersionStrip
      v-if="mode !== 'square' && store.activeProject"
      :disabled="generationBusy"
      @select="handleSelectVersion"
      @rollback="handleRollback"
      @compare="openCompare()"
    />

    <RulesDialog
      v-if="rulesOpen"
      :mode="mode === 'optimize' ? 'optimize' : 'generate'"
      @close="rulesOpen = false"
    />
    <TryRunDialog
      v-if="tryRunOpen"
      :content="draftContent"
      :project-id="store.activeProjectId ?? undefined"
      :version-id="dirty ? undefined : store.activeVersion?.id"
      @adopt-version="handleAdoptVersion"
      @close="tryRunOpen = false"
    />
    <VersionCompareDialog v-if="compareOpen" @close="closeCompare()" />
    <PromptConfirmDialog
      :open="confirmState.open"
      :title="confirmState.title"
      :content="confirmState.content"
      :confirm-text="confirmState.confirmText"
      @confirm="settleConfirm(true)"
      @cancel="settleConfirm(false)"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 提示词工作台：顶部「生成 / 优化 / 广场」三段切换；
 * 生成与优化共用左右两栏，广场直接铺满内容区。
 */
import { computed, nextTick, onActivated, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { applyOptimizeChanges, generateSessionTitle } from '../services/promptStudioService'
import { readTemplateHandoff } from '../services/promptStudioHandoff'
import { detectPromptDomain } from '../services/promptDomain'
import {
  clearRunningStageStatus,
  createGenerateStages,
  type GenerateStageKey,
  type GenerateStages,
  type OptimizePayload,
  type OptimizeStageKey,
  type PromptReviewState,
  type PromptVersionSource,
  type RequirementAnalysis,
  type ResultStageKey,
  type StudioChatMessage,
  type StudioSession,
} from '../types'
import GeneratePanel from '../components/GeneratePanel.vue'
import OptimizePanel from '../components/OptimizePanel.vue'
import OptimizeResultTabs from '../components/OptimizeResultTabs.vue'
import ResultPanel from '../components/ResultPanel.vue'
import PromptConfirmDialog from '../components/PromptConfirmDialog.vue'
import PromptReviewControl from '../components/PromptReviewControl.vue'
import { restoreReviewRounds } from '../services/promptReviewService'
import { planReviewAdoption } from '../services/promptReviewVersion'
import { replaceAnswersSection, hasUnresolved } from '../services/requirementReport'
import SessionRail from '../components/SessionRail.vue'
import VersionStrip from '../components/VersionStrip.vue'
import PromptSquarePanel from '../components/PromptSquarePanel.vue'
import RulesDialog from '../components/RulesDialog.vue'
import TryRunDialog from '../components/TryRunDialog.vue'
import VersionCompareDialog from '../components/VersionCompareDialog.vue'

type StudioMode = 'generate' | 'optimize' | 'square'

const store = usePromptStudioStore()

const mode = ref<StudioMode>('generate')
const rulesOpen = ref(false)
const tryRunOpen = ref(false)
/**
 * 对比弹窗必须有自己的开关：不能拿「有可对比的版本」当前置条件，
 * 否则只要有 ≥2 个版本弹窗就会自己出现、且关不掉（采用并保存后必现）。
 */
const compareOpen = ref(false)

const draftTitle = ref('')
const draftContent = ref('')
/** 正文来源，决定保存时的版本类型 */
const draftOrigin = ref<PromptVersionSource>('manual')
const lastAnalysis = ref<RequirementAnalysis | null>(null)
/** 当前会话的 AI 评分，随会话保存与恢复 */
const reviewState = ref<PromptReviewState>({ review: null, content: '', context: null, rounds: [] })
const reviewBusy = ref(false)
/** 保存版本会改变全局选择；同步草稿时不丢弃本轮评分与候选稿。 */
let adoptingReview = false
const optimizePayload = ref<OptimizePayload | null>(null)
/** 优化模式的右侧页签：质量分析 → 优化建议 → 优化结果 */
const optimizeStage = ref<OptimizeStageKey>('analysis')
/** 优化请求是否进行中，用于页签 loading */
const optimizeBusy = ref(false)
/** 广场「优化」载入后右侧三个页签先留空，等真正跑出诊断/结果再显示正文 */
const blankOptimizeContent = ref(false)
/** 生成流程的中间产物，左侧对话只负责聊天 */
const stages = reactive<GenerateStages>(createGenerateStages())
const resultStage = ref<ResultStageKey>('report')
const generateRef = ref<InstanceType<typeof GeneratePanel> | null>(null)
const optimizeRef = ref<InstanceType<typeof OptimizePanel> | null>(null)
/** 切换/恢复会话时临时屏蔽保存与草稿同步，避免把旧状态写进新会话 */
let restoringSession = false
let sessionTimer: number | undefined

const modules: Array<{ value: StudioMode; label: string }> = [
  { value: 'generate', label: '生成' },
  { value: 'optimize', label: '优化' },
  { value: 'square', label: '广场' },
]

/**
 * 广场里选中某个版本后载入工作台：把这一版当作「待优化原文」新开一条优化会话，
 * 相当于以该版本为输入重新优化一次——右侧不应把原文当成已完成的优化结果。
 */
async function handleSquareSelect(): Promise<void> {
  if (sessionBusy.value) return
  if (mode.value !== 'square') flushSession()
  mode.value = 'optimize'
  const project = store.activeProject
  const version = store.activeVersion
  const session = store.createSession('optimize')
  session.title = project?.title ?? '新会话'
  session.titleEdited = Boolean(project)
  session.draftContent = version?.content ?? ''
  session.draftTitle = project?.title ?? ''
  session.projectId = project?.id ?? null
  session.versionId = version?.id ?? null
  /** 原文直接进左侧反馈框：载入后就能看到并改写，点发送即「以这版再优化一次」 */
  if (session.optimize) session.optimize.feedback = version?.content ?? ''
  store.saveSession(session)
  /** 清掉上一轮的优化产物，右侧回到「待分析」 */
  optimizePayload.value = null
  optimizeStage.value = 'analysis'
  await restoreSession(session)
  /** restoreSession 会复位该标记，这里在它之后置空：右侧三个页签都不预填数据 */
  blankOptimizeContent.value = true
}

const leftHint = computed(() =>
  mode.value === 'generate' ? '对话 → 右侧分步生成' : '反馈 → 诊断 → 应用',
)

/** 没有版本时不显示标签，避免出现「新提示词」占位 */
const versionLabel = computed(() =>
  store.activeVersion ? store.versionLabel(store.activeVersion.id) : null,
)

/** 有改动或还没有项目但已写内容时，显示未保存并允许保存 */
const dirty = computed(() => {
  const project = store.activeProject
  if (!project) return draftContent.value.trim().length > 0
  return (
    draftTitle.value.trim() !== project.title ||
    draftContent.value !== (store.activeVersion?.content ?? '')
  )
})

const canSave = computed(() => draftContent.value.trim().length > 0 && (!store.activeProject || dirty.value))

/** 把当前版本内容同步到编辑草稿 */
function syncDraft(): void {
  if (restoringSession || adoptingReview) return
  // 全新流程开始时会解除项目关联以新建项目，此时不要把正在流式的正文覆盖成空
  if (draftOrigin.value === 'generated' && !store.activeProjectId) {
    optimizePayload.value = null
    return
  }
  draftContent.value = store.activeVersion?.content ?? ''
  draftTitle.value = store.activeProject?.title ?? ''
  draftOrigin.value = 'manual'
  optimizePayload.value = null
}

watch([() => store.activeProjectId, () => store.activeVersionId], syncDraft)

/** 开始分析时立刻跳到质量分析页签并显示 loading */
watch(optimizeBusy, value => {
  if (value) optimizeStage.value = 'analysis'
})

/** 一旦跑出优化产物，右侧就该显示正文了 */
watch(optimizePayload, value => {
  if (value) blankOptimizeContent.value = false
})

/** 当前模块的会话列表，最近更新的排前面 */
const modeSessions = computed(() => (mode.value === 'square' ? [] : store.sessionsFor(mode.value)))

/** 左侧是否已有对话；没有对话时右侧不允许重新生成阶段 */
const hasConversation = computed(() => Boolean(generateRef.value?.messages?.length))

/** 当前会话还没有名字时，让模型根据对话概括一个短标题 */
async function maybeGenerateSessionTitle(): Promise<void> {
  const sessionId = store.activeSessionId
  if (!sessionId || mode.value === 'square') return
  const session = store.sessions.find(item => item.id === sessionId)
  if (!session || session.titleEdited || session.titleGenerated) return
  const model = store.selectedModel
  if (!model) return
  const transcript =
    mode.value === 'generate'
      ? (generateRef.value?.snapshotMessages() ?? [])
          .map(item => `${item.role === 'user' ? '用户' : '助手'}：${item.text}`)
          .join('\n')
      : [
          optimizeRef.value?.feedback ? `用户诉求：${optimizeRef.value.feedback}` : '',
          draftContent.value ? `提示词：${draftContent.value.slice(0, 800)}` : '',
        ]
          .filter(Boolean)
          .join('\n')
  if (!transcript.trim()) return
  const title = await generateSessionTitle(model, transcript)
  if (title) store.applyAutoTitle(sessionId, title)
}

/** 当前模块是否有请求在跑；运行中禁止切换会话，避免流式中断 */
const generationBusy = computed(() =>
  mode.value === 'generate' ? Boolean(generateRef.value?.busy) : optimizeBusy.value,
)
const sessionBusy = computed(() => generationBusy.value || reviewBusy.value)

/** 会话标题：未手动改名时取首条用户消息（优化模式取反馈内容） */
function deriveTitle(
  current: 'generate' | 'optimize',
  fallback: string,
  messages: StudioChatMessage[],
  feedback: string,
): string {
  const source =
    current === 'generate'
      ? messages.find(item => item.role === 'user')?.text ?? ''
      : feedback || draftTitle.value
  const clean = source.replace(/\s+/g, ' ').trim()
  return clean ? clean.slice(0, 24) : fallback
}

/** 把当前工作台状态采集为一条会话快照 */
function buildSnapshot(): StudioSession | null {
  const current = mode.value
  if (current === 'square') return null
  const base = store.activeSessionId
    ? store.sessions.find(item => item.id === store.activeSessionId)
    : null
  if (!base) return null
  const messages = current === 'generate' ? generateRef.value?.snapshotMessages() ?? [] : []
  const feedback = current === 'optimize' ? optimizeRef.value?.feedback ?? '' : ''
  const snapshot: StudioSession = {
    ...base,
    title: base.titleEdited || base.titleGenerated ? base.title : deriveTitle(current, base.title, messages, feedback),
    messages,
    stages:
      current === 'generate'
        ? (JSON.parse(JSON.stringify(stages)) as GenerateStages)
        : base.stages ?? createGenerateStages(),
    draftContent: draftContent.value,
    draftTitle: draftTitle.value,
    draftOrigin: draftOrigin.value,
    resultStage: resultStage.value,
    completed: current === 'generate' ? Boolean(generateRef.value?.completed) : false,
    review: reviewState.value.review,
    reviewedContent: reviewState.value.content,
    reviewContext: reviewState.value.context,
    reviewRounds: reviewState.value.rounds,
    projectId: store.activeProjectId,
    versionId: store.activeVersionId,
    updatedAt: Date.now(),
  }
  if (current === 'optimize') {
    snapshot.optimize = { payload: optimizePayload.value, feedback }
    snapshot.optimizeStage = optimizeStage.value
  }
  return snapshot
}

/**
 * 应用内确认弹窗（替代 `window.confirm`）。
 *
 * Electron 的原生 confirm 是同步阻塞的，关闭后窗口**不会取回键盘焦点**：
 * 用户实报「删除会话后所有输入框都不能输入，切到别的应用再切回来就好了」，
 * 根因就是它 —— 不是 disabled，也不是状态残留。原生 confirm 一律不许再用。
 */
const confirmState = reactive({ open: false, title: '', content: '', confirmText: '确认' })
let confirmResolve: ((ok: boolean) => void) | null = null

function askConfirm(options: { title: string; content: string; confirmText?: string }): Promise<boolean> {
  /** 同一时刻只留一个确认：上一条未决的先按「取消」处理，避免 Promise 永久挂起 */
  confirmResolve?.(false)
  confirmState.title = options.title
  confirmState.content = options.content
  confirmState.confirmText = options.confirmText ?? '确认'
  confirmState.open = true
  return new Promise<boolean>(resolve => {
    confirmResolve = resolve
  })
}

function settleConfirm(ok: boolean): void {
  confirmState.open = false
  const resolve = confirmResolve
  confirmResolve = null
  resolve?.(ok)
}

/** 恢复一条会话：切换模式、切换会话与新建会话都走这里 */
async function restoreSession(session: StudioSession): Promise<void> {
  restoringSession = true
  /** 换会话不该继承「载入后留空」状态，载入流程会在 restoreSession 之后重新打开它 */
  blankOptimizeContent.value = false
  try {
    /** 切会话不继承上一个会话的浮层，避免对比弹窗挂在不相干的项目上 */
    compareOpen.value = false
    draftContent.value = session.draftContent
    draftTitle.value = session.draftTitle
    draftOrigin.value = session.draftOrigin
    resultStage.value = session.resultStage
    lastAnalysis.value = session.stages?.analysis ?? null
    reviewState.value = {
      review: session.review ?? null, content: session.reviewedContent ?? '',
      context: session.reviewContext ?? null, rounds: restoreReviewRounds(session.reviewRounds),
    }
    reviewBusy.value = false
    /** 优化请求的忙碌标记同样是纯内存态，切会话一并复位，避免残留锁住输入 */
    optimizeBusy.value = false
    /** 先铺一遍默认值：旧快照缺的字段（如 awaitingAnswers）才不会沿用上一条会话 */
    Object.assign(stages, createGenerateStages(), session.stages ?? {})
    /**
     * 快照里残留的 running 一律按「上次没跑完」处理：
     * 它会让正文输入框一直处于不可编辑状态（用户实报：重启后、删会话后都输入不了）。
     */
    clearRunningStageStatus(stages)
    /**
     * 旧会话没有这个标记：报告里有未定口径、下游又还没开始生成的，
     * 说明当时是被「先向用户确认」混过去了，恢复时重新停在等口径这一步。
     */
    if (!stages.awaitingAnswers && hasUnresolved(stages.analysis) && !stages.directives.length) {
      stages.awaitingAnswers = true
    }
    store.activeProjectId =
      session.projectId && store.projects.some(project => project.id === session.projectId)
        ? session.projectId
        : null
    store.activeVersionId =
      session.versionId && store.versions.some(version => version.id === session.versionId)
        ? session.versionId
        : null
    store.activeSessionId = session.id
    optimizePayload.value = session.optimize?.payload ?? null
    optimizeStage.value = session.optimizeStage ?? (session.optimize?.payload ? 'advice' : 'analysis')

    await nextTick()
    if (session.mode === 'generate') {
      generateRef.value?.restoreMessages(session.messages, session.completed)
    } else {
      generateRef.value?.restoreMessages([], false)
      optimizeRef.value?.restore(session.optimize?.feedback ?? '')
    }
  } finally {
    // 出错也要解锁：restoringSession 留在 true 会让保存与草稿同步永久失效
    restoringSession = false
  }
}

/** 进入某个模块：优先恢复上次选中的会话，没有就新建一条 */
async function enterMode(next: 'generate' | 'optimize'): Promise<void> {
  const list = store.sessionsFor(next)
  const preferred = list.find(item => item.id === store.activeSessionId) ?? list[0] ?? null
  await restoreSession(preferred ?? store.createSession(next))
}

/** 顶部模块切换：先落盘当前会话，再恢复目标模块的会话 */
async function switchMode(next: StudioMode): Promise<void> {
  if (next === mode.value || generationBusy.value) return
  if (mode.value !== 'square') flushSession()
  mode.value = next
  if (next !== 'square') await enterMode(next)
}

/**
 * 设置页模板带入：新开对应模式的会话，把模板内容作为底稿。
 * - 去生成：模板内容预填进左侧对话输入框，点发送即以它为需求底稿走生成管线；
 * - 代入优化：模板内容预填进**左侧反馈框**（与广场「载入工作台」同一套语义），
 *   右侧只承载优化对象，还没跑就留空 —— 用户可以直接发送整体优化，也可以改写诉求。
 * handoff 读走即清（见 promptStudioHandoff.ts），失败或为空按正常入口进入。
 *
 * 🔴 幂等与时机：工作台是 keep-alive 缓存的 Tab 实例，从设置页跳过来时通常只是
 * 「激活」而不是重新挂载，所以这里同时被 onMounted 和 onActivated 调用；
 * 「读走即清」保证两个入口不会重复消费。store 未加载完或请求在跑时不消费，
 * handoff 留在 sessionStorage 里等下一次激活，避免被白读掉。
 */
async function applyTemplateHandoff(): Promise<void> {
  if (!store.loaded || generationBusy.value) return
  const handoff = readTemplateHandoff()
  if (!handoff) return
  /** 激活路径上可能带着上一条会话的未保存编辑，切换前先落盘 */
  if (mode.value !== 'square') flushSession()
  mode.value = handoff.action
  const session = store.createSession(handoff.action)
  session.title = handoff.title
  /** 用模板名当标题且不再被自动命名覆盖 */
  session.titleEdited = true
  session.draftContent = handoff.content
  session.draftTitle = handoff.title
  session.draftOrigin = 'imported'
  /**
   * 优化模式：模板原文进**左侧反馈框**，和广场「载入工作台」完全一致
   * （见 handleSquareSelect）。输入框内容 === 右侧优化对象时，OptimizePanel 会把
   * 它认成「原文回显」——直接发送就按通用最佳实践整体优化，不会把几千字原文
   * 当成一遍优化诉求再发一次；用户想改诉求直接在框里改即可。
   */
  if (handoff.action === 'optimize' && session.optimize) {
    session.optimize.feedback = handoff.content
  }
  store.saveSession(session)
  /** 清掉可能残留的上一条会话优化产物，右侧回到「待分析」 */
  optimizePayload.value = null
  optimizeStage.value = 'analysis'
  await restoreSession(session)
  if (handoff.action === 'generate') {
    /** 模板内容预填进对话输入框：点发送即以它为底稿开始生成 */
    generateRef.value?.restore(handoff.content)
  } else {
    /**
     * 🔴 右侧三个页签留空（与广场载入同一口径）：这里承载的是「待优化对象」，
     * 不是优化结果。若照常显示 draftContent，用户会以为优化已经跑完了。
     * 原文已经在上面的 feedback 里可见，不存在「什么都没带过来」。
     */
    blankOptimizeContent.value = true
  }
}

onMounted(async () => {
  await store.load()
  const initial = store.activeSession?.mode ?? 'generate'
  mode.value = initial
  await enterMode(initial)
  /** 设置页「去生成 / 代入优化」的模板交接：有就消费掉，没有按正常入口进入 */
  await applyTemplateHandoff()
})

/**
 * keep-alive 激活（从设置页跳回已缓存的 Tab，或切 Tab 回来）时再消费一次；
 * 没有交接时 readTemplateHandoff 返回 null，纯空转。
 */
onActivated(() => {
  void applyTemplateHandoff()
})

/** 节流保存会话快照，避免流式输出时频繁写盘 */
function scheduleSessionSave(): void {
  if (!store.loaded || restoringSession || adoptingReview) return
  window.clearTimeout(sessionTimer)
  sessionTimer = window.setTimeout(flushSession, 800)
}

/** 立即写入当前会话，切换或关闭前调用 */
function flushSession(): void {
  window.clearTimeout(sessionTimer)
  if (!store.loaded || restoringSession || adoptingReview) return
  const snapshot = buildSnapshot()
  if (snapshot) store.saveSession(snapshot)
}

/**
 * 会话级操作只被「真有请求在流式输出」拦住。
 * 评分/优化进行中允许切、建、删：评分流程自带 `active()` 判定，
 * 会话一变旧结果直接丢弃，用它去锁整块界面只会留下一把永远打不开的锁。
 */
async function handleCreateSession(): Promise<void> {
  const target = mode.value
  if (target === 'square' || generationBusy.value) return
  flushSession()
  await restoreSession(store.createSession(target))
}

/** 切换会话 */
async function handleSelectSession(id: string): Promise<void> {
  if (generationBusy.value || id === store.activeSessionId) return
  flushSession()
  const session = store.sessions.find(item => item.id === id)
  if (session) await restoreSession(session)
}

/** 删除会话；删的是当前会话时自动切到下一条或新建空白 */
async function handleDeleteSession(id: string): Promise<void> {
  if (generationBusy.value) return
  const session = store.sessions.find(item => item.id === id)
  if (!session) return
  const confirmed = await askConfirm({
    title: '删除会话',
    content: `删除「${session.title}」后，对话与各阶段内容会一并删除，且无法恢复。`,
    confirmText: '删除',
  })
  if (!confirmed) return
  const wasActive = id === store.activeSessionId
  /** 删除的是当前会话时，它等下就不存在了：丢掉待写入的定时器，避免旧快照在恢复新会话后补写 */
  if (wasActive) window.clearTimeout(sessionTimer)
  else flushSession()
  store.deleteSession(id)
  // 删完之后必须落在一个真实存在的会话上：activeSessionId 为空会让整块工作区失去会话归属
  if (mode.value !== 'square' && (wasActive || !store.activeSessionId)) await enterMode(mode.value)
}

onBeforeUnmount(flushSession)

watch([stages, draftContent, draftTitle, draftOrigin, resultStage], scheduleSessionSave, { deep: true })
watch(() => generateRef.value?.messages, scheduleSessionSave, { deep: true })
watch(() => generateRef.value?.completed, scheduleSessionSave)
watch(optimizePayload, scheduleSessionSave, { deep: true })
watch(optimizeStage, scheduleSessionSave)
watch(reviewState, scheduleSessionSave, { deep: true })
watch(() => optimizeRef.value?.feedback, scheduleSessionSave)
/** 对话刚结束时给尚未命名的会话自动生成标题 */
watch(generationBusy, async (busy, wasBusy) => {
  if (busy || !wasBusy) return
  await maybeGenerateSessionTitle()
})

/**
 * 最终稿开始流式输出：清空右侧正文，等待流式内容写入。
 * @param freshProject 全新生成流程——解除项目关联，保存时自动新建项目；
 *   单阶段重跑（重新生成/反馈/下一步）保留原项目与版本指向，保存时向同项目追加版本
 */
function handleGenerateReset(freshProject: boolean): void {
  draftContent.value = ''
  if (freshProject) {
    draftTitle.value = ''
    store.activeProjectId = null
    store.activeVersionId = null
  }
  draftOrigin.value = 'generated'
  optimizePayload.value = null
}

function handleGenerateAppend(chunk: string): void {
  draftContent.value += chunk
  draftOrigin.value = 'generated'
}

function handleGenerateSettled(content: string): void {
  draftContent.value = content
  draftOrigin.value = 'generated'
}

/**
 * 已完成的会话上再发消息：旧会话原样保留（对话、阶段产物、右侧正文都不动），
 * 新开一条会话承接这轮对话并自动代发，避免原地清空把对话抹掉。
 */
async function handleNewConversation(payload: { text: string; files?: Array<{ name: string; content: string }> }): Promise<void> {
  if (generationBusy.value || mode.value === 'square') return
  flushSession()
  await restoreSession(store.createSession(mode.value))
  generateRef.value?.restore(payload.text, payload.files)
  generateRef.value?.sendDraft()
}

/** 右侧「重新生成」：只重跑当前阶段（含最终稿） */
function handleRegenerate(key: ResultStageKey): void {
  void generateRef.value?.regenerateStage(key)
}

/** 右侧「下一步」：只推进一个阶段 */
function handleNext(key: GenerateStageKey): void {
  void generateRef.value?.continueStage(key)
}

/** 右侧「反馈」：按修改意见重生成当前阶段及下游 */
function handleFeedbackRegenerate(key: ResultStageKey, feedback: string): void {
  void generateRef.value?.regenerateWithFeedback(key, feedback)
}

/**
 * 报告口径确认：只替换报告末尾的口径小节（保留用户手改的其他段落），
 * 然后按需继续「关键指令 → 初稿 → 优化建议 → 最终稿」。
 */
function handleApplyAnswers(analysis: RequirementAnalysis, continueRun: boolean): void {
  stages.analysis = analysis
  lastAnalysis.value = analysis
  stages.report = replaceAnswersSection(stages.report, analysis)
  stages.awaitingAnswers = false
  if (continueRun) void generateRef.value?.continueAfterAnswers()
}

/** 试跑对比里「采用」某个版本：切回该版本；有未保存编辑时先确认 */
async function handleAdoptVersion(versionId: string): Promise<void> {
  if (
    dirty.value &&
    !(await askConfirm({
      title: '丢弃未保存的编辑',
      content: '采用其他版本会覆盖编辑区里尚未保存的内容，是否继续？',
      confirmText: '继续采用',
    }))
  ) {
    return
  }
  store.selectVersion(versionId)
  tryRunOpen.value = false
}

/** 版本条点选：切换会覆盖编辑区草稿，与「采用版本」同一确认口径 */
async function handleSelectVersion(versionId: string): Promise<void> {
  if (versionId === store.activeVersionId) return
  if (
    dirty.value &&
    !(await askConfirm({
      title: '丢弃未保存的编辑',
      content: '切换版本会覆盖编辑区里尚未保存的内容，是否继续？',
      confirmText: '继续切换',
    }))
  ) {
    return
  }
  store.selectVersion(versionId)
}

/** 版本条回滚：以选中版本内容派生新版本，草稿会被替换，同样先确认 */
async function handleRollback(versionId: string): Promise<void> {
  if (
    dirty.value &&
    !(await askConfirm({
      title: '丢弃未保存的编辑',
      content: '回滚会用该版本的内容覆盖当前草稿，尚未保存的修改会丢失，是否继续？',
      confirmText: '继续回滚',
    }))
  ) {
    return
  }
  store.rollbackTo(versionId)
}

/** 所有候选稿、评分及状态转换即时保存，不等待普通输入的防抖。 */
function handleReviewState(state: PromptReviewState): void {
  reviewState.value = state
  flushSession()
}

/** 显式采用：先保存原稿/中间候选稿版本，再派生新版本并同步对应评分。 */
async function handleReviewAdopt(id: string): Promise<void> {
  const item = reviewState.value.rounds.find(round => round.id === id)
  if (!item || item.status !== 'ready' || !item.candidateReview || item.decision === 'adopted') return
  if (draftContent.value !== item.baseContent || (store.activeProjectId ?? undefined) !== item.baseProjectId) {
    throw new Error('正文或项目已改变，请保留当前正文并重新评分，避免覆盖后续修改。')
  }
  if (item.candidateContent === item.sourceContent) return
  adoptingReview = true
  try {
    window.clearTimeout(sessionTimer)
    const snapshot = buildSnapshot()
    if (!snapshot) throw new Error('当前会话已关闭，无法保存候选稿。')
    const title = draftTitle.value.trim() || lastAnalysis.value?.card.goal
      || item.baseContent.split('\n').find(line => line.trim())?.replace(/^#+\s*/, '') || '未命名提示词'
    const plan = planReviewAdoption(store.projects, store.versions, store.activeProjectId,
      store.activeVersionId, reviewState.value.rounds, id,
      // 优化模式没有需求报告，同样用正文推断类型，别让新项目恒为 other
      { title: title.trim().slice(0, 30), domain: lastAnalysis.value?.domain ?? detectPromptDomain(item.candidateContent) })
    const nextState: PromptReviewState = {
      review: item.candidateReview, content: item.candidateContent, context: item.context, rounds: plan.rounds,
    }
    await store.saveReviewAdoption(plan, {
      ...snapshot, draftContent: item.candidateContent, draftTitle: plan.project.title, draftOrigin: 'optimized',
      review: item.candidateReview, reviewedContent: item.candidateContent,
      reviewContext: item.context, reviewRounds: plan.rounds,
      projectId: plan.project.id, versionId: plan.version.id, resultStage: 'final', updatedAt: Date.now(),
      ...(mode.value === 'optimize' ? { optimize: { feedback: snapshot.optimize?.feedback ?? '', payload: null }, optimizeStage: 'final' as const } : {}),
    })
    draftContent.value = item.candidateContent
    draftTitle.value = plan.project.title
    draftOrigin.value = 'optimized'
    optimizePayload.value = null
    if (mode.value === 'optimize') {
      optimizeStage.value = 'final'
      optimizeRef.value?.restore(optimizeRef.value.feedback ?? '')
    } else resultStage.value = 'final'
    reviewState.value = nextState
  } finally {
    // 保存失败回退版本选择时，也要先让同步 watcher 完成，避免覆盖未保存原稿。
    await nextTick()
    adoptingReview = false
  }
}

function handleContentInput(value: string): void {
  draftContent.value = value
  draftOrigin.value = 'manual'
}

function handleOptimizeResult(payload: OptimizePayload): void {
  optimizePayload.value = payload
  // 分析完成 → 先停到建议页签
  optimizeStage.value = 'advice'
  // 自动应用改动生成结果预览，并进入最后一个页签；保存仍需手动确认
  const { content, applied } = applyOptimizeChanges(payload.source, payload.result)
  if (applied) {
    draftContent.value = content
    draftOrigin.value = 'optimized'
    optimizeStage.value = 'final'
  }
}

/** 从建议回到正文页签 */
function handleBackToFinal(): void {
  // 还没保存时，丢弃自动应用的预览，恢复原文
  if (optimizePayload.value) draftContent.value = optimizePayload.value.source
  optimizePayload.value = null
  optimizeStage.value = 'final'
}

/** 工具栏「应用并保存」：把改后片段写回正文并存成 optimized 版本 */
function handleApplyCurrent(): void {
  const payload = optimizePayload.value
  if (!payload) return
  const { content, applied } = applyOptimizeChanges(payload.source, payload.result)
  if (!applied) return
  draftContent.value = content
  draftOrigin.value = 'optimized'
  optimizePayload.value = null
  optimizeStage.value = 'final'
  /** 应用后 payload 被清空，但正文必须显示出来 */
  blankOptimizeContent.value = false
  handleSave('optimized', payload.note)
}

/**
 * 保存草稿：无项目时按标题/需求目标新建项目；内容变化才新建版本。
 * @param source 版本来源（生成 / 优化 / 手改）
 * @param note 版本备注
 */
function handleSave(source: PromptVersionSource, note?: string): void {
  const content = draftContent.value
  if (!content.trim()) return

  let project = store.activeProject
  if (!project) {
    const fallback =
      draftTitle.value.trim() ||
      lastAnalysis.value?.card.goal ||
      content
        .split('\n')
        .find(line => line.trim())
        ?.replace(/^#+\s*/, '') ||
      '未命名提示词'
    // 优化模式没有需求报告，用正文推断一次类型；否则项目恒为 other，骨架退化成文本契约
    const domain = lastAnalysis.value?.domain ?? detectPromptDomain(content)
    // 一句话说明只作搜索索引（卡片不再展示）：优先需求目标，其次回退首行正文
    const description = (
      lastAnalysis.value?.card.goal?.trim() ||
      content
        .split('\n')
        .map(line => line.replace(/^#+\s*/, '').trim())
        .find(line => line && line !== fallback.trim()) ||
      ''
    ).slice(0, 120)
    project = store.createProject(fallback.trim().slice(0, 30), domain, description)
    draftTitle.value = project.title
  } else {
    const nextTitle = draftTitle.value.trim() || project.title
    if (nextTitle !== project.title) {
      store.updateProject(project.id, { title: nextTitle })
      draftTitle.value = nextTitle
    }
  }

  if (content === (store.activeVersion?.content ?? '')) return
  store.addVersion(project.id, content, source, {
    parentId: store.activeVersion?.id,
    note: note ?? (source === 'generated' ? 'AI 生成' : source === 'manual' ? '手动保存' : undefined),
  })
}

function openCompare(): void {
  if (store.projectVersions.length < 2) return
  compareOpen.value = true
}

function closeCompare(): void {
  compareOpen.value = false
}

async function copyContent(): Promise<void> {
  await navigator.clipboard.writeText(draftContent.value)
}
</script>
