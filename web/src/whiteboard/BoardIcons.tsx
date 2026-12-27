import type {ReactNode} from 'react'

// Keep strokes in the icon's coordinate space. The dock uses the 22 px
// originals, while the title bar and the navigator have smaller controls.
const tools={
  library:<g strokeWidth="1.82">
    <path d="m9.6 6.35 1.16-4.08a.94.94 0 0 1 1.17-.62L18.7 3.6a.96.96 0 0 1 .66 1.18l-1.75 6.38a.94.94 0 0 1-1.11.66l-1.34-.38" stroke="#ffc609"/>
    <path d="M8.6 17a5.07 5.07 0 1 1 3.47-4.0" stroke="#6169e5"/>
    <path d="m13.6 9.5 5.37 9.25H8.26Z" stroke="#f76964"/>
  </g>,
  shape:<rect x="2.6" y="4.5" width="16.8" height="13" rx="2.8"/>,
  text:<path d="M3.5 6.3V3.5h15v2.8M11 4v14.3m-2.8 0h5.6" strokeLinecap="butt" strokeWidth="1.85"/>,
  sticky:<>
    <path d="M3 4.3A1.3 1.3 0 0 1 4.3 3h13.4A1.3 1.3 0 0 1 19 4.3v9.2L13.5 19H4.3A1.3 1.3 0 0 1 3 17.7Z" strokeWidth="1.6"/>
    <path d="M13 19v-4.4a1.4 1.4 0 0 1 1.4-1.4H19Z" fill="currentColor" strokeWidth="1.25"/>
  </>,
  line:<path d="M2.6 18.5H7a2 2 0 0 0 2-2V9.6a2 2 0 0 1 2-2h8M14.6 3l4.6 4.6-4.6 4.6" strokeWidth="1.8"/>,
  section:<g strokeWidth="1.86" transform="translate(.3 0) scale(.98)">
    <rect x="1.3" y="3.4" width="9" height="6.4" rx=".8"/>
    <path d="M13 5.2h6a1.3 1.3 0 0 1 1.3 1.3v10.7a1.3 1.3 0 0 1-1.3 1.3H4.2a1.3 1.3 0 0 1-1.3-1.3v-4.9" strokeLinecap="butt"/>
  </g>,
  table:<><rect x="2.6" y="3.5" width="16.8" height="15" rx="1"/><path d="M3 11h16M8.2 4v14M13.8 4v14"/></>,
  pen:<g strokeWidth="1.76" transform="translate(.04 1.22) scale(.989 .955)">
    <path d="M2.7 10.8 11.9 1.7a2.45 2.45 0 0 1 3.45 3.48l-9.2 9.1H2.7zM10.1 3.5l3.4 3.4"/>
    <path d="m2.8 10.8 3.35 3.48H2.7Z" fill="currentColor"/>
    <path d="M2.5 18.45c2.35 1.3 6.8-4.05 9.15-3.3 2.93.9-1.9 3.86-.48 4.46 1.38.58 5.36-3.55 8-.52"/>
  </g>,
  mind:<path d="M7.85 3.6a4 4 0 0 0-4 4v6.8a4 4 0 0 0 4 4M1.2 11h6.8m3.5-7.4h8.7M11.5 11h8.7m-8.7 7.4h8.7" strokeWidth="1.85"/>,
  assets:<g strokeWidth="1.88" strokeLinecap="butt" transform="translate(-.18 -.25)">
    <path d="M11.9 20.1a9.27 9.27 0 1 1 8.43-8.09M7.1 13a4.8 4.8 0 0 0 7.42 0M14.5 17.55h7.25m-3.63-3.62v7.25"/>
    <path d="M8.25 7.65v2.98m5.5-2.98v2.98" strokeLinecap="butt"/>
  </g>,
  picture:<><rect x="2.65" y="2.25" width="16.7" height="16.7" rx=".6" strokeWidth="1.78"/><path fill="currentColor" stroke="none" d="M5.2 5.0H8v2.75H5.2zM5.1 16.35l4.3-4.7 1.95 1.96 5.45-5.42v8.16Z"/></>,
  tools:<g fill="currentColor" stroke="none">{Array.from({length:9},(_,i)=>
    <circle key={i} cx={4.17+i%3*6.83} cy={3.5+Math.floor(i/3)*7.3} r={i===4?2.78:i%2?2.33:1.81}/>)}</g>,
  comment:<path d="M2.7 4.4q0-1 1-1h14.6q1 0 1 1v10.2q0 1-1 1h-4L11 18.7l-3.3-3.1h-4q-1 0-1-1ZM7.6 9.7h6.8" strokeWidth="1.8"/>,
  threads:<g strokeWidth="2.04" transform="translate(1.57 .17) scale(.95 .98)">
    <path d="M6.5 19H3.4a1 1 0 0 1-1-1V2.5a1 1 0 0 1 1-1H16a1 1 0 0 1 1 1v4.8" strokeLinecap="butt"/>
    <path d="M8 10.7a1 1 0 0 1 1-1h10.1a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1h-1.8l-2.6 2.18q-.7.57-1.34 0l-2.6-2.18H9a1 1 0 0 1-1-1Z"/>
    <path d="M12.3 13.7h3.6" strokeWidth="1.75"/>
  </g>,
  undo:<path d="M8.1 2.6 3.4 7.3l4.7 4.8M3.8 7.3H13a6.05 6.05 0 0 1 0 12.1H9.7" strokeWidth="1.8"/>,
  redo:<path d="M13.9 2.6l4.7 4.7-4.7 4.8M18.2 7.3H9a6.05 6.05 0 0 0 0 12.1h3.3" strokeWidth="1.8"/>,
  move:<path strokeWidth="1.7" transform="translate(.05 .91) scale(.936 .934)" d="m6.05 12.5-1.5-6.8a1.55 1.55 0 0 1 3.03-.64l1.43 5.54-.74-7.35a1.46 1.46 0 0 1 2.9-.33l.95 7.48.85-6.04a1.55 1.55 0 0 1 3.06.43l-.75 7.17 1.77-4.9a1.47 1.47 0 0 1 2.79.91l-2.41 8.18c-.87 2.88-3.1 4.21-5.94 4.21-2.6 0-4.52-1.41-5.98-3.52l-3.4-4.85a1.5 1.5 0 0 1 2.24-1.98Z"/>,
  edit:<g fill="currentColor" stroke="none">
    <path d="m5.2 15.5.52-2.45 8.63-8.63 2.23 2.23-8.63 8.63-2.36.57a.31.31 0 0 1-.39-.35ZM15.4 3.4l.89-.9a1.07 1.07 0 0 1 1.51 0l.73.73a1.08 1.08 0 0 1 0 1.5l-.9.91Z"/>
    <rect x="2.6" y="18.55" width="18.3" height="1.8" rx=".9"/>
  </g>,
  link:<path transform="translate(.77 .73) scale(.94)" d="M10.9 12.7a3.95 3.95 0 0 1-1.05-5.6l2.32-3.17a4.06 4.06 0 0 1 6.61 4.72L17.1 10.9M12.65 9.9a3.95 3.95 0 0 1 1.05 5.6l-2.32 3.17a4.06 4.06 0 0 1-6.61-4.72l1.68-2.25" strokeWidth="1.96"/>,
  search:<g strokeWidth="1.88" transform="translate(.25 .05) scale(.99)"><circle cx="9.8" cy="9.36" r="7.72"/><path d="m15.4 14.96 4.92 4.91"/></g>,
  more:<g fill="currentColor" stroke="none">{[3.2,11.4,19.6].map(x=><circle key={x} cx={x} cy={11} r="1.83"/>)}</g>,
  plus:<path d="M2.5 11h17M11 2.5v17" strokeWidth="1.8"/>,
  minus:<path d="M2.5 11h17" strokeWidth="1.8"/>,
  help:<><circle cx="11" cy="11" r="9.25" strokeWidth="1.85"/><path d="M8.3 8.25C8.6 5 14.1 5 14.1 8c0 2.5-3.1 2.45-3.1 5" strokeWidth="2.1" strokeLinecap="butt"/><circle cx="11" cy="15.8" r="1.05" fill="currentColor" stroke="none"/></>,
  close:<path d="m4 4 14 14M4 18 18 4" strokeWidth="1.78"/>,
}
export type Glyph=keyof typeof tools
export function ToolIcon({name,size=22}:{name:Glyph;size?:number}){
  return <svg width={size} height={size} viewBox="0 0 22 22" stroke="currentColor" fill="none" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{tools[name]}</svg>
}
export function BoardIcon(){
  return <svg width="32" height="32" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="wb-board-icon">
    <path stroke="currentColor" d="M7 20.3V10.7a2.8 2.8 0 0 1 2.8-2.8h13.1a2.8 2.8 0 0 1 2.8 2.8M7 25.1c1.8-1.2 3.65-2.6 4.75-2.18 1 .38-1.1 2.53.57 2.79q1.21.21 2.8-.93" strokeWidth="2" strokeLinecap="round"/>
    <path fill="currentColor" d="m17.45 19.15 5.2-5.18a2.49 2.49 0 0 1 3.53 3.53l-5.32 5.29q-.4.42-1 .5l-2.22.06q-1.04.04-.97-1.03l.13-2.05q.05-.57.65-1.12Z"/>
  </svg>
}

const gray='var(--wb-template-gray)',green='var(--wb-template-green)'
const gold='var(--wb-template-gold)',orange='var(--wb-template-orange)'
const recommendationIcons:Record<string,ReactNode>={
  timeline:<>
    <rect x="2.5" y="1.7" width="11" height="5.8" rx="1" fill={green}/>
    <rect x="1.7" y="9.35" width="16.6" height="1.3" rx=".45" fill={gray}/>
    <rect x="6.8" y="12.5" width="11" height="5.8" rx="1" fill={green}/>
  </>,
  org:<>
    <path d="M10 6v4.1M5.8 13V11a.9.9 0 0 1 .9-.9h6.6a.9.9 0 0 1 .9.9v2" strokeWidth="1.45" fill="none" stroke={gray}/>
    <rect x="6.7" y="2.5" width="6.6" height="5" rx=".95" fill={gold}/>
    <g fill="var(--wb-template-purple)">{[2.5,10.8].map(x=><rect key={x} x={x} y="12.5" width="6.7" height="5" rx=".95"/>)}</g>
  </>,
  system:<>
    <rect x="1.7" y="2.5" width="7.5" height="9.2" rx=".5" fill={green}/>
    <rect x="10.8" y="8.3" width="7.5" height="9.2" rx=".5" fill={green}/>
    <rect x="10.8" y="2.5" width="7.5" height="4.2" rx=".5" fill={gray}/>
    <rect x="1.7" y="13.3" width="7.5" height="4.2" rx=".5" fill={gray}/>
  </>,
  mind:<g strokeLinecap="round" fill="none" transform="translate(.15 -.28)">
    <path d="M7 2.9q-1.85 0-2.4 3.1-.7 3.8-2.7 4 2 .2 2.7 4 .55 3.1 2.4 3.1M2 10h5.6" stroke={gray} strokeWidth="1.35"/>
    <circle cx="2.7" cy="10" r="1.65" fill={gray}/>
    <path d="M11 3.3h6.6M11 10h6.6M11 16.7h6.6" stroke={orange} strokeWidth="1.7"/>
  </g>,
  flywheel:<g fill={green} transform="translate(1.65 .0) scale(.99)">{[0,120,240].map(r=><path key={r} transform={'rotate('+r+' 10 10)'} d="M2.56 4.97A9 9 0 0 1 16.68 3.98l1.48-1.02-.46 3.95-4-1.02 1.32-.83A7 7 0 0 0 4.43 5.75Z"/>)}</g>,
  pyramid:<>
    <path fill={orange} d="m9.26 2.2a.84.84 0 0 1 1.48 0l5.04 9.12H4.23Z"/>
    <path fill="var(--wb-template-indigo)" d="M4.23 11.32h11.55l2.99 5.4a.83.83 0 0 1-.74 1.24H1.97a.83.83 0 0 1-.74-1.24Z"/>
  </>,
  mobile:<>
    <path fill="var(--wb-selection)" fillRule="evenodd" d="M4.25 2.6q0-1.35 1.35-1.35h8.8q1.35 0 1.35 1.35v14.8q0 1.35-1.35 1.35H5.6q-1.35 0-1.35-1.35ZM6.25 3v10.75h7.5V3Z"/>
    <circle cx="10" cy="16.25" r="1.18" fill={orange}/>
  </>,
  retro:<>
    <path fill={gold} d="M6.9 15a7.55 7.55 0 1 1 6.2 0v.1q0 1.4-1.3 1.4H8.2q-1.3 0-1.3-1.4Z"/>
    <rect x="7.5" y="17.8" width="5" height="1.55" rx=".775" fill={gold}/>
    <path fill={gray} d="M11 5.3q0-.85-.7-.25L6.78 8.9q-.62.73.35.73H9v2.54q0 .94.72.3l3.44-3.93q.66-.73-.33-.73H11Z"/>
  </>,
}
export function RecommendIcon({name}:{name:string}){
  return <svg width="20" height="20" viewBox="0 0 20 20" aria-hidden="true">{recommendationIcons[name]}</svg>
}
export function TemplateIcon(){
  return <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden="true">
    <circle cx="7" cy="12.5" r="6" fill="#5a65f5"/>
    <rect x="9.5" y="1.9" width="11" height="11" rx="1.7" transform="rotate(15 15 7.4)" fill="#ffc609"/>
    <path fill="#f54a45" d="M12.5 9.9a1 1 0 0 1 1.73 0l5.18 8.93a1 1 0 0 1-.87 1.5H8.22a1 1 0 0 1-.87-1.5Z"/>
  </svg>
}
