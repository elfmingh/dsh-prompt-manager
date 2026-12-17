import test from 'node:test'
import assert from 'node:assert/strict'
import { applyKnownVariables } from '../index.js'
import { createHarness, fixture } from './harness.mjs'

async function withHarness(fn) {
  const harness = await createHarness()
  try {
    return await fn(harness)
  } finally {
    harness.cleanup()
  }
}

test('applyKnownVariables: 替换已知变量，保留未知与畸形引用', () => {
  const vars = { model: 'deepseek-flash', provider: 'deepseek', empty_undef: undefined, num: 42 }
  assert.equal(
    applyKnownVariables('powered by {{model}} via {{provider}}', vars),
    'powered by deepseek-flash via deepseek',
  )
  assert.equal(applyKnownVariables('{{unknown}}', vars), '{{unknown}}')
  assert.equal(applyKnownVariables('{{Model}}', vars), '{{Model}}')
  assert.equal(applyKnownVariables('{{ model }}', vars), '{{ model }}')
  assert.equal(applyKnownVariables('{{}}', vars), '{{}}')
  assert.equal(applyKnownVariables('{{model}', vars), '{{model}')
  assert.equal(applyKnownVariables('{{empty_undef}} {{num}}', vars), '{{empty_undef}} {{num}}')
})

test('applyKnownVariables: 替换值再含 {{...}} 时不做二次扫描', () => {
  const vars = { model: 'x-{{provider}}-y', provider: 'deepseek' }
  assert.equal(applyKnownVariables('{{model}}', vars), 'x-{{provider}}-y')
})

test('applyKnownVariables: variables 缺失或文本不含花括号时原样返回', () => {
  assert.equal(applyKnownVariables('plain text', { model: 'm' }), 'plain text')
  assert.equal(applyKnownVariables('{{model}}', undefined), '{{model}}')
  assert.equal(applyKnownVariables('{{model}}', null), '{{model}}')
})

test('集成: replace 内置段落与 context 时软替换已知变量并保留未知变量', () => withHarness(async (harness) => {
  await harness.callTool({ action: 'override.toggle', enabled: true })
  await harness.callTool({
    action: 'override.set',
    layer: 'section',
    name: 'harness:identity',
    mode: 'replace',
    text: 'Model={{model}}, Unknown={{foo}}, Bad={{Model}}',
  })
  await harness.callTool({
    action: 'override.set',
    layer: 'context',
    name: 'app:web-surface',
    mode: 'replace',
    text: 'Provider={{provider}}, Keep={{bar}}',
  })
  const agent = harness.createAgent('s-soft-1')
  const base = fixture()
  base.variables = { model: 'deepseek-flash', provider: 'deepseek' }
  const result = await agent.assemble(base)

  const identity = result.sections.find((s) => s.name === 'harness:identity')
  assert.equal(identity.text, 'Model=deepseek-flash, Unknown={{foo}}, Bad={{Model}}')
  assert.equal(identity.interpolate, false)

  const webCtx = result.contexts.find((c) => c.name === 'app:web-surface')
  assert.equal(webCtx.text, 'Provider=deepseek, Keep={{bar}}')
  assert.equal(webCtx.interpolate, false)
}))

test('集成: 无覆盖规则与动态条目时，静态库条目仍会软替换（不误走早退分支）', () => withHarness(async (harness) => {
  const agent = harness.createAgent('s-soft-static')
  const base = fixture()
  base.sections.push({
    name: 'prompt-manager:lib-entry',
    text: 'Static {{model}} and {{unknown}}',
    interpolate: false,
  })
  base.variables = { model: 'deepseek-flash' }

  const result = await agent.assemble(base)
  const lib = result.sections.find((s) => s.name === 'prompt-manager:lib-entry')
  assert.equal(lib.text, 'Static deepseek-flash and {{unknown}}')
  assert.equal(lib.interpolate, false)
}))

test('集成: 动态临时条目及其 replace 同样支持软替换', () => withHarness(async (harness) => {
  const agent = harness.createAgent('s-soft-dyn')
  await harness.callTool({
    action: 'temp.add',
    sessionId: 's-soft-dyn',
    id: 't1',
    title: 't1',
    text: 'Temp {{model}} / {{nope}}',
  })
  const base = fixture()
  base.variables = { model: 'deepseek-flash' }

  const result = await agent.assemble(base)
  const temp = result.sections.find((s) => s.name === 'prompt-manager:temporary:t1')
  assert.equal(temp.text, 'Temp deepseek-flash / {{nope}}')
  assert.equal(temp.interpolate, false)
}))
