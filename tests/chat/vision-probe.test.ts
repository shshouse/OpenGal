import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => true,
      toDataURL: () => '',
    }),
  },
}))

import {
  classifyProbeResult,
  probeVision,
  shouldAutoProbeVision,
  visionCheckKey,
} from '../../src/main/services/llm/visionProbe'

describe('主模型识图能力判定', () => {
  it('回复包含红或 red 时判定支持', () => {
    expect(classifyProbeResult({ ok: true, reply: '红色' })).toBe('yes')
    expect(classifyProbeResult({ ok: true, reply: 'Red.' })).toBe('yes')
    expect(classifyProbeResult({ ok: true, reply: '这是纯红的方块' })).toBe('yes')
  })

  it('非空但未识别出红色时判定不支持', () => {
    expect(classifyProbeResult({ ok: true, reply: '蓝色' })).toBe('no')
    expect(classifyProbeResult({ ok: true, reply: '我无法查看图片' })).toBe('no')
  })

  it('HTTP 400/415/422 或视觉相关报错判定不支持', () => {
    expect(classifyProbeResult({ ok: false, status: 400, message: 'invalid content type' })).toBe('no')
    expect(classifyProbeResult({ ok: false, status: 415, message: 'unsupported media' })).toBe('no')
    expect(classifyProbeResult({ ok: false, status: 422, message: 'unprocessable' })).toBe('no')
    expect(classifyProbeResult({ ok: false, status: 404, message: 'model does not support vision' })).toBe('no')
    expect(classifyProbeResult({ ok: false, message: '该模型不支持图片输入' })).toBe('no')
  })

  it('网络超时、鉴权、限流与服务端异常保持 unknown', () => {
    expect(classifyProbeResult({ ok: false, isNetworkOrTimeout: true })).toBe('unknown')
    expect(classifyProbeResult({ ok: false, status: 401, message: 'unauthorized' })).toBe('unknown')
    expect(classifyProbeResult({ ok: false, status: 403, message: 'forbidden' })).toBe('unknown')
    expect(classifyProbeResult({ ok: false, status: 429, message: 'rate limit' })).toBe('unknown')
    expect(classifyProbeResult({ ok: false, status: 500, message: 'internal error' })).toBe('unknown')
    expect(classifyProbeResult({ ok: false, status: 503, message: 'unavailable' })).toBe('unknown')
    expect(classifyProbeResult({ ok: true, reply: '   ' })).toBe('unknown')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('带 thinking 参数收到 HTTP 400 时自动去掉 thinking 重试，不再把支持识图的 DeepSeek 模型误判为 no', async () => {
    const bodies: Array<Record<string, unknown>> = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL, init?: RequestInit) => {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
        bodies.push(parsed)
        if ('thinking' in parsed) {
          return new Response(JSON.stringify({ error: { message: 'unknown parameter: thinking' } }), {
            status: 400,
          })
        }
        return new Response(
          JSON.stringify({ choices: [{ message: { content: '红色' } }] }),
          { status: 200 },
        )
      }),
    )

    const res = await probeVision({
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
    })
    expect(res).toBe('yes')
    expect(bodies).toHaveLength(2)
    expect(bodies[0]?.thinking).toEqual({ type: 'disabled' })
    expect('thinking' in (bodies[1] ?? {})).toBe(false)
  })

  it('shouldAutoProbeVision 对未探测配置返回 true，对已探测或手动指定 manual 的配置返回 false', () => {
    const base = {
      baseURL: 'https://api.deepseek.com',
      apiKey: 'sk-test',
      modelName: 'deepseek-flash',
    }
    expect(shouldAutoProbeVision(base)).toBe(true)
    expect(shouldAutoProbeVision({ ...base, multimodal: false, multimodalSource: 'auto' })).toBe(true)
    expect(shouldAutoProbeVision({ ...base, multimodal: false, multimodalSource: 'manual' })).toBe(false)
    expect(shouldAutoProbeVision({ ...base, visionCheckedFor: visionCheckKey(base) })).toBe(false)
    expect(shouldAutoProbeVision({ ...base, apiKey: '' })).toBe(false)
  })
})
