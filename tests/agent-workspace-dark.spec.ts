import { test, expect } from '@playwright/test'

test('test thread preview and mention in dark mode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'dark', theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    localStorage.setItem('mws-dark', 'true')
  })

  await page.goto('/')
  await page.getByRole('tablist', { name: '工作台能力切换', exact: true }).getByRole('tab', { name: '多 Agent', exact: true }).click()
  await expect(page.locator('.raft-shell')).toBeVisible()

  // Select # all channel
  const allChannel = page.locator('.aw-nav').filter({ hasText: 'all' }).first()
  await allChannel.click()

  // Find composer
  const chatInput = page.getByRole('textbox', { name: '多 Agent 群聊输入框', exact: true })
  await expect(chatInput).toBeVisible()

  // Send a message
  await chatInput.fill('@deepseek verify dark theme')
  const sendBtn = page.getByRole('button', { name: '发送', exact: true })
  await sendBtn.click()

  // Verify message row is created
  const lastMsg = page.locator('.raft-message-stream .aw-msg.raft-msg-row').filter({
    has: page.locator('[data-slot="message-item-body"]').filter({ hasText: '@deepseek verify dark theme' })
  })
  await expect(lastMsg).toBeVisible()

  // Click on the thread preview or message to open thread
  const threadPreview = lastMsg.locator('.raft-thread-preview-box')
  await expect(threadPreview).toBeVisible()

  // Send a reply in the thread
  await threadPreview.click()
  const threadPane = page.locator('.aw-thread.raft-thread-pane')
  await expect(threadPane).toBeVisible()

  const threadInput = threadPane.getByRole('textbox', { name: '线程回复输入框', exact: true })
  await threadInput.fill('This is a thread reply in dark mode')
  const threadSendBtn = threadPane.getByRole('button', { name: '发送', exact: true })
  await threadSendBtn.click()

  // Wait for reply to appear in thread
  await expect(threadPane.getByText('This is a thread reply in dark mode', { exact: true })).toBeVisible()
  await expect(threadPane.locator('.aw-thread-head strong')).toHaveText('话题讨论')
  await expect(threadPane.locator('.raft-thread-sep')).toContainText(/(?:2|3) 条回复/)

  // Verify default width is 390px and can be dragged to expand right pane
  const resizer = page.getByTestId('right-pane-resizer')
  await expect(resizer).toBeVisible()
  const initialBox = await threadPane.boundingBox()
  expect(Math.round(initialBox?.width || 0)).toBe(390)

  const resizerBox = await resizer.boundingBox()
  expect(resizerBox).not.toBeNull()
  const startX = resizerBox!.x + resizerBox!.width / 2
  const startY = resizerBox!.y + resizerBox!.height / 2
  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX - 150, startY, { steps: 5 })
  await page.mouse.up()

  const expandedBox = await threadPane.boundingBox()
  expect(Math.round(expandedBox?.width || 0)).toBe(540)

  // Double-click resizer resets back to 390px default
  await resizer.dblclick()
  const resetBox = await threadPane.boundingBox()
  expect(Math.round(resetBox?.width || 0)).toBe(390)

  // Now inspect computed styles of thread preview box and mention pill
  const styles = await page.evaluate(() => {
    const getS = (sel: string) => {
      const el = document.querySelector(sel)
      if (!el) return null
      const cs = window.getComputedStyle(el)
      return {
        sel,
        bg: cs.backgroundColor,
        color: cs.color,
        border: cs.border,
        boxShadow: cs.boxShadow,
      }
    }

    return {
      threadPreview: getS('.raft-thread-preview-box'),
      threadHeadLink: getS('.aw-thread-link'),
      threadInlineAuthor: getS('.raft-inline-author'),
      threadInlineText: getS('.raft-inline-text'),
      mentionPill: getS('.raft-mention-pill'),
      threadPane: getS('.aw-thread.raft-thread-pane'),
      threadPaneHead: getS('.aw-thread-head'),
    }
  })

  console.log('THREAD_AND_MENTION_STYLES:', JSON.stringify(styles, null, 2))

  // Take screenshot
  await page.screenshot({ path: 'work/agent-dark-after.png', fullPage: true })
})

test('create channel modal is readable in dark mode', async ({ page }) => {
  await page.addInitScript(() => {
    localStorage.setItem('mws-preferences', JSON.stringify({ appearance: 'dark', theme: 'feishu', motion: 'low', uiSize: 'standard' }))
    localStorage.setItem('mws-dark', 'true')
  })

  await page.goto('/')
  await page.getByRole('tablist', { name: '工作台能力切换', exact: true }).getByRole('tab', { name: '多 Agent', exact: true }).click()
  await page.getByRole('button', { name: '新建频道', exact: true }).click()

  const dialog = page.getByRole('dialog', { name: '创建频道', exact: true })
  await expect(dialog).toBeVisible()

  const nameInput = page.getByRole('textbox', { name: '频道名称', exact: true })
  const publicOption = dialog.getByRole('button', { name: /Public \(公开频道\)/ })
  const privateOption = dialog.getByRole('button', { name: /Private \(私有频道\)/ })
  const createButton = dialog.getByRole('button', { name: 'Create Channel', exact: true })

  const styles = await page.evaluate(() => {
    const read = (selector: string, pseudo?: string) => {
      const element = document.querySelector(selector)
      if (!element) return null
      const computed = window.getComputedStyle(element, pseudo)
      return {
        background: computed.backgroundColor,
        color: computed.color,
        opacity: computed.opacity,
      }
    }

    return {
      dialog: read('.aw-modal.raft-dialog'),
      nameInput: read('.aw-modal.raft-dialog .aw-field input'),
      namePlaceholder: read('.aw-modal.raft-dialog .aw-field input', '::placeholder'),
      publicOption: read('.raft-vis-toggle button.active'),
      privateOption: read('.raft-vis-toggle button:not(.active)'),
      disabledCta: read('.raft-pink-cta:disabled'),
    }
  })

  expect(styles.dialog?.background).toBe('rgb(38, 38, 40)')
  expect(styles.nameInput?.background).toBe('rgb(48, 48, 52)')
  expect(styles.nameInput?.color).toBe('rgb(240, 240, 238)')
  expect(styles.namePlaceholder?.color).toBe('rgb(168, 168, 173)')
  expect(styles.namePlaceholder?.opacity).toBe('1')
  expect(styles.publicOption?.background).toBe('rgb(56, 56, 53)')
  expect(styles.publicOption?.color).toBe('rgb(245, 245, 247)')
  expect(styles.privateOption?.background).toBe('rgb(48, 48, 52)')
  expect(styles.privateOption?.color).toBe('rgb(240, 240, 238)')
  expect(styles.disabledCta?.background).toBe('rgb(58, 58, 60)')
  expect(styles.disabledCta?.color).toBe('rgb(168, 168, 173)')
  expect(styles.disabledCta?.opacity).toBe('1')

  await nameInput.fill('roadmap')
  await expect(createButton).toBeEnabled()
  await page.waitForTimeout(250)
  const enabledCta = await createButton.evaluate(button => {
    button.getBoundingClientRect()
    const computed = window.getComputedStyle(button)
    return { background: computed.backgroundColor, color: computed.color }
  })
  expect(enabledCta.background).toBe('rgb(246, 158, 196)')
  expect(enabledCta.color).toBe('rgb(27, 27, 25)')
})
