export interface SectionMeta {
  value: string
  label: string
}

export const ROLE_STUDIO_SECTIONS: readonly SectionMeta[] = [
  { value: 'status', label: '运行与状态' },
  { value: 'diary', label: '日记本' },
  { value: 'trace', label: '行为轨迹' },
  { value: 'persona', label: '人设与口癖' },
  { value: 'memory', label: '长期记忆' },
  { value: 'transfer', label: '外观与迁移' },
]

export const SETTINGS_SECTIONS: readonly SectionMeta[] = [
  { value: 'role', label: '角色模板' },
  { value: 'display', label: '显示与字幕' },
  { value: 'llm', label: '模型服务' },
  { value: 'tts', label: '语音合成' },
  { value: 'asr', label: '语音识别' },
  { value: 'permissions', label: '权限与工具' },
  { value: 'plugins', label: '扩展插件' },
  { value: 'memory', label: '全局记忆' },
  { value: 'environment', label: '环境感知' },
]

export const MARKET_SORTS: readonly SectionMeta[] = [
  { value: 'latest', label: '最新发布' },
  { value: 'updated', label: '最近更新' },
  { value: 'downloads', label: '下载最多' },
  { value: 'rating', label: '好评最多' },
]
