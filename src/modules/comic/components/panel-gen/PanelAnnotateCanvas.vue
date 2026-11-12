<template>
  <!-- 标注层：绝对定位铺满舞台。**始终接收鼠标**（active 时）——
       对齐开源项目 gpt_image_playground 的画板：想纯看图就切到「选择」，不必退出标注。 -->
  <div
    ref="hostRef"
    class="annotate-layer"
    :class="{
      'is-active': active,
      'is-panning': panning,
      'is-pan-ready': altPressed && !panning,
    }"
    :style="{ cursor: layerCursor }"
    @pointerdown.capture="onCaptureDown"
    @pointermove="onHostPointerMove"
    @pointerup="onCaptureUp"
    @pointercancel="onCaptureUp"
    @pointerleave="brushPoint = null"
  >
    <canvas ref="canvasElRef" />

    <!-- 画笔范围圈：粗细是按原图像素算的，不预览一下根本不知道自己选了多粗 -->
    <div v-if="ring" class="brush-ring" :style="ring" />

    <!-- 评论气泡：**就贴在标记点旁边**（对齐参考项目「就地写评论」），
         不占右栏地方，也不用来回对号。位置由标记点中心 + 当前缩放/平移算出。 -->
    <div
      v-if="commentBubble"
      ref="bubbleElRef"
      class="comment-bubble"
      :style="{
        left: `${commentBubble.left}px`,
        top: `${commentBubble.top}px`,
        width: `${commentBubble.width}px`,
      }"
      @pointerdown.stop
      @wheel.stop
    >
      <div class="comment-head">
        <span class="comment-title"
          >评论{{ commentMark(commentBubble.index) }}</span
        >
        <button
          type="button"
          class="comment-close"
          title="取消（Esc）"
          @click="cancelComment"
        >
          ×
        </button>
      </div>
      <textarea
        ref="commentInputRef"
        v-model="commentText"
        class="comment-input"
        rows="2"
        placeholder="例：换成红色真皮单椅，其余不动"
        @input="autoGrowComment"
        @keydown.enter.exact.prevent="commitComment"
        @keydown.esc.stop.prevent="cancelComment"
      />
      <div class="comment-actions">
        <span class="comment-tip">Enter 保存 · Shift+Enter 换行</span>
        <button type="button" class="comment-save" @click="commitComment">
          保存
        </button>
      </div>
    </div>

    <!-- 放大后右下角的缩放指示与复位（Alt + 滚轮缩放 / Alt + 拖动平移） -->
    <div v-if="zoom > 1.01" class="zoom-hud">
      <button
        type="button"
        class="zoom-btn"
        title="缩小"
        @click="zoomBy(1 / 1.4)"
      >
        −
      </button>
      <span class="zoom-value">{{ Math.round(zoom * 100) }}%</span>
      <button type="button" class="zoom-btn" title="放大" @click="zoomBy(1.4)">
        +
      </button>
      <button
        type="button"
        class="zoom-reset"
        title="回到适应窗口"
        @click="resetView"
      >
        复位
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * 单图调整的标注画布：**独立于自由编辑画布**，只画标注、不含背景图。
 *
 * 操作对齐开源项目 gpt_image_playground 的画板（2026-11-10 与用户确认「不锁模式」）：
 * - 工具：选择 / 画笔 / 矩形 / 椭圆 / 箭头 / 文字 / 评论标记，随时可切，不进入任何子模式；
 * - 选择态可以直接拖动、缩放、旋转已画的对象，Delete 删除，改颜色/粗细作用于选中对象；
 * - 撤销用**全量快照**（fabric `toObject` → JSON），比逐对象引用栈简单且能覆盖移动/缩放/改属性；
 * - Alt + 滚轮以光标为锚点缩放，Alt + 拖动（或中键拖动）平移，和参考项目一致。
 *
 * 三条几何约束保持不变：
 * 1. backstore（`setDimensions` 不带 cssOnly 那次）取**原图像素**，CSS 尺寸压成 `displaySize`。
 *    fabric 的 `scenePoint` 已含视口变换，拿到的就是原图坐标 —— 导出也是原图分辨率。
 * 2. 画布**没有背景图**：`toDataURL` 出来就是透明底标注图，由父级与原图合成。
 * 3. 撤销快照只序列化对象，不含背景 —— 一份 JSON 只有几 KB，不会像图片快照那样吃内存。
 */
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  watch,
} from "vue";
import type {
  Canvas as FabricCanvas,
  FabricObject as FabricObjectType,
} from "fabric";
import { toCanvasSafeImageUrl } from "@comic/services/imageClipboard";
import {
  applyCanvasSelectionStyle,
  clampObjectToCanvas,
} from "@comic/utils/canvasSelectionStyle";
import {
  commentMark,
  nextAnnotationIndex,
  rectBetween,
  type AnnotateTool,
  type AnnotationKind,
  type AnnotationShape,
} from "@comic/utils/panelAnnotation";

const props = defineProps<{
  /** 原图像素：画布 backstore 与几何基准。 */
  naturalSize: { w: number; h: number };
  /** 画布在页面上的显示尺寸（与 AI 模式的 <img>、自由编辑画布共用同一个值）。 */
  displaySize: { w: number; h: number };
  /**
   * 左栏可用区域（比图片大一圈的容器）。
   *
   * 评论气泡允许**溢出图片边界**，这样贴边标记的评论框可以放到图外的留白里，
   * 不至于反过来盖住编号圆点。溢出上限就是这个容器。
   */
  bounds: { w: number; h: number };
  tool: AnnotateTool;
  /** 当前颜色（#rrggbb）。 */
  color: string;
  /** 笔宽档位 1~8：实际像素按原图宽度换算，高清图上不会细到看不见。 */
  size: number;
  /**
   * 标注层当前是否真的显示在页面上（父级 `v-show` 用的同一个条件）。
   *
   * 必须是 prop 而不是让组件自己判断：`v-show` 从 `display:none` 恢复时，
   * fabric 缓存的画布偏移（`_offset`）已经失效，而容器尺寸没变、`ResizeObserver` 不会触发 ——
   * 不重算的话鼠标落点会整体偏一段（表现为「框画在光标旁边」）。
   */
  active: boolean;
}>();

const emit = defineEmits<{
  (e: "update:shapes", shapes: AnnotationShape[]): void;
  (e: "history", state: { canUndo: boolean; canRedo: boolean }): void;
  (e: "selection", count: number): void;
  /** 画完自动切回选择工具，让刚画的对象可以立即拖动。 */
  (e: "update:tool", tool: AnnotateTool): void;
}>();

/** fabric 对象上挂的元信息。 */
interface AnnotationMeta {
  annoId?: string;
  annoIndex?: number;
  annoKind?: AnnotationKind;
  /** 这处标注自己的评论（右栏列表里写的），随快照一起存取。 */
  annoComment?: string;
}

/** fabric 事件参数：只用到 `scenePoint` 与 `target`，不引它的深层泛型。 */
type LooseInfo = Record<string, unknown>;

const MIN_ZOOM = 1;
const MAX_ZOOM = 8;
const MAX_HISTORY = 50;

const hostRef = ref<HTMLDivElement | null>(null);
const canvasElRef = ref<HTMLCanvasElement | null>(null);

let canvas: FabricCanvas | null = null;
let fabricModule: typeof import("fabric") | null = null;
let initToken = 0;
let idSeed = 0;
let disposed = false;
/** 恢复快照期间屏蔽历史：`loadFromJSON` 会触发一堆 add/modified 事件。 */
let restoring = false;

/** 拖拽预览对象（矩形 / 椭圆 / 箭头预览线）。 */
let draft: FabricObjectType | null = null;
let draftStart: { x: number; y: number } | null = null;
let draftKind: "rect" | "ellipse" | "arrow" | null = null;
/** 最后一次 move 的原图坐标：抬手落在图外时用它收尾。 */
let lastScene: { x: number; y: number } | null = null;

const undoStack: string[] = [];
const redoStack: string[] = [];
let lastSnapshot = "";
/** 调色板/滑块是连续事件：合并成一条历史，别把 50 步撤销全占满。 */
let styleCommitTimer: ReturnType<typeof setTimeout> | null = null;

const zoom = ref(1);
let offset = { x: 0, y: 0 };
const panning = ref(false);
const altPressed = ref(false);
const brushPoint = ref<{ x: number; y: number } | null>(null);
let panState: {
  pointerId: number;
  startX: number;
  startY: number;
  x: number;
  y: number;
} | null = null;

async function loadFabric(): Promise<typeof import("fabric")> {
  if (!fabricModule) fabricModule = await import("fabric");
  return fabricModule;
}

function newId(): string {
  idSeed += 1;
  return `anno-${Date.now().toString(36)}-${idSeed}`;
}

/** 笔宽像素：档位 1~8 → 原图宽度的 0.25%~1.6%（2048px 宽的图约 5~33px）。 */
function strokeWidth(): number {
  const base = props.naturalSize.w || 1024;
  return Math.max(2, Math.round(base * (0.0009 + props.size * 0.0019)));
}

/**
 * 文字字号跟着笔宽走，保证「细笔配小字、粗笔配大字」。
 *
 * 2026-11-10 用户口径：默认字号再大一倍 —— 图缩到 700px 显示时，
 * 原来 3 倍笔宽的字只有十几屏幕像素，根本看不清写的是什么。
 */
function fontSize(): number {
  return Math.max(28, Math.round(strokeWidth() * 6));
}

/**
 * 序号圆点的半径。
 *
 * 直接按原图宽度取 2.8%（2048px 宽的图 ≈ 57px）—— 之前 1.4% 在缩略到 700px 显示时
 * 只剩 5px 半径，数字几乎看不清。这是**图上**的尺寸，不是屏幕像素。
 */
function badgeRadius(): number {
  return Math.max(28, Math.round((props.naturalSize.w || 1024) * 0.028));
}

/** 半透明填充：框太实会挡住要看的内容。 */
function fillOf(color: string): string {
  const hex = color.replace("#", "");
  if (hex.length === 6) {
    const r = Number.parseInt(hex.slice(0, 2), 16);
    const g = Number.parseInt(hex.slice(2, 4), 16);
    const b = Number.parseInt(hex.slice(4, 6), 16);
    if ([r, g, b].every((value) => Number.isFinite(value)))
      return `rgba(${r}, ${g}, ${b}, 0.12)`;
  }
  return "rgba(255, 59, 48, 0.12)";
}

// ========== 初始化与尺寸 ==========

async function init() {
  const el = canvasElRef.value;
  if (!el || disposed) return;
  const token = ++initToken;
  const { Canvas } = await loadFabric();
  if (token !== initToken || disposed) return;
  if (!canvas) {
    canvas = new Canvas(el, {
      selection: false,
      preserveObjectStacking: true,
      // 关掉 retina 放大：导出必须是原图像素，否则合成图会被悄悄放大一倍
      enableRetinaScaling: false,
      fireMiddleClick: true,
    });
    bindEvents();
  }
  resize();
  await applyTool();
  seedSnapshot();
}

/**
 * backstore 设成原图像素、CSS 设成 displaySize。
 * 两次 `setDimensions` 的顺序不能反：先定真实像素，再只改样式。
 */
function resize() {
  if (!canvas) return;
  const { w, h } = props.naturalSize;
  if (!w || !h) return;
  canvas.setDimensions({ width: Math.round(w), height: Math.round(h) });
  const display = props.displaySize;
  if (display.w && display.h) {
    canvas.setDimensions(
      { width: `${display.w}px`, height: `${display.h}px` },
      { cssOnly: true },
    );
  }
  applyViewport();
  canvas.calcOffset();
}

function applyViewport() {
  if (!canvas) return;
  canvas.setViewportTransform([
    zoom.value,
    0,
    0,
    zoom.value,
    offset.x,
    offset.y,
  ]);
  // 评论气泡是 DOM，跟着视口一起动
  viewportVersion.value += 1;
  canvas.requestRenderAll();
}

/** 放大后只允许在图片范围内平动：不让用户把图拖出视野后找不到。 */
function clampOffset() {
  const { w, h } = props.naturalSize;
  const maxX = 0;
  const minX = -(zoom.value - 1) * (w || 0);
  const minY = -(zoom.value - 1) * (h || 0);
  offset.x = Math.min(maxX, Math.max(minX, offset.x));
  offset.y = Math.min(0, Math.max(minY, offset.y));
}

function zoomBy(factor: number, anchor?: { x: number; y: number }) {
  const next = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom.value * factor));
  if (Math.abs(next - zoom.value) < 0.001) return;
  const center = anchor ?? {
    x: (props.naturalSize.w || 0) / 2,
    y: (props.naturalSize.h || 0) / 2,
  };
  // 视口变换是 screen = scene * zoom + offset：锚点要留在原处，offset 必须按新旧缩放补差
  offset.x += center.x * (zoom.value - next);
  offset.y += center.y * (zoom.value - next);
  zoom.value = next;
  if (zoom.value <= 1.001) {
    zoom.value = 1;
    offset = { x: 0, y: 0 };
  }
  clampOffset();
  applyViewport();
}

function resetView() {
  zoom.value = 1;
  offset = { x: 0, y: 0 };
  applyViewport();
}

// ========== 工具态 ==========

async function applyTool() {
  if (!canvas) return;
  const tool = props.tool;
  const selectable = tool === "select";
  canvas.isDrawingMode = tool === "brush";
  canvas.skipTargetFind = !selectable;
  canvas.selection = false;
  canvas.defaultCursor = selectable
    ? "default"
    : tool === "text"
      ? "text"
      : "crosshair";
  canvas.hoverCursor = selectable ? "move" : canvas.defaultCursor;
  canvas.getObjects().forEach((object) => {
    object.set({
      selectable,
      evented: selectable,
      hoverCursor: selectable ? "move" : "default",
    });
  });
  if (!selectable) canvas.discardActiveObject();
  if (tool === "brush") {
    const { PencilBrush } = await loadFabric();
    if (!canvas || props.tool !== "brush") return;
    const brush = new PencilBrush(canvas);
    brush.color = props.color;
    brush.width = strokeWidth();
    canvas.freeDrawingBrush = brush;
  }
  canvas.requestRenderAll();
  emitSelection();
}

function emitSelection() {
  emit("selection", canvas?.getActiveObjects().length ?? 0);
}

function bindEvents() {
  if (!canvas) return;
  const target = canvas as unknown as {
    on: (name: string, handler: (info: LooseInfo) => void) => void;
  };
  target.on("mouse:down", onMouseDown);
  target.on("mouse:move", onMouseMove);
  target.on("mouse:up", onMouseUp);
  target.on("path:created", onPathCreated);
  // 所有进入画布的对象都挂统一选中样式（含撤销恢复时 loadFromJSON 重新 add 的对象）
  target.on("object:added", (info) => {
    const object = info.target as FabricObjectType | undefined;
    if (object) applyCanvasSelectionStyle(object);
  });
  // 拖动过程就要回拉，否则松手前框会一直挂到画面外
  target.on("object:moving", (info) => {
    if (restoring) return;
    clampTarget(info);
    viewportVersion.value += 1;
  });
  target.on("object:modified", (info) => {
    if (restoring) return;
    clampTarget(info);
    commitHistory();
    syncShapes();
    viewportVersion.value += 1;
  });
  target.on("mouse:dblclick", onDoubleClick);
  target.on("text:editing:exited", onEditingExited);
  target.on("selection:created", emitSelection);
  target.on("selection:updated", emitSelection);
  target.on("selection:cleared", emitSelection);
}

function scenePointOf(info: LooseInfo): { x: number; y: number } | null {
  const point = info.scenePoint as { x: number; y: number } | undefined;
  if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y))
    return null;
  return { x: point.x, y: point.y };
}

/** 统一的对象样式：选中框沿用自由编辑画布的浅蓝方角；描边不随缩放变粗。 */
function styleObject(object: FabricObjectType) {
  applyCanvasSelectionStyle(object);
  object.set({
    objectCaching: false,
    strokeUniform: true,
  });
}

/** 把事件里的对象夹回画布：选中框画在包围盒外侧，贴边时不能落到画面外。 */
function clampTarget(info: LooseInfo) {
  const object = info.target as FabricObjectType | undefined;
  if (object) clampObjectToCanvas(object, props.naturalSize);
}

function decorate(
  object: FabricObjectType,
  kind: AnnotationKind,
  index: number,
) {
  const meta = object as FabricObjectType & AnnotationMeta;
  meta.annoId = newId();
  meta.annoIndex = index;
  meta.annoKind = kind;
  styleObject(object);
  // 只有选择工具下对象才可点、可拖：否则画下一笔时会被上一笔的对象抢走点击
  const selectable = props.tool === "select";
  object.set({ selectable, evented: selectable });
}

// ========== 绘制 ==========

/** 选择工具下按下时的标记点：抬手没移动才算「单击」，用来打开它的评论。 */
let clickCandidate: { id: string; x: number; y: number } | null = null;
/** 按下时这个标记的评论框正好开着 → 抬手只当作「保存并关闭」，不要再弹一次。 */
let clickWasOpen = false;

function onMouseDown(info: LooseInfo) {
  // 点到画布上 = 结束上一个评论（按「保存并关闭」处理，不偷偷丢字）
  const openBefore = commentTarget.value;
  if (openBefore) commitComment();
  if (!canvas || restoring || panning.value) return;
  if (props.tool === "select") {
    // 选择态单击评论标记 → 打开它的评论框（拖动超过阈值则当移动，不弹窗）
    const target = info.target as
      | (FabricObjectType & AnnotationMeta)
      | undefined;
    const event = info.e as { clientX?: number; clientY?: number } | undefined;
    clickCandidate =
      target?.annoKind === "pin" &&
      target.annoId &&
      typeof event?.clientX === "number" &&
      typeof event?.clientY === "number"
        ? { id: target.annoId, x: event.clientX, y: event.clientY }
        : null;
    clickWasOpen = Boolean(clickCandidate && openBefore === clickCandidate.id);
    return;
  }
  clickWasOpen = false;
  const point = scenePointOf(info);
  if (!point) return;
  if (props.tool === "pin") {
    // 点一下位置 → 编号落地 → 就地弹出评论框，这是「评论标注」最顺的路径
    void addPin(point).then((id) => {
      if (id) openComment(id);
    });
    return;
  }
  if (props.tool === "text") {
    void addText(point);
    return;
  }
  if (
    props.tool === "rect" ||
    props.tool === "ellipse" ||
    props.tool === "arrow"
  ) {
    void startDraft(props.tool, point);
  }
}

function onMouseMove(info: LooseInfo) {
  const tracked = scenePointOf(info);
  if (!tracked) return;
  if (!canvas || !draft || !draftStart || !draftKind) {
    lastScene = tracked;
    return;
  }
  // Shift：矩形/椭圆变正方形，箭头吸附 45°（和常见绘图工具一致）
  const shift = shiftOf(info);
  const point = shift
    ? draftKind === "arrow"
      ? snapAngle(draftStart, tracked)
      : squareTo(draftStart, tracked)
    : tracked;
  lastScene = point;
  if (draftKind === "arrow") {
    draft.set({ x2: point.x, y2: point.y });
  } else {
    const box = rectBetween(draftStart, point);
    if (draftKind === "ellipse") {
      draft.set({ left: box.x, top: box.y, rx: box.w / 2, ry: box.h / 2 });
    } else {
      draft.set({ left: box.x, top: box.y, width: box.w, height: box.h });
    }
  }
  canvas.requestRenderAll();
}

async function startDraft(
  kind: "rect" | "ellipse" | "arrow",
  point: { x: number; y: number },
) {
  const { Rect, Ellipse, Line } = await loadFabric();
  if (!canvas) return;
  draftStart = point;
  draftKind = kind;
  if (kind === "arrow") {
    draft = new Line([point.x, point.y, point.x, point.y], {
      stroke: props.color,
      strokeWidth: strokeWidth(),
      strokeLineCap: "round",
      strokeUniform: true,
      selectable: false,
      evented: false,
    });
  } else if (kind === "ellipse") {
    draft = new Ellipse({
      left: point.x,
      top: point.y,
      rx: 0,
      ry: 0,
      originX: "left",
      originY: "top",
      fill: fillOf(props.color),
      stroke: props.color,
      strokeWidth: strokeWidth(),
      strokeUniform: true,
      selectable: false,
      evented: false,
    });
  } else {
    draft = new Rect({
      left: point.x,
      top: point.y,
      width: 0,
      height: 0,
      originX: "left",
      originY: "top",
      fill: fillOf(props.color),
      stroke: props.color,
      strokeWidth: strokeWidth(),
      strokeUniform: true,
      selectable: false,
      evented: false,
    });
  }
  canvas.add(draft);
  canvas.requestRenderAll();
}

function onMouseUp(info: LooseInfo) {
  if (props.tool === "select") {
    const candidate = clickCandidate;
    const wasOpen = clickWasOpen;
    clickCandidate = null;
    clickWasOpen = false;
    if (!candidate) return;
    const event = info.e as { clientX?: number; clientY?: number } | undefined;
    const dx = (event?.clientX ?? candidate.x) - candidate.x;
    const dy = (event?.clientY ?? candidate.y) - candidate.y;
    // 拖过就是「挪位置」，不该顺手弹出评论框
    if (Math.hypot(dx, dy) > 5) return;
    // 本来就是开着的（这次按下先把它提交关闭了）：只当成保存并关闭
    if (wasOpen) return;
    openComment(candidate.id);
    return;
  }
  if (!draft) return;
  // 抬手可能落在图外（选区贴边时很常见），退回最后一次 move 的位置
  void finishDraft(scenePointOf(info) ?? lastScene ?? draftStart);
}

/** 指针在画布外抬起时兜底，否则会留下一个半透明的预览对象。 */
function onWindowPointerUp() {
  if (draft) {
    void finishDraft(lastScene ?? draftStart);
    return;
  }
  // 从画布内拖到外面松开时 fabric 收不到 mouse:up，候选必须清掉，否则下次抬手会误开评论
  clickCandidate = null;
  clickWasOpen = false;
}

async function finishDraft(point: { x: number; y: number } | null) {
  if (!canvas || !draft || !draftStart || !draftKind) return;
  const start = draftStart;
  const target = point ?? start;
  const preview = draft;
  const kind = draftKind;
  draft = null;
  draftStart = null;
  draftKind = null;
  canvas.remove(preview);
  canvas.requestRenderAll();

  // 手抖点一下（不到原图宽度的 0.8%）不算标注，否则图上一堆看不见的零面积框
  const threshold = Math.max(6, (props.naturalSize.w || 1024) * 0.008);
  const box = rectBetween(start, target);
  if (Math.max(box.w, box.h) < threshold) return;

  let created: FabricObjectType;
  if (kind === "rect" || kind === "ellipse") {
    const { Rect, Ellipse } = await loadFabric();
    if (!canvas) return;
    created =
      kind === "rect"
        ? new Rect({
            left: box.x,
            top: box.y,
            width: box.w,
            height: box.h,
            originX: "left",
            originY: "top",
            fill: fillOf(props.color),
            stroke: props.color,
            strokeWidth: strokeWidth(),
            strokeUniform: true,
          })
        : new Ellipse({
            left: box.x,
            top: box.y,
            rx: box.w / 2,
            ry: box.h / 2,
            originX: "left",
            originY: "top",
            fill: fillOf(props.color),
            stroke: props.color,
            strokeWidth: strokeWidth(),
            strokeUniform: true,
          });
    // 0 = 不编号：只有评论标记有圈号，框/椭圆/箭头靠画面本身表达
    decorate(created, kind, 0);
  } else {
    const { Path } = await loadFabric();
    if (!canvas) return;
    created = new Path(buildArrowPath(start, target, strokeWidth()), {
      fill: "",
      stroke: props.color,
      strokeWidth: strokeWidth(),
      strokeLineCap: "round",
      strokeLineJoin: "round",
    });
    decorate(created, "arrow", 0);
  }
  canvas.add(created);
  clampObjectToCanvas(created, props.naturalSize);
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
  // 画完自动切回选择并抓住刚画的那个：接着想挪一下位置时不用再点一次工具
  await selectCreated(created);
}

/**
 * 画完形状后交回选择工具并选中新对象。
 *
 * 只对「一次画一个」的工具这么做；画笔和评论标记不切 ——
 * 涂抹通常要连着几笔、编号通常要连着标几个位置，每笔都切回去反而更累。
 */
async function selectCreated(object: FabricObjectType) {
  if (!canvas) return;
  emit("update:tool", "select");
  await nextTick();
  if (!canvas || props.tool !== "select") return;
  // 不等 applyTool 的 watcher 生效：这里自己把对象点亮，选中时机才不会被时序影响
  object.set({ selectable: true, evented: true });
  canvas.setActiveObject(object);
  canvas.requestRenderAll();
  emitSelection();
}

function shiftOf(info: LooseInfo): boolean {
  const event = info.e as { shiftKey?: boolean } | undefined;
  return Boolean(event?.shiftKey);
}

/** 以起点为角点、取两边较长的方向，做出正方形。 */
function squareTo(
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const side = Math.max(Math.abs(dx), Math.abs(dy));
  return {
    x: from.x + Math.sign(dx || 1) * side,
    y: from.y + Math.sign(dy || 1) * side,
  };
}

/** 箭头方向吸附到 45° 的整数倍，长度不变。 */
function snapAngle(
  from: { x: number; y: number },
  to: { x: number; y: number },
) {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  return {
    x: from.x + Math.cos(angle) * length,
    y: from.y + Math.sin(angle) * length,
  };
}

/** 箭头 = 主杆 + 两条翼，一个 Path 搞定（不用 Group，避免包围盒被二次计算）。 */
function buildArrowPath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  width: number,
): string {
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  const head = Math.max(16, width * 4);
  const spread = Math.PI / 7;
  const leftPoint = {
    x: to.x - head * Math.cos(angle - spread),
    y: to.y - head * Math.sin(angle - spread),
  };
  const rightPoint = {
    x: to.x - head * Math.cos(angle + spread),
    y: to.y - head * Math.sin(angle + spread),
  };
  return `M ${from.x} ${from.y} L ${to.x} ${to.y} M ${leftPoint.x} ${leftPoint.y} L ${to.x} ${to.y} L ${rightPoint.x} ${rightPoint.y}`;
}

/**
 * 评论标记：对话气泡 + 数字（同一个 Group，移动/删除都是一体的）。
 *
 * 形状刻意做成**气泡**而不是圆点：这个工具的语义是「在这里留一条评论」，
 * 圆点看起来像「第几步」，气泡才一眼认出是评论。尾巴朝左下，和常见 IM 图标一致。
 */
async function addPin(point: { x: number; y: number }): Promise<string | null> {
  if (!canvas) return null;
  const { Rect, Triangle, FabricText, Group } = await loadFabric();
  if (!canvas) return null;
  const index = nextAnnotationIndex(currentShapes());
  const radius = badgeRadius();
  // 以原来的圆半径换算气泡尺寸：宽 2.2r、高 1.7r，视觉体量和之前的圆点相当
  const width = radius * 2.2;
  const height = radius * 1.7;
  const bubble = new Rect({
    width,
    height,
    rx: height * 0.42,
    ry: height * 0.42,
    left: 0,
    top: 0,
    originX: "center",
    originY: "center",
    fill: props.color,
  });
  // 小尾巴：旋到左下角，露在气泡外面一点点
  const tail = new Triangle({
    width: height * 0.56,
    height: height * 0.5,
    left: -width * 0.24,
    top: height * 0.5,
    originX: "center",
    originY: "center",
    fill: props.color,
    angle: 200,
  });
  const label = new FabricText(String(index), {
    left: 0,
    top: 0,
    originX: "center",
    originY: "center",
    fontSize: Math.round(height * 0.68),
    fontWeight: "600",
    fill: "#ffffff",
    fontFamily: 'Inter, "Microsoft YaHei", sans-serif',
  });
  const group = new Group([tail, bubble, label], {
    left: point.x,
    top: point.y,
    originX: "center",
    originY: "center",
  });
  decorate(group, "pin", index);
  canvas.add(group);
  clampObjectToCanvas(group, props.naturalSize);
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
  const id = (group as FabricObjectType & AnnotationMeta).annoId ?? null;
  // 标完交回选择工具并选中它：想挪位置/改评论直接就能点，想再标一个再点一下工具
  await selectCreated(group);
  return id;
}

async function addText(point: { x: number; y: number }) {
  if (!canvas) return;
  const { IText } = await loadFabric();
  if (!canvas) return;
  const text = new IText("", {
    left: point.x,
    top: point.y,
    fontSize: fontSize(),
    fill: props.color,
    fontFamily: 'Inter, "Microsoft YaHei", sans-serif',
    originX: "left",
    originY: "top",
    editable: true,
  });
  decorate(text, "text", 0);
  text.set({ selectable: true, evented: true });
  canvas.add(text);
  canvas.setActiveObject(text);
  text.enterEditing();
  text.selectAll();
  canvas.requestRenderAll();
  emitSelection();
}

/**
 * 选择工具下双击评论标记 → 打开它的评论。
 *
 * 只认 pin：双击文字是进文字编辑（fabric 自己处理），双击框是正常的多选操作。
 */
function onDoubleClick() {
  if (!canvas || props.tool !== "select") return;
  const meta = canvas.getActiveObject() as
    | (FabricObjectType & AnnotationMeta)
    | undefined;
  if (meta?.annoKind === "pin" && meta.annoId) openComment(meta.annoId);
}

function onEditingExited(info: LooseInfo) {
  if (!canvas || restoring) return;
  const target = info.target as FabricObjectType | undefined;
  const text = target
    ? ((target as unknown as { text?: string }).text?.trim() ?? "")
    : "";
  // 没输入任何东西就退出编辑：这个空文本对象不该留在画布上
  if (target && !text) canvas.remove(target);
  // 打字/换行会把文字框撑宽，退出编辑后夹回画面内
  if (target && text) clampObjectToCanvas(target, props.naturalSize);
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
  // 写完一段文字后交回选择：想挪位置、改颜色直接就能动
  if (target && text) void selectCreated(target);
  else void applyTool();
}

function onPathCreated(info: LooseInfo) {
  if (!canvas || restoring) return;
  const path = info.path as FabricObjectType | undefined;
  if (!path) return;
  const bounds = path.getBoundingRect();
  // 单击产生的圆点（没有拖动）不算涂抹
  if (
    Math.max(bounds.width, bounds.height) <
    Math.max(4, (props.naturalSize.w || 1024) * 0.004)
  ) {
    canvas.remove(path);
    canvas.requestRenderAll();
    return;
  }
  decorate(path, "brush", 0);
  path.set({
    strokeUniform: true,
    selectable: props.tool === "select",
    evented: props.tool === "select",
  });
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
}

// ========== 数据同步 ==========

/** 从画布对象反推标注数据：几何取 `getBoundingRect`，归一化到原图像素。 */
function currentShapes(): AnnotationShape[] {
  if (!canvas) return [];
  const { w, h } = props.naturalSize;
  if (!w || !h) return [];
  const shapes: AnnotationShape[] = [];
  canvas.getObjects().forEach((object) => {
    const meta = object as FabricObjectType & AnnotationMeta;
    if (!meta.annoId || !meta.annoKind) return;
    const box = object.getBoundingRect();
    if (!box) return;
    const text =
      meta.annoKind === "text"
        ? ((object as unknown as { text?: string }).text ?? "")
        : "";
    shapes.push({
      id: meta.annoId,
      kind: meta.annoKind,
      index: meta.annoIndex ?? 0,
      x: box.left / w,
      y: box.top / h,
      w: box.width / w,
      h: box.height / h,
      comment: meta.annoComment ?? "",
      label: text,
    });
  });
  return shapes.sort((a, b) => a.index - b.index);
}

function syncShapes() {
  const shapes = currentShapes();
  // 评论对着的那处被删/被撤销掉了 → 气泡必须跟着关，否则会停在一个不存在的焦点上
  if (
    commentTarget.value &&
    !shapes.some((shape) => shape.id === commentTarget.value)
  ) {
    commentTarget.value = null;
    commentText.value = "";
  }
  emit("update:shapes", shapes);
}

function syncHistory() {
  emit("history", {
    canUndo: undoStack.length > 0,
    canRedo: redoStack.length > 0,
  });
}

// ========== 撤销 / 重做 ==========

function snapshot(): string {
  if (!canvas) return "{}";
  // 自定义元属性必须显式带上：annoId 丢了「撤销后标注就没了」（数据层认不出这些对象），
  // annoComment 丢了「撤销一次评论就空了」。
  return JSON.stringify(
    canvas.toObject(["annoId", "annoKind", "annoIndex", "annoComment"]),
  );
}

function seedSnapshot() {
  lastSnapshot = snapshot();
  undoStack.length = 0;
  redoStack.length = 0;
  syncHistory();
}

/** 每完成一步操作调用：把「操作前」的快照压栈。 */
function commitHistory() {
  if (!canvas || restoring) return;
  const now = snapshot();
  if (now === lastSnapshot) return;
  undoStack.push(lastSnapshot);
  if (undoStack.length > MAX_HISTORY) undoStack.shift();
  redoStack.length = 0;
  lastSnapshot = now;
  syncHistory();
}

function scheduleStyleCommit() {
  if (styleCommitTimer) clearTimeout(styleCommitTimer);
  styleCommitTimer = setTimeout(() => {
    styleCommitTimer = null;
    commitHistory();
    syncShapes();
  }, 320);
}

function flushStyleCommit() {
  if (!styleCommitTimer) return;
  clearTimeout(styleCommitTimer);
  styleCommitTimer = null;
  commitHistory();
  syncShapes();
}

async function restore(json: string) {
  if (!canvas) return;
  restoring = true;
  try {
    await canvas.loadFromJSON(json);
    resize();
    canvas.calcOffset();
    await applyTool();
    lastSnapshot = snapshot();
  } finally {
    restoring = false;
  }
  syncHistory();
}

async function undo() {
  // 恢复是异步的（loadFromJSON）：正在恢复时忽略连点，否则两次恢复会交叉
  if (!canvas || restoring) return;
  flushStyleCommit();
  const previous = undoStack.pop();
  if (!previous) return;
  redoStack.push(snapshot());
  await restore(previous);
  syncShapes();
}

async function redo() {
  if (!canvas || restoring) return;
  flushStyleCommit();
  const next = redoStack.pop();
  if (!next) return;
  undoStack.push(snapshot());
  await restore(next);
  syncShapes();
}

// ========== 选中对象的编辑 ==========

/** 删除选中的对象（Delete / 工具条删除按钮）。 */
function removeSelected() {
  if (!canvas) return;
  const active = canvas.getActiveObjects();
  if (!active.length) return;
  canvas.discardActiveObject();
  canvas.remove(...active);
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
  emitSelection();
}

/** 改颜色/粗细时同步到选中的对象（参考项目的行为：选中后调色板直接生效）。 */
function restyleSelected() {
  if (!canvas) return;
  const active = canvas.getActiveObjects();
  if (!active.length) return;
  active.forEach((object) => {
    const kind = (object as FabricObjectType & AnnotationMeta).annoKind;
    if (kind === "text") object.set({ fill: props.color });
    else if (kind === "arrow" || kind === "brush")
      object.set({ stroke: props.color });
    else if (kind === "rect" || kind === "ellipse") {
      object.set({ stroke: props.color, fill: fillOf(props.color) });
    }
  });
  canvas.requestRenderAll();
  scheduleStyleCommit();
}

function setStrokeOnSelected() {
  if (!canvas) return;
  const active = canvas.getActiveObjects();
  if (!active.length) return;
  active.forEach((object) => {
    const meta = object as FabricObjectType & AnnotationMeta;
    if (meta.annoKind === "pin") return;
    object.set({ strokeWidth: strokeWidth() });
  });
  canvas.requestRenderAll();
  scheduleStyleCommit();
}

// ========== 就地评论（图上气泡） ==========

function findByAnnoId(id: string): FabricObjectType | null {
  const object = canvas
    ?.getObjects()
    .find((item) => (item as FabricObjectType & AnnotationMeta).annoId === id);
  return object ?? null;
}

/** 当前打开评论的标注 id；null = 没打开气泡。 */
const commentTarget = ref<string | null>(null);
const commentText = ref("");
const commentInputRef = ref<HTMLTextAreaElement | null>(null);

/**
 * 评论框的高度。
 *
 * 两行起步（约 44px），随输入内容长高，最多到 **3 倍**（约 132px），再多就在框内滚动 ——
 * 长评论不该把画面盖住一大片，那样就看不见自己在说哪一处了。
 * 用 JS 撑而不是纯 CSS：textarea 没有「按内容自适应」的 CSS，只能读 `scrollHeight`。
 */
const COMMENT_MIN_HEIGHT = 44;
const COMMENT_MAX_HEIGHT = COMMENT_MIN_HEIGHT * 3;

function autoGrowComment() {
  const el = commentInputRef.value;
  if (!el) return;
  // 先归零再读 scrollHeight，否则删字后高度不会回落
  el.style.height = "auto";
  const next = Math.min(el.scrollHeight, COMMENT_MAX_HEIGHT);
  el.style.height = `${Math.max(COMMENT_MIN_HEIGHT, next)}px`;
  el.style.overflowY = el.scrollHeight > COMMENT_MAX_HEIGHT ? "auto" : "hidden";
  // 框长高了，气泡整体也变高：位置要按新高度重算，否则会顶出可视区
  void nextTick(measureBubble);
}

function openComment(id: string) {
  const object = findByAnnoId(id);
  if (!object) return;
  // 换到另一处之前先把这处的改动收下，避免静默丢字
  if (commentTarget.value && commentTarget.value !== id) commitComment();
  const meta = object as FabricObjectType & AnnotationMeta;
  commentTarget.value = id;
  commentText.value = meta.annoComment ?? "";
  void nextTick().then(() => {
    // 新建的标记点这一刻才算完包围盒，位置再取一次
    viewportVersion.value += 1;
    autoGrowComment();
    commentInputRef.value?.focus();
    commentInputRef.value?.select();
  });
}

/** 保存：空串等于「删掉这条评论」。 */
function commitComment() {
  const id = commentTarget.value;
  const object = id ? findByAnnoId(id) : null;
  if (object) {
    const meta = object as FabricObjectType & AnnotationMeta;
    const text = commentText.value.replace(/\s+/g, " ").trim();
    if (text !== (meta.annoComment ?? "")) {
      meta.annoComment = text;
      commitHistory();
      syncShapes();
    }
  }
  commentTarget.value = null;
  commentText.value = "";
}

function cancelComment() {
  commentTarget.value = null;
  commentText.value = "";
}

/**
 * 气泡位置：标记点中心 → 画布内像素坐标。
 *
 * 视口变换是 `screen = scene * zoom + offset`，再乘 CSS 缩放（displaySize / naturalSize）
 * 就得到画布里的像素位置 —— 和 `<img>`、canvas 用的是同一套几何，所以气泡永远贴着标记点。
 * `viewportVersion` 是必需的：`offset` 是普通对象不是 ref，缩放/平移后 computed 不会自己重算。
 *
 * 布局口径（2026-11-10 用户要求「评论框可以超出图片，这样不会遮挡序号」）：
 * 以标记点半径为间距，右 → 左 → 下 → 上依次找位置；夹取范围是**左栏**（`bounds`）而不是图片，
 * 所以贴边标记的评论框会站到图外的留白上，编号圆点始终露出来。
 */
const viewportVersion = ref(0);
const BUBBLE_WIDTH = 208;
/** 气泡还没测量出来时的兜底高度（头部 + 两行输入 + 底部按钮）。 */
const BUBBLE_HEIGHT_FALLBACK = 122;
const bubbleElRef = ref<HTMLElement | null>(null);
/** 实测高度：评论框会随输入撑高到 3 倍，固定高度算位置会让气泡顶出可视区。 */
const bubbleHeight = ref(0);

function measureBubble() {
  const el = bubbleElRef.value;
  if (!el) return;
  const next = Math.round(el.offsetHeight);
  if (next && next !== bubbleHeight.value) bubbleHeight.value = next;
}

const commentBubble = computed(() => {
  void viewportVersion.value;
  const id = commentTarget.value;
  const object = id ? findByAnnoId(id) : null;
  if (!object) return null;
  const { w: naturalW } = props.naturalSize;
  const { w: displayW, h: displayH } = props.displaySize;
  if (!naturalW || !displayW || !displayH) return null;
  const box = object.getBoundingRect();
  const scale = displayW / naturalW;
  const centerX =
    (box.left + box.width / 2) * zoom.value * scale + offset.x * scale;
  const centerY =
    (box.top + box.height / 2) * zoom.value * scale + offset.y * scale;
  // 标记点自身的屏幕半径：气泡至少让开这么多，才不会盖住编号
  const radiusX = Math.max(8, (box.width / 2) * zoom.value * scale);
  const radiusY = Math.max(8, (box.height / 2) * zoom.value * scale);
  const gap = 10;
  const width = BUBBLE_WIDTH;
  // 读一下 bubbleHeight 让 computed 跟着实测高度重算（评论框会随输入撑高）
  const height = bubbleHeight.value || BUBBLE_HEIGHT_FALLBACK;
  // 可用区域是左栏（比图片大一圈）：允许气泡溢出图片，落到黑底留白上
  const boundW = Math.max(props.bounds.w || displayW, width + 8);
  const boundH = Math.max(props.bounds.h || displayH, height + 8);

  let left = centerX + radiusX + gap;
  let top = centerY - height / 2;
  if (left + width > boundW) {
    const leftSide = centerX - radiusX - gap - width;
    if (leftSide >= 0) {
      left = leftSide;
    } else {
      // 左右都放不下（标记在图片中间）：改放上下，横向居中
      left = Math.min(
        Math.max(0, centerX - width / 2),
        Math.max(0, boundW - width),
      );
      const below = centerY + radiusY + gap;
      top = below + height <= boundH ? below : centerY - radiusY - gap - height;
    }
  }
  left = Math.min(Math.max(0, left), Math.max(0, boundW - width));
  top = Math.min(Math.max(0, top), Math.max(0, boundH - height));
  const index = (object as FabricObjectType & AnnotationMeta).annoIndex ?? 0;
  return { index, left, top, width };
});

// ========== 清空 ==========

/** 用户点「清空」：可撤销。 */
function clearAll() {
  if (!canvas) return;
  const objects = [...canvas.getObjects()];
  if (!objects.length) {
    syncShapes();
    return;
  }
  canvas.discardActiveObject();
  canvas.remove(...objects);
  canvas.requestRenderAll();
  commitHistory();
  syncShapes();
  emitSelection();
}

/**
 * 换底图时调用：清空标注**并丢掉历史**。
 *
 * 不能只 `clearAll()` —— 那样撤销一步就会把上一张图上的标注搬回来，
 * 坐标全是错位的。
 */
function reset() {
  zoom.value = 1;
  offset = { x: 0, y: 0 };
  if (!canvas) {
    undoStack.length = 0;
    redoStack.length = 0;
    emit("history", { canUndo: false, canRedo: false });
    emit("update:shapes", []);
    return;
  }
  canvas.discardActiveObject();
  const objects = canvas.getObjects();
  if (objects.length) canvas.remove(...objects);
  applyViewport();
  canvas.requestRenderAll();
  seedSnapshot();
  syncShapes();
  emitSelection();
}

// ========== 缩放 / 平移（Alt + 滚轮、Alt 或中键拖动） ==========

const layerCursor = computed(() => {
  if (panning.value) return "grabbing";
  if (altPressed.value) return "grab";
  return "inherit";
});

function onWheel(event: WheelEvent) {
  if (!props.active || !canvas) return;
  if (!(event.altKey || event.ctrlKey || event.metaKey)) return;
  event.preventDefault();
  const el = canvasElRef.value;
  const { w, h } = props.naturalSize;
  if (!el || !w || !h) return;
  const rect = el.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  // 屏幕坐标 → 原图坐标（画布 CSS 尺寸是等比缩过的）
  const anchor = {
    x: ((event.clientX - rect.left) / rect.width) * w,
    y: ((event.clientY - rect.top) / rect.height) * h,
  };
  zoomBy(Math.exp(-event.deltaY * 0.0018), anchor);
}

function onCaptureDown(event: PointerEvent) {
  if (!props.active) return;
  const isPan = event.button === 1 || (event.altKey && event.button === 0);
  if (!isPan) return;
  // 捕获阶段拦下，fabric 拿不到这次按下，就不会顺手拖动底下的对象
  event.preventDefault();
  event.stopPropagation();
  panning.value = true;
  panState = {
    pointerId: event.pointerId,
    startX: event.clientX,
    startY: event.clientY,
    x: offset.x,
    y: offset.y,
  };
  hostRef.value?.setPointerCapture(event.pointerId);
}

function onCaptureUp(event: PointerEvent) {
  if (!panState || panState.pointerId !== event.pointerId) return;
  panState = null;
  panning.value = false;
  if (hostRef.value?.hasPointerCapture(event.pointerId)) {
    hostRef.value.releasePointerCapture(event.pointerId);
  }
}

function onHostPointerMove(event: PointerEvent) {
  const el = hostRef.value;
  if (!el || !props.active) return;
  const rect = el.getBoundingClientRect();
  brushPoint.value = {
    x: event.clientX - rect.left,
    y: event.clientY - rect.top,
  };
  if (panState && panState.pointerId === event.pointerId) {
    const { w, h } = props.naturalSize;
    const scaleX = w / (rect.width || 1);
    const scaleY = h / (rect.height || 1);
    offset.x = panState.x + (event.clientX - panState.startX) * scaleX;
    offset.y = panState.y + (event.clientY - panState.startY) * scaleY;
    clampOffset();
    applyViewport();
  }
}

const ring = computed(() => {
  if (!props.active || props.tool !== "brush" || !brushPoint.value) return null;
  if (panning.value || altPressed.value) return null;
  const cssScale = props.displaySize.w / (props.naturalSize.w || 1);
  const diameter = Math.max(6, strokeWidth() * cssScale * zoom.value);
  return {
    left: `${brushPoint.value.x}px`,
    top: `${brushPoint.value.y}px`,
    width: `${diameter}px`,
    height: `${diameter}px`,
  };
});

// ========== 合成导出 ==========

/**
 * 合成「原图 + 标注」的临时副本（原图分辨率）。**原图本身不动**。
 *
 * 不在可见画布上挂背景图：那样会闪一帧带标注的画面给用户看。
 * 离屏 canvas 画两遍更干净。导出前把视口变换临时复位，否则放大后的导出会被裁。
 */
async function exportComposited(baseSrc: string): Promise<string> {
  const { w, h } = props.naturalSize;
  if (!w || !h) throw new Error("原图尺寸未知，无法合成");
  const width = Math.round(w);
  const height = Math.round(h);

  const safeUrl = await toCanvasSafeImageUrl(baseSrc);
  const base = await loadImage(safeUrl);

  const out = document.createElement("canvas");
  out.width = width;
  out.height = height;
  const ctx = out.getContext("2d");
  if (!ctx) throw new Error("无法创建合成画布");
  ctx.drawImage(base, 0, 0, width, height);

  if (canvas && canvas.getObjects().length) {
    const previousVpt = [...canvas.viewportTransform] as [
      number,
      number,
      number,
      number,
      number,
      number,
    ];
    const active = canvas.getActiveObject();
    canvas.discardActiveObject();
    canvas.setViewportTransform([1, 0, 0, 1, 0, 0]);
    const dataUrl = canvas.toDataURL({
      format: "png",
      multiplier: 1,
      enableRetinaScaling: false,
    });
    canvas.setViewportTransform(previousVpt);
    if (active) canvas.setActiveObject(active);
    canvas.requestRenderAll();

    const annotation = await loadImage(dataUrl);
    ctx.drawImage(annotation, 0, 0, width, height);
  }
  return out.toDataURL("image/png");
}

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("图片解码失败"));
    image.src = src;
  });
}

// ========== 键盘 ==========

function onKeyDown(event: KeyboardEvent) {
  if (event.key === "Alt") altPressed.value = true;
  if (!props.active) return;
  const target = event.target as HTMLElement | null;
  if (target && (target.tagName === "TEXTAREA" || target.tagName === "INPUT"))
    return;
  const mod = event.ctrlKey || event.metaKey;
  if (mod && event.key.toLowerCase() === "z") {
    event.preventDefault();
    void (event.shiftKey ? redo() : undo());
    return;
  }
  if (mod && event.key.toLowerCase() === "y") {
    event.preventDefault();
    void redo();
    return;
  }
  if (event.key === "Delete" || event.key === "Backspace") {
    if (canvas?.getActiveObjects().length) {
      event.preventDefault();
      removeSelected();
    }
    return;
  }
  if (event.key === "Escape") {
    // 评论框开着就先收它：焦点在气泡里时由 textarea 自己的 keydown 处理，这里兜住焦点在别处的情况
    if (commentTarget.value) {
      event.preventDefault();
      cancelComment();
      return;
    }
    if (canvas) {
      canvas.discardActiveObject();
      canvas.requestRenderAll();
      emitSelection();
    }
  }
}

function onKeyUp(event: KeyboardEvent) {
  if (event.key === "Alt") altPressed.value = false;
}

function onWindowBlur() {
  altPressed.value = false;
}

// ========== 生命周期 ==========

watch(
  () => props.tool,
  () => {
    void applyTool();
  },
);

watch(
  () => props.color,
  () => {
    restyleSelected();
    void applyTool();
  },
);

watch(
  () => props.size,
  () => {
    setStrokeOnSelected();
    void applyTool();
  },
);

/**
 * 从隐藏切回显示：重算画布偏移。
 * 尺寸没变，`ResizeObserver` 不会触发，只能靠这个时机补上 `calcOffset`。
 */
watch(
  () => props.active,
  (active) => {
    if (!active) {
      brushPoint.value = null;
      return;
    }
    void nextTick().then(() => {
      if (!canvas) {
        void init();
        return;
      }
      resize();
    });
  },
);

watch(
  () => [
    props.naturalSize.w,
    props.naturalSize.h,
    props.displaySize.w,
    props.displaySize.h,
  ],
  () => {
    if (!canvas) {
      void init();
      return;
    }
    resize();
  },
);

onMounted(() => {
  void init();
  hostRef.value?.addEventListener("wheel", onWheel, { passive: false });
  window.addEventListener("pointerup", onWindowPointerUp);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onWindowBlur);
});

onBeforeUnmount(() => {
  disposed = true;
  initToken += 1;
  hostRef.value?.removeEventListener("wheel", onWheel);
  window.removeEventListener("pointerup", onWindowPointerUp);
  window.removeEventListener("keydown", onKeyDown);
  window.removeEventListener("keyup", onKeyUp);
  window.removeEventListener("blur", onWindowBlur);
  if (styleCommitTimer) clearTimeout(styleCommitTimer);
  styleCommitTimer = null;
  canvas?.dispose();
  canvas = null;
  undoStack.length = 0;
  redoStack.length = 0;
});

defineExpose({
  undo,
  redo,
  clearAll,
  reset,
  removeSelected,
  resetView,
  exportComposited,
});
</script>

<style scoped>
.annotate-layer {
  position: absolute;
  inset: 0;
  pointer-events: none;
  /* 不裁：评论气泡允许溢出图片，站到图外的留白上（见 commentBubble 的注释） */
  overflow: visible;
}
.annotate-layer.is-active {
  pointer-events: auto;
}
.annotate-layer :deep(.canvas-container) {
  position: absolute !important;
  left: 0;
  top: 0;
}
.annotate-layer canvas {
  display: block;
}
/* fabric 会自己给 canvas 设 cursor，平移态要压过它 */
.annotate-layer.is-pan-ready :deep(canvas) {
  cursor: grab !important;
}
.annotate-layer.is-panning :deep(canvas) {
  cursor: grabbing !important;
}
.brush-ring {
  position: absolute;
  transform: translate(-50%, -50%);
  border-radius: 50%;
  border: 1px solid rgba(255, 255, 255, 0.9);
  box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55);
  pointer-events: none;
  z-index: 2;
}
.comment-bubble {
  position: absolute;
  z-index: 4;
  padding: 7px 8px 6px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(15, 23, 42, 0.97);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
}
.comment-head {
  display: flex;
  align-items: center;
  gap: 5px;
  margin-bottom: 5px;
}
.comment-title {
  flex: 1;
  font-size: 11px;
  font-weight: 500;
  color: rgba(255, 255, 255, 0.82);
}
.comment-close {
  width: 16px;
  height: 16px;
  border-radius: 4px;
  font-size: 13px;
  line-height: 1;
  color: rgba(255, 255, 255, 0.55);
}
.comment-close:hover {
  background: rgba(255, 255, 255, 0.12);
  color: #fff;
}
.comment-input {
  width: 100%;
  min-height: 44px;
  resize: none;
  overflow: hidden;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(255, 255, 255, 0.06);
  padding: 4px 6px;
  font-size: 11px;
  line-height: 17px;
  color: #fff;
  outline: none;
}
.comment-input::placeholder {
  color: rgba(255, 255, 255, 0.35);
}
.comment-input:focus {
  border-color: rgba(34, 211, 238, 0.55);
}
.comment-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  margin-top: 5px;
}
.comment-tip {
  font-size: 9px;
  color: rgba(255, 255, 255, 0.38);
}
.comment-save {
  padding: 2px 8px;
  border-radius: 5px;
  background: rgba(34, 211, 238, 0.9);
  font-size: 10px;
  color: #082f3a;
}
.comment-save:hover {
  background: #22d3ee;
}
.zoom-hud {
  position: absolute;
  right: 6px;
  bottom: 6px;
  z-index: 3;
  display: flex;
  align-items: center;
  gap: 1px;
  padding: 2px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.12);
  background: rgba(0, 0, 0, 0.6);
  backdrop-filter: blur(4px);
}
.zoom-btn {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  color: rgba(255, 255, 255, 0.75);
  font-size: 13px;
  line-height: 1;
  transition:
    background 0.15s,
    color 0.15s;
}
.zoom-btn:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}
.zoom-value {
  min-width: 34px;
  text-align: center;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.75);
}
.zoom-reset {
  padding: 0 6px;
  height: 20px;
  border-radius: 6px;
  font-size: 10px;
  color: rgba(255, 255, 255, 0.75);
  transition:
    background 0.15s,
    color 0.15s;
}
.zoom-reset:hover {
  background: rgba(255, 255, 255, 0.16);
  color: #fff;
}
</style>
