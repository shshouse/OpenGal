import * as React from 'react'
import { Plus, Trash2, Pencil, Box, ChevronRight, ChevronDown, X, Eye, EyeOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { AppConfig, LLMProvider, LLMPreset } from '@shared/types'
import { getErrorMessage } from '@shared/app/errors'

interface ModelSettingsProps {
  config: AppConfig | null
  onSave: (next: Partial<AppConfig>) => Promise<void>
}

interface ProviderTemplate {
  key: string
  label: string
  defaultBaseURL: string
  exampleModel: string
}

// OpenAI 兼容服务商模板（添加自定义模型时选择）
const PROVIDER_TEMPLATES: ProviderTemplate[] = [
  { key: 'deepseek', label: 'DeepSeek', defaultBaseURL: 'https://api.deepseek.com', exampleModel: 'deepseek-chat' },
  { key: 'openai', label: 'OpenAI', defaultBaseURL: 'https://api.openai.com/v1', exampleModel: 'gpt-4o' },
  { key: 'moonshot', label: 'Moonshot', defaultBaseURL: 'https://api.moonshot.cn/v1', exampleModel: 'moonshot-v1-8k' },
  { key: 'zhipu', label: 'Bigmodel', defaultBaseURL: 'https://open.bigmodel.cn/api/paas/v4', exampleModel: 'glm-4-flash' },
  { key: 'siliconflow', label: '硅基流动', defaultBaseURL: 'https://api.siliconflow.cn/v1', exampleModel: 'deepseek-ai/DeepSeek-V3' },
  { key: 'openrouter', label: 'OpenRouter', defaultBaseURL: 'https://openrouter.ai/api/v1', exampleModel: 'openai/gpt-4o' },
]

// 内置模型：开箱即用（与 config.llm 同构，首次进入时自动写入）
const BUILTIN_MODEL: LLMPreset = {
  id: 'builtin_deepseek_v41_flash',
  label: 'DeepSeek-V4.1-Flash',
  provider: 'openai',
  baseURL: 'https://api.deepseek.com',
  apiKey: '',
  modelName: 'deepseek-v4.1-flash-expires-on-0910',
  maxTokens: 4096,
  contextWindow: 131072,
  multimodal: true,
}

const BUILTIN_MODEL_1M: LLMPreset = {
  id: 'builtin_kimi_k3',
  label: 'Kimi K3（1M 上下文）',
  provider: 'openai',
  baseURL: 'https://api.moonshot.cn/v1',
  apiKey: '',
  modelName: 'kimi-k3',
  maxTokens: 8192,
  contextWindow: 1048576,
  multimodal: true,
}

const BUILTIN_MODELS = [BUILTIN_MODEL, BUILTIN_MODEL_1M]

function providerLabel(baseURL: string): string {
  const host = baseURL.replace(/^https?:\/\//, '').split('/')[0]
  const hit = PROVIDER_TEMPLATES.find((t) => host === t.defaultBaseURL.replace(/^https?:\/\//, '').split('/')[0])
  return hit ? hit.label : host || '自定义'
}

function newPresetId(): string {
  return `preset_${crypto.randomUUID()}`
}

function Toggle({ on, onClick, title }: { on: boolean; onClick: () => void; title: string }): React.ReactElement {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      className={`relative h-5 w-9 shrink-0 rounded-full border transition-colors ${
        on ? 'border-primary bg-primary' : 'border-input bg-secondary hover:bg-accent'
      }`}
    >
      <span
        className={`absolute top-[1px] size-4 rounded-full shadow transition-all ${
          on ? 'left-[17px] bg-primary-foreground' : 'left-[1px] bg-foreground'
        }`}
      />
    </button>
  )
}

const CONTEXT_PRESETS = ['128000', '256000', '512000', '1000000']
const OUTPUT_PRESETS = ['4096', '16384', '32768', '128000']

interface ModelForm {
  provider: LLMProvider
  baseURL: string
  apiKey: string
  modelName: string
  maxTokens: string
  contextWindow: string
  multimodalMode: 'auto' | 'yes' | 'no'
  thinking: 'auto' | 'on' | 'off'
  thinkingBudget: string
}

const EMPTY_FORM: ModelForm = {
  provider: 'openai',
  baseURL: '',
  apiKey: '',
  modelName: '',
  maxTokens: '4096',
  contextWindow: '131072',
  multimodalMode: 'auto',
  thinking: 'auto',
  thinkingBudget: '1024',
}

export function ModelSettings({ config, onSave }: ModelSettingsProps) {
  const [presets, setPresets] = React.useState<LLMPreset[]>([])
  const [activePresetId, setActivePresetId] = React.useState<string | null>(null)
  // null=列表视图；'new'=选服务商/新建；'custom'=自定义表单；其他=预设 id（编辑）
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [pickedTemplate, setPickedTemplate] = React.useState<ProviderTemplate | null>(null)
  const [form, setForm] = React.useState<ModelForm>({ ...EMPTY_FORM })
  const [showAdvanced, setShowAdvanced] = React.useState(false)
  const [showKey, setShowKey] = React.useState(false)
  const [modelOptions, setModelOptions] = React.useState<string[]>([])
  const [loadingModels, setLoadingModels] = React.useState(false)
  const [modelFetchError, setModelFetchError] = React.useState<string | null>(null)
  const [saving, setSaving] = React.useState(false)
  const [status, setStatus] = React.useState<string | null>(null)
  const [probingVision, setProbingVision] = React.useState(false)
  const [visionHint, setVisionHint] = React.useState<string | null>(null)
  const [builtinExpanded, setBuiltinExpanded] = React.useState(false)
  const [customExpanded, setCustomExpanded] = React.useState(true)

  React.useEffect(() => {
    if (!config) return
    let list = config.llmPresets ?? []
    // 首次使用：内置模型尚未入列时注入（不含 key，用户在编辑时填）
    for (const builtin of BUILTIN_MODELS) {
      if (!list.some((p) => p.id === builtin.id)) list = [builtin, ...list]
    }
    setPresets(list)
    const cur = config.llm
    const match = list.find(
      (p) =>
        p.baseURL === cur.baseURL &&
        p.modelName === cur.modelName &&
        (p.apiKey || '') === (cur.apiKey || ''),
    )
    setActivePresetId(match?.id ?? null)
  }, [config])

  function startNew(): void {
    setPickedTemplate(null)
    setForm({ ...EMPTY_FORM })
    setEditingId('new')
    setModelOptions([])
    setModelFetchError(null)
    setStatus(null)
    setShowKey(false)
  }

  function startEdit(p: LLMPreset): void {
    setPickedTemplate(null)
    setForm({
      provider: p.provider ?? 'openai',
      baseURL: p.baseURL,
      apiKey: p.apiKey,
      modelName: p.modelName,
      maxTokens: String(p.maxTokens ?? 4096),
      contextWindow: String(p.contextWindow ?? 131072),
      multimodalMode: p.multimodalSource === 'manual' ? (p.multimodal ? 'yes' : 'no') : 'auto',
      thinking: p.thinking === undefined ? 'auto' : p.thinking ? 'on' : 'off',
      thinkingBudget: String(p.thinkingBudget ?? 1024),
    })
    setEditingId(p.id)
    setModelOptions([])
    setModelFetchError(null)
    setStatus(null)
    setShowKey(false)
  }

  async function fetchModels(baseURL: string, apiKey: string): Promise<void> {
    if (!baseURL.trim()) return
    setLoadingModels(true)
    setModelFetchError(null)
    try {
      const res = await window.opengal.llm.listModels(baseURL.trim(), apiKey.trim())
      if (res.success && Array.isArray(res.data)) {
        setModelOptions(res.data)
      } else {
        setModelFetchError(res.error || '拉取失败')
      }
    } catch (e) {
      setModelFetchError(getErrorMessage(e))
    } finally {
      setLoadingModels(false)
    }
  }

  function buildLLM(): AppConfig['llm'] {
    const cleanBase = form.baseURL.trim()
    const cleanModel = form.modelName.trim()
    const targetKey = `${cleanBase}|${cleanModel}`
    const prev = editingId ? presets.find((item) => item.id === editingId) : undefined
    const preserveAutoProbe =
      form.multimodalMode === 'auto' &&
      prev &&
      prev.multimodalSource !== 'manual' &&
      prev.visionCheckedFor === targetKey
    const multimodalFields: Partial<AppConfig['llm']> =
      form.multimodalMode === 'yes'
        ? { multimodal: true, multimodalSource: 'manual', visionCheckedFor: targetKey }
        : form.multimodalMode === 'no'
          ? { multimodal: false, multimodalSource: 'manual', visionCheckedFor: targetKey }
          : preserveAutoProbe
            ? {
                multimodal: prev.multimodal,
                multimodalSource: 'auto',
                visionCheckedFor: prev.visionCheckedFor,
              }
            : {
                multimodal: undefined,
                multimodalSource: 'auto',
                visionCheckedFor: '',
              }

    return {
      provider: form.provider,
      baseURL: cleanBase,
      apiKey: form.apiKey.trim(),
      modelName: cleanModel,
      maxTokens: Number(form.maxTokens) || 4096,
      contextWindow: Number(form.contextWindow) || 131072,
      ...multimodalFields,
      thinking: form.thinking === 'auto' ? undefined : form.thinking === 'on',
      thinkingBudget: form.thinking === 'on' ? Number(form.thinkingBudget) || 1024 : undefined,
    } as AppConfig['llm']
  }

  async function handleSave(): Promise<void> {
    if (!form.baseURL.trim() || !form.modelName.trim()) {
      setStatus('Base URL 和模型名不能为空')
      return
    }
    setSaving(true)
    setStatus(null)
    try {
      const llm = buildLLM()
      let newActive = activePresetId
      const nextPresets = [...presets]

      if (editingId === 'new' || editingId === 'custom') {
        const preset: LLMPreset = {
          id: newPresetId(),
          label: llm.modelName ?? '未命名',
          ...llm,
        }
        nextPresets.push(preset)
        newActive = preset.id
      } else if (editingId) {
        const idx = nextPresets.findIndex((p) => p.id === editingId)
        const current = idx >= 0 ? nextPresets[idx] : undefined
        if (current) {
          const builtin = BUILTIN_MODELS.find((p) => p.id === current.id)
          const baseTarget = builtin
            ? { ...builtin, id: newPresetId(), label: llm.modelName ?? builtin.label }
            : { ...current, label: llm.modelName ?? current.label }
          const updated: LLMPreset = { ...baseTarget, ...llm }
          if (llm.multimodalSource === 'auto' && !llm.visionCheckedFor) {
            delete updated.multimodal
            delete updated.visionCheckedFor
          }
          nextPresets[idx] = updated
          if (activePresetId === editingId) newActive = updated.id
        }
      }

      const activate =
        editingId === 'new' ||
        editingId === 'custom' ||
        editingId === activePresetId ||
        BUILTIN_MODELS.some((b) => b.id === activePresetId)
      const payload: Partial<AppConfig> = { llmPresets: nextPresets }
      if (activate) {
        payload.llm = llm
        setActivePresetId(newActive)
      }
      setPresets(nextPresets)
      await onSave(payload)
      setEditingId(null)
      setStatus('已保存')
    } catch (error) {
      setStatus(`保存失败: ${getErrorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handleSwitch(p: LLMPreset): Promise<void> {
    if (p.id === activePresetId) return
    if (!p.apiKey) {
      startEdit(p)
      return
    }
    setActivePresetId(p.id)
    await onSave({
      llm: {
        provider: p.provider,
        baseURL: p.baseURL,
        apiKey: p.apiKey,
        modelName: p.modelName,
        maxTokens: p.maxTokens,
        contextWindow: p.contextWindow,
        multimodal: p.multimodal,
        multimodalSource: p.multimodalSource,
        visionCheckedFor: p.visionCheckedFor,
        thinking: p.thinking,
        thinkingBudget: p.thinkingBudget,
      } as AppConfig['llm'],
    })
  }

  async function handleDelete(id: string): Promise<void> {
    const next = presets.filter((p) => p.id !== id)
    setPresets(next)
    if (activePresetId === id) setActivePresetId(null)
    if (editingId === id) setEditingId(null)
    await onSave({ llmPresets: next })
  }

  const currentTemplate =
    PROVIDER_TEMPLATES.find(
      (t) => form.baseURL && form.baseURL.startsWith(t.defaultBaseURL),
    ) ?? pickedTemplate

  const currentLlmKey = config?.llm
    ? `${config.llm.baseURL.trim()}|${config.llm.modelName.trim()}`
    : ''
  const visionChecked = Boolean(
    config?.llm.multimodalSource === 'manual' ||
      (config?.llm.visionCheckedFor && config.llm.visionCheckedFor === currentLlmKey),
  )
  const visionStatusLabel = visionChecked
    ? config?.llm.multimodal
      ? '识图：支持'
      : '识图：不支持'
    : '识图：未检测'
  const canProbeVision = Boolean(
    config?.llm.apiKey?.trim() && config?.llm.baseURL?.trim() && config?.llm.modelName?.trim(),
  )

  async function handleProbeVision(): Promise<void> {
    if (!canProbeVision || probingVision) return
    setProbingVision(true)
    setVisionHint(null)
    try {
      const res = await window.opengal.llm.probeVision()
      if (!res.success) {
        setVisionHint(res.error || '检测失败')
      } else if (res.data === 'unknown') {
        setVisionHint('暂时无法判断，请稍后重试')
      }
    } catch (e) {
      setVisionHint(getErrorMessage(e))
    } finally {
      setProbingVision(false)
    }
  }

  const editorOpen = editingId !== null

  return (
    <div className="space-y-4">
      <div>
        <h3 className="text-sm font-semibold">模型管理</h3>
        <p className="mt-0.5 text-xs text-muted-foreground">
          配置 API key 添加更多可用模型，预置模型默认使用稳定版本。
        </p>
      </div>

      {!editorOpen && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Button type="button" size="sm" className="gap-1" onClick={startNew}>
            <Plus className="size-3.5" /> 添加模型
          </Button>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>{probingVision ? '识图：检测中...' : visionStatusLabel}</span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canProbeVision || probingVision}
              onClick={() => void handleProbeVision()}
            >
              重新检测
            </Button>
          </div>
        </div>
      )}
      {!editorOpen && visionHint && (
        <div className="text-xs text-muted-foreground">{visionHint}</div>
      )}

      {editorOpen && (
        <div className="geist-surface">
          <div className="flex items-center justify-between border-b border-border px-5 py-3.5">
            <h4 className="text-sm font-semibold">
              {editingId === 'new' ? '添加自定义模型' : editingId === 'custom' ? '自定义模型' : '编辑模型'}
            </h4>
            <button
              type="button"
              className="rounded-lg p-1 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
              onClick={() => setEditingId(null)}
            >
              <X className="size-4" />
            </button>
          </div>

          <div className="space-y-4 p-5">
            {editingId === 'new' && (
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {PROVIDER_TEMPLATES.map((t) => (
                  <button
                    key={t.key}
                    type="button"
                    className="flex items-center justify-between rounded-lg border border-border bg-secondary px-4 py-3 text-sm transition-colors hover:border-foreground/30 hover:bg-accent"
                    onClick={() => {
                      setPickedTemplate(t)
                      setForm((f) => ({
                        ...f,
                        baseURL: t.defaultBaseURL,
                        modelName: t.exampleModel,
                      }))
                      setEditingId('custom')
                    }}
                  >
                    <span className="flex items-center gap-2">
                      <Box className="size-4 text-muted-foreground" />
                      {t.label}
                    </span>
                    <ChevronRight className="size-4 text-muted-foreground" />
                  </button>
                ))}
              </div>
            )}

            {editingId !== 'new' && (
              <>
                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">
                    <span className="text-red-400">* </span>服务商
                  </label>
                  <Select
                    value={pickedTemplate?.key ?? ''}
                    onValueChange={(key) => {
                      const t = PROVIDER_TEMPLATES.find((x) => x.key === key)
                      if (!t) return
                      setPickedTemplate(t)
                      setForm((f) => ({ ...f, baseURL: t.defaultBaseURL }))
                    }}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="选择服务商" />
                    </SelectTrigger>
                    <SelectContent>
                      {PROVIDER_TEMPLATES.map((t) => (
                        <SelectItem key={t.key} value={t.key}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs text-muted-foreground">
                    <span className="text-red-400">* </span>模型
                  </label>
                  {modelOptions.length > 0 ? (
                    <Select value={form.modelName} onValueChange={(v) => setForm((f) => ({ ...f, modelName: v }))}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent className="max-h-60">
                        {modelOptions.map((m) => (
                          <SelectItem key={m} value={m}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      value={form.modelName}
                      onChange={(e) => setForm((f) => ({ ...f, modelName: e.target.value }))}
                      placeholder={currentTemplate?.exampleModel ?? '模型名'}
                    />
                  )}
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-muted-foreground">
                      {loadingModels
                        ? '正在拉取模型列表...'
                        : modelFetchError
                          ? `拉取失败: ${modelFetchError}`
                          : ''}
                    </span>
                    <button
                      type="button"
                      className="text-foreground underline-offset-4 hover:underline"
                      disabled={loadingModels}
                      onClick={() => void fetchModels(form.baseURL, form.apiKey)}
                    >
                      拉取模型列表
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label className="text-xs text-muted-foreground">API 密钥</label>
                    <button
                      type="button"
                      className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      onClick={() => window.open('https://platform.deepseek.com/api_keys', '_blank')}
                    >
                      获取 API 密钥
                    </button>
                  </div>
                  <div className="relative">
                    <Input
                      type={showKey ? 'text' : 'password'}
                      className="pr-8"
                      value={form.apiKey}
                      onChange={(e) => setForm((f) => ({ ...f, apiKey: e.target.value }))}
                      placeholder="sk-..."
                    />
                    <button
                      type="button"
                      className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                      onClick={() => setShowKey((v) => !v)}
                    >
                      {showKey ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                    </button>
                  </div>
                </div>

                <button
                  type="button"
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => setShowAdvanced((v) => !v)}
                >
                  高级配置
                  {showAdvanced ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                </button>

                {showAdvanced && (
                  <div className="space-y-4 rounded-lg border border-border bg-background p-4">
                    <div className="space-y-2">
                      <label className="text-xs text-muted-foreground">上下文窗口（Token）</label>
                      <div className="flex items-center gap-2">
                        <div className="flex min-w-0 flex-1 items-center rounded-md border border-input bg-background">
                          <span className="shrink-0 border-r border-border px-2.5 py-1.5 text-xs text-muted-foreground">输入</span>
                          <input
                            className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 font-mono text-xs tabular-nums outline-none"
                            value={form.contextWindow}
                            onChange={(e) => setForm((f) => ({ ...f, contextWindow: e.target.value.replace(/\D/g, '') }))}
                          />
                        </div>
                        <div className="flex shrink-0 gap-2 text-xs tabular-nums">
                          {CONTEXT_PRESETS.map((v) => (
                            <button
                              key={v}
                              type="button"
                              className={`hover:underline ${form.contextWindow === v ? 'font-semibold text-foreground' : 'text-faint hover:text-muted-foreground'}`}
                              onClick={() => setForm((f) => ({ ...f, contextWindow: v }))}
                            >
                              {Number(v) >= 1000000 ? `${Number(v) / 1000000}M` : `${Number(v) / 1000}k`}
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="flex min-w-0 flex-1 items-center rounded-md border border-input bg-background">
                          <span className="shrink-0 border-r border-border px-2.5 py-1.5 text-xs text-muted-foreground">输出</span>
                          <input
                            className="min-w-0 flex-1 bg-transparent px-2.5 py-1.5 font-mono text-xs tabular-nums outline-none"
                            value={form.maxTokens}
                            onChange={(e) => setForm((f) => ({ ...f, maxTokens: e.target.value.replace(/\D/g, '') }))}
                          />
                        </div>
                        <div className="flex shrink-0 gap-2 text-xs tabular-nums">
                          {OUTPUT_PRESETS.map((v) => (
                            <button
                              key={v}
                              type="button"
                              className={`hover:underline ${form.maxTokens === v ? 'font-semibold text-foreground' : 'text-faint hover:text-muted-foreground'}`}
                              onClick={() => setForm((f) => ({ ...f, maxTokens: v }))}
                            >
                              {Number(v) >= 1000 ? `${Number(v) / 1000}k` : v}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">图片输入（多模态识图）</label>
                      <div className="flex items-center gap-5 text-sm">
                        {([
                          ['auto', '自动检测'],
                          ['yes', '支持'],
                          ['no', '不支持'],
                        ] as const).map(([v, label]) => (
                          <label key={v} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="radio"
                              name="multimodalMode"
                              checked={form.multimodalMode === v}
                              onChange={() => setForm((f) => ({ ...f, multimodalMode: v }))}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs text-muted-foreground">思考模式</label>
                      <div className="flex items-center gap-5 text-sm">
                        {([
                          ['auto', '跟随模型默认配置'],
                          ['on', '开启'],
                          ['off', '关闭'],
                        ] as const).map(([v, label]) => (
                          <label key={v} className="flex cursor-pointer items-center gap-1.5">
                            <input
                              type="radio"
                              name="thinking"
                              checked={form.thinking === v}
                              onChange={() => setForm((f) => ({ ...f, thinking: v }))}
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                      {form.thinking === 'on' && (
                        <Input
                          value={form.thinkingBudget}
                          onChange={(e) => setForm((f) => ({ ...f, thinkingBudget: e.target.value.replace(/\D/g, '') }))}
                          placeholder="思考 token 预算（如 1024）"
                          className="mt-1"
                        />
                      )}
                    </div>
                  </div>
                )}

                <div className="flex items-center justify-end gap-2 pt-1">
                  <Button type="button" size="sm" variant="ghost" onClick={() => setEditingId(null)}>
                    取消
                  </Button>
                  <Button type="button" size="sm" onClick={handleSave} disabled={saving}>
                    {saving ? '保存中...' : '保存模型'}
                  </Button>
                </div>
                {status && <div className="text-xs text-muted-foreground">{status}</div>}
              </>
            )}
          </div>
        </div>
      )}

      {!editorOpen && (
        <div className="space-y-3">
          <div className="geist-surface overflow-hidden">
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-3 text-sm font-medium transition-colors hover:bg-secondary/60"
              onClick={() => setBuiltinExpanded((v) => !v)}
            >
              {builtinExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
              内置
            </button>
            {builtinExpanded && (
              <div className="divide-y divide-border border-t border-border">
                {presets
                  .filter((p) => p.id === BUILTIN_MODEL.id)
                  .map((p) => (
                    <div key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                      <Box className="size-4 shrink-0 text-muted-foreground" />
                      <span className="flex-1 truncate">{p.label}</span>
                      <span className="text-xs text-muted-foreground">{providerLabel(p.baseURL)}</span>
                      <button
                        type="button"
                        title="编辑"
                        className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        onClick={() => startEdit(p)}
                      >
                        <Pencil className="size-3.5" />
                      </button>
                      <Toggle
                        on={p.id === activePresetId}
                        title={p.id === activePresetId ? '当前使用中' : p.apiKey ? '切换到此模型' : '需先填写 API Key'}
                        onClick={() => void handleSwitch(p)}
                      />
                    </div>
                  ))}
              </div>
            )}
          </div>

          <div className="geist-surface overflow-hidden">
            <button
              type="button"
              className="flex w-full items-center gap-2 px-4 py-3 text-sm font-medium transition-colors hover:bg-secondary/60"
              onClick={() => setCustomExpanded((v) => !v)}
            >
              {customExpanded ? <ChevronDown className="size-4 text-muted-foreground" /> : <ChevronRight className="size-4 text-muted-foreground" />}
              自定义
            </button>
            {customExpanded && (
              <div className="divide-y divide-border border-t border-border">
                {presets.filter((p) => p.id !== BUILTIN_MODEL.id).length === 0 ? (
                  <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                    暂无自定义模型，点击「添加模型」
                  </div>
                ) : (
                  presets
                    .filter((p) => p.id !== BUILTIN_MODEL.id)
                    .map((p) => (
                      <div key={p.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                        <Box className="size-4 shrink-0 text-muted-foreground" />
                        <span className={`min-w-0 flex-1 truncate ${p.id === activePresetId ? 'font-medium' : ''}`}>
                          {p.label}
                        </span>
                        <span className="max-w-40 truncate text-xs text-muted-foreground">
                          {providerLabel(p.baseURL)}
                        </span>
                        <button
                          type="button"
                          title="编辑"
                          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                          onClick={() => startEdit(p)}
                        >
                          <Pencil className="size-3.5" />
                        </button>
                        <button
                          type="button"
                          title="删除"
                          className="rounded-lg p-1.5 text-muted-foreground transition-colors hover:bg-secondary hover:text-destructive"
                          onClick={() => void handleDelete(p.id)}
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                        <Toggle
                          on={p.id === activePresetId}
                          title={p.id === activePresetId ? '当前使用中' : '切换到此模型'}
                          onClick={() => void handleSwitch(p)}
                        />
                      </div>
                    ))
                )}
              </div>
            )}
          </div>

          {status && <div className="text-xs text-muted-foreground">{status}</div>}
        </div>
      )}

      {!editorOpen && (
        <div className="geist-surface space-y-2 p-4">
          <label className="text-xs font-medium text-muted-foreground">副手模型</label>
          <Select
            value={config?.llmSubPresetId || 'main'}
            onValueChange={(v) => void onSave({ llmSubPresetId: v === 'main' ? '' : v })}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="main">与主模型相同</SelectItem>
              {presets.map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <p className="text-xs text-muted-foreground">
            导演和记忆等判断类任务使用此模型，可选更便宜的模型。
          </p>
        </div>
      )}
    </div>
  )
}
