<template>
  <div class="space-y-2">
    <!--
      分类 tab：一屏只显示当前这一组。
      原来六组控件竖着排，302px 的窄栏里要滚好几屏才能摸到「背景」，
      切一次 tab 就把噪声挡掉一屏。
    -->
    <div class="xp-tabs">
      <button
        v-for="tab in TABS"
        :key="tab.id"
        class="xp-tab"
        :class="active === tab.id ? 'is-on' : ''"
        :title="tab.hint"
        @click="active = tab.id"
      >
        {{ tab.label }}
        <!-- 小圆点：这组有「开着」的效果，切走也不至于忘了它还生效 -->
        <span v-if="flagOf(tab.id)" class="xp-dot" />
      </button>
    </div>

    <!-- ========== 字体 ========== -->
    <template v-if="active === 'font'">
      <div class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">字体</span>
        <select v-model="fontSelect" class="xp-input min-w-0 flex-1">
          <!-- 正在用的内置字体：本机列表里不一定有同名项，单独留一个选项，下拉才不会空白 -->
          <optgroup v-if="currentPreset && systemFontOptions.length" label="当前字体（内置）">
            <option :value="currentPreset.id">{{ currentPreset.label }}</option>
          </optgroup>
          <optgroup v-if="systemFontOptions.length" label="本机字体">
            <option v-for="font in systemFontOptions" :key="font.id" :value="font.id">{{ font.name }}</option>
          </optgroup>
          <optgroup v-else label="内置字体栈">
            <option v-for="font in EXPORT_FONT_OPTIONS" :key="font.id" :value="font.id">{{ font.label }}</option>
          </optgroup>
          <option :value="CUSTOM_FONT_VALUE">手动输入字体名…</option>
        </select>
      </div>
      <div v-if="chineseFonts.length > 8" class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">筛选</span>
        <input
          v-model="fontQuery"
          class="xp-input min-w-0 flex-1"
          placeholder="输入关键字过滤本机字体"
        />
      </div>
      <div v-if="manualMode" class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">名称</span>
        <input
          v-model="customName"
          class="xp-input min-w-0 flex-1"
          placeholder="本机字体名，如 霞鹜文楷"
          maxlength="48"
          @input="applyCustomName"
          @blur="commitCustomName"
          @keydown.enter="commitCustomName"
        />
      </div>
      <div class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">加粗</span>
        <button
          class="rounded border px-2 text-[10px] leading-[18px] transition-colors"
          :class="layer.bold
            ? 'border-cyan-500/50 bg-cyan-500/15 text-cyan-600 dark:text-cyan-300'
            : 'border-border-subtle text-text-muted hover:border-border-default'"
          @click="layer.bold = !layer.bold"
        >{{ layer.bold ? '已加粗' : '常规体' }}</button>
      </div>
      <p class="text-[10px] leading-4 text-text-muted">
        <template v-if="fontsLoading">正在读取本机字体…</template>
        <template v-else-if="systemFonts.length">
          下拉只列本机中文字体；英文字体或没收录的字体，用「手动输入字体名」即可。
        </template>
        <template v-else>
          没读到本机字体列表，先用内置字体栈；也可以在「手动输入」里填字体名。
        </template>
      </p>
    </template>

    <!-- ========== 字号 ========== -->
    <template v-else-if="active === 'size'">
      <div class="xp-slider">
        <span>字号</span>
        <input v-model.number="layer.fontSizePct" type="range" min="0.6" max="20" step="0.1" />
        <b>{{ layer.fontSizePct.toFixed(1) }}%</b>
      </div>
      <div class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">精确</span>
        <input
          v-model.number="layer.fontSizePct"
          type="number"
          min="0.6"
          max="20"
          step="0.1"
          class="xp-input xp-input-sm w-[58px] text-center"
        />
        <span class="text-[10px] text-text-muted">% 图宽</span>
      </div>
      <p class="text-[10px] leading-4 text-text-muted">
        按图宽算：{{ layer.fontSizePct.toFixed(1) }}% ≈ 图宽 1000px 时 {{ Math.round(layer.fontSizePct * 10) }}px。
        画布上拖四角也能等比缩放。
      </p>
    </template>

    <!-- ========== 文字填充 ========== -->
    <template v-else-if="active === 'fill'">
      <div class="flex items-center gap-2">
        <span class="w-[26px] shrink-0 text-[10px] text-text-muted">颜色</span>
        <input v-model="layer.color" type="color" class="xp-color" />
        <span class="font-mono text-[9px] uppercase text-text-muted">{{ layer.color }}</span>
      </div>
      <div class="xp-slider">
        <span>透明</span>
        <input v-model.number="layer.opacity" type="range" min="0.02" max="1" step="0.01" />
        <b>{{ Math.round(layer.opacity * 100) }}%</b>
      </div>
      <p class="text-[10px] leading-4 text-text-muted">
        只影响文字本身，底衬与描边各有自己的透明度。
      </p>
    </template>

    <!-- ========== 描边 ========== -->
    <template v-else-if="active === 'stroke'">
      <div class="flex items-center justify-between">
        <ToggleSwitch v-model="layer.strokeEnabled" label="描边" />
        <span class="text-[10px] text-text-muted">轮廓压在填充下</span>
      </div>
      <template v-if="layer.strokeEnabled">
        <div class="flex items-center gap-2">
          <span class="w-[26px] shrink-0 text-[10px] text-text-muted">颜色</span>
          <input v-model="layer.strokeColor" type="color" class="xp-color" />
          <span class="font-mono text-[9px] uppercase text-text-muted">{{ layer.strokeColor }}</span>
        </div>
        <div class="xp-slider">
          <span>透明</span>
          <input v-model.number="layer.strokeOpacity" type="range" min="0.05" max="1" step="0.01" />
          <b>{{ Math.round(layer.strokeOpacity * 100) }}%</b>
        </div>
        <div class="xp-slider">
          <span>粗细</span>
          <input v-model.number="layer.strokeWidthPct" type="range" min="0" max="0.3" step="0.01" />
          <b>{{ Math.round(layer.strokeWidthPct * 100) }}%</b>
        </div>
      </template>
      <p v-else class="text-[10px] leading-4 text-text-muted">
        白字压在浅色画面上会糊成一片，描一圈深色轮廓（或反过来）立刻就分得开。
      </p>
    </template>

    <!-- ========== 阴影 ========== -->
    <template v-else-if="active === 'shadow'">
      <div class="flex items-center justify-between">
        <ToggleSwitch v-model="layer.shadowEnabled" label="阴影" />
        <span class="text-[10px] text-text-muted">白字压浅页也读得清</span>
      </div>
      <template v-if="layer.shadowEnabled">
        <div class="flex items-center gap-2">
          <span class="w-[26px] shrink-0 text-[10px] text-text-muted">颜色</span>
          <input v-model="layer.shadowColor" type="color" class="xp-color" />
          <span class="font-mono text-[9px] uppercase text-text-muted">{{ layer.shadowColor }}</span>
        </div>
        <div class="xp-slider">
          <span>透明</span>
          <input v-model.number="layer.shadowOpacity" type="range" min="0.02" max="1" step="0.01" />
          <b>{{ Math.round(layer.shadowOpacity * 100) }}%</b>
        </div>
        <div class="xp-slider">
          <span>偏移</span>
          <input v-model.number="layer.shadowOffsetPct" type="range" min="0" max="0.4" step="0.01" />
          <b>{{ Math.round(layer.shadowOffsetPct * 100) }}%</b>
        </div>
        <div class="xp-slider">
          <span>模糊</span>
          <input v-model.number="layer.shadowBlurPct" type="range" min="0" max="0.6" step="0.01" />
          <b>{{ Math.round(layer.shadowBlurPct * 100) }}%</b>
        </div>
        <p class="text-[10px] leading-4 text-text-muted">模糊为 0 是硬边投影，调大变成柔光晕。</p>
      </template>
      <p v-else class="text-[10px] leading-4 text-text-muted">
        给文字背后垫一层半透明深色，白字在亮背景上也不会「消失」。
      </p>
    </template>

    <!-- ========== 背景 ========== -->
    <template v-else-if="active === 'bg'">
      <div class="flex items-center justify-between">
        <ToggleSwitch v-model="layer.bgEnabled" label="背景" />
        <span class="text-[10px] text-text-muted">文字底衬色块</span>
      </div>
      <template v-if="layer.bgEnabled">
        <div class="flex items-center gap-2">
          <span class="w-[26px] shrink-0 text-[10px] text-text-muted">颜色</span>
          <input v-model="layer.bgColor" type="color" class="xp-color" />
          <span class="font-mono text-[9px] uppercase text-text-muted">{{ layer.bgColor }}</span>
        </div>
        <div class="xp-slider">
          <span>透明</span>
          <input v-model.number="layer.bgOpacity" type="range" min="0" max="1" step="0.01" />
          <b>{{ Math.round(layer.bgOpacity * 100) }}%</b>
        </div>
        <div v-if="!simpleBg" class="xp-slider">
          <span>内距</span>
          <input v-model.number="layer.bgPaddingPct" type="range" min="0" max="1.6" step="0.05" />
          <b>{{ layer.bgPaddingPct.toFixed(2) }}</b>
        </div>
        <div v-if="!simpleBg" class="xp-slider">
          <span>圆角</span>
          <input v-model.number="layer.bgRadiusPct" type="range" min="0" max="1.2" step="0.02" />
          <b>{{ layer.bgRadiusPct.toFixed(2) }}</b>
        </div>
        <p v-if="simpleBg" class="text-[10px] leading-4 text-text-muted">
          画布上的文字底衬是逐行纯色块（无内距/圆角）；开启后阴影不再显示。
        </p>
      </template>
      <p v-else class="text-[10px] leading-4 text-text-muted">
        白底黑字的角标（页码常用）就靠它，压在任意画面上都读得清。
      </p>
    </template>

    <!-- ========== 位置 ========== -->
    <template v-else>
      <div class="xp-slider">
        <span>旋转</span>
        <input v-model.number="layer.rotation" type="range" min="-180" max="180" step="1" />
        <b>{{ layer.rotation }}°</b>
      </div>
      <div class="flex items-center justify-between">
        <span class="text-[10px] text-text-muted">吸附位置</span>
        <span class="text-[10px]" :class="layer.mode === 'free' ? 'text-amber-500 dark:text-amber-400' : 'text-text-muted'">
          {{ layer.mode === 'free' ? '自由位置（图上拖过）' : '九宫格吸附' }}
        </span>
      </div>
      <div class="grid w-[86px] grid-cols-3 gap-1">
        <button
          v-for="anchor in EXPORT_ANCHORS"
          :key="anchor"
          class="h-5 rounded border transition-colors"
          :class="layer.mode === 'anchor' && layer.anchor === anchor
            ? 'border-cyan-500/60 bg-cyan-500/25'
            : 'border-border-subtle hover:border-border-default'"
          :title="EXPORT_ANCHOR_LABELS[anchor]"
          @click="applyAnchor(anchor)"
        />
      </div>
      <div v-if="layer.mode === 'anchor'" class="flex items-center gap-2">
        <label class="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] text-text-muted">
          <span class="shrink-0 whitespace-nowrap">边距X</span>
          <input v-model.number="layer.marginXPct" type="number" min="0" max="45" step="0.5" class="xp-input xp-input-sm w-11 text-center" />
        </label>
        <label class="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] text-text-muted">
          <span class="shrink-0 whitespace-nowrap">边距Y</span>
          <input v-model.number="layer.marginYPct" type="number" min="0" max="45" step="0.5" class="xp-input xp-input-sm w-11 text-center" />
        </label>
      </div>
      <p v-if="!simpleBg" class="text-[10px] leading-4 text-text-muted">
        画布上拖动改位置，拖到图正中心会吸附并出参考线；拖不出图片边缘。
      </p>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'
import {
  EXPORT_ANCHORS,
  EXPORT_ANCHOR_LABELS,
  EXPORT_FONT_OPTIONS,
  customFontId,
  customFontName,
} from '@comic/utils/longExport'
import { isChineseFontFamily, loadSystemFonts } from '@comic/services/systemFontService'
import type { LongExportAnchor, LongExportTextLayer } from '@comic/types'

/**
 * 一层叠加文字的外观 + 位置控件（水印与页码共用）。
 *
 * 🔴 这里直接改 prop 对象的字段 —— 传进来的就是父级 settings 里的**那一个**响应式对象，
 * 不是复制品。父级靠 deep watch 落库，所以中间不需要任何 emit。（不要改成先拷贝再 emit：
 * 拷贝会让预览层的 SVG 与表单不同步，拖完水印再调字号就会跳一下。）
 *
 * 布局：六组参数折成 tab，一次只显示一组。切图层（复制出来的第 2 层）时 tab 不重置 ——
 * 「把这一层的描边也调成一样」是最高频的操作，切回「字体」等于每次多点一下。
 */
const props = defineProps<{
  layer: LongExportTextLayer
  /**
   * 自由编辑画布复用的简版：
   * fabric 文字底衬只支持逐行纯色，没有内距/圆角；且底衬会盖掉阴影（fabric 原生行为）。
   * 水印/页码弹窗不传，行为保持不变。
   */
  simpleBg?: boolean
}>()

type TabId = 'font' | 'size' | 'fill' | 'stroke' | 'shadow' | 'bg' | 'layout'

const TABS: Array<{ id: TabId; label: string; hint: string }> = [
  { id: 'font', label: '字体', hint: '字体与加粗' },
  { id: 'size', label: '字号', hint: '字号（按图宽百分比）' },
  { id: 'fill', label: '文字', hint: '文字颜色与透明度' },
  { id: 'stroke', label: '描边', hint: '文字外圈轮廓' },
  { id: 'shadow', label: '阴影', hint: '文字背后投影' },
  { id: 'bg', label: '背景', hint: '文字底衬色块' },
  { id: 'layout', label: '位置', hint: '旋转与九宫格吸附' },
]

const active = ref<TabId>('font')

/**
 * 字体下拉：主列表是**本机真实安装的字体**（主进程枚举），
 * 这样不会出现「列表里有、机器上没装，选了静默回退」。
 *
 * 存值统一落到 `layer.fontFamily`：本机字体存 `custom:字体名`，内置栈存 id（`yahei`），
 * 由 `fontOption()` 统一解析，导出链路不需要知道区别。
 */
const CUSTOM_FONT_VALUE = '__custom__'
/** 「手动输入」输入框是否展开（和「选的是不是自定义字体」不是一回事：本机列表里的也是自定义 id） */
const manualMode = ref(false)
const customName = ref(customFontName(props.layer.fontFamily))

/** 本机字体列表（异步读取，失败为空 → 回落到内置字体栈） */
const systemFonts = ref<string[]>([])
const fontsLoading = ref(false)
const fontQuery = ref('')

/** 下拉只列中文字体；英文字体和没收录的字体走「手动输入」 */
const chineseFonts = computed(() => systemFonts.value.filter(isChineseFontFamily))

const systemFontOptions = computed(() => {
  const query = fontQuery.value.trim().toLowerCase()
  const list = query
    ? chineseFonts.value.filter((name) => name.toLowerCase().includes(query))
    : chineseFonts.value
  // 选中项不能因为筛选消失：否则下拉会变成空白，看着像字体被删了
  const current = customFontName(props.layer.fontFamily)
  const names = current && !list.includes(current) ? [current, ...list] : list
  return names.map((name) => ({ name, id: customFontId(name) }))
})

/** 当前仍在用内置字体（本机列表里没有同名项时，靠这个选项让下拉有东西可选） */
const currentPreset = computed(() => (
  manualMode.value
    ? null
    : EXPORT_FONT_OPTIONS.find((font) => font.id === props.layer.fontFamily) ?? null
))

const fontSelect = computed<string>({
  get: () => (manualMode.value ? CUSTOM_FONT_VALUE : props.layer.fontFamily),
  set: (value) => {
    if (value === CUSTOM_FONT_VALUE) {
      manualMode.value = true
      return
    }
    manualMode.value = false
    customName.value = customFontName(value)
    props.layer.fontFamily = value
  },
})

/** 边打边生效：字宽估算换了，底衬与选中框会立刻跟着重算 */
function applyCustomName() {
  const id = customFontId(customName.value)
  if (id) props.layer.fontFamily = id
}

/** 失焦 / 回车收口：没填名字就退回默认字体，别把图层留在一个空的 custom id 上 */
function commitCustomName() {
  if (customFontId(customName.value)) return
  customName.value = ''
  manualMode.value = false
  props.layer.fontFamily = EXPORT_FONT_OPTIONS[0].id
}

// 切图层、套用方案都会换掉 fontFamily（甚至整份替换图层对象）：
// 外面来的自定义字体要同步到输入框，改回内置字体时收起手动输入。
watch(() => props.layer.id, () => {
  manualMode.value = false
  customName.value = customFontName(props.layer.fontFamily)
})

watch(() => props.layer.fontFamily, (id) => {
  const name = customFontName(id)
  customName.value = name
  if (!name) manualMode.value = false
})

onMounted(async () => {
  fontsLoading.value = true
  try {
    systemFonts.value = await loadSystemFonts()
  } finally {
    fontsLoading.value = false
  }
})

/** 这组效果是否「开着」：描边/阴影/背景默认关，切到别的 tab 后要看得出它们还生效 */
function flagOf(id: TabId): boolean {
  if (id === 'stroke') return props.layer.strokeEnabled
  if (id === 'shadow') return props.layer.shadowEnabled
  if (id === 'bg') return props.layer.bgEnabled
  return false
}

/** 点九宫格：切回吸附模式并记住格子（自由拖放后 mode 是 free，点一下能拉回来） */
function applyAnchor(anchor: LongExportAnchor) {
  props.layer.mode = 'anchor'
  props.layer.anchor = anchor
}
</script>

<style scoped>
/* 这些控件在弹窗与右栏两处复用，样式必须写在本组件里 ——
   scoped CSS 不会从父组件漏进来，只写在父级会让滑杆变成浏览器默认样子。 */
.xp-tabs {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 3px;
}
.xp-tab {
  position: relative;
  height: 22px;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 4px;
  font-size: 10px;
  /* 用 secondary 而不是 muted：浅色主题 muted 是 #94a3b8，白底上几乎看不出是按钮 */
  color: var(--text-secondary, #64748b);
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}
.xp-tab:hover {
  border-color: rgba(148, 163, 184, 0.4);
  color: var(--text-primary, #0f172a);
}
.xp-tab.is-on {
  border-color: rgba(6, 182, 212, 0.55);
  background: rgba(6, 182, 212, 0.12);
  color: #0e7490;
}
html.dark .xp-tab.is-on {
  color: #67e8f9;
}
.xp-dot {
  position: absolute;
  top: 2.5px;
  right: 2.5px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #06b6d4;
}
.xp-color {
  height: 20px;
  width: 28px;
  flex-shrink: 0;
  cursor: pointer;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 4px;
  background: transparent;
  padding: 0;
}
.xp-input {
  height: 24px;
  padding: 0 6px;
  font-size: 11px;
  color: var(--text-primary, #e2e8f0);
  /* 注意：--bg-app 在暗色下是 linear-gradient，不能当底色用，必须给实色 */
  background: #fff;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 4px;
  outline: none;
}
html.dark .xp-input {
  background: rgba(15, 23, 42, 0.55);
}
/* 窄栏里的小号数字框：44px 宽再带上下箭头，数字就挤没了 */
.xp-input-sm {
  height: 20px;
  padding: 0 4px;
  font-size: 10px;
}
.xp-input[type='number']::-webkit-inner-spin-button,
.xp-input[type='number']::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
.xp-input[type='number'] {
  -moz-appearance: textfield;
  appearance: textfield;
}
.xp-input:focus {
  border-color: rgba(6, 182, 212, 0.5);
}
.xp-slider {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--text-muted, #64748b);
}
.xp-slider > span {
  width: 30px;
  flex-shrink: 0;
  /* 中文标签不许折行：窄列里折成「粗/细」两行会被看成两行控件 */
  white-space: nowrap;
}
.xp-slider input[type='range'] {
  flex: 1;
  height: 3px;
  accent-color: #06b6d4;
}
.xp-slider b {
  width: 34px;
  flex-shrink: 0;
  white-space: nowrap;
  text-align: right;
  font-weight: 500;
  color: var(--text-secondary, #94a3b8);
}
</style>
