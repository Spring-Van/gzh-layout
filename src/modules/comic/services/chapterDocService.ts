import type { ModelConfig } from '@comic/types'
import { llmService } from './llmService'
import { defaultTemplateContent, renderPromptTemplate } from './promptTemplateRegistry'

/**
 * 章节级 AI 文档服务：原文分析 / 漫画剧本两个管线环节的提示词拼装与执行。
 * 产物为可编辑 Markdown（LongProjectChapterDoc），不做结构化解析；
 * 作为后续环节（剧本 → 分镜 → 资产提取）的上下文输入。
 * 变量与输出协议统一由 promptTemplateRegistry 渲染引擎处理；
 * 模板里没写的变量不会进入提示词（无自动追加兜底）。
 */

/**
 * 组装"原文分析"提示词：模板（{{章节原文}}）+ 章节原文。
 * 未选/未配模板时用内置默认模板（与推荐模板同源，自带全部变量）。
 * 产物是《章节分析报告》，回答剧情层的问题，并给出可执行的改编策略：
 * - 事实层：章节概述 / 事件与时间线
 * - 判断层：剧情重点（冲突/高潮/反转/悬念/伏笔）
 * - 策略层：改编策略（开头钩子/结尾收束/爆点分布/压缩建议/敏感词替换表）
 * 不列人物、场景、道具清单，不做任何视觉设计——实体识别归资产提取，视觉定值归分镜。
 * 不写剧本正文：策略只决定「怎么讲」，真正的改写由剧本环节执行。
 */
export function buildAnalysisPrompt(templateContent: string, chapterContent: string): string {
  return renderPromptTemplate({
    type: 'analysis',
    content: templateContent.trim() || defaultTemplateContent('analysis'),
    values: { 章节原文: chapterContent },
  })
}

/**
 * 组装"剧本"提示词：模板（{{章节原文}} / {{原文分析}}）+ 章节原文 + 原文分析。
 * 未选/未配模板时用内置默认模板（与推荐模板同源，自带全部变量）。
 * 产物是「改编后的一行一段剧本」：先按原文分析的改编策略改写（可改「怎么讲」），
 * 再按语义切成一行一个语义单元（一行 = 一个画面），剧本页签按行成卡片供下游直接消费。
 * 改编边界：人物关系、事件结果、对白内容不动；不新增本章没有的人或事件，不删剧情点。
 */
export function buildScriptPrompt(templateContent: string, chapterContent: string, analysis?: string): string {
  return renderPromptTemplate({
    type: 'script',
    content: templateContent.trim() || defaultTemplateContent('script'),
    values: { 章节原文: chapterContent, 原文分析: analysis },
  })
}

/** 执行章节文档生成（原文分析 / 漫画剧本共用）：返回模型输出的 Markdown 全文。 */
export async function runChapterDoc(options: { model: ModelConfig; prompt: string }): Promise<string> {
  const result = await llmService.call({ modelConfig: options.model, userMessage: options.prompt })
  if (!result.success || !result.content) throw new Error(result.error || '模型没有返回内容')
  return result.content.trim()
}
