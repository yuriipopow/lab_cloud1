// Вимірювання, яке неможливо обробити: повтор не допоможе, повідомлення піде в DLQ
class InvalidMeasurementError extends Error {}

module.exports = { InvalidMeasurementError };
