import { buildAttachmentDisposition } from './content-disposition';

/** The two names a client may read from the header. */
function namesOf(header: string): { fallback: string; encoded: string } {
  const match = /filename="([^"]*)"; filename\*=UTF-8''(.*)$/.exec(header);
  if (!match) throw new Error(`unexpected header: ${header}`);
  return { fallback: match[1], encoded: decodeURIComponent(match[2]) };
}

describe('buildAttachmentDisposition', () => {
  it('keeps an ASCII name as is', () => {
    expect(buildAttachmentDisposition('clip.mp4', 'video/mp4')).toBe(
      `attachment; filename="clip.mp4"; filename*=UTF-8''clip.mp4`,
    );
  });

  it('uses an ASCII fallback and the encoded UTF-8 name for accents', () => {
    expect(buildAttachmentDisposition('vídeo final.mp4', 'video/mp4')).toBe(
      `attachment; filename="v_deo final.mp4"; filename*=UTF-8''v%C3%ADdeo%20final.mp4`,
    );
  });

  it('replaces an emoji by a single underscore in the fallback', () => {
    const header = buildAttachmentDisposition(
      'férias 🎉.mov',
      'video/quicktime',
    );

    expect(namesOf(header)).toEqual({
      fallback: 'f_rias _.mov',
      encoded: 'férias 🎉.mov',
    });
  });

  it("escapes ', (, ) and * in filename*", () => {
    expect(buildAttachmentDisposition("it's (a)*.mp4", 'video/mp4')).toContain(
      `filename*=UTF-8''it%27s%20%28a%29%2A.mp4`,
    );
  });

  it.each(['../../x.mp4', '..\\..\\x.mp4', '/var/tmp/x.mp4'])(
    'drops the path prefix of %s',
    (filename) => {
      expect(
        namesOf(buildAttachmentDisposition(filename, 'video/mp4')),
      ).toEqual({
        fallback: 'x.mp4',
        encoded: 'x.mp4',
      });
    },
  );

  it('removes quotes and control characters', () => {
    const header = buildAttachmentDisposition(
      '../../etc/passwd"\n\u0000\u007f.mp4',
      'video/mp4',
    );

    // eslint-disable-next-line no-control-regex
    expect(header).not.toMatch(/[/\\\u0000-\u001f\u007f]/);
    expect(namesOf(header)).toEqual({
      fallback: 'passwd.mp4',
      encoded: 'passwd.mp4',
    });
  });

  it('trims spaces and dots at both ends', () => {
    expect(
      namesOf(buildAttachmentDisposition(' ..clip.mp4. ', 'video/mp4')),
    ).toEqual({ fallback: 'clip.mp4', encoded: 'clip.mp4' });
  });

  it.each([
    ['', 'video/mp4', 'video.mp4'],
    ['"../', 'video/quicktime', 'video.mov'],
    ['...', 'video/webm', 'video.webm'],
  ])(
    'uses video + extension when %j sanitizes to nothing',
    (filename, type, expected) => {
      expect(namesOf(buildAttachmentDisposition(filename, type)).fallback).toBe(
        expected,
      );
    },
  );
});
