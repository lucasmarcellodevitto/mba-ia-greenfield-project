import { generatePublicId, isPublicId } from './public-id';

describe('generatePublicId', () => {
  it('produces 11 base64url characters', () => {
    const ids = Array.from({ length: 50 }, generatePublicId);

    for (const id of ids) {
      expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    }
  });

  it('produces distinct values', () => {
    const ids = new Set(Array.from({ length: 50 }, generatePublicId));

    expect(ids.size).toBe(50);
  });
});

describe('isPublicId', () => {
  it('accepts a generated id', () => {
    expect(isPublicId(generatePublicId())).toBe(true);
  });

  it('accepts - and _', () => {
    expect(isPublicId('ab-cd_EF012')).toBe(true);
  });

  it.each([
    ['10 characters', 'abcdefghij'],
    ['12 characters', 'abcdefghijkl'],
    ['a +', 'abcde+ghijk'],
    ['a /', 'abcde/ghijk'],
    ['a uuid', '3f1c2b9e-6a1d-4c7e-9f00-1b2c3d4e5f60'],
  ])('rejects %s', (_label, value) => {
    expect(isPublicId(value)).toBe(false);
  });
});
