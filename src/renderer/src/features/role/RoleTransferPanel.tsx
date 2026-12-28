import * as React from 'react'
import { Archive, FolderOutput, Share2, Trash2 } from 'lucide-react'
import type { RoleCardEntry } from '@shared/types'
import { Button } from '@/components/ui/button'
import { useRoleStore } from '@/features/role/roleStore'
import { AppearancePanel } from './AppearancePanel'

interface Props {
  role: RoleCardEntry
  onDeleted: () => void
  onOpenDisplaySettings: () => void
  onOpenTtsSettings: () => void
  onOpenModelSettings: () => void
  avatarSrc?: string | null
  onRequestAvatarSrc?: () => void
  onAvatarSaved?: () => void
}

export function RoleTransferPanel({
  role,
  onDeleted,
  onOpenDisplaySettings,
  onOpenTtsSettings,
  onOpenModelSettings,
  avatarSrc,
  onRequestAvatarSrc,
  onAvatarSaved,
}: Props): React.JSX.Element {
  const [notice, setNotice] = React.useState('')
  const [error, setError] = React.useState('')
  const [confirmDelete, setConfirmDelete] = React.useState(false)

  async function handleExportPureCard(): Promise<void> {
    setError('')
    setNotice('')
    const res = await window.opengal.role.exportCardZip(role.id)
    if (!res.success) {
      setError(res.error ?? '导出角色卡失败')
      return
    }
    if (res.data) {
      setNotice(`已导出纯净角色卡：${res.data}`)
    }
  }

  async function handleExportBackupZip(): Promise<void> {
    setError('')
    setNotice('')
    const res = await window.opengal.role.exportBackupZip(role.id)
    if (!res.success) {
      setError(res.error ?? '备份角色档案失败')
      return
    }
    if (res.data) {
      setNotice(`已备份完整角色压缩包：${res.data}`)
    }
  }

  async function handleExportFolder(): Promise<void> {
    setError('')
    setNotice('')
    const res = await window.opengal.role.exportFolder(role.id)
    if (!res.success) {
      setError(res.error ?? '导出角色目录失败')
      return
    }
    if (res.data) {
      setNotice(`已导出完整角色目录：${res.data}`)
    }
  }

  async function handleDeleteRole(): Promise<void> {
    const res = await window.opengal.role.delete(role.id)
    if (!res.success) {
      setError(res.error ?? '移除角色失败')
      return
    }
    await useRoleStore.getState().loadRoles()
    onDeleted()
  }

  return (
    <div className="flex flex-col gap-6">
      <AppearancePanel
        role={role}
        avatarSrc={avatarSrc}
        onRequestAvatarSrc={onRequestAvatarSrc}
        onAvatarSaved={onAvatarSaved}
        onOpenDisplaySettings={onOpenDisplaySettings}
        onOpenTtsSettings={onOpenTtsSettings}
        onOpenModelSettings={onOpenModelSettings}
      />

      <section className="flex flex-col gap-3 border-t border-border/50 pt-6">
        <div>
          <h2 className="text-sm font-semibold">分享与个人备份</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            公开分享或上传到模组市场请使用「导出纯净角色卡」，会自动剔除你的聊天记录、语音和个人记忆。换电脑迁移陪伴请使用「备份完整档案」（解压放入新环境的 data/roles 即可完整还原），切勿将个人备份公开分享。
          </p>
        </div>

        {error ? (
          <div role="alert" className="rounded-md border border-destructive/35 bg-destructive/10 px-3.5 py-2.5 text-xs text-destructive">
            {error}
          </div>
        ) : null}
        {notice ? (
          <div className="geist-surface px-3.5 py-2.5 text-xs text-muted-foreground">
            {notice}
          </div>
        ) : null}

        <div className="geist-surface flex flex-col gap-3 p-4">
          <div className="font-mono text-xs text-muted-foreground">
            角色目录：data/roles/{role.folderName}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button type="button" variant="default" size="sm" onClick={() => void handleExportPureCard()}>
                <Share2 className="size-3.5" />
                导出纯净角色卡 (.zip)
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleExportBackupZip()}>
                <Archive className="size-3.5" />
                备份完整档案 (.zip)
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => void handleExportFolder()}>
                <FolderOutput className="size-3.5" />
                导出完整文件夹
              </Button>
            </div>
            {confirmDelete ? (
              <div className="flex items-center gap-1.5">
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => void handleDeleteRole()}
                >
                  确认移除
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setConfirmDelete(false)}
                >
                  取消
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setConfirmDelete(true)}
                className="text-destructive hover:text-destructive"
              >
                <Trash2 className="size-3.5" />
                移除角色
              </Button>
            )}
          </div>
        </div>
      </section>
    </div>
  )
}
