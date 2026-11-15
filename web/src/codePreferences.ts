import type {Editor} from '@tiptap/core'
// view.rs::last_lang is scoped to one opened editor, not a library preference.
const recent=new WeakMap<Editor,string>()
export const lastCodeLanguage=(editor:Editor)=>recent.get(editor)||'Plain Text'
export const rememberCodeLanguage=(editor:Editor,language:string)=>recent.set(editor,language)
export const resetCodeLanguage=(editor:Editor)=>recent.delete(editor)
