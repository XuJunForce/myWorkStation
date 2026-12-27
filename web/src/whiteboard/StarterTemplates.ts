import {connect,layoutMind,port} from './geometry'
import {make,type Item,type Kind} from './model'

// Everything in a preview is built from editable primitives. Tinted, translucent
// surfaces let one drawing work on either paper colour.
const blue={fill:'#7093ff47',stroke:'#5378dc'}
const gold={fill:'#efce604f',stroke:'#e0b838'}
const red={fill:'#de706b42',stroke:'#c4554c'}
const green={fill:'#62bd8454',stroke:'#48a86a'}
const purple={fill:'#ad85ed54',stroke:'#9161d1'}
const box=(text:string,x:number,y:number,w:number,h:number,style:Partial<Item>,kind:Kind='rounded')=>
  make(kind,x,y,{text,w,h,font:14,weight:1.8,align:'center',color:'#1f2329',...style})
const caption=(text:string,x:number,y:number,w:number,h:number,font=14,bold=false)=>
  box(text,x,y,w,h,{fill:'none',stroke:'none',weight:0,font,bold},'text')

export function annualTimeline(){
  const axis=connect({x:0,y:351},{x:1484,y:351},{startTip:'dot',endTip:'triangle',stroke:'#969da9',weight:2,lineStyle:'straight'})
  const items=[axis]
  for(let i=0;i<12;i++){
    const x=32+i*119
    items.push(caption(i+1+'月',x-30,310,60,25))
    if(i%3===0)items.push(caption('Q'+(i/3+1),x-37,266,74,36,24,true))
  }
  const milestones=[
    ['组织用户访谈',133,blue],['原型设计',293,gold],['洞察工作坊',424,gold],['概念测试',564,gold],
    ['GTM 启动',802,red],['活动策划',930,red],['预上线',1166,red],['发布 1.0',1399,blue],
  ] as const
  milestones.forEach(([title,x,s],i)=>{
    const y=i%2?142:19
    const card=box(title,x-74,y,148,57,s)
    const dot=box('',x-5,346,10,10,{fill:s.stroke,stroke:'none'},'ellipse')
    items.push(connect(port(dot,'top'),port(card,'bottom'),{lineStyle:'straight',endTip:'none',stroke:s.stroke,weight:1.7}),dot,card)
  })
  items.push(caption('🎉',1145,-12,56,49,34))
  for(const [label,x,w,s] of [['研究',23,259,blue],['概念设计',299,492,gold],['市场营销',809,347,red],['上线预备',1174,214,blue]] as const)
    items.push(box(label,x,394,w,38,{fill:s.fill,stroke:'none'}))
  return items
}

export function departmentChart(){
  const root=box('组织名称',492,0,150,52,{fill:'#b2b6be',stroke:'#c2c6cd',font:18,bold:true},'pill')
  const branches:Item[]=[],nodes=[root]
  const link=(a:Item,b:Item)=>connect(port(a,'bottom'),port(b,'top'),{lineStyle:'curve',endTip:'none',dash:'dash',stroke:'#969da9',weight:1.3})
  const tints=[gold,blue,green,red]
  tints.forEach((s,i)=>{
    const x=297*i
    const head=box('一级部门',x+62,218,107,52,{...s,stroke:'#abb1ba'})
    branches.push(link(root,head));nodes.push(head)
    for(let j=0;j<2;j++){
      const left=x+j*124
      const team=box('二级部门',left,324,107,52,{fill:'#969da929',stroke:'#8f959e'})
      const members=box('',left,399,108,228,{fill:'none',stroke:'#8f959e73',weight:1,align:'left',
        cells:[['@成员'],['@成员'],['@成员'],['@成员'],['']]},'table')
      branches.push(link(head,team));nodes.push(team,members)
    }
  })
  return [...branches,...nodes]
}

export function systemLayers(){
  const nodes:Item[]=[]
  for(const [name,y] of [['接入层',60],['应用层',249],['领域层',417],['基建层',616]] as const)
    nodes.push(caption(name,0,y,90,40,24))
  nodes.push(box('反向代理',122,0,930,55,blue))
  const group=(title:string,x:number,y:number,w:number,h:number,style:typeof blue)=>{
    nodes.push(box('',x,y,w,h,style),caption(title,x,y+3,w,26))
  }
  const cell=(name:string,x:number,y:number,w:number,h:number,style:typeof blue,kind:Kind='rounded')=>
    nodes.push(box(name,x,y,w,h,{fill:'#151a2526',stroke:style.stroke+'b3'},kind))
  group('通用网关',122,67,930,90,blue)
  const plugins=['鉴权插件','网关插件2','网关插件3','网关插件4']
  plugins.forEach((t,i)=>cell(t,134+i*231,106,214,36,blue))
  const rows=(name:string,prefix:string,y:number,widths:number[],sizes:number[][],style:typeof blue)=>{
    let x=120
    widths.forEach((w,i)=>{
      group(name+' '+(i+1),x,y,w,134,style)
      let k=1
      sizes[i].forEach((n,r)=>{
        const width=(w-28-10*(n-1))/n
        for(let j=0;j<n;j++)cell(prefix+' '+k++,x+14+j*(width+10),y+38+45*r,width,35,style)
      })
      x+=w+10
    })
  }
  rows('Application','Func',195,[392,300,222],[[4,2],[3,1],[2,1]],gold)
  rows('Service','Model',363,[345,220,349],[[2,2],[1,1],[2,2]],purple)
  group('Service 1',120,531,576,209,blue)
  for(let i=0;i<6;i++)cell('中台服务 '+(i+1),141+i%2*266,585+Math.floor(i/2)*50,256,39,blue)
  nodes.push(box('',706,531,348,209,blue),caption('Common Storage',706,572,348,30))
  const databases=['MySQL','Redis','MQ']
  databases.forEach((t,i)=>cell(t,740+i*103,611,78,89,blue,'cylinder'))
  return nodes
}

export function annualReview(){
  const root=make('mind',0,0,{text:'年终总结',font:14,w:96,h:46,layout:'both',fill:'#3370ff',stroke:'#5785ea'})
  const all=[root]
  type Topic=string|[string,string[]]
  const branch=(title:string,stroke:string,children:Topic[])=>{
    const attach=(parent:Item,text:string,top=false)=>{
      const n=box(text,0,0,Math.max(42,text.length*14+18),top?28:24,
        {stroke,fill:'none',weight:top?2:0,parent:parent.id,bold:false},'mind')
      all.push(n)
      return n
    }
    const head=attach(root,title,true)
    for(const row of children){
      if(typeof row==='string')attach(head,row)
      else{
        const sub=attach(head,row[0])
        for(const entry of row[1])attach(sub,entry)
      }
    }
  }
  branch('个人成长',purple.stroke,['创意','业务方向',['学习',['动画','图标','3D','交互']],'商业思维','发展'])
  branch('专业技能',blue.stroke,['字体设计','人物润色','氛围打造','UI 绘制','交互'])
  branch('工作成果',gold.stroke,['页面广告图','手游广告图','页面设计','其他需求','练习作品'])
  branch('反馈建议',red.stroke,['提高项目质量','团队如何建设','活动形式建议'])
  branch('工作总结',green.stroke,[['工作的质量和效率',['工作描述','学习情况','工作评定','出勤','绩效考核']],['自我评定',['沟通能力','出勤','绩效考核','工作评定']]])
  branch('明年目标','#939393',[])
  return layoutMind(all,root.id)
}

export function growthLoop(){
  const ring=box('',235,211,434,434,{fill:'none',stroke:'#53ad7a99',weight:58},'ellipse')
  const nodes=[ring]
  // Each arrow tip can be recoloured and rotated separately.
  for(const [x,y,angle] of [[230,373,16],[638,299,128],[533,638,256]]){
    nodes.push(box('',x-65,y-64,130,128,{fill:'#55ab8299',stroke:'#10191491',weight:9,angle},'triangle'))
  }
  nodes.push(caption('增长飞轮',323,394,258,66,40,true))
  for(const [x,y,name,description] of [
    [452,14,'输入','获取新用户的过程'],[813,497,'行动','提供价值以留住用户'],[68,497,'输出','提供价值的结果，\n成为下个循环的输入'],
  ] as const){
    nodes.push(caption(name,x-72,y,144,56,40,true),caption(description,x-109,y+63,218,44))
  }
  return nodes
}

export function userPyramid(){
  const tiers=[
    ['社区管理员','需要面对用户的运营员','#d3dfb4a6'],
    ['用户管理工具','如版主体系、社群、用户自发形成的组织等','#a8dbe68c'],
    ['价值用户','足够活跃、并且能够贡献有效价值的用户','#a698f491'],
    ['一般用户','社区 80% 的普通用户','#8c9bea65'],
  ] as const
  const width=1040,step=142.9
  return tiers.flatMap(([title,description,fill],i)=>{
    const w=width*(i+1)/tiers.length,y=i*step
    const layer=box('',(width-w)/2,y,w,step,{
      adaptive:true,fill,stroke:'#1f2329',weight:2,insetRatio:i?1/(2*(i+1)):undefined,
    },i?'trapezoid':'triangle')
    const labelY=y+[86.3,62,60.7,58.5][i]
    const labelWidth=Math.min(w-10,520)
    return [layer,
      caption(title,(width-labelWidth)/2,labelY-16,labelWidth,32,20,true),
      caption(description,(width-labelWidth)/2,labelY+[17,19,20,21][i],labelWidth,24,14),
    ].map(n=>({...n,group:layer.id}))
  })
}

export function quickReview(){
  const instructions=(text:string,y:number,font:number,h:number,bold=false)=>
    make('text',0,y,{text,w:406,h,font,bold,vertical:'top'})
  const items=[
    instructions('第一步',43,48,74,true),
    instructions('每个人分别思考，把想法写到便签上，贴到对应的区域。',134,36,170),
    instructions('第二步',431,48,74,true),
    instructions('集体讨论便签上的内容，并总结下一步动作。',521,36,116),
  ]
  const quadrants=[
    ['做的好的','praise','#2f8f40','#cdf7cc','#8282820c'],
    ['需要改进的','muscle','#a8541e','#f9cea3','#8282820c'],
    ['新的想法','inspiration','#2a6ad0','#d7dbf5','#1a1a7d10'],
    ['下一步动作','thinking','#7c50d4','#d3ccee','#1a1a7d10'],
  ] as const
  quadrants.forEach(([title,symbol,stroke,fill,shade],i)=>{
    const x=548+i%2*1106,y=40+Math.floor(i/2)*1013
    items.push(make('frame',x,y,{w:1046,h:856,text:title,font:19,bold:true,frameTag:true,
      stroke,fill:shade,color:'#ffffff'}))
    for(let j=0;j<2;j++)items.push(make('note',x+38+j*200,y+38,{fill,adaptive:true,w:160,h:160,font:22}))
    const size=[152,147,146,152][i]
    const cx=x+[940,929,938,927][i],cy=y+[758,758,750,749][i]
    items.push(make('material',cx-size/2,cy-size/2,{material:symbol,w:size,h:size,stroke:'#a45320',opacity:.5}))
  })
  return items
}
