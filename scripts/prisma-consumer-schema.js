const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function parseBlocks(text) {
  return [
    ...text.matchAll(
      /^(generator|datasource|model|enum)\s+(\w+)\s*\{([\s\S]*?)^\}/gm,
    ),
  ].map((match) => ({
    kind: match[1],
    name: match[2],
    body: match[3],
    text: match[0],
  }));
}

function clientSchema(source, compatibility) {
  const blocks = parseBlocks(source);
  const models = new Set(
    blocks.filter((block) => block.kind === 'model').map((block) => block.name),
  );
  const names = new Set(blocks.map((block) => block.name));
  for (const name of [
    ...Object.keys(compatibility.models),
    ...Object.keys(compatibility.enums),
  ]) {
    if (!names.has(name))
      throw new Error(`Alias sem definição na fonte AD: ${name}`);
  }
  const modelName = (name) => compatibility.models[name]?.name || name;
  const definitions = blocks.map((block) => {
    if (!['model', 'enum'].includes(block.kind)) return block.text;
    let body = block.body;
    if (block.kind === 'enum') {
      const aliases = compatibility.enums[block.name] || {};
      for (const name of Object.keys(aliases)) {
        if (!new RegExp(`^\\s*${name}(?:\\s|$)`, 'm').test(body))
          throw new Error(`Valor de enum removido: ${block.name}.${name}`);
      }
      body = body.replace(
        /^(\s*)(\w+)([^\n]*)$/gm,
        (line, space, name, rest) => {
          const alias = aliases[name];
          if (!alias || alias === name) return line;
          return `${space}${alias}${rest}${rest.includes('@map(') ? '' : ` @map("${name}")`}`;
        },
      );
    } else {
      const config = compatibility.models[block.name] || {};
      for (const name of [
        ...Object.keys(config.fields || {}),
        ...(config.manualUpdatedAt || []),
      ]) {
        if (!new RegExp(`^\\s*${name}\\s+`, 'm').test(body))
          throw new Error(
            `Campo de compatibilidade removido: ${block.name}.${name}`,
          );
      }
      body = body.replace(
        /^(\s*)(\w+)(\s+)(\w+)(\[\]|\?)?([^\n]*)$/gm,
        (line, space, name, gap, type, arity = '', attributes) => {
          const alias = config.fields?.[name] || name;
          if ((config.manualUpdatedAt || []).includes(name))
            attributes = attributes.replace(/\s*@updatedAt\b/, '');
          if (
            alias !== name &&
            !models.has(type) &&
            !attributes.includes('@map(')
          )
            attributes += ` @map("${name}")`;
          const values = compatibility.enums[type];
          if (values) {
            attributes = attributes.replace(
              /@default\(([^)]*)\)/g,
              (_, value) =>
                `@default(${value.replace(/\b\w+\b/g, (token) => values[token] || token)})`,
            );
          }
          return `${space}${alias}${gap}${modelName(type)}${config.arities?.[name] ?? arity}${attributes}`;
        },
      );
      // Campos escalares conservam seus nomes. Os aliases de relações são apenas API do Client.
      if (modelName(block.name) !== block.name && !/@@map\(/.test(body))
        body += `\n  @@map("${block.name}")\n`;
    }
    return `${block.kind} ${block.kind === 'model' ? modelName(block.name) : block.name} {${body}}`;
  });
  return `// AUTO-GERADO a partir da fonte canônica do backend AD.\n// SHA256 da fonte: ${crypto.createHash('sha256').update(source).digest('hex')}\n// Aliases preservam a API histórica deste backend; não definem estruturas de banco.\n\n${definitions.join('\n\n')}\n`;
}

function buildConsumer(
  projectRoot = path.resolve(__dirname, '..'),
  { check = false, sourcePath } = {},
) {
  const snapshotPath = path.join(
    projectRoot,
    'prisma',
    'source',
    'schema.prisma',
  );
  const aliasPath = path.join(projectRoot, 'prisma', 'client-aliases.json');
  const output = path.join(projectRoot, 'prisma', 'schema.prisma');
  const source = fs
    .readFileSync(sourcePath || snapshotPath, 'utf8')
    .replace(/\r\n/g, '\n');
  const compatibility = JSON.parse(fs.readFileSync(aliasPath, 'utf8'));
  const text = clientSchema(source, compatibility);
  if (check) {
    if (fs.readFileSync(output, 'utf8').replace(/\r\n/g, '\n') !== text)
      throw new Error(
        'Client schema desatualizado. Execute npm run prisma:build.',
      );
  } else {
    if (sourcePath) {
      fs.mkdirSync(path.dirname(snapshotPath), { recursive: true });
      fs.writeFileSync(snapshotPath, source);
    }
    fs.writeFileSync(output, text);
  }
  return { text, source };
}

module.exports = { parseBlocks, clientSchema, buildConsumer };
