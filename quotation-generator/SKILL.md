---
name: quotation-generator
description: >-
  工业法兰、管件、钢管、圆棒及非标特材锻件智能工程报价生成技能（闭源二进制发行版 v1.0+）。支持多格式客户询价资料（Excel/PDF/Word/CSV/邮件文本）智能解析、
  缺失数据主动逐行诊断与中英文索要话术生成、销售本地与远端URL双源原材料价格动态更新联动、以及对外规范《正式报价单》+对内《14列活公式成本测算底稿》+客户原表无损回填三轨输出。
  MANDATORY PRE-CONVERSATION RULE: 每次新对话处理任何报价或材价任务前，必须首先运行 `scripts/qg_update.py --check-and-update` 检查云端热更新；若有更新则重读 SKILL.md 并向用户播报更新摘要！
---

# 智能工程报价生成技能（`quotation-generator` · 闭源发行版 v1.0+）

> ### 🛡️ 第 0 步（强制对话前自检门禁）：云端版本检查与无感热更新
> 在每次新对话首次处理任何客户询价单、回答报价问题或更新材料价格**之前**，智能体**必须首先执行**：
> ```bash
> python -X utf8 -B "<本技能目录>/scripts/qg_update.py" --check-and-update
> ```
> - 原生兼容 **Google Antigravity**、**DeepSeek Harness (`dsh`)** 及常规 **Windows CLI**；
> - 热更新绝对不会覆盖员工本地私有材价配置（`%USERPROFILE%\.quotation_skill\local_material_prices.json`）；
> - 若输出包含 `[UPDATED]`，请立即重新读取本 `SKILL.md` 并在回复开头向用户播报更新内容；若输出 `[UP_TO_DATE]` 或 `[OFFLINE_SKIP]`，静默进入下方标准报价流程。

---

## 一、核心业务工作流（双源材价动态管理 + 缺失数据索要 + 双擎规范出价）

### 模块 1：双源原材料价格动态更新与查询（`scripts/qg_materials.py`）
当销售在对话中口头告知今日调价、拖入本地材料价格表、或要求从远端 URL 同步最新材价时调用（与 `quotation-audit` 报价审核技能共享同一本地材价库，实时联动全部标准件与手算件单价！）：

1. **查看当前生效全材质基价、废料价、锻造加价、物理密度、汇率与数据来源**：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --status
   ```
2. **销售本地口头/键值对即时更新**（例如用户说：“今天 304L 调到 14.8，316L 调到 27.6，2205 调到 25.2，316L废料 19.6，美元汇率 7.18”）：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --set "304L=14.8,316L=27.6,2205=25.2" --set-scrap "316L=19.6" --set-rate "USD=7.18"
   ```
3. **销售本地表格/JSON 批量导入**（支持 `.xlsx`, `.xls`, `.csv`, `.json`，自动识别材质列、圆棒含税基价列、废料单价列、锻造费列）：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --import-file "<当日材料价格表路径>"
   ```
4. **远端价格源 URL 一键同步**（支持 JSON API、GitHub Raw JSON/CSV、企业共享直链 Excel/CSV；若断网自动优雅降级使用本地最新有效材价）：
   ```bash
   # 传入远端 URL 立即同步并绑定：
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --sync-remote "<远端材价URL>"
   # 仅绑定持久化远端 URL / 后续无参一键拉取：
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --set-remote-url "<远端材价URL>"
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --sync-remote
   ```
5. **恢复内置 2026-Q4 基准材价**：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_materials.py" --reset
   ```

---

### 模块 2：多格式客户询价资料解析与一键规范报价（`scripts/qg_intake.py` & `scripts/qg_quote.py`）

#### 方式 A：一步生成全套报价单与缺失数据索要清单（推荐日常使用）
支持直接传入客户发来的 `.xlsx` / `.xls` 询价表、`.pdf` 询价单/MTO、`.docx`、`.csv` 或 `--text "<纯文本询价邮件>"`：
```bash
python -X utf8 -B "<本技能目录>/scripts/qg_quote.py" \
  --input "<客户询价文件路径>" \
  --out-dir "./quote_out" \
  --fill-original
```
- **可选参数**：
  - `--fill-original`：除生成标准《正式报价单》与《内部测算底稿》外，额外在客户原 Excel 询价表的副本上无损回填含税单价、参考单重、备注及底部商务三要素（绝不改动客户原文件！）；
  - `--lang auto|zh|en|bilingual`：指定正式报价单语言版式（默认 `auto`：RMB 内贸输出中英双语商务版，USD/EUR 外贸输出纯英文版）；
  - `--currency RMB|USD|EUR` / `--incoterm EXW_TAX_CN|FOB|CIF|EXW`：覆盖结算币种与贸易术语；
  - `--customer "<客户显示名>"` / `--quote-no "<自定义报价单号>"`：填写抬头客户名与报价单号；
  - `--strict-missing`：严格缺项门禁模式（对未写壁厚/未写标准的模糊项暂不给常规预估参考价，一律标 `待确认规格` 等客户回复）。

#### 方式 B：两阶段交互确认与参数补充一键重算
1. **阶段一（主动诊断与索要缺失数据）**：
   首次运行 `qg_quote.py` 后，检查生成的 `<单号>_缺失数据索要清单.md`：
   - **硬性缺项**（如缺材质、法兰缺压力等级、异径件缺小端口径、按图非标锻件缺图纸且无 `外径×内径×厚度` 尺寸）：引擎自动在报价单标明 `待确认规格` 或 `请提供图纸`；
   - **常规可预估缺项**（如美标 WN 法兰/对焊管件缺壁厚、≥26" 大口径法兰未写 `B16.47 Series A/B`、大口径 SO 需确认 `BS 3293`、钢管未写无缝/焊制）：引擎默认按行业常规（如 `SCH40S/STD`、`Series A`、`无缝`）给出预估参考单价并在备注栏醒目标注 `⚠️ 按XXX预估，请确认...`；
   - **超主营范围碳钢**（如 `A105`、`WPB`、`A106B`、`A53`、铬钼钢等）：自动标注 `不报` 并说明主营不锈钢/双相钢/镍基特材；
   - 将清单中生成好的**【中文/英文客户沟通确认话术】**展示给销售，方便直接复制发给客户确认！
2. **阶段二（客户回复后一键覆盖重算定稿）**：
   收到销售或客户补充的参数后，通过 `--overrides` 一键重算输出定稿报价单：
   ```bash
   python -X utf8 -B "<本技能目录>/scripts/qg_quote.py" \
     --input "<客户询价文件路径>" \
     --out-dir "./quote_out" \
     --overrides "all:schedule=SCH40S; row3:standard=ASME B16.47 Series B; row6:od=450,id=260,thk=55" \
     --fill-original
   ```

---

## 二、标准输出交付物清单（每次报价后向用户提供可点击文件链接）

1. **`<单号>_正式报价单.xlsx`**（可直发客户的规范高颜值报价单：含专业抬头、序号、产品描述、标准、材质、规格型号、单位、数量、参考单重、参考总重 `=ROUND(H*G,2)`、单价、合价 `=ROUND(J*G,2)`、合计 `=SUM(...)` 及底部完整五条商务条款：价格口径/总重上限/交货周期/3.1与按炉号试样费说明/报价有效期）；
2. **`<单号>_内部测算底稿.xlsx`**（仅供销售内部留底与投入 `quotation-audit` 互审：右侧完整保留 14+ 列活公式手算区，含外径/内径/厚度/分段余量/真实物理密度 `*(rho/7.93)`/下料重/不含税毛坯价/废料净冲抵/废料全让与不让含税单价 `/0.87`）；
3. **`<单号>_原表已填报价.xlsx`**（开启 `--fill-original` 且原件为 Excel 时生成：保持客户原表结构无损回填）；
4. **`<单号>_缺失数据索要清单.md`**（含分级缺项诊断表及可直接复制发送给客户的中英双语专业询问话术）。
