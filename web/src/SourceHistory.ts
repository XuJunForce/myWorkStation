import {Extension} from '@tiptap/core'
import {history,undo,redo} from '@tiptap/pm/history'
// app.rs::open creates a fresh editor: loading is never an undoable edit.
// Keep the ProseMirror history key so Tiptap commands and depth checks agree.
export const SourceHistory=Extension.create({name:'sourceHistory',
 addCommands(){return {undo:()=>({state,dispatch})=>undo(state,dispatch),redo:()=>({state,dispatch})=>redo(state,dispatch)}},
 addKeyboardShortcuts(){return {'Mod-z':()=>this.editor.commands.undo(),'Shift-Mod-z':()=>this.editor.commands.redo(),'Mod-y':()=>this.editor.commands.redo(),'Mod-я':()=>this.editor.commands.undo(),'Shift-Mod-я':()=>this.editor.commands.redo()}},
 addProseMirrorPlugins(){const plugin=history({newGroupDelay:700}),field=plugin.spec.state!;plugin.spec.state={...field,apply(tr,value,oldState,newState){return tr.getMeta('preventUpdate')===true?field.init({},newState):field.apply(tr,value,oldState,newState)}};return [plugin]},
})
