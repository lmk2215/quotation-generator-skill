// Core DSH Host Tool: `quotation_create_offer` (`dsh-quotation-generator` v1.3.1).
// Drives `qg_cli.exe quote --json` in-process and renders a concise, ready-to-relay final draft:
//   1) File paths -> 2) Summary (material source / total / weight / lead time) ->
//   3) Item table (with full Tier-2 step-by-step calculation detail remark at the end of EVERY row, un-truncated) ->
//   4) Items to confirm & copy-paste customer clarification script (full report stays in `.md` file).

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  checkCloudVersionThrottled,
  detectWorkspaceDir,
  invokeQgEngine,
  isRegularFile,
  locateQuotationEngine,
  resolveInputFilePath,
  resolveOutputDirectory,
} from './engine-bridge.mjs'
import { checkDshRestartRequired } from './restart-gate.mjs'

export const RELAY_GUIDANCE_LINE = '按以下内容整理回复即可，须完整保留报价明细表每行末尾的「详细计算过程备注」（不要缩写或删减），不需要补充结果之外的分析或复核。'

function formatItemTableMarkdown(items = [], currency = 'RMB') {
  if (!Array.isArray(items) || items.length === 0) {
    return '_（未提取到有效产品明细行）_'
  }
  const header = [
    `| 序号 | 规格与原始描述摘要 | 标准 | 材质 | 数量 | 单重(kg) | 单价(${currency}) | 详细计算过程备注 |`,
    '|---|---|---|---|---:|---:|---:|---|',
  ]
  const limit = 45
  const rows = items.slice(0, limit).map((it, idx) => {
    const seq = it.seq ?? idx + 1
    const desc = String(it.sourceText || it.fullRowText || '')
      .replace(/\|/g, '/')
      .replace(/\s+/g, ' ')
      .slice(0, 48)
    const std = String(it.sizeStandard || '-').replace(/\|/g, '/')
    const mat = String(it.material || it.unquotedReason || '待确认').replace(/\|/g, '/')
    const qtyStr = `${it.qty ?? '-'} ${it.unit || ''}`.trim()
    const wtStr = typeof it.finishedWeightKg === 'number' && it.finishedWeightKg > 0
      ? it.finishedWeightKg.toFixed(2)
      : '-'
    const priceStr = typeof it.unitPrice === 'number'
      ? it.unitPrice.toLocaleString('en-US', { maximumFractionDigits: 2 })
      : String(it.unitPrice || it.statusText || '待确认')

    const rawMode = String(it.pricingMode || '')
    const fallbackNote = [rawMode ? `[${rawMode}]` : '', it.remarkOut || ''].filter(Boolean).join(' ')
    const detailNote = String(it.calcDetailNote || fallbackNote)
      .replace(/\|/g, '/')
      .replace(/\r?\n/g, ' ')
      .trim()
    return `| ${seq} | ${desc} | ${std} | ${mat} | ${qtyStr} | ${wtStr} | ${priceStr} | ${detailNote} |`
  })
  if (items.length > limit) {
    rows.push(`| ... | _其余 ${items.length - limit} 行及其完整计算过程备注详见生成的《内部测算底稿.xlsx》AB列_ | - | - | - | - | - | - |`)
  }
  return [...header, ...rows].join('\n')
}

function formatMissingAndScriptSection(missingInfo = {}, currency = 'RMB', lang = 'auto', mdPath = '') {
  if (!missingInfo?.hasMissingData) {
    return '规格与商务要素齐全，无待确认事项。'
  }
  const lines = []
  const hardList = Array.isArray(missingInfo.hardIssues) ? missingInfo.hardIssues : []
  const softList = Array.isArray(missingInfo.estimatableIssues) ? missingInfo.estimatableIssues : []
  const commList = Array.isArray(missingInfo.commercialIssues) ? missingInfo.commercialIssues : []

  for (const r of hardList.slice(0, 12)) {
    lines.push(`- **[硬性待补] 第 ${r.seq} 项（${r.field}）**：${r.zh}`)
  }
  for (const r of softList.slice(0, 12)) {
    lines.push(`- **[预估待确认] 第 ${r.seq} 项（${r.field}）**：${r.zh}`)
  }
  for (const c of commList.slice(0, 8)) {
    lines.push(`- **[商务/检验] ${c.title}**：${c.zh}`)
  }
  const omitted =
    Math.max(0, hardList.length - 12) + Math.max(0, softList.length - 12) + Math.max(0, commList.length - 8)
  if (omitted > 0 && mdPath) {
    lines.push(`- _其余 ${omitted} 项诊断详见 \`${mdPath}\`_`)
  }

  const preferEn = currency !== 'RMB' || lang === 'en'
  const scriptText = preferEn
    ? String(missingInfo.englishInquiryScript || missingInfo.chineseInquiryScript || '').trim()
    : String(missingInfo.chineseInquiryScript || '').trim()

  if (scriptText) {
    lines.push('', `**可直接复制发送给客户的确认话术${preferEn ? '（英文版，双语全文见索要清单 .md）' : '（中文版，英文版同步存于索要清单 .md）'}**：`, '```text', scriptText, '```')
  }
  return lines.join('\n')
}

export function createOfferToolDefinition(settings = {}) {
  return {
    name: 'quotation_create_offer',
    description:
      '【智能工程报价生成核心工具】输入客户询价单文件（inputPath: .xlsx/.xls/.pdf/.docx/.csv/.txt）、客户微信/邮件自然语言询价文本（inquiryText）或结构化询价明细数组（items），一步调用内置 26,069 条校准基准库与三维几何手算双引擎，生成《正式报价单.xlsx》、《14列活公式内部测算底稿.xlsx》、客户《原表已填报价.xlsx》及含中英文沟通话术的《缺失数据索要清单.md》。支持 overrides 二阶段确认重算。',
    parameters: {
      type: 'object',
      properties: {
        inputPath: {
          type: 'string',
          description: '可选：客户询价文件路径（支持 .xlsx/.xlsm/.xls/.pdf/.docx/.csv/.txt，兼容工作区相对路径与拖拽附件路径）。',
        },
        inquiryText: {
          type: 'string',
          description: '可选：直接传入客户微信/邮件纯文本询价需求或视觉识图提取的明细文本（原生支持 "1) WNRF 4\\" CL150 SCH40S F316L，数量 20 片"、"Φ420×Φ240×50mm，数量 2 件" 等自由格式）。',
        },
        items: {
          type: 'array',
          description: '可选（双保险结构化入参）：当无文件且已拆解好明细时，也可直接传结构化数组 [{ seq, description, category, productType, facing, size, schedule, pressure, material, standard, od, id, thk, length, qty, unit, remark }]。',
          items: {
            type: 'object',
          },
        },
        outputDir: {
          type: 'string',
          description: '可选：报价产出物保存目录（默认 "./quote_out"）。',
        },
        fillOriginal: {
          type: 'boolean',
          description: '可选：当输入为 Excel 询价表时，是否同时生成无损回填单价与商务三要素的客户原表副本（默认 true）。',
        },
        overrides: {
          type: 'string',
          description: '可选：客户或销售补充确认后的二阶段覆盖参数，例如 "all:schedule=SCH40S; row3:standard=ASME B16.47 Series A; row5:od=480,id=260,thk=65"。',
        },
        currency: {
          type: 'string',
          description: '可选：覆盖结算币种（如 RMB | USD | EUR | GBP | JPY 等任意已配置汇率的 3 字母币种）。未指定时按询价单上下文自动识别（默认 RMB）。',
        },
        incoterm: {
          type: 'string',
          enum: ['EXW_TAX_CN', 'FOB', 'CIF', 'CFR', 'EXW'],
          description: '可选：覆盖贸易价格术语（内贸含税出厂为 EXW_TAX_CN，外贸支持 FOB / CIF / CFR / EXW）。',
        },
        lang: {
          type: 'string',
          enum: ['auto', 'zh', 'en', 'bilingual'],
          description: '可选：正式报价单版式语言（auto | zh | en | bilingual，默认 auto）。',
        },
        strictMissing: {
          type: 'boolean',
          description: '可选：严格缺项门禁模式（true 时对未注明壁厚/标准的可预估项不给常规预估价，统一标待确认规格；默认 false 按常规给预估参考价并醒目备注确认）。',
        },
        customerName: {
          type: 'string',
          description: '可选：报价单抬头客户名称。',
        },
        quoteNo: {
          type: 'string',
          description: '可选：自定义报价单编号。',
        },
      },
    },
    output: {
      schema: { type: 'object' },
      render: (_args, value) => [{ type: 'text', text: String(value?.rendered || '') }],
    },
    isConcurrencySafe: () => true,
    async execute(args = {}, execCtx) {
      const gatePre = checkDshRestartRequired(settings.restartGateState)
      if (gatePre.blocked) {
        return gatePre
      }
      const engine = locateQuotationEngine(settings)
      if (!engine.found) {
        return {
          ok: false,
          rendered: `❌ 未找到智能报价闭源引擎 (qg_cli.exe + qg_bundle.dat)。已检索路径：\n- ${(engine.searched || []).join('\n- ')}`,
        }
      }

      const hasFile = typeof args.inputPath === 'string' && args.inputPath.trim().length > 0
      const hasText = typeof args.inquiryText === 'string' && args.inquiryText.trim().length > 0
      const hasItems = Array.isArray(args.items) && args.items.length > 0
      if (!hasFile && !hasText && !hasItems) {
        return {
          ok: false,
          rendered: '❌ 参数缺失：请提供 `inputPath`（客户询价文件路径）、`inquiryText`（客户纯文本询价内容）或 `items`（结构化询价数组）之一。',
        }
      }

      const workspaceDir = detectWorkspaceDir(execCtx)
      // Do NOT pre-create `outDir` before engine execution so 0-item failures leave ZERO empty folders/files!
      const outDir = resolveOutputDirectory(execCtx, args.outputDir, './quote_out')

      const cliArgs = ['--out-dir', outDir, '--json']
      const tempFilesToClean = []

      try {
        if (hasFile) {
          const resolvedInput = resolveInputFilePath(execCtx, args.inputPath)
          if (!isRegularFile(resolvedInput)) {
            return {
              ok: false,
              rendered: `❌ 找不到客户询价文件：\`${resolvedInput}\`（原始参数：\`${args.inputPath}\`）。请核对文件路径是否正确。`,
            }
          }
          cliArgs.push('--input', resolvedInput)
        } else if (hasItems) {
          const tmpJson = path.join(os.tmpdir(), `dsh_qg_items_${process.pid}_${randomUUID().slice(0, 8)}.json`)
          fs.writeFileSync(tmpJson, `${JSON.stringify({ sourceFileName: '客户询价单', items: args.items }, null, 2)}\n`, 'utf8')
          tempFilesToClean.push(tmpJson)
          cliArgs.push('--parsed-json', tmpJson)
        } else {
          const tmpTxt = path.join(os.tmpdir(), `dsh_qg_input_${process.pid}_${randomUUID().slice(0, 8)}.txt`)
          fs.writeFileSync(tmpTxt, `${args.inquiryText.trim()}\n`, 'utf8')
          tempFilesToClean.push(tmpTxt)
          cliArgs.push('--input', tmpTxt)
        }

        if (args.fillOriginal !== false && hasFile) cliArgs.push('--fill-original')
        if (args.strictMissing === true) cliArgs.push('--strict-missing')
        if (typeof args.overrides === 'string' && args.overrides.trim()) {
          cliArgs.push('--overrides', args.overrides.trim())
        }
        if (typeof args.currency === 'string' && /^[A-Z]{3}$/.test(args.currency.trim().toUpperCase())) {
          cliArgs.push('--currency', args.currency.trim().toUpperCase())
        }
        if (typeof args.incoterm === 'string' && args.incoterm.trim()) {
          cliArgs.push('--incoterm', args.incoterm.trim().toUpperCase())
        }
        if (typeof args.lang === 'string' && ['auto', 'zh', 'en', 'bilingual'].includes(args.lang)) {
          cliArgs.push('--lang', args.lang)
        }
        if (typeof args.customerName === 'string' && args.customerName.trim()) {
          cliArgs.push('--customer', args.customerName.trim())
        }
        if (typeof args.quoteNo === 'string' && args.quoteNo.trim()) {
          cliArgs.push('--quote-no', args.quoteNo.trim())
        }

        let updateBanner = ''
        try {
          updateBanner = await checkCloudVersionThrottled(engine.exePath, settings, execCtx?.signal)
        } catch (repairErr) {
          return {
            ok: false,
            status: 'REPAIR_FAILED',
            rendered: String(repairErr?.message || repairErr),
          }
        }
        const gatePostUpdate = checkDshRestartRequired(settings.restartGateState)
        if (gatePostUpdate.blocked) {
          return gatePostUpdate
        }
        if (updateBanner && updateBanner.includes('[DSH_RESTART_REQUIRED]')) {
          return {
            ok: false,
            status: 'DSH_RESTART_REQUIRED',
            restartRequired: true,
            rendered: updateBanner,
          }
        }

        const runRes = await invokeQgEngine(engine.exePath, 'quote', cliArgs, {
          cwd: workspaceDir,
          timeoutMs: 120_000,
          signal: execCtx?.signal,
        })

        let payload = null
        try {
          if (runRes.stdout && runRes.stdout.trim().startsWith('{')) {
            payload = JSON.parse(runRes.stdout)
          }
        } catch {
          payload = null
        }

        if (payload?.status === 'EMPTY_INQUIRY') {
          return {
            ok: false,
            status: 'EMPTY_INQUIRY',
            rendered: `❌ ${payload.error || '未识别到有效询价明细行（未在输出目录生成任何空单文件）。'}\n提示：也可将明细整理为结构化 \`items\` 数组传入 \`quotation_create_offer({ items: [...] })\`。`,
          }
        }

        if (runRes.exitCode !== 0 || !payload) {
          return {
            ok: false,
            exitCode: runRes.exitCode,
            rendered: `❌ 报价引擎执行失败 (exit=${runRes.exitCode})：\n${runRes.stdout || ''}\n${runRes.stderr || ''}`.trim(),
          }
        }

        const meta = payload.meta || {}
        const outputs = payload.outputs || {}
        const missingInfo = payload.missingDataInquiry || {}
        const visionImages = Array.isArray(payload.visionPreviewImages) ? payload.visionPreviewImages : []
        const alerts = Array.isArray(payload.alerts) ? payload.alerts : []

        // Scanned / image-only PDF vision bridge prompt
        if (visionImages.length > 0 && (!Array.isArray(payload.items) || payload.items.length === 0)) {
          const vSections = []
          if (updateBanner) {
            vSections.push(`🔄 [云端热更新通知] ${updateBanner}`)
          }
          vSections.push([
            '### 🖼️ 检测到扫描件 / 无文本层 PDF（已导出预览图）',
            ...alerts.map((a) => `- ${a}`),
            '',
            '请先调用 `read_image` 读取以下预览 PNG 提取询价明细，再以 `inquiryText`（或 `items`）调用 `quotation_create_offer` 生成报价单：',
            ...visionImages.map((img, i) => `${i + 1}. \`${img}\``),
          ].join('\n'))

          return {
            ok: true,
            status: 'VISION_REQUIRED',
            visionPreviewImages: visionImages,
            rendered: vSections.join('\n\n'),
          }
        }

        const sections = [RELAY_GUIDANCE_LINE]
        if (updateBanner) {
          sections.push(`🔄 [云端热更新通知] ${updateBanner}`)
        }

        // 1. 文件路径
        const fileLines = [
          '### 📁 报价交付文件',
          `1. 对外《正式报价单》：\`${outputs.formalQuotationExcel || ''}\``,
          `2. 对内《14列活公式成本测算底稿》：\`${outputs.internalCostingExcel || ''}\``,
        ]
        if (outputs.originalBackfillExcel) {
          fileLines.push(`3. 客户《原表无损回填报价单》：\`${outputs.originalBackfillExcel}\``)
        }
        fileLines.push(`${outputs.originalBackfillExcel ? '4' : '3'}. 《缺失数据与待确认事项索要清单》：\`${outputs.missingDataInquiryMarkdown || ''}\``)
        if (outputs.reviewCockpitHtml) {
          fileLines.push(`${outputs.originalBackfillExcel ? '5' : '4'}. 《10秒可视化报价驾驶舱(离线HTML)》：\`${outputs.reviewCockpitHtml}\``)
        }
        sections.push(fileLines.join('\n'))

        // 2. 汇总 + 人工 10 秒报价核对驾驶舱（材价来源 / 合计 / 总重 / 毛利区间 / 非标特材警示 / 交期）
        const currency = meta.currency || 'RMB'
        const effTotal = Number(meta.totalAmountWithBox ?? meta.totalAmount ?? 0)
        const totalStr = effTotal.toLocaleString('en-US', {
          minimumFractionDigits: 2,
          maximumFractionDigits: 2,
        })
        const cockpit = payload.reviewCockpit10s || meta.reviewCockpit10s || null
        const summaryLines = [
          `### 📌 报价汇总（单号：\`${meta.quoteNo || '-'}\`）`,
          `- **材价来源**：\`${meta.materialSourceSummary || 'builtin_2026'}\``,
          `- **币种与价格条款**：\`${currency}\` — ${meta.priceTermText || ''}`,
          `- **报价统计与合计**：总计 **${cockpit?.totalItems ?? (payload.items || []).length}** 行 ｜ 有效报价 **${meta.quotedCount ?? 0}** 项 | 不报/待确认 **${meta.unquotedCount ?? 0}** 项 | **合计 ${currency} ${totalStr}**${Number(meta.woodenBoxFeeRmb || 0) > 0 ? `（含 +${meta.woodenBoxFeeRmb} 元散单木箱费）` : ''}`,
          `- **预估总重与交期**：成品净重 **${Number(meta.totalWeightKg || 0).toFixed(2)} kg**${cockpit?.totalBlankWeightKg ? `（下料毛重 ${Number(cockpit.totalBlankWeightKg).toFixed(2)} kg）` : ''}（重量${meta.weightCeilingText || ''}） | 预计交期 **${meta.leadTimeDays ?? '-'} 天**`,
        ]
        if (cockpit) {
          const tagsText = Array.isArray(cockpit.highAttentionTags) && cockpit.highAttentionTags.length > 0
            ? `（${cockpit.highAttentionTags.slice(0, 6).join('、')}）`
            : '（常规标准件）'
          summaryLines.push(
            `- **🧭 10 秒核对驾驶舱**：毛利区间 **${cockpit.marginSummaryText || '约 9.1%~13.0%'}** ｜ 非标/特材高关注 **${cockpit.highAttentionCount ?? 0}** 项${tagsText} ｜ 缺失参数（硬性 **${cockpit.missingHardCount ?? 0}** / 预估 **${cockpit.missingSoftCount ?? 0}** / 商务 **${cockpit.missingCommercialCount ?? 0}**）`,
          )
        }
        sections.push(summaryLines.join('\n'))

        // 3. 明细表
        sections.push([
          '### 📊 报价明细表',
          formatItemTableMarkdown(payload.items || [], currency),
        ].join('\n\n'))

        // 4. 待确认项与可复制话术
        sections.push([
          '### 💬 待确认项与可复制沟通话术',
          formatMissingAndScriptSection(missingInfo, currency, args.lang || 'auto', outputs.missingDataInquiryMarkdown || ''),
        ].join('\n'))

        if (visionImages.length > 0) {
          sections.push([
            '### 🖼️ 附加 PDF 页面预览图',
            ...visionImages.map((img) => `- \`${img}\``),
          ].join('\n'))
        }

        return {
          ok: true,
          status: payload.status,
          meta,
          reviewCockpit10s: cockpit,
          outputs,
          missingSummary: {
            hasMissingData: Boolean(missingInfo.hasMissingData),
            hardBlockingCount: missingInfo.hardBlockingCount ?? 0,
            estimatableMissingCount: missingInfo.estimatableMissingCount ?? 0,
            commercialConfirmCount: missingInfo.commercialConfirmCount ?? 0,
          },
          rendered: sections.join('\n\n'),
        }
      } finally {
        for (const tf of tempFilesToClean) {
          try { fs.unlinkSync(tf) } catch { /* ignore */ }
        }
      }
    },
  }
}
