import { Injectable } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { STDERR_TAIL_CHARS } from './media.constants';
import { FfmpegExecutionError, type FfmpegBinary } from './media.errors';

export interface FfmpegOutput {
  stdout: string;
  stderr: string;
}

/** Runs `ffprobe`/`ffmpeg` without a shell; kills the process on timeout. */
@Injectable()
export class FfmpegRunner {
  run(
    binary: FfmpegBinary,
    args: string[],
    timeoutMs: number,
  ): Promise<FfmpegOutput> {
    return new Promise((resolve, reject) => {
      const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const stdout: Buffer[] = [];
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGKILL');
      }, timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk));
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString()).slice(-STDERR_TAIL_CHARS);
      });

      child.on('error', (error) => {
        clearTimeout(timer);
        reject(
          new FfmpegExecutionError(binary, null, error.message, false, {
            cause: error,
          }),
        );
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        const tail = stderr.trim();
        if (timedOut || code !== 0) {
          reject(new FfmpegExecutionError(binary, code, tail, timedOut));
          return;
        }
        resolve({ stdout: Buffer.concat(stdout).toString(), stderr: tail });
      });
    });
  }
}
