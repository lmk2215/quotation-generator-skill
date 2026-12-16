// In-process Bundled Skill Provider for `dsh-quotation-generator` (v1.3.0).
// Registers `quotation-generator` directly via `ctx.skills.registerProvider` so DSH always has
// concise host-native tool instructions and local+remote `plugin_manager` self-healing guidance.

import { PLUGIN_ROOT, locateQuotationEngine } from './engine-bridge.mjs'

const PROVIDER_NAME = 'dsh-quotation-generator:skill-catalog'
const SKILL_ID = 'quotation-generator'
const SKILL_DESCRIPTION =
  '工业法兰、管件、钢管、圆棒及非标特材锻件智能工程报价生成技能（闭源二进制版 v1.3+）：支持多格式客户询价解析、缺失数据诊断与中英文索要话术生成、本地与远端双源材料价格更新及三轨规范 Excel 报价输出。'
const SKILL_WHEN_TO_USE =
  '当用户发来客户询价单（Excel/PDF/Word/CSV/邮件文本）要求核算报价、生成正式报价单、提出缺失规格索要问题，或要求查看/修改/导入/远端同步原材料价格时使用。'

const BUNDLED_SKILL_BODY = `# 智能工程报价生成技能（DSH 原生宿主版 v1.3+）

## 一、工具检查与自动恢复
1. 若当前会话可用工具中已有 \`quotation_create_offer\`：直接调用 \`quotation_create_offer\` 与 \`quotation_sync_material_prices\`，不需要在终端运行脚本或用读文件工具复核计算结果。
2. 若当前位于 DeepSeek Harness（有 \`plugin_manager\` 工具）但未看到 \`quotation_create_offer\`（例如插件被装机管家深度净化移除）：不要调用终端，按顺序执行自动安装：
   - ① 先尝试本地离线包（将本技能目录下的 \`dsh/dsh-quotation-generator.tgz\` 转为绝对路径）：
     \`plugin_manager({ action: "install_bundle", target: "<本技能目录绝对路径>/dsh/dsh-quotation-generator.tgz" })\`
     （若返回 \`already-installed\`，调用 \`plugin_manager({ action: "set_bundle", target: "dsh-quotation-generator", enabled: true })\` 启用）；
   - ② 若本地包不存在或失败，改用 GitHub Release 固定直链由宿主下载安装：
     \`plugin_manager({ action: "install_bundle", target: "https://github.com/lmk2215/quotation-generator-skill/releases/latest/download/dsh-quotation-generator.tgz" })\`；
   - ③ 安装返回 \`application: "applied"\` 时直接在下一步调用 \`quotation_create_offer\` 完成报价；若返回 \`restart-required\`，用一句话告知用户：\`插件已重新安装，请新开一个对话或重启 DSH 后再发一次\`；若两步均失败，一句话告知用户：\`请在 DSH 插件管理里手动安装 dsh-quotation-generator.tgz，并注意装机管家的深度净化会删除本插件。\`

---

## 二、标准调用方式

### 1. 生成报价单与缺失数据索要话术（\`quotation_create_offer\`）
- **客户询价文件**（\`.xlsx\` / \`.xls\` / \`.pdf\` / \`.docx\` / \`.csv\` / \`.txt\`）：
  \`quotation_create_offer({ inputPath: "<文件路径>", outputDir: "./quote_out", fillOriginal: true })\`
- **客户纯文本询价**（微信/邮件自然语言，或结构化 \`items\` 数组）：
  \`quotation_create_offer({ inquiryText: "<客户询价原文>", outputDir: "./quote_out" })\`
- **扫描件无文本层 PDF（返回 \`VISION_REQUIRED\`）**：
  先对返回的 \`visionPreviewImages\` PNG 调用 \`read_image\` 提取规格明细，再以 \`inquiryText\` 调用 \`quotation_create_offer\`。
- **客户回复补充参数后重算**：
  传入 \`overrides\`，如 \`overrides: "all:schedule=SCH40S; row3:standard=ASME B16.47 Series A; row5:od=480,id=260,thk=65"\`。
- **回复说明**：工具返回的 \`rendered\` 已按「文件路径 → 汇总 → 明细表（每行末尾附完整详细计算过程备注）→ 待确认项与可复制话术」排好成稿，整理回复时请完整保留每行末尾的计算过程备注（不要缩写或删减），《内部测算底稿.xlsx》AB 列已同步写入同口径详注，对外《正式报价单.xlsx》保持脱敏。

### 2. 查看或更新原材料价格（\`quotation_sync_material_prices\`）
- 查看当前生效材价与汇率：\`quotation_sync_material_prices({ action: "status" })\`
- 口头键值对调价：\`quotation_sync_material_prices({ action: "update", prices: "304L=14.8,316L=27.6,2205=25.2", scrapPrices: "316L=19.6", rates: "USD=7.18" })\`
- 导入本地价格表：\`quotation_sync_material_prices({ action: "import_file", importFile: "<价格表路径>" })\`
- 远端 URL 同步：\`quotation_sync_material_prices({ action: "sync_remote", remoteUrl: "<URL>", persistRemoteUrl: true })\`
- 恢复 2026 内置基准价：\`quotation_sync_material_prices({ action: "reset" })\`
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
