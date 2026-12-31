// World: metres from near baseline centre (+x right, +y away). Image: normalized, y down.
const Flight=(()=>{
  const length=23.77,net=length/2,single=8.23,doubles=10.97,service=6.4
  const dist=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
  function project(src,dst){
    const matrix=[]
    for(let i=0;i<4;i++){
      const [x,y]=src[i],[u,v]=dst[i]
      matrix.push([x,y,1,0,0,0,-x*u,-y*u,u],[0,0,0,x,y,1,-x*v,-y*v,v])
    }
    for(let c=0;c<8;c++){
      let pivot=c
      for(let r=c+1;r<8;r++)if(Math.abs(matrix[r][c])>Math.abs(matrix[pivot][c]))pivot=r
      ;[matrix[c],matrix[pivot]]=[matrix[pivot],matrix[c]]
      const base=matrix[c][c]
      if(Math.abs(base)<1e-10)throw Error('标线交点过近，请重新选取四角。')
      for(let j=c;j<=8;j++)matrix[c][j]/=base
      for(let r=0;r<8;r++)if(r!==c){
        const k=matrix[r][c]
        for(let j=c;j<=8;j++)matrix[r][j]-=k*matrix[c][j]
      }
    }
    const [a,b,c,d,e,f,g,h]=matrix.map(row=>row[8])
    return ([x,y])=>{
      const w=g*x+h*y+1
      return Math.abs(w)<1e-7?[NaN,NaN]:[(a*x+b*y+c)/w,(d*x+e*y+f)/w]
    }
  }
  function calibration(corners,kind='doubles'){
    if(corners.length!==4||corners.some(p=>p.length!==2||p.some(v=>!Number.isFinite(v)||v<0||v>1)))throw Error('请在画面内标出四个角。')
    const [a,b,c,d]=corners
    const turn=(p,q,r)=>(q[0]-p[0])*(r[1]-p[1])-(q[1]-p[1])*(r[0]-p[0])
    if(a[0]>=b[0]||c[0]<=d[0]||a[1]<=d[1]||b[1]<=c[1]||
      corners.some((p,i)=>turn(p,corners[(i+1)%4],corners[(i+2)%4])>-.003))
      throw Error('四角顺序或位置异常。按近左、近右、远右、远左重新标记。')
    const x=(kind==='doubles'?doubles:single)/2, y=kind==='service'?net-service:0
    const ground=[[-x,y],[x,y],[x,length-y],[-x,length-y]]
    const world=project(corners,ground),image=project(ground,corners)
    const near=image([0,0]),far=image([0,length])
    if(!Number.isFinite(dist(near,far))||near[1]-far[1]<.06||Math.abs(near[1])>4)
      throw Error('透视过于极端，请用更高的固定机位重新拍摄。')
    return {world,image,kind}
  }
  function lines(){
    const segments=[]
    for(const x of [-doubles/2,-single/2,single/2,doubles/2])segments.push([[x,0],[x,length]])
    for(const y of [0,length])segments.push([[-doubles/2,y],[doubles/2,y]])
    for(const y of [net-service,net+service])segments.push([[-single/2,y],[single/2,y]])
    segments.push([[0,net-service],[0,net+service]])
    return segments
  }
  // Predictions guide the search but are never counted as observed ball positions.
  function follow(frames,start,aspect,limit=3){
    const path=[start]
    let vx=0,vy=0,colour=false
    for(const f of frames){
      if(f.t<=start.t+.0001)continue
      const last=path.at(-1),dt=f.t-last.t
      if(f.t>start.t+limit||dt>(colour ? .19 : .115))break
      const predict=[last.p[0]+vx*dt,last.p[1]+vy*dt]
      const first=path.length===1
      const gate=first ? .012+dt*3.7 : .006+dt*(.63+Math.min(1.8,Math.hypot(vx*aspect,vy)*.38))
      let best,score=-1
      for(const b of f.balls){
        // A bright edge is weak evidence when a yellow ball crosses trees or fencing.
        if(b[2]<.31||(colour&&b[2]<.66&&f.balls.length>=12))continue
        const gap=Math.hypot((b[0]-predict[0])*aspect,b[1]-predict[1])
        if(gap>gate)continue
        const q=b[2]-gap/gate*(first ? .34 : .54)
        if(q>score){best=b;score=q}
      }
      if(!best||score<.135)continue
      if(best[2]>.71)colour=true
      const weight=first?1:.68
      vx=(1-weight)*vx+weight*(best[0]-last.p[0])/dt
      vy=(1-weight)*vy+weight*(best[1]-last.p[1])/dt
      path.push({t:f.t,p:best.slice(0,2),score:best[2]})
    }
    return path
  }
  function bounce(path,cal,aspect=1){
    // Seek a sharp upward velocity change in the far court, not just the lowest pixel.
    let best=null,quality=0
    for(let i=2;i<path.length-2;i++){
      const {t,p}=path[i]
      if(t-path[0].t<.16)continue
      if(best&&t-best.t>.09)break
      let l=i-1,r=i+1
      while(l>0&&t-path[l].t<.045)l--
      while(r<path.length-1&&path[r].t-t<.045)r++
      const a=path[l],b=path[r]
      if(t-a.t<.025||b.t-t<.025||t-a.t>.13||b.t-t>.13)continue
      const [x,y]=cal.world(p)
      if(!(y>net-.8&&y<length+6&&Math.abs(x)<9))continue
      const du=(p[0]-a.p[0])/(t-a.t)-(b.p[0]-p[0])/(b.t-t)
      const dv=(p[1]-a.p[1])/(t-a.t)-(b.p[1]-p[1])/(b.t-t)
      if(dv<.13||b.p[1]>p[1]-.003||Math.abs(du)>1.5*dv)continue
      const q=dv-.4*Math.abs(du)
      if(q>quality){quality=q;best=path[i]}
    }
    if(!best)return null
    const [x,y]=cal.world(best.p)
    // A local projected tennis-ball radius approximates the bottom of the ball.
    const r=dist(cal.image([x+.0335,y]),best.p)*aspect
    return {t:best.t,p:[best.p[0],Math.min(1,best.p[1]+r)],confirmed:false}
  }
  function suggest(frames,cal,aspect){
    const seeds=[]
    const minY=cal.image([0,net])[1]-.12
    for(let i=1;i<frames.length-3;i++){
      const f=frames[i]
      for(const p of f.balls.slice(0,5)){
        if(p[2]<.63||p[1]<minY)continue
        const prev=frames[i-1].balls.find(a=>a[2]>.5&&a[1]<p[1]-.001&&dist(a,p)<.09)
        const next=frames[i+1].balls.find(a=>a[2]>.5&&a[1]<p[1]-.002&&dist(a,p)<.12)
        if(!prev||!next)continue
        seeds.push({p:p.slice(0,2),t:f.t,score:p[2]+prev[2]+next[2]})
      }
    }
    const shots=[]
    for(const start of seeds.sort((a,b)=>b.score-a.score).slice(0,160)){
      if(shots.some(s=>Math.abs(s.start.t-start.t)<.55))continue
      const path=follow(frames,start,aspect)
      if(path.length<6||path[0].p[1]-Math.min(...path.map(f=>f.p[1]))<.09)continue
      const end=bounce(path,cal,aspect)
      if(end)shots.push({start,end,path})
      if(shots.length>=30)break
    }
    return shots.sort((a,b)=>a.start.t-b.start.t)
  }
  function describe([x,y],width=single){
    const depth=length-y,margin=width/2-Math.abs(x)
    const zone=Math.abs(x)<width/6?'中路':x<0?'左路':'右路'
    const area=y<net?'本方半场':depth<0?'过底线':margin<0?'边线外':y>net+service?'后场':'发球区'
    return {x,y,depth,margin,zone,area}
  }
  function calculate(cal,start,foot,end,times,scale=1,width=single){
    if(!end?.confirmed||!start||!Number.isFinite(scale)||scale<0)return null
    const landing=cal.world(end.p)
    if(!landing.every(Number.isFinite)||Math.abs(landing[0])>15||landing[1]<-6||landing[1]>length+12)
      throw Error('落点超出可信标定范围，请核对球场和首次触地点。')
    const out={landing:describe(landing,width),dt:(end.t-start.t)/(scale||1)}
    if(out.dt<=0)throw Error('首次落地必须晚于击球时刻。')
    if(!foot||!scale)return out
    const origin=cal.world(foot)
    if(!origin.every(Number.isFinite)||Math.abs(origin[0])>12||origin[1]<-10||origin[1]>net+1)
      throw Error('请在近场标出击球瞬间球心正下方的地面点。')
    out.origin=origin
    out.distance=dist(origin,landing)
    const interval=t=>{
      // Every shot is summarised together, including on long timelines.
      let i=0,hi=times.length
      while(i<hi){
        const mid=(i+hi)>>>1
        if(times[mid]<t)i=mid+1
        else hi=mid
      }
      if(times[i]!==t)return Infinity
      return Math.max(i?t-times[i-1]:0,i+1<times.length?times[i+1]-t:0)
    }
    const error=(interval(start.t)+interval(end.t))/scale
    if(!error||error/out.dt>.33||out.distance<.5||out.dt<.08||out.distance/out.dt>95){
      out.warning='帧间距过大或距离与时长不匹配，请核对标记和慢动作倍率。'
      return out
    }
    out.speed=3.6*out.distance/out.dt
    out.range=[3.6*out.distance/(out.dt+error),3.6*out.distance/(out.dt-error)]
    return out
  }
  return {length,net,single,doubles,service,calibration,lines,follow,bounce,suggest,describe,calculate}
})()
if(typeof module!=='undefined')module.exports=Flight
