console.error(
  'Migrations, db push e reset são centralizados no backend-active-directory-pizzatto. Este backend apenas gera o Prisma Client a partir do snapshot AD. Nenhuma operação foi executada.',
);
process.exitCode = 1;
