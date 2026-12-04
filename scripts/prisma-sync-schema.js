/* eslint-disable no-console */
const path = require('node:path');
const fs = require('node:fs');
const { buildConsumer } = require('./prisma-consumer-schema');

try {
  const sourceIndex = process.argv.indexOf('--source');
  const source =
    sourceIndex === -1
      ? path.resolve(
          __dirname,
          '../../backend-active-directory-pizzatto/prisma/schema.prisma',
        )
      : path.resolve(process.argv[sourceIndex + 1] || '');
  if (process.argv.includes('--check')) {
    const local = path.resolve(__dirname, '../prisma/source/schema.prisma');
    if (
      fs.readFileSync(source, 'utf8').replace(/\r\n/g, '\n') !==
      fs.readFileSync(local, 'utf8').replace(/\r\n/g, '\n')
    ) {
      throw new Error(
        'Snapshot diferente da fonte AD. Execute prisma:sync após prisma:build no AD.',
      );
    }
    buildConsumer(undefined, { check: true });
  } else {
    buildConsumer(undefined, { sourcePath: source });
  }
  console.log(
    'Fonte AD e schema do Client sincronizados. Nenhuma alteração no banco.',
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
