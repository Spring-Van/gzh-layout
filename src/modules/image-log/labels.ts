/** 绘图日志的展示文案：页面筛选与详情弹窗共用 */
import type { ImageRequestSource, ImageRequestStatus } from './types'

export const SOURCE_LABELS: Record<ImageRequestSource, string> = {
  'image-studio': '生图工作台',
  'comic-asset': '漫画资产',
  'comic-cover': '封面',
  'comic-storyboard': '分镜',
  'comic-page': '短篇页面',
  'comic-resume': '任务恢复',
  unknown: '未知来源',
}

export const API_SOURCE_LABELS: Record<string, string> = {
  grsai: 'grsai',
  duomi: 'duomi',
  openai: 'OpenAI',
  agnes: 'Agnes',
}

export const STATUS_LABELS: Record<ImageRequestStatus, string> = {
  running: '进行中',
  success: '成功',
  failed: '失败',
  cancelled: '已取消',
}

/** 状态徽标配色（Tailwind 类名） */
export const STATUS_CLASSES: Record<ImageRequestStatus, string> = {
  running: 'bg-sky-500/10 text-sky-600 dark:text-sky-400',
  success: 'bg-teal-500/10 text-teal-600 dark:text-teal-400',
  failed: 'bg-red-500/10 text-red-600 dark:text-red-400',
  cancelled: 'bg-black/5 text-text-muted',
}
