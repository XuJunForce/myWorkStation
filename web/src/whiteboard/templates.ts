import {make, type Item, type Kind, type Side} from './model'
import {connect, layoutMind, mindChild, port} from './geometry'
import {fitText} from './drawing'
import {swimlane} from './swimlane'
import {annualTimeline,departmentChart,systemLayers,annualReview,growthLoop,userPyramid,quickReview} from './StarterTemplates'
import {mobileWireframe} from './MobileWireframe'
import type {Material} from './materials'

export type Template={label:string; category:'流程图'|'思维导图'|'项目管理'|'组织架构'|'头脑风暴'|'产品设计'; keywords:string; build:()=>Item[]}
const blue={stroke:'#4e83fd',fill:'#e1eaff',color:'#1c4b9e'}
const cyan={stroke:'#2cb5ac',fill:'#d9f5f1',color:'#10756d'}
const violet={stroke:'#9971df',fill:'#eee5fd',color:'#6336ae'}
const amber={stroke:'#f6aa42',fill:'#fff1d4',color:'#a4590d'}
const gray={stroke:'#bac4d5',fill:'#ffffff',color:'#394764'}
const rose={stroke:'#ec809a',fill:'#ffe4ed',color:'#b52050'}
const palette=[blue,cyan,violet,amber,rose]

function block(text:string,x:number,y:number,style:Partial<Item>=blue,kind:Kind='rounded',w=146,h=62){
  return make(kind,x,y,{text,w,h,...style})
}
const link=(a:Item,b:Item,from:Side='right',to:Side='left',text='',attrs:Partial<Item>={})=>
  connect(port(a,from),port(b,to),{text,stroke:'#7d8daa',weight:1.7,lineStyle:'elbow',...attrs})
const flow=()=>{
  const start=block('提交需求',0,40,{...blue,bold:true},'pill',126,60)
  const check=block('梳理与评估',190,40,blue)
  const decision=block('评审通过？',410,8,amber,'diamond',174,126)
  const dev=block('开发与测试',662,40,cyan)
  const end=block('上线',876,40,{...cyan,bold:true},'pill',120,60)
  const revise=block('补充信息',424,214,rose)
  return [link(start,check),link(check,decision),link(decision,dev,'right','left','是'),
    link(dev,end),link(decision,revise,'bottom','top','否'),link(revise,check,'left','bottom'),
    start,check,decision,dev,end,revise]
}
function horizontalSwimlane(){
  const lanes={...swimlane(false,['用户','客服','技术']),w:878,h:372}
  const a=block('反馈问题',126,35,blue,'pill',128,54)
  const b=block('登记工单',126,159,cyan,'rounded',128,54)
  const c=block('需要修复？',317,136,amber,'diamond',150,100)
  const d=block('定位与修复',327,283,violet,'rounded',130,54)
  const e=block('回复用户',554,159,cyan,'rounded',128,54)
  const f=block('确认结果',554,35,blue,'rounded',128,54)
  const g=block('完成',736,35,blue,'pill',112,54)
  return [lanes,link(a,b,'bottom','top'),link(b,c),link(c,d,'bottom','top','是'),
    link(d,e,'right','bottom'),link(c,e,'right','left','否'),link(e,f,'top','bottom'),link(f,g),a,b,c,d,e,f,g]
}
function org(){
  const top=block('项目负责人',332,0,{fill:'#3974f9',stroke:'#3974f9',color:'#ffffff',bold:true},'rounded',152,60)
  const heads=['产品与设计','研发与测试','市场与运营'],teams=['产品','设计','研发','测试','市场','运营']
  const items=[top]
  heads.forEach((text,i)=>{
    const n=block(text,52+i*280,125,{...palette[i],bold:true},'rounded',152,56)
    items.push(n,link(top,n,'bottom','top','',{endTip:'none'}))
    for(let j=0;j<2;j++){
      const t=block(teams[i*2+j],i*280+j*142,250,gray,'rounded',114,50)
      items.push(t,link(n,t,'bottom','top','',{endTip:'none'}))
    }
  })
  return items
}
function mind(){
  const root=make('mind',0,0,{text:'项目规划',font:22,w:164,h:66})
  const result=[root]
  const groups=[['目标','核心问题','成功标准'],['执行方案','人员分工','时间节点','风险预案'],['复盘','收集反馈','迭代方向']]
  groups.forEach(([title,...branches],i)=>{
    const branch={...mindChild(root,0,title),...palette[i],bold:true}
    result.push(branch)
    branches.forEach(name=>{
      const next={...mindChild(branch,0,name),...palette[i],fill:'#ffffff',weight:1,h:38}
      result.push(next)
    })
  })
  return layoutMind(result,root.id)
}
function roadmap(){
  const result:Item[]=[]
  const labels=[['调研','问题梳理','访谈与数据'],['设计','原型评审','对齐范围'],['开发','工程实现','联调与测试'],['上线','发布验证','收集反馈']]
  labels.forEach(([name,...notes],i)=>{
    const x=i*215,style=palette[i]
    const frame=block(name,x,0,{...style,stroke:'none',bold:true,font:18},'frame',196,296)
    result.push(frame)
    notes.forEach((t,j)=>result.push(block(t,x+14,16+j*82,{...style,fill:'#ffffff',stroke:'none'},'rounded',168,68)))
  })
  return result
}
function retro(){
  return ['做得好的地方','遇到的问题','下次尝试'].flatMap((title,i)=>{
    const x=i*238
    const f=block(title,x,0,{...gray,bold:true,font:18},'frame',220,340)
    return [f,...['添加想法',''].map((name,j)=>make('note',x+34,18+j*160,{fill:['#a3ebdb','#ffb9c9','#fff19a'][i],text:name,w:152,h:142}))]
  })
}
function timeline(){
  const items:Item[]=[]
  const milestones=['项目启动','需求收敛','方案确认','开发交付','复盘总结']
  let last:Item|undefined
  milestones.forEach((name,i)=>{
    const x=178*i,s=palette[i],below=i%2===1
    const dot=block('',x+64,114,{...s,fill:s.stroke},'ellipse',18,18)
    const step=block(name,x,below?190:0,{...s,bold:true})
    if(last)items.push(link(last,dot,'right','left','',{endTip:'none',stroke:'#abbad1'}))
    items.push(dot,step,link(dot,step,below?'bottom':'top',below?'top':'bottom','',{endTip:'none',dash:'dash',stroke:s.stroke}))
    items.push(fitText(make('text',x+8,below?71:144,{w:130,text:'第 '+(i+1)+' 阶段',align:'center',font:15,color:s.color})))
    last=dot
  })
  return items
}
function architecture(){
  const items:Item[]=[]
  const rows=[['接入层','网页入口','移动端','开放接口'],['服务层','身份验证','业务服务','消息服务'],['存储层','关系型数据库','缓存','对象存储']]
  const grid:Item[][]=[]
  rows.forEach(([title,...names],r)=>{
    const y=r*162,s=palette[r]
    items.push(block('',0,y,{...s,weight:1,dash:'dash'},'rounded',810,114))
    items.push(block(title,10,y+22,{...s,bold:true,stroke:'none',font:18},'text',115,70))
    grid[r]=names.map((t,i)=>{
      const n=block(t,152+i*224,y+22,{...s,fill:'#ffffff'},r===2?'cylinder':'rounded',178,70)
      items.push(n)
      if(r)items.push(link(grid[r-1][i],n,'bottom','top'))
      return n
    })
  })
  // Place connectors above lane backgrounds.
  return [...items.filter(n=>n.kind!=='line'),...items.filter(n=>n.kind==='line')]
}
function deployment(){
  const icon=(material:Material,text:string,x:number,y:number,style=blue)=>
    block(text,x,y,{material,stroke:style.color,fill:style.fill,color:style.color,font:15,weight:1.6},'material',130,105)
  const client=icon('desktop','客户端',0,100)
  const gateway=icon('router','接入网关',210,100)
  const instances=icon('load','负载均衡',420,100,violet)
  const backend=icon('server','业务服务',655,10,violet)
  const worker=icon('bot','异步任务',655,190,violet)
  const db=icon('storage','主数据库',890,10,cyan)
  const queue=icon('mail','消息队列',890,190,cyan)
  return [link(client,gateway),link(gateway,instances),link(instances,backend),link(instances,worker),
    link(backend,db),link(worker,queue),link(backend,worker,'bottom','top','分发'),
    client,gateway,instances,backend,worker,db,queue]
}
function sequence(){
  const result:Item[]=[]
  const step=242,at=(i:number)=>i*step+78
  ;['用户','客户端','订单服务','库存服务'].forEach((text,i)=>{
    result.push(block(text,i*step,0,{...palette[i],bold:true},'rounded',156,52),
      connect({x:at(i),y:52},{x:at(i),y:471},{dash:'dash',stroke:'#bac4d5',endTip:'none',weight:1.4}))
  })
  const messages:[number,number,string][]=[[0,1,'提交订单'],[1,2,'创建订单'],[2,3,'锁定库存'],[3,2,'返回预留结果'],[2,1,'返回订单信息'],[1,0,'展示确认页']]
  messages.forEach(([a,b,text],i)=>{
    const y=102+i*66,back=b<a
    result.push(connect({x:at(a),y},{x:at(b),y},{text,lineStyle:'straight',stroke:back?cyan.stroke:blue.stroke,
      weight:1.7,dash:back?'dash':undefined,endTip:back?'arrow':'triangle'}))
  })
  return result
}
function swot(){
  const topics=[['优势  S','我们擅长什么？','现有资源'],['劣势  W','存在哪些短板？','待补能力'],
    ['机会  O','有哪些新需求？','合作空间'],['威胁  T','面临哪些风险？','外部变化']]
  return topics.flatMap(([title,...prompts],i)=>{
    const x=i%2*402,y=Math.floor(i/2)*246
    const style=[cyan,amber,blue,rose][i]
    return [block(title,x,y,{...style,stroke:'none',font:18,bold:true},'frame',380,174),
      ...prompts.map((t,j)=>block(t,x+16+j*180,y+17,{...style,fill:'#ffffff',align:'center',vertical:'middle',stroke:'none',font:16},'note',166,140))]
  })
}
function goals(){
  const root=make('mind',0,0,{text:'季度目标',layout:'bottom',w:172,font:21,h:66})
  const result=[root]
  const groups=[['提升产品体验','新手引导','反馈回访'],['提高交付效率','自动化测试','发布提速'],['保障系统稳定','容量规划','故障演练']]
  groups.forEach(([title,...labels],i)=>{
    const branch={...mindChild(root,0,title),...palette[i],bold:true,w:168}
    result.push(branch,...labels.map(t=>({...mindChild(branch,0,t),...palette[i],fill:'#ffffff',weight:1.3,w:116})))
  })
  return layoutMind(result,root.id)
}
function flywheel(){
  const nodes=['触达用户','激活体验','形成留存','转化付费','口碑推荐'].map((label,i)=>{
    const theta=Math.PI*(i*2/5-.5)
    const style=palette[i]
    return block(label,325+Math.cos(theta)*266,268+Math.sin(theta)*221,{...style,bold:true,font:20},'pill',170,82)
  })
  const sides=[['right','top'],['bottom','top'],['left','right'],['top','bottom'],['top','left']] as const
  const hub=block('增长飞轮',316,216,{...blue,fill:'#3370ff',color:'#fff',stroke:'none',bold:true,font:24},'ellipse',188,188)
  return [...nodes.map((n,i)=>link(n,nodes[(i+1)%5],sides[i][0],sides[i][1],'',{lineStyle:'curve',weight:4,stroke:n.stroke,endTip:'triangle'})),...nodes,hub]
}
export const templates:Template[]=[
  {label:'需求评审流程',category:'流程图',keywords:'基础 审批 flow chart',build:flow},
  {label:'项目规划思维导图',category:'思维导图',keywords:'mind map 导图',build:mind},
  {label:'团队组织架构',category:'组织架构',keywords:'树状图 org',build:org},
  {label:'工单处理泳道图',category:'流程图',keywords:'水平泳道 跨职能 swimlane',build:horizontalSwimlane},
  {label:'系统架构图',category:'流程图',keywords:'服务 消息 技术 architecture',build:architecture},
  {label:'项目时间线',category:'项目管理',keywords:'时间轴 里程碑 timeline',build:timeline},
  {label:'项目看板',category:'项目管理',keywords:'需求 进度 分区 kanban',build:roadmap},
  {label:'快速复盘',category:'头脑风暴',keywords:'回顾 便签 行动 复盘',build:quickReview},
  {label:'团队复盘',category:'头脑风暴',keywords:'便签 讨论 回顾',build:retro},
  {label:'服务部署架构',category:'流程图',keywords:'设计素材 网关 架构图 网络 服务',build:deployment},
  {label:'下单时序图',category:'流程图',keywords:'顺序 交互 UML sequence',build:sequence},
  {label:'SWOT 分析',category:'头脑风暴',keywords:'战略 四象限 便签',build:swot},
  {label:'季度目标拆解',category:'思维导图',keywords:'OKR 树状图 分支 导图',build:goals},
  {label:'增长飞轮',category:'项目管理',keywords:'循环 增长 运营 飞轮',build:flywheel},
  {label:'金字塔',category:'项目管理',keywords:'用户 金字塔 结构 分层',build:userPyramid},
  {label:'移动端线框原型图',category:'产品设计',keywords:'手机 app 交互 移动端 线框 原型',build:mobileWireframe},
  {label:'年度时间线',category:'项目管理',keywords:'年度 里程碑 时间轴 timeline',build:annualTimeline},
  {label:'组织架构图',category:'组织架构',keywords:'部门 人员 org',build:departmentChart},
  {label:'分层系统架构图',category:'流程图',keywords:'接入层 应用层 领域层 基建层 architecture',build:systemLayers},
  {label:'年终总结思维导图',category:'思维导图',keywords:'年度 复盘 mind map',build:annualReview},
  {label:'用户增长飞轮',category:'项目管理',keywords:'增长 循环 输入 行动 输出',build:growthLoop},
]

export const recommendations=[
  {label:'时间线',icon:'timeline',build:annualTimeline},
  {label:'组织架构图',icon:'org',build:departmentChart},
  {label:'系统架构图',icon:'system',build:systemLayers},
  {label:'思维导图',icon:'mind',build:annualReview},
  {label:'增长飞轮',icon:'flywheel',build:growthLoop},
  {label:'金字塔',icon:'pyramid',build:userPyramid},
  {label:'移动端线框原型图',icon:'mobile',build:mobileWireframe},
  {label:'快速复盘',icon:'retro',build:quickReview},
]

