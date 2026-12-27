import {test,expect} from '@playwright/test';
import {snapshot} from '../w04-media-ui/fixture.ts';
import {overlay} from '../w05-product-ui/overlays-fixture.ts';
import {start,settings,playFromShelf,waitHidden,seeks} from './polish-helpers.ts';
test('ADR-090 main row: icon controls with live play state, UP in the title row, no disabled guest actions; ⚙ opens the settings panel and Back returns to it',async({page})=>{
 const errors=await start(page);const toggle=page.getByRole('button',{name:'暂停 / 继续',exact:true});
 await expect(toggle.locator('svg')).toHaveCount(1);await expect(toggle).toContainText('暂停');await toggle.click();await expect.poll(async()=>(await snapshot(page)).state).toBe('PAUSED');await expect(toggle).toContainText('播放');await toggle.click();await expect.poll(async()=>(await snapshot(page)).state).toBe('PLAYING');
 await expect(page.getByRole('button',{name:'上一P',exact:true})).toBeDisabled();await expect(page.getByRole('button',{name:'下一P',exact:true})).toBeVisible();
 await expect(page.locator('.tv-player-badge')).not.toHaveText('');await expect(page.locator('[data-focus-id^=vod-action-]:visible')).toHaveCount(0);await expect(page.getByRole('button',{name:'更多',exact:true})).toHaveCount(0);
 await settings(page);await expect(page.locator('.player-settings h2')).toHaveText('设置');await expect(page.locator('.player-settings-list button').first()).toBeFocused();
 await expect(page.locator('.player-settings-list')).toContainText('倍速');await expect(page.locator('.player-settings-list')).toContainText('连播：开启');
 await page.getByRole('button',{name:/^倍速/}).click();await expect(page.getByRole('radio',{name:/1×/})).toBeFocused();await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:/^倍速/})).toBeFocused();
 await page.keyboard.press('Escape');await expect(page.locator('[data-focus-id=player-more]')).toBeFocused();await expect(page.locator('.player-settings')).toHaveCount(0);
 await settings(page);await page.keyboard.press('Escape');await expect(page.getByRole('button',{name:/^倍速/})).toBeHidden();expect(errors).toEqual([]);
});
test('ADR-090 danmaku is a one-press switch in the main row',async({page})=>{
 const f=await overlay(page,'normal',false);await playFromShelf(page);const dm=page.locator('[data-focus-id=vod-overlay-dm]');
 await expect(dm).toHaveAttribute('aria-pressed','true');await dm.click();await expect(dm).toHaveAttribute('aria-pressed','false');await expect(dm).toContainText('弹幕 关');
 await dm.click();await expect(dm).toHaveAttribute('aria-pressed','true');expect(f.errors).toEqual([]);
});
test('ADR-090 a quick run of five Right presses accelerates (10+10+10+30+30 s) and still commits one seek',async({page})=>{
 const errors=await start(page,600000);await waitHidden(page);const before=await seeks(page),origin=(await snapshot(page)).time;
 for(let i=0;i<5;i++){await page.keyboard.press('ArrowRight');await page.waitForTimeout(120);}
 await expect(page.locator('.tv-player-preview')).toContainText(/\+1:(2[7-9]|30)/);expect(await seeks(page)).toBe(before);
 await expect.poll(async()=>seeks(page),{timeout:3000}).toBe(before+1);const now=(await snapshot(page)).time;expect(now).toBeGreaterThanOrEqual(origin+89000);expect(now).toBeLessThan(origin+95000);expect(errors).toEqual([]);
});
test('ADR-122 a fractional speed is chosen with the remote, survives a seek and goes on to the next part',async({page})=>{
 const errors=await start(page,600000);const toggle=page.getByRole('button',{name:'暂停 / 继续',exact:true});await toggle.focus();await page.keyboard.press('ArrowDown');await page.locator('.tv-player-quick button',{hasText:/^倍速/}).click();
 await expect(page.getByRole('radio',{name:'正常 (1×)'})).toBeFocused();await expect(page.getByRole('radio')).toHaveText(['0.5×','0.75×','正常 (1×)','1.25×','1.5×','1.75×','2×']);
 await page.keyboard.press('ArrowDown');await page.keyboard.press('ArrowDown');await page.keyboard.press('Enter');await expect(page.getByRole('radio')).toHaveCount(0);await expect(page.locator('[data-focus-id=vod-rate]')).toHaveText('倍速：1.5×');expect((await snapshot(page)).rate).toBe(1.5);
 const before=await seeks(page);await waitHidden(page);await page.keyboard.press('ArrowRight');await expect.poll(()=>seeks(page)).toBeGreaterThan(before);await expect.poll(async()=>(await snapshot(page)).rate).toBe(1.5);
 await page.keyboard.press('ArrowUp');const opened=(await snapshot(page)).opened;await page.getByRole('button',{name:'下一P',exact:true}).click();await expect.poll(async()=>(await snapshot(page)).opened).toBeGreaterThan(opened);await expect.poll(async()=>(await snapshot(page)).rate).toBe(1.5);expect(errors).toEqual([]);
});
test('ADR-127 the bar: transport on the left with 播放 in the middle, tools on the right, and a preview never moves the line',async({page})=>{
 const errors=await start(page,600000);const box=(id:string)=>page.locator(`[data-focus-id=${id}]`).evaluate(async e=>{await Promise.all(e.getAnimations({subtree:true}).map(a=>a.finished));const r=e.getBoundingClientRect();return {left:Math.round(r.left),right:Math.round(r.right),width:Math.round(r.width),height:Math.round(r.height)};});
 const [previous,toggle,next,more]=[await box('vod-previous'),await box('vod-toggle'),await box('vod-next'),await box('player-more')];
 expect(previous.right).toBeLessThan(toggle.left);expect(toggle.right).toBeLessThan(next.left);expect(next.right).toBeLessThan(700);expect(more.right).toBe(1856);expect([toggle.width,toggle.height]).toEqual([88,88]);
 await page.locator('[data-focus-id=player-timeline]').focus();await page.keyboard.press('ArrowDown');await expect(page.locator('[data-focus-id=vod-toggle]')).toBeFocused();await page.keyboard.press('ArrowRight');await expect(page.locator('[data-focus-id=vod-next]')).toBeFocused();
 await page.locator('[data-focus-id=vod-toggle]').click();await expect.poll(async()=>(await snapshot(page)).state).toBe('PAUSED'); // the running clock changes the width of the time in fonts without even digits
 await page.locator('[data-focus-id=player-timeline]').focus();const line=await box('player-timeline'),bubble=page.locator('.tv-player-preview');await expect(bubble).toBeHidden();await page.keyboard.press('ArrowRight');await expect(bubble).toHaveText(/^预览 .*（\+0:10）$/);expect(await box('player-timeline')).toEqual(line);
 const shown=(await bubble.boundingBox())!;expect(shown.x).toBeGreaterThanOrEqual(64);await page.keyboard.press('Escape');await expect(bubble).toBeHidden();expect(errors).toEqual([]);
});
