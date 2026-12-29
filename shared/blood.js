// Blood tests section: which tests each procedure needs, and reading the first page of the
// outpatient card (form 025/у). Pure functions, no browser APIs.

export const BLOCKS = {
  hematology: 'ГЕМАТОЛОГИЯ',
  biochemistry: 'БИОХИМИЯ КРОВИ',
  hemostasis: 'ГЕМОСТАЗ',
  serology: 'СЕРОЛОГИЯ',
};

export const PROCEDURES = {
  laser: { name: 'Лазерная операция', blocks: ['serology'] },
  cataract: { name: 'Удаление катаракты', blocks: ['hematology', 'biochemistry', 'hemostasis', 'serology'] },
  injection: { name: 'Укол', blocks: ['hemostasis'] },
};

export const CARD_FIELDS = ['cardNumber', 'fullName', 'birthDate', 'sex', 'cardDate'];

const NAME_WORD = '[А-ЯЁ][а-яё]+(?:-[А-ЯЁ][а-яё]+)?';
// The label "пациента" is lower case, so only the value itself matches at the end of the line.
const NAME_AT_END = new RegExp(`(${NAME_WORD}(?:\\s+${NAME_WORD}){1,2}(?:\\s+(?:оглы|кызы|Оглы|Кызы))?)[^А-Яа-яЁё]*$`);
const NAME_LABEL = /фамилия|отчеств|пациен/i;
const OLDEST_YEAR = 1900;

/** "07.02.1961" when it is a real calendar date not later than today, otherwise ''. */
export function validDate(value, now = new Date()) {
  const match = /^\s*(\d{1,2})[.,/](\d{1,2})[.,/](\d{4})\s*$/.exec(value ?? '');
  if (!match) return '';
  const [day, month, year] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day);
  if (year < OLDEST_YEAR || date.getMonth() !== month - 1 || date.getDate() !== day || date > now) return '';
  return `${String(day).padStart(2, '0')}.${String(month).padStart(2, '0')}.${year}`;
}

/** Sex implied by the patronymic: a hint to compare with the form, never a value read from it. */
export function sexFromName(fullName) {
  const words = String(fullName ?? '').toLowerCase().split(/\s+/);
  if (words.some(word => /(?:вна|чна|шна|кызы)$/.test(word) && word !== words[0])) return 'Ж';
  if (words.some(word => /(?:вич|ьич|мич|оглы)$/.test(word) && word !== words[0])) return 'М';
  return '';
}

/**
 * One OCR reading of the page. A field that is not read unambiguously is ''.
 * Sex is not here: the form prints both options and underlines one, which text does not show.
 */
export function parseCardText(text, now = new Date()) {
  const lines = String(text ?? '').split('\n');
  const find = regex => { for (const line of lines) { const match = regex.exec(line); if (match) return match; } return null; };
  // Only right after "№": a misread sign ("16 20001234" glued together) must not add digits to the number.
  const number = find(/УСЛОВИЯХ.*?№\s*(\d{4,12})(?![\d]|\s+\d)/i);
  const birth = find(/рождения\D{0,14}(\d{2}\s?[.,]\s?\d{2}\s?[.,]\s?\d{4})(?!\d)/i);
  // The form prints day and month with two digits; one digit means the other was lost.
  const filled = find(/число\D{0,5}(\d{2})\D{1,10}(\d{2})\D{1,10}(\d{4})(?!\d)/i);
  const nameLine = lines.map(line => (NAME_LABEL.test(line) ? NAME_AT_END.exec(line) : null)).find(Boolean);
  return {
    cardNumber: number?.[1] ?? '',
    fullName: nameLine ? nameLine[1].replace(/\s+/g, ' ') : '',
    birthDate: birth ? validDate(birth[1].replace(/\s/g, ''), now) : '',
    cardDate: filled ? validDate(filled.slice(1, 4).join('.'), now) : '',
  };
}

const NOTES = {
  empty: 'Не прочитано — введите вручную',
  single: 'Прочитано не во всех проверках — сверьте с картой',
  conflict: 'Прочитано по-разному — выберите или введите вручную',
};

/** Same value in at least two readings is accepted; a tie leaves the field empty with a choice. */
export function voteField(values) {
  const counts = new Map();
  for (const value of values) if (value) counts.set(value, (counts.get(value) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  if (!ranked.length) return { value: '', needsCheck: true, note: NOTES.empty, candidates: [] };
  const [best, votes] = ranked[0];
  const candidates = ranked.map(([value]) => value);
  if (ranked[1]?.[1] === votes) return { value: '', needsCheck: true, note: NOTES.conflict, candidates };
  if (votes < 2) return { value: best, needsCheck: true, note: NOTES.single, candidates };
  return { value: best, needsCheck: ranked.length > 1, note: ranked.length > 1 ? NOTES.single : '', candidates };
}

/** A reading that lost a word of the name is not a vote against the full one. */
function settleName(names) {
  const whole = names.filter(name => !names.some(other => other !== name && other.split(' ').length > name.split(' ').length && other.includes(name)));
  const result = voteField(whole);
  if (result.value && result.value.split(' ').length < 3) return { ...result, needsCheck: true, note: 'Прочитано меньше трёх слов — сверьте с картой' };
  return result;
}

/** Underlined option on the form checked against the patronymic. */
export function settleSex(underlined, fullName) {
  const implied = sexFromName(fullName);
  if (underlined && implied && underlined !== implied) return { value: '', needsCheck: true, note: 'Подчёркнутый пол не сходится с отчеством — выберите по карте', candidates: [] };
  if (underlined) return { value: underlined, needsCheck: !implied, note: implied ? '' : NOTES.single, candidates: [] };
  // Not filled from the patronymic: the employee picks it on the card (values are not guessed).
  if (implied) return { value: '', needsCheck: true, note: `Не прочитано — выберите по карте. По отчеству: ${implied === 'Ж' ? 'женский' : 'мужской'}`, candidates: [] };
  return { value: '', needsCheck: true, note: 'Не прочитано — выберите по карте', candidates: [] };
}

/** @returns {{fields:object, review:object}} */
export function settleCard(readings, underlinedSex) {
  const review = {};
  for (const key of CARD_FIELDS) if (key !== 'sex') review[key] = voteField(readings.map(reading => reading[key]));
  review.fullName = settleName(readings.map(reading => reading.fullName));
  review.sex = settleSex(underlinedSex, review.fullName.value);
  return { fields: Object.fromEntries(CARD_FIELDS.map(key => [key, review[key].value])), review };
}

/** First problem that prevents making the stickers, or ''. */
export function formProblem({ cardNumber, fullName, birthDate, sex }, procedure, now = new Date()) {
  if (!cardNumber?.trim()) return 'Введите номер карты';
  if (!fullName?.trim()) return 'Введите ФИО';
  if (!validDate(birthDate, now)) return 'Введите дату рождения в виде ДД.ММ.ГГГГ';
  if (sex !== 'М' && sex !== 'Ж') return 'Выберите пол';
  if (!Object.hasOwn(PROCEDURES, procedure ?? '')) return 'Выберите процедуру';
  return '';
}
