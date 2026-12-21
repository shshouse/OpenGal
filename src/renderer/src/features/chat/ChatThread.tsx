import * as React from 'react'
import { ArrowDown, Loader2, Play, Square } from 'lucide-react'
import type { ChatMessage, RoleAvatarRegion } from '@shared/types'
import { RoleAvatar } from '@/features/role/RoleAvatar'
import { cn } from '@/lib/utils'
import { useChatStore } from '@/features/chat/chatStore'
import { useRoleStore } from '@/features/role/roleStore'
import { useSpokenLineStore } from '@/features/speech/spokenLine'
import { displaySubtitle, subtitleForSegment, useSubtitleStore } from '@/features/speech/subtitles'
import { toggleBubbleVoice, useVoiceBubbleStore } from '@/features/speech/voiceBubblePlayer'
import { messageImages, messageText } from '@/features/chat/sessionPreview'
import { formatClock, formatDivider, layoutThread } from '@/features/chat/threadLayout'

interface Props {
  roleLabel: string
  avatarUrl?: string | null
  avatarRegion?: RoleAvatarRegion
  /** 桌面陪伴小窗不显示头像，字号也收小 */
  showAvatar?: boolean
}

function formatVoiceDuration(ms?: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return ''
  return `${Math.max(1, Math.round(ms / 1000))}″`
}

function HoverTime({ ts }: { ts?: number }): React.JSX.Element | null {
  if (typeof ts !== 'number') return null
  return (
    <span
      title={formatDivider(ts)}
      className="shrink-0 text-xs tabular-nums text-faint opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
    >
      {formatClock(ts)}
    </span>
  )
}

function VoiceButton({
  bubbleKey,
  roleId,
  message,
  text,
}: {
  bubbleKey: string
  roleId: string
  message?: ChatMessage
  text: string
}): React.JSX.Element {
  const voiceActiveKey = useVoiceBubbleStore((s) => s.activeKey)
  const voiceStatus = useVoiceBubbleStore((s) => s.status)
  const playing = voiceActiveKey === bubbleKey && voiceStatus === 'playing'
  const synthesizing = voiceActiveKey === bubbleKey && voiceStatus === 'synthesizing'
  const durationLabel = formatVoiceDuration(message?.voiceDurationMs)

  return (
    <button
      type="button"
      disabled={synthesizing}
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
      title={message?.voiceUrl ? '播放语音' : '生成并播放语音'}
      className={cn(
        '-ml-1.5 inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs transition-colors',
        playing ? 'bg-accent text-foreground' : 'text-faint hover:bg-accent hover:text-foreground',
      )}
    >
      {synthesizing ? (
        <Loader2 className="size-3 animate-spin" />
      ) : playing ? (
        <Square className="size-2.5 fill-current" />
      ) : (
        <Play className="size-3 fill-current" />
      )}
      <span className="tabular-nums">{synthesizing ? '生成中' : playing ? '停止' : durationLabel || '语音'}</span>
    </button>
  )
}

function MessageRow({
  bubbleKey,
  roleId,
  message,
  text,
  images,
  roleLabel,
  avatarUrl,
  avatarRegion,
  isUser,
  pending,
  showAvatar,
  continued,
  afterDivider,
}: {
  bubbleKey: string
  roleId: string | null
  message?: ChatMessage
  text: string
  images: string[]
  roleLabel: string
  avatarUrl?: string | null
  avatarRegion?: RoleAvatarRegion
  isUser: boolean
  pending?: boolean
  showAvatar: boolean
  continued: boolean
  afterDivider: boolean
}): React.JSX.Element {
  const voiceError = useVoiceBubbleStore((s) => (s.activeKey === bubbleKey ? s.errorText : null))
  const canPlayVoice = !isUser && !pending && Boolean(roleId) && Boolean(text.trim())
  const ts = typeof message?.ts === 'number' ? message.ts : undefined

  const bubble = (
    <div
      className={cn(
        'max-w-full rounded-[18px] px-4 py-2.5',
        showAvatar ? 'text-[15px] leading-[1.65]' : 'text-sm leading-relaxed',
        isUser ? 'bubble-self' : 'bg-secondary',
        !continued && (isUser ? 'rounded-tr-md' : 'rounded-tl-md'),
      )}
    >
      {text ? <p className="whitespace-pre-wrap break-words">{text}</p> : null}
      {images.length > 0 ? (
        <div className={cn('flex flex-wrap gap-1.5', text && 'mt-2')}>
          {images.map((url, index) => (
            <img key={index} src={url} alt="附件图片" className="max-h-44 max-w-full rounded-lg object-cover" />
          ))}
        </div>
      ) : null}
    </div>
  )

  return (
    <div
      className={cn(
        'group flex items-start gap-3',
        isUser && 'justify-end',
        afterDivider ? 'mt-0' : continued ? 'mt-1' : 'mt-4',
      )}
    >
      {!isUser && showAvatar ? (
        continued ? (
          <span className="w-8 shrink-0" aria-hidden />
        ) : (
          <RoleAvatar
            src={avatarUrl}
            region={avatarRegion}
            label={roleLabel}
            className="size-8 bg-secondary text-[13px] font-medium text-foreground"
          />
        )
      ) : null}

      {isUser ? (
        <div className="flex min-w-0 max-w-[min(78%,40rem)] items-end gap-2">
          <span className="pb-2.5">
            <HoverTime ts={ts} />
          </span>
          {bubble}
        </div>
      ) : (
        <div className="flex min-w-0 max-w-[min(78%,40rem)] flex-col items-start">
          {bubble}
          {canPlayVoice || voiceError || ts !== undefined ? (
            <div className="mt-1 flex h-6 items-center gap-2 pl-1">
              {canPlayVoice && roleId ? (
                <VoiceButton bubbleKey={bubbleKey} roleId={roleId} message={message} text={text} />
              ) : null}
              <HoverTime ts={ts} />
              {voiceError ? <span className="text-xs text-destructive">{voiceError}</span> : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}

export function ChatThread({ roleLabel, avatarUrl, avatarRegion, showAvatar = true }: Props): React.JSX.Element {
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

  const rows = renderedMessages
    .map((raw, index) => {
      const message = raw as ChatMessage
      const original = messageText(message)
      const translation = message.role === 'assistant' && message.translation ? message.translation.trim() : ''
      const text =
        message.role === 'assistant'
          ? translation && subtitleMode === 'translated'
            ? translation
            : translation && subtitleMode === 'bilingual'
              ? `${original}\n${translation}`
              : subtitle(original)
          : original
      return {
        key: String(message.dbId ?? message.clientId ?? `${message.role}-${index}`),
        message,
        text,
        images: messageImages(message),
      }
    })
    .filter((row) => row.text || row.images.length > 0)

  const slots = layoutThread([
    ...rows.map((row) => ({ role: row.message.role, ts: row.message.ts ?? null })),
    ...(visible ? [{ role: 'assistant', ts: null }] : []),
  ])
  const pendingSlot = visible ? slots[slots.length - 1] : null
  const empty = rows.length === 0 && !visible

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
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">
        <div className="mx-auto flex w-full max-w-3xl flex-col">
          {empty ? (
            <div className="flex flex-col items-center justify-center gap-1.5 py-20 text-center">
              <p className="text-sm">还没有消息</p>
              <p className="text-xs leading-relaxed text-muted-foreground">说第一句话，开始和{roleLabel}聊天。</p>
            </div>
          ) : (
            rows.map((row, index) => {
              const slot = slots[index] ?? { divider: null, continued: false }
              return (
                <React.Fragment key={row.key}>
                  {slot.divider ? (
                    <div className="py-4 text-center text-xs tabular-nums text-faint">{slot.divider}</div>
                  ) : null}
                  <MessageRow
                    bubbleKey={row.key}
                    roleId={roleId}
                    message={row.message}
                    text={row.text}
                    images={row.images}
                    roleLabel={roleLabel}
                    avatarUrl={avatarUrl}
                    avatarRegion={avatarRegion}
                    isUser={row.message.role === 'user'}
                    showAvatar={showAvatar}
                    continued={slot.continued}
                    afterDivider={Boolean(slot.divider)}
                  />
                </React.Fragment>
              )
            })
          )}
          {visible && pendingSlot ? (
            <div aria-live="polite">
              <MessageRow
                bubbleKey="streaming-pending"
                roleId={roleId}
                text={visible}
                images={[]}
                roleLabel={roleLabel}
                avatarUrl={avatarUrl}
                avatarRegion={avatarRegion}
                isUser={false}
                pending
                showAvatar={showAvatar}
                continued={pendingSlot.continued}
                afterDivider={false}
              />
            </div>
          ) : null}
        </div>
      </div>
      {showJump ? (
        <button
          type="button"
          onClick={jumpToLatest}
          className="absolute bottom-3 left-1/2 flex h-8 -translate-x-1/2 items-center gap-1.5 rounded-full bg-popover px-3.5 text-xs text-muted-foreground shadow-lg shadow-black/50 ring-1 ring-white/[0.08] transition-colors hover:bg-accent hover:text-foreground"
        >
          <ArrowDown className="size-3" />
          回到最新
        </button>
      ) : null}
    </div>
  )
}
