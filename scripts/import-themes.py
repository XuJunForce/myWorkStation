"""Adapt Quiet.md MIT document themes to scoped browser selectors.
Dark colours follow quiet-md/src/theme.rs::to_dark (OKLab matrices).
"""
from pathlib import Path
import re,math,colorsys
root=Path(__file__).resolve().parent.parent
clamp=lambda v,a=0,b=1:max(a,min(b,v))
def dark_color(match):
 s=match.group();alpha=1
 if s.startswith('#'):
  h=s[1:]
  if len(h) in (3,4):h=''.join(c*2 for c in h)
  if len(h)==8:alpha=int(h[6:],16)/255
  rgb=[int(h[i:i+2],16)/255 for i in (0,2,4)]
 elif s.lower() in ('white','black'):rgb=[1 if s.lower()=='white' else 0]*3
 else:
  vals=re.findall(r'[-\d.]+%?',s[s.index('(')+1:-1]);nums=[float(x.rstrip('%')) for x in vals]
  if s.startswith('hsl'):rgb=colorsys.hls_to_rgb(nums[0]/360,nums[2]/100,nums[1]/100)
  else:rgb=[nums[i]/(100 if '%' in vals[i] else 255) for i in range(3)]
  if len(nums)>3:alpha=nums[3]/(100 if '%' in vals[3] else 1)
 r,g,b=[v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4 for v in rgb]
 l=(.4122214708*r+.5363325363*g+.0514459929*b)**(1/3);m=(.2119034982*r+.6806995451*g+.1073969566*b)**(1/3);z=(.0883024619*r+.2817188376*g+.6299787005*b)**(1/3)
 ll=.2104542553*l+.7936177850*m-.0040720468*z;oa=1.9779984951*l-2.4285922050*m+.4505937099*z;ob=.0259040371*l+.7827717662*m-.8086757660*z
 t=clamp((math.hypot(oa,ob)-.04)/.10);t=t*t*(3-2*t);ll=clamp(1.137-.907*ll)+(clamp(ll,.62,.86)-clamp(1.137-.907*ll))*t
 l=(ll+.3963377774*oa+.2158037573*ob)**3;m=(ll-.1055613458*oa-.0638541728*ob)**3;z=(ll-.0894841775*oa-1.2914855480*ob)**3
 linear=[4.0767416621*l-3.3077115913*m+.2309699292*z,-1.2684380046*l+2.6097574011*m-.3413193965*z,-.0041960863*l-.7034186147*m+1.7076147010*z]
 enc=lambda v:clamp(v)*12.92 if clamp(v)<=.0031308 else 1.055*clamp(v)**(1/2.4)-.055
 return f'rgba({",".join(str(round(enc(v)*255)) for v in linear)},{alpha:.4f})'
colour=re.compile(r'#[a-fA-F0-9]{3,8}\b|(?:rgb|hsl)a?\([^)]*\)|\b(?:white|black)\b')
output=['/* Generated from Quiet.md MIT assets/themes/*.css; run scripts/import-themes.py. */']
for name in ['feishu','craft','notion','obsidian']:
 source=re.sub(r'/\*.*?\*/','',(root/f'web/public/themes/{name}.css').read_text(),flags=re.S)
 for dark in [False,True]:
  prefix=f'[data-document-theme="{name}"]'+('[data-theme="dark"]' if dark else '')
  surface=prefix+' :is(.source-document,.source-theme-sample,.native-preview)'
  body=prefix+' .writing-area'
  for selector,decl in re.findall(r'([^{}]+)\{([^{}]*)\}',source):
   selector=selector.strip()
   if selector==':root':sels=surface
   elif selector=='.page':
    sels=surface
    paper=re.search(r'background-color\s*:\s*([^;]+)',decl)
    if paper:
     value=colour.sub(dark_color,paper.group(1)) if dark else paper.group(1)
     output.append(prefix+'{--document-paper:'+value+'}')
    decl=re.sub(r'max-width\s*:[^;]+;','',decl)
   elif selector=='.title':sels=prefix+' :is(.doc-title,.sample-title)'
   else:
    selectors=[]
    for sel in selector.split(','):
     sel=sel.strip().replace('.task:checked','input[type="checkbox"]:checked').replace('.task-done','li[data-checked="true"]').replace('.task','input[type="checkbox"]').replace('.callout','[data-type="callout"]')
     selectors.append(body+' '+sel)
    sels=','.join(selectors)
   if dark:decl=colour.sub(dark_color,decl)
   output.append(sels+'{'+decl.strip()+'}')
   if selector=='pre':output.append(prefix+' .writing-area .code-block-node{'+decl.strip()+'}')
   if selector!=':root':
    sample_decl=re.sub(r'(-?\d+(?:\.\d+)?)px',lambda m:f'{float(m.group(1))*.78:g}px',decl)
    if selector=='.page':sample_sels=prefix+' .source-theme-sample'
    elif selector=='.title':sample_sels=prefix+' .sample-title';sample_decl=re.sub(r'line-height\s*:[^;]+;', 'line-height:1.25;',sample_decl)
    else:sample_sels=','.join(prefix+' .sample-body '+sel.strip().replace('.task-done','li[data-checked="true"]').replace('.task:checked','input[type="checkbox"]:checked').replace('.task','input[type="checkbox"]').replace('.callout','[data-type="callout"]') for sel in selector.split(','))
    output.append(sample_sels+'{'+sample_decl.strip()+'}')
   if selector not in (':root','.title'):
    scaled=re.sub(r'(-?\d+(?:\.\d+)?)px',lambda m:f'{float(m.group(1))*.28:g}px',decl)
    if selector=='.page':
     preview_sels=prefix+' .native-preview-body'
    else:
     preview_sels=','.join(prefix+' .native-preview-body '+sel.strip().replace('.callout','[data-type="callout"]').replace('.task-done','li[data-checked="true"]').replace('.task:checked','input[type="checkbox"]:checked').replace('.task','input[type="checkbox"]') for sel in selector.split(','))
    output.append(preview_sels+'{'+scaled.strip()+'}')
output.append('.source-document .writing-area{font:inherit;color:inherit}.document-frame,.document-frame .document-scroll{background:var(--document-paper,var(--page))}.source-document .doc-title{letter-spacing:normal}.source-theme-sample .sample-title{margin-bottom:20px}.source-theme-sample .sample-body{font:inherit}')
# Picker swatches: Quiet.md core/palette.rs::bg_swatch (Feishu), theme.rs::hue (others).
cell_names=['light-gray','light-red','light-orange','light-yellow','light-green','light-blue','light-purple','medium-gray','gray','red','orange','yellow','green','blue','purple']
feishu_swatches=['rgba(239,240,241,0.6)','#fde2e2','#feead2','#ffffcc','#d9f5d6','#e1eaff','#ece2fe','rgba(222,224,227,0.7)','rgba(187,191,196,0.5)','#fbbfbc','#fed4a4','#fffca3','#b7edb1','#bacefd','#cdb2fa']
craft_swatches=['#f5f5f5','#fef2f2','#fff7ed','#fefce8','#ecfdf5','#eff6ff','#f5f3ff','#ebebeb','#ebebeb','#ffe2e2','#ffedd4','#fef9c2','#d0fae5','#dbeafe','#ede9fe']
for name in ['feishu','craft','notion','obsidian']:
 for dark in [False,True]:
  values=feishu_swatches if name=='feishu' else craft_swatches
  decl=';'.join('--table-swatch-'+key+':'+(colour.sub(dark_color,value) if dark else value) for key,value in zip(cell_names,values))
  output.append(f'[data-document-theme="{name}"]'+('[data-theme="dark"]' if dark else '')+'{'+decl+'}')
# overlays.rs::size_picker uses feishu_theme::ud N100/N200/B300/B100.
for dark in [False,True]:
 values={'cell':'#f2f3f5','border':'#eff0f1','active':'#94b4ff','disabled':'#e0e9ff'}
 decl=';'.join('--insert-size-'+key+':'+(colour.sub(dark_color,value) if dark else value) for key,value in values.items())
 output.append(('[data-theme=dark]' if dark else ':root')+'{'+decl+'}')
(root/'web/src/nativeThemes.css').write_text('\n'.join(output)+'\n')
