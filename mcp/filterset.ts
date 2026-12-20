/** Strict subset of ChessRoller metadata filters. Unsupported blocks fail closed. */
import type {GameRow} from '../src/server/db/store.ts';
import type {Game} from '../src/core/game.ts';
import {compilePositionBlock} from './position-filter.ts';
import {compileMaterialBlock} from './material-filter.ts';
import {compileMoveBlock} from './move-filter.ts';
import {searchKey} from '../src/server/text.ts';
type StringFilter={value?:string|null;values?:string[];valueTo?:string;operation?:string};
type NumericFilter=number|{min?:number;max?:number;includeNull?:boolean};
type FilterInput={name:string;blocks:unknown[];metadata?:Record<string,unknown>;gameIds?:unknown;category?:string;builtin?:boolean};
const stringKeys=new Set(['white','black','player','opponent','event','site','round','annotator','eco']);
const numberKeys=new Set(['date','year','whiteElo','blackElo','eloDifference','playerElo','opponentElo','moveCount']);
const allowedOps=new Set(['contains','equals','startsWith','endsWith','notContains','notEqual','anyOf','alias','hasItem','startsWithAny','prefixRange']);
export function compileFilter(input:unknown):(row:GameRow,game?:Game)=>boolean {
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid filter set');const f=input as FilterInput;
 if(typeof f.name!=='string'||!Array.isArray(f.blocks)||f.blocks.length>1)throw new Error('Only one position, material or move block is supported');
 const block=f.blocks[0] as {type?:unknown}|undefined;
 const position=!f.blocks.length?undefined:block?.type==='move'?compileMoveBlock(block):block?.type==='material'?compileMaterialBlock(block):compilePositionBlock(block);
 if(Object.keys(f).some(k=>!['name','blocks','metadata','gameIds','category','builtin'].includes(k)))throw new Error('Unsupported filter property');
 const metadata=f.metadata??{};if(!metadata||typeof metadata!=='object'||Array.isArray(metadata))throw new Error('Invalid filter metadata');
 for(const [key,value] of Object.entries(metadata)){
  if(stringKeys.has(key)){
   if(!value||typeof value!=='object'||Array.isArray(value))throw new Error('Unsupported string filter');const v=value as StringFilter;
   if(typeof v.value!=='string')throw new Error('Null string filters are not yet supported');
   if(v.operation&&!allowedOps.has(v.operation))throw new Error('Unsupported string operation');
   if(v.values!==undefined&&(!Array.isArray(v.values)||v.values.some(x=>typeof x!=='string')))throw new Error('Invalid string values');
  }else if(numberKeys.has(key)){
   if(typeof value==='number'){if(!Number.isFinite(value))throw new Error('Invalid numeric filter');}
   else if(!value||typeof value!=='object'||Array.isArray(value)||Object.entries(value).some(([k,v])=>!['min','max','includeNull'].includes(k)||(k==='includeNull'?typeof v!=='boolean':typeof v!=='number'||!Number.isFinite(v))))throw new Error('Invalid numeric filter');
  }else if(key==='hasComment'){if(typeof value!=='boolean')throw new Error('Invalid comment filter');}
  else throw new Error('Unsupported metadata filter: '+key);
 }
 if((metadata.opponent!==undefined||metadata.playerElo!==undefined||metadata.opponentElo!==undefined)&&metadata.player===undefined)throw new Error('Opponent and player rating filters require player');
 const gid=f.gameIds as {op?:string;value?:number;min?:number;max?:number;ids?:number[]}|undefined;
 if(gid){
  if(typeof gid!=='object'||Array.isArray(gid)||!['equals','range','inSet'].includes(gid.op??''))throw new Error('Invalid game ID filter');
  if(gid.op==='equals'&&(!Number.isSafeInteger(gid.value)||Object.keys(gid).some(k=>!['op','value'].includes(k))))throw new Error('Invalid game ID filter');
  if(gid.op==='range'&&((gid.min!==undefined&&!Number.isSafeInteger(gid.min))||(gid.max!==undefined&&!Number.isSafeInteger(gid.max))||(gid.min!==undefined&&gid.max!==undefined&&gid.min>gid.max)||Object.keys(gid).some(k=>!['op','min','max'].includes(k))))throw new Error('Invalid game ID filter');
  if(gid.op==='inSet'&&(!Array.isArray(gid.ids)||gid.ids.length>100000||gid.ids.some(x=>!Number.isSafeInteger(x))||Object.keys(gid).some(k=>!['op','ids'].includes(k))))throw new Error('Invalid game ID filter');
 }
 const stringMatch=(text:string,filter:StringFilter)=>{const s=searchKey(text),v=searchKey(filter.value??''),vs=(filter.values??[]).map(searchKey);switch(filter.operation??'contains'){
  case 'contains':case 'hasItem':return s.includes(v);case 'equals':case 'alias':return s===v;case 'startsWith':return s.startsWith(v);case 'endsWith':return s.endsWith(v);case 'notContains':return !s.includes(v);case 'notEqual':return s!==v;case 'anyOf':return vs.includes(s);case 'startsWithAny':return vs.some(x=>s.startsWith(x));case 'prefixRange':return s>=v&&s<=searchKey(filter.valueTo??filter.value??'');default:return false;}};
 const numMatch=(n:number,filter:NumericFilter,missing:boolean)=>typeof filter==='number'?n===filter:missing?filter.includeNull===true:(filter.min===undefined||n>=filter.min)&&(filter.max===undefined||n<=filter.max);
 return (row:GameRow,game?:Game)=>{
  if(position&&(!game||!position(game)))return false;
  if(gid){if(gid.op==='equals'&&row.id!==gid.value)return false;if(gid.op==='range'&&((gid.min!==undefined&&row.id<gid.min)||(gid.max!==undefined&&row.id>gid.max)))return false;if(gid.op==='inSet'&&!gid.ids!.includes(row.id))return false;}
  for(const [key,value] of Object.entries(metadata)){
   if(key==='player'){if(!stringMatch(row.white,value as StringFilter)&&!stringMatch(row.black,value as StringFilter))return false;continue;}
   if(key==='opponent'){const player=metadata.player as StringFilter|undefined;if(!player)throw new Error('Opponent filter requires player');if(!((stringMatch(row.white,player)&&stringMatch(row.black,value as StringFilter))||(stringMatch(row.black,player)&&stringMatch(row.white,value as StringFilter))))return false;continue;}
   if(stringKeys.has(key)){if(!stringMatch(String((row as unknown as Record<string,unknown>)[key]??''),value as StringFilter))return false;continue;}
   if(key==='hasComment'){if(Boolean(row.flags&2)!==value)return false;continue;}
   let n:number;
   switch(key){case 'date':n=row.date;break;case 'year':n=Math.floor(row.date/10000);break;case 'whiteElo':n=row.welo;break;case 'blackElo':n=row.belo;break;case 'eloDifference':n=row.welo&&row.belo?Math.abs(row.welo-row.belo):0;break;case 'moveCount':n=Math.ceil(row.plies/2);break;case 'playerElo':case 'opponentElo':{const player=metadata.player as StringFilter|undefined;if(!player)throw new Error('Player rating filter requires player');const white=stringMatch(row.white,player);n=key==='playerElo'?(white?row.welo:row.belo):(white?row.belo:row.welo);break;}default:throw new Error('Unsupported numeric filter');}
   if(!numMatch(n,value as NumericFilter,n===0&&key!=='moveCount'))return false;
  }
  return true;
 };
}
