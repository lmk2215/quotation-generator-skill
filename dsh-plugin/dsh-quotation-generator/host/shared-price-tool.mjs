// Shared Material Price Dynamic Sync Tool & Primary-Standby Singleton Coordinator (`v1.1.0`).
// Implements the cross-plugin `Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')` protocol so
// `dsh-quotation-audit` and `dsh-quotation-generator` work standalone OR side-by-side with zero
// duplicate tool registration and instant failover on plugin disable/unload.

import {
  PLUGIN_ID,
  detectWorkspaceDir,
  invokeQgEngine,
  isRegularFile,
  ensureQgBundleReady,
  locateQuotationEngine,
  resolveInputFilePath,
} from './engine-bridge.mjs'
import { checkDshRestartRequired } from './restart-gate.mjs'

export const SHARED_MATERIAL_TOOL_NAME = 'quotation_sync_material_prices'
export const SHARED_REGISTRY_SYMBOL = Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')

function getOrInitSharedRegistry() {
  let reg = globalThis[SHARED_REGISTRY_SYMBOL]
  if (!reg || typeof reg !== 'object') {
    reg = { ownerId: null, disposeTool: null, providers: new Map() }
    globalThis[SHARED_REGISTRY_SYMBOL] = reg
  }
  if (!(reg.providers instanceof Map)) {
    reg.providers = new Map()
  }
  return reg
}

function normalizeKvInput(val) {
  if (!val) return ''
  if (typeof val === 'string') {
    return val.trim().replace(/[；;]+/g, ',')
  }
  if (typeof val === 'object' && !Array.isArray(val)) {
    return Object.entries(val)
      .filter(([k, v]) => String(k || '').trim() && v !== undefined && v !== null && String(v).trim() !== '')
      .map(([k, v]) => `${String(k).trim()}=${String(v).trim()}`)
      .join(',')
  }
  return ''
}

export function createSharedMaterialPriceToolDefinition(settings = {}) {
  return {
    name: SHARED_MATERIAL_TOOL_NAME,
    description:
      '【报价与审核共享·双源材料价格管理中心】查看或动态更新不锈钢/双相钢/镍基特材圆棒含税基价、废料单价及外币汇率（支持销售手动键值对调价、本地 Excel/CSV/JSON 价格表批量导入、远端 URL 一键拉取同步与恢复 2026 基准价；报价生成与报价审核实时共享生效）。',
    parameters: {
      type: 'object',
      properties: {
        action: {
          type: 'string',
          enum: ['status', 'update', 'import_file', 'sync_remote', 'reset'],
          description: '必填操作类型：status(查看当前生效材价与来源)、update(键值对手动更新)、import_file(导入本地材价表)、sync_remote(从远端URL同步)、reset(重置回2026基准价)。',
        },
        prices: {
          type: 'string',
          description: '可选(action=update)：圆棒/钢锭含税基价键值对，例如 "304L=15.2,316L=28.8,2205=25.5,N06625=190"。',
        },
        scrapPrices: {
          type: 'string',
          description: '可选(action=update)：废料单价键值对，例如 "304L=9.2,316L=18.8"。',
        },
        rates: {
          type: 'string',
          description: '可选(action=update)：外币汇率键值对，例如 "USD=7.18,EUR=7.80"。',
        },
        importFile: {
          type: 'string',
          description: '可选(action=import_file)：本地材料价格表路径（支持 .xlsx/.xls/.csv/.json，相对当前工作区或拖拽附件路径）。',
        },
        remoteUrl: {
          type: 'string',
          description: '可选(action=sync_remote)：远端 HTTP/HTTPS 材料价格源 URL（JSON/CSV/XLSX 直链）。',
        },
        persistRemoteUrl: {
          type: 'boolean',
          description: '可选(action=sync_remote/update)：是否将该 remoteUrl 持久化绑定为默认远端价格源。',
        },
      },
      required: ['action'],
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value?.rendered || '') }],
    },
    isConcurrencySafe: (args) => args?.action === 'status',
    async execute(args = {}, execCtx) {
      const gatePre = checkDshRestartRequired(settings.restartGateState)
      if (gatePre.blocked) {
        return gatePre
      }
      const engine = locateQuotationEngine(settings)
      if (!engine.found) {
        return {
          ok: false,
          rendered: `❌ 未找到智能报价闭源引擎 (qg_cli.exe)，无法读写共享材价库。`,
        }
      }
      if (engine.needsRepair) {
        const rep = await ensureQgBundleReady(engine.exePath, execCtx?.signal)
        if (!rep.ok) {
          return {
            ok: false,
            exitCode: rep.exitCode ?? 1,
            rendered: rep.error,
          }
        }
      }

      const workspaceDir = detectWorkspaceDir(execCtx)
      const action = String(args.action || 'status').trim().toLowerCase()
      const cliArgs = []

      if (action === 'status') {
        cliArgs.push('--status')
      } else if (action === 'update') {
        const pStr = normalizeKvInput(args.prices)
        const sStr = normalizeKvInput(args.scrapPrices)
        const rStr = normalizeKvInput(args.rates)
        const rUrl = typeof args.remoteUrl === 'string' ? args.remoteUrl.trim() : ''
        if (pStr) cliArgs.push('--set', pStr)
        if (sStr) cliArgs.push('--set-scrap', sStr)
        if (rStr) cliArgs.push('--set-rate', rStr)
        if (rUrl && args.persistRemoteUrl) cliArgs.push('--set-remote-url', rUrl)
        if (cliArgs.length === 0) {
          return {
            ok: false,
            rendered: '❌ `action="update"` 时请至少提供 `prices`、`scrapPrices`、`rates` 之一（如 `prices: "304L=15.2,316L=28.8"`）。',
          }
        }
        cliArgs.push('--status')
      } else if (action === 'import_file') {
        if (typeof args.importFile !== 'string' || !args.importFile.trim()) {
          return { ok: false, rendered: '❌ `action="import_file"` 时必须提供 `importFile` 本地材价表文件路径。' }
        }
        const resolved = resolveInputFilePath(execCtx, args.importFile)
        if (!isRegularFile(resolved)) {
          return { ok: false, rendered: `❌ 找不到待导入的本地材价文件：\`${resolved}\`` }
        }
        cliArgs.push('--import-file', resolved, '--status')
      } else if (action === 'sync_remote') {
        const rUrl = typeof args.remoteUrl === 'string' ? args.remoteUrl.trim() : ''
        if (rUrl) {
          cliArgs.push('--sync-remote', rUrl)
          if (args.persistRemoteUrl === true) cliArgs.push('--persist-remote-url')
          else cliArgs.push('--no-persist-remote-url')
        } else {
          cliArgs.push('--sync-remote')
        }
        cliArgs.push('--status')
      } else if (action === 'reset') {
        cliArgs.push('--reset', '--status')
      } else {
        return { ok: false, rendered: `❌ 不支持的 action: "${action}"（仅支持 status | update | import_file | sync_remote | reset）。` }
      }

      const res = await invokeQgEngine(engine.exePath, 'materials', cliArgs, {
        cwd: workspaceDir,
        timeoutMs: 45_000,
        signal: execCtx?.signal,
      })

      const combined = `${res.stdout || ''}\n${res.stderr || ''}`.trim()
      const body = combined || (res.exitCode === 0 ? '✅ 材料价格操作已完成。' : `❌ 材料价格操作失败 (exit=${res.exitCode})`)
      return {
        ok: res.exitCode === 0,
        action,
        providerPlugin: PLUGIN_ID,
        exitCode: res.exitCode,
        rendered: res.exitCode === 0
          ? `按以下内容整理回复即可，不需要补充结果之外的分析或复核。\n\n${body}`
          : body,
      }
    },
  }
}

export function mountSharedMaterialPriceTool(cordisCtx, settings = {}) {
  const reg = getOrInitSharedRegistry()
  const toolDef = createSharedMaterialPriceToolDefinition(settings)
  const registerFn = () => cordisCtx.tools.register(toolDef)

  reg.providers.set(PLUGIN_ID, registerFn)

  if (reg.ownerId === PLUGIN_ID && typeof reg.disposeTool === 'function') {
    try { reg.disposeTool() } catch { /* ignore stale reload */ }
    reg.ownerId = null
    reg.disposeTool = null
  }

  if (!reg.ownerId) {
    const disposer = registerFn()
    reg.ownerId = PLUGIN_ID
    reg.disposeTool = disposer
  }

  return () => {
    if (reg.providers.get(PLUGIN_ID) === registerFn) {
      reg.providers.delete(PLUGIN_ID)
    }
    if (reg.ownerId === PLUGIN_ID) {
      const oldDisposer = reg.disposeTool
      reg.ownerId = null
      reg.disposeTool = null
      try { oldDisposer?.() } catch { /* ignore */ }

      for (const [partnerId, partnerRegister] of reg.providers.entries()) {
        if (typeof partnerRegister !== 'function') continue
        try {
          const nextDisposer = partnerRegister()
          reg.ownerId = partnerId
          reg.disposeTool = nextDisposer
          break
        } catch {
          reg.providers.delete(partnerId)
        }
      }
    }
  }
}
