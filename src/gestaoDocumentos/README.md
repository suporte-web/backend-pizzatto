# Relatório dos cadastros de documentos

Na página `/gestao-documentos/pagina-principal`, `Gerar relatório de documentos`
fica ao lado de `Cadastrar documento`. Os dois botões são exibidos para
`QUALIDADE` e `DESENVOLVIMENTO`. O endpoint autenticado
`GET /gestao-documentos/documento/relatorio-cadastros` também verifica esses
perfis e a identidade da sessão, sem aceitar permissões enviadas pelo navegador.

O relatório é completo: não usa a paginação ou a pesquisa de pastas da tela e
inclui cadastros ativos e inativos, todas as versões e todas as regras de acesso.
Os dados de cadastro ficam em três abas do Excel:

- **Documentos:** identificação, descrição, setor, categoria (inclusive status e
  datas), responsável, publicação, próxima revisão, versão atual, status,
  visibilidade, confirmação de leitura e datas do cadastro.
- **Versões e arquivos:** identificação do documento e da versão, nome original,
  nome salvo, caminho cadastrado, MIME, tamanho em bytes, vigência, publicador e data.
- **Acessos:** identificação do documento e da regra, tipo, valor autorizado,
  nome de exibição e data de cadastro.

As abas possuem filtros, identificação e cabeçalhos congelados. Datas/horários
são células nativas do Excel no horário de Brasília; tamanhos e contagens são
numéricos. O intervalo publicação/revisão e as contagens por documento têm
fórmulas com valores calculados em cache. Os textos do cadastro permanecem
textos, inclusive se começarem por `=`. O arquivo não incorpora os documentos
originais nem executa seus conteúdos. Os relatórios de aceites existentes
continuam separados desse relatório de cadastros.

A leitura usa transação `RepeatableRead`, sem alterações no banco. O limite é
de 10.000 documentos e 100.000 registros em cada aba de versões/acessos; volumes
superiores são recusados com mensagem, sem exportar parcialmente. Cadastro vazio
ou falha de consulta não gera arquivo; o botão mostra andamento e bloqueia
disparos repetidos. Não há migration nem nova configuração de ambiente.
