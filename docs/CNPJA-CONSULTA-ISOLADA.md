# Consulta isolada da CNPJá

O endpoint de teste continua separado, sem gravar dados. A tela principal **Verificar CNPJ** também passou a utilizar o retorno da CNPJá, selecionando explicitamente essa fonte na requisição descrita abaixo. Os registros existentes não são alterados.

## Consulta principal da tela

O frontend envia `POST /cnpj-consultas/consultar` com:

```json
{"cnpj":"37335118000180","fonteCadastral":"CNPJA"}
```

Nesse modo, o cadastro, o regime tributário e as opções do Simples/MEI são obtidos exclusivamente da CNPJá; não são sobrescritos por outras fontes. Falhas da CNPJá são apresentadas ao usuário, sem consulta cadastral alternativa. A classificação por CNAE e as consultas complementares de reputação, processos e orientações de certidões são mantidas.

A classificação utiliza o CNPJ definido em `CNPJ_EMPRESA_REFERENCIA`. Ele também é consultado na CNPJá; o resultado de referência fica em cache por 24 horas, com identificação da fonte, para evitar repetir essa consulta a cada classificação.

O tipo tributário é convertido para o enum já existente no banco. A descrição e o código originais da CNPJá permanecem em `respostaOriginal.cnpja_regime_tributario`. Simples Nacional híbrido utiliza o enum `SIMPLES_NACIONAL`, preservando a identificação híbrida na resposta original e na apresentação da tela.

Ao clicar em **Criar**, o formulário envia os dados e os anexos por multipart. Só esse clique grava a consulta; a pesquisa não grava. Os registros anteriores continuam sendo exibidos com seus dados históricos.

Chamadas à mesma rota sem `fonteCadastral` conservam o comportamento anterior, para compatibilidade. A consulta de teste `consultar-cnpja` permanece sem consultas complementares ou gravações.

## Como testar na Intranet

1. Inicie os backends e o frontend atualizados.
2. Acesse **Verificador CNPJ → Página principal → Testar CNPJá**, com o perfil `DESENVOLVIMENTO` ou `SUPRIMENTOS`.
3. Informe um CNPJ válido e clique em **Consultar CNPJá**.

O resultado mostra o cadastro, contatos, atividades e sócios em dados adicionais. A consulta não salva dados no PostgreSQL, não cria avaliações de fornecedores e não utiliza as outras fontes em caso de erro. Não há agendamento nem chamadas à CNPJá ao iniciar a aplicação.

## Configuração opcional para acesso autenticado

No ambiente do **backend-pizzatto**, configure:

```dotenv
CNPJA_API_KEY=<chave da organização CNPJá>
```

Reinicie o backend após configurar. A chave vai somente no cabeçalho `Authorization` da chamada ao provedor, integralmente e sem prefixo `Bearer`. Ela não é enviada ao frontend, incluída no retorno nem registrada nos logs.

- Sem chave: `GET https://api.cnpja.com/v2/establishments/{cnpj}`, sem parâmetros. Acesso público, somente cadastro; o regime tributário não é solicitado.
- Com chave: mesmo endpoint com `?expand=company.taxRegime`, para incluir o resumo do regime tributário e informações de Simples/MEI. Esse recurso e a consulta cadastral podem consumir cotas separadas na conta CNPJá. Não são solicitados inscrições estaduais, SUFRAMA, coordenadas ou comprovantes.

O teste mantém `null` quando a opção tributária não é informada; não a interpreta como “Não”. As informações continuam sendo indicativas da API, sem confirmação automática no portal oficial. Um HTTP 206 conserva os dados disponíveis e indica resultado parcial.

## Rota interna

```http
POST /cnpj-consultas/consultar-cnpja
Authorization: Bearer <token da Intranet>
Content-Type: application/json

{"cnpj":"37335118000180"}
```

O token da Intranet autentica o usuário nesta rota; não é a chave da CNPJá. O endpoint exige os mesmos perfis apresentados pelo botão.

Resposta:

```json
{
  "cnpj": "37335118000180",
  "fonte": "CNPJá v2",
  "acesso": "PUBLICO",
  "consultadoEm": "<data da consulta>",
  "data": {
    "cnpj": "37335118000180",
    "razao_social": "<razão social retornada>",
    "opcao_pelo_simples": null,
    "opcao_pelo_mei": null,
    "cnpja_resposta_parcial": false
  }
}
```

`data` contém os dados normalizados para o vocabulário já usado pela Intranet, não uma cópia integral do JSON do provedor. `consultadoEm` é o momento da consulta local; `data.atualizado_em` é a atualização cadastral informada pela CNPJá.

## Proteções e limites

- Valida os dígitos verificadores antes da requisição.
- Confere o CNPJ recebido e os campos necessários à análise.
- Timeout de 65 segundos, sem retentativas automáticas.
- Sucessos ficam em cache em memória por cinco minutos, até 200 entradas; requisições simultâneas do mesmo CNPJ compartilham uma chamada. O cache é separado por modo público/autenticado e reinicia com o processo. Não se trata de persistência no banco.
- Falhas não são guardadas no cache e não acionam outras APIs.
- Não segue redirecionamentos para impedir encaminhamento de credenciais a outro endereço.
- Erros do provedor retornam mensagens controladas. HTTP 401/402 do provedor são expostos como HTTP 502 na rota interna para não encerrar a sessão da Intranet. `statusProvedor` permite distinguir o motivo. HTTP 404 e 429 são preservados.

## Verificação automatizada

```sh
node node_modules/jest/bin/jest.js --runInBand cnpja
```

Os testes automatizados usam respostas simuladas, sem chamadas ao provedor ou consumo de cotas. A chave configurada foi validada separadamente com uma consulta real ao CNPJ de exemplo da documentação; o teste retornou o regime tributário. A validação da integração na tela principal e do envio para salvamento foi feita com dados simulados, sem gravações reais.

Documentação consultada: [guia da API](https://cnpja.com/docs/api) e [OpenAPI v2](https://cnpja.com/docs/api/reference/openapi.json).
