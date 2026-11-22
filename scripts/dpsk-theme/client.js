// Use Harness's theme service so terminals, editors and menus all update too.
window.__ModuleLoader__.load({
  id:'@myworkstation/dpsk-theme',
  factory() {
    return {
      inject:['theme'],
      apply(ctx) {
        if (window.parent === window || !/^mws-dpsk-(light|dark)$/.test(window.name)) return;
        let scheme=window.name.slice('mws-dpsk-'.length);
        const sync=()=>{
          document.documentElement.dataset.mwsDpskTheme=scheme;
          if(ctx.theme.getTheme().preference!==scheme) ctx.theme.setTheme(scheme);
        };
        // Let Harness finish presenting the current snapshot before publishing a correction.
        ctx.on('theme/change',()=>queueMicrotask(sync));
        ctx.effect(()=>{
          let update, busy=false, parentOrigin;
          const button=document.createElement('button');
          button.type='button';button.className='mws-dpsk-account-update';
          button.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg><span></span>';
          const label=button.querySelector('span');
          const mount=()=>{
            const visible=Boolean(update?.available||update?.installing);
            const account=document.querySelector('button[data-signed-out][data-collapsed]');
            const row=account?.closest('[data-inset]')?.parentElement;
            if(!visible||!row||account.dataset.collapsed==='true'){if(button.isConnected)button.remove();return;}
            const text=update.installing||busy?'更新中…':update.error?'重试更新':'新版本';
            if(label.textContent!==text)label.textContent=text;
            button.disabled=busy||update.installing||update.checking;
            button.title=update.error||'';
            if(button.parentElement!==row)row.append(button);
          };
          const observer=new MutationObserver(mount);
          observer.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:['data-collapsed']});
          button.addEventListener('click',()=>{
            if(button.disabled||!parentOrigin)return;
            busy=true;mount();
            window.parent.postMessage({type:'mws-dpsk-install'},parentOrigin);
          });
          const receive=event=>{
            if(event.source!==window.parent) return;
            let origin;
            try {origin=new URL(event.origin)} catch {return}
            if(origin.protocol!=='http:'||!['127.0.0.1','localhost','[::1]'].includes(origin.hostname)) return;
            parentOrigin=event.origin;
            if(event.data?.type==='mws-dpsk-update'){update=event.data.update;busy=Boolean(event.data.busy);mount();return;}
            if(event.data?.type!=='mws-dpsk-theme'||!['light','dark'].includes(event.data.theme)) return;
            scheme=event.data.theme;sync();
          };
          window.addEventListener('message',receive);
          sync();
          window.parent.postMessage({type:'mws-dpsk-theme-ready'},'*');
          return()=>{window.removeEventListener('message',receive);observer.disconnect();button.remove();};
        });
      }
    };
  }
});
