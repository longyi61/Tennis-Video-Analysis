// All points use top-left normalized coordinates. Convert to source pixels before measuring.
const Tennis = (() => {
  const labels = ['准备姿势','转体引拍','向前挥拍','击球瞬间','随挥动作','回位准备']
  const joints = ['nose','rShoulder','rElbow','rWrist','lShoulder','lElbow','lWrist','rHip','rKnee','rAnkle','lHip','lKnee','lAnkle']
  const links = [[1,2],[2,3],[4,5],[5,6],[1,4],[1,7],[4,10],[7,10],[7,8],[8,9],[10,11],[11,12]]
  const clamp = (x,a,b)=>Math.max(a, Math.min(x,b))
  const mid = (a,b)=>a && b ? [(a[0]+b[0])/2,(a[1]+b[1])/2] : null
  const dist = (a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1])
  function nearest(times,t) {
    let l=0,r=times.length-1
    while(l<r){let k=(l+r)>>1; if(times[k]<t) l=k+1; else r=k}
    return l && t-times[l-1]<times[l]-t ? l-1 : l
  }
  function angle(a,b,c){
    if(!a||!b||!c||dist(a,b)<5||dist(c,b)<5) return null
    const d=((a[0]-b[0])*(c[0]-b[0])+(a[1]-b[1])*(c[1]-b[1]))/(dist(a,b)*dist(c,b))
    return Math.round(Math.acos(clamp(d,-1,1))*180/Math.PI)
  }
  function jointAngle(a,b,c){
    const degrees=angle(a,b,c)
    // An overlapping or edge-on limb is too foreshortened for a useful estimate.
    if(degrees==null||degrees<15)return null
    const lengths=[dist(a,b),dist(b,c)]
    return Math.min(...lengths)<.22*Math.max(...lengths)?null:degrees
  }
  function sample(){
    // Six independently illustrated poses. Sample clock is a slideshow clock.
    const points=[
      [[311,54],[252,93],[237,144],[294,174],[311,94],[330,138],[324,164],[241,209],[232,258],[197,333],[297,199],[331,263],[323,329]],
      [[306,60],[257,94],[220,129],[179,122],[312,98],[368,109],[409,103],[258,202],[238,263],[200,335],[304,204],[357,257],[350,332]],
      [[315,68],[261,121],[225,153],[180,191],[321,99],[342,127],[362,134],[270,203],[275,266],[215,330],[314,201],[374,253],[352,327]],
      [[695,113],[640,223],[764,289],[923,322],[574,197],[638,261],[718,194],[587,484],[485,658],[306,780],[686,467],[827,582],[917,807]],
      [[325,47],[321,79],[349,61],null,[282,86],null,null,[289,200],[276,268],[205,322],[327,194],[364,249],[382,328]],
      [[318,51],[250,99],[235,145],[297,178],[311,99],[326,144],[319,166],[241,209],[234,259],[200,336],[298,210],[337,267],[326,326]]
    ]
    const frames=points.map((pts,i)=>({t:i,p:Object.fromEntries(pts.flatMap((a,k)=>a?[[joints[k],[a[0]/(i===3?1672:678),a[1]/(i===3?941:380)]]]:[])),balls:[]}))
    return {demo:true,name:'正手分解示例',width:1672,height:941,stroke:'正手',hand:'右手',view:'侧面向右',
      frames,thumbs:frames.map((_,i)=>'assets/phase-'+i+'.jpg'),times:frames.map(f=>f.t),
      hits:[{t:3,ball:[1280/1672,315/941],confirmed:true}],index:0,duration:5,fps:1}
  }
  function parse(raw,scale,previous){
    const unpad=([x,y,s])=>[(x-.5)/scale[0]+.5,(y-.5)/scale[1]+.5,s]
    const valid=([x,y,c])=>x>=0&&x<=1&&y>=0&&y<=1&&c>=.28
    const people=raw.people.map(person=>{
      const p = Object.fromEntries(Object.entries(person).map(([k,v])=>[k,unpad(v)]).filter(([,v])=>valid(v)))
      const values=Object.values(p)
      if(values.length<4)return null
      const center=mid(p.rShoulder,p.lShoulder)||p.rShoulder||p.lShoulder||p.nose
      const height=Math.max(...values.map(v=>v[1]))-Math.min(...values.map(v=>v[1]))
      const score=height+values.length*.025-(previous?.center&&center ? 2*dist(previous.center,center):0)
      return {p,score,center}
    }).filter(Boolean).sort((a,b)=>b.score-a.score)
    const chosen=people[0]
    const switched=chosen?.center&&previous?.center&&dist(chosen.center,previous.center)>.26
    return {t:raw.t,p:switched?{}:chosen?.p||{},center:chosen?.center,multi:people.length>1,
      motion:raw.motion,balls:raw.balls.map(unpad).filter(valid)}
  }
  function pixels(s,p){
    return Object.fromEntries(Object.entries(p||{}).map(([k,[x,y]])=>[k,[x*s.width,y*s.height]]))
  }
  function detect(s){
    const arm=s.hand==='左手'?'l':'r'
    const poses=s.frames.map(f=>pixels(s,f.p))
    const samples=poses.map((p,i)=>{
      const w=p[arm+'Wrist'],center=mid(p.lShoulder,p.rShoulder)||p[arm+'Shoulder']
      const hip=mid(p.lHip,p.rHip)||p[arm+'Hip']
      const scale=center&&hip?dist(center,hip):0
      if(!w||!center||!scale||scale<.04*Math.min(s.width,s.height))return null
      return {r:[w[0]-center[0],w[1]-center[1]],w,scale}
    })
    const peaks=s.frames.map((f,i)=>{
      let a=samples[i-1], b=samples[i+1], c=samples[i]
      if(!c||(!a&&!b))return {t:f.t,score:0}
      const dt=(b?s.frames[i+1].t:f.t)-(a?s.frames[i-1].t:f.t)
      a=a||c;b=b||c
      const delta=dist(a.r,b.r)/c.scale
      if(delta>2.5||dt<=0||Math.max(a.scale,b.scale)>2*Math.min(a.scale,b.scale))return {t:f.t,score:0}
      const speed=Math.min(delta/dt,14)
      let ball=null,evidence=0
      for(const pos of f.balls){
        const d=dist([pos[0]*s.width,pos[1]*s.height],c.w)/c.scale
        if(d<.34||d>1.75||pos[2]<.36)continue
        const q=pos[2]/(1+Math.abs(1-d))
        if(q>evidence){ball=pos.slice(0,2);evidence=q}
      }
      return {t:f.t,score:speed,ball,evidence}
    })
    const scored=peaks.map((q,i)=>({...q,score:(q.score*.6+((peaks[i-1]?.score||0)+(peaks[i+1]?.score||0))*.2)*(1+(q.evidence||0)*2.2)}))
    const best=Math.max(0,...scored.map(q=>q.score))
    const hits=[]
    for (const p of scored.sort((a,b)=>b.score-a.score)){
      if(p.score<Math.max(1.45,best*.46)||!p.score||hits.length>=12)break
      if(hits.every(h=>Math.abs(h.t-p.t)>.75)) hits.push({...p,confirmed:false})
    }
    // A wrist can accelerate after impact. Look for a nearby moving ball track
    // that changes direction or disappears, even if the wrist is briefly occluded.
    for(const hit of hits){
      let rank=.36, refined
      for(let i=2;i<s.frames.length-1;i++){
        const f=s.frames[i], dt=hit.t-f.t
        if(dt<-.11||dt>.21||!f.balls.length)continue
        const ref=samples[i]||samples[i+1]||samples[i-1]
        if(!ref)continue
        for(const b of f.balls){
          const pixel=a=>[a[0]*s.width,a[1]*s.height]
          const d=dist(pixel(b),ref.w)/ref.scale
          if(b[2]<.4||d<.3||d>1.85)continue
          const prev=s.frames[i-1].balls.filter(a=>a[2]>.3).sort((a,c)=>dist(a,b)-dist(c,b))[0]
          if(!prev||dist(prev,b)<.008||dist(prev,b)>.26)continue
          const tolerance=Math.max(.012,dist(prev,b)*.65)
          const predict=(a,c)=>[2*a[0]-c[0],2*a[1]-c[1]]
          const before=s.frames[i-2].balls.some(a=>dist(a,predict(prev,b))<tolerance)
          const after=s.frames[i+1].balls.some(a=>dist(a,predict(b,prev))<tolerance)
          if(!before||after)continue
          const quality=b[2]/(1+Math.abs(d-1)*.7+Math.abs(dt)*4)
          if(quality>rank){rank=quality;refined={t:f.t,ball:b.slice(0,2),track:true}}
        }
      }
      if(refined)Object.assign(hit,refined)
    }
    if(!hits.length){
      const most=s.frames.reduce((a,b)=>a.motion>b.motion?a:b)
      hits.push({t:most.motion>.08?most.t:s.times[Math.floor(s.times.length/2)],unknown:true})
    }
    const first=hits[0]
    s.hits=hits.sort((a,b)=>a.t-b.t)
    s.index=hits.indexOf(first)
  }
  function measure(s,f,ball){
    const p=pixels(s,f?.p)
    const side=s.hand==='左手'?'l':'r'
    const shoulder=mid(p.lShoulder,p.rShoulder),hip=mid(p.lHip,p.rHip)
    const elbow=jointAngle(p[side+'Shoulder'],p[side+'Elbow'],p[side+'Wrist'])
    const left=jointAngle(p.lHip,p.lKnee,p.lAnkle), right=jointAngle(p.rHip,p.rKnee,p.rAnkle)
    const torso=hip&&shoulder&&hip[1]-shoulder[1]>.05*Math.min(s.width,s.height)
    const lean=torso?angle(shoulder,hip,[hip[0],hip[1]-100]):null
    const ratio=torso&&ball?(hip[1]-ball[1]*s.height)/(hip[1]-shoulder[1]):null
    const offset=torso&&ball&&s.view.startsWith('侧面')?
      (s.view==='侧面向右'?1:-1)*(ball[0]*s.width-hip[0])/dist(hip,shoulder):null
    const height=ratio==null?null:ratio>1.08?'肩部上方':ratio>.85?'肩高':ratio>.15?'腰肩之间':ratio>-.1?'髋高':'髋部下方'
    const angles={'持拍臂肘角':elbow,'躯干倾角':lean,'左膝夹角':left,'右膝夹角':right}
    return {elbow,left,right,lean,angles,ratio,offset,height}
  }
  function phases(s){
    if(s.demo||s.archive)return s.frames
    const hit=s.hits[s.index], t=hit.t
    const start=Math.max(0,t-.95,s.hits[s.index-1]?.t!=null?(t+s.hits[s.index-1].t)/2:0)
    const end=Math.min(s.times.at(-1),t+.85,s.hits[s.index+1]?(t+s.hits[s.index+1].t)/2:Infinity)
    const times=[start,t-(t-start)*.48,t-(t-start)*.16,t,t+(end-t)*.32,end]
    const stamps=s.frames.map(f=>f.t)
    return (hit.stages||times).map(value=>{
      const time=s.times[nearest(s.times,value)]
      const near=s.frames[nearest(stamps,time)]
      return {...near,t:time}
    })
  }
  return {labels,joints,links,clamp,nearest,angle,mid,parse,measure,sample,detect,phases}
})()
if(typeof module!=='undefined')module.exports=Tennis
