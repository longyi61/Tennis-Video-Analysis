// Run with node --test tests/analysis.test.js
const test = require('node:test')
const assert = require('node:assert/strict')
const T = require('../web/js/analysis.js')

test('sample points and views are measured in original pixel coordinates', () => {
  const s=T.sample(), f=s.frames[3], ball=s.hits[0].ball
  const m=T.measure(s,f,ball)
  assert.equal(m.elbow,164)
  assert.equal(m.height,'腰肩之间')
  assert.equal(m.left,151)
  assert.ok(m.offset>0)
  s.view='侧面向左'
  assert.equal(T.measure(s,f,ball).offset,-m.offset)
  s.view='其他视角'
  assert.equal(T.measure(s,f,ball).offset,null)
  assert.equal(T.measure(s,f,null).height,null)
  s.hand='左手'
  assert.notEqual(T.measure(s,f).elbow,m.elbow)
})

test('portrait padding and hidden landmarks do not become measurements', () => {
  const raw={t:0,motion:0,balls:[[.1,.5,.8]],people:[{rWrist:[.1,.6,.9],rShoulder:[.375,.2,.8],
    lShoulder:[.625,.2,.8],rHip:[.45,.5,.78],lHip:[.55,.5,.68],lKnee:[.55,.7,.08]}]}
  const f=T.parse(raw,[.5,1])
  assert.equal(f.p.rShoulder[0],.25)
  assert.equal(f.p.rWrist,undefined)
  assert.equal(f.p.lKnee,undefined)
  assert.equal(f.balls.length,0)
  assert.equal(T.measure({width:360,height:720,hand:'右手'},f).elbow,null)
  assert.equal(T.angle([1,1],[1,1],[4,4]),null)
})

test('a static scene is not a confirmed stroke',()=>{
  const s={width:1000,height:550,hand:'左手',times:[0,.1,.2,.3,.4]}
  s.frames=s.times.map(t=>({t,p:{},motion:0,balls:[]}))
  T.detect(s)
  assert.ok(s.hits[0].unknown)
  assert.equal(s.hits[0].ball,undefined)
  assert.equal(T.phases(s)[3].t,.2)
  assert.equal(T.nearest([0,.012,.065,.12],.055),2)
})

test('recover a left-handed swing near the end of a three-frame ball track',()=>{
  const s={width:1000,height:1000,hand:'左手'}
  s.times=Array.from({length:20},(_,i)=>i*.05)
  s.frames=s.times.map((t,i)=>({t,motion:1,
    p:{lShoulder:[.5,.3],lHip:[.5,.5],lWrist:[i<9?.3:i===9?.4:.5,.4]},
    balls:i>=6&&i<=8?[[.02*(i-6)+.06,.4,.94]]:[]}))
  T.detect(s)
  const hit=s.hits[s.index]
  assert.equal(hit.t,.4)
  assert.deepEqual(hit.ball,[.1,.4])
  assert.equal(hit.confirmed,false)
  assert.equal(hit.track,true)
  s.frames.forEach(f=>f.balls=[])
  T.detect(s)
  assert.ok(!s.hits[s.index].ball)
  assert.ok(!s.hits[s.index].confirmed)
})

test('overlapping wrist and elbow are not reported as a near-zero elbow angle',()=>{
  const s={width:1280,height:720,hand:'右手'}
  const f={p:{rShoulder:[.44,.41],rElbow:[.63,.41],rWrist:[.62,.411]}}
  assert.equal(T.measure(s,f).elbow,null)
})
