import {connect,indexItems,pointBox,transform} from './geometry'
import {make,uid,type Item,type Kind} from './model'
import type {Material} from './materials'

// Each component can be moved as a unit, ungrouped, and edited with the
// standard board tools. Coordinates are in drawing units, before preview fit.
const ink='#1f2329',secondary='#646a73',muted='#8f959e',paper='#ffffff',none='none'
export function mobileWireframe(){
  const items:Item[]=[]
  let group:string|undefined
  function component(build:()=>void){
    const previous=group
    group=uid()
    build()
    group=previous
  }
  function add(kind:Kind,x:number,y:number,w:number,h:number,style:Partial<Item>={}){
    const n=make(kind,x,y,{w,h,group,adaptive:true,fill:none,stroke:ink,weight:2,
      font:14,align:'center',...style})
    items.push(n)
    return n
  }
  function label(text:string,x:number,y:number,w:number,style:Partial<Item>={}){
    const h=(style.font||14)*1.5+5
    add('text',x,y-h/2,w,h,{text,weight:0,stroke:none,align:'left',...style})
  }
  function rule(x:number,y:number,dx:number,dy=0,weight=2,stroke=ink,opacity?:number){
    items.push(connect({x,y},{x:x+dx,y:y+dy},{group,adaptive:true,lineStyle:'straight',endTip:'none',stroke,weight,opacity}))
  }
  function icon(material:Material,x:number,y:number,size:number,stroke=secondary,weight=1.8,angle=0){
    add('material',x-size/2,y-size/2,size,size,{material,stroke,weight,angle})
  }
  function input(x:number,y:number,w:number,text:string,stroke=secondary){
    add('rounded',x,y,w,37,{text,align:'left',stroke,fill:paper,color:secondary})
  }
  function button(x:number,y:number,w:number,text:string,fill=ink,stroke=fill){
    add('rounded',x,y,w,37,{text,fill,stroke,color:fill===none?ink:muted})
  }
  function statusBar(x:number,y:number){
    label('9:41',x+12,y+21,58,{bold:true,font:12})
    add('pill',x+130,y+10,48,20,{fill:ink})
    add('ellipse',x+163,y+14,11,11,{fill:ink,stroke:muted})
    icon('signal',x+236,y+20,23,ink,1.65)
    label('5G',x+252,y+21,23,{bold:true,font:12})
    icon('battery',x+287,y+20,25,ink)
    label('标题',x+1,y+70,307,{align:'center',bold:true})
    rule(x+6,y+92,300)
  }
  function picture(x:number,y:number,w:number,h:number,compact=false){
    const margin=compact?14:18
    add('rect',x,y,w,h,{fill:paper,stroke:secondary})
    add('rect',x+1,y+1,w-2,h-85,{fill:'#eff0f1',stroke:none})
    icon('photo',x+w/2,y+(h-84)/2,32,muted)
    label('标题',x+margin,y+h-54,w-28,{bold:true,color:secondary})
    label('这是一段描述文本',x+margin,y+h-28,w-28,{color:secondary})
  }
  function keyboard(x:number,y:number){
    add('rect',x,y,331,233,{fill:paper,stroke:none})
    function key(text:string,dx:number,dy:number,w=26){
      add('rounded',x+dx,y+dy,w,32.5,{text,cornerRadius:6,fill:paper,stroke:secondary,color:secondary})
    }
    for(const [i,row] of ['QWERTYUIOP','ASDFGHJKL','ZXCVBNM'].entries()){
      Array.from(row).forEach((letter,j)=>key(letter,[13,30,61][i]+j*31.5,15+41.5*i))
    }
    key('',13,98,32)
    icon('shift',x+29,y+114,28,secondary,2)
    key('',290,98,32)
    icon('enter',x+306,y+114,29,'#000000',2)
    key('123',13,140,67)
    key('空格',93,140,152)
    key('确认',256,140,67)
    icon('smile',x+46,y+200,31,secondary,1.6)
    icon('mic',x+289,y+200,31,secondary,1.6)
    rule(x+107,y+221,116,0,4)
  }

  // The device and reusable examples share the same keyboard and media card.
  for(const [x,w,title,padding] of [[0,494,'模板',75],[535,417,'按钮',79],[994,1656,'常用组件',77]] as const){
    add('frame',x,0,w,987,{text:''})
    label(title,x+padding,93,300,{bold:true,font:35})
  }
  add('rounded',76,165,343,747,{weight:4})
  component(()=>statusBar(93,174.5))
  component(()=>picture(93,299,311,230))
  input(91,559,311,'│')
  button(91,607,311,'发布')
  component(()=>keyboard(85,674))

  const bx=616
  input(bx,165,260,'输入')
  input(bx,213,260,'│')
  for(const [i,y] of [277,327].entries())component(()=>{
    input(bx,y,260,'选择')
    icon('chevron',bx+239,y+18,17,secondary,2,i*180)
  })
  component(()=>{
    add('rounded',bx,387,260,37,{text:'搜索',align:'left',color:muted})
    icon('search',bx+238,405,28,ink)
  })
  for(const i of [0,1])component(()=>{
    add('pill',bx+64*i,454,51,25)
    add('ellipse',bx+64*i+30,457,19,19,{fill:i?ink:paper})
  })
  component(()=>{
    add('rounded',bx,505,260,37,{fill:ink})
    add('ellipse',bx+8,514,19,19,{fill:paper,stroke:none})
    label('i',bx+9,523,17,{align:'center',color:ink,font:12,bold:true})
    label('消息提示',bx+29,523,200,{color:paper})
  })
  button(bx,574,260,'按钮')
  button(bx,625,260,'按钮',none,secondary)
  button(bx,678,260,'按钮(禁用)','#eff0f1',none)
  add('pill',bx,745,108,37,{text:'标签',fill:ink,color:muted})
  label('文本链接（示例）',bx,821,224,{color:'#4675df'})

  const ax=1073.5
  component(()=>statusBar(ax+12,164))
  component(()=>keyboard(ax-3,287))
  component(()=>{
    add('rounded',ax+35,533,260,159,{fill:paper,stroke:secondary})
    label('标题',ax+35,549,260,{align:'center',bold:true})
    label('这是一段描述文本',ax+35,584,260,{align:'center'})
    rule(ax+38,640,254)
    rule(ax+165,640,0,50)
    label('取消',ax+35,666,130,{align:'center'})
    label('确定',ax+165,666,130,{align:'center'})
  })
  component(()=>{
    rule(ax+35,743,258,0,5.6)
    rule(ax+35,743,108,0,5.6)
  })
  component(()=>{
    const x=ax+34,y=788,w=261,h=133.4
    add('rect',x,y,w,h,{weight:1})
    for(let i=-2;i<=2;i++)rule(x+w/2+i*42.8,y,0,h,1,ink,.29)
    for(let i=-1;i<=1;i++)rule(x,y+h/2+i*32.3,w,0,1,ink,.29)
    // The two series share an x axis, but have different inflection points.
    const samples=[1,16,35,55,76,96,112,129,144,165,182,198,219,234,249,259]
    const series=(values:number[],stroke:string,opacity:number)=>{
      const points=samples.map((u,i)=>({x:x+u,y:y+values[i]}))
      const box=pointBox(points)
      add('ink',box.x,box.y,box.w,box.h,{points,stroke,opacity})
    }
    series([98,77,59,51,55,63,68,62,55.5,41,37.5,39,48,48.5,39.5,27.5],'#b97760',.28)
    series([98,71,53,46,55,69.5,72.5,68.5,55.5,36,32,37.5,54.5,57.5,42,22],ink,1)
  })

  const pick=1506
  component(()=>{
    add('rect',pick,165,299,160,{fill:paper,stroke:secondary})
    add('rect',pick,229,299,36,{fill:secondary,stroke:none})
    const rows=[['十月','22',''],['十一月','23',''],['十二月','24','2022'],['','25','2023'],['','26','2024']]
    rows.forEach((row,i)=>row.forEach((value,j)=>{
      if(value)label(value,pick+[12,162,257][j],185+i*30.5,j?56:120,
        {font:16,color:i===2?paper:ink,opacity:i===0||i===4?.41:1})
    }))
  })
  component(()=>{
    for(const [i,text] of ['列表选项 1','列表选项 2','列表选项 3','取消'].entries()){
      add('rect',pick,366+i*37.5+(i===3?11:0),299,37.5,{fill:paper,stroke:secondary,text,align:'left'})
    }
  })
  function check(x:number,y:number,state:'partial'|'on'|'off'){
    add('rounded',x,y,18,18,{cornerRadius:4,fill:state==='off'?none:ink,stroke:state==='off'?muted:ink})
    if(state==='on')icon('check',x+9,y+9,17,'#262626',2)
    if(state==='partial')rule(x+2,y+9,14,0,2,'#262626')
  }
  for(const [i,state] of (['partial','on','off'] as const).entries())component(()=>{
    const y=581+i*30
    check(pick,y,state)
    label('多选文本 0'+(i+1),pick+26,y+9,138,{font:16})
  })
  for(const i of [0,1])component(()=>{
    const x=pick+175,y=582+i*31
    add('ellipse',x,y,18,18,{fill:i?none:ink,stroke:i?muted:ink})
    if(!i)add('ellipse',x+5,y+5,8,8,{fill:paper,stroke:none})
    label('单选选项 0'+(i+1),x+26,y+9,123,{font:16})
  })

  const nav=1933
  component(()=>{
    add('rounded',nav,165,254,42,{stroke:secondary})
    for(const [i,text] of ['页签一','页签二','页签三'].entries()){
      add('rounded',nav+3+i*84,168,80,36,{fill:i?paper:secondary,stroke:none,text,color:i?secondary:muted})
    }
  })
  for(const mode of ['horizontal','vertical','bottom'])component(()=>{
    for(let i=0;i<3;i++){
      const x=nav+1+(mode==='vertical'?0:i*81)
      const y=mode==='vertical'?371+i*47:mode==='bottom'?594:270
      label('页签 '+(i+1),x,y,81,{align:'center',color:i?muted:ink})
      if(mode==='bottom')icon((['home','search','profile'] as const)[i],x+40,y-42,45,i?secondary:'#292f38',2)
    }
    if(mode==='vertical')rule(nav,349,0,38)
    else rule(nav,mode==='bottom'?612:295,80)
  })
  component(()=>{
    for(let i=0;i<3;i++)rule(nav,687+i*46,254)
    for(let i=0;i<2;i++){
      check(nav+20,700+46*i,'on')
      for(let j=0;j<2;j++)label([['标题 1','标题 2'],['第一列','第二列']][i][j],
        nav+54+j*117,709+46*i,80,{bold:!i})
    }
  })

  const media=2313
  component(()=>{
    add('rounded',media,165,241,143,{fill:'#eff0f1'})
    icon('photo',media+121,236,37,muted)
  })
  component(()=>{
    add('ellipse',media,339,84,84,{fill:'#eff0f1'})
    icon('photo',media+42,381,30,muted)
  })
  component(()=>{
    add('rect',media,455,241,77)
    add('rect',media+1,456,81,75,{stroke:none,fill:'#eff0f1'})
    icon('photo',media+42,494,28,muted)
    label('标题',media+93,484,138,{bold:true})
    label('这是一段描述文本',media+93,507,148)
  })
  component(()=>picture(media,570,240,211,true))
  // Keep the source grid in component units, then convert the whole
  // wireframe (including editable connectors and chart points) to board units.
  const grid={x:0,y:0,w:2650,h:987},width=2680
  const artboard={...grid,w:width,h:grid.h*width/grid.w}
  const map=indexItems(items),ids=new Set(map.keys())
  return items.map(n=>transform(n,grid,artboard,ids,map,true))
}
