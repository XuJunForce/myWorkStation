"""Extract Quiet.md MIT language tables without maintaining a second keyword list."""
from pathlib import Path
import re,json,sys
root=Path(__file__).resolve().parent.parent
source=Path(sys.argv[1] if len(sys.argv)>1 else Path(__file__).resolve().parents[2] / 'quiet-md')
s=(source/'src/highlight.rs').read_text()
quoted=r'"(?:\\.|[^"\\])*"'
strings=lambda value:[json.loads(x) for x in re.findall(quoted,value)]
literals=strings(re.search(r'const C_LIKE_LITERALS[^=]*=\s*&\[(.*?)\];',s,re.S)[1])
configs={}
for match in re.finditer(r'((?:"[^"\n]+"\s*(?:\|\s*)?)+)=> Syntax\s*\{(.*?)\.\.Default::default\(\)\s*\}',s,re.S):
 names=strings(match[1]);body=match[2];config={}
 for key,value in re.findall(r'(\w+):\s*&\[(.*?)\],',body,re.S):config[key]=strings(value)
 q=re.search(r'quotes:\s*('+quoted+')',body)
 if q:config['quotes']=json.loads(q[1])
 block=re.search(r'block_comment:\s*Some\(\(('+quoted+'),\s*('+quoted+')\)\)',body)
 if block:config['block_comment']=[json.loads(block[1]),json.loads(block[2])]
 for key in re.findall(r'(\w+):\s*true',body):config[key]=True
 if 'literals: C_LIKE_LITERALS' in body:config['literals']=literals
 sigil=re.search(r'sigil_vars:\s*('+quoted+')',body)
 if sigil:config['sigil_vars']=json.loads(sigil[1])
 for name in names:
  value=dict(config)
  if 'sigil_vars: if lang' in body:value['sigil_vars']='$' if name=='PHP' else ''
  if 'line_comments: match lang' in body:
   value['line_comments']=['#']
   for cases,comments in re.findall(r'((?:"[^"\n]+"\s*(?:\|\s*)?)+)=>\s*&\[(.*?)\]',body,re.S):
    if name in strings(cases):value['line_comments']=strings(comments)
  configs[name]=value
langs=[]
for name,token,aliases in re.findall(r'\(("[^"\n]+"),\s*("[^"\n]+"),\s*&\[(.*?)\]\)',(source/'crates/core/src/lang.rs').read_text()):langs.append([json.loads(name),json.loads(token),strings(aliases)])
if len(configs)<50 or len(langs)<60:raise RuntimeError('incomplete source extraction')
(root/'web/src/codeSyntaxData.json').write_text(json.dumps({'languages':langs,'syntax':configs},ensure_ascii=False,indent=1)+'\n')
print(f'Imported {len(langs)} languages and {len(configs)} lexer configurations')
