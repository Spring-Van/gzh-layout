<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section class="flex h-[min(720px,calc(100vh-3rem))] w-[min(840px,100%)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-white dark:bg-[#111827] shadow-2xl">
      <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-3">
        <div>
          <h2 class="text-sm font-semibold text-text-primary">规则设置</h2>
          <p class="mt-0.5 text-[11px] text-text-muted">
            {{ mode === 'optimize' ? '优化流程规则' : '生成流程规则' }} · 修改只影响本机；默认规则始终保留，可随时恢复
          </p>
        </div>
        <button class="rounded-md p-1 text-text-muted hover:text-text-primary" title="关闭" @click="emit('close')">
          <svg class="h-4 w-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </header>

      <div class="flex shrink-0 flex-wrap gap-1 border-b border-border-subtle px-4 py-2">
        <button
          v-for="rule in visibleRules"
          :key="rule.id"
          class="rounded-md px-2.5 py-1 text-[11px] transition-colors"
          :class="
            activeRule === rule.id
              ? 'bg-cyan-500/10 text-accent'
              : 'text-text-secondary hover:bg-elevated hover:text-text-primary'
          "
          @click="activeRule = rule.id"
        >
          {{ rule.title }}
        </button>
      </div>

      <div class="flex min-h-0 flex-1 flex-col px-4 py-3">
        <p class="mb-1.5 shrink-0 text-[11px] text-text-muted">{{ activeDescription }}</p>
        <p v-if="activeRule === 'generate'" class="mb-1.5 shrink-0 text-[10px] leading-4 text-text-muted">
          可用占位：<code v-pre>{{TEMPLATE}}</code> 段落模板（含 Example）、<code v-pre>{{BRIEF}}</code> 该类型的样板选法与常见错误、<code v-pre>{{SEGMENTS}}</code> 段落名清单；漏写会自动补在末尾。
        </p>
        <!--
          高度必须由 flex 分配：这里上方有 1-2 行说明，textarea 若用 h-full 就是「父高 100% + 说明行」，
          「提示词初稿」这条规则因为多一行占位说明，正好把输入框顶出弹窗底部。
        -->
        <textarea
          v-model="draft[activeRule]"
          class="min-h-0 w-full flex-1 resize-none rounded-lg border border-border-subtle bg-app-bg px-3 py-2 font-mono text-[12px] leading-5 text-text-primary focus:border-cyan-500/50 focus:outline-none"
          spellcheck="false"
        />
      </div>

      <footer class="flex shrink-0 items-center gap-2 border-t border-border-subtle px-5 py-3">
        <p v-if="error" class="text-[11px] text-rose-400">{{ error }}</p>
        <p v-else-if="note" class="min-w-0 truncate text-[11px] text-accent">{{ note }}</p>
        <button
          class="ml-auto rounded-md border border-border-subtle px-2.5 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          title="把当前草稿导出为 JSON 预设"
          @click="exportRules"
        >
          导出预设
        </button>
        <button
          class="rounded-md border border-border-subtle px-2.5 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          title="从 JSON 预设填充草稿，确认后再保存"
          @click="fileInput?.click()"
        >
          导入预设
        </button>
        <input ref="fileInput" type="file" accept="application/json,.json" class="hidden" @change="handleImportRules" />
        <button
          class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          @click="handleReset"
        >
          恢复默认
        </button>
        <button
          class="rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
          @click="handleSave"
        >
          保存规则
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 规则设置：按生成/优化模式展示相关规则，generate 规则支持 {{TEMPLATE}} / {{BRIEF}} / {{SEGMENTS}} 占位 */
import { computed, reactive, ref } from 'vue'
import { usePromptStudioStore } from '@/stores/promptStudio'
import { DEFAULT_RULES, PROMPT_RULES } from '../rules'
import type { PromptRuleSettings } from '../types'

const props = defineProps<{ mode: 'generate' | 'optimize' }>()
const emit = defineEmits<{ close: [] }>()

/**
 * 生成与优化只展示各自会用到的规则，避免在无关规则里改来改去。
 * AI 评分（review）两种模式都用同一个入口和同一份规则，所以两边都要露出。
 */
const visibleRules = computed(() =>
  props.mode === 'optimize'
    ? PROMPT_RULES.filter(rule => rule.id === 'system' || rule.id === 'optimize' || rule.id === 'review')
    : PROMPT_RULES.filter(rule => rule.id !== 'optimize'),
)

const store = usePromptStudioStore()
const activeRule = ref<keyof PromptRuleSettings>(props.mode === 'optimize' ? 'optimize' : 'guidance')
const draft = reactive<PromptRuleSettings>({ ...store.rules })
const error = ref('')
const note = ref('')
const fileInput = ref<HTMLInputElement | null>(null)

/** 导出当前草稿为可分享的规则预设 */
function exportRules(): void {
  const payload = { version: 1, exportedAt: Date.now(), rules: { ...draft } }
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = `prompt-rules-${new Date().toISOString().slice(0, 10)}.json`
  document.body.append(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
  note.value = '预设已导出'
}

/** 只读取已知规则的文本字段，未知字段忽略，避免导入脏数据 */
async function handleImportRules(event: Event): Promise<void> {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const parsed: unknown = JSON.parse(await file.text())
    const raw = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    const rules = raw?.rules && typeof raw.rules === 'object' ? (raw.rules as Record<string, unknown>) : null
    if (!rules) {
      error.value = '导入失败：文件里没有 rules'
      note.value = ''
      return
    }
    let applied = 0
    for (const rule of PROMPT_RULES) {
      const value = rules[rule.id]
      if (typeof value === 'string' && value.trim()) {
        draft[rule.id] = value
        applied += 1
      }
    }
    if (!applied) {
      error.value = '导入失败：没有可识别的规则'
      note.value = ''
      return
    }
    error.value = ''
    note.value = `已载入 ${applied} 条规则，确认后点「保存规则」`
  } catch {
    error.value = '导入失败：JSON 解析错误'
    note.value = ''
  }
}

const activeDescription = computed(
  () => visibleRules.value.find(rule => rule.id === activeRule.value)?.description ?? '',
)

/** 校验当前模式下可见的规则非空后整体保存 */
function handleSave(): void {
  const emptyKey = visibleRules.value.find(rule => !draft[rule.id]?.trim())
  if (emptyKey) {
    error.value = `「${emptyKey.title}」不能为空`
    activeRule.value = emptyKey.id
    return
  }
  store.saveRules({ ...draft })
  emit('close')
}

/** 只重置草稿，点保存后才真正落盘 */
function handleReset(): void {
  Object.assign(draft, DEFAULT_RULES)
  error.value = ''
  note.value = '已恢复默认规则，保存后生效'
}
</script>
