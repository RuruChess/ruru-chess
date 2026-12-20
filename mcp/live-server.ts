/** Test-only MCP bridge. Activated only in an explicitly isolated temporary home. */
import { descriptions } from './tool-descriptions.ts';
import crypto from 'node:crypto';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { McpServer, createMcpHandler } from '@modelcontextprotocol/server';
import { toNodeHandler } from '@modelcontextprotocol/node';
import { z } from 'zod';
import { validFenSyntax } from './fen-syntax.ts';
import { gameRows, type SearchArgs } from './search.ts';
import { runSearchWorker } from './search-runner.ts';
import { openReadSnapshot } from './read-snapshot.ts';
import { TestKibitzers } from './kibitzers.ts';
import { makePlayConfig, setManualSide, type PlayConfig } from './play-config.ts';
import { isolatedTablebaseDir } from './tablebase.ts';
import { likelyEngineLoss } from './outcome-policy.ts';
import { waitForBackgroundIndex } from './wait-for-index.ts';
import type { Router } from '../src/server/http.ts';
import { probeEngine, type AnalysisManager } from '../src/server/analysis.ts';
import type { Library } from '../src/server/library.ts';
import { GameDatabase } from '../src/server/db/store.ts';
import { importAny, listArchive } from '../src/server/db/importer.ts';
import { decodeGame } from '../src/core/codec.ts';
import { START_FEN } from '../src/core/chess.ts';
import { writeGame, parseGames } from '../src/core/pgn.ts';
import { searchKey, safeFileName } from '../src/server/text.ts';
import { myGamesOf, type registerMyGames } from '../src/server/mygames.ts';

type Session = { id:string; white:string; black:string; event:string; gameUri:string|null; active:boolean; last:number; mode:string; busy:string|null; playing:boolean; dbId:string|null; viewKey:string|null; bridgeId:string };
type StagedImport = {status:'running'|'done'|'error';dbId:string|null;added:number;skipped:number;error:string|null;abort:AbortController};
type Pending = { resolve:(x:any)=>void; reject:(e:Error)=>void; sid:string; timer:NodeJS.Timeout };
export function registerTestMcp(router:Router, analysis:AnalysisManager, defaultEngine:()=>string, lib:Library, invalidateViews:(dbId:string)=>void, myGames:ReturnType<typeof registerMyGames>) {
 const home=fs.realpathSync(os.homedir());
 const temp=fs.realpathSync(os.tmpdir());
 if (!home.startsWith(temp + path.sep) || !fs.existsSync(path.join(home,'.ruru-mcp-isolated-test'))) throw new Error('MCP test requires a marked isolated temporary home');
 const token=crypto.randomBytes(32).toString('hex');
 const tokenFile=path.join(home,'.ruru-mcp-test-token');
 fs.writeFileSync(tokenFile,token,{mode:0o600,flag:'wx'});
 const sessions=new Map<string,Session>();
 const pending=new Map<string,Pending>();
 const importJobs=new Map<string,string>();
 const stagedImports=new Map<string,StagedImport>();
 const selectedDbs=new Map<string,string>();
 const searchVersions=new Map<string,number>();
 const searchFilters=new Map<string,{dbId:string;ids:number[];filterSet:unknown;exportable:boolean;args:SearchArgs;activeFilterName:string|null}>();
 const playConfigs=new Map<string,PlayConfig>();
 const kibitzers=new TestKibitzers(lib,analysis,defaultEngine);
 const previousJob=lib.onJob;
 lib.onJob=(job)=>{previousJob(job);if(job.kind==='import'&&job.status!=='running'&&[...importJobs.values()].includes(job.id))invalidateViews(job.dbId);};
 const previousUpdate=analysis.onUpdate;
 analysis.onUpdate=(sid,u)=>{previousUpdate(sid,u);kibitzers.onUpdate(sid,u);};
 router.get('/api/mcp-test/status',()=>({enabled:true}));
 router.post('/api/mcp-test/heartbeat',req=>{
  const b=req.body; if(!b || typeof b.id!=='string' || b.id.length>200) throw new Error('Invalid session');
  const old=sessions.get(b.id);const play=playConfigs.get(b.id);
  if(old?.playing&&!b.playing&&play?.status==='running')play.status=b.result&&b.result!=='*'?'over':'paused';
  sessions.set(b.id,{id:b.id,white:String(b.white??'?'),black:String(b.black??'?'),event:String(b.event??'?'),gameUri:typeof b.gameUri==='string'?b.gameUri:null,active:b.active===true,last:Date.now(),mode:old?.mode??'library',busy:typeof b.busy==='string'?b.busy:null,playing:b.playing===true,dbId:selectedDbs.get(b.id)??(typeof b.dbId==='string'?b.dbId:null),viewKey:typeof b.viewKey==='string'?b.viewKey:null,bridgeId:typeof b.bridgeId==='string'?b.bridgeId:''});
  if(b.busy && kibitzers.isRunning(b.id))void kibitzers.stop(b.id);
  return {ok:true};
 });
 router.post('/api/mcp-test/reply',req=>{const b=req.body;const p=pending.get(b?.id);if(!p||p.sid!==b?.sid)return {ok:false};clearTimeout(p.timer);pending.delete(b.id);if(b.error)p.reject(new Error(String(b.error)));else p.resolve(b.result);return {ok:true};});
 const reap=setInterval(()=>{
  const cutoff=Date.now()-5000;
  for(const [id,s] of sessions){if(s.last>=cutoff)continue;sessions.delete(id);searchVersions.delete(id);selectedDbs.delete(id);importJobs.delete(id);stagedImports.get(id)?.abort.abort();stagedImports.delete(id);searchFilters.delete(id);const cfg=playConfigs.get(id);if(cfg?.scope)void analysis.closePlayScope(cfg.scope);playConfigs.delete(id);kibitzers.close(id);}
 },2000);reap.unref();
 const valid=()=>[...sessions.values()].filter(s=>Date.now()-s.last<5000);
 function select(id?:string) {const list=valid();const s=id?list.find(x=>x.id===id):(list.length===1?list[0]:undefined);if(!s)throw new Error('Ruru session unavailable; pass a valid sessionId');return s;}
 function command(sid:string,method:string,args:unknown={}) {const job=lib.jobs.get(importJobs.get(sid)??'');if((job?.status==='running'||stagedImports.get(sid)?.status==='running')&&method!=='get_position'&&method!=='valid_moves'&&method!=='render_diagram_svg')return Promise.reject(new Error('Ruru window busy: import'));return new Promise<any>((resolve,reject)=>{const id=crypto.randomUUID();const timer=setTimeout(()=>{pending.delete(id);reject(new Error('Ruru window did not respond'));},2500);pending.set(id,{resolve,reject,sid,timer});router.broadcast('mcp-test-command',{id,sid,method,args});});}
 function validateNewLocation(location:string):string {
  if(!path.isAbsolute(location))throw new Error('path must be absolute.');const dir=path.resolve(location),parent=fs.realpathSync(path.dirname(dir));
  if(parent!==home&&!parent.startsWith(home+path.sep))throw new Error('Path outside isolated home');
  if(fs.existsSync(dir)){const real=fs.realpathSync(dir);if(!real.startsWith(home+path.sep)||!fs.statSync(real).isDirectory())throw new Error('Invalid isolated directory');if(fs.readdirSync(real).length)throw new Error('This folder is not empty. Pick an absent or empty one.');}
  return dir;
 }
 function createIsolatedDatabase(location:string,title:string){const dir=validateNewLocation(location);let created=false;if(!fs.existsSync(dir)){fs.mkdirSync(dir,{mode:0o700});created=true;}
  try{const entry=lib.create(title,path.join(dir,safeFileName(title)+'.kbdb'));return {entry,dir,created};}catch(e){if(created){try{fs.rmdirSync(dir);}catch{}}throw e;}
 }
 async function waitForBridge(id:string,previous:string):Promise<void>{
  const deadline=Date.now()+2200;while(Date.now()<deadline){const current=sessions.get(id);if(current&&current.bridgeId&&current.bridgeId!==previous)return;await new Promise(r=>setTimeout(r,25));}
  throw new Error('Ruru window did not re-register after game change');
 }
 const sid={sessionId:z.string().optional()};
 function nextSearchVersion(id:string):number {const n=(searchVersions.get(id)??0)+1;searchVersions.set(id,n);return n;}
 async function waitPlaying(id:string,wanted:boolean):Promise<void>{const deadline=Date.now()+2200;while(Date.now()<deadline){if(sessions.get(id)?.playing===wanted)return;await new Promise(r=>setTimeout(r,25));}throw new Error('Ruru play state did not update');}
 async function start(s:Session) {await command(s.id,'guard',{operation:'analysis'});const pos=await command(s.id,'get_position',{});await command(s.id,'guard',{operation:'analysis'});await kibitzers.start(s.id,pos.fen);try{await command(s.id,'guard',{operation:'analysis'});}catch(e){await kibitzers.stop(s.id);throw e;}}
 async function engineAction<T>(s:Session,fn:(fen:string)=>Promise<T>|T):Promise<T>{await command(s.id,'guard',{operation:'analysis'});const pos=await command(s.id,'get_position',{});await command(s.id,'guard',{operation:'analysis'});const result=await fn(pos.fen);try{await command(s.id,'guard',{operation:'analysis'});}catch(e){await kibitzers.stop(s.id);throw e;}return result;}

 function factory(){
  const server=new McpServer({name:'ruru-chess-test',version:'0.2.0'});
  function tool(name:string,schema:any,fn:(a:any)=>unknown|Promise<unknown>){server.registerTool(name,{description:descriptions[name],inputSchema:schema},async(a:any)=>{try{return {content:[{type:'text' as const,text:JSON.stringify(await fn(a))}]};}catch(e){return {isError:true,content:[{type:'text' as const,text:JSON.stringify({error:(e as Error).message})}]};}});}
  tool('list_engines',z.object({includeOptions:z.boolean().optional()}).strict(),async a=>{
   const rows=[];
   for(const e of lib.settings.engines){
    const base={key:e.id,name:e.name,uciName:e.name,defaultParams:Object.fromEntries(Object.entries(e.options??{}).map(([k,v])=>[k,String(v)]))};
    if(!a.includeOptions){rows.push(base);continue;}
    const identity=await probeEngine(e.path,e.args??[]);
    rows.push({...base,uciName:identity.name,options:identity.options.map(o=>({name:o.name,type:o.type,default:o.default??null,min:o.min??null,max:o.max??null,vars:o.vars??null}))});
   }
   return rows;
  });
  tool('list_opening_books',z.object({}),()=>{
   const file=lib.settings.bookPath;if(!file)return [];
   let available=false,entries:number|null=null;
   try{const real=fs.realpathSync(file);if(real.startsWith(home+path.sep)){const stat=fs.statSync(real);available=stat.isFile()&&stat.size%16===0;if(available)entries=stat.size/16;}}catch{}
   return [{key:'ruru-default-book',name:path.basename(file),format:'polyglot',isDefault:true,available,entries}];
  });
  tool('create_database',z.object({path:z.string().min(1).max(4096),title:z.string().min(1).max(200)}).strict(),a=>{const made=createIsolatedDatabase(a.path,a.title);return {id:made.entry.id,title:made.entry.name,path:made.dir};});
  tool('list_sync_sources',z.object({}),()=>{
   const config=myGamesOf(lib.settings.myGames),target=lib.entries.find(e=>e.kind==='mygames'),state=myGames.sources();if(!config)return [];
   let available=false;if(target)try{available=fs.realpathSync(target.file).startsWith(home+path.sep);}catch{}
   return (['lichess','chesscom'] as const).filter(k=>config[k]).map(k=>{const record=state.records[k];return {key:`ruru:${k}`,kind:k,id:config[k],targetDatabaseId:target?.id??null,targetAvailable:available,autoSync:state.autoSync,state:state.running&&(!state.activeSource||state.activeSource===k)?'syncing':'idle',lastCheckedAt:record?.at?new Date(record.at).toISOString():null,lastAddedCount:record?.added??0,lastUpdatedCount:0,lastMissingCount:0,lastError:record?.error??null};});
  });
  tool('sync_source',z.object({key:z.string().max(512)}).strict(),a=>{
   const m=/^ruru:(lichess|chesscom)$/.exec(a.key);if(!m)throw new Error('Unknown sync source');
   const target=lib.entries.find(e=>e.kind==='mygames');if(!target||!fs.realpathSync(target.file).startsWith(home+path.sep))throw new Error('Target outside isolated home');
   myGames.startSource(m[1] as 'lichess'|'chesscom');return {status:'started'};
  });
  server.registerTool('render_diagram_svg',{description:descriptions.render_diagram_svg,inputSchema:z.object({fen:z.string().max(4096),flip:z.boolean().optional()}).strict()},async a=>{
   try{if(!validFenSyntax(a.fen))throw new Error('Invalid FEN');const s=valid()[0];if(!s)throw new Error('A Ruru test window is required');const image=await command(s.id,'render_diagram_svg',a);return {content:[{type:'image' as const,mimeType:'image/png',data:String(image.data)}]};}
   catch(e){return {isError:true,content:[{type:'text' as const,text:JSON.stringify({error:(e as Error).message})}]};}
  });
  tool('list_databases',z.object({}),()=>lib.entries.map(e=>{
   let available=false;try{available=fs.realpathSync(e.file).startsWith(home+path.sep);}catch{}
   return {id:e.id,title:e.name,category:null,role:null,available};
  }));
  tool('get_database_info',z.object({...sid,dbId:z.string().optional()}).strict(),a=>{
   const s=select(a.sessionId);const id=a.dbId??s.dbId;if(!id)throw new Error('No database selected');
   const e=lib.find(id);let available=false;try{available=fs.realpathSync(e.file).startsWith(home+path.sep);}catch{}
   const status=available?lib.inspectOpen(id):{open:false,gameCount:null};
   return {id:e.id,title:e.name,category:null,role:null,available,...status};
  });
  function readDb<T>(id:string,fn:(db:GameDatabase)=>T):T {
   const file=fs.realpathSync(lib.find(id).file);if(!file.startsWith(home+path.sep))throw new Error('Database outside isolated home');
   const snapshot=openReadSnapshot(file);try{const result=fn(snapshot.db);snapshot.verify();return result;}finally{snapshot.close();}
  }
  const enginePlayer=z.object({engine:z.string().min(1).max(512),params:z.record(z.string(),z.string()).optional(),useBook:z.boolean().optional(),book:z.string().optional(),useTablebases:z.boolean().optional(),resigns:z.boolean().optional()}).strict();
  tool('setup_game',z.object({...sid,white:z.union([z.literal('manual'),enginePlayer]),black:z.union([z.literal('manual'),enginePlayer]),timeSeconds:z.number().optional(),incrementSeconds:z.number().optional(),whiteTimeSeconds:z.number().optional(),whiteIncrementSeconds:z.number().optional(),blackTimeSeconds:z.number().optional(),blackIncrementSeconds:z.number().optional(),moveTimeSeconds:z.number().positive().max(3600).optional(),variant:z.enum(['standard','chess960']).optional(),startPosition:z.number().int().min(0).max(959).optional(),startMoves:z.array(z.string()).max(200).optional(),randomColor:z.boolean().optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'setup_game'});if(s.mode!=='play')throw new Error('setup_game requires play mode');const cfg=makePlayConfig(lib,a);const old=playConfigs.get(s.id);if(old?.scope)await analysis.closePlayScope(old.scope);cfg.scope=crypto.randomUUID();const pos=await command(s.id,'get_position',{allMoves:true});playConfigs.set(s.id,cfg);return {atStart:pos.ply===0&&pos.mainlineLength===0};
  });
  tool('start_game',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||s.mode!=='play'||cfg.status==='running'||cfg.status==='over')throw new Error('Game is not ready to start');await command(s.id,'guard',{operation:'start_game'});
   const resume=cfg.status==='paused';await command(s.id,'start_play',{config:cfg,resume});try{await waitPlaying(s.id,true);}catch(e){try{await command(s.id,'stop_play');}catch{}throw e;}cfg.status='running';return {ok:true};
  });
  tool('stop_game',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||cfg.status!=='running')throw new Error('Game is not running');await command(s.id,'stop_play');await waitPlaying(s.id,false);cfg.status='paused';if(cfg.scope)await analysis.closePlayScope(cfg.scope);return {ok:true};
  });
  tool('resign',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||cfg.status!=='running')throw new Error('Game is not running');if(cfg.manual==='none')throw new Error('No manual player can resign');await command(s.id,'resign_play');await waitPlaying(s.id,false);cfg.status='over';if(cfg.scope)await analysis.closePlayScope(cfg.scope);return {ok:true};
  });
  tool('offer_draw',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||cfg.status!=='running')throw new Error('Game is not running');await command(s.id,'play_guard');
   if(cfg.manual==='both'){cfg.drawOffered=true;return true;}
   if(cfg.manual==='none')return false;
   const engineColor=cfg.manual==='white'?'black':'white',engine=engineColor==='white'?cfg.whiteEngine:cfg.blackEngine;
   if(!engine?.useTablebases)return false;
   const before=await command(s.id,'get_position',{}),scope=crypto.randomUUID();let line;
   try{const update=await analysis.evaluate(engine.engineId,before.fen,{depth:10},{SyzygyPath:isolatedTablebaseDir(lib)},false,1,undefined,undefined,scope);line=update.lines[0];}
   finally{await analysis.closePlayScope(scope,undefined,false);}
   await command(s.id,'play_guard');const after=await command(s.id,'get_position',{});if(after.fen!==before.fen||cfg.status!=='running')throw new Error('Position changed during draw evaluation');
   if(!likelyEngineLoss(line,engineColor))return false;
   await command(s.id,'draw_play');await waitPlaying(s.id,false);cfg.status='over';if(cfg.scope)await analysis.closePlayScope(cfg.scope);return true;
  });
  tool('accept_draw',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||cfg.status!=='running'||!cfg.drawOffered)throw new Error('No draw offer is available');
   await command(s.id,'draw_play');await waitPlaying(s.id,false);cfg.status='over';cfg.drawOffered=false;if(cfg.scope)await analysis.closePlayScope(cfg.scope);return {ok:true};
  });
  tool('play_moves',z.object({...sid,moves:z.array(z.string().max(32)).max(1000),mode:z.literal('sameWindow').optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'play_moves'});if(kibitzers.isRunning(s.id))throw new Error('Stop kibitzers before starting a game');
   let cfg=playConfigs.get(s.id);if(!cfg){const e=defaultEngine()||lib.settings.engines[0]?.id;if(!e)throw new Error('No default engine');cfg=makePlayConfig(lib,{white:'manual',black:{engine:e,useBook:false,resigns:false},timeSeconds:0,moveTimeSeconds:1});cfg.scope=crypto.randomUUID();}
   if(cfg.status==='running')throw new Error('Stop the game first');const before=s.bridgeId,changesSource=Boolean(s.gameUri);const dealt=await command(s.id,'deal_line',{moves:a.moves});if(changesSource)await waitForBridge(s.id,before);
   if(cfg.manual==='white'||cfg.manual==='black')setManualSide(cfg,dealt.turn);cfg.status=dealt.status==='ongoing'?'configured':'over';playConfigs.set(s.id,cfg);const current=sessions.get(s.id);if(current){current.mode='play';current.gameUri=null;}
   if(dealt.status!=='ongoing')return {ok:true,gameOver:true};
   await command(s.id,'start_play',{config:cfg,resume:false});try{await waitPlaying(s.id,true);}catch(e){try{await command(s.id,'stop_play');}catch{}throw e;}cfg.status='running';return {ok:true};
  });
  tool('update_player',z.object({...sid,side:z.enum(['w','b']),engine:z.string().optional(),params:z.record(z.string(),z.string()).optional()}).strict(),async a=>{
   const s=select(a.sessionId),cfg=playConfigs.get(s.id);if(!cfg||!['paused','over'].includes(cfg.status))throw new Error('Game must be paused or over');await command(s.id,'guard',{operation:'update_player'});
   if(cfg.manual==='both'||(cfg.manual==='white'&&a.side==='w')||(cfg.manual==='black'&&a.side==='b'))throw new Error('The manual player cannot be replaced in this test');
   const oldSide=(a.side==='w'?cfg.whiteEngine:cfg.blackEngine)??{engineId:cfg.engineId,level:cfg.level,elo:cfg.elo};const current=lib.settings.engines.find(e=>e.id===oldSide.engineId);if(!current)throw new Error('Unknown engine');
   const changingEngine=Boolean(a.engine&&a.engine!==current.id&&a.engine!==current.name);
   const params:Record<string,string>=changingEngine?{}:{'Skill Level':String(oldSide.level),...(oldSide.elo!==undefined?{UCI_Elo:String(oldSide.elo)}:{})};Object.assign(params,a.params??{});
   if(params.UCI_LimitStrength==='false')delete params.UCI_Elo;
   const candidate={engine:a.engine??current.id,params,useBook:changingEngine?false:(oldSide as {useBook?:boolean}).useBook??false,useTablebases:changingEngine?false:(oldSide as {useTablebases?:boolean}).useTablebases??false,resigns:changingEngine?false:(oldSide as {resigns?:boolean}).resigns??false};const temp=makePlayConfig(lib,{white:a.side==='w'?candidate:'manual',black:a.side==='b'?candidate:'manual',timeSeconds:0,moveTimeSeconds:1});const next=a.side==='w'?temp.whiteEngine:temp.blackEngine;
   if(!next)throw new Error('Engine configuration unavailable');if(a.side==='w')cfg.whiteEngine=next;else cfg.blackEngine=next;
   if(cfg.manual!=='none'){cfg.engineId=next.engineId;cfg.level=next.level;cfg.elo=next.elo;}return {ok:true,keptTags:true};
  });
  tool('new_game',z.object(sid).strict(),async a=>{
   const s=select(a.sessionId);const before=s.bridgeId;const changesSource=Boolean(s.gameUri);const cfg=playConfigs.get(s.id);if(s.mode==='play'&&cfg?.status==='running')throw new Error('Stop the game first');if(s.mode==='play'&&cfg?.randomColor)setManualSide(cfg,Math.random()<0.5?'white':'black');const result=s.mode==='play'&&cfg?await command(s.id,'deal_play',{fen:cfg.startFen,moves:cfg.startMoves}):await command(s.id,'new_game',{});if(cfg)cfg.status='configured';if(changesSource)await waitForBridge(s.id,before);const current=sessions.get(s.id);if(current)current.gameUri=null;if(kibitzers.isRunning(s.id))await start(s);return result;
  });
  tool('set_fen',z.object({...sid,fen:z.string().max(4096)}).strict(),async a=>{
   const s=select(a.sessionId);if(!validFenSyntax(a.fen))throw new Error('Invalid FEN');const before=s.bridgeId;const changesSource=Boolean(s.gameUri);const result=await command(s.id,'set_fen',a);if(changesSource)await waitForBridge(s.id,before);const cfg=playConfigs.get(s.id);if(cfg)cfg.status='configured';const current=sessions.get(s.id);if(current)current.gameUri=null;if(kibitzers.isRunning(s.id))await start(s);return result;
  });
  tool('open_game',z.object({...sid,uri:z.string().max(4096),reveal:z.boolean().optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'open_game'});
   let pgn:string,source:{dbId:string;gameId:number}|null=null;
   const m=/^db:\/\/([^/]+)\/([1-9]\d*)$/.exec(a.uri);
   if(m){const gameId=Number(m[2]);if(!Number.isSafeInteger(gameId))throw new Error('Invalid game ID');
    pgn=readDb(m[1],db=>{const g=db.getGame(gameId);if(!g)throw new Error('Game not found');const game=decodeGame(g.tokens,g.comments,g.fen??START_FEN);game.headers={...game.headers,...g.headers};return writeGame(game,{maxLine:0});});source={dbId:m[1],gameId};
   }else{
    let file:string;try{const u=new URL(a.uri);if(u.protocol!=='file:'||u.host)throw new Error();file=fs.realpathSync(fileURLToPath(u));}catch{throw new Error('Invalid game URI');}
    if(!file.startsWith(home+path.sep)||!fs.statSync(file).isFile()||!file.toLowerCase().endsWith('.pgn'))throw new Error('Game file outside isolated home or unsupported');
    if(fs.statSync(file).size>4*1024*1024)throw new Error('PGN file too large');pgn=fs.readFileSync(file,'utf8');const parsed=parseGames(pgn);if(parsed.length!==1||parsed[0].error)throw new Error('File must contain one valid game');
   }
   const before=s.bridgeId,changesSource=(source?a.uri:null)!==s.gameUri;const result=await command(s.id,'open_game',{pgn,source});if(changesSource)await waitForBridge(s.id,before);const current=sessions.get(s.id);if(current){current.dbId=source?.dbId??null;current.gameUri=source?a.uri:null;}if(source)selectedDbs.set(s.id,source.dbId);else selectedDbs.delete(s.id);nextSearchVersion(s.id);searchFilters.delete(s.id);if(kibitzers.isRunning(s.id))await start(s);return result;
  });
  tool('import_file',z.object({...sid,uri:z.string().max(4096),dbId:z.string().optional(),newDatabase:z.object({path:z.string().min(1).max(4096),title:z.string().min(1).max(200)}).strict().optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'import'});if(a.dbId&&a.newDatabase)throw new Error('Choose one import target');
   let file:string;try{const u=new URL(a.uri);if(u.protocol!=='file:'||u.host)throw new Error();file=fs.realpathSync(fileURLToPath(u));}catch{throw new Error('Invalid local file URI');}
   if(!file.startsWith(home+path.sep)||!fs.statSync(file).isFile())throw new Error('Import file outside isolated home');
   if(!/\.(?:pgn|cbh|si4|si5|zip|7z)$/i.test(file))throw new Error('Unsupported import format in the isolated test');
   const stem=path.basename(file,path.extname(file)).toLowerCase();let totalSize=0;for(const name of fs.readdirSync(path.dirname(file))){if(!name.toLowerCase().startsWith(stem+'.'))continue;const candidate=fs.realpathSync(path.join(path.dirname(file),name));if(!candidate.startsWith(home+path.sep))throw new Error('Companion file outside isolated home');const st=fs.statSync(candidate);if(st.isFile())totalSize+=st.size;}if(totalSize>64*1024*1024)throw new Error('Import files exceed isolated test limit');
   if(/\.(?:zip|7z)$/i.test(file)){
    const members=await listArchive(file);if(!members.length||members.length>1000)throw new Error('Archive member count outside isolated test limit');
    let expanded=0;for(const m of members){const normalized=m.name.replace(/\\/g,'/'),parts=normalized.split('/');if(normalized.startsWith('-')||normalized.startsWith('/')||/^[A-Za-z]:/.test(normalized)||parts.some(x=>x==='..')||/[\x00-\x1f]/.test(normalized)||!Number.isSafeInteger(m.size)||m.size<0||(/\.(?:pgn|si4|si5|sn4|sn5|sg4|sg5)$/i.test(normalized)&&m.size===0))throw new Error('Unsafe archive member');expanded+=m.size;if(!Number.isSafeInteger(expanded))throw new Error('Archive exceeds isolated test expansion limit');}
    if(expanded>64*1024*1024)throw new Error('Archive exceeds isolated test expansion limit');
   }
   if(a.newDatabase){
    const spec=a.newDatabase;validateNewLocation(spec.path);const stageDir=fs.mkdtempSync(path.join(home,'.mcp-import-'));const stage:StagedImport={status:'running',dbId:null,added:0,skipped:0,error:null,abort:new AbortController()};
    importJobs.delete(s.id);stagedImports.set(s.id,stage);
    void (async()=>{let stageDb:GameDatabase|null=null;let made:ReturnType<typeof createIsolatedDatabase>|null=null;
     try{
      const stageFile=path.join(stageDir,'staging.kbdb');stageDb=new GameDatabase(stageFile,{create:true});
      const progress=await importAny(file,stageDb,path.join(stageDir,'staging'),{skipIndex:true,signal:stage.abort.signal});
      if(progress.phase!=='done'||progress.games<1||progress.errors>0||stage.abort.signal.aborted)throw new Error('Import failed or contained no valid games');
      const games=Array.from(stageDb.allIds()).map(id=>{const g=stageDb!.getGame(id);if(!g)throw new Error('Staged game missing');return {headers:g.headers,tokens:g.tokens,comments:g.comments,fen:g.fen,flags:g.row.flags,plies:g.row.plies};});
      stageDb.close();stageDb=null;made=createIsolatedDatabase(spec.path,spec.title);const dst=lib.handle(made.entry.id).db;dst.db.exec('BEGIN');
      try{for(const g of games)dst.insertGame(g);dst.db.exec('COMMIT');}catch(e){dst.rollback();throw e;}
      lib.markChanged(made.entry.id);invalidateViews(made.entry.id);stage.dbId=made.entry.id;stage.added=games.length;stage.skipped=progress.skipped;stage.status='done';
     }catch(e){if(made){try{lib.remove(made.entry.id,true);}catch{}if(made.created){try{fs.rmdirSync(made.dir);}catch{}}}stage.status='error';stage.error=(e as Error).message;}
     finally{try{stageDb?.close();}catch{}try{fs.rmSync(stageDir,{recursive:true,force:true});}catch{}}
    })();
    return {status:'started'};
   }
   const target=a.dbId??s.dbId;if(!target)throw new Error('No target database selected');const targetFile=fs.realpathSync(lib.find(target).file);if(!targetFile.startsWith(home+path.sep))throw new Error('Target outside isolated home');
   const deadline=Date.now()+15000;
   for(;;){await waitForBackgroundIndex(()=>lib.busy(target),{timeoutMs:Math.max(0,deadline-Date.now())});await command(s.id,'guard',{operation:'import'});if(!lib.busy(target))break;if(Date.now()>=deadline)throw new Error('Target database index is still running');}
   stagedImports.delete(s.id);const job=lib.importInto(target,file);importJobs.set(s.id,job.id);return {status:'started',dbId:target,jobId:job.id};
  });
  tool('copy_games',z.object({...sid,dbId:z.string().max(512),uris:z.array(z.string().max(4096)).max(1000)}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'copy'});if(s.mode!=='library')throw new Error('copy_games works only in library mode');
   if(!s.dbId)throw new Error('No source database selected');if(a.dbId===s.dbId)throw new Error('Source and target must differ');
   const targetFile=fs.realpathSync(lib.find(a.dbId).file);if(!targetFile.startsWith(home+path.sep))throw new Error('Target outside isolated home');
   const ids=a.uris.map((uri:string)=>{const m=/^db:\/\/([^/]+)\/([1-9]\d*)$/.exec(uri);if(!m||m[1]!==s.dbId)throw new Error('Invalid source game URI');const n=Number(m[2]);if(!Number.isSafeInteger(n))throw new Error('Invalid game ID');return n;});
   const games=readDb(s.dbId,db=>ids.map((id:number)=>{const g=db.getGame(id);if(!g)throw new Error('Source game not found');return {headers:g.headers,tokens:g.tokens,comments:g.comments,fen:g.fen,flags:g.row.flags&0xff,plies:g.row.plies};}));
   const dst=lib.handle(a.dbId).db;const copied:number[]=[];dst.db.exec('BEGIN');try{for(const g of games)copied.push(dst.insertGame(g));dst.db.exec('COMMIT');}catch(e){dst.rollback();throw e;}
   if(copied.length){lib.markChanged(a.dbId);invalidateViews(a.dbId);}return {copied:copied.length,uris:copied.map(id=>`db://${a.dbId}/${id}`)};
  });
  async function searchInWorker(id:string,args:SearchArgs){const file=fs.realpathSync(lib.find(id).file);if(!file.startsWith(home+path.sep))throw new Error('Database outside isolated home');return runSearchWorker(file,args);}
  async function verifySearchSession(s:Session,id:string){const current=select(s.id);if(current.dbId!==id||current.mode!=='library')throw new Error('Database or mode changed during search');await command(s.id,'guard',{operation:'search_games'});}
  tool('search_games',z.object({...sid,player:z.string().optional(),color:z.enum(['white','black','any']).optional(),opponent:z.string().optional(),event:z.string().optional(),site:z.string().optional(),dateFrom:z.string().optional(),dateTo:z.string().optional(),eco:z.string().optional(),result:z.enum(['1-0','0-1','1/2-1/2','win','loss','draw']).optional(),minElo:z.number().int().optional(),maxElo:z.number().int().optional(),playerMinElo:z.number().int().optional(),playerMaxElo:z.number().int().optional(),opponentMinElo:z.number().int().optional(),opponentMaxElo:z.number().int().optional(),fen:z.string().optional(),moves:z.array(z.string()).optional(),sort:z.enum(['date','elo','moves']).optional(),sortDirection:z.enum(['asc','desc']).optional(),filterSet:z.record(z.string(),z.unknown()).optional(),savedFilter:z.string().optional(),limit:z.number().int().min(1).max(100).optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'search_games'});if(s.mode!=='library')throw new Error('search_games works only in library mode');if(!s.dbId)throw new Error('No database selected');const id=s.dbId;
   let effective=a;let activeFilterName:string|null=null;
   if(a.savedFilter!==undefined){
    if(Object.entries(a).some(([k,v])=>v!==undefined&&!['sessionId','savedFilter','limit'].includes(k)))throw new Error('savedFilter cannot be combined with search fields');
    const ui=(lib.settings.ui??{}) as Record<string,unknown>,saved=Array.isArray(ui.mcpSavedFilters)?ui.mcpSavedFilters:[];
    const selected=saved.find(x=>x&&typeof x==='object'&&(x as {name?:unknown}).name===a.savedFilter);if(!selected)throw new Error('Saved filter not found');
    effective={...a,savedFilter:undefined,filterSet:selected as Record<string,unknown>};activeFilterName=a.savedFilter;
   }
   const version=nextSearchVersion(s.id);const f=await searchInWorker(id,effective);await verifySearchSession(s,id);if(searchVersions.get(s.id)!==version)throw new Error('Search superseded by a newer request');searchFilters.set(s.id,{dbId:id,...f,args:effective,activeFilterName});
   const rows=readDb(id,db=>gameRows(db,id,f.ids.slice(0,a.limit??20)));return {total:f.ids.length,rows,...(f.requestedPlayer&&!f.ids.length?{hint:'Names match exactly. Call search_players to find the spelling in this database.'}:{})};
  });
  tool('get_games',z.object({...sid,offset:z.number().int().min(0).optional(),limit:z.number().int().min(1).max(100).optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'get_games'});if(s.mode!=='library')throw new Error('get_games works only in library mode');
   if(!s.dbId)throw new Error('No database selected');if(s.viewKey&&!selectedDbs.has(s.id))throw new Error('Existing Ruru database view is not yet supported');
   const id=s.dbId,offset=a.offset??0,limit=a.limit??20;
   const f=searchFilters.get(s.id);if(f&&f.dbId===id){const version=searchVersions.get(s.id);const refreshed=await searchInWorker(id,f.args);await verifySearchSession(s,id);if(searchVersions.get(s.id)!==version||searchFilters.get(s.id)!==f)throw new Error('Filter changed during paging');searchFilters.set(s.id,{dbId:id,...refreshed,args:f.args,activeFilterName:f.activeFilterName});return {total:refreshed.ids.length,rows:readDb(id,db=>gameRows(db,id,refreshed.ids.slice(offset,offset+limit)))};}
   return readDb(id,db=>{const total=(db.db.prepare('SELECT count(*) AS n FROM games WHERE (flags & 256)=0').get() as {n:number}).n;
    const ids=db.db.prepare('SELECT id FROM games WHERE (flags & 256)=0 ORDER BY id LIMIT ? OFFSET ?').all(limit,offset).map(r=>Number(r.id));return {total,rows:gameRows(db,id,ids)};});
  });
  tool('search_players',z.object({...sid,prefix:z.string().max(512),limit:z.number().int().optional(),side:z.enum(['white','black','both']).optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'search'});if(!s.dbId)throw new Error('No database selected');
   const key=searchKey(a.prefix);if(!key)return {rows:[]};const limit=Math.max(1,Math.min(100,a.limit??10));
   const side=a.side==='white'?'g.white = p.id':a.side==='black'?'g.black = p.id':'(g.white = p.id OR g.black = p.id)';
   return readDb(s.dbId,db=>({rows:db.db.prepare(`SELECT p.name AS name, count(g.id) AS count FROM players p JOIN games g ON ${side} WHERE p.id > 0 AND instr(p.key,?) > 0 GROUP BY p.id ORDER BY p.key LIMIT ?`).all(key,limit)}));
  });
  tool('search_tournaments',z.object({...sid,query:z.string().max(512),limit:z.number().int().optional()}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'search'});if(!s.dbId)throw new Error('No database selected');
   const key=searchKey(a.query);if(!key)return {rows:[]};const limit=Math.max(1,Math.min(100,a.limit??10));
   return readDb(s.dbId,db=>{const rows=db.db.prepare(`SELECT e.name AS event, s.name AS site, count(g.id) AS count, min(g.date) AS dateMin, max(g.date) AS dateMax,
    (SELECT count(DISTINCT pid) FROM (SELECT white AS pid FROM games WHERE event=e.id AND site=s.id UNION SELECT black AS pid FROM games WHERE event=e.id AND site=s.id) WHERE pid>0) AS players
    FROM events e JOIN games g ON g.event=e.id JOIN sites s ON s.id=g.site WHERE e.id>0 AND instr(e.key,?)>0 GROUP BY e.id,s.id ORDER BY e.key,s.key LIMIT ?`).all(key,limit) as Array<{event:string;site:string;count:number;dateMin:number;dateMax:number;players:number}>;
    return {rows:rows.map(r=>({...r,name:r.event,ref:{event:r.event,site:r.site,date:r.dateMin}}))};});
  });
  tool('switch_database',z.object({...sid,dbId:z.string().max(512)}).strict(),async a=>{
   const s=select(a.sessionId);await command(s.id,'guard',{operation:'switch_database'});const e=lib.find(a.dbId);
   const file=fs.realpathSync(e.file);if(!file.startsWith(home+path.sep))throw new Error('Database outside isolated home');
   selectedDbs.set(s.id,e.id);nextSearchVersion(s.id);searchFilters.delete(s.id);const current=sessions.get(s.id);if(current){current.dbId=e.id;current.viewKey=null;}return {dbId:e.id};
  });
  tool('get_filter',z.object(sid).strict(),a=>{const s=select(a.sessionId);const f=searchFilters.get(s.id);if(f&&!f.exportable)throw new Error('Export of this filter is not yet supported');if(!f&&s.viewKey&&!selectedDbs.has(s.id))throw new Error('Existing Ruru database view is not yet supported');return {filterSet:f?.filterSet??null,activeFilterName:f?.activeFilterName??null};});
  tool('list_sessions',z.object({}),()=>valid().sort((a,b)=>Number(b.active)-Number(a.active)).map(s=>({id:s.id,gameMode:s.playing?'play':s.mode,white:s.white,black:s.black,event:s.event,gameUri:s.gameUri,dbId:s.dbId,busy:lib.jobs.get(importJobs.get(s.id)??'')?.status==='running'||stagedImports.get(s.id)?.status==='running'?'import':s.busy,lastImport:(()=>{const staged=stagedImports.get(s.id);if(staged)return staged.status==='running'?null:{status:staged.status,dbId:staged.dbId,added:staged.added,skipped:staged.skipped,error:staged.error};const j=lib.jobs.get(importJobs.get(s.id)??'');return j&&j.status!=='running'?{status:j.status,dbId:j.dbId,added:j.progress.games,skipped:j.progress.skipped??0,error:j.error??null}:null;})()})));
  tool('validate_fen',z.object({...sid,fen:z.string().max(4096)}).strict(),a=>{select(a.sessionId);return validFenSyntax(a.fen);});
  tool('valid_moves',z.object({...sid,square:z.string().max(32)}).strict(),a=>command(select(a.sessionId).id,'valid_moves',a));
  tool('get_position',z.object({...sid,allMoves:z.boolean().optional(),includePgn:z.boolean().optional(),includeVariations:z.boolean().optional()}).strict(),a=>command(select(a.sessionId).id,'get_position',a));
  tool('go_to_move',z.object({...sid,pathKey:z.string().max(4096)}).strict(),async a=>{const s=select(a.sessionId);const r=await command(s.id,'go_to_move',a);if(kibitzers.isRunning(s.id))await start(s);return r;});
  for(const name of ['previous_move','next_move','go_to_start','go_to_end'] as const){
   tool(name,z.object(sid).strict(),async a=>{const s=select(a.sessionId);const r=await command(s.id,name,{});if(kibitzers.isRunning(s.id))await start(s);return r;});
  }
  tool('set_mode',z.object({...sid,mode:z.enum(['library','annotation','play'])}).strict(),async a=>{const s=select(a.sessionId);await command(s.id,'guard',{operation:'set_mode'});s.mode=a.mode;return {mode:s.mode};});
  tool('set_comment',z.object({...sid,pathKey:z.string().max(4096),comment:z.string().max(4000)}).strict(),a=>{const s=select(a.sessionId);if(s.mode!=='annotation')throw new Error('Annotation mode required');return command(s.id,'set_comment',a);});
  tool('make_move',z.object({...sid,san:z.string().min(1).max(32).optional(),from:z.string().regex(/^[a-h][1-8]$/).optional(),to:z.string().regex(/^[a-h][1-8]$/).optional(),promotion:z.enum(['q','r','b','n']).optional(),variationMode:z.enum(['overwrite','variation']).optional()}).strict(),async a=>{
   const s=select(a.sessionId);if((a.san&& (a.from||a.to||a.promotion)) || (!a.san&&(!a.from||!a.to)))throw new Error('Provide either SAN or from/to');
   if(s.mode==='play'){const cfg=playConfigs.get(s.id);if(cfg?.status!=='running')throw new Error('Game is not running');return command(s.id,'play_move',a);}
   if(s.mode!=='annotation')throw new Error('Annotation mode required');const r=await command(s.id,'make_move',a);if(kibitzers.isRunning(s.id))await start(s);return r;
  });
  tool('set_nags',z.object({...sid,pathKey:z.string().max(4096),nags:z.array(z.number().int().min(0).max(255)).max(64)}).strict(),a=>{const s=select(a.sessionId);if(s.mode!=='annotation')throw new Error('Annotation mode required');return command(s.id,'set_nags',a);});
  for(const name of ['delete_node','promote_variation','demote_variation'] as const){
   tool(name,z.object({...sid,pathKey:z.string().max(4096)}).strict(),a=>{const s=select(a.sessionId);if(s.mode!=='annotation')throw new Error('Annotation mode required');return command(s.id,name,a);});
  }
  tool('save_game',z.object({...sid,dbId:z.string().optional()}).strict(),async a=>{
   const s=select(a.sessionId);if(!a.dbId)return command(s.id,'save_game',a);
   const target=fs.realpathSync(lib.find(a.dbId).file);if(!target.startsWith(home+path.sep))throw new Error('Target outside isolated home');
   const before=s.bridgeId,result=await command(s.id,'save_as',a);await waitForBridge(s.id,before);const current=sessions.get(s.id);if(current){current.dbId=a.dbId;current.gameUri=result.uri;}selectedDbs.set(s.id,a.dbId);nextSearchVersion(s.id);searchFilters.delete(s.id);return result;
  });
  tool('list_kibitzers',z.object(sid).strict(),a=>kibitzers.list(select(a.sessionId).id));
  tool('start_kibitzer',z.object(sid).strict(),async a=>{const s=select(a.sessionId);if(!kibitzers.isRunning(s.id))await start(s);return {ok:true};});
  tool('stop_kibitzer',z.object(sid).strict(),async a=>{const s=select(a.sessionId);await kibitzers.stop(s.id);return {ok:true};});
  tool('get_analysis',z.object(sid).strict(),async a=>{const s=select(a.sessionId);await command(s.id,'guard',{operation:'analysis'});const pos=await command(s.id,'get_position',{});return kibitzers.analysisFor(s.id,pos.fen);});
  tool('add_kibitzer',z.object({...sid,engineKey:z.string().max(512)}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.add(s.id,a.engineKey,fen));return {ok:true};});
  tool('remove_kibitzer',z.object({...sid,engineKey:z.string().max(512)}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,()=>kibitzers.remove(s.id,a.engineKey));return {ok:true};});
  tool('set_kibitzer_role',z.object({...sid,engineKey:z.string().max(512),role:z.literal('primary')}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,()=>kibitzers.role(s.id,a.engineKey));return {ok:true};});
  tool('set_kibitzer_enabled',z.object({...sid,engineKey:z.string().max(512),enabled:z.boolean()}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.enabled(s.id,a.engineKey,a.enabled,fen));return {ok:true};});
  tool('reset_kibitzers',z.object(sid).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.reset(s.id,fen));return {ok:true};});
  tool('set_kibitzer_options',z.object({...sid,side:z.literal('kibitzer').optional(),engineKey:z.string().optional(),params:z.record(z.string(),z.string())}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.setOptions(s.id,a.engineKey,a.params,fen,()=>command(s.id,'guard',{operation:'analysis'})));return {ok:true};});
  tool('reset_kibitzer_options',z.object({...sid,engineKey:z.string().optional()}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.resetOptions(s.id,a.engineKey,fen));return {ok:true};});
  tool('save_kibitzer_options_as_default',z.object({...sid,engineKey:z.string().optional()}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.saveOptions(s.id,a.engineKey,fen));return {ok:true};});
  tool('set_search_moves',z.object({...sid,moves:z.array(z.string().max(32)).max(256)}).strict(),async a=>{const s=select(a.sessionId);await engineAction(s,fen=>kibitzers.restrict(s.id,a.moves,fen));return {ok:true};});
  tool('restart_engine',z.object({...sid,side:z.enum(['w','b','kibitzer']),engineKey:z.string().optional()}).strict(),async a=>{const s=select(a.sessionId);if(a.side==='kibitzer'){await engineAction(s,fen=>kibitzers.restart(s.id,a.engineKey,fen));return {ok:true};}
   const cfg=playConfigs.get(s.id);if(!cfg||!cfg.scope)throw new Error('No configured play engine');const side=a.side==='w'?cfg.whiteEngine:cfg.blackEngine;if(!side)throw new Error('Selected side is not an engine');
   if(cfg.status==='running'){await command(s.id,'stop_play');await waitPlaying(s.id,false);cfg.status='paused';}else await command(s.id,'guard',{operation:'restart_engine'});
   await analysis.closePlayScope(cfg.scope);return {ok:true};});

  return server;
 }
 const handler=toNodeHandler(createMcpHandler(factory,{legacy:'stateless',maxRequestBodySize:256*1024}));
 let inflight=0;
 const http=createServer((req,res)=>{
  const authorization=req.headers.authorization??'';
  const expected=Buffer.from('Bearer '+token), actual=Buffer.from(authorization);
  if(req.url!=='/mcp'||req.headers.origin||req.headers.host!==`127.0.0.1:${req.socket.localPort}`){res.writeHead(403);res.end();return;}
  if(actual.length!==expected.length || !crypto.timingSafeEqual(actual,expected)){res.writeHead(401);res.end();return;}
  if(Number(req.headers['content-length']??0)>256*1024){res.writeHead(413);res.end();return;}
  if(inflight>=16){res.writeHead(429);res.end();return;}
  inflight++;res.once('close',()=>{inflight--;});void handler(req,res);
 });
 http.listen(Number(process.env.RURU_MCP_TEST_PORT??0),'127.0.0.1',()=>{const addr=http.address();if(addr&&typeof addr!=='string')console.log(`RURU_MCP_TEST_PORT=${addr.port}`);});
 return ()=>{for(const x of stagedImports.values())x.abort.abort();lib.onJob=previousJob;analysis.onUpdate=previousUpdate;clearInterval(reap);http.close();kibitzers.closeAll();try{fs.unlinkSync(tokenFile);}catch{}};
}
