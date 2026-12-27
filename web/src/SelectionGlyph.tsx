// The 20px grid keeps different glyphs on the same optical baseline at 1x and 2x.
const glyphs={
 list:<><path d="M7.5 4h10M7.5 10h10M7.5 16h10"/><g fill="currentColor" stroke="none">{[4,10,16].map(y=><circle key={y} cx="3.5" cy={y} r="1.05"/>)}</g></>,
 left:<path d="M3.25 4h13.5M3.25 7h7.5M3.25 10h13.5M3.25 13h7.5M3.25 16h13.5"/>,
 center:<path d="M3.25 4h13.5M6.25 7h7.5M3.25 10h13.5M6.25 13h7.5M3.25 16h13.5"/>,
 right:<path d="M3.25 4h13.5M9.25 7h7.5M3.25 10h13.5M9.25 13h7.5M3.25 16h13.5"/>,
 bold:<path d="M5.5 3.25h4.85a3.375 3.375 0 0 1 0 6.75H5.5m0 0h5.75a3.375 3.375 0 0 1 0 6.75H5.5V3.25" strokeWidth="1.65"/>,
 strike:<path d="M14.4 5.8C13.4 2 6.1 2.2 6.1 6c0 .55.15 1.1.58 1.55M4.1 10.2h11.8M5.5 14c.85 3.85 8.6 3.85 8.6-.15 0-1.9-1.2-2.8-3.8-3.65"/>,
 italic:<path d="M7.45 4h7.8M4.75 16h7.8M11.5 4l-3 12" strokeWidth="1.65"/>,
 underline:<path d="M5.75 3.25v4.6a4.25 4.25 0 0 0 8.5 0v-4.6M3.25 16.4h13.5"/>,
 link:<path d="M14.25 9.1l.82-1.06a3.21 3.21 0 1 0-5.08-3.92L8.35 6.26a3.85 3.85 0 0 0 1.73 5.93M5.75 10.9l-.82 1.06a3.21 3.21 0 1 0 5.08 3.92l1.64-2.14a3.85 3.85 0 0 0-1.73-5.93"/>,
 code:<path d="m6.5 5.3-4.75 4.75 4.75 4.7m7-9.45 4.75 4.75-4.75 4.7M11 2.75 9 17.25"/>,
 color:<path d="m5.25 15.8 4.25-10.65a.55.55 0 0 1 1 0l4.25 10.65m-7.5-4.5h5.5" strokeWidth="1.3"/>,
 blocks:<><rect x="3.25" y="3.4" width="5" height="5" rx=".8"/><rect x="11.25" y="3.25" width="5" height="5" rx=".8" transform="rotate(45 13.75 5.75)"/><rect x="3.25" y="11.6" width="5" height="5" rx=".8"/><rect x="11.6" y="11.6" width="5" height="5" rx=".8"/></>,
 quote:<path d="M3.5 4.75h12.5M3.5 10H10M3.5 15.25h4m2.75 1.55q0-5.25 5.4-5.25h1.6m-2.6-2.85 2.85 2.85-2.85 2.85"/>,
 copy:<><rect x="3.25" y="6.5" width="9" height="10.25" rx="2.6"/><path d="M7.5 6.5v-.65a2.6 2.6 0 0 1 2.6-2.6h4.05a2.6 2.6 0 0 1 2.6 2.6v5.55a2.6 2.6 0 0 1-2.6 2.6h-1.9"/></>,
 comment:<path d="M4 4h12a.8.8 0 0 1 .8.8v8.45a.8.8 0 0 1-.8.8h-3l-3 2.3-3-2.3H4a.8.8 0 0 1-.8-.8V4.8A.8.8 0 0 1 4 4Zm3 5h6"/>,
}
export type SelectionGlyphName=keyof typeof glyphs

export function SelectionGlyph({name}:{name:SelectionGlyphName}){
 return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">{glyphs[name]}</svg>
}
