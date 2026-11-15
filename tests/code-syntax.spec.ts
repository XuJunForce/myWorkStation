import {test,expect} from '@playwright/test'
import {codeSpans,filterCodeLanguages,resolveLanguage,languageName,languageToken,codeLanguages} from '../web/src/codeSyntax'
const tokens=(lang:string,text:string)=>codeSpans(lang,text).map(s=>[text.slice(s.from,s.to),s.kind])
test('ported source lexer fixtures keep token kinds and Unicode offsets',()=>{
 expect(tokens('Rust','fn main() {\n    println!("hi"); // x\n    let n: u8 = 3;\n}')).toEqual([['fn','keyword'],['main','function'],['println!','function'],['"hi"','string'],['// x','comment'],['let','keyword'],['u8','class-name'],['3','number']])
 expect(tokens('HTML','<a href="x">t</a>')).toEqual([['a','tag'],['href','attr-name'],['"x"','string'],['a','tag']])
 expect(tokens('Python','x = f"a{b}"\n"""l1\nl2"""')).toEqual([['f"a{b}"','string'],['"""l1\nl2"""','string']])
 expect(tokens('Plain Text','fn main() {}')).toEqual([])
 expect(tokens('JavaScript','const 中文😀 = "安全<script>"; // 注释😀')).toEqual([['const','keyword'],['"安全<script>"','string'],['// 注释😀','comment']])
 expect(tokens('SQL','SELECT COUNT(*) FROM notes WHERE done = TRUE')).toEqual([['SELECT','keyword'],['COUNT','function'],['FROM','keyword'],['WHERE','keyword'],['TRUE','boolean']])
 expect(tokens('CSS','.a { color: #fff; width: 12px }')).toEqual([['.a','class-name'],['color','function'],['#fff','number'],['width','function'],['12px','number']])
 expect(tokens('Diff','+new\n-old\n@@ line')).toEqual([['+new','string'],['-old','tag'],['@@ line','function']])
})
test('source language list, aliases, prefix and subsequence resolution remain intact',()=>{
 expect(codeLanguages).toHaveLength(71);for(const [name,token] of codeLanguages){expect(languageName(token)).toBe(name);expect(languageToken(name)).toBe(token)}
 expect(resolveLanguage('shell')).toBe('Bash');expect(resolveLanguage('py')).toBe('Python');expect(resolveLanguage('pyt')).toBe('Python');expect(resolveLanguage('c++')).toBe('C++');expect(resolveLanguage('tsx')).toBe('TypeScript');expect(languageName('unknown-language')).toBe('unknown-language');expect(filterCodeLanguages('java')).toEqual(['Java','JavaScript']);expect(filterCodeLanguages('zzzz')).toEqual([])
})
