const test=require('node:test')
const assert=require('node:assert/strict')
const F=require('../web/js/flight.js')
const Rally=require('../web/js/rally.js')
const Overview=require('../web/js/overview.js')
const {execFileSync}=require('node:child_process')
const {resolve}=require('node:path')
const norm=([x,y])=>[x/1280,y/720]
const corners=[[88.304,657.359],[1191.696,657.359],[857.986,175.85],[422.014,175.85]].map(norm)
const cal=F.calibration(corners)
const start={t:.5,p:norm([763.11,539.18])},foot=norm([760.46,630.13])
const end={t:1.5,p:norm([517.07,202.69]),confirmed:true}
const times=Array.from({length:126},(_,i)=>i/60)
test('independent service intersections, cropped baseline and skewed camera',()=>{
  const service=[[334,450],[946,450],[829,227],[451,227]].map(norm)
  const ref=F.calibration(service,'service')
  for(const c of [ref,cal]){
    const [x,y]=c.world(end.p)
    assert.ok(Math.abs(x+2.85)<.05&&Math.abs(y-20.68)<.14)
  }
  const skewed=F.calibration([[.08,.92],[.84,.84],[.68,.1],[.35,.16]],'single')
  const p=skewed.world(skewed.image([2,18]))
  assert.ok(Math.abs(p[0]-2)+Math.abs(p[1]-18)<1e-8)
  assert.throws(()=>F.calibration([...corners].reverse()))
  assert.throws(()=>F.calibration([corners[0],corners[0],corners[2],corners[3]]))
})
test('uses only ground marks for displacement, not the elevated ball centre',()=>{
  const m=F.calculate(cal,start,foot,end,times)
  assert.ok(Math.abs(m.speed-73.94868)<.01)
  assert.ok(m.range[0]<m.speed&&m.range[1]>m.speed)
  assert.equal(F.calculate(cal,{...start,p:[.2,.2]},foot,end,times).speed,m.speed)
  assert.equal(F.calculate(cal,start,foot,end,times,2).speed,m.speed*2)
  assert.equal(F.calculate(cal,start,foot,end,times,0).speed,undefined)
  assert.equal(F.calculate(cal,start,null,end,times).speed,undefined)
  assert.equal(F.calculate(cal,start,foot,{...end,confirmed:false},times),null)
  assert.throws(()=>F.calculate(cal,start,foot,{...end,t:.2},times))
  assert.equal(F.calculate(cal,start,foot,{...end,t:32/60},times).speed,undefined)
  assert.ok(F.describe([4.8,22],F.single).margin<0&&F.describe([4.8,22],F.doubles).margin>0)
})
test('no candidate from a blank court or a disconnected pair of points',()=>{
  const blank=times.map(t=>({t,balls:[]}))
  assert.deepEqual(F.suggest(blank,cal,16/9),[])
  assert.deepEqual(F.follow(blank,start,16/9),[start])
  assert.equal(F.bounce([start,end],cal),null)
})
test('end-to-end local decoding, small-ball detection and first bounce on synthetic fixture',()=>{
  const code="from backend import media; import json; media.build(); print(json.dumps(list(media.scan('web/assets/court-demo.mp4',True))))"
  const result=execFileSync('python3',['-c',code],{cwd:resolve(__dirname,'..'),encoding:'utf8'})
  const [meta,...frames]=JSON.parse(result.trim().split('\n').at(-1))
  assert.equal(frames.length,126)
  const shots=F.suggest(frames,cal,16/9)
  assert.equal(shots.length,1)
  const q=shots[0]
  assert.equal(q.start.t,.5)
  assert.equal(q.end.t,1.5)
  assert.equal(q.end.confirmed,false)
  assert.equal(q.path.filter(r=>r.t<=q.end.t).length,61)
  const m=F.calculate(cal,q.start,foot,{...q.end,confirmed:true},meta.times)
  assert.ok(Math.abs(m.speed-73.94868)<.7)
  assert.ok(Math.hypot(m.landing.x+2.85,m.landing.y-20.68)<.17)
  const batch=Rally.detect(frames,cal,16/9)
  assert.equal(batch.length,1)
  assert.equal(batch[0].start.t,.5)
  assert.equal(batch[0].end.t,1.5)
  assert.equal(batch[0].start.inferred,false)
  const cut=Rally.detect(frames.slice(0,81),cal,16/9)
  assert.equal(cut.length,1)
  assert.equal(cut[0].end,null)
  assert.ok(cut[0].path.length>=40)
  const many=Array.from({length:24},(_,i)=>frames.map(f=>({...f,t:f.t+i*2.1}))).flat()
  const repeated=Rally.detect(many,cal,16/9)
  assert.equal(repeated.length,24)
  repeated.forEach((shot,i)=>{
    assert.ok(Math.abs(shot.start.t-i*2.1-.5)<.02)
    assert.ok(Math.abs(shot.end.t-i*2.1-1.5)<.02)
  })
})
test('no automatic measurements on a static view',()=>{
  const still=times.map(t=>({t,balls:[[.3,.65,.99,.99],[.35,.35,.45,.7]]}))
  assert.deepEqual(Rally.detect(still,cal,16/9),[])
  const blank={width:640,height:360,data:new Uint8Array(640*360*4)}
  assert.equal(Rally.stance({start},blank,Rally.background([blank]),cal),null)
})
test('a stationary player aligned with a narrow court line retains a ground estimate',()=>{
  const frame={width:640,height:360,data:new Uint8Array(640*360*4)}
  function rect(x,y,w,h){
    for(let j=y;j<y+h;j++)frame.data.fill(255,(640*j+x)*4,(640*j+x+w)*4)
  }
  rect(318,120,4,125)
  assert.equal(Rally.stance({start},frame,frame,cal),null)
  rect(303,230,34,64)
  rect(303,294,9,32)
  rect(328,294,9,32)
  const point=Rally.stance({start},frame,frame,cal)
  assert.ok(point&&Math.abs(point[1]-foot[1])<.05)
})

// Only the independent intensity observations survive in this clip.
// Normalised image coordinates include camera foreshortening and a static distraction.
function faintReturn(fps){
  return Array.from({length:Math.ceil(fps*1.45)},(_,i)=>{
    const t=i/fps,d=t-.3,dt=Math.min(.8,Math.max(d,0))
    const y=.72+(-1.4+.64375*dt)*dt/(1+1.4*dt)
    const x=.45+.23*dt/(1+1.4*dt)
    const p=[x+(d<0?.09*d:Math.max(d-.8,0)*.04),y+(d<0?.32*d:-Math.max(0,d-.8)*.41),.87]
    return {t,balls:[],streaks:[p,[.4,.6,.7]]}
  })
}
const faintCourt=F.calibration([[.21,.81],[.79,.81],[.64,.26],[.36,.26]],'single')
test('a fast secondary object crossing a visible ball does not become its bounce',()=>{
  const frames=Array.from({length:80},(_,i)=>{
    const t=i/60,d=Math.min(.95,t),x=.36+.2*t
    const y=.73-1.15*d+.75*d*d-.6*(t-d)
    const balls=[[x,y,.87,.84]]
    // A brighter object departs upward while the real ball keeps flying.
    if(i>=36&&i<=42)balls.push([x,.73-1.15*.55+.75*.55**2-1.56*(t-.55),.99,.92])
    return {t,balls}
  })
  const shots=Rally.detect(frames,faintCourt,16/9)
  assert.equal(shots.length,1)
  assert.equal(shots[0].end.t,.95)
  const cut=Rally.detect(frames.slice(0,58),faintCourt,16/9)
  assert.equal(cut[0].end,null)
})
test('a fast diagonal return with duplicate samples is joined across the net without synthetic points',()=>{
  // A 50 Hz camera converted to 60 fps, with one missing observation.
  const frames=Array.from({length:75},(_,i)=>{
    const t=i/60,d=Math.min(.8,Math.floor(t*50)/50),post=Math.max(0,t-.8)
    const x=.21+1.2*d/(1+1.8*d)+post*.1
    const y=.71+(-1.7+.64*d)*d/(1+1.8*d)-post*.56
    return {t,balls:i===7?[]:[[x,y,.86,.77]]}
  })
  const shots=Rally.detect(frames,faintCourt,16/9)
  assert.equal(shots.length,1)
  const shot=shots[0]
  assert.ok(shot.start.t<=1/60)
  assert.equal(shot.end.t,.8)
  assert.ok(!shot.serve)
  assert.ok(shot.path.every(({t,p},i)=>{
    const ball=frames[Math.round(t*60)].balls[0]
    return ball&&Math.hypot(p[0]-ball[0],p[1]-ball[1])<1e-8&&(!i||shot.path[i-1].t<t)
  }))
})
test('a high opening serve requires a visible rebound and flags a partial contact',()=>{
  const frames=Array.from({length:45},(_,i)=>{
    const t=i/60,d=Math.min(.5,t),post=t-d
    const x=.56-.45*d+.29*d*d-.1*post,y=.457-.45*d+.49*d*d-.66*post
    return {t,balls:[[x,y,.85,.8]]}
  })
  const shots=Rally.detect(frames,faintCourt,16/9)
  assert.equal(shots.length,1)
  assert.ok(shots[0].serve&&shots[0].partial)
  assert.equal(shots[0].end.t,.5)
  assert.deepEqual(Rally.detect(frames.slice(0,31),faintCourt,16/9),[])
})
test('uncertain measurements stay available for review but never affect speed statistics',()=>{
  const rows=[{speed:90,coverage:.7},{speed:80,coverage:.87},{speed:161,coverage:.69},
    {speed:140,coverage:.90,reason:'片头发球'},{speed:null,coverage:.9}]
  assert.deepEqual(Overview.speedStats(rows),{avg:85,peak:90,median:85,count:2})
  const review=Overview.filterRows(rows,'review')
  assert.equal(review.length,3)
  assert.deepEqual(Overview.speedStats(review),{avg:null,peak:null,median:null,count:0})
})
test('recover a perspective arc from intensity only at several frame rates',()=>{
  for(const fps of [30,50,60,120]){
    const s=faintReturn(fps)
    const q=Rally.detect(s,faintCourt,16/9)
    assert.equal(q.length,1)
    assert.equal(q[0].start.t,.3)
    assert.equal(q[0].end.t,1.1)
    assert.equal(q[0].streak,true)
    assert.ok(q[0].path.every(p=>s.some(f=>f.t===p.t&&Math.abs(f.streaks[0][0]-p.p[0])<1e-8)))
  }
})
test('missing bounce frames, no approach and static light produce no invented measurements',()=>{
  const s=faintReturn(50)
  assert.deepEqual(Rally.detect(s.slice(15),faintCourt,16/9),[])
  for(const f of s)if(Math.abs(f.t-1.1)<.068)f.streaks=[]
  const shots=Rally.detect(s,faintCourt,16/9)
  assert.equal(shots.length,1)
  assert.equal(shots[0].end,null)
  assert.ok(shots[0].path.every(p=>Math.abs(p.t-1.1)>.068))
  assert.deepEqual(Rally.detect(s.map(f=>({...f,streaks:[[.5,.7,.97]]})),faintCourt,16/9),[])
})
