// `dsh-quotation-generator` v1.1.0 — Cordis Host Entry for DeepSeek Harness.
//
// Coexistence & Zero-Conflict Architecture:
//   - No global `tools/pre-execute` interceptors, no `agent/turn-stopping` hooks, no HTTP ports.
//   - Registers `quotation_create_offer` + participates in primary-standby deduplication for
//     `quotation_sync_material_prices` via `Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')`.
//   - Injects static KV-cache-friendly routing section `dsh-quotation-generator:routing-contract`
//     (`order: 9525, interpolate: false`) to cleanly separate Quotation Generation, Quotation Audit,
//     and Blacklake Sales Order workflows.

import { createOfferToolDefinition } from './offer-tool.mjs'
import { mountSharedMaterialPriceTool } from './shared-price-tool.mjs'
import { registerBundledQuotationSkill } from './skill-provider.mjs'

export const inject = ['tools']

const ROUTING_CONTRACT_TEXT = `## 智能工程报价生成与三技能分流契约（dsh-quotation-generator v1.1）

本环境已挂载进程内原生报价工具（内置 26,360 条工业法兰/管件/钢管基准库与后台自动云端热更新）。**直接调用宿主原生工具即可，严禁在受限沙盒终端运行 \`qg_update.py\`、\`qa_update.py\`、\`find-plugins.py\`、\`inventory.py\` 或临时读表脚本**：

1. **客户询价算价与生成规范报价单 -> 调用 \`quotation_create_offer\`**：
   - 当用户发来**客户询价表（Excel/PDF/Word/CSV）或纯文本询价需求**，要求核算价格、生成对外《正式报价单》+对内《14列活公式测算底稿》+客户原表回填、或诊断缺失规格并输出中英文索要话术时，**一步调用 \`quotation_create_offer\`**（严禁误调 \`blacklake_*\` 录单工具）。
   - 若返回 \`VISION_REQUIRED\`（纯扫描无文本层 PDF），对返回的预览 PNG 调用 \`read_image\` 识图后再以 \`inquiryText\` 调用 \`quotation_create_offer\`；客户补充规格后用 \`overrides\` 一键重算。
2. **材料价格查看/口头调价/表格导入/远端URL同步 -> 调用 \`quotation_sync_material_prices\`**：
   - 与报价审核共享同一实时材价库（支持 \`status | update | import_file | sync_remote | reset\`）。
3. **跨技能职责边界（互不越界）**：
   - 若用户发来**已填好单价或手算公式的报价表**要求审核查错/核对成本 -> 交由 \`quotation_audit_sheet\`（只审不改，勿重做新报价单）；
   - 若用户发来**已签章成交合同**要求建黑湖物料编码或上传黑湖销售订单 -> 交由 \`blacklake_*\` 工具处理。`

export function apply(ctx, rawConfig = {}) {
  const settings = {
    runtimeDir: typeof rawConfig.runtimeDir === 'string' && rawConfig.runtimeDir.trim() ? rawConfig.runtimeDir.trim() : '',
    enableRoutingPrompt: rawConfig.enableRoutingPrompt !== false,
    autoCloudUpdate: rawConfig.autoCloudUpdate !== false,
    autoLiftLowReasoning: rawConfig.autoLiftLowReasoning !== false,
  }

  const offerToolDef = createOfferToolDefinition(settings, ctx)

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
