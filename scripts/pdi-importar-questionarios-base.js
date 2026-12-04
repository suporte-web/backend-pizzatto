/* eslint-disable no-console */
// Valida os modelos sem banco por padrão. --development importa somente rascunhos.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');

function carregarModelos() {
  return ['feedback', 'apl'].map((name) =>
    JSON.parse(
      fs.readFileSync(
        path.resolve(__dirname, `../src/pdi/questionarios-base/${name}.json`),
        'utf8',
      ),
    ),
  );
}

function calcularApl(modelo, respostas) {
  assert.equal(respostas.length, 16, 'APL exige 16 respostas');
  const matriz = modelo.pontuacao.matriz;
  const pontos = respostas.map((letra, index) => {
    assert.ok(['A', 'B', 'C', 'D'].includes(letra), 'Alternativa APL inválida');
    return matriz[index][letra];
  });
  const porEixo = Array.from({ length: 4 }, (_, index) =>
    pontos.slice(index * 4, index * 4 + 4).reduce((a, b) => a + b, 0),
  );
  const classificar = (media) => {
    const faixa = modelo.pontuacao.faixasClassificacao.find(
      (f) =>
        media >= f.minimoInclusivo &&
        (f.maximoExclusivo !== undefined
          ? media < f.maximoExclusivo
          : media <= f.maximoInclusivo),
    );
    assert.ok(faixa, `Média sem classificação: ${media}`);
    return faixa.rotulo;
  };
  const total = pontos.reduce((a, b) => a + b, 0);
  return {
    porEixo,
    mediasPorEixo: porEixo.map((v) => v / 4),
    classificacoesPorEixo: porEixo.map((v) => classificar(v / 4)),
    total,
    media: total / 16,
    classificacao: classificar(total / 16),
  };
}

function validarModelos(modelos) {
  for (const modelo of modelos) {
    const { questionario: q } = modelo;
    assert.match(modelo.fonte.sha256, /^[a-f0-9]{64}$/);
    assert.equal(modelo.identificacaoOriginal.length, 5);
    assert.equal(q.perguntas.length, q.tipo === 'FEEDBACK' ? 12 : 16);
    assert.equal(
      new Set(q.perguntas.map((p) => p.enunciado)).size,
      q.perguntas.length,
      'Perguntas repetidas',
    );
    q.perguntas.forEach((p, index) => {
      assert.equal(p.ordem, index + 1);
      assert.equal(p.origem.numeroPdf, index + 6);
      assert.ok(
        p.origem.pagina >= 1 && p.origem.pagina <= modelo.fonte.paginas,
      );
      assert.ok(p.enunciado.length > 0 && p.enunciado.length <= 2000);
      assert.equal(typeof p.obrigatoria, 'boolean');
      if (p.tipo === 'SELECAO_UNICA') {
        assert.equal(p.alternativas.length, 4);
        assert.equal(new Set(p.alternativas.map((a) => a.rotulo)).size, 4);
        p.alternativas.forEach((a, i) => {
          assert.ok(a.rotulo.length > 0 && a.rotulo.length <= 300);
          assert.equal(a.valor.codigo, 'ABCD'[i]);
          assert.equal(
            a.valor.pontos,
            modelo.pontuacao.matriz[index][a.valor.codigo],
          );
        });
        assert.deepEqual(
          p.alternativas.map((a) => a.valor.pontos).sort(),
          [1, 2, 3, 4],
        );
      }
    });
  }
  const feedback = modelos.find((m) => m.questionario.tipo === 'FEEDBACK');
  assert.equal(
    feedback.questionario.perguntas.filter(
      (p) =>
        p.tipo === 'ESCALA' &&
        p.configuracao.min === 1 &&
        p.configuracao.max === 5,
    ).length,
    10,
  );
  assert.deepEqual(
    feedback.questionario.perguntas
      .filter((p) => !p.obrigatoria)
      .map((p) => p.ordem),
    [5, 6],
  );
  const apl = modelos.find((m) => m.questionario.tipo === 'APL');
  assert.ok(apl.questionario.perguntas.every((p) => p.obrigatoria));
  const exemplo = calcularApl(apl, apl.pontuacao.exemploValidacao.respostas);
  assert.deepEqual(exemplo.porEixo, [5, 10, 11, 10]);
  assert.equal(exemplo.total, 36);
  assert.equal(exemplo.media, 2.25);
  assert.deepEqual(
    exemplo.classificacoesPorEixo,
    apl.pontuacao.exemploValidacao.interpretacoesConformeFaixas,
  );
  assert.equal(exemplo.classificacao, 'Em desenvolvimento');
  // Todas as médias possíveis do instrumento devem ter uma faixa, incluindo extremos.
  for (let peso = 1; peso <= 4; peso++) {
    const resultado = calcularApl(
      apl,
      apl.pontuacao.matriz.map((row) =>
        ['A', 'B', 'C', 'D'].find((letra) => row[letra] === peso),
      ),
    );
    assert.equal(resultado.total, peso * 16);
  }
  for (let total = 16; total <= 64; total++) {
    let restante = total - 16;
    const respostas = apl.pontuacao.matriz.map((row) => {
      const extra = Math.min(3, restante);
      restante -= extra;
      return ['A', 'B', 'C', 'D'].find((letra) => row[letra] === extra + 1);
    });
    const resultado = calcularApl(apl, respostas);
    assert.equal(resultado.total, total);
    assert.equal(
      resultado.classificacao,
      total >= 56
        ? 'Forte'
        : total >= 44
          ? 'Adequado'
          : total >= 32
            ? 'Em desenvolvimento'
            : 'Prioridade de desenvolvimento',
    );
  }
  return exemplo;
}

async function importar(modelos) {
  require('dotenv').config({ quiet: true });
  const { Client } = require('pg');
  const url = new URL(process.env.DATABASE_URL);
  if (
    !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    url.pathname !== '/sistema_interno'
  )
    throw new Error(
      'Importação limitada ao sistema_interno local de desenvolvimento.',
    );
  const client = new Client({ connectionString: process.env.DATABASE_URL });
  const resultado = [];
  try {
    await client.connect();
    await client.query('BEGIN');
    for (const modelo of modelos) {
      const q = modelo.questionario;
      const hashModelo = createHash('sha256')
        .update(JSON.stringify(modelo))
        .digest('hex');
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        `pdi-questionario:${q.tipo}`,
      ]);
      const existente = await client.query(
        'SELECT id,versao,"publicadoEm" FROM pdi."PdiQuestionario" WHERE tipo=$1 AND configuracao #>> \'{importacao,sha256Modelo}\' = $2',
        [q.tipo, hashModelo],
      );
      if (existente.rows.length) {
        resultado.push({
          tipo: q.tipo,
          ...existente.rows[0],
          acao: 'JA_IMPORTADO',
        });
        continue;
      }
      const { questionario, ...referencia } = modelo;
      const configuracao = {
        importacao: {
          sha256Modelo: hashModelo,
          origem: 'PDF_E_INFORMACOES_FORNECIDOS_PELO_USUARIO',
          calculoAutomaticoAtivado: modelo.pontuacao?.metodo === 'APL_16_V1',
        },
        ...referencia,
      };
      const novo = await client.query(
        'INSERT INTO pdi."PdiQuestionario" (tipo,versao,titulo,descricao,configuracao,"criadoPorUsuario") SELECT $1,coalesce(max(versao),0)+1,$2,$3,$4::jsonb,\'IMPORTACAO_DOCUMENTOS\' FROM pdi."PdiQuestionario" WHERE tipo=$1 RETURNING id,versao,"publicadoEm"',
        [q.tipo, q.titulo, q.descricao, JSON.stringify(configuracao)],
      );
      const cadastro = novo.rows[0];
      for (const p of q.perguntas) {
        const pergunta = await client.query(
          'INSERT INTO pdi."PdiPergunta" ("questionarioId",ordem,enunciado,tipo,obrigatoria,configuracao) VALUES ($1,$2,$3,$4,$5,$6::jsonb) RETURNING id',
          [
            cadastro.id,
            p.ordem,
            p.enunciado,
            p.tipo,
            p.obrigatoria,
            JSON.stringify({ ...p.configuracao, origem: p.origem }),
          ],
        );
        for (const [index, a] of (p.alternativas || []).entries())
          await client.query(
            'INSERT INTO pdi."PdiAlternativa" ("perguntaId",ordem,rotulo,valor) VALUES ($1,$2,$3,$4::jsonb)',
            [pergunta.rows[0].id, index + 1, a.rotulo, JSON.stringify(a.valor)],
          );
      }
      resultado.push({
        tipo: q.tipo,
        ...cadastro,
        perguntas: q.perguntas.length,
        acao: 'RASCUNHO_CRIADO',
      });
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw error;
  } finally {
    await client.end();
  }
  return resultado;
}

async function main() {
  const modelos = carregarModelos();
  const exemplo = validarModelos(modelos);
  console.log(
    JSON.stringify(
      {
        validacao: 'OK',
        feedback: 12,
        apl: 16,
        alternativasApl: 64,
        exemploApl: exemplo,
      },
      null,
      2,
    ),
  );
  if (process.argv.includes('--development'))
    console.log(JSON.stringify(await importar(modelos), null, 2));
  else
    console.log(
      'Somente validação. Use --development para criar rascunhos no banco local; nenhuma versão será publicada.',
    );
}
if (require.main === module)
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
module.exports = { carregarModelos, validarModelos, calcularApl };
