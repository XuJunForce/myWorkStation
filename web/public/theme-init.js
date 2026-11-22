// Resolve the saved appearance before CSS and React can paint a light canvas.
(()=>{
 let appearance='system';
 try {
  const legacy=localStorage.getItem('mws-dark');
  if(legacy!==null)appearance=legacy==='true'?'dark':'light';
  const prefs=JSON.parse(localStorage.getItem('mws-preferences')||'{}');
  if(['system','light','dark'].includes(prefs.appearance))appearance=prefs.appearance;
 } catch {}
 const dark=appearance==='dark'||appearance==='system'&&matchMedia('(prefers-color-scheme: dark)').matches;
 document.documentElement.dataset.theme=dark?'dark':'light';
 document.querySelector('meta[name="theme-color"]').content=dark?'#1c1c1c':'#f3f2ef';
})();
