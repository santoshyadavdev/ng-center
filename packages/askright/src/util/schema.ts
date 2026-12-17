import * as v from 'valibot';

/**
 * Rejects arrays before `schema` runs. valibot's `object`, `looseObject` and `record` accept `[]` (zod didn't), so a
 * schema whose keys are all optional would take an array as an empty object. `{}` still passes.
 */
export const notArray = <S extends v.GenericSchema>(schema: S) =>
  v.pipe(v.custom<unknown>((x) => !Array.isArray(x), 'must be an object, not an array'), schema);
