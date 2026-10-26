<template>
  <!--
    lg 及以上是**左右两栏**：左 = 生产参数（提示词 + 参考图），右 = 当前资产（成品图预览）。
    ⚠️ 用 **flex 两栏**，不用 grid 行定位：grid 那套（左栏两块各占一行 + 右栏 row-span-2）会让
    右栏的图片高度去拉高左侧的行，`items-start` 下两块各自贴行首 → 提示词与参考图之间凭空多出一大段空白。
    flex 里左栏就是一个纵向堆叠的容器，两块永远紧挨。
  -->
  <div class="flex flex-col gap-2.5 rounded-lg border border-border-subtle bg-surface p-3 lg:flex-row lg:items-stretch lg:gap-0">
    <!-- 左栏：名称 + 提示词 + 参考图（`lg:pr-4` 让内容和分隔线之间留出呼吸位） -->
    <div class="flex min-w-0 flex-1 flex-col gap-2.5 lg:pr-4">
      <!-- 状态头：名称 + 引用标签 -->
      <div class="flex min-w-0 items-center gap-2">
        <span class="truncate text-sm font-medium text-text-primary">{{ variant.name }}</span>
        <span
          v-if="usageText"
          class="shrink-0 rounded border px-1.5 py-0.5 text-[11px]"
          :class="usageWarn
            ? 'border-amber-400/40 bg-amber-400/10 text-amber-700 dark:text-amber-300'
            : 'border-border-subtle text-text-muted'"
          :title="usageTitle"
        >{{ usageText }}</span>
      </div>

        <!-- 提示词区（左栏）：标题行（右侧 = AI 重写 / 查看提示词 / 生成图片 / 放大编辑）+ 下方可直接编辑的输入框 + 提示词条 -->
        <div class="flex min-w-0 flex-col gap-1">
          <!-- 动作按钮跟着提示词走：它们操作的就是这一栏的内容，放在提示词区右上角 -->
          <div class="flex flex-wrap items-center justify-between gap-2">
            <span class="text-xs text-text-secondary">绘画提示词</span>
            <div class="flex shrink-0 items-center gap-1.5">
              <!--
                机位图（2026-10-25）：**不是新状态，而是本状态里多一条提示词**。
                位置＝按钮组最左（输入框上方右侧第一个）；**本状态有成品图才启用**（没图就没得选参考图）。
                点击 → 弹窗从本状态成品图里选一张 → 它成为**这条提示词自己的基准参考图**
                （不进状态参考图；切到这条时下方参考图区只显示这一张）
                + 机位图正文填进输入框，正文里的图号按实际发送顺序自动算
                （库里存 `{基准图}` 占位符，避免图号被写死）。
              -->
              <button
                v-if="assetType === 'scene'"
                class="secondary-button h-7 px-2.5 text-xs"
                :disabled="!assetImages.length"
                :title="cameraSheetButtonTitle"
                @click="openCameraSheetPicker"
              >
                <LayoutGrid :size="13" class="shrink-0" />
                机位图
              </button>
              <!-- 机位图条不给 AI 重写：一重写就把九宫格规则冲成普通场景描述，且界面上看不出被改过 -->
              <button
                v-if="!isActiveCameraSheet"
                class="secondary-button h-7 px-2.5 text-xs"
                :disabled="promptBusy"
                :title="activeSlotHasText ? 'AI 重写提示词' : 'AI 生成提示词'"
                @click="$emit('rewrite-prompt', variant)"
              >
                <LoaderCircle v-if="promptBusy" :size="13" class="shrink-0 animate-spin" />
                <Sparkles v-else :size="13" class="shrink-0" />
                {{ activeSlotHasText ? 'AI 重写' : '生成提示词' }}
              </button>
              <button
                class="secondary-button h-7 px-2.5 text-xs"
                title="查看拼接后的最终生图提示词（共用属性 → 参考描述 → 版式 → 绘画提示词 → 共用属性）"
                @click="$emit('view-prompt', variant)"
              >
                <FileText :size="13" class="shrink-0" />
                查看提示词
              </button>
              <button
                class="primary-button h-7 px-2.5 text-xs"
                :disabled="genBusy"
                title="按绘画提示词 + 上方参考图生成图片"
                @click="$emit('generate', variant)"
              >
                <LoaderCircle v-if="genBusy" :size="13" class="shrink-0 animate-spin" />
                <ImagePlus v-else :size="13" class="shrink-0" />
                {{ genBusy ? '生成中' : '生成图片' }}
              </button>
              <!-- 输入框本身可直接编辑，弹窗只剩「占满屏幕写长文」这一个用途 → 收成图标按钮，放最右（不打断三个主操作） -->
              <button
                class="secondary-button h-7 w-7 px-0"
                title="放大到弹窗编辑（适合长提示词）"
                aria-label="放大到弹窗编辑"
                @click="editModalVisible = true"
              >
                <Maximize :size="13" class="shrink-0" />
              </button>
            </div>
          </div>

          <!--
            输入框**直接可编辑**：高度 281px（原 312px 再 −10%），内容超出在框内滚动。
            配色与只读态完全一致（`bg-input-bg` + `border-border-subtle` + `text-text-primary`），不另起一套输入皮肤。
            ⚠️ `@input` 只改草稿并起 600ms 节流 —— 逐字写库会写放大；失焦 / 切状态 / 卸载都会 flush。
          -->
          <textarea
            class="h-[281px] w-full resize-none rounded border border-border-subtle bg-input-bg px-2.5 py-2 text-sm leading-relaxed text-text-primary outline-none transition-colors placeholder:text-text-muted focus:border-cyan-500/50"
            :class="{ 'opacity-60': promptBusy }"
            :value="model.prompt"
            :disabled="promptBusy"
            :placeholder="promptBusy ? '提示词生成中…' : '填写绘画提示词，或用「生成提示词」让 AI 生成'"
            aria-label="绘画提示词"
            @input="handlePromptInput"
            @blur="flushPromptSave"
          />

          <!-- 输入框下方一行：**左=本视觉状态的多条提示词**（选中哪条就编辑 / 发送哪条），
               **右=拼接共用属性开关**。提示词条存在视觉状态上，各状态各管各的；新增条空白起步。 -->
          <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <div class="flex min-w-0 flex-wrap items-center gap-1">
              <button
                v-for="(slot, index) in slots"
                :key="slot.id"
                class="rounded-md border px-1.5 py-0.5 text-[11px] transition-colors"
                :class="slot.id === activeId ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-300' : 'border-border-subtle text-text-muted hover:border-border-default hover:text-text-primary'"
                :title="slotTitle(slot, index)"
                @click="selectSlot(slot.id)"
              >{{ slotLabel(slot, index) }}</button>
              <button
                class="flex h-5 w-5 items-center justify-center rounded-md border border-dashed border-border-subtle text-text-muted transition-colors hover:border-border-default hover:text-text-primary"
                title="新增一条空白提示词"
                @click="addSlot"
              ><Plus :size="11" /></button>
              <button
                v-if="slots.length > 1"
                class="flex h-5 w-5 items-center justify-center rounded-md border border-border-subtle text-text-muted transition-colors hover:border-red-500/40 hover:text-red-400"
                title="删除当前这条提示词"
                @click="removeActiveSlot"
              ><Trash2 :size="11" /></button>
              <span v-if="promptBusy" class="ml-1 text-xs text-cyan-400">生成中…</span>
              <span v-else-if="model.promptDirty" class="ml-1 text-xs text-amber-500">未保存</span>
              <span v-else-if="model.savedAt" class="ml-1 text-xs text-emerald-500">已保存 ✓</span>
            </div>
            <ToggleSwitch
              class="ml-auto"
              :model-value="activeSlot.attachShared"
              label="拼接共用属性"
              @update:model-value="toggleAttachShared"
            />
          </div>
        </div>

      <!--
        参考图区（左栏）：用户上传，作为生图参数发给模型。
        ⚠️ **跟着当前提示词条走**：普通条 = 状态级参考图（`referenceImageIds`）；
        机位图条 = 它自己那一张基准图（`activeSlot.baseImageId`）。用户明确要求切条时这里要换。
      -->
      <div class="flex min-w-0 flex-col gap-1.5">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <span class="text-xs text-text-secondary">
            参考图{{ visibleReferenceImages.length ? `（${visibleReferenceImages.length}）` : '' }}
          </span>
          <div v-if="!isActiveCameraSheet" class="flex shrink-0 items-center gap-1.5">
            <div class="inline-flex h-6 rounded-md border border-border-subtle bg-elevated p-0.5" title="上传图片的存储方式：本地 = 转为 base64 直存；云端 = 上传云端图床">
              <button
                v-for="option in storageOptions"
                :key="option.value"
                class="rounded px-2 text-[11px] transition-colors"
                :class="storageMode === option.value ? 'bg-surface text-cyan-400 shadow-sm' : 'text-text-muted hover:text-text-primary'"
                @click="storageMode = option.value"
              >{{ option.label }}</button>
            </div>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <div
            v-for="(image, index) in visibleReferenceImages"
            :key="image"
            class="group relative h-20 w-20 cursor-pointer overflow-hidden rounded-lg border border-border-subtle bg-elevated"
            :class="isActiveCameraSheet ? 'border-cyan-500/40' : ''"
            title="点击预览大图"
            @click="$emit('preview', { images: visibleReferenceImages, index, source: 'reference' })"
          >
            <img :src="toFastDisplayImageUrl(image)" class="h-full w-full object-cover" loading="lazy" decoding="async" :alt="`${variant.name} 图${refImageNumber(index)}`" />
            <!-- 图号：共用属性参考图编完后，按发送顺序续编（与实际发送数组同序） -->
            <span
              class="absolute bottom-1 left-1 rounded-sm bg-black/70 px-1 text-[10px] leading-4 text-cyan-200"
              :title="`生图时作为第 ${refImageNumber(index)} 张参考图发送（共用属性图占前 ${sharedImageCount} 张）`"
            >图{{ refImageNumber(index) }}</span>
            <button
              class="absolute right-1 bottom-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/60 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:text-red-400"
              title="删除"
              @click.stop="removeReferenceImage(index)"
            ><X :size="12" /></button>
          </div>
          <!-- 机位图条：参考图只有一张基准图，上传 / 从资产择图在这里没有意义 —— 换图走上方的「机位图」按钮 -->
          <template v-if="!isActiveCameraSheet">
            <!-- 上传预览框：点击/拖拽上传本地或云端参考图 -->
            <button
              class="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border-subtle text-[11px] text-text-muted transition-colors hover:border-cyan-500/50 hover:text-cyan-400 disabled:cursor-not-allowed disabled:opacity-50"
              :disabled="model.uploading"
              :title="`上传参考图（${storageMode === 'local' ? '本地' : '云端'}存储）`"
              @click="triggerUpload"
              @dragover.prevent
              @drop.prevent="handleDrop"
            >
              <LoaderCircle v-if="model.uploading" :size="18" class="animate-spin" />
              <template v-else>
                <Upload :size="18" />
                <span>上传参考图</span>
              </template>
            </button>
            <!-- 资产库选择：从项目资产图勾选追加为参考图 -->
            <button
              class="flex h-20 w-20 flex-col items-center justify-center gap-1 rounded-lg border-2 border-dashed border-border-subtle text-[11px] text-text-muted transition-colors hover:border-cyan-500/50 hover:text-cyan-400"
              title="从项目资产库选择图片作为参考图（弹窗里可同时写「参考描述」）"
              @click="$emit('pick-images', variant)"
            >
              <Images :size="18" />
              <span>从资产选择</span>
            </button>
          </template>
        </div>
        <!--
          机位图条说明：它只发这一张基准图（+ 共用属性图），状态参考图与参考描述都不发。
          「被删了」也要说清楚 —— 否则用户只会看到空白的参考图区和一句降级的正文。
        -->
        <p v-if="isActiveCameraSheet" class="text-[11px] leading-4 text-text-muted">
          <template v-if="activeSlot?.baseImageId">机位图只使用这张基准参考图；换图请点上方「机位图」。</template>
          <template v-else>基准参考图已被删除，请点上方「机位图」重新选一张（否则无法生成）。</template>
        </p>
        <!-- 参考描述：选图时一并写的用途话术，生图时拼在共用属性（插入最前）之后。
             有值才显示，点一下回到选图弹窗里改。机位图条不发状态参考图 → 也不拼这段描述。 -->
        <button
          v-if="!isActiveCameraSheet && variant.referenceNote?.trim()"
          class="flex w-full items-start gap-1.5 rounded-md border border-border-subtle bg-elevated/60 px-2 py-1.5 text-left text-[11px] leading-4 text-text-muted transition-colors hover:border-border-strong hover:text-text-secondary"
          title="参考描述：生图时拼在共用属性之后；点击修改"
          @click="$emit('pick-images', variant)"
        >
          <FileText :size="12" class="mt-0.5 shrink-0" />
          <span class="line-clamp-2 whitespace-pre-line">{{ variant.referenceNote }}</span>
        </button>
      </div>
    </div>

    <!--
      当前资产区（右栏）：本视觉状态的成品图 —— AI 生成 / 自行上传 / 引用其他章节的同一状态（只关联不复制）。
      🔴 形态 = **单张直出，不折叠**（用户否掉叠牌）：只显示当前这张。
      🔴 **栏宽由图片比例倒推**（`assetColumnWidth` = 图比例 × `ASSET_IMAGE_MAX_HEIGHT`，夹在 240~370）：
      图再 `w-full` 恰好铺满整栏 —— 用户要的就是「右栏只比图宽一点点，右侧不留空隙」。
      固定栏宽做不到这一点：竖图被高度上限压窄后，右边必然空出一条。
      图与上下两行文字（当前资产 / 上传·引用）**共用同一条左竖线**（`justify-start`）。
      多张时 hover 才浮出 ← →（循环切换）、点图放大当前图（`preview` → 父组件大图预览 z-200）。
      🔴 **分隔线要跑满整卡高度**：`-my-3` + `py-3` 抵掉卡片自身的 `p-3`，让右栏的盒子长到卡片边框上，
      于是 `border-l` 从卡片顶端一直画到底端（否则只能从卡片内容区起算，看起来「没到顶」）。
      🔴 **三段式：标题贴顶 / 图区居中 / 按钮固定底部**（2026-10-26 用户定稿，推翻早先的「图区不许 flex-1」）：
      用户要的是「底部按钮固定在底，中间图片垂直居中」—— 16:9 这类扁图就该上下都留白，而不是紧贴标题。
      所以图区 `flex-1` 吃掉全部剩余高度、内容 `items-center`；底部条因此永远压在卡片底边。
      ⚠️ 图区**不要加 `min-h-0`**：留着 `min-height: auto` 的内容保护，图才不会被 flex 压扁。
      没图时给一个**和真图同尺寸**的占位（同栏宽 + 同比例 + 同 `max-h`）：出图前后高度不跳、按钮不动。
    -->
    <div
      class="flex min-w-0 flex-col gap-1.5 border-t border-border-subtle pt-2.5 lg:-my-3 lg:min-h-0 lg:w-[var(--asset-col-w)] lg:shrink-0 lg:border-l lg:border-t-0 lg:py-3 lg:pl-4"
      :style="`--asset-col-w: ${assetColumnWidth}`"
    >
      <span class="flex min-w-0 items-center gap-1.5 text-xs text-text-secondary">
        当前资产{{ assetImages.length ? `（${assetImages.length}）` : '' }}
        <span
          v-if="linkedChapterName"
          class="min-w-0 truncate rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] text-cyan-300"
          :title="`本条状态由「${linkedChapterName}」维护，图片只在原章节增删`"
        >引用自 {{ linkedChapterName }}</span>
      </span>

      <!--
        图区「吃掉剩余高度 + 内容垂直居中」：图片 / 占位永远落在标题与底部按钮的正中间。
        🔴 图 `w-full h-auto`（宽度恒等于栏宽），而栏宽又由图片比例倒推 → **横向永远零留白**。
        `max-h-[490px]`（= ASSET_IMAGE_MAX_HEIGHT）只是极端高瘦图（比例 < 0.49、栏宽被 240 下限撑宽）的兜底。
        ⚠️ 两条分支各自 `flex-1`（有图直接长在 group 上、占位外面套一层），别再包一层共同父级 —— 缩进会白改一片。
      -->
      <div
        v-if="assetImages.length"
        class="group relative flex min-w-0 flex-1 items-center justify-start outline-none"
        tabindex="0"
        :title="`第 ${assetIndex + 1} / ${assetImages.length} 张 · 点击放大查看`"
        @keydown.left.prevent="stepAsset(-1)"
        @keydown.right.prevent="stepAsset(1)"
      >
        <!-- 内层 relative 与图片同宽 → 角标 / 切换按钮贴的是**图片边缘** -->
        <div class="relative w-full">
          <!-- 图**直接展示**：没有边框、底色、投影，就是一张图；宽度 = 栏宽，高度按原比例 -->
          <img
            :src="toFastDisplayImageUrl(currentAssetImage)"
            class="block h-auto max-h-[490px] w-full cursor-zoom-in rounded object-contain"
            loading="lazy"
            decoding="async"
            :alt="`${variant.name}${imageSource(assetIndex) === 'generated' ? '生成图' : '上传图'}`"
            @click="openAssetPreview"
            @load="trackImageAspect"
          />

          <!-- 序号（多张时才有意义） -->
          <span
            v-if="assetImages.length > 1"
            class="pointer-events-none absolute left-1.5 top-1.5 rounded bg-black/60 px-1.5 text-[10px] leading-4 text-white/85"
          >{{ assetIndex + 1 }} / {{ assetImages.length }}</span>

          <!-- 来源角标：生成 / 上传（引用其他章节的图会跟着原状态一起出现，来源即原状态自己的来源） -->
          <span
            class="pointer-events-none absolute bottom-1.5 left-1.5 rounded bg-black/60 px-1 text-[9px] leading-4"
            :class="imageSource(assetIndex) === 'generated' ? 'text-cyan-300' : 'text-emerald-300'"
            :title="imageSource(assetIndex) === 'generated' ? 'AI 生成的成品图' : '本状态自行上传的成品图'"
          >{{ imageSource(assetIndex) === 'generated' ? '生成' : '上传' }}</span>

          <!-- 删除只在原章节提供；引用方章节不显示（图由原章节维护） -->
          <button
            v-if="canDeleteImages"
            class="absolute bottom-1.5 right-1.5 flex h-6 w-6 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-red-500/80"
            title="删除这张图"
            @click.stop="removeCurrentAsset"
          ><Trash2 :size="13" /></button>

          <!-- 左右切换：只在多张时出现，移入卡片才显形，不遮挡画面 -->
          <template v-if="assetImages.length > 1">
            <button
              class="absolute left-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-cyan-500 hover:text-black"
              title="上一张（←）"
              @click.stop="stepAsset(-1)"
            ><ChevronLeft :size="16" /></button>
            <button
              class="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-full bg-black/50 text-white opacity-0 transition-opacity group-hover:opacity-100 hover:bg-cyan-500 hover:text-black"
              title="下一张（→）"
              @click.stop="stepAsset(1)"
            ><ChevronRight :size="16" /></button>
          </template>
        </div>
      </div>

      <!-- 空态占位（2026-10-26 用户口径）：尺寸**就等于一张真图** —— 同栏宽（`w-full`）+ 同比例（`aspect-ratio`）
           + 同 `max-h`。16:9 就矮一点、竖图就 490，出图前后高度不跳、底部按钮也不动。
           没图时高度为 0 会连带把按钮顶到标题下面（早先实报过），所以必须有这个占位。 -->
      <div v-else class="flex min-w-0 flex-1 items-center justify-start">
        <div
          class="flex max-h-[490px] w-full flex-col items-center justify-center gap-1.5 rounded border border-dashed border-border-subtle bg-elevated/40 px-3 text-center"
          :style="{ aspectRatio: String(imageAspect) }"
        >
          <template v-if="genBusy">
            <LoaderCircle :size="20" class="animate-spin text-cyan-400" />
            <p class="text-[11px] leading-5 text-cyan-400">生成中…</p>
          </template>
          <template v-else>
            <ImagePlus :size="22" class="text-text-muted/70" />
            <p class="text-[11px] leading-5 text-text-secondary">暂无成品图</p>
            <p class="text-[10px] leading-4 text-text-muted">可「生成图片」、上传成品图，或引用其他章节已生成的图</p>
          </template>
        </div>
      </div>

      <p v-if="model.genError" class="truncate text-xs text-red-400" :title="model.genError">{{ model.genError }}</p>

      <!-- 底部条**固定在底**（用户要求）：图区那段 `flex-1` 已经吃掉全部剩余高度，这条自然压在卡片底边，
           不用也不需要 `mt-auto`（没有剩余空间可分配）。
           按钮 `h-[22px]`（18 太小 → 放大一档，仍比原来的 h-6 矮 2px），上边距 `pt-1` 保持紧凑。 -->
      <div class="flex flex-wrap items-center gap-1 border-t border-border-subtle pt-1">
        <button
          class="secondary-button h-[22px] px-2 text-[11px]"
          :disabled="model.assetUploading"
          title="上传本状态的成品图（与生成图一样可被分镜取用）"
          @click="triggerAssetUpload"
        >
          <LoaderCircle v-if="model.assetUploading" :size="12" class="shrink-0 animate-spin" />
          <Upload v-else :size="12" class="shrink-0" />
          上传图片
        </button>
        <button
          class="secondary-button h-[22px] px-2 text-[11px]"
          title="引用其他章节已生成好的图（同一资产的某个视觉状态，只关联不复制）"
          @click="$emit('link-chapter', variant)"
        >
          <Link2 :size="12" class="shrink-0" />
          引用其他章节
        </button>
        <button
          v-if="detachVisible"
          class="secondary-button h-[22px] px-2 text-[11px]"
          title="只移除本章对这条状态的引用，不动原章节的图片"
          @click="$emit('detach-chapter', variant)"
        >
          <Unlink :size="12" class="shrink-0" />
          移出本章
        </button>
      </div>
    </div>

    <!-- 提示词编辑弹窗：完整查看与修改，不受卡片高度限制 -->
    <Teleport to="body">
      <Transition name="fade">
        <!-- 编辑视觉状态：z-[130] 高于资产全屏抽屉（z-[101]）、低于大图预览（z-[200]） -->
        <div v-if="editModalVisible" class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" @click.self="closeEditModal">
          <section class="flex h-[92vh] w-[min(1080px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
            <header class="flex shrink-0 items-center justify-between border-b border-border-subtle px-5 py-4">
              <div>
                <h2 class="text-base font-semibold text-text-primary">编辑绘画提示词</h2>
                <p class="mt-1 text-xs text-text-muted">{{ variant.name }}</p>
              </div>
              <button class="icon-button" title="关闭" @click="closeEditModal"><X :size="18" /></button>
            </header>
            <!-- 输入框独占主体并可滚动，弹窗本身不出现滚动条 -->
            <div class="min-h-0 flex-1 p-5">
              <textarea
                class="h-full w-full resize-none rounded-md border border-border-subtle bg-input-bg p-3 font-mono text-sm leading-6 text-text-primary placeholder-text-muted outline-none focus:border-cyan-500/50"
                :value="model.prompt"
                placeholder="填写绘画提示词，或用「生成提示词」让 AI 生成"
                aria-label="绘画提示词"
                @input="handleModalInput"
              />
            </div>
            <footer class="flex shrink-0 items-center justify-between border-t border-border-subtle px-5 py-3">
              <p class="text-xs text-text-muted">{{ model.prompt.length.toLocaleString() }} 个字符</p>
              <div class="flex items-center gap-3">
                <button class="secondary-button h-9 px-4 text-xs" @click="closeEditModal">取消</button>
                <button class="primary-button h-9 px-4 text-xs" @click="saveAndCloseEditModal">保存</button>
              </div>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>

    <!--
      机位图选图弹窗：从**本状态的成品图**里单选一张当参考图。
      确定后：它成为这条机位图提示词**自己的**基准参考图（切到这条时下方参考图区只显示它）
      + 机位图正文填进输入框（图号按实际发送顺序算）；
      没有机位图条 → 新建一条（用户要求「只生成一个机位图」，已有则只换参考图）。
    -->
    <Teleport to="body">
      <Transition name="fade">
        <div v-if="cameraPickerVisible" class="fixed inset-0 z-[130] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm" @click.self="cameraPickerVisible = false">
          <section class="flex max-h-[86vh] w-[min(760px,100%)] flex-col overflow-hidden rounded-lg border border-border-subtle bg-surface shadow-2xl">
            <header class="flex shrink-0 items-start justify-between gap-4 border-b border-border-subtle px-5 py-4">
              <div class="min-w-0">
                <h2 class="text-base font-semibold text-text-primary">选择机位图参考图</h2>
                <p class="mt-1 text-[11px] leading-5 text-text-muted">
                  从「{{ variant.name }}」的成品图里选一张。确定后它会成为**这条「机位图」提示词自己的基准参考图**（图{{ cameraBaseImageNumber }}），
                  切到这条提示词时下方参考图区只显示它；同时把九宫格机位提示词填进输入框（图号按实际发送顺序自动算）。
                </p>
                <p v-if="cameraSheetExists" class="mt-1 text-[11px] text-cyan-300">
                  已存在「机位图」提示词条 → 确定只换这张参考图，不会新建第二条。
                </p>
              </div>
              <button class="icon-button" title="关闭" @click="cameraPickerVisible = false"><X :size="18" /></button>
            </header>
            <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto p-5">
              <div class="grid grid-cols-3 gap-3 sm:grid-cols-4">
                <button
                  v-for="(image, index) in assetImages"
                  :key="image"
                  class="relative overflow-hidden rounded-lg border-2 transition-colors"
                  :class="cameraBaseDraft === image ? 'border-cyan-500' : 'border-border-subtle hover:border-border-default'"
                  :title="`选这张当参考图（本状态第 ${index + 1} 张）`"
                  @click="cameraBaseDraft = image"
                >
                  <img :src="toFastDisplayImageUrl(image)" class="h-28 w-full object-cover" loading="lazy" decoding="async" :alt="`参考图候选 ${index + 1}`" />
                  <span v-if="cameraBaseDraft === image" class="absolute right-1.5 top-1.5 rounded bg-cyan-500 px-1 text-[10px] font-medium text-black">已选</span>
                </button>
              </div>
            </div>
            <footer class="flex shrink-0 items-center justify-between gap-4 border-t border-border-subtle px-5 py-3">
              <p class="min-w-0 text-[11px] text-text-muted">
                {{ cameraSheetExists ? '换参考图：这张会替换原来的基准参考图，提示词照旧填回输入框' : '确定后：新增一条「机位图」提示词（正文已填好，这张图作为它的基准参考图）' }}
              </p>
              <div class="flex shrink-0 items-center gap-3">
                <button class="secondary-button h-9 px-4 text-xs" @click="cameraPickerVisible = false">取消</button>
                <button class="primary-button h-9 px-4 text-xs" :disabled="!cameraBaseDraft" @click="confirmCameraSheet">
                  {{ cameraSheetExists ? '用这张参考图' : '生成机位提示词' }}
                </button>
              </div>
            </footer>
          </section>
        </div>
      </Transition>
    </Teleport>
  </div>
</template>

<script setup lang="ts">
/**
 * 资产视觉状态卡片。**lg 起左右两栏**：
 * - 左栏 = 生产参数：提示词（标题行右侧是「放大编辑 / AI 重写 / 查看提示词 / 生成图片」四个动作 ——
 *   它们改的就是这一栏的内容，所以跟着提示词走，不放在跨两栏的状态头里）+ 参考图（只给模型看的输入）；
 * - 右栏 = 当前资产：本状态的**成品图**，**单张直出**（宽度跟栏宽、高度按比例、`max-h` 压住不出滚动条）+
 *   多张时 hover 出左右循环切换 + 点图放大；「上传图片 / 引用其他章节 / 移出本章」落在这一块最底部。
 *
 * 提示词卡**可以直接编辑**（`textarea`，`@input` 只改草稿、停手 600ms 合并写一次）；
 * 「放大编辑」图标按钮才开弹窗，留给长提示词。
 * 提示词条存在视觉状态上，**各状态各管各的**，新增条空白起步。「查看提示词」看的是选中那条拼完的结果。
 * 成品图三个来源 —— AI 生成、自行上传、引用其他章节的同一视觉状态（只关联不复制）。
 *   前两者存在本状态上（`generatedImageIds` / `uploadedImageIds`），一起走 `effectiveVariantRefImages`，分镜可选取用。
 *   **删除只在原章节提供**：引用方章节不显示删除按钮（图由原章节维护），改为可「移出本章」。
 * 引用展示：状态头显示「被 N 章 · M 镜引用」（按成品图统计）。
 * 上传参考图角标显示「图N」：共用属性参考图编完后按上传顺序续编，与实际发送数组同序；不进分镜。
 * 数据回写与持久化由父组件（工作台）统一处理，本组件只发事件。
 */
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, FileText, ImagePlus, Images, LayoutGrid, Link2, LoaderCircle, Maximize, Plus, Sparkles, Trash2, Unlink, Upload, X } from 'lucide-vue-next'
import { v4 as uuidv4 } from 'uuid'
import type { GenPromptSlot, LongProjectAssetType, LongProjectAssetVariant } from '@comic/types'
import type { AssetVariantUsage } from '@comic/services/assetUsageService'
import { effectiveVariantRefImages } from '@comic/services/panelPromptService'
import { lastKnownAssetAspect } from '@comic/services/assetAspectMemory'
import { processImage, type ImageStorageMode } from '@comic/services/uploadService'
import { toFastDisplayImageUrl } from '@/shared/image/imageUrl'
import { createGenPromptSlot, normalizeGenPromptSlot } from '@comic/utils/genPromptSlots'
import {
  CAMERA_SHEET_SLOT_PROMPT,
  buildCameraSheetSlot,
  encodeCameraSheetRef,
  findCameraSheetSlot,
  isCameraSheetSlot,
  renderCameraSheetPrompt,
} from '@comic/services/cameraSheetSpec'
import ToggleSwitch from '@comic/components/common/ToggleSwitch.vue'

/** 图片所属区域：成品图（生成 / 自上传） / 参考图（只给模型看的输入）。 */
type ImageSource = 'generated' | 'uploaded' | 'reference'

interface Props {
  variant: LongProjectAssetVariant
  /** 所属资产类型：机位图按钮只对场景出现（人物 / 道具没有「这个空间长什么样」这回事）。 */
  assetType?: LongProjectAssetType
  /** 提示词是否正在生成（批量/单条 AI） */
  promptBusy?: boolean
  /** 图片是否正在生成 */
  genBusy?: boolean
  /** 该视觉状态的引用情况（哪些章节引用、多少分镜绑定、每张生成图被多少分镜取用）。 */
  usage?: AssetVariantUsage
  /**
   * 共用属性参考图张数（只算「插入最前」且启用参考图的）。
   * 本状态上传图的图号从它之后续编：第 1 张上传图 = 图 sharedImageCount+1。
   */
  sharedImageCount?: number
  /**
   * 本章是否为该资产的原章节 —— **图只能在原章节删**。
   * false 时当前资产区不显示删除按钮（引用方章节），改为可「移出本章」。
   */
  canDeleteImages?: boolean
  /** 本章不是原章节时原章节名，用于「引用自 X」角标。 */
  linkedChapterName?: string
  /** 本章是引用方且引用了这条状态 → 显示「移出本章」（只删引用，不动图）。 */
  detachVisible?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  assetType: 'character',
  promptBusy: false,
  genBusy: false,
  sharedImageCount: 0,
  canDeleteImages: true,
  linkedChapterName: '',
  detachVisible: false,
})

const emit = defineEmits<{
  (e: 'update:prompt', value: string): void
  /** 候选提示词条整体写回（正文 / 开关 / 当前选中）。 */
  (e: 'update:slots', slots: GenPromptSlot[], activeId: string): void
  (e: 'rewrite-prompt', variant: LongProjectAssetVariant): void
  (e: 'view-prompt', variant: LongProjectAssetVariant): void
  (e: 'generate', variant: LongProjectAssetVariant): void
  /** 当前资产区：上传成品图（进 `uploadedImageIds`，与生成图一样可被分镜取用）。 */
  (e: 'add-asset-image', payload: { variant: LongProjectAssetVariant; url: string }): void
  /** 当前资产区：删除成品图（按图片 URL 定位 —— 生成图与上传图都在这一区，各自归各自的数组）。 */
  (e: 'remove-asset-image', payload: { variant: LongProjectAssetVariant; image: string }): void
  /** 引用其他章节已生成的图（同一资产的某视觉状态，由容器打开选择弹窗）。 */
  (e: 'link-chapter', variant: LongProjectAssetVariant): void
  /** 移出本章：只删本章的引用条目，不动原章节的图。 */
  (e: 'detach-chapter', variant: LongProjectAssetVariant): void
  (e: 'remove-image', payload: { variant: LongProjectAssetVariant; index: number }): void
  (e: 'add-image', payload: { variant: LongProjectAssetVariant; url: string }): void
  /**
   * 清掉机位图条的基准参考图（参考图区里点删除 / 原图被删时的兜底）。
   * 机位图的基准图是这条自己的（`baseImageId`），不在 `referenceImageIds` 里 → 不能用 `remove-image`。
   */
  (e: 'clear-camera-base', variant: LongProjectAssetVariant): void
  (e: 'pick-images', variant: LongProjectAssetVariant): void
  (e: 'preview', payload: { images: string[]; index: number; source: ImageSource }): void
}>()

/** 卡片本地 UI 状态（不持久化）。 */
const model = reactive({
  prompt: props.variant.imagePrompt ?? '',
  promptDirty: false,
  savedAt: false,
  genError: '',
  uploading: false,
  /** 当前资产区正在上传成品图（与「参考图上传」分开，两个区的按钮各自转圈）。 */
  assetUploading: false,
})

/** 提示词编辑弹窗 + 打开时的草稿备份（取消时恢复）。 */
const editModalVisible = ref(false)
const promptBackup = ref('')

/**
 * 建一条提示词（开关默认开）。资产侧上传图各条共用，挂在视觉状态上，不放在条内。
 * 统一走 `createGenPromptSlot` —— 与分镜侧同一个形状，读回比较才不会因为缺字段而反复重建。
 */
function makeSlot(text: string): GenPromptSlot {
  return createGenPromptSlot(uuidv4(), text)
}

/**
 * 候选提示词条 —— **只属于当前视觉状态**（存在该状态上，切状态不会串条）。
 * 没建过条时按「一条默认槽」展示，正文取 `imagePrompt`；旧数据缺开关字段时按「开」补全。
 */
const slots = ref<GenPromptSlot[]>([])
const activeId = ref('')
/** 当前编辑 / 发送的这一条。 */
const activeSlot = computed(() => slots.value.find((slot) => slot.id === activeId.value) ?? slots.value[0])
/** 当前条下标：`imagePrompt` 恒等于第 1 条的正文，只有第 1 条的编辑会写它。 */
const activeSlotIndex = computed(() => Math.max(0, slots.value.findIndex((slot) => slot.id === activeId.value)))
/** 当前条是否已有正文（决定按钮显示「AI 重写」还是「生成提示词」）。 */
const activeSlotHasText = computed(() => Boolean(activeSlot.value?.text?.trim()))

/**
 * 机位图（2026-10-25）：**本视觉状态里的一条提示词**，不是新的视觉状态。
 *
 * 用户明确要求「只生成一个机位图」：同一状态里最多一条机位图条，
 * 再次点按钮只换基准参考图，不新建第二条。
 */
const isActiveCameraSheet = computed(() => isCameraSheetSlot(activeSlot.value))
/** 本状态是否已有「机位图」条（决定按钮/弹窗是「新建」还是「换基准图」）。 */
const cameraSheetExists = computed(() => Boolean(findCameraSheetSlot(slots.value)))
const cameraPickerVisible = ref(false)
const cameraBaseDraft = ref('')

/**
 * 基准参考图在**本次实际发送数组**里的图号（1 起；0 = 还没选 / 已被删）。
 *
 * 机位图条只发「共用属性图 + 这一张基准图」（见 `cameraSheetRefImages`），
 * 所以图号恒为 `共用属性图数 + 1` —— 与状态参考图怎么增删无关，切「拼接共用属性」才变。
 * 库里正文存的是 `{基准图}` 占位符，显示和拼接时都走这个函数，永远指向真正发出去的那一张。
 */
function cameraRefNumberOf(slot: GenPromptSlot | undefined): number {
  if (!slot?.baseImageId) return 0
  return (slot.attachShared === false ? 0 : props.sharedImageCount) + 1
}

/** 库里的正文 → 输入框显示值（机位图条的 `{基准图}` 渲染成「图3」）。 */
function displaySlotText(slot: GenPromptSlot | undefined): string {
  if (!slot) return ''
  if (!isCameraSheetSlot(slot)) return slot.text ?? ''
  return renderCameraSheetPrompt(slot.text, cameraRefNumberOf(slot))
}

/** 输入框显示值 → 库里的正文（把「图3」还原成 `{基准图}`，避免保存一次就把图号写死进正文）。 */
function storeSlotText(slot: GenPromptSlot | undefined, display: string): string {
  if (!slot || !isCameraSheetSlot(slot)) return display
  return encodeCameraSheetRef(display, cameraRefNumberOf(slot))
}

/**
 * 参考图区当前显示的那几张 —— **跟着提示词条走**（用户 2026-10-26 要求）：
 * - 普通条 = 状态级参考图 `variant.referenceImageIds`（所有普通条共用一套）；
 * - 机位图条 = 只有它自己的基准图一张（状态参考图不发，显示出来只会误导）。
 */
const visibleReferenceImages = computed<string[]>(() => {
  if (!isActiveCameraSheet.value) return props.variant.referenceImageIds
  const base = activeSlot.value?.baseImageId
  return base ? [base] : []
})

/** 参考图区点删除：机位图条删的是自己的基准图（清 `baseImageId`），其它条按下标删状态参考图。 */
function removeReferenceImage(index: number) {
  if (isActiveCameraSheet.value) {
    emit('clear-camera-base', props.variant)
    return
  }
  emit('remove-image', { variant: props.variant, index })
}

/** 按钮提示：**禁用原因要写清楚**，否则用户只会看到一颗点不动的按钮。 */
const cameraSheetButtonTitle = computed(() => {
  if (!assetImages.value.length) return '先生成或上传一张场景图，再用它当参考图画九宫格机位图'
  if (cameraSheetExists.value) return '已有「机位图」提示词条：点击换基准参考图（不会新建第二条）'
  return '选一张本状态成品图当基准参考图，新增一条 3×3 九宫格机位提示词'
})

/** 打开选图弹窗：已有机位图条时预选它当前的基准图；那张图被删了就退回第一张。 */
function openCameraSheetPicker() {
  if (!assetImages.value.length) return
  const current = findCameraSheetSlot(slots.value)?.baseImageId ?? ''
  cameraBaseDraft.value = assetImages.value.includes(current) ? current : assetImages.value[0]
  cameraPickerVisible.value = true
}

/**
 * 弹窗里预告的图号：机位图条只发「共用属性图 + 这一张基准图」，
 * 所以只要选了图，图号恒为 `共用属性图数 + 1`（与状态参考图多少张无关）。
 */
const cameraBaseImageNumber = computed(() => {
  const target = findCameraSheetSlot(slots.value)
  const draft = cameraBaseDraft.value || (target?.baseImageId ?? '')
  if (!draft) return 0
  const shared = target && target.attachShared === false ? 0 : props.sharedImageCount
  return shared + 1
})

/**
 * 点「确定」：把选中的图记成**这条自己的基准参考图**（`baseImageId`），并把机位图正文填进输入框。
 *
 * 用户 2026-10-26 明确：基准图不并进状态参考图 —— 切到机位图条时下面参考图区只显示这一张，
 * 普通条的参考图不跟着发给机位图。所以这里**不写** `referenceImageIds`，只写候选条。
 *
 * 已有条 → 只换基准图，不新建第二条（用户要求「只生成一个机位图」）；
 * 正文里的图号由 `{基准图}` 占位符渲染，这里只负责给一个当下正确的显示值。
 */
function confirmCameraSheet() {
  const base = cameraBaseDraft.value
  if (!base) return
  // 先把直接编辑的草稿落库，否则下面换条会把没保存的正文带走
  flushPromptSave()
  const existing = findCameraSheetSlot(slots.value)
  const target = existing ?? buildCameraSheetSlot(base)
  target.baseImageId = base
  // 正文被清空过就补回模板 —— 否则换了图照样画不出九宫格
  if (!target.text.trim()) target.text = CAMERA_SHEET_SLOT_PROMPT
  if (!existing) slots.value.push(target)
  activeId.value = target.id
  const shared = target.attachShared === false ? 0 : props.sharedImageCount
  model.prompt = renderCameraSheetPrompt(target.text, shared + 1)
  model.promptDirty = false
  model.savedAt = false
  cameraPickerVisible.value = false
  persistSlots()
}

/**
 * 基准图换位后（切「拼接共用属性」、共用属性里增删图），输入框里那句正文的图号要跟着改：
 * 库里存的是 `{基准图}` 占位符，显示值必须重新渲染，否则用户看到的还是上一轮的「图3」。
 * 正在编辑（dirty）时不覆盖 —— 免得把敲到一半的文字打回。
 */
watch(
  () => [props.sharedImageCount, activeSlot.value?.attachShared] as const,
  () => {
    if (model.promptDirty || !isActiveCameraSheet.value) return
    model.prompt = displaySlotText(activeSlot.value)
  },
)

/** 提示词条按钮文案：机位图条用条名，其它条按序号（序号就是数组位置，避免和数组下标错位）。 */
function slotLabel(slot: GenPromptSlot, index: number): string {
  return (slot.label ?? '').trim() || `提示词 ${index + 1}`
}

/** 提示词条 hover 文案（机位图条额外说明基准参考图）。 */
function slotTitle(slot: GenPromptSlot, index: number): string {
  if (isCameraSheetSlot(slot)) {
    return `机位图提示词：3×3 九宫格机位资料图，基准参考图${slot.baseImageId ? '已选（切到这条时下方只显示它）' : '未选'}；可切换后直接编辑正文`
  }
  return `切换到提示词 ${index + 1}${(slot.text ?? '').trim() ? '' : '（空）'}`
}

/**
 * 库里这份候选条（已归一，并修复「`imagePrompt` ≡ 第 1 条正文」不变式）。
 *
 * 旧版「新增候选时复制当前正文」留下的脏数据会让两条正文一模一样（切换看不出区别），
 * `text: null` 则让摘要显示成空框；这里按 `imagePrompt` 把第 1 条补回来。
 */
function storedSlots(): GenPromptSlot[] | null {
  if (!props.variant.genPrompts?.length) return null
  const normalized = props.variant.genPrompts.map(normalizeGenPromptSlot)
  const primary = normalized[0]
  const prompt = props.variant.imagePrompt ?? ''
  if (primary && !primary.text.trim() && prompt.trim()) primary.text = prompt
  return normalized
}

/** 上一次自己写回库里的候选条签名（含状态 id）：存储回环到达时跳过重建，别把正在编辑的草稿打回。 */
let persistedSlotsSignature = ''

function resetSlots() {
  const stored = storedSlots() ?? [makeSlot(props.variant.imagePrompt ?? '')]
  if (`${props.variant.id}::${JSON.stringify(stored)}` === persistedSlotsSignature) return
  persistedSlotsSignature = ''
  slots.value = stored
  const remembered = props.variant.activeGenPromptId
  activeId.value = remembered && stored.some((slot) => slot.id === remembered) ? remembered : stored[0].id
  model.prompt = displaySlotText(activeSlot.value)
}

// 切换视觉状态 / 外部整体替换候选条时重建，避免把上一个状态的条带过来
watch(() => [props.variant.id, props.variant.genPrompts] as const, () => resetSlots(), { immediate: true })

/**
 * 把输入框草稿写回**当前**条。
 * ⚠️ 必须在切条 / 增删条**之前**调用 —— 否则「落库」那一步（`persistSlots` 不再碰草稿）之前的
 * 旧写法会把草稿写进刚切到的那一条，于是「新增」出来的条不是空的、还把上一条正文复制了一份。
 */
function commitDraft() {
  if (activeSlot.value) activeSlot.value.text = storeSlotText(activeSlot.value, model.prompt)
}

/** 直接编辑的落库节流：`@input` 只改草稿，停手 600ms 合并写一次（**禁止逐字写库** —— 写放大红线）。 */
const PROMPT_SAVE_DELAY = 600
let promptSaveTimer: ReturnType<typeof setTimeout> | null = null

function schedulePromptSave() {
  if (promptSaveTimer) clearTimeout(promptSaveTimer)
  promptSaveTimer = setTimeout(() => {
    promptSaveTimer = null
    flushPromptSave()
  }, PROMPT_SAVE_DELAY)
}

/**
 * 立即落库：失焦 / 切条 / 卸载 / 关弹窗 / 弹窗保存都走它，没有未保存改动时什么都不做。
 * ⚠️ `imagePrompt` ≡ 第 1 条正文，**只有第 1 条**改正文时才写它 —— 改别条不写，免得把描述换成候选变体。
 */
function flushPromptSave() {
  if (promptSaveTimer) {
    clearTimeout(promptSaveTimer)
    promptSaveTimer = null
  }
  if (!model.promptDirty) return
  model.promptDirty = false
  model.savedAt = true
  commitDraft()
  // 镜像的是**第 1 条的存库正文**（机位图条存的是 `{基准图}` 占位符，不是显示值里的「图3」）
  if (activeSlotIndex.value === 0) emit('update:prompt', activeSlot.value?.text ?? model.prompt)
  persistSlots()
  setTimeout(() => { model.savedAt = false }, 1500)
}

/** 切条：先把直接编辑的草稿落库（含 `imagePrompt` 镜像），再载入新条正文；选中项立刻落库。 */
function selectSlot(id: string) {
  if (id === activeId.value) return
  flushPromptSave()
  activeId.value = id
  model.prompt = displaySlotText(activeSlot.value)
  model.promptDirty = false
  model.savedAt = false
  persistSlots()
}

/** 新增一条：**空白**起步 —— 复制当前正文会让切换看起来「没变化」，看不出选中了哪条。 */
function addSlot() {
  flushPromptSave()
  const slot = makeSlot('')
  slots.value.push(slot)
  activeId.value = slot.id
  model.prompt = ''
  model.promptDirty = false
  model.savedAt = false
  persistSlots()
}

/** 删除当前条；至少保留一条。 */
function removeActiveSlot() {
  if (slots.value.length <= 1) return
  flushPromptSave()
  const index = slots.value.findIndex((slot) => slot.id === activeId.value)
  if (index < 0) return
  slots.value.splice(index, 1)
  activeId.value = slots.value[Math.min(index, slots.value.length - 1)].id
  model.prompt = displaySlotText(activeSlot.value)
  model.promptDirty = false
  model.savedAt = false
  persistSlots()
}

/**
 * 结构变化立刻写回（切条 / 增删条 / 开关）。**不动草稿字段** ——
 * 草稿由 `flushPromptSave`（直接编辑）/ 弹窗保存提交。
 */
function persistSlots() {
  persistedSlotsSignature = `${props.variant.id}::${JSON.stringify(slots.value)}`
  emit('update:slots', slots.value.map((slot) => ({ ...slot })), activeId.value)
}

/**
 * 切换「拼接共用属性」：自己接值再写回，不用 v-model + 监听的组合 ——
 * 那样两个 `update:modelValue` 监听器的执行顺序不确定，可能把切换前的值落库。
 * 先把草稿同步进当前条，否则 `persistSlots` 会把旧的正文一起写回去（直接编辑后才有的坑）。
 */
function toggleAttachShared(value: boolean) {
  commitDraft()
  if (activeSlot.value) activeSlot.value.attachShared = value
  persistSlots()
}

/** 上传存储方式：本地 base64 / 云端图床（参考短篇漫画资产上传）。 */
const storageMode = ref<ImageStorageMode>('local')
const storageOptions: Array<{ value: ImageStorageMode; label: string }> = [
  { value: 'cloud', label: '云端' },
  { value: 'local', label: '本地' },
]

/**
 * 当前资产区的图片 = **生成图 + 自上传成品图**（顺序 = 分镜可选的顺序）。
 * 走全项目统一取图口径 `effectiveVariantRefImages`，与分镜参考图清单 / 缩略图候选完全同源；
 * 上传的**参考图**（`referenceImageIds`）不在这里 —— 它只是发给模型的输入。
 */
const assetImages = computed(() => effectiveVariantRefImages(props.variant))

/** 第 index 张图的来源（生成图排在前面，自上传图接在后面）。 */
function imageSource(index: number): 'generated' | 'uploaded' {
  return index < (props.variant.generatedImageIds ?? []).length ? 'generated' : 'uploaded'
}

// ========== 右栏：单张展示 + 左右切换 ==========
/**
 * 只记**下标**，不记图片地址 —— 图片被删除 / 重新生成后列表会变，
 * 记地址会指向一张已经不存在的图。下标越界由下面的 watch 夹回。
 */
const assetIndex = ref(0)
const currentAssetImage = computed(() => assetImages.value[assetIndex.value] ?? '')

/**
 * 🔴 **右栏宽度跟着图走，而不是固定死**：用户要的是「右栏比图宽一点点，右边不留空隙」。
 * 固定栏宽时，竖图（9:16 这种）会被高度上限压窄，右边就空出一条 —— 所以反过来算：
 * 给定「图最高能占多少」（`ASSET_IMAGE_MAX_HEIGHT`），栏宽 = 图比例 × 该高度，再夹在 [min, max] 之间。
 * 于是图片 `w-full` 恰好填满整栏，怎么换图都不会出现横向留白；宽图则被 max 收住，只是变矮。
 * ⚠️ 改「图想多大」要**两个常量一起改**：只抬 `ASSET_IMAGE_MAX_HEIGHT` 会被 `ASSET_COL_MAX` 卡住
 * （栏宽封顶 → 图高也被封顶），看上去「改了没效果」。
 */
const ASSET_IMAGE_MAX_HEIGHT = 490
const ASSET_COL_MIN = 240
const ASSET_COL_MAX = 370
/** 本卡片自己量到的比例（有图且加载完之后才有值；删光图也留着，宽度别跟着跳）。 */
const ownAssetAspect = ref(0)
/** 栏宽用的比例：自己量到的 > 全页最近一张的 > 兜底 0.75（共享值让「还没图」的卡片跟着图走）。 */
const imageAspect = computed(() => ownAssetAspect.value || lastKnownAssetAspect.value)
const assetColumnWidth = computed(() => {
  const byHeight = Math.round(imageAspect.value * ASSET_IMAGE_MAX_HEIGHT)
  return `${Math.min(ASSET_COL_MAX, Math.max(ASSET_COL_MIN, byHeight))}px`
})

/** 图片加载完才知道真实比例：记下来 → 栏宽随之贴合，图始终零留白；顺便给「还没图的卡片」当参照。 */
function trackImageAspect(event: Event) {
  const img = event.target as HTMLImageElement | null
  if (!img?.naturalWidth || !img?.naturalHeight) return
  ownAssetAspect.value = img.naturalWidth / img.naturalHeight
  lastKnownAssetAspect.value = ownAssetAspect.value
}

/**
 * 图数量变化时的落点：
 * - **变多**（新生成 / 新上传）→ 自动跳到最新那张，生成完直接看到结果；
 * - **变少**（删除）→ 夹回最后一页，不会停在空白上。
 */
watch(() => assetImages.value.length, (next, prev) => {
  if (next > prev) assetIndex.value = next - 1
  else if (assetIndex.value > next - 1) assetIndex.value = Math.max(0, next - 1)
})

/** 左右切换（循环）：单张时不动，避免空转。 */
function stepAsset(delta: number) {
  const total = assetImages.value.length
  if (total < 2) return
  assetIndex.value = (assetIndex.value + delta + total) % total
}

/** 放大查看：把**整组图 + 当前下标**交给父组件的大图预览，翻页范围保持本状态的全部成品图。 */
function openAssetPreview() {
  if (!currentAssetImage.value) return
  emit('preview', { images: assetImages.value, index: assetIndex.value, source: imageSource(assetIndex.value) })
}

/** 删除当前这张：按 URL 交给父组件（生成图 / 上传图各自归各自的数组）。 */
function removeCurrentAsset() {
  const image = currentAssetImage.value
  if (!image) return
  emit('remove-asset-image', { variant: props.variant, image })
}

// ========== 引用状态（章节级 + 图片级） ==========

const chapterCount = computed(() => props.usage?.chapterNames.length ?? 0)
const panelCount = computed(() => props.usage?.panelCount ?? 0)
/** 状态头引用标签：被 N 章 · M 镜引用；只有章节引用没有分镜绑定时改文案并转琥珀提示。 */
const usageText = computed(() => {
  if (!chapterCount.value && !panelCount.value) return ''
  if (!panelCount.value) return `被 ${chapterCount.value} 章引用 · 暂无分镜绑定`
  return `被 ${chapterCount.value} 章 · ${panelCount.value} 镜引用`
})
const usageTitle = computed(() => {
  const names = props.usage?.chapterNames ?? []
  const lines = [names.length ? `引用章节：${names.join('、')}` : '', panelCount.value ? `绑定分镜：${panelCount.value} 个` : '尚未有分镜绑定该视觉状态']
  return lines.filter(Boolean).join('\n')
})
/** 有章节在用、却没有分镜绑定：多半是分镜还没生成/绑定，用琥珀色提醒而不是灰色。 */
const usageWarn = computed(() => Boolean(props.usage) && chapterCount.value > 0 && panelCount.value === 0)

/**
 * 上传参考图的图号（1 起）：共用属性图编完后按上传顺序续编，与实际发送数组同序。
 * **关掉「拼接共用属性」时共用属性图不进这次请求**，上传图直接从「图1」起。
 */
function refImageNumber(index: number): number {
  return (activeSlot.value?.attachShared === false ? 0 : props.sharedImageCount) + index + 1
}

/**
 * 外部回填（AI 生成 / 重写 / 提取确认写入）时同步本地草稿。
 * ⚠️ 这里**不能**点亮「已保存」——用户没保存过任何东西，那只是数据被外部改写；
 * 原来在这里置 `savedAt` 会在确认资产后让整列状态集体闪一下「已保存」，纯噪音。
 * 另外切换视觉状态 tab 时卡片实例是复用的，若外部值变成空也要跟着清空，否则会残留上一个状态的提示词。
 */
watch(() => props.variant.imagePrompt, (value) => {
  if (value === undefined) return
  // imagePrompt 恒等于第 1 条正文；外部写入（AI 生成 / 重写 / 提取确认）也只落第 1 条
  const primary = slots.value[0]
  if (!primary) return
  if (value !== primary.text) {
    primary.text = value
    // 回填后切回第 1 条：否则用户在候选条 2 上点「生成提示词」会看着没反应
    if (activeId.value !== primary.id) {
      activeId.value = primary.id
      model.prompt = value
      model.promptDirty = false
      model.savedAt = false
      return
    }
  }
  if (activeSlotIndex.value !== 0) return
  if (value === model.prompt) return
  model.prompt = value
  model.promptDirty = false
  model.savedAt = false
})

/**
 * 提示词输入（**输入框直接编辑**）：只更新本地草稿并起 600ms 节流，
 * 由 `flushPromptSave` 统一落库 —— **不允许在这里直连写库**。
 */
function handlePromptInput(event: Event) {
  const value = (event.target as HTMLTextAreaElement).value
  model.prompt = value
  model.promptDirty = true
  schedulePromptSave()
}

/** 弹窗里的编辑：只改草稿、**不挂节流** —— 「取消」要能整体丢弃，提前落库就撤不回来了。 */
function handleModalInput(event: Event) {
  model.prompt = (event.target as HTMLTextAreaElement).value
  model.promptDirty = true
}

/** 打开弹窗时先把直接编辑的草稿落库，再备份当前提示词（取消时恢复）。 */
watch(editModalVisible, (visible) => {
  if (!visible) return
  flushPromptSave()
  promptBackup.value = model.prompt
})

/** 关闭弹窗：未保存则恢复备份。 */
function closeEditModal() {
  if (model.promptDirty) {
    model.prompt = promptBackup.value
    model.promptDirty = false
  }
  editModalVisible.value = false
}

/** 保存并关闭弹窗：先把草稿写回（`flushPromptSave` 统一负责镜像与「已保存」提示）。 */
function saveAndCloseEditModal() {
  flushPromptSave()
  editModalVisible.value = false
}

/** 卡片被销毁（切视觉状态 / 关抽屉）时把最后一段直接编辑的草稿落库，别丢字。 */
onBeforeUnmount(flushPromptSave)

let fileInput: HTMLInputElement | null = null

/** 触发本地文件上传（参考图，作为生图参数）。 */
function triggerUpload() {
  if (!fileInput) {
    fileInput = document.createElement('input')
    fileInput.type = 'file'
    fileInput.accept = 'image/*'
    fileInput.style.display = 'none'
    fileInput.addEventListener('change', handleFileChange)
    document.body.appendChild(fileInput)
  }
  fileInput.click()
}

/** 拖拽上传参考图。 */
function handleDrop(event: DragEvent) {
  const file = event.dataTransfer?.files?.[0]
  if (file) void processUpload(file)
}

async function handleFileChange(event: Event) {
  const target = event.target as HTMLInputElement
  const file = target.files?.[0]
  target.value = ''
  if (!file) return
  await processUpload(file)
}

/** 按当前存储方式处理并上抛上传结果（参考图区）。 */
async function processUpload(file: File) {
  model.uploading = true
  try {
    const result = await processImage(file, storageMode.value)
    if (!result.success || !result.url) {
      model.genError = result.error || '图片处理失败'
      return
    }
    model.genError = ''
    emit('add-image', { variant: props.variant, url: result.url })
  } catch (error) {
    model.genError = error instanceof Error ? error.message : '图片处理失败'
  } finally {
    model.uploading = false
  }
}

/**
 * 当前资产区「上传图片」：把本地图作为**本状态的成品图**（不是参考图）。
 * 支持多选，逐张处理并追加；与分镜取图同源，上传后分镜即可选到它。
 */
let assetFileInput: HTMLInputElement | null = null

function triggerAssetUpload() {
  if (!assetFileInput) {
    assetFileInput = document.createElement('input')
    assetFileInput.type = 'file'
    assetFileInput.accept = 'image/*'
    assetFileInput.multiple = true
    assetFileInput.style.display = 'none'
    assetFileInput.addEventListener('change', handleAssetFileChange)
    document.body.appendChild(assetFileInput)
  }
  assetFileInput.click()
}

async function handleAssetFileChange(event: Event) {
  const target = event.target as HTMLInputElement
  const files = Array.from(target.files ?? [])
  target.value = ''
  if (!files.length) return
  model.assetUploading = true
  try {
    for (const file of files) {
      const result = await processImage(file, storageMode.value)
      if (!result.success || !result.url) {
        model.genError = result.error || '图片处理失败'
        continue
      }
      model.genError = ''
      emit('add-asset-image', { variant: props.variant, url: result.url })
    }
  } catch (error) {
    model.genError = error instanceof Error ? error.message : '图片处理失败'
  } finally {
    model.assetUploading = false
  }
}
</script>
