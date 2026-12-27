// Adapt the embedded Open WebUI presentation without changing saved chats.
(()=>{
 if(document.documentElement.dataset.mwsCitationsLoaded)return;
 document.documentElement.dataset.mwsCitationsLoaded='true';
 const workstation=new URL(__MWS_WORKSTATION_ORIGIN__);
 const allowedOrigin=origin=>{try{const url=new URL(origin);return url.protocol===workstation.protocol&&url.port===workstation.port&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)}catch{return false}};
 const titles=new Map(),requestedMessageLinks=new WeakMap();
 let frame=0,parentOrigin=workstation.origin;
 const localParent=new URL(workstation);
 localParent.hostname=location.hostname;
 if(allowedOrigin(localParent.origin))parentOrigin=localParent.origin;
 const imageGalleries=new Map();
 const originalImagePath=/^\/workstation\/article-assets\/[0-9a-f]{32}\.(?:png|jpe?g|webp|gif)$/;

 function createImageGallery(content){
  const gallery=document.createElement('section');
  gallery.className='mws-kb-gallery';
  gallery.setAttribute('aria-label','原文图片');
  const header=document.createElement('div');header.className='mws-kb-gallery-header';
  const heading=document.createElement('span');heading.className='mws-kb-gallery-heading';
  const navigation=document.createElement('div');navigation.className='mws-kb-gallery-navigation';
  const track=document.createElement('div');track.className='mws-kb-gallery-track';track.dir='ltr';
  const arrow=(label,direction)=>{
   const button=document.createElement('button');button.type='button';button.setAttribute('aria-label',label);
   button.dataset.direction=direction;
   button.addEventListener('click',()=>{
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const [first,second]=track.children;
    const step=second?second.offsetLeft-first.offsetLeft:track.clientWidth;
    track.scrollBy({left:(direction==='next'?1:-1)*step,behavior:reduced?'auto':'smooth'});
   });
   return button;
  };
  const previous=arrow('向左浏览原图','previous'),next=arrow('向右浏览原图','next');
  const updateNavigation=()=>{
   const remaining=track.scrollWidth-track.clientWidth;
   navigation.hidden=remaining<=1;
   previous.disabled=track.scrollLeft<=1;
   next.disabled=remaining-track.scrollLeft<=1;
  };
  track.addEventListener('scroll',updateNavigation,{passive:true});
  const resize=new ResizeObserver(updateNavigation);resize.observe(track);
  navigation.append(previous,next);header.append(heading,navigation);gallery.append(header,track);
  content.after(gallery);
  return {gallery,heading,track,resize,updateNavigation,pictures:[]};
 }

 function updateImageGalleries(){
  const groups=new Map();
  for(const image of document.querySelectorAll('.chat-assistant button > img[data-cy="image"][src*="/workstation/article-assets/"]')){
   const url=new URL(image.src,location.href);
   if(url.origin!==location.origin||!originalImagePath.test(url.pathname))continue;
   const button=image.parentElement;
   const wrapper=button.parentElement.parentElement;
   const row=wrapper.parentElement;
   // A native attachment row is a sibling of the response body, unlike Markdown images.
   if(!row.classList.contains('flex-wrap'))continue;
   const content=row.parentElement.querySelector(':scope > [id="response-content-container"]');
   if(!content)continue;
   if(!groups.has(content))groups.set(content,[]);
   groups.get(content).push({row,wrapper,button,src:url.href,alt:image.alt||'原图'});
  }
  for(const [content,pictures] of groups){
   // Leave native nodes in place so streaming and saved-chat updates still own them.
   const state=imageGalleries.get(content)||createImageGallery(content);
   imageGalleries.set(content,state);
   if(content.nextElementSibling!==state.gallery)content.after(state.gallery);
   if(pictures.length===state.pictures.length&&pictures.every((picture,index)=>{
    const old=state.pictures[index];
    return old.button===picture.button&&old.src===picture.src&&old.alt===picture.alt;
   }))continue;
   clearNativeImages(state.pictures);
   state.pictures=pictures;
   state.heading.textContent=`原文图片 · ${pictures.length} 张`;
   state.track.replaceChildren(...pictures.map(({row,wrapper,button,src,alt})=>{
    row.setAttribute('data-mws-kb-image-row','');
    wrapper.setAttribute('data-mws-kb-original','');
    const tile=document.createElement('button');tile.type='button';tile.className='mws-kb-gallery-item';
    tile.setAttribute('aria-label','查看原图：'+alt);
    const image=document.createElement('img');image.src=src;image.alt='';image.draggable=false;image.decoding='async';
    const caption=document.createElement('span');caption.dir='auto';caption.textContent=alt;caption.title=alt;
    tile.append(image,caption);
    tile.addEventListener('click',()=>{tile.focus({preventScroll:true});button.click()});
    return tile;
   }));
   state.updateNavigation();
  }
  for(const [content,state] of imageGalleries){
   if(groups.has(content))continue;
   clearNativeImages(state.pictures);
   state.resize.disconnect();state.gallery.remove();imageGalleries.delete(content);
  }
 }

 function clearNativeImages(pictures){
  for(const {row,wrapper} of pictures){
   row.removeAttribute('data-mws-kb-image-row');
   wrapper.removeAttribute('data-mws-kb-original');
  }
 }

 const start=()=>{
  if(parent!==window){
   const quietTitles=[
    /^(?:chat (?:finished|completed)|(?:successfully )?copied\b.*\bclipboard|copying to clipboard was successful|path copied|pasted(?: successfully)?)[.!?]*$/i,
    /^(?:[对對][话話](?:已)?完成|.*(?:已|成功)[复複][制製].*剪[贴貼][板簿]|路[径徑]已[复複][制製]|(?:已|成功)(?:粘贴|貼上)|(?:粘贴|貼上)成功)[。！!]*$/,
   ];
   const dismissQuietToasts=()=>{
    for(const toast of document.querySelectorAll('[data-sonner-toast]:not([data-mws-quiet-toast])')){
     if(toast.matches('[data-type="error"],[data-type="warning"],[data-type="loading"]'))continue;
     // Background chat completions use Open WebUI's notification card.
     const notification=toast.matches('[data-styled="false"]')&&toast.querySelector(':scope > [role="status"] > button');
     const text=toast.querySelector('[data-title]')?.textContent.trim()||'';
     if(!notification&&!quietTitles.some(pattern=>pattern.test(text)))continue;
     toast.setAttribute('data-mws-quiet-toast','');
     (notification||toast.querySelector('[data-close-button]'))?.click();
    }
   };
   new MutationObserver(dismissQuietToasts).observe(document.body,{childList:true,characterData:true,subtree:true});
   dismissQuietToasts();
  }
  const article=link=>{
   try{
    const raw=link.getAttribute('href')||'';
    if(!raw.includes('/writing/articles/'))return null;
    const url=new URL(raw,raw.startsWith('/writing/articles/')?workstation:location.href);
    if(!allowedOrigin(url.origin)||url.username||url.password)return null;
    const id=/^\/writing\/articles\/([\w-]+)\/?$/.exec(url.pathname)?.[1]||null;
    if(id){
     const target=new URL('/writing/articles/'+id+url.search+url.hash,parentOrigin).href;
     if(link.getAttribute('href')!==target)link.href=target;
    }
    return id;
   }catch{return null}
  };

  // Older CLI answers sometimes escaped the Markdown parentheses, rendering
  // [6](<autolink>) or [title](<autolink>) as separate text nodes.
  const bareURL=/^(?:https?:\/\/|\/writing\/articles\/)/i;
  const cleanWrapper=(link,userMessage=false)=>{
   if(!bareURL.test(link.textContent.trim()))return;
   const before=[],after=[];
   for(let node=link.previousSibling;node&&node.nodeType!==1;node=node.previousSibling)if(node.nodeType===3)before.unshift(node);
   for(let node=link.nextSibling;node&&node.nodeType!==1;node=node.nextSibling)if(node.nodeType===3)after.push(node);
   const prefix=before.map(n=>n.data).join('').match(/\[([^\[\]\n]+)\]\s*\\?\(\s*$/);
   const suffix=after.map(n=>n.data).join('').match(/^\s*\\?\)/);
   if(!prefix||!suffix)return;
   if(!userMessage){
    const text=[...link.childNodes].find(n=>n.nodeType===3&&n.data===link.textContent);
    if(!text)return;
    text.data=prefix[1];
   }
   let remaining=prefix[0].length;
   for(const node of [...before].reverse()){const count=Math.min(remaining,node.data.length);if(count)node.data=node.data.slice(0,-count);remaining-=count;if(!remaining)break}
   remaining=suffix[0].length;
   for(const node of after){const count=Math.min(remaining,node.data.length);if(count)node.data=node.data.slice(count);remaining-=count;if(!remaining)break}
  };

  const styleMessageLink=(link,source)=>{
   if(!source?.found){
    if(link.classList.contains('mws-message-article')){
     link.classList.remove('mws-message-article');
     link.removeAttribute('data-title');
     link.removeAttribute('aria-label');
     link.removeAttribute('title');
    }
    return;
   }
   cleanWrapper(link,true);
   link.classList.add('mws-message-article');
   link.dataset.title=source.title;
   link.title=source.title;
   link.setAttribute('aria-label',source.title);
  };

  // Article links are part of the prose. Only explicit source markers
  // become citations. Keep Svelte's anchors in place so
  // streaming, editing and changing branches can update them normally.
  const isCitation=link=>{
   const text=link.textContent.trim();
   return /^(?:\[|【)?\s*(?:\d+|(?:知识库|来源|参考资料|出处|引用|source|ref)\s*[:：#]?\s*\d*)\s*(?:\]|】)?$/i.test(text);
  };
  const nameBareLink=(link,source)=>{
   if(!source?.found||!bareURL.test(link.textContent.trim()))return;
   const text=[...link.childNodes].find(n=>n.nodeType===3&&n.data===link.textContent);
   if(text)text.data=source.title;
  };

  const rendered=new Map();
  const placeCitations=markers=>{
   const groups=new Map();
   const blocks=new Map();
   for(const marker of markers){
    const block=marker.closest('p,li,td,th,blockquote,h1,h2,h3,h4,h5,h6')||marker.parentElement;
    if(!blocks.has(block)){
     let target=block;
     const previous=block.previousElementSibling;
     if(block.matches('p')&&previous?.matches('p,ul,ol,blockquote')){
      const prose=block.cloneNode(true);
      prose.querySelectorAll('[data-mws-source],.mws-kb-citations').forEach(el=>el.remove());
      if(!prose.querySelector('img,video,code')&&/^(?:来源|参考资料|出处|引用)?[\s:：,，、。]*$/.test(prose.textContent.trim())){
       target=blocks.get(previous)||previous.querySelector(':scope > li:last-child')||previous;
      }
     }
     block.toggleAttribute('data-mws-source-only',target!==block);
     blocks.set(block,target);
    }
    const target=blocks.get(block);
    if(!groups.has(target))groups.set(target,new Map());
    groups.get(target).set(marker.href,marker.dataset.mwsArticle);
   }
   for(const block of document.querySelectorAll('[data-mws-source-only]')){
    if(!blocks.has(block))block.removeAttribute('data-mws-source-only');
   }
   for(const [block,container] of rendered){
    if(!groups.has(block)){
     container.remove();
     rendered.delete(block);
    }
   }
   for(const [block,sources] of groups){
    let container=rendered.get(block);
    if(!container){
     container=document.createElement('span');
     container.className='mws-kb-citations';
     rendered.set(block,container);
    }
    const links=[...container.children];
    if(links.length!==sources.size||[...sources.keys()].some((href,i)=>links[i].href!==href)){
     container.replaceChildren(...[...sources].map(([href,id])=>{
      const badge=document.createElement('a');
      badge.href=href;
      badge.dataset.mwsArticle=id;
      badge.className='mws-kb-reference';
      badge.textContent='知识库';
      badge.target='_blank';
      badge.rel='noopener noreferrer';
      badge.setAttribute('aria-label','知识库：'+(titles.get(id)?.title||'查看来源文档'));
      return badge;
     }));
    }
    if(block.lastChild!==container)block.append(container);
   }
  };

  const decorate=()=>{
   frame=0;
   updateImageGalleries();
   const markers=[];
   for(const link of document.querySelectorAll('a:is([href*="/writing/articles/"],[data-mws-article]):not(.mws-kb-reference)')){
    if(!link.closest('.chat-assistant,[id="response-content-container"],.user-message'))continue;
    if(link.closest('pre,code,[contenteditable="true"]'))continue;
    const id=article(link);
    if(!id){
     if(!link.hasAttribute('data-mws-article'))continue;
     link.removeAttribute('data-mws-article');
     link.classList.remove('mws-kb-article');
     link.removeAttribute('data-mws-source');
     styleMessageLink(link,null);
     requestedMessageLinks.delete(link);
     continue;
    }
    link.dataset.mwsArticle=id;
    link.target='_blank';
    link.rel='noopener noreferrer';
    if(link.closest('.user-message')){
     styleMessageLink(link,titles.get(id));
    }else{
     cleanWrapper(link);
     const citation=isCitation(link);
     link.classList.toggle('mws-kb-article',!citation);
     link.toggleAttribute('data-mws-source',citation);
     if(citation)markers.push(link);
     else if(bareURL.test(link.textContent.trim()))nameBareLink(link,titles.get(id));
     else continue;
    }
    const requestKey=parentOrigin+'/'+id;
    if(requestedMessageLinks.get(link)!==requestKey){
     requestedMessageLinks.set(link,requestKey);
     parent.postMessage({type:'mws-openwebui-source-request',articleId:id},parentOrigin);
    }
   }
   placeCitations(markers);
  };

  const schedule=()=>{if(!frame)frame=requestAnimationFrame(decorate)};
  new MutationObserver(schedule).observe(document.body,{childList:true,characterData:true,subtree:true,attributes:true,attributeFilter:['href','src','alt']});

  addEventListener('message',event=>{
   if(event.source!==parent||!allowedOrigin(event.origin))return;
   if(event.origin!==parentOrigin)schedule();
   parentOrigin=event.origin;
   if(event.data?.type==='mws-openwebui-theme'&&!document.querySelector('script[data-mws-knowledge-composer]')){
    const script=document.createElement('script');
    script.src=new URL('/knowledge-composer.js',parentOrigin).href;
    script.setAttribute('data-mws-knowledge-composer','');
    document.head.append(script);
   }
   if(event.data?.type!=='mws-openwebui-source')return;
   const {articleId,title:sourceTitle,found}=event.data;if(typeof articleId!=='string'||typeof sourceTitle!=='string')return;
   const source={found,title:found?sourceTitle:'来源文档已删除或不可用'};
   titles.set(articleId,source);
   for(const link of document.querySelectorAll('a[data-mws-article]')){
    if(link.dataset.mwsArticle!==articleId)continue;
    if(link.closest('.user-message'))styleMessageLink(link,source);
    else if(link.classList.contains('mws-kb-reference'))link.setAttribute('aria-label','知识库：'+source.title);
    else if(link.classList.contains('mws-kb-article'))nameBareLink(link,source);
   }
  });

  decorate();
 };

 if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start,{once:true});else start();
})();
