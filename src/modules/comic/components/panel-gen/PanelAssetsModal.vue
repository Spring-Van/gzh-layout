<template>
  <Teleport to="body">
    <Transition name="fade">
      <div
        v-if="modelValue"
        class="fixed inset-0 z-[120] flex items-center justify-center bg-black/60 p-4"
        @click.self="close"
      >
        <!-- 固定高度：切 tab / 搜索时弹窗不跳，内容超出由名册区内部滚动 -->
        <div class="flex h-[86vh] w-[min(720px,94vw)] flex-col overflow-hidden rounded-xl border border-border-subtle bg-surface shadow-2xl shadow-black/40 dark:bg-slate-800">
          <!-- 头部：本镜信息 + 剧本原文（反查的起点） -->
          <div class="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-3.5">
            <div class="min-w-0">
              <h2 class="text-sm font-semibold text-text-primary">
                第 {{ panel?.order ?? "—" }} 镜 · 本镜资产
              </h2>
              <p class="script-preview mt-1 text-[11px] leading-4 text-text-muted" :title="scriptLineText">
                {{ scriptLineText || "（这一行还是空的）" }}
              </p>
            </div>
            <button
              class="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-text-muted transition-colors hover:bg-elevated hover:text-text-primary"
              @click="close"
            ><X :size="15" /></button>
          </div>

          <!-- 搜索 + 已绑定计数 -->
          <div class="flex shrink-0 items-center gap-2 border-b border-border-subtle px-5 py-2.5">
            <div class="relative min-w-0 flex-1">
              <Search :size="13" class="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-text-muted" />
              <input
                v-model="keyword"
                class="h-8 w-full rounded-md border border-border-subtle bg-transparent pl-8 pr-2 text-xs text-text-primary outline-none placeholder:text-text-muted focus:border-cyan-500/50"
                placeholder="搜资产名 / 别名 / 状态名"
              />
            </div>
            <p class="shrink-0 text-[11px] text-text-muted">
              已绑 {{ draftBindings.length }} 项
              <span v-if="missingImageCount" class="text-amber-500">· {{ missingImageCount }} 个缺参考图</span>
            </p>
          </div>

          <!-- 分类 tab：人物 / 场景 / 道具（+ 名册外）。tab 上直接显示「已绑/可用」，切过去才看列表 -->
          <div v-if="assets.length || unmatchedBindings.length" class="flex shrink-0 items-center gap-1 border-b border-border-subtle px-5">
            <button
              v-for="tab in tabs"
              :key="tab.key"
              class="relative -mb-px flex items-center gap-1 border-b-2 px-3 py-2 text-xs font-medium transition-colors"
              :class="activeTab === tab.key ? 'border-cyan-400 text-cyan-500 dark:text-cyan-400' : 'border-transparent text-text-secondary hover:text-text-primary'"
              @click="activeTab = tab.key"
            >
              <component :is="tab.icon" :size="12" class="shrink-0" :style="{ color: tab.color }" />
              {{ tab.label }}
              <span class="text-[10px] font-normal" :class="tab.boundCount ? 'text-cyan-500 dark:text-cyan-400' : 'text-text-muted'">
                {{ tab.boundCount }}/{{ tab.total }}
              </span>
            </button>
          </div>

          <!-- 当前分类的名册：勾选即绑、状态 chip 直接切 -->
          <div class="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 py-3">
            <div v-if="activeTab !== UNMATCHED_KEY && assets.length">
              <!-- 已移除（静音）的身份：不显示出来的话用户根本不知道自己删过，只会看到「怎么没绑上」 -->
              <div
                v-if="mutedEntries.length"
                class="mb-2 flex items-center gap-2 rounded-md border border-dashed border-border-subtle px-2.5 py-1.5"
              >
                <p class="min-w-0 flex-1 truncate text-[10px] text-text-muted">
                  本镜已移除 {{ mutedEntries.length }} 项：{{ mutedEntries.map(mutedLabel).join("、") }}
                </p>
                <button
                  class="shrink-0 rounded border border-border-default px-1.5 py-0.5 text-[10px] text-text-secondary transition-colors hover:border-cyan-400 hover:text-cyan-500 dark:hover:text-cyan-400"
                  @click="restoreMuted"
                >全部恢复</button>
              </div>
              <div v-if="activeGroup?.assets.length" class="space-y-1">
                <div
                  v-for="asset in activeGroup.assets"
                  :key="asset.id"
                  class="rounded-md border px-2.5 py-2 transition-colors"
                  :class="boundOf(asset).length ? 'border-cyan-500/30 bg-cyan-500/5' : 'border-border-subtle hover:border-border-default'"
                >
                  <div class="flex items-center gap-2">
                    <button
                      class="flex h-4 w-4 shrink-0 items-center justify-center rounded border transition-colors"
                      :class="boundOf(asset).length
                        ? 'border-cyan-400 bg-cyan-400 text-slate-900'
                        : 'border-border-default text-transparent hover:border-cyan-400'"
                      :title="boundOf(asset).length ? '取消这一镜的该资产（所有状态）' : '绑定该资产的默认状态'"
                      @click="toggleAsset(asset)"
                    >
                      <Check :size="11" :stroke-width="3" />
                    </button>
                    <p class="min-w-0 flex-1 truncate text-xs text-text-primary">
                      {{ asset.name }}
                      <span v-if="asset.aliases?.length" class="ml-1 text-[10px] text-text-muted">/ {{ asset.aliases.slice(0, 2).join(" / ") }}</span>
                    </p>
                    <!-- 类型图标（按资产类型配色）+ 短编号：编号与提示词名册同一份来源，方便对上模型回答 -->
                    <component :is="assetTypeIcon(asset.type)" :size="12" class="shrink-0" :style="{ color: assetTokenVar(asset.type) }" />
                    <span
                      v-if="assetCode(asset)"
                      class="shrink-0 font-mono text-[10px] text-text-muted/70"
                      :title="`提示词名册里的编号：${assetCode(asset)}`"
                    >{{ assetCode(asset) }}</span>
                    <span
                      v-if="assetHasMissingImage(asset)"
                      class="shrink-0 rounded border border-amber-400/40 bg-amber-400/10 px-1 py-px text-[9px] leading-3 text-amber-600 dark:text-amber-400"
                      title="该状态的视觉状态没有可用成品图：生图时会少发这张参考图"
                    >缺图</span>
                  </div>

                  <!-- 状态：每个状态独立开关（同资产多状态 = 多张参考图） -->
                  <div v-if="selectableVariants(asset).length" class="mt-1.5 flex flex-wrap gap-1 pl-6">
                    <button
                      v-for="variant in selectableVariants(asset)"
                      :key="variant.id"
                      class="state-chip"
                      :class="{
                        'state-chip--on': isBound(asset, variant.id),
                        'state-chip--missing': isBound(asset, variant.id) && variantMissingImage(variant),
                        'state-chip--muted': !isBound(asset, variant.id) && isMuted(asset, variant.id),
                      }"
                      :title="isMuted(asset, variant.id) && !isBound(asset, variant.id)
                        ? `${variantTip(variant)} · 已从这一镜移除（点一下恢复）`
                        : variantTip(variant)"
                      @click="toggleState(asset, variant.id)"
                    >{{ variant.name }}</button>
                  </div>
                  <p v-else class="mt-1 pl-6 text-[10px] text-text-muted">该资产还没有可用于分镜的视觉状态，勾选后按「无状态」绑定</p>
                </div>
              </div>
              <p v-else class="rounded border border-dashed border-border-subtle px-2.5 py-2 text-[11px] text-text-muted">
                {{ keyword ? "本分类没有匹配的资产" : "本章没有可用于分镜的该类型资产" }}
                <button v-if="otherMatchCount" class="ml-1 text-cyan-500 hover:underline dark:text-cyan-400" @click="keyword = ''">
                  其他分类还有 {{ otherMatchCount }} 项匹配（清除搜索）
                </button>
              </p>
            </div>

            <!-- 名册外的绑定（旧名字 / 资产已删除）：保留在这里，可单独移除 -->
            <div v-else-if="activeTab === UNMATCHED_KEY" class="space-y-1">
              <div
                v-for="binding in unmatchedBindings"
                :key="bindingIdentityKey(binding)"
                class="flex items-center gap-2 rounded-md border border-dashed border-amber-400/40 px-2.5 py-2"
              >
                <p class="min-w-0 flex-1 truncate text-xs text-amber-600 dark:text-amber-400">{{ binding.assetName }}</p>
                <p class="shrink-0 text-[10px] text-text-muted">资产库中找不到</p>
                <button
                  class="shrink-0 rounded border border-red-500/30 px-1.5 py-0.5 text-[10px] text-red-600 transition-colors hover:bg-red-500/10 dark:text-red-400"
                  @click="removeBinding(binding)"
                >移除</button>
              </div>
              <p v-if="!unmatchedBindings.length" class="rounded border border-dashed border-border-subtle px-2.5 py-2 text-[11px] text-text-muted">
                没有名册外的绑定
              </p>
            </div>

            <p v-if="!assets.length" class="py-8 text-center text-xs text-text-muted">
              本章还没有可用资产，先去「资产」页签提取
            </p>
          </div>

          <!-- 底部：本地预选，一次写库 -->
          <div class="flex shrink-0 items-center justify-between gap-3 border-t border-border-subtle px-5 py-3">
            <p class="min-w-0 truncate text-[10px] text-text-muted">
              改动在点「保存」后一次性生效；移除的资产不会被自动绑定加回来（重新确认本章资产时，出处明确声明的会恢复）
            </p>
            <div class="flex shrink-0 items-center gap-2">
              <button
                class="rounded-lg px-4 py-1.5 text-xs text-text-secondary transition-colors hover:bg-elevated hover:text-text-primary"
                @click="close"
              >取消</button>
              <button
                class="rounded-lg bg-cyan-500 px-4 py-1.5 text-xs font-medium text-white shadow-lg shadow-cyan-500/20 transition-opacity hover:opacity-90"
                @click="save"
              >保存</button>
            </div>
          </div>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
/**
 * 「本镜资产」弹层（2026-11-26）。
 *
 * 解决的问题：分镜 / 剧本里看不到**这一镜到底绑了哪些资产**，且中栏只能改「已绑定」的条目，
 * 名册里没绑过的资产没有入口。这里给一份**全章名册**：勾选即绑、状态 chip 直接切、
 * 名册外绑定可移除，一次保存写回。
 *
 * 三条口径：
 * - 新加 / 改状态一律 `matchSource: 'manual'` —— 用户点选是最高优先级，自动层（出处 / 区间 / 扫描）让位；
 * - 移除的「资产::状态」记进 `mutedBindingKeys`，自动层重算时跳过（否则下次改剧本又绑回来）；
 * - 缺图按 `storyboardVariantImages` 判断，与生图 / 中栏 / 资产页角标同一口径。
 *
 * 写库由父组件完成：本组件只发一份完整绑定数组 + 静音键，保证「一次操作只写一次库」。
 */
import { computed, ref, watch, type Component } from 'vue'
import { Check, CircleHelp, Search, X } from 'lucide-vue-next'
import type { LongProjectAsset, LongProjectAssetType, LongProjectAssetVariant, LongProjectStoryboardAssetBinding, LongProjectStoryboardPanel } from '@comic/types'
import { bindingIdentityKey } from '@comic/services/promptAssetService'
import { storyboardVariantImages } from '@comic/services/panelPromptService'
import { defaultVariant } from '@comic/services/storyboardService'
import { ASSET_TYPE_ORDER, ASSET_TYPE_THEME, assetTokenVar, assetTypeIcon } from '@comic/utils/assetTypeTheme'
import { buildCastRoster } from '@comic/services/panelCastService'

const props = defineProps<{
  modelValue: boolean
  panel?: LongProjectStoryboardPanel
  /** 本章可用资产（含全部视觉状态）。 */
  assets: LongProjectAsset[]
  chapterId?: string
  chapterOrders?: Record<string, number>
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'save', payload: { panelId: string; bindings: LongProjectStoryboardAssetBinding[]; mutedKeys: string[] }): void
}>()

const keyword = ref('')

/**
 * 资产短编号（A1 / S1 / P1）。
 *
 * 与提示词名册用**同一份** `buildCastRoster`，所以界面上看到的编号就是模型回答时用的编号——
 * 用户核对「模型说的 A1 是哪个角色」时不会对不上。编号不落库、按当前名册顺序现算。
 */
const assetCodeMap = computed(() => {
  const map = new Map<string, string>()
  for (const entry of buildCastRoster(props.assets).entries) map.set(entry.asset.id, entry.code)
  return map
})
const assetCode = (asset: LongProjectAsset) => assetCodeMap.value.get(asset.id) ?? ''
/** 本地预选（保存前不写库）；对象能复用就复用，避免无谓覆盖 selectedImageIds。 */
const draftBindings = ref<LongProjectStoryboardAssetBinding[]>([])
/** 本次手动移除过的身份：保存后写进 panel.mutedBindingKeys。 */
const muted = ref<Set<string>>(new Set())

/** 「名册外」不是资产类型，单独一个 tab key。 */
const UNMATCHED_KEY = '__unmatched__'
const activeTab = ref<LongProjectAssetType | typeof UNMATCHED_KEY>('character')

const scriptLineText = computed(() => (props.panel?.content ?? '').trim())

/** 打开 / 切换分镜时重建草稿：上一镜的预选不能漏到下一镜。 */
watch(
  () => [props.modelValue, props.panel?.id] as const,
  ([visible]) => {
    if (!visible) return
    draftBindings.value = [...(props.panel?.assetBindings ?? [])]
    muted.value = new Set(props.panel?.mutedBindingKeys ?? [])
    keyword.value = ''
  },
  { immediate: true },
)

function bindingFor(asset: LongProjectAsset, variantId?: string) {
  return draftBindings.value.find((binding) => binding.assetId === asset.id && (binding.visualVersionId ?? '') === (variantId ?? ''))
}

function isBound(asset: LongProjectAsset, variantId?: string): boolean {
  return Boolean(bindingFor(asset, variantId))
}

/** 该资产在本镜已绑定的全部状态（多状态合法）。 */
function boundOf(asset: LongProjectAsset): LongProjectStoryboardAssetBinding[] {
  return draftBindings.value.filter((binding) => binding.assetId === asset.id)
}

function variantMissingImage(variant: LongProjectAssetVariant): boolean {
  return storyboardVariantImages(variant).length === 0
}

/**
 * 可选状态：`origin: 'manual'` 是资料性状态（场景机位图九宫格），锚点写明不参与分镜画面，
 * 不给它开勾选 —— 误绑进去会让整页照着九宫格画。已绑上的仍然显示，方便用户自己删掉。
 */
function selectableVariants(asset: LongProjectAsset): LongProjectAssetVariant[] {
  return asset.variants.filter((variant) => variant.origin !== 'manual' || isBound(asset, variant.id))
}

function assetHasMissingImage(asset: LongProjectAsset): boolean {
  return boundOf(asset).some((binding) => {
    const variant = asset.variants.find((item) => item.id === binding.visualVersionId)
    return variant ? variantMissingImage(variant) : false
  })
}

function variantTip(variant: LongProjectAssetVariant): string {
  const parts = [variant.name]
  if (variant.description) parts.push(variant.description)
  if (variantMissingImage(variant)) parts.push('缺参考图：生图时不会发出这张图')
  return parts.join(' · ')
}

/** 勾选框：已有绑定 → 全部移除；没有绑定 → 绑默认状态。 */
function toggleAsset(asset: LongProjectAsset) {
  const bound = boundOf(asset)
  if (bound.length) {
    for (const binding of bound) removeBinding(binding)
    return
  }
  const variant = defaultVariant(asset, props.chapterId ?? '', props.chapterOrders ?? {})
  addBinding(asset, variant)
}

/** 状态 chip：点已选 = 解绑这个状态；点未选 = 追加这个状态（多状态各一张参考图）。 */
function toggleState(asset: LongProjectAsset, variantId: string) {
  const existing = bindingFor(asset, variantId)
  if (existing) {
    removeBinding(existing)
    return
  }
  addBinding(asset, asset.variants.find((item) => item.id === variantId))
}

function addBinding(asset: LongProjectAsset, variant?: LongProjectAssetVariant) {
  const key = `${asset.id}::${variant?.id ?? ''}`
  if (draftBindings.value.some((binding) => bindingIdentityKey(binding) === key)) return
  draftBindings.value = [...draftBindings.value, {
    assetId: asset.id,
    assetName: asset.name,
    visualVersionId: variant?.id,
    visualVersionName: variant?.name,
    // 用户点选是最高优先级：出处 / 区间 / 扫描都让位
    matchSource: 'manual',
    referenceImageIds: variant ? [...(variant.referenceImageIds ?? [])] : [],
    selectedImageIds: undefined,
  }]
  // 重新勾上 = 撤销「不要再自动绑回来」的记录
  if (muted.value.has(key)) {
    const next = new Set(muted.value)
    next.delete(key)
    muted.value = next
  }
}

function removeBinding(binding: LongProjectStoryboardAssetBinding) {
  const key = bindingIdentityKey(binding)
  draftBindings.value = draftBindings.value.filter((item) => bindingIdentityKey(item) !== key)
  // 只对能算进自动层的绑定记静音：名册外的旧名字没有 assetId，auto 层也造不出来
  if (!binding.assetId) return
  const next = new Set(muted.value)
  next.add(key)
  muted.value = next
}

/** 名册外的绑定（旧名字 / 资产已删除）：不进 asset 分组，单独列，可移除。 */
const unmatchedBindings = computed(() =>
  draftBindings.value.filter((binding) => !props.assets.some((asset) => asset.id === binding.assetId)))

/**
 * 已移除（静音）的身份，按当前分类展示。
 *
 * 为什么要显式列出来：静音键是「以后别再自动绑回来」的承诺，用户看不见它就不会理解
 * 「这一镜按出处明明该绑，为什么一直没有」—— 尤其重新提取后出处又声明了它的时候。
 */
const mutedEntries = computed(() => {
  const list: Array<{ key: string; asset: LongProjectAsset; variant?: LongProjectAssetVariant }> = []
  for (const key of muted.value) {
    const [assetId, variantId] = key.split('::')
    const asset = props.assets.find((item) => item.id === assetId)
    if (!asset || asset.type !== activeTab.value) continue
    list.push({ key, asset, variant: asset.variants.find((item) => item.id === variantId) })
  }
  return list
})

function mutedLabel(entry: { asset: LongProjectAsset; variant?: LongProjectAssetVariant }): string {
  return entry.variant ? `${entry.asset.name} · ${entry.variant.name}` : entry.asset.name
}

function isMuted(asset: LongProjectAsset, variantId?: string): boolean {
  return muted.value.has(`${asset.id}::${variantId ?? ''}`)
}

/** 把当前分类下被移除的身份全部恢复（写进草稿，点保存才落库）。 */
function restoreMuted() {
  for (const entry of mutedEntries.value) addBinding(entry.asset, entry.variant)
}

const groups = computed(() => {
  const term = keyword.value.trim().toLowerCase()
  const match = (asset: LongProjectAsset) => {
    if (!term) return true
    const haystack = [asset.name, ...(asset.aliases ?? []), ...asset.variants.map((variant) => variant.name)].join(' ').toLowerCase()
    return haystack.includes(term)
  }
  return ASSET_TYPE_ORDER.map((type) => {
    const list = props.assets
      .filter((asset) => asset.type === type && match(asset))
      // 只有资料性状态（机位图）且没被绑过的资产不进名册：它本来就不该出现在分镜画面里
      .filter((asset) => selectableVariants(asset).length > 0 || boundOf(asset).length > 0)
      // 已绑定的排前面：这一镜在用谁一眼就能看到
      .sort((left, right) => Number(boundOf(right).length > 0) - Number(boundOf(left).length > 0) || left.name.localeCompare(right.name))
    return {
      type,
      label: ASSET_TYPE_THEME[type].label,
      icon: ASSET_TYPE_THEME[type].icon,
      color: assetTokenVar(type),
      assets: list,
      boundCount: list.filter((asset) => boundOf(asset).length > 0).length,
    }
  })
})

/** tab 行：三个资产类型 + （有名册外绑定时）一条「名册外」。 */
const tabs = computed(() => {
  const list: Array<{
    key: LongProjectAssetType | typeof UNMATCHED_KEY
    label: string
    icon: Component
    color?: string
    boundCount: number
    total: number
  }> = groups.value.map((group) => ({
    key: group.type,
    label: group.label,
    icon: group.icon,
    color: group.color,
    boundCount: group.boundCount,
    total: group.assets.length,
  }))
  if (unmatchedBindings.value.length) {
    list.push({
      key: UNMATCHED_KEY,
      label: '名册外',
      icon: CircleHelp,
      color: '#f59e0b',
      boundCount: unmatchedBindings.value.length,
      total: unmatchedBindings.value.length,
    })
  }
  return list
})

const activeGroup = computed(() => groups.value.find((group) => group.type === activeTab.value))

/** 移除最后一条名册外绑定后，那条 tab 会消失 —— 把选中项收回到第一个分类。 */
watch(
  () => tabs.value.map((tab) => tab.key).join(','),
  () => {
    if (tabs.value.some((tab) => tab.key === activeTab.value)) return
    activeTab.value = tabs.value[0]?.key ?? 'character'
  },
)

/** 每次打开（或换镜）都落在「这一镜用过东西」的分类上：先看已绑的，其次看第一个有资产可选的。 */
watch(
  () => [props.modelValue, props.panel?.id] as const,
  ([visible]) => {
    if (!visible) return
    const preferred = groups.value.find((group) => group.boundCount > 0)
      ?? groups.value.find((group) => group.assets.length > 0)
      ?? groups.value[0]
    if (preferred) activeTab.value = preferred.type
  },
  { immediate: true },
)

/** 当前分类没匹配到、但别的分类有匹配时，给一句「去那边看」，避免以为搜索失效。 */
const otherMatchCount = computed(() => {
  if (!keyword.value.trim()) return 0
  return groups.value
    .filter((group) => group.type !== activeTab.value)
    .reduce((sum, group) => sum + group.assets.length, 0)
})

/** 缺图计数按「全部类型」算（tab 只影响列表展示，不影响这个总数）。 */
const missingImageCount = computed(() => groups.value.reduce(
  (sum, group) => sum + group.assets.filter((asset) => assetHasMissingImage(asset)).length,
  0,
))

function close() {
  emit('update:modelValue', false)
}

function save() {
  const panelId = props.panel?.id
  if (!panelId) return
  // 幂等兜底：同一「资产 + 状态」只留一条
  const seen = new Set<string>()
  const bindings = draftBindings.value.filter((binding) => {
    const key = bindingIdentityKey(binding)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  // 静音键只保留「当前没绑」的：重新勾上的已经从 muted 里删掉了
  const mutedKeys = [...muted.value].filter((key) => !seen.has(key))
  emit('save', { panelId, bindings, mutedKeys })
  close()
}
</script>

<style scoped>
/* Tailwind 的 line-clamp 依赖插件（本项目未装），两行截断直接写 CSS */
.script-preview {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  overflow: hidden;
}
.state-chip {
  display: inline-flex;
  align-items: center;
  border: 1px solid var(--border-subtle, rgba(148, 163, 184, 0.3));
  border-radius: 4px;
  padding: 0 0.375rem;
  font-size: 0.625rem;
  line-height: 1.25rem;
  color: var(--text-secondary, #64748b);
  transition: color 0.15s, border-color 0.15s, background 0.15s;
}
.state-chip:hover { border-color: rgba(34, 211, 238, 0.6); color: #0891b2; }
.state-chip--on {
  border-color: rgba(34, 211, 238, 0.6);
  background: rgba(34, 211, 238, 0.12);
  color: #0891b2;
}
.state-chip--missing { border-color: rgba(245, 158, 11, 0.55); }
/* 已从这一镜移除（静音）：虚线 + 删除线，点一下即恢复 */
.state-chip--muted { border-style: dashed; text-decoration: line-through; opacity: 0.7; }
html.dark .state-chip { color: #94a3b8; }
html.dark .state-chip:hover { color: #67e8f9; }
html.dark .state-chip--on { background: rgba(34, 211, 238, 0.16); color: #67e8f9; }
</style>
