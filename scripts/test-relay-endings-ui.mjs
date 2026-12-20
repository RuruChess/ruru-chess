// Isolated local relay and browser sessions; no real user data or external services.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
const base = process.env.RURU_RELAY_TEST_URL ?? 'http://127.0.0.1:18787';
if (!/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(base)) throw Error('local relay required');
const browser = await chromium.launch({channel:'chrome',headless:true});
async function room(lang = 'en') {
  const res = await fetch(`${base}/api/new`, {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({name:'Host',color:'white'})});
  assert.equal(res.status,200); const data=await res.json();
  const a=await browser.newContext(), b=await browser.newContext();
  const host=await a.newPage(), guest=await b.newPage();
  for(const page of [host,guest]) {
    page.setDefaultTimeout(10000);
    await page.addInitScript((lang) => {
      localStorage.setItem('kb.online.lang',lang);
      const Original=window.WebSocket;
      window.WebSocket=class extends Original { constructor(...args){ super(...args); if(String(args[0]).includes('/ws/')) { window.testSocket=this; this.addEventListener('message', e => { try { const m=JSON.parse(e.data); if(m.t==='state') { window.testState=m.state; window.testMessage=m; } } catch {} }); } } };
    },lang);
  }
  await host.addInitScript(({id,token}) => localStorage.setItem(`kb.online.${id}`,token),data);
  await host.goto(`${base}/g/${data.id}`); await guest.goto(`${base}/g/${data.id}`);
  await guest.getByRole('textbox',{name:lang === 'de' ? 'Dein Name' : 'Your name'}).fill('Guest');
  await guest.getByRole('button',{name:lang === 'de' ? 'Der Partie beitreten' : 'Join the game'}).click();
  await host.getByText(lang === 'de' ? 'Dein Zug' : 'Your move',{exact:true}).waitFor();
  return {a,b,host,guest,close:async()=>{await a.close();await b.close()}};
}
async function move(p,from,to,black=false){
  const box=await p.locator('svg.board').boundingBox(); assert(box);
  for(const sq of [from,to]) { const x='abcdefgh'.indexOf(sq[0]),y=Number(sq[1])-1; await p.mouse.click(box.x+(black?7.5-x:x+0.5)*box.width/8,box.y+(black?y+0.5:7.5-y)*box.height/8); }
}
try {
  let r=await room();
  try {
    await move(r.host,'f2','f3'); await r.guest.locator('.bots-moves').getByText('f3',{exact:true}).waitFor();
    await r.b.setOffline(true); await r.guest.evaluate(()=>window.testSocket.close());
    await r.host.getByText('Guest disconnected; waiting for them to return…').waitFor();
    await r.guest.getByText('Connection lost; reconnecting…').waitFor();
    await r.b.setOffline(false); await r.guest.getByText('Your move',{exact:true}).waitFor();
    await r.guest.locator('.bots-moves').getByText('f3',{exact:true}).waitFor();
    await move(r.guest,'e7','e5',true); await r.host.locator('.bots-moves').getByText('e5',{exact:true}).waitFor();
    await move(r.host,'g2','g4'); await r.guest.locator('.bots-moves').getByText('g4',{exact:true}).waitFor();
    await move(r.guest,'d8','h4',true);
    await r.host.locator('.play-over').getByText('Checkmate',{exact:false}).waitFor();
    await r.host.locator('.play-over').getByText('You lost',{exact:true}).waitFor();
    await r.guest.locator('.play-over').getByText('You won!',{exact:true}).waitFor();
    console.log('PASS disconnect, reconnect, preserved game, checkmate and both results');
  } finally {await r.close()}
  r=await room();
  try {
    await move(r.host,'e2','e4'); await r.guest.locator('.bots-moves').getByText('e4',{exact:true}).waitFor();
    await move(r.guest,'e7','e5',true); await r.host.locator('.bots-moves').getByText('e5',{exact:true}).waitFor();
    await r.host.getByRole('button',{name:'Offer draw'}).click();
    await r.guest.getByRole('button',{name:'Accept',exact:true}).click();
    for(const p of [r.host,r.guest]) { await p.locator('.play-over').getByText('Draw by agreement',{exact:false}).waitFor(); await p.locator('.play-over-score').getByText('½–½').waitFor(); }
    console.log('PASS draw offer, acceptance and result for both players');
  } finally {await r.close()}
  r=await room();
  try {
    await r.host.waitForFunction(() => window.testState && window.testSocket?.readyState === WebSocket.OPEN);
    const cases=[['stalemate','1/2-1/2','Stalemate'],['insufficient','1/2-1/2','Insufficient material'],['repetition','1/2-1/2','Threefold repetition'],['fifty','1/2-1/2','Fifty-move rule'],['flag','0-1','Host ran out of time'],['resign','0-1','Host resigned']];
    for (const [reason,result,label] of cases) {
      await r.host.evaluate(({reason,result})=>window.testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...window.testMessage,state:{...window.testState,reason,result}})})),{reason,result});
      await r.host.locator('.play-over').getByText(label,{exact:false}).waitFor();
      assert.equal(await r.host.locator('.play-over-score').innerText(),result==='0-1'?'0–1':'½–½');
    }
    console.log('PASS simulated UI states: stalemate, material, repetition, 50 moves, flag, resignation');
  } finally {await r.close()}
  r=await room('de');
  try {
    await r.host.waitForFunction(() => window.testState && window.testSocket?.readyState === WebSocket.OPEN);
    const cases=[['checkmate','0-1','Schachmatt'],['stalemate','1/2-1/2','Patt'],['insufficient','1/2-1/2','Ungenügendes Material'],['repetition','1/2-1/2','Dreifache Stellungswiederholung'],['fifty','1/2-1/2','50-Züge-Regel'],['agreement','1/2-1/2','Remis durch Vereinbarung'],['flag','0-1','Bei Host ist die Zeit abgelaufen'],['resign','0-1','Host hat aufgegeben'],['abort','*','Die Partie wurde abgebrochen, bevor beide Seiten gezogen hatten.']];
    for (const [reason,result,label] of cases) {
      await r.host.evaluate(({reason,result})=>window.testSocket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify({...window.testMessage,state:{...window.testState,reason,result}})})),{reason,result});
      await r.host.locator('.play-over').getByText(label,{exact:false}).waitFor();
    }
    console.log('PASS German UI labels for all game-end reasons (simulated state)');
  } finally {await r.close()}
  r=await room();
  try {
    r.host.once('dialog', d=>d.accept()); await r.host.getByRole('button',{name:'Abort',exact:true}).click();
    for(const p of [r.host,r.guest]) await p.locator('.play-over').getByText('The game was aborted before both sides moved',{exact:false}).waitFor();
    console.log('PASS abort before both players moved');
  } finally {await r.close()}
} finally { await browser.close(); }
