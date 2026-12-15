---
name: quotation-generator
description: >-
  工业法兰、管件、钢管、圆棒及非标特材锻件智能工程报价生成技能（闭源二进制发行版 v1.2+）。支持多格式客户询价资料（Excel/PDF/Word/CSV/邮件文本）智能解析、
  缺失数据主动逐行诊断与中英文索要话术生成、销售本地与远端URL双源原材料价格动态更新联动、以及对外规范《正式报价单》+对内《14列活公式成本测算底稿》+客户原表无损回填三轨输出。
  DSH 宿主环境下若已挂载原生工具 `quotation_create_offer` 与 `quotation_sync_material_prices`，请直接调用原生工具（无需跑受限终端）；Antigravity/CLI 环境下每次新对话首次处理报价任务前，请先运行 `scripts/qg_update.py --check-and-update` 检查云端热更新！
---

# 智能工程报价生成技能（`quotation-generator` · 闭源发行版 v1.2+）

> ### ⚡ 宿主环境自适应直通车（DeepSeek Harness vs Antigravity / CLI）
> 1. **🔵 若当前环境已挂载 `quotation_create_offer` 原生工具（DeepSeek Harness `dsh` 宿主插件模式）**：
>    - **请直接调用进程内原生工具 `quotation_create_offer`（生成三轨报价单与缺失数据中英文索要清单）与 `quotation_sync_material_prices`（查看/调价/导入/远端同步材价）**！
>    - 插件宿主已在后台自动完成云端版本检查与闭源引擎特权执行，**严禁在 DSH 受限沙盒终端运行 `qg_update.py`、`find-plugins.py`、`inventory.py` 或临时读表脚本**，亦勿误调 `blacklake_*` 录单工具。
> 2. **🟢 若当前环境为 Google Antigravity（反重力）或常规 Windows CLI（命令行脚本模式）**：
>    - 每次新对话首次处理任何客户询价单、回答报价问题或更新材料价格**之前**，**必须首先执行**：
>      ```bash
>      python -X utf8 -B "<本技能目录>/scripts/qg_update.py" --check-and-update
>      ```
>    - 热更新绝不会覆盖员工本地私有材价配置（`%USERPROFILE%\.quotation_skill\local_material_prices.json`）；若输出包含 `[UPDATED]`，请立即重读本 `SKILL.md` 并向用户播报更新摘要；若输出 `[UP_TO_DATE]` 或 `[OFFLINE_SKIP]`，静默进入下方标准报价流程。

---

## 一、核心业务工作流（双源材价动态管理 + 缺失数据索要 + 双擎规范出价）

### 模块 1：双源原材料价格动态更新与查询（DSH 原生工具 `quotation_sync_material_prices` / CLI `scripts/qg_materials.py`）
当销售在对话中口头告知今日调价、拖入本地材料价格表、或要求从远端 URL 同步最新材价时调用（与 `quotation-audit` 报价审核技能共享同一本地材价库，实时联动全部标准件与手算件单价！）：

- **DSH 原生工具一键调用**：
  - 查看生效材价：`quotation_sync_material_prices({ action: "status" })`
  - 手动键值对调价：`quotation_sync_material_prices({ action: "update", prices: "304L=14.8,316L=27.6,2205=25.2", scrapPrices: "316L=19.6", rates: "USD=7.18" })`
  - 本地表格导入：`quotation_sync_material_prices({ action: "import_file", importFile: "<当日材料价格表路径>" })`
  - 远端 URL 同步：`quotation_sync_material_prices({ action: "sync_remote", remoteUrl: "<远端材价URL>", persistRemoteUrl: true })`
  - 恢复 2026 基准：`quotation_sync_material_prices({ action: "reset" })`

- **Antigravity / CLI 命令行调用**：
  1. **查看当前生效全材质基价、废料价、锻造加价、物理密度、汇率与数据来源**：
     ```bash
     python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --status
     ```
  2. **销售本地口头/键值对即时更新**：
     ```bash
     python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --set "304L=14.8,316L=27.6,2205=25.2" --set-scrap "316L=19.6" --set-rate "USD=7.18"
     ```
  3. **销售本地表格/JSON 批量导入**（支持 `.xlsx`, `.xls`, `.csv`, `.json`）：
     ```bash
     python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --import-file "<当日材料价格表路径>"
     ```
  4. **远端价格源 URL 一键同步**（断网自动优雅降级使用本地最新有效材价）：
     ```bash
     python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --sync-remote "<远端材价URL>"
     ```
  5. **恢复内置 2026-Q4 基准材价**：
     ```bash
     python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --reset
     ```

---

### 模块 2：多格式客户询价资料解析与一键规范报价（DSH 原生工具 `quotation_create_offer` / CLI `scripts/qg_quote.py`）

#### 方式 A：一步生成全套报价单与缺失数据索要清单（推荐日常使用）
支持直接传入客户发来的 `.xlsx` / `.xls` 询价表、`.pdf` 询价单/MTO、`.docx`、`.csv` 或纯文本询价邮件：

- **DSH 原生工具调用**：
  ```json
  {
    "inputPath": "<客户询价文件路径（或用 inquiryText 传纯文本需求）>",
    "outputDir": "./quote_out",
    "fillOriginal": true
  }
  ```
  *(注：若遇到纯扫描无文本层 PDF 返回 `VISION_REQUIRED`，直接对返回的 `visionPreviewImages` PNG 路径调用 `read_image` 识图后再以 `inquiryText` 传入出价！)*

- **Antigravity / CLI 命令行调用**：
  ```bash
  python -X utf8 -B "<本技能目录>/scripts/qg_quote.py" \
    --input "<客户询价文件路径>" \
    --out-dir "./quote_out" \
    --fill-original
  ```
- **可选参数**：
  - `--fill-original`（`fillOriginal: true`）：除生成标准《正式报价单》与《内部测算底稿》外，额外在客户原 Excel 询价表的副本上无损回填含税单价、参考单重、备注及底部商务三要素（绝不改动客户原文件！）；
  - `--lang auto|zh|en|bilingual`（`lang`）：指定正式报价单语言版式（默认 `auto`：RMB 内贸输出中英双语商务版，USD/EUR 外贸输出纯英文版）；
  - `--currency RMB|USD|EUR` / `--incoterm EXW_TAX_CN|FOB|CIF|EXW`：覆盖结算币种与贸易术语；
  - `--customer "<客户显示名>"` / `--quote-no "<自定义报价单号>"`：填写抬头客户名与报价单号；
  - `--strict-missing`（`strictMissing: true`）：严格缺项门禁模式（对未写壁厚/未写标准的模糊项暂不给常规预估参考价，一律标 `待确认规格` 等客户回复）。

#### 方式 B：两阶段交互确认与参数补充一键重算
1. **阶段一（主动诊断与索要缺失数据）**：
   首次报价后检查 `<单号>_缺失数据索要清单.md`：
   - **硬性缺项**（缺材质、法兰缺压力等级、异径件缺小端口径、按图非标锻件缺图纸且无 `外径×内径×厚度` 尺寸）：报价单自动标明 `待确认规格` 或 `请提供图纸`；
   - **常规可预估缺项**（美标 WN 法兰/对焊管件缺壁厚、≥26" 大口径法兰未写 `B16.47 Series A/B`、大口径 SO 需确认 `BS 3293`、钢管未写无缝/焊制）：默认按行业常规给出预估参考单价并在备注栏醒目标注 `⚠️ 按XXX预估，请确认...`；
   - **超主营范围碳钢**（`A105`、`WPB`、`A106B`、`A53`、铬钼钢等）：自动标注 `不报`；
   - 将清单中生成好的**【中文/英文客户沟通确认话术】**展示给销售，方便直接复制发给客户确认！
2. **阶段二（客户回复后一键覆盖重算定稿）**：
   收到补充参数后，通过 `overrides` / `--overrides` 一键重算输出定稿报价单：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_quote.py" \
     --input "<客户询价文件路径>" \
     --out-dir "./quote_out" \
     --overrides "all:schedule=SCH40S; row3:standard=ASME B16.47 Series B; row6:od=450,id=260,thk=55" \
     --fill-original
   ```

---

## 二、标准输出交付物清单（每次报价后向用户提供完整文件路径/链接）

1. **`<单号>_正式报价单.xlsx`**（可直发客户的规范高颜值报价单：含专业抬头、序号、产品描述、标准、材质、规格型号、单位、数量、参考单重、参考总重 `=ROUND(H*G,2)`、单价、合价 `=ROUND(J*G,2)`、合计 `=SUM(...)` 及底部完整五条商务条款）；
2. **`<单号>_内部测算底稿.xlsx`**（仅供销售内部留底与投入 `quotation-audit` 互审：右侧完整保留 14+ 列活公式手算区，含外径/内径/厚度/分段余量/特材重量系数/下料重/分档锻打+附加+固溶不含税毛坯价/分材质废料净冲抵/废料全让与不让含税单价 `/0.87`）；
3. **`<单号>_原表已填报价.xlsx`**（开启 `--fill-original` 且原件为 Excel 时生成：保持客户原表结构无损回填）；
4. **`<单号>_缺失数据索要清单.md`**（含分级缺项诊断表、按炉号试样费确认明细及可直接复制发送给客户的中英双语专业询问话术）。
