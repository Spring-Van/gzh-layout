<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        @click.self="close"
      >
        <section class="flex max-h-[86vh] w-[min(760px,94vw)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl shadow-black/40 dark:bg-slate-800">
          <header class="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
            <div class="min-w-0">
              <h2 class="text-sm font-semibold text-text-primary">资产说明</h2>
              <p class="mt-1 text-[11px] leading-4 text-text-muted">
                画面描述提示词里「本章资产」列表之后的那几段说明，原样显示。逐镜与整章共用这一份文案。
              </p>
            </div>
            <button
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
              @click="close"
            ><X :size="15" /></button>
          </header>

          <div class="custom-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-5 py-4">
            <textarea
              v-model="draft"
              class="custom-scrollbar min-h-[220px] w-full flex-1 resize-y rounded-md border border-border-subtle bg-app-bg p-3 font-mono text-xs leading-6 text-text-primary outline-none focus:border-cyan-500/50"
              aria-label="资产说明"
            />
            <div class="rounded-md border border-border-subtle bg-app-bg px-3 py-2.5 text-[11px] leading-5 text-text-muted">
              <p>这段会原样接在「本章资产」列表之后，写什么就显示什么，逐镜与整章共用。</p>
              <p class="mt-1">逐镜推导时若本镜已有绑定的视觉状态，程序会在这段之前自动加一句「按该状态的外观画」，不需要写在这里。清空整个输入框等于恢复默认文案。</p>
            </div>
          </div>

          <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
            <button class="secondary-button h-9 px-3 text-xs" @click="resetToDefault">恢复默认文案</button>
            <div class="flex items-center gap-3">
              <button class="secondary-button h-9 px-3 text-xs" @click="close">取消</button>
              <button class="primary-button h-9 px-4 text-xs" @click="save">保存</button>
            </div>
          </footer>
        </section>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 资产说明编辑器。
 *
 * 默认文案在 `panelPromptService.DEFAULT_ASSET_ROSTER_NOTES`（纯文本，无占位符）；
 * 这里只负责编辑与回写，渲染逻辑全在服务层（预览会随保存自动刷新）。
 */
import { ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { DEFAULT_ASSET_ROSTER_NOTES } from '@comic/services/panelPromptService'

const props = defineProps<{
  modelValue: boolean
  /** 当前项目已保存的文案（空串 = 用默认）。 */
  value?: string
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  /** 保存（空串表示恢复默认）。 */
  (e: 'save', value: string): void
}>()

const draft = ref('')

watch(
  () => props.modelValue,
  (visible) => {
    if (visible) draft.value = props.value?.trim() ? props.value : DEFAULT_ASSET_ROSTER_NOTES
  },
)

function resetToDefault() {
  draft.value = DEFAULT_ASSET_ROSTER_NOTES
}

function save() {
  // 与默认文案一模一样 = 视为「没改」，存空串，后续默认文案调整能自动跟上
  emit('save', draft.value.trim() === DEFAULT_ASSET_ROSTER_NOTES.trim() ? '' : draft.value)
  close()
}

function close() {
  emit('update:modelValue', false)
}
</script>
