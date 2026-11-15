import katex from 'katex'
// Quiet.md math.rs::is_block / render_html. Always use 18px display-style glyphs.
export function isBlockEquation(source:string){return source.includes('\n')||source.includes('\\tag')||/\\begin\n*\{(?:equation|split|align|gather|alignat|CD)\}/.test(source)}
const cache=new Map<string,string|null>()
export function equationHTML(source:string){if(!source.trim())return null;if(cache.has(source))return cache.get(source)!;let html:string|null=null;try{html=katex.renderToString('\\displaystyle '+source.trim(),{displayMode:isBlockEquation(source),output:'htmlAndMathml',throwOnError:true,trust:false,maxExpand:1000})}catch{}if(cache.size>=2000)cache.clear();cache.set(source,html);return html}
