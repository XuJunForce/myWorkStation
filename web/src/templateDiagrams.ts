import {blankScene, make, type Item, type Kind, type Scene, type Side} from './whiteboard/model'
import {connect, port} from './whiteboard/geometry'
import {swimlane} from './whiteboard/swimlane'

// Build the diagrams from native board objects. Connectors stay attached when
// the user moves a step after inserting a template.
const blue = '#eef3ff', green = '#dff5e5', gold = '#fef1ce', ink = '#30363a'
function box(kind: Kind, x: number, y: number, w: number, h: number, fill: string, stroke = ink) {
  return make(kind,x,y,{w,h,fill,stroke,weight:1.8,cornerRadius:kind==='rounded'?8:undefined})
}
function arrow(a: Item, b: Item, from: Side = 'right', to: Side = 'left', attrs: Partial<Item> = {}) {
  return connect(port(a,from),port(b,to),{stroke:ink,weight:1.8,...attrs})
}
const down = (a: Item,b: Item) => arrow(a,b,'bottom','top')
function flow() {
  const start=box('pill',0,4,134,60,gold)
  const process=box('rounded',190,4,134,60,green)
  const decision=box('diamond',385,0,144,64,blue)
  const end=box('pill',592,4,134,60,gold)
  const branch=box('rounded',390,194,134,60,green)
  const next=(a:Item,b:Item)=>arrow(a,b,'right','left',{weight:2.4})
  return [next(start,process),next(process,decision),next(decision,end),down(decision,branch),
    start,process,decision,end,branch]
}

function timeline() {
  const points=[112,282,464,620]
  const colors=[['#eff3fb','#4e83fd'],[gold,'#d49a00'],['#fde3e2','#f54a45'],['#fde3e2','#f54a45']]
  const items=[connect({x:0,y:248},{x:726,y:248},{stroke:ink,weight:2,startTip:'dot',endTip:'triangle'})]
  points.forEach((x,i)=>{
    const [fill,stroke]=colors[i], y=[20,94,6,94][i]
    const label=box('rect',x-72,y,144,60,fill,stroke)
    items.push(label,connect(port(label,'bottom'),{x,y:248},{stroke,endTip:'dot',weight:1.8}))
  })
  for(const [i,[x,w]] of [[42,162],[222,216],[456,226]].entries()){
    items.push(box('rounded',x,274,w,24,colors[i][0],'none'))
  }
  return items
}

function organization() {
  const root=box('pill',278,0,140,70,'#363c41','none')
  const items:Item[]=[root]
  const branch=(a:Item,b:Item)=>arrow(a,b,'bottom','top',{endTip:'none',dash:'dash',lineStyle:'elbow'})
  for(const [i,fill] of [blue,green,gold].entries()){
    const head=box('rounded',44+i*234,168,140,65,fill)
    items.push(head,branch(root,head))
    for(const k of [0,1]){
      const leaf=box('pill',i*234+k*138,330,90,54,'#f0f0f0','none')
      items.push(leaf,branch(head,leaf))
    }
  }
  return items
}

function architecture() {
  const items:Item[]=[]
  const group=(x:number,y:number,w:number,h:number,fill:string,stroke:string,cols:number,rows:number,db=false)=>{
    const frame=box('rounded',x,y,w,h,fill,stroke)
    items.push(frame)
    const dx=cols===1&&w<150?22:34,dy=db?38:rows===1?28:24
    const cw=(w-2*dx-(cols-1)*32)/cols,ch=(h-2*dy-(rows-1)*12)/rows
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      const child=box(db?'cylinder':'rounded',x+dx+i*(cw+32),y+dy+j*(ch+12),cw,ch,'#ffffff',stroke)
      items.push(child)
    }
  }
  group(0,0,670,108,gold,'#c29812',3,1)
  for(const [x,w] of [[0,242],[266,138],[430,240]])group(x,138,w,150,'#eae2fd','#8055cc',1,2)
  group(0,320,404,164,'#d5dbf3','#3554a9',2,2)
  group(430,320,240,164,'#d5dbf3','#3554a9',2,1,true)
  return items
}

function lanes(product:boolean) {
  const count=product?4:2
  const frame={...swimlane(true,Array<string>(count).fill('')),w:product?746:420,h:product?472:520,
    fill:'#f2f2f2',stroke:product?'#a7a7a7':'#575757',weight:1.5}
  const step=(col:number,y:number,kind:Kind='rect')=>{
    const w=product?60:72,h=product?40:48
    const center=product?128+174*col:(col+.5)*frame.w/count
    return box(kind,center-w/2,y,w,h,kind==='diamond'?gold:kind==='pill'?'#d6dbf2':'#eff3fb')
  }
  if(product){
    const steps=[step(0,60),step(0,125),step(0,193,'diamond'),step(0,265),step(0,336),step(0,404,'diamond')]
    const review=step(1,265),delivery=[1,2,3].map(i=>step(i,383))
    const retry=(from:Item,to:Item)=>arrow(from,to,'right','right',{lineStyle:'elbow'})
    return [frame,...steps.slice(1).map((s,i)=>down(steps[i],s)),arrow(review,steps[3],'left','right'),
      retry(steps[2],steps[0]),retry(steps[5],steps[4]),
      ...delivery.map(s=>arrow(steps[4],s,'right','top',{lineStyle:'elbow'})),...steps,review,...delivery]
  }
  const left=[step(0,72,'pill'),step(0,168),step(0,264),step(0,360),step(0,456,'diamond')]
  const right=[step(1,72),step(1,168),step(1,264,'pill')]
  return [frame,...left.slice(1).map((s,i)=>down(left[i],s)),...right.map((s,i)=>arrow(left[i],s)),
    down(right[0],right[1]),down(right[1],right[2]),...left,...right]
}

// The preview framing is expressed as percentages of the 4:3 thumbnail.
const diagrams={
  '流程图':{build:flow,width:83.5,offset:6.5},
  '时间线':{build:timeline,width:85.5,offset:-3.5},
  '组织架构图':{build:organization,width:80,offset:0},
  '系统架构图':{build:architecture,width:77.2,offset:-.5},
  '垂直泳道图':{build:()=>lanes(false),width:48.5,offset:0},
  '产品研发流程图':{build:()=>lanes(true),width:85.5,offset:0},
}
export type DiagramTitle=keyof typeof diagrams
export function templateDiagram(title: DiagramTitle) {
  const {build,width,offset}=diagrams[title]
  const scene:Scene={...blankScene(title),background:'#ffffff',items:build()}
  return {scene,frame:{width,offset}}
}
