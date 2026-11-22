import {test, expect} from '@playwright/test'

const paragraph = (text: string) => ({type: 'paragraph', content: [{type: 'text', text}]})
const table = (text: string) => ({type: 'table', content: [{type: 'tableRow', content: [{type: 'tableHeader', content: [paragraph(text)]}]}]})

for (const appearance of ['light', 'dark'] as const) {
  test(`document history colors modified tables, removed blocks and additions in ${appearance} mode`, async ({page, request}, testInfo) => {
    const anchor = paragraph('这段内容保持不变')
    const created = await request.post('/api/items', {data: {
      kind: 'note', parent: '', title: '版本变更对比', text: '过时的说明 这段内容保持不变 旧的表头',
      content: {type: 'doc', content: [paragraph('过时的说明'), anchor, table('旧的表头')]},
    }})
    expect(created.ok()).toBe(true)
    const item = await created.json()
    const updated = await request.put('/api/items/'+item.id, {data: {
      ...item, text: '这段内容保持不变 补充的说明 新的表头',
      content: {type: 'doc', content: [anchor, paragraph('补充的说明'), table('新的表头')]},
    }})
    expect(updated.ok()).toBe(true)
    await page.addInitScript(theme => localStorage.setItem('mws-preferences', JSON.stringify({appearance: theme, theme: 'feishu'})), appearance)
    await page.goto('/writing/articles/'+item.id)
    await page.getByRole('button', {name: '文档更多', exact: true}).click()
    await page.getByRole('button', {name: '历史记录', exact: true}).click()
    const history = page.getByRole('dialog', {name: '历史记录', exact: true})
    const preview = history.getByRole('region', {name: '历史版本正文'})
    const removed = preview.locator('[data-version-change=removed]')
    const modified = preview.locator('[data-version-change=updated]')
    const added = preview.locator('[data-version-change=added]')

    await expect(removed).toContainText('删除')
    await expect(removed).toContainText('过时的说明')
    await expect(modified).toContainText('修改')
    const cell = modified.locator(':scope > .version-history-block-content th')
    await expect(cell).toHaveText('新的表头')
    await expect(cell).toHaveCSS('background-image', /^linear-gradient/)
    await expect(added).toContainText('新增')
    await expect(added).toContainText('补充的说明')
    await expect(history.getByText('更改 1 / 3')).toBeVisible()
    await expect(removed).toHaveAttribute('data-active-change', 'true')
    const swatches = appearance === 'dark'
      ? {modified: 'rgb(52, 40, 65)', removed: 'rgb(68, 38, 47)', added: 'rgb(32, 58, 50)'}
      : {modified: 'rgb(240, 228, 252)', removed: 'rgb(251, 230, 233)', added: 'rgb(222, 244, 233)'}
    await expect(modified).toHaveCSS('background-color', swatches.modified)
    await expect(added).toHaveCSS('background-color', swatches.added)
    await history.getByRole('button', {name: '下一项更改'}).click()
    await expect(added).toHaveAttribute('data-active-change', 'true')
    await history.getByRole('button', {name: '下一项更改'}).click()
    await expect(modified).toHaveAttribute('data-active-change', 'true')
    await expect(modified).not.toHaveCSS('background-color', swatches.modified)
    await expect(removed).toHaveCSS('background-color', swatches.removed)
    await page.screenshot({path: testInfo.outputPath(`document-history-colors-${appearance}.png`)})

    await history.getByRole('switch', {name: '显示更改'}).uncheck()
    await expect(preview.locator('[data-version-change]')).toHaveCount(0)
    await expect(preview.getByText('过时的说明', {exact: true})).toHaveCount(0)
    await expect(preview.locator('th')).toHaveCSS('background-image', 'none')
    await expect(preview.getByText('补充的说明', {exact: true})).toBeVisible()
  })

  test(`document history previews changes and restores a saved version in ${appearance} mode`, async ({page, request}, testInfo) => {
    const created = await request.post('/api/items', {data: {
      kind: 'note', parent: '', title: '原始标题', text: '原始粗体', icon: '📗',
      cover: {src: '/covers/gradient-1.jpg', x: -.25, y: .25},
      content: {type: 'doc', content: [{type: 'paragraph', content: [{type: 'text', text: '原始粗体', marks: [{type: 'bold'}]}]}]},
    }})
    expect(created.ok()).toBe(true)
    const {id} = await created.json()
    await page.addInitScript(theme => localStorage.setItem('mws-preferences', JSON.stringify({appearance: theme, theme: 'feishu'})), appearance)
    await page.goto('/writing/articles/'+id)
    const title = page.getByRole('textbox', {name: '文档标题', exact: true})
    const body = page.getByRole('textbox', {name: '文档正文', exact: true})
    await expect(title).toHaveValue('原始标题')
    await title.fill('新的标题')
    await body.fill('新的正文')
    const openHistory = async () => {
      await page.getByRole('button', {name: '文档更多', exact: true}).click()
      await page.getByRole('button', {name: '历史记录', exact: true}).click()
      return page.getByRole('dialog', {name: '历史记录', exact: true})
    }
    const history = await openHistory()
    const preview = history.getByRole('region', {name: '历史版本正文'})
    await expect(preview.getByText('新的正文', {exact: true})).toBeVisible()
    await expect(preview.getByRole('img', {name: '文档封面'})).toHaveCSS('object-position', '25% 75%')
    await expect(history.getByText('更改 1 / 2')).toBeVisible()
    if (appearance === 'dark') {
      await expect(history.locator('[aria-current=true]')).toHaveCSS('background-color', 'rgb(56, 56, 53)')
    }
    await history.getByRole('button', {name: '下一项更改'}).click()
    await expect(history.getByText('更改 2 / 2')).toBeVisible()
    await history.getByText('查看修改前内容', {exact: true}).click()
    await expect(preview.locator('details strong')).toHaveText('原始粗体')
    await history.getByRole('switch', {name: '显示更改'}).uncheck()
    await expect(preview.getByText('原始粗体', {exact: true})).toBeHidden()
    await history.getByRole('switch', {name: '显示更改'}).check()
    await page.screenshot({path: testInfo.outputPath(`document-history-${appearance}.png`)})
    await history.getByRole('button', {name: /创建文档/}).click()
    await expect(preview.getByRole('heading', {name: /原始标题/})).toBeVisible()
    await expect(preview.locator('strong')).toBeVisible()
    await history.getByRole('button', {name: '恢复此版本'}).click()
    const confirmation = page.getByRole('dialog', {name: '恢复此版本？'})
    await expect(confirmation.getByRole('button', {name: '取消'})).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirmation).toBeHidden()
    await expect(history).toBeVisible()
    await history.getByRole('button', {name: '恢复此版本'}).click()
    await confirmation.getByRole('button', {name: '恢复', exact: true}).click()
    await expect(history).toBeHidden()
    await expect(title).toHaveValue('原始标题')
    await expect(body.locator('strong')).toHaveText('原始粗体')
    await expect(page.getByRole('button', {name: '文档更多', exact: true})).toBeFocused()
    await page.reload()
    const reopened = await openHistory()
    await expect(reopened.getByText('恢复自版本 1', {exact: true})).toBeVisible()
    await reopened.getByRole('button', {name: /修改标题.*编辑正文/}).click()
    await expect(reopened.getByText('新的正文', {exact: true})).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(reopened).toBeHidden()
  })
}
