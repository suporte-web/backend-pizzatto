/* eslint-disable no-console */
const { buildConsumer } = require('./prisma-consumer-schema');
try {
  buildConsumer(undefined, { check: process.argv.includes('--check') });
  console.log('Schema do Client conferido/gerado a partir do snapshot AD.');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
