import React from 'react';

// What the employee is shooting. The recognizer uses it to pick the label layout and the code format.
export const MODE_NAMES = { box: 'Коробка', sticker: 'Наклейка' };
export const MODE_HINTS = {
  box: 'Торец одной коробки целиком в рамке',
  sticker: 'Одна наклейка в центре рамки',
};
export const MISFRAMED_TEXT = {
  box: 'В кадре две коробки. Переснимите одну',
  sticker: 'В рамке несколько наклеек. Наведите на одну',
};
const DEFAULT_MODE = 'box';
const LAST_KEY = 'rescan:mode:last';
const sessionKey = id => `rescan:mode:${id}`;
const isMode = value => Object.hasOwn(MODE_NAMES, value ?? '');

/** The session's mode, else the last one used on this device. Storage may be blocked in a WebView. */
export function loadMode(sessionId) {
  try {
    const saved = localStorage.getItem(sessionKey(sessionId)) ?? localStorage.getItem(LAST_KEY);
    return isMode(saved) ? saved : DEFAULT_MODE;
  } catch (error) {
    console.error('Cannot read shooting mode', error);
    return DEFAULT_MODE;
  }
}

export function saveMode(sessionId, mode) {
  try {
    localStorage.setItem(sessionKey(sessionId), mode);
    localStorage.setItem(LAST_KEY, mode);
  } catch (error) {
    console.error('Cannot save shooting mode', error);
  }
}

/** @param {{mode:'box'|'sticker', onChange:(mode:string)=>void, disabled?:boolean, className?:string}} props */
export function ModeSwitch({ mode, onChange, disabled = false, className = '' }) {
  return (
    <div className={`mode-switch ${className}`.trim()} role="group" aria-label="Что снимаем">
      {Object.entries(MODE_NAMES).map(([value, name]) => (
        <button key={value} type="button" aria-pressed={mode === value} disabled={disabled} onClick={() => onChange(value)}>{name}</button>
      ))}
    </div>
  );
}
