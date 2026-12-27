import {useLayoutEffect,type RefObject} from 'react'

type Origin={rect:DOMRect;matrix?:DOMMatrix}

function reduceMotion(){
  return document.documentElement.dataset.motion==='low'||matchMedia('(prefers-reduced-motion: reduce)').matches
}

// Measure while the original embed still has focus. The screen matrix includes
// SVG preserveAspectRatio, document zoom, and the reader's temporary pan/zoom.
export function boardOrigin(node:Node|null):Origin|undefined{
  if(reduceMotion()||!(node instanceof Element))return
  const art=node.querySelector<HTMLElement>('.doc-board-art')
  if(!art)return
  const rect=art.getBoundingClientRect()
  if(rect.width<1||rect.height<1||rect.left>=innerWidth||rect.top>=innerHeight||rect.right<=0||rect.bottom<=0)return
  return {rect,matrix:art.querySelector<SVGSVGElement>(':scope > svg')?.getScreenCTM()??undefined}
}

export function useBoardEntrance(canvas:RefObject<SVGSVGElement|null>,origin?:Origin){
  useLayoutEffect(()=>{
    const svg=canvas.current,dialog=svg?.closest('dialog')
    if(!origin||!svg||!dialog||!dialog.animate||reduceMotion())return

    const viewport=dialog.getBoundingClientRect(),{rect,matrix}=origin
    const inset=[rect.top-viewport.top,viewport.right-rect.right,viewport.bottom-rect.bottom,rect.left-viewport.left]
      .map(value=>Math.max(0,value)+'px').join(' ')
    const animations:Animation[]=[]
    const controller=new AbortController()
    const finish=()=>{
      if(controller.signal.aborted)return
      controller.abort()
      for(const animation of animations)animation.cancel()
      delete dialog.dataset.boardOpening
    }
    // The dialog and the actual drawing expand together. Keep the editor at
    // final size throughout, so layout, snapping and hit tests never use a
    // scaled toolbar or a temporary viewport.
    const expand={duration:150,easing:'cubic-bezier(.08,.31,.70,.91)',fill:'backwards'} as const
    dialog.dataset.boardOpening='true'
    animations.push(dialog.animate([
      {clipPath:'inset('+inset+' round 8px)'},{clipPath:'inset(0px 0px 0px 0px round 0px)'},
    ],expand))
    const drawing=svg.querySelector<SVGGElement>(':scope > g')
    const space=svg.getScreenCTM()
    if(matrix&&drawing&&space&&space.a>0&&space.d>0){
      // In Chromium getScreenCTM() can return a legacy SVGMatrix. Convert
      // explicitly: its own toString() is not a CSS transform.
      const start=DOMMatrix.fromMatrix(space.inverse().multiply(matrix))
      animations.push(drawing.animate([
        {transform:start.toString()},{transform:getComputedStyle(drawing).transform},
      ],expand))
    }

    const fade=(selector:string,delay:number,duration:number,easing='linear')=>{
      for(const node of dialog.querySelectorAll(selector)){
        animations.push(node.animate([{opacity:0},{opacity:1}],{duration,delay,easing,fill:'backwards'}))
      }
    }
    fade('.wb-bottom,.wb-recommend',165,22)
    fade('.wb-dock,.wb-minimap',185,24)
    fade('.wb-start,.wb-intro',185,208)
    fade('.wb-titlebar',163,460,'cubic-bezier(.38,.29,.01,.95)')
    fade('.wb-global',204,500,'cubic-bezier(.62,.3,.46,.96)')

    // The recommendation header stays visible. Its compact placeholder
    // expands first, then the veil lifts over the already visible choices.
    const list=dialog.querySelector('.wb-recommend-list')
    if(list){
      const hold={opacity:0,marginBottom:'-16px'}
      animations.push(list.animate([hold,hold],{duration:625}))
      const footer=dialog.querySelector('.wb-recommend footer')
      if(footer)animations.push(footer.animate([{opacity:.5},{opacity:1}],{duration:870,easing:'step-end'}))
    }

    // Never make the user wait for a fade. Cancel before the editor handles
    // input, including wheel zoom or Escape during the first visible frame.
    const options={capture:true,signal:controller.signal}
    for(const name of ['pointerdown','wheel','keydown','resize'])window.addEventListener(name,finish,options)
    matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change',finish,options)
    void Promise.all(animations.map(animation=>animation.finished)).then(finish,finish)
    return finish
  },[canvas,origin])
}

export type BoardOrigin=Origin
