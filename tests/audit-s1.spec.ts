
import { test, expect, Page } from '@playwright/test';
import path from 'path'; import fs from 'fs';
const fx=(n:string)=>path.resolve(process.cwd(),'tests/fixtures',n);
const D=(p:Page,e:string)=>p.evaluate(`(()=>{const d=window.__REDLINE_DEBUG;return ${e}})()`) as Promise<any>;
const log=(k:string,v:any)=>console.log('PROBE '+k+' :: '+JSON.stringify(v));
async function open(p:Page,f:string,pages?:number){await p.setInputFiles('#file-input-pdf',fx(f));await p.waitForSelector('#canvas-scroll-container',{state:'visible'});await p.waitForTimeout(900);}
async function drag(p:Page,x1:number,y1:number,x2:number,y2:number,button:any='left'){await p.mouse.move(x1,y1);await p.mouse.down({button});await p.mouse.move((x1+x2)/2,(y1+y2)/2,{steps:4});await p.mouse.move(x2,y2,{steps:4});await p.mouse.up({button});await p.waitForTimeout(150);}
async function vp(p:Page){const b=(await p.locator('#konva-container').boundingBox())!;return b;}
async function box(p:Page,x1:number,y1:number,x2:number,y2:number){const b=await vp(p);await p.click('[data-tool="box"]');await drag(p,b.x+x1,b.y+y1,b.x+x2,b.y+y2);}
async function undo(p:Page){await p.evaluate(()=>{const el=document.activeElement as HTMLElement|null;el?.blur?.();});await p.keyboard.press('Control+z');await p.waitForTimeout(250);}
async function redo(p:Page){await p.evaluate(()=>{const el=document.activeElement as HTMLElement|null;el?.blur?.();});await p.keyboard.press('Control+y');await p.waitForTimeout(250);}
test.beforeEach(async({page})=>{await page.addInitScript(()=>{delete (window as any).showSaveFilePicker});await page.goto('/');page.on('pageerror',e=>log('pageerror',e.message.slice(0,160)));});


test('P1 second document',async({page})=>{await open(page,'test.pdf');const b=await vp(page);const cx=b.width/2;
 await box(page,cx-60,200,cx+20,260);log('P1.first doc markups',await D(page,'d.markups'));
 await open(page,'test-3page.pdf');log('P1.pages',await D(page,'d.totalPages'));
 await box(page,cx-60,200,cx+20,260);expect(await D(page,'d.markups')).toBe(1);
 await page.click('[data-tool="count"]');await page.mouse.click(b.x+cx,b.y+300);await page.waitForTimeout(200);log('P1.second doc after count click',await D(page,'d.markupTypes'));expect(await D(page,'d.markupTypes')).toContain('count');});
test('P3 pan over selected',async({page})=>{await open(page,'test.pdf');const b=await vp(page);const cx=b.width/2;
 await box(page,cx-60,200,cx+20,260);const r0=await D(page,'d.markupScreenRects[0]');const m0=await D(page,'{x:d.selectedMarkup.x,y:d.selectedMarkup.y}');
 await page.keyboard.press('h');await page.waitForTimeout(100);expect(await D(page,'d.selectOverlayRects.length')).toBe(0);
 await drag(page,b.x+cx-20,b.y+230,b.x+cx+60,b.y+290);
 await page.click('[data-tool="select"]');const r1=await D(page,'d.markupScreenRects[0]');await page.mouse.click(b.x+r1.x+r1.width/2,b.y+r1.y+r1.height/2);await page.waitForTimeout(100);
 expect(await D(page,'d.selectedMarkup&&{x:d.selectedMarkup.x,y:d.selectedMarkup.y}')).toEqual(m0);});
test('P5 style undo',async({page})=>{await open(page,'test.pdf');const b=await vp(page);const cx=b.width/2;
 await box(page,cx-60,200,cx+20,260);const before=await D(page,'d.selectedMarkup.style.strokeWidth');
 await page.evaluate(()=>{const r=document.querySelector('#properties-content input[type=range]') as HTMLInputElement;r.value='9';r.dispatchEvent(new Event('change',{bubbles:true}))});
 expect(await D(page,'d.markups')).toBe(1);
 expect(await D(page,'d.selectedMarkup.style.strokeWidth')).toBe(9);
 await undo(page);
 expect(await D(page,'d.markups')).toBe(1);
 expect(await D(page,'d.selectedMarkup.style.strokeWidth')).toBe(before);
 await undo(page);
 expect(await D(page,'d.markups')).toBe(0);});
test('P6 undo after structural',async({page})=>{await open(page,'test-3page.pdf');const b=await vp(page);const cx=b.width/2;
 await D(page,'d.rotatePage(2)');await page.waitForTimeout(600);await box(page,cx-60,200,cx+20,260);await box(page,cx-60,300,cx+20,360);
 expect(await D(page,'d.markups')).toBe(2);
 await undo(page);
 expect(await D(page,'d.markups')).toBe(1);
 await undo(page);
 expect(await D(page,'d.markups')).toBe(0);
 await redo(page);
 expect(await D(page,'d.markups')).toBe(1);
 await redo(page);
 expect(await D(page,'d.markups')).toBe(2);});