'use strict'
// Only ground coordinates (metres) enter these maps.
const Playbook=(()=>{
  const F=typeof Flight==='undefined'?require('./flight.js'):Flight
  const colors={'同侧':'#74ecff','异侧':'#ffbc6c','涉及中路':'#d3baff'}
  const pct=(n,d)=>d?Math.round(100*n/d)+'%':'—'
  function route(r,width=F.single){
    const a=r.origin?.[0],b=r.landing?.x
    if(!Number.isFinite(a)||!Number.isFinite(b))return ''
    return Math.min(Math.abs(a),Math.abs(b))<width/6?'涉及中路':a*b>0?'同侧':'异侧'
  }
  function placement(rows,width=F.single){
    const placed=rows.filter(r=>Number.isFinite(r.landing?.x)&&Number.isFinite(r.landing?.y))
    const inside=placed.filter(({landing:p})=>p.y>=F.net&&p.y<=F.length&&Math.abs(p.x)<=width/2)
    const deep=inside.filter(({landing:p})=>p.y>F.net+F.service)
    const routes=placed.filter(r=>route(r,width)&&Number.isFinite(r.origin[1]))
    return {placed,inside,deep,routes}
  }
  function adjacent(a,b,period){
    return a&&b.t>a.t&&b.t-a.t<1.5*period&&Math.hypot(b.x-a.x,b.y-a.y)<=2*(b.t-a.t)/period+.25
  }
  function movement(record,scale=1){
    const points=record?.points||[],period=record?.period||.2
    let distance=0,seconds=0,links=0
    const zones=[0,0,0]
    for(const [i,b] of points.entries()){
      zones[b.y<=0?0:b.y<=F.net-F.service?1:2]++
      const a=points[i-1]
      if(!adjacent(a,b,period))continue
      const d=Math.hypot(a.x-b.x,a.y-b.y)
      if(d>=.1)distance+=d
      seconds+=b.t-a.t;links++
    }
    const enough=links>=4
    return {points,zones,distance:enough?distance:null,seconds,speed:enough&&scale?3.6*scale*distance/seconds:null}
  }
  const line=(x,y,u,v,c='#e1f3f2',size=2,dash='')=>'<line x1="'+x+'" y1="'+y+'" x2="'+u+'" y2="'+v+'" stroke="'+c+'" stroke-width="'+size+'" stroke-dasharray="'+dash+'"/>'
  const dot=(x,y,r,c)=>'<circle cx="'+x+'" cy="'+y+'" r="'+r+'" fill="'+c+'" stroke="#123741" stroke-width="2"/>'
  const text=(x,y,t,size=16,c='#ebfffa')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+c+'" dominant-baseline="central" text-anchor="middle">'+t+'</text>'
  const metric=(label,value,unit='')=>'<div><span>'+label+'</span><strong>'+value+'</strong> <small>'+unit+'</small></div>'
  function distribution(items,total){
    return '<div class="pb-dist">'+items.map(([name,n,color])=>'<div><span>'+name+'</span><div><i style="background:'+color+';width:'+100*n/(total||1)+'%"></i></div><b>'+pct(n,total)+'</b><small>'+n+'</small></div>').join('')+'</div>'
  }
  function table(map,key,stats,title,bars,note,buttons=''){
    return '<div class="pb-body"><div class="pb-map">'+map+'<div class="pb-key">'+key+'</div>'+buttons+'</div><div class="pb-side"><div class="ov-metrics">'+stats+'</div><h3>'+title+'</h3>'+bars+'<p>'+note+'</p></div></div>'
  }
  // Long axis runs left to right. The player's right maps down the screen.
  function surface(min,max,side,half){
    const w=800,h=half?620:444
    const k=Math.min((w-90)/(max-min),(h-86)/(2*side))
    const X=y=>w/2+(y-(max+min)/2)*k,Y=x=>h/2+x*k
    const right=half?F.net:F.length
    const rect=(d,fill)=>'<rect x="'+X(0)+'" y="'+Y(-d/2)+'" width="'+right*k+'" height="'+d*k+'" fill="'+fill+'"/>'
    const base='<svg viewBox="0 0 '+w+' '+h+'" role="group" aria-label="'+(half?'近场跑动热图':'全场击球线路，近场在左')+'"><rect width="100%" height="100%" fill="#193e45"/>'+rect(F.doubles,'#35616c')+rect(F.single,'#265460')
    let lines=''
    for(const [[a,b],[c,d]] of F.lines()){
      if(Math.min(b,d)>right)continue
      lines+=line(X(b),Y(a),X(Math.min(right,d)),Y(c),'#eaf7f5cc',2)
    }
    lines+=line(X(F.net),Y(-5.95),X(F.net),Y(5.95),'#122e33',6)+line(X(F.net),Y(-5.95),X(F.net),Y(5.95),'#fdffff',1,'5 4')
    for(const [d,t] of (half?[[0,'底线'],[F.net-F.service,'发球线'],[F.net,'球网']]:[[0,'近场底线'],[F.net,'球网'],[F.length,'远场底线']])){
      lines+=text(X(d),h-21,t,half?20:17,'#dbece9')
    }
    return {w,h,X,Y,k,base,lines}
  }
  function compareRoutes(mine,reference,goal,width){
    const shots=[mine,reference].filter(Boolean)
    const points=shots.flatMap(s=>[s.origin,[s.landing.x,s.landing.y]]).filter(Boolean)
    const min=Math.min(-1,...points.map(p=>p[1])),max=Math.max(F.length+1,...points.map(p=>p[1]))
    const {X,Y,k,base,lines}=surface(min,max,Math.max(6,...points.map(p=>Math.abs(p[0]))),false)
    const lane=['左路','中路','右路'].indexOf(goal)
    const start=lane<0?F.net+F.service:F.net
    const left=lane<0?-width/2:(lane-1.5)*width/3
    const target=goal?'<rect x="'+X(start)+'" y="'+Y(left)+'" width="'+k*(F.length-start)+'" height="'+k*width/(lane<0?1:3)+'" fill="#efffa7" opacity=".16"/>':''
    const draw=(s,c,style)=>{
      const x=X(s.landing.y),y=Y(s.landing.x)
      let track=''
      if(s.origin){
        const a=X(s.origin[1]),b=Y(s.origin[0])
        track=line(a,b,x,y,c,5,style)+dot(a,b,6,c)
      }
      return track+dot(x,y,style?13:9,c)
    }
    return base+target+lines+(reference?draw(reference,'#ffad67','11 7'):'')+draw(mine,'#cbff58','')+'</svg>'
  }
  function tactics(rows,width){
    const {placed,inside,deep,routes}=placement(rows,width)
    let min=-1,max=F.length+1,side=6
    for(const r of placed){
      min=Math.min(min,r.landing.y,r.origin?.[1]??0)
      max=Math.max(max,r.landing.y)
      side=Math.max(side,Math.abs(r.landing.x),Math.abs(r.origin?.[0]||0))
    }
    const {X,Y,base,lines}=surface(min,max,side,false)
    let svg=base+lines
    for(const x of [-width/6,width/6])svg+=line(X(0),Y(x),X(F.length),Y(x),'#f1fffa55',1.4,'4 6')
    const sorted=placed.slice().sort((a,b)=>Number(a.selected)-Number(b.selected))
    const used=[]
    let markers=''
    for(const r of sorted){
      const x=X(r.landing.y),y=Y(r.landing.x),kind=route(r,width),c=r.selected?'#c1ff59':colors[kind]||'#ffffff'
      const title='第 '+(r.index+1)+' 球 · '+(kind||'仅落点')+(r.speed?' · '+r.speed.toFixed(1)+' km/h':'')
      const group='<g data-shot="'+r.index+'" role="button" tabindex="0" aria-pressed="'+!!r.selected+'" aria-label="'+title+'"><title>'+title+'</title>'
      if(kind){
        const a=X(r.origin[1]),b=Y(r.origin[0])
        svg+='<g opacity="'+(r.selected?1:placed.length>25?.38:.8)+'">'+line(a,b,x,y,c,r.selected?4:2.5)+dot(a,b,6,c)+'</g>'
      }
      if(placed.length>25&&!r.selected){
        markers+=group+dot(x,y,6,c)+'</g>';continue
      }
      let u=x,v=y
      outer:for(let radius=0;radius<=120;radius+=18){
        for(let j=0;j<12;j++){
          const a=x+radius*Math.cos(j*Math.PI/6),b=y+radius*Math.sin(j*Math.PI/6)
          if(a<20||a>780||b<20||b>389||used.some(p=>Math.hypot(a-p[0],b-p[1])<37))continue
          if(radius&&sorted.some(q=>Math.hypot(a-X(q.landing.y),b-Y(q.landing.x))<18))continue
          u=a;v=b;break outer
        }
      }
      used.push([u,v])
      markers+=group+(u===x&&v===y?'':line(x,y,u,v,c)+dot(x,y,4,c))+dot(u,v,16,c)+text(u,v,r.index+1,r.index<99?16:12,'#102e34')+'</g>'
    }
    const key=Object.entries({...colors,'当前球':'#c1ff59'}).map(([name,c])=>'<span><i style="background:'+c+'"></i>'+name+'</span>').join('')
    const stats=metric('已定位落点',placed.length,'球')+metric('对方界内',inside.length,'球')+metric('后场落点',deep.length,'球')+metric('界内后场占比',pct(deep.length,inside.length))
    return table(svg+markers+'</svg>',key,stats,'击球方向 · '+routes.length+' 条线路',
      distribution(Object.keys(colors).map((name,i)=>[name,routes.filter(r=>route(r,width)===name).length,['#2e8794','#e8943c','#9880c3'][i]]),routes.length),
      (placed.length?'点击编号回看。连线表示触拍地面投影到第一跳的方向，白点表示仅有落点。':'当前筛选中没有已定位的第一跳。')+'按场宽三等分判断方向。后场指发球线至底线之间。',
      placed.length?'<div class="pb-shots">'+placed.map(r=>'<button data-shot="'+r.index+'" aria-pressed="'+!!r.selected+'">第 '+(r.index+1)+' 球</button>').join('')+'</div>':'')
  }
  // Density is computed once per saved set of ground observations.
  const layers=new WeakMap()
  function heatmap(points,{X,Y,w,h,k}){
    if(layers.has(points))return layers.get(points)
    const canvas=document.createElement('canvas'),cols=canvas.width=w/4,rows=canvas.height=h/4
    const ctx=canvas.getContext('2d'),img=ctx.createImageData(cols,rows)
    const grid=new Float32Array(cols*rows),radius=k*1.05/4
    let max=0
    for(const p of points){
      const x=X(p.y)/4,y=Y(p.x)/4
      for(let j=Math.max(0,Math.floor(y-radius));j<Math.min(rows,y+radius);j++){
        for(let i=Math.max(0,Math.floor(x-radius));i<Math.min(cols,x+radius);i++){
          const d=((i-x)**2+(j-y)**2)/(radius*radius)
          if(d<1)max=Math.max(max,grid[i+j*cols]+=(1-d)**2)
        }
      }
    }
    const ramp=[[45,133,242],[43,233,205],[198,248,75],[255,190,40],[255,82,49]]
    for(let i=0;i<grid.length;i++){
      if(!grid[i])continue
      const t=Math.sqrt(grid[i]/max)*4,n=Math.min(3,Math.floor(t))
      for(let j=0;j<3;j++)img.data[4*i+j]=ramp[n][j]+(ramp[n+1][j]-ramp[n][j])*(t-n)
      img.data[i*4+3]=Math.min(242,t*280)
    }
    ctx.putImageData(img,0,0)
    const result='<image width="'+w+'" height="'+h+'" href="'+canvas.toDataURL()+'"/>'
    layers.set(points,result)
    return result
  }
  function running(record,scale,showTrack,sim=false){
    const {points,zones,distance,speed}=movement(record,scale)
    const n=points.length
    if(!n)return '<p class="ov-empty">'+(sim?'模拟片段只演示球路。请上传含近场球员的实拍视频，选择「后场球路」生成跑动热图。':record?'没有连续识别到近场球员，请确保全身和双脚在画面内。':'此记录没有跑动数据。请用固定机位原片重新分析。')+'</p>'
    const court=surface(-6.6,F.net,Math.max(6.5,points.reduce((d,p)=>Math.max(d,Math.abs(p.x)),0)+.7),true)
    const {base,X,Y,lines}=court
    let path=''
    if(showTrack)points.forEach((p,i)=>{
      const join=adjacent(points[i-1],p,record.period)
      path+=(join?'L':'M')+X(p.y).toFixed(1)+' '+Y(p.x).toFixed(1)
    })
    const svg=base+heatmap(points,court)+lines+
      '<path d="'+path+'" stroke="#122f4088" stroke-width="5" fill="none"/><path d="'+path+'" stroke="#fff" stroke-width="2.6" fill="none" stroke-linejoin="round"/></svg>'
    const key='<span>停留少</span><i class="pb-heat"></i><span>多</span><button id="togglePath" aria-pressed="'+showTrack+'">'+(showTrack?'隐藏路线':'显示路线')+'</button>'
    const stats=metric('估计移动距离',distance?.toFixed(1)??'—','m')+metric('平均移动速度',speed?.toFixed(1)??'—','km/h')+
      metric('采样覆盖率',pct(n,record.total))+metric('识别位置',n,'/ '+record.total+' 次')
    const bars=distribution(['底线及后方','底线至发球线','发球线内'].map((label,i)=>[label,zones[i],['#3d7790','#32988d','#9cc553'][i]]),n)
    return table(svg,key,stats,'近场站位 · 全片采样',bars,
      '热图按全片有效位置统计，含回合间歇。只累计连续位置间至少 10 厘米的移动，遮挡和脚步识别误差会影响估算。'+(!scale?'文件倍率未知，未计算移动速度。':'')+(distance==null?'连续采样不足，未计算距离。':''))
  }
  function download(record){
    const csv=['文件时间秒,横向米（右正）,纵向米（近底线为零）,站位',...record.points.map(({t,x,y})=>
      [t.toFixed(3),x.toFixed(3),y.toFixed(3),y<=0?'底线及后方':y<=F.net-F.service?'底线至发球线':'发球线内'].join(','))]
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(['\ufeff',csv.join('\r\n')],{type:'text/csv;charset=utf-8'}))
    link.download='SwingLab-跑动位置.csv';link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),2000)
  }
  function mini(canvas,record,t,shot,m){
    const ctx=canvas.getContext('2d')
    const X=x=>150+x*15,Y=y=>423-y*15
    const mark=(x,y,r,color)=>{
      ctx.beginPath();ctx.arc(X(x),Y(y),r,0,Math.PI*2);ctx.fillStyle=color;ctx.fill()
      ctx.lineWidth=3;ctx.strokeStyle='#0f2b32';ctx.stroke()
    }
    ctx.fillStyle='#173943';ctx.fillRect(0,0,300,536)
    ctx.fillStyle='#326574';ctx.fillRect(X(-F.doubles/2),Y(F.length),F.doubles*15,F.length*15)
    ctx.strokeStyle='#e5f4f4';ctx.lineWidth=3;ctx.beginPath()
    for(const [[x,y],[u,v]] of F.lines()){
      ctx.moveTo(X(x),Y(y));ctx.lineTo(X(u),Y(v))
    }
    ctx.stroke()
    ctx.fillStyle='#fff';ctx.fillRect(X(-6),Y(F.net)-3,180,6)
    if(m?.landing&&t>=shot.start.t-.4&&t<=shot.end.t+.45){
      if(m.origin){
        const [x,y]=m.origin
        ctx.beginPath();ctx.moveTo(X(x),Y(y));ctx.lineTo(X(m.landing.x),Y(m.landing.y))
        ctx.strokeStyle='#c1ff59';ctx.lineWidth=5;ctx.stroke();mark(x,y,8,'#c1ff59')
      }
      mark(m.landing.x,m.landing.y,11,'#ffb552')
    }
    if(!record?.points.length)return
    const {points,period}=record
    let lo=0,hi=points.length
    while(lo<hi){
      const mid=(lo+hi)>>1
      if(points[mid].t<t-period/2)lo=mid+1
      else hi=mid
    }
    const p=points[lo]
    if(!p||Math.abs(p.t-t)>period*.51)return
    ctx.beginPath();ctx.moveTo(X(p.x),Y(p.y))
    for(let i=lo;i>0&&lo-i<6&&adjacent(points[i-1],points[i],period);i--)ctx.lineTo(X(points[i-1].x),Y(points[i-1].y))
    ctx.strokeStyle='#6fecff';ctx.lineWidth=5;ctx.stroke();mark(p.x,p.y,12,'#6fecff')
  }
  return {route,placement,movement,tactics,running,mini,download,compareRoutes}
})()
if(typeof module!=='undefined')module.exports=Playbook
