import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { MAX_UPLOAD_SIZE_BYTES } from '../videos.constants';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class StartUploadDto {
  /** Original file name, with extension (e.g. `ferias.mp4`). */
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  filename: string;

  /** File size in bytes, up to 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_UPLOAD_SIZE_BYTES)
  size: number;

  /** Declared MIME type: `video/mp4`, `video/quicktime` or `video/webm`. */
  @IsString()
  @IsNotEmpty()
  content_type: string;

  /** Video title; defaults to the file name without its extension. */
  @IsOptional()
  @Transform(trim)
  @IsString()
  @MinLength(1)
  @MaxLength(255)
  title?: string;
}
