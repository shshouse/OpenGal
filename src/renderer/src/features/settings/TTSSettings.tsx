import * as React from 'react'
import { Volume2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox, CheckboxIndicator } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import type { AppConfig, TTSConfig } from '@shared/types'
import { useRoleStore } from '@/features/role/roleStore'
import { getErrorMessage } from '@shared/app/errors'

const REF_LANG_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'zh', label: '中英混合' },
  { value: 'en', label: 'English' },
  { value: 'ja', label: '日英混合' },
  { value: 'yue', label: '粤英混合' },
  { value: 'ko', label: '韩英混合' },
  { value: 'all_zh', label: '全部按中文' },
  { value: 'all_ja', label: '全部按日文' },
  { value: 'all_yue', label: '全部按粤语' },
  { value: 'all_ko', label: '全部按韩文' }
]

const OUT_LANG_OPTIONS: Array<{ value: string; label: string }> = [
  { value: 'auto', label: '多语种混合' },
  { value: 'auto_yue', label: '多语种混合(粤语)' },
  ...REF_LANG_OPTIONS
]

const CARD_FIELD_MAP: Partial<Record<keyof TTSConfig, string>> = {
  baseURL: 'baseURL',
  gptModelRelPath: 'gptModel',
  sovitsModelRelPath: 'sovitsModel',
  characterName: 'characterName',
  onnxModelDir: 'onnxModelDir',
  referenceAudioRelPath: 'referenceAudio',
  referenceText: 'referenceText',
  referenceLanguage: 'referenceLanguage',
  outputLanguage: 'outputLanguage',
  speedFactor: 'speedFactor',
  textSplitMethod: 'textSplitMethod'
}

function CardTag() {
  return (
    <span className="ml-1.5 rounded-md bg-accent px-1.5 py-0.5 text-xs text-foreground">角色卡</span>
  )
}

interface TTSSettingsProps {
  config: AppConfig | null
  onSave: (next: Partial<AppConfig>) => Promise<void>
}

export function TTSSettings({ config, onSave }: TTSSettingsProps) {
  const [form, setForm] = React.useState<TTSConfig>({
    enabled: false,
    provider: 'gpt-sovits',
    baseURL: 'http://127.0.0.1:39880',
    gptModelRelPath: '',
    sovitsModelRelPath: '',
    characterName: '',
    onnxModelDir: '',
    referenceAudioRelPath: '',
    referenceText: '',
    referenceLanguage: 'en',
    outputLanguage: 'auto',
    speedFactor: 1,
    textSplitMethod: 'cut5'
  })
  const [saving, setSaving] = React.useState(false)
  const [status, setStatus] = React.useState<string | null>(null)
  const [serverBusy, setServerBusy] = React.useState(false)
  const [health, setHealth] = React.useState<'unknown' | 'stopped' | 'starting' | 'ready'>(
    'unknown',
  )
  const [healthDetail, setHealthDetail] = React.useState<string | null>(null)
  const [serverPort, setServerPort] = React.useState<number | null>(null)
  const [logVisible, setLogVisible] = React.useState(false)
  const [logText, setLogText] = React.useState('')

  React.useEffect(() => {
    if (config?.tts) {
      setForm(config.tts)
    }
  }, [config])

  const activeRole = useRoleStore((s) => s.list.find((c) => c.id === s.activeId))
  const activeVoiceRef = activeRole?.voice?.configRef
  const cardEngine = activeRole?.voice?.engine
  const engineMismatch = Boolean(cardEngine && cardEngine !== form.provider)
  const [cardVoice, setCardVoice] = React.useState<Record<string, unknown> | null>(null)

  React.useEffect(() => {
    if (!activeRole?.id) {
      setCardVoice(null)
      return
    }
    let cancelled = false
    void window.opengal.role
      .voiceConfig(activeRole.id)
      .then((res) => {
        if (!cancelled) setCardVoice(res.success && res.data ? res.data : null)
      })
      .catch(() => {
        if (!cancelled) setCardVoice(null)
      })
    return () => {
      cancelled = true
    }
  }, [activeRole?.id, activeVoiceRef])

  const fromCard = React.useCallback(
    (key: keyof TTSConfig): boolean => {
      if (!cardVoice) return false
      const cardKey = CARD_FIELD_MAP[key]
      if (!cardKey) return false
      const v = cardVoice[cardKey]
      return v !== undefined && v !== null && v !== ''
    },
    [cardVoice],
  )

  const effective = React.useCallback(
    (key: keyof TTSConfig): string | number => {
      const cardKey = CARD_FIELD_MAP[key]
      if (cardVoice && cardKey && fromCard(key)) {
        return cardVoice[cardKey] as string | number
      }
      return form[key] as string | number
    },
    [cardVoice, form, fromCard],
  )

  const probeHealth = React.useCallback(async () => {
    try {
      const statusResult = await window.opengal.tts.serverStatus()
      const pidAlive = statusResult.success && statusResult.data?.running === true
      const isStarting = statusResult.success && statusResult.data?.starting === true
      setServerPort(statusResult.success ? statusResult.data?.port ?? null : null)
      if (!pidAlive) {
        setHealth('stopped')
        setHealthDetail(null)
        return
      }
      if (isStarting) {
        setHealth('starting')
        setHealthDetail('服务启动中...')
        return
      }
      const pingResult = await window.opengal.tts.ping()
      const portReachable = pingResult.success && pingResult.data?.ok === true
      if (portReachable) {
        setHealth('ready')
        setHealthDetail(null)
      } else {
        setHealth('starting')
        setHealthDetail(pingResult.data?.message || pingResult.error || '端口暂不可达')
      }
    } catch (err) {
      // 定时器每 3 秒调用一次，异常必须落地而不是变成 unhandledRejection
      setHealth('stopped')
      setHealthDetail(`健康检查失败：${getErrorMessage(err)}`)
    }
  }, [])

  React.useEffect(() => {
    void probeHealth()
    const id = setInterval(() => void probeHealth(), 3000)
    return () => clearInterval(id)
  }, [probeHealth])

  const serverRunning = health === 'ready' || health === 'starting'

  const formPort = React.useMemo(() => {
    try {
      // 与服务端一致：角色卡 baseURL 优先，避免拿全局值误报端口不一致
      return Number(new URL(String(effective('baseURL') || form.baseURL)).port) || 39880
    } catch {
      return null
    }
  }, [effective, form.baseURL])
  const portMismatch =
    serverRunning && serverPort !== null && formPort !== null && formPort !== serverPort

  async function handleStartServer(): Promise<void> {
    setServerBusy(true)
    setStatus('正在启动 TTS 服务(首次启动需要 30-90 秒)...')
    try {
      const r = await window.opengal.tts.serverStart()
      if (!r.success) throw new Error(r.error || 'start failed')
      setStatus(`服务已就绪 (pid=${r.data?.pid})`)
      void probeHealth()
    } catch (err) {
      setStatus(`启动失败: ${getErrorMessage(err)}`)
      void probeHealth()
    } finally {
      setServerBusy(false)
    }
  }

  async function handleStopServer(): Promise<void> {
    setServerBusy(true)
    try {
      await window.opengal.tts.serverStop()
      setStatus('服务已停止')
      void probeHealth()
    } finally {
      setServerBusy(false)
    }
  }

  async function handleViewLog(): Promise<void> {
    const r = await window.opengal.tts.serverLog()
    setLogText(r.success ? r.data || '(空)' : `读取日志失败: ${r.error || 'unknown'}`)
    setLogVisible(true)
  }

  function update<K extends keyof TTSConfig>(key: K, value: TTSConfig[K], autoSave = false) {
    setForm((prev) => {
      const next = { ...prev, [key]: value }
      if (autoSave) {
        void onSave({ tts: next })
          .then(async () => {
            await window.opengal.tts.reset()
            void window.opengal.boot.recheckTts()
            setStatus('已保存')
          })
          .catch((error: unknown) => {
            setStatus(`保存失败: ${getErrorMessage(error)}`)
          })
      }
      return next
    })
  }

  async function handleSave(): Promise<void> {
    setSaving(true)
    setStatus(null)
    try {
      await onSave({ tts: form })
      await window.opengal.tts.reset()
      void window.opengal.boot.recheckTts()
      setStatus('已保存')
    } catch (error) {
      setStatus(`保存失败: ${getErrorMessage(error)}`)
    } finally {
      setSaving(false)
    }
  }

  async function handlePing(): Promise<void> {
    setStatus('正在测试连接...')
    const result = await window.opengal.tts.ping()
    if (result.success && result.data?.ok) {
      setStatus(`连接成功 (${result.data.message || 'OK'})`)
    } else {
      setStatus(`连接失败: ${result.data?.message || result.error || 'unknown'}`)
    }
    void probeHealth()
  }

  async function handleTest(): Promise<void> {
    setStatus('正在合成...')
    try {
      const roleLang =
        (activeRole?.language || form.referenceLanguage || 'zh').toLowerCase().split(/[-_]/)[0] || 'zh'
      const sampleByLang: Record<string, string> = {
        zh: '你好，这是一段语音测试。',
        yue: '你好，这是一段语音测试。',
        ja: 'こんにちは、音声のテストです。',
        ko: '안녕하세요, 음성 테스트입니다.',
        en: 'Hello! This is a voice test.',
      }
      const testText = sampleByLang[roleLang] ?? '你好，这是一段语音测试。'
      const result = await window.opengal.tts.speak({ text: testText })
      if (!result.success || !result.data) {
        throw new Error(result.error || 'TTS failed')
      }
      if (result.data.skipped) {
        setStatus('已跳过：当前角色模型与所选引擎不匹配')
        return
      }
      const url = URL.createObjectURL(new Blob([result.data.audio], { type: result.data.mimeType }))
      try {
        await new Audio(url).play()
        setStatus('测试成功')
      } finally {
        URL.revokeObjectURL(url)
      }
    } catch (error) {
      setStatus(`测试失败: ${getErrorMessage(error)}`)
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-sm font-semibold">
        <Volume2 className="size-4" /> TTS 设置
      </div>

      {activeRole && cardVoice && (
        <div className="geist-surface px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
          当前角色「{activeRole.displayName ?? activeRole.name}」的语音由角色卡提供
          （{activeRole.voice?.configRef}）。带「角色卡」标记的字段以卡为准（灰显不可编辑，
          修改需编辑卡内配置）；其余字段为全局默认值。
        </div>
      )}
      {activeRole?.voice?.configRef && !cardVoice && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-400">
          当前角色的语音配置（{activeRole.voice.configRef}）读取失败：合成时将使用下方全局值
          或无参考文本模式。
        </div>
      )}

      <div className="flex items-center gap-2">
        <label className="text-xs font-medium text-muted-foreground">启用</label>
        <span className="relative inline-flex">
          <Checkbox
            checked={form.enabled}
            onChange={(e) => update('enabled', e.target.checked, true)}
          />
          <CheckboxIndicator />
        </span>
      </div>

      <div>
        <label className="text-xs font-medium text-muted-foreground">
          引擎
          {cardEngine && (
            <span className="ml-1.5 rounded-md bg-accent px-1.5 py-0.5 text-xs text-foreground">
              角色模型: {cardEngine}
            </span>
          )}
        </label>
        <Select
          value={form.provider}
          onValueChange={(v) => update('provider', v as TTSConfig['provider'], true)}
        >
          <SelectTrigger>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="gpt-sovits">GPT-SoVITS (PyTorch)</SelectItem>
            <SelectItem value="genie">Genie-TTS (ONNX)</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {engineMismatch && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-400">
          当前角色模型为 {cardEngine} 格式，与所选引擎不匹配，该角色的回复将没有语音。
        </div>
      )}

      {form.provider === 'genie' && (
        <div className="geist-surface px-3.5 py-2.5 text-xs text-muted-foreground">
          Genie 需使用 ONNX 格式模型权重（可通过 scripts/tts/convert_to_onnx.py 转换）。
        </div>
      )}

      <label className="text-xs font-medium text-muted-foreground">
        后端地址
        {fromCard('baseURL') && <CardTag />}
      </label>
      <Input
        value={String(effective('baseURL'))}
        onChange={(e) => update('baseURL', e.target.value)}
        disabled={fromCard('baseURL')}
        placeholder={form.provider === 'genie' ? 'http://127.0.0.1:8000' : 'http://127.0.0.1:39880'}
      />

      {form.provider === 'gpt-sovits' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                GPT 权重 (相对路径)
                {fromCard('gptModelRelPath') && <CardTag />}
              </label>
              <Input
                value={String(effective('gptModelRelPath'))}
                onChange={(e) => update('gptModelRelPath', e.target.value)}
                disabled={fromCard('gptModelRelPath')}
                placeholder="GPT/your-model.ckpt"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                SoVITS 权重 (相对路径)
                {fromCard('sovitsModelRelPath') && <CardTag />}
              </label>
              <Input
                value={String(effective('sovitsModelRelPath'))}
                onChange={(e) => update('sovitsModelRelPath', e.target.value)}
                disabled={fromCard('sovitsModelRelPath')}
                placeholder="SoVITS/your-model.pth"
              />
            </div>
          </div>
        </>
      )}

      {form.provider === 'genie' && (
        <>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                角色名
                {fromCard('characterName') && <CardTag />}
              </label>
              <Input
                value={String(effective('characterName'))}
                onChange={(e) => update('characterName', e.target.value)}
                disabled={fromCard('characterName')}
                placeholder="role-id"
              />
            </div>
            <div>
              <label className="text-xs font-medium text-muted-foreground">
                ONNX 模型目录 (相对路径)
                {fromCard('onnxModelDir') && <CardTag />}
              </label>
              <Input
                value={String(effective('onnxModelDir'))}
                onChange={(e) => update('onnxModelDir', e.target.value)}
                disabled={fromCard('onnxModelDir')}
                placeholder="genie-onnx/role-id"
              />
            </div>
          </div>
        </>
      )}

      <label className="text-xs font-medium text-muted-foreground">
        参考音频 (相对路径)
        {fromCard('referenceAudioRelPath') && <CardTag />}
      </label>
      <Input
        value={String(effective('referenceAudioRelPath'))}
        onChange={(e) => update('referenceAudioRelPath', e.target.value)}
        disabled={fromCard('referenceAudioRelPath')}
        placeholder="reference/ref.wav"
      />

      <label className="text-xs font-medium text-muted-foreground">
        参考文本
        {fromCard('referenceText') && <CardTag />}
      </label>
      <Input
        value={String(effective('referenceText'))}
        onChange={(e) => update('referenceText', e.target.value)}
        disabled={fromCard('referenceText')}
        placeholder="Hello!"
      />

      {form.provider === 'gpt-sovits' && (
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              参考语言
              {fromCard('referenceLanguage') && <CardTag />}
            </label>
            <Select
              value={String(effective('referenceLanguage'))}
              onValueChange={(v) => update('referenceLanguage', v as TTSConfig['referenceLanguage'], true)}
              disabled={fromCard('referenceLanguage')}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {REF_LANG_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              输出语言
              {fromCard('outputLanguage') && <CardTag />}
            </label>
            <Select
              value={String(effective('outputLanguage'))}
              onValueChange={(v) => update('outputLanguage', v as TTSConfig['outputLanguage'], true)}
              disabled={fromCard('outputLanguage')}
            >
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {OUT_LANG_OPTIONS.map((opt) => (
                  <SelectItem key={opt.value} value={opt.value}>
                    {opt.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div>
            <label className="text-xs font-medium text-muted-foreground">
              语速
              {fromCard('speedFactor') && <CardTag />}
            </label>
            <Input
              type="number"
              step={0.1}
              min={0.5}
              max={2}
              value={Number(effective('speedFactor'))}
              onChange={(e) => update('speedFactor', parseFloat(e.target.value) || 1)}
              disabled={fromCard('speedFactor')}
            />
          </div>
        </div>
      )}

      {form.provider === 'genie' && (
        <div>
          <label className="text-xs font-medium text-muted-foreground">
            参考语言
            {fromCard('referenceLanguage') && <CardTag />}
          </label>
          <Select
            value={String(effective('referenceLanguage'))}
            onValueChange={(v) => update('referenceLanguage', v as TTSConfig['referenceLanguage'], true)}
            disabled={fromCard('referenceLanguage')}
          >
            <SelectTrigger>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="zh">中文</SelectItem>
              <SelectItem value="en">English</SelectItem>
              <SelectItem value="ja">日本語</SelectItem>
              <SelectItem value="ko">한국어</SelectItem>
            </SelectContent>
          </Select>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
        <span className="text-xs font-medium">
          <span className="text-muted-foreground">TTS 服务: </span>
          {health === 'unknown' && <span className="text-muted-foreground">检测中...</span>}
          {health === 'stopped' && <span className="text-muted-foreground">未运行</span>}
          {health === 'starting' && (
            <span className="text-amber-400">进程在但端口不可达</span>
          )}
          {health === 'ready' && (
            <span className="text-emerald-600 dark:text-emerald-400">运行中（已就绪）</span>
          )}
        </span>
        {!serverRunning ? (
          <Button onClick={handleStartServer} disabled={serverBusy} size="sm">
            {serverBusy ? '启动中...' : '启动服务'}
          </Button>
        ) : (
          <Button onClick={handleStopServer} disabled={serverBusy} variant="outline" size="sm">
            停止服务
          </Button>
        )}
        <Button onClick={handleViewLog} variant="ghost" size="sm">
          查看日志
        </Button>
        {serverPort !== null && (
          <span className="text-xs text-muted-foreground">监听端口: {serverPort}</span>
        )}
        {health === 'starting' && healthDetail && (
          <span className="text-xs text-amber-400 break-all">
            {healthDetail}
          </span>
        )}
      </div>

      {portMismatch && (
        <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-400">
          端口（{formPort}）与服务监听端口（{serverPort}）不一致，请重启服务。
        </div>
      )}

      <div className="flex items-center gap-2 pt-2">
        <Button onClick={handleSave} disabled={saving} size="sm">
          {saving ? '保存中...' : '保存'}
        </Button>
        <Button onClick={handlePing} variant="outline" size="sm">
          测试连接
        </Button>
        <Button onClick={handleTest} variant="outline" size="sm" disabled={!form.enabled}>
          试听
        </Button>
        {status && <span className="text-xs text-muted-foreground break-all">{status}</span>}
      </div>

      {logVisible && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
          <div className="geist-float flex max-h-[80vh] w-full max-w-3xl flex-col rounded-lg">
            <div className="flex items-center justify-between border-b border-border px-5 py-3">
              <span className="text-sm font-semibold">TTS 服务日志</span>
              <Button size="sm" variant="ghost" onClick={() => setLogVisible(false)}>
                关闭
              </Button>
            </div>
            <pre className="flex-1 overflow-auto whitespace-pre-wrap break-all p-5 font-mono text-xs">
              {logText || '(暂无日志)'}
            </pre>
            <div className="flex justify-end gap-2 border-t border-border/50 px-5 py-3">
              <Button size="sm" variant="secondary" onClick={handleViewLog}>
                刷新
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
