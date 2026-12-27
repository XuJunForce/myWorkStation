import type { Page } from '@playwright/test'

// The computer-grouped layout keeps the original inline replies and channel sub-tabs.
export async function useComputerLayout({ page }: { page: Page }) {
  await page.addInitScript(() => localStorage.setItem('mws-agent-layout', 'classic'))
}
