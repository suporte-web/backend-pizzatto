// Homologação isolada. Não altera Férias, banco de dados ou webhook.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '..');
require('dotenv').config({ path: path.join(root, '.env'), quiet: true });
require('ts-node').register({ transpileOnly: true });
const { DocSalesClient } = require('../src/docsales/docsales.client.ts');
const { conferirSequencia } = require('../src/docsales/docsales-sequencia.ts');
const dir = path.join(root, '.private', 'docsales-sequencial');
const statePath = path.join(dir, 'estado.json');
const configPath = path.join(dir, 'participantes.json');
const pdfPath = path.join(dir, 'piloto-sequencial.pdf');
const escape = text => String(text).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const save = (filename, data) => {
  const target = path.join(dir, filename);
  const temp = target + '.tmp';
  fs.writeFileSync(temp, JSON.stringify(data, null, 2), { mode: 0o600 });
  fs.renameSync(temp, target);
};
function config() {
  const value = JSON.parse(fs.readFileSync(configPath, 'utf8'));
  if (!value.creatorEmail || !Array.isArray(value.signers) || value.signers.length !== 2)
    throw new Error('Configurar criador e dois signatários em participantes.json.');
  for (const email of [value.creatorEmail, ...value.signers.map(s => s.email)])
    if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new Error('E-mail de participante inválido.');
  if (value.signers.some(s => typeof s.name !== 'string' || !s.name.trim())) throw new Error('Nome de participante inválido.');
  if (new Set(value.signers.map(s => s.email.trim().toLowerCase())).size !== 2) throw new Error('O piloto exige dois signatários distintos.');
  return value;
}
async function preparar() {
  if (fs.existsSync(statePath)) throw new Error('Piloto já preparado. Não sobrescrever o estado; use consultar ou enviar.');
  const participants = config();
  const code = 'FERIAS-SEQUENCIAL-POC-' + crypto.randomUUID().slice(0, 8).toUpperCase();
  const content = [1, 2, 3].map(n => `<section><header>INTRANET PIZZATTOLOG <span>HOMOLOGAÇÃO</span></header>
    <p class="eyebrow">${escape(code)} · Conteúdo ${n}/3</p><h1>Documento fictício<br>de teste de assinatura</h1>
    <div class="notice">SEM EFEITO TRABALHISTA OU CONTRATUAL</div>
    <p>Este arquivo serve exclusivamente para validar a integração DocSales com a Intranet. Não é aviso de férias, contrato, autorização ou concessão de benefício.</p>
    <h2>Verificação do conteúdo</h2><p>Esta página simula um documento extenso. Todas as informações devem permanecer legíveis, sem redução para acomodar assinaturas.</p>
    <p>As assinaturas ficarão somente na página final, depois das três páginas de conteúdo. Nenhuma assinatura será feita automaticamente pela integração.</p>
    <h2>Sequência do piloto</h2><ol><li>Primeiro, assina o participante que representa o DP.</li><li>Depois, assina o participante que representa o colaborador.</li><li>A Intranet consulta o estado de ambos e recupera o PDF definitivo.</li></ol>
    <footer>Página ${n} de 4 · Teste fictício · Não usar em processos reais</footer></section>`).join('');
  const html = `<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Piloto DocSales</title><style>
    @page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font:12pt Arial,sans-serif;color:#272727}section{width:210mm;height:297mm;padding:20mm;position:relative;page-break-after:always}section:last-child{page-break-after:auto}header{font-weight:bold;border-bottom:3px solid #ef7624;padding-bottom:5mm}header span{float:right;font-size:9pt;color:#a13f00}.eyebrow{font-size:9pt;color:#666;margin-top:10mm}h1{font-size:26pt;line-height:1.2;margin:8mm 0}h2{font-size:15pt;margin-top:10mm}p,li{line-height:1.65}li{margin-bottom:3mm}.notice{padding:5mm;background:#fff2e6;color:#8b3700;font-size:10pt;font-weight:bold}footer{position:absolute;bottom:14mm;left:20mm;font-size:9pt;color:#666}.slot{position:absolute;left:20mm;right:20mm;height:55mm;border:1px dashed #aaa;padding:5mm}.slot small{display:block;color:#666;margin-top:2mm}.dp{top:115mm}.collab{top:190mm}
    </style><body>${content}<section><header>INTRANET PIZZATTOLOG <span>HOMOLOGAÇÃO</span></header>
    <p class="eyebrow">${escape(code)} · Após todo o conteúdo</p><h1>Assinaturas eletrônicas</h1>
    <p>Os participantes assinam somente este documento fictício para testar a sequência. As páginas anteriores foram preservadas.</p>
    <div class="slot dp"><strong>1 · Departamento Pessoal</strong><small>${escape(participants.signers[0].name)}</small></div>
    <div class="slot collab"><strong>2 · Colaborador</strong><small>${escape(participants.signers[1].name)}</small></div>
    <footer>Página 4 de 4 · Teste fictício · Não usar em processos reais</footer></section></body></html>`;
  fs.writeFileSync(path.join(dir, 'piloto-sequencial.html'), html);
  const browser = await require('puppeteer').launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'load' });
    await page.pdf({ path: pdfPath, format: 'A4', printBackground: true, preferCSSPageSize: true });
  } finally { await browser.close(); }
  save('estado.json', { stage: 'PREPARADO', code, preparedAt: new Date().toISOString(),
    pdfSha256: hash(fs.readFileSync(pdfPath)), participantsSha256: hash(fs.readFileSync(configPath)) });
  console.log('PDF fictício preparado com quatro páginas. Nenhum convite enviado.');
}
async function enviar() {
  if (!process.argv.includes('--confirmar-convites')) throw new Error('O envio exige --confirmar-convites e autorização dos destinatários.');
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const participants = config();
  const repetirValidacao = process.argv.includes('--repetir-validacao') &&
    state.stage === 'REJEITADO_VALIDACAO' && state.lastHttpStatus === 422 && (state.tentativas || 1) < 5;
  if (!repetirValidacao && (state.stage !== 'PREPARADO' || fs.existsSync(path.join(dir, 'envio.lock'))))
    throw new Error('Já houve uma tentativa de envio. Conferir na DocSales antes de repetir.');
  const pdf = fs.readFileSync(pdfPath);
  if (hash(pdf) !== state.pdfSha256 || hash(fs.readFileSync(configPath)) !== state.participantsSha256)
    throw new Error('PDF ou participantes alterados após a preparação.');
  const client = new DocSalesClient();
  const users = await client.usuarios();
  const creator = users.filter(u => u.email?.trim().toLowerCase() === participants.creatorEmail.trim().toLowerCase());
  if (creator.length !== 1 || creator[0].active === false) throw new Error('Criador não confirmado como usuário da conta DocSales.');
  // Exclusão mútua persistente antes da única operação que pode enviar convites.
  fs.writeFileSync(path.join(dir, repetirValidacao ? `validacao-${(state.tentativas || 1) + 1}.lock` : 'envio.lock'), state.code, { flag: 'wx', mode: 0o600 });
  state.tentativas = (state.tentativas || 0) + 1;
  state.stage = 'ENVIANDO'; state.attemptedAt = new Date().toISOString(); save('estado.json', state);
  try {
    const document = await client.criar(participants.creatorEmail, {
      pdf: pdf.toString('base64'), code: state.code,
      description: 'TESTE FICTÍCIO — Férias — duas assinaturas sequenciais — sem efeito contratual',
      // Expiração técnica do documento fictício, sem relação com prazo de férias.
      expiration_date: new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10),
      language: 'pt-BR', legislation: 'bra', signature_method: 'signature_upload',
      sign_initial: false, signing_order: true,
      signers: participants.signers.map((s, i) => ({ role: 'part', name: s.name.trim(), email: s.email.trim(),
        signing_order: i + 1, delivery_method: { email: true, whatsapp: false },
        signature_positions: { '3': [{ x_percentage: 12, y_percentage: i === 0 ? 45 : 70, signature_size: 'medium' }] },
      })),
    });
    save('resposta-criacao.json', document);
    state.stage = 'CRIADO'; state.documentId = document.id; save('estado.json', state);
    console.log('Documento fictício criado. ID:', document.id);
    await consultar();
  } catch (error) {
    // Se a consulta posterior falhou, preservar o ID confirmado para conciliação.
    if (!state.documentId) {
      state.stage = error.status === 422 ? 'REJEITADO_VALIDACAO' : 'CONFERIR_ENVIO';
      state.lastHttpStatus = error.status;
      if (error.validacao) save('validacao422.json', { detalhe: error.validacao });
      save('estado.json', state);
    }
    throw error;
  }
}
async function consultar() {
  const state = JSON.parse(fs.readFileSync(statePath, 'utf8'));
  const participants = config();
  if (!state.documentId) throw new Error('Não existe ID confirmado. Conferir o envio no provedor.');
  if (hash(fs.readFileSync(configPath)) !== state.participantsSha256) throw new Error('Participantes foram alterados.');
  const client = new DocSalesClient();
  const document = await client.consultar(state.documentId);
  save('ultima-consulta.json', document);
  if (document.code !== state.code) throw new Error('Código do documento difere do piloto.');
  const result = { checkedAt: new Date().toISOString(), documentId: document.id,
    status: document.status, sequenciaConfirmadaNaResposta: false,
    signers: document.signers.map(s => ({ order: s.signing_order, status: s.status, approvedAt: s.approved_at })),
    bloqueioAntecipadoHomologado: false, download: false };
  // Os links ficam apenas nos arquivos privados. Nunca são impressos ou acessados pelo agente.
  const progress = conferirSequencia(document, participants.signers.map(s => s.email));
  result.sequenciaConfirmadaNaResposta = true;
  if (progress.prontoParaDownload) {
    const pdf = await client.baixarPdf(document.approval.pdf_url);
    fs.writeFileSync(path.join(dir, 'piloto-sequencial-assinado.pdf'), pdf);
    result.download = true;
    result.pdfSha256 = hash(pdf);
    result.differsFromOriginal = result.pdfSha256 !== state.pdfSha256;
  }
  save('evidencia.json', result);
  console.log(JSON.stringify(result, null, 2));
  if (!progress.dpAssinou) console.log('Aguardando assinatura pessoal do primeiro signatário (DP).');
  else if (!progress.colaboradorAssinou) console.log('DP confirmado. Aguardando assinatura pessoal do segundo signatário.');
  console.log('Ordem na resposta não comprova bloqueio antecipado: validar com os participantes.');
}
async function main() {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const command = process.argv[2];
  if (command === 'preparar') return preparar();
  if (command === 'enviar') return enviar();
  if (command === 'consultar') return consultar();
  throw new Error('Uso: node scripts/docsales-piloto-sequencial.cjs preparar|enviar --confirmar-convites|consultar');
}
main().catch(error => {
  // Nunca expor erro bruto de HTTP, credenciais, URLs individuais ou payload.
  console.error(error instanceof Error && !/https?:|Bearer|token=/i.test(error.message)
    ? error.message : 'Não foi possível concluir o piloto. Conferir os arquivos privados e o provedor.');
  process.exitCode = 1;
});
