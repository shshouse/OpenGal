import * as React from 'react'
import type { Live2DModelConfig, RoleAvatarRegion, RoleCardEntry } from '@shared/types'
import { Live2DStage } from '@/components/live2d/Live2DStage'
import { RoleAvatar } from '@/components/role/RoleAvatar'
import { LayeredSpriteStage } from '@/components/sprite/LayeredSpriteStage'
import { SpriteStage } from '@/components/sprite/SpriteStage'
import { SpineStage } from '@/components/spine/SpineStage'

interface Props {
  role: RoleCardEntry | null
  model: Live2DModelConfig | null
  sleeping: boolean
  outfitId?: string
  transparent?: boolean
  mate?: boolean
  previewPortraitUrl?: string | null
  onTransformChange?: (next: { scale: number; xRatio: number; yRatio: number }) => void
  onSnapshot?: (dataUrl: string) => void
  avatarRegion?: RoleAvatarRegion
  captureRequest?: number
  onCapture?: (dataUrl: string) => void
}

export function RoleStageCanvas({
  role,
  model,
  sleeping,
  outfitId,
  transparent = false,
  mate = false,
  previewPortraitUrl,
  onTransformChange,
  onSnapshot,
  avatarRegion,
  captureRequest,
  onCapture,
}: Props): React.JSX.Element {
  if (previewPortraitUrl) {
    return (
      <div className="flex h-full w-full items-center justify-center p-4">
        <img
          src={previewPortraitUrl}
          alt="工坊立绘预览"
          className="max-h-full max-w-full object-contain select-none"
          draggable={false}
        />
      </div>
    )
  }

  const chosenOutfitId = outfitId ?? role?.activeOutfitId ?? role?.performance.defaultOutfit
  const activeOutfit = role?.outfitEntries?.find((item) => item.id === chosenOutfitId)

  // 1. Spine 骨骼模式（服装级或顶层角色级，如早濑优香）
  if (activeOutfit?.mode === 'spine' && activeOutfit.spineSkelUrl && activeOutfit.spineAtlasUrl) {
    return (
      <SpineStage
        key={`${role?.id}:${activeOutfit.id}`}
        skelUrl={activeOutfit.spineSkelUrl}
        atlasUrl={activeOutfit.spineAtlasUrl}
        roleId={role?.id}
        sleeping={sleeping}
        mate={mate}
        scale={activeOutfit.spine?.scale}
      />
    )
  }
  if (!activeOutfit && role?.performance.mode === 'spine' && role.spineSkelUrl && role.spineAtlasUrl) {
    return (
      <SpineStage
        key={`${role.id}:spine`}
        skelUrl={role.spineSkelUrl}
        atlasUrl={role.spineAtlasUrl}
        roleId={role.id}
        sleeping={sleeping}
        mate={mate}
        scale={role.performance.spine?.scale}
      />
    )
  }

  // 2. Galgame 差分叠层立绘模式（layered-sprite）
  const layeredFrames =
    activeOutfit?.mode === 'layered-sprite' && activeOutfit.layeredSpriteFrames
      ? activeOutfit.layeredSpriteFrames
      : role?.layeredSpriteFrames
  if (layeredFrames && role) {
    return (
      <LayeredSpriteStage
        frames={layeredFrames}
        roleId={role.id}
        sleeping={sleeping}
        mate={mate}
      />
    )
  }

  // 3. 整图切换立绘模式（sprite）
  const spriteFrames =
    activeOutfit?.mode === 'sprite' && activeOutfit.spriteFrames
      ? activeOutfit.spriteFrames
      : role?.performance.mode === 'sprite'
        ? role.spriteFrames
        : undefined
  if (spriteFrames && role) {
    return (
      <SpriteStage
        frames={spriteFrames}
        roleId={role.id}
        sleeping={sleeping}
        mate={mate}
      />
    )
  }

  // 4. 无外观纯文字/头像模式（mode === 'none'）：绝不串用其他角色的默认 Live2D 模型
  if (role?.performance.mode === 'none') {
    const label = role.displayName ?? role.name
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-3 p-6 text-center">
        <RoleAvatar
          src={role.avatarFileUrl ?? null}
          region={role.performance.avatar}
          label={label}
          className="size-24 rounded-2xl border text-2xl font-semibold"
        />
        <div className="text-sm font-medium">{label}</div>
        <p className="max-w-[200px] text-xs leading-relaxed text-muted-foreground">
          纯文字陪伴角色，可在角色档案中随时补充头像或立绘外观。
        </p>
      </div>
    )
  }

  // 5. Live2D 模式
  return (
    <Live2DStage
      model={model}
      sleeping={sleeping}
      transparent={transparent}
      interactive={!mate}
      transformGestures={!mate}
      onChange={onTransformChange}
      onSnapshot={onSnapshot}
      avatarRegion={avatarRegion}
      captureRequest={captureRequest}
      onCapture={onCapture}
    />
  )
}
