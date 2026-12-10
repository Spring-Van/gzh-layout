<template>
  <Teleport to="body">
    <div
      v-if="visible"
      class="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 p-4"
      @click.self="close"
    >
      <section class="flex h-[min(86vh,760px)] w-[min(960px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
        <header class="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
          <div class="min-w-0">
            <h2 class="text-base font-semibold text-text-primary">编辑默认提示词 · {{ typeLabel }}</h2>
            <p class="mt-1 text-xs leading-5 text-text-secondary">
              保存后，「填入推荐模板」与「新建模板（填入推荐内容）」都会使用这份内容。只影响本机，可随时恢复出厂默认。
            </p>
          </div>
          <button
            type="button"
            title="关闭"
            class="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
            @click="close"
          >
            <X :size="18" />
          </button>
        </header>

        <div class="flex min-h-0 flex-1 flex-col gap-3 px-5 py-4">
          <label class="block text-xs text-text-secondary">
            <span class="mb-1.5 block">模板名称</span>
            <input
              v-model="name"
              type="text"
              class="w-full rounded-md border border-border-subtle bg-input-bg px-3 py-1.5 text-xs text-text-primary outline-none focus:border-cyan-500/50"
              placeholder="例如：长篇章节漫画剧本"
            />
          </label>
          <label class="block text-xs text-text-secondary">
            <span class="mb-1.5 block">模板描述</span>
            <input
              v-model="description"
              type="text"
              class="w-full rounded-md border border-border-subtle bg-input-bg px-3 py-1.5 text-xs text-text-primary outline-none focus:border-cyan-500/50"
              placeholder="一句话说明这个模板的用途"
            />
          </label>

          <label class="flex min-h-0 flex-1 flex-col text-xs text-text-secondary">
            <span class="mb-1.5 flex shrink-0 items-center justify-between gap-3">
              <span>默认提示词内容</span>
              <span class="flex items-center gap-3 text-[11px]">
                <span v-if="isOverridden" class="text-amber-500">当前为自定义版本</span>
                <span v-else class="text-text-muted">当前为出厂默认</span>
              </span>
            </span>
            <textarea
              v-model="content"
              class="custom-scrollbar min-h-0 w-full flex-1 resize-none rounded-md border border-border-subtle bg-app-bg p-3 font-mono text-xs leading-6 text-text-primary outline-none focus:border-cyan-500/50"
              spellcheck="false"
              aria-label="默认提示词内容"
            />
          </label>
        </div>

        <footer class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
          <button
            v-if="isOverridden"
            type="button"
            class="rounded-md border border-amber-500/40 px-3 py-1.5 text-xs text-amber-600 transition-colors hover:bg-amber-500/10 dark:text-amber-300"
            @click="restore"
          >
            恢复出厂默认
          </button>
          <span v-else class="text-[11px] text-text-muted">出厂默认来自代码内置版本</span>
          <div class="flex shrink-0 items-center gap-2">
            <button
              type="button"
              class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
              @click="close"
            >
              取消
            </button>
            <button
              type="button"
              class="rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white hover:opacity-90 disabled:opacity-40"
              :disabled="!content.trim()"
              @click="save"
            >
              保存默认
            </button>
          </div>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import type { TemplateType } from '@comic/types'
import { templateTypeLabel } from '@comic/services/templateTypeMeta'
import { usePromptDefaultsStore } from '../../../stores/promptDefaults'

const props = defineProps<{
  visible: boolean
  type: TemplateType
}>()

const emit = defineEmits<{
  (e: 'close'): void
  (e: 'saved'): void
}>()

const store = usePromptDefaultsStore()
const name = ref('')
const description = ref('')
const content = ref('')

const typeLabel = computed(() => templateTypeLabel(props.type))
const isOverridden = computed(() => store.isOverridden(props.type))

/** 打开时载入当前生效的默认（有自定义就显示自定义，否则显示出厂默认）。 */
function fill() {
  const current = store.effective(props.type)
  name.value = current?.name ?? ''
  description.value = current?.description ?? ''
  content.value = current?.content ?? ''
}

watch(
  () => [props.visible, props.type] as const,
  ([visible]) => {
    if (visible) fill()
  },
  { immediate: true },
)

function save() {
  if (!content.value.trim()) return
  store.save(props.type, { name: name.value, description: description.value, content: content.value })
  emit('saved')
  emit('close')
}

function restore() {
  store.reset(props.type)
  fill()
  emit('saved')
}

function close() {
  emit('close')
}
</script>
