import {paperSwatches} from './calloutStyle'

// Shared only by paper exports. The interactive editor keeps its own theme.
export const documentPaperCSS=`
 :root { ${paperSwatches}; print-color-adjust: exact; -webkit-print-color-adjust: exact; }
 ol, ul { padding-left: 1.5em; }
 :is(ol,ul:not([data-type=taskList])) > li::marker { color: #3370ff; }
 [data-person-mention] { background: var(--callout-light-blue); color: var(--color-blue); padding: .06em .42em; border-radius: 1em; }
 [data-document-role=caption] { color: var(--color-gray); font-size: .875em; margin-block: .35em; text-align: center; break-before: avoid; }
 [data-document-role=board] { font-size: .875em; background: #f5f6f7; text-align:center; padding: 1em; border-radius: 6px; }
 [data-document-role=board]:before { content: '飞书画板 · '; }
 .doc-board { margin: 1em 0; break-inside: avoid; }
 .doc-board-art svg { display: block; width: 100%; height: auto; max-height: 80vh; }
 .doc-board-caption { color: #646a73; font-size: .875em; text-align: center; }
 .doc-board-caption a { margin-inline-start: 1em; }
 [data-type=columns] { display: grid; gap: 20px; margin: 1em 0; }
 [data-type=column] { min-width: 0; }
 [data-type=column] > img { display: block; margin-inline: auto; }
 [data-type=callout] { display: flex; gap: .65em; padding: 1em; border-radius: .5em; }
 [data-type=callout][data-callout-border]:not([data-callout-border=none]) { border-style: solid; border-width: 1px; }
 [data-type=callout] .callout-body { min-width: 0; }
 :is([data-type=column],.callout-body) > :first-child { margin-top: 0; }
 :is([data-type=column],.callout-body) > :last-child { margin-bottom: 0; }
 [data-text-highlight] { padding-block: .12em; }
 img,video { height: auto; max-width: 100%; }
 table { max-width: 100%; min-width: 0 !important; }
 td,th { overflow-wrap: anywhere; }
 .callout-icon { flex: none; }
`
