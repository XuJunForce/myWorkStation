import {readScene,MAX_FILE,type Item,type Scene} from './model'

// The surrounding document already syncs across windows. While a board is open,
// only merge independently edited objects. Two changes to one object, an
// ambiguous stacking order, or a dangling connection require manual recovery.
export function mergeBoards(previous:Scene,local:Scene,remote:Scene):Scene|null{
  const base=readScene(previous),ours=readScene(local)
  if(!base||!ours)return null
  const result={...remote,items:[] as Item[]}
  for(const key of ['title','theme','background','embedWidth','embedHeight'] as const){
    if(ours[key]===base[key])continue
    if(remote[key]!==base[key]&&remote[key]!==ours[key])return null
    Object.assign(result,{[key]:ours[key]})
  }
  const maps=[base,ours,remote].map(s=>new Map(s.items.map(n=>[n.id,n])))
  const ids=new Set(maps.flatMap(m=>[...m.keys()]))
  const merged=new Map<string,Item>()
  for(const id of ids){
    const [a,b,c]=maps.map(m=>m.get(id))
    const [old,mine,theirs]=[a,b,c].map(n=>JSON.stringify(n))
    if(mine!==old&&theirs!==old&&mine!==theirs)return null
    const n=mine===old?c:b
    if(n)merged.set(id,n)
  }
  for(const n of merged.values()){
    for(const id of [n.parent,n.from?.target,n.to?.target])if(id&&!merged.has(id))return null
  }

  const order=(s:Scene)=>s.items.map(n=>n.id).filter(id=>merged.has(id))
  const original=order(base)
  const before=new Set(original)
  const oldOrder=(s:Scene)=>order(s).filter(id=>before.has(id)).join(',')
  const oursChanged=oldOrder(ours)!==original.join(','),theirsChanged=oldOrder(remote)!==original.join(',')
  if(oursChanged&&theirsChanged&&oldOrder(ours)!==oldOrder(remote))return null
  // Prefer a side with an explicit layer change. New objects on the other side
  // are added in their original relative order. Frames are always behind shapes.
  const first=oursChanged?ours:remote,second=oursChanged?remote:ours
  result.items=[...new Set([...order(first),...order(second)])].map(id=>merged.get(id)!)
  if(JSON.stringify(result).length>MAX_FILE)return null
  return readScene(result)
}
