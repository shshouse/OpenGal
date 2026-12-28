import * as React from 'react'
import { ArrowUp, ImagePlus, Square } from 'lucide-react'
import { evaluateWakeGate } from '@shared/presence/wakeGate'
import { isRoleRunning } from '@shared/role/runtime'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { useASRStore, setASRFinalCallback } from '@/features/speech/asrStore'
import { useChatStore } from '@/features/chat/chatStore'
import { offerUtterance, setDirectorDispatch } from '@/features/speech/directorWorker'
import { getLive2DModel } from '@/stage/live2dBus'
import { consumeVoiceInterruption } from '@/features/pipeline/bargeIn'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { useChatPipeline } from '@/features/pipeline/useChatPipeline'
import { useRoleRuntimeStore } from '@/features/role/roleRuntimeStore'
import { useRoleStore } from '@/features/role/roleStore'
import { MicButton } from './MicButton'
import { PendingImagesBar, usePendingImages } from './imageAttachments'

const COMPOSITION_GUARD_MS = 500

interface Props {
  compact?: boolean
  className?: string
  placeholder?: string
}

function abortCurrentTurn(): void {
  pipelineBus.emit('pipeline:abort', undefined)
  try {
    getLive2DModel()?.stopSpeaking()
  } catch {
    /* ignore */
  }
}

export function ChatComposerBar({ compact = false, className, placeholder }: Props): React.JSX.Element {
  const isSending = useChatStore((s) => s.isSending)
  const error = useChatStore((s) => s.error)
  const persistError = useChatStore((s) => s.persistError)
  const asrPartial = useASRStore((s) => s.partial)
  const send = useChatPipeline()

  const [draft, setDraft] = React.useState('')
  const [wakeHint, setWakeHint] = React.useState<string | null>(null)
  const wakeActiveUntilRef = React.useRef(0)
  const pendingImages = usePendingImages()
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const composingRef = React.useRef(false)
  const compositionEndAtRef = React.useRef(0)

  const role = useRoleStore((s) => s.list.find((card) => card.id === s.activeId))
  const runningById = useRoleRuntimeStore((s) => s.byId)
  const running = Boolean(role && isRoleRunning(runningById, role.id))
  const canInteract = Boolean(role && running)
  const label = role?.displayName ?? role?.name ?? '角色'

  React.useEffect(() => {
    setASRFinalCallback((text) => {
      const clean = text.trim()
      if (!clean) return
      const currentRole = useRoleStore.getState().getActive()
      const settings = useASRStore.getState().settings
      const directorEnabled = settings?.directorEnabled ?? false
      const autoSend = settings?.autoSend !== false
      const interrupted = consumeVoiceInterruption()

      // Agent 模式开启语音导演/唤醒时，先在本地零 Token 判定是否叫了角色名字或处于连续对话窗口
      if (currentRole && (currentRole.mode ?? 'agent') === 'agent' && directorEnabled && !interrupted) {
        const names = [currentRole.displayName, currentRole.name].filter(
          (n): n is string => Boolean(n && n.trim()),
        )
        const gate = evaluateWakeGate({
          utterance: clean,
          now: Date.now(),
          activeUntil: wakeActiveUntilRef.current,
          roleNames: names,
          requireWakeWord: true,
          windowMs: 30_000,
        })
        wakeActiveUntilRef.current = gate.nextActiveUntil
        if (!gate.allowed) {
          setWakeHint(`待机监听中，喊「${names[0] ?? label}」激活对话`)
          return
        }
        setWakeHint(null)
        const utterance = gate.cleanedUtterance || clean
        // 明确喊名字时立刻应答；处于 30s 连续窗口内时交给三态导演过滤半句话与自言自语
        if (gate.reason === 'wake-word') {
          send(utterance)
        } else {
          offerUtterance(utterance)
        }
        return
      }

      if (directorEnabled && !interrupted) {
        offerUtterance(clean)
        return
      }
      if (autoSend) {
        send(clean)
      } else {
        setDraft((prev) => (prev ? `${prev} ${clean}` : clean))
      }
    })
    setDirectorDispatch((input) => send(input.text, undefined, input.systemPrompt))
    return () => {
      setASRFinalCallback(null)
      setDirectorDispatch(null)
    }
  }, [label, send])

  function handleSend(): void {
    const text = draft.trim()
    if ((!text && pendingImages.images.length === 0) || isSending || !canInteract) return
    const images = pendingImages.images.map((item) => item.url)
    setDraft('')
    setWakeHint(null)
    pendingImages.clear()
    wakeActiveUntilRef.current = Date.now() + 30_000
    send(text, images.length > 0 ? images : undefined)
  }

  const hintError = error || persistError
  const hasAttachments = pendingImages.images.length > 0 || Boolean(pendingImages.notice)
  const resolvedPlaceholder =
    placeholder ??
    (!role
      ? '先创建或选择一个角色'
      : !running
        ? `${label}休息中，唤醒后开始对话`
        : `和${label}说点什么…`)

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.key !== 'Enter' || e.shiftKey) return
    const native = e.nativeEvent
    const inComposition =
      composingRef.current ||
      native.isComposing ||
      native.keyCode === 229 ||
      Date.now() - compositionEndAtRef.current < COMPOSITION_GUARD_MS
    if (inComposition) return
    e.preventDefault()
    handleSend()
  }

  const fileInput = (
    <input
      ref={fileInputRef}
      type="file"
      accept="image/*"
      multiple
      hidden
      onChange={(e) => {
        pendingImages.handleFiles(e.target.files)
        e.target.value = ''
      }}
    />
  )

  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      {hintError ? (
        <div
          role="alert"
          className="rounded-md border border-destructive/35 bg-destructive/10 px-3 py-2 text-xs text-destructive"
        >
          {hintError}
        </div>
      ) : null}

      {asrPartial ? (
        <div className="truncate rounded-md border border-border bg-card px-3 py-1.5 font-mono text-xs text-muted-foreground">
          正在识别：{asrPartial}
        </div>
      ) : wakeHint ? (
        <div className="truncate rounded-md border border-border bg-card px-3 py-1.5 font-mono text-xs text-muted-foreground">
          {wakeHint}
        </div>
      ) : null}

      {compact ? (
        <>
          {hasAttachments ? (
            <div className="geist-float rounded-lg px-2 pt-1.5">
              <PendingImagesBar pending={pendingImages} />
            </div>
          ) : null}
          <div className="geist-float flex items-end gap-1 rounded-lg px-1.5 py-1">
            {fileInput}
            <Button
              type="button"
              variant="ghost"
              size="icon"
              onClick={() => fileInputRef.current?.click()}
              disabled={!canInteract || isSending}
              title="添加图片"
              aria-label="添加图片"
              className="size-7 shrink-0 rounded-md text-muted-foreground hover:text-foreground"
            >
              <ImagePlus className="size-3.5" />
            </Button>

            <Textarea
              rows={1}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onPaste={pendingImages.handlePaste}
              onCompositionStart={() => {
                composingRef.current = true
              }}
              onCompositionEnd={() => {
                composingRef.current = false
                compositionEndAtRef.current = Date.now()
              }}
              onKeyDown={handleKeyDown}
              placeholder={resolvedPlaceholder}
              disabled={!canInteract}
              className="max-h-[160px] min-h-[28px] flex-1 resize-none border-0 bg-transparent px-1.5 py-1 text-xs ring-0 hover:border-0 focus-visible:border-0 focus-visible:ring-0"
            />

            <div className="flex shrink-0 items-center gap-1">
              {canInteract ? <MicButton /> : null}
              {isSending ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  onClick={abortCurrentTurn}
                  title="停止回复"
                  aria-label="停止回复"
                  className="size-7 rounded-md"
                >
                  <Square className="size-3 fill-current" />
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon"
                  onClick={handleSend}
                  disabled={!canInteract || (!draft.trim() && pendingImages.images.length === 0)}
                  title="发送"
                  aria-label="发送"
                  className="size-7 rounded-md"
                >
                  <ArrowUp className="size-3.5" strokeWidth={2.25} />
                </Button>
              )}
            </div>
          </div>
        </>
      ) : (
        <div className="flex flex-col rounded-lg border border-input bg-card shadow-surface transition-[border-color,box-shadow] focus-within:border-foreground/50 focus-within:ring-2 focus-within:ring-foreground/10">
          {fileInput}
          {hasAttachments ? (
            <div className="border-b border-border px-2.5 pt-2">
              <PendingImagesBar pending={pendingImages} />
            </div>
          ) : null}

          <Textarea
            rows={1}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onPaste={pendingImages.handlePaste}
            onCompositionStart={() => {
              composingRef.current = true
            }}
            onCompositionEnd={() => {
              composingRef.current = false
              compositionEndAtRef.current = Date.now()
            }}
            onKeyDown={handleKeyDown}
            placeholder={resolvedPlaceholder}
            disabled={!canInteract}
            className="max-h-[220px] min-h-[44px] w-full resize-none border-0 bg-transparent px-3.5 pb-1 pt-2.5 text-[14px] leading-relaxed ring-0 hover:border-0 focus-visible:border-0 focus-visible:ring-0"
          />

          <div className="flex items-center justify-between gap-2 px-2.5 pb-2 pt-1">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={!canInteract || isSending}
                title="添加图片"
                aria-label="添加图片"
                className="inline-flex h-7 items-center gap-1.5 rounded-md border border-transparent px-2 text-xs text-muted-foreground transition-colors hover:border-border hover:bg-secondary hover:text-foreground disabled:pointer-events-none disabled:opacity-40"
              >
                <ImagePlus className="size-3.5" />
                <span>图片</span>
              </button>
              <span className="hidden font-mono text-[11px] text-faint sm:inline">
                Enter 发送 · Shift + Enter 换行
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {canInteract ? <MicButton /> : null}
              {isSending ? (
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  onClick={abortCurrentTurn}
                  title="停止回复"
                  aria-label="停止回复"
                  className="size-7 rounded-md"
                >
                  <Square className="size-3 fill-current" />
                </Button>
              ) : (
                <Button
                  type="button"
                  size="icon"
                  onClick={handleSend}
                  disabled={!canInteract || (!draft.trim() && pendingImages.images.length === 0)}
                  title="发送"
                  aria-label="发送"
                  className="size-7 rounded-md"
                >
                  <ArrowUp className="size-3.5" strokeWidth={2.25} />
                </Button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
