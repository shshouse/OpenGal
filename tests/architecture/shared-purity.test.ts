import fs from 'node:fs'
import path from 'node:path'
import { describe, expect, it } from 'vitest'

const SRC_DIR = path.resolve(process.cwd(), 'src')
const SHARED_DIR = path.resolve(SRC_DIR, 'shared')
const FORBIDDEN_IMPORTS = [
  /from\s+['"]electron['"]/,
  /from\s+['"]node:(?:fs|sqlite|child_process|net|http|https)['"]/,
  /from\s+['"]react['"]/,
  /from\s+['"]@main\//,
  /from\s+['"]@\//,
]

function collectTsFiles(dir: string): string[] {
  const out: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collectTsFiles(full))
    else if (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) out.push(full)
  }
  return out
}

describe('项目顶层分层与 src/shared 跨进程纯净度守卫', () => {
  it('src 顶层只保留 main / preload / renderer / shared 四端目录', () => {
    const topDirs = fs
      .readdirSync(SRC_DIR, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort()
    expect(topDirs).toEqual(['main', 'preload', 'renderer', 'shared'])
  })

  it('src/shared 不依赖 electron、node 原生 IO、react 或进程私有层模块', () => {
    const files = collectTsFiles(SHARED_DIR)
    expect(files.length).toBeGreaterThan(0)
    for (const file of files) {
      const content = fs.readFileSync(file, 'utf-8')
      for (const pattern of FORBIDDEN_IMPORTS) {
        expect(content, `${path.relative(SHARED_DIR, file)} 命中了禁用依赖 ${pattern}`).not.toMatch(pattern)
      }
    }
  })

  it('构建图标、文档图片与 npm 脚本入口真实存在且不落入 .gitignore 忽略目录', () => {
    const root = process.cwd()
    const gitignoreLines = fs
      .readFileSync(path.join(root, '.gitignore'), 'utf-8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith('#'))
    const ignoredTopDirs = new Set(
      gitignoreLines.map((l) => l.replace(/^\//, '').replace(/\/.*$/, '')),
    )

    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf-8')) as {
      scripts?: Record<string, string>
      build?: { win?: { icon?: string } }
    }
    const mustBeTrackedPaths: string[] = []
    if (pkg.build?.win?.icon) mustBeTrackedPaths.push(pkg.build.win.icon)

    const readme = fs.readFileSync(path.join(root, 'README.md'), 'utf-8')
    for (const match of readme.matchAll(/<img\s+[^>]*src=["']([^"':]+)["']/g)) {
      if (match[1]) mustBeTrackedPaths.push(match[1])
    }

    for (const cmd of Object.values(pkg.scripts ?? {})) {
      for (const match of cmd.matchAll(/(?:^|\s)((?:scripts|config|src)\/[^\s"']+)/g)) {
        if (match[1]) mustBeTrackedPaths.push(match[1])
      }
    }

    expect(mustBeTrackedPaths.length).toBeGreaterThan(0)
    for (const rel of mustBeTrackedPaths) {
      const normalized = rel.replace(/\\/g, '/')
      const topSegment = normalized.split('/')[0]!
      expect(
        fs.existsSync(path.join(root, normalized)),
        `声明的仓库文件不存在: ${normalized}`,
      ).toBe(true)
      expect(
        ignoredTopDirs.has(topSegment),
        `受追踪构建/脚本资源 ${normalized} 不能放入 .gitignore 忽略目录 (${topSegment})`,
      ).toBe(false)
    }
  })
})
