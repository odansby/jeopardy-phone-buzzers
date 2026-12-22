const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const PORT = process.env.PORT || 3000;
const rooms = new Map();
const server = http.createServer((req,res)=>{
  const pathname = new URL(req.url, 'http://localhost').pathname;
  if (pathname === '/health') {res.writeHead(200,{'content-type':'text/plain'});return res.end('ok');}
  if (['/','/index.html','/player'].includes(pathname)) {
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
    return fs.createReadStream(path.join(__dirname,'index.html')).pipe(res);
  }
  res.writeHead(404,{'content-type':'text/plain'});res.end('Not found');
});
const wss = new WebSocket.Server({server,path:'/ws',maxPayload:16384});
const send=(ws,obj)=>{if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj));};
const broadcast=(r,obj)=>{for(const c of r.clients)send(c,obj);};
const players=r=>[...r.clients].filter(c=>c.role==='player');
const snapshot=r=>r.teams.map((name,i)=>({name,connected:players(r).some(c=>c.teamIndex===i)}));
const roomState=r=>({type:'roomState',teams:snapshot(r),open:r.open});
const validIndex=(r,i)=>Number.isInteger(i)&&i>=0&&i<r.teams.length;
const allSubmitted=(r,obj)=>r.teams.every((_,i)=>obj[i]!==undefined);
const cleanTeams=a=>Array.isArray(a)&&a.length>=1?a.slice(0,6).map((x,i)=>String(x||'Team '+(i+1)).slice(0,80)):['Team 1','Team 2'];
function buzzStatus(r){
 send(r.host,{type:'buzzState',open:r.open});
 for(const c of players(r)){
  const locked=r.locked.has(c.teamIndex),canBuzz=r.open&&!locked&&r.finalStage==='closed';
  send(c,{type:'playerState',message:locked?'You are locked out for this question.':canBuzz?'BUZZERS ARE OPEN!':r.winner===c.teamIndex?'You buzzed first! Wait for the host.':'Waiting for the host…',canBuzz});
 }
}
function finalState(r,c){
 const i=c.teamIndex,stage=r.finalStage;
 // The other teams' private wagers and answers never go to this player.
 send(c,{type:'finalStage',stage,category:r.finalCategory||'',question:stage==='question'?r.finalQuestion:undefined,maxWager:r.finalScores?.[i]??0,wagerLocked:r.finalWagers[i]!==undefined,wager:r.finalWagers[i],answerLocked:r.finalAnswers[i]!==undefined,answer:r.finalAnswers[i]});
}
function resetFinal(r){r.finalStage='closed';r.finalWagers={};r.finalAnswers={};r.finalScores=[];r.finalCategory='';r.finalQuestion='';for(const p of players(r))finalState(r,p);}
function closeRoom(r){rooms.delete(r.code);broadcast(r,{type:'roomClosed'});for(const c of r.clients)c.close();}
function error(c,message){send(c,{type:'error',message});}
wss.on('connection',ws=>{
 ws.on('message',raw=>{
  let m;try{m=JSON.parse(raw.toString());}catch{return;}if(!m||typeof m!=='object')return;
  if(m.type==='createRoom'){
   if(ws.room)return;
   let code;do{code=Math.random().toString(36).slice(2,7).toUpperCase();}while(rooms.has(code)||code.length!==5);
   const r={code,host:ws,clients:new Set([ws]),teams:cleanTeams(m.teams),open:false,locked:new Set(),winner:null,finalStage:'closed',finalWagers:{},finalAnswers:{},finalScores:[]};
   ws.room=code;ws.role='host';rooms.set(code,r);send(ws,{type:'roomCreated',room:code});send(ws,roomState(r));return;
  }
  if(m.type==='getRoom'||m.type==='joinRoom'){
   const r=rooms.get(String(m.room||'').toUpperCase());
   if(!r){error(ws,'That game room was not found. Ask the host to create a new room.');return;}
   if(m.type==='getRoom'){send(ws,{type:'roomInfo',teams:r.teams});return;}
   if(ws.room)return;
   const i=Number(m.teamIndex);if(!validIndex(r,i)){error(ws,'Please choose a valid team.');return;}
   ws.room=r.code;ws.role='player';ws.teamIndex=i;r.clients.add(ws);
   send(ws,{type:'playerJoined',teamIndex:i,teamName:r.teams[i]});
   buzzStatus(r);finalState(r,ws);broadcast(r,{type:'teamJoined',teams:snapshot(r)});return;
  }
  const r=rooms.get(ws.room);if(!r||!r.clients.has(ws))return;
  const host=ws===r.host;
  if(host){
   switch(m.type){
    case 'setTeams': {
     const t=cleanTeams(m.teams);if(r.finalStage!=='closed'&&t.length!==r.teams.length)return;
     r.teams=t;broadcast(r,roomState(r));return;
    }
    case 'newClue':r.open=false;r.locked.clear();r.winner=null;buzzStatus(r);return;
    case 'openBuzzers':if(r.finalStage!=='closed')return;r.winner=null;r.open=r.teams.some((_,i)=>!r.locked.has(i));buzzStatus(r);return;
    case 'closeBuzzers':r.open=false;buzzStatus(r);return;
    case 'lockTeam': {
     const i=Number(m.teamIndex);if(!validIndex(r,i))return;
     r.locked.add(i);r.winner=null;r.open=false;buzzStatus(r);return;
    }
    case 'finalReset':r.open=false;r.winner=null;resetFinal(r);buzzStatus(r);return;
    case 'finalStage':
     if(m.stage==='wagers'&&r.finalStage==='closed'){
      r.open=false;r.winner=null;r.finalStage='wagers';r.finalWagers={};r.finalAnswers={};
      r.finalScores=r.teams.map((_,i)=>Math.max(0,Math.floor(Number(m.scores?.[i])||0)));
      r.finalCategory=String(m.category||'');buzzStatus(r);
      for(const p of players(r))finalState(r,p);
     }else if(m.stage==='question'&&r.finalStage==='wagers'){
      if(!allSubmitted(r,r.finalWagers)){error(ws,'Waiting for every team to lock its wager.');return;}
      r.finalStage='question';r.finalQuestion=String(m.question||'');for(const p of players(r))finalState(r,p);
     }
     return;
    case 'endRoom':closeRoom(r);return;
   }
   return;
  }
  if(ws.role!=='player'||!validIndex(r,ws.teamIndex))return;
  const i=ws.teamIndex;
  if(m.type==='buzz'&&r.finalStage==='closed'&&r.open&&!r.locked.has(i)&&r.winner===null){
   r.winner=i;r.open=false;send(r.host,{type:'buzz',teamIndex:i,teamName:r.teams[i]});buzzStatus(r);return;
  }
  if(m.type==='finalWager'){
   if(r.finalStage!=='wagers'){send(ws,{type:'finalWagerAck',accepted:false,message:'Wagers are not open.'});return;}
   if(r.finalWagers[i]!==undefined){finalState(r,ws);return;}
   const wager=Number(m.wager),max=r.finalScores[i]??0;
   if(!Number.isInteger(wager)||wager<0||wager>max){send(ws,{type:'finalWagerAck',accepted:false,message:'Enter a whole number from 0 to '+max+'.'});return;}
   r.finalWagers[i]=wager;
   send(r.host,{type:'finalWagerSubmitted',teamIndex:i,wager});
   for(const p of players(r).filter(p=>p.teamIndex===i))finalState(r,p);
   send(ws,{type:'finalWagerAck',message:'Wager locked. Waiting for the question.',accepted:true});return;
  }
  if(m.type==='finalAnswer'){
   if(r.finalStage!=='question'){send(ws,{type:'finalAnswerAck',accepted:false,message:'Answers are not open.'});return;}
   if(r.finalAnswers[i]!==undefined){finalState(r,ws);return;}
   const answer=String(m.answer||'').trim().slice(0,500);
   if(!answer){send(ws,{type:'finalAnswerAck',accepted:false,message:'Enter an answer first.'});return;}
   r.finalAnswers[i]=answer;send(r.host,{type:'finalAnswerSubmitted',teamIndex:i,answer});
   for(const p of players(r).filter(p=>p.teamIndex===i))finalState(r,p);
   send(ws,{type:'finalAnswerAck',message:'Answer locked. Waiting for the public reveal.',accepted:true});return;
  }
 });
 ws.on('close',()=>{const r=rooms.get(ws.room);if(!r)return;r.clients.delete(ws);if(ws===r.host)closeRoom(r);else broadcast(r,{type:'teamJoined',teams:snapshot(r)});});
 ws.on('error',()=>{});
});
server.listen(PORT,()=>console.log('Jeopardy buzzer server listening on '+PORT));
