// Grading for tools/card-eval.mjs. Nothing here prints or returns a value of a field: only grades,
// counts and messages about the shape of expected.json, so real patient data cannot leak into output.

export const FIELDS = ['cardNumber', 'fullName', 'birthDate', 'sex'];
export const FIELD_NAMES = { cardNumber: 'номер карты', fullName: 'ФИО', birthDate: 'дата рождения', sex: 'пол' };
export const GRADES = ['верно', 'верно с пометкой', 'пусто', 'неверно с пометкой', 'НЕВЕРНО'];

const SHAPES = {
  cardNumber: value => typeof value === 'string' && /^\d{1,12}$/.test(value.trim()),
  fullName: value => typeof value === 'string' && value.trim().split(/\s+/).length >= 2,
  birthDate: value => typeof value === 'string' && /^\d{2}\.\d{2}\.\d{4}$/.test(value.trim()),
  sex: value => typeof value === 'string' && /^[МЖмж]$/.test(value.trim()),
};

const normalize = (field, value) => {
  const text = String(value ?? '').trim().replace(/\s+/g, ' ');
  return field === 'sex' ? text.toUpperCase() : text;
};

/**
 * Checks expected.json without echoing it. Entries are numbered in file-name order, so an error
 * points at an entry without naming the file (a file name may contain a patient's name).
 * @param {unknown} data parsed expected.json: { "<photo file>": { cardNumber, fullName, birthDate, sex, control? } }
 * @returns {string[]} problems, empty when the file is usable
 */
export function expectedProblems(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return ['expected.json должен быть объектом { "имя фото": { … } }'];
  const problems = [];
  Object.keys(data).sort().forEach((file, index) => {
    const entry = data[file];
    const where = `запись ${index + 1}`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) { problems.push(`${where}: должна быть объектом`); return; }
    for (const field of FIELDS) if (!SHAPES[field](entry[field])) problems.push(`${where}: поле ${field} отсутствует или не в нужном виде`);
    if ('control' in entry && typeof entry.control !== 'boolean') problems.push(`${where}: control должен быть true или false`);
  });
  return problems;
}

/**
 * @param {string} field
 * @param {{value:string, needsCheck:boolean}} read what the reader filled and whether it flagged the field
 * @param {string} truth
 * @returns {string} one of GRADES
 */
export function grade(field, { value, needsCheck }, truth) {
  if (!normalize(field, value)) return 'пусто';
  const right = normalize(field, value) === normalize(field, truth);
  if (right) return needsCheck ? 'верно с пометкой' : 'верно';
  return needsCheck ? 'неверно с пометкой' : 'НЕВЕРНО';
}

/** @param {Array<Record<string,string>>} graded one object field → grade per photo */
export function summarize(graded) {
  return Object.fromEntries(FIELDS.map(field => {
    const counts = Object.fromEntries(GRADES.map(name => [name, 0]));
    for (const photo of graded) counts[photo[field]]++;
    const right = counts['верно'] + counts['верно с пометкой'];
    return [field, { ...counts, right, total: graded.length, share: graded.length ? right / graded.length : 0 }];
  }));
}
