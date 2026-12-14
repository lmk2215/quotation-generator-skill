#!/usr/bin/env node
// Atomic, concurrency-safe cross-device installer / uninstaller for `dsh-quotation-generator` (v1.1.0).
//
// Strictly preserves sibling plugins (`dsh-blacklake-sales`, `dsh-quotation-audit`, and any user bundles)
// via an exclusive file lock + fresh read + atomic temp-file rename on `~/.dsh/profiles/*/package.json`
// and `~/.dsh/plugin-inventory.md`.

import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const PLUGIN_SOURCE_DIR = path.resolve(SCRIPT_DIR, '..')
const PLUGIN_ID = 'dsh-quotation-generator'
const SKILL_ID = 'quotation-generator'

const cliArgs = process.argv.slice(2)
const isUninstall = cliArgs.includes('--uninstall')
const skipAntigravity = cliArgs.includes('--no-antigravity')
const skillSrcIdx = cliArgs.indexOf('--skill-src')
const explicitSkillSrc = skillSrcIdx >= 0 && skillSrcIdx + 1 < cliArgs.length ? cliArgs[skillSrcIdx + 1] : ''

function getHome() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir()
}

function dirExists(p) {
  try {
    return Boolean(p) && fs.statSync(p).isDirectory()
  } catch {
    return false
  }
}

function fileExists(p) {
  try {
    return Boolean(p) && fs.statSync(p).isFile()
  } catch {
    return false
  }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function withExclusiveLock(lockFilePath, taskFn) {
  const deadline = Date.now() + 15_000
  let fd = null
  while (Date.now() < deadline) {
    try {
      fd = fs.openSync(lockFilePath, 'wx')
      fs.writeFileSync(fd, `${process.pid}:${Date.now()}\n`, 'utf8')
      break
    } catch (err) {
      if (err?.code !== 'EEXIST') throw err
      try {
        const ageMs = Date.now() - fs.statSync(lockFilePath).mtimeMs
        if (ageMs > 15_000) fs.unlinkSync(lockFilePath)
      } catch { /* ignore */ }
      await sleep(120)
    }
  }
  try {
    return await taskFn()
  } finally {
    if (fd !== null) {
      try { fs.closeSync(fd) } catch { /* ignore */ }
      try { fs.unlinkSync(lockFilePath) } catch { /* ignore */ }
    }
  }
}

function atomicWriteText(targetPath, content) {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`
  fs.writeFileSync(tmpPath, content, 'utf8')
  fs.renameSync(tmpPath, targetPath)
}

function copyTreeClean(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true })
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.name === '.git' || ent.name === 'node_modules' || ent.name === '__pycache__' || ent.name.endsWith('.pyc')) {
      continue
    }
    const s = path.join(srcDir, ent.name)
    const d = path.join(dstDir, ent.name)
    if (ent.isDirectory()) {
      copyTreeClean(s, d)
    } else if (ent.isFile()) {
      fs.copyFileSync(s, d)
    }
  }
}

function removeEntrySafe(targetPath) {
  try {
    const st = fs.lstatSync(targetPath)
    if (st.isSymbolicLink()) {
      fs.unlinkSync(targetPath)
    } else {
      fs.rmSync(targetPath, { recursive: true, force: true })
    }
  } catch {
    try { fs.rmSync(targetPath, { recursive: true, force: true }) } catch { /* ignore */ }
  }
}

function discoverBundledSkillDir() {
  const candidates = [
    explicitSkillSrc ? path.resolve(explicitSkillSrc) : '',
    path.resolve(PLUGIN_SOURCE_DIR, '..', '..', SKILL_ID),
    path.resolve(PLUGIN_SOURCE_DIR, '..', SKILL_ID),
  ].filter(Boolean)

  for (const cand of candidates) {
    if (fileExists(path.join(cand, 'SKILL.md')) && dirExists(path.join(cand, 'bin'))) {
      return cand
    }
  }
  return ''
}

function ensureEmbeddedRuntimeBin(pluginDestDir, skillDir) {
  const rtBin = path.join(pluginDestDir, 'runtime', 'bin')
  const exeName = process.platform === 'win32' ? 'qg_cli.exe' : 'qg_cli'
  if (fileExists(path.join(rtBin, exeName)) && fileExists(path.join(rtBin, 'qg_bundle.dat'))) {
    return true
  }
  if (skillDir && dirExists(path.join(skillDir, 'bin'))) {
    fs.mkdirSync(rtBin, { recursive: true })
    for (const fn of [exeName, 'qg_bundle.dat']) {
      const srcF = path.join(skillDir, 'bin', fn)
      if (fileExists(srcF)) fs.copyFileSync(srcF, path.join(rtBin, fn))
    }
    return fileExists(path.join(rtBin, exeName))
  }
  return false
}

function updateSingleProfile(profileDir, pluginDestDir, uninstallMode) {
  const pkgJsonPath = path.join(profileDir, 'package.json')
  if (!fileExists(pkgJsonPath)) {
    return { profile: path.basename(profileDir), updated: false, reason: 'missing package.json' }
  }

  const raw = fs.readFileSync(pkgJsonPath, 'utf8')
  const pkg = JSON.parse(raw)
  pkg.dependencies = pkg.dependencies && typeof pkg.dependencies === 'object' ? pkg.dependencies : {}
  pkg.dsh = pkg.dsh && typeof pkg.dsh === 'object' ? pkg.dsh : {}
  pkg.dsh.profile = pkg.dsh.profile && typeof pkg.dsh.profile === 'object' ? pkg.dsh.profile : {}
  const bundles = Array.isArray(pkg.dsh.profile.bundles) ? [...pkg.dsh.profile.bundles] : []

  const nmRoot = path.join(profileDir, 'node_modules')
  const junctionTarget = path.join(nmRoot, PLUGIN_ID)

  if (uninstallMode) {
    delete pkg.dependencies[PLUGIN_ID]
    pkg.dsh.profile.bundles = bundles.filter((item) => item !== PLUGIN_ID)
    removeEntrySafe(junctionTarget)
  } else {
    pkg.dependencies[PLUGIN_ID] = `file:../../plugins/${PLUGIN_ID}`
    if (!bundles.includes(PLUGIN_ID)) {
      bundles.push(PLUGIN_ID)
    }
    pkg.dsh.profile.bundles = bundles
    fs.mkdirSync(nmRoot, { recursive: true })
    removeEntrySafe(junctionTarget)
    fs.symlinkSync(pluginDestDir, junctionTarget, process.platform === 'win32' ? 'junction' : 'dir')
  }

  atomicWriteText(pkgJsonPath, `${JSON.stringify(pkg, null, 2)}\n`)
  return {
    profile: path.basename(profileDir),
    updated: true,
    activeBundles: pkg.dsh.profile.bundles,
  }
}

function syncInventoryRow(dshRoot, uninstallMode) {
  const invPath = path.join(dshRoot, 'plugin-inventory.md')
  if (!fileExists(invPath)) return false

  const inventoryLine =
    `| 智能工程报价生成套件 | ${PLUGIN_ID} | 工业法兰/管件/钢管/特材锻件多格式询价解析、缺失规格中英文索要、双源材价同步与三轨规范报价单原生宿主套件 | 报价、询价单、报价单、算价、材料价格、法兰、管件、钢管、quotation | 常开 |`

  const lines = fs
    .readFileSync(invPath, 'utf8')
    .split(/\r?\n/)
    .filter((ln) => !ln.includes(`| ${PLUGIN_ID} |`))

  if (!uninstallMode) {
    const optionalIdx = lines.findIndex((ln) => ln.startsWith('## 可选插件'))
    if (optionalIdx > 0) {
      let pos = optionalIdx
      while (pos > 0 && lines[pos - 1].trim() === '') pos -= 1
      lines.splice(pos, 0, inventoryLine)
    } else {
      lines.push(inventoryLine)
    }
  }

  atomicWriteText(invPath, `${lines.join('\n').replace(/\n+$/, '')}\n`)
  return true
}

async function runInstaller() {
  const home = getHome()
  const dshRoot = path.join(home, '.dsh')
  const agySkillsRoot = path.join(home, '.gemini', 'config', 'skills')
  const skillSrcDir = discoverBundledSkillDir()

  // Optional Antigravity global skill sync when `.gemini/config/skills` exists on workstation
  let antigravitySkillPath = null
  if (!isUninstall && !skipAntigravity && skillSrcDir && dirExists(agySkillsRoot)) {
    const agyDest = path.join(agySkillsRoot, SKILL_ID)
    if (path.resolve(skillSrcDir) !== path.resolve(agyDest)) {
      copyTreeClean(skillSrcDir, agyDest)
      antigravitySkillPath = agyDest
    }
  }

  if (!dirExists(dshRoot)) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          note: '本机未检测到 ~/.dsh 目录，仅同步全局技能目录（若存在）。',
          antigravitySkillPath,
        },
        null,
        2,
      ),
    )
    return
  }

  const lockFile = path.join(dshRoot, '.mtsco-plugin-install.lock')
  const pluginDestDir = path.join(dshRoot, 'plugins', PLUGIN_ID)
  const dshSkillDestDir = path.join(dshRoot, 'skills', SKILL_ID)
  const profilesDir = path.join(dshRoot, 'profiles')

  if (isUninstall) {
    const profRes = await withExclusiveLock(lockFile, async () => {
      const out = []
      for (const pName of ['desktop', 'acp']) {
        const pDir = path.join(profilesDir, pName)
        if (dirExists(pDir)) out.push(updateSingleProfile(pDir, pluginDestDir, true))
      }
      syncInventoryRow(dshRoot, true)
      return out
    })
    removeEntrySafe(pluginDestDir)
    console.log(JSON.stringify({ ok: true, action: 'uninstall', plugin: PLUGIN_ID, profiles: profRes }, null, 2))
    return
  }

  // 1. Sync `~/.dsh/skills/quotation-generator`
  if (skillSrcDir && path.resolve(skillSrcDir) !== path.resolve(dshSkillDestDir)) {
    copyTreeClean(skillSrcDir, dshSkillDestDir)
  }

  // 2. Sync `~/.dsh/plugins/dsh-quotation-generator` + ensure embedded `runtime/bin/`
  if (path.resolve(PLUGIN_SOURCE_DIR) !== path.resolve(pluginDestDir)) {
    removeEntrySafe(pluginDestDir)
    copyTreeClean(PLUGIN_SOURCE_DIR, pluginDestDir)
  }
  const hasEmbeddedRuntime = ensureEmbeddedRuntimeBin(pluginDestDir, skillSrcDir || dshSkillDestDir)

  // 3. Atomically patch `desktop` and `acp` profiles + `plugin-inventory.md` under exclusive lock
  const profileResults = await withExclusiveLock(lockFile, async () => {
    const out = []
    for (const pName of ['desktop', 'acp']) {
      const pDir = path.join(profilesDir, pName)
      if (dirExists(pDir)) out.push(updateSingleProfile(pDir, pluginDestDir, false))
    }
    syncInventoryRow(dshRoot, false)
    return out
  })

  console.log(
    JSON.stringify(
      {
        ok: true,
        action: 'install',
        plugin: PLUGIN_ID,
        pluginDestDir,
        dshSkillDestDir,
        antigravitySkillPath,
        embeddedRuntimeReady: hasEmbeddedRuntime,
        profiles: profileResults,
      },
      null,
      2,
    ),
  )
}

runInstaller().catch((err) => {
  console.error('[DSH_QUOTATION_GENERATOR_INSTALL_FAILED]', err)
  process.exit(1)
})
