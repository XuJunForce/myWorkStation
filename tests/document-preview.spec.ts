import { expect, test } from '@playwright/test'
import type { JSONContent } from '@tiptap/core'

const paragraph = (text: string): JSONContent => ({type: 'paragraph', content: [{type: 'text', text}]})
const callout = (text: string): JSONContent => ({
  type: 'callout', attrs: {emoji: '🍀', calloutBg: 'green', calloutBorder: 'green'},
  content: [paragraph(text), paragraph('Independent second paragraph')],
})
const cell = (content: JSONContent[], colwidth: number[]): JSONContent => ({
  type: 'tableCell', attrs: {colspan: colwidth.length, colwidth}, content,
})

test('library thumbnails scale stored table tracks and retain nested content within the block limit', async ({page, request}) => {
  const marked: JSONContent = {
    type: 'paragraph', content: Array.from({length: 40}, (_, index) => ({
      type: 'text', text: `${index} `, marks: [{type: index % 2 ? 'bold' : 'italic'}],
    })),
  }
  const content = {type: 'doc', content: [
    paragraph('Table preview'),
    {type: 'table', content: Array.from({length: 7}, (_, index) => ({type: 'tableRow', content: [
      cell([paragraph(`Row ${index + 1}`)], [167]),
      cell(index === 0 ? [marked, callout('First callout')] : index === 1 ? [callout('Second row callout')] : [paragraph('Body')], [310]),
      cell([paragraph('Merged columns')], [50, 50, 50, 50, 50]),
    ]}))},
  ]}
  const title = 'Table thumbnail parity'
  const created = await request.post('/api/items', {data: {kind: 'note', title, parent: '', text: 'Table preview', content}})
  expect(created.ok()).toBeTruthy()
  await page.addInitScript(() => localStorage.setItem('mws-preferences', JSON.stringify({appearance: 'dark', theme: 'feishu'})))
  await page.goto('/writing')
  const card = page.locator('.native-document-card').filter({has: page.locator('.native-preview-title', {hasText: title})})
  const table = card.locator('table')
  await expect(table.locator('tr')).toHaveCount(6)
  await expect(table.locator('col')).toHaveCount(6)
  await expect(table.locator('td').nth(2)).toHaveAttribute('colspan', '4')
  await expect(table.locator('strong')).toHaveCount(20)
  await expect(table.getByText('First callout', {exact: true})).toBeVisible()
  await expect(table.getByText('Second row callout', {exact: true})).toBeVisible()
  await expect(table.locator('.callout-icon').first()).toHaveCSS('font-size', '5.6px')
  const firstCell = await table.locator('td').first().boundingBox()
  const secondCell = await table.locator('td').nth(1).boundingBox()
  expect(firstCell?.width).toBeCloseTo(167 * 0.28, 1)
  expect(secondCell?.width).toBeCloseTo(310 * 0.28, 1)

  await card.hover()
  const more = card.getByRole('button', {name: `更多 ${title}`})
  await expect(more).toHaveCSS('opacity', '1')
  await more.click()
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await card.click()
  const editor = page.locator('.writing-area')
  await expect(editor.locator('table tr')).toHaveCount(7)
  await expect(editor.locator('table td').nth(2)).toHaveAttribute('colspan', '5')
  await expect(editor.locator('.callout-icon').first()).toHaveCSS('font-size', '20px')
})
