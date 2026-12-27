type DocumentKey = Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>

export function isDocumentSelectAll(event: DocumentKey) {
 const modifier = /Mac/i.test(navigator.platform) ? event.metaKey : event.ctrlKey
 return modifier && !event.shiftKey && !event.altKey && (event.key.toLowerCase() === 'a' || event.code === 'KeyA')
}

export function isMacLineMovement(event: DocumentKey) {
 return /Mac/i.test(navigator.platform) && event.ctrlKey && !event.metaKey && !event.altKey &&
  ['a', 'e'].includes(event.key.toLowerCase())
}
