import { beforeEach, describe, expect, it, vi } from 'vitest'

/**
 * 回归防护：duomi 只回一张图，`generateWithDuomiModel` 曾经只填 `imageUrl`、不填 `imageUrls`，
 * 而生图工作台（`useImageStudioStore.generate`）判的是 `imageUrls` → 后台明明生成成功，
 * 界面却提示「生成失败」（2026-10-29 用户实报）。
 */

const createTaskMock = vi.fn()
const waitForCompletionMock = vi.fn()

vi.mock('../../src/modules/comic/services/duomiService', () => ({
  duomiService: {
    createTask: (...args: unknown[]) => createTaskMock(...args),
    waitForCompletion: (...args: unknown[]) => waitForCompletionMock(...args),
  },
}))
vi.mock('../../src/modules/comic/services/grsaiService', () => ({ grsaiService: {} }))
vi.mock('../../src/modules/comic/services/openaiImageService', () => ({ openaiImageService: {} }))
vi.mock('../../src/modules/comic/services/agnesImageService', () => ({ agnesImageService: {} }))
vi.mock('../../src/shared/image/imageUrl', () => ({
  resolveModelInputImages: async (sources: string[]) => sources,
}))

const { imageGenerationService } = await import('../../src/modules/comic/services/imageGenerationService')

const modelConfig = {
  id: 'm1',
  name: 'duomi',
  model: 'gpt-image-2.5-sunburst',
  apiSource: 'duomi',
  apiKey: 'k',
  baseUrl: 'https://duomiapi.com',
} as never

describe('generateWithDuomiModel', () => {
  beforeEach(() => {
    createTaskMock.mockReset()
    waitForCompletionMock.mockReset()
  })

  it('任务成功时必须同时给出 imageUrls（生图工作台按它判成功）', async () => {
    createTaskMock.mockResolvedValue({ taskId: 't1' })
    waitForCompletionMock.mockResolvedValue({ taskId: 't1', state: 'succeeded', imageUrl: 'https://cdn/x.png' })

    const result = await imageGenerationService.generateWithDuomiModel(modelConfig, '猫', [], '1:1', 'high')

    expect(result.success).toBe(true)
    expect(result.imageUrl).toBe('https://cdn/x.png')
    expect(result.imageUrls).toEqual(['https://cdn/x.png'])
  })

  it('任务成功但没取到图片地址时，要报出真实原因而不是笼统的「生成失败」', async () => {
    createTaskMock.mockResolvedValue({ taskId: 't1' })
    waitForCompletionMock.mockResolvedValue({ taskId: 't1', state: 'succeeded' })

    const result = await imageGenerationService.generateWithDuomiModel(modelConfig, '猫', [], '1:1', '')

    expect(result.success).toBe(false)
    expect(result.error).toMatch(/未取到图片地址/)
  })

  it('任务失败时透传上游给的失败原因', async () => {
    createTaskMock.mockResolvedValue({ taskId: 't1' })
    waitForCompletionMock.mockResolvedValue({ taskId: 't1', state: 'error', error: '内容审核未通过' })

    const result = await imageGenerationService.generateWithDuomiModel(modelConfig, '猫', [], '1:1', '')

    expect(result.success).toBe(false)
    expect(result.error).toBe('内容审核未通过')
  })
})
