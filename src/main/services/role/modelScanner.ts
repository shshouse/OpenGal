import fs from 'node:fs'
import path from 'node:path'
import type { Live2DModelConfig, RoleCardEntry } from '@shared/types'
import { toModUrl, toRoleUrl } from '../infra/paths'
import { listRoleCards } from './cardLoader'

const DEFAULT_PARAM_MAPPING: Live2DModelConfig['paramMapping'] = {
  angleX: 'ParamAngleX',
  angleY: 'ParamAngleY',
  angleZ: 'ParamAngleZ',
  bodyAngleX: 'ParamBodyAngleX',
  eyeBallX: 'ParamEyeBallX',
  eyeBallY: 'ParamEyeBallY',
}

function buildConfig(absPath: string, owned = false): Live2DModelConfig {
  return {
    modelPath: absPath,
    modelUrl: owned ? toRoleUrl(absPath) : toModUrl(absPath),
    folderPath: path.dirname(absPath),
    modelJsonFile: path.basename(absPath),
    canvasYRatio: 0.6,
    scale: 1,
    xRatio: 0.5,
    paramMapping: DEFAULT_PARAM_MAPPING,
  }
}

export function resolveDefaultModel(): Live2DModelConfig | null {
  const envModel = process.env.OPENGAL_DEFAULT_MODEL
  if (envModel && fs.existsSync(envModel)) return buildConfig(envModel, false)
  for (const card of listRoleCards()) {
    const fromCard = resolveModelFromCard(card)
    if (fromCard) return fromCard
  }
  return null
}

export function scanModel(folderPath: string, modelJsonFile: string): Live2DModelConfig | null {
  const fullPath = path.join(folderPath, modelJsonFile)
  if (!fs.existsSync(fullPath)) return null
  return buildConfig(fullPath, false)
}

export function resolveModelFromCard(card: RoleCardEntry): Live2DModelConfig | null {
  const live2d = card.performance?.live2d
  if (!live2d?.modelPath) return null
  const absPath = path.isAbsolute(live2d.modelPath)
    ? live2d.modelPath
    : path.join(card.rootPath, live2d.modelPath)
  const rel = path.relative(card.rootPath, absPath)
  if (rel.startsWith('..') || path.isAbsolute(rel) || !fs.existsSync(absPath)) return null
  const config = buildConfig(absPath, !card.builtin)
  if (live2d.canvasYRatio !== undefined) config.canvasYRatio = live2d.canvasYRatio
  if (live2d.scale !== undefined) config.scale = live2d.scale
  if (live2d.xRatio !== undefined) config.xRatio = live2d.xRatio
  if (live2d.paramMapping) config.paramMapping = { ...DEFAULT_PARAM_MAPPING, ...live2d.paramMapping }
  const transform = card.performance.transform
  if (transform) {
    config.scale = transform.scale
    config.xRatio = transform.xRatio
    config.canvasYRatio = transform.yRatio
  }
  return config
}
