import { afterEach, describe, expect, it, vi } from 'vitest';
import { Position, START_FEN } from '../src/core/chess.ts';
import { chessnutLedCommand, ChessnutFrameReader, decodeChessnutPlacement } from '../src/server/boards/chessnut.ts';
import { boardDriver, rotatePlacement } from '../src/server/boards/driver.ts';
import { EBoardService, type BoardTransport } from '../src/server/boards/service.ts';

// Generated independently using EasyLinkSwiftSDK's MIT-licensed encoder.
const start=Buffer.from('012058233185444444440000000000000000000000000000000077777777a6c99b6a','hex');
const placement=START_FEN.split(' ')[0];
function packet(fen:string):Buffer {
 const map:Record<string,number>={'.':0,q:1,k:2,b:3,p:4,n:5,R:6,P:7,r:8,B:9,N:10,Q:11,K:12};
 const cells=[...fen.split(' ')[0]].flatMap(c=>c==='/'?[]:/[1-8]/.test(c)?Array(Number(c)).fill('.'): [c]);
 const data=Buffer.alloc(34);data[0]=1;data[1]=0x20;
 for(let r=0;r<8;r++)for(let f=0;f<8;f++){
  const col=7-f,i=2+Math.floor((r*8+col)/2),v=map[cells[r*8+f]];
  if(col%2===0)data[i]|=v;else data[i]|=v<<4;
 }
 return data;
}
function after(fen:string,uci:string){const p=Position.fromFen(fen);p.makeMove(p.parseUci(uci));return p.fen();}
class FakeTransport implements BoardTransport {
 sent:Record<string,unknown>[]=[];receive:(m:any)=>void=()=>{};closed=false;
 start(onMessage:(m:any)=>void){this.receive=onMessage;}
 send(message:Record<string,unknown>){this.sent.push(message);}
 close(){this.closed=true;}
 position(fen:string){this.receive({type:'data',hex:packet(fen).toString('hex')});}
}
afterEach(()=>vi.useRealTimers());
describe('Chessnut Air driver and shared board boundary',()=>{
 it('decodes an independently generated starting packet and rejects invalid data',()=>{
  expect(packet(START_FEN)).toEqual(start);expect(decodeChessnutPlacement(start)).toBe(placement);
  const e4=after(START_FEN,'e2e4'),e4Reference=Buffer.from('012058233185444444440000000000000000007000000000000077077777a6c99b6a','hex');
  expect(packet(e4)).toEqual(e4Reference);expect(decodeChessnutPlacement(e4Reference)).toBe(e4.split(' ')[0]);
  expect(()=>decodeChessnutPlacement(start.subarray(0,20))).toThrow();
  const invalid=Buffer.from(start);invalid[2]=0xff;expect(()=>decodeChessnutPlacement(invalid)).toThrow();
  expect(rotatePlacement(rotatePlacement(placement))).toBe(placement);
 });
 it('handles fragmented, concatenated and malformed notifications without inventing a position',()=>{
  const reader=new ChessnutFrameReader();expect(reader.feed(start.subarray(0,9))).toEqual([]);
  expect(reader.feed(start.subarray(9))).toEqual([placement]);
  const bad=Buffer.from(start);bad[2]=0xff;
  expect(reader.feed(Buffer.concat([Buffer.from([0x99]),bad,start,start]))).toEqual([placement,placement]);
  const long=Buffer.concat([start,Buffer.alloc(4)]);long[1]=0x24;expect(reader.feed(long)).toEqual([placement]);
 });
 it('uses the Air LED layout and safely rejects invalid fields',()=>{
  expect([...chessnutLedCommand(['a1','h8'],false)]).toEqual([10,8,1,0,0,0,0,0,0,128]);
  expect([...chessnutLedCommand(['a1'],true)]).toEqual([10,8,1,0,0,0,0,0,0,0]);
  expect([...chessnutLedCommand([],false)]).toEqual([10,8,0,0,0,0,0,0,0,0]);
  expect(()=>chessnutLedCommand(['i9'],false)).toThrow();
  expect(boardDriver('chessnut-air').connected().map(b=>Buffer.from(b).toString('hex'))).toEqual(['210100']);
  expect(boardDriver('chessnut-air').request()).toBeNull();
 });
 it('connects, waits for a position, enforces synchronization and produces one legal move',()=>{
  vi.useFakeTimers();const t=new FakeTransport(),events:Array<{type:string;data:any}>=[];
  const board=new EBoardService((type,data)=>events.push({type,data}),()=>t);
  expect(()=>board.connect('usb','','chessnut-air')).toThrow('Bluetooth LE');
  board.connect('bluetooth','','chessnut-air');expect(board.state.boardType).toBe('chessnut-air');
  expect(t.sent.at(-1)).toMatchObject({op:'connect',board:'chessnut-air'});
  t.receive({type:'connected',name:'Chessnut Air'});expect(t.sent.at(-1)).toEqual({op:'write',hex:'210100'});
  expect(board.state.phase).toBe('connecting');t.position(START_FEN);expect(board.state.phase).toBe('connected');
  board.arm({owner:'one',fen:START_FEN,revision:'a',canMove:true});t.position(START_FEN);
  const e4=after(START_FEN,'e2e4');t.position(e4);t.position(e4);
  expect(events.filter(e=>e.type==='eboardInput').map(e=>e.data.uci)).toEqual(['e2e4']);
  expect(()=>board.arm({owner:'other',fen:START_FEN,revision:'b',canMove:true})).toThrow();
  board.disconnect();expect(t.closed).toBe(true);expect(vi.getTimerCount()).toBe(0);
 });
 it('waits for a fresh notification when importing a physical position',async()=>{
  vi.useFakeTimers();const t=new FakeTransport(),board=new EBoardService(()=>{},()=>t);
  board.connect('bluetooth','','chessnut-air');t.receive({type:'connected',name:'Air'});t.position(START_FEN);
  board.arm({owner:'one',fen:START_FEN,revision:'a',canMove:true});
  const read=board.importPosition({owner:'one',fen:START_FEN});
  t.position(START_FEN);expect((await read).fen.split(' ')[0]).toBe(placement);
  board.disconnect();expect(vi.getTimerCount()).toBe(0);
 });
 it('shows setup guidance even when the same placement is reported repeatedly',()=>{
  vi.useFakeTimers();const t=new FakeTransport(),board=new EBoardService(()=>{},()=>t);
  board.connect('bluetooth','','chessnut-air');t.receive({type:'connected',name:'Air'});t.position(START_FEN);
  board.arm({owner:'one',fen:START_FEN,revision:'a',canMove:false});
  const misplaced=after(START_FEN,'b1c3');
  for(let i=0;i<7;i++){t.position(misplaced);vi.advanceTimersByTime(100);}
  const expected=Buffer.from(chessnutLedCommand(['c3','b1'],false)).toString('hex');
  expect(t.sent.some(m=>m.op==='write'&&m.hex===expected)).toBe(true);
  expect(board.state.guidance).toContain('c3 to b1');board.disconnect();
 });
 it.each([
  ['4k3/8/8/8/8/8/8/4K2R w K - 0 1','e1g1'],
  ['7k/8/8/3pP3/8/8/8/7K w - d6 0 1','e5d6'],
  ['7k/P7/8/8/8/8/8/7K w - - 0 1','a7a8n'],
 ])('forwards a legal special move from the Air placement: %s %s',(fen,uci)=>{
  vi.useFakeTimers();const t=new FakeTransport(),events:Array<{type:string;data:any}>=[];
  const board=new EBoardService((type,data)=>events.push({type,data}),()=>t);
  board.connect('bluetooth','','chessnut-air');t.receive({type:'connected',name:'Air'});t.position(fen);
  board.arm({owner:'one',fen,revision:'a',canMove:true});t.position(fen);t.position(after(fen,uci));
  expect(events.filter(e=>e.type==='eboardInput').map(e=>e.data.uci)).toEqual([uci]);board.disconnect();
 });
 it('cancels a pending connection without leaving timers running',()=>{
  vi.useFakeTimers();const t=new FakeTransport(),board=new EBoardService(()=>{},()=>t);
  board.connect('bluetooth','','chessnut-air');board.disconnect();
  expect(board.state.phase).toBe('disconnected');expect(t.closed).toBe(true);expect(vi.getTimerCount()).toBe(0);
 });
 it('labels an Air diagnostic scan without starting a connection',async()=>{
  vi.useFakeTimers();const t=new FakeTransport(),board=new EBoardService(()=>{},()=>t);
  const pending=board.scanBluetooth('chessnut-air');
  expect(t.sent.at(-1)).toEqual({op:'scan',board:'chessnut-air'});
  t.receive({type:'scan',count:1});const report=await pending;
  expect(report.bluetoothScan).toEqual({performed:true,matchingDevices:1,boardType:'chessnut-air'});
  expect(board.state.phase).toBe('disconnected');board.disconnect();expect(vi.getTimerCount()).toBe(0);
 });
});
