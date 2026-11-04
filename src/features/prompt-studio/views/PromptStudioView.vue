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
        :busy="sessionBusy"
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
          @reset="handleGenerateReset"
          @append="handleGenerateAppend"
          @settled="handleGenerateSettled"
          @analysis="lastAnalysis = $event"
          @reset-stages="handleResetStages"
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
                @click="handleBackToFinal()"
              >
                返回正文
              </button>
              <button
                class="rounded-md bg-accent-gradient px-2.5 py-0.5 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
                :disabled="!optimizePayload.result.changes.length"
                @click="handleApplyCurrent"
              >
                应用并保存
              </button>
            </template>
            <template v-else>
              <button
                class="rounded-md border border-border-subtle px-2 py-0.5 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                :disabled="!draftContent.trim()"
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
                :disabled="!canSave"
                @click="handleSave(draftOrigin)"
              >
                保存为新版本
              </button>
            </template>
          </div>
        </div>

        <OptimizeResultTabs
          v-if="mode === 'optimize'"
          v-model:activeStage="optimizeStage"
          :payload="optimizePayload"
          :content="draftContent"
          :loadingStage="optimizeBusy ? 'analysis' : null"
          @update:content="handleContentInput"
        />
        <ResultPanel
          v-else
          v-model:activeStage="resultStage"
          :stages="stages"
          :content="draftContent"
          :has-conversation="hasConversation"
          @update:content="handleContentInput"
          @regenerate="handleRegenerate"
          @next="handleNext"
          @feedback-regenerate="handleFeedbackRegenerate"
        />
      </section>
    </main>

    <PromptSquarePanel v-else @select="handleSquareSelect" />

    <VersionStrip v-if="mode !== 'square' && store.activeProject" @compare="openCompare()" />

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
    <VersionDiffDialog
      v-if="comparePair"
      :before-content="comparePair.beforeContent"
      :after-content="comparePair.afterContent"
      :before-label="comparePair.beforeLabel"
      :after-label="comparePair.afterLabel"
      @close="compareVersionId = null"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 提示词工作台：顶部「生成 / 优化 / 广场」三段切换；
 * 生成与优化共用左右两栏，广场直接铺满内容区。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { applyOptimizeChanges, generateSessionTitle } from '../services/promptStudioService'
import {
  createGenerateStages,
  type GenerateStageKey,
  type GenerateStages,
  type OptimizePayload,
  type OptimizeStageKey,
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
import SessionRail from '../components/SessionRail.vue'
import VersionStrip from '../components/VersionStrip.vue'
import PromptSquarePanel from '../components/PromptSquarePanel.vue'
import RulesDialog from '../components/RulesDialog.vue'
import TryRunDialog from '../components/TryRunDialog.vue'
import VersionDiffDialog from '../components/VersionDiffDialog.vue'

type StudioMode = 'generate' | 'optimize' | 'square'

const store = usePromptStudioStore()

const mode = ref<StudioMode>('generate')
const rulesOpen = ref(false)
const tryRunOpen = ref(false)
const compareVersionId = ref<string | null>(null)

const draftTitle = ref('')
const draftContent = ref('')
/** 正文来源，决定保存时的版本类型 */
const draftOrigin = ref<PromptVersionSource>('manual')
const lastAnalysis = ref<RequirementAnalysis | null>(null)
const optimizePayload = ref<OptimizePayload | null>(null)
/** 优化模式的右侧页签：质量分析 → 优化建议 → 优化结果 */
const optimizeStage = ref<OptimizeStageKey>('analysis')
/** 优化请求是否进行中，用于页签 loading */
const optimizeBusy = ref(false)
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

/** 广场里选中某个版本后载入工作台：新建一条优化会话接续加工 */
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
  store.saveSession(session)
  await restoreSession(session)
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

/** 对比目标：选中版本 → 最新版本；选中的就是最新版时退回上一版 */
const comparePair = computed(() => {
  const list = store.projectVersions
  const latest = list.at(-1)
  if (!latest) return null
  const selected = list.find(version => version.id === (compareVersionId.value ?? store.activeVersionId)) ?? latest
  const target = selected.id === latest.id ? list.at(-2) : selected
  if (!target) return null
  return {
    beforeContent: target.content,
    afterContent: latest.content,
    beforeLabel: store.versionLabel(target.id),
    afterLabel: store.versionLabel(latest.id),
  }
})

/** 把当前版本内容同步到编辑草稿 */
function syncDraft(): void {
  if (restoringSession) return
  // 生成开始时 store 会被清空以新建项目，此时不要把正在流式的正文覆盖成空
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

/** 切到优化模式且还没有分析结果时，默认选中质量分析 */
watch(mode, value => {
  if (value === 'optimize' && !optimizePayload.value) optimizeStage.value = 'analysis'
})

/** 开始分析时立刻跳到质量分析页签并显示 loading */
watch(optimizeBusy, value => {
  if (value) optimizeStage.value = 'analysis'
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
const sessionBusy = computed(() =>
  mode.value === 'generate' ? Boolean(generateRef.value?.busy) : optimizeBusy.value,
)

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
    projectId: store.activeProjectId,
    versionId: store.activeVersionId,
    updatedAt: Date.now(),
  }
  if (current === 'optimize') {
    snapshot.optimize = { payload: optimizePayload.value, feedback }
  }
  return snapshot
}

/** 恢复一条会话：切换模式、切换会话与新建会话都走这里 */
async function restoreSession(session: StudioSession): Promise<void> {
  restoringSession = true
  draftContent.value = session.draftContent
  draftTitle.value = session.draftTitle
  draftOrigin.value = session.draftOrigin
  resultStage.value = session.resultStage
  lastAnalysis.value = session.stages?.analysis ?? null
  Object.assign(stages, session.stages ?? createGenerateStages())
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
  optimizeStage.value = session.optimize?.payload ? 'advice' : 'analysis'

  await nextTick()
  if (session.mode === 'generate') {
    generateRef.value?.restoreMessages(session.messages, session.completed)
  } else {
    generateRef.value?.restoreMessages([], false)
    optimizeRef.value?.restore(session.optimize?.feedback ?? '', session.optimize?.payload?.result ?? null)
  }
  restoringSession = false
}

/** 进入某个模块：优先恢复上次选中的会话，没有就新建一条 */
async function enterMode(next: 'generate' | 'optimize'): Promise<void> {
  const list = store.sessionsFor(next)
  const preferred = list.find(item => item.id === store.activeSessionId) ?? list[0] ?? null
  await restoreSession(preferred ?? store.createSession(next))
}

/** 顶部模块切换：先落盘当前会话，再恢复目标模块的会话 */
async function switchMode(next: StudioMode): Promise<void> {
  if (next === mode.value || sessionBusy.value) return
  if (mode.value !== 'square') flushSession()
  mode.value = next
  if (next !== 'square') await enterMode(next)
}

onMounted(async () => {
  await store.load()
  const initial = store.activeSession?.mode ?? 'generate'
  mode.value = initial
  await enterMode(initial)
})

/** 节流保存会话快照，避免流式输出时频繁写盘 */
function scheduleSessionSave(): void {
  if (!store.loaded || restoringSession) return
  window.clearTimeout(sessionTimer)
  sessionTimer = window.setTimeout(flushSession, 800)
}

/** 立即写入当前会话，切换或关闭前调用 */
function flushSession(): void {
  window.clearTimeout(sessionTimer)
  if (!store.loaded || restoringSession) return
  const snapshot = buildSnapshot()
  if (snapshot) store.saveSession(snapshot)
}

/** 新建会话：先把当前会话存好，再清空面板 */
async function handleCreateSession(): Promise<void> {
  const target = mode.value
  if (target === 'square' || sessionBusy.value) return
  flushSession()
  await restoreSession(store.createSession(target))
}

/** 切换会话 */
async function handleSelectSession(id: string): Promise<void> {
  if (sessionBusy.value || id === store.activeSessionId) return
  flushSession()
  const session = store.sessions.find(item => item.id === id)
  if (session) await restoreSession(session)
}

/** 删除会话；删的是当前会话时自动切到下一条或新建空白 */
async function handleDeleteSession(id: string): Promise<void> {
  if (sessionBusy.value) return
  const session = store.sessions.find(item => item.id === id)
  if (!session) return
  if (!window.confirm(`删除会话「${session.title}」？对话与阶段内容会一并删除。`)) return
  const wasActive = id === store.activeSessionId
  if (!wasActive) flushSession()
  store.deleteSession(id)
  if (wasActive && mode.value !== 'square') await enterMode(mode.value)
}

onBeforeUnmount(flushSession)

watch([stages, draftContent, draftTitle, draftOrigin, resultStage], scheduleSessionSave, { deep: true })
watch(() => generateRef.value?.messages, scheduleSessionSave, { deep: true })
watch(() => generateRef.value?.completed, scheduleSessionSave)
watch(optimizePayload, scheduleSessionSave, { deep: true })
watch(() => optimizeRef.value?.feedback, scheduleSessionSave)
/** 对话刚结束时给尚未命名的会话自动生成标题 */
watch(sessionBusy, async (busy, wasBusy) => {
  if (busy || !wasBusy) return
  await maybeGenerateSessionTitle()
})

/** 新一轮生成：清空草稿并取消项目选择，保存时自动新建项目 */
function handleGenerateReset(): void {
  draftContent.value = ''
  draftTitle.value = ''
  draftOrigin.value = 'generated'
  optimizePayload.value = null
  store.activeProjectId = null
  store.activeVersionId = null
}

function handleGenerateAppend(chunk: string): void {
  draftContent.value += chunk
  draftOrigin.value = 'generated'
}

function handleGenerateSettled(content: string): void {
  draftContent.value = content
  draftOrigin.value = 'generated'
}

/** 新一轮对话开始：清空右侧所有阶段页签 */
function handleResetStages(): void {
  Object.assign(stages, createGenerateStages())
  resultStage.value = 'report'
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

/** 试跑对比里「采用」某个版本：切回该版本；有未保存编辑时先确认 */
function handleAdoptVersion(versionId: string): void {
  if (dirty.value && !window.confirm('当前有未保存的编辑，采用其他版本会丢弃这些编辑，继续？')) return
  store.selectVersion(versionId)
  tryRunOpen.value = false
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
  const { content, applied } = applyOptimizeChanges(payload.source, payload.result.changes)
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
  const { content, applied } = applyOptimizeChanges(payload.source, payload.result.changes)
  if (!applied) return
  draftContent.value = content
  draftOrigin.value = 'optimized'
  optimizePayload.value = null
  optimizeStage.value = 'final'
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
    project = store.createProject(fallback.trim().slice(0, 30), lastAnalysis.value?.domain ?? 'other')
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
  compareVersionId.value = store.activeVersionId
}

async function copyContent(): Promise<void> {
  await navigator.clipboard.writeText(draftContent.value)
}
</script>
