// Час у системі — лише ISO 8601 в UTC. Приводимо до одного вигляду з мілісекундами
// (2026-12-16T10:00:00.000Z): у DynamoDB measured_at — рядок, і сортування рядків
// збігається з хронологічним лише за однакового формату.
const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/;

// Повертає нормалізований рядок або null, якщо це не коректний час UTC
function normalizeUtc(value) {
  if (typeof value !== 'string' || !ISO_UTC.test(value)) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const iso = date.toISOString();
  // Неіснуючі дати (2026-02-31) не повинні мовчки ставати іншими
  return iso.slice(0, 19) === value.slice(0, 19) ? iso : null;
}

module.exports = { normalizeUtc };
