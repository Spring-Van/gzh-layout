<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[80] flex items-center justify-center bg-black/50 px-4"
      @click.self="emit('cancel')"
    >
      <div class="w-[340px] max-w-full rounded border border-border-subtle bg-surface p-4 shadow-xl">
        <h3 class="text-[13px] font-semibold text-text-primary">{{ title }}</h3>
        <p class="mt-2 text-[12px] leading-5 text-text-secondary">{{ content }}</p>
        <div class="mt-4 flex items-center justify-end gap-2">
          <button
            class="rounded border border-border-subtle px-3 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary"
            @click="emit('cancel')"
          >
            {{ cancelText }}
          </button>
          <button
            class="rounded bg-rose-600 px-3 py-1 text-[11px] font-medium text-white transition-opacity hover:opacity-90"
            @click="emit('confirm')"
          >
            {{ confirmText }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 工作台内确认弹窗。
 *
 * 为什么不用 `window.confirm`：Electron 里它是**同步阻塞的原生对话框**，
 * 关闭后 renderer 窗口不会自动取回键盘焦点 —— 表现为「删完会话后所有输入框都打不了字，
 * 切到别的应用再切回来就恢复正常」。应用内弹窗没有这个问题。
 */
withDefaults(
  defineProps<{
    open: boolean
    title: string
    content: string
    confirmText?: string
    cancelText?: string
  }>(),
  { confirmText: '确认', cancelText: '取消' },
)

const emit = defineEmits<{
  confirm: []
  cancel: []
}>()
</script>
