import { beforeEach, describe, expect, it, vi } from 'vitest'

const { fetchMock } = vi.hoisted(() => ({ fetchMock: vi.fn() }))

vi.mock('../../src/modules/comic/services/httpTransport', () => ({ transportFetch: fetchMock }))

import { duomiService } from '../../src/modules/comic/services/duomiService'

const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

describe('duomiService', () => {
  beforeEach(() => fetchMock.mockReset())

  it('baseUrl 已填到 /v1 时不再重复拼版本段', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'task-1' }))

    const result = await duomiService.createTask('test-key', {
      model: 'gpt-image-2',
      prompt: '一只猫',
      size: '3:4',
      baseUrl: 'https://duomiapi.com/v1',
    })

    expect(result).toEqual({ taskId: 'task-1' })
    expect(fetchMock.mock.calls[0][0]).toBe('https://duomiapi.com/v1/images/generations?async=true')
  })

  it('baseUrl 粘贴整段接口地址时同样归一', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'task-2' }))

    await duomiService.createTask('test-key', {
      model: 'gpt-image-2',
      prompt: '一只猫',
      baseUrl: 'https://duomiapi.com/v1/images/generations',
    })

    expect(fetchMock.mock.calls[0][0]).toBe('https://duomiapi.com/v1/images/generations?async=true')
  })

  it('按文档组装请求体：参考图走数组、quality 只发合法枚举', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'task-3' }))

    await duomiService.createTask('test-key', {
      model: 'gpt-image-2.5-sunburst',
      prompt: '同一角色，夜景',
      size: '2:3',
      image: ['data:image/png;base64,abc', 'https://cdn.example.com/ref.png'],
      quality: 'high',
      baseUrl: 'https://duomiapi.com',
    })

    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe('https://duomiapi.com/v1/images/generations?async=true')
    expect((init as RequestInit).headers).toMatchObject({
      'Content-Type': 'application/json',
      Authorization: 'test-key',
    })
    expect(JSON.parse((init as RequestInit).body as string)).toEqual({
      model: 'gpt-image-2.5-sunburst',
      prompt: '同一角色，夜景',
      size: '2:3',
      image: ['data:image/png;base64,abc', 'https://cdn.example.com/ref.png'],
      quality: 'high',
    })
  })

  it('界面填的 auto 不发给服务端（文档 quality 只接受 low/medium/high）', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ id: 'task-4' }))

    await duomiService.createTask('test-key', {
      model: 'gpt-image-2',
      prompt: 'x',
      quality: 'auto',
    })

    const body = JSON.parse((fetchMock.mock.calls[0][1] as RequestInit).body as string)
    expect('quality' in body).toBe(false)
  })

  it('兼容网关把任务 id 包在 data 里', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ code: 0, msg: 'ok', data: { id: 'task-env' } }))

    const result = await duomiService.createTask('test-key', { model: 'gpt-image-2', prompt: 'x' })

    expect(result.taskId).toBe('task-env')
  })

  it('HTTP 200 但 code 非 0 时抛出网关给的 msg', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({ code: 403, msg: '请求密钥KEY不正确！', data: null }))

    await expect(
      duomiService.createTask('bad-key', { model: 'gpt-image-2', prompt: 'x' }),
    ).rejects.toThrow('请求密钥KEY不正确！')
  })

  it('查询任务：解析 data.images 与 progress', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      id: 'task-5',
      state: 'succeeded',
      progress: 100,
      data: { images: [{ url: 'https://cdn.example.com/out.png', file_name: 'output.png' }], description: '' },
    }))

    const result = await duomiService.queryTask('test-key', 'task-5', 'https://duomiapi.com/v1')

    expect(fetchMock.mock.calls[0][0]).toBe('https://duomiapi.com/v1/tasks/task-5')
    expect(result).toMatchObject({
      taskId: 'task-5',
      state: 'succeeded',
      imageUrl: 'https://cdn.example.com/out.png',
      fileName: 'output.png',
      progress: 100,
      error: undefined,
    })
  })

  it('查询任务：兼容外层 data 包装，并把失败原因带出来', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      code: 0,
      data: { id: 'task-6', state: 'error', progress: 60, data: { images: [], description: '内容不符合规范' } },
    }))

    const result = await duomiService.queryTask('test-key', 'task-6')

    expect(result.state).toBe('error')
    expect(result.error).toBe('内容不符合规范')
  })

  it('网关回 HTML 404 时报错要带上实际请求地址', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html><body>404 Not Found</body></html>', { status: 404 }))

    await expect(
      duomiService.createTask('test-key', { model: 'gpt-image-2', prompt: 'x', baseUrl: 'https://duomiapi.com' }),
    ).rejects.toThrow(/HTTP 404.*images\/generations/)
  })

  it('校验类 400 是 OpenAI 风格 {error:{message}}，要把原因带出来', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      error: {
        code: 'invalid_request',
        message: 'size must be widthxheight (e.g. 1024x1024) or one of: 1:1, 3:2, 2:3, auto',
        type: 'invalid_request_error',
      },
    }, 400))

    await expect(
      duomiService.createTask('test-key', { model: 'gpt-image-2', prompt: 'x', size: '4K' }),
    ).rejects.toThrow(/size must be widthxheight/)
  })

  it('fail_to_submit_task 转成人话（请求体超 64KB）', async () => {
    fetchMock.mockResolvedValueOnce(jsonResponse({
      error: { code: 'invalid_request', message: 'fail_to_submit_task', type: 'invalid_request_error' },
    }, 400))

    await expect(
      duomiService.createTask('test-key', { model: 'gpt-image-2', prompt: 'x' }),
    ).rejects.toThrow(/64KB/)
  })
})
