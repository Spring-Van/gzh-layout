<template>
  <Teleport to="body">
    <Transition name="xp-fade">
      <div
        v-if="visible"
        class="fixed inset-0 z-[165] flex items-center justify-center bg-black/65 p-4"
        @click.self="visible = false"
      >
        <div class="xp-dialog flex h-[86vh] w-[min(1200px,95vw)] overflow-hidden rounded-xl border border-border-subtle">
          <!-- ==================== 左：画布 ==================== -->
          <!--
            底色跟随主题：不写死深夜蓝。和单图调整（PanelImageAdjustModal）用同一套做法 ——
            弹窗本身是 surface 色，画布区盖一层 bg-black/30，浅色下就是浅灰、暗色下是深灰。
          -->
          <div class="flex min-w-0 flex-1 flex-col">
            <div class="flex h-11 shrink-0 items-center gap-2 border-b border-border-subtle px-3">
              <span class="text-xs font-medium text-text-primary">{{ focusLabel }}预览</span>
              <span class="text-[10px] text-text-muted">第 {{ index + 1 }} / {{ items.length }} 张</span>
              <div class="flex-1" />
              <button class="xp-chip" :disabled="items.length < 2" title="上一张" @click="step(-1)">
                <ChevronLeft :size="13" />
              </button>
              <button class="xp-chip" :disabled="items.length < 2" title="下一张" @click="step(1)">
                <ChevronRight :size="13" />
              </button>
              <button class="xp-chip" title="关闭" @click="visible = false"><X :size="13" /></button>
            </div>

            <div
              ref="stageHostRef"
              class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/30 p-4"
              @pointerdown.self="deselect()"
            >
              <div
                v-if="display.w > 0"
                ref="stageRef"
                class="relative select-none"
                :style="{ width: `${display.w}px`, height: `${display.h}px`, background: canvasBackground }"
                @pointerdown="onPointerDown"
                @pointermove="onPointerMove"
                @pointerup="onPointerUp"
                @pointercancel="onPointerUp"
              >
                <!--
                  三层结构（与导出顺序一致）：画布底色 → 图片 → 水印/页码。
                  主进程渲染过的纹理底图已经含画布层，直接铺满；
                  没渲染时用 CSS 拼：图片按画布里的矩形定位 + 圆角 + 投影。
                -->
                <!--
                  有主进程渲染图时直接铺满；但**正在拖图片**的那几帧要用 CSS 层，
                  否则拖动/旋转期间画面纹丝不动（要等 320ms 重渲染），只有框在动。
                -->
                <img
                  v-if="renderedUrl && !imageEditing"
                  :src="renderedUrl"
                  class="pointer-events-none absolute inset-0 h-full w-full"
                  alt="预览"
                  draggable="false"
                />
                <img
                  v-else
                  :src="displaySrc"
                  class="pointer-events-none absolute"
                  :style="imageStyle"
                  alt="预览"
                  draggable="false"
                />
                <!-- 水印/页码层：与导出时 sharp 栅格化的是同一段 SVG -->
                <img
                  v-if="overlayUrl"
                  :src="overlayUrl"
                  class="pointer-events-none absolute inset-0 h-full w-full"
                  alt=""
                  draggable="false"
                />

                <!--
                  选中框（贴纸式）：四角等比缩放 + 顶部手柄旋转。
                  样式与单图调整「自由编辑」画布完全一致：浅蓝方框 + 空心方形手柄。
                -->
                <div v-if="hasActiveBox" class="xp-select" :style="activeSelStyle">
                  <span
                    v-for="handle in HANDLES"
                    :key="handle.id"
                    class="xp-handle"
                    :style="{ left: `calc(${handle.x * 100}% - var(--xp-handle-half))`, top: `calc(${handle.y * 100}% - var(--xp-handle-half))`, cursor: handle.cursor }"
                    @pointerdown.stop.prevent="startResize($event)"
                  />
                  <span class="xp-rot-stem" />
                  <span class="xp-rot" title="拖动旋转（15° 吸附）" @pointerdown.stop.prevent="startRotate($event)" />
                </div>
                <span v-if="tipText" class="xp-tip" :style="tipStyle">{{ tipText }}</span>

                <!-- 吸附参考线（只留正中心） -->
                <span
                  v-if="guideX !== null"
                  class="pointer-events-none absolute top-0 h-full w-px bg-cyan-400/70"
                  :style="{ left: `${(guideX / canvasSize.w) * 100}%` }"
                />
                <span
                  v-if="guideY !== null"
                  class="pointer-events-none absolute left-0 h-px w-full bg-cyan-400/70"
                  :style="{ top: `${(guideY / canvasSize.h) * 100}%` }"
                />

                <!-- 正在渲染纹理底图 -->
                <div
                  v-if="renderBusy"
                  class="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/25"
                >
                  <LoaderCircle :size="22" class="animate-spin text-white/80" />
                </div>
              </div>

              <div v-else class="text-xs text-text-muted">{{ imageFailed ? '图片读取失败，换一张试试' : '正在读取图片…' }}</div>
            </div>

            <div class="flex h-9 shrink-0 items-center justify-between border-t border-border-subtle px-3 text-[10px] text-text-muted">
              <span>{{ hintText }}</span>
              <span>{{ canvasSize.w }} × {{ canvasSize.h }}</span>
            </div>
          </div>

          <!-- ==================== 右：参数 ==================== -->
          <aside class="flex w-[302px] shrink-0 flex-col overflow-hidden border-l border-border-subtle bg-surface">
            <div class="flex h-11 shrink-0 items-center gap-1 border-b border-border-subtle px-2">
              <button
                v-for="tab in tabs"
                :key="tab.id"
                class="rounded px-2.5 py-1 text-[11px] transition-colors"
                :class="focus === tab.id ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-300' : 'text-text-muted hover:text-text-secondary'"
                @click="focus = tab.id"
              >{{ tab.label }}</button>
              <div class="flex-1" />
            </div>

            <div class="custom-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3">
              <!-- 图层条：同一类可以有多层（复制一份换个位置/样式）。画布/图片是单个对象，没有图层 -->
              <div v-if="isTextFocus" class="flex items-center gap-1 rounded border border-border-subtle px-1.5 py-1">
                <span class="shrink-0 text-[10px] text-text-muted">图层</span>
                <button
                  v-for="(item, i) in currentList"
                  :key="item.id"
                  class="h-4 min-w-[16px] shrink-0 rounded px-1 text-[10px] transition-colors"
                  :class="i === currentIndex ? 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-300' : 'text-text-muted hover:text-text-secondary'"
                  :title="`编辑第 ${i + 1} 层`"
                  @click="setCurrentIndex(i)"
                >{{ i + 1 }}</button>
                <span v-if="!currentList.length" class="text-[10px] text-text-muted">无</span>
                <div class="flex-1" />
                <button
                  class="flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-cyan-500/10 hover:text-cyan-500 disabled:opacity-30"
                  title="新增一层"
                  :disabled="currentList.length >= 8"
                  @click="addLayer"
                ><Plus :size="12" /></button>
                <button
                  class="flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-cyan-500/10 hover:text-cyan-500 disabled:opacity-30"
                  title="复制当前层"
                  :disabled="!currentLayer"
                  @click="duplicateLayer"
                ><Copy :size="12" /></button>
                <button
                  class="flex h-5 w-5 items-center justify-center rounded text-text-muted transition-colors hover:bg-rose-500/10 hover:text-rose-400 disabled:opacity-30"
                  title="删除当前层"
                  :disabled="!currentLayer"
                  @click="removeLayer"
                ><Trash2 :size="12" /></button>
              </div>

              <!-- ===== 画布（最底层）：比例 + 底色 ===== -->
              <template v-if="focus === 'canvas'">
                <div class="flex items-center justify-between">
                  <ToggleSwitch v-model="settings.canvas.enabled" label="启用画布背景" />
                  <span class="text-[10px] text-text-muted">最底层</span>
                </div>
                <p class="text-[10px] leading-4 text-text-muted">
                  启用后<strong>输出尺寸 = 画布尺寸</strong>，图片可缩小、旋转，四周露出底色。
                </p>
                <div class="grid grid-cols-3 gap-1">
                  <button
                    v-for="option in ratioOptions"
                    :key="option.value"
                    class="rounded border py-1 text-[10px] transition-colors"
                    :class="settings.canvas.ratio === option.value
                      ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-600 dark:text-cyan-300'
                      : 'border-border-subtle text-text-secondary hover:border-border-default'"
                    :title="option.label"
                    @click="settings.canvas.ratio = option.value"
                  >{{ option.short }}</button>
                </div>
                <div>
                  <span class="xp-label">底色</span>
                  <div class="mt-1 flex items-center gap-1.5">
                    <input v-model="settings.canvas.color" type="color" class="xp-color" title="底色" />
                    <input v-model="settings.canvas.color" class="xp-input min-w-0 flex-1" maxlength="7" placeholder="#ffffff" />
                  </div>
                </div>
                <div class="flex items-center gap-1">
                  <button
                    v-for="swatch in CANVAS_SWATCHES"
                    :key="swatch"
                    class="h-5 flex-1 rounded border border-border-subtle transition-transform hover:scale-105"
                    :style="{ background: swatch }"
                    :title="swatch"
                    @click="settings.canvas.color = swatch"
                  />
                </div>
                <p class="text-[10px] text-text-muted">
                  输出 {{ canvasSize.w }} × {{ canvasSize.h }} px
                  <span v-if="!settings.canvas.enabled"> · 未启用时等于原图</span>
                </p>
              </template>

              <!-- ===== 图片层：缩放 / 位置 / 旋转 / 圆角 / 边框 / 投影 ===== -->
              <template v-else-if="focus === 'image'">
                <template v-if="settings.canvas.enabled">
                  <div class="xp-slider">
                    <span>缩放</span>
                    <input v-model.number="settings.canvas.imageScale" type="range" min="0.3" max="1" step="0.01" />
                    <b>{{ Math.round(settings.canvas.imageScale * 100) }}%</b>
                  </div>
                  <div class="xp-slider">
                    <span>水平</span>
                    <input v-model.number="settings.canvas.offsetX" type="range" min="-0.4" max="0.4" step="0.005" />
                    <b>{{ offsetShort(settings.canvas.offsetX, '左', '右') }}</b>
                  </div>
                  <div class="xp-slider">
                    <span>垂直</span>
                    <input v-model.number="settings.canvas.offsetY" type="range" min="-0.4" max="0.4" step="0.005" />
                    <b>{{ offsetShort(settings.canvas.offsetY, '上', '下') }}</b>
                  </div>
                  <div class="xp-slider">
                    <span>旋转</span>
                    <input v-model.number="settings.canvas.rotation" type="range" min="-180" max="180" step="1" />
                    <b>{{ Math.round(settings.canvas.rotation) }}°</b>
                  </div>
                  <div class="xp-slider">
                    <span>圆角</span>
                    <input v-model.number="settings.canvas.radiusPct" type="range" min="0" max="10" step="0.1" />
                    <b>{{ settings.canvas.radiusPct.toFixed(1) }}%</b>
                  </div>
                  <div class="flex items-center justify-between">
                    <ToggleSwitch v-model="settings.canvas.border" label="边框" />
                    <div v-if="settings.canvas.border" class="flex items-center gap-1">
                      <input v-model="settings.canvas.borderColor" type="color" class="xp-color" title="边框色" />
                      <input v-model="settings.canvas.borderColor" class="xp-input w-16" maxlength="7" />
                    </div>
                  </div>
                  <div v-if="settings.canvas.border" class="xp-slider">
                    <span>宽度</span>
                    <input v-model.number="settings.canvas.borderWidthPct" type="range" min="0.2" max="6" step="0.1" />
                    <b>{{ settings.canvas.borderWidthPct.toFixed(1) }}%</b>
                  </div>
                  <div class="flex items-center justify-between">
                    <ToggleSwitch v-model="settings.canvas.shadow" label="投影" />
                    <span class="text-[10px] text-text-muted">像贴上去的卡片</span>
                  </div>
                  <div v-if="settings.canvas.shadow" class="xp-slider">
                    <span>浓度</span>
                    <input v-model.number="settings.canvas.shadowOpacity" type="range" min="0" max="1" step="0.02" />
                    <b>{{ Math.round(settings.canvas.shadowOpacity * 100) }}%</b>
                  </div>
                  <p class="text-[10px] leading-4 text-text-muted">
                    实际成图 {{ effectiveImageLabel }}<span v-if="rotationSqueezed">（旋转后按外接盒收缩，缩放上限随之下降）</span>
                  </p>
                  <p class="text-[10px] leading-4 text-text-muted">
                    左边图片上：拖动移动（到画布中间自动吸附居中）· 拖四角缩放 · 拖顶部圆点旋转 · 方向键微调。
                  </p>
                </template>
                <template v-else>
                  <p class="rounded bg-amber-500/10 px-2 py-1.5 text-[10px] leading-4 text-amber-600 dark:text-amber-400">
                    画布没启用时，输出就是图片本身 —— 直接加水印/页码就行。要缩小、旋转、加边框，先开画布。
                  </p>
                  <button
                    class="w-full rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-[11px] text-cyan-600 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
                    @click="enableCanvas"
                  >开启画布背景</button>
                </template>
              </template>

              <!-- 水印 -->
              <template v-if="focus === 'watermark'">
                <div v-if="currentLayer">
                  <!-- 用 textarea 而不是 input：水印/版权说明经常要分两行（`© 作者名` + `请勿转载`），
                       单行 input 连回车都打不进去 -->
                  <span class="xp-label">文字（第 {{ currentIndex + 1 }} 层）</span>
                  <textarea
                    v-model="watermarkText"
                    rows="2"
                    maxlength="200"
                    class="xp-input xp-textarea mt-1 w-full"
                    placeholder="© 作者名 / 请勿转载"
                  />
                  <p class="mt-1 text-[10px] leading-4 text-text-muted">
                    Enter 换行；一行超过画布宽度会自动折行<span v-if="watermarkLineCount > 1">（当前 {{ watermarkLineCount }} 行）</span>
                    <span v-if="watermarkOverflow" class="text-amber-600 dark:text-amber-400">，已经比画布还高，请调小字号或删几行</span>
                  </p>
                </div>
                <div class="flex items-center justify-between">
                  <ToggleSwitch v-model="settings.watermark.enabled" label="启用本次水印" />
                  <button class="text-[10px] text-cyan-600 hover:text-cyan-500 dark:text-cyan-400" @click="applyPreset('watermark', 'corner')">常用：角标</button>
                </div>
              </template>

              <!-- 页码：必须是 v-else-if 而不是 v-else，否则画布/图片页签也会掉进这个兜底分支 -->
              <template v-else-if="focus === 'pageNumber'">
                <div>
                  <span class="xp-label">页码模板</span>
                  <textarea
                    v-model="settings.pageNumber.template"
                    rows="2"
                    maxlength="80"
                    class="xp-input xp-textarea mt-1 w-full"
                    placeholder="第{n}页"
                  />
                  <p class="mt-1 text-[10px] leading-4 text-text-muted">
                    {n} = 页码（按本章选中顺序自增），{total} = 总页数；本张显示为「{{ pageText || '—' }}」
                  </p>
                </div>
                <div class="flex items-center gap-2">
                  <label class="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] text-text-muted">
                    <span class="shrink-0 whitespace-nowrap">起始</span>
                    <input v-model.number="settings.pageNumber.startAt" type="number" min="0" max="9999" class="xp-input xp-input-sm w-11 text-center" />
                  </label>
                  <label class="flex min-w-0 flex-1 items-center gap-1.5 text-[10px] text-text-muted">
                    <span class="shrink-0 whitespace-nowrap">步长</span>
                    <input v-model.number="settings.pageNumber.step" type="number" min="1" max="100" class="xp-input xp-input-sm w-11 text-center" />
                  </label>
                </div>
                <div class="flex items-center justify-between">
                  <ToggleSwitch v-model="settings.pageNumber.enabled" label="启用页码" />
                  <button class="text-[10px] text-cyan-600 hover:text-cyan-500 dark:text-cyan-400" @click="applyPreset('pageNumber', 'badge')">常用：白底角标</button>
                </div>
              </template>

              <!-- 下面这些只属于「多图层文字」：画布/图片页签没有图层概念 -->
              <template v-if="isTextFocus">
                <p v-if="!currentList.length" class="rounded bg-cyan-500/10 px-2 py-1.5 text-[10px] leading-4 text-cyan-600 dark:text-cyan-300">
                  这一组{{ focus === 'watermark' ? '水印' : '页码' }}还没有图层，不会画到图上。点上方 <b>+</b> 新建一层。
                </p>
                <p v-else-if="!selVisible" class="text-[10px] leading-4 text-text-muted">
                  点图上{{ focusLabel }}即可选中
                </p>
                <ExportTextStyleControls v-if="currentLayer" :layer="currentLayer" />

                <!-- 随机散落：放在「启用本次水印」与全部样式参数之后 -->
                <template v-if="focus === 'watermark'">
                  <div class="flex items-center justify-between">
                    <ToggleSwitch v-model="settings.watermark.random.enabled" label="随机散落" />
                    <button
                      class="rounded border border-cyan-500/50 bg-cyan-500/10 px-2 text-[10px] leading-[20px] text-cyan-600 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
                      title="换一个随机种子，重新散一批"
                      @click="reseedWatermark"
                    >
                      重新随机
                    </button>
                  </div>
                  <template v-if="settings.watermark.random.enabled">
                    <div class="xp-slider">
                      <span>个数</span>
                      <input v-model.number="settings.watermark.random.count" type="range" min="2" max="40" step="1" />
                      <b>{{ settings.watermark.random.count }}</b>
                    </div>
                    <div class="flex items-center gap-1.5 text-[10px] text-text-muted">
                      <span class="w-[26px] shrink-0">角度</span>
                      <input v-model.number="settings.watermark.random.angleMin" type="number" min="-180" max="180" step="1" class="xp-input xp-input-sm w-12 text-center" />
                      <span>~</span>
                      <input v-model.number="settings.watermark.random.angleMax" type="number" min="-180" max="180" step="1" class="xp-input xp-input-sm w-12 text-center" />
                      <span class="text-[10px]">°</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-[10px] text-text-muted">
                      <span class="w-[26px] shrink-0">字号</span>
                      <input v-model.number="settings.watermark.random.fontSizeMinPct" type="number" min="0.4" max="20" step="0.1" class="xp-input xp-input-sm w-12 text-center" />
                      <span>~</span>
                      <input v-model.number="settings.watermark.random.fontSizeMaxPct" type="number" min="0.4" max="20" step="0.1" class="xp-input xp-input-sm w-12 text-center" />
                      <span class="text-[10px]">% 图宽</span>
                    </div>
                    <div class="flex items-center gap-1.5 text-[10px] text-text-muted">
                      <span class="w-[26px] shrink-0">透明</span>
                      <input v-model.number="settings.watermark.random.opacityMin" type="number" min="0.02" max="1" step="0.05" class="xp-input xp-input-sm w-12 text-center" />
                      <span>~</span>
                      <input v-model.number="settings.watermark.random.opacityMax" type="number" min="0.02" max="1" step="0.05" class="xp-input xp-input-sm w-12 text-center" />
                    </div>
                    <div class="flex items-center justify-between">
                      <ToggleSwitch v-model="settings.watermark.random.perPage" label="每页不同" />
                      <span class="text-[10px] text-text-muted">同一页固定，翻页换一批</span>
                    </div>
                    <p class="text-[10px] leading-4 text-text-muted">
                      用第 1 层的文字与样式，随机位置 / 角度 / 字号 / 透明度散满整张。
                    </p>
                  </template>
                </template>
              </template>
            </div>

            <div class="shrink-0 border-t border-border-subtle p-3">
              <p class="text-[10px] leading-4 text-text-muted">
                这里只是预览，不会生成图片。点导出页的「开始导出」才会按这套参数处理全部图片。
              </p>
              <button
                class="mt-2 w-full rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-[11px] text-cyan-600 transition-colors hover:bg-cyan-500/20 dark:text-cyan-300"
                @click="visible = false"
              >完成</button>
            </div>
          </aside>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, reactive, ref, toRaw, watch } from 'vue'
import { ChevronLeft, ChevronRight, Copy, LoaderCircle, Plus, Trash2, X } from 'lucide-vue-next'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'
import ExportTextStyleControls from './ExportTextStyleControls.vue'
import { comicLongExport } from '@/api/comic'
import {
  EXPORT_CANVAS_RATIOS,
  buildExportOverlaySvg,
  clampImageOffset,
  createLayerId,
  defaultTextLayer,
  formatPageNumber,
  maxCanvasImageScale,
  normalizeRotation,
  resolveCanvasLayout,
  resolveTextBlock,
  resolveTextGeometry,
  rotatedBoxSize,
  snapAngle,
  snapImageOffset,
  snapToStep,
  svgDataUrl,
  type LongExportSettings,
  type LongExportTextLayer,
} from '@comic/utils/longExport'

export interface ExportPreviewItem {
  panelId: string
  imageUrl: string
  pageNumber: number
}

/** 画布上能选中的四类对象：画布（底层）/ 图片 / 水印 / 页码 */
export type ExportFocus = 'canvas' | 'image' | 'watermark' | 'pageNumber'

const visible = defineModel<boolean>({ default: false })

const props = defineProps<{
  items: ExportPreviewItem[]
  /** 当前预览第几张（0 起） */
  index: number
  /** 父级 settings：预览与表单共用同一个响应式对象 */
  settings: LongExportSettings
  /** 当前在编辑哪一层 */
  focus: ExportFocus
}>()

const emit = defineEmits<{
  (e: 'update:index', value: number): void
  (e: 'update:focus', value: ExportFocus): void
}>()

const tabs: Array<{ id: ExportFocus; label: string }> = [
  { id: 'canvas', label: '画布' },
  { id: 'image', label: '图片' },
  { id: 'watermark', label: '水印' },
  { id: 'pageNumber', label: '页码' },
]

const focus = computed({
  get: () => props.focus,
  set: (value: ExportFocus) => emit('update:focus', value),
})
/** 只有水印/页码是「多图层文字」，画布与图片是单个对象 */
const isTextFocus = computed(() => props.focus === 'watermark' || props.focus === 'pageNumber')
const focusLabel = computed(() => {
  const map: Record<ExportFocus, string> = {
    canvas: '画布',
    image: '图片',
    watermark: '水印',
    pageNumber: '页码',
  }
  return map[props.focus]
})
const index = computed(() => props.index)

const currentItem = computed(() => props.items[props.index])
const pageText = computed(() => {
  const item = currentItem.value
  if (!item) return ''
  return formatPageNumber(props.settings.pageNumber.template, item.pageNumber, props.items.length)
})

// ========== 图层（水印 / 页码各一组，可复制多层） ==========
// canvas / image 是单个对象、没有图层，这两项只是让索引类型覆盖全部页签
const layerIndex = reactive<Record<ExportFocus, number>>({ canvas: 0, image: 0, watermark: 0, pageNumber: 0 })
const currentList = computed<LongExportTextLayer[]>(() =>
  props.focus === 'watermark' ? props.settings.watermark.layers : props.settings.pageNumber.layers,
)
const currentIndex = computed(() => Math.min(layerIndex[props.focus], Math.max(0, currentList.value.length - 1)))
const currentLayer = computed<LongExportTextLayer | undefined>(() => currentList.value[currentIndex.value])

/**
 * 画布上是否处于「选中」状态。
 *
 * 选中目标**不另存一份**：它就是「当前页签的当前层」，改字号/颜色/切图层时框自动跟着走，
 * 不会出现「框住了第 1 层、参数却在改第 2 层」这种错位。这里只记一个开关。
 */
const selVisible = ref(true)

function setCurrentIndex(next: number) {
  layerIndex[props.focus] = next
  selVisible.value = true
}

/**
 * 取消选中：框与数值气泡一起收掉，参数区仍停在当前层（不改任何设置）。
 *
 * 三种入口共用：点图片外的画布、点画布外的灰底、按 Esc。
 * 🔴 取消选中之后切图**不要**自动选回来 —— 用户是主动收起来的，
 * 每换一张就重新冒出个框，等于「操作没生效」。
 */
function deselect() {
  selVisible.value = false
  tipText.value = ''
}

/** 水印文案挂在**当前层**上（复制出来的第二层可以有别的字）；用显式 setter 而不是 v-model 计算属性 */
const watermarkText = computed({
  get: () => currentLayer.value?.text ?? '',
  set: (value: string) => {
    if (currentLayer.value) currentLayer.value.text = value
  },
})

/** 复制当前层：保留全部样式，位置往右下挪一点，改成自由位置好拖 */
function duplicateLayer() {
  const source = currentLayer.value
  if (!source || currentList.value.length >= 8) return
  const clone = JSON.parse(JSON.stringify(toRaw(source))) as LongExportTextLayer
  clone.id = createLayerId()
  const { w, h } = canvasSize.value
  const box = layerBox(props.focus as 'watermark' | 'pageNumber', currentIndex.value)
  if (box && w && h) {
    clone.mode = 'free'
    clone.freeX = clamp01((box.centerX + box.width * 0.12) / w)
    clone.freeY = clamp01((box.centerY + box.height * 0.6) / h)
  }
  currentList.value.push(clone)
  layerIndex[props.focus] = currentList.value.length - 1
  selVisible.value = true
}

/**
 * 删除当前层。
 *
 * 🔴 **允许删到 0 层**：之前限制「至少留一层」，结果用户只有一层水印时怎么按都删不掉，
 * 看起来就是「选中了但删除无效」。没有图层 = 不画水印，语义与开关一致（开关管的是整组）。
 */
function removeLayer() {
  if (!currentLayer.value) return
  currentList.value.splice(currentIndex.value, 1)
  layerIndex[props.focus] = Math.min(currentIndex.value, Math.max(0, currentList.value.length - 1))
  // 删光之后没有可选中目标，框要一起消失（否则框还挂着、参数区却是空的）
  selVisible.value = currentList.value.length > 0
}

/** 空态里手动加一层（删光之后的唯一入口，比「复制」更直观） */
function addLayer() {
  if (currentList.value.length >= 8) return
  const layer = defaultTextLayer(
    props.focus === 'pageNumber'
      ? { text: '', mode: 'anchor', anchor: 'bottom-center', marginXPct: 4, marginYPct: 3 }
      : { mode: 'anchor', anchor: 'bottom-right', marginXPct: 4, marginYPct: 3 },
  )
  currentList.value.push(layer)
  layerIndex[props.focus] = currentList.value.length - 1
  selVisible.value = true
}

/**
 * 重新随机：只换种子，散落结果由 `watermarkLayers` 按种子推导。
 *
 * 不在这里直接生成图层数组 —— 生成结果必须和真实导出共用同一个纯函数，
 * 存一份具体坐标反而会出现「预览改了、导出没跟上」。
 */
function reseedWatermark() {
  props.settings.watermark.random.seed = Math.floor(Math.random() * 2_000_000_000) + 1
  props.settings.watermark.random.enabled = true
  props.settings.watermark.enabled = true
  deselect()
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value))
}

function clampNumber(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

// ========== 尺寸 ==========
const natural = ref({ w: 0, h: 0 })
const stageHostRef = ref<HTMLElement | null>(null)
const stageRef = ref<HTMLElement | null>(null)
const hostBox = ref({ w: 0, h: 0 })

/**
 * 上下各留 34px：竖版漫画页会把容器高度撑满，不留余量的话贴顶那一层的
 * 旋转手柄（框上方 30px）会被父级 overflow-hidden 裁掉，用户以为没有旋转功能。
 */
const HANDLE_ROOM = 34

/**
 * 输出画布（启用「画布背景」时 != 原图尺寸）。
 *
 * 🔴 水印/页码的百分比、夹边、字号换算全按**画布**算，不是按原图 ——
 * 导出时 SVG 是铺在画布上的，按原图算会让贴边位置整体偏掉。
 */
const canvas = computed(() => resolveCanvasLayout(natural.value.w, natural.value.h, props.settings.canvas))
const canvasSize = computed(() => ({ w: canvas.value.width, h: canvas.value.height }))

/** 折行后实际画出来几行：右栏给个读数，用户才知道长文字是不是已经折了 */
const watermarkLineCount = computed(() => {
  const layer = currentLayer.value
  const { w } = canvasSize.value
  if (!layer || !w || props.focus !== 'watermark') return 1
  return resolveTextBlock(layer, layer.text, w).lineCount
})

/**
 * 折行之后整块比画布还高 = 上下一定会被裁。
 *
 * 宽度是靠折行自动收住的，高度收不住（字号是用户设的）：长文字 + 大字号会折出十几行，
 * 夹取只能把中心挪进画布，多出来的部分照样被 SVG 画布裁掉。这里只提示，不擅自改字号。
 */
const watermarkOverflow = computed(() => {
  const layer = currentLayer.value
  const { w, h } = canvasSize.value
  if (!layer || !w || !h) return false
  return resolveTextBlock(layer, layer.text, w).height > h
})

const display = computed(() => {
  const { w, h } = canvasSize.value
  const box = hostBox.value
  if (!w || !h || !box.w || !box.h) return { w: 0, h: 0 }
  const availW = Math.max(40, box.w - HANDLE_ROOM)
  const availH = Math.max(40, box.h - HANDLE_ROOM * 2)
  const scale = Math.min(availW / w, availH / h)
  return { w: Math.max(1, Math.floor(w * scale)), h: Math.max(1, Math.floor(h * scale)) }
})
/** 屏幕像素 → 画布像素 */
const scale = computed(() => (canvas.value.width ? display.value.w / canvas.value.width : 1))

/**
 * 选中框尺寸按预览缩放对齐自由编辑画布。
 *
 * fabric 的 13px 方角、1px 边框、40px 旋转柄都是「画布像素」，画布被 CSS 缩到预览尺寸时
 * 它们会一起缩小。这里用同一个 `scale` 换算成屏幕像素，两边看起来才完全一致。
 */
const selMetrics = computed<Record<string, string>>(() => {
  const s = scale.value || 1
  return {
    '--xp-handle': `${13 * s}px`,
    '--xp-handle-half': `${6.5 * s}px`,
    '--xp-line': `${Math.max(0.5, s)}px`,
    '--xp-rot-offset': `${40 * s}px`,
  }
})

/**
 * 画布上的图片层：只在「没走主进程渲染」时用 CSS 拼（渲染出来的图已经含背景与图片）。
 *
 * 描边用 `box-shadow: 0 0 0 Npx` 而不是 `border`：前者不占布局，图片矩形（left/top/宽高）
 * 与 geometry 完全一致，后者会把元素撑大 2N 导致和命中框错位。
 */
const imageStyle = computed(() => {
  const s = scale.value
  const layout = canvas.value
  const rect = layout.image
  const style: Record<string, string> = {
    left: `${rect.x * s}px`,
    top: `${rect.y * s}px`,
    width: `${rect.width * s}px`,
    height: `${rect.height * s}px`,
  }
  if (layout.rotation) style.transform = `rotate(${layout.rotation}deg)`
  const config = props.settings.canvas
  if (config?.enabled) {
    if (layout.radius > 0) style.borderRadius = `${layout.radius * s}px`
    const shadows: string[] = []
    if (layout.borderWidth > 0) shadows.push(`0 0 0 ${Math.max(1, layout.borderWidth * s)}px ${config.borderColor}`)
    if (config.shadow && config.shadowOpacity > 0) {
      // CSS 的 blur-radius ≈ 2 × sigma（sharp 的 blur 参数），换算一下两边观感才对得上
      shadows.push(`0 ${layout.shadowOffsetY * s}px ${layout.shadowBlur * 2 * s}px rgba(0,0,0,${config.shadowOpacity})`)
    }
    if (shadows.length) style.boxShadow = shadows.join(', ')
  }
  return style
})

/** 图片选中框：包住「图片 + 描边」，跟着 rotation 一起转 */
const imageSelStyle = computed(() => {
  const layout = canvas.value
  const s = scale.value
  const box = layout.bounds
  if (!box.width || !box.height) return {}
  return {
    left: `${layout.centerX * s}px`,
    top: `${layout.centerY * s}px`,
    width: `${box.width * s}px`,
    height: `${box.height * s}px`,
    transform: `translate(-50%, -50%) rotate(${layout.rotation}deg)`,
    ...selMetrics.value,
  }
})

/** 画布上当前该画哪种框：图片页签画图片框，文字页签画文字框，画布页签不画 */
const activeSelStyle = computed(() => {
  if (!selVisible.value) return {}
  if (props.focus === 'image') return props.settings.canvas.enabled ? imageSelStyle.value : {}
  if (!isTextFocus.value) return {}
  return selStyle.value
})

const hasActiveBox = computed(() => Object.keys(activeSelStyle.value).length > 0)

const canvasBackground = computed(() =>
  props.settings.canvas?.enabled ? props.settings.canvas.color : 'transparent',
)

/** 画布比例按钮：3 列两行放得下，标签取最短写法 */
const ratioOptions = EXPORT_CANVAS_RATIOS.map((item) => ({
  value: item.value,
  label: item.label,
  short: item.value === 'original' ? '跟随' : item.value,
}))

/** 常用底色：白 / 米 / 浅灰 / 深灰 / 墨黑 / 暖粉 —— 做「卡片底」都好搭 */
const CANVAS_SWATCHES = ['#ffffff', '#f5f1e8', '#eef2f6', '#334155', '#111111', '#f6e3d5']

function offsetShort(value: number, negative: string, positive: string): string {
  const percent = Math.round(value * 100)
  if (!percent) return '居中'
  return percent > 0 ? `${positive}${percent}%` : `${negative}${-percent}%`
}

/** 图片实际画到画布上的比例（旋转/描边会被外接盒压一次，和滑杆上的值可能不同） */
const effectiveImageLabel = computed(() => {
  const naturalW = natural.value.w
  if (!naturalW || !canvas.value.image.width) return '—'
  return `${Math.round((canvas.value.image.width / naturalW) * 100)}%`
})

/** 滑杆值超过当前角度能放下的上限 = 已经被压过，提示一句 */
const rotationSqueezed = computed(() => {
  const { w, h } = natural.value
  if (!w || !h || !props.settings.canvas.enabled) return false
  const limit = maxCanvasImageScale(w, h, props.settings.canvas)
  return props.settings.canvas.imageScale > limit + 0.005
})

/** 图片页签里点「开启画布」：顺手把框选出来，不用再点一次图片 */
function enableCanvas() {
  props.settings.canvas.enabled = true
  selVisible.value = true
}

let hostObserver: ResizeObserver | null = null
watch(stageHostRef, (element) => {
  hostObserver?.disconnect()
  hostObserver = null
  if (!element) return
  hostObserver = new ResizeObserver((entries) => {
    const rect = entries[0]?.contentRect
    if (rect) hostBox.value = { w: rect.width, h: rect.height }
  })
  hostObserver.observe(element)
  const rect = element.getBoundingClientRect()
  hostBox.value = { w: rect.width, h: rect.height }
})

// ========== 图片与渲染 ==========
const renderedUrl = ref('')
const renderBusy = ref(false)
/** 正在拖/缩/转图片：这几帧用 CSS 层实时跟手，别等主进程重渲染 */
const imageEditing = ref(false)
const imageFailed = ref(false)
let renderTimer: number | null = null
let renderToken = 0

const displaySrc = computed(() => renderedUrl.value || currentItem.value?.imageUrl || '')

/** 读原始尺寸：拖拽坐标换算、SVG 尺寸都靠它 */
function loadNatural(url: string) {
  natural.value = { w: 0, h: 0 }
  imageFailed.value = false
  if (!url) return
  const image = new Image()
  image.onload = () => {
    natural.value = { w: image.naturalWidth, h: image.naturalHeight }
  }
  image.onerror = () => { imageFailed.value = true }
  image.src = url
}

function scheduleRender(delay = 320) {
  if (renderTimer) window.clearTimeout(renderTimer)
  renderTimer = window.setTimeout(() => { void runRender() }, delay)
}

/**
 * 让主进程渲染一版纹理底图。
 *
 * 没开纹理时不发请求，直接用原图 —— 省一次几十毫秒的往返。
 * 水印/页码不进这张底图：它们是同一段 SVG 叠在上面的，改颜色/字号不必往返主进程。
 */
async function runRender() {
  const item = currentItem.value
  if (!item) return
  if (!props.settings.texture.enabled) {
    renderedUrl.value = ''
    renderBusy.value = false
    return
  }
  const token = ++renderToken
  renderBusy.value = true
  try {
    const result = await comicLongExport.preview({
      url: item.imageUrl,
      settings: JSON.parse(JSON.stringify(toRaw(props.settings))),
      pageText: pageText.value,
      stage: 'base',
      maxSize: 1400,
    })
    if (token !== renderToken) return
    renderedUrl.value = result.success && result.dataUrl ? result.dataUrl : ''
  } catch {
    if (token === renderToken) renderedUrl.value = ''
  } finally {
    if (token === renderToken) renderBusy.value = false
  }
}

const overlayUrl = computed(() => {
  const { w, h } = canvasSize.value
  if (!w || !h) return ''
  const svg = buildExportOverlaySvg(props.settings, { width: w, height: h }, pageText.value)
  return svg ? svgDataUrl(svg) : ''
})

// ========== 图层几何（命中 / 选中框 / 夹取） ==========
interface LayerBox {
  kind: 'watermark' | 'pageNumber'
  index: number
  layer: LongExportTextLayer
  /** 文字块（含底衬外扩）的中心 */
  centerX: number
  centerY: number
  /** 含底衬外扩的尺寸（未旋转） */
  width: number
  height: number
  /** 旋转后外接盒尺寸：夹取边界用它，斜着的字才不会露到画外 */
  boxWidth: number
  boxHeight: number
  rotation: number
}

function layerBox(kind: 'watermark' | 'pageNumber', index: number): LayerBox | null {
  const { w, h } = canvasSize.value
  if (!w || !h) return null
  const group = kind === 'watermark' ? props.settings.watermark : props.settings.pageNumber
  if (!group.enabled) return null
  // 随机散落的位置由种子推导，参数区改的是模板层；
  // 在画布上画出「模板位置」的框只会误导（散落副本根本不在那儿）
  if (kind === 'watermark' && props.settings.watermark.random.enabled) return null
  const layer = group.layers[index]
  if (!layer) return null
  const text = kind === 'watermark' ? layer.text : pageText.value
  if (!text.trim()) return null
  // 🔴 度量必须走 `resolveTextBlock`（含自动折行）：它也是导出 SVG 的口径。
  // 自己 split('\n') 量一遍的话，长文字折行后框会比字窄，第二行顶出框外。
  const res = resolveTextBlock(layer, text, w)

  // 🔴 夹边与 SVG 用同一套盒子（`resolveTextGeometry`），框才可能既贴合又不露到画外
  const geo = resolveTextGeometry(
    layer,
    { width: w, height: h, blockWidth: res.inkWidth, blockHeight: res.inkHeight },
    layer.rotation,
    res.padding,
  )
  const box = rotatedBoxSize(res.width, res.height, layer.rotation)
  return {
    kind,
    index,
    layer,
    centerX: geo.x,
    centerY: geo.y,
    width: res.width,
    height: res.height,
    boxWidth: box.width,
    boxHeight: box.height,
    rotation: layer.rotation,
  }
}

/** 选中框：就是当前页签的当前层（文字）。图片/画布有自己的框，见 `activeSelStyle` */
const selBox = computed<LayerBox | null>(() => {
  if (!selVisible.value || !isTextFocus.value) return null
  return layerBox(props.focus as 'watermark' | 'pageNumber', currentIndex.value)
})

const selStyle = computed(() => {
  const box = selBox.value
  if (!box) return {}
  const s = scale.value
  const sw = display.value.w
  const sh = display.value.h
  if (!sw || !sh) return {}
  // 屏幕上的最小可操作尺寸：字号极小时框只有几像素高，四角手柄会叠成一坨点不中
  const minNatural = 12 / Math.max(0.0001, s)
  const wN = Math.max(box.width, minNatural)
  const hN = Math.max(box.height, minNatural)
  // 兜底夹取：连旋转后的外接盒一起夹进图片，框（含手柄）绝不会画到画外
  const rot = rotatedBoxSize(wN, hN, box.rotation)
  const cx = clampCenter(box.centerX * s, rot.width * s, sw)
  const cy = clampCenter(box.centerY * s, rot.height * s, sh)
  return {
    left: `${cx}px`,
    top: `${cy}px`,
    width: `${wN * s}px`,
    height: `${hN * s}px`,
    transform: `translate(-50%, -50%) rotate(${box.rotation}deg)`,
    ...selMetrics.value,
  }
})

const HANDLES = [
  { id: 'nw', x: 0, y: 0, cursor: 'nwse-resize' },
  { id: 'ne', x: 1, y: 0, cursor: 'nesw-resize' },
  { id: 'sw', x: 0, y: 1, cursor: 'nesw-resize' },
  { id: 'se', x: 1, y: 1, cursor: 'nwse-resize' },
] as const

// 缩放/旋转时给一个数值反馈（屏幕上没有面板可看，看不到「现在多大」就不敢放手）
const tipText = ref('')
let tipTimer: number | null = null
/** 松手后让数值多停 900ms：手放开了才敢确认「是不是要那么大」 */
function flashTip(text: string) {
  tipText.value = text
  if (tipTimer) window.clearTimeout(tipTimer)
  tipTimer = window.setTimeout(() => { tipText.value = '' }, 900)
}
const tipStyle = computed(() => {
  const s = scale.value
  if (props.focus === 'image') {
    const layout = canvas.value
    if (!layout.width) return {}
    return {
      left: `${layout.centerX * s}px`,
      top: `${(layout.centerY + layout.bounds.height / 2) * s + 14}px`,
      transform: 'translateX(-50%)',
    }
  }
  const box = selBox.value
  if (!box) return {}
  return {
    left: `${box.centerX * s}px`,
    top: `${(box.centerY + box.boxHeight / 2) * s + 14}px`,
    transform: 'translateX(-50%)',
  }
})

/**
 * 底部一行提示：只说「现在能做什么」，一句说完。
 *
 * 以前没选中时挂一长串「点一下 → 然后拖动 / 拖角缩放 / 拖顶部圆点旋转」，
 * 用户根本没读进去；手柄就画在框上，选中之后自己会看到。
 */
const hintText = computed(() => {
  if (props.focus === 'canvas') return '在右栏改比例与底色'
  if (props.focus === 'image') {
    return props.settings.canvas.enabled ? '拖动移位 · 拖角缩放 · 圆点旋转' : '画布未启用：输出就是图片本身'
  }
  if (props.focus === 'watermark' && props.settings.watermark.random.enabled
    && props.settings.watermark.enabled) {
    return '随机散落 · 右栏调份数 / 角度 / 字号 / 透明度'
  }
  if (selBox.value) return '拖动移位 · 拖角缩放 · 圆点旋转 · Delete 删层'
  // 框没出来要说清原因，否则用户会一直点、以为是坏了
  const group = props.focus === 'watermark' ? props.settings.watermark : props.settings.pageNumber
  if (!group.layers.length) return '图层已删光：右栏点 + 新建'
  if (!group.enabled) return `${focusLabel.value}未启用：右栏打开开关`
  const text = props.focus === 'watermark' ? (currentLayer.value?.text ?? '') : pageText.value
  if (!text.trim()) return '先在右栏填上文字'
  return `点图上的${focusLabel.value}可选中`
})

const guideX = ref<number | null>(null)
const guideY = ref<number | null>(null)

type DragState =
  | {
    mode: 'move-text'
    pointerId: number
    layer: LongExportTextLayer
    startClientX: number
    startClientY: number
    centerX: number
    centerY: number
    boxWidth: number
    boxHeight: number
  }
  | {
    mode: 'resize-text'
    pointerId: number
    layer: LongExportTextLayer
    centerX: number
    centerY: number
    startDist: number
    startFontSizePct: number
    text: string
  }
  | {
    mode: 'rotate-text'
    pointerId: number
    layer: LongExportTextLayer
    centerX: number
    centerY: number
    startAngle: number
    startRotation: number
  }
  | {
    mode: 'move-image'
    pointerId: number
    startClientX: number
    startClientY: number
    startOffsetX: number
    startOffsetY: number
  }
  | {
    mode: 'resize-image'
    pointerId: number
    centerX: number
    centerY: number
    startDist: number
    startScale: number
  }
  | {
    mode: 'rotate-image'
    pointerId: number
    centerX: number
    centerY: number
    startAngle: number
    startRotation: number
  }

let drag: DragState | null = null

function toNaturalPoint(event: PointerEvent): { x: number; y: number } | null {
  const element = stageRef.value
  if (!element) return null
  const rect = element.getBoundingClientRect()
  if (!rect.width || !rect.height) return null
  return {
    x: ((event.clientX - rect.left) / rect.width) * canvasSize.value.w,
    y: ((event.clientY - rect.top) / rect.height) * canvasSize.value.h,
  }
}

/** 命中判定：把点反旋转回文字块的局部坐标再比，斜着的字不会「点旁边也中」 */
function hitBox(box: LayerBox, point: { x: number; y: number }): boolean {
  const rad = (-box.rotation * Math.PI) / 180
  const dx = point.x - box.centerX
  const dy = point.y - box.centerY
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
  // 命中区比选框略大：字号很小时也要点得中（框已含底衬外扩，这里只补一点点）
  const pad = Math.max(3, box.height * 0.12)
  return Math.abs(lx) <= box.width / 2 + pad && Math.abs(ly) <= box.height / 2 + pad
}

/** 图片命中：把点反旋转到图片局部坐标。命中区是「含描边」的外接盒 */
function hitImage(point: { x: number; y: number }): boolean {
  if (!props.settings.canvas.enabled) return false
  const { w, h } = natural.value
  if (!w || !h) return false
  const layout = canvas.value
  if (!layout.width || !layout.bounds.width) return false
  const rad = (-layout.rotation * Math.PI) / 180
  const dx = point.x - layout.centerX
  const dy = point.y - layout.centerY
  const lx = dx * Math.cos(rad) - dy * Math.sin(rad)
  const ly = dx * Math.sin(rad) + dy * Math.cos(rad)
  return Math.abs(lx) <= layout.bounds.width / 2 && Math.abs(ly) <= layout.bounds.height / 2
}

function onPointerDown(event: PointerEvent) {
  const point = toNaturalPoint(event)
  if (!point) return

  // 当前页签的图层优先，且后画的在上层 → 倒序命中
  const kinds: Array<'watermark' | 'pageNumber'> = props.focus === 'watermark'
    ? ['watermark', 'pageNumber']
    : ['pageNumber', 'watermark']
  let hit: LayerBox | null = null
  for (const kind of kinds) {
    const list = kind === 'watermark' ? props.settings.watermark.layers : props.settings.pageNumber.layers
    for (let i = list.length - 1; i >= 0; i -= 1) {
      const box = layerBox(kind, i)
      if (!box || !hitBox(box, point)) continue
      hit = box
      break
    }
    if (hit) break
  }

  // 文字优先于图片：水印压在图上时点它选中的是水印，不会误选图片
  if (!hit && hitImage(point)) {
    emit('update:focus', 'image')
    selVisible.value = true
    drag = {
      mode: 'move-image',
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startOffsetX: props.settings.canvas.offsetX,
      startOffsetY: props.settings.canvas.offsetY,
    }
    tipText.value = ''
    imageEditing.value = true
    stageRef.value?.setPointerCapture(event.pointerId)
    event.preventDefault()
    return
  }

  // 点空白（含画布上图片外的底色）= 取消选中，不改任何设置
  if (!hit) {
    deselect()
    return
  }

  if (hit.kind !== props.focus) emit('update:focus', hit.kind)
  layerIndex[hit.kind] = hit.index
  selVisible.value = true

  drag = {
    mode: 'move-text',
    pointerId: event.pointerId,
    layer: hit.layer,
    startClientX: event.clientX,
    startClientY: event.clientY,
    centerX: hit.centerX,
    centerY: hit.centerY,
    boxWidth: hit.boxWidth,
    boxHeight: hit.boxHeight,
  }
  tipText.value = ''
  stageRef.value?.setPointerCapture(event.pointerId)
  event.preventDefault()
}

/** 拖四角：文字等比缩放（只改字号）；图片等比缩放（只改 imageScale） */
function startResize(event: PointerEvent) {
  const point = toNaturalPoint(event)
  if (!point) return

  if (props.focus === 'image') {
    if (!props.settings.canvas.enabled) return
    const layout = canvas.value
    const dist = Math.hypot(point.x - layout.centerX, point.y - layout.centerY)
    drag = {
      mode: 'resize-image',
      pointerId: event.pointerId,
      centerX: layout.centerX,
      centerY: layout.centerY,
      startDist: Math.max(1, dist),
      startScale: props.settings.canvas.imageScale,
    }
    imageEditing.value = true
    stageRef.value?.setPointerCapture(event.pointerId)
    tipText.value = `缩放 ${Math.round(props.settings.canvas.imageScale * 100)}%`
    return
  }

  const box = selBox.value
  if (!box) return
  const dist = Math.hypot(point.x - box.centerX, point.y - box.centerY)
  drag = {
    mode: 'resize-text',
    pointerId: event.pointerId,
    layer: box.layer,
    centerX: box.centerX,
    centerY: box.centerY,
    startDist: Math.max(1, dist),
    startFontSizePct: box.layer.fontSizePct,
    text: box.kind === 'watermark' ? box.layer.text : pageText.value,
  }
  stageRef.value?.setPointerCapture(event.pointerId)
  tipText.value = `字号 ${box.layer.fontSizePct.toFixed(1)}%`
}

/** 拖顶部圆点：文字 / 图片都绕自己的中心旋转，15° 吸附 */
function startRotate(event: PointerEvent) {
  const point = toNaturalPoint(event)
  if (!point) return

  if (props.focus === 'image') {
    if (!props.settings.canvas.enabled) return
    const layout = canvas.value
    drag = {
      mode: 'rotate-image',
      pointerId: event.pointerId,
      centerX: layout.centerX,
      centerY: layout.centerY,
      startAngle: pointerAngle(point, layout.centerX, layout.centerY),
      startRotation: layout.rotation,
    }
    imageEditing.value = true
    stageRef.value?.setPointerCapture(event.pointerId)
    tipText.value = `${Math.round(layout.rotation)}°`
    return
  }

  const box = selBox.value
  if (!box) return
  drag = {
    mode: 'rotate-text',
    pointerId: event.pointerId,
    layer: box.layer,
    centerX: box.centerX,
    centerY: box.centerY,
    startAngle: pointerAngle(point, box.centerX, box.centerY),
    startRotation: box.layer.rotation,
  }
  stageRef.value?.setPointerCapture(event.pointerId)
  tipText.value = `${Math.round(box.layer.rotation)}°`
}

function pointerAngle(point: { x: number; y: number }, cx: number, cy: number): number {
  return (Math.atan2(point.y - cy, point.x - cx) * 180) / Math.PI
}

/**
 * 中心固定时，字号能放大到的上限：文字块宽高都与字号成正比，
 * 所以「可用半宽 / 当前外接盒半宽」就是还能放大多少倍。不夹住的话
 * 一放大就会被 `resolveTextGeometry` 顶回中间，手感像「拖不动」。
 */
function maxFontSizePct(layer: LongExportTextLayer, cx: number, cy: number, text: string): number {
  const { w, h } = canvasSize.value
  if (!w || !h) return 20
  const res = resolveTextBlock(layer, text, w)
  if (res.width <= 0 || res.height <= 0) return 20
  // 外扩（底衬/描边/阴影）随字号线性长，所以「可用宽度 ÷ 当前盒宽」仍是可放大倍数
  const box = rotatedBoxSize(res.width, res.height, layer.rotation)
  const halfW = Math.max(1, Math.min(cx, w - cx))
  const halfH = Math.max(1, Math.min(cy, h - cy))
  const limit = Math.min((halfW * 2) / box.width, (halfH * 2) / box.height)
  return clampNumber(layer.fontSizePct * limit, 0.6, 20)
}

function onPointerMove(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  const { w, h } = canvasSize.value
  if (!w || !h) return
  const screenScale = Math.max(0.05, scale.value)

  if (drag.mode === 'move-image') {
    // 越界不在这里夹：布局函数会按外接盒把它按住，松手时再写回合法值（拖动才跟手）
    const offsetX = drag.startOffsetX + (event.clientX - drag.startClientX) / screenScale / w
    const offsetY = drag.startOffsetY + (event.clientY - drag.startClientY) / screenScale / h

    // 吸附画布正中心：offset = 0 就是「图片中心 = 画布中心」，旋转绕中心不改变这个关系，
    // 所以判 offset 而不是判矩形，旋转 45° 也不会吸不上。阈值 8 屏幕像素，跟着缩放走。
    const snapped = snapImageOffset(
      offsetX,
      offsetY,
      8 / screenScale / w,
      8 / screenScale / h,
    )
    guideX.value = snapped.snappedX ? w / 2 : null
    guideY.value = snapped.snappedY ? h / 2 : null

    // 再过一道整数百分比停顿（-12% / 5% 这种）：中心已经归零的轴不要再被推开
    props.settings.canvas.offsetX = snapped.snappedX ? 0 : snapToStep(snapped.offsetX, 0.01, 0.004)
    props.settings.canvas.offsetY = snapped.snappedY ? 0 : snapToStep(snapped.offsetY, 0.01, 0.004)
    return
  }

  if (drag.mode === 'move-text') {
    const threshold = 9 / screenScale
    const ratio = 1 / screenScale

    let centerX = drag.centerX + (event.clientX - drag.startClientX) * ratio
    let centerY = drag.centerY + (event.clientY - drag.startClientY) * ratio

    // 吸附只留「正中心」两条中线（用户口径：辅助线只留中间正中心的吸附）
    guideX.value = null
    guideY.value = null
    if (Math.abs(centerX - w / 2) < threshold) { centerX = w / 2; guideX.value = w / 2 }
    if (Math.abs(centerY - h / 2) < threshold) { centerY = h / 2; guideY.value = h / 2 }

    // 夹进图内：按旋转后的外接盒算，拖不出边缘
    centerX = clampCenter(centerX, drag.boxWidth, w)
    centerY = clampCenter(centerY, drag.boxHeight, h)

    drag.layer.mode = 'free'
    // 位置也吸整数百分比：38.4% 这种数字很难在两个方向上复现。
    // 吸完再夹一道 —— 贴边处 99% 会被吸到边界外半个框，`resolveTextGeometry` 又会把它顶回来，
    // 松手瞬间会看到框跳一下。
    drag.layer.freeX = clampCenter(snapToStep(centerX / w, 0.01, 0.004) * w, drag.boxWidth, w) / w
    drag.layer.freeY = clampCenter(snapToStep(centerY / h, 0.01, 0.004) * h, drag.boxHeight, h) / h
    return
  }

  const point = toNaturalPoint(event)
  if (!point) return

  if (drag.mode === 'resize-image') {
    const dist = Math.hypot(point.x - drag.centerX, point.y - drag.centerY)
    const limit = maxCanvasImageScale(natural.value.w, natural.value.h, props.settings.canvas)
    const target = drag.startScale * (dist / drag.startDist)
    // 上限按「旋转后外接盒能放下」算，否则拖到 100% 也不会再变大，手感像卡住。
    // 整数百分比停顿（85% / 90%）后再夹一次，吸过头也不会越过上限。
    props.settings.canvas.imageScale = clampNumber(
      snapToStep(target, 0.01, 0.004),
      Math.min(0.3, limit),
      limit,
    )
    tipText.value = `缩放 ${Math.round(props.settings.canvas.imageScale * 100)}%`
    return
  }

  if (drag.mode === 'rotate-image') {
    const delta = pointerAngle(point, drag.centerX, drag.centerY) - drag.startAngle
    props.settings.canvas.rotation = normalizeRotation(snapAngle(drag.startRotation + delta))
    tipText.value = `${Math.round(props.settings.canvas.rotation)}°`
    return
  }

  if (drag.mode === 'resize-text') {
    const dist = Math.hypot(point.x - drag.centerX, point.y - drag.centerY)
    const target = drag.startFontSizePct * (dist / drag.startDist)
    const limit = maxFontSizePct(drag.layer, drag.centerX, drag.centerY, drag.text)
    // 字号吸整数（7% / 12%）：百分比参数靠拖很难停在整上，吸完再夹一次上限
    const next = clampNumber(snapToStep(Math.min(target, limit), 1, 0.28), 0.6, 20)
    drag.layer.fontSizePct = Number(next.toFixed(2))
    tipText.value = `字号 ${Number(drag.layer.fontSizePct.toFixed(2))}%`
    return
  }

  // rotate-text
  const delta = pointerAngle(point, drag.centerX, drag.centerY) - drag.startAngle
  let next = drag.startRotation + delta
  while (next > 180) next -= 360
  while (next < -180) next += 360
  drag.layer.rotation = snapAngle(next)
  tipText.value = `${drag.layer.rotation}°`
}

/** 与 `resolveTextGeometry` 同一套夹取规则：盒子比图还大就居中 */
function clampCenter(center: number, boxSize: number, canvasSize: number): number {
  const half = boxSize / 2
  if (boxSize >= canvasSize) return canvasSize / 2
  return Math.min(canvasSize - half, Math.max(half, center))
}

function onPointerUp(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointerId) return
  if (stageRef.value?.hasPointerCapture(event.pointerId)) stageRef.value.releasePointerCapture(event.pointerId)
  // 拖动图片是「临时越界、显示时夹住」，松手把真实值收回合法范围，下次拖才不会从越界位置起算
  if (drag.mode === 'move-image') {
    const { w, h } = natural.value
    const clamped = clampImageOffset(w, h, props.settings.canvas)
    props.settings.canvas.offsetX = Number(clamped.offsetX.toFixed(4))
    props.settings.canvas.offsetY = Number(clamped.offsetY.toFixed(4))
  }
  imageEditing.value = false
  const handled = drag.mode !== 'move-text' && drag.mode !== 'move-image'
  drag = null
  guideX.value = null
  guideY.value = null
  if (handled) flashTip(tipText.value)
  else tipText.value = ''
}

// ========== 键盘：方向键微调 / Delete 删层 / Esc 取消选中 ==========
function onKeydown(event: KeyboardEvent) {
  if (!visible.value) return
  const target = event.target as HTMLElement | null
  // 在输入框里打字时不要抢键（Backspace 会删层、方向键会挪水印）
  if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return

  if (event.key === 'Escape') {
    deselect()
    return
  }
  // 🔴 Delete 只在**画布上已经选中这一层**时才响应：没选中就按 Delete，删的是「当前页签的层」，
  //    用户根本不知道自己删掉了哪一层（水印还没点就被删了）。Backspace 一律不删层。
  if (event.key === 'Delete') {
    if (!selBox.value || !currentLayer.value) return
    event.preventDefault()
    removeLayer()
    return
  }
  const deltas: Record<string, [number, number]> = {
    ArrowLeft: [-1, 0],
    ArrowRight: [1, 0],
    ArrowUp: [0, -1],
    ArrowDown: [0, 1],
  }
  const delta = deltas[event.key]
  if (!delta) return
  const amount = event.shiftKey ? 0.02 : 0.004

  // 图片：以「实际生效的中心」为基准挪，越界被夹过时按一下也不会不动
  if (props.focus === 'image') {
    if (!props.settings.canvas.enabled) return
    const { w, h } = canvasSize.value
    if (!w || !h) return
    event.preventDefault()
    const layout = canvas.value
    // 方向键也吸中心：一步 0.4%，攒到中心附近直接归零，否则永远差半个步长
    const snapped = snapImageOffset(
      (layout.centerX - w / 2) / w + delta[0] * amount,
      (layout.centerY - h / 2) / h + delta[1] * amount,
      amount / 2,
      amount / 2,
    )
    props.settings.canvas.offsetX = clampNumber(snapped.offsetX, -0.4, 0.4)
    props.settings.canvas.offsetY = clampNumber(snapped.offsetY, -0.4, 0.4)
    return
  }

  const layer = currentLayer.value
  const box = selBox.value
  if (!layer || !box) return
  const { w, h } = canvasSize.value
  if (!w || !h) return
  event.preventDefault()
  const baseX = layer.mode === 'free' ? layer.freeX * w : box.centerX
  const baseY = layer.mode === 'free' ? layer.freeY * h : box.centerY
  layer.mode = 'free'
  layer.freeX = clamp01((baseX + delta[0] * w * amount) / w)
  layer.freeY = clamp01((baseY + delta[1] * h * amount) / h)
}

// ========== 常用预设（作用于当前层） ==========
function applyPreset(kind: 'watermark' | 'pageNumber', preset: 'corner' | 'badge') {
  if (kind !== props.focus) emit('update:focus', kind)
  // 图层被删光时点预设：先把层建出来，否则点了没反应
  const list = kind === 'watermark' ? props.settings.watermark.layers : props.settings.pageNumber.layers
  if (!list.length) {
    list.push(defaultTextLayer({ text: kind === 'watermark' ? '© 作者名' : '' }))
  }
  layerIndex[kind] = 0
  selVisible.value = true
  const target = list[0]
  if (!target) return
  if (preset === 'corner') {
    target.mode = 'anchor'
    target.anchor = 'bottom-right'
    target.marginXPct = 4
    target.marginYPct = 3
    target.fontSizePct = 3
    target.bgEnabled = false
    target.strokeEnabled = false
    target.shadowEnabled = true
    target.shadowColor = '#000000'
    target.shadowOpacity = 0.55
    target.shadowOffsetPct = 0.055
    target.shadowBlurPct = 0
    target.rotation = 0
  } else {
    target.mode = 'anchor'
    target.anchor = 'bottom-center'
    target.marginXPct = 4
    target.marginYPct = 3
    target.fontSizePct = 2.6
    target.bgEnabled = true
    target.bgColor = '#ffffff'
    target.bgOpacity = 0.88
    target.bgRadiusPct = 0.28
    target.color = '#111111'
    target.bold = true
    target.strokeEnabled = false
    target.shadowEnabled = false
    target.rotation = 0
  }
}

function step(direction: -1 | 1) {
  const total = props.items.length
  if (total < 2) return
  emit('update:index', (props.index + direction + total) % total)
}

// ========== 生命周期 ==========
watch(visible, async (isVisible) => {
  if (!isVisible) {
    if (renderTimer) window.clearTimeout(renderTimer)
    renderedUrl.value = ''
    return
  }
  // 打开预览时才默认选中一层；之后取消选中再翻图**不**自动选回来（见 `deselect`）
  selVisible.value = true
  await nextTick()
  loadNatural(currentItem.value?.imageUrl ?? '')
  scheduleRender(60)
}, { immediate: true })

// 切页签就是「换选中对象」：切到文字/图片直接把框亮出来，切到画布则收掉（画布没有可拖的框）
watch(() => props.focus, (next) => {
  if (next === 'canvas') selVisible.value = false
  else if (next === 'image') selVisible.value = !!props.settings.canvas.enabled
  else selVisible.value = true
})

// 纹理/尺寸/页码文字变了才需要重渲染；只调水印颜色之类的纯 DOM 层改动不必往返主进程。
// 🔴 画布参数也要盯着：开了纹理时 `renderedUrl` 是主进程按画布合成好的整张底图，
//    比例/缩放/旋转/描边任何一个变了，那张底图就过期了（不改 watch 会看到旧画布尺寸）。
watch(
  () => [
    props.settings.texture.enabled,
    props.settings.texture.strength,
    props.settings.texture.density,
    props.settings.texture.angle,
    props.settings.texture.grain,
    props.settings.texture.darkOnly,
    props.settings.sanitize.enabled,
    props.settings.sanitize.noise,
    props.settings.sanitize.microRotate,
    props.settings.pageNumber.template,
    props.settings.pageNumber.startAt,
    props.settings.pageNumber.step,
    props.settings.canvas.enabled,
    props.settings.canvas.ratio,
    props.settings.canvas.color,
    props.settings.canvas.imageScale,
    props.settings.canvas.offsetX,
    props.settings.canvas.offsetY,
    props.settings.canvas.rotation,
    props.settings.canvas.radiusPct,
    props.settings.canvas.border,
    props.settings.canvas.borderColor,
    props.settings.canvas.borderWidthPct,
    props.settings.canvas.shadow,
    props.settings.canvas.shadowOpacity,
    props.settings.canvas.shadowBlurPct,
    props.settings.canvas.shadowOffsetYPct,
  ],
  () => { if (visible.value) scheduleRender() },
)

// 翻图只换图，不动选中态：用户刚取消选中，换一张又冒出框等于没取消掉
watch(
  () => [currentItem.value?.panelId, currentItem.value?.imageUrl] as const,
  ([, url]) => {
    if (!visible.value) return
    loadNatural(url ?? '')
    scheduleRender(30)
  },
)

watch(visible, (isVisible) => {
  if (isVisible) window.addEventListener('keydown', onKeydown)
  else window.removeEventListener('keydown', onKeydown)
}, { immediate: true })

onBeforeUnmount(() => {
  hostObserver?.disconnect()
  if (renderTimer) window.clearTimeout(renderTimer)
  if (tipTimer) window.clearTimeout(tipTimer)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<style scoped>
.xp-dialog {
  background: #ffffff;
}
html.dark .xp-dialog {
  background: #0f172a;
}
.xp-chip {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 24px;
  padding: 0 7px;
  border-radius: 6px;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  background: rgba(0, 0, 0, 0.04);
  font-size: 10px;
  color: var(--text-secondary, #64748b);
  transition: color 0.15s, background 0.15s, border-color 0.15s;
}
.xp-chip:hover:not(:disabled) {
  background: rgba(0, 0, 0, 0.08);
  color: var(--text-primary, #0f172a);
}
.xp-chip.is-on {
  border-color: rgba(6, 182, 212, 0.5);
  background: rgba(6, 182, 212, 0.14);
  color: #0e7490;
}
html.dark .xp-chip {
  background: rgba(255, 255, 255, 0.06);
  color: var(--text-secondary, #9ca3af);
}
html.dark .xp-chip:hover:not(:disabled) {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
html.dark .xp-chip.is-on {
  border-color: rgba(34, 211, 238, 0.55);
  background: rgba(6, 182, 212, 0.2);
  color: #a5f3fc;
}
.xp-chip:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}

/* ===== 画布上的选中框（与自由编辑画布完全一致） =====
   参考单图调整「自由编辑」左侧画布（fabric 默认选中框）：
   浅蓝 rgb(178,204,255) 描边、13px 空心方形手柄、顶部 40px 处一个同样的方形旋转柄。
   尺寸统一由 `selMetrics` 按预览缩放换算（fabric 的手柄是画布像素，画布缩小时一起缩）。 */
.xp-select {
  position: absolute;
  pointer-events: none;
  transform-origin: center center;
}
.xp-select::after {
  content: '';
  position: absolute;
  inset: calc(-0.5 * var(--xp-line, 1px));
  border: var(--xp-line, 1px) solid rgb(178, 204, 255);
  border-radius: 0;
}
.xp-handle {
  position: absolute;
  width: var(--xp-handle, 13px);
  height: var(--xp-handle, 13px);
  box-sizing: border-box;
  border-radius: 0;
  background: transparent;
  border: var(--xp-line, 1px) solid rgb(178, 204, 255);
  pointer-events: auto;
}
.xp-rot-stem {
  position: absolute;
  left: 50%;
  top: calc(-1 * var(--xp-rot-offset, 40px));
  width: var(--xp-line, 1px);
  height: var(--xp-rot-offset, 40px);
  background: rgb(178, 204, 255);
}
.xp-rot {
  position: absolute;
  left: 50%;
  top: calc(-1 * (var(--xp-rot-offset, 40px) + var(--xp-handle-half, 6.5px)));
  width: var(--xp-handle, 13px);
  height: var(--xp-handle, 13px);
  margin-left: calc(-1 * var(--xp-handle-half, 6.5px));
  box-sizing: border-box;
  border-radius: 0;
  background: transparent;
  border: var(--xp-line, 1px) solid rgb(178, 204, 255);
  pointer-events: auto;
  cursor: grab;
}
.xp-rot:active {
  cursor: grabbing;
}
.xp-tip {
  position: absolute;
  padding: 1px 6px;
  border-radius: 4px;
  background: rgba(15, 23, 42, 0.72);
  color: rgba(255, 255, 255, 0.92);
  font-size: 10px;
  line-height: 16px;
  white-space: nowrap;
  pointer-events: none;
}

.xp-label {
  font-size: 10px;
  color: var(--text-muted, #64748b);
}
.xp-input {
  height: 26px;
  padding: 0 7px;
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
/* 多行输入（水印文字 / 页码模板）：.xp-input 定死了 24px 高，textarea 要放开 */
.xp-textarea {
  height: auto;
  min-height: 42px;
  padding: 4px 6px;
  line-height: 1.5;
  resize: vertical;
}
/* 原生取色器：默认带内边距和系统边框，不清掉会比旁边输入框高一头 */
.xp-color {
  width: 26px;
  height: 26px;
  flex-shrink: 0;
  padding: 2px;
  background: #fff;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 4px;
  cursor: pointer;
}
.xp-color::-webkit-color-swatch-wrapper {
  padding: 0;
}
.xp-color::-webkit-color-swatch {
  border: none;
  border-radius: 2px;
}
html.dark .xp-color {
  background: rgba(15, 23, 42, 0.55);
}
.xp-slider {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 10px;
  color: var(--text-muted, #64748b);
}
.xp-slider span {
  width: 30px;
  flex-shrink: 0;
  /* 中文标签不许折行：窄列里折成「间/距」两行会被看成两行控件 */
  white-space: nowrap;
}
.xp-slider input {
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
.xp-fade-enter-active,
.xp-fade-leave-active {
  transition: opacity 0.16s ease;
}
.xp-fade-enter-from,
.xp-fade-leave-to {
  opacity: 0;
}
</style>
