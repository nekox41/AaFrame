'use strict'

const {test} = require('node:test')
const assert = require('node:assert/strict')
const {createHash} = require('node:crypto')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const {matches, observe, score, p95, loadManifest} = require('../scripts/ocr-baseline/replay.cjs')

test('does not reorder or deduplicate reward slots and distinguishes omissions from swaps', () => {
  const expected = {detected: true, fields: {replacements: ['A', 'B', 'A']}}
  const doc = {success: true, rewardReady: true, screenKind: 'reward', rewardCardCount: 3}
  assert.deepEqual(score(expected, observe({...doc, replacements: ['A', 'A', 'B']}, 'reward')), {
    pass: false, falsePositive: false, missingSlots: 0, extraOrWrongSlots: 0, correctByPosition: 1,
  })
  assert.deepEqual(score(expected, observe({...doc, rewardCardCount: 2, replacements: ['A', 'C']}, 'reward')), {
    pass: false, falsePositive: false, missingSlots: 2, extraOrWrongSlots: 1, correctByPosition: 1,
  })
  assert.equal(score(expected, observe({...doc, replacements: ['A', 'B', 'A']}, 'reward')).pass, true)
  assert.equal(observe({...doc, replacements: ['A', 'B']}, 'reward').detected, false)
  assert.equal(observe({...doc, replacements: ['A', ' ', 'B']}, 'reward').detected, false)
})

test('uses parsed.success for riven diagnostics rather than top-level HTTP worker success', () => {
  const doc = {success: true, screenKind: 'riven-diagnostic', sourcePath: '/private/input.png', rawText: 'private test text',
    parsed: {success: false, traits: []}}
  assert.equal(observe(doc, 'riven').detected, false)
  const sample = observe({...doc, parsed: {success: true, rank: 12,
    traits: [{sign: '-', value: 56.7, unit: '%', text: '伤害', raw: 'redundant raw'}]}}, 'riven')
  assert.equal(sample.detected, true)
  assert.equal(matches({parsed: {traits: [{sign: '-', value: 56.7}]}}, sample.fields), true)
  assert.equal(matches({parsed: {traits: [{sign: '+', value: 56.7}]}}, sample.fields), false)
  assert.equal(Object.hasOwn(sample.fields, 'sourcePath'), false)
  assert.equal(Object.hasOwn(sample.fields, 'rawText'), false)
  assert.equal(Object.hasOwn(sample.fields.parsed.traits[0], 'raw'), false)
})

test('does not count resource, fallback or malformed responses as negatives', () => {
  for (const response of [null, {success: false, resourceLimited: true},
    {success: false, reason: 'Local OCR returned an invalid response.'}]) {
    const observed = observe(response, 'refinement')
    assert.ok(observed.error)
    assert.equal(score({detected: false}, observed).pass, false)
  }
  const correctlyRejected = observe({success: false, reason: 'no screen'}, 'refinement')
  assert.equal(score({detected: false}, correctlyRejected).pass, true)
  const mistakenlyAccepted = observe({success: true, screenKind: 'refinement', era: 'Lith'}, 'refinement')
  assert.deepEqual(score({detected: false}, mistakenlyAccepted), {pass: false, falsePositive: true})
})

test('nearest-rank P95 handles small datasets, does not mutate samples', () => {
  const values = [5, 1, 2]
  assert.equal(p95(values), 5)
  assert.deepEqual(values, [5, 1, 2])
  assert.equal(p95(Array.from({length: 20}, (_, i) => i + 1)), 19)
  assert.equal(p95([]), null)
})

test('checks PNG dimensions, image fingerprint and manifest directory boundary', async t => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'aa-baseline-test-'))
  t.after(() => fs.rm(tmp, {recursive: true, force: true}))
  const img = Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex')
  await fs.writeFile(path.join(tmp, 'a.png'), img)
  await fs.mkdir(path.join(tmp, 'fixtures'))
  await fs.copyFile(path.join(tmp, 'a.png'), path.join(tmp, 'fixtures', 'a.png'))
  const manifest = path.join(tmp, 'fixtures', 'manifest.json')
  const row = {
    id: 'blank-reward', kind: 'reward', input: 'a.png', width: 1, height: 1, source: 'synthetic',
    sha256: createHash('sha256').update(img).digest('hex'), expected: {detected: false},
  }
  const write = changes => fs.writeFile(manifest, JSON.stringify({version: 1, cases: [{...row, ...changes}]}))
  await write({})
  assert.equal((await loadManifest(manifest)).cases[0].id, 'blank-reward')
  await write({width: 2})
  await assert.rejects(loadManifest(manifest), /labelled size/)
  await write({sha256: 'a'.repeat(64)})
  await assert.rejects(loadManifest(manifest), /SHA-256 mismatch/)
  await write({input: '../a.png'})
  await assert.rejects(loadManifest(manifest), /inside manifest directory/)
})
