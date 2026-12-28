// A stand-in for the Claude Code workflow runtime, for testing a workflow
// script's orchestration without starting a model. It gives the script the
// same globals (agent, parallel, pipeline, phase, log, args, budget, workflow)
// with the documented semantics, and applies the runtime's rules that a script
// can break: a literal `meta` first, no imports, no clock and no randomness.

import { readFileSync } from 'node:fs'
import vm from 'node:vm'

const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor

export function readScript(path) {
  const source = readFileSync(path, 'utf8')
  const head = 'export const meta = '
  if (!source.startsWith(head)) throw new Error('the script must begin with `export const meta = {`')
  let depth = 0
  let end = -1
  for (let i = head.length; i < source.length; i++) {
    if (source[i] === '{') depth++
    if (source[i] === '}' && --depth === 0) { end = i + 1; break }
  }
  if (end < 0) throw new Error('unterminated meta block')
  const literal = source.slice(head.length, end)
  // Evaluated with no globals: a variable, a call or a spread in meta throws.
  const meta = vm.runInNewContext('(' + literal + ')', Object.create(null))
  const body = source.slice(end)
  if (/\bimport\s*\(|^\s*import\s/m.test(body)) throw new Error('workflow scripts cannot load modules')
  return { source, meta, body }
}

const frozenMath = Object.create(Math, { random: { value() { throw new Error('Math.random() is unavailable in a workflow script') } } })
function FrozenDate(...a) {
  if (!new.target || a.length === 0) throw new Error('new Date() without arguments is unavailable in a workflow script')
  return new Date(...a)
}
FrozenDate.now = () => { throw new Error('Date.now() is unavailable in a workflow script') }
FrozenDate.UTC = Date.UTC
FrozenDate.parse = Date.parse

/**
 * Run a workflow script against `respond(call)`, which plays every agent:
 * return the agent's result, return null for a skipped agent, or throw for an
 * agent that failed. Resolves to { result, error, calls, logs, meta }.
 */
export async function runWorkflow(path, args, respond) {
  const { meta, body } = readScript(path)
  const calls = []
  const logs = []
  let active = 0
  let peak = 0
  const agent = async (prompt, opts = {}) => {
    if (typeof prompt !== 'string' || !prompt) throw new Error('agent() needs a prompt string')
    if (opts.model !== undefined && typeof opts.model !== 'string') throw new Error('agent() opts.model must be a string')
    if (opts.schema && (opts.schema.type !== 'object' || !opts.schema.properties)) throw new Error('agent() schema needs {type: "object", properties} at the root')
    if (opts.schema && JSON.stringify(opts.schema).length > 4096) throw new Error('agent() schema is over 4,096 characters')
    const call = { n: calls.length + 1, prompt, opts, label: opts.label || '', phase: opts.phase || '' }
    calls.push(call)
    active++
    peak = Math.max(peak, active)
    call.activeAtStart = active
    try {
      await new Promise(resolve => setImmediate(resolve))
      const value = await respond(call)
      return value === undefined ? null : value
    } finally {
      active--
      call.done = true
    }
  }
  const parallel = thunks => {
    if (!Array.isArray(thunks) || thunks.some(t => typeof t !== 'function')) {
      throw new Error('parallel() expects an array of functions, not promises. Wrap each call: () => agent(...)')
    }
    return Promise.all(thunks.map(t => Promise.resolve().then(t).catch(() => null)))
  }
  const pipeline = (items, ...stages) => {
    if (stages.some(s => typeof s !== 'function')) throw new Error('pipeline() stages must be functions')
    return Promise.all(items.map(async (item, index) => {
      let value = item
      try {
        for (const stage of stages) value = await stage(value, item, index)
        return value
      } catch {
        return null
      }
    }))
  }
  const budget = { total: null, spent: () => 0, remaining: () => Infinity }
  const workflow = async () => { throw new Error('workflow() is not available in this harness') }
  const fn = new AsyncFunction('agent', 'parallel', 'pipeline', 'phase', 'log', 'args', 'budget', 'workflow', 'Date', 'Math', '"use strict";\n' + body)
  let result
  let error = null
  try {
    result = await fn(agent, parallel, pipeline, () => {}, message => logs.push(String(message)), args, budget, workflow, FrozenDate, frozenMath)
  } catch (e) {
    error = e
  }
  return { result, error, calls, logs, meta, peak }
}
