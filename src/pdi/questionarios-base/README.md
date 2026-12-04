# Questionários preparados a partir dos documentos

Revisão de conteúdo e conferência visual de todas as páginas em 27/11/2026.
Os originais são PDFs de imagens: Feedback tem 6 páginas; APL tem 11, incluindo
uma última página sem conteúdo de formulário. O SHA-256 de cada original está no JSON.

## Arquivos e aplicação

- `feedback.json`: 12 perguntas de conteúdo, com 10 escalas de 1 a 5 e 2 respostas abertas.
- `apl.json`: 16 perguntas de escolha única, 64 alternativas, pesos A-D e faixas de interpretação.

São instrumentos separados. O usuário pediu para deixar a aplicação de cada um para
uma etapa posterior. A importação cria apenas rascunhos independentes; não publica,
não vincula avaliações a PDIs existentes nem muda permissões de gestor/colaborador.
O método APL `APL_16_V1` está integrado ao backend e à tela de avaliações, com prévia
e resultado gravado. A versão 1 já publicada permanece preservada; o modelo com cálculo
foi preparado em uma nova versão como rascunho para revisão/publicação por T&D.

Os PDFs têm, respectivamente, 17 e 21 campos numerados. Os cinco primeiros de cada
um são identificação: nome do avaliado, nome do avaliador, data, cargo e área. Eles
foram preservados em `identificacaoOriginal`, separados das perguntas de conteúdo,
com sugestão de origem nos dados do PDI/avaliação. Não foram transformados em perguntas
abertas redundantes nem preenchidos com dados fictícios. Conferir o cabeçalho e o
período efetivamente avaliado ao integrar os instrumentos à aplicação.

Enunciados originais, página e numeração do PDF ficam em `origem` de cada pergunta.
As alternativas APL também preservam a redação original. A adaptação uniformiza
“jogador/capitão/seleção” para “colaborador/gestor/equipe”. Números e letras de
alternativas não foram trocados; não houve exclusão de perguntas de conteúdo.

## Feedback: conferência e pendências

| Item de conteúdo | Campo no PDF | Tipo                                | Obrigatório no PDF |
| ---------------- | ------------ | ----------------------------------- | ------------------ |
| 1 a 4            | 6 a 9        | Escala 1 a 5                        | Sim                |
| 5                | 10           | Escala 1 a 5                        | Não                |
| 6                | 11           | Texto sobre melhoria técnica        | Não                |
| 7 a 11           | 12 a 16      | Escala 1 a 5                        | Sim                |
| 12               | 17           | Texto sobre melhoria comportamental | Sim                |

A obrigatoriedade foi preservada. T&D deve confirmar se os itens 5 e 6 deveriam
ser obrigatórios. O extremo inferior da escala está cortado no PDF (“Nece...”);
o usuário sugeriu, sem confirmação definitiva, “Necessário melhorar”. O extremo
superior legível é “Destaque”. Não inventar descrições para as notas 2, 3 e 4.
Também não foram criadas médias, pesos ou classificações para o Feedback.

Conteúdo preparado, na ordem original:

1. Comprometimento com responsabilidades, prazos, resultados e qualidade das entregas.
2. Domínio dos conhecimentos técnicos necessários às atividades.
3. Autonomia e segurança compatíveis com a experiência esperada para a função.
4. Interesse e iniciativa para adquirir conhecimentos e aprimorar competências técnicas.
5. Aplicação dos conhecimentos técnicos e resolução de problemas.
6. Oportunidades de melhoria nas competências técnicas (texto aberto).
7. Reconhecimento de pontos fortes, oportunidades de desenvolvimento e abertura a mudanças.
8. Equilíbrio emocional e respeito às emoções das outras pessoas.
9. Coerência entre comunicação e atitudes, confiança e credibilidade.
10. Comunicação clara, objetiva e adequada às situações e públicos.
11. Postura profissional diante de pressão, mudanças e conflitos.
12. Oportunidades de melhoria nas competências comportamentais (texto aberto).

O item 1 é predominantemente comportamental embora esteja no bloco técnico do original.
Os itens 8 e 11 têm sobreposição parcial sobre equilíbrio/pressão, mas não são duplicatas.
Foram mantidos; eventual reorganização exige revisão do instrumento por T&D.

## APL: revisão das perguntas

Todas as 16 perguntas e suas quatro alternativas são obrigatórias no PDF.
Os quatro eixos têm quatro questões cada; a ordem foi preservada.

| Questões | Eixo                                     | Situações avaliadas                                                                            |
| -------- | ---------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 1 a 4    | Tomada de Decisão                        | Informação incompleta, comparação de riscos, resultado não esperado, prevenção de riscos       |
| 5 a 8    | Maturidade e Posicionamento de Liderança | Decisão impopular, conflito, questionamento da decisão, autonomia da equipe                    |
| 9 a 12   | Desenvolvimento de Pessoas               | Delegação, formas diferentes de execução, aprendizado com erros, aproveitamento de habilidades |
| 13 a 16  | Inteligência Emocional                   | Pressão, recebimento de feedback, conversa de orientação, interferência emocional na decisão   |

Ajustes editoriais rastreados no JSON:

- Questão 11: distingue o colaborador avaliado da outra pessoa que está aprendendo.
- Questão 13: substitui o ambíguo “seu comportamento” pelo comportamento do colaborador avaliado.
- Questão 9, alternativa C: completa a frase com “Prioriza quem tem mais experiência...”.
- Questão 14, alternativa A: corrige “A abertura ao feedback...” para “Demonstra abertura ao feedback...”.
- Pontuação final e terminologia foram uniformizadas, sem mudar a ordem nem os pesos.

As situações de liderança/delegação podem não ter sido observadas para todos os candidatos.
O original não oferece “Não observado/Não se aplica”. Essa alternativa não foi inventada;
T&D deve definir a aplicação nesses casos antes da utilização.

## APL: matriz recebida e conferida

| Questão | A   | B   | C   | D   |
| ------- | --- | --- | --- | --- |
| 1       | 2   | 4   | 3   | 1   |
| 2       | 2   | 1   | 3   | 4   |
| 3       | 4   | 2   | 1   | 3   |
| 4       | 2   | 3   | 4   | 1   |
| 5       | 2   | 1   | 3   | 4   |
| 6       | 1   | 4   | 2   | 3   |
| 7       | 4   | 2   | 1   | 3   |
| 8       | 2   | 1   | 4   | 3   |
| 9       | 1   | 2   | 3   | 4   |
| 10      | 4   | 2   | 1   | 3   |
| 11      | 1   | 4   | 2   | 3   |
| 12      | 2   | 3   | 4   | 1   |
| 13      | 1   | 2   | 3   | 4   |
| 14      | 4   | 2   | 3   | 1   |
| 15      | 1   | 2   | 4   | 3   |
| 16      | 1   | 4   | 2   | 3   |

O exemplo fornecido produz pontos por eixo **5, 10, 11 e 10**, médias **1,25; 2,50;
2,75; 2,50**, total **36/64** e média **2,25**.

| Média       | Interpretação atual fornecida pelo usuário |
| ----------- | ------------------------------------------ |
| 3,50 a 4,00 | Forte                                     |
| 2,75 a 3,49 | Adequado                                  |
| 2,00 a 2,74 | Em desenvolvimento                        |
| 1,00 a 1,99 | Prioridade de desenvolvimento              |

Classificar com a média sem arredondamento prévio; arredondar apenas a apresentação.
O exemplo resulta em **Em desenvolvimento**, usando os nomes fornecidos na matriz
de 30/11/2026. Versões publicadas anteriormente não são alteradas retroativamente.
As instruções fornecidas afirmam que essas faixas são critérios internos de desenvolvimento,
sem pontos de corte científicos ou normas populacionais. Analisar a APL junto à Avaliação Cultural.

## Validação e importação

```sh
node scripts/pdi-importar-questionarios-base.js --check
node scripts/pdi-importar-questionarios-base.js --development
```

A primeira execução valida contagens, obrigatoriedade, integridade das alternativas,
pesos, exemplo e limites das classificações, sem banco. A segunda importa no
`sistema_interno` local de desenvolvimento, em uma transação. É idempotente pelo hash
do modelo: não duplica a mesma importação, não sobrescreve versões e não publica.
Autor técnico registrado: `IMPORTACAO_DOCUMENTOS`. Nenhuma migration é necessária.

Texto de origem, revisão e matriz ficam na configuração do questionário; pesos também
acompanham as alternativas importadas. O método configurado na versão é que ativa
o cálculo APL. O editor contém número, eixo e pontuação de cada alternativa. Alterações
de versões publicadas exigem uma nova versão; o resultado usa os valores gravados
nas alternativas, e não a ordem em que elas aparecem na tela.
