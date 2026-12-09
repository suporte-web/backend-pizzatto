# E-mails de férias

`FeriasNotificacoesService` é registrado no módulo de férias. Não há flag de ativação no `.env`.
Usa o SMTP existente e o endereço `FERIAS_RH_EMAIL`; se este estiver vazio, usa `FERIADOS_EMAIL_GRH`.
Os endereços devem ser completos. Não há testes com destinatários reais.

## Agendamentos

- A cada cinco minutos, lê os novos eventos de criação, aprovação e edição com nova pendência.
- Solicitação pendente: GRH e gestor responsável gravado na solicitação, em mensagens separadas.
- Aprovação de parcela ou abono: GRH. A primeira aprovação de cadastro manual do DP informa
  expressamente que ainda depende do superior do gestor.
- Uma pendência que já foi aprovada, cancelada ou reprovada antes do processamento é ignorada.
- Dia 1, às 8h de Brasília: relatório no corpo do e-mail com as parcelas aprovadas que coincidam
  com o mês, inclusive iniciadas no mês anterior. Exclui pendentes, canceladas e reprovadas.
  GRH recebe o conjunto completo; cada gestor recebe apenas a sua equipe atual no momento da
  emissão, conforme `UsuarioChat.gestorUsuario`. Sem gestor definido, aparece apenas no GRH.
  O GRH recebe também a relação vazia; gestores sem férias no mês não recebem mensagem.
- Os e-mails de gestor são resolvidos no cadastro interno sincronizado do AD. Para eventos,
  admite o snapshot do e-mail da solicitação se não houver um e-mail no cadastro interno.
- O backend deve estar em execução no horário agendado. O mensal não é disparado retroativamente
  ao iniciar a aplicação. Falhas após enfileirar são tratadas pela rotina de cinco minutos.

## Persistência e implantação

A migration `20261209000000_ferias_notificacoes_email`, no **backend-active-directory-pizzatto**,
é a única proprietária da tabela `public.FeriasNotificacaoEmail` e de sua relação com o histórico.
Ela grava o marco `ATIVACAO`: somente eventos posteriores entram na fila, evitando disparar
solicitações antigas em lote. Não altera solicitações, aprovações ou períodos existentes.
Sincronizar o schema do backend principal e gerar os Clients antes de publicar o backend.
Aplicar a migration pelo backend AD no destino conferido antes de iniciar a nova versão.

Chaves únicas por evento/destinatário lógico e por mês/gestor impedem enfileiramento duplicado.
A reserva de envio usa atualização condicional no banco para coordenar réplicas.
O SMTP aceita uma mensagem por destinatário; o endereço não é exposto a outros gestores.

Estados de acompanhamento:

- `PENDENTE` / `RETENTAR`: nova tentativa automática, a cada 30 minutos, até 12 tentativas.
- `ENVIADO`: SMTP aceitou; não reenviar automaticamente. Não representa confirmação de leitura.
- `IGNORADO`: evento sem pendência vigente ou registro de controle.
- `INCERTO`: timeout/queda sem confirmação de aceite. Exige conferir os logs do servidor SMTP
  antes de qualquer intervenção para evitar duplicidade. Uma reserva parada por mais de 15 minutos
  também passa a este estado.
- `FALHA_FINAL`: limite de tentativas atingido. Corrigir configuração/cadastro e conferir antes de
  reabrir uma tentativa administrativamente.

Não há endpoint público de disparo ou reenvio. Diagnóstico pelo log `FeriasNotificacoesService`
e pelos campos `erro`, `tentativas`, `enviadoEm` e `destinatario` da tabela.
