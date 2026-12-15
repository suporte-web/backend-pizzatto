import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { MensagemEmail } from '../email/email.service';

export const LOGO_FERIADOS_CID = 'pizzattolog-logo-feriados';

export interface FeriadoNotificavel {
  id: string;
  nome: string;
  dataFeriado: Date;
  tipoFeriado: string;
  recorrente: boolean;
  filiais: string[];
}

// Compatibilidade com os códigos Prisma usados no backend-pizzatto.
const nomesFiliais: Record<string, string> = {
  CEP_Port_o: 'CEP Portão',
  Cama_ari: 'Camaçari',
  S_o_Gon_alo_dos_Campos: 'São Gonçalo dos Campos',
};
export const filialChave = (filial: string) =>
  (nomesFiliais[filial] || filial)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');

export const emailValido = (email: unknown): email is string =>
  typeof email === 'string' &&
  email.length <= 254 &&
  /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email);

export function dataSaoPaulo(agora: Date) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(agora);
  const valor = (tipo: string) =>
    Number(partes.find((p) => p.type === tipo)!.value);
  return new Date(Date.UTC(valor('year'), valor('month') - 1, valor('day')));
}

export function ocorrencia(
  feriado: FeriadoNotificavel,
  ano: number,
): Date | null {
  const original = feriado.dataFeriado;
  if (!feriado.recorrente)
    return original.getUTCFullYear() === ano ? original : null;
  const data = new Date(
    Date.UTC(ano, original.getUTCMonth(), original.getUTCDate()),
  );
  return data.getUTCMonth() === original.getUTCMonth() ? data : null;
}

export function ehDiaUtil(
  data: Date,
  filiais: string[],
  calendario: FeriadoNotificavel[],
) {
  if ([0, 6].includes(data.getUTCDay())) return false;
  const filiaisAlvo = new Set(filiais.map(filialChave));
  return !calendario.some((f) => {
    if (f.tipoFeriado === 'PONTO_FACULTATIVO') return false;
    if (
      f.tipoFeriado !== 'NACIONAL' &&
      !f.filiais.some((filial) => filiaisAlvo.has(filialChave(filial)))
    )
      return false;
    return ocorrencia(f, data.getUTCFullYear())?.getTime() === data.getTime();
  });
}

function diasUteisAntes(
  data: Date,
  filiais: string[],
  calendario: FeriadoNotificavel[],
  quantidade: number,
) {
  const dataEnvio = new Date(data);
  let dias = 0;
  while (dias < quantidade) {
    dataEnvio.setUTCDate(dataEnvio.getUTCDate() - 1);
    if (ehDiaUtil(dataEnvio, filiais, calendario)) dias++;
  }
  return dataEnvio;
}

export function tresDiasUteisAntes(
  data: Date,
  filiais: string[],
  calendario: FeriadoNotificavel[],
) {
  return diasUteisAntes(data, filiais, calendario, 3);
}

export function estaNaJanelaDeNotificacao(
  data: Date,
  hoje: Date,
  filiais: string[],
  calendario: FeriadoNotificavel[],
) {
  if (hoje >= data || !ehDiaUtil(hoje, filiais, calendario)) return false;
  const inicio = diasUteisAntes(data, filiais, calendario, 3);
  const fim = diasUteisAntes(data, filiais, calendario, 1);
  return hoje >= inicio && hoje <= fim;
}

const escapar = (valor: string) =>
  valor.replace(
    /[&<>"']/g,
    (c) =>
      ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
      })[c]!,
  );

export function montarMensagem(
  feriado: FeriadoNotificavel,
  data: Date,
  emailGrh?: string,
): MensagemEmail {
  const costeira = feriado.filiais.some((f) => filialChave(f) === 'costeira');
  if (costeira && !emailValido(emailGrh))
    throw new Error(
      'Configure FERIADOS_EMAIL_GRH com o endereço completo do GRH.',
    );
  const tipos: Record<string, string> = {
    NACIONAL: 'feriado nacional',
    ESTADUAL: 'feriado estadual',
    MUNICIPAL: 'feriado municipal',
    EMPRESA: 'feriado da empresa',
    PONTO_FACULTATIVO: 'ponto facultativo',
  };
  const dataLonga = data.toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const texto = [
    'Prezados,',
    `Informamos que o dia ${dataLonga} será ${tipos[feriado.tipoFeriado] || 'feriado'}, em homenagem ao ${feriado.nome}.`,
    'Diante disso, ficará a critério de cada gestor definir e alinhar a escala de trabalho de sua equipe.',
    'Ressaltamos que, nessa data, não haverá fornecimento de refeições.',
    ...(costeira
      ? [
          `Solicitamos que as escalas de trabalho presencial da equipe da Filial Costeira sejam encaminhadas para o e-mail ${emailGrh}, para que possamos providenciar o reembolso do crédito correspondente no cartão Alelo.`,
        ]
      : []),
  ].join('\n\n');
  const diaSemana = data.toLocaleDateString('pt-BR', {
    timeZone: 'UTC',
    weekday: 'long',
  });
  const html = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Comunicado de feriado</title>
</head>
<body style="margin:0;padding:0;background-color:#f5f3f1;font-family:Arial,Helvetica,sans-serif;color:#343434;">
  <div style="display:none;max-height:0;overflow:hidden;mso-hide:all;">${escapar(feriado.nome)} em ${escapar(dataLonga)}. Confira as orientações para sua equipe.</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#f5f3f1;">
    <tr><td align="center" style="padding:28px 12px;">
      <!--[if mso]><table role="presentation" width="640" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:640px;background-color:#ffffff;border:1px solid #e7e2dd;border-radius:16px;overflow:hidden;">
        <tr><td align="center" bgcolor="#ffffff" style="padding:14px 28px;background-color:#ffffff;border-top:5px solid #FF4D00;">
          <img src="cid:${LOGO_FERIADOS_CID}" width="248" height="139" alt="Pizzattolog" border="0" style="display:block;width:248px;max-width:100%;height:auto;border:0;" />
        </td></tr>
        <tr><td style="padding:28px 28px 24px;background-color:#242424;border-bottom:4px solid #FF4D00;">
          <p style="margin:0 0 16px;color:#ffab80;font-size:11px;line-height:16px;letter-spacing:2px;font-weight:bold;">PIZZATTOLOG &nbsp; / &nbsp; DEPARTAMENTO PESSOAL</p>
          <h1 style="margin:0;color:#ffffff;font-size:26px;line-height:34px;font-weight:bold;">Comunicado de feriado</h1>
          <p style="margin:8px 0 0;color:#e5e5e5;font-size:14px;line-height:22px;">Informações para o planejamento da sua equipe</p>
        </td></tr>
        <tr><td style="padding:28px 28px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fff5ef;border:1px solid #ffd3bd;border-radius:12px;">
            <tr><td style="padding:22px;">
              <p style="margin:0 0 10px;color:#a93600;font-size:11px;line-height:16px;font-weight:bold;letter-spacing:1.4px;text-transform:uppercase;">${tipos[feriado.tipoFeriado] || 'feriado'}</p>
              <h2 style="margin:0 0 8px;color:#242424;font-size:23px;line-height:30px;overflow-wrap:anywhere;">${escapar(feriado.nome)}</h2>
              <p style="margin:0;color:#953000;font-size:17px;line-height:26px;"><strong>${escapar(dataLonga)}</strong></p>
              <p style="margin:4px 0 0;color:#a93600;font-size:13px;line-height:20px;text-transform:capitalize;">${escapar(diaSemana)}</p>
            </td></tr>
          </table>
        </td></tr>
        <tr><td style="padding:26px 28px 0;font-size:14px;line-height:24px;">
          <p style="margin:0 0 14px;color:#242424;font-weight:bold;">Prezados,</p>
          <p style="margin:0;">Informamos que o dia <strong>${escapar(dataLonga)}</strong> será ${tipos[feriado.tipoFeriado] || 'feriado'}, em homenagem ao <strong>${escapar(feriado.nome)}</strong>.</p>
        </td></tr>
        <tr><td style="padding:24px 28px 0;">
          <p style="margin:0 0 8px;color:#242424;font-size:15px;line-height:22px;font-weight:bold;">Escalas de trabalho</p>
          <p style="margin:0;color:#4b4b4b;font-size:14px;line-height:24px;">Diante disso, ficará a critério de cada gestor definir e alinhar a escala de trabalho de sua equipe.</p>
        </td></tr>
        <tr><td style="padding:24px 28px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#fff3f4;border:1px solid #f4c9cf;border-left:4px solid #E3062B;border-radius:8px;">
            <tr><td style="padding:18px 20px;">
              <p style="margin:0 0 6px;color:#b20725;font-size:12px;line-height:18px;font-weight:bold;letter-spacing:0.8px;text-transform:uppercase;">Atenção às refeições</p>
              <p style="margin:0;color:#5c2933;font-size:14px;line-height:23px;">Ressaltamos que, nessa data, <strong>não haverá fornecimento de refeições</strong>.</p>
            </td></tr>
          </table>
        </td></tr>
        ${
          costeira
            ? `<tr><td style="padding:24px 28px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background-color:#faf9f7;border:1px solid #e7e2dd;border-radius:10px;">
            <tr><td style="padding:20px;">
              <p style="margin:0 0 10px;color:#242424;font-size:15px;line-height:22px;font-weight:bold;">Filial Costeira · Reembolso Alelo</p>
              <p style="margin:0;color:#4b4b4b;font-size:14px;line-height:24px;">Solicitamos que as escalas de trabalho presencial da equipe da Filial Costeira sejam encaminhadas para o e-mail <a href="mailto:${escapar(emailGrh!)}" style="color:#a93600;text-decoration:underline;overflow-wrap:anywhere;">${escapar(emailGrh!)}</a>, para que possamos providenciar o reembolso do crédito correspondente no cartão Alelo.</p>
            </td></tr>
          </table>
        </td></tr>`
            : ''
        }
        <tr><td style="padding:28px;">
          <p style="margin:0;color:#66615d;font-size:13px;line-height:22px;">Atenciosamente,<br /><strong style="color:#242424;">Departamento Pessoal</strong></p>
        </td></tr>
        <tr><td style="padding:16px 28px;background-color:#faf9f7;border-top:1px solid #e7e2dd;">
          <p style="margin:0;color:#66615d;font-size:11px;line-height:18px;">Intranet Pizzattolog &nbsp; · &nbsp; Comunicação interna</p>
        </td></tr>
      </table>
      <!--[if mso]></td></tr></table><![endif]-->
    </td></tr>
  </table>
</body>
</html>`;
  return {
    assunto: `Comunicado de feriado — ${feriado.nome} — ${data.toLocaleDateString('pt-BR', { timeZone: 'UTC' })}`,
    texto,
    html,
    anexos: [
      {
        filename: 'pizzattolog-logo.png',
        content: readFileSync(join(__dirname, '../imgs/PizzattoLog_logo.png')),
        contentType: 'image/png',
        contentDisposition: 'inline',
        cid: LOGO_FERIADOS_CID,
      },
    ],
  };
}
