import * as React from 'react'
import { ArrowDown, Loader2, Square, Volume2 } from 'lucide-react'
import type { ChatMessage, RoleAvatarRegion } from '@shared/types'
import { RoleAvatar } from '@/components/role/RoleAvatar'
import { cn } from '@/lib/utils'
import { useChatStore } from '@/features/chat/chatStore'
import { useRoleStore } from '@/features/role/roleStore'
import { useSpokenLineStore } from '@/features/speech/spokenLine'
import { displaySubtitle, subtitleForSegment, useSubtitleStore } from '@/features/speech/subtitles'
import { toggleBubbleVoice, useVoiceBubbleStore } from '@/features/speech/voiceBubblePlayer'
import { formatPreviewTime, messageImages, messageText } from '@/features/chat/sessionPreview'

interface Props {
  roleLabel: string
  avatarUrl?: string | null
  avatarRegion?: RoleAvatarRegion
  roleColor?: string
  showAvatar?: boolean
}

function formatVoiceDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  return `${Math.max(1, Math.round(ms / 1000))}"`
}

function MessageRow({
  bubbleKey,
  roleId,
  message,
  text,
  images,
  time,
  roleLabel,
  avatarUrl,
  avatarRegion,
  roleColor,
  isUser,
  pending,
  showAvatar,
}: {
  bubbleKey: string
  roleId: string | null
  message?: ChatMessage
  text: string
  images: string[]
  time: string
  roleLabel: string
  avatarUrl?: string | null
  avatarRegion?: RoleAvatarRegion
  roleColor?: string
  isUser: boolean
  pending?: boolean
  showAvatar: boolean
}): React.JSX.Element {
  const voiceActiveKey = useVoiceBubbleStore((s) => s.activeKey)
  const voiceStatus = useVoiceBubbleStore((s) => s.status)
  const voiceError = useVoiceBubbleStore((s) => (s.activeKey === bubbleKey ? s.errorText : null))

  const isThisPlaying = voiceActiveKey === bubbleKey && voiceStatus === 'playing'
  const isThisSynthesizing = voiceActiveKey === bubbleKey && voiceStatus === 'synthesizing'
  const canPlayVoice = !isUser && !pending && Boolean(roleId) && Boolean(text.trim())
  const durationLabel = formatVoiceDuration(message?.voiceDurationMs)

  return (
    <div className={cn('flex items-start gap-2.5', isUser && 'flex-row-reverse')}>
      {showAvatar && !isUser && avatarRegion ? (
        <RoleAvatar src={avatarUrl} region={avatarRegion} label={roleLabel} className="mt-0.5 size-7 border text-xs text-brand" />
      ) : showAvatar ? (
        <span
          className={cn(
            'mt-0.5 flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-background text-xs',
            isUser ? 'text-muted-foreground' : 'text-brand',
          )}
          style={isUser ? undefined : { color: roleColor }}
          title={isUser ? undefined : roleLabel}
        >
          {!isUser && avatarUrl ? (
            <img src={avatarUrl} alt="" className="h-full w-full object-cover" />
          ) : (
            (isUser ? '我' : roleLabel.slice(0, 1))
          )}
        </span>
      ) : null}
      <div className={cn('min-w-0 max-w-[min(85%,44rem)]', isUser && 'text-right', !showAvatar && 'max-w-[min(100%,44rem)]')}>
        <div
          className={cn(
            'inline-block max-w-full rounded-lg border px-3 py-2 text-left text-sm leading-relaxed',
            isUser ? 'border-brand/20 bg-brand/10' : 'border-border/60 bg-background',
            pending && 'border-brand/30',
          )}
        >
          {text ? <p className="whitespace-pre-wrap break-words">{text}</p> : null}
          {images.length > 0 ? (
            <div className={cn('flex flex-wrap gap-1.5', text && 'mt-2')}>
              {images.map((url, index) => (
                <img
                  key={index}
                  src={url}
                  alt="附件图片"
                  className="max-h-44 max-w-full rounded-md object-cover"
                />
              ))}
            </div>
          ) : null}
        </div>
        <div className={cn('mt-1 flex items-center gap-2 text-xs text-muted-foreground', isUser && 'justify-end')}>
          {canPlayVoice && roleId ? (
            <button
              type="button"
              disabled={isThisSynthesizing}
              onClick={() =>
                void toggleBubbleVoice({
                  key: bubbleKey,
                  roleId,
                  dbId: message?.dbId,
                  clientId: message?.clientId,
                  plainText: message ? messageText(message) : text,
                  rawPerformance: message?.rawPerformance,
                  emotion: typeof message?.emotion === 'string' ? message.emotion : undefined,
                  existingVoiceUrl: message?.voiceUrl,
                })
              }
              title={message?.voiceUrl ? '播放本地语音' : '点击生成并播放语音'}
              className={cn(
                'inline-flex h-5 items-center gap-1 rounded px-1.5 text-xs transition-colors',
                isThisPlaying
                  ? 'bg-brand/15 text-brand'
                  : 'hover:bg-accent hover:text-foreground',
              )}
            >
              {isThisSynthesizing ? (
                <Loader2 className="size-3 animate-spin" />
              ) : isThisPlaying ? (
                <Square className="size-2.5 fill-current" />
              ) : (
                <Volume2 className="size-3" />
              )}
              <span>
                {isThisSynthesizing
                  ? '生成中'
                  : isThisPlaying
                    ? '停止'
                    : durationLabel || '语音'}
              </span>
            </button>
          ) : null}
          {time ? <span className="tabular-nums">{time}</span> : null}
          {voiceError ? <span className="text-destructive">{voiceError}</span> : null}
        </div>
      </div>
    </div>
  )
}

export function ChatThread({ roleLabel, avatarUrl, avatarRegion, roleColor, showAvatar = true }: Props): React.JSX.Element {
  const messages = useChatStore((s) => s.messages)
  const streamingSegments = useChatStore((s) => s.streamingSegments)
  const roleId = useRoleStore((s) => s.activeId)
  const spoken = useSpokenLineStore((s) => s)
  useSubtitleStore((s) => s.records)
  const subtitleMode = useSubtitleStore((s) => s.preferences.mode)

  const scrollRef = React.useRef<HTMLDivElement>(null)
  const atBottomRef = React.useRef(true)
  const [showJump, setShowJump] = React.useState(false)

  const subtitle = (text: string): string => displaySubtitle(roleId ?? '', text)
  const streamingDisplay = streamingSegments.map((segment) => segment.item.text).join('')

  function latestReply(): string {
    const last = [...messages].reverse().find((message) => message.role === 'assistant')
    return last ? subtitle(messageText(last as ChatMessage)) : ''
  }

  function currentText(): string {
    if (spoken.mode === 'speech') {
      const spokenRoleId = spoken.roleId
      const line = spokenRoleId && spokenRoleId === roleId && spoken.text
        ? subtitleForSegment(spokenRoleId, spoken.segmentId, spoken.text)
        : ''
      return line || latestReply()
    }
    if (spoken.mode === 'text') return streamingDisplay ? subtitle(streamingDisplay) : latestReply()
    const first = streamingSegments[0]?.item.text
    return first ? subtitle(first) : latestReply()
  }

  const isStreaming = streamingSegments.length > 0
  const visible = isStreaming ? currentText() : ''
  const renderedMessages = isStreaming && messages[messages.length - 1]?.role === 'assistant'
    ? messages.slice(0, -1)
    : messages
  const empty = renderedMessages.length === 0 && !visible

  React.useEffect(() => {
    const el = scrollRef.current
    if (el && atBottomRef.current) el.scrollTop = el.scrollHeight
  }, [messages.length, visible, roleId])

  React.useEffect(() => {
    const el = scrollRef.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => {
      if (atBottomRef.current) el.scrollTop = el.scrollHeight
    })
    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  function handleScroll(): void {
    const el = scrollRef.current
    if (!el) return
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80
    atBottomRef.current = nearBottom
    setShowJump(!nearBottom)
  }

  function jumpToLatest(): void {
    const el = scrollRef.current
    if (!el) return
    el.scrollTop = el.scrollHeight
    atBottomRef.current = true
    setShowJump(false)
  }

  return (
    <div className="relative flex h-full min-h-0 flex-1 flex-col">
      <div
        ref={scrollRef}
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto px-4 py-4"
      >
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-3">
          {empty ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-16 text-center">
              <p className="text-sm">还没有消息</p>
              <p className="text-xs leading-relaxed text-muted-foreground">说第一句话，开始和{roleLabel}对话。</p>
            </div>
          ) : (
            renderedMessages.map((message, index) => {
              const raw = messageText(message as ChatMessage)
              const persistedTranslation =
                message.role === 'assistant' && message.translation
                  ? message.translation.trim()
                  : ''
              const text =
                message.role === 'assistant'
                  ? persistedTranslation && subtitleMode === 'translated'
                    ? persistedTranslation
                    : persistedTranslation && subtitleMode === 'bilingual'
                      ? `${raw}\n${persistedTranslation}`
                      : subtitle(raw)
                  : raw
              const images = messageImages(message as ChatMessage)
              if (!text && images.length === 0) return null
              const bubbleKey = String(message.dbId ?? message.clientId ?? `${message.role}-${index}`)
              return (
                <MessageRow
                  key={bubbleKey}
                  bubbleKey={bubbleKey}
                  roleId={roleId}
                  message={message as ChatMessage}
                  text={text}
                  images={images}
                  time={formatPreviewTime(message.ts ?? null)}
                  roleLabel={roleLabel}
                  avatarUrl={avatarUrl}
                  avatarRegion={avatarRegion}
                  roleColor={roleColor}
                  isUser={message.role === 'user'}
                  showAvatar={showAvatar}
                />
              )
            })
          )}
          {visible ? (
            <div aria-live="polite">
              <MessageRow
                bubbleKey="streaming-pending"
                roleId={roleId}
                text={visible}
                images={[]}
                time=""
                roleLabel={roleLabel}
                avatarUrl={avatarUrl}
                avatarRegion={avatarRegion}
                roleColor={roleColor}
                isUser={false}
                pending
                showAvatar={showAvatar}
              />
            </div>
          ) : null}
        </div>
      </div>
      {showJump ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="edge absolute bottom-3 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full bg-card px-3 text-xs text-muted-foreground transition-colors hover:text-foreground"
        >
          <ArrowDown className="size-3" />
          回到最新
        </button>
      ) : null}
    </div>
  )
}
