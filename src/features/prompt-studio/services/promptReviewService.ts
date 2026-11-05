/** 评分闭环的不可变上下文、直接正文优化与中断恢复。 */
import type { ModelConfig } from '@/modules/comic/types'
import { DEFAULT_RULES } from '../rules'
import type { PromptReview, PromptReviewContext, PromptReviewRound, PromptRuleSettings } from '../types'
import { applyAdvice, type PromptRuleResult } from './promptStudioService'

/** 只冻结本轮实际使用的规则和模型身份，不把凭据写入会话。 */
export function createReviewContext(model: ModelConfig, rules: PromptRuleSettings): PromptReviewContext {
  const { id, name, model: modelName, baseUrl, apiFormat, bypassProxy, openaiExtraParams } = model
  return {
    model: { id, name, model: modelName, baseUrl, apiFormat, bypassProxy, openaiExtraParams },
    rules: { system: rules.system, review: rules.review, apply: rules.apply },
    createdAt: Date.now(),
  }
}

/** 冻结身份与采样配置，凭据仍从当前全局配置取得，允许更新失效的 Key 后重试。 */
export function resolveReviewModel(context: PromptReviewContext, models: ModelConfig[]): ModelConfig | null {
  const configured = models.find(model => model.id === context.model.id)
  return configured ? {
    ...configured, ...context.model,
    apiFormat: context.model.apiFormat ?? 'openai',
    bypassProxy: context.model.bypassProxy ?? false,
    openaiExtraParams: context.model.openaiExtraParams,
  } : null
}

/** 本轮评分与应用建议只读冻结字段，其余阶段规则不会参与调用。 */
export function reviewSettings(context: PromptReviewContext): PromptRuleSettings {
  return { ...DEFAULT_RULES, ...context.rules }
}

/** 直接基于被评分的最终正文生成候选稿，不经过需求报告或初稿阶段。 */
export async function generateReviewCandidate(
  model: ModelConfig,
  source: string,
  review: PromptReview,
  context: PromptReviewContext,
): Promise<PromptRuleResult<string>> {
  const advice = [
    review.advice,
    ...review.items.filter(item => item.score < item.max && item.comment)
      .map(item => `${item.label}（${item.score}/${item.max}）：${item.comment}`),
    ...review.issues.map(issue => `${issue.message}${issue.fix ? `；改法：${issue.fix}` : ''}`),
  ].filter(Boolean)
  return applyAdvice(model, source, advice, reviewSettings(context), undefined, {
    feedback: '这里的原文是当前最终提示词。只修复评审问题，保留原始目标、硬性约束、变量名和有效内容，不臆造新的需求。只输出完整候选提示词正文，不输出评分、解释或代码围栏。',
  })
}

/** 页面刷新或离开后不自动重发请求；候选稿已生成时仅需重试评分。 */
export function restoreReviewRounds(rounds: PromptReviewRound[] = []): PromptReviewRound[] {
  return rounds.map(round => {
    if (round.status !== 'generating' && round.status !== 'reviewing') return round
    return {
      ...round,
      status: 'interrupted',
      error: round.candidateContent
        ? '上次复评已中断，候选稿已保留，可仅重试评分。'
        : '上次生成已中断，原稿与原评分已保留，可重新生成候选稿。',
      updatedAt: Date.now(),
    }
  })
}
