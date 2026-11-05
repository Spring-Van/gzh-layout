<template>
  <div class="flex min-h-0 flex-1 flex-col overflow-hidden">
    <!-- 页签行：需求报告 / 关键指令 / 初稿 / 优化建议 / 最终稿 -->
    <div class="flex h-9 shrink-0 items-center gap-1 border-b border-border-subtle bg-surface px-2">
      <button
        v-for="tab in TABS"
        :key="tab.key"
        class="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-md px-2 py-0.5 text-[11px] transition-colors"
        :class="
          activeStage === tab.key
            ? 'bg-cyan-500/10 text-accent'
            : 'text-text-secondary hover:bg-elevated hover:text-text-primary'
        "
        @click="emit('update:activeStage', tab.key)"
      >
        {{ tab.label }}
        <LoaderCircle v-if="stages.status[tab.key] === 'running'" class="h-3 w-3 shrink-0 animate-spin" />
      </button>

      <div class="ml-auto flex shrink-0 items-center gap-1">
        <button
          v-if="activeStage === 'final'"
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || reviewBusy || !hasContent('final')"
          @click="variableOpen = true"
        >
          变量{{ variables.length ? ` ${variables.length}` : '' }}
        </button>
        <span v-show="activeStage === 'final'"><slot name="review" /></span>
        <button
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || reviewBusy || !hasContent(activeStage)"
          @click="feedbackKey = activeStage"
        >
          反馈
        </button>
        <button
          class="rounded-md border border-border-subtle px-2 py-0.5 text-[10px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
          :disabled="running || reviewBusy || !hasConversation"
          :title="hasConversation ? '按左侧对话重新生成当前阶段' : '先完成左侧对话才能重新生成'"
          @click="emit('regenerate', activeStage)"
        >
          重新生成
        </button>
        <button
          v-if="nextLabel"
          class="rounded-md bg-accent-gradient px-2 py-0.5 text-[10px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="running || reviewBusy || !hasContent(activeStage) || blockedByAnswers"
          :title="blockedByAnswers ? '先确认上方的口径，或点「用建议默认值继续」' : hasContent(activeStage) ? nextLabel : '当前页签有内容后才能继续生成'"
          @click="emit('next', activeStage as GenerateStageKey)"
        >
          {{ nextLabel }}
        </button>
      </div>
    </div>

    <!-- 需求报告 / 初稿：纯文本编辑；报告上方挂「待确认口径」面板 -->
    <div v-if="activeStage === 'report' || activeStage === 'draft'" class="flex min-h-0 flex-1 flex-col">
      <RequirementAnswers
        v-if="activeStage === 'report'"
        :analysis="stages.analysis"
        :paused="stages.awaitingAnswers"
        :disabled="running"
        @apply="handleAnswers"
      />
      <textarea
        :value="stageText"
        class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[12px] leading-5 text-text-primary placeholder-text-muted focus:outline-none disabled:opacity-60"
        :placeholder="placeholder"
        spellcheck="false"
        :disabled="running"
        @input="updateStageText"
      />
    </div>

    <!-- 关键指令 / 优化建议：可增删改的列表 -->
    <StageListEditor
      v-else-if="activeStage === 'directives' || activeStage === 'advice'"
      :items="listItems"
      :running="running"
      @update:items="updateList"
    />

    <!-- 最终稿：可编辑正文，AI 评分入口放在上方工具栏 -->
    <textarea
      v-else
      :value="content"
      class="min-h-0 flex-1 resize-none bg-app-bg px-4 py-3 font-mono text-[13px] leading-6 text-text-primary placeholder-text-muted focus:outline-none disabled:opacity-60"
      placeholder="生成的提示词会出现在这里，也可以直接手写。保存后会生成一个可回滚的版本。"
      spellcheck="false"
      :disabled="running"
      @input="emit('update:content', ($event.target as HTMLTextAreaElement).value)"
    />

    <!-- 交付门禁：本地检查即时提示，未达「可交付」时只作为草稿保存 -->
    <div
      v-if="activeStage === 'final'"
      class="flex shrink-0 flex-wrap items-center gap-2 border-t border-border-subtle bg-surface px-3 py-1.5 text-[11px]"
    >
      <span class="rounded border px-1.5 py-0.5 text-[10px]" :class="gradeClass">{{ delivery.label }}</span>
      <span class="min-w-0 flex-1 truncate text-text-muted" :title="delivery.reasons.join('；')">
        {{ delivery.reasons[0] || '已满足可交付条件' }}
      </span>
      <span v-if="blocks.length" class="text-rose-600 dark:text-rose-400">{{ blocks[0].message }}</span>
      <span v-else-if="warns.length" class="text-amber-600 dark:text-amber-400">{{ warns[0].message }}</span>
    </div>

    <StageFeedbackDialog
      v-if="feedbackKey"
      :label="feedbackLabel"
      @close="feedbackKey = null"
      @submit="handleFeedbackSubmit"
    />

    <VariableDialog
      v-if="variableOpen"
      :content="content"
      @close="variableOpen = false"
      @apply="handleApplyVariables"
    />

  </div>
</template>

<script setup lang="ts">
/**
 * 右侧结果区：用页签展示生成流程的每一步，每一步都可编辑、单独重新生成、再推进下一步。
 * 最终稿页签同时承担正文编辑、变量填写与 AI 评分入口。
 */
import { computed, ref, watch } from 'vue'
import { LoaderCircle } from 'lucide-vue-next'
import RequirementAnswers from './RequirementAnswers.vue'
import StageListEditor from './StageListEditor.vue'
import StageFeedbackDialog from './StageFeedbackDialog.vue'
import VariableDialog from './VariableDialog.vue'
import { assessDelivery, extractVariables, lintPrompt } from '../services/promptLint'
import { hasUnresolved } from '../services/requirementReport'
import type {
  FrameworkKey,
  GenerateStageKey,
  GenerateStages,
  PromptReview,
  RequirementAnalysis,
  ResultStageKey,
} from '../types'
import { DELIVERY_GRADE_META } from '../types'

const props = defineProps<{
  stages: GenerateStages
  activeStage: ResultStageKey
  /** 最终稿正文，由父级保存与版本管理 */
  content: string
  /** 左侧是否已有对话；没有对话时不能重新生成 */
  hasConversation: boolean
  /**
   * 评分/优化请求进行中。**只用于禁用会并发冲突的工具栏按钮**，
   * 不要再拿它禁正文输入框：评分期间改正文本来就是合法路径（正文一变评分自动标为「已过期」），
   * 而它一旦残留就会把编辑器永久锁死（用户实报多次）。
   */
  reviewBusy?: boolean
  /** 与当前正文对应的评分；过期时由父级传 null */
  review?: PromptReview | null
  /** 同一版本是否已有两次以上试跑，用于「可回归」判定 */
  verified?: boolean
  /** 当前产物骨架，决定本地检查口径 */
  frameworkKey?: FrameworkKey
  /**
   * 是否真的有请求在跑。由宿主传实时值（生成面板的 busy），**不要只按 `stages.status` 判断**：
   * 那个标记会随会话快照落盘，重启/切会话后残留的 running 会把正文输入框永久锁死。
   */
  running?: boolean
}>()

const emit = defineEmits<{
  'update:activeStage': [key: ResultStageKey]
  'update:content': [value: string]
  regenerate: [key: ResultStageKey]
  next: [key: GenerateStageKey]
  'feedback-regenerate': [key: ResultStageKey, feedback: string]
  /** 口径已确认：交给父级写回报告，continueRun 时继续往下生成 */
  'apply-answers': [analysis: RequirementAnalysis, continueRun: boolean]
}>()

const TABS: Array<{ key: ResultStageKey; label: string }> = [
  { key: 'report', label: '需求报告' },
  { key: 'directives', label: '关键指令' },
  { key: 'draft', label: '初稿' },
  { key: 'advice', label: '优化建议' },
  { key: 'final', label: '最终稿' },
]

const STAGE_KEYS: ResultStageKey[] = ['report', 'directives', 'draft', 'advice', 'final']

/** 判断某个阶段是否已有内容 */
function hasContent(key: ResultStageKey): boolean {
  if (key === 'report') return Boolean(props.stages.report.trim())
  if (key === 'draft') return Boolean(props.stages.draft.trim())
  if (key === 'directives') return props.stages.directives.length > 0
  if (key === 'advice') return props.stages.advice.length > 0
  return Boolean(props.content.trim())
}

/**
 * 任一阶段运行中都禁止再触发生成，避免并发覆盖。
 * 宿主传了实时值就以它为准（默认都是传的）；`stages.status` 只作兜底与页签转圈用。
 */
const running = computed(() =>
  props.running ?? STAGE_KEYS.some(key => props.stages.status[key] === 'running'),
)

const nextLabel = computed(() => {
  if (props.activeStage === 'report') return '生成关键指令'
  if (props.activeStage === 'directives') return '生成初稿'
  if (props.activeStage === 'draft') return '生成优化建议'
  if (props.activeStage === 'advice') return '应用建议出定稿'
  return ''
})

const stageText = computed(() => (props.activeStage === 'report' ? props.stages.report : props.stages.draft))

const listItems = computed(() =>
  props.activeStage === 'directives' ? props.stages.directives : props.stages.advice,
)

const placeholder = computed(() => (props.activeStage === 'report' ? '需求报告生成后会出现在这里，可直接修改。' : '提示词初稿会出现在这里，可直接修改。'))

const variables = computed(() => extractVariables(props.content))

/** 只对最终稿做本地检查，避免在中间阶段误报 */
const frameworkKey = computed<FrameworkKey | undefined>(() => props.frameworkKey ?? props.stages.analysis?.frameworkKey)
const lintIssues = computed(() => lintPrompt(props.content, frameworkKey.value))
const blocks = computed(() => lintIssues.value.filter(issue => issue.level === 'block'))
const warns = computed(() => lintIssues.value.filter(issue => issue.level === 'warn'))
const delivery = computed(() => assessDelivery(props.review ?? null, props.content, Boolean(props.verified), frameworkKey.value))
const gradeClass = computed(() => DELIVERY_GRADE_META[delivery.value.grade].className)

/** 反馈弹窗当前针对的阶段 */
const feedbackKey = ref<ResultStageKey | null>(null)
const feedbackLabel = computed(
  () => TABS.find(tab => tab.key === feedbackKey.value)?.label ?? '',
)

/** 反馈重生成：交给生成面板触发「当前阶段 + 下游」重跑 */
function handleFeedbackSubmit(text: string): void {
  if (!feedbackKey.value) return
  emit('feedback-regenerate', feedbackKey.value, text)
  feedbackKey.value = null
}

/** 报告口径未确认时不许直接推进到关键指令，否则疑问会被原样带进下游 */
const blockedByAnswers = computed(() => props.activeStage === 'report' && props.stages.awaitingAnswers)

function handleAnswers(analysis: RequirementAnalysis, continueRun: boolean): void {
  emit('apply-answers', analysis, continueRun)
}

/** 报告 / 初稿的输入同步回共享阶段数据 */
function updateStageText(event: Event): void {
  const value = (event.target as HTMLTextAreaElement).value
  if (props.activeStage === 'report') props.stages.report = value
  else if (props.activeStage === 'draft') props.stages.draft = value
}

/** 列表编辑同步回共享阶段数据 */
function updateList(value: string[]): void {
  if (props.activeStage === 'directives') props.stages.directives = value
  else if (props.activeStage === 'advice') props.stages.advice = value
}

/** 新阶段开始生成时自动切到对应页签 */
watch(
  () => props.stages.status,
  status => {
    const runningKey = STAGE_KEYS.find(key => status[key] === 'running')
    if (runningKey && runningKey !== props.activeStage) emit('update:activeStage', runningKey)
  },
  { deep: true },
)

/** 变量弹窗是否打开 */
const variableOpen = ref(false)

/** 变量填好后替换正文；不产生新版本，仍需手动保存 */
function handleApplyVariables(text: string): void {
  emit('update:content', text)
}

/** 当前阶段生成结束后自动进入下一个，最后一个完成后停在最终稿 */
watch(running, (now, before) => {
  if (!before || now) return
  const index = STAGE_KEYS.indexOf(props.activeStage)
  const next = STAGE_KEYS[index + 1]
  if (!next) return
  /** 报告出完但口径还没定：停在报告页让用户回答，不要自动往下冲 */
  if (next === 'directives' && hasUnresolved(props.stages.analysis)) {
    emit('update:activeStage', 'report')
    return
  }
  emit('update:activeStage', next)
})
</script>
