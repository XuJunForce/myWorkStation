import avatarChoices from './memberAvatarChoices.json'

const choices = new Map(avatarChoices.flatMap(group => group.items).map(item => [item.name, item]))

/** Render the saved 8x8 design on member cards and in every conversation surface. */
export function MemberPattern({style, color, className}: {style?:string; color:string; className?:string}) {
  const pattern = choices.get(style || '') || {
    colors:[color,'#141111'],
    rows:['10000001','11000011','10100101','10000001','10100101','01000010','00100100','00011000']
  }
  const paths = pattern.colors.map(()=>'')
  pattern.rows.forEach((row,y)=>Array.from(row).forEach((cell,x)=>{
    paths[Number(cell)] += 'M'+x+' '+y+'h1v1h-1z'
  }))
  return <svg className={className} viewBox="0 0 8 8" shapeRendering="crispEdges" aria-hidden="true">
    {paths.map((d,i)=><path key={i} d={d} fill={pattern.colors[i]}/>)}
  </svg>
}
