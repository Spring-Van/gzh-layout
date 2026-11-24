<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[140] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
      @click.self="close"
    >
      <div class="w-[460px] max-w-full overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl">
        <div class="flex items-center justify-between border-b border-border-subtle px-5 py-3">
          <div>
            <h3 class="text-base font-semibold text-text-primary">设置图像尺寸</h3>
            <p class="mt-0.5 text-[11px] text-text-muted">当前：{{ resolved.label }}</p>
          </div>
          <button class="rounded-lg p-1.5 text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary" @click="close">
            <X :size="18" />
          </button>
        </div>

        <div class="space-y-4 p-5">
          <!-- 模式切换 -->
          <div class="grid grid-cols-3 gap-1 rounded-lg border border-border-subtle bg-input-bg p-1">
            <button
              v-for="mode in MODES"
              :key="mode.value"
              class="rounded-md py-2 text-xs font-medium transition-colors"
              :class="draftMode === mode.value ? 'bg-surface text-cyan-400 shadow-sm' : 'text-text-secondary hover:text-text-primary'"
              @click="draftMode = mode.value"
            >{{ mode.label }}</button>
          </div>

          <!-- 基准分辨率 -->
          <div>
            <label class="mb-2 block text-xs text-text-secondary">基准分辨率</label>
            <div class="grid grid-cols-3 gap-2">
              <button
                v-for="preset in presetOptions"
                :key="preset"
                class="rounded-lg border py-2 text-sm font-medium transition-colors"
                :class="draftPreset === preset
                  ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-400'
                  : 'border-border-subtle bg-input-bg text-text-secondary hover:border-border-default hover:text-text-primary'"
                @click="draftPreset = preset"
              >{{ preset }}</button>
            </div>
          </div>

          <!-- 图像比例 -->
          <div v-if="draftMode === 'ratio'">
            <label class="mb-2 block text-xs text-text-secondary">图像比例</label>
            <div class="grid grid-cols-4 gap-2">
              <button
                v-for="ratio in ratioOptions"
                :key="ratio"
                class="flex flex-col items-center justify-center gap-1.5 rounded-lg border py-2.5 transition-colors"
                :class="draftRatio === ratio
                  ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-400'
                  : 'border-border-subtle bg-input-bg text-text-secondary hover:border-border-default hover:text-text-primary'"
                @click="draftRatio = ratio"
              >
                <span class="flex h-6 w-6 items-center justify-center">
                  <span
                    class="rounded-[2px] border"
                    :class="draftRatio === ratio ? 'border-cyan-400' : 'border-current opacity-70'"
                    :style="shapeStyle(ratio)"
                  />
                </span>
                <span class="text-[11px] leading-none">{{ ratio }}</span>
              </button>
            </div>
            <div class="mt-2 flex items-center gap-2">
              <span class="shrink-0 text-xs text-text-muted">自定义比例</span>
              <input
                v-model="ratioInput"
                type="text"
                class="min-w-0 flex-1 rounded-lg border border-border-subtle bg-input-bg px-3 py-1.5 text-xs text-text-primary transition-colors placeholder:text-text-muted focus:border-cyan-500/50 focus:outline-none"
                placeholder="例如 5:4"
                @change="applyCustomRatio"
              />
              <span v-if="ratioInput && !ratioValid" class="shrink-0 text-[11px] text-amber-400">格式应为 W:H</span>
            </div>
          </div>

          <!-- 自定义宽高 -->
          <div v-if="draftMode === 'custom'">
            <label class="mb-2 block text-xs text-text-secondary">自定义宽高（自动对齐 16 的倍数）</label>
            <div class="flex items-center gap-2">
              <input
                v-model.number="draftWidth"
                type="number"
                min="64"
                step="16"
                class="min-w-0 flex-1 rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm text-text-primary focus:border-cyan-500/50 focus:outline-none"
              />
              <span class="text-sm text-text-muted">×</span>
              <input
                v-model.number="draftHeight"
                type="number"
                min="64"
                step="16"
                class="min-w-0 flex-1 rounded-lg border border-border-subtle bg-input-bg px-3 py-2 text-sm text-text-primary focus:border-cyan-500/50 focus:outline-none"
              />
            </div>
            <p v-if="resolved.normalized" class="mt-1.5 text-[11px] leading-4 text-amber-400">{{ resolved.note }}</p>
            <p class="mt-1.5 text-[11px] leading-4 text-text-muted">
              宽高需为 16 的倍数；最长边 ≤ 3840；比例 ≤ 3:1；总像素 65.5 万–829 万
            </p>
          </div>
        </div>

        <div class="flex items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
          <div class="min-w-0">
            <p class="text-[11px] text-text-muted">将使用</p>
            <p class="truncate text-sm font-semibold text-text-primary">{{ resolved.label }}</p>
          </div>
          <div class="flex shrink-0 items-center gap-2">
            <button class="rounded-lg border border-border-subtle px-4 py-2 text-sm text-text-secondary transition-colors hover:bg-elevated" @click="close">取消</button>
            <button class="rounded-lg bg-cyan-500 px-4 py-2 text-sm font-medium text-white transition-opacity hover:opacity-90" @click="confirm">确定</button>
          </div>
        </div>
      </div>
    </div>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 封面生图尺寸弹窗：与首页生图工作台的尺寸设置一致（自动 / 按比例 / 自定义宽高），
 * 比例与分辨率候选优先取当前模型配置。
 */
import { computed, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import { DEFAULT_PRESETS, DEFAULT_RATIOS, parseOptionList, parseRatio, resolveSize, type SizeMode } from '@/shared/image/sizeMath'

const props = defineProps<{
  open: boolean
  ratio: string
  preset: string
  modelResolutions?: string
  modelRatios?: string
}>()

const emit = defineEmits<{
  (e: 'update:open', value: boolean): void
  (e: 'confirm', payload: { mode: SizeMode; preset: string; ratio: string; width: number; height: number }): void
}>()

const MODES: Array<{ value: SizeMode; label: string }> = [
  { value: 'auto', label: '自动' },
  { value: 'ratio', label: '按比例' },
  { value: 'custom', label: '自定义宽高' },
]

const draftMode = ref<SizeMode>('ratio')
const draftPreset = ref('2K')
const draftRatio = ref('3:4')
const draftWidth = ref(1080)
const draftHeight = ref(1440)
const ratioInput = ref('')

const presetOptions = computed(() => {
  const presets = parseOptionList(props.modelResolutions).filter((item) => /^(1k|2k|4k)$/i.test(item))
  return presets.length ? presets : DEFAULT_PRESETS
})

const ratioOptions = computed(() => {
  const ratios = parseOptionList(props.modelRatios).filter((item) => /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(item))
  return ratios.length ? ratios : DEFAULT_RATIOS
})

const ratioValid = computed(() => /^\d+(\.\d+)?:\d+(\.\d+)?$/.test(ratioInput.value.trim()))

const resolved = computed(() => resolveSize({
  mode: draftMode.value,
  preset: draftPreset.value,
  ratio: draftRatio.value,
  customWidth: draftWidth.value,
  customHeight: draftHeight.value,
}))

function shapeStyle(ratio: string) {
  const { rw, rh } = parseRatio(ratio)
  const max = 24
  const width = rw >= rh ? max : Math.round((max * rw) / rh)
  const height = rh >= rw ? max : Math.round((max * rh) / rw)
  return { width: `${width}px`, height: `${height}px` }
}

function syncFromProps() {
  draftMode.value = 'ratio'
  draftPreset.value = props.preset || presetOptions.value[0] || '2K'
  draftRatio.value = props.ratio || ratioOptions.value[0] || '3:4'
  ratioInput.value = draftRatio.value
  const size = resolveSize({ mode: 'ratio', preset: draftPreset.value, ratio: draftRatio.value })
  draftWidth.value = size.width ?? 1080
  draftHeight.value = size.height ?? 1440
}

watch(() => props.open, (open) => {
  if (open) syncFromProps()
}, { immediate: true })

function applyCustomRatio() {
  const value = ratioInput.value.trim()
  if (ratioValid.value) draftRatio.value = value
}

function close() {
  emit('update:open', false)
}

function confirm() {
  emit('confirm', {
    mode: draftMode.value,
    preset: draftPreset.value,
    ratio: draftRatio.value,
    width: Math.max(64, Math.round(Number(draftWidth.value) || 0)),
    height: Math.max(64, Math.round(Number(draftHeight.value) || 0)),
  })
  emit('update:open', false)
}
</script>
