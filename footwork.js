'use strict'
// Positions refer to the visible stance, projected onto the court plane.
const Footwork=(()=>{
  function locate(frame,bg,cal){
    const {width:w,height:h,data}=frame
    if(!bg||w<100||h<80||w!==bg.width||h!==bg.height)return []
    const mask=new Uint8Array(w*h),candidates=[]
    const step=Math.max(1,Math.round(w/192)),unit=z=>w*Math.abs(cal.image([.5,z])[0]-cal.image([-.5,z])[0])
    const netY=Math.min(...[-5,5].map(x=>cal.image([x,11.885])[1]))
    const top=Math.max(0,Math.floor(h*netY-3*unit(11.885)))
    for(let i=top*w;i<w*h;i++){
      const b=4*i,p=bg.data
      const r=data[b]-p[b],g=data[b+1]-p[b+1],a=data[b+2]-p[b+2]
      // Ignore soft shadows and minor compression noise.
      if(Math.max(Math.abs(r),Math.abs(g),Math.abs(a))>42||Math.abs(r-a)>37)mask[i]=1
    }
    const raw=mask.slice()
    collect()
    if(!candidates.some(a=>a.score>.5)){
      mask.set(raw)
      // Thin line fragments are common when the camera shifts by one pixel.
      // Eliminate them before grouping neighbouring foreground regions.
      const before=raw
      for(let i=Math.max(2*w+2,top*w);i<mask.length-2*w-2;i++){
        if(!before[i])continue
        let total=0
        for(let j=i-2*w;j<=i+2*w;j+=w)total+=before[j-2]+before[j-1]+before[j]+before[j+1]+before[j+2]
        if(total<13&&(bg.data[4*i+1]>143||data[4*i+1]>143))mask[i]=0
      }
      collect()
    }
    return candidates.sort((p,q)=>q.score-p.score).slice(0,6)
    function collect(){
        for(let i=top*w;i<mask.length;i++){
          if(!mask[i])continue
          mask[i]=0
          let l=w,r=0,b=0,a=h
          const blob=[i]
          for(let n=0;n<blob.length;n++){
            const k=blob[n],x=k%w,y=(k-x)/w
            l=Math.min(l,x);r=Math.max(r,x);a=Math.min(a,y);b=Math.max(b,y)
            for(let v=Math.max(0,y-step);v<=Math.min(h-1,y+step);v++)
              for(let j=v*w+Math.max(0,x-step),cap=v*w+Math.min(w-1,x+step);j<=cap;j++)
                if(mask[j]){mask[j]=0;blob.push(j)}
          }
          if(blob.length<20||b>h-3||a<2||l<1||r>w-2||b-a<8)continue
          // A shifted centre service line can attach to the moving player.
          // Trim a straight narrow strip extending below the broader silhouette.
          if(b-a>22){
            let extent=0,left=w,right=0
            for(let row=b;row>=a;row--){
              for(const k of blob){
                if(Math.floor(k/w)!==row)continue
                left=Math.min(left,k%w);right=Math.max(right,k%w)
              }
              if(right-left>2)break
              extent++
            }
            if(extent>=7)b-=extent
          }
          let u=0,sum=0
          for(const k of blob){
            const col=k%w,row=(k-col)/w
            if(row<=b&&row>=b-.19*(b-a)){u+=col+.5;sum++}
          }
          if(!sum)continue
          u/=sum
          const v=b-.5,[x,y]=cal.world([u/w,v/h])
          if(!Number.isFinite(x+y)||Math.abs(x)>8.7||y< -6.5||y>11.8||(y>8&&Math.abs(x)>5.8))continue
          const s=unit(y),height=(b-a+1)/s,width=(r-l+1)/s,area=blob.length/(s*s)
          if(s<6||height<.95||height>3.45||width<.21||width>3.5||area<.15||area>1.9)continue
          const score=Math.min(1,area/.43)*Math.exp(-.5*((height-1.68)/.69)**2-.16*Math.max(0,width-1.6)**2)
          if(score>.16)candidates.push({u,v,x,y,score})
        }
    }
  }
  function track(samples,cal){
    const points=[]
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
    let active=[]
    for(const {t,candidates} of samples){
      active=active.filter(p=>t-p.t<.85)
      const current=[]
      for(const candidate of candidates){
        const p={...candidate,t,prev:null,value:0}
        for(const q of active){
          const dt=t-q.t,d=distance(p,q)
          if(dt<=0||d>10*dt+.6)continue
          const value=q.value-.30*d/(dt*10+.3)-.7*Math.max(0,dt-.2)
          if(value>p.value){p.value=value;p.prev=q}
        }
        p.value+=p.score
        current.push(p)
      }
      if(current.length)points.push(...current)
      active.push(...current)
    }
    const selected=new Map()
    for(let p of points.sort((a,b)=>b.value-a.value)){
      if(selected.has(p.t)||p.value<1.25)continue
      const chain=[]
      for(;p&&!selected.has(p.t);p=p.prev)chain.push(p)
      if(chain.length<3||chain.reduce((v,a)=>v+a.score,0)/chain.length<.42)continue
      for(const q of chain)selected.set(q.t,q)
    }
    const sorted=[...selected.values()].sort((a,b)=>a.t-b.t)
    const seq=[]
    for(const p of sorted){
      const last=seq.at(-1)
      if(last&&p.t-last.t<.85&&distance(last,p)>10*(p.t-last.t)+.6)continue
      seq.push(p)
    }
    return seq.map(({x,y,t},i)=>{
      const a=seq[i-1],b=seq[i+1]
      if(a&&b&&b.t-a.t<.52&&Math.abs((a.t+b.t)/2-t)<.04){
        x=.23*a.x+.54*x+.23*b.x
        y=.23*a.y+.54*y+.23*b.y
      }
      return {t,x,y}
    })
  }
  return {locate,track}
})()
if(typeof module!=='undefined')module.exports=Footwork
