import { resolveTitle } from './video-title';

describe('resolveTitle', () => {
  it('uses the informed title, trimmed', () => {
    expect(resolveTitle('  Minha viagem  ', 'clip.mp4')).toBe('Minha viagem');
  });

  it('defaults to the filename without its extension', () => {
    expect(resolveTitle(undefined, 'clip.mp4')).toBe('clip');
  });

  it('removes only the last extension of a name with several dots', () => {
    expect(resolveTitle(undefined, 'Minhas férias.2026.mp4')).toBe(
      'Minhas férias.2026',
    );
  });

  it('keeps the whole filename when removing the extension leaves nothing', () => {
    expect(resolveTitle(undefined, '.mp4')).toBe('.mp4');
  });

  it('falls back to the filename when the title is only spaces', () => {
    expect(resolveTitle('   ', 'clip.mp4')).toBe('clip');
  });
});
