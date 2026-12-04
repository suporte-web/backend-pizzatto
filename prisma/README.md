# Prisma Client do backend principal

A estrutura e as migrations são mantidas no `backend-active-directory-pizzatto`.
Este backend não possui migrations próprias para o PostgreSQL compartilhado.

- `source/schema.prisma`: snapshot versionado da fonte AD.
- `client-aliases.json`: compatibilidade dos nomes históricos deste Client e do
  tratamento manual de `updatedAt`; não é uma segunda definição de banco.
- `schema.prisma`: gerado pelos scripts, não editar manualmente.

```sh
npm run prisma:sync        # importa o agregado de um checkout irmão do backend AD
npm run prisma:build       # gera o schema local usando o snapshot versionado
npm run prisma:generate    # monta e gera o Client
npm run prisma:check       # confere agregado e valida Prisma
npm run prisma:test        # testes da compatibilidade, sem banco
```

Uma origem diferente pode ser informada com:

```sh
npm run prisma:sync -- --source /caminho/do/backend-ad/prisma/schema.prisma
node scripts/prisma-sync-schema.js --check
```

Execute `prisma:build` no backend AD antes de importar sua definição. Versione o snapshot
e o schema gerado juntos. A implantação pode executar `prisma:generate` sem o outro
repositório disponível; não acessa o banco nem aplica migrations durante essa geração.

Os atalhos `prisma:migrate`, `prisma:push` e `prisma:reset` apenas informam o repositório
responsável e encerram sem executar operações. As credenciais de execução também devem
impedir DDL; esses atalhos não substituem as permissões do PostgreSQL.

O Client reconhece `public` e `pdi`. Os models e enums atuais permanecem em `public`.
O PDI possui tabelas de planos, etapas, ações, questionários versionados e histórico. Não altere o schema padrão da conexão para
`pdi`; `@@schema` direciona as consultas de cada model.

Após adicionar um model no backend AD, sincronize e regenere o Client. Os nomes antigos
de relações e enums continuam preservados. Se um campo com alias for removido na fonte,
o gerador encerra com erro, para exigir revisão explícita da compatibilidade.

As configurações de conexão e credenciais existentes não são modificadas por esses
scripts. Consulte `prisma/README.md` do backend AD para a política de permissões,
ambientes e aplicação da migration que prepara o namespace `pdi`.
