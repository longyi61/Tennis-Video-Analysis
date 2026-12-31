'use strict'
// Work in units of image height, so both axes have the same scale. A chain
// contains measured candidates, never the predicted points used to find them.
const Rally=(()=>{
  const F=typeof Flight==='undefined'?require('./flight.js'):Flight
  const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y)
  const rate=(a,b)=>({x:(b.x-a.x)/(b.t-a.t),y:(b.y-a.y)/(b.t-a.t)})
  const advance=(a,v,dt)=>({x:a.x+dt*v.x,y:a.y+dt*v.y})
  const quality=q=>q.reduce((v,p)=>v+p.q,0)/q.length
  const pos=(p,aspect)=>[p.x/aspect,p.y]

  // Grow several competing short tracks before assigning a candidate. Looking
  // back as well as forward recovers small blurred returns next to a racket.
  function tracks(frames,aspect,scale=1){
    const hypot=Math.hypot
    const obs=frames.map(({t,balls},i)=>balls
      .filter(([x,y,q,m])=>x>.015&&x<.985&&y>.035&&y<.99&&(m>.21||q>.45))
      .map(([x,y,q,m])=>({i,t:t/scale,x:x*aspect,y,q:m||q*.55}))
      .sort((a,b)=>b.q-a.q).slice(0,16))
    const path=[],taken=new Set()
    function extend(a,b,sign){
      const chain=[a,b]
      for(let i=b.i+sign;i>=0&&i<obs.length;i+=sign){
        const prev=chain.at(-1)
        let k=chain.length-2
        while(k>0&&Math.abs(chain[k].t-prev.t)<.043)k--
        const old=chain[k],span=prev.t-old.t
        const vx=(prev.x-old.x)/span,vy=(prev.y-old.y)/span
        const dt=frames[i].t/scale-prev.t,age=Math.abs(dt),speed=hypot(vx,vy)
        if(age>.13||span===0)break
        const gate=.004+.085*age+age*age*1.7+Math.min(age,.026)*Math.min(3,speed)*.52
        let best=null,loss=1
        for(const p of obs[i]){
          if(taken.has(p))continue
          const r=hypot(p.x-prev.x-dt*vx,p.y-prev.y-dt*vy)/gate + .29*(1-p.q)
          if(r<loss){best=p;loss=r}
        }
        if(best)chain.push(best)
      }
      return chain
    }
    for(let i=0;i<obs.length;i++){
      for(const a of obs[i]){
        if(a.q<.32||taken.has(a))continue
        let best,top=0
        for(let j=i+1;j<=Math.min(obs.length-1,i+3);j++){
          const dt=frames[j].t/scale-a.t
          if(dt>.085||dt<=0)break
          for(const b of obs[j]){
            if(taken.has(b)||b.q<.27||Math.abs(b.y-a.y)<.08*dt||Math.abs(b.y-a.y)>3.9*dt||Math.abs(b.x-a.x)>2.5*dt)continue
            const segment=extend(a,b,1)
            if(segment.length<5)continue
            const score=segment.slice(0,16).reduce((v,p)=>v+p.q,0)
            if(score>top){best=segment;top=score}
          }
        }
        if(!best)continue
        const q=extend(best[1],best[0],-1).slice(2).reverse().concat(best)
        const range=Math.max(...q.map(p=>p.y))-Math.min(...q.map(p=>p.y))
        if(range<.024)continue
        path.push(q);for(const p of q)taken.add(p)
      }
    }
    return {path,obs}
  }

  function neighbour(q,i,delta){
    let j=i
    while(j+(delta>0?1:-1)>=0&&j+(delta>0?1:-1)<q.length&&Math.abs(q[j].t-q[i].t)<Math.abs(delta))j+=Math.sign(delta)
    return q[j]
  }
  // Fit velocity over a time interval. Broadcast footage can contain repeated
  // frames followed by a large jump, even when its timestamps are regular.
  function velocity(q,first,last){
    const a=q[first],n=last-first+1
    let t=0,tt=0,x=0,y=0,tx=0,ty=0
    for(let i=first;i<=last;i++){
      const p=q[i],dt=p.t-a.t
      t+=dt;tt+=dt*dt;x+=p.x;y+=p.y;tx+=dt*p.x;ty+=dt*p.y
    }
    const d=n*tt-t*t
    if(d<=1e-10)return null
    return {x:(n*tx-t*x)/d,y:(n*ty-t*y)/d}
  }
  // A fast cross-court return can split at the net. Match short gaps in
  // both directions before judging whether the ball crossed the net. Require
  // real observations in longer gaps, and never add the predictions to q.
  function joinFlight(q,starts,obs,net,depth){
    const p=q.at(-1)
    if(q[0].y<net||q[0].y-p.y<.17*depth||p.y<net-.32*depth)return q
    const start=neighbour(q,q.length-1,-.09)
    if(p.t-start.t<.05)return q
    const u=velocity(q,q.indexOf(start),q.length-1)
    if(!u||u.y>-.28)return q
    let best,cost=1
    for(let i=p.i+1;i<obs.length&&i<=p.i+18;i++){
      for(const {chain,j} of starts[i]||[]){
        const a=chain[j],dt=a.t-p.t
        if(chain===q||dt<=0||dt>.14||a.y>p.y+.009)continue
        const b=neighbour(chain,j,.085)
        if(b.t-a.t<.045||b.y>=a.y-.009||b.y>net)continue
        const v=velocity(chain,j,chain.indexOf(b))
        if(!v||v.y>-.12||u.x*v.x+u.y*v.y<.8*Math.hypot(u.x,u.y)*Math.hypot(v.x,v.y))continue
        const mean={x:(u.x+v.x)/2,y:(u.y+v.y)/2}
        const error=gap(advance(p,mean,dt),a)
        // A duplicated video frame can shift a fast ball along its path
        // by a full sample, but does not justify extra lateral tolerance.
        const speed=Math.hypot(mean.x,mean.y)
        const sideways=Math.abs((a.x-p.x)*mean.y-(a.y-p.y)*mean.x)/speed
        const gate=.012+.13*dt
        const lag=speed*Math.min(.025,(p.t-start.t)/(p.i-start.i))
        const loss=Math.max(sideways/gate,error/(gate+lag))+.8*dt+.08*j
        if(loss>=cost)continue
        let hits=0
        for(let k=p.i+1;k<i;k++){
          if(obs[k].some(z=>gap(advance(p,rate(p,a),z.t-p.t),z)<.016))hits++
        }
        if(dt>.065&&hits<Math.ceil(.4*(i-p.i-1)))continue
        best=chain.slice(j);cost=loss
      }
    }
    return best?q.concat(best):q
  }
  // Seek the incoming ball at the end of a coherent approach. The fastest
  // acceleration occurs at contact and often splits the track in two.
  function contact(q,links){
    const a=q[0],b=neighbour(q,0,.08),v=rate(a,b)
    let best,score=-Infinity,hidden
    for(const prev of links){
      if(prev===q||prev.at(-1).t<a.t-.14||prev[0].t>a.t)continue
      for(let i=3;i<prev.length;i++){
        const p=prev[i],dt=a.t-p.t
        if(dt<.005||dt>.14||gap(p,a)>.19)continue
        const before=neighbour(prev,i,-.095),u=rate(before,p)
        if(u.y<.045||p.t-before.t<.038||Math.abs(u.x)>2)continue
        const next=advance(p,u,dt)
        const expected=advance(a,v,-dt)
        if(next.y<a.y-.01&&v.y<-.13&&u.y>.38){
          // When a volley is hidden, retain only a short, bounded crossing
          // estimate and explicitly flag this timing in the summary.
          const delay=(a.y-next.y)/(u.y-v.y)
          const cross=advance(a,v,delay)
          if(delay<.15&&gap(advance(next,u,delay),cross)<.035&&(!hidden||dt<hidden.dt))
            hidden={...cross,t:a.t+delay,dt,hidden:true}
        }
        if(p.y<a.y-.005||Math.abs(expected.x-p.x)>.026||Math.abs(expected.y-p.y)>.057)continue
        const residual=gap(p,expected)
        const s=.4*p.q+.45*quality(prev.slice(i-3,i+1))+Math.min(.28,u.y*.45)-4*dt-11*residual
        if(s>score){best=p;score=s}
      }
    }
    if(best&&score>-.23)return best
    if(hidden)return hidden
    return a
  }
  // A high downward smash may never move up the screen before its first
  // bounce. Look for a descending lob, a sharp change, then a separate bounce.
  function overhead(q){
    let best=null,score=.43
    for(let i=4;i<q.length-5;i++){
      const p=q[i],before=neighbour(q,i,-.09),after=neighbour(q,i,.08)
      const u=rate(before,p),v=rate(p,after)
      if(p.t-before.t<.052||after.t-p.t<.045||u.y<.46||Math.abs(v.y)>.34)continue
      const d=u.y-v.y
      if(d>score){best=i;score=d}
    }
    return best
  }
  function impact(q,obs,aspect,cal,high){
    const first=q[0]
    let best,score=0
    for(let i=4;i<q.length;i++){
      const p=q[i],elapsed=p.t-first.t
      if(elapsed<(high ? .115 : .165)||elapsed>2.4)continue
      // The trajectory cannot continue towards the ground after a proposed
      // bounce. The white tape often produces a spurious upward candidate.
      if(q.slice(i+1,i+10).some(b=>b.t-p.t<.10&&b.y>p.y+.004))continue
      const ground=cal.world(pos(p,aspect))
      if(!(ground[1]>F.net-.2&&ground[1]<F.length+3&&Math.abs(ground[0])<7))continue
      const a=neighbour(q,i,-.095)
      if(p.t-a.t<.045||q[i-1].t<p.t-.07)continue
      const u=velocity(q,q.indexOf(a),i)
      if(!u)continue
      if(u.y<-.36||Math.abs(u.x)>1.7)continue
      // Require the ball to move away from the court again with an abrupt
      // change in vertical velocity. Allow a net occlusion over a few frames.
      for(let j=p.i+1;j<obs.length&&j<=p.i+16;j++){
        for(const after of obs[j]){
          const dt=after.t-p.t
          if(dt<.038||dt>.105||after.y>=p.y-.005)continue
          const v=rate(p,after),bend=u.y-v.y
          if(bend<.19||bend>3.8||Math.abs(u.x-v.x)>.16+.38*bend)continue
          let evidence=0,seen=0
          const departure=[p]
          for(let k=p.i+1;k<obs.length&&k<=j+4;k++){
            let support=0,point
            for(const z of obs[k]){
              const age=z.t-p.t
              if(age<.012||age>dt+.042)continue
              const error=gap(advance(p,v,age),z)
              const strength=.45+.55*z.q-error/(.006+Math.min(1.5,Math.abs(v.y))*.012)
              if(strength>support){support=strength;point=z}
            }
            if(point){evidence+=support;seen++;departure.push(point)}
          }
          if(seen<3||evidence<1.25||departure.at(-1).t-p.t<.065)continue
          const out=velocity(departure,0,seen)
          if(!out||out.y>-.10)continue
          // A second moving object (e.g. the far player's racket) can
          // mimic a very steep rebound while the actual ball stays visible.
          // Prefer a smooth continuation of the same observed track.
          let continuing=0
          for(let k=i+1;k<q.length&&q[k].t-p.t<=.115;k++){
            const z=q[k],dt=z.t-p.t
            if(dt<.03||z.q<.35)continue
            if(gap(z,advance(p,u,dt))<.008+1.3*dt*dt&&
               gap(z,advance(p,out,dt))>.012+.12*dt)continuing++
          }
          if(continuing>=2)continue
          // Reject smooth in-flight motion and changes dominated by a
          // sideways turn. A single noisy frame cannot establish a rebound.
          const change=u.y-out.y-.55*Math.abs(out.x-u.x)
          if(change<.18)continue
          const weight=change*(.5+evidence/seen)*(.82+.18*p.q)
          if(weight>score){best=i;score=weight}
        }
      }
      if(best&&p.t-q[best].t>.11)break
    }
    if(best!==undefined){
      // A long exposure can report the first reflected streak as the bend.
      // Prefer the local maximum before it when the approach was level.
      const p=q[best]
      for(let j=best-1;j>=1&&p.t-q[j].t<.044;j--){
        if(q[j].y-p.y>.002&&q[j].y>q[best].y&&q[j].y>=neighbour(q,j,-.055).y-.001)best=j
      }
    }
    return best
  }
  // Validate an incoming segment before accepting a new outgoing arc. This
  // also distinguishes a distant player or a moving white sleeve from a hit.
  function hasApproach(a,times,obs,at){
    const i=a.i
    for(let k=i-1;k>=0&&a.t-times[k]<.132;k--){
      const dt=a.t-times[k]
      if(dt<.051)continue
      for(const p of obs[k]){
        const dx=p.x-a.x,dy=p.y-a.y
        if(dy>-.068*dt||dy< -1.9*dt||Math.abs(dx)>dt*1.58)continue
        let count=2
        for(let j=k+1;j<i;j++){
          const v=(a.t-times[j])/dt
          if(at(j,a.x+dx*v,a.y+dy*v,.008))count++
        }
        if(count>=4&&count>=.65*(1+i-k))return true
      }
    }
    return false
  }
  // A perspective projection of a parabolic flight has a common depth
  // denominator in both image axes. Use it only as an association prior,
  // never as a measurement of speed, height or an unseen bounce.
  function seedArc(a,net,depth,times,obs,at){
    const i=a.i
    let best=null,top=0,limit=i+1
    while(limit<times.length&&times[limit]-a.t<.355)limit++
    if(limit-i<7)return null
    const stride=Math.max(1,Math.floor((limit-i)/15))
    for(let j=i+3;j<limit&&times[j]-a.t<.31;j+=stride){
      const dt=times[j]-a.t
      if(dt<.14)continue
      for(const b of obs[j]){
        const vx=(b.x-a.x)/dt,vy=(b.y-a.y)/dt
        if(b.q<.4||vy>-.07||vy< -2.4||Math.abs(vx)>2.6||Math.abs(vx)>.7-vy*2)continue
        if(Math.hypot(vx,vy)<.48||b.y>net+.3*depth)continue
        for(const depthRate of [.3,.8,1.45,2.3,3.6]){
          const u=vx*(1+depthRate*dt)
          for(const g of [.25,.6,1.1,1.7]){
            const v=vy*(1+depthRate*dt)-g*dt
            let dots=[a],score=0
            for(let k=i+1;k<limit;k++){
              const d=times[k]-a.t,r=d/(1+depthRate*d)
              const x=a.x+u*r,y=a.y+(v+g*d)*r,gate=.016
              const p=at(k,x,y,gate)
              if(p){dots.push(p);score+=p.q+.3-Math.hypot(x-p.x,y-p.y)/gate*.8}
            }
            if(score>top){best={a,u,v,depthRate,g,dots,score};top=score}
          }
        }
      }
    }
    const n=limit-i-1
    return best&&best.dots.length>=Math.max(6,.53*n)&&top>=Math.max(4.8,.39*n)?best:null
  }
  function extendArc(model,times,at){
    let {a,dots,u,v,depthRate,g}=model
    // For a fixed depth rate the other three coefficients are linear.
    // Refit as observations accumulate to avoid drifting onto the net.
    function fit(){
      let best=Infinity
      for(let b=0;b<5;b+=.05){
        let A=0,B=0,C=0,D=0,E=0,H=0
        for(const p of dots){
          const t=p.t-a.t,r=t/(1+b*t),x=p.x-a.x,y=p.y-a.y
          A+=r*r;B+=r*r*t;C+=r*r*t*t
          D+=r*x;E+=r*y;H+=r*t*y
        }
        const det=A*C-B*B
        if(det<=1e-12)continue
        const U=D/A,V=(C*E-B*H)/det,G=(A*H-B*E)/det
        if(G<.075||G>2)continue
        const loss=-(U*D+V*E+G*H)+.00001*(b-1)**2
        if(loss<best){best=loss;u=U;v=V;g=G;depthRate=b}
      }
    }
    const predict=(j,r)=>{
      const t=times[j]-a.t,w=t/(1+depthRate*t)
      return at(j,a.x+u*w,a.y+(v+g*t)*w,r)
    }
    for(let it=0;it<2;it++){
      fit()
      const d=[a]
      for(let j=a.i+1;j<times.length&&times[j]-a.t<.36;j++){
        const z=predict(j,.015)
        if(z)d.push(z)
      }
      dots=d
    }
    for(let j=dots.at(-1).i+1;j<times.length&&times[j]-a.t<1.45;j++){
      if(times[j]-dots.at(-1).t>.12)break
      fit()
      const z=predict(j,.014)
      if(z)dots.push(z)
    }
    return dots
  }
  function recoverStreaks(frames,cal,aspect,scale,known){
    if(!frames.some(f=>f.streaks?.length))return []
    const times=frames.map(f=>f.t/scale)
    const obs=frames.map((f,i)=>(f.streaks||[]).filter(([x,y,q])=>x>.02&&x<.98&&y>.06&&y<.98&&q>.27)
      .map(([x,y,q])=>({i,t:times[i],x:x*aspect,y,q})))
    const net=cal.image([0,F.net])[1],depth=cal.image([0,0])[1]-cal.image([0,F.length])[1]
    const at=(i,x,y,r)=>{
      let best,v=0
      for(const b of obs[i]){
        const dx=b.x-x,dy=b.y-y,d=dx*dx+dy*dy
        if(d>r*r)continue
        const f=b.q-.5*d/(r*r)
        if(f>v){best=b;v=f}
      }
      return best
    }
    const models=[]
    for(let i=3;i<obs.length-6;i++){
      if(known.some(s=>s.start.t/scale-.48<=times[i]&&times[i]<=(s.end||s.path.at(-1)||s.start).t/scale+.3))continue
      for(const a of obs[i]){
        if(a.y<net-.18*depth||a.q<.5||!hasApproach(a,times,obs,at))continue
        const fit=seedArc(a,net,depth,times,obs,at)
        if(fit)models.push(fit)
      }
    }
    const result=[]
    const take=p=>({t:frames[p.i].t,p:pos(p,aspect)})
    for(const model of models.sort((a,b)=>b.score-a.score)){
      const a=model.a
      if(result.some(s=>Math.abs(s.start.t/scale-a.t)<.48))continue
      const dots=extendArc(model,times,at),tail=dots.at(-1)
      if(tail.t-a.t<.23||tail.y>net-.04*depth||gap(a,tail)<.33*depth||
         dots.length<Math.max(7,.48*(tail.i-a.i+1)))continue
      let last=impact(dots,obs,aspect,cal,false)
      if(last){
        let p=dots[last]
        if(dots[last+1]?.y>p.y&&dots[last+1].t-p.t<.04)p=dots[++last]
        // A trajectory vanishing on a bright line is not evidence of a
        // bounce. Require a nearby observed departure on the far side.
        if(!obs.slice(p.i+1,p.i+4).some(row=>row.some(z=>z.t-p.t<=.055&&z.y<p.y-.002&&gap(p,z)<.054)))last=null
      }
      const q=last?dots.slice(0,last+1):dots
      if(q.length<7)continue
      let end=null
      if(last)end=landingMark(q.at(-1),aspect,cal,frames)
      const start={...take(a),confirmed:true,inferred:false}
      result.push({start,end,path:q.map(take),auto:true,streak:true,confidence:quality(q),
        reason:end?'':times.at(-1)-tail.t<.12?'片尾未见第一跳':'未见可靠第一跳'})
    }
    return result
  }
  function landingMark(p,aspect,cal,frames){
    const pt=pos(p,aspect),[x,y]=cal.world(pt)
    const radius=Math.abs(cal.image([x+.0335,y])[0]-pt[0])*aspect
    return {p:[pt[0],pt[1]+radius],t:frames[p.i].t,confirmed:true}
  }
  // A baseline serve starts high in the image, sometimes level with the
  // projected net. It may have little vertical travel before the bounce.
  // The caller must also find a player under the ball at the near baseline.
  function serviceBounce(q,obs,aspect,cal){
    const p=q[0],b=neighbour(q,0,.12)
    if(b.t-p.t<.075||b.y>=p.y-.024||gap(p,b)/(b.t-p.t)<.42)return null
    const last=impact(q,obs,aspect,cal,true)
    if(!last||last<7)return null
    const z=q[last],time=z.t-p.t
    if(time<.22||time>.85||last+1<(z.i-p.i+1)*.58)return null
    const [x,y]=cal.world(pos(z,aspect))
    const centre=cal.image([0,0])[0]
    if(y>F.net+.25&&y<F.net+F.service+.85&&Math.abs(x)<F.single/2+.5&&
       ((p.x/aspect-centre)*x<=0||Math.abs(x)<.45))return last
    return null
  }
  function crossesNet(q,net,depth){
    let apex=q[0]
    for(const p of q)if(p.y<apex.y&&p.t-q[0].t<1.6)apex=p
    const fall=q[0].y-apex.y,dt=apex.t-q[0].t
    return fall>=.275*depth&&apex.y<=net-.045*depth&&
      Math.abs(q[0].x-apex.x)<=fall*1.85&&dt>=.10&&fall/dt>=.25*depth
  }
  function scanWindow(frames,cal,aspect,scale){
    const factor=scale||1
    const {path,obs}=tracks(frames,aspect,factor)
    const net=cal.image([0,F.net])[1],base=cal.image([0,0])[1],far=cal.image([0,F.length])[1]
    const depth=base-far
    const take=p=>({t:frames[p.i].t,p:pos(p,aspect)})
    const shots=[]
    const starts=[]
    for(const chain of path){
      // A competing track can claim the first few samples near the net.
      for(let j=0;j<4&&j+5<=chain.length;j++){
        const i=chain[j].i
        if(!starts[i])starts[i]=[]
        starts[i].push({chain,j})
      }
    }
    for(const chain of path){
      if(chain.length<6||quality(chain)<.47)continue
      let q=chain,high=false,serviceEnd=null
      // The observations on the net itself may form a short third track.
      for(let j=0;j<2;j++){
        const next=joinFlight(q,starts,obs,net,depth)
        if(next===q)break
        q=next
      }
      if(q.length<8)continue
      if(q[0].y<net-.07*depth){
        const kink=overhead(q)
        if(kink!==null&&q[kink].y>=far+.035*depth&&q[kink].y<=net+.05*depth&&
           q[kink].y-q[0].y>=.22*depth&&quality(q.slice(kink))>=.56){
          high=true;q=q.slice(kink)
        }
      }
      if(!high&&(q[0].y<net-.07*depth||!crossesNet(q,net,depth))){
        if(Math.abs(q[0].y-net)>=.2*depth||quality(q)<=.50)continue
        serviceEnd=serviceBounce(q,obs,aspect,cal)
        if(!serviceEnd)continue
        high=true
      }
      const serve=!!serviceEnd
      let hit=high?q[0]:contact(q,path)
      if(hit.hidden){
        const frame=frames.findIndex(f=>f.t>=hit.t*factor-.007)
        if(frame<0)continue
        hit.i=frame
        const actual=obs[frame].find(p=>p.q>.53&&gap(p,hit)<.015)
        if(actual)hit=actual
      }
      q=[hit,...q.filter(p=>p.i>hit.i&&p.t-hit.t<2.5)]
      const last=serviceEnd||impact(q,obs,aspect,cal,high)
      if(high&&!last)continue
      if(last)q=q.slice(0,last+1)
      if(q.length<6)continue
      const start={...take(hit),confirmed:true,inferred:!!hit.hidden}
      const end=last?landingMark(q.at(-1),aspect,cal,frames):null
      const trail=[]
      for(let j=0;j<q.length;j++){
        const p=q[j],n=q[j+1]
        if(!p.hidden)trail.push(take(p))
        if(!n||n.t-p.t>.12||p.hidden)continue
        for(let i=p.i+1;i<n.i;i++){
          const predicted=advance(p,rate(p,n),frames[i].t/factor-p.t)
          let best,score=.007
          for(const b of obs[i]){
            const residual=gap(b,predicted)-.002*b.q
            if(residual<score){best=b;score=residual}
          }
          if(best)trail.push(take(best))
        }
      }
      const partial=serve&&hit.t-frames[0].t/factor<.08
      shots.push({start,end,path:trail,auto:true,high,serve,partial,confidence:quality(chain),
        reason:end?'':frames.at(-1).t/factor-q.at(-1).t<.12?'片尾未见第一跳':'未见可靠第一跳'})
    }
    const kept=[]
    for(const s of shots.sort((a,b)=>Number(!!b.end)-Number(!!a.end)||b.confidence-a.confidence)){
      if(!kept.some(a=>Math.abs(a.start.t-s.start.t)<.48*factor))kept.push(s)
    }
    return kept.concat(recoverStreaks(frames,cal,aspect,factor,kept)).sort((a,b)=>a.start.t-b.start.t)
  }
  // Bound the track graph on long uploads. Each window owns only the shots
  // starting in its core, with enough context for an incoming ball and bounce.
  function detect(frames,cal,aspect,scale=1){
    if(!frames.length)return []
    const second=scale||1
    if(frames.at(-1).t-frames[0].t<=32*second)return scanWindow(frames,cal,aspect,scale)
    const out=[]
    for(let i=0;i<frames.length;){
      const t=frames[i].t,end=t+24*second
      let left=i,right=i
      while(left>0&&frames[left-1].t>t-2*second)left--
      while(i<frames.length&&frames[i].t<end)i++
      right=i
      while(right<frames.length&&frames[right].t<=end+3*second)right++
      for(const a of scanWindow(frames.slice(left,right),cal,aspect,scale)){
        if(a.start.t<t||a.start.t>=end)continue
        const last=out.at(-1)
        if(last&&a.start.t-last.start.t<.48*second){
          if(!last.end&&a.end)out[out.length-1]=a
        }else out.push(a)
      }
    }
    return out
  }
  // A temporal median suppresses both players and the moving ball. It is
  // only meaningful with the same camera and the same playing surface.
  function background(samples){
    const {width,height}=samples[0],data=new Uint8Array(width*height*4)
    const levels=new Uint8Array(samples.length)
    for(let i=0;i<data.length;i++){
      if(i%4===3)continue
      for(let k=0;k<samples.length;k++)levels[k]=samples[k].data[i]
      levels.sort()
      data[i]=levels[levels.length>>1]
    }
    return {width,height,data}
  }
  // Locate the lower edge of a player-sized foreground object near contact.
  // The ground estimate is an offset from the stance, never a court-plane
  // transform of the airborne ball. Skip speeds when the feet are cropped.
  function stance(shot,frame,bg,cal,stationary=false){
    const {width:w,height:h,data}=frame
    const [x,y]=shot.start.p,u=x*w,v=y*h
    const metre=z=>Math.abs(cal.image([.5,z])[0]-cal.image([-.5,z])[0])*w
    const scale=metre(Math.min(F.net,Math.max(-5,cal.world([x,y])[1]-3)))
    const step=Math.max(2,Math.round(scale/10))
    const x0=Math.max(0,Math.floor(u-2.3*scale)),x1=Math.min(w,u+2.3*scale)
    const y0=Math.max(0,Math.floor(v-2*scale)),y1=Math.min(h,v+3.7*scale)
    const cols=Math.floor((x1-x0)/step),rows=Math.floor((y1-y0)/step)
    if(scale<6||cols<4||rows<5||!Number.isFinite(rows+cols))return null
    const blocks=new Uint8Array(rows*cols)
    // In a short clip a stationary player's torso can be present in the
    // median. Compare against the playing surface on that row as a fallback.
    const floor=new Uint8Array(h*3)
    if(stationary){
      const swatches=new Uint8Array(19)
      for(let j=y0;j<y1;j++)for(let channel=0;channel<3;channel++){
        for(let k=0;k<swatches.length;k++){
          const column=Math.floor(w*(.25+.5*k/(swatches.length-1)))
          swatches[k]=data[(j*w+column)*4+channel]
        }
        floor[3*j+channel]=swatches.sort()[9]
      }
    }
    for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
      let n=0
      for(let r=0;r<step;r++)for(let c=0;c<step;c++){
        const k=(y0+j*step+r)*w+x0+i*step+c,b=k*4
        const ref=stationary?floor:bg.data,offset=stationary?(y0+j*step+r)*3:b
        const diff=Math.max(Math.abs(data[b]-ref[offset]),Math.abs(data[b+1]-ref[offset+1]),Math.abs(data[b+2]-ref[offset+2]))
        if(diff>(stationary?48:36))n++
      }
      if(n>=step*step*.26)blocks[j*cols+i]=1
    }
    let best=null,score=0
    for(let i=0;i<blocks.length;i++){
      if(!blocks[i])continue
      const todo=[i]
      const widths=new Uint16Array(rows)
      blocks[i]=0
      let top=rows,bottom=0,left=cols,right=0,total=0
      while(todo.length){
        const k=todo.pop(),c=k%cols,r=Math.floor(k/cols)
        widths[r]++
        top=Math.min(top,r);bottom=Math.max(bottom,r+1)
        left=Math.min(left,c);right=Math.max(right,c+1);total++
        for(let a=Math.max(0,r-1);a<=Math.min(rows-1,r+1);a++)
          for(let b=Math.max(0,c-1);b<=Math.min(cols-1,c+1);b++){
            const n=a*cols+b
            if(blocks[n]){blocks[n]=0;todo.push(n)}
          }
      }
      const feet=y0+bottom*step,mid=x0+(left+right)*step/2
      const [px,z]=cal.world([mid/w,feet/h]),unit=metre(z)
      if(stationary||(bottom-top)*step>3.1*unit){
        // A service centre line or the net strap can touch the player's
        // silhouette. Only use the top of a sustained body-width region.
        const minWidth=Math.max(2,Math.ceil(.22*unit/step))
        while(top+1<bottom&&(widths[top]<minWidth||widths[top+1]<minWidth)){
          total-=widths[top++]
        }
        if(top+1>=bottom)continue
      }
      const size=(bottom-top)*step/unit,lon=(feet-v)/unit
      if(feet>h-step||size<.65||size>3.1||z>F.net+.6||z< -9||Math.abs(px)>8||
         lon<.08||lon>3.65||Math.abs(u-mid)>unit*2.6||total*step*step<unit*unit*.115)continue
      const fit=total/(1+Math.abs(size-1.72)+Math.abs(u-mid)/unit*.35)
      if(fit>score){best={feet,z,lon,size};score=fit}
    }
    if(!stationary&&(!best||best.size<1.08||best.lon<.35)){
      const still=stance(shot,frame,bg,cal,true)
      if(still)return still
    }
    if(!best||best.size<.9)return null
    // The lowest visible foot usually trails the contact. Use a shorter
    // reach overhead than on a forward ground stroke or a stretched volley.
    const offset=shot.high ? .55 : Math.min(1.12,best.lon*.91)
    // Use the scale at the stance to bound the estimated contact height.
    // Off-centre cameras also need the local slope of the baseline.
    const unit=metre(best.z)
    const displacement=cal.image([0,best.z])[1]-cal.image([0,best.z+offset])[1]
    const height=(best.feet-v-displacement*h)/unit
    if(height<(shot.high?1.75:.075)||height>(shot.high?3.5:2.25))return null
    const foot=[x,y+height*unit/h]
    if(foot[1]<=y||foot[1]>1)return null
    return foot
  }
  // Look backwards from one selected contact. The incoming bounce is a
  // different event from the first landing of the shot being reviewed.
  function incoming(frames,cal,aspect,start,scale=1){
    if(!scale||!start?.p||!frames?.length)return null
    const window=frames.filter(f=>f.t>=start.t-1.65*scale&&f.t<=start.t)
    const {path}=tracks(window,aspect,scale)
    const hit={t:start.t/scale,x:start.p[0]*aspect,y:start.p[1]}
    let best=null,score=0
    for(const tail of path){
      const a=tail[0],b=tail.at(-1)
      if(hit.t-b.t>.1||gap(hit,b)>.1||hit.t-a.t<.1||hit.t-a.t>1.2||quality(tail)<.5)continue
      const v=velocity(tail,0,tail.indexOf(neighbour(tail,0,.12)))
      if(!v)continue
      for(const run of path){
        const p=run.at(-1),dt=a.t-p.t
        if(dt<0||dt>.105||p.q<.4||p.t-run[0].t<.15||p.y-run[0].y<.12)continue
        const [x,y]=cal.world(pos(p,aspect))
        if(!(y>-.8&&y<F.net&&Math.abs(x)<6))continue
        const u=velocity(run,run.indexOf(neighbour(run,run.length-1,-.12)),run.length-1)
        if(!u||u.y<.45||u.y-v.y<.38||Math.abs(u.x-v.x)>.55)continue
        const error=gap(advance(p,v,dt),a)
        if(error>.022)continue
        const rank=quality(tail)+p.q-8*error-3*gap(hit,b)-dt
        if(rank>score){best=window[p.i].t;score=rank}
      }
    }
    return best
  }
  return {detect,background,stance,incoming}
})()
if(typeof module!=='undefined')module.exports=Rally
