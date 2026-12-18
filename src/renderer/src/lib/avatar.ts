import type { RoleCardEntry } from '@shared/types'
import { getImageHeadCrop } from './headCrop'

export interface RolePortraitSource {
  url: string
  /** 整图立绘或差分底图需要自动裁头；独立 avatarFile 或已手选头像框则直接展示 */
  needsHeadCrop: boolean
}

export function resolveRolePortraitSource(role: RoleCardEntry | null | undefined): RolePortraitSource | null {
  if (!role) return null
  if (role.avatarFileUrl) {
    return { url: role.avatarFileUrl, needsHeadCrop: false }
  }
  const activeOutfit = role.outfitEntries?.find(
    (item) => item.id === (role.activeOutfitId ?? role.performance.defaultOutfit),
  )
  const rawPortrait =
    activeOutfit?.spriteFrames?.idle ??
    activeOutfit?.layeredSpriteFrames?.baseUrl ??
    role.spriteFrames?.idle ??
    role.layeredSpriteFrames?.baseUrl ??
    role.outfitEntries?.find((item) => item.spriteFrames?.idle)?.spriteFrames?.idle ??
    role.outfitEntries?.find((item) => item.layeredSpriteFrames?.baseUrl)?.layeredSpriteFrames?.baseUrl ??
    null
  if (!rawPortrait) return null
  return {
    url: rawPortrait,
    needsHeadCrop: !role.performance.avatar,
  }
}

export function resolveRoleAvatarSrc(
  role: RoleCardEntry | null | undefined,
  fallbackUrl?: string | null,
): string | null {
  if (!role) return fallbackUrl ?? null
  if (role.avatarFileUrl) return role.avatarFileUrl
  if (fallbackUrl) return fallbackUrl
  return resolveRolePortraitSource(role)?.url ?? null
}

/** 立绘整图先裁出头部，避免小方框里只看到衣服或腿 */
export async function cropImageHead(url: string): Promise<string | null> {
  try {
    const response = await fetch(url)
    if (!response.ok) return null
    const bitmap = await createImageBitmap(await response.blob())
    const crop = getImageHeadCrop(bitmap.width, bitmap.height)
    if (crop.size <= 0) {
      bitmap.close()
      return null
    }
    const canvas = document.createElement('canvas')
    canvas.width = crop.size
    canvas.height = crop.size
    const context = canvas.getContext('2d')
    if (!context) {
      bitmap.close()
      return null
    }
    context.drawImage(bitmap, crop.x, crop.y, crop.size, crop.size, 0, 0, crop.size, crop.size)
    bitmap.close()
    return canvas.toDataURL('image/png')
  } catch {
    return null
  }
}
