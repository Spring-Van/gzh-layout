<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm p-4"
      @click.self="close"
    >
      <div class="w-[460px] max-w-full bg-surface border border-border-subtle rounded-xl shadow-2xl overflow-hidden">
        <!-- 头部 -->
        <div class="flex items-center justify-between px-5 py-3 border-b border-border-subtle">
          <div>
            <h3 class="text-base font-semibold text-text-primary">设置图像尺寸</h3>
            <p class="text-[11px] text-text-muted mt-0.5">当前：{{ store.requestedSize.label }}</p>
          </div>
          <button
            class="p-1.5 rounded-lg text-text-secondary hover:text-text-primary hover:bg-elevated transition-colors"
            @click="close"
          >
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12" />
            </svg>
          </button>
        </div>

        <div class="p-5 space-y-4">
          <!-- 模式切换 -->
          <div class="grid grid-cols-3 gap-1 p-1 rounded-lg bg-input-bg border border-border-subtle">
            <button
              v-for="mode in modes"
              :key="mode.value"
              class="py-2 rounded-md text-xs font-medium transition-colors"
              :class="draftMode === mode.value ? 'bg-surface text-accent shadow-sm' : 'text-text-secondary hover:text-text-primary'"
              @click="draftMode = mode.value"
            >
              {{ mode.label }}
            </button>
          </div>

          <!-- 基准分辨率 -->
          <div>
            <label class="block text-xs text-text-secondary mb-2">基准分辨率</label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="preset in presetOptions"
                :key="preset"
                class="py-2 rounded-lg text-sm font-medium border transition-colors"
                :class="
                  draftPreset === preset
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-accent'
                    : 'border-border-subtle bg-input-bg text-text-secondary hover:border-border-default hover:text-text-primary'
                "
                @click="draftPreset = preset"
              >
                {{ preset }}
              </button>
            </div>
          </div>

          <!-- 图像比例 -->
          <div v-if="draftMode === 'ratio'">
            <label class="block text-xs text-text-secondary mb-2">图像比例</label>
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="ratio in ratioOptions"
                :key="ratio"
                class="flex flex-col items-center justify-center gap-1.5 py-2.5 rounded-lg border transition-colors"
                :class="
                  draftRatio === ratio
                    ? 'border-cyan-500/50 bg-cyan-500/10 text-accent'
                    : 'border-border-subtle bg-input-bg text-text-secondary hover:border-border-default hover:text-text-primary'
                "
                @click="draftRatio = ratio"
              >
                <span class="flex items-center justify-center w-6 h-6">
                  <span
                    class="rounded-[2px] border"
                    :class="draftRatio === ratio ? 'border-cyan-400' : 'border-current opacity-70'"
                    :style="shapeStyle(ratio)"
                  />
                </span>
                <span class="text-[11px] leading-none">{{ ratio }}</span>
              </button>
            </div>
            <!-- 自定义比例：输入合法后立即生效 -->
            <div class="flex items-center gap-2 mt-2">
              <span class="text-xs text-text-muted shrink-0">自定义比例</span>
              <input
                v-model="ratioInput"
                type="text"
                class="flex-1 min-w-0 bg-input-bg border border-border-subtle rounded-lg px-3 py-1.5 text-xs text-text-primary placeholder-text-muted focus:outline-none focus:border-cyan-500/50 transition-colors"
                placeholder="例如 5:4"
                @change="applyCustomRatio"
              />
              <span v-if="ratioInput && !ratioValid" class="text-[11px] text-amber-400 shrink-0">格式应为 W:H</span>
            </div>
          </div>

          <!-- 自定义宽高 -->
          <div v-if="draftMode === 'custom'">
            <label class="block text-xs text-text-secondary mb-2">自定义宽高（自动对齐 16 的倍数）</label>
            <div class="flex items-center gap-2">
              <input
                v-model.number="draftWidth"
                type="number"
                min="64"
                step="16"
                class="flex-1 min-w-0 bg-input-bg border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-cyan-500/50 transition-colors"
              />
              <span class="text-text-muted text-sm">×</span>
              <input
                v-model.number="draftHeight"
                type="number"
                min="64"
                step="16"
                class="flex-1 min-w-0 bg-input-bg border border-border-subtle rounded-lg px-3 py-2 text-sm text-text-primary focus:outline-none focus:border-cyan-500/50 transition-colors"
              />
            </div>
            <p
              v-if="draftResolved.normalized"
              class="mt-1.5 text-[11px] leading-4 text-amber-400"
            >
              {{ draftResolved.note }}
            </p>
            <p class="mt-1.5 text-[11px] leading-4 text-text-muted">
              宽高需为 16 的倍数；最长边 ≤ 3840；比例 ≤ 3:1；总像素 65.5 万–829 万
            </p>
          </div>
        </div>

        <!-- 底部 -->
        <div class="px-5 py-3 border-t border-border-subtle flex items-center justify-between gap-3">
          <div class="min-w-0">
            <p class="text-[11px] text-text-muted">将使用</p>
            <p class="text-sm font-semibold text-text-primary truncate">{{ draftResolved.label }}</p>
          </div>
          <div class="flex items-center gap-2 shrink-0">
            <button
              class="px-4 py-2 rounded-lg text-sm text-text-secondary border border-border-subtle hover:bg-elevated transition-colors"
              @click="close"
            >
              取消
            </button>
            <button
              class="px-4 py-2 rounded-lg text-sm font-medium text-white bg-accent-gradient hover:opacity-90 transition-opacity"
              @click="confirm"
            >
              确定
            </button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useImageStudioStore } from '@/stores/imageStudio'
import { DEFAULT_PRESETS, DEFAULT_RATIOS, parseOptionList, parseRatio, resolveSize } from '@/shared/image/sizeMath'
import type { SizeMode } from '@/shared/image/sizeMath'

defineOptions({ name: 'SizeSettingsDialog' })

const props = defineProps<{ open: boolean }>()
const emit = defineEmits<{ 'update:open': [boolean] }>()

const store = useImageStudioStore()

const modes: Array<{ value: SizeMode; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'ratio', label: '按比例' },
  { value: 'custom', label: '自定义宽高' },
]

const draftMode = ref<SizeMode>('ratio')
const draftPreset = ref('2K')
const draftRatio = ref('1:1')
const draftWidth = ref(1440)
const draftHeight = ref(2160)
const ratioInput = ref('')

/** 模型配置里可用的分辨率；没有配置就用 1K/2K/4K */
const presetOptions = computed(() => {
  const configured = parseOptionList(store.currentModel?.resolutions)
  const presets = configured.filter(item => /^(1k|2k|4k)$/i.test(item))
  return presets.length > 0 ? presets : DEFAULT_PRESETS
})

/** 模型配置里可用的比例；没有配置就用参考项目的 8 个比例 */
const ratioOptions = computed(() => {
  const configured = parseOptionList(store.currentModel?.aspectRatios).filter(item => /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(item))
  return configured.length > 0 ? configured : DEFAULT_RATIOS
})

const ratioValid = computed(() => /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(ratioInput.value.trim()))

/** 弹窗里的实时尺寸预览 */
const draftResolved = computed(() =>
  resolveSize({
    mode: draftMode.value,
    preset: draftPreset.value,
    ratio: draftRatio.value,
    customWidth: draftWidth.value,
    customHeight: draftHeight.value,
  })
)

/** 比例卡片里的小矩形预览 */
const shapeStyle = (ratio: string) => {
  const { rw, rh } = parseRatio(ratio)
  const max = 24
  const width = rw >= rh ? max : Math.round((max * rw) / rh)
  const height = rh >= rw ? max : Math.round((max * rh) / rw)
  return { width: `${width}px`, height: `${height}px` }
}

/** 打开时把 store 里的当前值同步到草稿 */
const syncFromStore = () => {
  draftMode.value = store.sizeMode
  draftPreset.value = store.resolution || presetOptions.value[0] || '2K'
  draftRatio.value = store.aspectRatio || ratioOptions.value[0] || '1:1'
  draftWidth.value = store.customWidth
  draftHeight.value = store.customHeight
  ratioInput.value = draftRatio.value
}

watch(
  () => props.open,
  open => {
    if (open) syncFromStore()
  },
  { immediate: true }
)

/** 自定义比例输入合法时才更新草稿 */
const applyCustomRatio = () => {
  const value = ratioInput.value.trim()
  if (!ratioValid.value) return
  draftRatio.value = value
}

const close = () => emit('update:open', false)

/** 确认后一次性写回 store，取消则保持原值 */
const confirm = () => {
  store.sizeMode = draftMode.value
  if (draftPreset.value) store.resolution = draftPreset.value
  store.aspectRatio = draftRatio.value
  store.customWidth = Math.max(64, Math.round(Number(draftWidth.value) || 0))
  store.customHeight = Math.max(64, Math.round(Number(draftHeight.value) || 0))
  emit('update:open', false)
}
</script>
