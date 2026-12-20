import {describe,it,expect} from 'vitest';
import {parseGames} from '../src/core/pgn.ts';
import {Position} from '../src/core/chess.ts';
import {compileFilter} from '../mcp/filterset.ts';
import type {GameRow} from '../src/server/db/store.ts';
const pieces=['wp','wn','wb','wr','wq','wk','bp','bn','bb','br','bq','bk'];
const game=parseGames('[White "Synthetic"]\n[Black "Opponent"]\n\n1. e4 e5 (1... c5) 2. Nf3 *')[0].game;
const row:GameRow={id:1,white:'Synthetic',black:'Opponent',welo:0,belo:0,event:'',site:'',date:0,round:'',result:0,eco:'',plies:3,annotator:'',flags:0};
describe('isolated MCP exact position filters',()=>{
 it('finds an exact position in the main line and enforces side to move',()=>{const p=Position.start();p.makeMove(p.parseSan('e4'));const block={type:'board',mode:'exact',position:p.fen(),pieces,sideToMove:'b'};expect(compileFilter({name:'',blocks:[block]})(row,game)).toBe(true);expect(compileFilter({name:'',blocks:[{...block,sideToMove:'w'}]})(row,game)).toBe(false);});
 it('finds positions in variations',()=>{const p=Position.start();p.makeMove(p.parseSan('e4'));p.makeMove(p.parseSan('c5'));const block={type:'board',mode:'exact',position:p.fen(),pieces,moveNumber:{min:2,max:2}};expect(compileFilter({name:'',blocks:[block]})(row,game)).toBe(true);});
 it('rejects unsupported partial or tactical filters',()=>{const p=Position.start();expect(()=>compileFilter({name:'',blocks:[{type:'board',mode:'contains',position:p.fen(),pieces}]})).toThrow('supported');expect(()=>compileFilter({name:'',blocks:[{type:'board',mode:'exact',position:p.fen(),pieces:['wk']}]})).toThrow('all piece types');expect(()=>compileFilter({name:'',blocks:[{type:'attacks'}]})).toThrow('supported');});
});
