# `dsh-quotation-generator` (v1.2.0)

DeepSeek Harness (`dsh`) 原生宿主级**智能工程报价生成与双源材料价格管理插件**（闭源二进制自包含版）。

## 核心特性

1. **绕过 Windows `sandbox-local` 受限终端拦截**：通过宿主进程内 `ctx.tools.register` 直接驱动内置闭源引擎 `qg_cli.exe`（内嵌 26,069 条标准价格与单重基准库及全套官方计价规则），无需在沙盒终端裸跑任何 Python 脚本。
2. **一次调用交付全套报价成果（`quotation_create_offer`）**：
   - 支持客户 `.xlsx` / `.xls` 询价表、`.pdf` MTO、`.docx`、`.csv` 或纯文本邮件；
   - 自动产出对外《正式报价单.xlsx》、对内《14列活公式内部测算底稿.xlsx》、客户《原表已填报价.xlsx》及《缺失数据索要清单.md》（含可直接发给客户的中英文询问话术）；
   - 遇到纯扫描无文本层 PDF 时自动导出高清预览 PNG 提示调用视觉工具读取。
3. **三技能零冲突共存与主备共享材价工具（`quotation_sync_material_prices`）**：
   - 与 `dsh-quotation-audit`、`dsh-blacklake-sales` 支持任意单装、双装、三装组合；
   - 通过 `Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')` 实现共享材料价格工具单实例主备协同与热接管，零重复工具注册。

## 一键安装 / 卸载

```powershell
# 安装至本机 DeepSeek Harness (desktop + acp profiles)
powershell -ExecutionPolicy Bypass -File "./scripts/install-dsh-plugin.ps1"

# 卸载
powershell -ExecutionPolicy Bypass -File "./scripts/install-dsh-plugin.ps1" -Uninstall
```
