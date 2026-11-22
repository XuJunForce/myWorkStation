// Decorate rendered links without changing saved Markdown.
(()=>{
 if(document.documentElement.dataset.mwsCitationsLoaded)return;
 document.documentElement.dataset.mwsCitationsLoaded='true';
 const workstation=new URL(__MWS_WORKSTATION_ORIGIN__);
 const allowedOrigin=origin=>{try{const url=new URL(origin);return url.protocol===workstation.protocol&&url.port===workstation.port&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)}catch{return false}};
 const titles=new Map();let active=null,frame=0,parentOrigin=workstation.origin;
 const card=document.createElement('div');card.className='mws-kb-card';card.id='mws-kb-card';card.role='tooltip';card.hidden=true;
 const label=document.createElement('div');label.className='mws-kb-card-label';
 const icon=document.createElementNS('http://www.w3.org/2000/svg','svg');icon.setAttribute('viewBox','0 0 24 24');icon.setAttribute('aria-hidden','true');
 const path=document.createElementNS('http://www.w3.org/2000/svg','path');path.setAttribute('d','M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z M14 2v6h6 M8 13h8 M8 17h6');icon.append(path);label.append(icon,document.createTextNode('知识库'));
 const title=document.createElement('div');title.className='mws-kb-card-title';card.append(label,title);

 const start=()=>{
  document.body.append(card);
  const article=link=>{
   try{
    const raw=link.getAttribute('href')||'',url=new URL(raw,raw.startsWith('/writing/articles/')?workstation:location.href);
    if(!allowedOrigin(url.origin))return null;
    const id=/^\/writing\/articles\/([\w-]+)\/?$/.exec(url.pathname)?.[1]||null;
    if(id&&raw.startsWith('/writing/articles/'))link.href=url.href;
    return id;
   }catch{return null}
  };

  // Older CLI answers sometimes escaped the Markdown parentheses, rendering
  // [6](<autolink>) as separate text nodes. Hide that wrapper in the view too.
  const cleanWrapper=link=>{
   if(!/^https?:\/\//.test(link.textContent.trim()))return;
   const before=[],after=[];
   for(let node=link.previousSibling;node&&node.nodeType!==1;node=node.previousSibling)if(node.nodeType===3)before.unshift(node);
   for(let node=link.nextSibling;node&&node.nodeType!==1;node=node.nextSibling)if(node.nodeType===3)after.push(node);
   const prefix=before.map(n=>n.data).join('').match(/\[\d+\]\s*\\?\(\s*$/),suffix=after.map(n=>n.data).join('').match(/^\s*\\?\)/);
   if(!prefix||!suffix)return;
   let remaining=prefix[0].length;
   for(const node of [...before].reverse()){const count=Math.min(remaining,node.data.length);if(count)node.data=node.data.slice(0,-count);remaining-=count;if(!remaining)break}
   remaining=suffix[0].length;
   for(const node of after){const count=Math.min(remaining,node.data.length);if(count)node.data=node.data.slice(count);remaining-=count;if(!remaining)break}
  };

  const position=()=>{
   if(!active||card.hidden)return;
   const rect=active.getBoundingClientRect(),width=card.offsetWidth,height=card.offsetHeight;
   card.style.left=Math.max(12,Math.min(rect.left,innerWidth-width-12))+'px';
   card.style.top=Math.max(12,rect.bottom+height+20<innerHeight?rect.bottom+8:rect.top-height-8)+'px';
  };

  const hide=()=>{
   if(active)active.removeAttribute('aria-describedby');
   active=null;
   card.hidden=true;
  };

  const show=link=>{
   active=link;
   title.textContent=titles.get(link.dataset.mwsArticle)||'正在读取来源…';
   card.hidden=false;
   link.setAttribute('aria-describedby',card.id);
   position();
   parent.postMessage({type:'mws-openwebui-source-request',articleId:link.dataset.mwsArticle},parentOrigin);
  };

  const decorate=()=>{
   frame=0;
   for(const link of document.querySelectorAll('a[href]')){
    if(link.closest('pre,code,[contenteditable="true"]'))continue;
    const id=article(link);if(!id)continue;
    cleanWrapper(link);
    link.style.setProperty('--mws-kb-text-size',getComputedStyle(link.parentElement).fontSize);
    link.classList.add('mws-kb-reference');
    link.dataset.mwsArticle=id;
    link.target='_blank';
    link.rel='noopener noreferrer';
    link.setAttribute('aria-label','知识库：'+(titles.get(id)||'查看来源文档'));
    const previous=link.previousElementSibling;let adjacent=true;
    for(let node=link.previousSibling;node&&node!==previous;node=node.previousSibling){if(node.nodeType===3&&node.textContent.trim())adjacent=false}
    const duplicate=adjacent&&previous?.dataset.mwsArticle===id;
    if(duplicate)link.setAttribute('data-mws-duplicate','');else link.removeAttribute('data-mws-duplicate');
   }
   if(active&&!active.isConnected)hide();
  };

  const schedule=()=>{if(!frame)frame=requestAnimationFrame(decorate)};
  new MutationObserver(records=>{if(records.some(record=>!card.contains(record.target)))schedule()}).observe(document.body,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['href']});

  document.addEventListener('pointerover',event=>{const link=event.target.closest?.('.mws-kb-reference');if(link&&link!==active)show(link)});
  document.addEventListener('pointerout',event=>{if(event.target.closest?.('.mws-kb-reference')&&!event.relatedTarget?.closest?.('.mws-kb-reference'))hide()});
  document.addEventListener('focusin',event=>{if(event.target.matches?.('.mws-kb-reference'))show(event.target)});
  document.addEventListener('focusout',event=>{if(event.target.matches?.('.mws-kb-reference'))hide()});
  document.addEventListener('keydown',event=>{if(event.key==='Escape')hide()});
  addEventListener('scroll',hide,true);addEventListener('resize',position);

  addEventListener('message',event=>{
   if(event.source!==parent||!allowedOrigin(event.origin))return;
   parentOrigin=event.origin;
   if(event.data?.type!=='mws-openwebui-source')return;
   const {articleId,title:sourceTitle,found}=event.data;if(typeof articleId!=='string'||typeof sourceTitle!=='string')return;
   titles.set(articleId,found?sourceTitle:'来源文档已删除或不可用');
   for(const link of document.querySelectorAll('.mws-kb-reference'))if(link.dataset.mwsArticle===articleId)link.setAttribute('aria-label','知识库：'+titles.get(articleId));
   if(active?.dataset.mwsArticle===articleId){title.textContent=titles.get(articleId);position()}
  });

  decorate();
 };

 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
