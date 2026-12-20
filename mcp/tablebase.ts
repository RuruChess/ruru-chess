/** Resolve only copied Syzygy data inside the marked isolated test profile. */
import fs from 'node:fs';import os from 'node:os';import path from 'node:path';
import type {Library} from '../src/server/library.ts';
export function isolatedTablebaseDir(lib:Library):string {
 const ui=(lib.settings.ui??{}) as Record<string,unknown>,configured=ui.mcpTablebasePath;
 if(typeof configured!=='string'||!path.isAbsolute(configured)||configured.includes(path.delimiter))throw new Error('No isolated tablebase directory configured');
 const home=fs.realpathSync(os.homedir()),dir=fs.realpathSync(configured);
 if(!fs.existsSync(path.join(home,'.ruru-mcp-isolated-test'))||!dir.startsWith(home+path.sep)||!fs.statSync(dir).isDirectory())throw new Error('Tablebase directory outside isolated home');
 const entries=fs.readdirSync(dir).filter(n=>/\.rtb[wz]$/i.test(n));
 // Inspect every recognized file; symlinks could otherwise escape the test profile.
 let found=false;for(const name of entries){const file=path.join(dir,name),stat=fs.lstatSync(file);if(stat.isSymbolicLink()||!stat.isFile()||!fs.realpathSync(file).startsWith(home+path.sep))throw new Error('Unsafe tablebase file');if(/\.rtbw$/i.test(name))found=true;}
 if(!found)throw new Error('No isolated WDL tablebase files');return dir;
}
