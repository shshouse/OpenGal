import type { TTSAdapter } from './types'
import { GptSovitsAdapter } from './gptSovitsAdapter'
import { GenieAdapter } from './genieAdapter'
import { CloudOpenAITTSAdapter } from './cloudOpenaiAdapter'

const gptSovitsAdapter = new GptSovitsAdapter()
const genieAdapter = new GenieAdapter()
const cloudOpenaiAdapter = new CloudOpenAITTSAdapter()

const adapters = new Map<string, TTSAdapter>([
  [gptSovitsAdapter.provider, gptSovitsAdapter],
  [genieAdapter.provider, genieAdapter],
  [cloudOpenaiAdapter.provider, cloudOpenaiAdapter],
])

export function chooseTTSAdapter(provider?: string): TTSAdapter {
  return adapters.get(provider ?? '') ?? gptSovitsAdapter
}

export function resetAllTTSAdapters(): void {
  for (const adapter of adapters.values()) adapter.reset()
}
