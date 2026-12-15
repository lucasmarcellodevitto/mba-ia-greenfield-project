const errorName = (error: unknown): string | undefined =>
  typeof error === 'object' && error !== null && 'name' in error
    ? String((error as { name: unknown }).name)
    : undefined;

export const isS3Error = (error: unknown, ...names: string[]): boolean => {
  const name = errorName(error);
  return name !== undefined && names.includes(name);
};
