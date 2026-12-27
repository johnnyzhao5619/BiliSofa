import {test,expect,type Page} from '@playwright/test';
import {setup} from '../w04-media-ui/fixture.ts';
// Two full rows from the last visit (12 cards each, reads held back) under three 继续观看 records.
async function rows(page:Page){
 await page.addInitScript(()=>{
  const at=Date.now(),cards=(p:string)=>Array.from({length:12},(_,i)=>({bvid:'BV'+p+String(i).padStart(9,'0'),title:'合成视频'+i,owner:'合成UP',durationSec:60,views:10}));
  localStorage.setItem('bilisofa.home-snapshot.v1',JSON.stringify({schema:1,shelves:{popular:{at,cards:cards('S')},ranking:{at,cards:cards('R')}}}));
  localStorage.setItem('bilisofa.local.v1.guest',JSON.stringify({schema:1,preferences:{resumePrompt:true,jumpSeconds:10},resume:Array.from({length:3},(_,i)=>({bvid:'BVC'+String(i).padStart(9,'0'),part:1,timeMs:3000,durationMs:9000,updatedAt:i+1}))}));
  const Native=window.Worker,post=Native.prototype.postMessage,lanes=new WeakSet<Worker>();window.Worker=class extends Native{constructor(u:string|URL,o?:WorkerOptions){super(u,o);if(/public-kernel-worker/.test(String(u)))lanes.add(this);}} as typeof Worker;
  Native.prototype.postMessage=function(this:Worker,...a:unknown[]){if(lanes.has(this))return;return post.apply(this,a as [unknown]);};
 });
 const errors=await setup(page,false);await expect(page.locator('[data-focus-id^=home-resume-]').first()).toBeFocused();return errors;
}
const at=(page:Page)=>page.evaluate(()=>{const a=document.activeElement as HTMLElement,r=a.getBoundingClientRect(),row=a.closest('[data-focus-row]')!;
 const whole=[...row.querySelectorAll('[data-focus-id]')].map(e=>e.getBoundingClientRect()).filter(b=>b.left>=0&&b.right<=innerWidth).map(b=>b.left+b.width/2);
 return {id:a.dataset.focusId!,x:r.left+r.width/2,left:r.left,right:r.right,top:r.top,bottom:r.bottom,whole};});
const press=async(page:Page,key:string)=>{await page.keyboard.press(key);await page.waitForTimeout(160);return at(page);};
test('F02 the focused card is always whole on the screen, and Up and Down go to the nearest card, also after a row was scrolled',async({page})=>{
 const errors=await rows(page);const seen=[];await press(page,'ArrowDown');
 for(let i=0;i<7;i++)seen.push(await press(page,'ArrowRight'));
 expect(seen.map(s=>s.id)).toEqual(Array.from({length:7},(_,i)=>'shelf-popular-BVS'+String(i+1).padStart(9,'0')));
 for(const key of ['ArrowDown','ArrowDown','ArrowUp','ArrowUp','ArrowUp']){const from=seen.at(-1)!,to=await press(page,key);seen.push(to);
  expect(Math.abs(to.x-from.x),`${key} ${from.id} -> ${to.id}`).toBeLessThanOrEqual(Math.min(...to.whole.map(x=>Math.abs(x-from.x)))+200);}
 for(const s of seen){expect(s.left,s.id).toBeGreaterThanOrEqual(0);expect(s.right,s.id).toBeLessThanOrEqual(1920);expect(s.top,s.id).toBeGreaterThanOrEqual(0);expect(s.bottom,s.id).toBeLessThanOrEqual(1080);}
 expect(seen.at(-1)!.id).toMatch(/^home-resume-|^continuing-all/);expect(errors).toEqual([]);
});
test('F02 going down through the narrow 分区 row and back returns to the same card; 随机播放 is one step above and returns too',async({page})=>{
 const errors=await rows(page);await press(page,'ArrowDown');await press(page,'ArrowRight');await press(page,'ArrowRight');const card=await press(page,'ArrowDown');expect(card.id).toBe('shelf-ranking-BVR000000002');
 expect((await press(page,'ArrowDown')).id).toMatch(/^shelf-category-/);expect((await press(page,'ArrowUp')).id).toBe(card.id);
 await press(page,'ArrowUp');const resume=await press(page,'ArrowUp');expect(resume.id).toMatch(/^home-resume-/);expect((await press(page,'ArrowUp')).id).toBe('home-random');expect((await press(page,'ArrowDown')).id).toBe(resume.id);expect(errors).toEqual([]);
});
