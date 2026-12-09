import dayjs from 'dayjs'
import { deepClone as clonePlain } from '@/utils/common'

export const ALL_ITEM_VALUE = '-9999'
export const ALL_ITEM = { label: '不限', value: ALL_ITEM_VALUE }

const RUNTIME_MENU_KEYS = ['value', 'isActived', 'isClick', 'isLoading', 'displayLabel', 'isHidden', 'syncDataFn']
const RUNTIME_OPTION_KEYS = ['checked', 'isActived']
const SLOT_OPTS = { showArrow: true }
const ARROW = { showArrow: true }

export const menuInitOpts = {
  cell: ARROW,
  click: {},
  sort: { showSort: true },
  filter: ARROW,
  picker: ARROW,
  daterange: { showQuick: true, showArrow: true },
  'com-select': { showArrow: true, showLabel: true },
  'com-tree': ARROW,
  'date-picker': ARROW,
  slider: ARROW,
  'input-range': ARROW,
  radio: { showArrow: true, showLabel: true },
  checkbox: ARROW,
  slot: SLOT_OPTS,
  slot1: SLOT_OPTS,
  slot2: SLOT_OPTS,
  slot3: SLOT_OPTS,
  slot4: SLOT_OPTS,
  slot5: SLOT_OPTS,
  search: { showSearch: true },
}

export const FIELD_POPUP_TYPES = ['com-select', 'com-tree', 'date-picker']
export const FIELD_INSTANT_CONFIRM_TYPES = [...FIELD_POPUP_TYPES, 'radio']
export const FIELD_MENU_TYPES = [...FIELD_INSTANT_CONFIRM_TYPES, 'slider', 'input-range', 'checkbox']

export const deepClone = clonePlain

export function isFieldMenuType(type) {
  return FIELD_MENU_TYPES.includes(type)
}
export function isFieldInstantConfirmType(type) {
  return FIELD_INSTANT_CONFIRM_TYPES.includes(type)
}
export function isFieldPopupType(type) {
  return FIELD_POPUP_TYPES.includes(type)
}
export function needsFieldFooter(type) {
  return isFieldMenuType(type) && !isFieldInstantConfirmType(type)
}
export function getComponentProps(item) {
  return item?.componentProps || item?.componentProp || {}
}
export function getPickerMode(item) {
  return getComponentProps(item).mode || item?.mode || 'column'
}
export function isAllValue(value) {
  return value === ALL_ITEM_VALUE || (Array.isArray(value) && value[0] === ALL_ITEM_VALUE)
}
export function isEmptyObject(obj) {
  return !obj || typeof obj !== 'object' || Array.isArray(obj) ? !obj : !Object.keys(obj).length
}
export function hasDaterangeValue(v) {
  return !!(v?.start && v?.end)
}
export function getEmptyDaterangeValue() {
  return { start: '', end: '' }
}
export function getFieldConfirmValue(fieldItem) {
  return deepClone(fieldItem?.value)
}

function omitKeys(obj, keys) {
  const next = { ...obj }
  keys.forEach(k => delete next[k])
  return next
}

function snap(list, mapFn) {
  return JSON.stringify((list || []).map(mapFn))
}

export function getMenuStructureSnapshot(menu) {
  return snap(menu, i => ({ prop: i.prop, type: i.type }))
}

export function getOptionsConfigSnapshot(options) {
  return snap(options, (item) => {
    const s = omitKeys(item, RUNTIME_OPTION_KEYS)
    if (s.children?.length)
      s.children = JSON.parse(getOptionsConfigSnapshot(s.children))
    return s
  })
}

export function getMenuConfigSnapshot(menu) {
  return snap(menu, (item) => {
    const s = omitKeys(item, RUNTIME_MENU_KEYS)
    if (s.options?.length)
      s.options = JSON.parse(getOptionsConfigSnapshot(s.options))
    return s
  })
}

export function getModelValuesSnapshot(modelValue) {
  return (!modelValue || typeof modelValue !== 'object') ? '{}' : JSON.stringify(modelValue)
}

export function isSameValue(a, b) {
  if (Object.is(a, b))
    return true
  if (a == null || b == null)
    return a === b
  if (typeof a === 'object' && typeof b === 'object')
    return JSON.stringify(a) === JSON.stringify(b)
  return false
}

export function getValueByKey(object, path, defaultVal) {
  const keys = Array.isArray(path)
    ? path
    : String(path).replace(/\[/g, '.').replace(/\]/g, '').split('.')
  return keys.reduce((o, k) => (o || {})[k], object) || defaultVal
}

export function checkDataField(options, fields) {
  if (!fields || !options?.length)
    return options
  for (const item of options) {
    item.label = item[fields.label || 'label'] || null
    item.value = item[fields.value || 'value'] || null
    item.suffix = item[fields.suffix || 'suffix'] || null
    item.children = item[fields.children || 'children'] || null
    if (item.children?.length)
      checkDataField(item.children, fields)
  }
  return options
}

export function getFilterEmptyValue(type) {
  if (type === 'checkbox' || type === 'date-picker')
    return []
  if (type === 'input-range')
    return ['', '']
  if (type === 'search')
    return ''
  return null
}

export function applyFilterItemValue(item, value) {
  if (item.type === 'input-range') {
    const arr = Array.isArray(value) ? [...value] : getFilterEmptyValue('input-range')
    item.value = arr.length < 2 ? [...arr, '', ''].slice(0, 2) : arr
  }
  else {
    item.value = value === undefined ? getFilterEmptyValue(item.type) : deepClone(value)
  }
  if (item.type === 'checkbox' && item.options?.length) {
    const selected = Array.isArray(item.value) ? item.value : []
    item.options.forEach(opt => opt.isActived = selected.includes(opt.value))
  }
}

function pickFilterValue(item, valueBag, defaultBag, mode) {
  if (mode === 'reset') {
    if (item.defaultValue !== undefined)
      return deepClone(item.defaultValue)
    if (Object.prototype.hasOwnProperty.call(defaultBag, item.prop))
      return deepClone(defaultBag[item.prop])
    return getFilterEmptyValue(item.type)
  }
  return Object.prototype.hasOwnProperty.call(valueBag, item.prop)
    ? deepClone(valueBag[item.prop])
    : getFilterEmptyValue(item.type)
}

export function resolveFilterValueMap(dropdownItem, mode = 'current') {
  const { options = [], value = {}, defaultValue = {} } = dropdownItem || {}
  const map = {}
  for (const item of options) {
    if (item?.prop)
      map[item.prop] = pickFilterValue(item, value, defaultValue, mode)
  }
  return map
}

export function createFilterList(dropdownItem, mode = 'current') {
  const options = dropdownItem?.options || []
  if (!options.length)
    return []
  const valueMap = resolveFilterValueMap(dropdownItem, mode)
  const list = deepClone(options)
  list.forEach(item => applyFilterItemValue(item, valueMap[item.prop] ?? getFilterEmptyValue(item.type)))
  return list
}

export function hasFilterValue(type, value) {
  if (value == null)
    return false
  if (type === 'search')
    return true
  if (type === 'date-picker')
    return Array.isArray(value) ? value.length > 0 : !!value
  if (type === 'checkbox')
    return Array.isArray(value) && value.length > 0
  if (type === 'input-range')
    return Array.isArray(value) && value.some(v => v != null && v !== '')
  if (value === '')
    return false
  return typeof value === 'number' || typeof value === 'boolean' || !!value
}

export function createStandaloneFieldItem(dropdownItem, mode = 'current') {
  const item = {
    title: dropdownItem?.title,
    type: dropdownItem?.type,
    prop: dropdownItem?.prop,
    options: deepClone(dropdownItem?.options || []),
    componentProps: getComponentProps(dropdownItem),
    hidden: false,
    value: undefined,
  }
  const fieldValue = mode === 'reset'
    ? (dropdownItem?.defaultValue !== undefined ? deepClone(dropdownItem.defaultValue) : getFilterEmptyValue(item.type))
    : (dropdownItem?.value !== undefined ? deepClone(dropdownItem.value) : getFilterEmptyValue(item.type))
  applyFilterItemValue(item, fieldValue)
  return item
}

export function createCellOptions(options, selectedValue) {
  return deepClone(options || []).map(item => ({ ...item, checked: item.value === selectedValue }))
}

export function createPickerState(options, selectedValues) {
  const list = deepClone(options || [])
  const viewCol = []
  const viewRow = []
  if (!list.length)
    return { viewCol, viewRow }
  if (!selectedValues?.length)
    return { viewCol: ['tmpValue'], viewRow: [list] }

  const walk = (selected, opts) => {
    for (const node of opts) {
      if (!selected.includes(node.value))
        continue
      node.checked = true
      viewCol.push(node.value)
      viewRow.push(opts)
      if (node.children?.length)
        walk(selected, node.children)
      break
    }
  }
  walk(selectedValues, list)
  return { viewCol, viewRow }
}

export function createDrillPickerState(options, selectedValues) {
  const rootList = deepClone(options || [])
  const stack = []
  let currentList = rootList
  if (!selectedValues?.length)
    return { stack, currentList, rootList }

  for (let i = 0; i < selectedValues.length; i++) {
    const node = currentList.find(k => k.value === selectedValues[i])
    if (!node)
      break
    currentList.forEach(k => k.checked = false)
    node.checked = true
    const goDeeper = i < selectedValues.length - 1 || node.children?.length
    if (!goDeeper)
      break
    stack.push(node)
    currentList = deepClone(node.children || [])
    if (i === selectedValues.length - 1)
      currentList.forEach(k => k.checked = false)
  }
  return { stack, currentList, rootList }
}

export function resolveDaterangeValue(dropdownItem, mode = 'current') {
  const raw = mode === 'reset' ? dropdownItem?.defaultValue : dropdownItem?.value
  return {
    start: raw?.start || '',
    end: raw?.end || '',
  }
}

export function createDaterangeState(dropdownItem, mode = 'current') {
  return { daterange: resolveDaterangeValue(dropdownItem, mode), datetag: '' }
}

export function buildFilterResult(list) {
  const obj = {}
  for (const item of list || []) {
    if (item.hidden || !hasFilterValue(item.type, item.value))
      continue
    obj[item.prop] = item.value
    if (item.type === 'input-range') {
      obj[`${item.prop}Start`] = item.value[0] ?? null
      obj[`${item.prop}End`] = item.value[1] ?? null
    }
  }
  return obj
}

export function ensureAllOption(options, showAll) {
  if (showAll && options?.length && !options.some(k => k.value === ALL_ITEM_VALUE))
    options.unshift({ ...ALL_ITEM })
  return options
}

export function computeMenuActived(item) {
  if (item.value === undefined)
    return false
  switch (item.type) {
    case 'cell':
      return item.options?.some(k => k.value === item.value) ?? false
    case 'click':
      return item.value === true
    case 'sort':
      return item.value === 'asc' || item.value === 'desc'
    case 'filter':
      return Array.isArray(item.options)
        ? item.options.some(o => !o.hidden && hasFilterValue(o.type, item.value?.[o.prop]))
        : !isEmptyObject(item.value)
    case 'picker':
      return !!item.value?.length
    case 'daterange':
      return hasDaterangeValue(item.value)
    case 'slot':
    case 'slot1':
    case 'slot2':
    case 'slot3':
    case 'slot4':
    case 'slot5':
      return !!item.value
    default:
      return hasFilterValue(item.type, item.value)
  }
}

export function formatDatePickerDisplayLabel(value) {
  if (value == null || value === '')
    return ''
  return Array.isArray(value) ? value.filter(v => v != null && v !== '').join(' - ') : String(value)
}

export function updateMenuDisplayLabel(item) {
  if (!item.showLabel) {
    item.displayLabel = item.title
    return
  }
  if (item.type === 'date-picker') {
    item.displayLabel = formatDatePickerDisplayLabel(item.value) || item.title
    return
  }
  if (item.options?.length && item.value != null && item.value !== '') {
    const matched = item.options.find(opt => opt.value === item.value)
    item.displayLabel = matched?.label || matched?.text || item.title
    return
  }
  item.displayLabel = item.title
}

const fmt = d => dayjs(d).format('YYYY-MM-DD')
const mondayOf = (d) => {
  const day = d.day()
  return d.subtract(day === 0 ? 6 : day - 1, 'day')
}

/** 快捷日期范围：'-7'本周 '-14'上周 '-30'本月 '-60'上月 正数近N天 */
export function getRangeDate(v) {
  const now = dayjs()
  if (v === '-1') {
    const d = fmt(now.subtract(1, 'day'))
    return { start: d, end: d }
  }
  if (v === '-7')
    return { start: fmt(mondayOf(now)), end: fmt(now.add(1, 'day')) }
  if (v === '-14') {
    const end = mondayOf(now).subtract(1, 'day')
    return { start: fmt(end.subtract(6, 'day')), end: fmt(end) }
  }
  if (v === '-30')
    return { start: fmt(now.startOf('month')), end: fmt(now.add(1, 'day')) }
  if (v === '-60') {
    const last = now.subtract(1, 'month')
    return { start: fmt(last.startOf('month')), end: fmt(last.endOf('month')) }
  }
  if (Number(v) > 0) {
    const n = Number.parseInt(String(v))
    return { start: fmt(now.subtract(n, 'day')), end: fmt(now.subtract(1, 'day')) }
  }
  return { start: '', end: '' }
}
