<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 控制区：模型勾选 = 结果栏；正文直接当系统提示词，用户消息固定，不再提供温度输入 -->
    <div class="shrink-0 space-y-2 border-b border-border-subtle px-4 py-2">
      <div class="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span class="shrink-0 text-[10px] text-text-muted">模型</span>
        <div class="flex min-w-0 flex-wrap items-center gap-1">
          <label
            v-for="model in store.models"
            :key="model.id"
            class="flex cursor-pointer items-center gap-1 rounded-md border px-1.5 py-0.5 text-[10px] transition-colors"
            :class="[
              selectedModelIds.includes(model.id)
                ? 'border-cyan-500/50 text-accent'
                : 'border-border-subtle text-text-secondary hover:text-text-primary',
              isModelDisabled(model.id) ? 'cursor-not-allowed opacity-40' : '',
            ]"
            :title="isModelDisabled(model.id) ? `最多同时对比 ${MAX_MODELS} 个模型，先取消一个再选` : model.name"
          >
            <input
              v-model="selectedModelIds"
              type="checkbox"
              :value="model.id"
              class="h-3 w-3 accent-cyan-500"
              :disabled="isModelDisabled(model.id)"
            />
            <span class="max-w-[160px] truncate">{{ model.name }}</span>
          </label>
          <span v-if="!store.models.length" class="text-[10px] text-text-muted">还没有配置模型</span>
        </div>

        <div class="ml-auto flex shrink-0 items-center gap-2">
          <label
            v-if="canUseHistory"
            class="flex cursor-pointer items-center gap-1 text-[10px] text-text-muted"
            title="打开时把该版本上已有的试跑输出直接铺在结果栏，不用重新跑"
          >
            <input v-model="useRecent" type="checkbox" class="h-3 w-3 accent-cyan-500" />
            载入最近试跑
          </label>
          <button
            v-if="canUseHistory && recentRuns.length"
            class="rounded-md border px-1.5 py-0.5 text-[10px] transition-colors"
            :class="showHistory ? 'border-cyan-500/40 text-accent' : 'border-border-subtle text-text-secondary hover:text-text-primary'"
            title="查看该项目的全部试跑记录，点一条载入到对应模型栏"
            @click="showHistory = !showHistory"
          >
            历史 {{ recentRuns.length }}
          </button>
        </div>
      </div>

      <!-- 变量提示与试跑按钮同一行：试跑不做替换，占位符会原样进系统提示词 -->
      <div class="flex items-center gap-2">
        <p
          v-if="renderedForRun"
          class="min-w-0 flex-1 truncate text-[10px] text-emerald-600 dark:text-emerald-400"
          :title="`变量值只用于本次发送，正文里的 ${VARIABLE_EXAMPLE} 没有被替换`"
        >
          已按填好的 {{ variableNames.length }} 个变量值发送，正文占位符未改动
        </p>
        <p
          v-else-if="variableNames.length"
          class="min-w-0 flex-1 truncate text-[10px] text-amber-600 dark:text-amber-400"
          :title="`${variableNames.join('、')} 会以 ${VARIABLE_EXAMPLE} 原样发送，模型看到的是占位符本身`"
        >
          正文含 {{ variableNames.length }} 个变量占位符：{{ variableNames.join('、') }}
        </p>
        <p v-else class="min-w-0 flex-1 truncate text-[10px] text-text-muted" :title="SEND_HINT">{{ SEND_HINT }}</p>
        <button
          v-if="variableNames.length"
          class="shrink-0 rounded-md border border-border-subtle px-2 py-1 text-[10px] text-text-secondary transition-colors hover:text-accent"
          title="填写变量值；这些值只用于本次试跑，不会改动正文"
          @click="openVariables"
        >
          {{ renderedForRun ? '重新填写' : '填写变量' }}
        </button>
        <button
          v-if="renderedForRun"
          class="shrink-0 rounded-md border border-border-subtle px-2 py-1 text-[10px] text-text-secondary transition-colors hover:text-text-primary"
          title="丢掉填写值，改回用带占位符的正文发送"
          @click="renderedForRun = ''"
        >
          重置
        </button>
        <button
          class="flex h-6 shrink-0 items-center gap-1 rounded-md border border-border-subtle px-1.5 text-[10px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
          title="查看本次发送的完整提示词（系统提示词 + 用户消息）"
          :disabled="!content.trim()"
          @click="promptOpen = true"
        >
          <Eye :size="11" />
          查看提示词
        </button>
        <button
          class="h-7 shrink-0 rounded-md bg-accent-gradient px-3 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="busy || !content.trim() || !selectedModelIds.length"
          :title="content.trim() ? SEND_HINT : '当前没有可试跑的正文'"
          @click="requestRun(selectedModelIds)"
        >
          {{ busy ? '生成中…' : selectedModelIds.length > 1 ? '对比试跑' : '开始试跑' }}
        </button>
      </div>

      <!-- 未填变量的二次确认：允许放行，调试模板本身也是正当用途 -->
      <div
        v-if="pendingRun.length"
        class="flex flex-wrap items-center gap-2 rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5"
      >
        <p class="min-w-0 flex-1 text-[10px] leading-4 text-amber-600 dark:text-amber-400">
          这版正文还有 {{ variableNames.length }} 个变量没填值，模型会把 {{ VARIABLE_EXAMPLE }} 当成字面文本，可能追问「请提供内容」或自行编造。
        </p>
        <button
          class="shrink-0 rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary hover:text-text-primary"
          @click="openVariables"
        >
          先去填写
        </button>
        <button
          class="shrink-0 rounded-md bg-accent-gradient px-2 py-0.5 text-[10px] font-medium text-white hover:opacity-90"
          @click="confirmRun"
        >
          仍然发送
        </button>
      </div>

      <p v-if="error" class="truncate text-[10px] text-rose-500">{{ error }}</p>
    </div>

    <div class="min-h-0 flex-1 space-y-2 overflow-y-auto px-3 py-2">
      <!-- 结果栏跟着勾选走：一栏一个模型，栏内是该模型在这个版本上的输出 -->
      <div v-if="panels.length" class="grid gap-2" :class="panels.length > 1 ? 'grid-cols-2' : 'grid-cols-1'">
        <section
          v-for="panel in panels"
          :key="panel.modelId"
          class="flex min-w-0 flex-col overflow-hidden rounded-lg border border-border-subtle bg-app-bg"
        >
          <header class="flex items-center gap-1 border-b border-border-subtle px-2 py-1">
            <span class="min-w-0 flex-1 truncate text-[10px] font-medium text-text-secondary">{{ panel.modelName }}</span>
            <span
              v-if="panel.source === 'history'"
              class="shrink-0 rounded px-1 text-[10px] text-text-muted"
              :title="`历史记录：${timeLabel(panel.at)}`"
            >
              历史 {{ timeLabel(panel.at) }}
            </span>
            <span v-else-if="panel.source === 'live'" class="shrink-0 text-[10px] text-emerald-600 dark:text-emerald-400">
              本次
            </span>
            <span class="shrink-0 text-[10px] text-text-muted">
              {{ panel.running ? '生成中…' : panel.durationMs ? `${(panel.durationMs / 1000).toFixed(1)}s` : '' }}
            </span>
            <button
              v-if="panel.output"
              class="shrink-0 rounded p-0.5 text-text-muted transition-colors hover:text-text-primary"
              :title="copiedId === panel.modelId ? '已复制' : '复制输出'"
              @click="copyOutput(panel)"
            >
              <Check v-if="copiedId === panel.modelId" :size="11" />
              <Copy v-else :size="11" />
            </button>
            <button
              class="shrink-0 rounded p-0.5 text-text-muted transition-colors hover:text-accent disabled:opacity-40"
              :title="`用这个模型重新跑一次${canRecord ? '，结果记入试跑历史' : ''}`"
              :disabled="busy || !content.trim()"
              @click="requestRun([panel.modelId])"
            >
              <RefreshCw :size="11" :class="panel.running ? 'animate-spin' : ''" />
            </button>
          </header>
          <p v-if="panel.error" class="px-2 py-1.5 text-[10px] text-rose-500">{{ panel.error }}</p>
          <pre
            v-else-if="panel.output"
            class="max-h-[min(58vh,560px)] overflow-y-auto whitespace-pre-wrap px-2 py-1.5 font-mono text-[11px] leading-5 text-text-primary"
          >{{ panel.output }}</pre>
          <div v-else class="flex flex-1 flex-col items-center justify-center gap-1.5 px-2 py-6 text-center">
            <p class="text-[10px] text-text-muted">
              {{ panel.running ? '正在生成…' : useRecent && canUseHistory ? '这个版本还没用该模型试跑过' : '还没有输出' }}
            </p>
            <button
              v-if="!panel.running"
              class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
              :disabled="busy || !content.trim()"
              @click="requestRun([panel.modelId])"
            >
              试跑这个模型
            </button>
          </div>
          <button
            v-if="panel.versionId && panel.versionId !== versionId"
            class="shrink-0 border-t border-border-subtle px-2 py-1 text-[10px] text-text-secondary hover:text-accent"
            @click="emit('adopt-version', panel.versionId)"
          >
            采用 {{ store.versionLabel(panel.versionId) }}
          </button>
        </section>
      </div>
      <p v-else class="px-1 py-6 text-center text-[10px] text-text-muted">
        {{ store.models.length ? '先在上方勾选模型（最多 2 个），再点开始试跑' : '先去设置里添加至少一个模型' }}
      </p>

      <!-- 历史记录：默认收起，点一条即载入到对应模型栏 -->
      <section
        v-if="showHistory && recentRuns.length"
        class="overflow-hidden rounded-lg border border-border-subtle"
      >
        <header class="flex items-center gap-2 border-b border-border-subtle px-2 py-1">
          <h4 class="text-[10px] font-medium text-text-primary">历史试跑</h4>
          <span class="text-[10px] text-text-muted">点一条载入到对应模型栏</span>
          <button
            class="ml-auto rounded p-0.5 text-text-muted hover:text-text-primary"
            title="收起"
            @click="showHistory = false"
          >
            <X :size="11" />
          </button>
        </header>
        <div class="max-h-[min(30vh,240px)] overflow-y-auto">
          <button
            v-for="run in recentRuns"
            :key="run.id"
            class="flex w-full items-center gap-1.5 border-b border-border-subtle px-2 py-1 text-left last:border-b-0 hover:bg-black/5 dark:hover:bg-white/5"
            :class="isPinned(run) ? 'bg-cyan-500/5' : ''"
            :title="`${store.versionLabel(run.versionId)} · ${modelName(run.modelId)} · ${timeLabel(run.createdAt)}`"
            @click="pinRun(run)"
          >
            <span class="shrink-0 text-[10px] text-text-muted">{{ store.versionLabel(run.versionId) }}</span>
            <span class="shrink-0 text-[10px] text-text-secondary">{{ modelName(run.modelId) }}</span>
            <span class="min-w-0 flex-1 truncate text-[10px] text-text-muted">{{ run.output.slice(0, 60) || '（无输出）' }}</span>
            <span class="shrink-0 text-[10px] text-text-muted">{{ timeLabel(run.createdAt) }}</span>
            <span class="shrink-0 text-[10px] text-text-muted">{{ (run.durationMs / 1000).toFixed(1) }}s</span>
          </button>
        </div>
      </section>
    </div>

    <!-- 变量填写：结果只用于本次试跑，不写回正文（否则模板里的占位符会被值永久替换） -->
    <VariableDialog
      v-if="variableOpen"
      :content="content"
      apply-label="仅填入"
      run-label="填好并试跑"
      hint="变量值只用于本次试跑，不会改动正文里的占位符"
      @close="variableOpen = false"
      @apply="applyVariables"
      @apply-and-run="applyVariablesAndRun"
    />

    <!-- 发送内容预览：无变量时也能看，正文就是全部输入 -->
    <RunPromptDialog
      v-if="promptOpen"
      :system="systemPrompt"
      :user="EMPTY_INPUT"
      :models="selectedModelNames"
      :note="promptNote"
      :run-label="selectedModelIds.length > 1 ? '对比试跑' : '开始试跑'"
      :can-run="Boolean(content.trim()) && selectedModelIds.length > 0"
      :busy="busy"
      @close="promptOpen = false"
      @run="runFromPromptPreview"
    />
  </div>
</template>

<script setup lang="ts">
/**
 * 试跑面板：把传入的正文当系统提示词，真实调用模型。
 *
 * 交互口径（2026-11-05 重做，2026-11-06 精简）：
 * - **勾选模型 = 结果栏**，最多 `MAX_MODELS` 个；打开时优先勾选「该版本已有试跑记录」的模型，
 *   于是「看上次跑了什么」与「重新跑」共用同一个界面。
 * - 每栏取数优先级：本次结果 > 该版本该模型的最近一次记录（`载入最近试跑` 打开时）> 空态。
 * - 跨记录/跨版本的对比交给「版本对比」弹窗，这里不再做第二次对比机制。
 * - 历史记录收进「历史」开关，点一条即载入对应模型栏，跨版本时栏底给「采用该版本」。
 * - 不再提供温度与用户消息输入：温度默认（不传），用户消息固定为 `EMPTY_INPUT`，
 *   试跑只比较「正文（系统提示词）」本身，少两个会让人误以为影响结果的旋钮。
 * - 正文含 `{{变量}}` 时不做替换（试跑不是运行时），面板给提示 + 发送前二次确认，
 *   想填值走「填写变量」，写回正文后再跑。
 */
import { computed, ref, watch } from 'vue'
import { Check, Copy, Eye, RefreshCw, X } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { llmService } from '@/modules/comic/services/llmService'
import { latestRunFor, pickDefaultRunModels } from '../services/promptRunCompare'
import { parseTemplate } from '../services/promptTemplate'
import VariableDialog from './VariableDialog.vue'
import RunPromptDialog from './RunPromptDialog.vue'
import type { PromptRun } from '../types'

const MAX_MODELS = 2
/** 用户消息固定发这一句：提示词正文已经承担了全部要求，这里只需要一个触发语 */
const EMPTY_INPUT = '请按提示词要求开始。'
const SEND_HINT = `正文会作为系统提示词发送，用户消息固定为「${EMPTY_INPUT}」`
const VARIABLE_EXAMPLE = '{{变量}}'

const props = defineProps<{
  content: string
  projectId?: string
  versionId?: string
}>()

const emit = defineEmits<{
  /** 采用某条试跑对应的版本，让工作台切回该版本继续编辑 */
  'adopt-version': [versionId: string]
}>()

const store = usePromptStudioStore()

/** 一栏的输出状态：本次结果与载入的历史记录共用这个形状 */
interface PanelOutput {
  output: string
  error: string
  durationMs: number
  source: 'live' | 'history'
  at: number
  versionId?: string
}

const selectedModelIds = ref<string[]>([])
const outputs = ref<Record<string, PanelOutput>>({})
const runningIds = ref<string[]>([])
const error = ref('')
const copiedId = ref('')
const showHistory = ref(false)
const useRecent = ref(true)
const variableOpen = ref(false)
/** 发送内容预览（系统提示词 + 固定用户消息） */
const promptOpen = ref(false)
/** 已发起、但正文还带未填变量，等用户确认「仍然发送」的那一批模型 */
const pendingRun = ref<string[]>([])
/** 本次试跑用的渲染结果（变量已填）；空字符串表示直接用正文 */
const renderedForRun = ref('')

/** 正文里的变量名（同名只留一次），用于提示与发送前确认 */
const variableNames = computed(() => [...new Set(parseTemplate(props.content).variables.map(item => item.name).filter(Boolean))])
/** 实际发给模型的系统提示词：填过变量就用渲染结果，否则用正文 */
const systemPrompt = computed(() => renderedForRun.value || props.content)
/** 还带着占位符才会触发确认；填过变量就不再拦 */
const hasUnfilledVariables = computed(() => variableNames.value.length > 0 && !renderedForRun.value)

const busy = computed(() => runningIds.value.length > 0)

/** 本次会调用的模型名，预览弹窗顶部列出 */
const selectedModelNames = computed(() =>
  selectedModelIds.value.map(id => modelName(id)),
)
/** 预览弹窗顶部说明：说清「有没有变量、值从哪来」，无变量时明确不需要额外输入 */
const promptNote = computed(() => {
  if (!variableNames.value.length) {
    return '正文没有变量，整段直接作为系统提示词发送，不需要另外输入内容'
  }
  if (renderedForRun.value) {
    return `已按填好的 ${variableNames.value.length} 个变量值渲染发送，值只用于本次，正文占位符没有改动`
  }
  return `正文还有 ${variableNames.value.length} 个占位符没填，会原样发送（模型看到的是 ${VARIABLE_EXAMPLE} 本身）`
})
const canUseHistory = computed(() => Boolean(props.projectId && props.versionId))
const canRecord = computed(() => Boolean(props.projectId && props.versionId))

/** 该项目全部试跑，已按时间倒序；历史面板与「载入最近试跑」都读它 */
const recentRuns = computed(() => (props.projectId ? store.activeProjectRuns : []))

function isModelDisabled(modelId: string): boolean {
  return !selectedModelIds.value.includes(modelId) && selectedModelIds.value.length >= MAX_MODELS
}

/** 打开时默认勾选：当前版本已跑过的模型（最多 2 个）；一个都没有才退回全局默认模型 */
function initialSelection(): string[] {
  return pickDefaultRunModels(recentRuns.value, props.versionId, store.models, store.selectedModelId, MAX_MODELS)
}

/** 模型异步加载完成后再定默认勾选，避免空白起步 */
let selectionReady = false
watch(
  () => store.models,
  models => {
    if (selectionReady || !models.length) return
    selectionReady = true
    selectedModelIds.value = initialSelection()
  },
  { immediate: true },
)

/** 正文改过之后，之前填的变量值不再对应这份正文，直接作废 */
watch(() => props.content, () => {
  renderedForRun.value = ''
})

/** 关掉「载入最近试跑」时把已载入的历史清掉，只留本次输出 */
watch(useRecent, on => {
  if (on) return
  const next: Record<string, PanelOutput> = {}
  for (const [modelId, value] of Object.entries(outputs.value)) {
    if (value.source === 'live') next[modelId] = value
  }
  outputs.value = next
})

/** 栏内容：本次 > 该版本最近一次记录 > 空 */
interface PanelView {
  modelId: string
  modelName: string
  output: string
  error: string
  durationMs: number
  /** null = 这一栏还没有任何输出，不要给它贴「本次」标签 */
  source: 'live' | 'history' | null
  at: number
  versionId?: string
  running: boolean
}

const panels = computed<PanelView[]>(() =>
  selectedModelIds.value.map(modelId => {
    const model = store.models.find(item => item.id === modelId)
    const running = runningIds.value.includes(modelId)
    const live = outputs.value[modelId]
    if (live) {
      return { ...live, modelId, modelName: model?.name ?? '已删除模型', running }
    }
    if (useRecent.value && canUseHistory.value) {
      const run = latestRunFor(recentRuns.value, modelId, props.versionId ?? '')
      if (run) {
        return {
          modelId,
          modelName: model?.name ?? modelName(run.modelId),
          output: run.output,
          error: '',
          durationMs: run.durationMs,
          source: 'history' as const,
          at: run.createdAt,
          versionId: run.versionId,
          running,
        }
      }
    }
    return {
      modelId,
      modelName: model?.name ?? '已删除模型',
      output: '',
      error: '',
      durationMs: 0,
      source: null,
      at: 0,
      running,
    }
  }),
)

/** 历史记录里的模型名；配置被删除时给出占位 */
function modelName(modelId: string): string {
  return store.models.find(model => model.id === modelId)?.name ?? '已删除模型'
}

/** 当天只显示时分，跨天补日期，避免一堆完整时间戳挤在一起 */
function timeLabel(timestamp: number | null): string {
  if (!timestamp) return ''
  const date = new Date(timestamp)
  const now = new Date()
  const time = `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
  return date.toDateString() === now.toDateString() ? time : `${date.getMonth() + 1}/${date.getDate()} ${time}`
}

/** 该历史记录是否正被某个栏展示 */
function isPinned(run: PromptRun): boolean {
  const value = outputs.value[run.modelId]
  return Boolean(value && value.source === 'history' && value.at === run.createdAt)
}

/** 把一条历史记录载入对应模型栏（模型没勾选就补上去） */
function pinRun(run: PromptRun): void {
  if (!selectedModelIds.value.includes(run.modelId)) {
    if (selectedModelIds.value.length >= MAX_MODELS) selectedModelIds.value.shift()
    selectedModelIds.value = [...selectedModelIds.value, run.modelId]
  }
  outputs.value = {
    ...outputs.value,
    [run.modelId]: {
      output: run.output,
      error: '',
      durationMs: run.durationMs,
      source: 'history',
      at: run.createdAt,
      versionId: run.versionId,
    },
  }
  showHistory.value = false
}

async function copyOutput(panel: PanelView): Promise<void> {
  try {
    await navigator.clipboard.writeText(panel.output)
    copiedId.value = panel.modelId
    window.setTimeout(() => {
      if (copiedId.value === panel.modelId) copiedId.value = ''
    }, 1500)
  } catch {
    error.value = '复制失败，可手动选中文本'
  }
}

/** 正文带未填变量时先攒着，等用户确认；确认过或本来就没变量才真跑 */
function requestRun(ids: readonly string[]): void {
  if (busy.value || !props.content.trim() || !ids.length) return
  if (hasUnfilledVariables.value) {
    pendingRun.value = [...ids]
    return
  }
  void runModels(ids)
}

/** 确认「仍然发送」：带着占位符直接跑，用于调试模板本身 */
function confirmRun(): void {
  const ids = pendingRun.value
  pendingRun.value = []
  if (ids.length) void runModels(ids)
}

/** 打开变量填写；填完写回正文后，这里就没有占位符了 */
function openVariables(): void {
  pendingRun.value = []
  variableOpen.value = true
}

/** 在预览弹窗里直接发车：先关弹窗，再走与「开始试跑」同一条 requestRun（含未填变量确认） */
function runFromPromptPreview(): void {
  promptOpen.value = false
  requestRun(selectedModelIds.value)
}

/** 变量值渲染成的完整正文只用于本次发送，正文里的占位符保持不动 */
function applyVariables(text: string): void {
  renderedForRun.value = text
  pendingRun.value = []
}

/** 填完直接发车：先装填渲染结果，再走与「开始试跑」同一条 requestRun（含未填变量确认） */
function applyVariablesAndRun(text: string): void {
  renderedForRun.value = text
  pendingRun.value = []
  variableOpen.value = false
  requestRun(selectedModelIds.value)
}

/** 逐个模型调用；结果独立流式写入各自的栏 */
async function runModels(ids: readonly string[]): Promise<void> {
  const models = store.models.filter(model => ids.includes(model.id))
  if (!models.length || !props.content.trim() || busy.value) return
  error.value = ''
  const next = { ...outputs.value }
  for (const model of models) {
    next[model.id] = {
      output: '',
      error: '',
      durationMs: 0,
      source: 'live',
      at: Date.now(),
      versionId: props.versionId,
    }
  }
  outputs.value = next
  runningIds.value = [...new Set([...runningIds.value, ...models.map(model => model.id)])]

  try {
    await Promise.all(
      models.map(async model => {
        const start = Date.now()
        try {
          const response = await llmService.call({
            modelConfig: model,
            systemPrompt: systemPrompt.value,
            userMessage: EMPTY_INPUT,
            onChunk: text => {
              outputs.value[model.id].output += text
            },
          })
          outputs.value[model.id].durationMs = Date.now() - start
          if (!response.success) {
            outputs.value[model.id].error = response.error || '调用失败'
            return
          }
          if (response.content) outputs.value[model.id].output = response.content
          if (props.projectId && props.versionId) {
            store.addRun({
              projectId: props.projectId,
              versionId: props.versionId,
              modelId: model.id,
              params: {},
              input: '',
              output: outputs.value[model.id].output,
              durationMs: outputs.value[model.id].durationMs,
            })
          }
        } catch (reason: unknown) {
          outputs.value[model.id].durationMs = Date.now() - start
          outputs.value[model.id].error = reason instanceof Error ? reason.message : '调用失败'
        }
      }),
    )
  } finally {
    runningIds.value = runningIds.value.filter(id => !models.some(model => model.id === id))
  }
}
</script>
