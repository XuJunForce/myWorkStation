// Use Harness's theme service so terminals, editors and menus all update too.
window.__ModuleLoader__.load({
  id:'@myworkstation/dpsk-theme',
  factory() {
    // Harness owns the frame and replaces its handle on collapse. Keep its centre
    // and right tracks intact and adapt only the expanded desktop sidebar.
    function mountSidebar(handle, sizing) {
      const frame = handle.parentElement;
      const key = 'mws-dpsk-sidebar-width';
      const {min, max, initial, step} = sizing;
      const clamp = value => Math.max(min, Math.min(max, value));
      let width = initial, drag;
      try {
        const saved = Number(localStorage.getItem(key));
        if (saved >= min && saved <= max) width = saved;
      } catch {}
      const tracks = () => {
        const remaining = frame.style.gridTemplateColumns.match(/^[\d.]+px\s+(.+)$/)?.[1];
        if (!remaining) return false;
        if (remaining !== frame.style.getPropertyValue('--mws-content-tracks')) {
          frame.style.setProperty('--mws-content-tracks', remaining);
        }
        return true;
      };
      if (!tracks()) return;
      const observer = new MutationObserver(tracks);
      observer.observe(frame, {attributes:true, attributeFilter:['style']});
      const render = value => {
        width = clamp(value);
        frame.style.setProperty('--mws-sidebar-size', width + 'px');
        handle.setAttribute('aria-valuenow', String(width));
      };
      const save = value => {
        render(value);
        try {localStorage.setItem(key, String(width));} catch {}
      };
      const end = event => {
        if (drag?.id !== event.pointerId) return;
        if (event.type === 'pointerup') save(drag.base + event.clientX - drag.x);
        else render(drag.original);
        drag = null;
        delete handle.dataset.resizing;
      };
      frame.dataset.mwsSidebar = '';
      handle.tabIndex = 0;
      handle.title = '拖动调整侧栏宽度，双击恢复默认';
      handle.setAttribute('role', 'separator');
      handle.setAttribute('aria-label', '调整 DPSK 侧栏宽度');
      handle.setAttribute('aria-orientation', 'vertical');
      handle.setAttribute('aria-valuemin', String(min));
      handle.setAttribute('aria-valuemax', String(max));
      render(width);

      const events = new AbortController();
      const on = (type, fn) => handle.addEventListener(type, fn, {signal: events.signal});
      on('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary || drag) return;
        event.preventDefault();
        // Prevent the native 264–420px drag from competing for pointer capture.
        event.stopPropagation();
        handle.setPointerCapture(event.pointerId);
        const base = parseFloat(getComputedStyle(handle).left);
        drag = {id:event.pointerId, base, x:event.clientX, original:width};
        handle.dataset.resizing = 'true';
      });
      on('pointermove', event => {
        if (drag?.id === event.pointerId) render(drag.base + event.clientX - drag.x);
      });
      on('pointerup', end);
      on('pointercancel', end);
      on('lostpointercapture', end);
      on('dblclick', () => save(initial));
      on('keydown', event => {
        switch (event.key) {
          case 'ArrowLeft': save(width - step); break;
          case 'ArrowRight': save(width + step); break;
          case 'Home': save(min); break;
          case 'End': save(max); break;
          case 'Enter': save(initial); break;
          default: return;
        }
        event.preventDefault();
        event.stopPropagation();
      });
      return () => {
        observer.disconnect();
        events.abort();
        delete frame.dataset.mwsSidebar;
        frame.style.removeProperty('--mws-content-tracks');
        frame.style.removeProperty('--mws-sidebar-size');
      };
    }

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
          let sizing, sidebarHandle, releaseSidebar;
          const syncSidebar=()=>{
            if (!sizing || sidebarHandle?.isConnected) return;
            releaseSidebar?.();
            releaseSidebar=undefined;
            sidebarHandle=document.querySelector('[data-side="sidebar"]');
            if (sidebarHandle) releaseSidebar=mountSidebar(sidebarHandle, sizing);
          };
          const button=document.createElement('button');
          button.type='button';button.className='mws-dpsk-account-update';
          button.innerHTML='<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg><span></span>';
          const label=button.querySelector('span');
          const mount=()=>{
            syncSidebar();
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
            if(event.data.sidebarSizing){
              sizing=event.data.sidebarSizing;
              const motion=event.data.lowMotion?'0s':sizing.transition;
              document.documentElement.style.setProperty('--mws-sidebar-motion',motion);
              syncSidebar();
            }
            scheme=event.data.theme;sync();
          };
          window.addEventListener('message',receive);
          sync();
          window.parent.postMessage({type:'mws-dpsk-theme-ready'},'*');
          return()=>{window.removeEventListener('message',receive);observer.disconnect();releaseSidebar?.();button.remove();};
        });
      }
    };
  }
});
