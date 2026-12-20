/** Exact full-board filter; unsupported tactical semantics are rejected. */
import {Position} from '../src/core/chess.ts';
import type {Game} from '../src/core/game.ts';
const allPieces=['wp','wn','wb','wr','wq','wk','bp','bn','bb','br','bq','bk'];
export function compilePositionBlock(input:unknown):(game:Game)=>boolean {
 if(!input||typeof input!=='object'||Array.isArray(input))throw new Error('Invalid position block');const b=input as Record<string,unknown>;
 if(b.type!=='board'||b.mode!=='exact'||typeof b.position!=='string'||!Array.isArray(b.pieces))throw new Error('Only exact full-board blocks are supported');
 if(Object.keys(b).some(k=>!['type','mode','position','pieces','sideToMove','moveNumber','epFile'].includes(k)))throw new Error('Unsupported position block option');
 const pieces=b.pieces as unknown[];
 if(pieces.length!==allPieces.length||new Set(pieces).size!==allPieces.length||allPieces.some(p=>!pieces.includes(p)))throw new Error('Exact board filter requires all piece types');
 let target:string;try{target=Position.fromFen(b.position).fen().split(' ')[0];}catch{throw new Error('Invalid position filter');}
 if(b.sideToMove!==undefined&&b.sideToMove!=='w'&&b.sideToMove!=='b')throw new Error('Invalid side to move');
 if(b.epFile!==undefined&&(typeof b.epFile!=='string'||!/^([a-h]|none)$/.test(b.epFile)))throw new Error('Invalid en-passant file');
 const range=b.moveNumber as {min?:number;max?:number}|undefined;
 if(range!==undefined&&(!range||typeof range!=='object'||Array.isArray(range)||Object.entries(range).some(([k,v])=>!['min','max'].includes(k)||!Number.isSafeInteger(v)||(v as number)<1)||(range.min!==undefined&&range.max!==undefined&&range.min>range.max)))throw new Error('Invalid move-number range');
 return game=>game.allNodes().some(n=>{
  const [board,turn,,ep,,full]=n.fen.split(' ');if(board!==target)return false;if(b.sideToMove!==undefined&&turn!==b.sideToMove)return false;
  if(b.epFile!==undefined&&(ep==='-'?'none':ep[0])!==b.epFile)return false;const move=Number(full);
  return (range?.min===undefined||move>=range.min)&&(range?.max===undefined||move<=range.max);
 });
}
