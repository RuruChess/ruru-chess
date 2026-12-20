import {describe,it,expect} from 'vitest';
import {compileFilter} from '../mcp/filterset.ts';
import type {GameRow} from '../src/server/db/store.ts';
const row:GameRow={id:7,white:'Αλέξανδρος',black:'Test Black',welo:2100,belo:1900,event:'Synthetic Open',site:'Berlin',date:20260314,round:'2',result:1,eco:'B12',plies:40,annotator:'Editor',flags:2};
describe('isolated MCP metadata filters',()=>{
 it('combines normalized strings, numeric ranges and game IDs',()=>{const f={name:'Example',blocks:[],metadata:{white:{operation:'contains',value:'αλεξ'},event:{operation:'startsWith',value:'Synthetic'},whiteElo:{min:2000,max:2200},year:{min:2025,max:2027},hasComment:true},gameIds:{op:'inSet',ids:[7,9]}};expect(compileFilter(f)(row)).toBe(true);expect(compileFilter(f)({...row,id:8})).toBe(false);expect(compileFilter(f)({...row,welo:1800})).toBe(false);});
 it('matches a player and opponent on opposite sides',()=>{const f={name:'',blocks:[],metadata:{player:{operation:'equals',value:'Test Black'},opponent:{operation:'alias',value:'Αλέξανδρος'}}};expect(compileFilter(f)(row)).toBe(true);expect(compileFilter(f)({...row,white:'Someone Else'})).toBe(false);});
 it('rejects unsupported tactical blocks instead of silently ignoring them',()=>{expect(()=>compileFilter({name:'',blocks:[{type:'attacks'}],metadata:{}})).toThrow('supported');expect(()=>compileFilter({name:'',blocks:[],metadata:{speed:['blitz']}})).toThrow('Unsupported');expect(()=>compileFilter({name:'',blocks:[],metadata:{opponent:{value:'x'}}})).toThrow('require player');expect(()=>compileFilter({name:'',blocks:[],gameIds:{op:'range',min:10,max:2}})).toThrow('Invalid');});
});
