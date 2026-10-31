<template>
  <div class="h-full flex flex-col overflow-hidden relative bg-app-bg">
    <!-- 主内容区：左右分栏 -->
    <main class="flex-1 flex overflow-hidden">
      <!-- 左侧面板：参数设置 -->
      <div class="w-[380px] shrink-0 border-r border-border-subtle bg-surface overflow-hidden flex flex-col">
        <LeftPanel @generate="handleGenerate" />
      </div>

      <!-- 右侧面板：预览 + 历史 -->
      <div class="flex-1 overflow-hidden flex flex-col bg-app-bg">
        <RightPanel
          @select-history="handleSelectHistory"
          @open-gallery="$router.push('/gallery')"
        />
      </div>
    </main>

    <!-- 底部浮层：错误（红）与软提示（琥珀）同一列堆叠，互不遮挡 -->
    <div class="fixed bottom-6 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2">
      <div
        v-if="errorMessage"
        class="flex items-center gap-2 rounded-xl bg-red-500/90 px-5 py-2.5 text-sm text-white shadow-lg backdrop-blur-sm animate-fade-in"
      >
        <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        {{ errorMessage }}
        <button class="ml-2 text-white/70 hover:text-white" @click="errorMessage = ''">
          <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>

      <!-- 生图成功但结论可能不可靠（兼容模式下参考图是否被网关识别）→ 只提醒，不拦 -->
      <div
        v-if="store.warning"
        class="flex max-w-[560px] items-start gap-2 rounded-xl border border-amber-500/40 bg-elevated px-4 py-2.5 text-xs leading-5 text-text-primary shadow-lg backdrop-blur-sm animate-fade-in"
      >
        <svg class="mt-0.5 w-4 h-4 shrink-0 text-amber-400" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 001.71 3h16.94a2 2 0 001.71-3L13.71 3.86a2 2 0 00-3.42 0z" />
        </svg>
        <span class="flex-1">{{ store.warning }}</span>
        <button class="shrink-0 text-text-tertiary hover:text-text-primary" @click="store.warning = ''">
          <svg class="w-3.5 h-3.5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
          </svg>
        </button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
defineOptions({ name: 'ImageStudioView' });
import { ref, onMounted, watch, onBeforeUnmount } from 'vue'
import { useImageStudioStore } from '@/stores/imageStudio'
import LeftPanel from '@/components/image-studio/LeftPanel.vue'
import RightPanel from '@/components/image-studio/RightPanel.vue'
import type { GeneratedImage } from '@/stores/imageStudio'

const store = useImageStudioStore()
const errorMessage = ref('')

/** 软提示自动收起：文案偏长，给足 10 秒读完，也可以手动关 */
let warningTimer: ReturnType<typeof setTimeout> | null = null
watch(
  () => store.warning,
  (text) => {
    if (warningTimer) clearTimeout(warningTimer)
    warningTimer = null
    if (!text) return
    warningTimer = setTimeout(() => { store.warning = '' }, 10_000)
  }
)
onBeforeUnmount(() => {
  if (warningTimer) clearTimeout(warningTimer)
})

const handleGenerate = async () => {
  errorMessage.value = ''
  try {
    await store.generate()
  } catch (err) {
    errorMessage.value = err instanceof Error ? err.message : '生成失败，请重试'
  }
}

const handleSelectHistory = (image: GeneratedImage) => {
  store.selectFromHistory(image)
}

onMounted(async () => {
  await Promise.all([store.loadModels(), store.loadHistory()])
  store.selectLatest()
})
</script>

<style scoped>
@keyframes fade-in {
  from { opacity: 0; transform: translateX(-50%) translateY(10px); }
  to { opacity: 1; transform: translateX(-50%) translateY(0); }
}
.animate-fade-in {
  animation: fade-in 0.3s ease-out;
}
</style>
