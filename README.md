# 智能工程报价生成技能包（`quotation-generator` · 闭源二进制发行版 v1.3+）

> **🔒 闭源专有软件声明（Proprietary Binary Distribution — All Rights Reserved）**：
> 本仓库仅提供经过 Go 原生机器码编译与 AES-256-GCM 加密封装的**闭源可执行组件**（`bin/qg_cli.exe` + `bin/qg_bundle.dat`），供授权内部团队成员及其 AI 智能体拉取与自动热更新。本项目**非开源项目**，不包含核心明文源码，保留全部著作权与商业秘密权利（详见 [LICENSE](./LICENSE)）。

---

## ✨ 核心功能亮点

1. **多格式客户询价资料一键解析**：原生支持 `.xlsx` / `.xls` 询价表、`.pdf` 询价单/MTO（纯扫描 PDF 自动导出高清预览 PNG 桥接视觉识图）、`.docx`、`.csv` 及纯文本邮件，支持分段小标题上下文自动向下继承、多语种表头及美标毫米壁厚自动换标 `SCH`。
2. **自行提出缺失数据索要（含中英双语即用话术）**：逐行诊断缺材质、缺压力、缺壁厚、≥26" 大口径法兰缺 `B16.47 Series A/B`、非标件缺图纸/三维毛坯尺寸及 `3.2检/晶腐/冲击/拍片` 按炉号试样费确认事项，自动输出规范索要清单与客户沟通文案。
3. **远端 + 本地双源材料价格动态更新与全表实时联动**：
   - 支持销售口头键值对更新（`304L=14.8,316L=27.6` / 废料价 / 汇率）、本地《材料价格表.xlsx/.csv/.json》批量导入及远端 URL 一键拉取同步（断网优雅降级使用本地最新有效材价）；
   - 与「报价审核技能 (`quotation-audit`)」共享 `%USERPROFILE%\.quotation_skill\local_material_prices.json`。
4. **双擎协同计价 + 三轨规范 Excel 输出**：
   - 内置 26,069 条全品类校准基准库查表与材价差动态联动 + 公司标准套割/割板/锻打分段余量、分材质特材重量系数、分档锻打费/固溶费/钢锭价与分材质废料扣减手算精算双引擎，普通碳钢自动标 `不报`；
   - 一键输出对外脱敏《正式报价单.xlsx》、对内《内部测算底稿.xlsx》（右侧 14+ 列活公式区 + `AB` 列逐行全步骤详细计算过程备注）及客户原表无损回填版。
5. **DeepSeek Harness (`dsh` 0.3+) 原生宿主加速与插件缺失自动自愈（`v1.3+`）**：
   - 随包提供自包含原生宿主插件 `dsh-plugin/dsh-quotation-generator`、固定无版本号直链包 `dsh-quotation-generator.tgz` 及技能内嵌备份包 `quotation-generator/dsh/dsh-quotation-generator.tgz`；
   - 进程内注册 `quotation_create_offer` 与主备去重共享工具 `quotation_sync_material_prices`，返回可直接整理回复的精炼定稿并完全尊重用户推理档位；
   - 当插件被装机管家（`dsh-starter-suite`）深度净化移除时，支持在 DSH 对话内通过 `plugin_manager`（本地优先 + GitHub Release 固定直链兜底）自动重装，亦支持命令行 `-Repair` 或 `qg_update.py` 一键无损恢复！

---

## 🚀 快速安装与修复指南（自适应 DeepSeek Harness 0.3+ 与 Google Antigravity）

### 1. DeepSeek Harness (`dsh`) 客户端安装与修复
- **PowerShell 一键安装（同时挂载 `desktop` + `acp` 并同步本地自愈备份包）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File "./dsh-plugin/dsh-quotation-generator/scripts/install-dsh-plugin.ps1"
  ```
- **装机管家「深度净化」移除插件后一键恢复（保留所有其他已装插件）**：
  ```powershell
  powershell -ExecutionPolicy Bypass -File "./dsh-plugin/dsh-quotation-generator/scripts/install-dsh-plugin.ps1" -Repair
  ```
  > **⚠️ 注意**：DSH 装机管家（`dsh-starter-suite`）的「深度净化」会将第三方社区插件从 `desktop` profile 中移除。若被移除，既可在 DSH 对话中触发本技能由 `plugin_manager` 自动恢复，也可运行上述 `-Repair` 命令或在 DSH 插件管理中输入以下**永久固定无版本号直链**直接安装：
  > `https://github.com/lmk2215/quotation-generator-skill/releases/latest/download/dsh-quotation-generator.tgz`

### 2. Google Antigravity（反重力）一键安装口令（复制发给智能体即可）
```text
请从 https://github.com/lmk2215/quotation-generator-skill 下载安装「智能报价生成技能包」：若当前为 DeepSeek Harness (dsh) 请执行 ./dsh-plugin/dsh-quotation-generator/scripts/install-dsh-plugin.ps1 挂载原生宿主插件；若当前为 Antigravity 请将 quotation-generator 部署至 %USERPROFILE%\.gemini\config\skills\quotation-generator 并运行 scripts/qg_update.py --check-and-update 验证环境与版本。
```

---

## 📁 发行包目录结构

```text
智能报价skills/
├── LICENSE                                          # 闭源专有版权声明 (All Rights Reserved)
├── VERSION.json                                     # 云端版本清单与更新日志
├── README.md                                        # 安装、修复与使用说明
├── 材料价格本地填报与远端同步标准模板.xlsx            # 销售本地批量导入材价标准 Excel 模板
├── remote_material_prices.example.json              # 企业远端 URL 同步标准 JSON 格式示例
├── 客户询价单标准导入模板.xlsx                        # 客户询价明细标准填报模板
├── 智能报价skills_最终分发包.zip                      # 一键离线分发完整压缩包
├── dsh-plugin/                                      # DeepSeek Harness (dsh 0.3+) 原生宿主插件
│   ├── dsh-quotation-generator.tgz                  # 固定无版本号稳定导入包（同步发布至 GitHub Release latest）
│   ├── dsh-quotation-generator-<version>.tgz        # 带版本号归档包 (.tgz)
│   └── dsh-quotation-generator/                     # 插件主体、runtime/bin 闭源引擎与一键安装/修复器 (-Repair)
└── quotation-generator/                             # 技能主体目录（Antigravity / DSH / CLI 通用）
    ├── SKILL.md                                     # 智能体调用与插件缺失自动自愈规范
    ├── VERSION.json                                 # 同步版本清单
    ├── dsh/
    │   └── dsh-quotation-generator.tgz              # 随技能携带的本地离线插件自愈包
    ├── bin/
    │   ├── qg_cli.exe                               # Go 原生编译闭源执行引擎 (Windows x64, stripped)
    │   └── qg_bundle.dat                            # AES-256-GCM 加密封装业务核心与 26,069 条基准库
    └── scripts/
        ├── qg_update.py                             # 云端版本热更新与本机 DSH 插件挂载自动修复薄壳
        ├── qg_materials.py                          # 本地/远端双源材料价格更新与管理薄壳
        ├── qg_intake.py                             # 多格式客户询价单智能解析薄壳
        └── qg_quote.py                              # 缺失数据索要门禁、双擎计价与三轨 Excel 报价生成薄壳
```

> **运行环境要求**：Windows x64，Python 3.9+（文档与表格支持依赖：`pip install openpyxl xlrd python-docx pymupdf pdfplumber`）。
