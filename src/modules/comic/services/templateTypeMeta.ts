import type { TemplateType } from '@comic/types'

/**
 * 提示词模板类型元数据（单一事实来源）。
 *
 * 类型的**顺序、显示名、所属模块、说明**只在这里定义，
 * 设置页里的三处展示全部由此派生：
 *   1. 左栏筛选下拉（按模块 optgroup 分组）
 *   2. 模板编辑器的「模板类型」下拉（同分组、同顺序）
 *   3. 左栏列表行尾的类型短标（一眼看出是哪个模块的模板）
 *
 * 新增模板类型时：改 `TemplateType` 联合类型 + 本文件的数组，两处即可。
 * 若忘了加，`tests/features/templateTypeMeta.test.ts` 会直接报错。
 */

/** 模板所属模块：决定设置页里的分组与先后顺序。 */
export type TemplateModuleKey = 'long-story' | 'shared' | 'single-project'

export interface TemplateModuleMeta {
  key: TemplateModuleKey
  label: string
  /** 分组定位说明，用于提示「这个模块是干什么的」 */
  desc: string
}

/** 顺序即分组顺序：先漫画工作台（主业务），再公用，最后单篇项目。 */
export const TEMPLATE_MODULES: TemplateModuleMeta[] = [
  { key: 'long-story', label: '漫画工作台', desc: '长篇故事的创作流水线' },
  { key: 'shared', label: '公用', desc: '长篇与单篇都会用到的模板' },
  { key: 'single-project', label: '单篇项目', desc: '单篇漫画项目的创作环节' },
]

export interface TemplateTypeMeta {
  type: TemplateType
  /** 完整显示名：下拉选项、筛选选项、编辑器标题 */
  label: string
  /** 列表行里的极短标记：太长会把模板名挤掉 */
  shortLabel: string
  module: TemplateModuleKey
  /** 类型说明：编辑器里显示在类型下拉下方 */
  hint: string
}

/**
 * 顺序即业务顺序。
 * 漫画工作台七项严格按流水线上下游排列：原文 → 剧本 → 资产提取 → 资产绘画 → 分镜 → 画面描述（逐镜 / 整章）。
 */
export const TEMPLATE_TYPE_META: TemplateTypeMeta[] = [
  {
    type: 'analysis',
    label: '原文分析模板',
    shortLabel: '原文分析',
    module: 'long-story',
    hint: '通读章节原文，结构化输出人物、事件、时间线等分析结果。',
  },
  {
    type: 'script',
    label: '漫画剧本模板',
    shortLabel: '漫画剧本',
    module: 'long-story',
    hint: '把章节原文按语义完整性切成一行一个语义单元：只调整分段，不改写、不删减、不补写、不调序，输出一行一段的纯文本（后续按行分镜）。',
  },
  {
    type: 'extract',
    label: '资产提取模板',
    shortLabel: '资产提取',
    module: 'long-story',
    hint: '从章节原文中提取人物、场景、道具等可复用资产。',
  },
  {
    type: 'asset-prompt',
    label: '资产绘画提示词模板',
    shortLabel: '资产绘画',
    module: 'long-story',
    hint: '为资产视觉状态批量生成可直接生图的绘画提示词。',
  },
  {
    type: 'storyboard',
    label: '分镜模板',
    shortLabel: '分镜',
    module: 'long-story',
    hint: '将章节拆分为可绘制的分镜序列。',
  },
  {
    type: 'panel-cast',
    label: '分镜资产绑定模板',
    shortLabel: '资产绑定',
    module: 'long-story',
    hint: '拿已确认的本章资产（含视觉状态）去判定每一镜画面里到底出现了哪些资产、各处于哪个状态；输出 JSON 供程序落绑定。',
  },
  {
    type: 'panel-prompt',
    label: '分镜画面描述模板',
    shortLabel: '画面描述',
    module: 'long-story',
    hint: '逐镜生成可直接生图的画面描述（一次只写一镜）。',
  },
  {
    type: 'panel-prompt-chapter',
    label: '分镜画面描述模板（整章一次生成）',
    shortLabel: '画面描述·整章',
    module: 'long-story',
    hint: '一次把本章全部分镜交给模型，按 ## 分镜 N 分段输出各镜画面描述。',
  },
  {
    type: 'style',
    label: '风格模板',
    shortLabel: '绘画风格',
    module: 'shared',
    hint: '定义画风与视觉风格描述，生图时作为风格上下文注入。',
  },
  {
    type: 'story',
    label: '故事模板',
    shortLabel: '故事',
    module: 'single-project',
    hint: '用于单篇故事的创作与改编。',
  },
]

const META_BY_TYPE = new Map<TemplateType, TemplateTypeMeta>(TEMPLATE_TYPE_META.map(meta => [meta.type, meta]))

export function templateTypeMeta(type: TemplateType): TemplateTypeMeta | undefined {
  return META_BY_TYPE.get(type)
}

/** 完整显示名：查不到时回落为原始 type，避免界面出现空白。 */
export function templateTypeLabel(type: TemplateType): string {
  return META_BY_TYPE.get(type)?.label ?? type
}

/** 列表行短标：查不到时回落为原始 type。 */
export function templateTypeShortLabel(type: TemplateType): string {
  return META_BY_TYPE.get(type)?.shortLabel ?? type
}

export function templateModuleLabel(key: TemplateModuleKey): string {
  return TEMPLATE_MODULES.find(module => module.key === key)?.label ?? key
}

export interface TemplateTypeGroup {
  key: TemplateModuleKey
  label: string
  desc: string
  items: TemplateTypeMeta[]
}

/** 按模块分组（组内保持 TEMPLATE_TYPE_META 的顺序），供下拉 optgroup 使用。 */
export function templateTypeGroups(): TemplateTypeGroup[] {
  return TEMPLATE_MODULES.map(module => ({
    key: module.key,
    label: module.label,
    desc: module.desc,
    items: TEMPLATE_TYPE_META.filter(meta => meta.module === module.key),
  })).filter(group => group.items.length > 0)
}
