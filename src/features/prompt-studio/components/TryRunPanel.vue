<template>
  <div class="flex h-full flex-col overflow-hidden">
    <!-- 控制区：模型勾选 = 结果栏；输入框与动作并排，纵向空间留给输出 -->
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

      <div class="flex items-start gap-2">
        <div class="relative min-w-0 flex-1">
          <textarea
            v-model="input"
            rows="2"
            class="min-h-[56px] w-full resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 pr-8 text-xs leading-5 text-text-primary placeholder:text-text-muted focus:border-cyan-500/50 focus:outline-none"
            placeholder="用户消息，可留空"
            :title="INPUT_HINT"
          />
          <button
            class="absolute right-1.5 top-1.5 rounded-md p-1 text-text-muted transition-colors hover:bg-black/5 hover:text-text-primary dark:hover:bg-white/10"
            title="放大编辑（适合长输入）"
            aria-label="放大编辑输入"
            @click="openEditor"
          >
            <Maximize2 :size="12" />
          </button>
        </div>
        <div class="flex w-[150px] shrink-0 flex-col gap-1.5">
          <div class="flex items-center gap-1.5">
            <span class="shrink-0 text-[10px] text-text-muted">温度</span>
            <input
              v-model.number="temperature"
              type="number"
              min="0"
              max="2"
              step="0.1"
              class="h-7 w-full rounded-md border border-border-subtle bg-input-bg px-2 text-[11px] text-text-secondary focus:outline-none"
              title="温度"
            />
          </div>
          <button
            class="h-7 w-full rounded-md bg-accent-gradient text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
            :disabled="busy || !content.trim() || !selectedModelIds.length"
            :title="content.trim() ? INPUT_HINT : '当前没有可试跑的正文'"
            @click="runModels(selectedModelIds)"
          >
            {{ busy ? '生成中…' : selectedModelIds.length > 1 ? '对比试跑' : '开始试跑' }}
          </button>
        </div>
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
              :title="`历史记录：${timeLabel(panel.at)} · 输入：${panel.input || '（空）'}`"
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
              @click="runModels([panel.modelId])"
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
              @click="runModels([panel.modelId])"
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
            :title="`输入：${run.input || '（空）'}`"
            @click="pinRun(run)"
          >
            <span class="shrink-0 text-[10px] text-text-muted">{{ store.versionLabel(run.versionId) }}</span>
            <span class="shrink-0 text-[10px] text-text-secondary">{{ modelName(run.modelId) }}</span>
            <span class="min-w-0 flex-1 truncate text-[10px] text-text-muted">{{ run.input || '（空输入）' }}</span>
            <span class="shrink-0 text-[10px] text-text-muted">{{ timeLabel(run.createdAt) }}</span>
            <span class="shrink-0 text-[10px] text-text-muted">{{ (run.durationMs / 1000).toFixed(1) }}s</span>
          </button>
        </div>
      </section>
    </div>

    <!-- 放大编辑：只放大输入框，不改任何口径 -->
    <Teleport to="body">
      <div
        v-if="editorOpen"
        class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
        @click.self="editorOpen = false"
      >
        <section
          role="dialog"
          aria-modal="true"
          class="flex h-[min(640px,calc(100vh-3rem))] w-[min(900px,100vw-2rem)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-2xl dark:bg-[#111827]"
        >
          <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-4 py-2.5">
            <div>
              <h2 class="text-sm font-semibold text-text-primary">编辑用户消息</h2>
              <p class="mt-0.5 text-[11px] text-text-muted">{{ INPUT_HINT }}</p>
            </div>
            <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="editorOpen = false">
              <X :size="16" />
            </button>
          </header>
          <textarea
            v-model="editorDraft"
            class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[12px] leading-6 text-text-primary placeholder:text-text-muted focus:outline-none"
            placeholder="用户消息，可留空"
            spellcheck="false"
          />
          <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-4 py-2.5">
            <span class="text-[11px] text-text-muted">{{ editorDraft.trim().length }} 字</span>
            <div class="flex items-center gap-2">
              <button
                class="rounded-md border border-border-subtle px-3 py-1 text-xs text-text-secondary hover:text-text-primary"
                @click="editorOpen = false"
              >
                取消
              </button>
              <button
                class="rounded-md bg-accent-gradient px-3 py-1 text-xs font-medium text-white hover:opacity-90"
                @click="commitEditor"
              >
                完成
              </button>
            </div>
          </footer>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 试跑面板：把传入的正文当系统提示词，真实调用模型。
 *
 * 交互口径（2026-11-05 重做，替代原来的「底部最近试跑 + 勾选两条对比」）：
 * - **勾选模型 = 结果栏**，最多 `MAX_MODELS` 个；打开时优先勾选「该版本已有试跑记录」的模型，
 *   于是「看上次跑了什么」与「重新跑」共用同一个界面。
 * - 每栏取数优先级：本次结果 > 该版本该模型的最近一次记录（`载入最近试跑` 打开时）> 空态。
 * - 跨记录/跨版本的对比交给「版本对比」弹窗，这里不再做第二次对比机制。
 * - 历史记录收进「历史」开关，点一条即载入对应模型栏，跨版本时栏底给「采用该版本」。
 */
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { Check, Copy, Maximize2, RefreshCw, X } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { llmService } from '@/modules/comic/services/llmService'
import { latestRunFor, pickDefaultRunModels } from '../services/promptRunCompare'
import type { PromptRun } from '../types'

const MAX_MODELS = 2
const INPUT_HINT = '留空则发送「请按提示词要求开始。」'
const EMPTY_INPUT = '请按提示词要求开始。'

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
  input: string
  versionId?: string
}

const input = ref('')
const temperature = ref(0.7)
const selectedModelIds = ref<string[]>([])
const outputs = ref<Record<string, PanelOutput>>({})
const runningIds = ref<string[]>([])
const error = ref('')
const copiedId = ref('')
const showHistory = ref(false)
const useRecent = ref(true)
const editorOpen = ref(false)
const editorDraft = ref('')

const busy = computed(() => runningIds.value.length > 0)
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
  input: string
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
          input: run.input,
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
      input: '',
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
      input: run.input,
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

/** 逐个模型调用；结果独立流式写入各自的栏 */
async function runModels(ids: readonly string[]): Promise<void> {
  const models = store.models.filter(model => ids.includes(model.id))
  if (!models.length || !props.content.trim() || busy.value) return
  const runInput = input.value.trim()
  error.value = ''
  const next = { ...outputs.value }
  for (const model of models) {
    next[model.id] = {
      output: '',
      error: '',
      durationMs: 0,
      source: 'live',
      at: Date.now(),
      input: runInput,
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
            systemPrompt: props.content,
            userMessage: runInput || EMPTY_INPUT,
            temperature: temperature.value,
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
              params: { temperature: temperature.value },
              input: runInput,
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

function openEditor(): void {
  editorDraft.value = input.value
  editorOpen.value = true
}

function commitEditor(): void {
  input.value = editorDraft.value
  editorOpen.value = false
}

/** 弹窗级 Esc：编辑态只关编辑层，别把整个试跑弹窗带走 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Escape' || !editorOpen.value) return
  // 捕获阶段先拦下，外层弹窗的 Esc 关闭监听不会跟着触发
  event.stopImmediatePropagation()
  editorOpen.value = false
}

onMounted(() => window.addEventListener('keydown', onKeydown, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown, true))
</script>
