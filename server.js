const http = require('http');
const fs = require('fs');
const path = require('path');
const WebSocket = require('ws');
const PORT = process.env.PORT || 3000;
const ROOT = __dirname;
const rooms = new Map();
const server = http.createServer((req,res)=>{
  const pathname = new URL(req.url, `http://${req.headers.host}`).pathname;
  if (pathname === '/health') { res.writeHead(200,{'content-type':'text/plain'}); return res.end('ok'); }
  if (pathname === '/' || pathname === '/index.html' || pathname === '/player') {
    res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store'});
    return fs.createReadStream(path.join(ROOT,'index.html')).pipe(res);
  }
  res.writeHead(404,{'content-type':'text/plain'});res.end('Not found');
});
const wss = new WebSocket.Server({server,path:'/ws'});
function send(ws,obj){if(ws&&ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(obj));}
function broadcast(room,obj){for(const c of room.clients)send(c,obj);}
function snapshot(room){return room.teams.map((name,i)=>({name,connected:[...room.clients].some(c=>c.role==='player'&&c.teamIndex===i)}));}
function roomState(room){return {type:'roomState',teams:snapshot(room),open:room.open};}
function randomCode(){return Math.random().toString(36).slice(2,7).toUpperCase();}
wss.on('connection',ws=>{
  ws.on('message',raw=>{
    let m;try{m=JSON.parse(raw.toString())}catch{return;}
    if(m.type==='createRoom'){
      let code;do{code=randomCode()}while(rooms.has(code));
      const room={code,host:ws,clients:new Set([ws]),teams:Array.isArray(m.teams)?m.teams.slice(0,6):['Team 1','Team 2'],open:false,locked:new Set(),winner:null,finalStage:'closed',finalWagers:{},finalAnswers:{}};
      ws.room=code;ws.role='host';rooms.set(code,room);send(ws,{type:'roomCreated',room:code});send(ws,roomState(room));return;
    }
    const room=rooms.get(ws.room || m.room);
    if(m.type==='getRoom'){const info=rooms.get(String(m.room||'').toUpperCase());if(!info){send(ws,{type:'error',message:'That game room was not found. Ask the host to create a new room.'});return;}send(ws,{type:'roomInfo',teams:info.teams});return;}
    if(m.type==='joinRoom'){
      const target=rooms.get(String(m.room||'').toUpperCase());if(!target){send(ws,{type:'error',message:'That game room was not found. Ask the host to create a new room.'});return;}
      const index=Number(m.teamIndex);if(!Number.isInteger(index)||index<0||index>=target.teams.length){send(ws,{type:'error',message:'Please choose a valid team.'});return;}
      ws.room=target.code;ws.role='player';ws.teamIndex=index;target.clients.add(ws);send(ws,{type:'playerJoined',teamIndex:index,teamName:target.teams[index]});send(ws,{type:'playerState',message:target.open&&!target.locked.has(index)?'Buzzers are open!':'Connected! Waiting for the host…',canBuzz:target.open&&!target.locked.has(index)});broadcast(target,{type:'teamJoined',teams:snapshot(target)});return;
    }
    if(!room)return;
    if(m.type==='setTeams'&&ws===room.host){room.teams=(m.teams||[]).slice(0,6);broadcast(room,roomState(room));return;}
    if(m.type==='openBuzzers'&&ws===room.host){room.open=true;room.winner=null;room.locked.clear();broadcast(room,{type:'buzzState',open:true});for(const c of room.clients)if(c.role==='player')send(c,{type:'playerState',message:'BUZZERS ARE OPEN!',canBuzz:true});return;}
    if(m.type==='closeBuzzers'&&ws===room.host){room.open=false;broadcast(room,{type:'buzzState',open:false});for(const c of room.clients)if(c.role==='player')send(c,{type:'playerState',message:'Buzzers are closed. Wait for the host…',canBuzz:false});return;}
    if(m.type==='finalStage'&&ws===room.host){room.finalStage=m.stage||'closed';if(room.finalStage==='wagers'){room.finalWagers={};room.finalAnswers={};room.finalScores=(m.scores||[]).map(x=>Math.max(0,Number(x)||0));}broadcast(room,{type:'finalStage',stage:room.finalStage,scores:m.scores||[]});return;}
    if(m.type==='finalReset'&&ws===room.host){room.finalStage='closed';room.finalWagers={};room.finalAnswers={};broadcast(room,{type:'finalStage',stage:'closed'});return;}
    if(m.type==='finalWager'&&ws.role==='player'&&room.finalStage==='wagers'&&room.finalWagers[ws.teamIndex]===undefined){const wager=Number(m.wager),max=room.finalScores?.[ws.teamIndex]??0;if(!Number.isInteger(wager)||wager<0||wager>max){send(ws,{type:'finalWagerAck',message:'Invalid wager. Enter a whole number from 0 to '+max+'.',accepted:false});return;}room.finalWagers[ws.teamIndex]=wager;send(ws,{type:'finalWagerAck',message:'Wager locked. Only the host can see it.',accepted:true});send(room.host,{type:'finalWagerSubmitted',teamIndex:ws.teamIndex,wager});return;}
    if(m.type==='finalAnswer'&&ws.role==='player'&&room.finalStage==='question'&&room.finalAnswers[ws.teamIndex]===undefined){const answer=String(m.answer||'').trim().slice(0,500);if(!answer)return;room.finalAnswers[ws.teamIndex]=answer;send(ws,{type:'finalAnswerAck',message:'Answer submitted privately.',accepted:true});send(room.host,{type:'finalAnswerSubmitted',teamIndex:ws.teamIndex,answer});return;}
    if(m.type==='lockTeam'&&ws===room.host){room.locked.add(Number(m.teamIndex));room.winner=null;room.open=true;broadcast(room,{type:'lockedOut',teamIndex:Number(m.teamIndex)});broadcast(room,{type:'buzzState',open:true});for(const c of room.clients)if(c.role==='player')send(c,{type:'playerState',message:room.locked.has(c.teamIndex)?'You are locked out for this question.':'Another chance! Buzz if you know it.',canBuzz:!room.locked.has(c.teamIndex)});return;}
    if(m.type==='buzz'&&ws.role==='player'&&room.open&&!room.locked.has(ws.teamIndex)&&room.winner===null){room.winner=ws.teamIndex;room.open=false;broadcast(room,{type:'buzz',teamIndex:ws.teamIndex,teamName:room.teams[ws.teamIndex]});for(const c of room.clients)if(c.role==='player')send(c,{type:'playerState',message:c.teamIndex===ws.teamIndex?'You buzzed first! Wait for the host.':'Someone buzzed first. Wait for the host…',canBuzz:false});return;}
    if(m.type==='endRoom'&&ws===room.host){broadcast(room,{type:'roomClosed'});for(const c of room.clients)c.close();rooms.delete(room.code);return;}
  });
  ws.on('close',()=>{const r=rooms.get(ws.room);if(!r)return;r.clients.delete(ws);broadcast(r,{type:'teamJoined',teams:snapshot(r)});if(ws===r.host){broadcast(r,{type:'roomClosed'});for(const c of r.clients)c.close();rooms.delete(r.code);}});
});
server.listen(PORT,()=>console.log(`Jeopardy buzzer server listening on ${PORT}`));
