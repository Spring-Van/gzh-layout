import { describe, expect, it } from 'vitest'
import { clearRunningStageStatus, createGenerateStages } from '../../src/features/prompt-studio/types'

describe('clearRunningStageStatus', () => {
  it('把快照里残留的 running 改成 error，避免编辑器被永久锁死', () => {
    const stages = createGenerateStages()
    stages.status.report = 'done'
    stages.status.draft = 'running'
    stages.status.final = 'running'

    clearRunningStageStatus(stages)

    expect(stages.status).toEqual({
      report: 'done',
      directives: 'idle',
      draft: 'error',
      advice: 'idle',
      final: 'error',
    })
  })

  it('没有 running 时不动其他状态', () => {
    const stages = createGenerateStages()
    stages.status.report = 'done'
    stages.status.draft = 'error'
    clearRunningStageStatus(stages)
    expect(stages.status.report).toBe('done')
    expect(stages.status.draft).toBe('error')
    expect(stages.status.advice).toBe('idle')
  })
})
