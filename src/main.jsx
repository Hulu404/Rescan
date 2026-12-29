import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { createWorker } from 'tesseract.js';
import { clinicDate, parsePower } from '../shared/label.js';
import { recognizeLabel } from './ocr/recognize.js';
import { LabelFields, needsConfirmation } from './LabelFields.jsx';
import { CameraCapture, canUseLiveCamera } from './CameraCapture.jsx';
import { MISFRAMED_TEXT, MODE_HINTS, MODE_NAMES, ModeSwitch, loadMode, saveMode } from './ShootingMode.jsx';
import { BloodAccess } from './blood/BloodAccess.jsx';
import './style.css';
const tg=window.Telegram?.WebApp;
async function api(path,body){
 const response=await fetch('/api'+path,{method:body ? 'POST':'GET',headers:{'Content-Type':'application/json','X-Telegram-Init-Data':tg?.initData||''},...(body?{body:JSON.stringify(body)}:{})});
 if(!response.ok){const data=await response.json().catch(()=>({}));throw new Error(data.error||'Нет связи с сервером. Повторите попытку');}
 return path.endsWith('/excel')?response.blob():response.json();
}
function Icon({name,size=24}){const paths={scan:<><path d="M8 3H3v5m13-5h5v5M3 16v5h5m13-5v5h-5M4 12h16"/><path d="M8 8h8v8H8z"/></>,plus:<path d="M12 5v14M5 12h14"/>,camera:<><path d="M4 6h4l2-3h4l2 3h4v14H4z"/><circle cx="12" cy="12" r="4"/></>,image:<><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8" cy="8" r="1"/><path d="m3 17 5-5 4 4 4-6 5 7"/></>,download:<path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5"/>,check:<path d="m5 12 4 4L19 6"/>,arrow:<path d="m14 6-6 6 6 6"/>};return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{paths[name]}</svg>}
// Header label and footer line per section; the fork screen names neither.
const SECTION_TEXT={lenses:{label:'УЧЁТ ЛИНЗ',footer:'Данные этикетки → Excel'},blood:{label:'АНАЛИЗЫ КРОВИ',footer:'Лист карты → наклейки на пробирки'}};
const SECTION_CHOICES=[['lenses','Линзы','Сессии: этикетки → реестр Excel'],['blood','Кровь','Лист карты → наклейки на пробирки']];
/** First screen: the employee picks a section; nothing is chosen in advance. */
function SectionFork({onChoose}){return <section className="fork" aria-labelledby="fork-title"><div className="eyebrow">ОФТАЛЬМОЛОГИЯ · РАБОЧЕЕ ПРОСТРАНСТВО</div><h1 id="fork-title">Линзы или кровь?</h1><div className="fork-choices">{SECTION_CHOICES.map(([key,name,hint])=><button key={key} type="button" className="fork-choice" onClick={()=>onChoose(key)}><b>{name}</b><small>{hint}</small></button>)}</div></section>;}
function App(){
 const [sessions,setSessions]=useState([]),[session,setSession]=useState(null),[rows,setRows]=useState([]),[zone,setZone]=useState('Europe/Moscow');
 const [busy,setBusy]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[photo,setPhoto]=useState(''),[raw,setRaw]=useState(''),[fields,setFields]=useState({model:'',power:'',serial:''}),[readFields,setReadFields]=useState({model:'',power:'',serial:''}),[review,setReview]=useState({}),[crops,setCrops]=useState({}),[scanMethod,setScanMethod]=useState(''),[misframed,setMisframed]=useState(false),[confirmed,setConfirmed]=useState(false),[progress,setProgress]=useState(null),[download,setDownload]=useState(''),[cameraOpen,setCameraOpen]=useState(false),[showNextBox,setShowNextBox]=useState(false),[mode,setMode]=useState('box'),[shotMode,setShotMode]=useState('box'),[suggestedMode,setSuggestedMode]=useState(null),[section,setSection]=useState(null);
 const inTelegram=Boolean(tg?.initData);
 // Telegram's WebView ignores <a download>; its native downloader exists since Bot API 8.0.
 const nativeDownload=inTelegram&&typeof tg.downloadFile==='function'&&tg.isVersionAtLeast?.('8.0');
 const camera=useRef(),gallery=useRef(),worker=useRef(),exportedFile=useRef(),draftId=useRef(crypto.randomUUID()),newId=useRef(crypto.randomUUID()),scanGeneration=useRef(0),progressScan=useRef(0);
 async function run(fn){setBusy(true);setError('');setNotice('');try{await fn();}catch(e){setError(e.message);}finally{setBusy(false);}}
 async function refresh(){const data=await api('/sessions');setSessions(data.sessions);setZone(data.timeZone);}
 useEffect(()=>{tg?.ready();tg?.expand();return()=>{worker.current?.terminate();};},[]);
 useEffect(()=>()=>{if(photo)URL.revokeObjectURL(photo);},[photo]);
 useEffect(()=>()=>{if(download)URL.revokeObjectURL(download);},[download]);
 useEffect(()=>{if(photo)tg?.enableClosingConfirmation?.();else tg?.disableClosingConfirmation?.();const handler=e=>{if(photo){e.preventDefault();e.returnValue='';}};window.addEventListener('beforeunload',handler);return()=>window.removeEventListener('beforeunload',handler);},[photo]);
 function clearDraft(){setPhoto('');setRaw('');setFields({model:'',power:'',serial:''});setReadFields({model:'',power:'',serial:''});setReview({});setCrops({});setScanMethod('');setMisframed(false);setSuggestedMode(null);setConfirmed(false);draftId.current=crypto.randomUUID();}
 function openCamera(){canUseLiveCamera()?setCameraOpen(true):camera.current.click();}
 function openNextCapture(){setShowNextBox(false);openCamera();}
 const misframedDraft=(misframed||scanMethod==='wrong-mode')&&!fields.model.trim()&&!fields.serial.trim();
 function chooseMode(next){setMode(next);if(session)saveMode(session.id,next);}
 function switchToSuggested(){chooseMode(suggestedMode);clearDraft();}
 async function open(id){const data=await api('/sessions/'+id);setMode(loadMode(data.session.id));setSession(data.session);setRows(data.rows);setDownload('');clearDraft();setShowNextBox(false);}
 function applyScanResult(result){const framedScan=Boolean(result.misframed||result.method==='misframed');setRaw(result.raw);setFields(result.fields);setReadFields(result.fields);setReview(result.review);setCrops(result.crops);setScanMethod(result.method||'');setMisframed(framedScan);setSuggestedMode(result.suggestedMode??null);setShowNextBox(false);setNotice(framedScan||result.method==='wrong-mode'?'':'Проверьте все три поля по фотографии перед добавлением.');}
 async function scan(file,{framed=false}={}){if(!file)return;
  if(!/^image\/(jpeg|png|webp|bmp)$/.test(file.type)){setError('Выберите фотографию JPEG, PNG или WebP. Для HEIC сначала сохраните копию в JPEG.');return;}
  if(file.size>20*1024*1024){setError('Фотография должна быть меньше 20 МБ');return;}
  const generation=++scanGeneration.current;progressScan.current=generation;setBusy(true);setError('');setNotice('');
  try{
   if(generation!==scanGeneration.current)return;
   clearDraft();setPhoto(URL.createObjectURL(file));setProgress(0);
   if(!worker.current)worker.current=await createWorker('eng',1,{logger:m=>{if(m.status==='recognizing text'&&progressScan.current===scanGeneration.current)setProgress(Math.round(m.progress*100));}});
   setShotMode(mode);
   const result=await recognizeLabel(file,worker.current,{framed,mode});
   if(generation!==scanGeneration.current)return;
   applyScanResult(result);
  }catch(e){if(generation===scanGeneration.current){console.error('OCR failed',e);setError('Не удалось распознать фотографию. Заполните поля по этикетке или сделайте новый снимок.');}}
  finally{if(generation===scanGeneration.current){setProgress(null);setBusy(false);}}
 }
 async function add(){await run(async()=>{
  if(needsConfirmation(review)&&!confirmed)throw new Error('Сверьте выделенные поля с этикеткой и отметьте подтверждение');
  const power=parsePower(fields.power);if(!fields.model.trim()||!fields.serial.trim())throw new Error('Заполните модель и серийный номер по этикетке');
  const row=await api(`/sessions/${session.id}/lenses`,{id:draftId.current,...fields,power});
  setRows(old=>old.some(r=>r.id===row.id)?old:[...old,row]);clearDraft();setShowNextBox(true);setNotice('Линза добавлена. Снимите следующую коробку.');tg?.HapticFeedback?.notificationOccurred('success');
 });}
 async function completeSession(){
  if(session.completed_at)return;
  await api(`/sessions/${session.id}/complete`,{});setSession({...session,completed_at:new Date().toISOString()});
 }
 async function sendToChat(){await run(async()=>{
  await completeSession();
  await api(`/sessions/${session.id}/excel-to-chat`,{});
  setNotice('Excel отправлен в чат с ботом.');tg?.HapticFeedback?.notificationOccurred('success');
 });}
 async function exportFile(){await run(async()=>{
  await completeSession();
  if(nativeDownload){
   const {path,fileName}=await api(`/sessions/${session.id}/excel-link`,{});
   // Set before the call: the callback may fire immediately, and its result must not be overwritten.
   setNotice('Подтвердите скачивание в окне Telegram.');
   tg.downloadFile({url:location.origin+path,file_name:fileName},accepted=>setNotice(accepted?'Telegram скачивает файл — он появится в загрузках телефона.':'Скачивание отменено. Можно отправить файл в чат с ботом.'));
   return;
  }
  const blob=await api(`/sessions/${session.id}/excel`);exportedFile.current=new File([blob],`rescan-${session.id}.xlsx`,{type:blob.type});const url=URL.createObjectURL(blob);setDownload(url);
  const a=document.createElement('a');a.href=url;a.download=`rescan-${session.id}.xlsx`;document.body.append(a);a.click();a.remove();setNotice('Excel готов. Если загрузка не началась, нажмите ссылку ниже.');
 });}
 const active=sessions.filter(s=>!s.completed_at),completed=sessions.filter(s=>s.completed_at);
 return <div className="app"><header><a className="brand" href="/" aria-label="ReScan — главная"><span className="brand-icon"><Icon name="scan"/></span>ReScan{SECTION_TEXT[section]?.label&&<span className="brand-label">{SECTION_TEXT[section].label}</span>}</a><span className="internal"><span/> Для сотрудников</span></header>
 <main>{section===null&&<SectionFork onChoose={key=>{setSection(key);if(key==='lenses')run(refresh);}}/>}{section==='blood'&&<BloodAccess initData={tg?.initData||''} onExit={()=>setSection(null)}/>}{section!=='lenses'?null:<>{!session&&<button type="button" className="back-to-fork" disabled={busy} onClick={()=>{setError('');setSection(null);}}>← К выбору раздела</button>}<div className="eyebrow">ОФТАЛЬМОЛОГИЯ · РАБОЧЕЕ ПРОСТРАНСТВО</div><div className="title-row"><div><h1>{session?'Сессия сканирования':'Каждая линза на учёте.'}</h1><p className="subtitle">{session?'Снимок, проверка, добавление — и следующая линза.':'Сканируйте этикетки. Проверяйте данные. Скачивайте Excel.'}</p></div><div className="date">{clinicDate(new Date(),zone)}<small>{zone}</small></div></div>
 {error&&<div className="alert error" role="alert">{error} {!photo&&<button disabled={busy} onClick={()=>run(session?()=>open(session.id):refresh)}>Повторить</button>}</div>}
 {notice&&<div className="alert notice" role="status">{notice}</div>}
 {!session?<><section className="hero"><div className="hero-content"><span className="pill">НОВАЯ СЕССИЯ</span><h2>От этикетки<br/>к готовому реестру</h2><p>Модель, оптическая сила и серийный номер.<br/>Добавляйте линзы по одной, без ограничения количества.</p><button className="primary" disabled={busy} onClick={()=>run(async()=>{const s=await api('/sessions',{id:newId.current});newId.current=crypto.randomUUID();await open(s.id);})}><Icon name="plus" size={20}/> Начать сканирование</button></div><div className="scan-art" aria-hidden="true"><div className="orbit orbit-one"/><div className="orbit orbit-two"/><div className="label-art"><span>INTRAOCULAR LENS</span><div className="label-lines"><i/><i/><i/></div><div className="barcode"/><small>SN ━━━━━━━━</small></div><div className="scan-line"/><div className="scan-corner c1"/><div className="scan-corner c2"/><div className="scan-corner c3"/><div className="scan-corner c4"/></div></section>
 <div className="steps">{[['01','Снимите этикетку','Камера или фотография из галереи'],['02','Проверьте значения','Исправьте поля перед добавлением'],['03','Скачайте Excel','Все линзы сессии в одном файле']].map(([n,t,d])=><div className="step" key={n}><span>{n}</span><div><b>{t}</b><p>{d}</p></div></div>)}</div>
 <section className="session-list"><div className="section-heading"><h2>Ваши сессии <span>{sessions.length}</span></h2><button className="text-button" disabled={busy} onClick={()=>run(refresh)}>Обновить</button></div>{!sessions.length?<div className="empty"><Icon name="scan" size={32}/><b>{busy?'Загружаем сессии…':'Здесь появятся ваши сессии'}</b><p>Незавершённую сессию можно продолжить в любое время.</p></div>:[...active,...completed].map(s=><button key={s.id} disabled={busy} className="session-item" onClick={()=>run(()=>open(s.id))}><span className="session-symbol"><Icon name={s.completed_at?'check':'scan'}/></span><span><b>Сессия от {clinicDate(s.created_at,zone)}</b><small>№ {s.id.slice(0,8)} · {s.completed_at?'Завершена · скачать Excel':'Не завершена · продолжить'}</small></span><span className="chevron">›</span></button>)}</section></>:<>
 <div className="session-bar"><button className="text-button" disabled={busy||!!photo} onClick={()=>run(async()=>{await refresh();setSession(null);})}><Icon name="arrow" size={17}/> Все сессии</button><span>№ {session.id.slice(0,8)} <b className="status">{session.completed_at?'Завершена':'В работе'}</b></span></div>
 <div className="workspace"><section className="capture card"><div className="section-heading"><h2>{session.completed_at?'Сессия завершена':'Этикетка линзы'}</h2><span className="muted">{session.completed_at?'✓':'Шаг 1 / 2'}</span></div>{!session.completed_at&&<><input ref={camera} type="file" accept="image/jpeg,image/png,image/webp" capture="environment" hidden onChange={e=>{scan(e.target.files[0]);e.target.value='';}}/><input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={e=>{scan(e.target.files[0]);e.target.value='';}}/>
 {photo?<div className="photo"><img src={photo} alt="Сфотографированная этикетка линзы"/>{progress!==null&&<div className="ocr-progress" role="status">Распознаём текст… {progress}%</div>}</div>:<div className="capture-empty"><span className="camera-circle"><Icon name="camera" size={38}/></span><h3>Сфотографируйте этикетку</h3><p>{MODE_HINTS[mode]}</p></div>}
<ModeSwitch mode={mode} onChange={chooseMode} disabled={busy}/>
 <div className="capture-actions">{showNextBox&&!photo?<><button className="primary" disabled={busy} onClick={openNextCapture}><Icon name="camera" size={20}/> {mode==='sticker'?'Следующая наклейка':'Следующая коробка'}</button><button className="secondary" disabled={busy} onClick={()=>gallery.current.click()}><Icon name="image" size={20}/> Из галереи</button></>:<><button className="primary" disabled={busy} onClick={openCamera}><Icon name="camera" size={20}/> Камера</button><button className="secondary" disabled={busy} onClick={()=>gallery.current.click()}><Icon name="image" size={20}/> Из галереи</button></>}</div>
 {photo&&<form onSubmit={e=>{e.preventDefault();add();}}><div className="form-title"><h3>Проверьте данные</h3><span className="muted">Шаг 2 / 2</span></div>
 {misframed&&<div className="scan-banner error" role="alert">{MISFRAMED_TEXT[shotMode]}</div>}
{scanMethod==='wrong-mode'&&suggestedMode&&<div className="scan-banner error" role="alert">{review.serial?.note}<button type="button" className="secondary banner-action" disabled={busy} onClick={switchToSuggested}>Переключить на «{MODE_NAMES[suggestedMode]}»</button></div>}
 {scanMethod==='unreadable'&&!misframed&&<p className="scan-banner">Этикетка не читается — переснимите ближе и без бликов</p>}
 <p className="hint">Значения могут прийти из штрихкода или текста этикетки. Пустые поля заполните вручную.</p><LabelFields fields={fields} readFields={readFields} review={review} crops={crops} disabled={busy} onChange={(key,value)=>setFields(old=>({...old,[key]:value}))}/>{needsConfirmation(review)&&<label className="confirm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>Выделенные поля сверены с этикеткой</label>}<p className="hint">Дата сканирования проставляется при добавлении. Ведущие нули SN сохраняются.</p><div className="capture-actions"><button className="primary" disabled={busy||misframedDraft} type="submit"><Icon name="plus" size={20}/> Добавить</button><button className="text-button" type="button" disabled={busy} onClick={clearDraft}>Отменить снимок</button></div>{raw&&<details><summary>Распознанный текст</summary><pre>{raw}</pre></details>}</form>}</>}
 {session.completed_at&&<div className="capture-empty"><span className="camera-circle"><Icon name="check" size={38}/></span><h3>Реестр готов</h3><p>Подтверждённые записи сохранены.<br/>Excel можно скачать повторно.</p></div>}</section>
 <section className="card registry"><div className="section-heading"><h2>Добавленные линзы</h2><span className="count">{rows.length}</span></div>{rows.length?<div className="lens-list">{[...rows].reverse().map((r,i)=><div className="lens" key={r.id}><span className="lens-number">{String(rows.length-i).padStart(2,'0')}</span><div><b>{r.model}</b><small>SN {r.serial}</small><small>{clinicDate(r.scanned_at,zone)}</small></div><strong>{Number(r.power)>0?'+':''}{r.power} D</strong></div>)}</div>:<div className="empty"><Icon name="scan" size={30}/><b>Пока ни одной линзы</b><p>Проверьте этикетку и нажмите «Добавить».</p></div>}<div className="export"><p><Icon name="check" size={16}/> Только подтверждённые записи</p><button className="primary full" disabled={busy||!rows.length||!!photo} onClick={exportFile}><Icon name="download" size={20}/>{session.completed_at?'Скачать Excel повторно':'Завершить и скачать Excel'}</button>{inTelegram&&<button className="secondary full" disabled={busy||!rows.length||!!photo} onClick={sendToChat}>{session.completed_at?'Отправить Excel в чат':'Завершить и отправить в чат'}</button>}{photo&&<small>Добавьте линзу или отмените снимок перед завершением.</small>}{download&&<a className="download-link" href={download} download={`rescan-${session.id}.xlsx`}>Сохранить готовый файл .xlsx</a>}</div></section></div></>}
 {session&&download&&navigator.canShare&&<button className="text-button" disabled={busy} onClick={()=>run(async()=>{const file=exportedFile.current;if(!navigator.canShare({files:[file]}))throw new Error('Меню сохранения недоступно. Используйте ссылку на файл.');try{await navigator.share({files:[file]});}catch(e){if(e.name!=='AbortError')throw e;}})}>Сохранить / поделиться</button>}
 {cameraOpen&&<CameraCapture mode={mode} onModeChange={chooseMode} onCapture={file=>{setCameraOpen(false);scan(file,{framed:true});}} onCancel={()=>setCameraOpen(false)} onGallery={()=>{setCameraOpen(false);gallery.current.click();}}/>}
 </>}<footer><span><span className="footer-dot"/> ReScan · Внутренний инструмент клиники</span>{SECTION_TEXT[section]?.footer&&<span>{SECTION_TEXT[section].footer}</span>}</footer></main></div>
}
createRoot(document.getElementById('root')).render(<App/>);
