import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: () => ({
      isEmpty: () => true,
      toDataURL: () => '',
    }),
  },
}))

import { classifyProbeResult } from '../../src/main/services/llm/visionProbe'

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
})
