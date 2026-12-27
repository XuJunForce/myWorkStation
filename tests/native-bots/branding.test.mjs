import assert from 'node:assert/strict'
import { test } from 'node:test'
import { brandCopy, brandLocale, brandLabels } from '../../integrations/agec-bots/host-branding.mjs'

test('product labels, translated variants and command examples', () => {
  assert.equal(brandCopy('在Orca中打开 Orca Mobile 和 ORCA'), '在agec中打开 agec Mobile 和 agec')
  assert.equal(brandCopy('Orca-Server, non-Orca worktrees'), 'agec-Server, non-agec worktrees')
  assert.equal(brandCopy('用 orca skills get orca-cli'), '用 work-cli agec skills get agec-cli')
  assert.equal(brandCopy('运行 orca bot list'), '运行 work-cli agec bot list')
  const original = { Orca: { 'auto.orca.key': 'Orca Cloud {{host}}', list: ['Orca', 'Orca Mobile'] } }
  const result = JSON.parse(brandLocale(JSON.stringify(original)))
  assert.deepEqual(result, { Orca: { 'auto.orca.key': 'agec Cloud {{host}}', list: ['agec', 'agec Mobile'] } })
})

test('technical identifiers, import paths and host metadata stay compatible', () => {
  for (const technical of ['ORCA_USER_DATA', 'orca://pair?code=...', 'orca.yaml', 'dev.orca.bot-sharing',
    'https://app.orca.dev', 'https://github.com/stablyai/orca', '~/.orca', 'OrcaRuntimeService']) {
    assert.equal(brandCopy(technical), technical)
  }
  for (const code of [
    "import { Orca } from './Orca'",
    "const map = { 'Orca': userInput }",
    "const enabled = value === 'Orca'",
    "const key = details.includes('reserved for official orca plugins')",
    "const label = () => { return 'Update Orca on this host to send to this agent' }",
    "const name = map['Orca']",
    "type Brand = 'Orca'",
    "const label = <button id='Orca' onClick={click}>{bot.name}</button>",
  ]) assert.equal(brandLabels(code, 'view.tsx'), code)
})

test('rewrite copy before interpolation and keep code and user data intact', () => {
  const markup = "const view = <button title='Open Orca'>{t('auto.Orca', 'Orca Mobile')}{bot.name}</button>"
  const expected = "const view = <button title='Open agec'>{t('auto.Orca', 'agec Mobile')}{bot.name}</button>"
  assert.equal(brandLabels(markup, 'toolbar.tsx'), expected)
  assert.equal(brandLabels(expected, 'toolbar.tsx'), expected)
  const literal = 'const s = \x60Orca Home: $\x7buserInput} in Orca\x60'
  assert.equal(brandLabels(literal, 'view.ts'), 'const s = \x60agec Home: $\x7buserInput} in agec\x60')
})
