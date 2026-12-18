import * as React from 'react'
import type { LayeredSpriteFrames, ResolvedLayeredPatch } from '@shared/types'
import { pipelineBus } from '@/features/pipeline/pipelineBus'
import { useStartupStore } from '@/shell/startupStore'
import './sprite.css'

/**
 * Galgame 差分叠层立绘组件：
 * 支持《千恋＊万花》等视觉小说解包资源的「固定身体底图 + 坐标局部表情贴片 (x, y)」与「同尺寸透明表情层叠」。
 */
export function LayeredSpriteStage({
  frames,
  roleId,
  sleeping,
  mate = false,
}: {
  frames: LayeredSpriteFrames
  roleId: string
  sleeping: boolean
  mate?: boolean
}): React.JSX.Element {
  const [blink, setBlink] = React.useState(false)
  const [speaking, setSpeaking] = React.useState(false)
  const [mouth, setMouth] = React.useState(false)
  const [emotion, setEmotion] = React.useState('neutral')
  const [naturalSize, setNaturalSize] = React.useState<{ w: number; h: number }>({
    w: frames.width ?? 1080,
    h: frames.height ?? 1920,
  })
  const [patchSizes, setPatchSizes] = React.useState<Record<string, { w: number; h: number }>>({})

  React.useEffect(() => {
    const urls = new Set<string>()
    for (const item of Object.values(frames.expressions)) urls.add(item.url)
    if (frames.blink) urls.add(frames.blink.url)
    if (frames.talk) urls.add(frames.talk.url)
    let cancelled = false
    for (const url of urls) {
      const img = new Image()
      img.onload = () => {
        if (cancelled || img.naturalWidth <= 0 || img.naturalHeight <= 0) return
        setPatchSizes((prev) =>
          prev[url]?.w === img.naturalWidth && prev[url]?.h === img.naturalHeight
            ? prev
            : { ...prev, [url]: { w: img.naturalWidth, h: img.naturalHeight } },
        )
      }
      img.src = url
    }
    return () => {
      cancelled = true
    }
  }, [frames])

  React.useEffect(() => {
    setSpeaking(false)
    setEmotion('neutral')
    const offPlay = pipelineBus.on('tts:playback', (event) => {
      if (!event.roleId || event.roleId === roleId) setSpeaking(event.speaking)
    })
    const offSeg = pipelineBus.on('tts:segmentStart', (event) => {
      if ((!event.roleId || event.roleId === roleId) && event.emotion) {
        setEmotion(event.emotion)
      }
    })
    const offDialog = pipelineBus.on('llm:dialog', (event) => {
      if ((!event.roleId || event.roleId === roleId) && event.emotion) {
        setEmotion(event.emotion)
      }
    })
    const offMate = mate
      ? window.opengal.mate.onUpdate((payload) => {
          if (payload.type !== 'performance') return
          if (payload.emotion && (!payload.roleId || payload.roleId === roleId)) {
            setEmotion(payload.emotion)
          }
          if (payload.speaking !== undefined && (!payload.roleId || payload.roleId === roleId)) {
            setSpeaking(payload.speaking)
          }
        })
      : () => {}
    return () => {
      offPlay()
      offSeg()
      offDialog()
      offMate()
    }
  }, [roleId, mate])

  React.useEffect(() => {
    if (sleeping) {
      setBlink(true)
      setSpeaking(false)
      return
    }
    setBlink(false)
    let next = 0
    let open = 0
    const schedule = (): void => {
      next = window.setTimeout(() => {
        setBlink(true)
        open = window.setTimeout(() => {
          setBlink(false)
          schedule()
        }, 140)
      }, 3200 + Math.random() * 2800)
    }
    schedule()
    return () => {
      window.clearTimeout(next)
      window.clearTimeout(open)
    }
  }, [sleeping, roleId])

  React.useEffect(() => {
    if (!speaking || sleeping) {
      setMouth(false)
      return
    }
    setMouth(true)
    const timer = window.setInterval(() => setMouth((v) => !v), 170)
    return () => window.clearInterval(timer)
  }, [speaking, sleeping])

  const activeEmotionPatch: ResolvedLayeredPatch | undefined =
    frames.expressions[emotion] ?? frames.expressions.neutral
  const activeBlinkPatch = blink ? frames.blink : undefined
  const activeTalkPatch = mouth ? frames.talk : undefined

  const logicalW = frames.width ?? naturalSize.w
  const logicalH = frames.height ?? naturalSize.h

  const renderOverlay = (patch: ResolvedLayeredPatch | undefined, key: string): React.JSX.Element | null => {
    if (!patch) return null
    const measured = patchSizes[patch.url]
    const explicitW = patch.width ?? measured?.w
    const explicitH = patch.height ?? measured?.h
    const isFullOverlay =
      patch.x === 0 &&
      patch.y === 0 &&
      !patch.width &&
      !patch.height &&
      (!measured || (measured.w === logicalW && measured.h === logicalH))
    if (isFullOverlay) {
      return (
        <image
          key={key}
          href={patch.url}
          x={0}
          y={0}
          width={logicalW}
          height={logicalH}
          preserveAspectRatio="xMidYMax meet"
        />
      )
    }
    return (
      <image
        key={key}
        href={patch.url}
        x={patch.x}
        y={patch.y}
        width={explicitW ?? logicalW}
        height={explicitH ?? logicalH}
      />
    )
  }

  return (
    <div
      className="flex h-full w-full items-end justify-center overflow-hidden"
      style={{ background: mate ? 'transparent' : undefined }}
    >
      <img
        src={frames.baseUrl}
        alt=""
        className="hidden"
        onLoad={(e) => {
          const img = e.currentTarget
          if (img.naturalWidth > 0 && img.naturalHeight > 0 && (!frames.width || !frames.height)) {
            setNaturalSize({ w: img.naturalWidth, h: img.naturalHeight })
          }
          if (!mate) useStartupStore.getState().reportLive2d('ok')
        }}
        onError={() => {
          if (!mate) useStartupStore.getState().reportLive2d('failed', '差分立绘底图加载失败')
        }}
      />
      <svg
        viewBox={`0 0 ${logicalW} ${logicalH}`}
        className={`h-full max-w-full select-none ${sleeping ? '' : 'sprite-breathe'}`}
        style={{
          filter: sleeping ? 'saturate(0.55) brightness(0.7)' : undefined,
        }}
      >
        <image
          href={frames.baseUrl}
          x={0}
          y={0}
          width={logicalW}
          height={logicalH}
          preserveAspectRatio="xMidYMax meet"
        />
        {renderOverlay(activeEmotionPatch, `emo-${emotion}`)}
        {renderOverlay(activeBlinkPatch, 'blink')}
        {renderOverlay(activeTalkPatch, 'talk')}
      </svg>
    </div>
  )
}
