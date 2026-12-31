'use strict'
// One observed point, not a population norm. Frame numbers are zero-based.
// RacketVision match14_000.mp4, Djokovic vs Nadal. The three schematics use
// manually read coordinates in 400x320 crops. Occluded joints are omitted.
// Outgoing depth/margin are SwingLab estimates from the same video.
const Diagnosis=(()=>{
  const T=typeof Tennis==='undefined'?require('./analysis.js'):Tennis
  const source='https://huggingface.co/datasets/linfeng302/RacketVision/blob/main/tennis/videos/match14_000.mp4'
  function sample(stroke,frame,bounce,ball,origin,depth,margin,poses){
    const frames=poses.map((xy,i)=>({
      t:(frame+[-15,0,12][i])/60,
      p:Object.fromEntries(xy.flatMap((p,j)=>p?[[T.joints[j],[p[0]/400,p[1]/320]]]:[]))
    }))
    return {name:'德约科维奇 · '+(stroke==='反手'?'双手反手':stroke),stroke,view:'背面',hand:'右手',grip:stroke==='反手'?'双手':null,
      width:400,height:320,source,frame,bounce,frames,hit:{t:frame/60,confirmed:true,ball:[ball[0]/400,ball[1]/320]},
      arrival:bounce/60,scale:1,origin,landing:{depth,margin,zone:'右路',x:8.23/2-margin,y:23.77-depth}}
  }
  const library=[
    sample('正手',139,115,[340,116],[1.41,-.85],3.56,1.53,[
      [[196,107],[182,140],[168,166],[184,180],[207,131],[231,132],[262,115],[164,199],[212,239],[205,300],[185,201],[173,228],[130,268]],
      [[193,80],[218,113],[242,122],[270,109],[160,106],[138,122],[147,102],[194,175],[202,230],[205,288],[167,173],[161,212],[159,243]],
      [[192,91],[203,117],null,null,[176,119],[169,158],[157,166],[200,183],[210,233],[220,296],[170,181],[148,221],[135,273]]
    ]),
    sample('反手',296,254,[143,107],[-4.8,-.08],2.22,2.03,[
      [[254,89],[263,119],[253,147],[220,164],[250,118],null,[223,157],[274,182],[231,222],[264,266],[255,181],[237,215],[215,229]],
      [[219,73],[241,106],null,[193,126],[208,104],[189,125],[195,128],[232,167],[205,218],[236,250],[208,167],[198,218],[185,228]],
      [[205,56],[222,88],[256,96],[254,66],[196,84],null,[242,61],[216,149],[207,193],[191,228],[193,149],[192,188],[194,237]]
    ])
  ]
  function fromRecord(s,frames=s.frames,hit=s.hits[s.index]){
    return {name:s.name,width:s.width,height:s.height,stroke:s.stroke,hand:s.hand,view:s.view,
      demo:s.demo,hit,grip:hit.grip,frames:frames.slice(2,5),images:s.thumbs.slice(2,5),scale:hit.reviewScale??1,arrival:hit.arrival}
  }
  const finite=Number.isFinite
  function metrics(s){
    const result={}
    if(!s||s.demo)return result
    if(s.landing&&finite(s.landing.depth)&&finite(s.landing.margin)&&!s.uncertain){
      result.depth=+s.landing.depth.toFixed(2)
      result.margin=+s.landing.margin.toFixed(2)
    }
    if(s.hit?.unknown||!s.hit?.confirmed)return result
    const ground=['正手','反手'].includes(s.stroke)
    const elapsed=(s.hit.t-s.arrival)/s.scale
    if(ground&&s.scale>0&&finite(s.arrival)&&s.arrival>=0&&finite(elapsed)&&elapsed>0&&elapsed<=2.5)
      result.wait=Math.round(elapsed*1000)
    const f=s.frames?.[1]
    if(!f||f.multi)return result
    const m=T.measure(s,f,s.hit.ball)
    if(finite(m.ratio))result.height=Math.round(100*m.ratio)
    if(finite(m.offset))result.forward=+m.offset.toFixed(2)
    if(finite(m.lean))result.lean=m.lean
    if(finite(m.elbow)&&s.stroke!=='反手')result.elbow=m.elbow
    return result
  }
  const fields=[
    ['lean','触拍躯干倾角','°'],['elbow','持拍臂肘角','°'],['height','触球高度','%'],
    ['forward','身前距离',' 倍'],['wait','来球弹地至触拍',' ms'],
    ['depth','距对方底线',' m'],['margin','距边线',' m']
  ]
  function mismatch(s,r){
    if(s.demo)return '示例只演示操作。请上传实拍视频进行个人诊断。'
    if(!s.stroke)return '请先选择本拍类型，并核对持拍手。'
    if(!r)return '尚未选择同类参考，可先根据本球练习。'
    if(r.demo)return '示意图无法作为测量参考。'
    if(!s.stroke||s.stroke!==r.stroke||s.stroke==='其他')return '请选择与本球相同的击球类型。'
    if(s.stroke==='反手'&&(!s.grip||s.grip!==r.grip))return '请核对单手或双手反手。握拍方式不同或未知时，仅并排观察。'
    if(!['背面','正面','侧面向右','侧面向左'].includes(s.view)||s.view!==r.view)return '机位不匹配或不明确，仅并排观察。请选择同一方向的参考。'
    if(!['左手','右手'].includes(s.hand)||s.hand!==r.hand)return '持拍手不同或未知，仅并排观察，暂不计算差值。'
    if(s.hit.unknown||r.hit.unknown||!s.hit.confirmed||!r.hit.confirmed)return '触拍仍是候选帧，确认后再做定量对照。'
    if(s.frames?.[1]?.multi||r.frames?.[1]?.multi)return '画面中检测到多人，需先核对分析对象。'
    return ''
  }
  function trajectory(s,m,goal){
    if(s.stroke==='发球')return '发球单独练习。先选定对角发球区的目标，连续发 5 球，记录入区次数，再比较落点分散程度。'
    if(!s.flight)return '近景可检查挥拍，手腕路径不能代表出球轨迹。用固定后场机位另拍 5 球，选择「后场球路」，比较落点方向、深度和边线余量。'
    if(s.uncertain||!finite(m.depth))return '第一跳或轨迹证据不足，请先逐帧核对落地位置。暂不根据这条轨迹调整击球。'
    const p=s.landing
    if(p.area==='本方半场')return '第一跳标在本方场地。先检查落地帧和过网情况，再用中等力度练习打过网带上方的目标。'
    const status=(m.depth<0?'估计超出底线 '+(-m.depth)+' 米':m.margin<0?'估计超出边线 '+(-m.margin)+' 米':p.zone+'，距底线 '+m.depth+' 米')+'。'
    if(m.margin<.6||m.depth<.6)return status+'这拍接近场线或可能出界。把目标向场内移约 1 米，保持挥拍节奏，再比较 5 球的界内率。'
    if(goal==='深区'&&m.depth>5.485)return status+'在发球线与底线之间放一个目标。保持挥拍节奏，试着提高过网瞄准点，记录 5 球有几球进入深区。'
    if(goal!=='深区'&&goal!==p.zone)return status+'目标为'+goal+'。先用中等力度向该区域连续打 5 球，保持稳定的触拍位置，记录命中数。'
    return status+'已落在所选'+goal+'。用相同来球复打 5 球，比较命中次数和落点分散程度，再决定是否加速。'
  }
  function assess(s,r,goal='深区'){
    const mine=metrics(s),ref=metrics(r),note=mismatch(s,r)
    // A conservative screening rule for comparing poses, not a coaching norm.
    const heightGap=!note&&Math.abs(mine.height-ref.height)>40
    const differentWidth=s.widthMode==='双打'&&!!r?.source
    const rows=fields.filter(([k])=>finite(mine[k])||finite(ref[k])).map(([key,label,unit])=>{
      const a=mine[key],b=differentWidth&&key==='margin'?undefined:ref[key]
      const skip=heightGap&&['lean','elbow','forward'].includes(key)
      const delta=!note&&!skip&&finite(a)&&finite(b)?+(a-b).toFixed(2):null
      return {key,label,unit,a,b,delta}
    })
    const diff=k=>rows.find(row=>row.key===k)?.delta
    let form
    if(s.demo)form='请上传同一机位拍摄的完整挥拍，确保肩、髋、持拍手都在画面内。'
    else if(!s.hit.confirmed||s.hit.unknown)form='先逐帧找到球与拍面接触的画面，校准球心，再判断动作。'
    else if(!finite(mine.lean))form='未得到可靠的肩髋位置。请放大近场球员，检查关节或改用全身近景。'
    else if(heightGap)form='本球触球位置比参考'+(mine.height<ref.height?'低':'高')+'，请换用高度相近的参考再比较姿势。'+(mine.height<ref.height?'用小步调整到位，屈膝迎低球，检查随挥后能否平稳回位。':'先调整与来球的距离，观察高球时能否保持平衡、顺畅随挥。')
    else if(diff('lean')>=8)form='这拍的躯干投影比参考多倾斜 '+diff('lean')+'°。回看是否伸身够球。用小步调整距离，比较随挥后能否平稳回位。'
    else if(Math.abs(diff('elbow')||0)>=15)form='触拍肘角比参考'+(diff('elbow')>0?'大':'小')+Math.abs(diff('elbow'))+'°。用同样的喂球，试着调整身体与球的间距，检查能否顺畅挥完，避免刻意锁肘。'
    else if(s.stroke==='反手')form='对照触拍前的转肩和随挥后的回位。用相同喂球练 5 次，检查脚步能否先到位、挥拍后能否保持平衡。'
    else if(s.stroke==='发球')form='对照抛球和落地姿势。先用相同站位练 5 次抛球，检查抛球位置是否稳定。'
    else form='回看触拍前的转肩与随挥后的支撑。先做 5 次定点喂球，用调整步留出挥拍空间，观察能否稳定回位。'
    let timing
    if(s.demo||!s.hit.confirmed||s.hit.unknown)timing='先确认触拍帧，不能从自动分段的长短判断早晚。'
    else if(s.stroke==='发球')timing='比较抛球、向上挥拍和触拍的衔接。若经常等球下落，先固定抛球节奏再复拍。'
    else if(s.stroke==='截击')timing='在对方击球时做好准备。请同伴交替喂两侧，检查是否有时间在身体前方迎球。'
    else if(finite(mine.wait)){
      const d=diff('wait')
      timing='弹地后约 '+mine.wait+' ms 触拍。'+(d==null?'':Math.abs(d)<=50?'与参考间隔接近，帧选择会影响差值。':'比参考'+(d>0?'长':'短')+Math.abs(d)+' ms，需结合来球速度和弹跳高度判断。')+
        '用同速喂球，尝试在弹地前完成转肩，比较 5 次触球高度是否更稳定。'
    }else if(finite(mine.forward)&&mine.forward<=.1)timing='侧面画面中球心接近髋部中线或在其后。试着更早准备，检查相同喂球下能否在身前自然触球。'
    else if(finite(mine.height)&&mine.height>100)timing='这一拍的触球高度超过肩部。对同一高弹球，分别尝试提前迎球和后退等球回落，比较哪组更稳定。'
    else if(!s.stroke||s.stroke==='其他')timing='先选择击球类型。底线击球可检查弹地与触拍的间隔，发球和截击需单独判断。'
    else if(!s.scale)timing='请核对原视频的慢放倍率，再计算真实的弹地至触拍间隔。'
    else timing='缺少可靠的来球弹地时刻。'+(s.url?'可在回放中标出弹地帧，再查看间隔。':'请用原片核对来球弹地和触拍。')+'单帧无法判断触拍早晚。'
    const tips=[['动作调整',form],['击球时机',timing],['出球路线',trajectory(s,mine,goal)]]
    return {mine,ref,note,rows,tips,heightGap}
  }
  return {source,library,fromRecord,metrics,assess}
})()
if(typeof module!=='undefined')module.exports=Diagnosis
