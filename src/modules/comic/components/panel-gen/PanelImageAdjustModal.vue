<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="visible"
        class="fixed inset-0 z-[170] flex items-center justify-center bg-black/70 p-5"
        @click.self="requestClose"
      >
        <div class="adjust-dialog flex h-[min(90vh,940px)] w-[min(1320px,96vw)] flex-col overflow-hidden rounded-xl border border-border-subtle shadow-2xl">
          <!-- 头部：标题 + 模式 + 关闭 -->
          <div class="flex shrink-0 items-center justify-between gap-3 border-b border-border-subtle px-4 py-2.5">
            <div class="flex min-w-0 items-center gap-2">
              <p class="shrink-0 text-sm font-medium text-text-primary">单图调整</p>
              <span class="shrink-0 text-[11px] text-text-muted">第 {{ panel.order }} 镜</span>
              <span v-if="images.length" class="shrink-0 text-[11px] text-text-muted">· 第 {{ currentIndex + 1 }}/{{ images.length }} 张</span>
              <span v-if="mode === 'edit' && dirty" class="shrink-0 text-[11px] text-amber-300">· 未保存</span>
            </div>
            <div class="flex shrink-0 items-center gap-2">
              <div class="flex items-center gap-0.5 rounded-lg border border-border-subtle bg-app-bg p-0.5">
                <button
                  v-for="tab in modeTabs"
                  :key="tab.id"
                  class="rounded-md px-2.5 py-1 text-[11px] transition-colors"
                  :class="mode === tab.id ? 'bg-cyan-500/15 text-cyan-300' : 'text-text-muted hover:text-text-secondary'"
                  @click="switchMode(tab.id)"
                >{{ tab.label }}</button>
              </div>
              <button
                class="flex h-7 w-7 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
                title="关闭"
                @click="requestClose"
              ><X :size="15" /></button>
            </div>
          </div>

          <div class="flex min-h-0 flex-1">
            <!-- 左：画面（AI 模式看原图，编辑模式是画布）。
                 两个模式共用同一个「舞台尺寸」：都按容器能放下的等比缩放算一次 px，
                 AI 的 <img> 与 fabric 画布的 CSS 尺寸取同一个值 —— 切模式时图不会突然变大变小。 -->
            <div class="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden bg-black/30 p-4">
              <div ref="boxRef" class="relative flex h-full w-full items-center justify-center">
                <div v-if="!images.length" class="text-center">
                  <ImageIcon :size="28" class="mx-auto mb-2 text-text-muted/50" />
                  <p class="text-xs text-text-secondary">本镜还没有成图</p>
                  <p class="mt-1 text-[11px] text-text-muted">先用「开始生成」出一张图，再来调整</p>
                </div>

                <template v-else>
                  <!-- 工具条**贴着图片左边缘**单独占一列：以前是 absolute left-2，
                       参照的是整个画布区 —— 图一居中，工具条就被甩到最左边、离图很远。
                       现在它是 flex 行里的一员，图在剩下的空间里居中，两者永远相邻。
                       这一列**两种模式都保留**（编辑模式里空着）：`displaySize` 按它扣过宽度，
                       保留才能保证切模式时图不突然变大变小。`relative z-20` 让调色板
                       弹层压在图上面，而不是被后面的舞台盖住。 -->
                  <div
                    v-if="reserveToolbar"
                    class="relative z-20 mr-1.5 flex h-full w-8 shrink-0 items-center"
                  >
                    <AnnotateToolbar
                      v-if="toolbarVisible"
                      v-model="annotateTool"
                      :color="annotateColor"
                      :size="annotateSize"
                      :can-undo="annotateHistory.canUndo"
                      :can-redo="annotateHistory.canRedo"
                      :count="annotations.length"
                      :has-selection="annotateSelection > 0"
                      :disabled="!annotateTargetVisible || compareActive || generating || compositing"
                      @update:color="annotateColor = $event"
                      @update:size="annotateSize = $event"
                      @undo="annotateRef?.undo()"
                      @redo="annotateRef?.redo()"
                      @delete-selected="annotateRef?.removeSelected()"
                      @clear="annotateRef?.clearAll()"
                    />
                  </div>

                  <!-- 这一层只负责**尺寸**，不加任何装饰（无圆角 / 无边框 / 无阴影）：
                       和预览里看原图一样，就是一整块图。
                       AI 的 <img> 与 fabric 画布都用 stageStyle 的同一组 px ——
                       两个模式的画面尺寸因此完全一致，切模式只换里面那层内容。 -->
                  <div class="relative" :style="stageStyle">
                    <!-- 画布建好之前这张图先留着：fabric 读图是异步的，
                         中间空一帧看起来就像「图闪了一下」。
                         不给 object-fit：默认 fill，和画布「原图拉伸到画框」是同一套几何 ——
                         画框已按原图比例算好，撑满就正好等于画布显示的那一块。 -->
                    <img
                      v-show="mode === 'ai' || !canvasReady"
                      :src="displayPreview"
                      class="block h-full w-full"
                      alt="当前结果图"
                    />
                    <div v-show="mode === 'edit'" ref="canvasHostRef" class="h-full w-full">
                      <canvas ref="canvasElRef" class="block h-full w-full" />
                    </div>
                    <!-- 标注层：叠在 <img> 之上、透明。只在「看着当前结果图」时挂出来 ——
                         切到上一结果图时坐标系已经不是这张图了，标注继续显示就会错位。 -->
                    <PanelAnnotateCanvas
                      v-show="annotateLayerActive"
                      ref="annotateRef"
                      :natural-size="naturalSize"
                      :display-size="displaySize"
                      :bounds="boxSize"
                      :tool="annotateTool"
                      :color="annotateColor"
                      :size="annotateSize"
                      :active="annotateLayerActive"
                      @update:shapes="annotations = $event"
                      @update:tool="annotateTool = $event"
                      @history="applyAnnotateHistory"
                      @selection="annotateSelection = $event"
                    />

                    <!-- 底图对比：左「原图（上一结果图）」右「新生成（当前结果图）」，中间一条可拖的分界线。
                         两张图都用同一块画框 + object-contain，不二次缩放，边界才不会错位。
                         整层接管指针事件（pointer capture），拖到图外也不掉。 -->
                    <div
                      v-if="compareActive"
                      ref="compareRef"
                      class="absolute inset-0 z-10 cursor-col-resize touch-none select-none overflow-hidden"
                      @pointerdown="onComparePointerDown"
                      @pointermove="onComparePointerMove"
                      @pointerup="onComparePointerUp"
                      @pointercancel="onComparePointerUp"
                    >
                      <img
                        :src="compareBefore"
                        class="pointer-events-none absolute inset-0 h-full w-full object-contain"
                        alt="原图"
                        draggable="false"
                      />
                      <img
                        :src="compareAfter"
                        class="pointer-events-none absolute inset-0 h-full w-full object-contain"
                        alt="新生成"
                        draggable="false"
                        :style="{ clipPath: `inset(0 0 0 ${compareRatio * 100}%)` }"
                      />
                      <span class="pointer-events-none absolute left-2 top-1/2 -translate-y-1/2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white/85">原图</span>
                      <span class="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded bg-black/65 px-1.5 py-0.5 text-[10px] text-white/85">新生成</span>
                      <div
                        class="pointer-events-none absolute inset-y-0 w-px bg-white/90"
                        :style="{ left: `${compareRatio * 100}%` }"
                      >
                        <div class="absolute left-1/2 top-1/2 flex h-7 w-7 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-white/70 bg-black/60 text-white shadow">
                          <ChevronsLeftRight :size="14" />
                        </div>
                      </div>
                    </div>
                  </div>
                </template>

                <!-- 看图切换 + 对比底图：只在 AI 模式出现。
                     生成中整块收起：它们在 z-20，会浮在生成遮罩上面被误点。 -->
                <div
                  v-if="mode === 'ai' && images.length && !generating"
                  class="absolute right-2 top-2 z-20 flex items-center gap-1"
                >
                  <div
                    v-if="canSwitchPreview"
                    class="flex items-center gap-0.5 rounded-lg border border-white/10 bg-black/60 p-0.5"
                  >
                    <button
                      class="rounded-md px-2 py-0.5 text-[10px] transition-colors"
                      :class="previewTarget === 'current' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'"
                      @click="previewTarget = 'current'"
                    >当前结果图</button>
                    <button
                      class="rounded-md px-2 py-0.5 text-[10px] transition-colors"
                      :class="previewTarget === 'previous' ? 'bg-white/20 text-white' : 'text-white/60 hover:text-white'"
                      @click="previewTarget = 'previous'"
                    >上一结果图</button>
                  </div>
                  <!-- 对比是**纯查看**动作：不要求那两个开关打开，否则想比对就得改这次发什么 -->
                  <button
                    v-if="canCompare"
                    class="flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] transition-colors"
                    :class="compareActive
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-white/10 bg-black/60 text-white/60 hover:text-white'"
                    :title="compareActive ? '退出对比，回到当前结果图' : '与底图（上一结果图）左右对比'"
                    @click="toggleCompare"
                  >
                    <GitCompare :size="12" />对比
                  </button>
                </div>

                <!-- 生成中：两张模式都盖住，避免用户以为可以继续点 -->
                <div
                  v-if="generating"
                  class="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-black/65"
                >
                  <LoaderCircle :size="26" class="animate-spin text-cyan-400" />
                  <p class="text-xs text-white">正在按调整要求重新生成…</p>
                  <p class="text-[11px] text-white/60">结果会作为新的一张追加，原图保留</p>
                </div>

                <!-- 当前图切换：多张时才有意义 -->
                <div
                  v-if="images.length > 1"
                  class="absolute bottom-1 left-1/2 flex max-w-[92%] -translate-x-1/2 items-center gap-1.5 overflow-x-auto rounded-lg bg-black/60 px-2 py-1.5"
                >
                  <button
                    v-for="(image, index) in images"
                    :key="`${index}-${image.slice(-24)}`"
                    class="h-10 w-10 shrink-0 overflow-hidden rounded border transition-colors"
                    :class="index === currentIndex ? 'border-cyan-400' : 'border-white/20 hover:border-white/50'"
                    :title="`切到第 ${index + 1} 张`"
                    @click="requestSelectImage(image)"
                  >
                    <img :src="toFastDisplayImageUrl(image)" class="h-full w-full object-cover" alt="" />
                  </button>
                </div>
              </div>
            </div>

            <!-- 右：操作栏 -->
            <div class="flex w-[372px] shrink-0 flex-col overflow-hidden border-l border-border-subtle">
              <div
                class="min-h-0 flex-1 p-3"
                :class="mode === 'ai' ? 'flex flex-col gap-3' : 'custom-scrollbar space-y-3 overflow-y-auto'"
              >
                <!-- ============ AI 调整 ============ -->
                <template v-if="mode === 'ai'">
                  <section class="shrink-0 rounded-lg border border-border-subtle bg-surface p-2.5">
                    <div class="mb-2 flex items-center justify-between">
                      <span class="text-[11px] font-medium text-text-secondary">参考图</span>
                      <span class="text-[10px] text-text-muted">发送 {{ totalRefCount }} 张</span>
                    </div>

                    <div class="space-y-1.5">
                      <!-- 当前结果图：放第一个。切这张 = 换本镜选中成图（中栏、画布、发送三处同源） -->
                      <div class="flex items-center justify-between gap-2 rounded-md border border-border-subtle px-2 py-1.5">
                        <ToggleSwitch
                          :model-value="includeCurrent"
                          :disabled="!currentImage || mustSendCurrent"
                          :label="mustSendCurrent ? '当前结果图（已标注，必发）' : '当前结果图'"
                          @update:model-value="includeCurrent = $event"
                        />
                        <div class="flex min-w-0 items-center gap-1">
                          <ImagePager
                            v-if="images.length > 1"
                            :index="currentIndex"
                            :total="images.length"
                            @step="stepCurrent"
                          />
                          <span v-else class="shrink-0 text-[10px] text-text-muted">调整基准</span>
                        </div>
                      </div>
                      <!-- 上一结果图：放第二个。有多张时可以左右切，发出去的永远是**当前看到的那张** -->
                      <div class="flex items-center justify-between gap-2 rounded-md border border-border-subtle px-2 py-1.5">
                        <ToggleSwitch
                          :model-value="includePrevious"
                          :disabled="!previousImage"
                          label="上一结果图"
                          @update:model-value="includePrevious = $event"
                        />
                        <div class="flex min-w-0 items-center gap-1">
                          <ImagePager
                            v-if="previousPool.images.length > 1"
                            :index="previousIndex"
                            :total="previousPool.images.length"
                            @step="stepPrevious"
                          />
                          <span v-else class="shrink-0 text-[10px] text-text-muted">{{ previousHint }}</span>
                        </div>
                      </div>
                    </div>

                    <!-- 发送顺序：图号就是提示词里写的「图1 / 图2」，顺序变了模型认错图。
                         这一行是**唯一**说明「哪张图是哪张」的地方（提示词预览里是完整版说明）。 -->
                    <div class="mt-2.5 flex flex-wrap items-center gap-1 border-t border-border-subtle pt-2">
                      <span class="mr-0.5 shrink-0 text-[10px] text-text-muted">发送顺序</span>
                      <span
                        v-for="item in sendOrder"
                        :key="item.index"
                        class="rounded border border-border-subtle px-1.5 py-0.5 text-[10px] text-text-secondary"
                        :class="item.role === 'current' ? 'border-cyan-500/40 text-cyan-500' : ''"
                        :title="item.title"
                      >图{{ item.index }} {{ item.name }}</span>
                      <span v-if="!sendOrder.length" class="text-[10px] text-text-muted">这次不发图</span>
                    </div>

                    <div class="mt-2.5 flex items-center justify-between">
                      <span class="text-[11px] text-text-muted">附加参考图（只用这一次）</span>
                      <div class="flex items-center rounded-lg border border-border-subtle bg-surface p-[2px]">
                        <button
                          class="rounded px-2 py-0.5 text-[10px] transition-colors"
                          :class="uploadMode === 'cloud' ? 'bg-elevated text-text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'"
                          @click="uploadMode = 'cloud'"
                        >云端</button>
                        <button
                          class="rounded px-2 py-0.5 text-[10px] transition-colors"
                          :class="uploadMode === 'local' ? 'bg-elevated text-text-primary shadow-sm' : 'text-text-muted hover:text-text-primary'"
                          @click="uploadMode = 'local'"
                        >本地</button>
                      </div>
                    </div>

                    <div class="mt-1.5 flex flex-wrap items-center gap-2">
                      <div
                        v-for="(url, idx) in uploads"
                        :key="`${idx}-${url.slice(-20)}`"
                        class="group relative h-12 w-12 shrink-0 overflow-hidden rounded-lg border border-border-subtle"
                      >
                        <img :src="toFastDisplayImageUrl(url)" class="h-full w-full object-cover" alt="附加参考图" />
                        <button
                          class="absolute inset-0 flex items-center justify-center bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
                          title="移除"
                          @click="uploads.splice(idx, 1)"
                        ><X :size="13" /></button>
                      </div>
                      <button
                        class="flex h-12 w-12 shrink-0 items-center justify-center rounded-lg border border-dashed border-border-subtle text-text-muted transition-colors hover:border-border-default hover:text-text-primary"
                        :class="{ 'pointer-events-none opacity-50': uploading }"
                        :title="uploadMode === 'local' ? '上传参考图（本地 base64）' : '上传参考图（云端临时，3 天后自动删除）'"
                        @click="refFileInputRef?.click()"
                      >
                        <LoaderCircle v-if="uploading" :size="16" class="animate-spin" />
                        <Plus v-else :size="16" />
                      </button>
                    </div>
                  </section>

                  <!-- 调整要求：从参考图下方一直撑到底部按钮 -->
                  <section class="flex min-h-0 flex-1 flex-col">
                    <div class="mb-1 flex shrink-0 items-center justify-between">
                      <span class="text-[11px] font-medium text-text-secondary">调整要求</span>
                      <div class="flex items-center gap-2">
                        <span class="text-[10px] text-text-muted">{{ commentCount ? '可留空' : '必填' }}</span>
                        <button
                          class="text-[10px] text-cyan-500 transition-colors hover:text-cyan-400"
                          title="查看这次会写进提示词的内容（调整要求 + 标注评论）"
                          @click="promptPreviewVisible = true"
                        >查看提示词</button>
                      </div>
                    </div>
                    <!-- 一个输入框的形状：上半是**只读**的评论标记，下半才是能打字的要求。
                         评论不再往输入框里塞文字 —— 用户改不了的东西不该长得像可编辑内容。 -->
                    <div class="flex min-h-0 flex-1 flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface transition-colors focus-within:border-cyan-500/50">
                      <div
                        v-if="commentList.length"
                        class="custom-scrollbar max-h-[84px] shrink-0 space-y-0.5 overflow-y-auto border-b border-border-subtle px-2 py-1.5"
                      >
                        <!-- 圈号单独占一个 16px 高的盒子并居中：圈字符的墨迹比正文高，
                             直接跟文字同基线会显得「① 比字高半头」。 -->
                        <div v-for="item in commentList" :key="item.id" class="flex items-start gap-1.5 text-[11px] leading-4">
                          <span class="flex h-4 w-3.5 shrink-0 items-center justify-center text-[10px] font-medium leading-none text-cyan-500">{{ commentMark(item.index) }}</span>
                          <span class="min-w-0 flex-1 break-words text-text-secondary">{{ item.comment }}</span>
                        </div>
                      </div>
                      <textarea
                        v-model="instruction"
                        class="min-h-[46px] w-full flex-1 resize-none bg-transparent px-2 py-1.5 text-[11px] leading-5 text-text-primary placeholder:text-text-muted focus:outline-none"
                        placeholder="例：把我框选的椅子改成红色真皮椅，其他家具、光线和背景保持不变"
                      />
                    </div>
                  </section>
                </template>

                <!-- ============ 自由编辑 ============ -->
                <template v-else>
                  <section>
                    <div class="mb-1.5 text-[11px] font-medium text-text-secondary">工具</div>
                    <div class="grid grid-cols-3 gap-1.5">
                      <button
                        v-for="tool in editTools"
                        :key="tool.id"
                        class="flex items-center justify-center gap-1 rounded-lg border border-border-subtle px-2 py-1.5 text-[11px] text-text-secondary transition-colors hover:border-border-default hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
                        :class="tool.active ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300' : ''"
                        :disabled="tool.disabled"
                        :title="tool.title"
                        @click="tool.run"
                      >
                        <component :is="tool.icon" :size="13" />
                        <span>{{ tool.label }}</span>
                      </button>
                    </div>
                  </section>

                  <!-- 贴纸库 -->
                  <section v-if="stickerOpen" class="rounded-lg border border-border-subtle bg-surface p-2.5">
                    <div class="mb-1.5 flex items-center justify-between">
                      <span class="text-[11px] font-medium text-text-secondary">贴纸</span>
                      <button class="text-[10px] text-text-muted hover:text-text-primary" @click="stickerOpen = false">收起</button>
                    </div>
                    <div class="grid grid-cols-8 gap-1">
                      <button
                        v-for="symbol in builtinStickers"
                        :key="symbol"
                        class="flex h-7 items-center justify-center rounded border border-border-subtle text-sm transition-colors hover:border-cyan-500/40 hover:bg-cyan-500/10"
                        :title="`添加贴纸 ${symbol}`"
                        @click="addSticker(symbol)"
                      >{{ symbol }}</button>
                    </div>
                    <button
                      class="mt-2 flex w-full items-center justify-center gap-1 rounded-lg border border-dashed border-border-subtle py-1.5 text-[11px] text-text-muted transition-colors hover:border-border-default hover:text-text-primary"
                      @click="stickerFileInputRef?.click()"
                    >
                      <Upload :size="12" />上传自定义贴纸（PNG / SVG / WebP）
                    </button>
                  </section>

                  <!-- 水印 -->
                  <section v-if="watermarkOpen" class="rounded-lg border border-border-subtle bg-surface p-2.5">
                    <div class="mb-1.5 flex items-center justify-between">
                      <span class="text-[11px] font-medium text-text-secondary">水印</span>
                      <button class="text-[10px] text-text-muted hover:text-text-primary" @click="watermarkOpen = false">收起</button>
                    </div>
                    <input
                      v-model="watermark.text"
                      class="w-full rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] text-text-primary placeholder:text-text-muted focus:border-cyan-500/50 focus:outline-none"
                      placeholder="水印文字，如 © 作者名"
                    />
                    <div class="mt-2 flex items-center gap-2">
                      <span class="w-14 shrink-0 text-[10px] text-text-muted">透明度</span>
                      <input v-model.number="watermark.opacity" type="range" min="0.05" max="1" step="0.05" class="h-1 flex-1 accent-cyan-500" />
                      <span class="w-8 shrink-0 text-right text-[10px] text-text-muted">{{ Math.round(watermark.opacity * 100) }}%</span>
                    </div>
                    <div class="mt-1.5 flex items-center gap-2">
                      <span class="w-14 shrink-0 text-[10px] text-text-muted">角度</span>
                      <input v-model.number="watermark.angle" type="range" min="-90" max="90" step="5" class="h-1 flex-1 accent-cyan-500" />
                      <span class="w-8 shrink-0 text-right text-[10px] text-text-muted">{{ watermark.angle }}°</span>
                    </div>
                    <div class="mt-2 grid grid-cols-3 gap-1">
                      <div />
                      <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-cyan-500/40" :class="watermark.position === 'top' ? 'border-cyan-500/50 text-cyan-300' : ''" @click="watermark.position = 'top'">上</button>
                      <div />
                      <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-cyan-500/40" :class="watermark.position === 'left' ? 'border-cyan-500/50 text-cyan-300' : ''" @click="watermark.position = 'left'">左</button>
                      <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-cyan-500/40" :class="watermark.position === 'center' ? 'border-cyan-500/50 text-cyan-300' : ''" @click="watermark.position = 'center'">中</button>
                      <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-cyan-500/40" :class="watermark.position === 'right' ? 'border-cyan-500/50 text-cyan-300' : ''" @click="watermark.position = 'right'">右</button>
                      <div />
                      <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-cyan-500/40" :class="watermark.position === 'bottom' ? 'border-cyan-500/50 text-cyan-300' : ''" @click="watermark.position = 'bottom'">下</button>
                      <div />
                    </div>
                    <label class="mt-2 flex cursor-pointer items-center gap-1.5 text-[11px] text-text-secondary">
                      <input v-model="watermark.tile" type="checkbox" class="h-3 w-3 rounded border-border-subtle bg-input-bg text-cyan-500 focus:ring-cyan-500/30 focus:ring-offset-0" />
                      平铺整图
                    </label>
                    <button
                      class="mt-2 w-full rounded-lg border border-cyan-500/40 bg-cyan-500/10 py-1.5 text-[11px] text-cyan-300 transition-colors hover:bg-cyan-500/20 disabled:cursor-not-allowed disabled:opacity-40"
                      :disabled="!watermark.text.trim()"
                      @click="addWatermark"
                    >添加水印</button>
                  </section>

                  <!-- 选中对象属性 -->
                  <section class="rounded-lg border border-border-subtle bg-surface p-2.5">
                    <div class="mb-1.5 flex items-center justify-between">
                      <span class="text-[11px] font-medium text-text-secondary">选中元素</span>
                      <span v-if="hasSelection" class="text-[10px] text-text-muted">{{ selected.isText ? '文字' : '图片 / 图形' }}</span>
                    </div>
                    <p v-if="!hasSelection" class="text-[10px] leading-4 text-text-muted">在画布上点一个元素，即可调整它的样式、透明度和层级。</p>
                    <template v-else>
                      <template v-if="selected.isText">
                        <textarea
                          :value="selected.text"
                          rows="2"
                          class="w-full resize-none rounded-md border border-border-subtle bg-surface px-2 py-1 text-[11px] text-text-primary focus:border-cyan-500/50 focus:outline-none"
                          placeholder="文字内容"
                          @input="applySelected({ text: ($event.target as HTMLTextAreaElement).value })"
                        />
                        <div class="mt-1.5 flex items-center gap-2">
                          <span class="w-10 shrink-0 text-[10px] text-text-muted">字号</span>
                          <input
                            :value="selected.fontSize"
                            type="number"
                            min="8"
                            max="400"
                            class="w-16 rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[11px] text-text-primary focus:border-cyan-500/50 focus:outline-none"
                            @input="applySelected({ fontSize: Number(($event.target as HTMLInputElement).value) || 12 })"
                          />
                          <span class="ml-auto shrink-0 text-[10px] text-text-muted">颜色</span>
                          <input
                            :value="selected.fill"
                            type="color"
                            class="h-6 w-8 cursor-pointer rounded border border-border-subtle bg-transparent p-0"
                            @input="applySelected({ fill: ($event.target as HTMLInputElement).value })"
                          />
                        </div>
                      </template>
                      <div class="mt-1.5 flex items-center gap-2">
                        <span class="w-10 shrink-0 text-[10px] text-text-muted">透明度</span>
                        <input
                          :value="selected.opacity"
                          type="range"
                          min="0.1"
                          max="1"
                          step="0.05"
                          class="h-1 flex-1 accent-cyan-500"
                          @input="applySelected({ opacity: Number(($event.target as HTMLInputElement).value) })"
                        />
                        <span class="w-9 shrink-0 text-right text-[10px] text-text-muted">{{ Math.round(selected.opacity * 100) }}%</span>
                      </div>
                      <div class="mt-1.5 flex items-center gap-2">
                        <span class="w-10 shrink-0 text-[10px] text-text-muted">旋转</span>
                        <input
                          :value="selected.angle"
                          type="range"
                          min="-180"
                          max="180"
                          step="5"
                          class="h-1 flex-1 accent-cyan-500"
                          @input="applySelected({ angle: Number(($event.target as HTMLInputElement).value) })"
                        />
                        <span class="w-9 shrink-0 text-right text-[10px] text-text-muted">{{ Math.round(selected.angle) }}°</span>
                      </div>
                      <div class="mt-2 grid grid-cols-4 gap-1">
                        <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-border-default hover:text-text-primary" title="上移一层" @click="moveLayer('up')"><ArrowUp :size="12" class="mx-auto" /></button>
                        <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-border-default hover:text-text-primary" title="下移一层" @click="moveLayer('down')"><ArrowDown :size="12" class="mx-auto" /></button>
                        <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-border-default hover:text-text-primary" title="复制一份" @click="duplicateSelected"><Copy :size="12" class="mx-auto" /></button>
                        <button class="rounded border border-border-subtle py-1 text-[10px] text-text-secondary hover:border-red-500/40 hover:text-red-400" title="删除" @click="removeSelected"><Trash2 :size="12" class="mx-auto" /></button>
                      </div>
                    </template>
                  </section>

                  <p class="text-[10px] leading-4 text-text-muted">画布按原图分辨率导出，缩放只为方便操作；保存会生成新的一张，原图不受影响。</p>
                </template>
              </div>

              <!-- 底部主操作 -->
              <div class="shrink-0 border-t border-border-subtle p-3">
                <template v-if="mode === 'ai'">
                  <div class="mb-2 flex items-center justify-between gap-2 text-[10px] text-text-muted">
                    <!-- 发送张数已经上移到「参考图」里（带顺序说明），这里只留标注与字数 -->
                    <span v-if="annotations.length" class="text-red-300">标注 {{ annotations.length }} 处</span>
                    <span v-else />
                    <span>{{ instruction.trim().length }} 字要求</span>
                  </div>
                  <button
                    class="flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-amber-500 to-orange-600 py-2 text-xs font-medium text-white shadow-lg shadow-amber-500/20 transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    :disabled="!canAdjust || generating || compositing"
                    :title="adjustButtonHint"
                    @click="submitAdjust"
                  >
                    <LoaderCircle v-if="generating || compositing" :size="14" class="animate-spin" />
                    <Sparkles v-else :size="14" />
                    {{ compositing ? '正在合成标注图…' : '按此调整生成' }}
                  </button>
                </template>
                <template v-else>
                  <button
                    class="flex w-full items-center justify-center gap-1.5 rounded-lg bg-cyan-500 py-2 text-xs font-medium text-white transition-opacity hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-40"
                    :disabled="!dirty || saving || !canvasReady"
                    :title="!canvasReady ? '画布还在加载' : !dirty ? '没有需要保存的改动' : '导出为新的一张，原图保留'"
                    @click="saveAsCopy"
                  >
                    <LoaderCircle v-if="saving" :size="14" class="animate-spin" />
                    <Save v-else :size="14" />
                    保存为副本
                  </button>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 最终提示词预览：只读，不参与发送（点「按此调整生成」时才真的发出去） -->
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="promptPreviewVisible"
        class="fixed inset-0 z-[175] flex items-center justify-center bg-black/70 p-5"
        @click.self="promptPreviewVisible = false"
      >
        <div class="prompt-dialog flex max-h-[min(78vh,760px)] w-[min(780px,94vw)] flex-col overflow-hidden rounded-xl border border-border-subtle shadow-2xl">
          <div class="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-4 py-2.5">
            <div class="min-w-0">
              <p class="text-sm font-medium text-text-primary">提示词预览</p>
              <p class="mt-0.5 text-[10px] leading-4 text-text-muted">
                只拼「本次调整要求」与「标注评论」两段；参考图说明与画面基准由生成时自动带上。
              </p>
            </div>
            <button
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
              title="关闭"
              @click="promptPreviewVisible = false"
            ><X :size="15" /></button>
          </div>
          <!-- 正文区给死一个最小高度：没有任何要求/标记时它只剩一行空态文案（约 40px），
               弹窗会缩成一条又扁又长的横条，看着很别扭。160px ≈ 6 行，是那个空态高度的 4 倍；
               想更矮就改这一个值。 -->
          <div class="custom-scrollbar flex min-h-[160px] flex-1 flex-col overflow-y-auto px-4 py-3">
            <pre v-if="finalPrompt.trim()" class="whitespace-pre-wrap break-words font-mono text-[11px] leading-5 text-text-secondary">{{ finalPrompt }}</pre>
            <p v-else class="m-auto text-[11px] text-text-muted">还没有内容可发：写一句调整要求，或在图上用评论标记标注一处。</p>
          </div>
          <div class="flex shrink-0 items-center justify-between border-t border-border-subtle px-4 py-2">
            <span class="text-[10px] text-text-muted">{{ finalPrompt.length }} 字符 · 参考图 {{ totalRefCount }} 张</span>
            <button
              class="rounded-lg border border-border-subtle px-2.5 py-1 text-[11px] text-text-secondary transition-colors hover:border-border-default hover:text-text-primary disabled:cursor-not-allowed disabled:opacity-40"
              :disabled="!finalPrompt.trim()"
              @click="copyFinalPrompt"
            >复制提示词</button>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>

  <!-- 参考图 / 贴纸文件选择（隐藏） -->
  <input ref="refFileInputRef" type="file" accept="image/*" multiple class="hidden" @change="handleRefUpload" />
  <input ref="stickerFileInputRef" type="file" accept="image/*" class="hidden" @change="handleStickerUpload" />

  <ConfirmDialog
    v-model="discardVisible"
    z-index-class="z-[180]"
    :title="discardTitle"
    :content="discardContent"
    :confirm-text="discardConfirmText"
    @confirm="confirmDiscard"
  />
</template>

<script setup lang="ts">
/**
 * 单图调整弹窗：**AI 调整** + **自由编辑** 两个模式，同一张大画布、同一份当前结果图。
 *
 * 设计口径（2026-11-09 与用户确认）：
 * - 左右栏布局：左画布、右操作栏（宽 372）。
 * - 弹窗内上传的参考图**只作用于本次调整**，不写回提示词条 —— 与右栏删掉的上传区区分开。
 * - AI 生成与编辑结果都是**追加新图**（原图保留），父级负责落库。
 * - 两个模式的**画面尺寸完全一致**：都按容器能放下的等比缩放算一次 px（见 `displaySize`），
 *   `<img>` 与 fabric 画布的 CSS 尺寸取同一个值 —— 切模式时图不会跳一下大小。
 *
 * 编辑画布的几个关键约束：
 * 1. 图片必须先取成同源 blob 再画进 canvas（`toCanvasSafeImageUrl`）。`app-image://` 是私有协议，
 *    直接 `drawImage` 会标脏画布，`toDataURL` 直接抛 SecurityError。
 * 2. 背景图**不进撤销快照**：快照只序列化 objects，恢复后重新贴背景。
 *    否则每张快照都带一份几 MB 的图片地址，25 步撤回直接把内存顶爆。
 * 3. 画布草稿只活在渲染层，只有「保存为副本」才 emit 给父级落库 —— 落库会用 DB 数据整体替换
 *    project，任何挂在上面的草稿都会被冲掉（见 storage.md 红线）。
 */
import { computed, nextTick, onBeforeUnmount, reactive, ref, watch } from 'vue'
import {
  ArrowDown, ArrowUp, ChevronsLeftRight, Copy, Droplets, GitCompare, ImageIcon,
  LoaderCircle, Plus, Redo2, Save, Smile, Sparkles, Trash2, Type, Undo2, Upload, X,
} from 'lucide-vue-next'
import type { Canvas as FabricCanvas, FabricImage as FabricImageType, FabricObject as FabricObjectType } from 'fabric'
import ConfirmDialog from '@comic/components/ConfirmDialog.vue'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'
import { toCanvasSafeImageUrl } from '@comic/services/imageClipboard'
import { processImage, uploadImage, fileToBase64, type ImageStorageMode } from '@comic/services/uploadService'
import {
  buildAdjustDescription,
  buildAdjustExtras,
  annotationImageLabel,
  fitDisplaySize,
  previousCandidates,
  type PanelAdjustPayload,
} from '@comic/utils/panelImageAdjust'
import ImagePager from '@comic/components/panel-gen/ImagePager.vue'
import PanelAnnotateCanvas from '@comic/components/panel-gen/PanelAnnotateCanvas.vue'
import AnnotateToolbar from '@comic/components/panel-gen/AnnotateToolbar.vue'
import {
  annotationCommentCount as countAnnotationComments,
  annotationComments as listAnnotationComments,
  buildCommentSection,
  commentMark,
  hasAnnotation,
  type AnnotateTool,
  type AnnotationShape,
} from '@comic/utils/panelAnnotation'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import { useToast } from '@comic/composables/useToast'
import type { LongProjectPanelArtwork, LongProjectStoryboardPanel } from '@comic/types'

const props = defineProps<{
  visible: boolean
  panel: LongProjectStoryboardPanel
  artwork?: LongProjectPanelArtwork
  /** 当前提示词条正文：作为一次调整的画面基准（界面上不展示、不可编辑）。 */
  promptText: string
  /**
   * 上一个分镜的成图列表（按生成顺序，最后一张 = 它当前选中的那张）。
   * **本镜没有更早版本时**用它填「上一结果图」的候选池 ——
   * 多数分镜只生成过一张，只按「本镜上一版」算的话这个开关永远是灰的。
   */
  previousPanelImages?: string[]
  generating?: boolean
}>()

const emit = defineEmits<{
  (e: 'update:visible', value: boolean): void
  (e: 'adjust', payload: PanelAdjustPayload): void
  /** 编辑结果（dataURL），父级追加为新的成图并选中。 */
  (e: 'save-image', dataUrl: string): void
  /** 切换到某一张成图（父级走 selectedImageOverlay 批量落库）。 */
  (e: 'select-image', url: string): void
}>()

const toast = useToast()

const mode = ref<'ai' | 'edit'>('ai')
const modeTabs = [
  { id: 'ai' as const, label: 'AI 调整' },
  { id: 'edit' as const, label: '自由编辑' },
]

const images = computed(() => props.artwork?.generatedImageIds ?? [])
const currentImage = computed(() => props.artwork?.selectedImageId ?? images.value.at(-1) ?? null)
const currentIndex = computed(() => {
  const index = currentImage.value ? images.value.indexOf(currentImage.value) : -1
  return index >= 0 ? index : Math.max(0, images.value.length - 1)
})
/**
 * 「上一结果图」候选池：本镜当前图之前的那些版本，本镜只有一张时退回上一个分镜的成图。
 * 池子末尾 = 最近的一张，也就是默认选中的那张（见 `previousCandidates`）。
 */
const previousPool = computed(() =>
  previousCandidates({
    images: images.value,
    current: currentImage.value,
    previousPanelImages: props.previousPanelImages,
  }),
)
/** 池子里选中的第几张：左右切换改它，发出去的永远是当前看着的那张。 */
const previousIndex = ref(0)
const previousImage = computed(() => previousPool.value.images[previousIndex.value] ?? null)
/** 池子只有一张（或一张都没有）时，用一行灰字说明这张图是哪来的。 */
const previousHint = computed(() => {
  if (!previousPool.value.images.length) return '没有更早的图'
  return previousPool.value.fromOtherPanel ? '上一分镜的成图' : '本镜上一版'
})

/** 翻「上一结果图」：只换本次发哪张，不动项目里的选中图。 */
function stepPrevious(direction: -1 | 1) {
  const next = previousIndex.value + direction
  if (next < 0 || next >= previousPool.value.images.length) return
  previousIndex.value = next
  // 左栏不用管：previewImage 跟着 previousImage 走，翻到哪张就看哪张
}

/** 翻「当前结果图」：换的是本镜选中成图 —— 中栏、编辑画布、发送三处同源。 */
function stepCurrent(direction: -1 | 1) {
  const next = currentIndex.value + direction
  const url = images.value[next]
  if (!url) return
  // 没保存的编辑改动由 requestSelectImage 里的确认弹窗兜住
  requestSelectImage(url)
}

/** AI 模式左栏看哪一张：只在两个开关都打开时才能切。 */
const previewTarget = ref<'current' | 'previous'>('current')
const canSwitchPreview = computed(() =>
  Boolean(previousImage.value) && includeCurrent.value && includePrevious.value,
)

/** AI 模式实际显示的那张图（自由编辑永远编辑当前图，不受这个开关影响）。 */
const previewImage = computed(() => {
  if (mode.value !== 'ai') return currentImage.value
  if (previewTarget.value === 'previous' && previousImage.value) return previousImage.value
  // 关掉「当前结果图」时左栏跟着显示上一结果图，避免看到的不是要发的东西
  if (!includeCurrent.value && previousImage.value) return previousImage.value
  return currentImage.value
})
const displayPreview = computed(() => toFastDisplayImageUrl(previewImage.value ?? undefined))

// ========== 底图对比（滑动分界线） ==========
/**
 * 对比是**纯查看**动作：左边原图（上一结果图 = 这轮调整的底图），右边新生成（当前结果图）。
 *
 * 刻意不挂在 `canSwitchPreview`（那个要两个开关都打开）上 —— 想比对不该被迫改这次发什么图。
 * 只要池子里有更早的一版就能比；没有就整块按钮不出现。
 */
const compareActive = ref(false)
/** 分界线位置 0~1（相对画框宽度）。 */
const compareRatio = ref(0.5)
const compareRef = ref<HTMLElement | null>(null)
let compareDragging = false

const canCompare = computed(() => Boolean(previousImage.value && currentImage.value))
const compareBefore = computed(() => toFastDisplayImageUrl(previousImage.value ?? undefined))
const compareAfter = computed(() => toFastDisplayImageUrl(currentImage.value ?? undefined))

function toggleCompare() {
  if (!canCompare.value) return
  compareActive.value = !compareActive.value
  // 每次进来都从正中开始：上次拖到边上的位置没有复用价值
  if (compareActive.value) compareRatio.value = 0.5
}

function setCompareRatio(clientX: number) {
  const rect = compareRef.value?.getBoundingClientRect()
  if (!rect || !rect.width) return
  compareRatio.value = Math.min(1, Math.max(0, (clientX - rect.left) / rect.width))
}

/** 按下即接管指针（capture）：拖到图外、拖出窗口都不会中断，也不会误选旁边的元素。 */
function onComparePointerDown(event: PointerEvent) {
  if (!canCompare.value) return
  compareDragging = true
  ;(event.currentTarget as HTMLElement).setPointerCapture?.(event.pointerId)
  setCompareRatio(event.clientX)
}

function onComparePointerMove(event: PointerEvent) {
  if (!compareDragging) return
  setCompareRatio(event.clientX)
}

function onComparePointerUp(event: PointerEvent) {
  if (!compareDragging) return
  compareDragging = false
  ;(event.currentTarget as HTMLElement).releasePointerCapture?.(event.pointerId)
}

/**
 * 这张图在当前容器里的显示尺寸（px）。**AI 模式与自由编辑共用这一个值**。
 *
 * 🔴 只对**一个方向**取整，另一个方向按原图比例回算：之前两个方向各自 `floor`，
 * 画框的宽高比就和原图差一点点（边框受限时差值能到 1~2px）。画布是把原图
 * 拉伸到画框尺寸的，<img> 则是等比留白 —— 于是切到编辑时图会「变高一点点」。
 * 现在画框比例 = 原图比例（误差 <0.5px），两边就是同一块区域。
 *
 * 宽度要**先扣掉工具条那一列**（`TOOLBAR_COLUMN`）：工具条现在跟图并在同一行，
 * 不扣就会把图挤出容器（overflow-hidden 会切掉一边）。
 */
const TOOLBAR_COLUMN = 38
/** 有没有图：决定是否为工具条留列（**不分模式**，保证两种模式的画框一样大）。 */
const reserveToolbar = computed(() => Boolean(images.value.length))
const toolbarVisible = computed(() => mode.value === 'ai' && reserveToolbar.value)
const stageBox = computed(() => ({
  w: Math.max(1, boxSize.w - (reserveToolbar.value ? TOOLBAR_COLUMN : 0)),
  h: boxSize.h,
}))
const displaySize = computed(() => fitDisplaySize(stageBox.value, naturalSize))
const stageStyle = computed(() => ({ width: `${displaySize.value.w}px`, height: `${displaySize.value.h}px` }))

// ========== AI 调整状态 ==========
const includeCurrent = ref(true)
const includePrevious = ref(false)
const instruction = ref('')
/**
 * 画面基准描述：界面上不再提供编辑（用户要求删掉「基准描述」这一块），
 * 但它仍要跟着请求发出去 —— 模型需要知道原画面是什么才改得准；
 * 父级也用它做资产绑定审计（调整要求里出现的资产名不该被当成漏绑）。
 */
const baseDescription = ref('')
const uploads = ref<string[]>([])
const uploadMode = ref<ImageStorageMode>('local')
const uploading = ref(false)
const refFileInputRef = ref<HTMLInputElement | null>(null)

// ========== 标注 ==========
/**
 * 标注只活在渲染层：矢量数据在画布组件里，这里只镜像一份计数给按钮与提示用。
 * 关弹窗、切图都不落库 —— 它和 `uploads` 同口径，只作用于这一次调整。
 *
 * 工具/颜色/粗细由这里统一持有：切图、换模式时要能一键收回工具态，
 * 画布组件自己记一份就会出现「父级说切了、按钮还亮着」。
 */
const annotateRef = ref<InstanceType<typeof PanelAnnotateCanvas> | null>(null)
/**
 * 默认落在「选择」：打开弹窗第一件事多半是看图 / 写要求，
 * 一碰就画反而碍事；想标的时候点一下画笔即可（工具随时可切，不锁模式）。
 */
const annotateTool = ref<AnnotateTool>('select')
const annotateColor = ref('#ff3b30')
const annotateSize = ref(3)
const annotations = ref<AnnotationShape[]>([])
const annotateSelection = ref(0)
const annotateHistory = reactive({ canUndo: false, canRedo: false })
/** 合成「原图 + 标注」的临时副本时锁按钮，避免连点两次发两份。 */
const compositing = ref(false)

/** 标注只能画在「当前结果图」上：切到上一结果图时工具条与画布一起禁用。 */
const annotateTargetVisible = computed(
  () => Boolean(images.value.length)
    && Boolean(currentImage.value)
    && previewImage.value === currentImage.value,
)
/**
 * 标注层真正显示的条件：AI 模式 + 正在看当前结果图 + 不在对比。
 * `v-show` 与组件的 `active` 必须同源。
 */
const annotateLayerActive = computed(
  () => mode.value === 'ai' && annotateTargetVisible.value && !compareActive.value,
)

/**
 * 有标注就必须发当前结果图（标注就画在它上面，不发等于标注无处落地）。
 *
 * 开关会跟着锁成「开」：否则会出现「界面显示只发 1 张、实际发了 2 张」这种对不上的情况。
 */
const mustSendCurrent = computed(() => hasAnnotation(annotations.value))

/** 这次实际发出去的图：只有两个开关选中的 + 自己上传的，不带任何项目参考图。 */
const totalRefCount = computed(() =>
  ((includeCurrent.value || mustSendCurrent.value) && currentImage.value ? 1 : 0)
  + (includePrevious.value && previousImage.value ? 1 : 0)
  + uploads.value.length,
)
/** 调整要求是整体口径，评论是逐处口径：两者至少有一个就能发。 */
const commentCount = computed(() => countAnnotationComments(annotations.value))
/** 有内容的评论（只有评论标记（pin）能挂）：右栏输入框里那几行只读标记就是它。 */
const commentList = computed(() => listAnnotationComments(annotations.value))
/** 摆了几个评论标记（含还没写内容的）：只用来给按钮提示更准的话。 */
const pinCount = computed(() => annotations.value.filter((item) => item.kind === 'pin').length)

/**
 * 标注图在本次请求里的图号（「图1」）。
 *
 * 标注只画在当前结果图上，而有标注时它必然被发送、且在参考图列表里排第一 ——
 * 但这里不写死，交给 `annotationImageLabel` 按实际发送列表数一遍：
 * 图号会被写进给模型的说明里，写死就意味着以后调整顺序时会指错图。
 */
const annotateImageLabel = computed(() => annotationImageLabel({
  current: currentImage.value,
  previous: includePrevious.value ? previousImage.value : null,
  uploads: uploads.value,
}))

/**
 * 【标注评论】整段：**只包含带内容的评论标记**，框/涂抹/箭头一概不进。
 *
 * 没有再拼「框线不能画进成图」那几句 —— 那条约束在参考图的 label 里
 * （`buildAdjustExtras({ annotated })`），正文里重复只是噪音。
 */
const commentSection = computed(() => buildCommentSection(annotations.value, {
  imageLabel: annotateImageLabel.value || '图1',
}))

/**
 * 这次真正发出去的图，**数组顺序即图号**。
 *
 * 与父级 `runAdjustedGenerate` 用同一份 `buildAdjustExtras` 拼 —— 面板上的「发送顺序」、
 * 提示词预览和实发请求因此永远同序；`annotated` 决定当前图那条说明要不要提醒「别把框线画进成图」。
 */
const sendImages = computed(() => buildAdjustExtras({
  current: includeCurrent.value || mustSendCurrent.value ? currentImage.value : null,
  previous: includePrevious.value ? previousImage.value : null,
  previousIsOtherPanel: previousPool.value.fromOtherPanel,
  uploads: uploads.value,
  annotated: mustSendCurrent.value && Boolean(currentImage.value),
}))

/** 「图几 = 哪张图」的短说明（完整说明在提示词预览里，这里只回答顺序）。 */
const sendOrder = computed(() => {
  let uploadSeq = 0
  return sendImages.value.map((entry, index) => {
    if (entry.role === 'upload') uploadSeq += 1
    const name = entry.role === 'current'
      ? (mustSendCurrent.value ? '当前图（含标注）' : '当前图')
      : entry.role === 'previous'
        ? (previousPool.value.fromOtherPanel ? '上一分镜' : '上一结果图')
        : `附加图 ${uploadSeq}`
    // title 用提示词里的原始说明：想核对模型看到的那句话时不必打开预览
    return { index: index + 1, role: entry.role, name, title: entry.label }
  })
})

/**
 * 提示词预览：**只看这次自己写进去的部分** —— 「本次调整要求」+「标注评论」两段。
 *
 * 刻意不拼参考图说明与画面基准描述（用户口径：外面的内容由生成时自动带，不必在这里复查）：
 * 这一屏的用途是核对「我到底要求模型改什么」，混进几百字的基准描述反而看不清。
 */
const finalPrompt = computed(() =>
  buildAdjustDescription('', instruction.value, commentSection.value),
)

const promptPreviewVisible = ref(false)

/** 复制预览正文：给「复制到外部 AI 改一版」这种用法留个出口。 */
async function copyFinalPrompt() {
  if (!finalPrompt.value.trim()) return
  try {
    await navigator.clipboard.writeText(finalPrompt.value)
    toast.success('已复制最终提示词')
  } catch {
    toast.error('复制失败，请手动全选复制')
  }
}

const canAdjust = computed(() => {
  if (!images.value.length) return false
  // 手写要求或任一条评论，有一个就能发
  return Boolean(instruction.value.trim()) || commentCount.value > 0
})
const adjustButtonHint = computed(() => {
  if (!instruction.value.trim() && !commentCount.value) {
    // 摆了评论标记却没写内容：提示去点标记，比笼统的「请填写」有用
    return pinCount.value
      ? '评论标记还没写内容：点它写一句，或在右侧写整体要求'
      : '请先在右侧写清调整要求'
  }
  if (annotations.value.length) return '标注会合成到当前结果图上一起发出，结果作为新的一张追加'
  return '按调整要求重新生成一张，原图保留'
})

/** 画了标注就把「当前结果图」开关打开并锁住，否则界面显示的张数和实际发出去的对不上。 */
watch(mustSendCurrent, (must) => {
  if (must) includeCurrent.value = true
}, { immediate: true })

/** 撤销/重做的可用态由画布回传：就地改字段，不能整体替换 reactive 对象（会丢响应性）。 */
function applyAnnotateHistory(state: { canUndo: boolean; canRedo: boolean }) {
  annotateHistory.canUndo = state.canUndo
  annotateHistory.canRedo = state.canRedo
}

/** 换底图（切图 / 出了新图 / 保存副本）时必须清空：旧标注的坐标已经对不上新图了。 */
function resetAnnotations() {
  annotateRef.value?.reset()
  annotations.value = []
  annotateTool.value = 'select'
  annotateSelection.value = 0
  annotateHistory.canUndo = false
  annotateHistory.canRedo = false
}

async function submitAdjust() {
  if (!canAdjust.value || compositing.value) return
  /**
   * 有标注 = 必须把当前结果图发出去：标注就画在它上面，不发等于标注无处落地。
   * 所以这里不受「当前结果图」开关影响（开关只影响纯文字调整时发不发基准图）。
   */
  const annotated = hasAnnotation(annotations.value) && Boolean(currentImage.value)
  const sendCurrent = annotated || includeCurrent.value
  let current = sendCurrent ? currentImage.value : null

  if (annotated && current && annotateRef.value) {
    compositing.value = true
    try {
      // 合成只在**要发出去的那一份**上做：库里的图与界面上看到的图都还是原图
      current = await annotateRef.value.exportComposited(current)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '标注图合成失败')
      return
    } finally {
      compositing.value = false
    }
  }

  /**
   * 评论段**不塞进 instruction**（输入框里它是只读标记，不能编辑），
   * 而是作为第三段交给 `buildAdjustDescription`，排在「【本次调整要求】」之后。
   */
  const description = buildAdjustDescription(baseDescription.value, instruction.value, commentSection.value)
  if (!description) return
  emit('adjust', {
    instruction: instruction.value,
    baseDescription: baseDescription.value,
    // 发的是**当前看到的那张**：当前图已随翻页写进项目选中图，上一结果图取池子里选中的那张
    currentImage: current,
    previousImage: includePrevious.value ? previousImage.value : null,
    previousIsOtherPanel: previousPool.value.fromOtherPanel,
    uploads: [...uploads.value],
    annotationNote: commentSection.value,
    annotated,
  })
}

async function handleRefUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const files = input.files
  if (!files?.length) return
  uploading.value = true
  const mode = uploadMode.value
  try {
    const results = await Promise.all(
      Array.from(files).map(async (file) => {
        const result = mode === 'local' ? await processImage(file, 'local') : await uploadImage(file, { expiration: 'P3D' })
        return result.success && result.url ? result.url : null
      }),
    )
    const urls = results.filter(Boolean) as string[]
    if (urls.length) {
      uploads.value.push(...urls)
      toast.success(`已加入 ${urls.length} 张附加参考图`)
    } else {
      toast.error('参考图上传失败，请重试')
    }
  } finally {
    uploading.value = false
    input.value = ''
  }
}

// ========== 编辑画布 ==========
const canvasElRef = ref<HTMLCanvasElement | null>(null)
const canvasHostRef = ref<HTMLDivElement | null>(null)
/** 画面容器：左栏去掉 p-4 之后的可用区域，两个模式都在这里量尺寸。 */
const boxRef = ref<HTMLDivElement | null>(null)
const boxSize = reactive({ w: 0, h: 0 })
/** 原图像素（AI 模式靠 <img> 探针拿，编辑模式靠 FabricImage 拿），两边同源。 */
const naturalSize = reactive({ w: 0, h: 0 })
const canvasReady = ref(false)
const dirty = ref(false)
const saving = ref(false)
const hasSelection = ref(false)
const selected = reactive({ text: '', fontSize: 0, fill: '#ffffff', opacity: 1, angle: 0, isText: false })
const stickerOpen = ref(false)
const watermarkOpen = ref(false)
const stickerFileInputRef = ref<HTMLInputElement | null>(null)
const builtinStickers = ['💥', '✨', '❗', '❤️', '🔥', '💧', '😱', '🎵']

const watermark = reactive({ text: '© 作者名', opacity: 0.35, angle: -30, position: 'bottom' as 'top' | 'center' | 'bottom' | 'left' | 'right', tile: false })

let canvas: FabricCanvas | null = null
let bgImage: FabricImageType | null = null
let canvasSize = { width: 0, height: 0 }
let loadedSrc = ''
let history: string[] = []
/** 用 ref 而不是普通变量：撤销/重做按钮的禁用态要在压栈后立刻更新。 */
const historyIndex = ref(-1)
let suppressHistory = false
let historyTimer: ReturnType<typeof setTimeout> | null = null
let boxObserver: ResizeObserver | null = null
let probeToken = 0
/** 原图尺寸是否已由探针取到：取到之后画布不再覆写，避免切模式时画框尺寸被改掉。 */
let naturalProbed = false

/** fabric 只在进编辑模式时动态加载：不进主 bundle，也不给 AI 模式付这份体积。 */
let fabricModule: typeof import('fabric') | null = null
async function loadFabric(): Promise<typeof import('fabric')> {
  if (!fabricModule) fabricModule = await import('fabric')
  return fabricModule
}

let initToken = 0

async function initCanvas(src: string) {
  const host = canvasHostRef.value
  const el = canvasElRef.value
  if (!host || !el) return
  if (loadedSrc === src && canvas) {
    fitCanvas()
    return
  }
  const token = ++initToken
  try {
    const { Canvas, FabricImage } = await loadFabric()
    // 背景图必须走同源 blob，否则画布被标脏、导出直接抛错
    const safeUrl = await toCanvasSafeImageUrl(src)
    const image = await FabricImage.fromURL(safeUrl)
    // 读图期间可能已经关弹窗 / 切走模式 / 又点了别的图：这一轮作废，
    // 否则会在已销毁的 canvas 上继续 init，弹一堆无意义的错误提示
    if (token !== initToken || !props.visible || mode.value !== 'edit') return
    const width = Math.round(image.width ?? 0)
    const height = Math.round(image.height ?? 0)
    if (!width || !height) throw new Error('图片尺寸读取失败')

    if (!canvas) {
      canvas = new Canvas(el, {
        preserveObjectStacking: true,
        selection: true,
        backgroundColor: '#11161d',
        // 关掉 retina 放大：导出尺寸必须等于原图像素，否则「保存的副本」会被悄悄放大一倍
        enableRetinaScaling: false,
      })
      bindCanvasEvents()
    }
    bindBoxObserver()
    // 探针已经拿到原图尺寸时以它为准：画布这一步只负责画，不再改画框尺寸。
    // 两边数值本就是同一张图的像素，但覆写会让 displaySize 重算一次 —— 切模式时画框跟着跳。
    if (!naturalProbed) {
      naturalSize.w = width
      naturalSize.h = height
    }

    canvas.setDimensions({ width, height })
    canvasSize = { width, height }
    // 立刻把 CSS 压回画框尺寸：setDimensions 会把样式也设成原图像素（1024×1536），
    // 若等到 await 之后再 fit，中间那一帧画布会撑满整个弹窗再缩回来 —— 那就是用户看到的抖动
    fitCanvas()
    image.set({ selectable: false, evented: false, originX: 'left', originY: 'top', left: 0, top: 0 })
    const existing = canvas.getObjects()
    if (existing.length) canvas.remove(...existing)
    canvas.backgroundImage = image
    bgImage = image
    canvas.discardActiveObject()
    hasSelection.value = false
    canvas.requestRenderAll()
    await nextTick()
    fitCanvas()
    history = []
    historyIndex.value = -1
    pushHistory(true)
    dirty.value = false
    loadedSrc = src
    canvasReady.value = true
  } catch (error) {
    canvasReady.value = false
    toast.error(error instanceof Error ? error.message : '画布加载失败')
  }
}

/**
 * 画布缩放显示：CSS 尺寸直接用 `displaySize`（与 AI 模式的 <img> 同一个值），
 * 导出仍按原分辨率（`cssOnly` 只改样式，不动 backstore）。
 */
function fitCanvas() {
  if (!canvas) return
  const { w, h } = displaySize.value
  if (!w || !h) return
  canvas.setDimensions({ width: `${w}px`, height: `${h}px` }, { cssOnly: true })
  canvas.calcOffset()
  canvas.requestRenderAll()
}

/** 量一次容器并保持跟踪；画面尺寸变化时同步画布。 */
function bindBoxObserver() {
  const el = boxRef.value
  if (!el) return
  boxSize.w = el.clientWidth
  boxSize.h = el.clientHeight
  if (!boxObserver) {
    boxObserver = new ResizeObserver(() => {
      const box = boxRef.value
      if (!box) return
      boxSize.w = box.clientWidth
      boxSize.h = box.clientHeight
      fitCanvas()
    })
  }
  boxObserver.disconnect()
  boxObserver.observe(el)
}

/**
 * 探原图尺寸。AI 模式没有 fabric 的 image 可问，就用一个离屏 Image 读一遍 ——
 * 拿到之后 <img> 才有确定的 px 尺寸，切到编辑模式时画布也是同一个尺寸。
 */
function probeNaturalSize(url: string) {
  // 换了图：尺寸重新以探针为准（新图的比例不一定和旧图相同）
  naturalProbed = false
  if (!url) {
    naturalSize.w = 0
    naturalSize.h = 0
    return
  }
  const token = ++probeToken
  const probe = new Image()
  probe.onload = () => {
    if (token !== probeToken) return
    naturalSize.w = probe.naturalWidth
    naturalSize.h = probe.naturalHeight
    naturalProbed = true
    void nextTick().then(() => fitCanvas())
  }
  probe.onerror = () => {
    if (token !== probeToken) return
    // 探不到尺寸也别让画面空着：退回容器尺寸（编辑模式仍会自己问 FabricImage）
    naturalSize.w = boxSize.w
    naturalSize.h = boxSize.h
    naturalProbed = false
  }
  probe.src = url
}

function bindCanvasEvents() {
  if (!canvas) return
  canvas.on('selection:created', syncSelection)
  canvas.on('selection:updated', syncSelection)
  canvas.on('selection:cleared', () => { hasSelection.value = false })
  canvas.on('object:modified', () => { markDirty() })
}

function markDirty() {
  dirty.value = true
  if (suppressHistory) return
  if (historyTimer) clearTimeout(historyTimer)
  historyTimer = setTimeout(() => pushHistory(), 220)
}

function snapshot(): string {
  if (!canvas) return '{"objects":[]}'
  const data = canvas.toObject() as unknown as { objects?: unknown[] }
  return JSON.stringify({ objects: data.objects ?? [] })
}

function pushHistory(replace = false) {
  if (!canvas) return
  const snap = snapshot()
  if (!replace && history[historyIndex.value] === snap) return
  if (replace && history.length) {
    history[historyIndex.value] = snap
    return
  }
  history = history.slice(0, historyIndex.value + 1)
  history.push(snap)
  if (history.length > 25) history.shift()
  historyIndex.value = history.length - 1
}

async function restoreHistory(index: number) {
  if (!canvas || index < 0 || index >= history.length) return
  suppressHistory = true
  try {
    await canvas.loadFromJSON(history[index])
    canvas.backgroundImage = bgImage ?? undefined
    canvas.requestRenderAll()
    historyIndex.value = index
    hasSelection.value = false
    dirty.value = true
  } finally {
    suppressHistory = false
  }
}

function undo() {
  if (historyIndex.value <= 0) return
  void restoreHistory(historyIndex.value - 1)
}

function redo() {
  if (historyIndex.value >= history.length - 1) return
  void restoreHistory(historyIndex.value + 1)
}

function syncSelection() {
  const object = canvas?.getActiveObject() as (FabricObjectType & { text?: string; fontSize?: number; fill?: unknown }) | undefined
  if (!object) { hasSelection.value = false; return }
  hasSelection.value = true
  selected.isText = typeof object.text === 'string'
  selected.text = selected.isText ? (object.text ?? '') : ''
  selected.fontSize = Number(object.fontSize ?? 0)
  selected.fill = typeof object.fill === 'string' ? object.fill : '#ffffff'
  selected.opacity = Number(object.opacity ?? 1)
  selected.angle = Math.round(Number(object.angle ?? 0))
}

function applySelected(patch: Record<string, unknown>) {
  const object = canvas?.getActiveObject()
  if (!object) return
  object.set(patch as never)
  canvas?.requestRenderAll()
  markDirty()
  if ('text' in patch) {
    selected.text = String(patch.text ?? '')
  }
  if ('fontSize' in patch) selected.fontSize = Number(patch.fontSize ?? 0)
  if ('fill' in patch) selected.fill = String(patch.fill ?? '#ffffff')
  if ('opacity' in patch) selected.opacity = Number(patch.opacity ?? 1)
  if ('angle' in patch) selected.angle = Number(patch.angle ?? 0)
}

async function addObject(object: FabricObjectType) {
  if (!canvas) return
  canvas.add(object)
  canvas.setActiveObject(object)
  canvas.requestRenderAll()
  syncSelection()
  markDirty()
}

async function addText() {
  const { IText } = await loadFabric()
  if (!canvas) return
  const fontSize = Math.max(22, Math.round(canvasSize.width * 0.045))
  const text = new IText('双击编辑文字', {
    left: canvasSize.width * 0.12,
    top: canvasSize.height * 0.12,
    fontSize,
    fill: '#ffffff',
    stroke: '#000000',
    strokeWidth: Math.max(1, Math.round(fontSize * 0.06)),
    paintFirst: 'stroke',
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
    lineHeight: 1.15,
  })
  await addObject(text)
}

async function addSticker(symbol: string) {
  const { Textbox } = await loadFabric()
  if (!canvas) return
  const fontSize = Math.max(36, Math.round(canvasSize.width * 0.16))
  const sticker = new Textbox(symbol, {
    left: canvasSize.width * 0.5,
    top: canvasSize.height * 0.35,
    originX: 'center',
    originY: 'center',
    fontSize,
    fontFamily: '"Segoe UI Emoji", "Apple Color Emoji", sans-serif',
    textAlign: 'center',
  })
  await addObject(sticker)
}

async function handleStickerUpload(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  try {
    const { FabricImage } = await loadFabric()
    if (!canvas) return
    const dataUrl = await fileToBase64(file)
    const image = await FabricImage.fromURL(dataUrl)
    image.scaleToWidth(Math.min(canvasSize.width * 0.22, 400))
    image.set({ left: canvasSize.width / 2, top: canvasSize.height / 2, originX: 'center', originY: 'center' })
    await addObject(image)
  } catch {
    toast.error('贴纸加载失败，换个格式试试（PNG / SVG / WebP）')
  }
}

/** 水印位置：九宫格里挑一个，边距取图宽的 4%。 */
function watermarkOffset(position: string): { left: number; top: number; originX: 'left' | 'center' | 'right'; originY: 'top' | 'center' | 'bottom' } {
  const margin = Math.round(canvasSize.width * 0.04)
  const map: Record<string, { left: number; top: number; originX: 'left' | 'center' | 'right'; originY: 'top' | 'center' | 'bottom' }> = {
    top: { left: canvasSize.width / 2, top: margin, originX: 'center', originY: 'top' },
    left: { left: margin, top: canvasSize.height / 2, originX: 'left', originY: 'center' },
    center: { left: canvasSize.width / 2, top: canvasSize.height / 2, originX: 'center', originY: 'center' },
    right: { left: canvasSize.width - margin, top: canvasSize.height / 2, originX: 'right', originY: 'center' },
    bottom: { left: canvasSize.width / 2, top: canvasSize.height - margin, originY: 'bottom', originX: 'center' },
  }
  return map[position] ?? map.bottom
}

async function addWatermark() {
  const { IText } = await loadFabric()
  if (!canvas || !watermark.text.trim()) return
  const fontSize = Math.max(16, Math.round(canvasSize.width * 0.028))
  const base = {
    fontSize,
    fill: '#ffffff',
    opacity: watermark.opacity,
    angle: watermark.angle,
    fontFamily: 'Microsoft YaHei, PingFang SC, sans-serif',
  }
  if (watermark.tile) {
    const marks: FabricObjectType[] = []
    for (let row = 0; row < 3; row += 1) {
      for (let col = 0; col < 2; col += 1) {
        marks.push(new IText(watermark.text.trim(), {
          ...base,
          left: canvasSize.width * (0.06 + col * 0.46),
          top: canvasSize.height * (0.1 + row * 0.32),
        }))
      }
    }
    canvas.add(...marks)
    canvas.discardActiveObject()
    canvas.requestRenderAll()
    markDirty()
    toast.success('已平铺水印（一步即可撤回）')
    return
  }
  const position = watermarkOffset(watermark.position)
  const mark = new IText(watermark.text.trim(), { ...base, ...position })
  await addObject(mark)
}

function moveLayer(direction: 'up' | 'down') {
  const object = canvas?.getActiveObject()
  if (!canvas || !object) return
  if (direction === 'up') canvas.bringObjectForward(object)
  else canvas.sendObjectBackwards(object)
  canvas.requestRenderAll()
  markDirty()
}

async function duplicateSelected() {
  const object = canvas?.getActiveObject()
  if (!canvas || !object) return
  const cloned = await object.clone()
  cloned.set({ left: (object.left ?? 0) + 24, top: (object.top ?? 0) + 24 })
  await addObject(cloned)
}

function removeSelected() {
  const object = canvas?.getActiveObject()
  if (!canvas || !object) return
  canvas.remove(object)
  canvas.discardActiveObject()
  canvas.requestRenderAll()
  hasSelection.value = false
  markDirty()
}

const editTools = computed(() => [
  { id: 'text', label: '文字', icon: Type, active: false, disabled: !canvasReady, title: '添加一段可编辑文字', run: addText },
  { id: 'sticker', label: '贴纸', icon: Smile, active: stickerOpen.value, disabled: !canvasReady, title: '内置符号或上传自定义贴纸', run: () => { stickerOpen.value = !stickerOpen.value } },
  { id: 'watermark', label: '水印', icon: Droplets, active: watermarkOpen.value, disabled: !canvasReady, title: '添加文字水印（可平铺）', run: () => { watermarkOpen.value = !watermarkOpen.value } },
  { id: 'undo', label: '撤销', icon: Undo2, active: false, disabled: !canvasReady || historyIndex.value <= 0, title: '撤回上一步', run: undo },
  { id: 'redo', label: '重做', icon: Redo2, active: false, disabled: !canvasReady || historyIndex.value >= history.length - 1, title: '恢复被撤回的一步', run: redo },
  { id: 'delete', label: '删除', icon: Trash2, active: false, disabled: !canvasReady || !hasSelection.value, title: '删除选中的元素', run: removeSelected },
])

function saveAsCopy() {
  if (!canvas) return
  saving.value = true
  try {
    const dataUrl = canvas.toDataURL({ format: 'png', multiplier: 1 })
    if (!dataUrl) throw new Error('导出失败')
    emit('save-image', dataUrl)
    dirty.value = false
  } catch (error) {
    toast.error(error instanceof Error ? error.message : '导出图片失败')
  } finally {
    saving.value = false
  }
}

// ========== 生命周期 ==========
const discardVisible = ref(false)
/**
 * 未保存时的待执行意图。关弹窗与切图共用同一个确认弹窗 ——
 * 切图会重载画布，等于把草稿丢掉，不能静默发生。
 */
type PendingIntent = { kind: 'close' } | { kind: 'switch'; url: string }
const pendingIntent = ref<PendingIntent | null>(null)

const discardTitle = computed(() => (pendingIntent.value?.kind === 'switch' ? '放弃未保存的编辑并切图' : '放弃未保存的编辑'))
const discardContent = computed(() =>
  pendingIntent.value?.kind === 'switch'
    ? '切换成图会重新载入画布，当前未保存的改动会丢失（原图不受影响）。是否继续？'
    : '画布上还有未保存的改动，关闭后这些改动会丢失（原图不受影响）。是否继续关闭？',
)
const discardConfirmText = computed(() => (pendingIntent.value?.kind === 'switch' ? '放弃并切图' : '放弃并关闭'))

function requestClose() {
  if (mode.value === 'edit' && dirty.value) {
    pendingIntent.value = { kind: 'close' }
    discardVisible.value = true
    return
  }
  closeNow()
}

/** 切图：编辑模式有未保存改动时先确认，否则直接切。 */
function requestSelectImage(url: string) {
  // 点的是正在看的那张：不用重载画布，也别把画了一半的标注清掉
  if (url === currentImage.value) return
  if (mode.value === 'edit' && dirty.value) {
    pendingIntent.value = { kind: 'switch', url }
    discardVisible.value = true
    return
  }
  switchToImage(url)
}

/** 换底图的唯一出口：先清标注再切，否则旧标注会按新图的尺寸错位显示。 */
function switchToImage(url: string) {
  resetAnnotations()
  emit('select-image', url)
}

function confirmDiscard() {
  const intent = pendingIntent.value
  pendingIntent.value = null
  discardVisible.value = false
  if (intent?.kind === 'switch') {
    // 先清 dirty 再切：否则 currentImage 的 watch 会重新初始化画布，dirty 又被保留成 true
    dirty.value = false
    switchToImage(intent.url)
    return
  }
  closeNow()
}

function closeNow() {
  emit('update:visible', false)
}

function teardownCanvas() {
  initToken += 1
  probeToken += 1
  boxObserver?.disconnect()
  boxObserver = null
  naturalSize.w = 0
  naturalSize.h = 0
  if (historyTimer) clearTimeout(historyTimer)
  historyTimer = null
  canvas?.dispose()
  canvas = null
  bgImage = null
  loadedSrc = ''
  history = []
  historyIndex.value = -1
  canvasReady.value = false
  hasSelection.value = false
  dirty.value = false
}

function switchMode(next: 'ai' | 'edit') {
  if (mode.value === next) return
  mode.value = next
  // 对比只在 AI 模式有意义（自由编辑是在改当前图）
  compareActive.value = false
  // 自由编辑只编辑当前结果图：先把看图目标收回「当前」
  if (next === 'edit') previewTarget.value = 'current'
  // 离开 AI 调整就收回画笔：回来时不该还停在「一碰就画」的状态
  if (next === 'edit') annotateTool.value = 'select'
  if (next === 'edit') {
    // 已经建过画布：先把 CSS 尺寸按共用画框对齐，切过去的第一帧就是最终大小（不再等 initCanvas）
    if (canvas) fitCanvas()
    void nextTick().then(() => {
      const src = currentImage.value
      if (src) void initCanvas(src)
    })
  }
}

watch(
  () => props.visible,
  (visible) => {
    // 预览弹窗是 body 层的独立 Teleport，不随主弹窗的 v-if 一起消失
    promptPreviewVisible.value = false
    if (!visible) { teardownCanvas(); return }
    mode.value = 'ai'
    compareActive.value = false
    instruction.value = ''
    baseDescription.value = props.promptText ?? ''
    includeCurrent.value = true
    includePrevious.value = false
    previewTarget.value = 'current'
    // 池子末尾是最近的一张：默认就选它（和「上一版」的直觉一致）
    previousIndex.value = Math.max(0, previousPool.value.images.length - 1)
    uploads.value = []
    stickerOpen.value = false
    watermarkOpen.value = false
    dirty.value = false
    resetAnnotations()
    // 打开即量容器、探原图尺寸：AI 模式首帧就要按最终尺寸显示，不能等切到编辑才算
    // 预取 fabric：首次切到「自由编辑」不用等分块加载，切换不会先空一下
    void loadFabric()
    void nextTick().then(() => {
      bindBoxObserver()
      probeNaturalSize(displayPreview.value)
    })
  },
)

// 两个开关关掉任一，都退回只看当前图（切换器只在两张都发的时候有意义）
watch([includeCurrent, includePrevious, previousImage], () => {
  if (!canSwitchPreview.value) previewTarget.value = 'current'
})

// 候选池变了（出了新图 / 换了当前图）：索引夹回范围内；
// 池子长度变了说明多出或少了版本，直接落到最近的那张，别让用户停在错位的一张上。
watch(
  () => previousPool.value.images,
  (list, old) => {
    if (!list.length) {
      previousIndex.value = 0
      return
    }
    previousIndex.value = !old || list.length !== old.length
      ? list.length - 1
      : Math.min(previousIndex.value, list.length - 1)
  },
)

// 池子空了就把开关收回，避免「开着但一张都没发」的显示；对比也跟着退出（没有可比的底图了）
watch(previousImage, (url) => {
  if (!url) {
    includePrevious.value = false
    compareActive.value = false
  }
})

// 画框尺寸一变（容器缩放 / 切模式多出或少掉工具条那一列）：画布跟着改 CSS 尺寸，
// 否则编辑模式下画布会比图框宽出去 40px（或窄 40px）。
watch(displaySize, () => fitCanvas())

// 换了显示的那张（切图 / 切看图目标 / 新生成 / 保存副本）：重探原图尺寸，两个模式一起跟着变
watch(displayPreview, (url) => {
  if (!props.visible) return
  probeNaturalSize(url)
})

// 换图（切图 / 新生成 / 保存副本）时重载画布，保证编辑的永远是当前那张
watch(currentImage, (src) => {
  if (!props.visible || mode.value !== 'edit' || !src) return
  void nextTick().then(() => initCanvas(src))
})

/**
 * 当前图一变，标注就必须作废：标注坐标是相对**这一张**算的，
 * 换了底图还留着旧框，合成出来的图会把边框画在完全不相干的位置上。
 */
watch(currentImage, () => {
  if (!props.visible) return
  resetAnnotations()
})

onBeforeUnmount(() => teardownCanvas())
</script>

<style scoped>
/* 弹窗底色必须写实色：bg-app-bg 是 backgroundImage，浅色主题下等于透明 */
.adjust-dialog {
  background: #ffffff;
}
html.dark .adjust-dialog {
  background: #0f172a;
}
.prompt-dialog {
  background: #ffffff;
}
html.dark .prompt-dialog {
  background: #0f172a;
}
</style>
