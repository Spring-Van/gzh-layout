<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section
      class="flex h-[min(680px,calc(100vh-3rem))] w-[min(760px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl"
    >
      <header class="flex shrink-0 items-start justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">变量与预览</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            {{ hintText }}
          </p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="grid min-h-0 flex-1 grid-cols-2 gap-0 overflow-hidden">
        <!-- 左：变量填写 -->
        <div class="flex min-h-0 flex-col border-r border-border-subtle">
          <div class="flex shrink-0 items-center gap-2 border-b border-border-subtle px-3 py-1.5">
            <span class="text-[10px] text-text-muted">{{ countLabel }}</span>
            <span v-if="missing.length" class="text-[10px] text-amber-400">未填 {{ missing.length }}</span>
            <span
              v-if="restoredCount"
              class="shrink-0 text-[10px] text-text-muted"
              :title="`按项目暂存：上次填过的 ${restoredCount} 个变量值已自动带出`"
            >
              已带出上次填写
            </span>
            <button
              v-if="variables.length"
              class="ml-auto rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted hover:text-text-primary"
              @click="clearValues"
            >
              清空
            </button>
          </div>

          <p v-if="!variables.length" class="p-3 py-10 text-center text-[11px] text-text-muted">
            {{ multi ? `两份正文里都没有 ${VARIABLE_EXAMPLE}。` : `正文里没有 ${VARIABLE_EXAMPLE}。` }}在提示词里写上占位符后，这里会出现填写表单。
          </p>

          <!-- 变量切换：点选后下方填当前这个（只有一个变量时无需切换） -->
          <div
            v-if="variables.length > 1"
            class="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle px-3 py-1.5"
          >
            <button
              v-for="(item, index) in variables"
              :key="item.name || `empty-${index}`"
              class="inline-flex max-w-[12rem] items-center gap-1 rounded border px-1.5 py-0.5 font-mono text-[10px] transition-colors disabled:opacity-50"
              :class="isActive(item.name)
                ? 'border-cyan-500/60 bg-cyan-500/10 text-text-primary'
                : 'border-border-subtle text-text-muted hover:text-text-primary'"
              :title="chipTitle(item)"
              :disabled="!item.name"
              @click="activeName = item.name"
            >
              <span class="truncate">{{ item.name || '（空名）' }}</span>
              <span v-if="item.count > 1" class="shrink-0 opacity-60">×{{ item.count }}</span>
              <span
                v-if="multi && item.name"
                class="shrink-0 rounded-sm bg-black/5 px-1 text-[9px] leading-3 opacity-80 dark:bg-white/10"
              >{{ scopeLabel(item.sources) }}</span>
              <span v-if="item.name && !filled(item.name)" class="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-400" />
            </button>
          </div>

          <!-- 当前变量的输入框撑满剩余高度 -->
          <div v-if="activeItem" class="flex min-h-0 flex-1 flex-col gap-1.5 px-3 pb-2 pt-2">
            <div class="flex shrink-0 items-center gap-2 text-[11px] text-text-muted">
              <span class="truncate font-mono text-text-secondary">{{ activeItem.name }}</span>
              <span v-if="activeItem.count > 1" class="shrink-0 text-[10px]">
                {{ multi ? `两份共 ${activeItem.count} 处` : `替换正文 ${activeItem.count} 处` }}
              </span>
              <span v-if="multi" class="shrink-0 text-[10px]">填进 {{ sourceLabels(activeItem.sources) }}</span>
              <span class="ml-auto shrink-0 text-[10px] tabular-nums">{{ (values[activeItem.name] || '').length }} 字</span>
            </div>
            <textarea
              :key="activeItem.name"
              v-model="values[activeItem.name]"
              class="min-h-0 w-full flex-1 resize-none rounded-md border border-border-subtle bg-input-bg px-2.5 py-2 text-[12px] leading-5 text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
              :placeholder="`填写 ${activeItem.name}`"
            />
          </div>

          <div
            v-if="stale.length || issues.length"
            class="max-h-[4.5rem] shrink-0 space-y-1 overflow-y-auto border-t border-border-subtle px-3 py-1.5"
          >
            <div v-if="stale.length">
              <p class="text-[10px] text-amber-400">这些值已不在正文里：{{ stale.join('、') }}</p>
              <button class="text-[10px] text-text-muted underline hover:text-text-primary" @click="dropStale">
                清理失效值
              </button>
            </div>
            <ul v-if="issues.length" class="space-y-0.5">
              <li
                v-for="issue in issues"
                :key="`${issue.id}-${issue.message}`"
                class="text-[10px] leading-4"
                :class="issue.level === 'warn' ? 'text-amber-400' : 'text-text-muted'"
                :title="issue.hint"
              >
                · {{ issue.message }}
              </li>
            </ul>
          </div>
        </div>

        <!-- 右：实时预览（多份模板时按份切换） -->
        <div class="flex min-h-0 flex-col">
          <div class="flex shrink-0 flex-wrap items-center gap-1 border-b border-border-subtle px-3 py-1.5">
            <template v-if="multi">
              <button
                v-for="(source, index) in sourceList"
                :key="`${source.label}-${index}`"
                class="inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors"
                :class="index === activePreview
                  ? 'border-cyan-500/60 bg-cyan-500/10 text-text-primary'
                  : 'border-border-subtle text-text-muted hover:text-text-primary'"
                @click="activePreview = index"
              >
                {{ source.label }}
                <span class="opacity-70">{{ variableCountOf(index) }} 个变量</span>
              </button>
            </template>
            <span v-else class="text-[10px] text-text-muted">实时预览</span>
            <button
              class="ml-auto rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted hover:text-text-primary"
              :title="multi ? `复制 ${previewSource.label} 的渲染结果` : '复制渲染结果'"
              @click="copyPreview"
            >
              {{ copyState || '复制' }}
            </button>
          </div>
          <p v-if="missing.length" class="shrink-0 px-3 pt-1 text-[10px] text-amber-400">
            未填的 {{ missing.length }} 个占位符会原样保留
          </p>
          <pre
            class="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap bg-app-bg px-3 py-2 font-mono text-[11px] leading-5 text-text-primary"
          >{{ rendered }}</pre>
        </div>
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <button
          v-if="showTemplate"
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary disabled:opacity-40"
          :disabled="!store.activeProject || !variables.length"
          :title="store.activeProject ? '' : '先保存当前版本，再标记为模板'"
          @click="toggleTemplate"
        >
          {{ isTemplate ? '取消模板标记' : '保存为模板' }}
        </button>
        <span v-if="showTemplate && templateNote" class="min-w-0 flex-1 truncate text-[10px] text-text-muted">{{ templateNote }}</span>
        <button
          class="ml-auto rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          class="rounded-md px-3 py-1 text-[11px] transition-opacity hover:opacity-90 disabled:opacity-40"
          :class="runLabel
            ? 'border border-border-subtle text-text-secondary hover:text-text-primary'
            : 'bg-accent-gradient font-medium text-white'"
          :disabled="!canApply"
          @click="apply"
        >
          {{ applyLabel }}
        </button>
        <!-- 填完直接开跑：省掉「回到面板再点开始试跑」这一步 -->
        <button
          v-if="runLabel"
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="!canApply"
          :title="runHint"
          @click="applyAndRun"
        >
          {{ runLabel }}
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 变量弹窗：识别 {{变量}}、填写、实时预览、应用回正文，并把当前项目标记为模板。
 * 填写值按项目暂存在本地（`promptVariableStore`），下次打开自动带出；正文占位符不受影响。
 */
import { computed, reactive, ref, watch } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import type { MergedTemplateVariable } from '../services/promptTemplate'
import {
  mergeTemplateVariables,
  missingVariables,
  parseTemplate,
  renderTemplate,
  staleVariables,
} from '../services/promptTemplate'
import { loadVariableValues, persistVariableValues, pickVariableValues } from '../services/promptVariableStore'

const props = withDefaults(defineProps<{
  content: string
  /**
   * 多份模板（版本对比）：同一个变量值要分别渲染进每一份正文。
   * 传了之后忽略 content，变量取各份并集，右侧按份切换预览。
   */
  sources?: Array<{ label: string; content: string }>
  /** 次要按钮文案：结果区「应用到正文」，试跑/对比「仅填入」（不立刻发送） */
  applyLabel?: string
  /** 额外的主按钮文案：填好后直接开始试跑；不传就没有这个按钮 */
  runLabel?: string
  /** 是否显示「保存为模板」：对比弹窗里不该改项目模板标记 */
  showTemplate?: boolean
  /** 副标文案：默认说明「填值只影响预览」，多版本对比场景可换成自己的口径 */
  hint?: string
}>(), {
  sources: () => [],
  applyLabel: '应用到正文',
  runLabel: '',
  showTemplate: true,
  hint: '',
})

const emit = defineEmits<{
  close: []
  /** 把渲染后的正文交回结果区；values 供需要分别渲染多份正文的场景（版本对比）复用 */
  apply: [text: string, values: Record<string, string>]
  /** 填好后直接开跑：与 apply 同参数，区别是调用方要立即发起试跑 */
  applyAndRun: [text: string, values: Record<string, string>]
}>()

/** 文案里展示占位符示例，避免模板里写嵌套花括号 */
const VARIABLE_EXAMPLE = '{{变量}}'

/** 副标跟着主按钮文案走，免得写着「应用到正文」而按钮其实是「用于本次试跑」 */
const hintText = computed(() =>
  props.hint || `识别正文里的 ${VARIABLE_EXAMPLE}；填值只影响预览，点「${props.applyLabel}」后生效`,
)

const store = usePromptStudioStore()
const values = reactive<Record<string, string>>({})

/** 待渲染的正文清单：单份来自 content，多份来自 sources */
const sourceList = computed(() =>
  props.sources.length ? props.sources : [{ label: '实时预览', content: props.content }],
)
const multi = computed(() => props.sources.length > 1)
const perSource = computed(() => sourceList.value.map((source) => parseTemplate(source.content)))

/** 变量 + 它出现在哪几份里（版本对比要一眼看出「这个变量要填进两份」） */
const variables = computed(() => mergeTemplateVariables(sourceList.value.map((source) => source.content)))

/** 暂存范围：按项目隔离，结果区 / 试跑 / 对比共用一份值 */
const storageScope = computed(() => store.activeProjectId ?? 'draft')
const variableNames = computed(() => variables.value.map((item) => item.name).filter(Boolean))

/** 打开时带出上次填过的值：只取当前正文里存在的变量，避免无关旧值干扰 */
const restoredCount = ref(0)
const savedValues = pickVariableValues(loadVariableValues(storageScope.value), variableNames.value)
for (const [name, value] of Object.entries(savedValues)) {
  values[name] = value
  restoredCount.value += 1
}

/** 输入即暂存：关掉弹窗、切走再回来都还在；不做防抖——变量文本量小，写一行 localStorage 足够 */
watch(
  values,
  () => persistVariableValues(storageScope.value, { ...values }, variableNames.value),
  { deep: true },
)

/** 各份的书写问题合并去重：两份里同样的提醒只显示一次 */
const issues = computed(() => {
  const seen = new Set<string>()
  return perSource.value
    .flatMap((parsed) => parsed.issues)
    .filter((issue) => {
      const key = `${issue.id}::${issue.message}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
})

const missing = computed(() => missingVariables(variables.value, values))
const stale = computed(() => staleVariables(variables.value, values))

/** 当前预览第几份；多份时用 tab 切换 */
const activePreview = ref(0)
const previewSource = computed(
  () => sourceList.value[activePreview.value] ?? sourceList.value[0] ?? { label: '', content: '' },
)
const rendered = computed(() => renderTemplate(previewSource.value.content, values))

function variableCountOf(index: number): number {
  return perSource.value[index]?.variables.filter((item) => item.name).length ?? 0
}

/** 变量出现在哪几份（metadata 行用完整标签） */
function sourceLabels(indexes: number[]): string {
  return indexes.map((index) => sourceList.value[index]?.label ?? '?').join('·')
}

/** chip 上只标「两份 / 单份版本号」：空间小，且「填进两份」正是这里要强调的 */
function scopeLabel(indexes: number[]): string {
  return indexes.length === sourceList.value.length ? '两份' : sourceLabels(indexes)
}

function chipTitle(item: MergedTemplateVariable): string {
  if (!item.name) return '占位符里没有变量名'
  if (!multi.value) return item.name
  const scope = item.sources.length === sourceList.value.length
    ? '两份正文都有'
    : `只出现在 ${sourceLabels(item.sources)}`
  return `${item.name} · ${scope} · 共 ${item.count} 处`
}

const countLabel = computed(() =>
  multi.value ? `两份共 ${variables.value.length} 个变量` : `共 ${variables.value.length} 个变量`,
)

/** 左侧当前正在填的变量；只有一个变量时它就是默认项 */
const activeName = ref('')
const activeItem = computed(
  () => variables.value.find((item) => item.name && item.name === activeName.value)
    ?? variables.value.find((item) => item.name)
    ?? null,
)

// 变量增删后保证选中的仍然是存在的变量
watch(
  () => variables.value.map((item) => item.name).join('\u0000'),
  () => {
    if (!activeItem.value) activeName.value = variables.value.find((item) => item.name)?.name ?? ''
    else activeName.value = activeItem.value.name
  },
  { immediate: true },
)

// 版本切换导致份数变化时，预览 tab 不能停在越界的位置
watch(sourceList, (list) => {
  if (activePreview.value >= list.length) activePreview.value = 0
})

/** 任意一份填出内容就允许应用，避免当前预览的那份恰好为空时按钮误禁用 */
const canApply = computed(() =>
  multi.value
    ? sourceList.value.some((source) => renderTemplate(source.content, values).trim())
    : Boolean(rendered.value.trim()),
)

function isActive(name: string): boolean {
  return Boolean(name) && name === activeItem.value?.name
}

function filled(name: string): boolean {
  return Boolean(values[name]?.trim())
}

const copyState = ref('')
const templateNote = ref('')
const isTemplate = computed(() => Boolean(store.activeProject?.isTemplate))

/** 预览复制到剪贴板，失败时给出简短反馈 */
async function copyPreview(): Promise<void> {
  try {
    await navigator.clipboard.writeText(rendered.value)
    copyState.value = '已复制'
  } catch {
    copyState.value = '复制失败'
  }
  window.setTimeout(() => {
    copyState.value = ''
  }, 1500)
}

/** 清空所有已填值，保留变量结构；暂存随之清掉，「已带出」标记也不再成立 */
function clearValues(): void {
  for (const key of Object.keys(values)) delete values[key]
  restoredCount.value = 0
}

/** 清理已从正文里删掉的变量值 */
function dropStale(): void {
  for (const name of stale.value) delete values[name]
}

/** 切换当前项目的模板标记 */
function toggleTemplate(): void {
  const project = store.activeProject
  if (!project) {
    templateNote.value = '先保存当前版本，再标记为模板'
    return
  }
  store.setTemplate(project.id, !project.isTemplate)
  templateNote.value = project.isTemplate ? '已标记为模板，可在广场筛选' : '已取消模板标记'
}

/** 把填好值的正文写回结果区 */
function apply(): void {
  emit('apply', rendered.value, { ...values })
  emit('close')
}

/** 禁用/提示用：还有几个变量没填，点了会原样发送 */
const runHint = computed(() =>
  missing.value.length
    ? `${missing.value.length} 个变量还没填，会按占位符原样发送`
    : '按填好的值渲染并立即开始试跑',
)

/** 填好直接开跑：先交回值，再让调用方发起试跑 */
function applyAndRun(): void {
  emit('applyAndRun', rendered.value, { ...values })
  emit('close')
}
</script>
