const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const {DatabaseSync}=require('node:sqlite');
const PORT=process.env.PORT||3000,SALT=process.env.SALT||crypto.randomBytes(16).toString('hex');
if(!process.env.SALT)console.warn('اضبط SALT وإلا يضيع الحظر بعد إعادة التشغيل');
const db=new DatabaseSync(process.env.DB||'data.db');
db.exec(`CREATE TABLE IF NOT EXISTS blocks(a TEXT,b TEXT,PRIMARY KEY(a,b));
CREATE TABLE IF NOT EXISTS reports(reporter TEXT,target TEXT,reason TEXT,log TEXT,at INTEGER);
CREATE TABLE IF NOT EXISTS codes(code TEXT PRIMARY KEY,expires INTEGER);`);
const users=new Map();let queue=[];
const send=(u,type,data={})=>u.res&&u.res.write(`data: ${JSON.stringify({type,...data})}\n\n`);
const online=()=>[...users.values()].filter(u=>u.res);
const count=()=>{const n=online().length;online().forEach(u=>send(u,'online',{n}))};
const banned=ip=>db.prepare('SELECT COUNT(DISTINCT reporter) c FROM reports WHERE target=? AND at>?').get(ip,Date.now()-864e5).c>=3;
const blocked=(a,b)=>!!db.prepare('SELECT 1 FROM blocks WHERE (a=? AND b=?) OR (a=? AND b=?)').get(a,b,b,a);
function leave(u){queue=queue.filter(x=>x!==u);const p=u.peer;if(p){p.peer=u.peer=null;send(p,'left')}}
function match(u){
  leave(u);
  const p=queue.find(x=>x.res&&x.ip!==u.ip&&!blocked(u.ip,x.ip))
    ||(process.env.ALLOW_SAME_IP&&queue.find(x=>x.res&&!blocked(u.ip,x.ip)));
  if(!p){queue.push(u);return send(u,'waiting')}
  queue=queue.filter(x=>x!==p);u.peer=p;p.peer=u;u.log=[];p.log=[];
  for(const [a,b] of [[u,p],[p,u]])send(a,'matched',{name:b.name,premium:b.premium});
}
function drop(u){leave(u);users.delete(u.token);count()}
const actions={
  next:u=>match(u),
  stop:u=>{leave(u);send(u,'idle')},
  msg(u,b){
    const text=String(b.text||'').trim().slice(0,500),now=Date.now();
    u.times=u.times.filter(t=>now-t<5000);
    if(!text||!u.peer)return;
    if(u.times.length>=8)return send(u,'notice',{text:'أنت ترسل بسرعة، انتظر قليلًا.'});
    if(/https?:|www\./i.test(text))return send(u,'notice',{text:'الروابط غير مسموحة.'});
    u.times.push(now);u.log=[...u.log,text].slice(-10);
    send(u.peer,'msg',{text});send(u,'sent',{text});
  },
  typing:u=>u.peer&&send(u.peer,'typing'),
  block(u){const p=u.peer;if(!p)return;db.prepare('INSERT OR IGNORE INTO blocks VALUES(?,?)').run(u.ip,p.ip);leave(u);send(u,'idle',{text:'تم الحظر.'})},
  report(u,b){const p=u.peer;if(!p)return;
    db.prepare('INSERT INTO reports VALUES(?,?,?,?,?)').run(u.ip,p.ip,String(b.reason||'').slice(0,200),JSON.stringify(p.log),Date.now());
    actions.block(u);if(banned(p.ip)){send(p,'banned');p.res&&p.res.end()}}
};
function reply(res,code,obj){res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'});res.end(JSON.stringify(obj))}
http.createServer((req,res)=>{
  const url=new URL(req.url,'http://x');
  const raw=(process.env.TRUST_PROXY&&req.headers['x-forwarded-for']?.split(',').pop().trim())||req.socket.remoteAddress;
  const ip=crypto.createHmac('sha256',SALT).update(raw).digest('hex');
  if(req.method==='GET'&&url.pathname==='/'){
    res.writeHead(200,{'Content-Type':'text/html; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'});
    return fs.createReadStream(path.join(__dirname,'public/index.html')).pipe(res);
  }
  if(req.method==='GET'&&url.pathname==='/events'){
    const u=users.get(url.searchParams.get('t'));
    if(!u||u.res)return reply(res,403,{});
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','X-Accel-Buffering':'no'});
    u.res=res;req.on('close',()=>drop(u));count();return;
  }
  if(req.method!=='POST')return reply(res,404,{});
  let body='';
  req.on('data',c=>{body+=c;if(body.length>4000)req.destroy()});
  req.on('end',()=>{try{
    const b=JSON.parse(body||'{}');
    if(url.pathname==='/join'){
      if(banned(ip))return reply(res,403,{error:'تم حظرك مؤقتًا بسبب البلاغات.'});
      if([...users.values()].filter(u=>u.ip===ip).length>=5)return reply(res,429,{error:'اتصالات كثيرة من جهازك.'});
      const premium=!!db.prepare('SELECT 1 FROM codes WHERE code=? AND expires>?').get(String(b.code||''),Date.now());
      const u={token:crypto.randomUUID(),ip,premium,name:String(b.name||'').trim().slice(0,20)||'مجهول',times:[],log:[]};
      users.set(u.token,u);setTimeout(()=>{if(!u.res)users.delete(u.token)},30000);
      return reply(res,200,{token:u.token,premium});
    }
    const u=users.get(b.token),name=url.pathname.slice(1);
    if(!u?.res||!Object.hasOwn(actions,name))return reply(res,403,{});
    actions[name](u,b);reply(res,200,{});
  }catch(e){console.error(e);reply(res,400,{})}});
}).listen(PORT,()=>console.log('http://localhost:'+PORT));
setInterval(()=>online().forEach(u=>u.res.write(':ping\n\n')),20000);
