// End-on full courts. Fit bright narrow ridges, then verify against markings
// independent of the four lines used to solve the perspective transform.
const CourtFit=(()=>{
  const at=(l,x)=>l.a*(x-l.mid)+l.b
  function ridges(luma,w,h,horizontal){
    const length=horizontal?w:h, span=horizontal?h:w
    const stride=horizontal?w:1, step=horizontal?1:w
    const r=Math.max(4,Math.round(h*.009))
    const points=[], mask=new Uint8Array(w*h)
    // Sample across a stripe. A paint edge must rise above both neighbours.
    for(let x=0;x<length;x++){
      let sum=0,total=0,n=0
      for(let y=r;y<span-r;y++){
        const k=x*step+y*stride, v=luma[k]
        const rise=v-Math.max(luma[k-r*stride],luma[k+r*stride])
        if(v>128&&rise>24){
          mask[k]=1
          sum+=rise*(y+.5);total+=rise;n++
        }else if(n){
          if(n<=2*r)points.push([x+.5,sum/total,n])
          sum=0;total=0;n=0
        }
      }
    }
    return {points,mask,length,span}
  }
  function lines({points,length,span},horizontal){
    if(points.length<length*.15||points.length>length*45)return []
    const mid=length/2,limit=horizontal ? .17 : 1.65
    const tol=Math.max(2,length*.003), bins=new Int32Array(Math.ceil(span/tol)+2)
    const peaks=[]
    for(let a=-limit;a<=limit;a+=tol/length){
      bins.fill(0)
      for(let i=0;i<points.length;i++){
        const p=points[i], b=(p[1]-a*(p[0]-mid))/tol
        if(b>=0&&b<bins.length)bins[b|0]++
      }
      for(let k=0;k<bins.length-1;k++){
        const n=bins[k]+bins[k+1]
        if(n>length*.084&&n>=(bins[k-1]||0)+bins[k]&&n>bins[k+1]+(bins[k+2]||0))
          peaks.push({a,b:(k+1)*tol,n,mid})
      }
    }
    peaks.sort((p,q)=>q.n-p.n)
    const found=[]
    const seen=p=>found.some(q=>Math.abs(p.a-q.a)*length+Math.abs(p.b-q.b)<tol*6)
    for(const p of peaks.slice(0,180)){
      if(seen(p))continue
      for(const d of [tol*1.5,tol,tol*.7]){
        let sx=0,sy=0,xx=0,xy=0,width=0,n=0
        for(const [u,y,r] of points){
          if(Math.abs(y-at(p,u))>d)continue
          const x=u-mid
          sx+=x;sy+=y;xx+=x*x;xy+=x*y;width+=r;n++
        }
        if(n<length*.074||n*xx-sx*sx<1){p.n=0;break}
        p.a=(n*xy-sx*sy)/(n*xx-sx*sx)
        p.b=(sy-p.a*sx)/n;p.n=n;p.width=width/n
      }
      if(p.n&&!seen(p))found.push(p)
      if(found.length===14)break
    }
    return found
  }
  function detect({width:w,height:h,data},F){
    if(w<320||h<180||data.length!==w*h*4)return null
    const light=new Uint8Array(w*h)
    for(let i=0;i<light.length;i++){
      const k=i*4
      light[i]=(data[k]+2*data[k+1]+data[k+2])>>2
    }
    const rows=ridges(light,w,h,true),cols=ridges(light,w,h,false)
    const across=lines(rows,true),along=lines(cols,false)
    const intersect=(row,col,dx,dy)=>{
      // Estimate the outer edge of the painted boundary.
      const u=at(col,0)+dx*col.width*.45
      const v=at(row,0)+dy*row.width*.45
      const x=(u+col.a*v)/(1-row.a*col.a)
      return [x/w,(row.a*x+v)/h]
    }
    const reach=Math.max(2,Math.ceil(h*.005))
    function support(a,b,horizontal){
      const mask=horizontal?rows.mask:cols.mask,step=horizontal?w:1
      let count=0
      for(let j=1;j<=39;j++){
        const x=((a[0]+(b[0]-a[0])*j/40)*w)|0,y=((a[1]+(b[1]-a[1])*j/40)*h)|0
        if(x<reach||x>=w-reach||y<reach||y>=h-reach)continue
        for(let k=-reach;k<=reach;k++){
          if(mask[y*w+x+step*k]){count++;break}
        }
      }
      return count/39
    }
    // Refit only within the playing surface, excluding spectators, scores,
    // and fences beyond the candidate line endpoints.
    function refine(cloud,line,x1,x2){
      const p={...line}, min=Math.min(x1,x2), max=Math.max(x1,x2)
      for(const f of [.013,.006,.003,.0017]){
        const d=Math.max(1.4,f*h)
        let sx=0,sy=0,xx=0,xy=0,width=0,n=0
        for(const [u,y,r] of cloud.points){
          if(u<min||u>max||Math.abs(y-at(p,u))>d)continue
          const x=u-p.mid
          sx+=x;sy+=y;xx+=x*x;xy+=x*y;width+=r;n++
        }
        if(n<(max-min)*.38||n*xx-sx*sx<1)return line
        p.a=(n*xy-sx*sy)/(n*xx-sx*sx)
        p.b=(sy-p.a*sx)/n;p.width=width/n
      }
      return p
    }
    const model=F.lines()
    let best=null,score=0
    for(const near of across)for(const far of across){
      if(near.b<h*.5||far.b>h*.6||near.b-far.b<h*.215||Math.abs(near.a-far.a)>.12)continue
      for(const l of along)for(const r of along){
        if(r.a-l.a<.12||r.b-l.b<w*.15)continue
        const a=intersect(near,l,-1,1),b=intersect(near,r,1,1)
        const c=intersect(far,r,1,-1),d=intersect(far,l,-1,-1)
        const ratio=(c[0]-d[0])/(b[0]-a[0])
        if(b[0]-a[0]<.24||c[0]-d[0]<.07||ratio<.13||ratio>.96)continue
        const corners=[a,b,c,d]
        if(corners.some(([x,y])=>x<0||x>1||y<0||y>1))continue
        if(support(a,b,true)<.55||support(c,d,true)<.5||support(a,d,false)<.5||support(b,c,false)<.5)continue
        let cal
        try{cal=F.calibration(corners,'single')}catch{continue}
        const values=model.map(([p,q])=>support(cal.image(p),cal.image(q),p[1]===q[1]))
        const [dl,left,right,dr,n,f,s1,s2,centre]=values
        // A rectangle alone could be the net or a service box. Require a
        // separate centre service line and both transverse service lines.
        if(centre<.42||s1<.44||s2<.44||left+right<1.2||n+f<1.1)continue
        const quality=(left+right+n+f+s1+s2+centre)/7
        const rank=quality+.08*(dl+dr)
        if(quality>.67&&rank>score){best={corners,l,r,near,far};score=rank}
      }
    }
    if(!best)return null
    const [a,b,c,d]=best.corners
    const left=refine(cols,best.l,a[1]*h,d[1]*h)
    const right=refine(cols,best.r,b[1]*h,c[1]*h)
    const near=refine(rows,best.near,a[0]*w,b[0]*w)
    const far=refine(rows,best.far,d[0]*w,c[0]*w)
    const refined=[intersect(near,left,-1,1),intersect(near,right,1,1),
                   intersect(far,right,1,-1),intersect(far,left,-1,-1)]
    if(refined.some(([x,y],j)=>Math.abs(x-best.corners[j][0])>.015||Math.abs(y-best.corners[j][1])>.015))return null
    try{F.calibration(refined,'single')}catch{return null}
    return refined
  }
  return {detect}
})()
if(typeof module!=='undefined')module.exports=CourtFit
