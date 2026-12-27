import type {JSONContent} from '@tiptap/core'
import {templateDiagram, type DiagramTitle} from './templateDiagrams'

export const categories = [
  '我的模板','与我共享','推荐','最新','热门模板','项目管理','周报日报','会议','OKR','研发',
  '产品','设计','运营','市场','销售','HR','行政','个人','其他','先进团队实践',
] as const
export type Category = typeof categories[number]
type Cover = 'office'|'meeting'|'follow-up'|'calendar'|'pin'|'workspace'|'abstract'|'video'
export type WritingTemplate = {
  id:string
  title:string
  content:JSONContent
  keywords:string
  categories:Category[]
  text:string
  icon?:string
  cover?:Cover
  referenceUses?:string
  frame?:{width:number;offset:number}
}

const text=(value:string,bold=false):JSONContent=>({type:'text',text:value,...(bold?{marks:[{type:'bold'}]}:{})})
const colored=(value:string,color:'blue'|'red'):JSONContent=>({
  ...text(value),marks:[{type:'sourceTextColor',attrs:{color}}],
})
const p=(value=''):JSONContent=>({type:'paragraph',content:value?[text(value)]:[]})
const field=(key:string,value:string|JSONContent):JSONContent=>({
  type:'paragraph',content:[text(key,true),typeof value==='string'?text(value):value],
})
const h=(label:string,level=2):JSONContent=>({...p(label),type:'heading',attrs:{level}})
const quote=(...values:string[]):JSONContent=>({type:'blockquote',content:values.map(p)})
const band=(label:string,blockBg:string,blockAlign='left'):JSONContent=>({
  ...h(label,3),attrs:{level:3,blockBg,blockAlign},
})
const list=(...labels:string[]):JSONContent=>({type:'bulletList',content:labels.map(label=>({type:'listItem',content:[p(label)]}))})
const tasks=(...labels:string[]):JSONContent=>({type:'taskList',content:labels.map(label=>({type:'taskItem',attrs:{checked:false},content:[p(label)]}))})
const sections=(...labels:string[])=>labels.flatMap(label=>[h(label),p()])
const columns=(...columns:JSONContent[][]):JSONContent=>({type:'columns',content:columns.map(content=>({
  type:'column',attrs:{ratio:1/columns.length},content,
}))})
function table(labels:string[],rows:string[][]=[[],[],[]],{vertical=false,bg='',widths=[]}:{
  vertical?:boolean;bg?:string;widths?:number[]
}={}):JSONContent {
  return {type:'table',content:[labels,...rows].map((row,i)=>({
    type:'tableRow',content:labels.map((_,j)=>({
      type:(vertical?j:i)===0?'tableHeader':'tableCell',
      attrs:{bg:(vertical?j:i)===0&&bg?bg:null,colwidth:widths[j]?[widths[j]]:null},
      content:[p(row[j])],
    })),
  }))}
}
const callout=(emoji:string,color:string,...content:JSONContent[]):JSONContent=>({
  type:'callout',attrs:{emoji,calloutBg:color,calloutBorder:color.replace('light-','')},content,
})

function priority(icon:string,title:string,task:string):JSONContent{
  const block=callout(icon,'light-blue',{...p(title),attrs:{blockColor:'blue'}},tasks(task))
  return {...block,attrs:{...block.attrs,calloutBorder:null}}
}

type Options=Pick<WritingTemplate,'icon'|'cover'|'referenceUses'|'frame'>
const doc=(title:string,categories:Category[],content:JSONContent[],options:Options={},keywords=''):WritingTemplate=>({
  id:'builtin-'+title,title,categories,keywords,content:{type:'doc',content},text:'',...options,
})
const diagram=(title:DiagramTitle,categories:Category[],referenceUses:string,keywords:string)=>{
  const {scene,frame}=templateDiagram(title)
  return doc(title,['最新',...categories],[{type:'whiteboard',attrs:{scene}},p()],{referenceUses,frame},'画板 '+keywords)
}
const agenda=[
  field('会议主题：','简要描述会议主题和目标'),
  field('参会人员：','输入 “@+人名” 插入参会人员'),
  field('会前必读：','输入 @ 插入相关背景资料'),
]
const meeting=doc('会议记录 (简洁版)',['推荐','会议'],[
  callout('📍','red',...agenda),p(),h('议程 1：输入要讨论的主题',3),
  p('会议时间：'),p('参会人：'),...sections('讨论事项','会议结论'),h('跟进事项'),tasks('负责人和截止时间'),
],{cover:'meeting',icon:'📅',referenceUses:'103.4'},'纪要 讨论')
const weekly=doc('工作周报',['周报日报','个人'],[
  p('部门：输入部门名称'),p('汇报人：输入 “@+人名” 提及相关人'),p('时间：11月1日–11月7日'),
  h('本周工作总结',1),columns([band('做得好的','green'),p('1. ……')],[band('待改进的','red'),p('1. ……')]),
  ...sections('本周进展','遇到的问题与支持需求'),h('下周计划'),tasks('优先事项'),
],{cover:'calendar'},'汇报 进度')
const todo=doc('待办清单',['推荐','个人'],[
  h('2026/1-2026/2',1),h('Week 01'),
  {type:'paragraph',content:[text('🌟将“本周重点”放入此'),colored('清单','blue'),text('中，按重要性和紧急程度安排优先级，每周更新任务的完成情况。')]},
  columns([priority('⛳','重要紧急','优先处理')],
    [priority('💎','重要不紧急','安排时间')]),
  h('今天'),tasks('优先处理','后续跟进'),h('本周'),tasks('待安排'),
],{cover:'calendar',icon:'☑️',referenceUses:'45.3'},'任务 todo 清单')
const project=doc('长期项目方案与执行（含里程碑看板）',['推荐','项目管理'],[
  h('一、项目介绍',1),quote('此模板适用于规划以季度、年度为时间维度的中长期项目'),
  h('项目背景'),h('核心成员与项目群组'),table(['核心成员','部门','项目职责'],undefined,{widths:[260,200,180]}),
  ...sections('目标与验收标准'),h('里程碑看板'),table(['里程碑','负责人','截止时间','状态']),...sections('风险与应对'),
],{cover:'pin',referenceUses:'55.5'},'项目 计划 进度')
export const quickTemplates=[meeting,weekly,todo,project]

// Only the cards present in the supplied library snapshot have usage labels.
// They are reference data, never counters for this workstation.
export function createCatalog():WritingTemplate[] {
 return [
  doc('业务经营周报',['推荐','周报日报','运营','销售'],[
    h('一、门店销售概况',1),quote('用 1-3 句话概括整体情况'),
    callout('📍','light-blue',{
      type:'paragraph',content:[text('各门店本周销售量 '),text('4972 单',true),text('，同比上周增长 '),text('44.6%',true),
        text('，销售总额 ¥ ____ 元，环比上周增长 '),text('31.7%',true),{type:'hardBreak'},
        text('本周各门店经营状况对比上周仍呈现上涨趋势 '),colored('↑','red'),text('，各门店营业额 '),
        colored('↑','red'),text('，经营状况持续好转')],
    }),
    h('二、门店经营数据',1),table(['门店','销售额','订单量','环比']),...sections('主要变化及原因','下周经营计划'),
  ],{cover:'office',referenceUses:'19.3'}),
  meeting,todo,project,
  doc('团队工作周报',['推荐','周报日报','先进团队实践'],[
    quote('部门：输入团队/小组名称','时间：X月X日 - X月X日'),p(),h('【项目名称】@负责人'),
    h('本周总结',3),quote('在此记录本周关键进展，输入「/」插入图片、视频或相关文档。'),table(['工作项','本周完成','下周计划','负责人']),...sections('需要协助的事项'),
  ],{cover:'workspace',referenceUses:'18.4'}),
  doc('个人工作日报',['推荐','周报日报','个人'],[
    h('XX月XX日',1),h('今日计划'),quote('在每天开始时写下今日工作计划，并在每天结束工作时填写当天工作进展。'),
    table(['重要工作事项','进度','已完成','相关文档','协作方（如有）'],[
      ['在此处写下今日事项','未开始','☐','输入 @ 插入相关文档','填写协作方'],[],[],
    ],{bg:'green',widths:[106,106,106,106,106]}),...sections('今日收获','明日计划'),
  ],{icon:'👍',cover:'pin',referenceUses:'55'}),
  doc('头脑风暴会议',['推荐','会议','设计','产品'],[
    table(['目标','描述此次头脑风暴的讨论重点和主要目标'],[['与会人','输入 @+人名'],['相关资料','输入 @ 相关云文档']],{vertical:true,widths:[160,480]}),
    p(),h('一、想法记录'),columns([h('想法 A',3),p()],[h('想法 B',3),p()]),
    h('二、讨论与决策'),table(['提案','收益','成本','结论']),h('三、行动项'),tasks('整理讨论结论'),
  ],{cover:'abstract',referenceUses:'10.8'},'创意 研讨'),
  doc('短视频脚本',['推荐','运营','市场','设计'],[
    quote('你可以输入 @ 插入云文档，并提及相关成员'),
    columns([band('工作人员及基本信息','orange','center'),field('片名：',colored('《风和日丽的周五》','blue')),field('演员：',colored('@演员','blue')),field('导演：',colored('@导演','blue')),field('摄像：','……'),field('场记：','……')],
      [band('示意图及相关资料','orange','center'),p('输入 @ 插入云文档，或添加图片和视频。')]),
    h('分镜脚本'),table(['镜号','景别','画面内容','台词','时长']),
  ],{cover:'video',referenceUses:'9.9'},'分镜 拍摄'),
  doc('部门季报/半年报/年报',['最新','周报日报','先进团队实践'],[
    table(['讨论','研发部'],[['时间','2026 年第 x 季度'],['撰稿人','填写负责人'],['相关文档','']],{vertical:true,bg:'light-blue',widths:[100,540]}),
    {type:'heading',attrs:{level:1},content:[
      colored('1.','blue'),text('季度/半年度/年度小结'),
    ]},
    quote('2-4 句话简短概括，要聚焦而不是全面','用数据说明变化，例如“我们本季度同比增长 85%”。'),
    list('一季度我们交付了 X，比上一季度增加或降低了 Y，包括……','在稳定性上，哪些故障得到了控制？可用性如何变化？','其他指标季度环比表现如何？'),
    h('2. 业务回顾',1),table(['项目','目标','实际结果','变化原因']),...sections('下一阶段重点','资源需求'),
  ],{referenceUses:'4.4'},'季度 年度 总结'),
  doc('会议任务督办',['最新','会议','项目管理'],[
    callout('📍','red',...agenda,field('主持人：','填写主持人')),p(),h('议程 1：输入要讨论的主题',3),
    h('会议结论'),p(),h('督办事项'),table(['任务','负责人','截止时间','完成情况']),tasks('复查未完成事项'),
  ],{cover:'follow-up',referenceUses:'1.6'}),
  diagram('流程图',['项目管理','研发'],'85.2','流程 步骤 决策'),
  diagram('时间线',['项目管理','产品'],'50.5','里程碑 时间轴'),
  diagram('组织架构图',['HR','行政'],'38.6','组织结构 部门'),
  diagram('系统架构图',['研发'],'31.7','技术 数据库'),
  diagram('垂直泳道图',['研发','产品'],'23.5','业务流程'),
  diagram('产品研发流程图',['研发','产品'],'23.4','泳道图 开发'),
  doc('项目计划与执行',['热门模板','项目管理'],[
    h('一、项目背景',1),quote('输入 @ 插入相关文档，介绍项目成立的背景'),p('1. ……'),
    ...sections('项目目标','成功标准'),h('执行计划'),table(['阶段','任务','负责人','计划日期','状态']),
    h('风险管理'),table(['风险','影响','应对措施']),
  ],{},'排期'),
  weekly,
  doc('项目复盘',['热门模板','项目管理','先进团队实践'],[
    ...sections('目标与结果'),columns([h('值得复用'),p()],[h('需要改进'),p()]),
    h('改进计划'),tasks('下一步行动'),
  ],{cover:'workspace'},'总结 回顾'),
  doc('季度目标',['热门模板','OKR','个人'],[
    ...sections('季度目标'),h('关键结果'),table(['关键结果','目标值','进度']),...sections('执行计划'),
  ],{cover:'abstract'},'OKR 目标'),
  doc('日程安排',['热门模板','行政','个人'],[
    h('日程安排'),table(['时间','事项','地点']),h('准备工作'),tasks('待确认事项'),
  ],{cover:'calendar'},'日期 活动'),
  doc('OKR 制定与跟进',['OKR','先进团队实践'],[
    h('本季度的工作重点',1),quote('写下团队最希望解决的问题，说明为什么现在要做。'),
    h('O1 目标'),table(['关键结果','衡量指标','负责人','进展'],[['KR1'],['KR2'],['KR3']]),
    h('每周跟进'),table(['日期','进展','风险','下周行动']),
  ],{cover:'office'},'目标拆解 季度'),
  doc('OKR 复盘',['OKR','个人'],[
    h('目标完成情况'),table(['目标','关键结果','实际值','评分']),...sections('关键差距','原因分析','下季度计划'),
  ],{cover:'pin'}),
  doc('技术方案设计',['研发','先进团队实践'],[
    h('背景与目标',1),p('需要解决的问题：'),p('不包含的范围：'),h('方案比较'),
    table(['方案','优势','局限','成本']),...sections('接口设计','数据模型'),h('上线检查'),tasks('完成评审','验证回滚方案','设置监控与告警'),
  ],{cover:'abstract'},'系统 架构 评审'),
  doc('产品需求文档',['产品','研发','热门模板'],[
    h('需求概述',1),quote('描述用户在什么场景下遇到了什么问题。'),h('修订记录'),
    table(['版本','日期','修改人','修改内容']),...sections('用户故事','交互与验收标准'),h('发布计划'),tasks('确认开发排期','完成验收'),
  ],{cover:'workspace'},'PRD 评审'),
  doc('设计评审记录',['设计','产品','会议'],[
    callout('🎨','light-purple',p('项目名称：'),p('设计师：'),p('设计稿链接：')),
    h('评审目标'),p(),h('反馈记录'),table(['页面','反馈','调整方案','负责人']),...sections('待确认问题'),
  ],{cover:'meeting'}),
  doc('活动策划方案',['运营','市场','行政'],[
    h('活动目标与受众',1),p('主题：'),p('日期与场地：'),p('参与人数：'),h('执行排期'),
    table(['日期','环节','分工','所需物料']),h('预算'),table(['费用项目','预计金额','实际金额']),...sections('效果评估'),
  ],{cover:'pin'}),
  doc('客户拜访记录',['销售','市场'],[
    h('客户信息'),p('公司名称：'),p('联系人与职务：'),p('拜访时间：'),...sections('客户需求','产品反馈'),
    h('后续跟进'),table(['事项','联系人','下次沟通日期']),
  ],{cover:'office'}),
  doc('招聘面试记录',['HR','会议'],[
    h('应聘信息'),p('候选人：'),p('应聘岗位：'),p('面试官：'),h('能力评估'),
    table(['考察维度','表现与依据','评价'],[['专业能力'],['沟通协作'],['学习能力']]),...sections('面试结论'),
  ],{cover:'meeting'}),
  doc('新员工入职指南',['HR','行政'],[
    h('入职第一天',1),tasks('领取工牌和设备','配置账号及办公环境','认识团队成员'),
    h('常用联系人'),table(['事项','联系人','联系方式']),...sections('团队介绍','第一周安排','常用资料'),
  ],{cover:'workspace'}),
  doc('读书笔记',['个人','其他'],[
    h('阅读记录'),p('书名：'),p('作者：'),p('阅读日期：'),...sections('内容摘要','精彩摘录','我的思考'),tasks('下次可以尝试的做法'),
  ],{cover:'workspace'}),
  doc('问题跟踪清单',['其他','研发','项目管理'],[
    h('待解决问题',1),table(['问题','优先级','负责人','状态','解决日期']),...sections('原因分析','验证结果'),
  ],{cover:'calendar'},'缺陷 Bug'),
 ]
}

function containsBoard(node:JSONContent):boolean {
  return node.type==='whiteboard'||!!node.content?.some(containsBoard)
}
export const hasDiagram=(entry:WritingTemplate)=>containsBoard(entry.content)
const normalize=(s:string)=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'')
export function matchTemplate(entry:WritingTemplate,query:string) {
  const haystack=normalize([entry.title,entry.keywords,...entry.categories].join(' '))
  return query.trim().split(/\s+/).every(word=>haystack.includes(normalize(word)))
}
