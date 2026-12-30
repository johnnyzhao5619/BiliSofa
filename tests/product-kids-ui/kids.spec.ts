import {readFileSync} from 'node:fs';
import {expect,test,type Page} from '@playwright/test';
import {setup} from '../product-library-ui/fixture.ts';
import {BASE,folder,homeDecoder,serveNas,tree,video} from '../product-polish-ui/nas-fixture.ts';
import {snapshot,tick} from '../w04-media-ui/fixture.ts';
// ADR-129: private folders and kids mode. Synthetic favourites, a synthetic NAS and the shared decoder; the PINs are made up here.
const NAS={base:BASE,control:BASE+'/ctl/ContentDir',name:'示例 NAS'},PIN='1357',HOUR=3600000;
const place=(id:string,title:string,above:string[])=>({device:NAS,folder:id,title,above}),SERIES=place('30','示例剧集',['20']);
const id=(page:Page,name:string)=>page.locator(`[data-focus-id=${name}]`),names=(page:Page)=>page.locator('.tv-nas-name'),kids=(page:Page)=>page.locator('.kid-card .row-name');
const opened=(page:Page)=>page.evaluate(()=>(globalThis as unknown as {nasOpened:string[]}).nasOpened),kept=(page:Page,key:string)=>page.evaluate(k=>localStorage.getItem(k)??'',key);
const playing=(page:Page)=>expect.poll(async()=>(await snapshot(page)).state,{timeout:15000}).toBe('PLAYING'),stopped=(page:Page)=>expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');
const end=(page:Page)=>page.evaluate(()=>(globalThis as unknown as {mediaFixture:{end():void}}).mediaFixture.end());
const enter=(page:Page,pin=PIN)=>page.evaluate(digits=>{for(const d of digits)document.querySelector<HTMLElement>(`.pin [data-focus-id="pin-${d}"]`)!.click();},pin);
const press=async(page:Page,...keys:string[])=>{for(const key of keys)await page.keyboard.press(key);};
const hide=(page:Page,hidden:boolean)=>page.evaluate(value=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>value});document.dispatchEvent(new Event('visibilitychange'));},hidden);
const leavePlayer=async(page:Page)=>{for(let i=0;i<3&&await page.locator('.tv-player').count();i++){await press(page,'Escape');await expect(page.locator('.tv-player:not(.vod-controls-hidden)')).toHaveCount(0);await page.waitForTimeout(500);}await expect(page.locator('.tv-player')).toHaveCount(0);};
const VOD=readFileSync('tests/w04-media-ui/vod-api-fixture.js','utf8').replace('__PGC__','1').replace('__FALLBACK__','off').replace("_vod_import_cookies(){throw Error('guest fixture must remain anonymous');}","_vod_import_cookies(){return 1;}").replace('code:-101,data:{isLogin:false','code:0,data:{isLogin:true,mid:101');
/** Signed in with one synthetic account, the NAS known. `store`: what the TV had kept. In kids mode nobody is asked who is watching. */
async function tv(page:Page,store:Record<string,unknown>={},kidsOn=false){
 await serveNas(page);await page.addInitScript(values=>{if(sessionStorage.getItem('kids-seeded'))return;sessionStorage.setItem('kids-seeded','1');for(const [key,value] of Object.entries(values))localStorage.setItem(key,JSON.stringify(value));},{'bilisofa.nas.server.v1':NAS,...store});
 const f=await setup(page,false);f.mode('folders');await page.route('**/pgc-read/probe.js',r=>r.fulfill({contentType:'text/javascript',body:VOD}));
 if(kidsOn)await expect(page.locator('.kids')).toBeVisible();else{await id(page,'launch-account-bili_101').click();await expect(page.locator('.tv-launch')).toHaveCount(0);}
 await homeDecoder(page);return f;
}
const FAVORITE={account:'bili_101',title:'<img src=x>收藏101'},kidsMode=(change:object={})=>({'bilisofa.kids.v1':{on:true,account:'bili_101',minutes:0,favorites:[FAVORITE],...change},'bilisofa.places.v1':{kids:[SERIES]}});
/** The PIN 1357 is chosen on the page, so that the app itself makes its hash. */
async function start(page:Page,store:Record<string,unknown>={}){const f=await tv(page,{'bilisofa.kids.v1':{on:false,account:'',minutes:0,favorites:[FAVORITE]},'bilisofa.places.v1':{kids:[SERIES]},...store});await id(page,'nav-kids').click();await id(page,'kids-start').click();await enter(page);await enter(page);await expect(page.locator('.kids')).toBeVisible();return f;}

test('ADR-129 a folder made private is gone from lists, random and 继续观看, and opens only with the PIN',async({page})=>{
 const {errors}=await tv(page);await id(page,'nav-nas').click();await expect(names(page)).toHaveText(['示例剧集','单独视频']);
 await id(page,'nas-item-1').click();await playing(page);await tick(page,700000);await page.waitForTimeout(400);await leavePlayer(page);await id(page,'nas-item-0').click();await expect(names(page).first()).toHaveText('第1集');await press(page,'Enter');await playing(page);await tick(page,900000);await page.waitForTimeout(400);await leavePlayer(page);
 // One place for all of it: the first time a PIN is chosen, then folders are ticked.
 await id(page,'nas-private').click();await expect(id(page,'pin-5')).toBeFocused();await press(page,'ArrowLeft','Enter');await expect(page.locator('.pin-dots')).toHaveAttribute('aria-label','已输入 1 位，共 4 位');await id(page,'pin-delete').click();
 await enter(page,'5555');await expect(page.locator('.pin [role=status]')).toContainText('不能都一样');await enter(page);await enter(page,'1358');await expect(page.locator('.pin [role=status]')).toContainText('两次不一样');await enter(page);await enter(page);
 await expect(page.locator('.tv-nas h1')).toHaveText('私密文件夹');await expect(id(page,'nas-add-private')).toBeFocused();await press(page,'Enter');await expect(id(page,'folder-0')).toHaveText('示例剧集');await expect(id(page,'folder-whole')).toHaveCount(0);await expect(id(page,'folder-0')).toBeFocused();await press(page,'Enter');await expect(id(page,'folder-0')).toHaveAttribute('aria-pressed','true');await press(page,'Escape');
 await expect(names(page)).toHaveText(['第1集','示例剧集']);await press(page,'Escape');await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');await expect(names(page)).toHaveText(['单独视频','单独视频']);expect(await page.evaluate(()=>JSON.stringify(localStorage))).not.toContain(PIN);
 await id(page,'nas-random').click();await playing(page);await id(page,'nas-next').click();await expect(page.locator('.tv-player-status')).toContainText('没有');expect((await opened(page)).slice(2)).toEqual(['v9.mkv']);await leavePlayer(page);
 await id(page,'nas-private').click();await expect(id(page,'pin-5')).toBeFocused();await enter(page,'1111');await expect(page.locator('.pin [role=status]')).toContainText('密码不对');await enter(page);await expect(page.locator('.tv-nas h1')).toHaveText('私密文件夹');
 // What was watched of it is here now, and goes on from its place.
 await expect(names(page)).toHaveText(['第1集','示例剧集']);await press(page,'Enter');await playing(page);await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(890000);await id(page,'nas-subtitles').click();await expect(id(page,'nas-online')).toHaveCount(0);await press(page,'Escape');await leavePlayer(page);
 await id(page,'nas-secret-0').click();await expect(page.locator('.tv-nas h1')).toHaveText('示例剧集');await expect(names(page)).toHaveText(['第1集','第2集','第10集']);await press(page,'Escape');await expect(page.locator('.tv-nas h1')).toHaveText('私密文件夹');
 // Leaving locks again.
 await press(page,'Escape');await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');await expect(names(page)).toHaveText(['单独视频','单独视频']);await id(page,'nas-private').click();await enter(page);await id(page,'nas-secret-0').click();await id(page,'nas-unhide').click();await expect(page.locator('#feedback')).toContainText('不再是私密');
 await id(page,'nas-home').click();await expect(names(page)).toContainText(['示例剧集']);expect(errors).toEqual([]);
});
test('ADR-129 another app in front locks what is private: the video closes, and its folder asks again',async({page})=>{
 await tv(page,{'bilisofa.places.v1':{private:[SERIES]}});await id(page,'nav-nas').click();await expect(names(page)).toHaveText(['单独视频']);await id(page,'nas-private').click();await enter(page);await enter(page);await id(page,'nas-secret-0').click();await expect(id(page,'nas-item-0')).toBeVisible();await id(page,'nas-item-0').click();await playing(page);
 await hide(page,true);await stopped(page);await hide(page,false);await expect(id(page,'pin-5')).toBeFocused();await expect(page.locator('.tv-player')).toHaveCount(0);await expect(names(page)).toHaveCount(0);
});
test('ADR-129 a grown-up ticks folders; children see only those, also after a restart, and the PIN ends it',async({page})=>{
 tree['30']!.push(folder('40','内层'));tree['40']=[video('v40','内层视频')];
 try{
  const {errors}=await tv(page);await id(page,'nav-kids').click();await expect(id(page,'kids-start')).toBeDisabled();await expect(id(page,'kids-favorite-4')).toBeVisible();await id(page,'kids-favorite-0').click();await expect(id(page,'kids-favorite-0')).toHaveAttribute('aria-pressed','true');
  await id(page,'kids-add').click();await expect(id(page,'folder-0')).toBeFocused();await press(page,'ArrowRight');await expect(page.locator('.vod-picker h2')).toHaveText('示例剧集');await expect(id(page,'folder-0')).toHaveText('内层');await press(page,'Escape');await expect(id(page,'folder-0')).toHaveText('示例剧集');await expect(id(page,'folder-0')).toBeFocused();await press(page,'Enter');await expect(id(page,'folder-0')).toHaveAttribute('aria-pressed','true');
  await press(page,'ArrowRight');await expect(id(page,'folder-0')).toHaveText('内层');await expect(id(page,'folder-0')).toHaveAttribute('aria-pressed','true');await press(page,'Enter');await expect(page.locator('#feedback')).toContainText('上一级已经勾选');await press(page,'Escape','Escape');await expect(id(page,'kids-place-0')).toContainText('示例剧集');
  // Going in: the first time a PIN is chosen for the way out.
  await id(page,'kids-start').focus();await press(page,'Enter');await enter(page);await enter(page);await expect(kids(page)).toHaveText([FAVORITE.title,'示例剧集']);await expect(page.locator('.tv-rail')).toHaveCount(0);await expect(id(page,'kids-0')).toBeFocused();
  await press(page,'ArrowRight','Enter');await expect(kids(page)).toHaveText(['内层','第1集','第2集','第10集']);await press(page,'Enter');await expect(kids(page)).toHaveText(['内层视频']);await press(page,'Escape');await expect(id(page,'kid-0')).toBeFocused();await press(page,'Escape');await expect(id(page,'kids-1')).toBeFocused();
  await press(page,'Escape');await expect(page.locator('.kids-exit')).toBeVisible();await expect(id(page,'exit-1')).toBeFocused();await press(page,'Enter');await expect(page.locator('.kids-exit')).toHaveCount(0);
  await page.reload();await expect(kids(page)).toHaveText([FAVORITE.title,'示例剧集']);await expect(page.locator('.tv-launch')).toHaveCount(0);await expect(page.locator('.kids-wait')).toHaveCount(0);await expect(page.locator('#feedback')).toHaveText('');await id(page,'kids-0').click();await expect(kids(page).first()).toHaveText('内容101 页1 项0');await press(page,'Escape');
  await id(page,'kids-leave').click();await enter(page,'0246');await expect(page.locator('.pin [role=status]')).toContainText('密码不对');await enter(page);await expect(id(page,'kids-more-0')).toBeFocused();await id(page,'kids-more-3').click();await expect(id(page,'nav-home')).toBeVisible();await expect(page.locator('#feedback')).toHaveText('已退出儿童模式');expect(errors).toEqual([]);
 }finally{tree['30']!.pop();delete tree['40'];}
});
test('ADR-129 a favourites folder plays without danmaku, comments or account buttons, part after part and video after video, with records of its own',async({page})=>{
 const {errors}=await tv(page,kidsMode(),true);await id(page,'kids-0').click();await expect(kids(page).first()).toHaveText('内容101 页1 项0');await id(page,'kid-0').click();await playing(page);
 const buttons=()=>page.locator('.tv-player button:visible:not(.vod-wake)').evaluateAll(all=>all.map(b=>(b as HTMLElement).dataset.focusId));expect((await buttons()).filter(b=>!['vod-previous','vod-toggle','vod-next','player-timeline'].includes(b!))).toEqual([]);
 await tick(page,4000);await page.waitForTimeout(400);await end(page);await expect.poll(async()=>(await snapshot(page)).opened).toBe(2);await playing(page);await tick(page,4000);await page.waitForTimeout(400);
 await id(page,'vod-next').click();await expect.poll(async()=>(await snapshot(page)).opened).toBe(3);await playing(page);await expect.poll(()=>kept(page,'bilisofa.kids-clips.v1')).toContain('项2');
 await tick(page,4000);await page.waitForTimeout(400);await leavePlayer(page);await stopped(page);await press(page,'Escape');await expect(kids(page)).toHaveText(['内容101 页1 项2','内容101 页1 项0',FAVORITE.title,'示例剧集']);await expect(page.locator('.kids-half .row-name')).toHaveText(['内容101 页1 项2','内容101 页1 项0']);await expect(page.locator('.kid-pile .row-name')).toHaveText([FAVORITE.title,'示例剧集']);await expect(page.locator('.kids h2')).toHaveText(['接着看','选一个来看']);
 for(const owner of ['guest','bili_101'])expect(await kept(page,'bilisofa.local.v1.'+owner)).not.toContain('BV');
 // Goes on in the part where it was left, without a question.
 await id(page,'recent-1').click();await playing(page);await expect(page.locator('.tv-player')).toContainText('合成完整视频 · P2');await expect(page.locator('.vod-picker')).toHaveCount(0);await leavePlayer(page);expect(errors).toEqual([]);
});
test('ADR-129 a video pressed while its folder is still being read plays, no false alarm, and the unread ones still follow',async({page})=>{
 await tv(page,kidsMode(),true);await page.route('**/library/probe.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('tests/favorites-ui/native-fixture.js','utf8').replace('__VARIANT__','normal').replace("'AUTH:response:'+op);},0)","'AUTH:response:'+op);},op===4&&input.endsWith('|2')?1500:0)").replace('Number(uid)*100+i).padStart','Number(uid)*100+i+(p-1)*4).padStart')}));
 await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await id(page,'kid-0').click();await playing(page);await page.waitForTimeout(2500);await playing(page);await expect(page.locator('.kids>.status.sorry')).toHaveCount(0);
 // Two parts, then every video of the folder that was not on the screen yet.
 await leavePlayer(page);await expect(page.locator('.kids>.status.sorry')).toHaveCount(0);await expect(kids(page)).toHaveCount(6);await expect(id(page,'kid-0')).toBeFocused();
 await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await id(page,'kid-2').click();await playing(page);await end(page);await expect.poll(async()=>(await snapshot(page)).opened).toBe(2);await playing(page);await end(page);await expect.poll(async()=>(await snapshot(page)).opened,{timeout:15000}).toBe(3);await playing(page);await expect.poll(()=>kept(page,'bilisofa.kids-clips.v1')).toContain('页2');
});
/** Three videos on every page; reading the second twenty of them takes `ms`, so the folder is still half read when a video is pressed. */
const longFolder=(page:Page,ms:number)=>page.route('**/library/probe.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('tests/favorites-ui/native-fixture.js','utf8').replace('__VARIANT__','normal').replace("'AUTH:response:'+op);},0)",`'AUTH:response:'+op);},op===4&&input.endsWith('|2')?${ms}:0)`).replace('Number(uid)*100+i).padStart','Number(uid)*100+i+(p-1)*4).padStart')}));
test('ADR-129 one video after the other plays while its folder is only half read: the page never reads into a playing video',async({page})=>{
 await tv(page,kidsMode(),true);await longFolder(page,60000);await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await id(page,'kid-0').click();
 // Two parts each; the third video follows at once, from what was read for the second.
 for(let turn=1;turn<=5;turn++){await expect.poll(async()=>await page.locator('.tv-player-status').textContent()==='播放未完成，按播放键重试'?'failed':(await snapshot(page)).opened,{timeout:15000}).toBe(turn);await playing(page);if(turn<5)await end(page);}
});
/** Bilibili answers for these videos with another video's details, until they are taken out of the set. */
async function spoiled(page:Page){const bad=new Set<string>();await page.route('**/pgc-read/probe.js',async r=>{await r.fulfill({contentType:'text/javascript',body:VOD.replace('data:{bvid,cid:111,',`data:{bvid:${JSON.stringify([...bad])}.includes(bvid)?'BV0000000009':bvid,cid:111,`)});});return bad;}
const LOST='播放未完成，按播放键重试',told=(page:Page)=>page.locator('.tv-player-status');
test('ADR-129 a video that will not open can be tried again with play, or skipped both ways, without leaving the player',async({page})=>{
 await tv(page,kidsMode(),true);const bad=await spoiled(page);bad.add('BV0000010102');await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await id(page,'kid-1').click();
 // The play button has the focus and is the way to try again.
 await expect(told(page)).toHaveText(LOST);await expect(id(page,'vod-toggle')).toBeFocused();for(const key of ['vod-previous','vod-toggle','vod-next'])await expect(id(page,key)).toBeEnabled();
 await press(page,'Enter');await expect(told(page)).not.toHaveText(LOST);await expect(told(page)).toHaveText(LOST);await expect(id(page,'vod-toggle')).toBeFocused();
 await press(page,'ArrowRight','Enter');await playing(page);await expect.poll(()=>kept(page,'bilisofa.kids-clips.v1')).toMatch(/^\[\{"bvid":"BV0000010103"/);
 // Back over the lost one to the first of the folder, which has nothing before it.
 await id(page,'vod-previous').click();await expect(told(page)).toHaveText(LOST);await id(page,'vod-previous').click();await playing(page);await expect.poll(()=>kept(page,'bilisofa.kids-clips.v1')).toMatch(/^\[\{"bvid":"BV0000010100"/);await expect(id(page,'vod-previous')).toBeDisabled();
 await id(page,'vod-next').click();await playing(page);await expect(page.locator('.tv-player')).toContainText('· P2');await id(page,'vod-next').click();await expect(told(page)).toHaveText(LOST);await expect(id(page,'vod-toggle')).toBeFocused();
 bad.clear();await press(page,'Enter');await playing(page);await expect(page.locator('.vod-panel>.sorry')).toHaveCount(0);await leavePlayer(page);await expect(id(page,'kid-1')).toBeFocused();
});
test('ADR-129 a video that breaks off for good half way goes on from there with play',async({page})=>{
 await tv(page,kidsMode(),true);await id(page,'kids-0').click();await id(page,'kid-0').click();await playing(page);await tick(page,5000);await page.waitForTimeout(400);
 // The line, the quality and two reconnections come first, as ever.
 await page.evaluate(()=>{const f=(globalThis as unknown as {mediaFixture:{fail():void}}).mediaFixture;(globalThis as unknown as {breaking:unknown}).breaking=setInterval(()=>f.fail(),300);});await expect(told(page)).toHaveText('网络连接中断，按播放键重试',{timeout:20000});await page.evaluate(()=>clearInterval((globalThis as unknown as {breaking:number}).breaking));
 await expect(id(page,'vod-toggle')).toBeFocused();await press(page,'Enter');await playing(page);await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(0);
});
test('ADR-129 the sofa pressed before the folder showed anything: its cards are there after the video',async({page})=>{
 await tv(page,kidsMode(),true);await longFolder(page,0);await page.reload();await homeDecoder(page);await expect(id(page,'kids-0')).toBeVisible();
 await page.evaluate(()=>{for(const key of ['kids-0','kids-pick'])document.querySelector<HTMLElement>(`[data-focus-id=${key}]`)!.click();});await playing(page);await leavePlayer(page);await expect(kids(page)).toHaveCount(6);await expect(id(page,'kids-again')).toHaveCount(0);
});
test('ADR-129 a card pressed while the next video is still being looked for wins; only that one opens',async({page})=>{
 await tv(page,kidsMode(),true);await longFolder(page,1500);await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await id(page,'kid-3').click();await playing(page);await id(page,'vod-next').click();await expect.poll(async()=>(await snapshot(page)).opened).toBe(2);await playing(page);await id(page,'vod-next').click();
 await expect(page.locator('.tv-player')).toHaveCount(0);await id(page,'kid-0').click();await playing(page);await page.waitForTimeout(2500);await playing(page);expect((await snapshot(page)).opened).toBe(3);await expect(page.locator('.tv-player')).toHaveCount(1);await expect(page.locator('.kids>.status.sorry')).toHaveCount(0);
});
/** The first video of the folder has two parts, as the player's own data says. */
const series=(page:Page)=>page.route('**/library/probe.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('tests/favorites-ui/native-fixture.js','utf8').replace('__VARIANT__','normal').replace('pages:[{id:900,page:1,duration:20}]','pages:Array.from({length:i?1:2},(_,n)=>({id:900+n,page:n+1,duration:20}))')}));
test('ADR-129 the sofa draws from every part of every video in a folder, each once; a video of several parts opens like a folder',async({page})=>{
 await tv(page,kidsMode(),true);await series(page);await page.reload();await homeDecoder(page);await id(page,'kids-0').click();await expect(page.locator('.kid-count').first()).toHaveText('2 集');await expect(id(page,'kids-pick')).toContainText('从这里选');
 // Three videos, one of two parts: four turns, then it is over.
 await id(page,'kids-pick').click();const seen=new Set<string>();for(let turn=1;turn<=4;turn++){await expect.poll(async()=>(await snapshot(page)).opened,{timeout:15000}).toBe(turn);await playing(page);seen.add(JSON.parse(await kept(page,'bilisofa.kids-clips.v1'))[0].bvid+await page.locator('.tv-player').innerText().then(t=>/P[12]/.exec(t)?.[0]));await end(page);}
 await expect(page.locator('.tv-player')).toHaveCount(0);expect(seen.size).toBe(4);
 await id(page,'kid-0').click();await expect(kids(page)).toHaveText(['第 1 集','第 2 集']);await expect(id(page,'kid-0')).toBeFocused();await id(page,'kids-pick').click();await playing(page);await end(page);await expect.poll(async()=>(await snapshot(page)).opened).toBe(6);await playing(page);await end(page);await expect(page.locator('.tv-player')).toHaveCount(0);
 // Pressing a number plays that part, and after the last one the folder goes on.
 await id(page,'kid-1').click();await playing(page);await expect(page.locator('.tv-player')).toContainText('· P2');await tick(page,4000);await page.waitForTimeout(400);await leavePlayer(page);await expect(kids(page)).toHaveText(['第 1 集','第 2 集']);await expect(id(page,'kid-1').locator('progress')).toBeVisible();await press(page,'Escape');await expect(id(page,'kid-0')).toBeFocused();await expect(kids(page).first()).toHaveText('内容101 页1 项0');
});
test('ADR-129 children are somebody who watches: one press on the first screen goes in, Back and the PIN lead out',async({page})=>{
 await tv(page,{'bilisofa.kids.v1':{on:false,account:'',minutes:0,favorites:[FAVORITE]},'bilisofa.places.v1':{kids:[SERIES]}});await page.reload();await id(page,'launch-kids').click();await expect(id(page,'pin-5')).toBeFocused();await press(page,'Escape');await expect(id(page,'launch-kids')).toBeFocused();await press(page,'Enter');await enter(page);await enter(page);
 await expect(kids(page)).toHaveText([FAVORITE.title,'示例剧集']);await expect(page.locator('.tv-launch')).toHaveCount(0);await id(page,'kids-0').click();await expect(kids(page).first()).toHaveText('内容101 页1 项0');await press(page,'Escape');await press(page,'Escape');await expect(id(page,'exit-1')).toBeFocused();
 await press(page,'ArrowRight','ArrowRight');await expect(id(page,'exit-2')).toBeFocused();await press(page,'ArrowUp');await expect(id(page,'exit-0')).toBeFocused();await press(page,'ArrowDown');await expect(id(page,'exit-2')).toBeFocused();await press(page,'Enter');await expect(page.locator('.pin h2')).toHaveText('输入密码，退出儿童模式');await enter(page,'0246');expect(JSON.parse(await kept(page,'bilisofa.kids.v1')).on).toBe(true);await enter(page);
 await expect(id(page,'nav-home')).toBeVisible();await expect(page.locator('#feedback')).toHaveText('已退出儿童模式');await expect(page.locator('.kids')).toHaveCount(0);expect(JSON.parse(await kept(page,'bilisofa.kids.v1')).on).toBe(false);
});
test('ADR-129 the first screen always has a way to kids mode; with nothing chosen yet it leads to the choice, with the account’s favourites',async({page})=>{
 const {errors}=await tv(page);await page.reload();await expect(id(page,'launch-kids')).toContainText('先选孩子能看的');await id(page,'launch-kids').click();await expect(id(page,'kids-start')).toBeDisabled();await expect(page.locator('.tv-launch')).toHaveCount(0);await expect(id(page,'kids-favorite-4')).toBeVisible();await expect(id(page,'kids-limit')).toBeFocused();
 await id(page,'kids-favorite-0').click();await page.reload();await expect(id(page,'launch-kids')).toContainText('只看勾选好的');expect(errors).toEqual([]);
});
test('ADR-129 the sofa picks a video, and children never see what is private',async({page})=>{
 await tv(page,{...kidsMode({favorites:[]}),'bilisofa.places.v1':{kids:[SERIES,place('20','我的 NAS',[])],private:[SERIES]}},true);await expect(kids(page)).toHaveText(['我的 NAS']);await id(page,'kids-0').click();await expect(kids(page)).toHaveText(['单独视频']);
 await id(page,'kids-pick').click();await playing(page);expect(await opened(page)).toEqual(['v9.mkv']);await end(page);await expect(page.locator('.tv-player')).toHaveCount(0);await expect(page.locator('.vod-picker')).toHaveCount(0);
});
test('ADR-129 a time limit: a video that is nearly over still ends, then the sofa sleeps until the PIN gives more',async({page})=>{
 await start(page,{'bilisofa.kids.v1':{on:false,account:'',minutes:15,favorites:[FAVORITE]}});await expect(page.locator('.kids-until')).toContainText('还有 15 分钟');await press(page,'Enter');await expect(id(page,'kids-clock')).toBeVisible();
 // Five seconds are left; a pause costs nothing.
 await page.evaluate(()=>localStorage.setItem('bilisofa.kids-time.v1',JSON.stringify({day:new Date().toDateString(),ms:895000})));await page.reload();await homeDecoder(page);await expect(id(page,'kids-1')).toBeVisible();await page.waitForTimeout(5500);await expect(page.locator('.kids-rest')).toHaveCount(0);
 await id(page,'kids-1').click();await id(page,'kid-0').click();await playing(page);await tick(page,HOUR-300000);await expect(page.locator('.kids-corner')).toHaveClass(/seen/);await page.waitForTimeout(6000);await playing(page);
 await end(page);await expect(page.locator('.kids-rest')).toBeVisible();await expect(page.locator('.tv-player')).toHaveCount(0);await page.reload();await expect(page.locator('.kids-rest')).toBeVisible();await expect(id(page,'kids-leave')).toBeFocused();
 await press(page,'Enter');await enter(page);await id(page,'kids-more-0').click();await id(page,'kids-now-1').click();await expect(page.locator('.kids-until')).toContainText('还有 15 分钟');await expect(page.locator('.kids-rest')).toHaveCount(0);
 // In the middle of a long video the time is simply over.
 await page.evaluate(()=>localStorage.setItem('bilisofa.kids-time.v1',JSON.stringify({day:new Date().toDateString(),ms:899000,limit:15})));await page.reload();await homeDecoder(page);await id(page,'recent-0').or(id(page,'kids-1')).first().click();if(await id(page,'kid-0').count())await id(page,'kid-0').click();await playing(page);await tick(page,60000);await expect(page.locator('.kids-rest')).toBeVisible({timeout:10000});await stopped(page);
});
test('ADR-129 the parents’ menu changes the choice without leaving kids mode; walking away brings the children’s page back',async({page})=>{
 await start(page);await id(page,'kids-leave').click();await enter(page);await id(page,'kids-more-2').click();await expect(id(page,'kids-place-0')).toBeVisible();await expect(page.locator('.tv-rail')).toHaveCount(0);await id(page,'kids-place-0').click();await expect(id(page,'kids-place-0')).toHaveCount(0);
 await press(page,'Escape');await expect(kids(page)).toHaveText([FAVORITE.title]);expect(JSON.parse(await kept(page,'bilisofa.kids.v1')).on).toBe(true);
 await id(page,'kids-leave').click();await enter(page);await id(page,'kids-more-2').click();await expect(id(page,'kids-start')).toBeVisible();await hide(page,true);await hide(page,false);await expect(id(page,'kids-start')).toHaveCount(0);await expect(kids(page)).toHaveText([FAVORITE.title]);
});
test('ADR-129 without the account children still have the videos at home, and the sofa sends for a grown-up',async({page})=>{
 await tv(page,kidsMode({account:'bili_102',favorites:[{account:'bili_102',title:'动画'}]}),true);await expect(kids(page)).toHaveText(['动画','示例剧集']);await expect(page.locator('.kids-wait')).toHaveCount(0);await id(page,'kids-0').click();await expect(page.locator('.kids>.status.sorry')).toContainText('去叫大人来帮忙');await expect(page.locator('.tv-rail')).toHaveCount(0);
 await press(page,'Escape');await id(page,'kids-1').click();await id(page,'kid-0').click();await playing(page);
});
