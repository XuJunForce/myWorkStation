// Ported from Quiet.md src/sidebar_drag.rs and src/home_folder.rs (MIT).
export class Fade {
 p=0;v=0;to=0
 constructor(public k:number,public c:number){}
 step(dt:number){if(this.p===this.to&&this.v===0)return false;for(let i=0;i<4;i++){this.v+=(this.k*(this.to-this.p)-this.c*this.v)*dt/4;this.p+=this.v*dt/4}if(Math.abs(this.p-this.to)<.002&&Math.abs(this.v)<.02){this.p=this.to;this.v=0;return false}return true}
}
export class Spring {
 p:number[];v:number[];target:number[]
 constructor(p:number[]){this.p=[...p];this.target=[...p];this.v=p.map(()=>0)}
 step(dt:number){let moving=false;for(let j=0;j<this.p.length;j++){for(let i=0;i<4;i++){this.v[j]+=(420*(this.target[j]-this.p[j])-31*this.v[j])*dt/4;this.p[j]+=this.v[j]*dt/4}if(Math.abs(this.p[j]-this.target[j])<.05&&Math.abs(this.v[j])<.1){this.p[j]=this.target[j];this.v[j]=0}else moving=true}return moving}
}
export const TAB=.06
export const MINI_W=110,MINI_H=110*264/236
export function folderPose(w:number,h:number,o:number,m:number,dip:number,rises:number[]){
 const lift=-5*o-2*m+3*dip,lean=.03*h*o+.045*h*m+.05*h*dip
 const papers=[[[0,.16,0],[0,-.07,0],[0,-.03,0]],[[.03,.135,2.5],[.03,-.055,2],[.01,-.02,1.5]],[[-.035,.115,-3],[-.03,-.05,-2.5],[-.01,-.02,-1.5]]].map(([rest,rise,part],i)=>({x:(.1+rest[0]+rise[0]*rises[i]+part[0]*m)*w,y:(rest[1]+rise[1]*rises[i]+part[1]*m)*h+lift,w:.8*w,h:.64*h,rot:rest[2]+rise[2]*rises[i]+part[2]*m}))
 return {lift,yl:.49*h+lean+lift,yr:.54*h+lean+lift,inset:-(3*o+7*m),papers}
}
export function backPath(w:number,h:number,lift:number){const r=18,top=TAB*h+lift,tab=.4*w,bottom=h+lift;return `M 0 ${bottom-r} L 0 ${lift+r} Q 0 ${lift} ${r} ${lift} L ${tab-22} ${lift} C ${tab-6} ${lift} ${tab-2} ${top} ${tab+14} ${top} L ${w-r} ${top} Q ${w} ${top} ${w} ${top+r} L ${w} ${bottom-r} Q ${w} ${bottom} ${w-r} ${bottom} L ${r} ${bottom} Q 0 ${bottom} 0 ${bottom-r} Z`}
export function glassPath(w:number,h:number,yl:number,yr:number,inset:number){const r=18,step=.44*w;return `M ${inset} ${yl+r} Q ${inset} ${yl} ${inset+r} ${yl} L ${step-16} ${yl} C ${step+6} ${yl} ${step+6} ${yr} ${step+26} ${yr} L ${w-inset-r} ${yr} Q ${w-inset} ${yr} ${w-inset} ${yr+r} L ${w} ${h-r} Q ${w} ${h} ${w-r} ${h} L ${r} ${h} Q 0 ${h} 0 ${h-r} Z`}
