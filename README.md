# 智能工程报价生成技能包（`quotation-generator` · 闭源二进制发行版）

> **🔒 闭源专有软件声明（Proprietary Binary Distribution — All Rights Reserved）**：
> 本仓库仅提供经过 Go 原生机器码编译与 AES-256-GCM 加密封装的**闭源可执行组件**（`bin/qg_cli.exe` + `bin/qg_bundle.dat`），供授权内部团队成员及其 AI 智能体拉取与对话前自动热更新。本项目**非开源项目**，不包含核心明文源码，保留全部著作权与商业秘密权利（详见 [LICENSE](./LICENSE)）。

---

## ✨ 核心功能亮点

1. **多格式客户询价资料一键解析**：原生支持 `.xlsx` / `.xls` 询价表、`.pdf` 询价单/MTO、`.docx`、`.csv` 及纯文本邮件，支持分段小标题上下文自动向下继承与美标毫米壁厚自动换标 `SCH`。
2. **自行提出缺失数据索要（含中英双语即用话术）**：逐行诊断缺材质、缺压力、缺壁厚、≥26" 大口径法兰缺 `B16.47 Series A/B`、非标件缺图纸/三维毛坯尺寸及 `3.2检/晶腐/冲击/拍片` 按炉号试样费确认事项，自动输出规范索要清单与客户沟通文案。
3. **远端 + 本地双源材料价格动态更新与全表实时联动**：
   - 支持销售口头命令行更新（`--set "304L=14.8,316L=27.6"` / `--set-scrap "316L=19.6"`）；
   - 支持拖入本地当日《材料价格表.xlsx/.csv/.json》批量导入（`--import-file`）；
   - 支持绑定或传入远端 API / 直链 URL 一键拉取最新材价与汇率（`--sync-remote`，断网自动优雅降级使用本地最新有效材价）；
   - 与「报价审核技能 (`quotation-audit`)」共享 `%USERPROFILE%\.quotation_skill\local_material_prices.json`。
4. **双擎协同计价 + 三轨规范 Excel 输出**：
   - 内置 2026 全品类基准库材价差动态联动 + 三维几何分段余量与真实物理密度（`rho/7.93`）手算精算双引擎，普通碳钢自动标 `不报`；
   - 一键输出对外《正式报价单.xlsx》（中/英/双语版）、对内《内部测算底稿.xlsx》（右侧 14+ 列活公式区，无缝通过审核技能闭环互审）及客户原表无损回填版。

---

## 🚀 快速安装指令（复制发送给 AI 智能体即可）

原生支持 **Google Antigravity（反重力）**、**DeepSeek Harness (`dsh`)** 及常规 **Windows CLI**：

```text
请从 https://github.com/lmk2215/quotation-generator-skill 下载安装「智能报价生成技能包」，将 quotation-generator 部署至全局技能目录（Antigravity 为 %USERPROFILE%\.gemini\config\skills\quotation-generator，dsh 为 %USERPROFILE%\.dsh\skills\quotation-generator），并将仓库根目录下的标准材价填报模板与询价导入模板保存备用，最后运行 scripts/qg_update.py --check-and-update 验证环境与版本。
```

---

## 📁 发行包目录结构

```text
智能报价skills/
├── LICENSE                                          # 闭源专有版权声明 (All Rights Reserved)
├── VERSION.json                                     # 云端版本清单与更新日志
├── README.md                                        # 安装与使用说明
├── 材料价格本地填报与远端同步标准模板.xlsx            # 销售本地批量导入材价标准 Excel 模板
├── remote_material_prices.example.json              # 企业远端 URL 同步标准 JSON 格式示例
├── 客户询价单标准导入模板.xlsx                        # 客户询价明细标准填报模板
├── 智能报价skills_最终分发包.zip                      # 一键离线分发完整压缩包
└── quotation-generator/                             # 技能主体目录（安装时复制此文件夹）
    ├── SKILL.md                                     # 智能体完整调用规范（含对话前自动热更新门禁）
    ├── VERSION.json                                 # 同步版本清单
    ├── bin/
    │   ├── qg_cli.exe                               # Go 原生编译闭源执行引擎 (Windows x64, stripped)
    │   └── qg_bundle.dat                            # AES-256-GCM 加密封装业务核心与全量基准知识库
    └── scripts/
        ├── qg_update.py                             # 对话前云端版本检查与无感热更新薄壳
        ├── qg_materials.py                          # 本地/远端双源材料价格更新与管理薄壳
        ├── qg_intake.py                             # 多格式客户询价单智能解析薄壳
        └── qg_quote.py                              # 缺失数据索要门禁、双擎计价与三轨 Excel 报价生成薄壳
```

> **运行环境要求**：Windows x64，Python 3.9+（文档与表格支持依赖：`pip install openpyxl xlrd python-docx pymupdf pdfplumber`）。
