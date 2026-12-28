import * as React from 'react'
import { Check, FolderPlus, Move, Plus, Trash2 } from 'lucide-react'
import type {
  LayeredSpritePatch,
  RoleCardEntry,
  RoleLayeredSpriteConfig,
  RoleOwnedAssetEntry,
} from '@shared/types'
import { Button } from '@/components/ui/button'
import { Checkbox, CheckboxIndicator } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { NativeSelect } from '@/components/ui/native-select'

const PRESET_EMOTIONS = ['neutral', 'happy', 'sad', 'angry', 'surprised', 'shy'] as const
type SlotKey = `emo:${string}` | 'blink' | 'talk'

interface EditablePatch {
  patch: string
  x: number
  y: number
  width?: number
  height?: number
}

function toEditablePatch(spec: string | LayeredSpritePatch | undefined): EditablePatch | null {
  if (!spec) return null
  if (typeof spec === 'string') return { patch: spec, x: 0, y: 0 }
  return {
    patch: spec.patch,
    x: spec.x ?? 0,
    y: spec.y ?? 0,
    ...(spec.width ? { width: spec.width } : {}),
    ...(spec.height ? { height: spec.height } : {}),
  }
}

function serializePatch(p: EditablePatch): string | LayeredSpritePatch {
  if (p.x === 0 && p.y === 0 && !p.width && !p.height) {
    return p.patch
  }
  return {
    patch: p.patch,
    x: Math.round(p.x),
    y: Math.round(p.y),
    ...(p.width && p.width > 0 ? { width: Math.round(p.width) } : {}),
    ...(p.height && p.height > 0 ? { height: Math.round(p.height) } : {}),
  }
}

export function LayeredSpriteCalibrator({
  role,
  onSaved,
}: {
  role: RoleCardEntry
  onSaved: () => void
}): React.JSX.Element {
  const initialCfg = role.performance.layeredSprite
  const [assets, setAssets] = React.useState<RoleOwnedAssetEntry[]>([])
  const [baseRel, setBaseRel] = React.useState(initialCfg?.base ?? '')
  const [baseSize, setBaseSize] = React.useState<{ w: number; h: number }>({
    w: initialCfg?.width ?? 1280,
    h: initialCfg?.height ?? 1280,
  })
  const [expressions, setExpressions] = React.useState<Record<string, EditablePatch>>(() => {
    const out: Record<string, EditablePatch> = {}
    if (initialCfg?.expressions) {
      for (const [k, v] of Object.entries(initialCfg.expressions)) {
        const parsed = toEditablePatch(v)
        if (parsed) out[k] = parsed
      }
    }
    return out
  })
  const [blinkPatch, setBlinkPatch] = React.useState<EditablePatch | null>(() =>
    toEditablePatch(initialCfg?.blinkPatch),
  )
  const [talkPatch, setTalkPatch] = React.useState<EditablePatch | null>(() =>
    toEditablePatch(initialCfg?.talkPatch),
  )
  const [activeSlot, setActiveSlot] = React.useState<SlotKey>('emo:happy')
  const [customEmotion, setCustomEmotion] = React.useState('')
  const [showBounds, setShowBounds] = React.useState(true)
  const [patchNaturalSizes, setPatchNaturalSizes] = React.useState<
    Record<string, { w: number; h: number }>
  >({})
  const [saving, setSaving] = React.useState(false)
  const [notice, setNotice] = React.useState('')
  const [error, setError] = React.useState('')

  const svgRef = React.useRef<SVGSVGElement | null>(null)
  const dragStateRef = React.useRef<{
    startClientX: number
    startClientY: number
    origX: number
    origY: number
  } | null>(null)

  const urlByRel = React.useMemo(() => {
    const map = new Map<string, string>()
    for (const item of assets) map.set(item.relPath, item.url)
    return map
  }, [assets])

  const loadAssets = React.useCallback(async () => {
    const res = await window.opengal.role.listAssets(role.id, 'image')
    if (res.success && res.data) {
      setAssets(res.data)
      if (!baseRel && res.data.length > 0) {
        const preferred =
          res.data.find((a) => /base|body|idle/i.test(a.relPath)) ?? res.data[0]
        if (preferred) setBaseRel(preferred.relPath)
      }
    }
  }, [role.id, baseRel])

  React.useEffect(() => {
    void loadAssets()
  }, [loadAssets])

  function getActivePatch(): EditablePatch | null {
    if (activeSlot === 'blink') return blinkPatch
    if (activeSlot === 'talk') return talkPatch
    const emo = activeSlot.slice(4)
    return expressions[emo] ?? null
  }

  function updateActivePatch(next: EditablePatch | null): void {
    if (activeSlot === 'blink') {
      setBlinkPatch(next)
      return
    }
    if (activeSlot === 'talk') {
      setTalkPatch(next)
      return
    }
    const emo = activeSlot.slice(4)
    setExpressions((prev) => {
      const copy = { ...prev }
      if (next) copy[emo] = next
      else delete copy[emo]
      return copy
    })
  }

  const currentPatch = getActivePatch()
  const baseUrl = urlByRel.get(baseRel) ?? role.layeredSpriteFrames?.baseUrl ?? ''
  const currentPatchUrl = currentPatch ? (urlByRel.get(currentPatch.patch) ?? '') : ''

  React.useEffect(() => {
    if (!currentPatchUrl || patchNaturalSizes[currentPatchUrl]) return
    const img = new Image()
    img.onload = () => {
      if (img.naturalWidth > 0 && img.naturalHeight > 0) {
        setPatchNaturalSizes((prev) => ({
          ...prev,
          [currentPatchUrl]: { w: img.naturalWidth, h: img.naturalHeight },
        }))
      }
    }
    img.src = currentPatchUrl
  }, [currentPatchUrl, patchNaturalSizes])

  async function handleImportImage(forBase: boolean): Promise<void> {
    setError('')
    const res = await window.opengal.role.importAsset(
      role.id,
      'image',
      forBase ? 'sprites' : 'sprites/patches',
    )
    if (!res.success) {
      setError(res.error ?? '导入图片失败')
      return
    }
    if (!res.data) return
    await loadAssets()
    if (forBase) {
      setBaseRel(res.data.relPath)
    } else {
      updateActivePatch({
        patch: res.data.relPath,
        x: currentPatch?.x ?? 0,
        y: currentPatch?.y ?? 0,
        ...(currentPatch?.width ? { width: currentPatch.width } : {}),
        ...(currentPatch?.height ? { height: currentPatch.height } : {}),
      })
    }
  }

  function handlePointerDown(e: React.PointerEvent<SVGSVGElement>): void {
    if (!currentPatch || !svgRef.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    dragStateRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: currentPatch.x,
      origY: currentPatch.y,
    }
  }

  function handlePointerMove(e: React.PointerEvent<SVGSVGElement>): void {
    const drag = dragStateRef.current
    if (!drag || !currentPatch || !svgRef.current) return
    const rect = svgRef.current.getBoundingClientRect()
    if (rect.width <= 0 || rect.height <= 0) return
    const scale = Math.min(rect.width / baseSize.w, rect.height / baseSize.h)
    if (scale <= 0) return
    const dx = Math.round((e.clientX - drag.startClientX) / scale)
    const dy = Math.round((e.clientY - drag.startClientY) / scale)
    updateActivePatch({
      ...currentPatch,
      x: drag.origX + dx,
      y: drag.origY + dy,
    })
  }

  function handlePointerUp(e: React.PointerEvent<SVGSVGElement>): void {
    if (dragStateRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId)
      } catch {
        /* ignore */
      }
      dragStateRef.current = null
    }
  }

  function addCustomEmotion(): void {
    const clean = customEmotion.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '')
    if (!clean) return
    setActiveSlot(`emo:${clean}`)
    setCustomEmotion('')
  }

  async function handleSave(): Promise<void> {
    if (!baseRel.trim()) {
      setError('请先选择一张身体底图')
      return
    }
    setSaving(true)
    setError('')
    setNotice('')
    const serializedExpressions: Record<string, string | LayeredSpritePatch> = {}
    for (const [emo, p] of Object.entries(expressions)) {
      if (p.patch.trim()) serializedExpressions[emo] = serializePatch(p)
    }
    const cfg: RoleLayeredSpriteConfig = {
      base: baseRel.trim(),
      width: baseSize.w,
      height: baseSize.h,
      ...(Object.keys(serializedExpressions).length > 0
        ? { expressions: serializedExpressions }
        : {}),
      ...(blinkPatch?.patch ? { blinkPatch: serializePatch(blinkPatch) } : {}),
      ...(talkPatch?.patch ? { talkPatch: serializePatch(talkPatch) } : {}),
    }
    const res = await window.opengal.role.saveCard(role.id, {
      persona: role.persona,
      performanceMode: 'layered-sprite',
      layeredSprite: cfg,
    })
    setSaving(false)
    if (!res.success) {
      setError(res.error ?? '保存差分立绘失败')
      return
    }
    setNotice('已保存并启用差分立绘')
    onSaved()
  }

  const allEmotionKeys = Array.from(
    new Set([...PRESET_EMOTIONS, ...Object.keys(expressions)]),
  )
  const measuredPatch = currentPatchUrl ? patchNaturalSizes[currentPatchUrl] : undefined
  const patchRenderW = currentPatch?.width ?? measuredPatch?.w ?? baseSize.w
  const patchRenderH = currentPatch?.height ?? measuredPatch?.h ?? baseSize.h

  return (
    <div className="geist-surface space-y-4 p-4">
      <div className="space-y-1">
        <div className="text-xs font-medium">差分叠层立绘校准（基底立绘 + 表情贴片）</div>
        <p className="text-xs text-muted-foreground">
          选择固定身体底图后，为各表情指定局部面部贴片；可直接在右侧画布按住鼠标拖动对齐坐标。
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-[1fr_260px]">
        <div className="space-y-3">
          <div className="space-y-1.5">
            <label className="text-xs font-medium">身体底图</label>
            <div className="flex gap-2">
              <NativeSelect
                value={baseRel}
                onChange={(e) => setBaseRel(e.target.value)}
                className="h-8 text-xs"
              >
                <option value="">选择角色目录内的底图...</option>
                {assets.map((item) => (
                  <option key={item.relPath} value={item.relPath}>
                    {item.relPath}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 text-xs"
                onClick={() => void handleImportImage(true)}
              >
                <FolderPlus className="size-3.5" />
                导入底图
              </Button>
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium">编辑槽位</label>
            <div className="flex flex-wrap gap-1.5">
              {allEmotionKeys.map((emo) => {
                const key: SlotKey = `emo:${emo}`
                const configured = Boolean(expressions[emo]?.patch)
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setActiveSlot(key)}
                    className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                      activeSlot === key
                        ? 'bg-foreground text-background'
                        : configured
                          ? 'bg-online/15 text-foreground ring-1 ring-inset ring-online/35'
                          : 'bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                    }`}
                  >
                    {emo}
                  </button>
                )
              })}
              <button
                type="button"
                onClick={() => setActiveSlot('blink')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeSlot === 'blink'
                    ? 'bg-foreground text-background'
                    : blinkPatch?.patch
                      ? 'bg-online/15 text-foreground ring-1 ring-inset ring-online/35'
                      : 'bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                眨眼 (blink)
              </button>
              <button
                type="button"
                onClick={() => setActiveSlot('talk')}
                className={`rounded-lg px-2.5 py-1 text-xs font-medium transition-colors ${
                  activeSlot === 'talk'
                    ? 'bg-foreground text-background'
                    : talkPatch?.patch
                      ? 'bg-online/15 text-foreground ring-1 ring-inset ring-online/35'
                      : 'bg-secondary text-muted-foreground hover:bg-accent hover:text-foreground'
                }`}
              >
                说话口型 (talk)
              </button>
            </div>
            <div className="flex gap-1.5 pt-1">
              <Input
                value={customEmotion}
                onChange={(e) => setCustomEmotion(e.target.value)}
                placeholder="新增自定义情绪名 (如 smug)"
                className="h-8 text-xs"
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 text-xs"
                onClick={addCustomEmotion}
              >
                <Plus className="size-3.5" />
                添加
              </Button>
            </div>
          </div>

          <div className="space-y-2.5 rounded-lg border border-border bg-background p-3.5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium">
                当前贴片：{activeSlot.startsWith('emo:') ? activeSlot.slice(4) : activeSlot}
              </span>
              {currentPatch ? (
                <button
                  type="button"
                  onClick={() => updateActivePatch(null)}
                  className="inline-flex items-center gap-1 text-xs text-destructive hover:underline"
                >
                  <Trash2 className="size-3" />
                  清除此槽位
                </button>
              ) : null}
            </div>

            <div className="flex gap-2">
              <NativeSelect
                value={currentPatch?.patch ?? ''}
                onChange={(e) => {
                  const val = e.target.value
                  if (!val) {
                    updateActivePatch(null)
                  } else {
                    updateActivePatch({
                      patch: val,
                      x: currentPatch?.x ?? 0,
                      y: currentPatch?.y ?? 0,
                      ...(currentPatch?.width ? { width: currentPatch.width } : {}),
                      ...(currentPatch?.height ? { height: currentPatch.height } : {}),
                    })
                  }
                }}
                className="h-8 text-xs"
              >
                <option value="">未绑定贴片（显示原底图）</option>
                {assets.map((item) => (
                  <option key={item.relPath} value={item.relPath}>
                    {item.relPath}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 shrink-0 text-xs"
                onClick={() => void handleImportImage(false)}
              >
                <FolderPlus className="size-3.5" />
                导入贴片
              </Button>
            </div>

            {currentPatch ? (
              <div className="grid grid-cols-2 gap-2 pt-1 sm:grid-cols-4">
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">X 坐标</span>
                  <Input
                    type="number"
                    value={currentPatch.x}
                    onChange={(e) =>
                      updateActivePatch({ ...currentPatch, x: Number(e.target.value) || 0 })
                    }
                    className="h-7 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">Y 坐标</span>
                  <Input
                    type="number"
                    value={currentPatch.y}
                    onChange={(e) =>
                      updateActivePatch({ ...currentPatch, y: Number(e.target.value) || 0 })
                    }
                    className="h-7 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">缩放宽 (选填)</span>
                  <Input
                    type="number"
                    value={currentPatch.width ?? ''}
                    placeholder={measuredPatch ? String(measuredPatch.w) : '原宽'}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      const next = { ...currentPatch }
                      if (v > 0) next.width = v
                      else delete next.width
                      updateActivePatch(next)
                    }}
                    className="h-7 text-xs"
                  />
                </label>
                <label className="space-y-1 text-xs">
                  <span className="text-muted-foreground">缩放高 (选填)</span>
                  <Input
                    type="number"
                    value={currentPatch.height ?? ''}
                    placeholder={measuredPatch ? String(measuredPatch.h) : '原高'}
                    onChange={(e) => {
                      const v = Number(e.target.value)
                      const next = { ...currentPatch }
                      if (v > 0) next.height = v
                      else delete next.height
                      updateActivePatch(next)
                    }}
                    className="h-7 text-xs"
                  />
                </label>
              </div>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              type="button"
              size="sm"
              disabled={saving || !baseRel}
              onClick={() => void handleSave()}
            >
              <Check className="size-3.5" />
              {saving ? '保存中...' : '保存并启用差分立绘'}
            </Button>
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
              <span className="relative inline-flex">
                <Checkbox
                  checked={showBounds}
                  onChange={(e) => setShowBounds(e.target.checked)}
                />
                <CheckboxIndicator />
              </span>
              显示贴片辅助框
            </label>
            {notice ? <span className="text-xs text-emerald-400">{notice}</span> : null}
            {error ? <span className="text-xs text-destructive">{error}</span> : null}
          </div>
        </div>

        <div className="geist-grid-bg flex flex-col items-center justify-center rounded-lg border border-border bg-background p-2.5">
          {baseUrl ? (
            <>
              <img
                src={baseUrl}
                alt=""
                className="hidden"
                onLoad={(e) => {
                  const img = e.currentTarget
                  if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                    setBaseSize({ w: img.naturalWidth, h: img.naturalHeight })
                  }
                }}
              />
              <svg
                ref={svgRef}
                viewBox={`0 0 ${baseSize.w} ${baseSize.h}`}
                onPointerDown={handlePointerDown}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className={`h-72 w-full select-none ${currentPatch ? 'cursor-move' : ''}`}
              >
                <image
                  href={baseUrl}
                  x={0}
                  y={0}
                  width={baseSize.w}
                  height={baseSize.h}
                  preserveAspectRatio="xMidYMax meet"
                />
                {currentPatch && currentPatchUrl ? (
                  <>
                    <image
                      href={currentPatchUrl}
                      x={currentPatch.x}
                      y={currentPatch.y}
                      width={patchRenderW}
                      height={patchRenderH}
                    />
                    {showBounds ? (
                      <rect
                        x={currentPatch.x}
                        y={currentPatch.y}
                        width={patchRenderW}
                        height={patchRenderH}
                        fill="none"
                        stroke="#10b981"
                        strokeWidth={Math.max(2, Math.round(baseSize.w / 320))}
                        strokeDasharray="8 6"
                      />
                    ) : null}
                  </>
                ) : null}
              </svg>
              <div className="mt-1 flex items-center gap-1 text-[11px] text-muted-foreground">
                <Move className="size-3" />
                <span>
                  底图 {baseSize.w}×{baseSize.h}
                  {currentPatch ? ` · 拖动贴片可实时校准 (${currentPatch.x}, ${currentPatch.y})` : ''}
                </span>
              </div>
            </>
          ) : (
            <p className="px-4 text-center text-xs text-muted-foreground">
              选择或导入身体底图后在此处实时预览叠层对齐效果
            </p>
          )}
        </div>
      </div>
    </div>
  )
}
