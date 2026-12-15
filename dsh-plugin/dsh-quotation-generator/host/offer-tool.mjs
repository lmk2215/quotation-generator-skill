// Core DSH Host Tool: `quotation_create_offer` (`dsh-quotation-generator` v1.2.0).
// Drives `qg_cli.exe quote --json` in-process and delivers a single-turn comprehensive payload:
// material price source, 3~4 Excel/Markdown output paths, itemized quote table, full CN/EN missing-data
// clarification report (`<quoteNo>_缺失数据索要清单.md`), and scanned-PDF vision preview PNG bridge.
// Guarantees ZERO empty waste files in `outputDir` when 0 items are recognized, and writes any temporary
// text/JSON inputs strictly into `os.tmpdir()` with `finally` cleanup.

import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  checkCloudVersionThrottled,
  detectWorkspaceDir,
  gentlyLiftReasoningIfMinimal,
  invokeQgEngine,
  isRegularFile,
  locateQuotationEngine,
  resolveInputFilePath,
  resolveOutputDirectory,
} from './engine-bridge.mjs'

function formatItemTableMarkdown(items = [], currency = 'RMB') {
  if (!Array.isArray(items) || items.length === 0) {
    return '_（未提取到有效产品明细行）_'
  }
  const header = [
    `| 序号 | 规格与原始描述摘要 | 标准 | 材质 | 数量 | 单重(kg) | 单价(${currency}) | 计价方式与备注 |`,
    '|---|---|---|---|---:|---:|---:|---|',
  ]
  const limit = 45
  const handScrapLines = []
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

    const c14 = it.costing14 || null
    const rawMode = String(it.pricingMode || '')
    if (typeof it.unitPrice === 'number' && c14 && !rawMode.includes('母表查表联动')) {
      const blkWt = Number(it.blankWeightKg || 0)
      const finWt = Number(it.finishedWeightKg || 0)
      const scWt = typeof c14.scrapWeightKg === 'number' ? c14.scrapWeightKg : Math.max(0, blkWt - finWt)
      const scP = Number(c14.scrapPrice || 0)
      const scDed = Number(c14.scrapDeduction || 0)
      const netSc = typeof c14.netScrapUnit === 'number' ? c14.netScrapUnit : Math.max(0, scP - scDed)
      const scCredit = (netSc * scWt).toFixed(2)
      const wf = Number(c14.weightFactor || 1)
      const notaxMat = Number(c14.notaxMatUnit || 0)
      const tailAdd = Number(c14.fig8AddRmb || 0)
      const tailNote = tailAdd > 0 ? `，另加单件加工费 +${tailAdd} 元/件` : ''
      if (c14.keepScrap || rawMode.includes('不让废料')) {
        handScrapLines.push(
          `- **第 ${seq} 项 (${mat})**：下料重 ${blkWt.toFixed(2)} kg（特材重量系数 ×${wf}），成品重 ${finWt.toFixed(2)} kg，不含税毛坯材价 ${notaxMat} 元/kg；不让废料（未扣废料冲抵）${tailNote}`,
        )
      } else {
        handScrapLines.push(
          `- **第 ${seq} 项 (${mat})**：下料重 ${blkWt.toFixed(2)} kg（特材重量系数 ×${wf}），成品重 ${finWt.toFixed(2)} kg，不含税毛坯材价 ${notaxMat} 元/kg（\`${c14.matPriceFormulaRhs || ''}\`）；**废料回收价 ${scP} 元/kg − 扣减 ${scDed} 元/kg = 净冲抵 ${netSc} 元/kg × 废料重 ${scWt.toFixed(2)} kg = 冲抵 ${scCredit} 元**，利润系数 ×${c14.marginMult}${tailNote}`,
        )
      }
    }

    const modeNote = [rawMode ? `[${rawMode}]` : '', it.remarkOut || '']
      .filter(Boolean)
      .join(' ')
      .replace(/\|/g, '/')
      .slice(0, 180)
    return `| ${seq} | ${desc} | ${std} | ${mat} | ${qtyStr} | ${wtStr} | ${priceStr} | ${modeNote} |`
  })
  if (items.length > limit) {
    rows.push(`| ... | _其余 ${items.length - limit} 行详见生成的 Excel 报价单_ | - | - | - | - | - | - |`)
  }
  const tableOut = [...header, ...rows]
  if (handScrapLines.length > 0) {
    tableOut.push(
      '',
      '**🔍 手算精算行成本与废料冲抵口径明细（注意：废料扣减均为 `元/kg` 单价差额，切勿表述为百分比！）**：',
      ...handScrapLines,
    )
  }
  return tableOut.join('\n')
}

export function createOfferToolDefinition(settings, cordisCtx) {
  return {
    name: 'quotation_create_offer',
    description:
      '【智能工程报价生成核心工具】输入客户询价单文件（inputPath: .xlsx/.xls/.pdf/.docx/.csv/.txt）、客户微信/邮件自然语言询价文本（inquiryText）或结构化询价明细数组（items），一步调用内置 26,069 条校准基准库与公司官方三维几何手算双引擎，生成《正式报价单.xlsx》、《14列活公式内部测算底稿.xlsx》、客户《原表已填报价.xlsx》及含中英文沟通话术的《缺失数据索要清单.md》。支持 overrides 二阶段确认重算。',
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
          enum: ['RMB', 'USD', 'EUR'],
          description: '可选：覆盖结算币种（RMB | USD | EUR）。未指定时按询价单上下文自动识别（默认 RMB）。',
        },
        incoterm: {
          type: 'string',
          enum: ['EXW_TAX_CN', 'FOB', 'CIF', 'EXW'],
          description: '可选：覆盖贸易价格术语（内贸含税出厂为 EXW_TAX_CN，外贸支持 FOB / CIF / EXW）。',
        },
        lang: {
          type: 'string',
          enum: ['auto', 'zh', 'en', 'bilingual'],
          description: '可选：正式报价单版式语言（auto | zh | en | bilingual，默认 auto）。',
        },
        strictMissing: {
          type: 'boolean',
          description: '可选：严格缺项门禁模式（true 时对未注明壁厚/标准的可预估项不给常规预估价，统一标待确认规格；默认 false 按我司经验给预估参考价并醒目备注确认）。',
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
    async execute(args = {}, execCtx) {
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
          // Write `inquiryText` to a UTF-8 temp file in `os.tmpdir()` (zero workspace pollution, zero Windows argv quote issues)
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
        if (typeof args.currency === 'string' && ['RMB', 'USD', 'EUR'].includes(args.currency.toUpperCase())) {
          cliArgs.push('--currency', args.currency.toUpperCase())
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

        const [updateBanner] = await Promise.all([
          checkCloudVersionThrottled(engine.exePath, settings, execCtx?.signal),
          gentlyLiftReasoningIfMinimal(cordisCtx, execCtx?.agent, settings, execCtx?.signal),
        ])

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
            rendered: `❌ ${payload.error || '未识别到有效询价明细行（未在输出目录生成任何空单文件）。'}\n提示：您也可以直接将明细拆解为结构化 \`items\` 数组传入 \`quotation_create_offer({ items: [...] })\` 生成报价。`,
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
            vSections.push(`🔄 **[云端热更新通知 — 请在回复开头告知用户]**\n${updateBanner}\n`)
          }
          vSections.push([
            '## 🖼️ 检测到纯扫描件 / 无文本层 PDF（已自动导出高清预览图）',
            ...alerts.map((a) => `- ${a}`),
            '',
            '请直接调用宿主视觉识图工具（如 `read_image`）读取以下导出的页面预览 PNG，提取询价明细后再调用 `quotation_create_offer({ inquiryText: "<提取出的询价明细>" })`（或 `items` 数组）生成正式报价单：',
            ...visionImages.map((img, i) => `${i + 1}. \`${img}\``),
          ].join('\n'))

          return {
            ok: true,
            status: 'VISION_REQUIRED',
            visionPreviewImages: visionImages,
            rendered: vSections.join('\n\n'),
          }
        }

        let missingMarkdownFull = ''
        if (outputs.missingDataInquiryMarkdown && isRegularFile(outputs.missingDataInquiryMarkdown)) {
          try {
            missingMarkdownFull = fs.readFileSync(outputs.missingDataInquiryMarkdown, 'utf8').trim()
          } catch { /* ignore */ }
        }

        const sections = []
        if (updateBanner) {
          sections.push(`🔄 **[云端热更新通知 — 请在回复开头告知用户]**\n${updateBanner}\n`)
        }

        sections.push([
          `## ✅ 智能报价单生成完成（单号：\`${meta.quoteNo || '-'}\` | 状态：\`${payload.status}\`）`,
          `- **当前生效材价来源**：\`${meta.materialSourceSummary || 'builtin_2026'}\``,
          `- **结算币种与价格条款**：\`${meta.currency || 'RMB'}\` — ${meta.priceTermText || ''}`,
          `- **报价统计**：有效报价 **${meta.quotedCount ?? 0}** 项 | 不报/待确认 **${meta.unquotedCount ?? 0}** 项 | 合计金额 **${meta.currency || 'RMB'} ${Number(meta.totalAmount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}**`,
          `- **预估总重与交期**：理论总重 **${Number(meta.totalWeightKg || 0).toFixed(2)} kg**（重量${meta.weightCeilingText || ''}） | 预计交期 **${meta.leadTimeDays ?? '-'} 天**`,
        ].join('\n'))

        const fileLines = [
          '### 📁 已生成的规范报价交付文件（请在回复中向用户提供完整路径/链接）',
          `1. **对外《正式报价单》**：\`${outputs.formalQuotationExcel || ''}\``,
          `2. **对内《14列活公式成本测算底稿》**：\`${outputs.internalCostingExcel || ''}\``,
        ]
        if (outputs.originalBackfillExcel) {
          fileLines.push(`3. **客户《原表无损回填报价单》**：\`${outputs.originalBackfillExcel}\``)
        }
        fileLines.push(`${outputs.originalBackfillExcel ? '4' : '3'}. **《缺失数据与待确认事项索要清单》**：\`${outputs.missingDataInquiryMarkdown || ''}\``)
        sections.push(fileLines.join('\n'))

        if (visionImages.length > 0) {
          sections.push([
            '### 🖼️ 附加 PDF 页面预览图（如部分扫描页存在漏项可用 `read_image` 核对）',
            ...visionImages.map((img) => `- \`${img}\``),
          ].join('\n'))
        }

        sections.push([
          '### 📊 逐行报价与计价引擎摘要',
          formatItemTableMarkdown(payload.items || [], meta.currency || 'RMB'),
        ].join('\n\n'))

        if (missingMarkdownFull) {
          sections.push([
            '### 📋 缺失数据诊断与中英文客户确认话术全文',
            missingMarkdownFull,
          ].join('\n\n'))
        }

        return {
          ok: true,
          status: payload.status,
          meta,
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
