// Original modular runtime bridge for `dsh-quotation-generator` (v1.3.0).
// Handles binary discovery (prioritizing embedded `runtime/bin/qg_cli.exe`), workspace/attachment
// path resolution, and non-blocking cloud hot-update checks while strictly respecting user model settings.

import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const MODULE_DIR = path.dirname(fileURLToPath(import.meta.url))
export const PLUGIN_ROOT = path.resolve(MODULE_DIR, '..')
export const PLUGIN_ID = 'dsh-quotation-generator'
const EXE_FILENAME = process.platform === 'win32' ? 'qg_cli.exe' : 'qg_cli'
const BUNDLE_FILENAME = 'qg_bundle.dat'

export function resolveUserHome() {
  return process.env.USERPROFILE || process.env.HOME || os.homedir()
}

export function isRegularFile(targetPath) {
  try {
    return Boolean(targetPath) && fs.statSync(targetPath).isFile()
  } catch {
    return false
  }
}

export function isDirectory(targetPath) {
  try {
    return Boolean(targetPath) && fs.statSync(targetPath).isDirectory()
  } catch {
    return false
  }
}

export function locateQuotationEngine(options = {}) {
  const home = resolveUserHome()
  const searchBases = [
    typeof options.runtimeDir === 'string' ? options.runtimeDir.trim() : '',
    process.env.QUOTATION_GENERATOR_SKILL_DIR || '',
    path.join(PLUGIN_ROOT, 'runtime'),
    path.join(home, '.dsh', 'skills', 'quotation-generator'),
    path.join(home, '.gemini', 'config', 'skills', 'quotation-generator'),
    path.resolve(PLUGIN_ROOT, '..', '..', 'quotation-generator'),
    path.resolve(PLUGIN_ROOT, '..', 'quotation-generator'),
  ].filter(Boolean)

  let repairOnlyCandidate = null
  for (const baseDir of searchBases) {
    const exePath = path.join(baseDir, 'bin', EXE_FILENAME)
    const datPath = path.join(baseDir, 'bin', BUNDLE_FILENAME)
    if (isRegularFile(exePath) && isRegularFile(datPath)) {
      return { found: true, needsRepair: false, baseDir, exePath, datPath }
    }
    if (!repairOnlyCandidate && isRegularFile(exePath)) {
      repairOnlyCandidate = { found: true, needsRepair: true, baseDir, exePath, datPath }
    }
  }
  if (repairOnlyCandidate) {
    return repairOnlyCandidate
  }

  return {
    found: false,
    exePath: null,
    datPath: null,
    searched: searchBases,
  }
}

export function detectWorkspaceDir(execCtx) {
  const candidates = [
    execCtx?.cwd,
    execCtx?.workdir,
    execCtx?.agent?.cwd,
    execCtx?.agent?.session?.header?.cwd,
    execCtx?.agent?.session?.cwd,
    process.cwd(),
  ]
  for (const cand of candidates) {
    if (typeof cand === 'string' && cand.trim() && isDirectory(cand.trim())) {
      return path.resolve(cand.trim())
    }
  }
  return process.cwd()
}

function stripFileUriPrefix(rawInput) {
  const trimmed = String(rawInput || '').trim()
  if (!/^file:\/\//i.test(trimmed)) return trimmed
  try {
    return fileURLToPath(trimmed)
  } catch {
    return trimmed.replace(/^file:\/\/\/?/i, '')
  }
}

export function resolveInputFilePath(execCtx, rawPath) {
  const cleaned = stripFileUriPrefix(rawPath)
  if (!cleaned) return ''
  const workspaceDir = detectWorkspaceDir(execCtx)
  const directResolved = path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workspaceDir, cleaned)
  if (isRegularFile(directResolved)) return directResolved

  // Only fallback to `~/.dsh/attachments` when user provided a bare basename (no directory separators / not absolute), preventing cross-customer attachment mix-up (RT-11)!
  const hasExplicitDir = path.isAbsolute(cleaned) || cleaned.includes('/') || cleaned.includes('\\')
  if (hasExplicitDir) return directResolved
  const attachDir = path.join(resolveUserHome(), '.dsh', 'attachments')
  if (isDirectory(attachDir)) {
    const baseName = path.basename(cleaned)
    const exactAttach = path.join(attachDir, baseName)
    if (isRegularFile(exactAttach)) return exactAttach

    try {
      const lowerTarget = baseName.toLowerCase()
      let newestMatch = ''
      let newestMtime = -1
      for (const ent of fs.readdirSync(attachDir, { withFileTypes: true })) {
        if (!ent.isFile()) continue
        const nLow = ent.name.toLowerCase()
        if (nLow === lowerTarget || nLow.endsWith(`_${lowerTarget}`) || nLow.endsWith(`-${lowerTarget}`)) {
          const fullP = path.join(attachDir, ent.name)
          const mt = fs.statSync(fullP).mtimeMs
          if (mt > newestMtime) {
            newestMtime = mt
            newestMatch = fullP
          }
        }
      }
      if (newestMatch) return newestMatch
    } catch {
      // Ignore attachment scan errors and return directResolved so caller reports clean path error
    }
  }
  return directResolved
}

export function resolveOutputDirectory(execCtx, rawOutDir, defaultRel = './quote_out') {
  const workspaceDir = detectWorkspaceDir(execCtx)
  const cleaned = stripFileUriPrefix(rawOutDir) || defaultRel
  return path.isAbsolute(cleaned) ? path.normalize(cleaned) : path.resolve(workspaceDir, cleaned)
}

export function invokeQgEngine(exePath, subcommand, cliArgs = [], opts = {}) {
  const workDir = opts.cwd && isDirectory(opts.cwd) ? opts.cwd : process.cwd()
  const maxWaitMs = Number.isFinite(opts.timeoutMs) ? opts.timeoutMs : 120_000
  const envPatch = opts.env || {}

  return new Promise((resolve) => {
    const t0 = Date.now()
    let outBuf = ''
    let errBuf = ''
    let done = false

    const finalize = (exitCode, extraErr = '') => {
      if (done) return
      done = true
      clearTimeout(watchdog)
      const mergedErr = extraErr ? (errBuf ? `${errBuf}\n${extraErr}` : extraErr) : errBuf
      resolve({
        exitCode: typeof exitCode === 'number' ? exitCode : 1,
        stdout: outBuf,
        stderr: mergedErr,
        elapsedMs: Date.now() - t0,
      })
    }

    let proc
    try {
      proc = spawn(exePath, [subcommand, ...cliArgs], {
        cwd: workDir,
        windowsHide: true,
        env: {
          ...process.env,
          PYTHONDONTWRITEBYTECODE: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
          DSH_PLUGIN_HOST_ACTIVE: '1',
          DSH_PLUGIN_ID: 'dsh-quotation-generator',
          ...envPatch,
        },
      })
    } catch (spawnErr) {
      finalize(1, String(spawnErr?.message || spawnErr))
      return
    }

    const killProcTree = () => {
      try {
        if (process.platform === 'win32' && proc?.pid) {
          const tk = spawn('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' })
          tk.unref?.()
        }
      } catch { /* ignore */ }
      try { proc.kill('SIGTERM') } catch { /* ignore */ }
    }

    const watchdog = setTimeout(() => {
      killProcTree()
      finalize(124, `qg_cli ${subcommand} timed out (${maxWaitMs}ms)`)
    }, maxWaitMs)
    watchdog.unref?.()

    if (opts.signal) {
      if (opts.signal.aborted) {
        killProcTree()
        finalize(130, 'aborted')
        return
      }
      opts.signal.addEventListener(
        'abort',
        () => {
          killProcTree()
          finalize(130, 'aborted')
        },
        { once: true },
      )
    }

    const MAX_STDOUT_CHARS = 32 * 1024 * 1024
    let stdoutTruncated = false
    proc.stdout?.on('data', (chunk) => {
      if (outBuf.length < MAX_STDOUT_CHARS) {
        outBuf += chunk.toString('utf8')
      } else if (!stdoutTruncated) {
        stdoutTruncated = true
        errBuf += '\n[STDOUT_LIMIT_EXCEEDED] 输出超过 32MB 上限已被截断'
      }
    })
    proc.stderr?.on('data', (chunk) => {
      if (errBuf.length < 262_144) errBuf += chunk.toString('utf8')
    })
    proc.on('error', (err) => finalize(1, String(err?.message || err)))
    proc.on('close', (code) => finalize(code ?? 0))
  })
}

let lastCloudCheckTs = 0
let lastUpdateBanner = ''

export async function ensureQgBundleReady(exePath, signal) {
  const datPath = path.join(path.dirname(exePath), BUNDLE_FILENAME)
  if (isRegularFile(datPath)) {
    return { ok: true, repaired: false, banner: '' }
  }
  const res = await invokeQgEngine(exePath, 'update', ['--repair'], {
    timeoutMs: 35_000,
    signal,
  })
  const merged = `${res.stdout || ''}\n${res.stderr || ''}`.trim()
  if (res.exitCode !== 0 || !isRegularFile(datPath)) {
    return {
      ok: false,
      repaired: false,
      exitCode: res.exitCode,
      error: `❌ 智能报价核心数据包 (${BUNDLE_FILENAME}) 缺失且自动自愈失败 (exit=${res.exitCode}):\n${merged || '未恢复目标数据包，请检查网络或重新安装插件。'}`,
    }
  }
  return { ok: true, repaired: true, banner: merged }
}

export async function checkCloudVersionThrottled(exePath, settings = {}, signal) {
  const datPath = path.join(path.dirname(exePath), BUNDLE_FILENAME)
  const needsRepair = !isRegularFile(datPath)
  if (needsRepair) {
    const rep = await ensureQgBundleReady(exePath, signal)
    if (!rep.ok) {
      throw new Error(rep.error)
    }
    lastUpdateBanner = rep.banner || '[NATIVE_REPAIRED]'
    return lastUpdateBanner
  }
  if (settings.autoCloudUpdate === false) return ''
  const now = Date.now()
  if (now - lastCloudCheckTs < 600_000) return lastUpdateBanner
  lastCloudCheckTs = now
  const res = await invokeQgEngine(exePath, 'update', ['--check-and-update', '--timeout', '4'], {
    timeoutMs: 15_000,
    signal,
  })
  const merged = `${res.stdout || ''}\n${res.stderr || ''}`.trim()
  lastUpdateBanner = (merged.includes('[DSH_RESTART_REQUIRED]') || merged.includes('[UPDATED]') || merged.includes('NATIVE_REPAIRED')) ? merged : ''
  return lastUpdateBanner
}
