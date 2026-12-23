import React, { useEffect, useRef, useState } from 'react';
import { BloodSection } from './BloodSection.jsx';

const OFFLINE = 'Нет связи с сервером. Проверьте интернет и нажмите «Повторить».';

/**
 * Asks the server whether this employee may use the blood section, then shows it. Sends only the
 * Telegram signature; patient data never goes to the server. Leaving the section unmounts it, so
 * nothing of the current patient survives; with data on screen the employee confirms first.
 * @param {{initData:string, onExit:()=>void}} props
 */
export function BloodAccess({ initData, onExit }) {
  const [check, setCheck] = useState({ status: 'idle', message: '' });
  const [hasData, setHasData] = useState(false);
  const [confirmingExit, setConfirmingExit] = useState(false);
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
    setCheck(next);
  }

  useEffect(() => { verify(); return () => { generation.current += 1; }; }, []);

  function leave() {
    if (hasData) setConfirmingExit(true);
    else onExit();
  }

  return (
    <div className="blood-page">
      <button type="button" className="back-to-fork" onClick={leave}>← К выбору раздела</button>
      {confirmingExit && (
        <div className="alert error leave-confirm" role="alert">
          <p>Данные пациента будут стёрты.</p>
          <div className="leave-confirm-actions">
            <button type="button" onClick={onExit}>Стереть и выйти</button>
            <button type="button" className="secondary" onClick={() => setConfirmingExit(false)}>Остаться</button>
          </div>
        </div>
      )}
      {check.status === 'checking' && <p className="blood-access muted" role="status">Проверяем доступ…</p>}
      {(check.status === 'denied' || check.status === 'failed') && (
        <div className="alert error" role="alert">
          {check.message}
          {check.status === 'failed' && <button type="button" onClick={verify}>Повторить</button>}
        </div>
      )}
      {check.status === 'granted' && <BloodSection zone={check.timeZone} onDataChange={setHasData} />}
    </div>
  );
}
