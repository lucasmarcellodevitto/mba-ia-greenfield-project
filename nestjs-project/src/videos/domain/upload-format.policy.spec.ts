import { UnsupportedFormatException } from '../exceptions/video.exceptions';
import { assertAcceptedFormat } from './upload-format.policy';

describe('assertAcceptedFormat', () => {
  it.each([
    ['clip.mp4', 'video/mp4'],
    ['clip.M4V', 'video/mp4'],
    ['clip.mov', 'video/quicktime'],
    ['clip.webm', 'video/webm'],
    ['Clip.MP4', 'VIDEO/MP4'],
  ])('accepts %s declared as %s', (filename, contentType) => {
    expect(() => assertAcceptedFormat(filename, contentType)).not.toThrow();
  });

  it.each([
    ['clip.mp4', 'video/hevc', 'HEVC-only content type'],
    ['clip.mp4', 'video/h265', 'HEVC-only content type'],
    ['clip.avi', 'video/x-msvideo', 'extension outside the allowlist'],
    ['clip.mov', 'video/mp4', 'extension and content type do not match'],
    ['clip', 'video/mp4', 'no extension'],
  ])('rejects %s declared as %s (%s)', (filename, contentType) => {
    expect(() => assertAcceptedFormat(filename, contentType)).toThrow(
      UnsupportedFormatException,
    );
  });

  it('reports UNSUPPORTED_FORMAT with HTTP 415', () => {
    let error: unknown;
    try {
      assertAcceptedFormat('clip.mov', 'video/mp4');
    } catch (e) {
      error = e;
    }

    expect(error).toMatchObject({
      errorCode: 'UNSUPPORTED_FORMAT',
      httpStatus: 415,
    });
  });
});
