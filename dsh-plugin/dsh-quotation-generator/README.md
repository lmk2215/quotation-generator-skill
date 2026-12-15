# `dsh-quotation-generator` (v1.3.0)

DeepSeek Harness (`dsh` 0.3+) 原生宿主级**智能工程报价生成与双源材料价格管理插件**（闭源二进制自包含版）。

## 核心特性

1. **绕过 Windows `sandbox-local` 受限终端拦截**：通过宿主进程内 `ctx.tools.register` 直接驱动内置闭源引擎 `qg_cli.exe`（内嵌 26,069 条标准价格与单重基准库及全套官方计价规则），无需在沙盒终端运行 Python 脚本，并完全尊重用户当前选择的模型与推理档位。
2. **可直接转述的定稿级回显（`quotation_create_offer`）**：
   - 支持 `.xlsx` / `.xls` 询价表、`.pdf` MTO、`.docx`、`.csv` 或纯文本询价邮件；
   - 按「文件路径 → 报价汇总 → 明细表（含清晰 `元/kg` 废料净冲抵口径）→ 待确认项与可复制沟通话术」输出成稿，并同步落盘对外《正式报价单.xlsx》、对内《14列活公式内部测算底稿.xlsx》、客户《原表已填报价.xlsx》及完整《缺失数据索要清单.md》。
3. **三技能零冲突共存与主备共享材价工具（`quotation_sync_material_prices`）**：
   - 与 `dsh-quotation-audit`、`dsh-blacklake-sales` 支持任意单装、双装、三装组合，通过 `Symbol.for('mtsco.dsh.sharedMaterialPriceTool.v1')` 实现共享材料价格工具单实例主备协同与热接管。
4. **插件缺失自动自愈与一键修复（`-Repair`）**：
   - 注意：**装机管家（`dsh-starter-suite`）的「深度净化」会将本插件等第三方插件从 `desktop` profile 中移除**。
   - 移除后既可在 DSH 对话中由技能引导 `plugin_manager` 自动从本地备份包或 GitHub Release 固定直链 `https://github.com/lmk2215/quotation-generator-skill/releases/latest/download/dsh-quotation-generator.tgz` 恢复，也可在终端运行 `-Repair` 一键无损重挂。

## 一键安装 / 修复 / 卸载

```powershell
# 首次安装至本机 DeepSeek Harness (desktop + acp profiles)
powershell -ExecutionPolicy Bypass -File "./scripts/install-dsh-plugin.ps1"

# 装机管家深度净化后一键恢复挂载（不影响任何其他已装插件）
powershell -ExecutionPolicy Bypass -File "./scripts/install-dsh-plugin.ps1" -Repair

# 卸载
powershell -ExecutionPolicy Bypass -File "./scripts/install-dsh-plugin.ps1" -Uninstall
```
