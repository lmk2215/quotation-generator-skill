// `dsh-quotation-generator` v1.3.0 — Cordis Host Entry for DeepSeek Harness 0.3+.
//
// Coexistence & Zero-Conflict Architecture:
//   - No global `tools/pre-execute` interceptors, no `agent/turn-stopping` hooks, no HTTP ports.
//   - Never alters user reasoning/model settings (`off | low | high | max`).
//   - Registers `quotation_create_offer` + participates in primary-standby deduplication for
//     `quotation_sync_material_prices` via `Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')`.
//   - Injects a concise (<=10 lines), calm static routing note `dsh-quotation-generator:routing-contract`.

import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createOfferToolDefinition } from './offer-tool.mjs'
import { bootstrapRestartGateOnPluginLoad } from './restart-gate.mjs'
import { mountSharedMaterialPriceTool } from './shared-price-tool.mjs'
import { registerBundledQuotationSkill } from './skill-provider.mjs'

const PLUGIN_ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export const inject = ['tools']

export const ROUTING_CONTRACT_TEXT = `## 智能工程报价与材料价格工具说明
- 客户询价核算、生成正式报价单/14列成本底稿/原表回填及缺失规格索要话术：调用 \`quotation_create_offer\`（扫描件无文本层 PDF 先对返回的预览图调用 \`read_image\` 后再传 \`inquiryText\`；补充参数后用 \`overrides\` 重算）。
- 查看、口头调价、导入价格表或从远端 URL 同步原材料价格与汇率：调用 \`quotation_sync_material_prices\`。
- 工具输出的单价、权重、每行详细计算过程备注与 Excel 公式均已由内置引擎验算完毕，回复时直接按 \`rendered\` 完整保留每行计算过程备注（不要缩写或删减），不需要再用终端命令或读文件工具二次复核。
- 已填价报价表的查错核对交由报价审核工具处理；已签章成交合同建码录单交由 \`blacklake_*\` 工具处理。
- 若任意工具返回 \`[DSH_RESTART_REQUIRED]\`，说明插件刚完成更新尚未重启生效：必须立即中止并直接告知用户完全关闭并重新启动 DeepSeek Harness，严禁尝试通过终端命令或其他工具绕过。`

export function apply(ctx, rawConfig = {}) {
  const restartGateState = bootstrapRestartGateOnPluginLoad({
    pluginId: 'dsh-quotation-generator',
    displayName: '智能工程报价 (dsh-quotation-generator)',
    pluginDir: PLUGIN_ROOT_DIR,
  })
  const settings = {
    runtimeDir: typeof rawConfig.runtimeDir === 'string' && rawConfig.runtimeDir.trim() ? rawConfig.runtimeDir.trim() : '',
    enableRoutingPrompt: rawConfig.enableRoutingPrompt !== false,
    autoCloudUpdate: rawConfig.autoCloudUpdate !== false,
    restartGateState,
  }

  const offerToolDef = createOfferToolDefinition(settings)

  ctx.effect(() => {
    const disposeOffer = ctx.tools.register(offerToolDef)
    const disposeSharedPrice = mountSharedMaterialPriceTool(ctx, settings)
    return () => {
      try { disposeSharedPrice?.() } catch { /* ignore */ }
      try { disposeOffer?.() } catch { /* ignore */ }
    }
  }, 'dsh-quotation-generator:tools')

  ctx.inject(['skills'], (skillsCtx) => {
    registerBundledQuotationSkill(skillsCtx, settings)
  })

  if (settings.enableRoutingPrompt) {
    ctx.inject(['systemPrompt'], (spCtx) => {
      spCtx.effect(
        () =>
          spCtx.systemPrompt.section({
            name: 'dsh-quotation-generator:routing-contract',
            order: 9525,
            interpolate: false,
            text: ROUTING_CONTRACT_TEXT,
          }),
        'dsh-quotation-generator:routing-contract',
      )
    })
  }
}
