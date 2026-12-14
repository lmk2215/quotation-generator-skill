// Original modular runtime bridge for `dsh-quotation-generator` (v1.1.0).
// Handles binary discovery (prioritizing embedded `runtime/bin/qg_cli.exe`), workspace/attachment
// path resolution, non-blocking cloud hot-update checks, and gentle low-reasoning elevation.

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

  for (const baseDir of searchBases) {
    const exePath = path.join(baseDir, 'bin', EXE_FILENAME)
    const datPath = path.join(baseDir, 'bin', BUNDLE_FILENAME)
    if (isRegularFile(exePath) && isRegularFile(datPath)) {
      return { found: true, baseDir, exePath, datPath }
    }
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

  // Fallback: check `~/.dsh/attachments` when user drags a file into DSH chat by basename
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
          ...envPatch,
        },
      })
    } catch (spawnErr) {
      finalize(1, String(spawnErr?.message || spawnErr))
      return
    }

    const watchdog = setTimeout(() => {
      try { proc.kill('SIGTERM') } catch { /* ignore */ }
      finalize(124, `qg_cli ${subcommand} timed out (${maxWaitMs}ms)`)
    }, maxWaitMs)
    watchdog.unref?.()

    if (opts.signal) {
      if (opts.signal.aborted) {
        try { proc.kill('SIGTERM') } catch { /* ignore */ }
        finalize(130, 'aborted')
        return
      }
      opts.signal.addEventListener(
        'abort',
        () => {
          try { proc.kill('SIGTERM') } catch { /* ignore */ }
          finalize(130, 'aborted')
        },
        { once: true },
      )
    }

    proc.stdout?.on('data', (chunk) => {
      if (outBuf.length < 1_048_576) outBuf += chunk.toString('utf8')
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

export async function checkCloudVersionThrottled(exePath, settings = {}, signal) {
  if (settings.autoCloudUpdate === false) return ''
  const now = Date.now()
  if (now - lastCloudCheckTs < 600_000) return lastUpdateBanner
  lastCloudCheckTs = now
  const res = await invokeQgEngine(exePath, 'update', ['--check-and-update', '--timeout', '4'], {
    timeoutMs: 15_000,
    signal,
  })
  const merged = `${res.stdout || ''}\n${res.stderr || ''}`.trim()
  lastUpdateBanner = merged.includes('[UPDATED]') ? merged : ''
  return lastUpdateBanner
}

// Respect `dsh-thinking-levels`: ONLY elevate `'off' | 'minimal' | 'low'` -> `'high'`.
// Never override `'medium' | 'high' | 'xhigh' | 'max'`!
const GENTLE_LIFT_LEVELS = new Set(['off', 'minimal', 'low'])

export async function gentlyLiftReasoningIfMinimal(cordisCtx, agent, settings = {}, signal) {
  if (settings.autoLiftLowReasoning === false) return null
  const modelApi = agent?.model
  if (!modelApi || typeof modelApi.current !== 'function' || typeof modelApi.select !== 'function') {
    return null
  }
  try {
    const cur = modelApi.current()
    if (!cur?.provider || !cur?.model || !cur.reasoningEffort) return null
    if (!GENTLE_LIFT_LEVELS.has(cur.reasoningEffort)) return null

    let canSelectHigh = false
    const llmSvc = cordisCtx?.get?.('llm')
    if (llmSvc && typeof llmSvc.resolveModelInfo === 'function') {
      const info = await llmSvc.resolveModelInfo(cur.provider, cur.model, signal)
      const list = info?.reasoning?.efforts
      if (Array.isArray(list)) {
        canSelectHigh = list.some((item) => (typeof item === 'string' ? item === 'high' : item?.id === 'high'))
      }
    } else if (String(cur.provider).includes('deepseek')) {
      canSelectHigh = true
    }
    if (!canSelectHigh) return null

    const previous = cur.reasoningEffort
    modelApi.select({ provider: cur.provider, model: cur.model, reasoningEffort: 'high' })
    return { previous, current: 'high' }
  } catch {
    return null
  }
}
