/* eslint-disable no-console */
// Frontend de produção com respostas HTTP simuladas; não acessa serviços reais.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const puppeteer = require('puppeteer');
const {
  campos: camposPromocao,
  dados: dadosPromocao,
} = require('./pdi-zeev-fixture');
let proposta = null,
  simularTimeout = false;
const dist = path.resolve(__dirname, '../../client-pizzatto/dist');
const output = path.resolve(__dirname, '../.temp');
const id = '11111111-1111-4111-8111-111111111111';
const colaboradorId = '22222222-2222-4222-8222-222222222222';
let role = 'gestor',
  stage = 1,
  closed = false,
  acessoRevogado = false;
let checks = 0;
const errors = [],
  mutations = [];
const titles = [
  'Aprovação do superior do gestor',
  'Análise e direcionamento',
  'Avaliações iniciais',
  'Plano de ação',
  'Apresentação ao colaborador',
  'Acompanhamento do desenvolvimento',
  'Avaliações finais',
  'Validação final de T&D',
  'Decisão sobre promoção',
];
const modelos = ['FEEDBACK', 'DISC', 'CULTURAL', 'APL'].map((tipo, i) => ({
  id: `q${i}`,
  tipo,
  titulo: `Modelo fictício ${tipo}`,
  versao: 1,
  publicadoEm: '2026-12-01T12:00:00Z',
  perguntas: [
    {
      id: `p${i}`,
      ordem: 1,
      tipo: 'TEXTO',
      obrigatoria: true,
      enunciado: 'Pergunta fictícia',
      alternativas: [],
    },
  ],
}));
function fixture() {
  const base = {
    id,
    colaboradorId,
    status: closed ? 'CONCLUIDO' : 'ABERTO',
    modalidade: 'EVOLUCAO_GESTAO',
    objetivo: 'Objetivo de homologação',
    justificativa: 'Justificativa privada de homologação',
    cargoPretendido: 'Liderança',
    createdAt: '2026-12-01T12:00:00Z',
    prazoFinal: '2027-03-01',
    colaborador: {
      id: colaboradorId,
      nome: 'Colaborador fictício da homologação',
      gestorUsuario: 'gestor',
      gestorNome: 'Gestor fictício',
    },
    permissoes: {
      gestor: role === 'gestor',
      td: role === 'td',
      aprovador: role === 'superior' && stage === 1,
    },
    etapas: titles.map((titulo, i) => ({
      id: `e${i}`,
      numero: i + 1,
      titulo,
      responsavel:
        i === 0
          ? 'SUPERIOR'
          : [1, 7].includes(i)
            ? 'TD'
            : i === 3
              ? 'GESTOR_TD'
              : 'GESTOR',
      status:
        closed || i + 1 < stage
          ? 'CONCLUIDA'
          : i + 1 === stage
            ? 'EM_ANDAMENTO'
            : 'PENDENTE',
    })),
    superiorAbertura: { nome: 'Superior fictício', usuario: 'superior' },
  };
  if (role === 'colaborador' || role === 'superior')
    return role === 'superior' ? base : { ...base, justificativa: undefined };
  return {
    ...base,
    acoes: [
      {
        id: 'acao1',
        titulo: 'Ação fictícia de desenvolvimento',
        responsavelNome: 'Gestor fictício',
        prazo: '2027-03-01',
        status: 'PENDENTE',
      },
    ],
    acompanhamentos: [],
    historicos: [],
    pareceres: [],
    anexos: [],
    avaliacoes: modelos.flatMap((q) => [
      {
        id: `inicial-${q.id}`,
        tipo: q.tipo,
        momento: 'INICIAL',
        status: stage <= 3 && !closed ? 'RASCUNHO' : 'CONCLUIDA',
        questionario: q,
        respostas: [],
        concluidaEm: stage > 3 || closed ? '2026-12-01T12:00:00Z' : null,
      },
      ...(stage >= 7 || closed
        ? [
            {
              id: `final-${q.id}`,
              tipo: q.tipo,
              momento: 'FINAL',
              status: stage === 7 && !closed ? 'RASCUNHO' : 'CONCLUIDA',
              questionario: q,
              respostas: [],
              concluidaEm: stage > 7 || closed ? '2026-12-02T12:00:00Z' : null,
            },
          ]
        : []),
    ]),
  };
}
const server = http.createServer((req, res) => {
  const pathname = decodeURIComponent(
    new URL(req.url, 'http://localhost').pathname,
  );
  const file = pathname.startsWith('/assets/')
    ? path.resolve(dist, `.${pathname}`)
    : path.join(dist, 'index.html');
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const mime = {
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.html': 'text/html',
  };
  res.setHeader(
    'Content-Type',
    mime[path.extname(file)] || 'application/octet-stream',
  );
  fs.createReadStream(file).pipe(res);
});
async function main() {
  assert.ok(
    fs.existsSync(path.join(dist, 'index.html')),
    'Compile o frontend antes da homologação',
  );
  fs.mkdirSync(output, { recursive: true });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await puppeteer.launch({
    headless: true,
    userDataDir: path.join(output, `pdi-perfis-${Date.now()}`),
  });
  try {
    const page = await browser.newPage();
    await page.evaluateOnNewDocument(() => {
      localStorage.setItem('token', 'somente-teste-sem-validade');
      const original = window.setInterval;
      window.setInterval = (callback, delay, ...args) =>
        original(callback, delay === 45000 ? 400 : delay, ...args);
    });
    page.on('pageerror', (e) => errors.push(e.message));
    await page.setRequestInterception(true);
    page.on('request', async (req) => {
      if (req.method() === 'OPTIONS')
        return req.respond({
          status: 200,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': '*',
            'Access-Control-Allow-Methods': '*',
          },
          body: '',
        });
      if (
        req.url().startsWith(origin + '/') &&
        !['xhr', 'fetch', 'preflight'].includes(req.resourceType())
      )
        return req.continue();
      const pathname = new URL(req.url()).pathname;
      let value = [],
        status = 200;
      if (pathname.endsWith('/auth/me'))
        value = {
          sam: role,
          adObjectGuid: role,
          name: `Perfil fictício ${role}`,
          roles: role === 'td' ? ['PDI_TD'] : [],
        };
      else if (pathname.endsWith('/pdi/questionarios')) value = modelos;
      else if (pathname.endsWith('/promocao')) value = null;
      else if (pathname.endsWith('/pdi/equipe')) value = { data: [], total: 0 };
      else if (pathname.endsWith('/pdi/questionarios/apl/configuracao'))
        value = {};
      else if (pathname.endsWith(`/pdi/${id}/acesso`)) {
        status = acessoRevogado ? 403 : 200;
        value = acessoRevogado
          ? { message: 'Vínculo alterado' }
          : {
              status: fixture().status,
              etapaAtual: closed ? undefined : stage,
              permissoes: fixture().permissoes,
            };
      } else if (pathname.endsWith(`/pdi/${id}`)) value = fixture();
      if (['POST', 'PATCH', 'PUT', 'DELETE'].includes(req.method()))
        mutations.push({
          pathname,
          method: req.method(),
          body: req.postData(),
        });
      if (process.argv.includes('--promocao')) {
        if (pathname.endsWith('/promocao/formulario'))
          value = {
            campos: camposPromocao(),
            defaults: {
              ...dadosPromocao(),
              nomeDoColaborador: 'Colaborador fictício da homologação',
              ...(proposta?.dados || {}),
            },
            versao: proposta?.versao || 0,
            solicitante: {
              nome: 'Gestor responsável no Zeev',
              email: 'gestor@example.invalid',
            },
            processoId: 268,
          };
        else if (pathname.endsWith('/promocao') && req.method() === 'PUT') {
          const body = JSON.parse(req.postData());
          proposta = {
            id: 'proposta-teste',
            status: 'RASCUNHO',
            versao: (proposta?.versao || 0) + 1,
            dados: body.dados,
            gestorNome: 'Gestor responsável no Zeev',
          };
          value = proposta;
        } else if (pathname.endsWith('/promocao')) value = proposta;
        else if (
          pathname.endsWith('/promocao/enviar') &&
          req.method() === 'POST'
        ) {
          if (simularTimeout) {
            proposta = {
              ...proposta,
              status: 'INCERTO',
              erro: 'Envio sem confirmação; consulte o protocolo.',
            };
            status = 503;
            value = { message: proposta.erro };
          } else {
            proposta = {
              ...proposta,
              status: 'ENVIADO',
              instanciaId: 900001,
              enviadoEm: '2026-12-03T12:00:00Z',
            };
            closed = true;
            value = proposta;
          }
        } else if (
          pathname.endsWith('/promocao/consultar') &&
          req.method() === 'POST'
        ) {
          proposta = {
            ...proposta,
            status: 'ENVIADO',
            instanciaId: 900002,
            enviadoEm: '2026-12-03T12:00:00Z',
          };
          closed = true;
          value = proposta;
        } else if (pathname.endsWith(`/pdi/${id}`)) {
          value = fixture();
          if (role === 'gestor' || role === 'td')
            value.promocaoZeev = proposta
              ? { status: proposta.status, instanciaId: proposta.instanciaId }
              : null;
        }
      }
      await req.respond({
        status,
        contentType: 'application/json',
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Headers': '*',
          'Access-Control-Allow-Methods': '*',
        },
        body: JSON.stringify(value),
      });
    });
    const go = async () => {
      await page.goto(`${origin}/pdi/${id}`, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() =>
        document.body.innerText.includes('Colaborador fictício da homologação'),
      );
    };
    const hasButton = (text) =>
      page.evaluate(
        (text) =>
          [...document.querySelectorAll('button')].some(
            (b) => b.textContent.trim() === text,
          ),
        text,
      );
    const expectButton = async (text, expected) => {
      assert.equal(
        await hasButton(text),
        expected,
        `${role} / etapa ${stage} / ${text}`,
      );
      checks++;
    };
    if (process.argv.includes('--promocao')) {
      const click = async (text) => {
        await page.waitForFunction(
          (text) =>
            [...document.querySelectorAll('button')].some(
              (b) => b.textContent.trim() === text && !b.disabled,
            ),
          {},
          text,
        );
        await page.evaluate(
          (text) =>
            [...document.querySelectorAll('button')]
              .find((b) => b.textContent.trim() === text)
              .click(),
          text,
        );
      };
      const field = async (label) =>
        page.evaluate((label) => {
          const l = [
            ...document.querySelectorAll('[role="dialog"] label'),
          ].find((l) => l.textContent.startsWith(label));
          return l?.htmlFor;
        }, label);
      role = 'gestor';
      stage = 9;
      await page.setViewport({ width: 1440, height: 1000 });
      await go();
      await click('Preparar proposta de promoção');
      await page.waitForFunction(() =>
        document.body.innerText.includes('Gestor responsável no Zeev'),
      );
      const nome = await field('Nome do colaborador');
      assert.ok(
        await page.$eval(`[id="${nome}"]`, (el) => el.disabled),
        'Colaborador não pode ser substituído',
      );
      const salario = await field('Salário atual (R$)');
      await page.click(`[id="${salario}"]`);
      await page.keyboard.down('Control');
      await page.keyboard.press('A');
      await page.keyboard.up('Control');
      await page.keyboard.type('4500,50');
      await page.mouse.click(4, 4);
      assert.equal(
        await page.$eval(`[id="${salario}"]`, (el) => el.value),
        '4500,50',
        'Clicar no fundo preserva o formulário',
      );
      await page.setViewport({ width: 390, height: 844 });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({
        path: path.join(output, 'pdi-proposta-zeev-mobile.png'),
        fullPage: false,
      });
      await click('Conferir envio ao Zeev');
      await page.waitForFunction(() =>
        document.body.innerText.includes('Confirmar envio em meu nome'),
      );
      await click('Confirmar envio em meu nome');
      await page.waitForFunction(() =>
        document.body.innerText.includes('900001'),
      );
      assert.equal(
        mutations.filter((m) => m.pathname.endsWith('/promocao/enviar')).length,
        1,
      );
      assert.equal(proposta.dados.salarioAtual, '4500,50');
      assert.ok(!(await hasButton('Preparar proposta de promoção')));
      await page.screenshot({
        path: path.join(output, 'pdi-proposta-zeev-protocolo.png'),
        fullPage: false,
      });
      role = 'colaborador';
      await go();
      assert.ok(
        !(await page.evaluate(() =>
          document.body.innerText.includes('Proposta de promoção · Zeev'),
        )),
        'Colaborador não recebe dados da promoção',
      );
      role = 'td';
      await go();
      assert.ok(!(await hasButton('Preparar proposta de promoção')));
      await page.waitForFunction(() => [...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Ver proposta salva'));
      await expectButton('Ver proposta salva', true);
      proposta = null;
      closed = false;
      simularTimeout = true;
      role = 'gestor';
      await go();
      await click('Preparar proposta de promoção');
      await page.waitForFunction(() =>
        document.body.innerText.includes('Gestor responsável no Zeev'),
      );
      await click('Conferir envio ao Zeev');
      await page.waitForFunction(() =>
        document.body.innerText.includes('Confirmar envio em meu nome'),
      );
      await click('Confirmar envio em meu nome');
      await page.waitForFunction(
        () =>
          document.body.innerText.includes('Envio sem confirmação') &&
          document.body.innerText.includes('Protocolo existente no Zeev'),
      );
      assert.ok(
        !(await hasButton('Preparar proposta de promoção')) &&
          !(await hasButton('Concluir sem solicitar promoção')),
        'Envio incerto bloqueia reenvio e encerramento alternativo',
      );
      const quantidade = mutations.filter((m) =>
        m.pathname.endsWith('/promocao/enviar'),
      ).length;
      const input = await page.evaluate(() => {
        const l = [...document.querySelectorAll('label')].find((l) =>
          l.textContent.startsWith('Protocolo existente no Zeev'),
        );
        return l.htmlFor;
      });
      await page.type(`[id="${input}"]`, '900002');
      await click('Conferir e vincular protocolo');
      await page.waitForFunction(
        () =>
          document.body.innerText.includes('900002') &&
          document.body.innerText.includes('Registrada no Zeev'),
      );
      assert.equal(
        mutations.filter((m) => m.pathname.endsWith('/promocao/enviar')).length,
        quantidade,
        'Reconciliação não reenvia',
      );
      assert.deepEqual(errors, []);
      console.log(
        'PDI Zeev UI: proposta, identidade do gestor, salário, preservação do texto, confirmação, protocolo, permissões, timeout e recuperação no celular aprovados; APIs simuladas.',
      );
      return;
    }
    const actionButtons = [
      'Registrar decisão',
      'Plano pronto para apresentação',
      'Registrar apresentação do PDI',
      'Registrar conversa de acompanhamento',
      'Concluir acompanhamento',
      'Registrar parecer final',
      'Concluir sem solicitar promoção',
    ];
    const wanted = {
      1: ['Registrar decisão'],
      4: ['Plano pronto para apresentação'],
      5: ['Registrar apresentação do PDI'],
      6: ['Registrar conversa de acompanhamento', 'Concluir acompanhamento'],
      8: ['Registrar parecer final'],
      9: ['Concluir sem solicitar promoção'],
    };
    const responsible = (s) =>
      s === 1
        ? ['superior']
        : s === 4
          ? ['gestor', 'td']
          : s === 8
            ? ['td']
            : ['gestor'];
    for (const width of [1440, 390]) {
      await page.setViewport({ width, height: width === 390 ? 844 : 1000 });
      for (const currentRole of ['gestor', 'td', 'colaborador']) {
        role = currentRole;
        for (stage = 1; stage <= 9; stage++) {
          await go();
          for (const label of actionButtons)
            await expectButton(
              label,
              !!wanted[stage]?.includes(label) &&
                responsible(stage).includes(role),
            );
          await expectButton('Alterar prazo', role === 'td');
          await expectButton('Cancelar processo', role === 'td');
          if (role === 'colaborador') {
            const text = await page.evaluate(() => document.body.innerText);
            assert.ok(
              text.includes('Acompanhe o andamento') &&
                !text.includes('Justificativa privada de homologação') &&
                !text.includes('Plano e conversas'),
              'Colaborador visualiza somente andamento',
            );
            checks++;
          }
          if (role === 'td' && stage === 2) {
            assert.ok(
              await page.evaluate(() =>
                document.body.innerText.includes('Finalidade validada por T&D'),
              ),
            );
            checks++;
          }
          if (role !== 'colaborador') {
            await expectButton('Adicionar ação', stage === 4);
            await page.evaluate(() =>
              [...document.querySelectorAll('[role="tab"]')]
                .find((t) => t.textContent.trim() === 'Avaliações')
                .click(),
            );
            await expectButton(
              'Responder',
              role === 'gestor' && [3, 7].includes(stage),
            );
            await expectButton(
              'Selecionar realizada',
              role === 'gestor' && stage === 3,
            );
          }
          assert.ok(
            await page.evaluate(
              () => document.documentElement.scrollWidth <= innerWidth,
            ),
            `${role} / etapa ${stage}: sem transbordamento`,
          );
          checks++;
          if (width === 390 && role === 'colaborador' && stage === 6)
            await page.screenshot({
              path: path.join(output, 'pdi-perfil-colaborador.png'),
              fullPage: false,
            });
        }
      }
      role = 'superior';
      stage = 1;
      await go();
      await expectButton('Registrar decisão', true);
      await expectButton('Alterar prazo', false);
      assert.ok(
        !(await hasButton('Adicionar ação')) &&
          !(await hasButton('Cancelar processo')),
      );
      checks++;
    }
    role = 'gestor';
    stage = 9;
    closed = true;
    await go();
    await expectButton('Abrir replanejamento', true);
    await expectButton('Concluir sem solicitar promoção', false);
    role = 'td';
    await go();
    await expectButton('Alterar prazo', false);
    await expectButton('Cancelar processo', false);
    role = 'gestor';
    stage = 6;
    closed = false;
    await page.setViewport({ width: 1440, height: 1000 });
    await go();
    await page.evaluate(() =>
      [...document.querySelectorAll('button')]
        .find(
          (b) =>
            b.textContent.trim() === 'Registrar conversa de acompanhamento',
        )
        .click(),
    );
    await page.waitForSelector('[role="dialog"]');
    acessoRevogado = true;
    await page.waitForFunction(() =>
      document.body.innerText.includes('Seu acesso a este PDI foi atualizado'),
    );
    await page.waitForSelector('[role="dialog"]', { hidden: true });
    assert.ok(
      !(await page.$('[role="dialog"]')) &&
        !(await page.evaluate(() =>
          document.body.innerText.includes(
            'Justificativa privada de homologação',
          ),
        )),
      'Troca de gestor remove dados e fecha modal aberto',
    );
    checks++;
    assert.deepEqual(errors, [], 'Sem exceções React nos perfis');
    assert.deepEqual(
      mutations.filter((m) => /(^|\/)pdi(\/|$)/.test(m.pathname)),
      [],
      'Homologação visual sem envio de alterações no PDI; heartbeat também é simulado',
    );
    console.log(
      `PDI UI: ${checks} verificações de perfis/etapas e layouts desktop/celular aprovadas; APIs simuladas e nenhum envio real.`,
    );
  } finally {
    await browser.close();
  }
}
main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(() => server.close());
