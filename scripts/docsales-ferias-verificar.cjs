// Verifica o fluxo em PostgreSQL local, com DocSales simulada e ROLLBACK obrigatório.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
require('dotenv').config({ quiet: true });
const { PDFDocument } = require('pdf-lib');
const { PrismaService } = require('../dist/src/prisma/prisma.service.js');
const { DocSalesService } = require('../dist/src/docsales/docsales.service.js');
const { DocSalesError } = require('../dist/src/docsales/docsales.client.js');
const { AssinaturasArquivosService } = require('../dist/src/docsales/assinaturas-arquivos.service.js');
const { FeriasAssinaturasService } = require('../dist/src/ferias/feriasAssinaturas.service.js');
const { bloquearAssinaturasFerias } = require('../dist/src/ferias/feriasAssinaturas-bloqueio.js');
const files = [];
const rollback = new Error('ROLLBACK_HOMOLOGACAO');
async function main() {
  const url = new URL(process.env.DATABASE_URL);
  if (!process.argv.includes('--development') || !['localhost', '127.0.0.1'].includes(url.hostname) || url.pathname !== '/sistema_interno')
    throw Error('Este teste exige --development e banco local sistema_interno.');
  global.fetch = async () => { throw Error('HTTP real proibido neste teste.'); };
  const prisma = new PrismaService();
  let completed = false;
  const prefix = 'homologacao-assinatura-' + randomUUID().slice(0, 8);
  try {
    await prisma.$transaction(async tx => {
      // As consultas de fila ficam limitadas à transação isolada, com apenas fixtures deste teste.
      const proxy = new Proxy(tx, { get(target, key) {
        if (key === '$transaction') return work => work(tx);
        if (key === 'assinaturaDocumento' || key === 'assinaturaOperacao') return new Proxy(target[key], { get(model, method) {
          if (method === 'findMany') return (args = {}) => model.findMany({ ...args, where: { AND: [args.where || {}, { [key === 'assinaturaDocumento' ? 'id' : 'documentoId']: { in: files } }] } });
          return model[method];
        } });
        return target[key];
      } });
      const remote = new Map(); let created = 0; let downloads = 0; let uncertain = false; let cancelarFalha = false;
      const fake = {
        usuarios: async () => [{ id: 1, name: 'Criador ficticio', email: 'criador@example.com', active: true }],
        criar: async (_email, payload) => {
          created++;
          const value = { id: 900000000 + created, code: payload.code, status: 'sent', signing_order: true,
            signers: payload.signers.map((s, i) => ({ id: randomUUID(), name: s.name, email: s.email, signing_order: i + 1, status: 'waiting', approved_at: null, url_to_sign: 'https://web.docsales.com/approval/ficticio' })),
            approval: { pdf_url: 'https://web.docsales.com/ficticio.pdf', storage: { status: 'available' } }, pdf: payload.pdf };
          remote.set(value.id, value);
          if (uncertain) throw new DocSalesError('Timeout simulado', true);
          return structuredClone(value);
        },
        consultar: async id => { assert.ok(remote.has(id)); return structuredClone(remote.get(id)); },
        cancelar: async id => { if (cancelarFalha) throw Error('Falha de cancelamento simulada'); remote.get(id).status = 'cancelled'; },
        reenviar: async () => {},
        baixarPdf: async () => { downloads++; const pdf = await PDFDocument.create(); pdf.addPage().drawText('TESTE SIMULADO - SEM ASSINATURAS REAIS'); return Buffer.from(await pdf.save()); },
      };
      const arquivos = new AssinaturasArquivosService();
      const service = new DocSalesService(proxy, fake, arquivos);
      const ferias = new FeriasAssinaturasService(proxy, service, fake, arquivos); ferias.onModuleInit();
      // A fila do teste é limitada aos UUIDs das fixtures. Não processa documentos operacionais.
      const createUser = (name, email) => tx.usuarioChat.create({ data: { adObjectGuid: randomUUID(), usuario: `${prefix}-${name}`, nome: `TESTE ${name}`, email, ativo: true } });
      const dp = await createUser('dp', 'dp@example.com'), titular = await createUser('colaborador', 'colab@example.com'), outro = await createUser('outro', 'outro@example.com');
      const asUser = (value, roles = []) => ({ sam: value.usuario, name: value.nome, adObjectGuid: value.adObjectGuid, roles });
      const dev = asUser(dp, ['DESENVOLVIMENTO']), colab = asUser(titular), terceiro = asUser(outro);
      await ferias.salvarConfiguracao({ signatarioDPId: dp.id, criadorEmail: 'criador@example.com' }, dev);
      const periodo = await tx.periodoAquisitivoFerias.create({ data: { usuarioId: titular.id, anoVigencia: 2098, dataInicioAquisitivo: new Date('2098-01-01'), dataFimAquisitivo: new Date('2098-12-31'), dataLimiteConcessivo: new Date('2100-12-31'), status: 'PROGRAMADO' } });
      const solicitacao = await tx.solicitacaoFerias.create({ data: { periodoAquisitivoId: periodo.id, modalidade: 'DIAS_30', quantidadeDiasFerias: 30, status: 'APROVADO' } });
      const createParcela = async ordem => {
        const start = new Date(); start.setUTCHours(0, 0, 0, 0); start.setUTCDate(start.getUTCDate() + 5);
        const fim = new Date(+start + 29 * 86400000);
        return tx.parcelaFerias.create({ data: { solicitacaoId: solicitacao.id, ordem, quantidadeDias: 30, dataInicio: start, dataFim: fim, dataRetorno: new Date(+fim + 86400000), status: 'APROVADO' } });
      };
      const original = await PDFDocument.create(); original.addPage([900, 1200]); original.addPage([500, 700]);
      const file = { mimetype: 'application/pdf', originalname: 'teste.pdf', buffer: Buffer.from(await original.save()) };
      const criarDocumento = async (parcelaId, extra = {}) => {
        const result = await ferias.disponibilizar({ parcelaId, justificativaAtraso: 'Teste de envio excepcional fora do prazo.', ...extra }, file, dev, 'TESTE');
        files.push(result.assinaturaId); return result.assinaturaId;
      };
      const p = await createParcela(1);
      await assert.rejects(ferias.disponibilizar({ parcelaId: p.id }, file, dev, 'TESTE'), /justificativa/);
      const id = await criarDocumento(p.id);
      let doc = await service.carregar(id);
      assert.equal(doc.enviadoForaPrazo, true); assert.ok(doc.diasAtrasoEnvio >= 1);
      const prepared = await PDFDocument.load(await arquivos.ler(id, 'preparado'));
      assert.equal(prepared.getPageCount(), 3); assert.deepEqual(prepared.getPage(0).getSize(), { width: 900, height: 1200 });
      await service.processar(); await service.processar(); assert.equal(created, 1, 'Não deve duplicar criação.');
      doc = await service.carregar(id); assert.equal(doc.status, 'AGUARDANDO_ASSINATURA_DP');
      await assert.rejects(service.acesso(id, colab), /bloqueada/);
      await assert.rejects(service.acesso(id, terceiro), /signatário/);
      assert.ok((await service.acesso(id, dev)).url.startsWith('https://web.docsales.com/approval/'));
      const r = remote.get(doc.externoId); r.signers[0].status = 'approved'; r.signers[0].approved_at = new Date().toISOString();
      await service.atualizar(id, colab);
      assert.equal((await service.carregar(id)).status, 'AGUARDANDO_ASSINATURA_COLABORADOR');
      assert.equal((await tx.parcelaFerias.findUnique({ where: { id: p.id } })).status, 'DOCUMENTO_DISPONIVEL');
      assert.ok((await service.acesso(id, colab)).url);
      assert.equal(downloads, 0, 'Não deve baixar PDF parcial como definitivo.');
      r.signers[1].status = 'approved'; r.signers[1].approved_at = new Date(Date.now() + 1000).toISOString(); r.status = 'approved';
      await service.atualizar(id, colab); await service.atualizar(id, colab);
      doc = await service.carregar(id);
      assert.equal(doc.status, 'ASSINADO'); assert.ok(doc.finalHash); assert.ok(doc.documentoFinalId);
      assert.equal(downloads, 1); assert.equal((await tx.parcelaFerias.findUnique({ where: { id: p.id } })).status, 'DOCUMENTO_ASSINADO');
      assert.equal(await tx.documentoFerias.count({ where: { parcelaId: p.id, tipoDocumento: 'AVISO_FERIAS_ASSINADO' } }), 1);
      assert.equal(doc.concluidoForaPrazo, true);
      const replacement = await criarDocumento(p.id, { substituir: true, motivoSubstituicao: 'PDF corrigido para teste.' });
      assert.equal((await service.carregar(id)).ativo, false); assert.equal((await service.carregar(id)).status, 'ASSINADO');
      await assert.rejects(service.acesso(id, colab), /indisponível/);
      await service.processar();
      await service.cancelar(replacement, 'Cancelamento simulado pelo DP.', dev);
      await assert.rejects(service.acesso(replacement, dev), /indisponível/);
      await service.processar(); assert.equal((await service.carregar(replacement)).status, 'CANCELADO');
      const p2 = await createParcela(2); const uncertainId = await criarDocumento(p2.id); uncertain = true;
      await service.processar(); const attempts = created; await service.processar(); assert.equal(created, attempts, 'Timeout não pode gerar novo envio automático.');
      assert.equal((await service.carregar(uncertainId)).status, 'INCERTO');
      await assert.rejects(criarDocumento(p2.id, { substituir: true, motivoSubstituicao: 'Teste de trava de substituicao.' }), /Concilie/);
      const remoteId = 900000000 + created;
      await service.conciliar(uncertainId, remoteId, dev); assert.equal((await service.carregar(uncertainId)).externoId, remoteId);
      await bloquearAssinaturasFerias(tx, [p2.id], 'Férias canceladas no teste.', dp.usuario);
      await assert.rejects(service.acesso(uncertainId, colab), /indisponível/);
      assert.equal((await tx.assinaturaOperacao.findUnique({ where: { chave: `${uncertainId}:CANCELAR` } })).status, 'PENDENTE');
      uncertain = false; cancelarFalha = true;
      const afterCancel = await criarDocumento(p2.id, { substituir: true, motivoSubstituicao: 'Teste aguardando cancelamento anterior.' });
      const beforeCancel = created;
      await service.processar();
      assert.equal(created, beforeCancel, 'Nova versão deve aguardar a confirmação do cancelamento anterior.');
      assert.equal((await service.carregar(afterCancel)).status, 'PENDENTE_ENVIO');
      cancelarFalha = false;
      await tx.assinaturaOperacao.updateMany({ where: { status: 'PENDENTE', documentoId: { in: files } }, data: { tentarApos: new Date() } });
      await service.processar();
      assert.equal(created, beforeCancel + 1);
      await assert.rejects(ferias.arquivo(doc.documentoFinalId, terceiro), /permissão/);
      assert.ok((await ferias.arquivo(doc.documentoFinalId, colab)).bytes.length > 5);
      completed = true;
      throw rollback;
    }, { timeout: 120000, maxWait: 10000 });
  } catch (error) { if (error !== rollback) throw error; }
  finally {
    await prisma.$disconnect();
    const base = path.resolve('.private/assinaturas');
    for (const id of files) {
      const target = path.resolve(base, id);
      if (path.dirname(target) !== base || !/^[0-9a-f-]{36}$/i.test(id)) throw Error('Diretório de teste inesperado.');
      await fs.rm(target, { recursive: true, force: true });
    }
  }
  assert.ok(completed);
  console.log('OK: criação única, sequência, PDF final, prazo/exceção, acesso privado, substituição, cancelamento, timeout e conciliação. Transação revertida; nenhum e-mail real enviado.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
