// No cloud session. Rebuild just the relevant regions from the local grayscale marks.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const src = name => fs.readFileSync(path.join(__dirname,'..',name),'utf8')
const marks = JSON.parse(src('assets/marks.json'))
const {Game,GameScreen} = Function(src('src/game/vision.js')+'\n'+src('src/game/game.js')+'\nreturn {Game,GameScreen}')()

function frame() {
  const data = new Uint8ClampedArray(1280*720*4)
  const pixel = (x,y,r,g=r,b=r) => {
    const i = (y*1280+x)*4
    data[i]=r; data[i+1]=g; data[i+2]=b; data[i+3]=255
  }
  function draw(name,x,y,colour=v=>[v]) {
    const [left,top,w,h,step,b64] = marks[name]
    const raw = Buffer.from(b64,'base64')
    for (let j=0;j<h;j++) for (let i=0;i<w;i++) {
      const v = raw[Math.floor(j/step)*Math.floor(w/step)+Math.floor(i/step)]
      pixel((x??left)+i,(y??top)+j,...colour(v,i,j))
    }
  }
  return {data,draw,pixel}
}

test('探险必须同时看到连线标题、快速破解和亮起的 F 入口',()=>{
  const s=new GameScreen(marks)
  for(const variant of ['off','missing','wrong','ready']){
    const {data,draw}=frame()
    if(variant!=='wrong')draw('puzzle')
    draw('pet')
    if(variant!=='missing')draw('petKey',undefined,undefined,v=>[variant==='off'?v*.45:v])
    assert.equal(s.read(data).screen()==='puzzle',variant==='ready')
  }
})

test('暗色串流中 F 和操作同时偏移仍可识别，单键、单词、错行、仅有齿轮均拒绝',()=>{
  const s=new GameScreen(marks)
  for(const variant of ['key','word','other-row','gear','both']){
    const {data,draw}=frame()
    const dim=v=>[v*.66+21]
    if(variant!=='word')draw('interact',778,316,dim)
    if(variant!=='key')draw('operate',833,variant==='other-row'?350:317,
      (v,x)=>dim(variant==='gear'&&x>=26?0:v))
    s.read(data)
    assert.equal(s.interact,variant==='both',variant)
    if(s.interact)assert.deepEqual([s.prompt.dx,s.prompt.dy],[20,-32])
  }
})

test('目标文字可以独立定位，优先于其他金色图标，只匹配本关提示',()=>{
  for(const [mode,label] of [['探险','deviceLabel'],['扼守','guardLabel']]){
    const {draw,data}=frame()
    draw(label,1110,186,v=>[v*.72+7])
    draw(label==='deviceLabel'?'guardLabel':'deviceLabel',308,340)
    draw('goal',545,400,v=>[v,v*.94,v*.67])
    const s=new GameScreen(marks).read(data)
    const g=s.marker(false,mode)
    assert.deepEqual([g.x,g.y,g.source],[1132,212,'label'])
    const d=s.marker()
    assert.deepEqual([d.x,d.y,d.source],[555,410,'diamond'])
  }
})

test('小地图能识别光锥照白的菱形，忽略玩家中心与纯色块',()=>{
  const {draw,data,pixel}=frame()
  const s=new GameScreen(marks)
  const pale=v=>[v,v*.98,v*.88]
  draw('objectiveMap',88,93,pale)
  for(let x=120;x<134;x++)for(let y=132;y<146;y++)pixel(x,y,230,217,95)
  assert.equal(s.read(data).marker(true),null)
  draw('objectiveMap',102,93,pale)
  const m=s.read(data).marker(true)
  assert.deepEqual([m.x,m.y],[110,101])
})

test('能分别判断朝右和朝下的视野，空白或无方向时不猜测',()=>{
  const s=new GameScreen(marks)
  for(const dir of [0,Math.PI/2,null]) {
    const {pixel,data}=frame()
    for(let x=-32;x<=32;x++)for(let y=-32;y<=32;y++) {
      const on=dir===null||Math.abs(Math.atan2(y,x)-dir)<.78
      pixel(96+x,101+y,on?96:14)
    }
    const c=s.read(data).camera()
    if(dir===null)assert.equal(c,null)
    else assert.ok(Math.abs(Math.atan2(c.y,c.x)-dir)<.1)
  }
})

test('石柱底座近远变化时仍可识别，转弯后侧墙上的同款图案不能触发',()=>{
  const s=new GameScreen(marks)
  const [,,w,h,step,b64]=marks.turnPlinth
  const raw=Buffer.from(b64,'base64')
  for(const [zoom,left,expect] of [[.82,547,true],[1.2,601,true],[1,1185,false]]){
    const {pixel,data}=frame()
    for(let y=0;y<Math.round(h*zoom);y++)for(let x=0;x<Math.round(w*zoom);x++){
      const v=raw[Math.floor(y/zoom/step)*(w/step)+Math.floor(x/zoom/step)]
      pixel(x+left,y+130,v)
    }
    assert.equal(s.read(data).atTurn(),expect,'缩放 '+zoom)
  }
})

function replay(mode,frames) {
  const state=mode==='探险'?'exploreStart':'defenseStart'
  const active=mode==='探险'?'exploring':'defending'
  const actions=[],log=[]
  let i=0, current
  const screen={
    get interact(){return !!current.f},
    marker(map){
      const m=map?current.map:current.goal
      return m?{x:m[0],y:m[1],score:m[2]??.9,source:map?'map':'label'}:null
    },
    camera:()=>current.camera??null,
    atTurn:()=>current.plinth??false
  }
  const p={
    status:{},screen,log:message=>log.push(message),
    wait:async allowed=>{
      assert.ok(i<90,'应当有界停止')
      current=frames[Math.min(i++,frames.length-1)]
      p.videoTime=current.time??i
      const detected=current.active?active:current.state??state
      assert.ok(allowed.includes(detected),'意外状态 '+detected)
      return detected
    },
    press:async(key,ms,settle,jump)=>actions.push([key,!!jump,p.status.navigation.phase]),
    sleep:async()=>{}
  }
  return {actions,log,p,run:()=>new Game(p).seekObjective(mode)}
}

// Coordinates measured in the original 720p approach, landing and bridge frames.
const down={x:0,y:1}
const spawn={map:[113,153],goal:[398,419],camera:down}
const edge={map:[114,147],goal:[369,440],camera:down}
const landing={map:[115,134],goal:[305,237],camera:down}
const corner={map:[116,120],goal:[267,274],camera:down,plinth:true}

test('用图像模板回放从出生到激活的全过程，缺底座时停在桥上，出现移位的 F 后正常操作',async()=>{
  const screen=new GameScreen(marks)
  const frames=[spawn,edge,landing,{...corner,plinth:false},corner,
    {f:true},{puzzle:true},{puzzle:true},{puzzle:true},{active:true}]
  let i=0
  const actions=[]
  const p={
    status:{},screen,log(){},sleep:async()=>{},
    wait:async allowed=>{
      const next=frames[i++]
      const {data,draw}=frame()
      p.videoTime=i
      if(next.puzzle){
        draw('pet')
        draw('petKey')
        draw('puzzle')
      }else{
        draw('battle')
        draw(next.active?'serum':'investigate')
        if(next.map)draw('objectiveMap',next.map[0]-8,next.map[1]-8,v=>[v,v*.95,v*.64])
        if(next.goal)draw('deviceLabel',next.goal[0]-22,next.goal[1]-26)
        if(next.plinth)draw('turnPlinth',602,126,v=>[v*.8+15])
        if(next.f){
          draw('interact',748,368)
          draw('operate',802,369)
        }
      }
      const state=screen.read(data).screen()
      assert.ok(allowed.includes(state),state)
      return state
    },
    press:async(key,ms,settle,jump)=>actions.push([i,key,!!jump])
  }
  await new Game(p).explore()
  assert.deepEqual(actions,[[1,'w',false],[2,'w',true],[3,'w',false],
    [5,'wa',true],[6,'f',false],[9,'f',false]])
  assert.equal(p.status.navigation.phase,'已启动')
})

test('台阶图先直走跳下，直过桥，到石柱才左转，操作和宠物破解分别核验',async()=>{
  const r=replay('探险',[spawn,spawn,edge,edge,landing,{...corner,plinth:false},corner,corner,
    {map:[107,109],goal:[252,300]}, {goal:[251,377]}, {f:true},
    {state:'puzzle'}, {state:'puzzle'}, {state:'puzzle'}, {active:true}])
  await r.run()
  assert.deepEqual(r.actions.slice(0,4),[
    ['w',false,'台阶'],['w',true,'台阶'],['w',false,'过桥'],['wa',true,'左转']])
  assert.deepEqual(r.actions.slice(4).map(a=>a[0]),['wa','a','f','f'])
  assert.equal(r.p.status.navigation.phase,'已启动')
  assert.equal(r.p.status.navigation.recoveries,0)
})

test('台阶上不横移绕障，落地和拐点没有确认时不盲跳或提前转向',async()=>{
  for(const frames of [[spawn],[spawn,edge],[spawn,edge,landing,{...corner,plinth:false}],
    [spawn,edge,{...landing,map:null}],[{...spawn,camera:{x:1,y:0}}],[{...spawn,map:null}]]){
    const r=replay('探险',frames)
    await assert.rejects(r.run(),/台阶路线未确认/)
    assert.ok(r.actions.every(([key])=>key==='w'))
    if(frames.length===1)assert.ok(r.actions.length<=1)
    assert.ok(r.actions.filter(([,jump])=>jump).length<=1)
    assert.equal(r.p.status.navigation.recoveries,0)
  }
})

test('只见小地图时需连续两帧确认朝向，短移后用新画面重定位',async()=>{
  const map={map:[134,101],camera:{x:1,y:0}}
  const r=replay('扼守',[{},map,{...map,time:2},map,{goal:[850,260]},{active:true}])
  await r.run()
  assert.deepEqual(r.actions,[['w',false,'小地图引导'],['d',false,'接近机关']])
  for(const lost of [{},{...map,camera:null},{...map,map:[134,101,.66]}]){
    const wait=replay('扼守',[lost])
    await assert.rejects(wait.run(),/机关定位停止/)
    assert.equal(wait.actions.length,0)
  }
})

test('画面没有更新时不会重复输入，临时遮挡不会消耗移动额度',async()=>{
  const view={map:[136,101],goal:[641,289],camera:{x:1,y:0}}
  const still=replay('扼守',[{...view,time:1}])
  await assert.rejects(still.run(),/画面未更新/)
  assert.equal(still.actions.length,1)
  const recovered=replay('扼守',[...Array(21).fill({}),view,{active:true}])
  await recovered.run()
  assert.equal(recovered.p.status.navigation.moves,1)
})

test('普通地形连续不动才绕障，恢复后重新定位，持续受阻则停止并留下轨迹',async()=>{
  const wall={map:[136,101],goal:[641,289],camera:{x:1,y:0}}
  const passed=replay('扼守',[wall,wall,wall,{map:[110,101],goal:[643,266]},{active:true}])
  await passed.run()
  assert.deepEqual(passed.actions.map(a=>a[2]),['接近机关','接近机关','绕障','接近机关'])
  const blocked=replay('扼守',[wall])
  await assert.rejects(blocked.run(),/绕障后仍受阻/)
  assert.equal(blocked.p.status.navigation.recoveries,3)
  assert.ok(blocked.actions.every(([key])=>!['f','q'].includes(key)))
  assert.equal(blocked.p.status.navigation.history.length,5)
})

test('低对比度 F 必须连续两帧与完整操作提示对齐，单帧弱提示不触发',async()=>{
  const prompt={weak:true,key:.46,text:.98,dx:0,dy:1}
  for(const repeat of [true,false]){
    const r=replay('探险',repeat?[{}, {}, {active:true}]:[{}, {active:true}])
    r.p.screen.prompt=prompt
    await r.run()
    assert.deepEqual(r.actions.map(x=>x[0]),repeat?['f']:[])
  }
})

test('扼守北向高标卡墙时保持侧移，前进得到小地图确认后才回中',async()=>{
  const north=(x,y,gx,gy=164)=>({map:[x,y],goal:[gx,gy],camera:{x:0,y:-1}})
  const wall=north(96,71,613)
  const passed=replay('扼守',[north(96,38,631,348),north(96,38,628,353),north(95,52,624,328),
    wall,wall,wall,north(88,71,449),north(83,71,378),north(83,81,352,221),{f:true},{active:true}])
  await passed.run()
  assert.deepEqual(passed.actions.slice(5),[['d',false,'绕障'],['d',false,'绕障'],
    ['w',true,'绕障'],['a',false,'接近机关'],['f',false,'操作机关']])
  const wrong=replay('扼守',[wall,wall,wall,north(105,70,806),north(108,70,850)])
  await assert.rejects(wrong.run(),/绕障后仍受阻/)
  assert.deepEqual(wrong.actions.slice(2),[['d',false,'绕障']])
  assert.equal(passed.p.status.navigation.phase,'已启动')
  const stuck=replay('扼守',[wall])
  await assert.rejects(stuck.run(),/绕障后仍受阻/)
  assert.ok(stuck.actions.length<=5)
  const lost=replay('扼守',[wall,wall,wall,{goal:[774,163]}])
  await assert.rejects(lost.run(),/定位停止/)
  assert.deepEqual(lost.actions.slice(2),[['d',false,'绕障']])
  const east=replay('扼守',[{map:[136,101],goal:[641,289],camera:{x:1,y:0}},
    {map:[117,101],goal:[641,320],camera:{x:1,y:0}},{goal:[645,251]},{active:true}])
  await east.run()
  assert.ok(east.actions.every(([key,jump,phase])=>key==='w'&&!jump&&phase==='接近机关'))
})

test('扼守西向高标从出生点先前行再右转，视野不明时不靠猜测走位',async()=>{
  const west=(x,y,gx,gy=182)=>({map:[x,y],goal:[gx,gy],camera:{x:-1,y:0}})
  // The first frame is measured. Subsequent positions simulate progress.
  const start=west(42,81,863)
  const open=replay('扼守',[start,west(50,81,910),west(58,81,927),west(65,81,986),
    west(70,86,901),west(85,99,686,260),{f:true},{active:true}])
  await open.run()
  assert.deepEqual(open.actions.map(a=>a[0]),['w','w','w','wd','d','w','f'])
  const blind=replay('扼守',[start,{map:[49,92],goal:[753,172]}])
  await assert.rejects(blind.run(),/视野方向或目标不稳定/)
  assert.equal(blind.actions.length,1)
  const stuck=replay('扼守',[start])
  await assert.rejects(stuck.run(),/绕障后仍受阻/)
  assert.equal(stuck.p.status.navigation.recoveries,3)
  const hall=replay('扼守',[west(46,101,638,271),west(65,101,637,294),west(84,101,633,289),{active:true}])
  await hall.run()
  assert.deepEqual(hall.actions.map(a=>a[0]),['w','w','w'])
})
