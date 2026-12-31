'use strict'
// Session-wide measurements. Missing observations never contribute a zero to the average.
const Overview=(()=>{
  const finite=Number.isFinite
  const measured=r=>finite(r.speed)&&r.speed>0
  const placed=r=>finite(r.landing?.x)&&finite(r.landing?.y)
  const filters={all:'全部',regular:'常规测速',review:'待核对'}
  const regular=r=>measured(r)&&!r.reason&&finite(r.coverage)&&r.coverage>=.70
  function filterRows(rows,filter='all'){
    if(filter==='regular')return rows.filter(regular)
    if(filter==='review')return rows.filter(r=>!regular(r))
    return rows
  }
  function remark(r){
    if(r.reason)return r.reason
    if(!measured(r))return placed(r)?'测速条件不足':'未确认第一跳'
    if(!finite(r.coverage))return '缺少轨迹覆盖率'
    return r.coverage<.70?'轨迹覆盖低于 70%':''
  }
  function median(rows){
    if(!rows.length)return null
    const speeds=rows.map(r=>r.speed).sort((a,b)=>a-b)
    const mid=Math.floor(speeds.length/2)
    return speeds.length%2?speeds[mid]:(speeds[mid-1]+speeds[mid])/2
  }
  function speedStats(rows){
    const timed=rows.filter(regular)
    const count=timed.length
    return {count,median:median(timed),
      avg:count?timed.reduce((sum,r)=>sum+r.speed,0)/count:null,
      peak:timed.reduce((value,r)=>Math.max(value,r.speed),0)||null}
  }
  const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
  const fmt=(n,p=1)=>finite(n)?n.toFixed(p):'—'
  const number=r=>r.index+1
  const time=t=>{
    const cs=Math.round(t*100)
    const pad=n=>String(n).padStart(2,'0')
    return pad(Math.floor(cs/6000))+':'+pad(Math.floor(cs/100)%60)+'.'+pad(cs%100)
  }
  const key=r=>' data-shot="'+r.index+'" aria-pressed="'+Boolean(r.selected)+'"'
  const label=r=>'第 '+number(r)+' 球，'+time(r.t)+(measured(r)?'，'+fmt(r.speed)+' km/h':'，未测速')
  function download(rows,filter,width){
    const header=['球序','击球秒数','水平平均球速 km/h','飞行秒数','一跳横向米（右正）','一跳纵向米（近底线为零）','方向','区域','距远端底线米（内正）','距边线米（内正）','轨迹覆盖率','标记方式','备注']
    header.push('触拍投影横向米（右正）','触拍投影纵向米（近底线为零）','击球方向')
    function quote(v){
      let s=String(v??'')
      if(typeof v==='string'&&/^\s*[+=@-]/.test(s))s="'"+s
      return '"'+s.replace(/"/g,'""')+'"'
    }
    const round=(n,p)=>finite(n)?Number(n.toFixed(p)):null
    const raw=[header,...rows.map(r=>{
      const p=r.landing
      return [number(r),round(r.t,4),measured(r)?round(r.speed,1):null,round(r.dt,4),
        round(p?.x,2),round(p?.y,2),p?.zone,p?.area,round(p?.depth,2),round(p?.margin,2),
        round(r.coverage,3),r.auto?'自动':'手动',remark(r),round(r.origin?.[0],2),round(r.origin?.[1],2),Playbook.route(r,width)]
    })].map(row=>row.map(quote).join(',')).join('\r\n')
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob(['\ufeff',raw],{type:'text/csv;charset=utf-8'}))
    link.download=filter==='all'?'SwingLab-全程球路.csv':'SwingLab-'+filters[filter]+'.csv'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1500)
  }
  function bars(rows,peak){
    const limit=Math.max(20,Math.ceil(peak/20)*20)
    return '<div class="ov-plot"><div class="ov-axis"><span>'+limit+'</span><span>'+limit/2+'</span><span>0</span></div>'+
      '<div class="ov-scroll"><div class="ov-bars">'+rows.map(r=>{
        const title=label(r)+(remark(r)?'，'+remark(r):'')
        return '<button type="button"'+key(r)+(measured(r)&&!regular(r)?' class="ov-pending"':'')+' aria-label="'+esc(title)+'" title="'+esc(title)+'">'+
          '<span class="ov-col" style="height:'+(measured(r)?100*r.speed/limit:0)+'%"><b>'+(measured(r)?fmt(r.speed):'—')+'</b></span>'+
          '<span class="ov-id">'+number(r)+'</span></button>'
      }).join('')+'</div></div></div>'
  }
  // A number may move to avoid another number. The end of its leader stays on the bounce.
  function court(points){
    const width=420,height=416,net=11.885
    const wide=points.reduce((n,r)=>Math.max(n,Math.abs(r.landing.x)),5.485)
    const far=points.reduce((n,r)=>Math.max(n,r.landing.y-23.77),0)
    const short=points.reduce((n,r)=>Math.max(n,net-r.landing.y),0)
    const k=Math.min(26,170/wide,320/(net+far+short))
    const X=x=>width/2+x*k,Y=d=>48+(d+far)*k
    const line=(x1,y1,x2,y2,stroke='#e8f3f4',w=2,dash='')=>'<line x1="'+x1+'" y1="'+y1+'" x2="'+x2+'" y2="'+y2+'" stroke="'+stroke+'" stroke-width="'+w+'" stroke-dasharray="'+dash+'"/>'
    const text=(x,y,t,size=13,color='#426162',anchor='middle')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" text-anchor="'+anchor+'" fill="'+color+'" dominant-baseline="central">'+t+'</text>'
    const left=X(-5.485),right=X(5.485),top=Y(0),base=Y(net)
    let svg='<svg class="ov-court" viewBox="0 0 '+width+' '+height+'" aria-label="首次落点，朝向对方底线">'+
      '<rect width="100%" height="100%" fill="#e3edeb"/>'+
      '<rect x="'+left+'" y="'+top+'" width="'+(right-left)+'" height="'+(base-top)+'" fill="#52848a" stroke="#f9ffff" stroke-width="2"/>'+
      '<rect x="'+X(-4.115)+'" y="'+top+'" width="'+(8.23*k)+'" height="'+(base-top)+'" fill="#306572" stroke="#f4ffff" stroke-width="2"/>'+
      line(X(-4.115),Y(5.485),X(4.115),Y(5.485))+line(X(0),Y(5.485),X(0),base)+
      line(X(0),top,X(0),top+6)+line(left-10,base,right+10,base,'#153c45',4)+
      text(left,22,'左路')+text(X(0),22,'对方底线',15)+text(right,22,'右路')+text(X(0),393,'球网',15)
    for(const [d,name] of [[0,'0 m'],[2,'2 m'],[4,'4 m'],[5.485,'发球线'],[8,'8 m'],[10,'10 m']]){
      if(d>0&&d!==5.485)svg+=line(left,Y(d),right,Y(d),'#d8ebe84d',1,'4 5')
      svg+=text(left-10,Y(d),name,13,'#416365','end')
    }
    const coords=points.map(r=>({r,x:X(r.landing.x),y:Y(23.77-r.landing.y)}))
    const sparse=points.length<=24
    const used=[]
    let dots='',labels=''
    for(const a of coords.slice().sort((a,b)=>Number(!!b.r.selected)-Number(!!a.r.selected))){
      const {r,x,y}=a, active=r.selected
      const color=active?'#c1ff59':'#ffbc61',n=number(r)
      const title=label(r)+'，'+r.landing.zone+' '+r.landing.area
      const attr=' role="button" tabindex="0"'+key(r)+' aria-label="'+esc(title)+'"'
      if(!sparse&&!active){
        dots+='<g'+attr+'><title>'+esc(title)+'</title><circle cx="'+x+'" cy="'+y+'" r="5" fill="'+color+'" stroke="#1e4850"/></g>'
        continue
      }
      let u=x,v=y
      // Try exact position, then concentric rings around the measured coordinates.
      outer:for(let radius=0;radius<150;radius+=18){
        for(let j=0;j<(radius?12:1);j++){
          const dx=x+Math.cos(j*Math.PI/6)*radius, dy=y+Math.sin(j*Math.PI/6)*radius
          if(dx<30||dx>395||dy<40||dy>378)continue
          if(used.some(b=>Math.hypot(b.u-dx,b.v-dy)<33))continue
          if(coords.length<=24&&coords.some(b=>b!==a&&Math.hypot(b.x-dx,b.y-dy)<19))continue
          u=dx;v=dy;break outer
        }
      }
      used.push({u,v})
      if(u!==x||v!==y)dots+=line(x,y,u,v,color,1.8)+'<circle cx="'+x+'" cy="'+y+'" r="3.5" fill="'+color+'" stroke="#163d44"/>'
      labels+='<g'+attr+'><title>'+esc(title)+'</title><circle cx="'+u+'" cy="'+v+'" r="14" fill="'+color+'" stroke="#183943" stroke-width="1.6"/>'+
        text(u,v,n,n<100?14:11,'#142e2e')+'</g>'
    }
    return svg+dots+labels+'</svg>'
  }
  function entry(r){
    const p=r.landing
    const gap=v=>finite(v)?fmt(Math.abs(v),2)+' m '+(v>=0?'内':'外'):'—'
    const where=placed(r)?esc(p.zone)+' · '+esc(p.area):'—'
    const reason=remark(r)
    return '<button type="button" class="ov-row"'+key(r)+'><span class="ov-num">'+number(r)+'</span>'+
      '<time>'+time(r.t)+'</time><b>'+(measured(r)?fmt(r.speed):'—')+'</b>'+
      '<span class="ov-pos">'+(placed(r)?where:'')+(reason?'<small>'+esc(reason)+'</small>':'')+'</span>'+
      '<span>'+gap(p?.depth)+'</span><span>'+gap(p?.margin)+'</span><span class="ov-cover">'+(finite(r.coverage)?(r.coverage<.7&&r.coverage>=.695?'&lt;70%':Math.round(r.coverage*100)+'%'):'—')+'</span></button>'
  }
  function filterBar(allRows,filter){
    if(!allRows.length)return ''
    const count=filterRows(allRows,'regular').length
    const counts={all:allRows.length,regular:count,review:allRows.length-count}
    const tabs=Object.keys(filters).map(name=>{
      const disabled=!counts[name]&&name!==filter
      return '<button type="button" data-filter="'+name+'" aria-pressed="'+(name===filter)+'"'+(disabled?' disabled':'')+'>'+
        filters[name]+'<b>'+counts[name]+'</b></button>'
    })
    return '<div class="ov-filters"><div class="ov-options" role="group" aria-label="按测速情况筛选">'+tabs.join('')+
      '</div><p>仅统计轨迹覆盖率至少 70% 且无异常提示的球速。橙色斜纹表示待核对的估速。</p></div>'
  }
  function render(container,allRows,onSelect,state={}){
    const filter=state.filter==='regular'||state.filter==='review'?state.filter:'all'
    const rows=filterRows(allRows,filter)
    const last=container.querySelector('.ov-options [aria-pressed=true]')?.dataset.filter
    const changed=filter!==last
    const spots=rows.filter(placed),stats=speedStats(rows)
    const chartPeak=rows.reduce((a,r)=>measured(r)?Math.max(a,r.speed):a,0)
    const metric=(name,value,unit)=>'<div><span>'+name+'</span><strong>'+value+'</strong> <small>'+unit+'</small></div>'
    const oldScroll=changed?0:container.querySelector('.ov-scroll')?.scrollLeft||0
    const oldList=changed?0:container.querySelector('.ov-list')?.scrollTop||0
    const total=rows.length
    const zones=spots.length?'<div class="ov-zones">'+['左路','中路','右路'].map(name=>{
      const count=spots.filter(r=>r.landing.zone===name).length
      return '<div><span>'+name+'</span><b>'+count+'</b> 球</div>'
    }).join('')+'</div>':''
    const iconFor=(name,size)=>typeof icon==='function'?icon(name,size):''
    const missing=allRows.length?'当前没有「'+filters[filter]+'」的击球。可切换至全部。':'未检测到近场击球'
    const speedSummary=stats.count+' 拍计入统计'+(stats.count>1?' · 中位数 '+fmt(stats.median)+' km/h':'')
    const view=state.view||'stats',run=view==='run'
    const tabs=Object.entries({stats:'全程概览',tactics:'战术图',run:'跑动热图'}).map(([id,title])=>
      '<button type="button" data-view="'+id+'" aria-pressed="'+(view===id)+'">'+title+'</button>').join('')
    container.innerHTML='<section class="card ov" aria-label="全程统计"><div class="ov-top"><div class="pb-tabs" role="group" aria-label="分析视图">'+tabs+'</div>'+
      (!run&&state.onPlay&&total?'<button class="btn light ov-play" type="button" title="按筛选结果连续回放">'+iconFor('Play',15)+'连续回放</button>':'')+
      (!run&&state.onClips&&total?'<button class="btn light ov-cut" type="button">'+iconFor('Film',16)+'剪辑合辑</button>':'')+
      '<button class="btn light ov-save" type="button" '+((run?state.movement?.points.length:total)?'':'disabled')+'>'+iconFor('Download',16)+(run?'导出跑动 CSV':filter==='all'?'导出全程 CSV':'导出所选 CSV')+'</button></div>'+(run?'':filterBar(allRows,filter))+
      (run?Playbook.running(state.movement,state.scale,state.showTrack,state.sim):view==='tactics'?Playbook.tactics(rows,state.width):
      '<div class="ov-main"><div class="ov-speed"><div class="ov-metrics">'+metric(filter==='all'?'近场击球':'筛选结果',total,'拍')+metric('已定位落点',spots.length,'个')+
      metric('平均球速',fmt(stats.avg),'km/h')+metric('最快球速',fmt(stats.peak),'km/h')+'</div>'+
      '<div class="ov-title"><h3>逐拍球速</h3><span>'+speedSummary+'</span></div>'+
      (total?bars(rows,chartPeak):'<p class="ov-empty">'+missing+'</p>')+'</div>'+
      '<div class="ov-map"><div class="ov-title"><h3>落点分布</h3><span>距对方底线</span></div>'+court(spots)+
      (spots.length?'<div class="ov-legend"><span>当前球</span><span>其他球</span></div>':'<div class="ov-legend">没有可显示的落点</div>')+zones+'</div>'+
      '<div class="ov-details"><div class="ov-title"><h3>每拍明细</h3><span>点击球序回看轨迹</span></div>'+
      '<div class="ov-row ov-head"><span>球序</span><span>击球时间</span><span>km/h</span><span>第一跳</span><span>距底线</span><span>距边线</span><span class="ov-cover">轨迹覆盖</span></div>'+
      '<div class="ov-list">'+rows.map(entry).join('')+'</div></div></div>'+
      '<p class="ov-note">球速按击球至第一跳的水平位移和飞行时间估算。平均、最快和中位球速仅计常规测速。导出保留当前筛选的逐拍结果和备注。</p>')+'</section>'
    const root=container.firstElementChild
    root.querySelector('.ov-save').onclick=()=>run?Playbook.download(state.movement):download(rows,filter,state.width)
    for(const tab of root.querySelectorAll('[data-view]'))tab.onclick=()=>{
      state.onView(tab.dataset.view)
      container.querySelector('[data-view][aria-pressed=true]').focus({preventScroll:true})
    }
    const cut=root.querySelector('.ov-cut'),toggle=root.querySelector('#togglePath')
    if(cut)cut.onclick=()=>state.onClips(rows)
    if(toggle)toggle.onclick=state.onTrack
    const play=root.querySelector('.ov-play')
    if(play)play.onclick=()=>state.onPlay(rows.map(r=>r.index))
    for(const button of root.querySelectorAll('[data-filter]')){
      button.onclick=()=>{
        const next=button.dataset.filter
        if(next===filter)return
        if(state.onFilter)state.onFilter(next)
        else render(container,allRows,onSelect,{filter:next})
        container.querySelector('.ov-options [aria-pressed=true]')?.focus({preventScroll:true})
      }
    }
    const select=e=>{
      const el=e.target.closest('[data-shot]')
      if(el)onSelect(Number(el.dataset.shot))
    }
    root.onclick=select
    root.onkeydown=e=>{
      if(e.target.matches('g[data-shot]')&&['Enter',' '].includes(e.key)){e.preventDefault();select(e)}
    }
    const scroller=root.querySelector('.ov-scroll')
    if(scroller)scroller.scrollLeft=oldScroll
    const list=root.querySelector('.ov-list')
    if(list)list.scrollTop=oldList
  }
  return {render,filterRows,speedStats}
})()
if(typeof module!=='undefined')module.exports=Overview
