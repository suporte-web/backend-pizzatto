export const STATUS_FERIAS_CONFIRMADAS = [
  'APROVADO',
  'DOCUMENTO_DISPONIVEL',
  'DOCUMENTO_ASSINADO',
  'EM_FERIAS',
  'FERIAS_RETIRADAS',
] as const;

export function emailFerias(valor: string | null | undefined) {
  const email = valor?.trim().toLowerCase();
  return email && /^[^\s<>@,;]+@[^\s<>@,;]+\.[^\s<>@,;]+$/.test(email)
    ? email
    : null;
}

export function mesFerias(agora: Date) {
  const partes = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(agora);
  const ano = Number(partes.find((p) => p.type === 'year')!.value);
  const mes = Number(partes.find((p) => p.type === 'month')!.value);
  return {
    chave: `${ano}-${String(mes).padStart(2, '0')}`,
    inicio: new Date(Date.UTC(ano, mes - 1, 1)),
    fim: new Date(Date.UTC(ano, mes, 1)),
    nome: new Intl.DateTimeFormat('pt-BR', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(ano, mes - 1, 1))),
  };
}

const escapar = (valor: unknown) =>
  String(valor ?? '').replace(
    /[&<>"']/g,
    (c) =>
      ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[
        c
      ]!,
  );
export interface LinhaFeriasEmail {
  colaborador: string;
  filial: string | null;
  gestor: string | null;
  inicio: Date;
  fim: Date;
  retorno: Date;
  dias: number;
  status: string;
}
export function mensagemFerias(
  titulo: string,
  introducao: string,
  linhas: LinhaFeriasEmail[],
) {
  const data = (d: Date) =>
    new Intl.DateTimeFormat('pt-BR', { timeZone: 'UTC' }).format(d);
  const status = (s: string) =>
    s === 'AGUARDANDO_APROVACAO'
      ? 'Pendente de aprovação'
      : s === 'APROVADO_PARCIALMENTE'
        ? 'Aguardando aprovação do superior'
        : s === 'ABONO_PENDENTE'
          ? 'Abono pendente de aprovação'
          : s.replace(/_/g, ' ');
  const titulos = [
    'Colaborador',
    'Filial',
    'Gestor',
    'Início',
    'Fim',
    'Retorno',
    'Dias',
    'Situação',
  ];
  const valores = linhas.map((l) => [
    l.colaborador,
    l.filial ?? '',
    l.gestor ?? '',
    data(l.inicio),
    data(l.fim),
    data(l.retorno),
    String(l.dias),
    status(l.status),
  ]);
  const tabela = valores.length
    ? `<div style="overflow-x:auto"><table cellpadding="10" cellspacing="0" style="border-collapse:collapse;width:100%;font-size:13px"><thead><tr>${titulos.map((t) => `<th align="left" style="background:#edf1f5">${t}</th>`).join('')}</tr></thead><tbody>${valores.map((v) => `<tr>${v.map((c) => `<td style="border-bottom:1px solid #e2e8f0">${escapar(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : '<p>Nenhum período de férias nesta relação.</p>';
  return {
    assunto: titulo,
    texto: `${titulo}\n\n${introducao}\n\n${titulos.join(' | ')}\n${valores.map((v) => v.join(' | ')).join('\n') || 'Nenhum período de férias nesta relação.'}`,
    html: `<div style="background:#f2f5f8;padding:24px;font-family:Arial,sans-serif;color:#233b50"><div style="max-width:1100px;margin:auto;background:white;border-radius:12px;overflow:hidden"><div style="background:#233b50;color:white;padding:24px"><span style="font-size:12px">INTRANET PIZZATTOLOG</span><h1 style="font-size:23px;margin-bottom:0">${escapar(titulo)}</h1></div><div style="padding:24px"><p>${escapar(introducao)}</p>${tabela}<p style="font-size:12px;color:#64748b;margin-top:24px">Consulte os detalhes na Intranet, em Férias.</p></div></div></div>`,
  };
}
