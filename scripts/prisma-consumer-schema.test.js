const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { clientSchema, buildConsumer } = require('./prisma-consumer-schema');

const source = `datasource db {
 provider = "postgresql"
 schemas = ["public", "pdi"]
}
enum Filial {
 COSTEIRA @map("Costeira")
 MATRIZ
 @@schema("public")
}
model Usuario {
 id String @id
 filial Filial @default(COSTEIRA)
 planos Plano[]
 updatedAt DateTime @updatedAt
 @@schema("public")
}
model Plano {
 id String @id
 usuarioId String
 usuario Usuario @relation(fields: [usuarioId], references: [id])
 updatedAt DateTime @updatedAt
 @@schema("pdi")
}
model AuditLog {
 id String @id
 @@map("audit_logs")
 @@schema("public")
}`;
const compatibility = {
  models: {
    Usuario: { fields: { planos: 'Plano' }, manualUpdatedAt: ['updatedAt'] },
    AuditLog: { name: 'audit_logs' },
  },
  enums: { Filial: { COSTEIRA: 'Costeira', MATRIZ: 'Matriz' } },
};

test('preserva aliases históricos sem alterar schemas e mapas físicos', () => {
  const rendered = clientSchema(source, compatibility);
  assert.match(rendered, /Plano Plano\[\]/);
  assert.match(rendered, /model audit_logs/);
  assert.match(rendered, /@@map\("audit_logs"\)/);
  assert.match(rendered, /Costeira @map\("Costeira"\)/);
  assert.match(rendered, /Matriz @map\("MATRIZ"\)/);
  assert.match(rendered, /@default\(Costeira\)/);
  assert.match(rendered, /@@schema\("pdi"\)/);
});

test('mantém updatedAt manual legado sem desativar o automático dos novos models', () => {
  const rendered = clientSchema(source, compatibility);
  const usuario = rendered.match(/model Usuario \{[\s\S]*?\n\}/)[0];
  const plano = rendered.match(/model Plano \{[\s\S]*?\n\}/)[0];
  assert.doesNotMatch(usuario, /@updatedAt/);
  assert.match(plano, /@updatedAt/);
});

test('falha quando a fonte remove um model ou campo com compatibilidade declarada', () => {
  assert.throws(
    () =>
      clientSchema(
        source.replace('model AuditLog', 'model OutroLog'),
        compatibility,
      ),
    /Alias sem definição/,
  );
  assert.throws(
    () =>
      clientSchema(
        source.replace('planos Plano[]', 'outros Plano[]'),
        compatibility,
      ),
    /Campo de compatibilidade removido/,
  );
});

test('falha quando um valor de enum com alias é removido na fonte', () => {
  assert.throws(
    () =>
      clientSchema(
        source.replace(' COSTEIRA @map("Costeira")\n', ''),
        compatibility,
      ),
    /Valor de enum removido/,
  );
});

test('o snapshot versionado gera o mesmo Client sem depender do checkout do AD', () => {
  assert.ok(
    fs.existsSync(path.resolve(__dirname, '../prisma/source/schema.prisma')),
  );
  assert.doesNotThrow(() => buildConsumer(undefined, { check: true }));
});
