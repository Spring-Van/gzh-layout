<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section
      class="flex h-[min(680px,calc(100vh-3rem))] w-[min(760px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl"
    >
      <header class="flex shrink-0 items-start justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">变量与预览</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            识别正文里的 {{ VARIABLE_EXAMPLE }}；填值只影响预览，点「应用到正文」才替换原文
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
            <span class="text-[10px] text-text-muted">共 {{ parsed.variables.length }} 个变量</span>
            <span v-if="missing.length" class="text-[10px] text-amber-400">未填 {{ missing.length }}</span>
            <button
              v-if="parsed.variables.length"
              class="ml-auto rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted hover:text-text-primary"
              @click="clearValues"
            >
              清空
            </button>
          </div>

          <div class="min-h-0 flex-1 space-y-2 overflow-y-auto p-3">
            <p v-if="!parsed.variables.length" class="py-10 text-center text-[11px] text-text-muted">
              正文里没有 {{ VARIABLE_EXAMPLE }}。在提示词里写上占位符后，这里会出现填写表单。
            </p>
            <label v-for="(item, index) in parsed.variables" :key="item.name || `empty-${index}`" class="block">
              <span class="mb-1 flex items-center gap-1.5 text-[10px] text-text-secondary">
                <code class="rounded bg-input-bg px-1 py-0.5 font-mono text-[10px] text-accent">
                  {{ item.name || '（空名）' }}
                </code>
                <span v-if="item.count > 1" class="text-text-muted">×{{ item.count }}</span>
              </span>
              <input
                v-if="item.name"
                v-model="values[item.name]"
                class="w-full rounded-md border border-border-subtle bg-input-bg px-2 py-1 text-[11px] text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
                :placeholder="`填写 ${item.name}`"
              />
            </label>

            <div v-if="stale.length" class="rounded-md border border-amber-500/30 bg-amber-500/5 px-2 py-1.5">
              <p class="mb-1 text-[10px] text-amber-400">这些值已不在正文里：{{ stale.join('、') }}</p>
              <button class="text-[10px] text-text-muted underline hover:text-text-primary" @click="dropStale">
                清理失效值
              </button>
            </div>

            <ul v-if="parsed.issues.length" class="space-y-1 pt-1">
              <li
                v-for="issue in parsed.issues"
                :key="issue.id"
                class="text-[10px]"
                :class="issue.level === 'warn' ? 'text-amber-400' : 'text-text-muted'"
                :title="issue.hint"
              >
                · {{ issue.message }}
              </li>
            </ul>
          </div>
        </div>

        <!-- 右：实时预览 -->
        <div class="flex min-h-0 flex-col">
          <div class="flex shrink-0 items-center gap-2 border-b border-border-subtle px-3 py-1.5">
            <span class="text-[10px] text-text-muted">实时预览</span>
            <span v-if="missing.length" class="text-[10px] text-amber-400">未填变量会保留原占位符</span>
            <button
              class="ml-auto rounded-md border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-muted hover:text-text-primary"
              @click="copyPreview"
            >
              {{ copyState || '复制' }}
            </button>
          </div>
          <pre
            class="min-h-0 flex-1 overflow-y-auto whitespace-pre-wrap bg-app-bg px-3 py-2 font-mono text-[11px] leading-5 text-text-primary"
          >{{ rendered }}</pre>
        </div>
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <button
          class="rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary disabled:opacity-40"
          :disabled="!store.activeProject || !parsed.variables.length"
          :title="store.activeProject ? '' : '先保存当前版本，再标记为模板'"
          @click="toggleTemplate"
        >
          {{ isTemplate ? '取消模板标记' : '保存为模板' }}
        </button>
        <span v-if="templateNote" class="min-w-0 flex-1 truncate text-[10px] text-text-muted">{{ templateNote }}</span>
        <button
          class="ml-auto rounded-md border border-border-subtle px-3 py-1 text-[11px] text-text-secondary hover:text-text-primary"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          class="rounded-md bg-accent-gradient px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90 disabled:opacity-40"
          :disabled="!rendered.trim()"
          @click="apply"
        >
          应用到正文
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/**
 * 变量弹窗：识别 {{变量}}、填写、实时预览、应用回正文，并把当前项目标记为模板。
 * 变量值只保存在弹窗内，不落盘，避免把测试数据写进提示词。
 */
import { computed, reactive, ref } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import {
  missingVariables,
  parseTemplate,
  renderTemplate,
  staleVariables,
} from '../services/promptTemplate'

const props = defineProps<{ content: string }>()

const emit = defineEmits<{
  close: []
  /** 把渲染后的正文交回结果区 */
  apply: [text: string]
}>()

/** 文案里展示占位符示例，避免模板里写嵌套花括号 */
const VARIABLE_EXAMPLE = '{{变量}}'

const store = usePromptStudioStore()
const values = reactive<Record<string, string>>({})

const parsed = computed(() => parseTemplate(props.content))
const missing = computed(() => missingVariables(parsed.value.variables, values))
const stale = computed(() => staleVariables(parsed.value.variables, values))
const rendered = computed(() => renderTemplate(props.content, values))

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

/** 清空所有已填值，保留变量结构 */
function clearValues(): void {
  for (const key of Object.keys(values)) delete values[key]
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
  emit('apply', rendered.value)
  emit('close')
}
</script>
