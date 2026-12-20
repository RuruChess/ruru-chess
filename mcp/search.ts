/** Test-only, read-only game search. Unsupported saved/complex filters are rejected. */
import type {GameDatabase,GameRow} from '../src/server/db/store.ts';
import {decodeGame} from '../src/core/codec.ts';
import {Position,START_FEN} from '../src/core/chess.ts';
import {formatPgnDate,RESULT_TEXT,searchKey} from '../src/server/text.ts';
import {compileFilter} from './filterset.ts';
export type SearchArgs={player?:string;color?:'white'|'black'|'any';opponent?:string;event?:string;site?:string;dateFrom?:string;dateTo?:string;eco?:string;result?:string;minElo?:number;maxElo?:number;playerMinElo?:number;playerMaxElo?:number;opponentMinElo?:number;opponentMaxElo?:number;fen?:string;moves?:string[];sort?:'date'|'elo'|'moves';sortDirection?:'asc'|'desc';limit?:number;filterSet?:unknown;savedFilter?:string};
export function gameRows(db:GameDatabase,id:string,ids:number[]){return db.rows(ids).map(r=>({uri:`db://${id}/${r.id}`,white:r.white||'?',black:r.black||'?',result:RESULT_TEXT[r.result]??'*',date:formatPgnDate(r.date),event:r.event||'?',site:r.site||'?',round:r.round||null,whiteElo:r.welo||null,blackElo:r.belo||null,eco:r.eco||null,plies:r.plies}));}
function dateBound(value:string|undefined,upper:boolean):number|undefined {if(value===undefined)return;const m=/^(\d{4})(?:-(\d{2})-(\d{2}))?$/.exec(value);if(!m)throw new Error('Date must be YYYY or YYYY-MM-DD');const y=Number(m[1]),mo=m[2]?Number(m[2]):upper?12:0,d=m[3]?Number(m[3]):upper?31:0;if(m[2]&&(mo<1||mo>12||d<1||d>31))throw new Error('Invalid date');return y*10000+mo*100+d;}
export function searchGames(db:GameDatabase,args:SearchArgs){
 let filterPredicate:ReturnType<typeof compileFilter>|undefined;let originalFilter:unknown;let filterNeedsGame=false;
 if(args.savedFilter!==undefined)throw new Error('Saved filters require a configured test filter');
 if(args.filterSet!==undefined){
  if(Object.entries(args).some(([k,v])=>v!==undefined&&!['sessionId','filterSet','limit'].includes(k)))throw new Error('filterSet cannot be combined with search fields');
  originalFilter=args.filterSet;filterPredicate=compileFilter(originalFilter);filterNeedsGame=Array.isArray((originalFilter as {blocks?:unknown})?.blocks)&&Boolean((originalFilter as {blocks:unknown[]}).blocks.length);args={...args,filterSet:undefined};
 }
 const player=searchKey(args.player??''),opponent=searchKey(args.opponent??'');
 if((args.playerMinElo!==undefined||args.playerMaxElo!==undefined||args.opponentMinElo!==undefined||args.opponentMaxElo!==undefined)&&!player)throw new Error('Player rating filters require player');
 if((args.result==='win'||args.result==='loss'||args.result==='draw')&&(!player||!args.color||args.color==='any'))throw new Error('Relative result requires player and color');
 const lower=dateBound(args.dateFrom,false),upper=dateBound(args.dateTo,true);if(lower!==undefined&&upper!==undefined&&lower>upper)throw new Error('Invalid date range');
 const ecoParts=(args.eco??'').toUpperCase().split(',').map(x=>x.trim()).filter(Boolean);
 for(const x of ecoParts)if(!/^[A-E]\d{0,2}(?:-[A-E]\d{2})?$/.test(x))throw new Error('Invalid ECO filter');
 const posKey=(f:string)=>Position.fromFen(f).fen().split(' ').slice(0,4).join(' ');
 let wantedFen:string|undefined;if(args.fen)wantedFen=posKey(args.fen);
 const matches=(r:GameRow)=>{
  let decoded:ReturnType<typeof decodeGame>|undefined;
  if(filterNeedsGame){const stored=db.getGame(r.id);if(!stored)return false;decoded=decodeGame(stored.tokens,stored.comments,stored.fen??START_FEN);}
  if(filterPredicate&&!filterPredicate(r,decoded))return false;
  const w=searchKey(r.white),b=searchKey(r.black);let playerSide:'white'|'black'|undefined;
  if(player){if(args.color==='white'){if(w!==player)return false;playerSide='white';}else if(args.color==='black'){if(b!==player)return false;playerSide='black';}else{if(w!==player&&b!==player)return false;playerSide=w===player?'white':'black';}}
  if(opponent){if(!playerSide){if(w!==opponent&&b!==opponent)return false;}else if((playerSide==='white'?b:w)!==opponent)return false;}
  if(args.event&&!searchKey(r.event).includes(searchKey(args.event)))return false;if(args.site&&!searchKey(r.site).includes(searchKey(args.site)))return false;
  if(lower!==undefined&&r.date<lower)return false;if(upper!==undefined&&r.date>upper)return false;
  if(ecoParts.length&&!ecoParts.some(x=>x.includes('-')?(r.eco>=x.split('-')[0]&&r.eco<=x.split('-')[1]):r.eco.startsWith(x)))return false;
  let result=args.result;if(result==='draw')result='1/2-1/2';if(result==='win')result=playerSide==='white'?'1-0':'0-1';if(result==='loss')result=playerSide==='white'?'0-1':'1-0';if(result&&RESULT_TEXT[r.result]!==result)return false;
  const wr=playerSide==='white'?{min:args.playerMinElo??args.minElo,max:args.playerMaxElo??args.maxElo}:playerSide==='black'?{min:args.opponentMinElo??args.minElo,max:args.opponentMaxElo??args.maxElo}:{min:args.minElo,max:args.maxElo};
  const br=playerSide==='black'?{min:args.playerMinElo??args.minElo,max:args.playerMaxElo??args.maxElo}:playerSide==='white'?{min:args.opponentMinElo??args.minElo,max:args.opponentMaxElo??args.maxElo}:{min:args.minElo,max:args.maxElo};
  if((wr.min!==undefined&&r.welo<wr.min)||(wr.max!==undefined&&(r.welo===0||r.welo>wr.max))||(br.min!==undefined&&r.belo<br.min)||(br.max!==undefined&&(r.belo===0||r.belo>br.max)))return false;
  if(wantedFen||args.moves?.length){if(!decoded){const g=db.getGame(r.id);if(!g)return false;decoded=decodeGame(g.tokens,g.comments,g.fen??START_FEN);}if(args.moves?.some((san,i)=>decoded!.mainline()[i]?.san!==san))return false;if(wantedFen&&!decoded.allNodes().some(n=>posKey(n.fen)===wantedFen))return false;}
  return true;
 };
 // Read fixed-size pages in a worker. Do not retain every row object for large databases.
 const matchedIds:number[]=[];const sortKeys=new Map<number,number>();let chunk:number[]=[];
 const collect=()=>{for(const r of db.rows(chunk)){if(!matches(r))continue;matchedIds.push(r.id);if(args.sort)sortKeys.set(r.id,args.sort==='date'?r.date:args.sort==='elo'?Math.max(r.welo,r.belo):r.plies);}chunk=[];};
 for(const row of db.db.prepare('SELECT id FROM games WHERE (flags & 256)=0 ORDER BY id').iterate() as Iterable<{id:number}>){chunk.push(row.id);if(chunk.length===500)collect();}if(chunk.length)collect();
 if(args.sort){const dir=args.sortDirection==='asc'?1:-1;matchedIds.sort((a,b)=>dir*((sortKeys.get(a)??0)-(sortKeys.get(b)??0))||a-b);}
 const metadata:Record<string,unknown>={};
 let exportable=Object.entries(args).every(([k,v])=>v===undefined||['sessionId','player','color','opponent','event','site','dateFrom','dateTo','minElo','maxElo','playerMinElo','playerMaxElo','opponentMinElo','opponentMaxElo','limit'].includes(k));
 if(args.player){const who=args.color==='white'?'white':args.color==='black'?'black':'player';metadata[who]={operation:'alias',value:args.player};}
 if(args.opponent){if(!args.player)exportable=false;else {const who=args.color==='white'?'black':args.color==='black'?'white':'opponent';metadata[who]={operation:'alias',value:args.opponent};}}
 if(args.event)metadata.event={operation:'contains',value:args.event};if(args.site)metadata.site={operation:'contains',value:args.site};
 if(lower!==undefined||upper!==undefined)metadata.date={...(lower!==undefined?{min:lower}:{}),...(upper!==undefined?{max:upper}:{})};
 const range=(min:number|undefined,max:number|undefined)=>min===undefined&&max===undefined?undefined:{...(min!==undefined?{min}:{}),...(max!==undefined?{max}:{})};
 if(args.player&&(!args.color||args.color==='any')){
  const p=range(args.playerMinElo??args.minElo,args.playerMaxElo??args.maxElo),o=range(args.opponentMinElo??args.minElo,args.opponentMaxElo??args.maxElo);if(p)metadata.playerElo=p;if(o)metadata.opponentElo=o;
 }else{
  const w=range(args.color==='white'?args.playerMinElo??args.minElo:args.color==='black'?args.opponentMinElo??args.minElo:args.minElo,args.color==='white'?args.playerMaxElo??args.maxElo:args.color==='black'?args.opponentMaxElo??args.maxElo:args.maxElo);
  const b=range(args.color==='black'?args.playerMinElo??args.minElo:args.color==='white'?args.opponentMinElo??args.minElo:args.minElo,args.color==='black'?args.playerMaxElo??args.maxElo:args.color==='white'?args.opponentMaxElo??args.maxElo:args.maxElo);if(w)metadata.whiteElo=w;if(b)metadata.blackElo=b;
 }
 const filterSet=originalFilter??{name:'',blocks:[],metadata};const originalMeta=(originalFilter as {metadata?:{player?:{value?:string}}}|undefined)?.metadata;return {ids:matchedIds,filterSet,exportable:originalFilter!==undefined||exportable,requestedPlayer:args.player??originalMeta?.player?.value};
}
