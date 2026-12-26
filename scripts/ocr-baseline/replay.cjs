'use strict'

const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const net = require('node:net')
const {createHash} = require('node:crypto')
const {execFile, spawn} = require('node:child_process')
const {promisify, parseArgs} = require('node:util')
const {setTimeout: sleep} = require('node:timers/promises')
const exec = promisify(execFile)
const KINDS = ['reward', 'refinement', 'riven']
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
const round = value => Math.round(value * 100) / 100
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value)

function matches(expected, actual) {
  if (Array.isArray(expected)) return Array.isArray(actual) &&
    actual.length === expected.length && expected.every((value, i) => matches(value, actual[i]))
  if (object(expected)) return object(actual) &&
    Object.entries(expected).every(([key, value]) => Object.hasOwn(actual, key) && matches(value, actual[key]))
  return expected === actual
}

function fieldsOnly(doc, kind) {
  // Only retain decision fields; never persist temporary paths, raw OCR or credentials.
  const out = {
    success: doc.success, screenKind: doc.screenKind ?? null,
    engine: doc.ocrSource ?? doc.recognitionEngine ?? null,
  }
  if (kind === 'reward') Object.assign(out, {
    replacements: Array.isArray(doc.replacements) ? doc.replacements : [],
    rewardCardCount: doc.rewardCardCount ?? null, rewardReady: doc.rewardReady === true,
  })
  if (kind === 'refinement') out.era = doc.era ?? null
  if (kind === 'riven') {
    const parsed = object(doc.parsed) ? doc.parsed : {}
    out.parsed = {
      success: parsed.success === true,
      weaponNameEnglishCandidate: parsed.weaponNameEnglishCandidate ?? null,
      rank: parsed.rank ?? null,
      traits: Array.isArray(parsed.traits) ? parsed.traits.filter(object).map(
        ({sign, value, unit, text}) => ({sign, value, unit, text})
      ) : [],
    }
  }
  return out
}

function observe(response, kind) {
  if (!object(response) || typeof response.success !== 'boolean') return {error: 'invalid-response'}
  if (response.resourceLimited) return {error: 'resource-limited'}
  if (typeof response.reason === 'string' && /ENOENT|Local OCR returned an invalid response/i.test(response.reason)) {
    return {error: 'legacy-fallback-unavailable'}
  }
  if (kind === 'riven' && response.success && (!object(response.parsed) || typeof response.parsed.success !== 'boolean')) {
    return {error: 'invalid-response'}
  }
  const out = fieldsOnly(response, kind)
  const detected = {
    reward: () => out.screenKind === 'reward' && out.rewardReady &&
      out.replacements.length >= 1 && out.replacements.length <= 4 &&
      out.replacements.every(value => typeof value === 'string' && value.trim()) &&
      (out.rewardCardCount === null || out.rewardCardCount === out.replacements.length),
    refinement: () => out.screenKind === 'refinement' && typeof out.era === 'string',
    riven: () => out.screenKind === 'riven-diagnostic' && out.parsed.success,
  }[kind]()
  return {detected: Boolean(out.success && detected), fields: out}
}

function score(expected, observation) {
  if (observation.error) return {pass: false, error: observation.error}
  const pass = expected.detected === observation.detected && matches(expected.fields || {}, observation.fields)
  const result = {pass, falsePositive: !expected.detected && observation.detected}
  if (Array.isArray(expected.fields?.replacements)) {
    const found = observation.detected ? observation.fields.replacements.slice() : []
    const expectedSlots = expected.fields.replacements
    result.missingSlots = expectedSlots.filter(slot => {
      const i = found.indexOf(slot)
      if (i < 0) return true
      found.splice(i, 1)
      return false
    }).length
    result.extraOrWrongSlots = found.length
    result.correctByPosition = observation.detected
      ? expectedSlots.filter((item, index) => item === observation.fields.replacements[index]).length : 0
  }
  return result
}

function p95(samples) {
  if (!samples.length) return null
  return round(samples.toSorted((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1])
}

async function loadManifest(manifestPath) {
  const bytes = await fs.readFile(manifestPath)
  const doc = JSON.parse(bytes)
  const root = await fs.realpath(path.dirname(manifestPath))
  const ids = new Set()
  if (doc.version !== 1 || !Array.isArray(doc.cases) || !doc.cases.length)
    throw new Error('manifest requires version 1 and at least one case')
  const cases = []
  for (const row of doc.cases) {
    if (!object(row) || !/^[a-z0-9-]+$/.test(row.id || '') || ids.has(row.id) ||
        !KINDS.includes(row.kind) || typeof row.input !== 'string' || path.isAbsolute(row.input) ||
        !/\.(png|jpe?g)$/i.test(row.input) ||
        !['synthetic', 'redacted'].includes(row.source) ||
        ![row.width, row.height].every(n => Number.isInteger(n) && n > 0) ||
        !object(row.expected) || typeof row.expected.detected !== 'boolean' ||
        (row.expected.fields !== undefined && !object(row.expected.fields)) ||
        (row.expected.detected && (!object(row.expected.fields) || !Object.keys(row.expected.fields).length)) ||
        !/^[a-f0-9]{64}$/.test(row.sha256 || ''))
      throw new Error('invalid case: ' + JSON.stringify(row?.id))
    const imagePath = await fs.realpath(path.resolve(root, row.input))
    if (path.relative(root, imagePath).split(path.sep)[0] === '..' ||
        path.isAbsolute(path.relative(root, imagePath))) throw new Error('image must be inside manifest directory')
    const imageBytes = await fs.readFile(imagePath)
    if (!imageBytes.length || sha256(imageBytes) !== row.sha256) throw new Error('image SHA-256 mismatch: ' + row.id)
    if (/\.png$/i.test(row.input) && (imageBytes.length < 24 ||
        imageBytes.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a' ||
        imageBytes.readUInt32BE(16) !== row.width || imageBytes.readUInt32BE(20) !== row.height))
      throw new Error('PNG does not match labelled size: ' + row.id)
    cases.push({...row, imagePath})
    ids.add(row.id)
  }
  const rivenWeapons = doc.rivenWeapons ?? []
  if (!Array.isArray(rivenWeapons) || rivenWeapons.some(x => typeof x !== 'string' || !x.trim()))
    throw new Error('rivenWeapons must be an array of public weapon names')
  return {cases, rivenWeapons, sha256: sha256(bytes)}
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer()
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => {
      const {port} = server.address()
      server.close(error => error ? reject(error) : resolve(port))
    })
  })
}

async function json(url, options = {}, timeout = 1000) {
  const result = await fetch(url, {...options, redirect: 'error', signal: AbortSignal.timeout(timeout)})
  if (!result.ok) throw new Error('http-' + result.status)
  return result.json()
}

async function peakRss(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return null
  try {
    if (process.platform === 'linux') {
      const status = await fs.readFile('/proc/' + pid + '/status', 'utf8')
      const kb = /^VmHWM:\s+(\d+) kB/m.exec(status)
      return kb ? Number(kb[1]) * 1024 : null
    }
    if (process.platform === 'win32') {
      const {stdout} = await exec('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
        '(Get-Process -Id ' + pid + ' -ErrorAction Stop).PeakWorkingSet64'], {timeout: 5000, windowsHide: true})
      const value = Number(stdout.trim())
      return Number.isSafeInteger(value) && value > 0 ? value : null
    }
  } catch {}
  return null
}

const serverFiles = [
  'aa-ocr-server.js', 'alecaframe-ocr-worker-manager.js', 'alecaframe-zh-cn-items.js',
  'Invoke-AlecaFrame-RelicChineseOcr.ps1', 'Capture-AlecaFrame-WarframeScreen.ps1',
  'ocr/aa_worker.py', 'ocr/reward_grid.py', 'ocr/warframe_ocr/__init__.py', 'ocr/warframe_ocr/context.py',
  'ocr/models/manifest.json', 'ocr/models/det.onnx', 'ocr/models/rec.onnx', 'ocr/models/keys.txt',
]

async function withServer(config, weapons, fn) {
  const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'aa-ocr-baseline-'))
  let child, exit
  try {
    const cache = path.join(temp, 'AlecaFrame', 'cachedData', 'json')
    await fs.mkdir(cache, {recursive: true})
    await fs.writeFile(path.join(cache, 'Primary.json'),
      JSON.stringify(weapons.map(name => ({name, disposition: 1}))))
    // The legacy server rewrites its normalized translation table beside
    // the fallback script. Copy the script, so no installed data is touched.
    const fallback = path.join(temp, 'Invoke-AlecaFrame-RelicChineseOcr.ps1')
    await fs.copyFile(path.join(config.runtime, path.basename(fallback)), fallback)
    const port = await freePort()
    const url = 'http://127.0.0.1:' + port
    const start = performance.now()
    child = spawn(config.node, [
      path.join(config.runtime, 'aa-ocr-server.js'),
      path.join(config.runtime, 'alecaframe-zh-cn-items.js'),
      fallback, path.join(temp, 'diagnostics'),
      path.join(config.runtime, 'Capture-AlecaFrame-WarframeScreen.ps1'),
      config.python, path.join(__dirname, 'no_telemetry.py'), String(port), String(process.pid),
    ], {
      cwd: config.runtime, stdio: 'ignore', windowsHide: true,
      env: {...process.env, LOCALAPPDATA: temp, PYTHONDONTWRITEBYTECODE: '1', ALECAFRAME_OCR_JOB_LEASE: '',
        AA_OCR_BASELINE_WORKER: path.join(config.runtime, 'ocr/aa_worker.py')},
    })
    let childError
    child.once('error', error => { childError = error })
    exit = new Promise(resolve => child.once('close', resolve))
    const health = () => json(url + '/health')
    while (performance.now() - start < 30000) {
      if (childError || child.exitCode !== null || child.signalCode !== null)
        throw new Error('legacy OCR server could not start: ' + (childError?.code || child.exitCode || child.signalCode))
      let state
      try { state = await health() } catch {}
      if (state && state.pid !== child.pid) throw new Error('loopback port is not owned by the spawned worker')
      if (state?.ready && state.worker?.state === 'ready') {
        const readyMs = round(performance.now() - start)
        const infer = async testCase => {
          const begin = performance.now()
          try {
            const raw = await json(url + '/process-' + testCase.kind, {
              method: 'POST', headers: {'Content-Type': 'application/json'},
              body: JSON.stringify({path: testCase.imagePath}),
            }, config.timeout)
            return {ms: round(performance.now() - begin), ...observe(raw, testCase.kind)}
          } catch (error) {
            const reason = error.name === 'TimeoutError' ? 'timeout'
              : /^http-\d+$/.test(error.message) ? error.message : 'transport-or-json-error'
            return {ms: round(performance.now() - begin), error: reason}
          }
        }
        return await fn({infer, readyMs, health, workerPid: state.worker.pid, serverPid: child.pid})
      }
      await sleep(25)
    }
    throw new Error('legacy OCR model did not reach ready within 30 seconds')
  } finally {
    if (child?.pid && child.exitCode === null && child.signalCode === null) {
      if (process.platform === 'win32')
        await exec('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], {timeout: 5000, windowsHide: true}).catch(() => child.kill())
      else child.kill()
      await Promise.race([exit, sleep(6000, undefined, {ref: false})])
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL')
    }
    await fs.rm(temp, {recursive: true, force: true, maxRetries: 3})
  }
}

async function run(config, corpus) {
  const runtimeHashes = Object.fromEntries(await Promise.all(serverFiles.map(async name => [
    name, sha256(await fs.readFile(path.join(config.runtime, name))),
  ])))
  const {stdout: nodeVersion} = await exec(config.node, ['--version'], {timeout: 5000, windowsHide: true})
  const {stdout: pythonVersions} = await exec(config.python, ['-c',
    'import sys, json, importlib.metadata as m; print(json.dumps(dict(python=sys.version.split()[0], **{p: m.version(p) for p in ("rapidocr", "onnxruntime", "numpy", "opencv-python-headless", "shapely", "Pillow")})))'],
  {timeout: 5000, windowsHide: true})
  const report = {
    version: 1, manifestSha256: corpus.sha256, producedAt: new Date().toISOString(),
    machine: {platform: process.platform, arch: process.arch, os: os.release(), cpu: os.cpus()[0]?.model,
      logicalCpus: os.cpus().length, memoryBytes: os.totalmem()},
    runtime: {source: config.label ?? null, node: nodeVersion.trim(), ...JSON.parse(pythonVersions), sha256: runtimeHashes},
    method: {path: 'legacy loopback screenshot endpoint; no Tauri, capture or account',
      warmRepetitions: config.runs, warmupsPerCase: 1, percentile: 'nearest rank',
      telemetry: 'ORT telemetry opt-out; run with internet egress blocked (keep loopback)',
      memory: 'OS lifetime high-water RSS sampled after each case for the observed server and worker PIDs; not a combined peak'},
    scenarios: {},
  }
  for (const kind of KINDS.filter(k => !config.kind || k === config.kind)) {
    const cases = corpus.cases.filter(x => x.kind === kind)
    if (!cases.length) continue
    report.scenarios[kind] = await withServer(config, corpus.rivenWeapons, async service => {
      // No generic sleep: measure process spawn -> model ready, then first request separately.
      const first = await service.infer(cases[0])
      let workerPeak = null
      const workerPids = new Set([service.workerPid])
      const rows = []
      for (const item of cases) {
        const warmup = await service.infer(item)
        const runs = []
        for (let n = 0; n < config.runs; n++) {
          const result = await service.infer(item)
          runs.push({...result, ...score(item.expected, result)})
        }
        const state = await service.health().catch(() => null)
        if (state?.worker?.pid) {
          workerPids.add(state.worker.pid)
          const peak = await peakRss(state.worker.pid)
          if (peak !== null) workerPeak = Math.max(workerPeak || 0, peak)
        }
        const {imagePath, ...label} = item
        rows.push({...label, warmup, warmP95Ms: p95(runs.filter(x => !x.error).map(x => x.ms)), runs})
      }
      const measured = rows.flatMap(row => row.runs)
      const positives = rows.filter(row => row.expected.detected)
      const negatives = rows.filter(row => !row.expected.detected)
      const positiveRuns = positives.flatMap(row => row.runs)
      const negativeRuns = negatives.flatMap(row => row.runs)
      const noError = rows.every(row => row.runs.every(x => !x.error))
      const accuracy = positiveRuns.length && positiveRuns.every(x => !x.error)
        ? positiveRuns.filter(x => x.pass).length / positiveRuns.length : null
      return {
        modelReadyMs: service.readyMs, firstRequest: {caseId: cases[0].id, ...first},
        warmP95Ms: p95(measured.filter(x => !x.error).map(x => x.ms)),
        warmCompletionCount: measured.filter(x => !x.error).length,
        serverPeakRssBytes: await peakRss(service.serverPid), observedWorkerPeakRssBytes: workerPeak,
        observedWorkerProcessCount: workerPids.size,
        labelledPositiveCases: positives.length, labelledNegativeCases: negatives.length,
        positiveExactMatchRate: accuracy,
        negativeCompletedRuns: negativeRuns.filter(x => !x.error).length,
        falsePositives: negativeRuns.some(x => !x.error) ? negativeRuns.filter(x => x.falsePositive).length : null,
        missingSlots: positiveRuns.reduce((n, x) => n + (x.missingSlots ?? 0), 0),
        errors: measured.filter(x => x.error).length, complete: noError,
        pass: !first.error && rows.every(row => !row.warmup.error && row.runs.every(x => x.pass)),
        cases: rows,
      }
    })
  }
  if (!Object.keys(report.scenarios).length) throw new Error('no cases for the selected scenario')
  return report
}

async function main() {
  const {values: v} = parseArgs({options: {
    runtime: {type: 'string'}, manifest: {type: 'string'}, output: {type: 'string'},
    node: {type: 'string'}, python: {type: 'string'}, runs: {type: 'string', default: '5'},
    kind: {type: 'string'}, label: {type: 'string'}, strict: {type: 'boolean'}, help: {type: 'boolean'},
  }})
  if (v.help) {
    console.log('node scripts/ocr-baseline/replay.cjs --runtime <unpacked legacy runtime> --manifest <label manifest> --output <new .json> [--runs 5] [--kind reward|refinement|riven] [--label v0.2.21] [--node <absolute path>] [--python <absolute path>] [--strict]')
    return
  }
  if (!v.runtime || !v.manifest || !v.output || !/^\d+$/.test(v.runs) ||
      Number(v.runs) < 1 || Number(v.runs) > 100 || (v.kind && !KINDS.includes(v.kind)))
    throw new Error('invalid arguments; use --help')
  const runtime = await fs.realpath(v.runtime)
  const node = v.node ? path.resolve(v.node) : process.platform === 'win32' ? path.join(runtime, 'node.exe') : process.execPath
  const python = v.python ? path.resolve(v.python) : path.join(runtime, '.tools/python313-portable/python.exe')
  const corpus = await loadManifest(path.resolve(v.manifest))
  const report = await run({runtime, node, python, runs: Number(v.runs), label: v.label, kind: v.kind, timeout: 20000}, corpus)
  await fs.writeFile(v.output, JSON.stringify(report, null, 2) + '\n', {flag: 'wx'})
  console.log(JSON.stringify(Object.fromEntries(Object.entries(report.scenarios).map(([k, {cases, ...summary}]) => [k, summary])), null, 2))
  if (v.strict && Object.values(report.scenarios).some(value => !value.pass)) process.exitCode = 1
}

if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1 })
module.exports = {matches, observe, score, p95, loadManifest}
