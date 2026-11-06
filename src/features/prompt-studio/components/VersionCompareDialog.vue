<template>
  <Teleport to="body">
    <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4" @click.self="emit('close')">
      <section
        role="dialog"
        aria-modal="true"
        class="flex h-[min(880px,calc(100vh-3rem))] w-[min(1240px,calc(100vw-3rem))] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white shadow-2xl dark:bg-[#111827]"
      >
        <header class="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-3">
          <div class="min-w-0">
            <h2 class="text-sm font-semibold text-text-primary">版本对比</h2>
            <p class="mt-0.5 text-[11px] text-text-muted">{{ modeHint }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <div class="flex rounded-md border border-border-subtle p-0.5">
              <button
                v-for="tab in TABS"
                :key="tab.value"
                class="rounded px-2 py-0.5 text-[11px] transition-colors"
                :class="
                  mode === tab.value
                    ? 'bg-cyan-500/10 text-accent'
                    : 'text-text-secondary hover:text-text-primary'
                "
                @click="mode = tab.value"
              >
                {{ tab.label }}
              </button>
            </div>
            <button
              class="rounded-md p-1 text-text-muted hover:text-text-primary"
              title="关闭"
              aria-label="关闭版本对比"
              @click="emit('close')"
            >
              <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>
        </header>

        <!-- 选版：两种对比共用；输出模式多一个模型选择 -->
        <div class="flex shrink-0 flex-wrap items-center gap-2 border-b border-border-subtle px-5 py-2">
          <label class="flex items-center gap-1.5">
            <span class="shrink-0 text-[10px] text-text-muted">基准</span>
            <select v-model="leftId" class="h-7 max-w-[260px] rounded-md border border-border-subtle bg-input-bg px-2 text-[11px] text-text-primary outline-none focus:border-cyan-500/50">
              <option v-for="version in versions" :key="version.id" :value="version.id" :disabled="version.id === rightId">
                {{ optionLabel(version) }}
              </option>
            </select>
          </label>
          <button
            class="rounded-md border border-border-subtle px-1.5 py-0.5 text-[11px] text-text-muted transition-colors hover:text-text-primary"
            title="交换基准与对比"
            @click="swapSides"
          >
            ⇄
          </button>
          <label class="flex items-center gap-1.5">
            <span class="shrink-0 text-[10px] text-text-muted">对比</span>
            <select v-model="rightId" class="h-7 max-w-[260px] rounded-md border border-border-subtle bg-input-bg px-2 text-[11px] text-text-primary outline-none focus:border-cyan-500/50">
              <option v-for="version in versions" :key="version.id" :value="version.id" :disabled="version.id === leftId">
                {{ optionLabel(version) }}
              </option>
            </select>
          </label>

          <template v-if="mode === 'output'">
            <span class="ml-2 shrink-0 text-[10px] text-text-muted">模型</span>
            <select
              v-if="modelOptions.length"
              v-model="modelId"
              class="h-7 max-w-[240px] rounded-md border border-border-subtle bg-input-bg px-2 text-[11px] text-text-primary outline-none focus:border-cyan-500/50"
            >
              <option v-for="option in modelOptions" :key="option.id" :value="option.id">
                {{ option.name }}{{ option.missing ? '（已删除）' : '' }}
              </option>
            </select>
            <span v-else class="text-[10px] text-text-muted">还没有可用模型，请先在设置里添加</span>
          </template>
        </div>

        <!-- 一、文本差异 -->
        <div v-if="mode === 'text'" class="flex min-h-0 flex-1 flex-col overflow-hidden">
          <div class="flex shrink-0 flex-wrap items-center gap-3 px-5 py-2 text-[11px] text-text-muted">
            <span class="text-emerald-600 dark:text-emerald-400">+{{ textSummary.added }}</span>
            <span class="text-rose-600 dark:text-rose-400">-{{ textSummary.removed }}</span>
            <span v-if="identical" class="text-emerald-600 dark:text-emerald-400">两版内容完全一致</span>
            <label class="ml-auto flex cursor-pointer items-center gap-1">
              <input v-model="onlyDiff" type="checkbox" class="h-3 w-3 accent-cyan-500" />
              <span>只看改动</span>
            </label>
          </div>
          <div class="min-h-0 flex-1 overflow-auto px-4 pb-3">
            <p v-if="!leftVersion || !rightVersion" class="py-8 text-center text-xs text-text-muted">
              需要两个版本才能对比，先保存一个新版本。
            </p>
            <div v-else class="overflow-hidden rounded-lg border border-border-subtle">
              <div
                v-for="(line, index) in visibleLines"
                :key="index"
                class="flex items-start gap-2 px-3 py-0.5 font-mono text-[12px] leading-5"
                :class="
                  line.type === 'add'
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : line.type === 'remove'
                      ? 'bg-rose-500/10 text-rose-700 dark:text-rose-300'
                      : 'text-text-secondary'
                "
              >
                <span class="w-4 shrink-0 select-none text-text-muted">
                  {{ line.type === 'add' ? '+' : line.type === 'remove' ? '-' : ' ' }}
                </span>
                <span class="whitespace-pre-wrap">{{ line.text || ' ' }}</span>
              </div>
              <p v-if="!visibleLines.length" class="px-3 py-4 text-center text-[11px] text-text-muted">
                两版内容一致，没有改动行。
              </p>
            </div>
          </div>
        </div>

        <!-- 二、同模型输出对比 -->
        <div v-else class="flex min-h-0 flex-1 flex-col overflow-hidden px-4 py-2">
          <!-- 输入只对本次补跑生效：两栏共用同一句，差异才归因到版本 -->
          <div class="flex shrink-0 flex-wrap items-center gap-2 pb-1.5">
            <span class="shrink-0 text-[10px] text-text-muted">测试输入</span>
            <input
              v-model="runInput"
              class="h-7 min-w-[180px] flex-1 rounded-md border border-border-subtle bg-input-bg px-2 text-[11px] text-text-primary outline-none placeholder:text-text-muted focus:border-cyan-500/50"
              :placeholder="`留空则发送「${EMPTY_INPUT}」；正文没有变量时就在这里写测试内容`"
            />
            <button
              v-if="hasVariables"
              class="h-7 shrink-0 rounded-md border border-border-subtle px-2 text-[10px] text-text-secondary transition-colors hover:text-accent"
              title="两个版本的变量一起填；填完只用于本次补跑，不改动版本正文"
              @click="variableOpen = true"
            >
              {{ variableUsed ? '重新填写' : '填写变量' }}
            </button>
            <button
              v-if="variableUsed"
              class="h-7 shrink-0 rounded-md border border-border-subtle px-2 text-[10px] text-text-secondary transition-colors hover:text-text-primary"
              title="丢掉填写值，改回用带占位符的正文发送"
              @click="clearVariables"
            >
              重置
            </button>
            <button
              class="flex h-7 shrink-0 items-center gap-1 rounded-md border border-border-subtle px-1.5 text-[10px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
              :disabled="!leftVersion || !rightVersion"
              title="两份提示词并排查看：同一个变量值分别渲染进了哪一份"
              @click="pairOpen = true"
            >
              <Eye :size="11" />
              查看两份提示词
            </button>
            <button
              class="h-7 shrink-0 rounded-md bg-accent-gradient px-3 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
              :disabled="!canRunPair"
              :title="runPairTitle"
              @click="runBoth"
            >
              {{ busy ? '生成中…' : '开始试跑' }}
            </button>
          </div>

          <div class="flex shrink-0 flex-wrap items-center gap-2 pb-1.5 text-[10px] text-text-muted">
            <span v-if="outputDiff">
              输出差异
              <span class="text-emerald-600 dark:text-emerald-400">+{{ outputDiff.added }}</span>
              <span class="text-rose-600 dark:text-rose-400">-{{ outputDiff.removed }}</span>
              行
            </span>
            <span v-else>两侧都有输出后显示差异行数</span>
            <span class="ml-auto">{{ sendHint }}</span>
          </div>

          <div class="grid min-h-0 flex-1 grid-cols-2 gap-2">
            <article
              v-for="pane in panes"
              :key="pane.side"
              class="flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border border-border-subtle"
            >
              <header class="flex shrink-0 items-center gap-1.5 border-b border-border-subtle px-2 py-1">
                <span class="shrink-0 rounded border border-cyan-500/40 bg-cyan-500/10 px-1 text-[10px] font-medium text-accent">
                  {{ pane.label }}
                </span>
                <span class="min-w-0 flex-1 truncate text-[10px] text-text-secondary" :title="pane.meta">{{ pane.meta }}</span>
                <span v-if="pane.state.running" class="shrink-0 text-[10px] text-accent">生成中…</span>
                <span v-else-if="pane.durationMs" class="shrink-0 text-[10px] text-text-muted">
                  {{ (pane.durationMs / 1000).toFixed(1) }}s
                </span>
              </header>

              <p v-if="pane.state.error" class="shrink-0 px-2 py-1.5 text-[10px] text-rose-500">{{ pane.state.error }}</p>

              <div v-if="pane.output" class="min-h-0 flex-1 overflow-y-auto px-3 py-2">
                <pre class="whitespace-pre-wrap font-mono text-[11px] leading-5 text-text-primary">{{ pane.output }}</pre>
              </div>
              <div v-else class="flex min-h-0 flex-1 flex-col items-center justify-center gap-2 px-4 text-center">
                <p class="text-[11px] text-text-muted">{{ pane.emptyHint }}</p>
                <button
                  v-if="canRun"
                  class="rounded-md border border-border-subtle px-2.5 py-1 text-[11px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
                  :disabled="pane.state.running"
                  @click="runSide(pane.side)"
                >
                  用这个版本跑一次
                </button>
              </div>

              <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-2 py-1">
                <span class="text-[10px] text-text-muted">{{ sizeLabel(pane.output) }}</span>
                <span v-if="pane.fromLive" class="text-[10px] text-accent">刚跑完并已记录</span>
                <div class="ml-auto flex items-center gap-1">
                  <button
                    class="rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                    :disabled="!pane.output"
                    @click="copyOutput(pane.output)"
                  >
                    复制
                  </button>
                  <button
                    class="rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-accent disabled:opacity-40"
                    :disabled="!canRun || pane.state.running"
                    :title="canRun ? '用当前选择重新跑一次，并记入试跑历史' : '该模型不可用，或项目未保存'"
                    @click="runSide(pane.side)"
                  >
                    {{ pane.output ? '重跑' : '运行' }}
                  </button>
                </div>
              </footer>
            </article>
          </div>
        </div>

        <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-2">
          <span class="text-[11px] text-text-muted">
            {{ mode === 'text' ? '行级对比；可勾选「只看改动」折叠未变段落' : '同一模型、同一输入下，输出的差异才来自版本本身' }}
          </span>
          <button
            class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
            @click="emit('close')"
          >
            关闭
          </button>
        </footer>
      </section>

      <!-- 变量填写：两版共用一份值，右侧按份切换预览 -->
      <VariableDialog
        v-if="variableOpen"
        content=""
        :sources="variableSources"
        :show-template="false"
        apply-label="仅填入"
        run-label="填好并试跑"
        hint="两份正文共用这一份变量值：同名变量只填一次，发送时分别渲染进各自正文"
        @close="variableOpen = false"
        @apply="applyVariables"
        @apply-and-run="applyVariablesAndRun"
      />

      <!-- 发送内容：两份并排，避免误以为只发一份 -->
      <ComparePromptDialog
        v-if="pairOpen"
        :panes="previewPanes"
        :user="effectiveInput"
        :models="previewModels"
        :note="pairNote"
        :can-run="canRun"
        :busy="busy"
        @close="pairOpen = false"
        @run="runFromPair"
        @run-all="runBoth"
      />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 版本对比弹窗：两种口径
 * - 文本差异：任意两版按行 diff，定位「改了什么」；
 * - 同模型输出：选一个模型，看它在两个版本上的试跑输出，定位「改动带来了什么变化」。
 *   缺记录的一侧可以直接补跑，跑完写入试跑历史。
 *
 * 输入与变量（2026-11-06）：
 * - 顶部「测试输入」= 用户消息，两栏共用一句（留空用固定句），保证差异只来自版本；
 *   正文没有变量时，这里就是唯一的输入口。
 * - 「填写变量」是「一份值填进两份正文」：变量按并集填一次，弹窗右侧按份切换预览，
 *   chip 上标「两份 / V1」说明这个变量要落到哪几份；值只用于本次补跑，不回写版本。
 * - 「查看两份提示词」并排展示两份实际发送内容：发送就是两次独立调用，不能看成一份。
 */
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import { Eye } from 'lucide-vue-next'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { llmService } from '@/modules/comic/services/llmService'
import { collapseUnchanged, diffPromptLines, summarizeDiff } from '../services/promptDiff'
import { parseTemplate, renderTemplate } from '../services/promptTemplate'
import {
  buildRunModelOptions,
  latestRunFor,
  pickComparisonPair,
  textSize,
} from '../services/promptRunCompare'
import type { PromptRun, PromptVersion } from '../types'
import { VERSION_SOURCE_LABEL } from '../types'
import ComparePromptDialog from './ComparePromptDialog.vue'
import VariableDialog from './VariableDialog.vue'

/** 用户消息默认值：留空时发这一句，提示词本身已承担全部要求 */
const EMPTY_INPUT = '请按提示词要求开始。'

const emit = defineEmits<{ close: [] }>()

const store = usePromptStudioStore()

const TABS = [
  { value: 'text' as const, label: '文本差异' },
  { value: 'output' as const, label: '同模型输出' },
]

const mode = ref<'text' | 'output'>('text')
const onlyDiff = ref(false)

const modeHint = computed(() =>
  mode.value === 'text'
    ? '按行比对两版提示词，绿色为新增、红色为删除'
    : '同一个模型在两个版本上的实际输出并排对比',
)

const versions = computed(() => store.projectVersions)

/** 打开时的默认选版：当前版本作「对比」，它的上一版作「基准」 */
const initialPair = pickComparisonPair(versions.value, store.activeVersionId)
const leftId = ref(initialPair.leftId)
const rightId = ref(initialPair.rightId)

const leftVersion = computed(() => versions.value.find(version => version.id === leftId.value) ?? null)
const rightVersion = computed(() => versions.value.find(version => version.id === rightId.value) ?? null)

function optionLabel(version: PromptVersion): string {
  const parts = [store.versionLabel(version.id), VERSION_SOURCE_LABEL[version.source]]
  if (version.note) parts.push(version.note.length > 18 ? `${version.note.slice(0, 18)}…` : version.note)
  return parts.join(' · ')
}

function swapSides(): void {
  const previous = leftId.value
  leftId.value = rightId.value
  rightId.value = previous
}

/* ---------- 文本差异 ---------- */

const textLines = computed(() =>
  leftVersion.value && rightVersion.value
    ? diffPromptLines(leftVersion.value.content, rightVersion.value.content)
    : [],
)
const textSummary = computed(() => summarizeDiff(textLines.value))
const identical = computed(() => textLines.value.length > 0 && textLines.value.every(line => line.type === 'same'))
const visibleLines = computed(() => (onlyDiff.value ? collapseUnchanged(textLines.value, 1) : textLines.value))

/* ---------- 同模型输出 ---------- */

const modelOptions = computed(() => buildRunModelOptions(store.models, store.activeProjectRuns))
const modelId = ref(modelOptions.value[0]?.id ?? '')
/** 模型列表可能晚于弹窗加载，或被删除：只在当前选项失效时回落到第一个 */
watch(modelOptions, options => {
  if (!options.length) return
  if (!options.some(option => option.id === modelId.value)) modelId.value = options[0].id
})
const currentModel = computed(() => store.models.find(model => model.id === modelId.value) ?? null)
const currentOption = computed(() => modelOptions.value.find(option => option.id === modelId.value) ?? null)

type SideKey = 'left' | 'right'

/* ---------- 本次补跑的输入与变量值 ---------- */

/** 测试输入：两栏共用一句；留空就用固定句 */
const runInput = ref('')
const effectiveInput = computed(() => runInput.value.trim() || EMPTY_INPUT)

/** 变量值：两版共用一份，按各自正文分别渲染（同名变量只填一次） */
const variableValues = ref<Record<string, string>>({})
const variableOpen = ref(false)

/** 两版变量的并集：一处填写，两侧各自替换 */
const allVariableNames = computed(() => {
  const names = [leftVersion.value?.content ?? '', rightVersion.value?.content ?? '']
    .flatMap(content => parseTemplate(content).variables.map(item => item.name))
    .filter(Boolean)
  return [...new Set(names)]
})
const hasVariables = computed(() => allVariableNames.value.length > 0)
const variableUsed = computed(() => Object.values(variableValues.value).some(value => value.trim()))

/** 变量弹窗的两份来源：同一个值分别渲染进各自正文，右侧按份预览 */
const variableSources = computed(() =>
  [
    { label: leftVersion.value ? store.versionLabel(leftVersion.value.id) : '基准', content: leftVersion.value?.content ?? '' },
    { label: rightVersion.value ? store.versionLabel(rightVersion.value.id) : '对比', content: rightVersion.value?.content ?? '' },
  ].filter(source => source.content.trim()),
)

/** 某版实际会发送的系统提示词：填过变量就是渲染结果 */
function contentFor(version: PromptVersion | null): string {
  const content = version?.content ?? ''
  return variableUsed.value ? renderTemplate(content, variableValues.value) : content
}

function clearVariables(): void {
  variableValues.value = {}
}

/** 变量弹窗回传填好的值；两版正文稍后各自渲染 */
function applyVariables(_text: string, values: Record<string, string>): void {
  variableValues.value = { ...values }
}

/** 「填好并试跑」：先装填值，再立刻把两份同时发出去 */
function applyVariablesAndRun(_text: string, values: Record<string, string>): void {
  variableValues.value = { ...values }
  variableOpen.value = false
  if (canRunPair.value) void runBoth()
}

/** 差异能归因到版本的前提：两侧发同一句输入 */
const sendHint = computed(() => {
  const input = effectiveInput.value
  const text = input.length > 22 ? `${input.slice(0, 22)}…` : input
  return `两版都发送同一句输入：「${text}」，各发一次`
})

/** 补跑时的流式状态：与历史记录分开，跑完才写入 store */
const live = reactive<Record<SideKey, { running: boolean; output: string; error: string; durationMs: number }>>({
  left: { running: false, output: '', error: '', durationMs: 0 },
  right: { running: false, output: '', error: '', durationMs: 0 },
})

function metaOf(version: PromptVersion | null, run: PromptRun | null): string {
  if (!version) return '未选择版本'
  const parts = [VERSION_SOURCE_LABEL[version.source]]
  if (version.note) parts.push(version.note)
  if (run) {
    parts.push(
      new Date(run.createdAt).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      }),
    )
  }
  return parts.join(' · ')
}

const panes = computed(() => {
  return (['left', 'right'] as SideKey[]).map(side => {
    const version = side === 'left' ? leftVersion.value : rightVersion.value
    const state = live[side]
    const run = latestRunFor(store.activeProjectRuns, modelId.value, version?.id ?? '')
    const output = state.output || run?.output || ''
    return {
      side,
      label: version ? store.versionLabel(version.id) : '—',
      version,
      run,
      state,
      output,
      systemPrompt: contentFor(version),
      fromLive: Boolean(state.output),
      durationMs: state.output ? state.durationMs : (run?.durationMs ?? 0),
      meta: metaOf(version, run),
      emptyHint: currentOption.value?.missing
        ? '该模型配置已删除，只能查看历史输出'
        : '这个版本还没有该模型的试跑记录',
    }
  })
})

/** 项目已保存且有可用模型配置，才允许补跑（试跑记录要落到项目上） */
const canRun = computed(() => Boolean(store.activeProjectId && currentModel.value))

const outputDiff = computed(() => {
  const [first, second] = panes.value
  if (!first?.output || !second?.output) return null
  return summarizeDiff(diffPromptLines(first.output, second.output))
})

function sizeLabel(content: string): string {
  if (!content) return '暂无输出'
  const size = textSize(content)
  return `${size.chars} 字 · ${size.lines} 行`
}

/* ---------- 发送内容预览（两份并排） ---------- */

/** 预览弹窗开关：一次看两份，避免误以为只发一份 */
const pairOpen = ref(false)
const busy = computed(() => live.left.running || live.right.running)

/** 面板上的「开始试跑」：一次把两份都发出去（并发两次调用） */
const canRunPair = computed(
  () => canRun.value && Boolean(leftVersion.value) && Boolean(rightVersion.value) && !busy.value,
)
const runPairTitle = computed(() => {
  if (busy.value) return '正在生成，等这一轮结束'
  if (!canRun.value) return '该项目未保存或没有可用模型'
  if (!leftVersion.value || !rightVersion.value) return '需要两个版本才能对比'
  return '两份同时发出，各跑一次（同一模型、同一测试输入）'
})
const previewModels = computed(() => {
  const name = currentOption.value?.name ?? currentModel.value?.name
  return name ? [name] : []
})

/** 每一份的状态说明：这份到底会不会做变量替换（部分填了要说清几个） */
function paneNote(version: PromptVersion | null): string {
  const names = [
    ...new Set(
      parseTemplate(version?.content ?? '')
        .variables.map(item => item.name)
        .filter(Boolean),
    ),
  ]
  if (!names.length) return '无变量'
  const filled = names.filter(name => variableValues.value[name]?.trim()).length
  if (!filled) return `${names.length} 个占位符未填`
  if (filled === names.length) return `${names.length} 个变量已替换`
  return `${filled}/${names.length} 已替换`
}

const previewPanes = computed(() =>
  panes.value.map(pane => ({
    side: pane.side,
    label: pane.label,
    note: paneNote(pane.version),
    system: pane.systemPrompt,
  })),
)

const pairNote = computed(() => {
  if (!leftVersion.value || !rightVersion.value) return '需要两个版本才能对比'
  if (variableUsed.value) return '同一份变量值分别渲染进两份正文；发送是两次独立调用，同时发出（同一模型、同一测试输入）'
  if (hasVariables.value) return '两份正文里的占位符还没填，会原样发送（模型看到的是 {{变量}} 本身）'
  return '两份正文都没有变量，各自整段作为系统提示词发送'
})

/** 只跑某一栏：关掉预览后发起这一栏的补跑 */
function runFromPair(side: SideKey): void {
  pairOpen.value = false
  void runSide(side)
}

/** 两份同时各跑一次：两次请求相互独立，并发发出，总耗时约等于跑一份 */
async function runBoth(): Promise<void> {
  pairOpen.value = false
  await Promise.all([runSide('left'), runSide('right')])
}

async function runSide(side: SideKey): Promise<void> {
  const model = currentModel.value
  const version = side === 'left' ? leftVersion.value : rightVersion.value
  const projectId = store.activeProjectId
  if (!model || !version || !projectId) return
  if (live[side].running) return

  live[side].running = true
  live[side].error = ''
  live[side].output = ''
  live[side].durationMs = 0

  const start = Date.now()
  try {
    const response = await llmService.call({
      modelConfig: model,
      systemPrompt: contentFor(version),
      userMessage: effectiveInput.value,
      onChunk: text => {
        live[side].output += text
      },
    })
    if (!response.success) {
      live[side].error = response.error || '调用失败'
      live[side].output = ''
      return
    }
    if (response.content) live[side].output = response.content
    live[side].durationMs = Date.now() - start
    store.addRun({
      projectId,
      versionId: version.id,
      modelId: model.id,
      params: {},
      input: effectiveInput.value,
      output: live[side].output,
      durationMs: live[side].durationMs,
    })
  } catch (reason: unknown) {
    live[side].error = reason instanceof Error ? reason.message : '调用失败'
    live[side].output = ''
  } finally {
    live[side].running = false
  }
}

async function copyOutput(content: string): Promise<void> {
  if (!content) return
  await navigator.clipboard.writeText(content)
}

function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => window.addEventListener('keydown', onKeydown))
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>
