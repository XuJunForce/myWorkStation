import {expect, test} from '@playwright/test'

test('Feishu document paste keeps numbered headings and editable blocks', async ({page}) => {
  await page.emulateMedia({colorScheme: 'light'})
  await page.route('**/api/upload/feishu-image', route => route.fulfill({status: 502, json: {error: '图片不可访问'}}))
  await page.goto('/')
  await page.getByRole('button', {name: '新建文档', exact: true}).last().click()
  const body = page.getByRole('textbox', {name: '文档正文', exact: true})
  await body.click()
  await body.evaluate(editor => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/plain', '2.1.1 工作概览\n目标：保留结构。')
    clipboardData.setData('text/html', `
      <meta charset="utf-8">
      <div data-lark-html-role="root" data-page-id="DemoDoc">
        <ol class="ace-line" start="1"><li data-list="number"><h3 class="heading-3">工作概览</h3></li></ol>
        <div class="ace-line"><strong>目标：</strong>保留结构。</div>
        <div class="ace-line">第二段</div>
        <div><table class="ace-table" data-ace-table-col-widths="120;220;300">
          <tbody>
            <tr><td rowspan="2"><div class="ace-line">分类</div></td>
              <td colspan="2">
                <div class="zoneType-calloutBlock">
                  <div class="callout-container" data-emoji-id="four_leaf_clover">
                    <div class="callout-block" style="background-color:rgb(217,245,214);border:1px solid rgb(142,224,133);color:#6425d0">
                      <div class="ace-line">第一行</div>
                      <div class="ace-line">第二行</div>
                    </div>
                  </div>
                </div>
              </td></tr>
            <tr><td>第二列</td><td>第三列</td></tr>
          </tbody>
        </table></div>
        <ul class="list-bullet1"><li data-list="bullet"><div>列表</div>
          <ol start="3"><li data-list="number"><div><s>嵌套项</s></div></li></ol>
        </li></ul>
        <div class="gallery old-record-id-ImageBlock"><img src="https://example.feishu.cn/space/api/image?code=private" alt="示意图"></div>
        <span class="lark-record-clipboard" data-lark-record-data="private">剪贴板元数据</span>
      </div>`)
    // Some browsers also expose a file for a paste that contains rich text and images.
    clipboardData.items.add(new File(['sample'], 'image.png', {type: 'image/png'}))
    editor.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}))
  })

  await expect(body.locator(':scope > h3')).toHaveText('2.1.1 工作概览')
  await expect(body.locator(':scope > p').nth(0).locator('strong')).toHaveText('目标：')
  await expect(body.locator(':scope > p').nth(1)).toHaveText('第二段')
  await expect(body.locator('td[colspan="2"]')).toHaveAttribute('colwidth', '220,300')
  await expect(body.locator('tr').nth(1).locator('td').first()).toHaveAttribute('colwidth', '220')
  const callout = body.locator('td aside[data-type="callout"]')
  await expect(callout).toHaveAttribute('data-emoji', '🍀')
  await expect(callout).toHaveAttribute('data-callout-fill', 'green')
  await expect(callout).toHaveAttribute('data-callout-border', 'green')
  await expect(callout).toHaveAttribute('data-callout-text', 'purple')
  await expect(callout).toHaveCSS('background-color', 'rgb(217, 245, 214)')
  await expect(callout.locator('.callout-body > p')).toHaveText(['第一行', '第二行'])
  await expect(body.locator(':scope > ul > li > ol')).toHaveAttribute('start', '3')
  await expect(body.locator('li s')).toHaveText('嵌套项')
  await expect(body.getByRole('link', {name: '在飞书查看图片（示意图）'})).toHaveAttribute('href', 'https://example.feishu.cn/docx/DemoDoc#ImageBlock')
  await expect(page.getByText('部分飞书图片下载失败，请检查飞书访问权限。')).toBeVisible()
  await expect(body).not.toContainText('剪贴板元数据')

  await body.press('ControlOrMeta+Z')
  await expect(body.locator('h3, table, aside')).toHaveCount(0)
})

test('Feishu fragment restores a dark table callout and places the downloaded image in its cell', async ({page}) => {
  const asset = '/api/assets/0123456789abcdef0123456789abcdef.png'
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a33sAAAAASUVORK5CYII=', 'base64')
  await page.addInitScript(() => localStorage.setItem('mws-preferences', JSON.stringify({appearance: 'dark', theme: 'feishu'})))
  await page.route('**/api/upload/feishu-image', async route => {
    expect(route.request().postDataJSON()).toEqual({url: 'https://example.feishu.cn/demo-image', token: 'DemoMediaToken'})
    await route.fulfill({status: 201, json: {url: asset}})
  })
  await page.route(`**${asset}`, route => route.fulfill({contentType: 'image/png', body: png}))
  await page.goto('/')
  await page.getByRole('button', {name: '新建文档', exact: true}).last().click()
  await page.getByRole('textbox', {name: '文档标题', exact: true}).fill('飞书图片导入测试')
  const body = page.getByRole('textbox', {name: '文档正文', exact: true})
  await body.click()
  await body.evaluate(editor => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', `<table><tbody><tr><td>目标</td><td>
      <div class="ace-line">前置说明</div>
      <div class="zoneType-calloutBlock" data-emoji-id="four_leaf_clover">
        <div><div class="callout-block" style="background-color:rgb(30,53,29);border-color:#6ea068">
          <div class="ace-line"><strong>重点说明</strong></div><div class="ace-line">保留两段</div>
        </div></div>
      </div>
      <div class="gallery"><img src="https://example.feishu.cn/demo-image" data-lark-image-uri="drivetoken://DemoMediaToken" data-width="240" data-height="120" alt="评测图"></div>
      <div class="ace-line">后续说明</div>
    </td></tr></tbody></table>`)
    editor.dispatchEvent(new ClipboardEvent('paste', {bubbles: true, cancelable: true, clipboardData}))
  })

  const cell = body.locator('td').nth(1)
  const callout = cell.locator('aside[data-type="callout"]')
  await expect(callout).toHaveAttribute('data-emoji', '🍀')
  await expect(callout).toHaveAttribute('data-callout-fill', 'green')
  await expect(callout).toHaveAttribute('data-callout-border', 'green')
  await expect(callout).toHaveCSS('background-color', 'rgb(30, 53, 29)')
  await expect(callout.locator('.callout-body > p')).toHaveText(['重点说明', '保留两段'])
  const image = cell.getByRole('img', {name: '评测图'})
  await expect(image).toHaveAttribute('src', asset)
  await expect(image).toHaveAttribute('width', '240')
  await expect(cell.locator('p').last()).toHaveText('后续说明')
  await expect.poll(() => image.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1)
  await body.press('ControlOrMeta+Z')
  await expect(body.locator('table')).toHaveCount(0)
  await body.press('ControlOrMeta+Shift+Z')
  await expect(image).toHaveAttribute('src', asset)
  await expect(page.locator('.editor-footer .save-status')).toHaveText('已保存到本机')
  await page.reload()
  await page.locator('.tree-row').filter({hasText: '飞书图片导入测试'}).click()
  await expect(callout).toHaveAttribute('data-emoji', '🍀')
  await expect(image).toHaveAttribute('src', asset)
})
