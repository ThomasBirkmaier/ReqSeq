/** A value that the types give as optional and that is there, by what the parser gives or was checked before. */
export const known = <T>(value: T | null | undefined): T => value as T;
