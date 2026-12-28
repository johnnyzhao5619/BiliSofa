import {readFileSync} from 'node:fs';
import {expect,type Page} from '@playwright/test';
import {setup} from '../w04-media-ui/fixture.ts';
export const BASE='http://192.168.1.20:8200',HOUR=3600000;
const esc=(s:string)=>s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
export const folder=(id:string,title:string)=>`<container id="${id}"><dc:title>${title}</dc:title></container>`;
export const video=(id:string,title:string,date='2026-01-01')=>`<item id="${id}"><dc:title>${title}</dc:title><dc:date>${date}T08:00:00</dc:date><res protocolInfo="http-get:*:image/jpeg:DLNA.ORG_PN=JPEG_TN">${BASE}/Thumbnails/${id}.jpg</res><res duration="1:00:00.000" resolution="1920x1080" protocolInfo="http-get:*:video/x-matroska:*">${BASE}/MediaItems/${id}.mkv</res></item>`;
export const element=(id:number[],body:number[]):number[]=>[...id,0x40|body.length>>8,body.length&255,...body],words=(s:string)=>[...Buffer.from(s)];
export const entry=(number:number,type:number,codec:string,name:string,setup='')=>element([0xae],[...element([0xd7],[number]),...element([0x83],[type]),...element([0x86],words(codec)),...element([0x53,0x6e],words(name)),...(setup?element([0x63,0xa2],words(setup)):[])]);
const ASS='[Script Info]\nPlayResX: 1920\nPlayResY: 1080\n[V4+ Styles]\nFormat: Name, Fontsize, PrimaryColour, OutlineColour, Outline, Alignment, MarginL, MarginR, MarginV\nStyle: Default,60,&H00FFFFFF,&H00000000,2,2,10,10,40\nStyle: Top,40,&H0000FFFF,&H00000000,2,8,10,10,30';
// Subtitles from the start to nearly the end: an ASS line below, one above, a sign at a place, and one Blu-ray picture of 1000 × 2 dots.
const u16=(n:number)=>[n>>8&255,n&255],part=(type:number,body:number[])=>[type,...u16(body.length),...body],ROW=[0,0xc0|1000>>8,1000&255,1,0,0],PICTURE=[...part(0x16,[...u16(1920),...u16(1080),16,0,1,0x80,0,0,1,0,0,0,0,...u16(460),...u16(900)]),...part(0x14,[0,0,1,235,128,128,255]),...part(0x15,[0,0,0,0xc0,0,0,16,...u16(1000),0,2,...ROW,...ROW]),...part(0x80,[])];
const shown=(track:number,data:number[])=>element([0xa0],[...element([0xa1],[0x80|track,0,0,0,...data]),...element([0x9b],[0,0x35,0x67,0xe0])]);
export const MKV=Buffer.from([...element([0x1a,0x45,0xdf,0xa3],[1]),...element([0x18,0x53,0x80,0x67],[...element([0x16,0x54,0xae,0x6b],[...entry(1,2,'A_AC3','国语配音'),...entry(2,2,'A_AAC','英语原声'),...entry(3,17,'S_TEXT/UTF8','中文字幕'),...entry(4,17,'S_TEXT/ASS','特效字幕',ASS),...entry(5,17,'S_HDMV/PGS','蓝光字幕'),...entry(6,17,'S_TEXT/WEBVTT','其他')]),
 ...element([0x1f,0x43,0xb6,0x75],[...element([0xe7],[0]),...shown(3,words('普通字幕')),...shown(4,words('0,0,Default,,0,0,0,,下面{\\c&H0000FF&}红字')),...shown(4,words('1,0,Top,,0,0,0,,上面')),...shown(4,words('2,1,Default,,0,0,0,,{\\pos(300,200)\\an7}招牌')),...shown(5,PICTURE)])])]);
export const tree:Record<string,string[]>={'0':[folder('1','Music'),folder('2','Videos')],'2':[folder('20','Folder')],'20':[folder('30','示例剧集'),video('v9','单独视频')],'30':[video('v10','第10集'),video('v2','第2集','2026-03-01'),video('v1','第1集')]};
/** A synthetic DLNA server at one address; every other address of the network refuses. The decoder is the shared fixture. */
export async function serveNas(page:Page,state={down:false}):Promise<string[]>{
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
 return asked;
}
/** `signedIn`: with one synthetic account. */
export async function nas(page:Page,state={down:false},signedIn=false){
 const asked=await serveNas(page,state);
 if(signedIn){
  await page.route('**/identity/manifest.json',r=>r.fulfill({body:'{}'}));await page.route('**/identity/probe.js',r=>r.fulfill({contentType:'text/javascript',body:readFileSync('tests/identity-ui/native-fixture.js','utf8').replace('__VARIANT__','normal')}));
  await page.addInitScript(()=>{const secret=JSON.stringify({schema:1,id:'bili_101',uid:'101',name:'合成101',expiresAt:Date.now()+600000,cookieLines:'.bilibili.com\tTRUE\t/\tTRUE\t0\tSESSDATA\tsynthetic-only\n.bilibili.com\tTRUE\t/\tTRUE\t0\tbili_jct\t'+'a'.repeat(32)+'\n.bilibili.com\tTRUE\t/\tTRUE\t0\tDedeUserID\t101\n'});Object.assign(globalThis,{tizen:{keymanager:{getData({name}:{name:string}){if(name!=='bilisofa.session.v1.slot0')throw {name:'NotFoundError'};return secret;},saveData(){},removeData(){}}}});});
 }
 const errors=await setup(page,false);if(signedIn){await page.locator('[data-focus-id=launch-account-bili_101]').click();await expect(page.locator('.tv-launch')).toHaveCount(0);}else await expect(page.locator('[data-focus-id^=shelf-popular-]').first()).toBeFocused();
 await homeDecoder(page);
 return {errors,asked,state};
}
/** The shared decoder also takes videos of the NAS, and the TV knows its own address. Again after a reload. */
export async function homeDecoder(page:Page):Promise<void>{
 await page.evaluate(hour=>{const g=globalThis as unknown as {webapis:{avplay:Record<string,unknown>};mediaFixture:{duration(ms:number):void};nasOpened:string[];nasTracks:string[];tizen:unknown};
  g.nasOpened=[];g.nasTracks=[];g.mediaFixture.duration(hour);const a=g.webapis.avplay,open=a.open as (u:string)=>void;
  a.open=(u:string)=>{const own=u.startsWith('http://192.168.1.20:8200/MediaItems/');if(own)g.nasOpened.push(u.split('/').pop()!);open(own?'http://127.0.0.1:40324/'+'a'.repeat(32)+'/manifest.mpd':u);};
  const tracks=[{index:1,type:'AUDIO',extra_info:'{"language":"chi","fourCC":"AC3"}'},{index:2,type:'AUDIO',extra_info:'{"language":"eng","fourCC":"audio/x-aac"}'},{index:3,type:'TEXT',extra_info:'{"track_lang":"","fourCC":"text/plain"}'}];
  a.getTotalTrackInfo=()=>tracks;a.getCurrentStreamInfo=()=>tracks.slice(0,1);a.setSelectTrack=(type:string,index:number)=>g.nasTracks.push(type+index);a.setDisplayMethod=(mode:string)=>g.nasTracks.push(mode);
  g.tizen={...g.tizen as object,systeminfo:{getPropertyValue:(name:string,ok:(v:unknown)=>void,no:()=>void)=>name==='WIFI_NETWORK'?ok({status:'ON',ipAddress:'192.168.1.7'}):no()}};
 },HOUR);
}
