const test=require("node:test")
const assert=require("node:assert/strict")
const F=require("../web/js/flight.js"), fit=require("../web/js/court-fit.js")

function fixture(corners,skip=false){
  const width=960,height=540,data=new Uint8ClampedArray(width*height*4)
  for(let i=0;i<data.length;i+=4)data.set([60,112,151,255],i)
  const cal=F.calibration(corners,'single')
  for(const [a,b] of F.lines()){
    if(skip&&a[0]===0&&b[0]===0)continue
    const [x,y]=cal.image(a),[u,v]=cal.image(b)
    for(let i=0;i<=1600;i++){
      const dx=Math.round((x+(u-x)*i/1600)*width),dy=Math.round((y+(v-y)*i/1600)*height)
      if(dx>0&&dx<width-1&&dy>0&&dy<height-1)
        for(let k=-1;k<=1;k++)for(let j=-1;j<=1;j++)
          data.set([227,239,245,255],4*((dy+k)*width+dx+j))
    }
  }
  return {width,height,data}
}
test("court registration finds a tilted off-centre full court",()=>{
  for(const corners of [
    [[.21,.79],[.77,.84],[.61,.31],[.29,.29]],
    [[.14,.89],[.78,.83],[.71,.32],[.48,.33]],
    [[.20,.92],[.86,.92],[.67,.23],[.39,.23]]]){
    const found=fit.detect(fixture(corners),F)
    assert.ok(found)
    found.forEach(([x,y],j)=>{
      assert.ok(Math.hypot(x-corners[j][0],y-corners[j][1])<.011)
    })
  }
})
test("court registration rejects blank frames and a missing centre service line",()=>{
  const c=[[.21,.79],[.77,.84],[.61,.31],[.29,.29]]
  const sample=fixture(c,true)
  assert.equal(fit.detect(sample,F),null)
  sample.data.fill(100)
  assert.equal(fit.detect(sample,F),null)
})
