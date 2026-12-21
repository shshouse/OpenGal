import * as React from 'react'
import { accentHsl, extractImageColor, isUnsetRoleColor } from '@/lib/roleAccent'

/** 角色强调色：优先用角色自己设的颜色，没设时从头像或立绘取主色；都拿不到时返回 undefined 走全局品牌色 */
export function useRoleAccent(color: string | undefined, imageUrl: string | null | undefined): string | undefined {
  const unset = isUnsetRoleColor(color)
  const [picked, setPicked] = React.useState<{ url: string; hsl: string | null } | null>(null)

  React.useEffect(() => {
    if (!unset || !imageUrl) return
    let cancelled = false
    void extractImageColor(imageUrl).then((hex) => {
      if (!cancelled) setPicked({ url: imageUrl, hsl: hex ? accentHsl(hex) : null })
    })
    return () => {
      cancelled = true
    }
  }, [unset, imageUrl])

  if (!unset && color) return accentHsl(color) ?? undefined
  return picked && picked.url === imageUrl ? (picked.hsl ?? undefined) : undefined
}
