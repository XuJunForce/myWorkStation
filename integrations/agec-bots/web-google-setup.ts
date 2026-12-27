import type { GoogleSetupApi } from '../../../preload/api/google-setup-api'
import { GOOGLE_CLIENT_FILE_MAX_BYTES } from '../../../shared/google/google-client-config'
import { getUiLanguageTag, translate } from '@/i18n/i18n'

// Never register a client file as a chat attachment. Read only the file chosen
// during this click and return it to the existing owner-only import flow.
function chooseClientFile(): Promise<File | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = '.json,application/json'
    input.hidden = true
    const finish = (file: File | null) => {
      input.value = ''
      input.remove()
      resolve(file)
    }
    input.addEventListener('change', () => finish(input.files?.[0] ?? null), { once: true })
    input.addEventListener('cancel', () => finish(null), { once: true })
    document.body.append(input)
    try {
      // showPicker throws on lost activation, whereas click can fail silently.
      if (typeof input.showPicker === 'function') input.showPicker()
      else if (navigator.userActivation?.isActive === false) throw new Error('inactive')
      else input.click()
    } catch (error) {
      input.remove()
      reject(error)
    }
  })
}

export const webGoogleSetup: GoogleSetupApi = {
  async pickClientFile() {
    const zh = getUiLanguageTag().startsWith('zh')
    let file: File | null
    try {
      file = await chooseClientFile()
    } catch {
      return {
        ok: false,
        message: zh ? '未能打开文件选择窗口，请重新点击导入。' : 'Could not open the file picker. Click Import again.',
      }
    }
    if (!file) return null
    if (file.size > GOOGLE_CLIENT_FILE_MAX_BYTES) {
      return {
        ok: false,
        message: translate('bots.google.file.tooLarge', 'This file is too large to be a Google app file.'),
      }
    }
    try {
      const text = await file.text()
      if (!text.trim()) {
        return {
          ok: false,
          message: zh
            ? '所选文件为空，请选择 Google 桌面应用的 OAuth 客户端 JSON 文件。'
            : 'The selected file is empty. Choose the Google OAuth client JSON for a desktop app.',
        }
      }
      // The host validates the OAuth client, the caller and the active setup run.
      return { ok: true, text }
    } catch {
      // Do not expose browser errors, local paths or file contents in chat.
      return {
        ok: false,
        message: zh
          ? '无法读取所选文件，请重新选择 Google 客户端 JSON 文件。'
          : 'Could not read the file. Choose your Google client JSON file again.',
      }
    }
  },
  // The browser has no permission to enumerate or watch the user's Downloads folder.
  findDownloadedKey: async () => null,
  stopWatchingDownloads: () => Promise.resolve(),
  watchDownloads: async () => ({
    ok: false,
    unwatchable: true,
    message: translate('bots.google.setup.unwatchableDownloads', 'Select your downloaded key file manually.'),
  }),
  // The desktop save dialog is unavailable. Let the existing UI report this
  // instead of silently writing an app secret to the default download folder.
  async saveAppFile() {
    throw new Error('Google app file export requires a desktop save dialog.')
  },
}
