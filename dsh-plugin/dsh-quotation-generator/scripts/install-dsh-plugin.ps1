param(
    [switch]$Repair,
    [switch]$Uninstall,
    [switch]$NoAntigravity,
    [string]$SkillSrc = "",
    [string]$DshHome = ""
)

$ErrorActionPreference = "Stop"
$HereDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$InstallerMjs = Join-Path $HereDir "install-dsh-plugin.mjs"

$CliFlags = @($InstallerMjs)
if ($Repair) { $CliFlags += "--repair" }
if ($Uninstall) { $CliFlags += "--uninstall" }
if ($NoAntigravity) { $CliFlags += "--no-antigravity" }
if ($SkillSrc) { $CliFlags += @("--skill-src", $SkillSrc) }
if ($DshHome) { $CliFlags += @("--dsh-home", $DshHome) }

$SysNode = Get-Command node -ErrorAction SilentlyContinue
if ($SysNode) {
    & $SysNode.Source @CliFlags
    exit $LASTEXITCODE
}

$DshCandidates = @(
    "$env:LOCALAPPDATA\Programs\DeepSeek Harness\DeepSeek Harness.exe",
    "D:\DeepSeek Harness\DeepSeek Harness.exe",
    "C:\Program Files\DeepSeek Harness\DeepSeek Harness.exe"
)
$FoundDsh = $DshCandidates | Where-Object { Test-Path $_ } | Select-Object -First 1
if (-not $FoundDsh) {
    Write-Error "未检测到 Node.js 或 DeepSeek Harness 运行时，无法执行插件挂载脚本。"
    exit 1
}

$env:ELECTRON_RUN_AS_NODE = "1"
& $FoundDsh @CliFlags
exit $LASTEXITCODE
