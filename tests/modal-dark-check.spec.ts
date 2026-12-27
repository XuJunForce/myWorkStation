import { test, expect } from '@playwright/test'

test('capture full dark mode add & edit modals', async ({ page }) => {
  await page.goto('/')
  await page.evaluate(() => document.documentElement.setAttribute('data-theme', 'dark'))
  await page.getByRole('link', { name: '数据监控', exact: true }).click()

  // 1. Add Widget Modal (Top)
  await page.getByRole('button', { name: '新增监控项', exact: true }).click()
  const addModal = page.locator('form.monitor-modal-form')
  await expect(addModal).toBeVisible()
  await page.screenshot({ path: '/tmp/modal-add-dark-top.png' })

  // Scroll to bottom of add modal
  await addModal.evaluate(el => el.scrollTop = el.scrollHeight)
  await page.screenshot({ path: '/tmp/modal-add-dark-bottom.png' })

  // Close add modal
  await addModal.getByRole('button', { name: '取消', exact: true }).click()
  await expect(addModal).toHaveCount(0)

  // 2. Edit Widget Modal
  const editBtn = page.getByRole('button', { name: /^配置/ }).first()
  await editBtn.click()
  const editModal = page.locator('form.monitor-modal-form')
  await expect(editModal).toBeVisible()
  await page.screenshot({ path: '/tmp/modal-edit-dark-top.png' })

  // Scroll to bottom of edit modal
  await editModal.evaluate(el => el.scrollTop = el.scrollHeight)
  await page.screenshot({ path: '/tmp/modal-edit-dark-bottom.png' })
})
