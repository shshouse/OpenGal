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
  return `${Math.max(1, Math.round(ms / 1000))}s`
}

function HoverTime({ ts, alwaysVisible = false }: { ts?: number; alwaysVisible?: boolean }): React.JSX.Element | null {
  if (typeof ts !== 'number') return null
  return (
    <span
      title={formatDivider(ts)}
      className={cn(
        'shrink-0 font-mono text-[11px] tabular-nums text-faint transition-opacity',
        !alwaysVisible && 'opacity-0 group-focus-within:opacity-100 group-hover:opacity-100',
      )}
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
        'inline-flex h-6 items-center gap-1.5 rounded-md border px-2 font-mono text-[11px] transition-colors',
        playing
          ? 'border-foreground/40 bg-accent text-foreground'
          : 'border-border bg-background text-muted-foreground hover:border-foreground/30 hover:text-foreground',
      )}
    >
      {synthesizing ? (
        <Loader2 className="size-3 animate-spin" />
      ) : playing ? (
        <Square className="size-2.5 fill-current" />
      ) : (
        <Play className="size-2.5 fill-current" />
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

  const card = (
    <div
      className={cn(
        'max-w-full rounded-lg border px-3.5 py-2.5 shadow-surface',
        showAvatar ? 'text-[14px] leading-[1.68]' : 'text-[13px] leading-relaxed',
        isUser
          ? 'border-foreground/20 bg-secondary text-foreground'
          : 'border-border bg-card text-foreground',
      )}
    >
      {text ? (
        <p className="whitespace-pre-wrap break-words">
          {text}
          {pending ? (
            <span className="ml-1 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse bg-foreground/75" aria-hidden />
          ) : null}
        </p>
      ) : null}
      {images.length > 0 ? (
        <div className={cn('flex flex-wrap gap-1.5', text && 'mt-2')}>
          {images.map((url, index) => (
            <img
              key={index}
              src={url}
              alt="附件图片"
              className="max-h-44 max-w-full rounded-md border border-border object-cover"
            />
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
        afterDivider ? 'mt-0' : continued ? 'mt-1.5' : 'mt-5',
      )}
    >
      {!isUser && showAvatar ? (
        continued ? (
          <span className="w-7 shrink-0" aria-hidden />
        ) : (
          <RoleAvatar
            src={avatarUrl}
            region={avatarRegion}
            label={roleLabel}
            className="mt-0.5 size-7 text-xs font-medium text-foreground"
          />
        )
      ) : null}

      {isUser ? (
        <div className="flex min-w-0 max-w-[min(78%,38rem)] items-end gap-2.5">
          <span className="pb-2">
            <HoverTime ts={ts} />
          </span>
          {card}
        </div>
      ) : (
        <div className="flex min-w-0 max-w-[min(82%,40rem)] flex-col items-start">
          {!continued && showAvatar ? (
            <div className="mb-1 flex items-baseline gap-2 pl-0.5">
              <span className="text-xs font-medium text-foreground/90">{roleLabel}</span>
              <HoverTime ts={ts} alwaysVisible />
            </div>
          ) : null}
          {card}
          {canPlayVoice || voiceError || (continued && ts !== undefined) ? (
            <div className="mt-1.5 flex min-h-6 flex-wrap items-center gap-2">
              {canPlayVoice && roleId ? (
                <VoiceButton bubbleKey={bubbleKey} roleId={roleId} message={message} text={text} />
              ) : null}
              {continued || !showAvatar ? <HoverTime ts={ts} /> : null}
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
      <div ref={scrollRef} onScroll={handleScroll} className="min-h-0 flex-1 overflow-y-auto px-6 pb-4 pt-2">
        <div className="mx-auto flex w-full max-w-[760px] flex-col">
          {empty ? (
            <div className="flex flex-col items-center justify-center py-24">
              <div className="geist-surface flex max-w-sm flex-col items-center gap-2.5 px-7 py-7 text-center">
                {showAvatar ? (
                  <RoleAvatar
                    src={avatarUrl}
                    region={avatarRegion}
                    label={roleLabel}
                    className="size-10 text-sm font-medium text-foreground"
                  />
                ) : null}
                <p className="text-sm font-medium text-foreground">与 {roleLabel} 开始对话</p>
                <p className="text-xs leading-relaxed text-muted-foreground">
                  在下方输入栏发送第一句话，或开启语音直接呼唤她。
                </p>
              </div>
            </div>
          ) : (
            rows.map((row, index) => {
              const slot = slots[index] ?? { divider: null, continued: false }
              return (
                <React.Fragment key={row.key}>
                  {slot.divider ? (
                    <div className="flex items-center gap-3 py-5">
                      <span className="h-px flex-1 bg-border/75" aria-hidden />
                      <span className="font-mono text-[11px] tabular-nums text-faint">{slot.divider}</span>
                      <span className="h-px flex-1 bg-border/75" aria-hidden />
                    </div>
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
          className="geist-float absolute bottom-3 left-1/2 flex h-7 -translate-x-1/2 items-center gap-1.5 rounded-full px-3 font-mono text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <ArrowDown className="size-3" />
          回到最新
        </button>
      ) : null}
    </div>
  )
}
