'use strict'
window.BrowserTable=(()=>{
 const randomBytes=n=>({toString:()=>Array.from(crypto.getRandomValues(new Uint8Array(n)),v=>v.toString(16).padStart(2,'0')).join('')})
 function randomInt(low,high){
   if(high===undefined){high=low;low=0}
   const span=high-low
   let x
   do{x=crypto.getRandomValues(new Uint32Array(1))[0]}while(x>=4294967296-4294967296%span)
   return low+x%span
 }
 const TYPES = ['', '高牌','一对','两对','三条','顺子','同花','葫芦','四条','同花顺']
const STREETS = ['翻牌前','翻牌','转牌','河牌']
const STACK = 1000, BB = 10
const live = p => p.dealt && !p.fold
const able = p => live(p) && p.stack > 0
const present = p => p.online && !p.left
const cardType = hand => hand.descr === 'Royal Flush' ? '皇家同花顺' : TYPES[hand.rank]
function ensure(ok, message) {
  if (!ok) throw Object.assign(new Error(message), {public:true})
}
function shuffled() {
  let deck = [...'shcd'].flatMap(s => [...'23456789TJQKA'].map(r=>r+s))
  for (let i=51; i>0; i--) {
    let j = randomInt(i+1)
    ;[deck[i],deck[j]] = [deck[j],deck[i]]
  }
  return deck
}
function clear(p) {
  Object.assign(p,{dealt:false, hole:[], bet:0, paid:0, fold:false, at:null, label:'', gain:0, type:''})
}
function pay(p,amount,label) {
  let n = Math.min(p.stack, amount)
  p.stack -= n
  p.bet += n
  p.paid += n
  p.label = p.stack ? label : '全下'
}
class Table {
  constructor(code, size=6) {
    Object.assign(this,{code, seats:Array(size===8?8:6).fill(null), auto:false, nextAt:0, dealer:-1, turn:-1, host:-1,
      phase:'wait', board:[], hand:0, street:0, deadline:0, serial:0, history:[], awards:[], reveal:false})
  }
  get players() { return this.seats.filter(Boolean) }
  get pot() { return this.players.reduce((s,p)=>s+p.paid,0) }
  get busy() { return this.phase==='play' || this.phase==='run' }
  log(line) { this.history.unshift(line); this.history.length = Math.min(60,this.history.length) }
  next(from, test) {
    const N=this.seats.length
    for (let i=1;i<=N;i++) {
      const p=this.seats[(from+i)%N]
      if (p && test(p)) return p
    }
  }
  add(name, icon, bot=false) {
    let id = this.seats.indexOf(null)
    if (id<0 && !this.busy && !bot) id=this.seats.findIndex(p=>p.bot)
    ensure(id>=0,'这桌已满，等下一局或另开一桌')
    const p = {id,name,icon,bot,online:true,left:false,stack:STACK}
    clear(p)
    this.seats[id]=p
    if (this.host<0 && !bot) this.host=id
    this.log(name+' 入座')
    return p
  }
  hostCheck() {
    if (!this.seats[this.host]?.online) this.host=this.players.find(p=>present(p)&&!p.bot)?.id ?? -1
    this.schedule()
  }
  schedule(){
    const ready=this.phase==='end' && this.auto && this.players.some(p=>present(p)&&!p.bot) && this.players.filter(present).length>=2
    this.nextAt=ready?(this.nextAt||Date.now()+8000):0
  }
  leave(p) {
    p.left=true
    p.online=false
    this.log(p.name+' 离桌')
    this.hostCheck()
    if (!this.busy || !p.dealt) this.seats[p.id]=null
    else if (this.phase==='play' && able(p) && this.turn===p.id) this.act(p,'fold')
  }
  start() {
    ensure(!this.busy,'这手牌还未结束')
    const ps=this.players.filter(present)
    ensure(ps.length>=2,'至少需要两位玩家')
    this.nextAt=0
    for (const p of this.players) clear(p)
    this.hand++
    this.phase='play'
    this.deck=shuffled()
    this.board=[]
    this.awards=[]
    this.reveal=false
    this.street=0
    this.log('第 '+this.hand+' 手开始')
    for (const p of ps) {
      if (p.stack===0) { p.stack=STACK; this.log(p.name+' 补充 1,000') }
      p.dealt=true
      p.hole=[this.deck.pop(),this.deck.pop()]
    }
    this.dealer=this.next(this.dealer,live).id
    const small=ps.length===2 ? this.seats[this.dealer] : this.next(this.dealer,live)
    const big=this.next(small.id,live)
    pay(small,BB/2,'小盲')
    pay(big,BB,'大盲')
    this.log(small.name+' 小盲 '+small.bet+' · '+big.name+' 大盲 '+big.bet)
    this.high=this.step=BB
    this.advance(big.id)
  }
  options(p) {
    if (this.phase!=='play' || p.id!==this.turn) return null
    const max=p.stack+p.bet
    const call=Math.min(this.high-p.bet,p.stack)
    const min=Math.min(max,this.high+this.step)
    const raise=max>this.high && (p.at===null || this.high-p.at>=this.step)
      && this.players.some(q=>q!==p && able(q))
    return {call,min,max,raise,high:this.high}
  }
  act(p,move,amount) {
    const o=this.options(p)
    ensure(o,'还没轮到你')
    if (move==='fold') { p.fold=true; p.label='弃牌' }
    else if (move==='call') pay(p,o.call,o.call?'跟注':'过牌')
    else {
      ensure(move==='raise' && o.raise && Number.isSafeInteger(amount) && amount>=o.min && amount<=o.max,'加注额有误')
      pay(p,amount-p.bet,this.high?'加注':'下注')
      this.step=Math.max(this.step,amount-this.high)
      this.high=amount
    }
    p.at=this.high
    this.log(p.name+' '+p.label+((p.fold||p.label==='过牌')?'':' '+p.bet))
    this.advance(p.id)
  }
  advance(from) {
    const ps=this.players.filter(live)
    if (ps.length===1) return this.finish(false)
    const active=ps.filter(able)
    // A lone stack may only have to match an outstanding all-in.
    if (active.length<2) this.high=Math.max(...ps.map(p=>p.bet))
    const actor=this.next(from,p=>able(p) && (p.bet<this.high || (active.length>=2 && p.at===null)))
    if (actor) {
      this.turn=actor.id
      this.serial++
      this.deadline=Date.now()+(actor.left?50:actor.bot?1100:30000)
      return
    }
    if (this.street===3) return this.finish(true)
    if (active.length<2) {
      this.phase='run'
      this.turn=-1
      this.reveal=true
      this.deadline=Date.now()+950
    } else this.draw()
  }
  draw() {
    this.street++
    this.high=0
    this.step=BB
    this.deck.pop()
    this.board.push(...this.deck.splice(this.street===1?-3:-1))
    this.log(STREETS[this.street]+' · '+this.board.map(c=>c[0].replace('T','10')+('♠♥♣♦'['shcd'.indexOf(c[1])])).join(' '))
    for (const p of this.players) {
      p.bet=0
      p.at=null
      if (able(p)) p.label=''
    }
    this.advance(this.dealer)
  }
  finish(show) {
    this.phase='end'
    this.turn=-1
    this.deadline=0
    this.reveal=show
    const all=this.players
    const before=new Map(all.map(p=>[p,p.stack+p.paid]))
    const pools=[]
    const hands=new Map()
    for (const p of all.filter(live)) {
      if (show) {
        const hand=Hand.solve(p.hole.concat(this.board))
        hands.set(p,hand)
        p.type=cardType(hand)
      }
    }
    // Split at each distinct contribution. Folded chips stay in each layer.
    const levels=[...new Set(all.map(p=>p.paid))].filter(Boolean).sort((a,b)=>a-b)
    let prev=0
    for (const level of levels) {
      const contributors=all.filter(p=>p.paid>=level)
      const amount=(level-prev)*contributors.length
      prev=level
      const eligible=contributors.filter(live)
      if (contributors.length===1 || !eligible.length) {
        for (const p of contributors) p.stack+=amount/contributors.length
        this.log('退回未跟注筹码 '+amount)
        continue
      }
      const best=show?Hand.winners(eligible.map(p=>hands.get(p))):[]
      const winners=eligible.filter(p=>!show || best.includes(hands.get(p)))
      const N=this.seats.length
      const order=p=>(p.id+N-this.dealer-1)%N
      winners.sort((a,b)=>order(a)-order(b))
      pools.push(winners.map(p=>p.id))
      winners.forEach((p,i)=>{
        const gain=Math.floor(amount/winners.length)+(i<amount%winners.length?1:0)
        p.gain+=gain
        p.stack+=gain
      })
      const names=winners.map(p=>p.name).join('、')
      const label=(this.awards.length?'边池':'主池')+' '+amount+' · '+names
      this.awards.push(label)
      this.log(label+(show?' · '+winners[0].type:''))
    }
    // Keep the payout visible even if the winner leaves or a seat is reused.
    this.lastResult={
      hand:this.hand,
      winners:all.filter(p=>p.gain>0).map(p=>({
        id:p.id,name:p.name,type:p.type,gain:p.gain,net:p.stack-before.get(p),
        pools:pools.flatMap((ids,i)=>ids.includes(p.id)?[i]:[])
      }))
    }
    for (const p of all) if (p.left) this.seats[p.id]=null
    this.schedule()
  }
  tick(now) {
    if(this.phase==='end'){
      const before=this.nextAt
      this.schedule()
      if(this.nextAt && now>=this.nextAt){this.start();return true}
      return before!==this.nextAt
    }
    if (!this.busy || now<this.deadline) return false
    if (this.phase==='run') this.draw()
    else {
      const p=this.seats[this.turn]
      const o=this.options(p)
      if (p.bot) {
        const strong=p.hole[0][0]===p.hole[1][0] || (this.board.length && Hand.solve(p.hole.concat(this.board)).rank>=3)
        const r=randomInt(100)
        if (o.raise && this.high<60 && r<(strong?42:13)) this.act(p,'raise',Math.min(o.max, Math.max(o.min,this.high+20)))
        else this.act(p,o.call>30 && !strong && r<58?'fold':'call')
      } else {
        this.log(p.name+(p.left?' 已离开':' 行动超时'))
        this.act(p,o.call||p.left?'fold':'call')
      }
    }
    return true
  }
  view(me) {
    const seats=this.seats.map(p=>{
      if (!p) return null
      const {id,name,icon,stack,online,bot,bet,fold,label,dealt,gain,type}=p
      const visible=p===me || (this.reveal && live(p))
      return {id,name,icon,stack,online,bot,bet,paid:p.paid,voice:p.voice,fold,label,dealt,gain,type,cards:visible?p.hole:[]}
    })
    return {seats,me:me.id,code:this.code,host:this.host,phase:this.phase,hand:this.hand,turn:this.turn,
      auto:!!this.auto,nextIn:this.nextAt?Math.max(1,this.nextAt-Date.now()):0,
      dealer:this.dealer,board:this.board,pot:this.pot,street:STREETS[this.street],history:this.history,
      serial:this.serial,options:this.options(me),awards:this.awards,lastResult:this.lastResult,remaining:Math.max(0,this.deadline-Date.now())}
  }
}

 const rooms=new Map()
 function send(ws,data) {
  if (ws?.bufferedAmount>262144) return ws.terminate()
  if (ws?.readyState===1) ws.send(JSON.stringify(data))
}
function update(t) {
  t.hostCheck()
  for (const p of t.players) if (p.online && p.ws) send(p.ws,{state:t.view(p)})
}
function newTable(size) {
  ensure(rooms.size<120,'房间已满，请稍后再试')
  let code
  do {code=String(randomInt(100000,1000000))} while(rooms.has(code))
  const t=new Table(code,size)
  rooms.set(code,t)
  return t
}
function join(ws,m) {
  const resume=m.cmd==='resume'
  const t=m.cmd==='create'?null:rooms.get(String(m.code))
  ensure(t || m.cmd==='create','房间已关闭或房间号有误')
  let p
  let room=t
  if (resume) {
    p=t.players.find(p=>!p.bot&&!p.left&&p.key===m.key)
    ensure(p,'座位已释放，请重新加入')
    if (p.ws) p.ws.close(4001,'reconnected')
    p.online=true
  } else {
    const name=typeof m.name==='string'?m.name.trim():''
    ensure(/^[\p{L}\p{N}_-]{1,8}$/u.test(name),'昵称请用 1 至 8 个汉字、字母或数字')
    if (!room) room=newTable(m.size)
    ensure(!room.players.some(v=>v.name===name),'昵称已被使用，换一个试试')
    p=room.add(name,Number.isInteger(m.icon)&&m.icon>=0&&m.icon<6?m.icon:0)
    p.key=randomBytes(24).toString('hex')
  }
  p.voice=m.voice===true?randomBytes(8).toString('hex'):null
  p.ws=ws
  ws.table=room
  ws.player=p
  send(ws,{key:p.key,code:room.code})
  update(room)
}
function handle(ws,m) {
  const t=ws.table,p=ws.player
  if (!t) {
    ensure(['resume','create','join'].includes(m.cmd),'请先入座')
    return join(ws,m)
  }
  ensure(p.ws===ws && t.seats[p.id]===p,'座位已失效')
  if (m.cmd==='voice') {
    if(!p.voice || !Number.isInteger(m.to) || p.id===m.to)return
    const q=t.seats[m.to]
    if(!q?.online || !q.voice || q.voice!==m.target || typeof m.data!=='string' || m.data.length>9600 || !/^[a-z0-9+/=]+$/i.test(m.data))return
    send(q.ws,{voice:true,from:p.id,source:p.voice,target:q.voice,data:m.data})
    return
  }
  if(m.cmd==='auto'){
    ensure(t.host===p.id,'仅房主可设置自动下一手')
    t.auto=m.enabled===true
    t.schedule()
  } else if (m.cmd==='leave') {
    t.leave(p)
    p.ws=ws.table=ws.player=null
    send(ws,{left:true})
  } else if (m.cmd==='act') {
    ensure(t.serial===m.serial,'行动已更新')
    t.act(p,m.move,m.amount)
  } else if (m.cmd==='emote') {
    if (Date.now()-(p.said||0)<1200) return
    const text=typeof m.text==='string'?Array.from(m.text.replace(/[\u0000-\u001f<>\u202a-\u202e\u2066-\u2069]/g,'').trim()).slice(0,16).join(''):''
    if(!text && (!Number.isInteger(m.n)||m.n<0||m.n>=6))return
    p.said=Date.now()
    for(const q of t.players) send(q.ws,{emote:text?-1:m.n,text,id:p.id})
    return
  } else {
    ensure(p.id===t.host&&!t.busy,'只有房主能在开局前操作')
    if (m.cmd==='start') t.start()
    else if (m.cmd==='bot') {
      const names=['老麦','铃兰','阿洛','阿吉','西蒙','小枫','栗子','小满','阿宁']
      const i=names.findIndex(n=>!t.players.some(q=>q.name===n))
      t.add(names[i],(i+1)%6,true)
    } else if(m.cmd==='remove') {
      const q=t.seats[m.id]
      ensure(q && (q.bot || q.online===false),'只能移除陪练或离线玩家')
      t.leave(q)
    } else ensure(false,'指令无效')
  }
  update(t)
}

 const peerID=code=>'sunset-holdem-v1-'+code
 const freshID=()=>peerID(randomBytes(12).toString())
 function peer(id){
   return new Peer(id,{secure:true,debug:0})
 }
 function wire(onData,onClose){
   return {readyState:1,send:onData,close(code){if(this.readyState===1){this.readyState=3;onClose(code)}}}
 }
 function receive(ws,data,remote=false){
   if(ws.readyState!==1||typeof data!=='string'||data.length>12288)return
   try{
     const m=JSON.parse(data)
     if(remote && m.cmd==='create')return
     handle(ws,m)
   }catch(e){
     send(ws,{error:e.public?e.message:'操作失败，请重试',reset:false})
   }
 }
 function offline(ws){
   const p=ws.player
   if(!p||p.ws!==ws)return
   p.ws=null;p.online=false;p.offAt=Date.now()
   update(ws.table)
 }
 class BrowserTable {
   constructor(){
     this.readyState=1
     queueMicrotask(()=>this.onopen())
   }
   deliver(data){
     queueMicrotask(()=>{
       if(this.readyState!==1)return
       this.onmessage({data})
       if(JSON.parse(data).left)this.release()
     })
   }
   status(text){
     $('connection').textContent=text
     $('connection').hidden=!text
   }
   release(){
     this.attempt=null
     clearTimeout(this.retry);clearTimeout(this.backup)
     this.relay?.destroy();this.relay=null
     this.route='';this.directReady=false;this.relayReady=false
     clearTimeout(this.timer)
     clearInterval(this.tick)
     const peer=this.peer
     const owned=!!this.local
     this.peer=null
     peer?.destroy()
     this.local=null
     this.remote=null
     this.pending=false
     this.status('')
     if(owned)sessionStorage.removeItem('relayHost')
     rooms.clear()
     sessionStorage.removeItem('ownedGame')
   }
   save(){
     if(!this.local?.table)return
     const data=JSON.stringify(this.local.table,(k,v)=>k==='ws'?undefined:v)
     if(data!==this.saved){sessionStorage.ownedGame=data;this.saved=data}
   }
   host(msg,copy){
     this.local=wire(data=>this.deliver(data),()=>{})
     if(copy){
       const t=Object.assign(new Table(copy.code),copy)
       for(const p of t.players)if(!p.bot){p.online=false;p.offAt=Date.now()}
       rooms.set(t.code,t)
     }
     receive(this.local,JSON.stringify(msg))
     if(!this.local.table){this.local=null;return}
     this.save()
     this.tick=setInterval(()=>{
       const now=Date.now()
  for (const [code,t] of rooms) {
    if (!t.players.some(p=>!p.bot&&p.online)) {
      if (!t.empty) t.empty=now
      if(t.busy) t.tick(now)
      if (now-t.empty>600000 || !t.players.some(p=>!p.bot&&!p.left)) rooms.delete(code)
      continue
    }
    t.empty=0
    let dirty=t.tick(now)
    for (const p of t.players) if (!p.online && !p.left && now-p.offAt>120000) {
      t.leave(p)
      dirty=true
    }
    if (dirty) update(t)
  }

       this.save()
     },180)
     const t=this.local.table
     const accept=conn=>{
       if(!this.local){conn.close();return}
       const ws=wire(data=>{if(conn.open)conn.send(data)},()=>conn.close())
       const idle=setTimeout(()=>{if(!ws.player)conn.close()},24000)
       let last=0,n=0
       conn.on('data',data=>{
         if(Date.now()-last>1000){last=Date.now();n=0}
         if(++n>120)return conn.close()
         receive(ws,data,true)
         this.save()
       })
       conn.on('close',()=>{clearTimeout(idle);offline(ws);ws.readyState=3})
       conn.on('error',()=>conn.close())
     }
     const report=()=>{
       if(!this.local)return
       const ok=this.directReady||this.relayReady
       this.route=ok?(this.directReady?'可邀请':'备用通道'):'联网中'
       this.status('')
       if($('route'))$('route').textContent=this.route
       if($('inviteReady'))$('inviteReady').textContent=ok?'房主请保持牌桌在前台':'房间正在联网，稍后再分享'
     }
     const relay=()=>{
       this.relay?.destroy()
       this.relayReady=false
       this.relay=new TableRelay(t.code,true,accept,ready=>{
         this.relayReady=ready
         if(ready&&this.relay?.identity?.mark){
           const u=new URL(location.href)
           if(u.searchParams.get('room')===t.code){
             u.searchParams.set('v',this.relay.identity.mark)
             history.replaceState(null,'',u)
           }
         }
         report()
       })
       report()
     }
     const announce=()=>{
       if(!this.local||!window.RTCPeerConnection||!window.Peer)return
       let collisions=0
       let host
       try{host=this.peer=peer(peerID(t.code))}catch{return}
       host.on('open',()=>{if(host===this.peer){this.directReady=true;report()}})
       host.on('connection',conn=>{
         if(host!==this.peer || host.connections && Object.keys(host.connections).length>18){conn.close();return}
         accept(conn)
       })
       const retry=()=>{
         if(this.peer!==host)return
         this.directReady=false;report()
         clearTimeout(this.timer)
         this.timer=setTimeout(()=>{
           if(host!==this.peer)return
           if(host.destroyed)announce()
           else if(host.disconnected)host.reconnect()
         },3800)
       }
       host.on('disconnected',retry)
       host.on('error',err=>{
         if(err.type==='unavailable-id'&&copy&&this.peer===host){
           this.peer=null
           this.directReady=false
           host.destroy()
           this.status('正在恢复房间连接…')
           if(collisions++<12)this.timer=setTimeout(announce,700+Math.min(collisions,4)*350)
           else report()
           return
         }
         if(err.type==='unavailable-id'&&!copy&&t.players.length===1){
           this.peer=null;host.destroy()
           rooms.clear()
           t.code=String(randomInt(100000,1000000));rooms.set(t.code,t)
           send(this.local,{code:t.code,key:this.local.player.key});update(t)
           closeModal();this.save();relay();announce()
         }else if(!['webrtc','peer-unavailable'].includes(err.type))retry()
       })
     }
     relay()
     announce()
   }
   join(msg){
     if(this.pending)return
     this.pending=true
     this.status('正在连接房间 '+msg.code+'…')
     const token=this.attempt={}
     let connected=false,reason='',round=0
     const active=()=>this.attempt===token
     const end=()=>{
       if(!active())return
       this.release()
       if(connected||msg.cmd==='resume'&&s){
         this.readyState=3;this.onclose({code:1006})
       }else{
         const tip=reason==='peer-unavailable'?'房主暂未响应，请让房主保持牌桌在前台并确认房号。':'直连和备用通道都未接通，请让双方更新页面后重试。'
         this.deliver(JSON.stringify({connectionError:tip,code:msg.code}))
       }
     }
     this.timer=setTimeout(end,26000)
     const adopt=(conn,via)=>{
       if(!active()||this.remote){conn.close();return}
       this.remote=conn
       this.route=via?'备用通道':'直连'
       clearTimeout(this.backup);clearTimeout(this.retry)
       if(via){const old=this.peer;this.peer=null;old?.destroy()}
       else {this.relay?.destroy();this.relay=null}
       conn.on('error',end)
       conn.on('close',end)
       conn.on('data',data=>{
         if(!active()||typeof data!=='string'||data.length>60000)return
         const m=JSON.parse(data)
         if(m.error&&!connected){
           this.release()
           return this.deliver(JSON.stringify({error:String(m.error),reset:msg.cmd==='resume'}))
         }
         if(m.key){connected=true;clearTimeout(this.timer);this.status('')}
         this.deliver(JSON.stringify(m,(k,v)=>typeof v==='string'?v.replace(/[<>&"'\x60]/g,''):v))
       })
       conn.send(JSON.stringify(msg))
     }
     const backup=()=>{
       if(!active()||this.remote||this.relay)return
       this.status('直连较慢，正在尝试备用通道…')
       const mark=new URL(location.href).searchParams.get('v')
       this.relay=new TableRelay(msg.code,false,c=>adopt(c,true),()=>{},room===msg.code&&/^[a-f0-9]{32}$/.test(mark)?mark:'')
     }
     this.backup=setTimeout(backup,3500)
     const direct=()=>{
       if(!active()||this.remote)return
       if(!window.RTCPeerConnection||!window.Peer)return backup()
       let guest
       try{guest=this.peer=peer(freshID())}catch{return backup()}
       const again=e=>{
         if(!active()||this.remote||guest!==this.peer)return
         reason=e?.type||reason
         this.peer=null;guest.destroy();backup()
         if(++round<=4)this.retry=setTimeout(direct,1300*round)
       }
       guest.on('error',again)
       guest.on('open',()=>{
         if(guest!==this.peer||this.remote)return
         const conn=guest.connect(peerID(msg.code),{reliable:true,serialization:'json'})
         conn.on('open',()=>adopt(conn,false))
         conn.on('error',again);conn.on('close',again)
       })
     }
     direct()
   }
   send(data){
     const msg=JSON.parse(data)
     if(this.local){
       receive(this.local,data)
       this.save()
     }else if(this.remote?.open)this.remote.send(data)
     else if(msg.cmd==='create'&&!this.pending)this.host(msg)
     else if(msg.cmd==='join'||msg.cmd==='resume'){
       const saved=JSON.parse(sessionStorage.ownedGame||'null')
       if(msg.cmd==='resume'&&saved?.code===msg.code&&saved.seats.some(p=>p&&p.key===msg.key))this.host(msg,saved)
       else this.join(msg)
     }
   }
 }
 return BrowserTable
})()
