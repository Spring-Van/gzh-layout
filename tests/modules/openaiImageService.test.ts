import { beforeEach, describe, expect, it, vi } from 'vitest';

const { proxy, fetchBase64 } = vi.hoisted(() => ({
  proxy: vi.fn(),
  fetchBase64: vi.fn(),
}));

vi.mock('@/api/comic', () => ({
  comicProxy: { proxy },
  comicImage: { fetchBase64 },
}));

import { openaiImageService } from '../../src/modules/comic/services/openaiImageService';

/**
 * Node 环境没有 FileReader，而 generateWithEdit 会把 Blob 转成 base64。
 * 这里给一个最小实现：读 Blob → dataURL（等价于浏览器行为）。
 */
class FakeFileReader {
  result: string | null = null;
  onloadend: (() => void) | null = null;
  onerror: ((error?: unknown) => void) | null = null;

  async readAsDataURL(blob: Blob): Promise<void> {
    const bytes = Buffer.from(await blob.arrayBuffer());
    this.result = `data:${blob.type};base64,${bytes.toString('base64')}`;
    this.onloadend?.();
  }
}

const OK_PROXY_RESPONSE = {
  status: 200,
  data: { data: [{ b64_json: 'generated-image' }] },
};

describe('openaiImageService — 参考图顺序完整性', () => {
  beforeEach(() => {
    proxy.mockReset();
    fetchBase64.mockReset();
    // 默认：主进程取图不可用（等价于不在 Electron 环境里）
    fetchBase64.mockResolvedValue({ success: false, error: '未注入' });
    vi.unstubAllGlobals();
    vi.stubGlobal('FileReader', FakeFileReader);
  });

  it('兼容模式按调用方数组原序发送全部参考图', async () => {
    proxy.mockResolvedValue(OK_PROXY_RESPONSE);

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['image-3', 'image-1', 'image-2'],
      baseUrl: 'https://example.com',
      extraParams: { compatibleMode: true },
    });

    expect(result.success).toBe(true);
    expect(proxy).toHaveBeenCalledTimes(1);
    const request = proxy.mock.calls[0][0];
    expect(JSON.parse(request.body).image).toEqual(['image-3', 'image-1', 'image-2']);
  });

  it('标准模式任一参考图转换失败时整体中止，避免跳图造成图号偏移', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 404,
      statusText: 'Not Found',
    }));

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['https://example.com/missing.png', 'https://example.com/second.png'],
      baseUrl: 'https://example.com',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('参考图 1 转换失败，已停止生成');
    expect(proxy).not.toHaveBeenCalled();
  });
});

describe('openaiImageService — 兼容模式下的参考图风险提示', () => {
  beforeEach(() => {
    proxy.mockReset();
    fetchBase64.mockReset();
    vi.unstubAllGlobals();
    vi.stubGlobal('FileReader', FakeFileReader);
    fetchBase64.mockResolvedValue({ success: false, error: '未注入' });
  });

  it('兼容模式带参考图成功时给软提示（网关可能静默忽略 image 字段）', async () => {
    proxy.mockResolvedValue(OK_PROXY_RESPONSE);

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['https://www.picgo.net/a.png', 'https://www.picgo.net/b.png'],
      baseUrl: 'https://example.com',
      extraParams: { compatibleMode: true },
    });

    expect(result.success).toBe(true);
    // 没有参考图就没有这个风险，别乱提示
    expect(result.warning).toContain('2 张参考图');
  });

  it('无参考图的纯文生图不带软提示', async () => {
    proxy.mockResolvedValue(OK_PROXY_RESPONSE);

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      baseUrl: 'https://example.com',
      extraParams: { compatibleMode: true },
    });

    expect(result.success).toBe(true);
    expect(result.warning).toBeUndefined();
  });

  it('网关拒绝 image 字段时翻译成人话，并保留原始信息', async () => {
    proxy.mockResolvedValue({
      status: 400,
      data: {
        error: {
          message: 'Unrecognized request argument supplied: image',
        },
      },
    });

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['https://www.picgo.net/a.png'],
      baseUrl: 'https://example.com',
      extraParams: { compatibleMode: true },
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('不接受参考图链接');
    // 排查时还得能看到网关原话
    expect(result.error).toContain('Unrecognized request argument supplied: image');
  });
});

describe('openaiImageService — 远端参考图走主进程取图', () => {
  beforeEach(() => {
    proxy.mockReset();
    fetchBase64.mockReset();
    vi.unstubAllGlobals();
    vi.stubGlobal('FileReader', FakeFileReader);
    proxy.mockResolvedValue(OK_PROXY_RESPONSE);
  });

  it('http(s) 参考图不经过渲染进程 fetch（CORS 会拦掉图床图片）', async () => {
    fetchBase64.mockResolvedValue({ success: true, base64: 'aGVsbG8=', mimetype: 'image/png' });
    const fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['https://www.picgo.net/2026/10/30/ref.png'],
      baseUrl: 'https://example.com',
    });

    expect(result.success).toBe(true);
    expect(fetchBase64).toHaveBeenCalledWith('https://www.picgo.net/2026/10/30/ref.png');
    expect(fetchStub).not.toHaveBeenCalled();
    // 主进程给的字节要原样进 multipart，不能被替换成空文件
    const request = proxy.mock.calls[0][0];
    expect(request.formData.files[0]).toMatchObject({ field: 'image[]', base64: 'aGVsbG8=' });
  });

  it('主进程取图失败时回落渲染进程 fetch，并在报错里点出来源', async () => {
    fetchBase64.mockResolvedValue({ success: false, error: 'HTTP 403' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: false,
      status: 403,
      statusText: 'Forbidden',
    }));

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: ['https://cdn.example.com/ref.png'],
      baseUrl: 'https://example.com',
    });

    expect(result.success).toBe(false);
    expect(result.error).toContain('参考图 1 转换失败，已停止生成');
    expect(result.error).toContain('403');
    // 只报一句 "Failed to fetch" 等于没线索，必须带上是哪张图（host）
    expect(result.error).toContain('cdn.example.com');
  });

  it('dataURL 参考图完全不走网络', async () => {
    const fetchStub = vi.fn();
    vi.stubGlobal('fetch', fetchStub);
    const dataUrl = `data:image/png;base64,${Buffer.from('hi').toString('base64')}`;

    const result = await openaiImageService.generate('test-key', {
      model: 'gpt-image-2',
      prompt: '测试画面',
      images: [dataUrl],
      baseUrl: 'https://example.com',
    });

    expect(result.success).toBe(true);
    expect(fetchStub).not.toHaveBeenCalled();
    expect(fetchBase64).not.toHaveBeenCalled();
    expect(proxy.mock.calls[0][0].formData.files[0].base64).toBe('aGk=');
  });
});
