import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createCardWorker } from './cardWorker.js';
import { BLOCKS, PROCEDURES, formProblem } from '../../shared/blood.js';
import { layoutStickers, nameFitsSticker } from '../../shared/bloodStickers.js';
import { clinicDate } from '../../shared/label.js';
import { CameraCapture, canUseLiveCamera } from '../CameraCapture.jsx';
import { needsConfirmation } from '../LabelFields.jsx';
import { StickerPreview } from './StickerPreview.jsx';
import { createStickersPdf } from './pdf.js';
import { downloadInBrowser, downloadInTelegram, pdfDelivery, sendToChat } from './deliverPdf.js';
import { recognizeCard } from './recognizeCard.js';

const EMPTY = { cardNumber: '', fullName: '', birthDate: '', sex: '', cardDate: '' };
const TEXT_FIELDS = [
  { key: 'cardNumber', label: 'Номер карты', maxLength: 20, inputMode: 'numeric' },
  { key: 'fullName', label: 'ФИО', maxLength: 120 },
  { key: 'birthDate', label: 'Дата рождения', maxLength: 10, inputMode: 'decimal', placeholder: 'ДД.ММ.ГГГГ' },
];
const tg = window.Telegram?.WebApp;
const PHOTO_TYPES = /^image\/(jpeg|png|webp|bmp)$/;
const MAX_PHOTO_BYTES = 20 * 1024 * 1024;

/**
 * Photo of the card's first page → checked fields → procedure → tube stickers, one per block of tests, and a common one.
 * Prototype: nothing is saved, neither on the server nor on the device.
 * @param {{zone:string, onDataChange?:(hasData:boolean)=>void}} props
 */
export function BloodSection({ zone, onDataChange }) {
  const [photo, setPhoto] = useState('');
  const [fields, setFields] = useState(EMPTY);
  const [review, setReview] = useState({});
  const [crops, setCrops] = useState({});
  const [procedure, setProcedure] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [progress, setProgress] = useState(null);
  const [error, setError] = useState('');
  const [form, setForm] = useState(null);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const worker = useRef(null);
  const gallery = useRef(null);
  const nativeCamera = useRef(null);
  // A reading started for an earlier photo or visit must not fill the fields of the current one.
  const scanGeneration = useRef(0);
  const delivery = useMemo(pdfDelivery, []);
  const stickers = useMemo(() => form && layoutStickers(form.patient, form.procedure, form.sampleDate), [form]);
  const reading = progress !== null;
  // The card date is shown for reference only and does not go to the stickers, so it needs no confirmation.
  const { cardDate: _reference, ...formReview } = review;
  const mustConfirm = needsConfirmation(formReview);

  const hasData = Boolean(photo || form || procedure || Object.values(fields).some(value => value.trim()));

  useEffect(() => () => { scanGeneration.current += 1; worker.current?.then(ready => ready.terminate()).catch(() => {}); }, []);
  useEffect(() => () => { if (photo) URL.revokeObjectURL(photo); }, [photo]);
  useEffect(() => { onDataChange?.(hasData); }, [hasData]);
  // Telegram asks before closing, and the browser before leaving, while patient data is on screen.
  useEffect(() => {
    if (!hasData) return undefined;
    tg?.enableClosingConfirmation?.();
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => { window.removeEventListener('beforeunload', warn); tg?.disableClosingConfirmation?.(); };
  }, [hasData]);

  function reset() {
    scanGeneration.current += 1;
    setProgress(null);
    setPhoto(''); setFields(EMPTY); setReview({}); setCrops({}); setProcedure(''); setConfirmed(false); setError(''); setNotice(''); setForm(null);
  }

  function getWorker() {
    worker.current ??= createCardWorker(event => { if (event.status === 'recognizing text') setProgress(Math.round(event.progress * 100)); })
      .catch(cause => { worker.current = null; throw cause; });
    return worker.current;
  }

  async function scan(file) {
    if (!file) return;
    if (!PHOTO_TYPES.test(file.type)) { setError('Выберите фотографию JPEG, PNG или WebP.'); return; }
    if (file.size > MAX_PHOTO_BYTES) { setError('Фотография должна быть меньше 20 МБ'); return; }
    reset();
    const generation = scanGeneration.current;
    setPhoto(URL.createObjectURL(file));
    setProgress(0);
    try {
      const result = await recognizeCard(file, await getWorker());
      if (generation !== scanGeneration.current) return;
      setFields(result.fields); setReview(result.review); setCrops(result.crops);
    } catch (cause) {
      if (generation !== scanGeneration.current) return;
      console.error('Card OCR failed', cause?.name);
      setError('Не удалось распознать лист. Заполните поля вручную или сделайте новый снимок.');
    } finally {
      if (generation === scanGeneration.current) setProgress(null);
    }
  }

  // The employee's own value replaces the reading: only this field's recognition flag goes away.
  function change(key, value) {
    setFields(old => ({ ...old, [key]: value }));
    setReview(old => { if (!(key in old)) return old; const { [key]: _edited, ...rest } = old; return rest; });
  }

  function makeForm(event) {
    event.preventDefault();
    const problem = formProblem(fields, procedure) || (!nameFitsSticker(fields.fullName) ? 'ФИО не помещается на наклейку читаемым шрифтом — сократите его' : '') || (mustConfirm && !confirmed ? 'Сверьте выделенные поля с картой и отметьте подтверждение' : '');
    setError(problem);
    if (problem) return;
    const patient = { ...fields, cardNumber: fields.cardNumber.trim(), fullName: fields.fullName.trim(), birthDate: fields.birthDate.trim() };
    setNotice(''); setForm({ patient, procedure, sampleDate: clinicDate(new Date(), zone) });
  }

  // way: 'download' | 'chat' | 'share'. Inside Telegram 'download' and 'chat' go through our server (see deliverPdf.js).
  async function savePdf(way) {
    setSaving(true); setError(''); setNotice('');
    try {
      const file = new File([await createStickersPdf(stickers)], `stickers-${form.patient.cardNumber.replace(/[^\dA-Za-zА-Яа-я-]/g, '')}.pdf`, { type: 'application/pdf' });
      if (way === 'share') {
        if (!navigator.canShare?.({ files: [file] })) throw new Error('Это устройство не умеет передавать PDF. Нажмите «Скачать PDF».');
        await navigator.share({ files: [file] });
      } else if (way === 'chat') {
        await sendToChat(file);
        setNotice('Наклейки отправлены в чат с ботом.');
      } else if (delivery.nativeDownload) {
        setNotice(await downloadInTelegram(file) ? 'Telegram скачивает наклейки — файл появится в загрузках телефона.' : 'Скачивание отменено. Можно отправить наклейки в чат с ботом.');
      } else {
        downloadInBrowser(file);
      }
    } catch (cause) {
      if (cause.name === 'AbortError') return;
      console.error('Stickers PDF failed', cause);
      setError(cause.message || 'Не удалось создать PDF');
    } finally {
      setSaving(false);
    }
  }

  const camera = cameraOpen && <CameraCapture page onCapture={file => { setCameraOpen(false); scan(file); }} onCancel={() => setCameraOpen(false)} onGallery={() => { setCameraOpen(false); gallery.current.click(); }} />;

  if (form) return (
    <section className="card blood">
      <div className="section-heading"><h2>Наклейки готовы</h2><span className="muted">{PROCEDURES[form.procedure].name}</span></div>
      {error && <div className="alert error" role="alert">{error}</div>}
      {notice && <div className="alert notice" role="status">{notice}</div>}
      <StickerPreview stickers={stickers} />
      <p className="hint">Наклейка 58×40 мм, наклеек: {stickers.length}. Печатайте в масштабе 100 %, без полей.</p>
      <div className="capture-actions">
        {/* Old Telegram without the native downloader: a blob link would be dead there, only the chat works. */}
        {(!delivery.inTelegram || delivery.nativeDownload) && <button type="button" className="primary" disabled={saving} onClick={() => savePdf('download')}>{saving ? 'Готовим PDF…' : 'Скачать PDF'}</button>}
        {delivery.inTelegram && <button type="button" className={delivery.nativeDownload ? 'secondary' : 'primary'} disabled={saving} onClick={() => savePdf('chat')}>Отправить в чат</button>}
        {navigator.canShare && <button type="button" className="secondary" disabled={saving} onClick={() => savePdf('share')}>Поделиться / печать</button>}
      </div>
      {delivery.inTelegram && <p className="hint">В Telegram файл с наклейками ненадолго проходит через сервер клиники: там он не сохраняется и удаляется не позже чем через 5 минут. «Отправить в чат» оставляет его в переписке с ботом.</p>}
      <div className="capture-actions">
        <button type="button" className="text-button" onClick={() => setForm(null)}>Исправить данные</button>
        <button type="button" className="text-button" onClick={reset}>Следующий пациент</button>
      </div>
    </section>
  );

  return (
    <section className="card blood">
      <div className="section-heading"><h2>Первый лист карты</h2><span className="muted">Прототип</span></div>
      {error && <div className="alert error" role="alert">{error}</div>}
      <input ref={nativeCamera} type="file" accept="image/*" capture="environment" hidden aria-label="Снять лист" onChange={e => { scan(e.target.files[0]); e.target.value = ''; }} />
      <input ref={gallery} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Фото листа из галереи" onChange={e => { scan(e.target.files[0]); e.target.value = ''; }} />
      {photo
        ? <div className="photo"><img src={photo} alt="Снимок первого листа карты" />{reading && <div className="ocr-progress" role="status">Читаем лист… {progress}%</div>}</div>
        : <div className="capture-empty"><h3>Снимите первый лист карты</h3><p>Лист целиком, ровно и без тени.<br />Фото не отправляется и не сохраняется.</p></div>}
      <div className="capture-actions">
        <button type="button" className="primary" disabled={reading} onClick={() => (canUseLiveCamera() ? setCameraOpen(true) : nativeCamera.current.click())}>Камера</button>
        <button type="button" className="secondary" disabled={reading} onClick={() => gallery.current.click()}>Из галереи</button>
      </div>
      {photo && !reading && (
        <form onSubmit={makeForm} noValidate>
          <div className="form-title"><h3>Проверьте данные</h3></div>
          {TEXT_FIELDS.map(({ key, label, ...input }) => (
            <Field key={key} id={`blood-${key}`} label={label} info={review[key]} crop={crops[key]} value={fields[key]} onPick={value => change(key, value)}>
              <input id={`blood-${key}`} type="text" autoComplete="off" spellCheck="false" {...input} value={fields[key]} onChange={e => change(key, e.target.value)} />
            </Field>
          ))}
          <Field id="blood-sex" label="Пол" info={review.sex} value={fields.sex}>
            <Choice label="Пол" options={{ М: 'Мужской', Ж: 'Женский' }} value={fields.sex} onChange={value => change('sex', value)} />
          </Field>
          <p className="hint">Карта заполнена: {fields.cardDate || 'дата не прочитана'}. На наклейки эта дата не идёт. Дата забора: {clinicDate(new Date(), zone)}, сегодня.</p>
          <div className="field"><div className="field-header"><span className="blood-label">Процедура</span></div>
            <Choice label="Процедура" options={Object.fromEntries(Object.entries(PROCEDURES).map(([key, { name }]) => [key, name]))} value={procedure} onChange={setProcedure} />
            {procedure && <p className="hint">Будут наклейки: {PROCEDURES[procedure].blocks.map(block => BLOCKS[block].toLowerCase()).join(', ')} и общая со списком анализов.</p>}
          </div>
          {mustConfirm && <label className="confirm"><input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} />Выделенные поля сверены с картой</label>}
          <button type="submit" className="primary full">Сделать наклейки</button>
        </form>
      )}
      {camera}
    </section>
  );
}

function Field({ id, label, info, crop, value, onPick, children }) {
  const others = (info?.candidates ?? []).filter(item => item !== value);
  return (
    <div className={`field${info?.needsCheck ? ' field-flagged' : ''}`}>
      <div className="field-header">{id === 'blood-sex' ? <span className="blood-label">{label}</span> : <label htmlFor={id}>{label}</label>}</div>
      {children}
      {crop && <img className="field-crop" src={crop} alt={`Фрагмент снимка: ${label}`} />}
      {info?.note && <p className="field-note">{info.note}</p>}
      {onPick && others.length > 0 && <div className="field-options" role="group" aria-label={`Другие варианты: ${label}`}>{others.map(item => <button type="button" key={item} onClick={() => onPick(item)}>{item}</button>)}</div>}
    </div>
  );
}

function Choice({ label, options, value, onChange }) {
  return (
    <div className="mode-switch" role="group" aria-label={label}>
      {Object.entries(options).map(([key, name]) => <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}>{name}</button>)}
    </div>
  );
}
