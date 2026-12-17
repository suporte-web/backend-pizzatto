import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
export class ConfiguracaoAssinaturaDto {
  @IsUUID() signatarioDPId: string;
  @IsEmail() @MaxLength(254) criadorEmail: string;
}
export class DocumentoAssinaturaDto {
  @IsUUID() parcelaId: string;
  @IsOptional() @IsUUID() signatarioDPId?: string;
  @IsOptional() @IsString() @MaxLength(1000) justificativaAtraso?: string;
  @IsOptional()
  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  substituir?: boolean;
  @IsOptional() @IsString() @MaxLength(1000) motivoSubstituicao?: string;
}
export class MotivoAssinaturaDto {
  @IsString() @MaxLength(1000) motivo: string;
}
export class ConciliarAssinaturaDto {
  @IsInt() @Min(1) externoId: number;
}
