import { describe, expect, it } from 'vitest'

import { buildApiUrl } from '../../src/modules/comic/services/apiUrl'

describe('buildApiUrl', () => {
  it('站点根原样拼接', () => {
    expect(buildApiUrl('https://duomiapi.com', '/v1/images/generations')).toBe(
      'https://duomiapi.com/v1/images/generations',
    )
  })

  it('baseUrl 只填到版本段时不重复拼 /v1', () => {
    expect(buildApiUrl('https://duomiapi.com/v1', '/v1/images/generations')).toBe(
      'https://duomiapi.com/v1/images/generations',
    )
    expect(buildApiUrl('https://duomiapi.com/v1/', '/v1/tasks/abc')).toBe(
      'https://duomiapi.com/v1/tasks/abc',
    )
  })

  it('粘贴整段接口地址时取出站点根', () => {
    expect(buildApiUrl('https://duomiapi.com/v1/images/generations', '/v1/tasks/abc')).toBe(
      'https://duomiapi.com/v1/tasks/abc',
    )
    expect(buildApiUrl('https://api.example.com/v1/images/edits', '/v1/images/generations')).toBe(
      'https://api.example.com/v1/images/generations',
    )
  })

  it('保留反代路径前缀，只归一版本段', () => {
    expect(buildApiUrl('https://host/openai/v1', '/v1/images/generations')).toBe(
      'https://host/openai/v1/images/generations',
    )
  })

  it('未填 baseUrl 时用兜底地址；兜底也没有就返回纯路径', () => {
    expect(buildApiUrl('', '/v1/api/generate', 'https://grsai.dakka.com.cn')).toBe(
      'https://grsai.dakka.com.cn/v1/api/generate',
    )
    expect(buildApiUrl(undefined, '/v1/images/generations')).toBe('/v1/images/generations')
  })
})
