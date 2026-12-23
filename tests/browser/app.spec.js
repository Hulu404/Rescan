import {test,expect} from '@playwright/test';
test('scan, correct, retry without losing draft, then add next lens',async({page})=>{
 const session={id:'12345678-1234-1234-1234-123456789012',created_at:'2026-11-18T22:30:00Z',completed_at:null};
 let attempts=0;const ids=[];
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:'export async function createWorker(){return {setParameters:async()=>{},recognize:async()=>({data:{text:"MODEL ABX42\\n+18.5 D\\nSN 001234 007",confidence:90}}),terminate:async()=>{}}} export default {createWorker};'}));
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/lenses')){
   const row=route.request().postDataJSON();ids.push(row.id);attempts++;
   if(attempts===1)return route.fulfill({status:503,json:{error:'Связь прервана'}});
   expect(row.power).toBe(-2.5);expect(row.serial).toBe('001234 007');
   return route.fulfill({json:{...row,scanned_at:'2026-11-18T22:30:00Z'}});
  }
  if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});
  if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});
  return route.fulfill({json:{session,rows:[]}});
 });
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await page.getByRole('button',{name:'Начать сканирование'}).click();
 await page.locator('input[type=file]').first().setInputFiles({name:'label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=','base64')});
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('ABX42');
 await page.getByLabel('Оптическая сила, D',{exact:true}).fill('-2,5');
 // Values read without locating the label are flagged; adding requires explicit confirmation.
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Сверьте выделенные поля');
 await page.getByLabel('Выделенные поля сверены с этикеткой').check();
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Связь прервана');
 await expect(page.getByLabel('Серийный номер (SN)')).toHaveValue('001234 007');
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByText('SN 001234 007',{exact:true})).toBeVisible();
 await expect(page.getByRole('heading',{name:'Сфотографируйте этикетку'})).toBeVisible();
 expect(ids[0]).toBe(ids[1]);
});
test('resume session, export, and display saved values',async({page})=>{
 const session={id:'12345678-1234-1234-1234-123456789012',created_at:'2026-11-18T22:30:00Z',completed_at:null};
 await page.route('**/api/**',async route=>{
  const url=new URL(route.request().url());
  if(url.pathname.endsWith('/complete')){session.completed_at=new Date().toISOString();return route.fulfill({json:{ok:true}});}
  if(url.pathname.endsWith('/excel'))return route.fulfill({status:200,contentType:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',body:'test-download'});
  if(url.pathname==='/api/sessions')return route.fulfill({json:{timeZone:'Europe/Moscow',sessions:[session]}});
  return route.fulfill({json:{session,rows:[{id:'lens-1',model:'ABX42',power:-2.5,serial:'001234 007',scanned_at:'2026-11-18T22:30:00Z'}]}});
 });
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();
 await expect(page.getByRole('heading',{name:'Каждая линза на учёте.'})).toBeVisible();
 await page.getByRole('button',{name:/Сессия от/}).click();
 await expect(page.getByText('SN 001234 007')).toBeVisible();
 await expect(page.getByText('-2.5 D',{exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Камера',exact:true})).toBeVisible();
 await page.getByRole('button',{name:'Завершить и скачать Excel'}).click();
 await expect(page.getByRole('heading',{name:'Реестр готов'})).toBeVisible();
 await expect(page.getByRole('link',{name:'Сохранить готовый файл .xlsx'})).toBeVisible();
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
});
const session0=()=>({id:'12345678-1234-1234-1234-123456789012',created_at:'2026-11-18T22:30:00Z',completed_at:null});
const OCR_STUB='export async function createWorker(){return {setParameters:async()=>{},recognize:async()=>({data:{text:"MODEL ABX42\\n+18.5 D\\nSN 001234 007",confidence:90}}),terminate:async()=>{}}} export default {createWorker};';
test('camera button shoots in-app through getUserMedia, not the file picker',async({page})=>{
 const session=session0();
 // A canvas stream stands in for the phone camera.
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=1280;c.height=720;const x=c.getContext('2d');const draw=()=>{x.fillStyle='#fff';x.fillRect(0,0,1280,720);x.fillStyle='#000';x.fillText('SN 001234 007',100,100);requestAnimationFrame(draw);};draw();return c.captureStream(30);};});
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 let chooser=false;page.on('filechooser',()=>{chooser=true;});
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await page.getByRole('button',{name:'Начать сканирование'}).click();
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 await expect(page.getByRole('dialog',{name:'Съёмка этикетки'})).toBeVisible();
 await page.getByRole('button',{name:'Снять'}).click();
 await expect(page.getByRole('dialog')).toHaveCount(0);
 await expect(page.getByLabel('Серийный номер (SN)')).toHaveValue('001234 007');
 expect(chooser).toBe(false);
});
test('only the area inside the guide is photographed',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 const session=session0();
 // Red everywhere except a green band just around the guide: 348–471 CSS px of 844 → 793–1071 of 1920.
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=1080;c.height=1920;const x=c.getContext('2d');const draw=()=>{x.fillStyle='#f00';x.fillRect(0,0,1080,1920);x.fillStyle='#0f0';x.fillRect(0,780,1080,305);requestAnimationFrame(draw);};draw();return c.captureStream(30);};});
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await page.getByRole('button',{name:'Начать сканирование'}).click();
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 await page.getByRole('button',{name:'Снять'}).click();
 const photo=page.getByAltText('Сфотографированная этикетка линзы');
 await expect(photo).toBeVisible();
 const shot=await photo.evaluate(async img=>{await img.decode();const c=document.createElement('canvas');c.width=img.naturalWidth;c.height=img.naturalHeight;const x=c.getContext('2d');x.drawImage(img,0,0);const px=x.getImageData(0,0,c.width,c.height).data;let red=0;for(let i=0;i<px.length;i+=4)if(px[i]>128)red++;return {width:c.width,height:c.height,red};});
 expect(shot.red).toBe(0);
 expect(Math.abs(shot.width-781)).toBeLessThanOrEqual(3);
 expect(Math.abs(shot.height-279)).toBeLessThanOrEqual(3);
});
test('camera refusal offers the gallery instead of a dead end',async({page})=>{
 const session=session0();
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError');};});
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await page.getByRole('button',{name:'Начать сканирование'}).click();
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 await expect(page.getByRole('dialog')).toContainText('Нет доступа к камере');
 const chooser=page.waitForEvent('filechooser');
 await page.getByRole('dialog').getByRole('button',{name:'Из галереи'}).click();
 await chooser;
 await expect(page.getByRole('dialog')).toHaveCount(0);
});
test('inside Telegram the Excel goes through the native downloader or to the chat',async({page})=>{
 const session=session0();const calls=[];
 await page.route('**/telegram-web-app.js',route=>route.fulfill({contentType:'application/javascript',body:'window.Telegram={WebApp:{initData:"query_id=1&hash=x",ready(){},expand(){},isVersionAtLeast:v=>Number(v)<=8,downloadFile(p,cb){window.__download=p;cb&&cb(true);},HapticFeedback:{notificationOccurred(){}},enableClosingConfirmation(){},disableClosingConfirmation(){}}};'}));
 await page.route('**/api/**',route=>{
  const url=new URL(route.request().url());calls.push(url.pathname);
  if(url.pathname.endsWith('/complete')){session.completed_at=new Date().toISOString();return route.fulfill({json:{ok:true}});}
  if(url.pathname.endsWith('/excel-link'))return route.fulfill({json:{path:'/api/download/abc.def',fileName:'rescan-12345678.xlsx'}});
  if(url.pathname.endsWith('/excel-to-chat'))return route.fulfill({json:{ok:true}});
  if(url.pathname==='/api/sessions')return route.fulfill({json:{timeZone:'Europe/Moscow',sessions:[session]}});
  return route.fulfill({json:{session,rows:[{id:'lens-1',model:'ABX42',power:-2.5,serial:'001234 007',scanned_at:'2026-11-18T22:30:00Z'}]}});
 });
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await page.getByRole('button',{name:/Сессия от/}).click();
 await page.getByRole('button',{name:'Завершить и скачать Excel'}).click();
 await expect(page.getByRole('status')).toContainText('Telegram скачивает файл');
 const requested=await page.evaluate(()=>window.__download);
 expect(requested.file_name).toBe('rescan-12345678.xlsx');
 expect(new URL(requested.url).pathname).toBe('/api/download/abc.def');
 // The blob link only exists in a plain browser; in Telegram it would be a dead link.
 await expect(page.getByRole('link',{name:'Сохранить готовый файл .xlsx'})).toHaveCount(0);
 await page.getByRole('button',{name:'Отправить Excel в чат'}).click();
 await expect(page.getByRole('status')).toContainText('отправлен в чат');
 expect(calls.filter(p=>p.endsWith('/excel'))).toHaveLength(0);
});
const recognizeStub=result=>`export async function recognizeLabel(){return ${JSON.stringify(result)};}`;
const CODE_SCAN={
 fields:{model:'CNW0T2',power:'+20.5',serial:'26187115 027'},
 review:{
  model:{status:'ok',candidates:[],needsCheck:false,note:'',source:'code'},
  power:{status:'ok',candidates:[],needsCheck:false,note:'',source:'code'},
  serial:{status:'ok',candidates:[],needsCheck:false,note:'',source:'code'},
 },
 crops:{},raw:'',method:'code',misframed:false,
};
const MISFRAMED_NOTE='Этикетка в рамке не целиком или не по центру — переснимите';
const MISFRAMED_SCAN={
 fields:{model:'',power:'',serial:''},
 review:{
  model:{status:'missing',candidates:['CNW0T2'],needsCheck:true,note:MISFRAMED_NOTE},
  power:{status:'missing',candidates:['+20.5'],needsCheck:true,note:MISFRAMED_NOTE},
  serial:{status:'missing',candidates:['26187115 027'],needsCheck:true,note:MISFRAMED_NOTE},
 },
 crops:{},raw:'',method:'misframed',misframed:true,
};
async function openFreshSession(page){
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();
 await page.getByRole('button',{name:'Начать сканирование'}).click();
}
test('barcode-filled fields show source captions',async({page})=>{
 const session=session0();
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:recognizeStub(CODE_SCAN)}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles({name:'label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=','base64')});
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await expect(page.getByText('из кода')).toHaveCount(3);
});
test('misframed scan warns and blocks add until manual entry',async({page})=>{
 const session=session0();
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:recognizeStub(MISFRAMED_SCAN)}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles({name:'label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=','base64')});
 await expect(page.getByRole('alert')).toContainText('В кадре две коробки. Переснимите одну');
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('');
 await expect(page.getByLabel('Оптическая сила, D',{exact:true})).toHaveValue('');
 await expect(page.getByLabel('Серийный номер (SN)',{exact:true})).toHaveValue('');
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeDisabled();
 await page.getByLabel('Модель линзы',{exact:true}).fill('CNW0T2');
 await page.getByLabel('Серийный номер (SN)',{exact:true}).fill('26187115 027');
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeEnabled();
});
test('next box button opens the in-app camera',async({page})=>{
 const session=session0();
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:recognizeStub(CODE_SCAN)}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/lenses'))return route.fulfill({json:{...route.request().postDataJSON(),scanned_at:'2026-11-18T22:30:00Z'}});
  if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});
  if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});
  return route.fulfill({json:{session,rows:[]}});
 });
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=640;c.height=480;return c.captureStream(30);};});
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles({name:'label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=','base64')});
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('button',{name:'Следующая коробка'})).toBeVisible();
 await page.getByRole('button',{name:'Следующая коробка'}).click();
 await expect(page.getByRole('dialog',{name:'Съёмка этикетки'})).toBeVisible();
});
test('configuration failure is visible and does not pretend to save',async({page})=>{
 await page.route('**/api/**',route=>route.fulfill({status:503,json:{error:'Supabase ещё не настроен'}}));
 await page.goto('/');await page.getByRole('button',{name:'Линзы'}).click();await expect(page.getByRole('alert')).toContainText('Supabase ещё не настроен');
 await page.getByRole('button',{name:'Начать сканирование'}).click();
 await expect(page.getByRole('heading',{name:'Каждая линза на учёте.'})).toBeVisible();
});

const TEXT_SCAN={
 fields:{model:'ABX42',power:'+18.5',serial:'001234 007'},
 review:{
  model:{status:'ok',candidates:[],needsCheck:false,note:'',source:'text'},
  power:{status:'ok',candidates:[],needsCheck:false,note:'',source:'text'},
  serial:{status:'ok',candidates:[],needsCheck:false,note:'',source:'text'},
 },
 crops:{},raw:'',method:'code+text',misframed:false,
};
const BOTH_SCAN={
 fields:{model:'CNW0T2',power:'+20.5',serial:'26187115 027'},
 review:{
  model:{status:'ok',candidates:[],needsCheck:false,note:'',source:'both'},
  power:{status:'ok',candidates:[],needsCheck:false,note:'',source:'both'},
  serial:{status:'ok',candidates:[],needsCheck:false,note:'',source:'both'},
 },
 crops:{},raw:'',method:'code+text',misframed:false,
};
const NO_SOURCE_SCAN={
 fields:{model:'ABX42',power:'+18.5',serial:'001234 007'},
 review:{
  model:{status:'conflict',candidates:['ABX99'],needsCheck:true,note:''},
  power:{status:'ok',candidates:[],needsCheck:false,note:''},
  serial:{status:'ok',candidates:[],needsCheck:false,note:''},
 },
 crops:{},raw:'',method:'plate',misframed:false,
};
const UNREADABLE_FIELD_NOTE='Этикетка в рамке не читается — переснимите ближе и без бликов';
const CODE39_SERIAL_NOTE='Сверьте серийный номер с этикеткой';
const CODE_NEEDS_CHECK={
 fields:{model:'CNW0T2',power:'+20.5',serial:'26187115 027'},
 review:{
  model:{status:'ok',candidates:['CNW0T2X'],needsCheck:false,note:'',source:'text'},
  power:{status:'ok',candidates:['+20.0'],needsCheck:false,note:'',source:'text'},
  serial:{status:'ok',candidates:['26187115 027'],needsCheck:true,note:CODE39_SERIAL_NOTE,source:'code'},
 },
 crops:{},raw:'',method:'code',misframed:false,
};
const UNREADABLE_SCAN={
 fields:{model:'',power:'',serial:''},
 review:{
  model:{status:'missing',candidates:['CNW0T2'],needsCheck:true,note:'Модель не распознана — введите вручную'},
  power:{status:'missing',candidates:['+20.5'],needsCheck:true,note:UNREADABLE_FIELD_NOTE},
  serial:{status:'missing',candidates:['26187115 027'],needsCheck:true,note:UNREADABLE_FIELD_NOTE},
 },
 crops:{},raw:'',method:'unreadable',misframed:false,
};
const tinyPng={name:'label.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5V8AAAAASUVORK5CYII=','base64')};
const RECOGNIZE_MUTABLE='export async function recognizeLabel(){return window.__scanResult;}';
async function stubScan(page,session,result){
 await page.addInitScript(r=>{window.__scanResult=r;}, result);
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:RECOGNIZE_MUTABLE}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/lenses'))return route.fulfill({json:{...route.request().postDataJSON(),scanned_at:'2026-11-18T22:30:00Z'}});
  if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});
  if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});
  return route.fulfill({json:{session,rows:[]}});
 });
}
async function rescan(page,result){
 await page.evaluate(r=>{window.__scanResult=r;}, result);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
}
async function noHorizontalOverflow(page){
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBe(true);
}
test('fields from text and both show matching source captions',async({page})=>{
 const session=session0();
 await stubScan(page,session,TEXT_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByText('из текста')).toHaveCount(3);
 await rescan(page,BOTH_SCAN);
 await expect(page.getByText('код и текст совпали')).toHaveCount(3);
});
test('fields without source show no source caption',async({page})=>{
 const session=session0();
 await stubScan(page,session,NO_SOURCE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('ABX42');
 await expect(page.getByText('из кода')).toHaveCount(0);
 await expect(page.getByText('из текста')).toHaveCount(0);
 await expect(page.getByText('код и текст совпали')).toHaveCount(0);
});
test('editing a field removes its source caption',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByText('из кода')).toHaveCount(3);
 await page.getByLabel('Модель линзы',{exact:true}).fill('CNW0T2X');
 await expect(page.locator('.field').filter({has:page.getByLabel('Модель линзы',{exact:true})}).getByText('из кода')).toHaveCount(0);
 await expect(page.getByText('из кода')).toHaveCount(2);
});
test('code source with needsCheck blocks add without confirmation',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_NEEDS_CHECK);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Сверьте выделенные поля');
});
test('unreadable scan shows banner and model note',async({page})=>{
 const session=session0();
 await stubScan(page,session,UNREADABLE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByText('Этикетка не читается — переснимите ближе и без бликов')).toBeVisible();
 await expect(page.getByText('Модель не распознана — введите вручную')).toBeVisible();
});
test('empty crops render no field crop images',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await expect(page.locator('.field-crop')).toHaveCount(0);
});
test('after add the gallery button stays available',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('button',{name:'Следующая коробка'})).toBeVisible();
 const chooser=page.waitForEvent('filechooser');
 await page.getByRole('button',{name:'Из галереи',exact:true}).click();
 await chooser;
});
test('misframed add works again after a successful rescan',async({page})=>{
 const session=session0();
 await stubScan(page,session,MISFRAMED_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeDisabled();
 await rescan(page,CODE_SCAN);
 await expect(page.getByText('В кадре две коробки. Переснимите одну')).toHaveCount(0);
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByText('CNW0T2',{exact:true}).first()).toBeVisible();
});
test('390x844 layout has no horizontal overflow with captions and banners',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 const session=session0();
 await stubScan(page,session,MISFRAMED_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByRole('alert')).toContainText('В кадре две коробки');
 await noHorizontalOverflow(page);
 await rescan(page,UNREADABLE_SCAN);
 await expect(page.getByText('Модель не распознана — введите вручную')).toBeVisible();
 await noHorizontalOverflow(page);
 await rescan(page,CODE_NEEDS_CHECK);
 await expect(page.getByText('из кода').first()).toBeVisible();
 await noHorizontalOverflow(page);
});
const DISPUTED_SERIAL_CODE={
 fields:{model:'CNW0T2',power:'+20.5',serial:'26187115 027'},
 review:{
  model:{status:'ok',candidates:[],needsCheck:false,note:'',source:'text'},
  power:{status:'ok',candidates:[],needsCheck:false,note:'',source:'text'},
  serial:{status:'ok',candidates:['26187115 027'],needsCheck:true,note:CODE39_SERIAL_NOTE,source:'code'},
 },
 crops:{},raw:'',method:'code',misframed:false,
};
test('disputed Code 39 serial waits for confirmation before saving',async({page})=>{
 const session=session0();
 let lensCalls=0;
 await stubScan(page,session,DISPUTED_SERIAL_CODE);
 await page.route('**/api/**',async route=>{
  const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/lenses')){lensCalls++;return route.fulfill({json:{...route.request().postDataJSON(),scanned_at:'2026-11-18T22:30:00Z'}});}
  if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});
  if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});
  return route.fulfill({json:{session,rows:[]}});
 });
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.locator('.field').filter({has:page.getByLabel('Серийный номер (SN)')}).getByText('из кода')).toBeVisible();
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByRole('alert')).toContainText('Сверьте выделенные поля');
 expect(lensCalls).toBe(0);
 await page.getByLabel('Выделенные поля сверены с этикеткой').check();
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await expect(page.getByText('SN 26187115 027')).toBeVisible();
 expect(lensCalls).toBe(1);
});
test('rapid double shutter captures one photo',async({page})=>{
 const session=session0();
 await page.addInitScript(()=>{
  const orig=HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob=function(cb,type,quality){setTimeout(()=>orig.call(this,cb,type,quality),80);};
 });
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=1280;c.height=720;const x=c.getContext('2d');const draw=()=>{x.fillStyle='#fff';x.fillRect(0,0,1280,720);requestAnimationFrame(draw);};draw();return c.captureStream(30);};});
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:'export async function recognizeLabel(){window.__captures=(window.__captures||0)+1;return '+JSON.stringify(CODE_SCAN)+';}'}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await openFreshSession(page);
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 const shutter=page.getByRole('button',{name:'Снять'});
 await expect(shutter).toBeEnabled();
 await page.evaluate(async()=>{const b=document.querySelector('button.camera-shutter');b.click();b.click();await new Promise(r=>setTimeout(r,250));});
 await expect(page.getByLabel('Серийный номер (SN)')).toHaveValue('26187115 027');
 expect(await page.evaluate(()=>window.__captures)).toBe(1);
});
const OCR_LOGGER_STUB='export async function createWorker(lang,n,opts){window.__ocrLogger=opts?.logger;return {setParameters:async()=>{},recognize:async()=>({data:{text:"",confidence:0}}),terminate:async()=>{}}} export default {createWorker};';
test('second scan ocr progress follows worker logger',async({page})=>{
 const session=session0();
 const code=JSON.stringify(CODE_SCAN);
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_LOGGER_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:`let n=0;export async function recognizeLabel(){n++;if(n===1)return ${code};await new Promise(r=>{window.__releaseSecond=r;});return ${code};}`}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;
  if(path.endsWith('/lenses'))return route.fulfill({json:{...route.request().postDataJSON(),scanned_at:'2026-11-18T22:30:00Z'}});
  if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});
  if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});
  return route.fulfill({json:{session,rows:[]}});
 });
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await page.getByRole('button',{name:'Добавить',exact:true}).click();
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByText('Распознаём текст')).toBeVisible();
 await page.evaluate(()=>window.__ocrLogger({status:'recognizing text',progress:0.57}));
 await expect(page.getByRole('status')).toContainText('57%');
 await page.evaluate(()=>window.__releaseSecond());
});
test('heic upload shows format error without starting scan',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles({name:'label.heic',mimeType:'image/heic',buffer:tinyPng.buffer});
 await expect(page.getByRole('alert')).toContainText('Выберите фотографию JPEG, PNG или WebP. Для HEIC');
 await expect(page.getByRole('heading',{name:'Сфотографируйте этикетку'})).toBeVisible();
});
test('oversized upload shows size error without starting scan',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 const big=Buffer.alloc(20*1024*1024+1);
 await page.locator('input[type=file]').first().setInputFiles({name:'big.png',mimeType:'image/png',buffer:big});
 await expect(page.getByRole('alert')).toContainText('Фотография должна быть меньше 20 МБ');
 await expect(page.getByRole('heading',{name:'Сфотографируйте этикетку'})).toBeVisible();
});
test('heic on filled draft keeps draft and shows format error',async({page})=>{
 const session=session0();
 await stubScan(page,session,CODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await page.locator('input[type=file]').nth(1).setInputFiles({name:'label.heic',mimeType:'image/heic',buffer:tinyPng.buffer});
 await expect(page.getByRole('alert')).toContainText('Выберите фотографию JPEG, PNG или WebP. Для HEIC');
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
});
test('canvas failure unlocks shutter with capture error',async({page})=>{
 const session=session0();
 await page.addInitScript(()=>{const orig=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(type){if(type==='2d'&&this.dataset.stream!=='1')return null;return orig.call(this,type);};});
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.dataset.stream='1';c.width=1280;c.height=720;const x=c.getContext('2d');const draw=()=>{x.fillStyle='#fff';x.fillRect(0,0,1280,720);requestAnimationFrame(draw);};draw();return c.captureStream(30);};});
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await openFreshSession(page);
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 const shutter=page.getByRole('button',{name:'Снять'});
 await shutter.click();
 await expect(page.getByRole('dialog')).toContainText('Не удалось сделать снимок. Попробуйте ещё раз.');
 await expect(page.getByRole('button',{name:'Снять'})).toBeEnabled();
});
test('stale recognition cannot overwrite a newer scan',async({page})=>{
 const session=session0();
 const LATE_MISFRAMED=JSON.stringify(MISFRAMED_SCAN);
 const FAST_CODE=JSON.stringify(CODE_SCAN);
 await page.route('**/tesseract__js.js*',route=>route.fulfill({contentType:'application/javascript',body:OCR_STUB}));
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:`let n=0;export async function recognizeLabel(){n++;if(n===1){await new Promise(r=>{window.__releaseSlow=r;});return ${LATE_MISFRAMED};}return ${FAST_CODE};}`}));
 await page.route('**/api/**',route=>{const path=new URL(route.request().url()).pathname;if(path==='/api/sessions'&&route.request().method()==='POST')return route.fulfill({json:session});if(path==='/api/sessions')return route.fulfill({json:{sessions:[],timeZone:'Europe/Moscow'}});return route.fulfill({json:{session,rows:[]}});});
 await openFreshSession(page);
 const input=page.locator('input[type=file]').first();
 await input.setInputFiles(tinyPng);
 await expect(page.getByText('Распознаём текст')).toBeVisible();
 await input.setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await page.evaluate(()=>window.__releaseSlow());
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(page.getByText('из кода')).toHaveCount(3);
});
// Shooting modes (owner, 21.12): the employee picks «Коробка» or «Наклейка» once per session.
const RECOGNIZE_RECORDING='export async function recognizeLabel(file,worker,options){(window.__scanOptions||=[]).push(options);return window.__scanResult;}';
async function stubRecordingScan(page,session,result){
 await stubScan(page,session,result);
 await page.route('**/src/ocr/recognize.js*',route=>route.fulfill({contentType:'application/javascript',body:RECOGNIZE_RECORDING}));
}
const scanOptions=page=>page.evaluate(()=>window.__scanOptions||[]);
const modeButton=(page,name)=>page.getByRole('group',{name:'Что снимаем'}).getByRole('button',{name,exact:true});
const WRONG_MODE_SCAN={
 fields:{model:'',power:'',serial:''},
 review:Object.fromEntries(['model','power','serial'].map(k=>[k,{status:'missing',candidates:[],needsCheck:true,note:'Похоже на наклейку — переключите режим на «Наклейка»'}])),
 crops:{},raw:'',method:'wrong-mode',misframed:false,suggestedMode:'sticker',
};
test('gallery scans are read in the selected shooting mode',async({page})=>{
 await stubRecordingScan(page,session0(),CODE_SCAN);
 await openFreshSession(page);
 await expect(modeButton(page,'Коробка')).toHaveAttribute('aria-pressed','true');
 await expect(page.getByText('Торец одной коробки целиком в рамке')).toBeVisible();
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 await page.getByRole('button',{name:'Отменить снимок'}).click();
 await modeButton(page,'Наклейка').click();
 await expect(modeButton(page,'Наклейка')).toHaveAttribute('aria-pressed','true');
 await expect(modeButton(page,'Коробка')).toHaveAttribute('aria-pressed','false');
 await expect(page.getByText('Одна наклейка в центре рамки')).toBeVisible();
 await page.locator('input[type=file]').nth(1).setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 expect(await scanOptions(page)).toEqual([{framed:false,mode:'box'},{framed:false,mode:'sticker'}]);
});
test('the camera shows the mode, can switch it and shoots in it',async({page})=>{
 await page.addInitScript(()=>{navigator.mediaDevices.getUserMedia=async()=>{const c=document.createElement('canvas');c.width=1280;c.height=720;const x=c.getContext('2d');const draw=()=>{x.fillStyle='#fff';x.fillRect(0,0,1280,720);requestAnimationFrame(draw);};draw();return c.captureStream(30);};});
 await stubRecordingScan(page,session0(),CODE_SCAN);
 await openFreshSession(page);
 await page.getByRole('button',{name:'Камера',exact:true}).click();
 const dialog=page.getByRole('dialog',{name:'Съёмка этикетки'});
 await expect(dialog.getByText('Торец одной коробки целиком в рамке')).toBeVisible();
 await dialog.getByRole('button',{name:'Наклейка',exact:true}).click();
 await expect(dialog.getByRole('button',{name:'Наклейка',exact:true})).toHaveAttribute('aria-pressed','true');
 await expect(dialog.getByText('Одна наклейка в центре рамки')).toBeVisible();
 await page.getByRole('button',{name:'Снять'}).click();
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 expect(await scanOptions(page)).toEqual([{framed:true,mode:'sticker'}]);
 await expect(modeButton(page,'Наклейка')).toHaveAttribute('aria-pressed','true');
});
test('the mode is remembered for the session after a reload',async({page})=>{
 await stubRecordingScan(page,session0(),CODE_SCAN);
 await openFreshSession(page);
 await modeButton(page,'Наклейка').click();
 await page.reload();
 await openFreshSession(page);
 await expect(modeButton(page,'Наклейка')).toHaveAttribute('aria-pressed','true');
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 expect(await scanOptions(page)).toEqual([{framed:false,mode:'sticker'}]);
});
test('blocked storage does not break the mode switch',async({page})=>{
 await page.addInitScript(()=>{const fail=()=>{throw new DOMException('blocked','SecurityError');};Storage.prototype.getItem=fail;Storage.prototype.setItem=fail;});
 await stubRecordingScan(page,session0(),CODE_SCAN);
 await openFreshSession(page);
 await expect(modeButton(page,'Коробка')).toHaveAttribute('aria-pressed','true');
 await modeButton(page,'Наклейка').click();
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByLabel('Модель линзы',{exact:true})).toHaveValue('CNW0T2');
 expect(await scanOptions(page)).toEqual([{framed:false,mode:'sticker'}]);
});
test('a label of the other type blocks add and offers to switch the mode',async({page})=>{
 await stubRecordingScan(page,session0(),WRONG_MODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByRole('alert')).toContainText('Похоже на наклейку — переключите режим на «Наклейка»');
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeDisabled();
 await page.getByRole('button',{name:'Переключить на «Наклейка»'}).click();
 await expect(modeButton(page,'Наклейка')).toHaveAttribute('aria-pressed','true');
 await expect(page.getByRole('alert')).toHaveCount(0);
 await expect(page.getByRole('heading',{name:'Сфотографируйте этикетку'})).toBeVisible();
});
test('a wrong-mode draft can still be added after manual entry',async({page})=>{
 await stubRecordingScan(page,session0(),WRONG_MODE_SCAN);
 await openFreshSession(page);
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await page.getByLabel('Модель линзы',{exact:true}).fill('CNW0T2');
 await page.getByLabel('Серийный номер (SN)',{exact:true}).fill('26187115 027');
 await expect(page.getByRole('button',{name:'Добавить',exact:true})).toBeEnabled();
});
test('a misframed sticker asks to aim at one sticker',async({page})=>{
 await stubRecordingScan(page,session0(),MISFRAMED_SCAN);
 await openFreshSession(page);
 await modeButton(page,'Наклейка').click();
 await page.locator('input[type=file]').first().setInputFiles(tinyPng);
 await expect(page.getByRole('alert')).toContainText('В рамке несколько наклеек. Наведите на одну');
 await expect(page.getByText('В кадре две коробки')).toHaveCount(0);
});
test('the mode switch fits a 390 px screen',async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await stubRecordingScan(page,session0(),CODE_SCAN);
 await openFreshSession(page);
 await expect(modeButton(page,'Наклейка')).toBeVisible();
 await noHorizontalOverflow(page);
});
