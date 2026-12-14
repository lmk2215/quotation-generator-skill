// In-process Bundled Skill Provider for `dsh-quotation-generator` (v1.1.0).
// Registers `quotation-generator` directly via `ctx.skills.registerProvider` so DSH always has
// host-native tool instructions even when installed purely from a standalone `.tgz` bundle!

import { PLUGIN_ROOT, locateQuotationEngine } from './engine-bridge.mjs'

const PROVIDER_NAME = 'dsh-quotation-generator:skill-catalog'
const SKILL_ID = 'quotation-generator'
const SKILL_DESCRIPTION =
  '工业法兰、管件、钢管、圆棒及非标特材锻件智能工程报价生成技能（DSH 原生宿主闭源版 v1.1+）：支持多格式客户询价解析、缺失数据主动诊断与中英文索要话术生成、本地与远端双源材料价格动态更新及三轨规范 Excel 报价输出。'
const SKILL_WHEN_TO_USE =
  '当用户发来客户询价单（Excel/PDF/Word/CSV/邮件文本）要求核算报价、生成正式报价单、提出缺失规格索要问题，或要求查看/修改/导入/远端同步原材料价格时使用。'

const BUNDLED_SKILL_BODY = `# 智能工程报价生成技能（DSH 原生宿主加速版 v1.1+）

## 一、DSH 原生直通车（零受限终端依赖）

当前 DeepSeek Harness 环境已挂载 **\`dsh-quotation-generator\`** 宿主进程内原生工具（底层自带 26,360 条标准价格与单重基准库以及后台自动云端热更新）：
- **请直接调用宿主原生工具 \`quotation_create_offer\` 与 \`quotation_sync_material_prices\`**；
- **无需**在受限沙盒终端运行 \`qg_update.py\`、\`find-plugins.py\`、\`inventory.py\` 或手工编写临时 Python 读表脚本。

---

## 二、标准调用流程

### 1. 生成规范报价单与缺失数据索要清单（\`quotation_create_offer\`）
- **客户发来询价文件**（\`.xlsx\` / \`.xls\` / \`.pdf\` / \`.docx\` / \`.csv\` / \`.txt\`）：
  直接调用 \`quotation_create_offer({ inputPath: "<文件路径>", outputDir: "./quote_out", fillOriginal: true })\`。
- **客户发来纯文本询价需求（如微信/邮件自然语言，支持 \`1) ...，数量 20 片\`、\`Φ420×Φ240×50mm\` 等）**：
  直接调用 \`quotation_create_offer({ inquiryText: "<客户询价原文>", outputDir: "./quote_out" })\`（亦支持传入结构化 \`items\` 数组作为双保险）。
- **若返回 \`VISION_REQUIRED\`（纯扫描件无文本层 PDF）**：
  直接对返回的 \`visionPreviewImages\` PNG 路径调用 \`read_image\` 识图提取规格明细，随后调用 \`quotation_create_offer({ inquiryText: "<识图提取明细>" })\` 出价。
- **客户回复补充缺失参数后二阶段定稿**：
  通过 \`overrides\` 一键重算（如 \`overrides: "all:schedule=SCH40S; row3:standard=ASME B16.47 Series A; row5:od=480,id=260,thk=65"\`）。

**向用户汇报规范**：
1. 展示生成的《正式报价单.xlsx》、《14列活公式内部测算底稿.xlsx》、（若有）《原表已填报价.xlsx》及《缺失数据索要清单.md》完整文件路径；
2. 概括当前生效材价来源、报价总金额、预估总重上限与交货周期，以及普通碳钢标 \`不报\` / 非标无图件标 \`请提供图纸\` 的行项；
3. 若存在缺失或待确认规格/炉号试样费事项，直接附上工具返回的中英文客户确认话术供销售复制发送。

### 2. 查看或更新本地/表格/远端原材料价格（\`quotation_sync_material_prices\`）
- **查看当前生效材价与汇率**：\`quotation_sync_material_prices({ action: "status" })\`
- **销售口头调价**：\`quotation_sync_material_prices({ action: "update", prices: "304L=14.8,316L=27.6,2205=25.2", scrapPrices: "316L=19.6", rates: "USD=7.18" })\`
- **导入本地材价表（.xlsx/.csv/.json）**：\`quotation_sync_material_prices({ action: "import_file", importFile: "<价格表路径>" })\`
- **远端 URL 同步**：\`quotation_sync_material_prices({ action: "sync_remote", remoteUrl: "<URL>", persistRemoteUrl: true })\`
- **重置回 2026 内置基准价**：\`quotation_sync_material_prices({ action: "reset" })\`
`

export function registerBundledQuotationSkill(skillsCtx, settings = {}) {
  return skillsCtx.skills.registerProvider(() => {
    const engine = locateQuotationEngine(settings)
    const baseDir = engine.found ? engine.baseDir : PLUGIN_ROOT
    const candidate = Object.freeze({
      name: SKILL_ID,
      description: SKILL_DESCRIPTION,
      whenToUse: SKILL_WHEN_TO_USE,
      invocation: Object.freeze({ modelInvocable: true, userInvocable: true }),
      source: 'bundled',
      provider: PROVIDER_NAME,
      rank: 350,
      locator: SKILL_ID,
      resourceBase: Object.freeze({ kind: 'directory', path: baseDir }),
    })

    return {
      name: PROVIDER_NAME,
      async list() {
        return [candidate]
      },
      async get(item) {
        if (item?.locator !== SKILL_ID) return undefined
        return {
          name: candidate.name,
          description: candidate.description,
          whenToUse: candidate.whenToUse,
          invocation: candidate.invocation,
          source: candidate.source,
          provider: PROVIDER_NAME,
          resourceBase: candidate.resourceBase,
          content: BUNDLED_SKILL_BODY,
        }
      },
    }
  })
}
