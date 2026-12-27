import { test, expect } from '@playwright/test'

test('Document cover and icon management with gallery and local upload', async ({ page }) => {
  await page.goto('/writing')
  // Create a new note
  await page.getByRole('button', { name: '新建文档', exact: true }).last().click()
  const title = page.getByRole('textbox', { name: '文档标题', exact: true })
  await title.fill('封面与图标测试')

  // 1. Add cover
  await page.locator('#add-cover').click()
  const docCover = page.locator('#doc-cover')
  await expect(docCover).toBeVisible()
  await expect(page.locator('#add-cover')).toHaveCount(0)

  // Hover over doc cover to see #edit-cover
  await docCover.hover()
  const editCoverBtn = page.locator('#edit-cover')
  await expect(editCoverBtn).toBeVisible()
  await editCoverBtn.click()

  // #cover-menu opens
  const coverMenu = page.locator('#cover-menu')
  await expect(coverMenu).toBeVisible()
  await expect(page.locator('#cm-choose')).toBeVisible()
  await expect(page.locator('#cm-reposition')).toBeVisible()
  await expect(page.locator('#cm-remove')).toBeVisible()

  // Open choose cover panel
  await page.locator('#cm-choose').click()
  const coverPanel = page.locator('#cover-panel')
  await expect(coverPanel).toBeVisible()
  await expect(page.locator('#cp-tab-gallery')).toBeVisible()
  await expect(page.locator('#cp-tab-upload')).toBeVisible()

  // Select a preset thumbnail from gallery
  const presetCard = coverPanel.locator('.qm-cp-preset').nth(2)
  await presetCard.click()
  await expect(presetCard).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Escape')

  // Test reposition
  await docCover.hover()
  await page.locator('#edit-cover').click()
  await page.locator('#cm-reposition').click()
  await expect(page.locator('#cover-reposition-save')).toBeVisible()
  await expect(page.locator('#cover-reposition-cancel')).toBeVisible()
  await expect(docCover).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.locator('#cover-reposition-save').click()
  await expect(page.locator('#cover-reposition-save')).toHaveCount(0)
  await expect(docCover.locator('img')).toHaveCSS('object-position', '50% 55%')

  await page.locator('#edit-cover').click()
  await page.locator('#cm-choose').click()
  await page.locator('#cp-tab-upload').click()
  await coverPanel.locator('input[type=file]').setInputFiles('web/public/covers/landscape-1.jpg')
  await expect(coverPanel).toHaveCount(0)
  await expect(docCover.locator('img')).toHaveAttribute('src', /\/api\/assets\//)
  await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
  await page.reload()
  await expect(docCover.locator('img')).toHaveAttribute('src', /\/api\/assets\//)

  await expect.poll(() => docCover.locator('img').evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0)
  await docCover.hover()
  await editCoverBtn.click()
  await page.locator('#cm-reposition').click()
  const box = (await docCover.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2)
  await page.mouse.up()
  await expect(docCover.locator('img')).not.toHaveCSS('object-position', '50% 50%')
  await page.locator('#cover-reposition-cancel').click()
  await expect(docCover.locator('img')).toHaveCSS('object-position', '50% 50%')

  const mode = page.getByRole('button', { name: '文档模式', exact: true })
  await mode.click()
  await page.getByRole('button', { name: '阅读 仅查看或评论文档' }).click()
  await expect(docCover).toBeInViewport()
  await expect(editCoverBtn).toHaveCount(0)
  await mode.click()
  await page.getByRole('button', { name: '编辑 可编辑文档' }).click()

  await docCover.hover()
  await page.locator('#edit-cover').click()
  await page.locator('#cm-remove').click()
  await expect(docCover).toHaveCount(0)
  await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
  await page.reload()
  await expect(page.locator('#add-cover')).toBeAttached()
  await expect(docCover).toHaveCount(0)

  // 2. Add icon & test EmojiPicker
  await page.locator('#add-icon').click()
  const emojiPicker = page.locator('#emoji-picker')
  await expect(emojiPicker).toBeVisible()
  await expect(page.locator('#emoji-search')).toBeVisible()
  await expect(page.locator('#emoji-random')).toBeVisible()

  // Click an emoji cell
  const emojiCell = emojiPicker.locator('.qm-emoji-cell').first()
  await emojiCell.click()
  await expect(emojiPicker).toHaveCount(0)

  // Verify icon rendered in title zone
  const docIconBtn = page.locator('#doc-icon')
  await expect(docIconBtn).toBeVisible()

  // Verify icon in sidebar tree
  const treeItem = page.locator('.tree-row').filter({ hasText: '封面与图标测试' })
  await expect(treeItem).toBeVisible()
})

test('1:1 Link panel, hover card, edit and remove link', async ({ page }) => {
  await page.goto('/writing')
  await page.getByRole('button', { name: '新建文档', exact: true }).last().click()
  await expect(page.getByRole('textbox', { name: '文档标题', exact: true })).toHaveValue('')
  await page.getByRole('textbox', { name: '文档标题', exact: true }).fill('超链接测试')

  const body = page.getByRole('textbox', { name: '文档正文' })
  await body.fill('访问 Quiet 官网 了解更多')

  // Select text and click link toolbar button
  await page.keyboard.press('Meta+a')
  await page.locator('button[aria-label="链接"]').click()

  const linkPanel = page.locator('#link-panel')
  await expect(linkPanel).toBeVisible()
  const urlInput = page.locator('#link-url')
  await expect(urlInput).toBeVisible()
  await urlInput.fill('https://quiet-md.com')
  await page.locator('#link-confirm').click()
  await expect(linkPanel).toHaveCount(0)

  // Verify link mark is inserted
  const linkEl = page.locator('.writing-area a[href="https://quiet-md.com"]')
  await expect(linkEl).toBeVisible()

  // Hover over the link to show #link-card
  await linkEl.hover()
  const linkCard = page.locator('#link-card')
  await expect(linkCard).toBeVisible()
  await expect(page.locator('#lc-open')).toBeVisible()
  await expect(page.locator('#lc-edit')).toBeVisible()
  await expect(page.locator('#lc-remove')).toBeVisible()
  await expect(page.locator('#lc-more')).toBeVisible()

  // Click #lc-more to check submenu
  await page.locator('#lc-more').click()
  const linkMore = page.locator('#link-card-more')
  await expect(linkMore).toBeVisible()
  await expect(page.locator('#lc-copy')).toContainText('复制原始网页链接')

  // Remove link
  await page.locator('#lc-remove').click()
  await expect(page.locator('.writing-area a[href="https://quiet-md.com"]')).toHaveCount(0)
})

test('1:1 Document Mentions and Bidirectional References (#refs)', async ({ page, request }) => {
  // 1. Create target document
  const target = await (await request.post('/api/items', { data: { kind: 'note', title: '架构设计规范', parent: '', text: '底层规范' } })).json()
  // 2. Create source document referencing target
  await request.post('/api/items', {
    data: {
      kind: 'note',
      title: '前端模块说明',
      parent: '',
      content: {
        type: 'doc',
        content: [
          {
            type: 'paragraph',
            content: [
              { type: 'text', text: '请遵循 ' },
              { type: 'docLink', attrs: { docId: target.id, title: '架构设计规范' } },
              { type: 'text', text: ' 进行开发。' }
            ]
          }
        ]
      },
      text: '请遵循 架构设计规范 进行开发。'
    }
  })

  await page.goto('/writing')
  // Open target document
  await page.locator('.tree-row').filter({ hasText: '架构设计规范' }).click()

  // Check #refs section
  const refsBox = page.locator('#refs')
  await expect(refsBox).toBeVisible()
  await expect(page.locator('#refs-tab-back')).toContainText('反向引用 (1)')

  // Check backlink item
  const backlinkGroup = page.locator('#bl-doc-0')
  await expect(backlinkGroup).toBeVisible()
  await expect(backlinkGroup).toContainText('前端模块说明')

  // Click backlink to jump to source document
  await backlinkGroup.click()
  await expect(page.getByRole('textbox', { name: '文档标题', exact: true })).toHaveValue('前端模块说明')
})

test('1:1 Trash View table, subtree grouping, restore and empty confirmation', async ({ page, request }) => {
  // 1. Create folder and a note inside it via API
  const folder = await (await request.post('/api/items', { data: { kind: 'folder', title: '待清理项目', parent: '' } })).json()
  await request.post('/api/items', { data: { kind: 'note', title: '待清理子文档', parent: folder.id, text: '子内容' } })

  // 2. Delete the folder subtree via API
  await request.post('/api/trash', { data: { action: 'delete', ids: [folder.id] } })

  await page.goto('/writing')
  // 3. Navigate to Trash
  await page.getByRole('button', { name: '回收站', exact: true }).click()
  const trashView = page.getByRole('button', { name: '清空回收站', exact: true })
  await expect(trashView).toBeVisible()

  // Verify trash table structure
  const trashTable = page.locator('.qm-trash-table-wrap')
  await expect(trashTable).toBeVisible()
  await expect(trashTable).toContainText('标题')
  await expect(trashTable).toContainText('位置')
  await expect(trashTable).toContainText('剩余时间')

  // Top level entry: only the folder '待清理项目' should be listed in the root table
  const folderRow = trashTable.locator('.qm-trash-row').filter({ hasText: '待清理项目' })
  await expect(folderRow).toBeVisible()
  await expect(folderRow).toContainText('30 天')
  await expect(trashTable.locator('.qm-trash-row').filter({ hasText: '待清理子文档' })).toHaveCount(0)

  // Test restore with confirmation modal
  await folderRow.locator('[id^="trash-more-"]').click()
  const trashMenu = page.locator('#trash-menu')
  await expect(trashMenu).toBeVisible()
  await page.locator('#tm-restore').click()

  // Confirm modal appears
  const confirmModal = page.locator('#confirm-modal')
  await expect(confirmModal).toBeVisible()
  await expect(confirmModal).toContainText('是否恢复')
  await page.locator('#confirm-ok').click()
  await expect(confirmModal).toHaveCount(0)

  // Verify folder restored in sidebar
  await expect(page.locator('.tree-row').filter({ hasText: '待清理项目' })).toBeVisible()

  // 4. Test empty trash
  // Delete the restored folder again via sidebar tree menu
  await page.getByRole('button', { name: '更多 待清理项目', exact: true }).click()
  await page.getByRole('dialog', { name: '更多操作', exact: true }).getByRole('button', { name: '移入回收站', exact: true }).click()

  const emptyTrashBtn = page.locator('#empty-trash')
  await expect(emptyTrashBtn).toBeVisible()
  await emptyTrashBtn.click()

  // Empty trash confirmation modal
  const emptyModal = page.locator('#confirm-modal')
  await expect(emptyModal).toBeVisible()
  await expect(emptyModal).toContainText('清空回收站')
  await page.locator('#confirm-ok').click()
  await expect(emptyModal).toHaveCount(0)

  // Verify empty trash state
  await expect(page.locator('.qm-trash-empty-state')).toBeVisible()
  await expect(page.locator('.qm-trash-empty-state')).toContainText('回收站暂无内容')
  await expect(page.getByText('回收站已清空', { exact: true })).toHaveCount(0)
})
