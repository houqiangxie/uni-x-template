export type SelectValue = string | number | Array<string | number> | null | undefined

export type SelectRow = Record<string, string | number | boolean | undefined>

export type SelectModelValue = string | number | Array<string | number> | undefined

export function isSameSelectValue(
  a: SelectValue,
  b: SelectValue,
  multiple: boolean,
): boolean {
  if (multiple) {
    const arrA = Array.isArray(a) ? a : []
    const arrB = Array.isArray(b) ? b : []
    if (arrA.length !== arrB.length)
      return false
    const setB = new Set(arrB.map(v => String(v)))
    return arrA.every(v => setB.has(String(v)))
  }
  if (a == null && b == null)
    return true
  return String(a) === String(b)
}

export function hasSelectValue(value: SelectValue, multiple: boolean): boolean {
  if (multiple)
    return Array.isArray(value) && value.length > 0
  return value === 0 || value === '0' || (value != null && value !== '')
}

export function normalizeSelectValue(
  val: SelectValue,
  multiple: boolean,
): string | number | Array<string | number> {
  if (multiple)
    return Array.isArray(val) ? val : []
  if (val === undefined || val === null)
    return ''
  return val as string | number
}

export function getSelectValueList(
  value: string | number | Array<string | number>,
): Array<string | number> {
  if (Array.isArray(value))
    return value
  if (value === '' || value == null)
    return []
  return [value]
}

export function buildSelectValueSet(
  value: string | number | Array<string | number>,
): Set<string> {
  return new Set(getSelectValueList(value).map(v => String(v)))
}

export function selectValueIncludes(
  value: string | number | Array<string | number>,
  key: string | number,
): boolean {
  return buildSelectValueSet(value).has(String(key))
}

export function mergeUniqueRowsByKey(
  base: SelectRow[],
  extra: SelectRow[],
  valueKey: string,
): SelectRow[] {
  const keySet = new Set(base.map(item => String(item[valueKey])))
  const uniqueExtra = extra.filter(row => !keySet.has(String(row[valueKey])))
  return uniqueExtra.length ? [...uniqueExtra, ...base] : base
}

export function prependMissingRows(
  target: SelectRow[],
  source: SelectRow[],
  valueKey: string,
): SelectRow[] {
  if (!source.length)
    return target

  const keySet = new Set(target.map(item => String(item[valueKey])))
  const missing = source.filter(row => !keySet.has(String(row[valueKey])))
  return missing.length ? [...missing, ...target] : target
}

export function filterExcludeIds(
  list: SelectRow[],
  excludeIds: Array<string | number>,
  valueKey: string,
): SelectRow[] {
  if (!excludeIds.length)
    return list
  const excludeSet = new Set(excludeIds.map(id => String(id)))
  return list.filter(row => !excludeSet.has(String(row[valueKey])))
}
