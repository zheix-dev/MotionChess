import { Chess } from 'https://cdn.jsdelivr.net/npm/chess.js@1.4.0/+esm';

const $ = id => document.getElementById(id);
const MODEL_ID = 'onnx-community/Qwen2.5-0.5B-Instruct';
const PIECES = { w:{k:'♔',q:'♕',r:'♖',b:'♗',n:'♘',p:'♙'}, b:{k:'♚',q:'♛',r:'♜',b:'♝',n:'♞',p:'♟'} };
const files = 'abcdefgh';
let game = new Chess();
let selected = null, legalTargets = [], lastMove = null;
let mode = 'bot', localColor = 'w', roomCode = null, socket = null, aiPipeline = null, aiReady = false, aiBusy = false;
let pendingProposal = null, conversation = [], activeEffects = [], motionCharges = {w:1,b:1}, moveCount = 1, gameOver = false;
let customMovement = {}; // square -> { mode, owner, expiresAfter }
let roomPlayerColor = 'w', opponentConnected = false, botBusy = false;

function toast(message){ const t=$('toast');t.textContent=message;t.classList.remove('hidden');clearTimeout(toast.timer);toast.timer=setTimeout(()=>t.classList.add('hidden'),2600); }
function showHome(){ $('homeView').classList.remove('hidden');$('gameView').classList.add('hidden');$('connectionBadge').innerHTML='<i></i> Local practice'; }
function showGame(){ $('homeView').classList.add('hidden');$('gameView').classList.remove('hidden'); }
function startGame(gameMode='bot'){
  mode=gameMode;game=new Chess();selected=null;legalTargets=[];lastMove=null;pendingProposal=null;conversation=[];activeEffects=[];motionCharges={w:1,b:1};customMovement={};moveCount=1;gameOver=false;botBusy=false;localColor=gameMode==='online'?roomPlayerColor:'w';
  $('gameTitle').textContent=gameMode==='online'?'Private match':'Practice match';$('gameSubtitle').textContent=gameMode==='online'?`Room ${roomCode} · You are ${localColor==='w'?'White':'Black'}`:'You are playing White · Guest mode';
  $('selfName').textContent=gameMode==='online'?'You':'Guest Player';$('opponentName').textContent=gameMode==='online'?'Opponent':'Chess Bot';$('opponentStatus').textContent=gameMode==='online'?(opponentConnected?'Connected':'Waiting for opponent'):'Thinking strategically';
  $('selfMotionCount').textContent='Motions: 1';$('opponentMotionCount').textContent='Motions: 1';$('turnStatus').textContent='Your turn';$('moveStatus').textContent='Make a legal chess move or propose a Motion.';$('moveNumber').textContent='Move 1';$('diceFace').textContent='—';$('diceResult').textContent='Confirm a Motion to roll.';
  $('chatLog').innerHTML='<div class="chat-message referee"><span class="chat-author">REFEREE</span><p>Welcome to the Motion Chamber. Describe a rule change whenever you\'re ready. I\'ll ask questions if I need clarification.</p></div>';
  $('evaluationPanel').classList.add('hidden');$('modelPanel').classList.toggle('hidden',aiReady);$('motionInput').disabled=!aiReady;$('submitMotionBtn').disabled=!aiReady;$('composeHint').textContent=aiReady?'Your idea can be as unusual as you like.':'Load the local AI to submit Motions.';
  renderBoard();renderEffects();showGame();
  if(mode==='online') syncState();
}
function squareName(r,c){return files[c]+(8-r)}
function squareCoords(sq){return {r:8-Number(sq[1]),c:files.indexOf(sq[0])}}
function currentTurn(){return game.turn()}
function isMyTurn(){return mode==='bot'?currentTurn()==='w':currentTurn()===localColor}
function getPieceAt(sq){return game.get(sq)}
function renderBoard(){
  const board=$('chessBoard');board.innerHTML='';const matrix=game.board();
  for(let r=0;r<8;r++)for(let c=0;c<8;c++){
    const sq=squareName(r,c),piece=matrix[r][c],el=document.createElement('button');el.type='button';el.className=`square ${(r+c)%2?'dark':'light'}${selected===sq?' selected':''}${legalTargets.includes(sq)?' legal':''}${piece?' has-piece':''}${lastMove&&(lastMove.from===sq||lastMove.to===sq)?' last-move':''}`;el.dataset.square=sq;
    if(c===0){el.classList.add('coord-rank');el.dataset.rank=String(8-r)}
    if(piece){const span=document.createElement('span');span.className=`piece ${piece.color==='w'?'white':'black'}`;span.textContent=PIECES[piece.color][piece.type];el.append(span)}
    if(customMovement[sq])el.title=`${customMovement[sq].mode} movement active`;
    el.addEventListener('click',()=>onSquareClick(sq));board.append(el);
  }
  $('turnStatus').textContent=gameOver?'Game ended':isMyTurn()?'Your turn':mode==='bot'?'Bot thinking':'Opponent\'s turn';
  $('moveNumber').textContent=`Move ${moveCount}`;
}
function legalMovesFrom(sq){return game.moves({square:sq,verbose:true}).map(m=>m.to)}
function extraMovesFrom(sq){
  const ability=customMovement[sq],piece=game.get(sq);if(!ability||!piece||piece.color!==game.turn())return [];
  const {r,c}=squareCoords(sq),out=[];const dirs=ability.mode==='bishop'?[[1,1],[1,-1],[-1,1],[-1,-1]]:ability.mode==='rook'?[[1,0],[-1,0],[0,1],[0,-1]]:ability.mode==='queen'?[[1,1],[1,-1],[-1,1],[-1,-1],[1,0],[-1,0],[0,1],[0,-1]]:[];
  for(const [dr,dc] of dirs){for(let i=1;i<8;i++){const rr=r+dr*i,cc=c+dc*i;if(rr<0||rr>7||cc<0||cc>7)break;const target=squareName(rr,cc),p=game.get(target);if(!p){out.push(target);continue}if(p.color!==piece.color&&p.type!=='k')out.push(target);break}}
  return out;
}
function onSquareClick(sq){if(gameOver||pendingProposal||!isMyTurn())return;const piece=getPieceAt(sq);
  if(selected){if(sq===selected){selected=null;legalTargets=[];renderBoard();return}if(legalTargets.includes(sq)){const ability=customMovement[selected];if(ability&&extraMovesFrom(selected).includes(sq)&&!legalMovesFrom(selected).includes(sq)){const from=selected,moving=game.remove(from);if(game.get(sq))game.remove(sq);game.put(moving,sq);delete customMovement[from];customMovement[sq]=ability;advanceCustomTurn();lastMove={from,to:sq};afterMove();return}
      try{const result=game.move({from:selected,to:sq,promotion:'q'});if(result){lastMove={from:result.from,to:result.to};if(customMovement[result.from]){customMovement[result.to]=customMovement[result.from];delete customMovement[result.from]}afterMove();return}}catch(e){}
    }}
  if(piece&&piece.color===game.turn()){selected=sq;legalTargets=[...new Set([...legalMovesFrom(sq),...extraMovesFrom(sq)])]}else{selected=null;legalTargets=[]}renderBoard();
}
function advanceCustomTurn(){const f=game.fen().split(' ');f[1]=f[1]==='w'?'b':'w';game.load(f.join(' '));}
function afterMove(){selected=null;legalTargets=[];moveCount=Math.floor(game.history().length/2)+1;expireEffects();renderBoard();renderEffects();$('moveStatus').textContent='Move completed.';checkGameEnd();syncState();if(!gameOver&&mode==='bot'&&game.turn()==='b')setTimeout(botMove,650)}
function expireEffects(){for(const [sq,a] of Object.entries(customMovement)){if(a.expiresAtMove&&moveCount>=a.expiresAtMove)delete customMovement[sq]}activeEffects=activeEffects.filter(e=>!e.expiresAtMove||moveCount<e.expiresAtMove)}
function checkGameEnd(){if(game.isCheckmate()){gameOver=true;toast(`${game.turn()==='w'?'Black':'White'} wins by checkmate.`);$('moveStatus').textContent='Checkmate.'}else if(game.isDraw()){gameOver=true;toast('The game is a draw.');$('moveStatus').textContent='Draw.'}else if(!game.board().flat().some(p=>p&&p.color===game.turn())){gameOver=true;toast('No pieces remain for the side to move.');$('moveStatus').textContent='All pieces captured.'}}
function botMove(){if(mode!=='bot'||game.turn()!=='b'||gameOver||botBusy)return;botBusy=true;$('opponentStatus').textContent='Thinking…';const moves=game.moves({verbose:true});if(!moves.length){botBusy=false;checkGameEnd();return}const captures=moves.filter(m=>m.captured);const choices=captures.length?captures:moves;const move=choices[Math.floor(Math.random()*choices.length)];game.move(move);lastMove={from:move.from,to:move.to};botBusy=false;$('opponentStatus').textContent='Thinking strategically';afterMove()}
function renderEffects(){$('effectCount').textContent=activeEffects.length;const list=$('effectsList');if(!activeEffects.length){list.className='empty-effects';list.textContent='No active Motion effects.';return}list.className='';list.innerHTML=activeEffects.map(e=>`<div class="effect-item"><b>${escapeHtml(e.title||e.type)}</b><small>${escapeHtml(e.description||'Active board modification')} · ${e.duration||'Until removed'}</small></div>`).join('')}
function escapeHtml(s){return String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
function addChat(text,who='referee'){const el=document.createElement('div');el.className=`chat-message ${who}`;const label=document.createElement('span');label.className='chat-author';label.textContent=who==='player'?'YOU':'REFEREE';const p=document.createElement('p');p.textContent=text;el.append(label,p);$('chatLog').append(el);$('chatLog').scrollTop=$('chatLog').scrollHeight}
function setAiStatus(text,ready=false){$('aiStatus').innerHTML=`<i></i> ${text}`;$('aiStatus').classList.toggle('ready',ready)}
function describeModelError(err){
  const message=String(err?.message||err||'Unknown error').replace(/\s+/g,' ').slice(0,360);
  if(/failed to fetch|networkerror|fetch failed|load failed/i.test(message)) return `Network/CDN request failed: ${message}`;
  if(/out of memory|memory|allocation/i.test(message)) return `Not enough available memory for this model: ${message}`;
  if(/webgpu|gpu/i.test(message)) return `GPU initialization failed: ${message}`;
  return message;
}
async function loadLocalAI(){
  if(aiReady||aiBusy)return;
  aiBusy=true;
  $('loadAiBtn').disabled=true;
  $('loadAiBtn').textContent='Loading…';
  $('modelProgressWrap').classList.remove('hidden');
  $('modelProgressBar').style.width='0%';
  $('modelProgressPct').textContent='0%';
  $('modelProgressText').textContent='Connecting to the model runtime…';
  setAiStatus('Initializing');
  let transformers;
  try{
    // Load the browser build directly; no backend API or server-side inference is used.
    transformers=await import('https://cdn.jsdelivr.net/npm/@huggingface/transformers@3.7.2');
    const {pipeline,env}=transformers;
    if(typeof pipeline!=='function') throw new Error('Transformers.js loaded, but its pipeline export was unavailable.');
    env.allowLocalModels=false;
    env.allowRemoteModels=true;
    env.useBrowserCache=true;
    if(env.backends?.onnx?.wasm){
      env.backends.onnx.wasm.numThreads=Math.max(1,Math.min(4,navigator.hardwareConcurrency||2));
    }
    const progress_callback=p=>{
      if(p.status==='progress'){
        const pct=Math.max(0,Math.min(100,Math.round(p.progress||0)));
        $('modelProgressBar').style.width=pct+'%';
        $('modelProgressPct').textContent=pct+'%';
        $('modelProgressText').textContent=p.file?`Downloading ${p.file}`:'Downloading model files…';
      }else if(p.status==='initiate'){
        $('modelProgressText').textContent='Starting download: '+(p.file||'model file');
      }else if(p.status==='done'){
        $('modelProgressText').textContent='Downloaded '+(p.file||'model file')+'; preparing inference…';
      }
    };
    const gpuAvailable=!!navigator.gpu;
    let gpuError=null;
    if(gpuAvailable){
      try{
        $('modelProgressText').textContent='Preparing the compact WebGPU model…';
        aiPipeline=await pipeline('text-generation',MODEL_ID,{
          device:'webgpu',dtype:'q4f16',progress_callback
        });
      }catch(err){
        gpuError=err;
        console.warn('WebGPU model initialization failed; falling back to WASM.',err);
        $('modelProgressText').textContent='GPU setup failed; switching to CPU/WASM…';
        aiPipeline=null;
      }
    }else{
      $('modelProgressText').textContent='This browser has no WebGPU; using CPU/WASM…';
    }
    if(!aiPipeline){
      try{
        aiPipeline=await pipeline('text-generation',MODEL_ID,{
          device:'wasm',dtype:'q4',progress_callback
        });
      }catch(wasmError){
        const gpuDetail=gpuError?` WebGPU: ${describeModelError(gpuError)}`:'';
        throw new Error(`The model failed to initialize on both available backends. CPU/WASM: ${describeModelError(wasmError)}.${gpuDetail}`);
      }
    }
    // Run a tiny inference once so a loaded-but-broken backend is not marked ready.
    $('modelProgressText').textContent='Checking the local referee…';
    await aiPipeline('Reply with the word READY.',{max_new_tokens:8,do_sample:false});
    aiReady=true;
    setAiStatus('Ready · on device',true);
    $('modelPanel').classList.add('hidden');
    $('modelProgressWrap').classList.add('hidden');
    $('motionInput').disabled=false;
    $('submitMotionBtn').disabled=false;
    $('composeHint').textContent='AI runs locally in this browser.';
    addChat('Local referee initialized and tested. Describe your Motion whenever you are ready.');
    toast('Local AI referee is ready.');
  }catch(err){
    console.error('Local AI initialization failed:',err);
    aiPipeline=null;
    aiReady=false;
    setAiStatus('Unavailable');
    $('modelProgressText').textContent='AI loading failed: '+describeModelError(err);
    $('loadAiBtn').disabled=false;
    $('loadAiBtn').textContent='Retry loading';
    $('composeHint').textContent='The local model did not load. Check the error above and retry.';
    toast('Local AI could not initialize. See the referee panel for the exact error.');
  }finally{
    aiBusy=false;
  }
}
const systemPrompt=`You are the neutral referee for Motion Chess. Interpret natural-language chess rule changes. Be creative, but only approve effects supported by the schema. Ask a concise clarification question only when target, scope, or outcome is genuinely ambiguous. Do not expose reasoning. Return exactly ONE valid JSON object and nothing else, with this schema: {"status":"clarify|ready|reject","question":"...","title":"...","interpretation":"...","difficulty":2,"effects":[],"failure":"..."}. For ready, effects must contain at least one supported object. Supported effects: {"type":"summon_piece","color":"w|b","piece":"q|r|b|n|p","square":"a1-h8","duration":"permanent|N turns"}; {"type":"transform_piece","square":"a1-h8","piece":"q|r|b|n|p"}; {"type":"teleport_piece","from":"a1-h8","to":"a1-h8"}; {"type":"remove_piece","square":"a1-h8"}; {"type":"set_movement","square":"a1-h8","mode":"bishop|rook|queen","duration":"permanent|N turns"}. For the phrase 'my e-pawn' in the starting position, use the white pawn on e2 if it is still there; do not ask for a square when the board makes the target clear. 'Forever', 'permanently', and 'for the rest of the game' mean duration 'permanent', never a temporary duration. A pawn gaining bishop movement uses set_movement with mode bishop; preserve its normal pawn movement too. The board supports these effects as actual changes. Never invent a square or target. Ordinary effects cannot target, transform, remove, or summon kings. Difficulty is a D20 threshold from 2 to 20: minor temporary ability 5-8; meaningful tactical effect 9-13; major/permanent board change 14-17; exceptional king-related effect 18-20. If an effect cannot be represented, reject and explain a supported simplification. Current board and player conversation are provided in the user message.`;
function boardSummary(){const pieces=[];game.board().forEach((row,r)=>row.forEach((p,c)=>{if(p)pieces.push(`${p.color==='w'?'White':'Black'} ${p.type} on ${squareName(r,c)}`)}));return `Side to move: ${game.turn()}. Pieces: ${pieces.join('; ')}. Current move number: ${moveCount}.`}
function extractJson(raw){
  let s=String(raw??'').trim().replace(/^```(?:json)?\s*/i,'').replace(/\s*```$/,'');
  const start=s.indexOf('{');
  if(start<0)throw new Error(`The referee model returned text instead of a JSON decision: “${s.slice(0,180)||'empty response'}”. Try submitting once more.`);
  let depth=0,inString=false,escaped=false,end=-1;
  for(let i=start;i<s.length;i++){
    const ch=s[i];
    if(inString){if(escaped)escaped=false;else if(ch==='\\')escaped=true;else if(ch==='"')inString=false;continue}
    if(ch==='"'){inString=true;continue}
    if(ch==='{')depth++;
    else if(ch==='}'&&--depth===0){end=i+1;break}
  }
  if(end<0)throw new Error('The referee began a JSON decision but did not finish it. Please try again.');
  try{return JSON.parse(s.slice(start,end))}catch(e){throw new Error(`The referee returned malformed JSON (${e.message}). Please try again.`)}
}
function assistantText(result){
  const generated=result?.[0]?.generated_text??result?.generated_text??result;
  if(typeof generated==='string')return generated;
  if(Array.isArray(generated)){
    const assistant=[...generated].reverse().find(m=>m?.role==='assistant'&&typeof m.content==='string');
    if(assistant)return assistant.content;
    return generated.map(m=>typeof m==='string'?m:(m?.content||m?.text||'')).filter(Boolean).join('\n');
  }
  if(generated&&typeof generated==='object')return String(generated.content??generated.text??'');
  return String(generated??'');
}
async function evaluateMotion(userText){
  if(!aiReady||!aiPipeline)throw new Error('Load the local AI referee first.');
  const context=`Current board: ${boardSummary()}\nConversation so far:\n${conversation.map(m=>`${m.role}: ${m.content}`).join('\n')}\nLatest player message: ${userText}`;
  // Pass chat messages, not a flattened prompt: this lets Qwen use its native Instruct chat template.
  const messages=[{role:'system',content:systemPrompt},{role:'user',content:context}];
  const options={max_new_tokens:384,temperature:0.1,do_sample:false,return_full_text:false};
  const first=await aiPipeline(messages,options);
  try{return extractJson(assistantText(first))}
  catch(firstError){
    console.warn('Local referee response was not valid JSON; retrying once with a stricter format instruction.',firstError);
    const retry=await aiPipeline([
      {role:'system',content:systemPrompt+' Strict output rule: return exactly one complete valid JSON object, with no prose, markdown, or code fences.'},
      {role:'user',content:`Evaluate this Motion. Follow the schema and board facts in the referee instructions. Return one complete JSON object now.\n${context}`}
    ],{...options,max_new_tokens:300});
    try{return extractJson(assistantText(retry))}
    catch(secondError){throw new Error(`The local referee could not produce a usable decision after two attempts. First response: ${firstError.message} Second response: ${secondError.message}`)}
  }
}
function validateProposal(p){if(!p||!['clarify','ready','reject'].includes(p.status))throw new Error('The referee response was not valid. Please try again.');if(p.status==='ready'){if(!Array.isArray(p.effects)||!p.effects.length)throw new Error('The referee did not provide an executable effect. Please clarify the Motion.');p.difficulty=Math.max(2,Math.min(20,Math.round(Number(p.difficulty)||10)));for(const e of p.effects){if(!['summon_piece','transform_piece','teleport_piece','remove_piece','set_movement'].includes(e.type))throw new Error(`Unsupported effect: ${e.type}`);if(e.square&&!/^[a-h][1-8]$/.test(e.square))throw new Error('Invalid square in the Motion.');if(e.from&&!/^[a-h][1-8]$/.test(e.from))throw new Error('Invalid source square.');if(e.to&&!/^[a-h][1-8]$/.test(e.to))throw new Error('Invalid destination square.');if(['summon_piece','transform_piece'].includes(e.type)&&!['q','r','b','n','p'].includes(e.piece))throw new Error('Invalid piece type.');if(e.type==='set_movement'&&!['bishop','rook','queen'].includes(e.mode))throw new Error('Unsupported movement mode.');}}return p}
async function submitMotion(){const text=$('motionInput').value.trim();if(!text||aiBusy||pendingProposal)return;if(!isMyTurn()){toast('Wait for your turn.');return}if(motionCharges[game.turn()]<1){toast('No Motion charges remaining.');return}aiBusy=true;$('submitMotionBtn').disabled=true;addChat(text,'player');conversation.push({role:'player',content:text});$('motionInput').value='';$('composeHint').textContent='Referee is evaluating…';
  try{const proposal=validateProposal(await evaluateMotion(text));if(proposal.status==='clarify'){const q=proposal.question||'Could you clarify exactly which pieces or squares this should affect?';addChat(q);conversation.push({role:'assistant',content:q});$('composeHint').textContent='Answer the referee to continue.'}
    else if(proposal.status==='reject'){const why=proposal.failure||proposal.interpretation||'That effect cannot currently be represented.';addChat(why);conversation.push({role:'assistant',content:why});$('composeHint').textContent='Try a different Motion.'}
    else{pendingProposal=proposal;conversation.push({role:'assistant',content:proposal.interpretation});showProposal(proposal)}
  }catch(err){console.error(err);addChat(`I couldn't complete that evaluation: ${err.message}`);$('composeHint').textContent='You can edit your idea and try again.'}
  finally{aiBusy=false;$('submitMotionBtn').disabled=!aiReady||!!pendingProposal}
}
function showProposal(p){$('evalTitle').textContent=p.title||'Proposed Motion';$('difficultyPill').textContent=p.difficulty+'+';$('evalDescription').textContent=p.interpretation||'The referee has interpreted your Motion.';$('effectSummary').textContent=p.effects.map(e=>JSON.stringify(e)).join('\n');$('evaluationPanel').classList.remove('hidden');$('composeHint').textContent='Review the proposal, then confirm or cancel.'}
function applyEffects(p){const applied=[];for(const e of p.effects){if(e.type==='summon_piece'){if(game.get(e.square))throw new Error(`Cannot summon onto occupied square ${e.square}.`);if(!game.put({type:e.piece,color:e.color||game.turn()},e.square))throw new Error('Could not summon that piece.');applied.push(e)}else if(e.type==='transform_piece'){const old=game.get(e.square);if(!old)throw new Error(`No piece exists on ${e.square}.`);if(old.type==='k')throw new Error('The king cannot be transformed by an ordinary Motion.');game.remove(e.square);game.put({type:e.piece,color:old.color},e.square);applied.push(e)}else if(e.type==='teleport_piece'){const old=game.get(e.from);if(!old)throw new Error(`No piece exists on ${e.from}.`);if(old.type==='k')throw new Error('The king cannot be teleported by an ordinary Motion.');if(game.get(e.to))throw new Error(`Destination ${e.to} is occupied.`);game.remove(e.from);game.put(old,e.to);if(customMovement[e.from]){customMovement[e.to]=customMovement[e.from];delete customMovement[e.from]}applied.push(e)}else if(e.type==='remove_piece'){const old=game.get(e.square);if(!old)throw new Error(`No piece exists on ${e.square}.`);if(old.type==='k')throw new Error('The king cannot be removed by an ordinary Motion.');game.remove(e.square);delete customMovement[e.square];applied.push(e)}else if(e.type==='set_movement'){const old=game.get(e.square);if(!old)throw new Error(`No piece exists on ${e.square}.`);if(old.type==='k')throw new Error('The king cannot receive this ordinary movement effect.');const durationText=String(e.duration||'2 turns').toLowerCase();const permanent=/permanent|forever|indefinite|rest of the game/.test(durationText);const turns=Math.max(1,parseInt(durationText,10)||2);const expiresAtMove=permanent?null:moveCount+turns;customMovement[e.square]={mode:e.mode,owner:old.color,expiresAtMove};activeEffects.push({type:e.type,title:`${old.color==='w'?'White':'Black'} ${old.type.toUpperCase()} gains ${e.mode} movement`,description:`${e.square} · ${permanent?'Permanent':`${turns} turns`}`,duration:permanent?'Permanent':`${turns} turns`,expiresAtMove});applied.push(e)}}
  return applied}
function rollD20(){const a=new Uint32Array(1);crypto.getRandomValues(a);return (a[0]%20)+1}
async function confirmAndRoll(){if(!pendingProposal)return;const p=pendingProposal;$('confirmEvalBtn').disabled=true;$('diceFace').classList.add('rolling');$('diceResult').textContent=`Rolling for ${p.difficulty}+…`;await new Promise(r=>setTimeout(r,850));const roll=rollD20();$('diceFace').classList.remove('rolling');$('diceFace').textContent=roll;const success=roll>=p.difficulty;
  if(success){const beforeFen=game.fen(),beforeCustom={...customMovement},beforeEffects=[...activeEffects];try{applyEffects(p);$('diceResult').textContent=`${roll} — SUCCESS. Motion applied.`;$('moveStatus').textContent='Motion succeeded! The board has changed.';activeEffects.push({type:'motion',title:p.title||'Motion',description:p.interpretation,duration:'As described'});addChat(`Success! The Motion took effect (${roll} against ${p.difficulty}+).`)}catch(err){game.load(beforeFen);customMovement=beforeCustom;activeEffects=beforeEffects;$('diceResult').textContent=`${roll} — effect could not be applied.`;addChat(`The roll succeeded, but the effect could not be applied: ${err.message}`);toast('Effect validation failed; the board was restored.')}}
  else{$('diceResult').textContent=`${roll} — FAILED. Required ${p.difficulty}+.`;$('moveStatus').textContent='Motion failed. Your turn is lost.';addChat(`The Motion failed (${roll}; ${p.difficulty}+ required). Your turn is lost.`)}
  if(mode==='online'&&socket&&roomCode)socket.emit('game:event',{code:roomCode,event:{type:'motion-result',message:success?`Opponent's Motion succeeded (${roll} vs ${p.difficulty}+).`:`Opponent's Motion failed (${roll}; ${p.difficulty}+ required).`}});motionCharges[game.turn()]=Math.max(0,motionCharges[game.turn()]-1);$('selfMotionCount').textContent=`Motions: ${motionCharges[localColor]}`;pendingProposal=null;$('evaluationPanel').classList.add('hidden');$('submitMotionBtn').disabled=!aiReady;$('confirmEvalBtn').disabled=false;advanceCustomTurn();moveCount++;expireEffects();renderBoard();renderEffects();checkGameEnd();syncState();if(mode==='bot'&&game.turn()==='b'&&!gameOver)setTimeout(botMove,650);
}
function syncState(){if(mode!=='online'||!socket||!roomCode)return;socket.emit('game:state',{code:roomCode,state:{fen:game.fen(),moveCount,activeEffects,motionCharges,lastMove,customMovement}})}
function receiveState(s){if(!s?.fen)return;try{game.load(s.fen);moveCount=s.moveCount||1;activeEffects=s.activeEffects||[];motionCharges=s.motionCharges||{w:1,b:1};lastMove=s.lastMove||null;customMovement=s.customMovement||{};renderBoard();renderEffects()}catch(e){console.warn('Could not sync received state',e)}}
function openRoomModal(join=false){$('modal').classList.remove('hidden');$('roomCodeWrap').classList.toggle('hidden',!join);$('modalTitle').textContent=join?'Join a room':'Create a room';$('modalDescription').textContent=join?'Enter the room code your friend shared.':'Create a private room and share its code with a friend.';$('joinRoomBtn').textContent=join?'Join room':'Create room';$('switchRoomModeBtn').textContent=join?'Create a room instead':'Join a room instead';$('roomFeedback').textContent='';$('modal').dataset.join=join?'1':'0'}
function setupSocket(){if(!socket)socket=io();socket.on('room:update',room=>{opponentConnected=room.players.length>=2;$('opponentStatus').textContent=opponentConnected?'Connected':'Waiting for opponent';if(room.state&&mode==='online'&&game.history().length===0)receiveState(room.state)});socket.on('game:state',receiveState);socket.on('opponent:disconnected',()=>{$('opponentStatus').textContent='Opponent disconnected';toast('Your opponent disconnected.')});socket.on('game:event',event=>{if(event?.type==='motion-result')addChat(event.message)})}
function createOrJoinRoom(){setupSocket();const name=$('playerName').value.trim()||'Guest Player';const join=$('modal').dataset.join==='1';const payload=join?{code:$('roomCode').value.trim().toUpperCase(),name}:{name};socket.emit(join?'room:join':'room:create',payload,result=>{if(!result?.ok){$('roomFeedback').textContent=result?.error||'Could not connect to room.';return}roomCode=result.room.code;roomPlayerColor=result.color;opponentConnected=result.room.players.length>=2;$('modal').classList.add('hidden');startGame('online');$('connectionBadge').innerHTML='<i style="background:#c8f36a"></i> Online · '+roomCode;toast(join?'Joined private match.':'Room created: '+roomCode);if(!join){$('moveStatus').textContent=`Share room code ${roomCode} with your opponent.`}if(result.room.state)receiveState(result.room.state)})}
$('guestBotBtn').addEventListener('click',()=>startGame('bot'));$('createRoomBtn').addEventListener('click',()=>openRoomModal(false));$('joinRoomHomeBtn').addEventListener('click',()=>openRoomModal(true));$('backBtn').addEventListener('click',showHome);$('newGameBtn').addEventListener('click',()=>startGame(mode));$('resignBtn').addEventListener('click',()=>{if(confirm('Resign this match?')){gameOver=true;$('moveStatus').textContent='You resigned.';toast('Match resigned.')}});$('loadAiBtn').addEventListener('click',loadLocalAI);$('submitMotionBtn').addEventListener('click',submitMotion);$('motionInput').addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey){e.preventDefault();submitMotion()}});$('confirmEvalBtn').addEventListener('click',confirmAndRoll);$('cancelEvalBtn').addEventListener('click',()=>{pendingProposal=null;$('evaluationPanel').classList.add('hidden');$('submitMotionBtn').disabled=!aiReady;$('composeHint').textContent='Motion cancelled. You can revise it.'});$('themeBtn').addEventListener('click',()=>document.body.classList.toggle('light-theme'));$('closeModalBtn').addEventListener('click',()=>$('modal').classList.add('hidden'));$('switchRoomModeBtn').addEventListener('click',()=>openRoomModal($('modal').dataset.join!=='1'));$('joinRoomBtn').addEventListener('click',createOrJoinRoom);$('modal').addEventListener('click',e=>{if(e.target===$('modal'))$('modal').classList.add('hidden')});
renderBoard();
