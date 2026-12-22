import React, { useEffect, useRef, useState } from 'react';
import { BloodSection } from './BloodSection.jsx';

const OFFLINE = 'Нет связи с сервером. Проверьте интернет и нажмите «Повторить».';

/**
 * Asks the server whether this employee may use the blood section. Sends only the Telegram
 * signature; patient data never goes to the server. The section stays mounted after the first
 * success, so a new check on re-entry keeps what was already entered.
 * @param {{active:boolean, initData:string}} props
 */
export function BloodAccess({ active, initData }) {
  const [check, setCheck] = useState({ status: 'idle', message: '' });
  const [zone, setZone] = useState('');
  const generation = useRef(0);

  async function verify() {
    const current = ++generation.current;
    setCheck({ status: 'checking', message: '' });
    let next;
    try {
      const response = await fetch('/api/access', { headers: { 'X-Telegram-Init-Data': initData } });
      const data = await response.json().catch(() => ({}));
      if (response.status === 401) next = { status: 'denied', message: data.error || 'Нет доступа. Обратитесь к администратору клиники' };
      else if (response.ok && typeof data.timeZone === 'string' && data.timeZone) next = { status: 'granted', message: '', timeZone: data.timeZone };
      else next = { status: 'failed', message: data.error || OFFLINE };
    } catch (error) {
      console.error('Access check failed', error?.name);
      next = { status: 'failed', message: OFFLINE };
    }
    if (current !== generation.current) return;
    if (next.timeZone) setZone(next.timeZone);
    setCheck(next);
  }

  useEffect(() => {
    if (active) verify();
    else generation.current += 1;
  }, [active]);

  const granted = check.status === 'granted';
  return (
    <div hidden={!active}>
      {check.status === 'checking' && <p className="blood-access muted" role="status">Проверяем доступ…</p>}
      {(check.status === 'denied' || check.status === 'failed') && (
        <div className="alert error" role="alert">
          {check.message}
          {check.status === 'failed' && <button type="button" onClick={verify}>Повторить</button>}
        </div>
      )}
      {zone && <div hidden={!granted}><BloodSection zone={zone} /></div>}
    </div>
  );
}
