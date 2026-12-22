// Invented card pages for tests: never a real patient.
/** Draws the top of form 025/у with the patient's data and the right sex underlined. Runs in the page. */
export function drawCard({ cardNumber, fullName, birthDate, sex }) {
  const canvas = document.createElement('canvas');
  canvas.width = 1800; canvas.height = 1000;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#111'; ctx.strokeStyle = '#111'; ctx.font = '38px "Times New Roman", serif';
  const lines = ['МЕДИЦИНСКАЯ КАРТА ПАЦИЕНТА, ПОЛУЧАЮЩЕГО МЕДИЦИНСКУЮ ПОМОЩЬ', `В АМБУЛАТОРНЫХ УСЛОВИЯХ № ${cardNumber}`,
    'Дата заполнения медицинской карты: число 05 месяц 03 год 2026', `Фамилия, имя, отчество (при наличии) пациента ${fullName}`];
  lines.forEach((line, i) => ctx.fillText(line, 80, 140 + i * 110));
  const before = `Дата рождения: ${birthDate} Пол: `;
  const y = 140 + lines.length * 110;
  ctx.fillText(`${before}муж. – 1, жен. – 2`, 80, y);
  const start = 80 + ctx.measureText(sex === 'М' ? before : `${before}муж. – 1, `).width;
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(start, y + 8); ctx.lineTo(start + ctx.measureText(sex === 'М' ? 'муж.' : 'жен.').width, y + 8); ctx.stroke();
  return canvas.toDataURL('image/png').split(',')[1];
}
