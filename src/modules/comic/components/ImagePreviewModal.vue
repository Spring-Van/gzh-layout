<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 bg-black bg-opacity-90 z-[200] flex items-center justify-center"
        @click="handleClose"
      >
        <button
          class="absolute top-4 right-4 text-white hover:text-gray-300 transition-colors z-10"
          @click.stop="handleClose"
        >
          <svg
            class="w-8 h-8"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M6 18L18 6M6 6l12 12"
            />
          </svg>
        </button>

        <!--
          缩放工具栏：放右上角（关闭按钮左边）。
          不放底部居中：底部那行是标题 / 张数信息，图高 90vh 时两者会叠在一起。
          百分比本身就是「复位」按钮 —— 放大后用户第一个念头就是点它回原图。
        -->
        <div class="absolute right-16 top-4 z-10 flex items-center gap-0.5 rounded-md bg-black/50 px-1 py-1 text-white/90 backdrop-blur-sm">
          <button
            class="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            :disabled="scale <= 1"
            title="缩小（-）"
            @click.stop="zoomOut"
          >
            <ZoomOut :size="16" />
          </button>
          <button
            class="min-w-12 rounded px-1 text-[11px] tabular-nums transition-colors hover:bg-white/15 hover:text-white"
            :title="zoomed ? '点此还原为原始大小（0）' : '当前为原始大小'"
            @click.stop="reset"
          >
            {{ percent }}%
          </button>
          <button
            class="flex h-7 w-7 items-center justify-center rounded transition-colors hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:hover:bg-transparent"
            :disabled="scale >= maxScale"
            title="放大（+），也可直接用滚轮"
            @click.stop="zoomIn"
          >
            <ZoomIn :size="16" />
          </button>
        </div>

        <button
          v-if="images.length > 1 && currentIndex > 0"
          class="absolute left-4 top-1/2 -translate-y-1/2 text-white hover:text-gray-300 transition-colors z-10"
          @click.stop="prevImage"
        >
          <svg
            class="w-10 h-10"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M15 19l-7-7 7-7"
            />
          </svg>
        </button>

        <button
          v-if="images.length > 1 && currentIndex < images.length - 1"
          class="absolute right-4 top-1/2 -translate-y-1/2 text-white hover:text-gray-300 transition-colors z-10"
          @click.stop="nextImage"
        >
          <svg
            class="w-10 h-10"
            fill="none"
            stroke="currentColor"
            viewBox="0 0 24 24"
          >
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              stroke-width="2"
              d="M9 5l7 7-7 7"
            />
          </svg>
        </button>

        <div class="max-w-7xl max-h-screen p-8" @click.stop>
          <!--
            缩放视口：负责**裁剪**放大后的溢出（不加的话放大后的图会盖住关闭按钮和工具栏）。
            `w-fit` 只是让裁剪框尽量贴合图片；偏移边界与锚点一律按 `<img>` 自身的布局尺寸算
            （见 useImageZoom 里 imageEl 上的注释 —— 容器可能比图宽，拿它算会允许在空白里空拖）。
          -->
          <div
            ref="viewport"
            class="relative flex max-h-[90vh] w-fit max-w-full touch-none select-none items-center justify-center overflow-hidden"
            :style="{ cursor }"
            @wheel="handleWheel"
            @dblclick.stop="handleDoubleClick"
            @pointerdown="handlePointerDown"
            @pointermove="handlePointerMove"
            @pointerup="handlePointerUp"
            @pointercancel="handlePointerUp"
          >
            <img
              ref="imageEl"
              :src="currentImage"
              :alt="alt"
              class="max-h-[90vh] max-w-full object-contain select-none transition-transform duration-150 ease-out"
              :style="{ transform, transition: dragging ? 'none' : undefined }"
              draggable="false"
              @contextmenu.prevent.stop="openImageMenu"
            />
          </div>

          <div v-if="showInfo" class="text-center text-white mt-4">
            <p class="text-lg font-medium">
              {{ alt }} ({{ currentIndex + 1 }}/{{ images.length }})
            </p>
          </div>
        </div>

        <!-- 图片右键：复制到剪贴板 / 下载（预览内同样可用） -->
        <ImageContextMenu
          v-model:visible="menuVisible"
          :x="menuX"
          :y="menuY"
          @copy="copyImage(currentImage)"
          @download="downloadImage(currentImage, downloadFilename)"
        />
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import { ref, computed, watch } from "vue";
import { ZoomIn, ZoomOut } from "lucide-vue-next";
import { IMAGE_ZOOM_MAX, useImageZoom } from "@comic/composables/useImageZoom";
import ImageContextMenu from "@comic/components/common/ImageContextMenu.vue";
import { useImageContextMenu } from "@comic/composables/useImageContextMenu";

interface Props {
  modelValue: boolean;
  images: string[];
  imageIndex?: number;
  alt?: string;
  showInfo?: boolean;
}

interface Emits {
  (e: "update:modelValue", value: boolean): void;
}

const props = withDefaults(defineProps<Props>(), {
  imageIndex: 0,
  alt: "",
  showInfo: true,
});

const emit = defineEmits<Emits>();

const currentIndex = ref(props.imageIndex);

watch(
  () => props.imageIndex,
  (val) => {
    currentIndex.value = val;
  },
);

watch(
  () => props.modelValue,
  (val) => {
    if (val) {
      currentIndex.value = props.imageIndex;
    }
  },
);

const currentImage = computed(() => {
  return props.images[currentIndex.value] || "";
});

/** 右键菜单：复制到剪贴板 / 下载。 */
const { menuVisible, menuX, menuY, openImageMenu, copyImage, downloadImage } = useImageContextMenu();

/** 下载文件名：标题 + 图序号（扩展名由下载链路按真实格式补）。 */
const downloadFilename = computed(() => `${props.alt || "图片"}_${currentIndex.value + 1}`);

/**
 * 缩放交互（滚轮 / 拖动 / 双击 / 工具栏按钮 / `+ - 0` 快捷键）。
 * 逻辑住在 `useImageZoom`，与资产版预览 `AssetImagePreviewModal` 共用同一份实现。
 */
const {
  scale,
  percent,
  zoomed,
  dragging,
  cursor,
  transform,
  viewport,
  imageEl,
  reset,
  zoomIn,
  zoomOut,
  handleWheel,
  handleDoubleClick,
  handlePointerDown,
  handlePointerMove,
  handlePointerUp,
} = useImageZoom({ visible: () => props.modelValue });

/** 放大按钮的禁用上限（与 composable 内的钳制常量同源）。 */
const maxScale = IMAGE_ZOOM_MAX;

/** 切图复位：上一张放大到的位置对下一张毫无意义，留着会让人误以为图被裁了。 */
watch(currentImage, () => {
  reset();
});

const prevImage = () => {
  if (currentIndex.value > 0) {
    currentIndex.value--;
  }
};

const nextImage = () => {
  if (currentIndex.value < props.images.length - 1) {
    currentIndex.value++;
  }
};

const handleClose = () => {
  emit("update:modelValue", false);
};
</script>

<style scoped>
.fade-enter-active,
.fade-leave-active {
  transition: opacity 0.3s ease;
}

.fade-enter-from,
.fade-leave-to {
  opacity: 0;
}
</style>
