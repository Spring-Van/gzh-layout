<template>
  <aside
    class="flex h-full w-[326px] shrink-0 flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface"
  >
    <div
      class="flex h-10 shrink-0 items-center justify-between border-b border-border-subtle px-3"
    >
      <span class="text-xs font-medium text-text-secondary">导出设置</span>
      <span class="text-[10px] text-text-muted"
        >共 {{ totalCount }} 张 · 已选 {{ selectedCount }}</span
      >
    </div>

    <div
      class="custom-scrollbar min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3"
    >
      <!-- 方案：项目级整套设置。默认「本章自定义」，选中某个方案才整份套用 -->
      <section class="xp-card">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <span class="xp-title">方案</span>
          <button v-if="!naming" class="xp-link" @click="startNaming">
            存为方案
          </button>
          <span v-else class="text-[10px] text-text-muted">存当前整套设置</span>
        </div>

        <div v-if="naming" class="space-y-1.5">
          <div class="flex items-center gap-1.5">
            <input
              v-model="presetName"
              class="xp-input min-w-0 flex-1"
              placeholder="方案名，如「角标 + 轻纹理」"
              maxlength="24"
              @keydown.enter="confirmSave"
            />
            <button
              class="xp-mini primary"
              :disabled="!presetName.trim()"
              @click="confirmSave"
            >
              保存
            </button>
            <button class="xp-mini" @click="naming = false">取消</button>
          </div>
          <p class="text-[10px] leading-4 text-text-muted">
            存画布 / 水印 / 页码 / 纹理 / 清洗 / 输出，不含章节选择。
          </p>
        </div>

        <template v-else-if="presets.length">
          <div class="flex items-center gap-1.5">
            <select
              :value="activePresetId"
              class="xp-input min-w-0 flex-1"
              :title="
                activePresetId
                  ? '换一个方案会整份替换；改动任一参数即回到本章自定义'
                  : '这一章的自定义设置：选方案会整份套用，选回来自动还原'
              "
              @change="onPresetChange"
            >
              <option value="">本章自定义</option>
              <option
                v-for="preset in presets"
                :key="preset.id"
                :value="preset.id"
              >
                {{ preset.name }}
              </option>
            </select>
            <button
              v-if="activePresetId"
              class="xp-mini danger"
              title="删除这个方案（章节设置不受影响）"
              @click="deleteSelected"
            >
              删除
            </button>
          </div>
          <!-- 状态要说清：现在到底是「本章自己的」还是「某个方案」，改动后又会变成哪个 -->
          <p
            class="mt-1 text-[10px] leading-4"
            :class="
              activePresetId
                ? 'text-cyan-600 dark:text-cyan-400'
                : 'text-text-muted'
            "
          >
            {{
              activePresetId
                ? "已套用整份方案 · 改一处即回到本章自定义"
                : "这一章你自己调的设置 · 选方案可临时套用，选回来就还原"
            }}
          </p>
        </template>

        <p v-else class="text-[10px] leading-4 text-text-muted">
          还没有方案。把这章调好后点「存为方案」，换到别的章节选一下就整份套用。
        </p>
      </section>

      <!-- 本章范围 -->
      <section class="xp-card">
        <div class="mb-1.5 flex items-center justify-between gap-2">
          <span class="xp-title">本章导出</span>
          <div class="flex shrink-0 items-center gap-2 text-[10px]">
            <button
              class="text-cyan-500 transition-colors hover:text-cyan-400"
              @click="emit('select-all')"
            >
              全选
            </button>
            <button
              class="text-text-muted transition-colors hover:text-text-secondary"
              @click="emit('select-none')"
            >
              清空
            </button>
          </div>
        </div>
        <div v-if="!totalCount" class="text-[11px] text-text-muted">
          这一章还没有已采纳的成图
        </div>
        <template v-else>
          <p class="truncate text-[11px] text-text-primary">
            {{ chapterName || "（未命名章节）" }}
          </p>
          <p class="mt-0.5 text-[10px] text-text-muted">
            本章 {{ totalCount }} 张 · 已选 {{ selectedCount }} · 页码从 1
            起（仅本章自增）
          </p>
        </template>
      </section>

      <!-- 画布背景：最底层。参数全部在预览画布里调（那里能直接看到效果） -->
      <section class="xp-card">
        <div class="flex items-center justify-between">
          <ToggleSwitch v-model="settings.canvas.enabled" label="画布背景" />
          <div class="flex shrink-0 items-center gap-2">
            <button class="xp-link" @click="emit('preview', 'canvas')">
              画布
            </button>
            <button
              class="xp-link disabled:opacity-40"
              :disabled="!settings.canvas.enabled"
              :title="
                settings.canvas.enabled
                  ? '调整图片缩放 / 旋转 / 边框 / 投影'
                  : '先开启画布背景'
              "
              @click="emit('preview', 'image')"
            >
              图片
            </button>
          </div>
        </div>
        <p class="mt-1.5 text-[10px] leading-4 text-text-muted">
          {{ canvasSummary }}
        </p>
      </section>

      <!-- 水印 -->
      <section class="xp-card">
        <div class="flex items-center justify-between">
          <ToggleSwitch v-model="settings.watermark.enabled" label="水印" />
          <button class="xp-link" @click="emit('preview', 'watermark')">
            编辑与预览
          </button>
        </div>
        <p class="mt-1.5 truncate text-[10px] text-text-muted">
          {{ watermarkSummary }}
        </p>
      </section>

      <!-- 页码 -->
      <section class="xp-card">
        <div class="flex items-center justify-between">
          <ToggleSwitch v-model="settings.pageNumber.enabled" label="页码" />
          <button class="xp-link" @click="emit('preview', 'pageNumber')">
            编辑与预览
          </button>
        </div>
        <div class="mt-2 flex items-center gap-1.5">
          <input
            v-model="settings.pageNumber.template"
            class="xp-input min-w-0 flex-1"
            placeholder="第{n}页"
          />
          <label
            class="flex shrink-0 items-center gap-1 text-[10px] text-text-muted"
          >
            起
            <input
              v-model.number="settings.pageNumber.startAt"
              type="number"
              min="0"
              max="9999"
              class="xp-input w-12 text-center"
            />
          </label>
        </div>
        <p class="mt-1 text-[10px] text-text-muted">
          {n} = 页码，{total} = 总页数；按选中顺序自增
        </p>
      </section>

      <!-- 纹理与清洗 -->
      <section class="xp-card">
        <div class="flex items-center justify-between">
          <ToggleSwitch
            v-model="settings.texture.enabled"
            label="暗部手绘纹理"
          />
          <span class="text-[10px] text-text-muted">压暗部，不打亮部</span>
        </div>
        <template v-if="settings.texture.enabled">
          <div class="xp-slider">
            <span>强度</span>
            <input
              v-model.number="settings.texture.strength"
              type="range"
              min="0"
              max="1"
              step="0.05"
            />
            <b>{{ Math.round(settings.texture.strength * 100) }}%</b>
          </div>
          <div class="xp-slider">
            <span>线密</span>
            <input
              v-model.number="settings.texture.density"
              type="range"
              min="2"
              max="30"
              step="1"
            />
            <b>{{ settings.texture.density }}</b>
          </div>
          <div class="xp-slider">
            <span>角度</span>
            <input
              v-model.number="settings.texture.angle"
              type="range"
              min="-90"
              max="90"
              step="1"
            />
            <b>{{ settings.texture.angle }}°</b>
          </div>
          <div class="xp-slider">
            <span>颗粒</span>
            <input
              v-model.number="settings.texture.grain"
              type="range"
              min="0"
              max="1"
              step="0.05"
            />
            <b>{{ Math.round(settings.texture.grain * 100) }}%</b>
          </div>
        </template>

        <div
          class="mt-2.5 flex items-center justify-between border-t border-border-subtle pt-2"
        >
          <ToggleSwitch v-model="settings.sanitize.enabled" label="物理清洗" />
          <span
            class="text-[10px] text-text-muted"
            title="预览底图不带清洗，只有真导出才跑"
            >导出时生效</span
          >
        </div>
        <template v-if="settings.sanitize.enabled">
          <!-- 两档：档位由参数反推（改任一滑块即变「自定义」），不落库 -->
          <div class="mt-1.5 flex items-center gap-1.5">
            <button
              class="xp-mini"
              :class="sanitizeProfile === 'invisible' ? 'primary' : ''"
              title="只换编码与元数据，画面与原图无差"
              @click="useProfile('invisible')"
            >
              视觉无损
            </button>
            <button
              class="xp-mini"
              :class="sanitizeProfile === 'strong' ? 'primary' : ''"
              title="加颗粒 + 微旋转 + 改尺寸，画面会变"
              @click="useProfile('strong')"
            >
              强清洗
            </button>
            <span
              v-if="sanitizeProfile === 'custom'"
              class="text-[10px] text-text-muted"
              >自定义</span
            >
          </div>
          <p
            class="mt-1 text-[10px] leading-4"
            :class="
              sanitizeProfile === 'strong'
                ? 'text-amber-600 dark:text-amber-400'
                : 'text-text-muted'
            "
          >
            {{ sanitizeHint }}
          </p>
          <div class="xp-slider">
            <span>噪声</span>
            <input
              v-model.number="settings.sanitize.noise"
              type="range"
              min="0"
              max="1"
              step="0.05"
            />
            <b>{{ Math.round(settings.sanitize.noise * 100) }}%</b>
          </div>
          <div class="xp-slider">
            <span>质量</span>
            <input
              v-model.number="settings.sanitize.quality"
              type="range"
              min="60"
              max="100"
              step="1"
              :disabled="settings.format === 'png'"
            />
            <b>{{
              settings.format === "png" ? "—" : settings.sanitize.quality
            }}</b>
          </div>
          <div class="mt-1.5 flex flex-wrap gap-x-3 gap-y-1">
            <ToggleSwitch
              v-model="settings.sanitize.microRotate"
              label="微旋转"
            />
            <ToggleSwitch
              v-model="settings.sanitize.spoofTime"
              label="重写时间"
            />
            <ToggleSwitch
              v-model="settings.sanitize.spoofDevice"
              label="设备信息"
            />
            <ToggleSwitch
              v-model="settings.sanitize.randomFileName"
              label="随机文件名"
            />
          </div>
          <div v-if="settings.format !== 'png'" class="mt-1.5">
            <ToggleSwitch
              v-model="settings.sanitize.chromaSubsample"
              label="4:2:0 色度"
            />
            <p class="mt-0.5 text-[10px] leading-4 text-text-muted">
              关掉 = 4:4:4，红线 / 肤色边缘不溢出（手机直出多为 4:2:0）
            </p>
          </div>
          <div
            v-if="settings.sanitize.spoofTime"
            class="mt-1.5 flex items-center gap-1.5 text-[10px] text-text-muted"
          >
            <span>时间摊到过去</span>
            <input
              v-model.number="settings.sanitize.timeSpanDays"
              type="number"
              min="1"
              max="365"
              class="xp-input w-12 text-center"
            />
            <span>天，每张不同且递增</span>
          </div>
        </template>
      </section>

      <!-- 输出 -->
      <section class="xp-card">
        <span class="xp-title">输出</span>
        <div class="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            v-for="option in formatOptions"
            :key="option.value"
            class="rounded border py-1.5 text-[11px] transition-colors"
            :class="
              settings.format === option.value
                ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-400'
                : 'border-border-subtle text-text-secondary hover:border-border-default'
            "
            @click="settings.format = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <p class="mt-1 text-[10px] leading-4 text-text-muted">
          {{
            settings.format === "png"
              ? "无损 · 平色线稿常比 JPG 更小，细节多时会大数倍；质量与色度不生效"
              : "有损 · 开到 100 + 关 4:2:0 已接近无损，体积约为 PNG 的六成"
          }}
        </p>
        <div class="mt-1.5 grid grid-cols-2 gap-1.5">
          <button
            v-for="option in outputOptions"
            :key="option.value"
            class="rounded border py-1.5 text-[11px] transition-colors"
            :class="
              settings.output === option.value
                ? 'border-cyan-500/50 bg-cyan-500/10 text-cyan-400'
                : 'border-border-subtle text-text-secondary hover:border-border-default'
            "
            @click="settings.output = option.value"
          >
            {{ option.label }}
          </button>
        </div>
        <input
          v-model="settings.namePrefix"
          class="xp-input mt-1.5 w-full"
          placeholder="文件名前缀（留空用项目名）"
        />
      </section>
    </div>

    <div class="shrink-0 border-t border-border-subtle p-3">
      <div v-if="progress" class="mb-2">
        <div
          class="mb-1 flex items-center justify-between text-[10px] text-text-muted"
        >
          <span>{{
            progress.phase === "packing"
              ? "正在打包…"
              : progress.phase === "done"
                ? "完成"
                : "正在处理图片…"
          }}</span>
          <span>{{ progress.done }}/{{ progress.total }}</span>
        </div>
        <div class="h-1 overflow-hidden rounded-full bg-elevated">
          <div
            class="h-full rounded-full bg-cyan-500 transition-[width]"
            :style="{
              width: `${progress.total ? Math.round((progress.done / progress.total) * 100) : 0}%`,
            }"
          />
        </div>
      </div>
      <button
        class="flex w-full items-center justify-center gap-1.5 rounded-lg bg-gradient-to-r from-cyan-500 to-blue-600 py-2 text-xs font-medium text-white shadow-lg shadow-cyan-500/20 transition-opacity disabled:cursor-not-allowed disabled:opacity-40"
        :disabled="!selectedCount || exporting"
        :title="
          !selectedCount ? '先选择要导出的图片' : `导出 ${selectedCount} 张`
        "
        @click="emit('export')"
      >
        <LoaderCircle v-if="exporting" :size="14" class="animate-spin" />
        <Download v-else :size="14" />
        {{
          exporting
            ? "导出中…"
            : `开始导出${selectedCount ? ` · ${selectedCount} 张` : ""}`
        }}
      </button>
      <p class="mt-1.5 text-center text-[10px] leading-4 text-text-muted">
        上面全是预览，点「开始导出」才真正处理并写盘
      </p>
    </div>
  </aside>
</template>

<script setup lang="ts">
import { computed, ref, watch } from "vue";
import { Download, LoaderCircle } from "lucide-vue-next";
import ToggleSwitch from "@comic/components/common/ToggleSwitch.vue";
import {
  EXPORT_ANCHOR_LABELS,
  EXPORT_CANVAS_RATIOS,
  applySanitizeProfile,
  matchSanitizeProfile,
  normalizeLongExportSettings,
  settingsSignature,
  type LongExportSettings,
} from "@comic/utils/longExport";
import type { LongExportAnchor, LongExportPreset } from "@comic/types";

const props = defineProps<{
  /** 父级持有的**同一个响应式对象**：表单里直接改字段，父级 deep watch 负责落库 */
  settings: LongExportSettings;
  /** 当前导出哪一章 */
  chapterName: string;
  /** 本章图张数与已选张数 */
  totalCount: number;
  selectedCount: number;
  exporting: boolean;
  progress: {
    phase: "rendering" | "packing" | "done";
    done: number;
    total: number;
  } | null;
  /** 项目级导出方案（跨章节复用） */
  presets: LongExportPreset[];
  /**
   * 当前章节正在套用的方案 id；空串 = 本章自定义。
   *
   * 父级按章节维护并**在切章节时清空** —— 每一章默认都是自己的设置，
   * 想用方案得自己选一次（选完才套用）。
   */
  activePresetId: string;
}>();

const emit = defineEmits<{
  (e: "select-all"): void;
  (e: "select-none"): void;
  (e: "preview", target: "canvas" | "image" | "watermark" | "pageNumber"): void;
  (e: "export"): void;
  (e: "apply-preset", presetId: string): void;
  /** 改参数自动回落：现在的值成为新的自定义基线 */
  (e: "drop-preset"): void;
  /** 从下拉里主动选回「本章自定义」：还原切到方案之前那套 */
  (e: "select-custom"): void;
  (e: "save-preset", name: string): void;
  (e: "delete-preset", presetId: string): void;
}>();

// ========== 物理清洗档位 ==========
/**
 * 当前参数对应哪一档（不落库，由参数反推）。
 *
 * 改了任何一个滑块立刻变「自定义」，改回原值又能自己认回来 ——
 * 存下来的话只会跟参数打架（显示「视觉无损」但参数其实是强清洗）。
 */
const sanitizeProfile = computed(() =>
  matchSanitizeProfile(props.settings.sanitize),
);

const sanitizeHint = computed(() => {
  if (sanitizeProfile.value === "invisible")
    return "只换编码与元数据，画面与原图看不出差别";
  if (sanitizeProfile.value === "strong")
    return "加颗粒 + 微旋转 + 改尺寸：画面会变";
  return "手动参数：噪声 / 旋转 / 尺寸按下面滑块走";
});

function useProfile(profile: "invisible" | "strong") {
  Object.assign(
    props.settings.sanitize,
    applySanitizeProfile(props.settings.sanitize, profile),
  );
}

// ========== 方案（存 / 套用 / 删） ==========
const naming = ref(false);
const presetName = ref("");

function startNaming() {
  naming.value = true;
  // 默认名带序号：连存几个同类方案时不用每次想名字
  presetName.value = `方案 ${props.presets.length + 1}`;
}

function confirmSave() {
  const name = presetName.value.trim();
  if (!name) return;
  emit("save-preset", name);
  naming.value = false;
  presetName.value = "";
}

/** 选中即套用；选回「本章自定义」把之前那套调整还原回来 */
function onPresetChange(event: Event) {
  const target = event.target as HTMLSelectElement;
  const id = target.value;
  if (!id) {
    emit("select-custom");
    return;
  }
  // 下拉里列出来的 id 一定存在；真对不上（方案刚被别处删掉）就把 DOM 拉回当前状态，
  // 否则界面显示「方案 A」而状态其实还是空，用户会以为套用成功了
  if (!props.presets.some((item) => item.id === id)) {
    target.value = props.activePresetId;
    return;
  }
  emit("apply-preset", id);
}

function deleteSelected() {
  if (!props.activePresetId) return;
  emit("delete-preset", props.activePresetId);
}

/**
 * 当前设置是否还等于正在套用的那个方案。
 *
 * 套用之后动了一个参数就自动回到「本章自定义」，下拉永远说的是实话。
 * 回落是一次性的（父级随即清掉 `activePresetId`）：之后再把参数改回原样
 * 不会自动跳回方案名 —— 用户得自己重新选一次，免得下拉跟着来回跳。
 */
const presetMatches = computed(() => {
  const preset = props.presets.find((item) => item.id === props.activePresetId);
  if (!preset) return false;
  const target = normalizeLongExportSettings(preset.settings);
  // 文件名前缀属于「这个项目怎么命名文件」，套用时本来就会保留当前值，不参与比较
  target.namePrefix = props.settings.namePrefix;
  return settingsSignature(target) === settingsSignature(props.settings);
});

watch(presetMatches, (matches) => {
  if (!matches && props.activePresetId) emit("drop-preset");
});

/** 方案被删掉（或换项目）后，下拉里那个 id 可能已经不存在，及时断开免得显示空白项 */
watch(
  () => props.presets,
  (list) => {
    if (
      props.activePresetId &&
      !list.some((item) => item.id === props.activePresetId)
    ) {
      emit("drop-preset");
    }
  },
);

/** 水印摘要：取第一层（多层时标出层数）；图层被删光时说清楚，别显示「（未填写）」 */
const watermarkSummary = computed(() => {
  const wm = props.settings.watermark;
  if (!wm.layers.length) return "没有图层，不会画到图上";
  const first = wm.layers[0];
  // 多行水印（`© 作者名\n请勿转载`）在摘要里要压成一行，否则面板那行会被撑成两三行
  const text = first?.text?.trim().replace(/\s*\n\s*/g, " / ") || "（未填写）";
  const stack = wm.layers.length > 1 ? ` · ${wm.layers.length} 层` : "";
  if (wm.random.enabled) return `随机 ×${Math.round(wm.random.count)} · ${text}`;
  const anchor = anchorLabel(first?.anchor ?? "bottom-center");
  return `${text} · ${anchor} · ${(first?.fontSizePct ?? 0).toFixed(1)}%${stack}`;
});

const formatOptions: Array<{
  value: LongExportSettings["format"];
  label: string;
}> = [
  { value: "jpg", label: "JPG" },
  { value: "png", label: "PNG（推荐）" },
];

/** 画布摘要：面板上只留一行「现在是什么样」，具体参数进预览画布里调 */
const canvasSummary = computed(() => {
  const cv = props.settings.canvas;
  if (!cv.enabled) {
    return "给成图加一层底色：图片缩小居中、四周露底色（3:4 统一比例 / 卡片式排版）。参数在预览画布里调。";
  }
  const ratio =
    EXPORT_CANVAS_RATIOS.find((item) => item.value === cv.ratio)?.label ??
    "跟随原图";
  const parts = [ratio, cv.color, `图 ${Math.round(cv.imageScale * 100)}%`];
  if (cv.rotation) parts.push(`${Math.round(cv.rotation)}°`);
  if (cv.border) parts.push("边框");
  if (cv.shadow) parts.push("投影");
  return `${parts.join(" · ")} —— 输出 = 画布尺寸`;
});

const outputOptions: Array<{
  value: LongExportSettings["output"];
  label: string;
}> = [
  { value: "folder", label: "图片文件夹" },
  { value: "zip", label: "压缩包 ZIP" },
];

function anchorLabel(anchor: LongExportAnchor): string {
  return EXPORT_ANCHOR_LABELS[anchor] ?? "下中";
}
</script>

<style scoped>
.xp-card {
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 8px;
  padding: 8px 9px;
  background: var(--bg-elevated, rgba(148, 163, 184, 0.04));
}
.xp-title {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-secondary, #94a3b8);
}
.xp-link {
  font-size: 10px;
  color: #06b6d4;
  transition: color 0.15s;
}
.xp-link:hover {
  color: #22d3ee;
}
.xp-mini {
  height: 22px;
  padding: 0 7px;
  flex-shrink: 0;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.18));
  border-radius: 4px;
  background: transparent;
  font-size: 10px;
  color: var(--text-secondary, #94a3b8);
  transition:
    color 0.15s,
    border-color 0.15s,
    background 0.15s;
}
.xp-mini:hover:not(:disabled) {
  border-color: rgba(148, 163, 184, 0.45);
  color: var(--text-primary, #0f172a);
}
.xp-mini:disabled {
  opacity: 0.35;
  cursor: not-allowed;
}
.xp-mini.primary {
  border-color: rgba(6, 182, 212, 0.5);
  background: rgba(6, 182, 212, 0.12);
  color: #0e7490;
}
html.dark .xp-mini.primary {
  color: #67e8f9;
}
.xp-mini.danger:hover:not(:disabled) {
  border-color: rgba(244, 63, 94, 0.45);
  color: #e11d48;
}
html.dark .xp-mini.danger:hover:not(:disabled) {
  color: #fb7185;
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
.xp-input:focus {
  border-color: rgba(6, 182, 212, 0.5);
}
/* 原生取色器：默认带内边距和系统边框，不清掉会比旁边输入框高一头 */
.xp-color {
  width: 26px;
  height: 24px;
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
  margin-top: 6px;
  font-size: 10px;
  color: var(--text-muted, #64748b);
}
.xp-slider span {
  width: 30px;
  flex-shrink: 0;
  /* 中文标签不许折行：窄列里折成「强/度」两行会被看成两行控件 */
  white-space: nowrap;
}
.xp-slider input {
  flex: 1;
  height: 3px;
  accent-color: #06b6d4;
}
.xp-slider b {
  width: 32px;
  flex-shrink: 0;
  white-space: nowrap;
  text-align: right;
  font-weight: 500;
  color: var(--text-secondary, #94a3b8);
}
</style>
