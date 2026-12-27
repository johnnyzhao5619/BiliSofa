import {readFileSync} from 'node:fs';
import {test,expect,type Page} from '@playwright/test';
import {setup,snapshot,tick} from '../w04-media-ui/fixture.ts';
const BASE='http://192.168.1.20:8200',HOUR=3600000;
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const folder=(id:string,title:string)=>`<container id="${id}"><dc:title>${title}</dc:title></container>`;
const video=(id:string,title:string,date='2026-01-01')=>`<item id="${id}"><dc:title>${title}</dc:title><dc:date>${date}T08:00:00</dc:date><res protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_TN">${BASE}/Thumbnails/${id}.jpg</res><res duration="1:00:00.000" resolution="1920x1080" protocolInfo="http-get:*:video/x-matroska:*">${BASE}/MediaItems/${id}.mkv</res></item>`;
const element=(id:number[],body:number[]):number[]=>[...id,0x40|body.length>>8,body.length&255,...body],words=(s:string)=>[...Buffer.from(s)];
const entry=(number:number,type:number,codec:string,name:string,setup='')=>element([0xae],[...element([0xd7],[number]),...element([0x83],[type]),...element([0x86],words(codec)),...element([0x53,0x6e],words(name)),...(setup?element([0x63,0xa2],words(setup)):[])]);
const ASS='[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n[V4+ Styles]\nFormat: Name, Fontsize, PrimaryColour, OutlineColour, Outline, Alignment, MarginL, MarginR, MarginV\nStyle: Default,60,&H00FFFFFF,&H00000000,2,2,10,10,40\nStyle: Top,40,&H0000FFFF,&H00000000,2,8,10,10,30';
// Subtitles from the start to nearly the end: an ASS line below, one above, a sign at a place, and one Blu-ray picture of 1000 × 2 dots.
const u16=(n:number)=>[n>>8&255,n&255],part=(type:number,body:number[])=>[type,...u16(body.length),...body],ROW=[0,0xc0|1000>>8,1000&255,1,0,0],PICTURE=[...part(0x16,[...u16(1920),...u16(1080),16,0,1,0x80,0,0,1,0,0,0,0,...u16(460),...u16(900)]),...part(0x14,[0,0,1,235,128,128,255]),...part(0x15,[0,0,0,0xc0,0,0,16,...u16(1000),0,2,...ROW,...ROW]),...part(0x80,[])];
const shown=(track:number,data:number[])=>element([0xa0],[...element([0xa1],[0x80|track,0,0,0,...data]),...element([0x9b],[0,0x35,0x67,0xe0])]);
const MKV=Buffer.from([...element([0x1a,0x45,0xdf,0xa3],[1]),...element([0x18,0x53,0x80,0x67],[...element([0x16,0x54,0xae,0x6b],[...entry(1,2,'A_AC3','国语配音'),...entry(2,2,'A_AAC','英语原声'),...entry(3,17,'S_TEXT/UTF8','中文字幕'),...entry(4,17,'S_TEXT/ASS','特效字幕',ASS),...entry(5,17,'S_HDMV/PGS','蓝光字幕'),...entry(6,17,'S_TEXT/WEBVTT','其他')]),
 ...element([0x1f,0x43,0xb6,0x75],[...element([0xe7],[0]),...shown(3,words('普通字幕')),...shown(4,words('0,0,Default,,0,0,0,,下面{\\c&H0000FF&}红字')),...shown(4,words('1,0,Top,,0,0,0,,上面')),...shown(4,words('2,1,Default,,0,0,0,,{\\pos(300,200)\\an7}招牌')),...shown(5,PICTURE)])])]);
const tree:Record<string,string[]>={'0':[folder('1','Music'),folder('2','Videos')],'2':[folder('20','Folder')],'20':[folder('30','示例剧集'),video('v9','单独视频')],'30':[video('v10','第10集'),video('v2','第2集','2026-03-01'),video('v1','第1集')]};
/** A synthetic DLNA server at one address; every other address of the network refuses. The decoder is the shared fixture. */
async function nas(page:Page,state={down:false},signedIn=false){
 const asked:string[]=[];
 await page.route(/^http:\/\/192\.168\.1\.\d+:(8200|9000)\//,async route=>{
  const url=route.request().url();asked.push(url);if(state.down||!url.startsWith(BASE))return route.abort();
  const headers={'Access-Control-Allow-Origin':'*'};
  if(url.endsWith('.jpg'))return route.fulfill({contentType:'image/svg+xml',body:'<svg xmlns="http://www.w3.org/2000/svg" width="16" height="9"><rect width="16" height="9" fill="#345"/></svg>'});
  if(url.endsWith('.mkv')){const [,from,to]=/bytes=(\d+)-(\d+)/.exec(route.request().headers().range??'')??[];return route.fulfill({status:206,headers,contentType:'video/x-matroska',body:MKV.subarray(Number(from??0),Number(to??1e9)+1)});}
  if(url.endsWith('/rootDesc.xml'))return route.fulfill({headers,contentType:'text/xml',body:'<root><device><friendlyName>示例 NAS</friendlyName><service><serviceType>urn:schemas-upnp-org:service:ContentDirectory:1</serviceType><controlURL>/ctl/ContentDir</controlURL></service></device></root>'});
  const body=route.request().postData()??'',rows=tree[/<ObjectID>([^<]*)</.exec(body)?.[1]??'']??[];
  return route.fulfill({headers,contentType:'text/xml',body:`<Result>${esc(`<DIDL-Lite>${rows.join('')}</DIDL-Lite>`)}</Result><NumberReturned>${rows.length}</NumberReturned><TotalMatches>${rows.length}</TotalMatches>`});
 });
 if(signedIn){
  await page.route('**/identity/manifest.json',r=>r.fulfill({body:'{}'}));await page.route('**/identity/probe.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('tests/identity-ui/native-fixture.js','utf8').replace('__VARIANT__','normal')}));
  await page.addInitScript(()=>{const secret=JSON.stringify({schema:1,id:'bili_101',uid:'101',name:'合成101',expiresAt:Date.now()+600000,cookieLines:'.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tsynthetic-only\n.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t'+'a'.repeat(32)+'\n.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t101\n'});Object.assign(globalThis,{tizen:{keymanager:{getData({name}:{name:string}){if(name!=='bilisofa.session.v1.slot0')throw {name:'NotFoundError'};return secret;},saveData(){},removeData(){}}}});});
 }
 const errors=await setup(page,false);if(signedIn){await page.locator('[data-focus-id=launch-account-bili_101]').click();await expect(page.locator('.tv-launch')).toHaveCount(0);}else await expect(page.locator('[data-focus-id^=shelf-popular-]').first()).toBeFocused();
 await page.evaluate(hour=>{const g=globalThis as unknown as {webapis:{avplay:Record<string,unknown>};mediaFixture:{duration(ms:number):void};nasOpened:string[];nasTracks:string[];tizen:unknown};
  g.nasOpened=[];g.nasTracks=[];g.mediaFixture.duration(hour);const a=g.webapis.avplay,open=a.open as (u:string)=>void;
  a.open=(u:string)=>{const own=u.startsWith('http://192.168.1.20:8200/MediaItems/');if(own)g.nasOpened.push(u.split('/').pop()!);open(own?'http://127.0.0.1:40324/'+'a'.repeat(32)+'/manifest.mpd':u);};
  const tracks=[{index:1,type:'AUDIO',extra_info:'{"language":"chi","fourCC":"AC3"}'},{index:2,type:'AUDIO',extra_info:'{"language":"eng","fourCC":"audio/x-aac"}'},{index:3,type:'TEXT',extra_info:'{"track_lang":"","fourCC":"text/plain"}'}];
  a.getTotalTrackInfo=()=>tracks;a.getCurrentStreamInfo=()=>tracks.slice(0,1);a.setSelectTrack=(type:string,index:number)=>g.nasTracks.push(type+index);a.setDisplayMethod=(mode:string)=>g.nasTracks.push(mode);
  g.tizen={...g.tizen as object,systeminfo:{getPropertyValue:(name:string,ok:(v:unknown)=>void,no:()=>void)=>name==='WIFI_NETWORK'?ok({status:'ON',ipAddress:'192.168.1.7'}):no()}};
 },HOUR);
 return {errors,asked,state};
}
const id=(page:Page,name:string)=>page.locator(`[data-focus-id=${name}]`);
const opened=(page:Page)=>page.evaluate(()=>(globalThis as unknown as {nasOpened:string[]}).nasOpened);
async function find(page:Page){await id(page,'nav-nas').click();await expect(id(page,'nas-find')).toBeFocused();await page.keyboard.press('Enter');await expect(id(page,'nas-item-0')).toBeFocused({timeout:20000});}
const playing=(page:Page)=>expect.poll(async()=>(await snapshot(page)).state).toBe('PLAYING');
test('ADR-121 finding the NAS opens its video folders; folders, Back and the remembered NAS work with the remote',async({page})=>{
 const {errors,asked}=await nas(page);await find(page);
 await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');await expect(page.locator('.tv-nas-name')).toHaveText(['示例剧集','单独视频']);await expect(page.locator('.tv-status')).toHaveText('1 个文件夹 · 1 个视频');
 expect(asked.every(url=>/^http:\/\/192\.168\.1\.\d+:(8200|9000)\//.test(url))).toBe(true);
 await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name')).toHaveText(['第1集','第2集','第10集']);await expect(id(page,'nas-item-0')).toBeFocused();
 await page.keyboard.press('ArrowRight');await expect(id(page,'nas-item-1')).toBeFocused();await page.keyboard.press('ArrowUp');await expect(id(page,'nas-random')).toBeFocused();
 await page.keyboard.press('Escape');await expect(page.locator('.tv-nas-name')).toHaveText(['示例剧集','单独视频']);await expect(id(page,'nas-item-0')).toBeFocused();
 await page.keyboard.press('Escape');await expect(id(page,'nav-nas')).toBeFocused();
 await page.reload();await id(page,'nav-nas').click();await expect(page.locator('.tv-nas-name')).toHaveText(['示例剧集','单独视频']);expect(errors).toEqual([]);
});
test('ADR-121 a video plays, switches audio, continues where it stopped and goes on to the next one',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');
 await playing(page);await expect(page.locator('.tv-player-title')).toHaveText('第1集');await expect(page.locator('.tv-player-badge')).toHaveText('1 / 3');await expect(id(page,'nas-toggle')).toBeFocused();
 await id(page,'nas-audio').click();await expect(page.locator('.vod-grid button')).toHaveText([/中文 · AC3/,/英语 · AAC/]);await expect(id(page,'nas-track-0')).toBeFocused();
 await page.keyboard.press('ArrowRight');await expect(id(page,'nas-track-1')).toBeFocused();await page.keyboard.press('Enter');
 await expect.poll(()=>page.evaluate(()=>(globalThis as unknown as {nasTracks:string[]}).nasTracks.at(-1))).toBe('AUDIO2');
 await tick(page,900000);await page.waitForTimeout(400);await page.keyboard.press('Escape');await page.keyboard.press('Escape');await expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');
 await expect(id(page,'nas-item-0')).toBeFocused();await expect(page.locator('.tv-nas-detail').first()).toContainText('看到 15:0');
 await page.keyboard.press('Enter');await playing(page);await expect(page.locator('.tv-player-status')).toContainText('已从 15:0');await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(890000);
 await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{end():void}}).mediaFixture.end());await expect(page.locator('.tv-player-title')).toHaveText('第2集');await playing(page);
 expect(await opened(page)).toEqual(['v1.mkv','v1.mkv','v2.mkv']);expect(errors).toEqual([]);
});
test('ADR-121 播放记录: ask, start again, record nothing and clear, all with the remote',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');const first=page.locator('.tv-nas-detail').first(),status=page.locator('.tv-player-status');
 const mode=async(n:number)=>{await id(page,'nas-records').click();await id(page,`nas-records-menu-${n}`).focus();await page.keyboard.press('Enter');await expect(id(page,'nas-records')).toBeFocused();};
 const leave=async()=>{for(let i=0;i<3&&await id(page,'nas-toggle').count();i++)await page.keyboard.press('Escape');await expect(id(page,'nas-item-0')).toBeFocused();};
 const start=async()=>{await id(page,'nas-item-0').focus();await page.keyboard.press('Enter');};
 await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await start();await playing(page);await tick(page,900000);await page.waitForTimeout(400);await leave();await expect(first).toContainText('看到 15:0');
 await id(page,'nas-records').click();await expect(id(page,'nas-records-menu-0')).toBeFocused();await expect(id(page,'nas-records-menu-0')).toHaveAttribute('aria-pressed','true');await page.keyboard.press('Escape');await expect(id(page,'nas-records')).toBeFocused();
 await mode(1);await start();await expect(id(page,'nas-resume-0')).toBeFocused();await expect(id(page,'nas-resume-0')).toContainText('从 15:0');await page.keyboard.press('Escape');await expect(id(page,'nas-item-0')).toBeFocused();expect((await snapshot(page)).state).toBe('NONE');
 await start();await page.keyboard.press('Enter');await playing(page);await expect(status).toContainText('已从 15:0');await leave();
 await start();await expect(id(page,'nas-resume-0')).toBeFocused();await id(page,'nas-resume-1').focus();await page.keyboard.press('Enter');await playing(page);await expect(status).not.toContainText('已从');await leave();
 await mode(2);await start();await playing(page);await expect(status).not.toContainText('已从');await leave();await expect(first).toContainText('看到 15:0');
 await mode(3);await expect(first).not.toContainText('看到');await start();await playing(page);await tick(page,1200000);await page.waitForTimeout(400);await leave();await expect(first).not.toContainText('看到');
 await mode(0);await expect(first).toContainText('看到 15:0');await mode(4);await expect(first).not.toContainText('看到');expect(errors).toEqual([]);
});
test('ADR-121 随机播放 goes through nested folders without a repeat, and an unsupported file says so and is skipped',async({page})=>{
 const {errors}=await nas(page);await find(page);await id(page,'nas-random').click();await playing(page);await expect(page.locator('.tv-player-badge')).toHaveText('随机播放');
 await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{failPrepare(n:number):void}}).mediaFixture.failPrepare(1));
 await id(page,'nas-next').click();await expect(page.locator('.tv-player-status')).toContainText('电视不支持这个视频的格式，即将播放下一个');
 await expect.poll(async()=>(await opened(page)).length,{timeout:8000}).toBe(3);await playing(page);await id(page,'nas-next').click();await expect.poll(async()=>(await opened(page)).length).toBe(4);await playing(page);await expect(id(page,'nas-next')).toBeFocused();
 expect([...await opened(page)].sort()).toEqual(['v1.mkv','v10.mkv','v2.mkv','v9.mkv']);
 await id(page,'nas-next').click();await expect(page.locator('.tv-player-status')).toContainText('后面没有视频了');await playing(page);
 await page.keyboard.press('Escape');if((await snapshot(page)).state!=='NONE')await page.keyboard.press('Escape');await expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');await expect(id(page,'nas-random')).toBeFocused();expect(errors).toEqual([]);
});
const tracks=(page:Page)=>page.evaluate(()=>(globalThis as unknown as {nasTracks:string[]}).nasTracks);
test('ADR-121 covers, 最新 order and 继续观看: a half-watched episode opens from the first page and its folder follows',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name')).toHaveText(['第1集','第2集','第10集']);
 await expect.poll(()=>page.locator('.tv-nas-cover img').evaluateAll(all=>all.map(i=>(i as HTMLImageElement).naturalWidth>0))).toEqual([true,true,true]);await expect(page.locator('.tv-nas-detail').first()).toHaveText('1080P · MKV');await expect(page.locator('.tv-card-time').first()).toHaveText('1:00:00');
 await id(page,'nas-order').click();await expect(id(page,'nas-order')).toHaveText('排序：最新');await expect(id(page,'nas-order')).toBeFocused();await expect(page.locator('.tv-nas-name')).toHaveText(['第2集','第1集','第10集']);
 await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name')).toHaveText(['第1集','第2集','第10集']);
 await id(page,'nas-item-1').click();await playing(page);await tick(page,900000);await page.waitForTimeout(400);await page.keyboard.press('Escape');await page.keyboard.press('Escape');await expect(id(page,'nas-item-1')).toBeFocused();
 await expect(id(page,'nas-item-1').locator('progress')).toBeVisible();await expect(id(page,'nas-item-0').locator('progress')).toBeHidden();
 await page.keyboard.press('Escape');await expect(page.locator('.tv-nas h2')).toHaveText('继续观看');await expect(id(page,'nas-recent-0')).toContainText('第2集');await expect(id(page,'nas-item-0')).toBeFocused();
 await page.keyboard.press('ArrowUp');await expect(id(page,'nas-recent-0')).toBeFocused();await page.keyboard.press('Enter');await playing(page);await expect(page.locator('.tv-player-status')).toContainText('已从 15:0');await expect(page.locator('.tv-player-badge')).toHaveText('2 / 3');
 await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{tick(ms:number):void;end():void}}).mediaFixture.tick(3599000));await page.waitForTimeout(400);await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{end():void}}).mediaFixture.end());
 await expect(page.locator('.tv-player-title')).toHaveText('第10集');await playing(page);await page.keyboard.press('Escape');if((await snapshot(page)).state!=='NONE')await page.keyboard.press('Escape');
 await expect(id(page,'nas-recent-0')).toBeFocused();await expect(id(page,'nas-recent-0')).toContainText('✓ 看过');await page.keyboard.press('Escape');await id(page,'nav-home').click();await expect(page.locator('.tv-home')).toBeVisible();await id(page,'nav-nas').click();await expect(id(page,'nas-item-0')).toBeVisible();await expect(page.locator('.tv-nas h2')).toBeHidden();expect(errors).toEqual([]);
});
test('ADR-121 the playlist changes the episode, the chosen audio goes along, the picture can fill the screen, and a broken connection is retried from the same place',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);
 await id(page,'nas-audio').click();await id(page,'nas-track-1').click();await expect.poll(async()=>(await tracks(page)).at(-1)).toBe('AUDIO2');
 await id(page,'nas-playlist').click();await expect(id(page,'nas-play-0')).toBeFocused();await expect(page.locator('.nas-playlist h2')).toHaveText('播放列表 · 1 / 3');await page.keyboard.press('ArrowDown');await expect(id(page,'nas-play-1')).toBeFocused();await page.keyboard.press('ArrowDown');await expect(id(page,'nas-play-2')).toBeFocused();await page.keyboard.press('Enter');
 await expect(page.locator('.tv-player-title')).toHaveText('第10集');await playing(page);await expect(page.locator('.tv-player-badge')).toHaveText('3 / 3');await expect.poll(async()=>(await tracks(page)).filter(t=>t==='AUDIO2').length).toBe(2);
 await expect(id(page,'player-more')).toHaveText('设置');await id(page,'player-more').click();await expect(page.locator('.player-settings h2')).toHaveText('设置');await id(page,'nas-picture').click();await expect(id(page,'nas-picture')).toHaveText('画面：铺满屏幕');expect((await tracks(page)).at(-1)).toBe('PLAYER_DISPLAY_MODE_FULL_SCREEN');
 await id(page,'nas-caption-size').click();await expect(page.locator('.nas-caption')).toHaveAttribute('data-size','large');await page.keyboard.press('Escape');
 await tick(page,600000);await page.waitForTimeout(400);await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{fail():void}}).mediaFixture.fail());
 await expect(page.locator('.tv-player-status')).toContainText('按“重试”从 10:0');await expect(id(page,'nas-restart')).toBeFocused();await expect(id(page,'nas-restart')).toHaveText('重试');
 await page.keyboard.press('Enter');await playing(page);await expect(page.locator('.tv-player-title')).toHaveText('第10集');await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(590000);await expect(id(page,'nas-restart')).toHaveText('从头播放');await expect(id(page,'nas-toggle')).toBeFocused();expect(errors).toEqual([]);
});
test('ADR-121 a typed address connects; an unreachable NAS says so and can be read again',async({page})=>{
 const {errors,state}=await nas(page);await id(page,'nav-nas').click();await id(page,'nas-manual').click();await id(page,'nas-address').fill('8.8.8.8');await id(page,'nas-connect').click();await expect(page.locator('.tv-status')).toContainText('例如 192.168.1.20');
 await id(page,'nas-address').fill('192.168.1.20');await id(page,'nas-connect').click();await expect(page.locator('.tv-nas-name')).toHaveCount(2);
 state.down=true;await id(page,'nas-refresh').click();await expect(page.locator('.tv-status')).toContainText('连不上 NAS');await expect(id(page,'nas-refresh')).toBeFocused();
 state.down=false;await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name')).toHaveCount(2);
 await id(page,'nas-change').click();await id(page,'nas-forget').click();await expect(id(page,'nas-cancel')).toHaveCount(0);expect(await page.evaluate(()=>Object.keys(localStorage).filter(k=>k.includes('.nas.')))).toEqual([]);expect(errors).toEqual([]);
});
test('ADR-121 随机播放 on the home page plays the loaded cards one after another',async({page})=>{
 const errors=await setup(page,false);const first=page.locator('[data-focus-id^=shelf-popular-]').first();await expect(first).toBeFocused();
 await page.keyboard.press('ArrowUp');await expect(id(page,'home-random')).toBeFocused();await page.keyboard.press('ArrowDown');await expect(first).toBeFocused();await page.keyboard.press('ArrowUp');await page.keyboard.press('Enter');
 await playing(page);await expect(page.locator('.tv-player')).toContainText(/随机播放 1\/\d+/);await page.evaluate(()=>(globalThis as unknown as {mediaFixture:{end():void}}).mediaFixture.end());
 await expect(page.locator('.tv-player')).toContainText(/随机播放 2\/\d+/,{timeout:15000});await playing(page);expect(errors).toEqual([]);
});
test('ADR-122 tracks carry the names from the file, unusable subtitles are counted, and the speed goes on to the next episode',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await page.waitForTimeout(2200);
 await id(page,'nas-audio').click();await expect(id(page,'nas-track-0')).toContainText('国语配音 · AC3');await expect(id(page,'nas-track-1')).toContainText('英语原声 · AAC');await page.keyboard.press('Escape');
 await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-0')).toContainText('中文字幕');await expect(page.locator('.vod-picker p')).toContainText('另有 1 条字幕的格式不支持。在线字幕来自迅雷字幕库，查找时会把片名发给它');await page.keyboard.press('Escape');
 await id(page,'player-more').click();await id(page,'nas-rate').click();await expect(id(page,'vod-rate-1')).toBeFocused();await expect(page.getByRole('radio')).toHaveText(['0.5×','0.75×','正常 (1×)','1.25×','1.5×','1.75×','2×']);
 await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(id(page,'nas-rate')).toHaveText('倍速：1.25×');await expect(id(page,'nas-rate')).toBeFocused();expect((await snapshot(page)).rate).toBe(1.25);
 await page.keyboard.press('Escape');await id(page,'nas-next').click();await expect(page.locator('.tv-player-title')).toHaveText('第2集');await playing(page);await expect.poll(async()=>(await snapshot(page)).rate).toBe(1.25);expect(errors).toEqual([]);
});
const box=(page:Page,selector:string)=>page.locator(selector).evaluate(e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),w:Math.round(r.width),h:Math.round(r.height),bottom:Math.round(r.bottom),middle:Math.round(r.x+r.width/2)};});
test('ADR-125 ASS and Blu-ray subtitles are chosen from the list, drawn by the app and kept for the next episode',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await tick(page,20000);await page.waitForTimeout(2200);
 await expect(page.locator('.nas-subs *')).toHaveCount(0); // the TV shows its own track first
 await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-1')).toHaveText('特效字幕 · ASS');await expect(id(page,'nas-track-2')).toHaveText('蓝光字幕 · 图形');await id(page,'nas-track-1').click();
 await expect(page.locator('.nas-subs p')).toHaveCount(3);await expect(page.locator('.nas-subs-low p')).toHaveText('下面红字');expect(await page.locator('.nas-subs-low span').evaluateAll(all=>all.map(e=>getComputedStyle(e).color))).toEqual(['rgb(255, 255, 255)','rgb(255, 0, 0)']);
 const low=await box(page,'.nas-subs-low'),sign=await box(page,'.nas-subs-at'),top=await box(page,'.nas-subs-stack:not(.nas-subs-low)');expect([sign.x,sign.y,top.y,low.middle]).toEqual([300,200,30,960]);
 await expect(id(page,'nas-show-controls')).toBeFocused({timeout:8000});expect((await box(page,'.nas-subs-low')).bottom).toBe(1040);expect(low.bottom).toBeLessThan(1040); // steps above the controls while they show
 const letters=()=>page.locator('.nas-subs-low span').first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize)),before=await letters();await page.keyboard.press('ArrowDown');await id(page,'player-more').click();await id(page,'nas-caption-size').click();await expect.poll(letters).toBeGreaterThan(before);await page.keyboard.press('Escape');
 await id(page,'nas-next').click();await expect(page.locator('.tv-player-title')).toHaveText('第2集');await playing(page);await tick(page,20000);await expect(page.locator('.nas-subs-low p')).toHaveText('下面红字',{timeout:8000});
 await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-1')).toHaveAttribute('aria-pressed','true');await id(page,'nas-track-2').click();await expect(page.locator('.nas-subs canvas')).toHaveCount(1);await expect(page.locator('.nas-subs p')).toHaveCount(0);
 expect(await page.locator('.nas-subs canvas').evaluate(c=>{const e=c as HTMLCanvasElement;return [e.style.left,e.style.top,e.style.width,e.style.height,...e.getContext('2d')!.getImageData(0,0,1,1).data];})).toEqual(['460px','900px','1000px','2px',255,255,255,255]);
 const drawn=(await page.locator('.nas-subs canvas').boundingBox())!;expect([drawn.x,drawn.width]).toEqual([460,1000]); // as wide as it is, not squeezed to the left
 await id(page,'nas-subtitles').click();await id(page,'nas-track-off').click();await expect(page.locator('.nas-subs *')).toHaveCount(0);expect(errors).toEqual([]);
});
test('ADR-125 opening the subtitle list before the file is read says so, not that there are none',async({page})=>{
 const {errors}=await nas(page);await page.evaluate(()=>{const a=(globalThis as unknown as {webapis:{avplay:{getTotalTrackInfo():{type:string}[]}}}).webapis.avplay,all=a.getTotalTrackInfo();a.getTotalTrackInfo=()=>all.filter(t=>t.type!=='TEXT');});
 let release=()=>{};const held=new Promise<void>(r=>release=r);await page.route('**/MediaItems/*.mkv',async route=>{await held;await route.fallback();});
 await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await tick(page,20000);
 await id(page,'nas-subtitles').click();const status=page.locator('.tv-player-status');await expect(status).toContainText('正在读取字幕');await expect(status).not.toContainText('没有内嵌字幕');
 release();await expect(status).not.toContainText('正在读取字幕');await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-0')).toHaveText('中文字幕');expect(errors).toEqual([]);
});
const SEARCH=/^https:\/\/api-shoulei-ssl\.xunlei\.com\//,FILES=/^https:\/\/subtitle\.v\.geilijiasu\.com\//,headers={'Access-Control-Allow-Origin':'*'};
test('ADR-126 online subtitles: asked for with the remote, remembered for the video, found by themselves afterwards, and turned off',async({page})=>{
 const {errors}=await nas(page),asked:string[]=[],files:string[]=[];let rows:unknown[]=[{url:'https://subtitle.v.geilijiasu.com/00/AA/other.srt',name:'别的.srt',languages:['英语'],duration:3500000},{url:'https://subtitle.v.geilijiasu.com/00/AA/good.srt',name:'单独视频.srt',languages:['简体'],duration:3500000}],status=200;
 await page.route(SEARCH,route=>{asked.push(new URL(route.request().url()).search);return route.fulfill({status,headers,contentType:'application/json',body:JSON.stringify({code:0,data:rows})});});
 await page.route(FILES,route=>{const name=route.request().url().split('/').pop()!;files.push(name);return route.fulfill({headers,body:name==='good.srt'?'1\n00:00:00,000 --> 00:00:55,000\n在线第一句\n':'not a subtitle'});});
 await page.route('**/MediaItems/*.mkv',route=>route.fulfill({status:206,headers,contentType:'video/mp4',body:'no tracks here'}));
 await page.evaluate(()=>{const a=(globalThis as unknown as {webapis:{avplay:{getTotalTrackInfo():{type:string}[]}}}).webapis.avplay,all=a.getTotalTrackInfo();a.getTotalTrackInfo=()=>all.filter(t=>t.type!=='TEXT');});
 const line=page.locator('.nas-subs p'),state=page.locator('.vod-picker p'),status_=page.locator('.tv-player-status');
 const start=async()=>{await expect(id(page,'nas-item-1')).toBeFocused();await page.keyboard.press('Enter');await playing(page);await tick(page,20000);await page.waitForTimeout(2200);},leave=async()=>{for(let i=0;i<4&&(await snapshot(page)).state!=='NONE';i++){await page.keyboard.press('Escape');await page.waitForTimeout(150);}};
 await find(page);await page.keyboard.press('ArrowDown');await start();expect(asked).toEqual([]); // nothing leaves the TV before the viewer asks
 await id(page,'nas-subtitles').click();await expect(state).toHaveText('这个视频没有内嵌字幕。在线字幕来自迅雷字幕库，查找时会把片名发给它');await expect(id(page,'nas-online-automatic')).toHaveText('没有字幕时自动查找：关');await id(page,'nas-online').click();
 await expect(page.locator('.vod-picker .vod-grid button')).toHaveText(['简体 · 单独视频.srt','英语 · 别的.srt']);await expect(id(page,'nas-online-0')).toBeFocused();await expect(state).toContainText('以后没有字幕的视频会自动查找');expect(asked).toEqual([`?name=${encodeURIComponent('单独视频')}`]);
 await page.keyboard.press('ArrowDown');await expect(id(page,'nas-online-1')).toBeFocused();await page.keyboard.press('Enter');await expect(status_).toContainText('这个字幕文件打不开');await expect(line).toHaveCount(0);
 await id(page,'nas-subtitles').click();await id(page,'nas-online').click();await id(page,'nas-online-0').click();await expect(line).toHaveText('在线第一句');await expect(status_).not.toContainText('正在下载');
 await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-0')).toHaveAttribute('aria-pressed','true');await page.keyboard.press('Escape');await leave();
 await start();await expect(line).toHaveText('在线第一句');expect(asked).toHaveLength(2);await leave(); // the chosen one again, without another search
 await page.evaluate(()=>localStorage.removeItem('bilisofa.nas.subtitles.v1'));await start();await expect(line).toHaveText('在线第一句');await expect(status_).toContainText('已自动加载在线字幕');expect(asked).toHaveLength(3);
 await id(page,'nas-subtitles').click();await id(page,'nas-online-automatic').click();await expect(id(page,'nas-online-automatic')).toHaveText('没有字幕时自动查找：关');await id(page,'nas-track-off').click();await expect(line).toHaveCount(0);await leave();
 await page.evaluate(()=>localStorage.removeItem('bilisofa.nas.subtitles.v1'));await start();expect(asked).toHaveLength(3);
 rows=[];await id(page,'nas-subtitles').click();await id(page,'nas-online').click();await expect(state).toHaveText('没有找到这个视频的字幕');await expect(id(page,'nas-online-back')).toBeFocused();await page.keyboard.press('Enter');
 status=503;await id(page,'nas-subtitles').click();await id(page,'nas-online').click();await expect(state).toHaveText('字幕库没有回应，请稍后再试');expect(files).toEqual(['other.srt','good.srt','good.srt','good.srt']);
 expect(errors.filter(e=>!e.includes('503'))).toEqual([]);
});
test('ADR-126 a choice made while an online subtitle is still loading wins over it',async({page})=>{
 const {errors}=await nas(page);let release=()=>{};const held=new Promise<void>(r=>release=r);
 await page.route(SEARCH,route=>route.fulfill({headers,contentType:'application/json',body:JSON.stringify({data:[{url:'https://subtitle.v.geilijiasu.com/00/AA/good.srt',name:'第1集.srt',languages:['简体'],duration:3500000}]})}));
 await page.route(FILES,async route=>{await held;await route.fulfill({headers,body:'1\n00:00:00,000 --> 00:00:55,000\n晚到的\n'});});
 await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await tick(page,20000);await page.waitForTimeout(2200);
 await id(page,'nas-subtitles').click();await id(page,'nas-online').click();await id(page,'nas-online-0').click();await expect(page.locator('.tv-player-status')).toContainText('正在下载字幕');
 await id(page,'nas-subtitles').click();await id(page,'nas-track-1').click();await expect(page.locator('.nas-subs-low p')).toHaveText('下面红字');
 const done=page.waitForResponse(FILES);release();await done;await page.waitForTimeout(500);await expect(page.locator('.nas-subs-low p')).toHaveText('下面红字');await expect(page.locator('.tv-player-status')).not.toContainText('正在下载');expect(errors).toEqual([]);
});
test('ADR-126 字幕偏移: Left and Right move the subtitle in time, OK puts it back, and the video keeps it',async({page})=>{
 const {errors}=await nas(page);
 await page.route(SEARCH,route=>route.fulfill({headers,contentType:'application/json',body:JSON.stringify({data:[{url:'https://subtitle.v.geilijiasu.com/00/AA/good.srt',name:'单独视频.srt',languages:['简体'],duration:3500000}]})}));
 await page.route(FILES,route=>route.fulfill({headers,body:'1\n00:00:01,000 --> 00:00:21,000\n前一句\n\n2\n00:00:21,000 --> 00:00:50,000\n后一句\n'}));
 const start=async()=>{await expect(id(page,'nas-item-1')).toBeFocused();await page.keyboard.press('Enter');await playing(page);await tick(page,2000);await page.waitForTimeout(2200);await id(page,'nas-toggle').click();await expect.poll(async()=>(await snapshot(page)).state).toBe('PAUSED');await tick(page,20000);},line=page.locator('.nas-subs-low p'),row=id(page,'nas-subtitle-shift');
 await find(page);await page.keyboard.press('ArrowDown');await start();await id(page,'nas-subtitles').click();await id(page,'nas-online').click();await id(page,'nas-online-0').click();await expect(line).toHaveText('前一句');
 await id(page,'nas-subtitles').click();await expect(row).toHaveText('字幕偏移 ‹ 0秒 ›');await expect(page.locator('.vod-picker p')).toContainText('确认键归零');await row.focus();
 await page.keyboard.press('ArrowLeft');await page.keyboard.press('ArrowLeft');await expect(row).toHaveText('字幕偏移 ‹ -1秒 ›');await expect(row).toBeFocused();await expect(line).toHaveText('后一句');await expect(line).toBeVisible();expect((await line.boundingBox())!.x+(await line.boundingBox())!.width).toBeLessThanOrEqual((await page.locator('.vod-picker').boundingBox())!.x); // the effect shows beside the list
 await page.keyboard.press('Enter');await expect(row).toHaveText('字幕偏移 ‹ 0秒 ›');await expect(line).toHaveText('前一句');await page.keyboard.press('ArrowRight');await expect(row).toHaveText('字幕偏移 ‹ +0.5秒 ›');await expect(line).toHaveText('前一句');
 for(let i=0;i<4;i++)await page.keyboard.press('ArrowLeft');await expect(row).toHaveText('字幕偏移 ‹ -1.5秒 ›');await expect(line).toHaveText('后一句');
 await page.keyboard.press('ArrowUp');await expect(row).not.toBeFocused();await page.keyboard.press('ArrowDown');await expect(row).toBeFocused();
 for(let i=0;i<4&&(await snapshot(page)).state!=='NONE';i++){await page.keyboard.press('Escape');await page.waitForTimeout(150);}
 await start();await expect(line).toHaveText('后一句');await id(page,'nas-subtitles').click();await expect(row).toHaveText('字幕偏移 ‹ -1.5秒 ›');await id(page,'nas-track-off').click();await id(page,'nas-subtitles').click();await expect(row).toHaveCount(0);expect(errors).toEqual([]);
});
test('ADR-126 字幕偏移 of the TV’s own track: the app draws the same track instead, and choosing it again gives it back',async({page})=>{
 const {errors}=await nas(page);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await tick(page,20000);await page.waitForTimeout(2200);
 const row=id(page,'nas-subtitle-shift'),line=page.locator('.nas-subs p');await expect(line).toHaveCount(0);await id(page,'nas-subtitles').click();await row.focus();await page.keyboard.press('Enter');await expect(line).toHaveCount(0);
 await page.keyboard.press('ArrowRight');await expect(row).toHaveText('字幕偏移 ‹ +0.5秒 ›');await expect(line).toHaveText('普通字幕');await page.keyboard.press('Escape');
 await id(page,'nas-subtitles').click();await expect(id(page,'nas-track-0')).toHaveAttribute('aria-pressed','true');await expect(id(page,'nas-track-0')).toBeFocused();await page.keyboard.press('Enter');await expect(line).toHaveCount(0);await id(page,'nas-subtitles').click();await expect(row).toHaveText('字幕偏移 ‹ 0秒 ›');expect(errors).toEqual([]);
});
/** The share worker needs the TV's sockets, so the page gets a stand-in with one USB disk; the worker itself is covered by tests/unit/smb.test.ts. */
async function share(page:Page){
 await page.addInitScript(film=>{const bytes=Uint8Array.from(atob(film),c=>c.charCodeAt(0));const g=globalThis as unknown as {Worker:unknown;shareAsked:Record<string,unknown>[]},Real=g.Worker as new(path:string)=>unknown;g.shareAsked=[];
  const rows:Record<string,unknown>={'':[{name:'SampleDisk',folder:true,size:0},{name:'Video',folder:true,size:0}],SampleDisk:[{name:'电影',folder:true,size:0},{name:'第2集.mkv',folder:false,size:9},{name:'第1集.mkv',folder:false,size:9}],Video:'denied'};
  class Share{onmessage:((e:{data:unknown})=>void)|undefined;terminate(){}postMessage(m:{id:number;kind:string;path?:string;at?:number;length?:number;login?:{password:string}}){g.shareAsked.push(m);const list=rows[m.path??''],issue=m.kind==='connect'&&m.login?.password!=='right'?'signin':m.kind==='list'&&list==='denied'?'denied':undefined,value=m.kind==='connect'?'SAMPLE-PC':m.kind==='find'?[{host:'192.168.1.30',name:'SAMPLE-PC'}]:m.kind==='list'?list:m.kind==='play'?`http://127.0.0.1:40326/${'b'.repeat(32)}/video.mkv`:m.kind==='head'?bytes:m.kind==='read'?bytes.slice(m.at,m.at!+m.length!):true;setTimeout(()=>this.onmessage?.({data:issue?{id:m.id,issue}:{id:m.id,value}}),20);}}
  g.Worker=function(path:string){return path==='nas-share-worker.js'?new Share():new Real(path);};},MKV.toString('base64'));
 const f=await nas(page);await page.evaluate(()=>{const g=globalThis as unknown as {webapis:{avplay:{open(u:string):void}};tizen:Record<string,unknown>},open=g.webapis.avplay.open,kept=new Map<string,string>();g.webapis.avplay.open=u=>open(u.startsWith('http://127.0.0.1:40326/')?'http://127.0.0.1:40324/'+'a'.repeat(32)+'/manifest.mpd':u);
  Object.assign(g.tizen,{keymanager:{saveData:(n:string,d:string,_p:null,ok:()=>void)=>{kept.set(n,d);ok();},getData:(a:{name:string})=>{const v=kept.get(a.name);if(v===undefined)throw Object.assign(new Error(),{name:'NotFoundError'});return v;},removeData:(a:{name:string})=>{kept.delete(a.name);}}});});
 return f;
}
test('ADR-123 a shared folder with the USB disk is found, signed in to with the remote, browsed and played',async({page})=>{
 const {errors}=await share(page);await id(page,'nav-nas').click();await expect(id(page,'nas-find')).toBeFocused();await page.keyboard.press('Enter');
 await expect(page.locator('.tv-nas-item')).toHaveText([/示例 NAS\s*媒体服务 · 192\.168\.1\.20/,/SAMPLE-PC\s*网络共享 · 192\.168\.1\.30/],{timeout:20000});await expect(id(page,'nas-found-0')).toBeFocused();
 const [a,b]=[await id(page,'nas-found-0').boundingBox(),await id(page,'nas-found-1').boundingBox()];expect(b!.y).toBe(a!.y);expect(b!.x).toBeGreaterThan(a!.x+a!.width);await page.keyboard.press('ArrowRight');await expect(id(page,'nas-found-1')).toBeFocused();await page.keyboard.press('Enter');
 await expect(id(page,'nas-share-user')).toBeFocused();await expect(id(page,'nas-share-address')).toHaveValue('192.168.1.30');await expect(id(page,'nas-share-password')).toHaveAttribute('type','password');
 await id(page,'nas-share-user').fill('viewer');await id(page,'nas-share-password').fill('wrong');await id(page,'nas-share-connect').click();await expect(page.locator('.tv-nas .tv-status')).toHaveText('用户名或密码不对');
 await id(page,'nas-share-password').fill('right');await id(page,'nas-share-connect').click();await expect(page.locator('.tv-nas-name')).toHaveText(['SampleDisk','Video']);await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');
 await id(page,'nas-item-1').click();await expect(page.locator('.tv-nas .tv-status')).toHaveText('这个用户没有权限打开这个文件夹');await expect(page.locator('.tv-nas-name')).toHaveText(['SampleDisk','Video']);
 await id(page,'nas-item-0').focus();await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name')).toHaveText(['电影','第1集','第2集']);await id(page,'nas-item-1').click();await playing(page);await expect(page.locator('.tv-player-title')).toHaveText('第1集');await expect(page.locator('.tv-player-badge')).toHaveText('1 / 2');
 await tick(page,900000);await page.waitForTimeout(400);await id(page,'nas-next').click();await expect(page.locator('.tv-player-title')).toHaveText('第2集');await playing(page);
 for(let i=0;i<3&&await id(page,'nas-toggle').count();i++)await page.keyboard.press('Escape');await expect(page.locator('.tv-nas-detail').first()).toContainText('看到 15:0');
 const asked=await page.evaluate(()=>(globalThis as unknown as {shareAsked:{kind:string;path?:string}[]}).shareAsked.filter(m=>m.kind==='play'||m.kind==='stop').map(m=>m.path??m.kind));expect(asked).toEqual(['SampleDisk/第1集.mkv','stop','SampleDisk/第2集.mkv','stop']);
 expect(await page.evaluate(()=>JSON.stringify({...localStorage}).includes('right'))).toBe(false);
 // Remembered: one press opens it again, and the sign-in page does not need the password a second time.
 await id(page,'nas-change').click();await expect(id(page,'nas-known-0')).toContainText('192.168.1.30');await id(page,'nas-known-0').click();await expect(id(page,'nas-item-0')).toHaveText('SampleDisk');
 await id(page,'nas-change').click();await id(page,'nas-share').click();await expect(id(page,'nas-share-user')).toHaveValue('viewer');await expect(id(page,'nas-share-password')).toHaveValue('');await expect(id(page,'nas-share-remember')).toHaveText('记住登录：开');await id(page,'nas-share-connect').click();await expect(id(page,'nas-item-0')).toHaveText('SampleDisk');
 await id(page,'nas-change').click();await id(page,'nas-forget').click();await id(page,'nas-share').click();await expect(id(page,'nas-share-address')).toBeFocused();await expect(id(page,'nas-share-user')).toHaveValue('');expect(errors).toEqual([]);
});
/** ADR-128, as seen on a Tizen 10 TV: a start position is taken only from an address, tells neither time nor length before it plays, and the drive is a made-up one. */
async function likeTheTv(page:Page,plugged=true){
 await page.evaluate(({plugged,film,dts})=>{
  const g=globalThis as unknown as {webapis:{avplay:Record<string,(...a:never[])=>unknown>};mediaFixture:{tick(ms:number):void};nasSought:number;nasPlug(on:boolean):void;nasPaths:string[];tizen:Record<string,unknown>},a=g.webapis.avplay as unknown as Record<string,(...x:unknown[])=>unknown>,real={...a};
  let ahead=0,waiting=false,local=false,on=plugged;g.nasSought=0;g.nasPaths=[];g.nasPlug=v=>{on=v;};
  a.open=url=>{ahead=0;waiting=false;local=String(url).startsWith('/');if(local||String(url).startsWith('http://127.0.0.1:4032'))g.nasPaths.push(String(url));real.open!(local?'http://127.0.0.1:40324/'+'a'.repeat(32)+'/manifest.mpd':url);};
  a.setStreamingProperty=(_name,value)=>{ahead=Number(value);};
  a.prepareAsync=(ok,no)=>real.prepareAsync!(()=>{if(ahead&&local){(no as (e:unknown)=>void)({name:'InvalidAccessError'});return;}waiting=!!ahead;(ok as ()=>void)();},no);
  a.getState=()=>waiting?'IDLE':real.getState!();a.getDuration=()=>waiting?0:real.getDuration!();
  a.play=()=>{const at=ahead;waiting=false;ahead=0;real.play!();if(at)g.mediaFixture.tick(at);};a.close=()=>{waiting=false;real.close!();};a.seekTo=(...x)=>{g.nasSought++;return real.seekTo!(...x);};
  const bytes=(b64:string)=>Uint8Array.from(atob(b64),c=>c.charCodeAt(0)),drive:Record<string,unknown>={removable_sda1:{'电影.mp4':new Uint8Array(1),'电影.zh.srt':new TextEncoder().encode('1\n00:09:55,000 --> 00:10:50,000\n旁边的字幕\n'),'老片.mkv':bytes(dts),'第1集.mkv':bytes(film)}};
  const at=(path:string)=>{let node:unknown=drive;for(const part of path.split('/'))node=(node as Record<string,unknown>)?.[part];if(!on||!node)throw new Error('NotFoundError');return node;};
  g.tizen.filesystem={listStorages:(done:(s:unknown[])=>void)=>done(on?[{label:'removable_sda1',type:'EXTERNAL',state:'MOUNTED'}]:[]),listDirectory(path:string,done:(n:string[])=>void,failed:()=>void){try{done(Object.keys(at(path) as object));}catch{failed();}},isDirectory:(path:string)=>!(at(path) instanceof Uint8Array),toURI:(path:string)=>'file:///opt/media/USBDriveA1'+path.slice('removable_sda1'.length),
   openFile(path:string){const data=at(path) as Uint8Array;let place=0;return{seek:(n:number,whence:string)=>place=whence==='END'?data.length:n,readData:(n:number)=>data.slice(place,place+=n),close(){}};}};
 },{plugged,film:MKV.toString('base64'),dts:Buffer.from([...element([0x1a,0x45,0xdf,0xa3],[1]),...element([0x18,0x53,0x80,0x67],element([0x16,0x54,0xae,0x6b],entry(1,2,'A_DTS','')))]).toString('base64')});
}
const inFront=(page:Page,app:boolean)=>page.evaluate(app=>{Object.defineProperty(document,'hidden',{configurable:true,get:()=>!app});document.dispatchEvent(new Event('visibilitychange'));},app);
const paths=(page:Page)=>page.evaluate(()=>(globalThis as unknown as {nasPaths:string[]}).nasPaths),out=async(page:Page)=>{for(let i=0;i<4&&await id(page,'nas-toggle').count();i++){await page.keyboard.press('Escape');await page.waitForTimeout(150);}};
const press=(page:Page,name:string)=>page.evaluate(name=>(document.querySelector(`[data-focus-id=${name}]`) as HTMLButtonElement).click(),name);
test('ADR-128 a USB drive opens from 我的 NAS without any NAS, plays with the subtitle file beside the video, continues, and leaves with Back',async({page})=>{
 const {errors}=await nas(page);await likeTheTv(page,false);await id(page,'nav-nas').click();await expect(id(page,'nas-find')).toBeFocused();await expect(id(page,'nas-usb')).toBeHidden();
 await page.evaluate(()=>(globalThis as unknown as {nasPlug(on:boolean):void}).nasPlug(true));await expect(id(page,'nas-usb')).toBeVisible({timeout:6000});await expect(id(page,'nas-find')).toBeFocused();
 await page.keyboard.press('ArrowLeft');await expect(id(page,'nas-usb')).toBeFocused();await page.keyboard.press('Enter');await expect(page.locator('.tv-nas h1')).toHaveText('U 盘');await expect(page.locator('.tv-nas-name')).toHaveText(['第1集','电影','老片'].sort(new Intl.Collator(['zh-CN','en'],{numeric:true}).compare));
 const film=page.locator('[data-focus-id^=nas-item-]').filter({hasText:'电影'});await film.click();await playing(page);expect(await paths(page)).toEqual(['/opt/media/USBDriveA1/电影.mp4']);await tick(page,600000);await expect(page.locator('.nas-subs')).toContainText('旁边的字幕',{timeout:8000});
 await out(page);await expect(film).toContainText('看到 10:0');await film.click();await playing(page);await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(599000);expect(await paths(page)).toHaveLength(2); // straight on, not first refused and then through the app
 await out(page);await expect(film).toBeFocused();await page.keyboard.press('Escape');await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');await expect(id(page,'nas-find')).toBeVisible();
 await page.evaluate(()=>(globalThis as unknown as {nasPlug(on:boolean):void}).nasPlug(false));await expect(id(page,'nas-usb')).toBeHidden({timeout:6000});expect(errors).toEqual([]);
});
test('ADR-128 a half-watched USB video stays in 继续观看 beside those of the NAS, and says so when the drive is gone',async({page})=>{
 const {errors}=await nas(page);await likeTheTv(page);await find(page);await expect(id(page,'nas-usb')).toBeVisible({timeout:6000});await id(page,'nas-usb').click();await page.locator('.tv-nas-video').filter({hasText:'电影'}).click();await playing(page);await tick(page,600000);await page.waitForTimeout(400);await out(page);
 await id(page,'nas-home').click();await expect(page.locator('.tv-nas h1')).toHaveText('我的 NAS');await expect(id(page,'nas-recent-0')).toContainText('电影');await expect(page.locator('.tv-nas-item')).toHaveText(['示例剧集']);
 await page.evaluate(()=>(globalThis as unknown as {nasPlug(on:boolean):void}).nasPlug(false));await id(page,'nas-recent-0').click();await expect(page.locator('.tv-nas .tv-status')).toHaveText('这个视频在 U 盘里，请先插上 U 盘');
 await page.evaluate(()=>(globalThis as unknown as {nasPlug(on:boolean):void}).nasPlug(true));await id(page,'nas-recent-0').click();await playing(page);await expect(page.locator('.tv-player-status')).toContainText('已从 10:0');expect(errors).toEqual([]);
});
test('ADR-128 a USB film with DTS sound comes through the app, and a jump opens it anew instead of waiting in the TV’s own seek',async({page})=>{
 const {errors}=await share(page);await likeTheTv(page);await id(page,'nav-nas').click();await expect(id(page,'nas-usb')).toBeVisible({timeout:6000});await id(page,'nas-usb').click();await page.locator('.tv-nas-video').filter({hasText:'老片'}).click();await playing(page);
 expect(await paths(page)).toEqual([`http://127.0.0.1:40326/${'b'.repeat(32)}/video.mkv`]);await tick(page,600000);await expect(id(page,'nas-toggle')).toBeEnabled();
 await id(page,'player-timeline').focus();await page.keyboard.press('ArrowRight');await expect.poll(async()=>(await paths(page)).length).toBe(2);await playing(page);await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(609000);
 expect(await page.evaluate(()=>(globalThis as unknown as {nasSought:number}).nasSought)).toBe(0);expect(errors).toEqual([]);
});
test('ADR-128 something else in front, such as the TV’s page for a new drive: the video goes on from the same place; left paused, it stays paused and can be moved',async({page})=>{
 const {errors}=await nas(page);await likeTheTv(page,false);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);await tick(page,600000);await page.waitForTimeout(400);
 const state=async()=>(await snapshot(page)).state,time=page.locator('.tv-player-time');await inFront(page,false);await expect.poll(state).toBe('NONE');await page.waitForTimeout(400);expect(await opened(page)).toEqual(['v1.mkv']);
 await inFront(page,true);await playing(page);await expect(page.locator('.tv-player-title')).toHaveText('第1集');await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(599000);await expect(id(page,'nas-toggle')).toBeEnabled();
 await press(page,'nas-toggle');await expect.poll(state).toBe('PAUSED');await inFront(page,false);await expect.poll(state).toBe('NONE');await inFront(page,true);await expect(time).toContainText('10:0');await expect(time).toContainText('/ 1:00:00');await expect(id(page,'nas-toggle')).toBeEnabled();await expect(id(page,'nas-toggle')).toHaveAttribute('aria-label','继续');
 await id(page,'player-timeline').focus();await page.keyboard.press('ArrowRight');await expect(time).toContainText('10:1');await expect(id(page,'nas-toggle')).toBeEnabled();expect(await state()).not.toBe('PLAYING');await press(page,'nas-toggle');await playing(page);await expect.poll(async()=>(await snapshot(page)).time).toBeGreaterThan(609000);
 await out(page);await expect(id(page,'nas-item-0')).toBeVisible();await expect(page.locator('.tv-nas-detail').first()).toContainText('看到 10:1');expect(errors).toEqual([]);
});
test('ADR-128 the time never drops to 0:00 while a video opens again: not on coming back, not on 继续观看; 从头播放 does show the start',async({page})=>{
 const {errors}=await nas(page);await likeTheTv(page);await find(page);await expect(id(page,'nas-usb')).toBeVisible({timeout:6000});await id(page,'nas-usb').click();await page.locator('.tv-nas-video').filter({hasText:'电影'}).click();await playing(page);await tick(page,600000);await page.waitForTimeout(400);
 const watch=()=>page.evaluate(()=>{const g=globalThis as unknown as {times:string[]};g.times=[];new MutationObserver(()=>{const text=document.querySelector('.tv-player-time')?.textContent;if(text&&g.times.at(-1)!==text)g.times.push(text);}).observe(document.body,{subtree:true,childList:true,characterData:true});}),times=()=>page.evaluate(()=>(globalThis as unknown as {times:string[]}).times);
 await watch();await inFront(page,false);await expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');await inFront(page,true);await playing(page);await tick(page,601000);await expect.poll(async()=>(await times()).at(-1)).toMatch(/^10:0/);for(const text of await times())expect(text).toMatch(/^10:0\d \/ 1:00:00$/);
 await expect(id(page,'nas-restart')).toBeEnabled();await press(page,'nas-restart');await expect(page.locator('.tv-player-time')).toContainText(/^0:0\d /);await out(page);
 await id(page,'nas-home').click();await page.locator('.tv-nas-item').filter({hasText:'示例剧集'}).click();await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await id(page,'nas-item-0').click();await playing(page);await tick(page,600000);await page.waitForTimeout(400);await out(page);
 await watch();await id(page,'nas-item-0').click();await playing(page);await expect.poll(async()=>(await times()).length).toBeGreaterThan(0);await page.waitForTimeout(400);for(const text of await times())expect(text).toMatch(/^10:0\d \/ 1:00:00$/);expect(errors).toEqual([]);
});
test('ADR-128 a file whose length is not known yet opens with the place it goes on from, never with 0:00',async({page})=>{
 const {errors}=await nas(page);await likeTheTv(page);await find(page);await expect(id(page,'nas-usb')).toBeVisible({timeout:6000});await id(page,'nas-usb').click();const film=page.locator('.tv-nas-video').filter({hasText:'电影'});await film.click();await playing(page);await tick(page,600000);await page.waitForTimeout(400);await out(page);
 await page.evaluate(()=>{const g=globalThis as unknown as {times:string[]};g.times=[];new MutationObserver(()=>{const text=document.querySelector('.tv-player-time')?.textContent;if(text&&g.times.at(-1)!==text)g.times.push(text);}).observe(document.body,{subtree:true,childList:true,characterData:true});});
 await film.first().click();await playing(page);await expect(page.locator('.tv-player-time')).toHaveText(/^10:0\d \/ 1:00:00$/);const times=await page.evaluate(()=>(globalThis as unknown as {times:string[]}).times);expect(times[0]).toBe('10:00');for(const text of times)expect(text).toMatch(/^10:0\d( \/ 1:00:00)?$/);expect(errors).toEqual([]);
});
test('ADR-128 the account is confirmed anew once a video that outlasted another app is left',async({page})=>{
 let checks=0;page.on('request',r=>{if(r.url().endsWith('identity/probe.js'))checks++;});const {errors}=await nas(page,{down:false},true);await likeTheTv(page,false);await find(page);await page.keyboard.press('Enter');await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await page.keyboard.press('Enter');await playing(page);const before=checks;
 await inFront(page,false);await expect.poll(async()=>(await snapshot(page)).state).toBe('NONE');await inFront(page,true);await playing(page);expect(checks).toBe(before);
 await out(page);await expect(page.locator('#feedback')).toHaveText('账号身份已重新确认');expect(checks).toBeGreaterThan(before);await expect(page.locator('.tv-nas-name').first()).toHaveText('第1集');await expect(id(page,'nas-item-0')).toBeFocused();
 await out(page);await inFront(page,false);await inFront(page,true);await expect(id(page,'nas-item-0')).toBeVisible();expect(errors).toEqual([]);
});
