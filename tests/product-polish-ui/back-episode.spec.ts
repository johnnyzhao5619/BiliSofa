import {test,expect,type Page} from '@playwright/test';
import {readFileSync} from 'node:fs';
import {setup,snapshot} from '../w04-media-ui/fixture.ts';
import {setup as accountSetup} from '../product-season-ui/season-helpers.ts';
import {start,playFromShelf} from './polish-helpers.ts';
const wake=(page:Page)=>page.locator('[data-focus-id=vod-show-controls]');
/** One Back hides the control row and it stays hidden, although the player keeps updating several times a second. */
async function backHides(page:Page){await page.keyboard.press('Escape');await expect(wake(page)).toBeFocused();await page.waitForTimeout(800);await expect(wake(page)).toBeFocused();expect((await snapshot(page)).state).toBe('PLAYING');}
test('R24 Back hides the controls while 从头播放 is offered, OK then returns to 暂停, and the next Back leaves',async({page})=>{
 const errors=await start(page);await expect.poll(async()=>(await snapshot(page)).time,{timeout:8000}).toBeGreaterThanOrEqual(3600);
 await page.keyboard.press('Escape');await page.keyboard.press('Escape');await expect(page.locator('[data-focus-id^=shelf-popular-]').first()).toBeFocused();
 await playFromShelf(page,600000);await expect(page.locator('[data-focus-id=vod-start-over]')).toBeFocused();
 await backHides(page);await expect(page.locator('[data-focus-id=vod-start-over]')).toHaveCount(0,{timeout:10000});await expect(wake(page)).toBeFocused();
 await page.keyboard.press('Enter');await expect.poll(async()=>(await snapshot(page)).state).toBe('PAUSED');await expect(page.locator('[data-focus-id=vod-toggle]')).toBeFocused();
 await page.keyboard.press('Enter');await expect.poll(async()=>(await snapshot(page)).state).toBe('PLAYING');
 await backHides(page);await page.keyboard.press('Escape');await expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');expect(errors).toEqual([]);
});
test('R24 Back hides the controls while the account state is still being read',async({page})=>{
 // The interaction Worker never answers, so the read stays pending for the whole check.
 await page.route('**/interaction-worker.js',r=>r.fulfill({contentType:'text/javascript',body:'onmessage=()=>{};'}));
 const f=await accountSetup(page,true);await playFromShelf(page,600000);await expect(page.getByText(/正在读取账号互动状态/)).toBeVisible();
 await backHides(page);expect(f.errors).toEqual([]);
});
const episode=(answer:string)=>readFileSync('tests/w04-media-ui/vod-api-fixture.js','utf8').replace('__PGC__','1').replace('__FALLBACK__','off')
 .replace('cid:111,state:0,',"cid:111,redirect_url:'https://www.example.test/bangumi/play/ep11',state:0,").replace("{cid:222,page:2,from:'vupload',part:'第二P',duration:9}",'')
 .replace("error_code:0,type:'DASH',is_preview:0",answer);
for(const [name,answer,denied] of [['plays from its own episode source',"error_code:0,type:'DASH',is_preview:0",false],['that needs a membership says so',"error_code:-10403,type:'MP4',is_preview:1",true]] as const)
 test(`R25 a popular card that is a bangumi episode ${name}`,async({page})=>{
  const errors=await setup(page,false);await page.route('**/pgc-read/probe.js',r=>r.fulfill({contentType:'text/javascript',body:episode(answer)}));
  if(!denied)await playFromShelf(page);
  else{await page.locator('[data-focus-id^=shelf-popular-]').first().click();await expect(page.getByText('当前账号没有该内容的播放权限')).toBeVisible();expect((await snapshot(page)).opened).toBe(0);await page.keyboard.press('Escape');await expect(page.locator('[data-focus-id^=shelf-popular-]').first()).toBeFocused();}
  expect(errors).toEqual([]);
 });
