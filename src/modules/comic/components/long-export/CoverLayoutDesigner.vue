<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-[135] flex items-center justify-center bg-black/70 p-6"
        @click.self="cancel"
      >
        <div class="flex h-[min(680px,94vh)] w-[min(1000px,95vw)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl">
          <!-- 顶栏 -->
          <div class="flex h-12 shrink-0 items-center gap-2 border-b border-border-subtle px-4">
            <h3 class="text-sm font-semibold text-text-primary">排版格子设计器</h3>
            <span class="text-[10px] text-text-muted">在网格上拖拽框选，每框一次就是一张图的区域</span>
            <div class="flex-1" />
            <button class="text-text-secondary transition-colors hover:text-text-primary" @click="cancel">
              <X :size="16" />
            </button>
          </div>

          <div class="flex min-h-0 flex-1">
            <!-- 左：网格编辑 -->
            <div class="flex min-w-0 flex-1 flex-col p-4">
              <div class="flex items-center gap-3">
                <span class="text-[11px] text-text-secondary">网格</span>
                <!-- 行列合并选择：悬停即预览 r×c，点击一次同时定行列 -->
                <div
                  class="grid grid-cols-4 gap-0.5"
                  @pointerleave="hoverGrid = null"
                >
                  <button
                    v-for="cell in gridSizeCells"
                    :key="cell.key"
                    class="h-4 w-4 rounded-sm border transition-colors"
                    :class="isGridCellActive(cell) ? 'border-cyan-400 bg-cyan-500/40' : 'border-border-subtle bg-app-bg hover:border-cyan-500/50'"
                    @pointerenter="hoverGrid = { r: cell.r, c: cell.c }"
                    @click="setGrid(cell.r + 1, cell.c + 1)"
                  />
                </div>
                <span class="text-[11px] tabular-nums text-text-primary">{{ gridLabel }}</span>
                <div class="ml-auto flex gap-1.5">
                  <button
                    class="rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                    :disabled="!slots.length"
                    @click="undo"
                  >撤销</button>
                  <button
                    class="rounded-md border border-border-subtle px-2 py-1 text-[11px] text-text-secondary transition-colors hover:text-text-primary disabled:opacity-40"
                    :disabled="!slots.length"
                    @click="slots = []"
                  >清空</button>
                </div>
              </div>

              <!-- 网格画板：按可用空间等比放大并居中 -->
              <div ref="boardHost" class="flex min-h-0 flex-1 items-center justify-center py-3">
                <div
                  class="relative touch-none select-none overflow-hidden rounded-lg border-2 border-border-default bg-app-bg shadow-inner"
                  :style="boardStyle"
                >
                  <div
                    class="grid h-full w-full"
                    :style="{
                      gridTemplateColumns: `repeat(${cols}, 1fr)`,
                      gridTemplateRows: `repeat(${rows}, 1fr)`,
                    }"
                  >
                    <div
                      v-for="cell in cells"
                      :key="cell.key"
                      class="border border-border-subtle transition-colors"
                      :class="isOccupied(cell.r, cell.c, slots) ? 'cursor-not-allowed' : 'cursor-crosshair hover:bg-cyan-500/10'"
                      @pointerdown.prevent="startPaint(cell.r, cell.c)"
                      @pointerenter="extendPaint(cell.r, cell.c)"
                    />
                  </div>

                  <!-- 已排好的块 -->
                  <div
                    v-for="(slot, index) in slots"
                    :key="`slot-${index}`"
                    class="pointer-events-none absolute flex items-start justify-between border-2 border-cyan-400/80 bg-cyan-500/25"
                    :style="slotStyle(slot)"
                  >
                    <span class="m-1 flex h-4 w-4 items-center justify-center rounded-full bg-cyan-500 text-[9px] font-semibold text-white">{{ index + 1 }}</span>
                    <button
                      class="pointer-events-auto m-1 flex h-4 w-4 items-center justify-center rounded-full bg-black/40 text-[9px] leading-none text-white/90 transition-colors hover:bg-red-500"
                      title="删除这块"
                      @click.stop="removeSlot(index)"
                    >×</button>
                  </div>

                  <!-- 拖拽预览 -->
                  <div
                    v-if="preview"
                    class="pointer-events-none absolute border-2 border-dashed border-cyan-300 bg-cyan-400/30"
                    :style="previewStyle"
                  />
                </div>
              </div>

              <p class="shrink-0 text-[10px] leading-4 text-text-muted">
                按住拖动框选矩形区域，可以连续框多块；点块右上角 × 删除。切换网格会清空当前排版。
              </p>
            </div>

            <!-- 右：实时预览 -->
            <div class="flex w-[260px] shrink-0 flex-col items-center gap-3 border-l border-border-subtle p-4">
              <span class="self-start text-[11px] text-text-secondary">封面预览</span>
              <div
                class="relative w-full overflow-hidden rounded-lg border border-border-default bg-app-bg"
                :style="{ aspectRatio: String(aspect) }"
              >
                <div
                  v-for="(slot, index) in slots"
                  :key="`preview-${index}`"
                  class="absolute flex items-center justify-center border border-cyan-400/60 bg-gradient-to-br from-cyan-500/30 to-cyan-500/10 text-[11px] font-semibold text-cyan-100"
                  :style="slotStyle(slot)"
                >{{ index + 1 }}</div>
                <span v-if="!slots.length" class="absolute inset-0 flex items-center justify-center text-[11px] text-text-muted">还没排任何块</span>
              </div>
              <div class="w-full space-y-1 text-[10px] leading-4 text-text-muted">
                <p>网格：<b class="font-normal text-text-primary">{{ gridLabel }}</b></p>
                <p>图块：<b class="font-normal text-text-primary">{{ slots.length }}</b> 块<span v-if="slots.length"> · 编辑器里每块可单独平移/缩放</span></p>
                <p v-if="blankRatio > 0">留白：约 {{ Math.round(blankRatio * 100) }}%（未框到的区域导出时是空白）</p>
              </div>
            </div>
          </div>

          <!-- 底栏 -->
          <div class="flex h-12 shrink-0 items-center justify-end gap-2 border-t border-border-subtle px-4">
            <button class="rounded-lg border border-border-subtle px-3 py-1.5 text-[11px] text-text-secondary hover:text-text-primary" @click="cancel">取消</button>
            <button
              class="rounded-lg bg-cyan-500 px-3 py-1.5 text-[11px] font-medium text-white disabled:opacity-50"
              :disabled="!slots.length"
              @click="confirm"
            >完成（{{ slots.length }} 块）</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 封面排版格子设计器（弹窗）：左边 rows×cols 网格上拖拽框选矩形区域，
 * 右边实时预览封面拼贴效果。每框一次生成一个归一化槽位（`x/y/w/h` 均 0~1），
 * 确认后交给封面画布铺图。
 */
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { X } from 'lucide-vue-next'
import type { CoverTemplateSlot } from '@comic/utils/coverLayoutTemplates'

const props = defineProps<{
  /** 弹窗可见（v-model） */
  modelValue: boolean
  /** 画布宽高比，网格与预览都跟封面同形 */
  aspect: number
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'confirm', slots: CoverTemplateSlot[]): void
}>()

const rows = ref(2)
const cols = ref(2)
const slots = ref<CoverTemplateSlot[]>([])
const paintStart = ref<{ r: number; c: number } | null>(null)
const paintEnd = ref<{ r: number; c: number } | null>(null)
const hoverGrid = ref<{ r: number; c: number } | null>(null)

// 每次打开都是全新的一版（网格可能与上次不同，旧排版无法对齐）
watch(() => props.modelValue, async (visible) => {
  if (!visible) {
    boardObserver?.disconnect()
    boardObserver = null
    return
  }
  rows.value = 2
  cols.value = 2
  slots.value = []
  paintStart.value = null
  paintEnd.value = null
  // 弹窗内容 v-if 生成后才量得到可用空间
  await nextTick()
  bindBoardObserver()
})

// 画板尺寸：按容器可用空间等比放大并居中（之前没给宽高，画板缩成 0，拖拽自然不生效）
const boardHost = ref<HTMLElement | null>(null)
const boardSize = ref({ w: 0, h: 0 })
let boardObserver: ResizeObserver | null = null

const boardStyle = computed(() => ({
  width: boardSize.value.w ? `${boardSize.value.w}px` : '100%',
  height: boardSize.value.h ? `${boardSize.value.h}px` : '100%',
}))

function measureBoard() {
  const host = boardHost.value
  if (!host) return
  const rect = host.getBoundingClientRect()
  const styles = getComputedStyle(host)
  const padX = (parseFloat(styles.paddingLeft) || 0) + (parseFloat(styles.paddingRight) || 0)
  const padY = (parseFloat(styles.paddingTop) || 0) + (parseFloat(styles.paddingBottom) || 0)
  const maxWidth = Math.max(0, rect.width - padX - 4)
  const maxHeight = Math.max(0, rect.height - padY - 4)
  const ratio = props.aspect > 0 ? props.aspect : 1
  let width = maxWidth
  let height = width / ratio
  if (height > maxHeight) {
    height = maxHeight
    width = height * ratio
  }
  boardSize.value = { w: Math.floor(width), h: Math.floor(height) }
}

function bindBoardObserver() {
  const host = boardHost.value
  if (!host) return
  boardObserver?.disconnect()
  boardObserver = new ResizeObserver(() => measureBoard())
  boardObserver.observe(host)
  measureBoard()
}

watch(() => props.aspect, () => measureBoard())

const gridSizeCells = Array.from({ length: 16 }, (_, index) => ({
  key: `g-${index}`,
  r: Math.floor(index / 4),
  c: index % 4,
}))

const gridLabel = computed(() => `${rows.value} 行 × ${cols.value} 列`)

const cells = computed(() => {
  const list: Array<{ key: string; r: number; c: number }> = []
  for (let r = 0; r < rows.value; r += 1) {
    for (let c = 0; c < cols.value; c += 1) list.push({ key: `${r}-${c}`, r, c })
  }
  return list
})

/** 留白比例（0~1），用来在预览区提示 */
const blankRatio = computed(() => {
  const used = slots.value.reduce((sum, slot) => sum + slot.w * slot.h, 0)
  return Math.max(0, 1 - used)
})

interface CellRect {
  r1: number
  c1: number
  r2: number
  c2: number
}

const preview = computed<CellRect | null>(() => {
  if (!paintStart.value || !paintEnd.value) return null
  return {
    r1: Math.min(paintStart.value.r, paintEnd.value.r),
    c1: Math.min(paintStart.value.c, paintEnd.value.c),
    r2: Math.max(paintStart.value.r, paintEnd.value.r),
    c2: Math.max(paintStart.value.c, paintEnd.value.c),
  }
})

const previewStyle = computed(() => {
  const rect = preview.value
  if (!rect) return {}
  return {
    left: `${(rect.c1 / cols.value) * 100}%`,
    top: `${(rect.r1 / rows.value) * 100}%`,
    width: `${((rect.c2 - rect.c1 + 1) / cols.value) * 100}%`,
    height: `${((rect.r2 - rect.r1 + 1) / rows.value) * 100}%`,
  }
})

function slotStyle(slot: CoverTemplateSlot) {
  return {
    left: `${slot.x * 100}%`,
    top: `${slot.y * 100}%`,
    width: `${slot.w * 100}%`,
    height: `${slot.h * 100}%`,
  }
}

/** 行列合并选择器：悬停高亮 r×c 区域，已选网格常亮 */
function isGridCellActive(cell: { r: number; c: number }): boolean {
  const target = hoverGrid.value ?? { r: rows.value - 1, c: cols.value - 1 }
  return cell.r <= target.r && cell.c <= target.c
}

function startPaint(r: number, c: number) {
  paintStart.value = { r, c }
  paintEnd.value = { r, c }
}

function extendPaint(r: number, c: number) {
  if (!paintStart.value) return
  paintEnd.value = { r, c }
}

/** 该单元格是否已经被排进某个槽位 */
function isOccupied(r: number, c: number, list: CoverTemplateSlot[]): boolean {
  return list.some((slot) => {
    const c1 = Math.round(slot.x * cols.value)
    const r1 = Math.round(slot.y * rows.value)
    const c2 = Math.round((slot.x + slot.w) * cols.value) - 1
    const r2 = Math.round((slot.y + slot.h) * rows.value) - 1
    return r >= r1 && r <= r2 && c >= c1 && c <= c2
  })
}

function commitPaint() {
  const rect = preview.value
  paintStart.value = null
  paintEnd.value = null
  if (!rect) return
  for (let r = rect.r1; r <= rect.r2; r += 1) {
    for (let c = rect.c1; c <= rect.c2; c += 1) {
      if (isOccupied(r, c, slots.value)) return
    }
  }
  slots.value = [
    ...slots.value,
    {
      x: rect.c1 / cols.value,
      y: rect.r1 / rows.value,
      w: (rect.c2 - rect.c1 + 1) / cols.value,
      h: (rect.r2 - rect.r1 + 1) / rows.value,
    },
  ]
}

function removeSlot(index: number) {
  slots.value = slots.value.filter((_, i) => i !== index)
}

function undo() {
  slots.value = slots.value.slice(0, -1)
}

function setGrid(nextRows: number, nextCols: number) {
  if (rows.value === nextRows && cols.value === nextCols) return
  rows.value = nextRows
  cols.value = nextCols
  slots.value = []
}

function confirm() {
  if (!slots.value.length) return
  emit('confirm', slots.value.map((slot) => ({ ...slot })))
  emit('update:modelValue', false)
}

function cancel() {
  emit('update:modelValue', false)
}

// 鼠标可能在网格外松开，兜底提交
onMounted(() => window.addEventListener('pointerup', commitPaint))
onBeforeUnmount(() => {
  window.removeEventListener('pointerup', commitPaint)
  boardObserver?.disconnect()
  boardObserver = null
})
</script>
