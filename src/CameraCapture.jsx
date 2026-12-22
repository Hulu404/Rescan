import React, { useEffect, useRef, useState } from 'react';
import { coverRegion } from '../shared/frame.js';
import { MODE_HINTS, ModeSwitch } from './ShootingMode.jsx';

// In-app camera via getUserMedia. Telegram's Android WebView ignores <input capture> and opens the
// gallery instead (bugs.telegram.org/c/44936), so the live stream is the reliable way to shoot.
// Ask for a large frame: the label is a small part of it and OCR needs pixels.
const CONSTRAINTS = { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } } };
// A whole A4 page has small print: ask for everything the camera can give.
const PAGE_CONSTRAINTS = { audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 3840 }, height: { ideal: 2160 } } };
const PAGE_HINT = 'Лист целиком в рамке, без тени и наклона';
const JPEG_QUALITY = 0.92;

export function canUseLiveCamera() {
  return Boolean(navigator.mediaDevices?.getUserMedia);
}

function cameraError(error) {
  if (error?.name === 'NotAllowedError' || error?.name === 'SecurityError') return 'Нет доступа к камере. Разрешите Telegram доступ к камере в настройках телефона или выберите фото из галереи.';
  if (error?.name === 'NotFoundError' || error?.name === 'OverconstrainedError') return 'Камера не найдена. Выберите фото из галереи.';
  return 'Не удалось включить камеру. Выберите фото из галереи.';
}

/**
 * Full-screen camera with a framing guide and a shutter button.
 * Only the area inside the guide is photographed; the rest of the view is never captured.
 * page: photograph a whole A4 sheet; the shooting mode does not apply.
 * @param {{page?:boolean, mode?:'box'|'sticker', onModeChange?:(mode:string)=>void, onCapture:(file:File)=>void, onCancel:()=>void, onGallery:()=>void}} props
 */
export function CameraCapture({ page = false, mode, onModeChange, onCapture, onCancel, onGallery }) {
  const video = useRef(null);
  const guide = useRef(null);
  const stream = useRef(null);
  const savingShot = useRef(false);
  const captureGeneration = useRef(0);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [shootError, setShootError] = useState('');

  useEffect(() => {
    let cancelled = false;
    navigator.mediaDevices.getUserMedia(page ? PAGE_CONSTRAINTS : CONSTRAINTS).then(media => {
      if (cancelled) { media.getTracks().forEach(track => track.stop()); return; }
      stream.current = media;
      video.current.srcObject = media;
      return video.current.play().then(() => { if (!cancelled) setReady(true); });
    }).catch(e => { console.error('Camera failed', e?.name, e?.message); if (!cancelled) setError(cameraError(e)); });
    return () => {
      cancelled = true;
      if (savingShot.current) captureGeneration.current += 1;
      stream.current?.getTracks().forEach(track => track.stop());
      stream.current = null;
    };
  }, []);

  function handleShoot() {
    if (savingShot.current || !ready) return;
    setShootError('');
    const generation = ++captureGeneration.current;
    savingShot.current = true;
    const frame = { width: video.current.videoWidth, height: video.current.videoHeight };
    const region = coverRegion(frame, video.current.getBoundingClientRect(), guide.current.getBoundingClientRect());
    if (!region) { console.error('Guide is outside the video frame', frame); setShootError('Не удалось сделать снимок. Попробуйте ещё раз.'); savingShot.current = false; return; }
    const { x, y, width, height } = region;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    try {
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2d context unavailable');
      ctx.drawImage(video.current, x, y, width, height, 0, 0, width, height);
    } catch (e) {
      console.error('Capture failed', e);
      savingShot.current = false;
      setShootError('Не удалось сделать снимок. Попробуйте ещё раз.');
      return;
    }
    canvas.toBlob(blob => {
      savingShot.current = false;
      if (generation !== captureGeneration.current) return;
      if (!blob) { setShootError('Не удалось сохранить снимок. Попробуйте ещё раз.'); return; }
      onCapture(new File([blob], `label-${Date.now()}.jpg`, { type: 'image/jpeg' }));
    }, 'image/jpeg', JPEG_QUALITY);
  }

  return (
    <div className="camera" role="dialog" aria-modal="true" aria-label={page ? 'Съёмка листа' : 'Съёмка этикетки'}>
      <video ref={video} className="camera-video" playsInline muted autoPlay />
      {!error && <div ref={guide} className={`camera-guide${page ? ' camera-guide-page' : ''}`} aria-hidden="true" />}
      {!error && !page && <ModeSwitch mode={mode} onChange={onModeChange} className="camera-mode" />}
      <p className="camera-hint">{error || shootError || (ready ? (page ? PAGE_HINT : MODE_HINTS[mode]) : 'Включаем камеру…')}</p>
      <div className="camera-actions">
        <button type="button" className="camera-cancel" onClick={onCancel}>Отмена</button>
        {error
          ? <button type="button" className="primary" onClick={onGallery}>Из галереи</button>
          : <button type="button" className="camera-shutter" disabled={!ready} onClick={handleShoot} aria-label="Снять" />}
      </div>
    </div>
  );
}
