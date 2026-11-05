<template>
  <div class="fixed inset-0 z-50 flex items-center justify-center bg-black/50 px-4">
    <section class="w-[min(520px,100%)] rounded-xl border border-border-subtle bg-white dark:bg-[#111827] p-4 shadow-2xl">
      <header class="mb-2">
        <h2 class="text-sm font-semibold text-text-primary">重新生成「{{ label }}」</h2>
        <p class="mt-1 text-[11px] leading-5 text-text-muted">
          会按你的意见重跑当前阶段，并依次更新后续阶段；后续已有内容会被覆盖。
        </p>
      </header>

      <textarea
        ref="inputRef"
        v-model="feedback"
        rows="5"
        class="w-full resize-none rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-xs leading-5 text-text-primary placeholder-text-muted focus:border-cyan-500/50 focus:outline-none"
        placeholder="例如：语气再克制一些，补充失败场景的处理方式，控制在 800 字以内。Enter 提交，Shift + Enter 换行。"
        @keydown="handleKeydown"
      />

      <p v-if="error" class="mt-1 text-[11px] text-rose-400">{{ error }}</p>

      <footer class="mt-3 flex items-center justify-end gap-2">
        <button
          class="rounded-md border border-border-subtle px-3 py-1.5 text-xs text-text-secondary transition-colors hover:text-text-primary"
          @click="emit('close')"
        >
          取消
        </button>
        <button
          class="rounded-md bg-accent-gradient px-4 py-1.5 text-xs font-medium text-white transition-opacity hover:opacity-90"
          @click="handleSubmit"
        >
          开始重新生成
        </button>
      </footer>
    </section>
  </div>
</template>

<script setup lang="ts">
/** 阶段反馈弹窗：收集修改意见后交给生成面板，只重跑当前阶段及下游 */
import { onMounted, ref } from 'vue'

defineProps<{ label: string }>()

const emit = defineEmits<{
  close: []
  submit: [feedback: string]
}>()

const inputRef = ref<HTMLTextAreaElement | null>(null)
const feedback = ref('')
const error = ref('')

onMounted(() => inputRef.value?.focus())

/** 键位与主输入框一致：Enter 提交，Shift + Enter 换行；输入法组词中的 Enter 是选词 */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return
  event.preventDefault()
  handleSubmit()
}

/** 提交前做一次非空校验，避免空反馈触发无意义的重跑 */
function handleSubmit(): void {
  const text = feedback.value.trim()
  if (!text) {
    error.value = '请先写下希望怎么改'
    return
  }
  emit('submit', text)
  emit('close')
}
</script>
