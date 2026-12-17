/**
 * 工具提示词卸载：tool.list / tool.unload / tool.load。
 *
 * 真实装配里每个工具有一段 tool:<name> section，部分工具还有 tool:<name>:*
 * context（例如 tool:subagent:depth）。这里把它们塞进 fixture，验证模型能在
 * **自己的会话**里卸载/装回这些段落，而不影响别的会话或全局基线。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHarness, fixture } from './harness.mjs'

const names = (list) => list.map((item) => item.name)

function fixtureWithTools() {
  const base = fixture()
  return {
    ...base,
    sections: [
      ...base.sections,
      { name: 'tool:pwsh', text: 'exit code note' },
      { name: 'tool:read', text: 'read note' },
    ],
    contexts: [
      ...base.contexts,
      { name: 'tool:subagent:depth', text: 'depth note' },
    ],
  }
}

test('tool.unload 默认卸载调用者会话的工具提示词，立即生效', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const a = h.createAgent('session-a')
  const b = h.createAgent('session-b')
  // 先装配一轮，让面板/工具拿得到该会话的工具提示词清单。
  assert.equal(names((await a.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), true)
  assert.equal(names((await b.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), true)

  const message = await h.callTool({ action: 'tool.unload', name: 'pwsh' }, { agent: a.agent })
  assert.match(message, /session-a/)

  const store = h.readStore()
  assert.deepEqual(store.overrides.sessionSections['session-a'], { 'tool:pwsh': { mode: 'disable' } })
  assert.deepEqual(store.overrides.sections, {}, '不应写进全局基线')

  const aAfter = await a.assemble(fixtureWithTools())
  assert.equal(names(aAfter.sections).includes('tool:pwsh'), false, '本会话立即看不到')
  assert.equal(names(aAfter.sections).includes('tool:read'), true, '只卸载指定的那个')
  const bAfter = await b.assemble(fixtureWithTools())
  assert.equal(names(bAfter.sections).includes('tool:pwsh'), true, '其他会话不受影响')
})

test('tool.unload 指定工具时连它的 :depth context 一起卸载', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const a = h.createAgent('session-a')
  await a.assemble(fixtureWithTools())

  await h.callTool({ action: 'tool.unload', name: 'subagent' }, { agent: a.agent })

  const store = h.readStore()
  assert.deepEqual(store.overrides.sessionSections['session-a'], { 'tool:subagent': { mode: 'disable' } })
  assert.deepEqual(store.overrides.sessionContexts['session-a'], { 'tool:subagent:depth': { mode: 'disable' } })

  const after = await a.assemble(fixtureWithTools())
  assert.equal(names(after.contexts).includes('tool:subagent:depth'), false)
})

test('tool.load 把卸载掉的工具提示词装回本会话', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const a = h.createAgent('session-a')
  await a.assemble(fixtureWithTools())

  await h.callTool({ action: 'tool.unload', name: 'pwsh' }, { agent: a.agent })
  assert.equal(names((await a.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), false)

  const message = await h.callTool({ action: 'tool.load', name: 'pwsh' }, { agent: a.agent })
  assert.match(message, /session-a/)

  const store = h.readStore()
  assert.deepEqual(store.overrides.sessionSections, {}, '会话规则应被清掉')
  assert.equal(names((await a.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), true)
})

test('tool.unload 支持 * 一次卸载全部工具提示词', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const a = h.createAgent('session-a')
  await a.assemble(fixtureWithTools())

  await h.callTool({ action: 'tool.unload', name: '*' }, { agent: a.agent })

  const after = await a.assemble(fixtureWithTools())
  assert.equal(names(after.sections).some((name) => name.startsWith('tool:')), false)
  assert.equal(names(after.contexts).some((name) => name.startsWith('tool:')), false)

  // 再全部装回来：快照记录的是规则应用前的原始装配，所以清单仍然完整。
  await h.callTool({ action: 'tool.load', name: '*' }, { agent: a.agent })
  const restored = await a.assemble(fixtureWithTools())
  assert.equal(names(restored.sections).includes('tool:pwsh'), true)
  assert.equal(names(restored.sections).includes('tool:read'), true)
  assert.equal(names(restored.contexts).includes('tool:subagent:depth'), true)
})

test('tool.unload 无 agent 无 sessionId 时写全局基线', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const message = await h.callTool({ action: 'tool.unload', name: 'pwsh' })
  assert.match(message, /全局/)

  const store = h.readStore()
  assert.deepEqual(store.overrides.sections['tool:pwsh'], { mode: 'disable' })

  const agent = h.createAgent('session-a')
  const result = await agent.assemble(fixtureWithTools())
  assert.equal(names(result.sections).includes('tool:pwsh'), false)
})

test('tool.list 报告当前会话的工具提示词与状态', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  const a = h.createAgent('session-a')
  await a.assemble(fixtureWithTools())
  await h.callTool({ action: 'tool.unload', name: 'pwsh' }, { agent: a.agent })

  const listing = await h.callTool({ action: 'tool.list' }, { agent: a.agent })
  assert.match(listing, /tool:pwsh/)
  assert.match(listing, /tool:read/)
  assert.match(listing, /tool:pwsh \| off/)
  assert.match(listing, /tool:read \| on/)
  assert.match(listing, /tool:subagent:depth/)
  assert.match(listing, /context/)
})

test('tool.load 会推翻全局基线的 disable', async (t) => {
  const h = await createHarness()
  t.after(h.cleanup)

  // 全局先禁用，再新建会话（冻结基线），会话内重新加载。
  await h.callTool({ action: 'tool.unload', name: 'pwsh' })
  const a = h.createAgent('session-a')
  await a.assemble(fixtureWithTools())
  assert.equal(names((await a.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), false)

  await h.callTool({ action: 'tool.load', name: 'pwsh' }, { agent: a.agent })
  const store = h.readStore()
  assert.deepEqual(store.overrides.sessionSections['session-a'], { 'tool:pwsh': { mode: 'enable' } })
  assert.equal(names((await a.assemble(fixtureWithTools())).sections).includes('tool:pwsh'), true)
})
