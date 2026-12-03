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
 * 漫画工作台六项严格按流水线上下游排列：原文 → 剧本 → 资产提取 → 资产绘画 → 画面描述（逐镜 / 整章）。
 * （「分镜」不再由模型生成：剧本一行 = 一页，由 storyboardSync 纯数据派生。）
 */
export const TEMPLATE_TYPE_META: TemplateTypeMeta[] = [
  {
    type: 'analysis',
    label: '原文分析模板',
    shortLabel: '原文分析',
    module: 'long-story',
    hint: '通读章节原文，输出剧情分析（章节概述／事件与时间线／剧情重点）与可直接执行的改编策略（开头钩子／结尾收束／爆点分布／压缩建议／敏感词替换表）。',
  },
  {
    type: 'script',
    label: '漫画剧本模板',
    shortLabel: '漫画剧本',
    module: 'long-story',
    hint: '先按原文分析的改编策略改写（开头切入点／叙事顺序／措辞／敏感词替换），再按语义完整性切成一行一个语义单元；改编必须贴合原文意思，人物关系、事件结果与对白内容不动。',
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
    hint: '一次把本章全部分镜交给模型，整章输出同一个 JSON 代码块（{"分镜":[…]}），每镜含分镜序号、画面描述与出场资产。',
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
