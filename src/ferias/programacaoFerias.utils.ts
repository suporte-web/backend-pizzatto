import { BadRequestException } from '@nestjs/common';
import type { StatusPeriodoAquisitivoFerias } from '../../generated/prisma/enums';

const dia = (data: Date) =>
  Date.UTC(data.getUTCFullYear(), data.getUTCMonth(), data.getUTCDate());

export function validarInicioAposAquisicao(inicio: Date, fimAquisitivo: Date) {
  if (dia(inicio) <= dia(fimAquisitivo)) {
    throw new BadRequestException(
      'As férias devem iniciar somente após a conclusão do período aquisitivo.',
    );
  }
}

export function statusPeriodoSemProgramacao(
  periodo: {
    status: StatusPeriodoAquisitivoFerias;
    dataFimAquisitivo: Date;
    dataLimiteConcessivo: Date;
  },
  hoje = new Date(),
): StatusPeriodoAquisitivoFerias {
  if (
    ['AFASTADO', 'PERDIDO_AFASTAMENTO', 'SUBSTITUIDO', 'CONCLUIDO'].includes(
      periodo.status,
    )
  )
    return periodo.status;
  if (dia(hoje) <= dia(periodo.dataFimAquisitivo)) return 'EM_AQUISICAO';
  if (dia(hoje) > dia(periodo.dataLimiteConcessivo)) return 'VENCIDO';
  return 'DISPONIVEL';
}
