import {describe,it,expect} from 'vitest';
import {makePlayConfig,setManualSide} from '../mcp/play-config.ts';
import {START_FEN} from '../src/core/chess.ts';
import type {Library} from '../src/server/library.ts';
const lib={settings:{engines:[{id:'one',name:'Test Engine',path:'/test',options:{}}]}} as unknown as Library;
describe('isolated MCP play configuration',()=>{
 it('validates a synthetic manual-versus-engine setup',()=>{const c=makePlayConfig(lib,{white:'manual',black:{engine:'one',params:{'Skill Level':'8','UCI_Elo':'1500'},useBook:false},timeSeconds:0,startMoves:['e4','e5']});expect(c).toMatchObject({manual:'white',engineId:'one',level:8,elo:1500,clock:null,startFen:START_FEN,startMoves:['e4','e5']});});
 it('accepts manual and engine players on both sides',()=>{expect(makePlayConfig(lib,{white:'manual',black:'manual',timeSeconds:0}).manual).toBe('both');const c=makePlayConfig(lib,{white:{engine:'one'},black:{engine:'one'},timeSeconds:0});expect(c.manual).toBe('none');expect(c.whiteEngine?.engineId).toBe('one');expect(c.blackEngine?.engineId).toBe('one');});
 it('supports asymmetric clocks and rejects illegal opening moves and unsafe engine options',()=>{expect(makePlayConfig(lib,{white:'manual',black:'manual',whiteTimeSeconds:30,blackTimeSeconds:60,whiteIncrementSeconds:1,blackIncrementSeconds:2}).clock).toMatchObject({whiteBase:30,blackBase:60,whiteInc:1,blackInc:2});expect(()=>makePlayConfig(lib,{white:'manual',black:'manual',startMoves:['e5']})).toThrow('Illegal');expect(()=>makePlayConfig(lib,{white:'manual',black:{engine:'one',params:{'WeightsFile':'/outside'}}})).toThrow('Unsupported');});
 it('keeps the engine and its book preference when the manual side changes',()=>{const c=makePlayConfig(lib,{white:'manual',black:{engine:'one',useBook:true},timeSeconds:0});setManualSide(c,'black');expect(c.manual).toBe('black');expect(c.whiteEngine).toMatchObject({engineId:'one',useBook:true});expect(c.blackEngine).toBeUndefined();});
 it('requires Chess960 for a numbered starting position',()=>{expect(()=>makePlayConfig(lib,{white:'manual',black:'manual',startPosition:518})).toThrow('chess960');expect(makePlayConfig(lib,{white:'manual',black:'manual',variant:'chess960',startPosition:518}).startFen).toBe(START_FEN);});
});
