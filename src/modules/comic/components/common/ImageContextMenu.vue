<template>
  <Teleport to="body">
    <div v-if="visible" class="fixed inset-0 z-[300]" @click="close" @contextmenu.prevent="close">
      <div
        class="absolute w-36 rounded-lg border border-border-subtle bg-surface p-1 shadow-xl"
        :style="{ left: `${x}px`, top: `${y}px` }"
        @click.stop
      >
        <button type="button" class="image-menu-action" @click="trigger('copy')">
          <Copy :size="15" />复制
        </button>
        <div class="my-1 h-px bg-border-subtle" />
        <button type="button" class="image-menu-action" @click="trigger('download')">
          <Download :size="15" />下载
        </button>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 图片右键菜单：复制到剪贴板 / 下载。
 *
 * 生成图缩略图（`PanelPreview`）与两个大图预览弹窗共用同一份视觉与交互，
 * 定位由 `useImageContextMenu` 负责（已做视口边界收敛，不会弹出屏幕外）。
 */
import { Copy, Download } from 'lucide-vue-next'

defineProps<{
  visible: boolean
  x: number
  y: number
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'copy'): void
  (e: 'download'): void
}>()

function close() {
  emit('update:visible', false)
}

function trigger(action: 'copy' | 'download') {
  if (action === 'copy') emit('copy')
  else emit('download')
  close()
}
</script>

<style scoped>
.image-menu-action {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 0.5rem;
  border-radius: 0.375rem;
  padding: 0.5rem 0.625rem;
  text-align: left;
  font-size: 0.75rem;
  color: var(--text-secondary);
  transition: color 0.15s ease, background-color 0.15s ease;
}
.image-menu-action:hover {
  background: var(--bg-elevated);
  color: var(--text-primary);
}
</style>
