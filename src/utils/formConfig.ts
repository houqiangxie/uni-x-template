/**
 * 页面侧表单 API：config → configToSchema → wd-form :schema
 * 渲染展开见分包 com-form/formRender.ts
 */
import type { FormSchema } from '@wot-ui/x/components/wd-form/types'

export interface FormValidateContext {
  value: any
  model: Record<string, any>
  path: string
}

export interface V1FormRule {
  required?: boolean
  message?: string
  pattern?: RegExp
  min?: number
  max?: number
  validator?: (value: any) => boolean | string
  modelValidator?: (ctx: FormValidateContext) => boolean | string
}

export type V1FormRules = Record<string, V1FormRule[]>

export interface FormSchemaIssue { path: string; message: string }

export type FormFormValidator = (model: Record<string, any>) =>
  | boolean | string | FormSchemaIssue | FormSchemaIssue[] | null | undefined

/** 字段配置（其余 props 透传给控件） */
export interface FormConfigItem {
  prop?: string
  label?: string
  title?: string
  compType?: string
  required?: boolean
  hidden?: boolean
  disabled?: boolean
  placeholder?: string
  rules?: V1FormRule[]
  extendRules?: V1FormRule[]
  customValidators?: Array<(ctx: FormValidateContext) => boolean | string>
  validationType?: string
  multiple?: boolean
  limit?: number
  type?: string
  [key: string]: any
}

export interface ProcessFormConfigOptions {
  basePath?: string
  disabled?: boolean
}

export interface LoopFieldContext {
  item: Record<string, any>
  index: number
  model: Record<string, any>
}

export interface LoopFieldConfig {
  arrayPath: string
  fields: FormConfigItem[] | ((ctx: LoopFieldContext) => FormConfigItem[] | false | null | undefined)
  /** 循环项标题 & 校验错误前缀 */
  itemPrefix?: (ctx: LoopFieldContext) => string
  itemVisible?: (ctx: LoopFieldContext) => boolean
  options?: ProcessFormConfigOptions
}

export type FormConfigEntry = FormConfigItem | LoopFieldConfig

export type FormConfigSource =
  | FormConfigEntry[] | FormConfigEntry
  | MaybeRef<FormConfigEntry[] | FormConfigEntry>
  | (() => FormConfigEntry[] | FormConfigEntry)

export interface SchemaOptions {
  extraRules?: V1FormRules | MaybeRef<V1FormRules> | ((model: Record<string, any>) => V1FormRules)
  formValidators?: FormFormValidator | FormFormValidator[]
  options?: ProcessFormConfigOptions
}

/** 跨字段校验简写 → extendRules */
export function modelRules(
  ...validators: Array<(ctx: FormValidateContext) => boolean | string>
): V1FormRule[] {
  return validators.map(modelValidator => ({ modelValidator }))
}

/** 循环字段配置 */
export function loopField(config: LoopFieldConfig): LoopFieldConfig {
  return config
}

/** config → wot-ui FormSchema；loopField 写在 config 里即可，无需再传 loops */
export function configToSchema(...parts: Array<FormConfigSource | SchemaOptions>): FormSchema {
  const { configs, extraRules, formValidators, options } = parseParts(parts)

  const buildRules = (model: Record<string, any>) => {
    const { fieldRules, loops } = collectFromConfigs(configs, options)
    let rules = { ...fieldRules, ...resolveExtraRules(extraRules, model) }
    for (const loop of loops) Object.assign(rules, loopFieldToRules(loop, model))
    return rules
  }

  return {
    validate(model) {
      const base = rulesToSchema(buildRules(model)).validate(model)
      if (!formValidators.length) return base
      const append = () => runFormValidators(model, formValidators)
      return base instanceof Promise ? base.then(issues => [...issues, ...append()]) : [...base, ...append()]
    },
    isRequired(path) {
      const { fieldRules, loops } = collectFromConfigs(configs, options)
      if (fieldRules[path]?.some(r => r.required)) return true
      if (resolveExtraRules(extraRules, {})[path]?.some(r => r.required)) return true
      return loops.some(loop => isLoopFieldRequired(loop, path, {}))
    },
  }
}

// -----------------------------------------------------------------------------
// helpers
// -----------------------------------------------------------------------------

export function getByPath(obj: Record<string, any>, path: string) {
  return path.split('.').reduce<any>((cur, key) => cur?.[key], obj)
}

function isEmpty(value: any) {
  return value === '' || value === null || value === undefined || (Array.isArray(value) && !value.length)
}

export function isLoop(value: unknown): value is LoopFieldConfig {
  if (!value || typeof value !== 'object') return false
  const e = value as LoopFieldConfig & FormConfigItem
  if (e.compType && e.compType !== 'loop') return false
  return 'arrayPath' in e && 'fields' in e
    && (Array.isArray(e.fields) || typeof e.fields === 'function')
}

function isField(value: unknown): value is FormConfigItem {
  return !!value && typeof value === 'object' && !Array.isArray(value)
    && !isLoop(value)
    && ('prop' in value || 'compType' in value || 'label' in value || 'title' in value)
}

function isSchemaOptions(value: unknown): value is SchemaOptions {
  return !!value && typeof value === 'object' && !Array.isArray(value) && !isField(value) && !isLoop(value)
    && ('extraRules' in value || 'formValidators' in value || 'options' in value)
}

function parseParts(parts: Array<FormConfigSource | SchemaOptions>) {
  const configs: FormConfigSource[] = []
  let extraRules: SchemaOptions['extraRules']
  const formValidators: FormFormValidator[] = []
  let options: ProcessFormConfigOptions | undefined

  for (const part of parts) {
    if (isSchemaOptions(part)) {
      if (part.extraRules) extraRules = part.extraRules
      if (part.formValidators) {
        formValidators.push(...(Array.isArray(part.formValidators) ? part.formValidators : [part.formValidators]))
      }
      if (part.options) options = { ...options, ...part.options }
    }
    else {
      configs.push(part)
    }
  }

  return { configs, extraRules, formValidators, options }
}

function resolveEntries(source: FormConfigSource): FormConfigEntry[] {
  const raw = typeof source === 'function' ? source() : unref(source)
  return Array.isArray(raw) ? raw : [raw]
}

/** 从 config 拆出普通字段 rules + loopField */
function collectFromConfigs(sources: FormConfigSource[], options: ProcessFormConfigOptions = {}) {
  const fieldRules: V1FormRules = {}
  const loops: LoopFieldConfig[] = []

  for (const source of sources) {
    for (const entry of resolveEntries(source)) {
      if (isLoop(entry)) {
        loops.push(entry)
        continue
      }
      Object.assign(fieldRules, itemToRules(entry, options))
    }
  }

  return { fieldRules, loops }
}

function resolveExtraRules(
  extraRules: SchemaOptions['extraRules'],
  model: Record<string, any>,
): V1FormRules {
  if (!extraRules) return {}
  if (typeof extraRules === 'function') return extraRules(model) || {}
  return { ...unref(extraRules) }
}

// -----------------------------------------------------------------------------
// validation
// -----------------------------------------------------------------------------

function runRule(rule: V1FormRule, ctx: FormValidateContext) {
  const fn = rule.modelValidator || (rule.validator ? () => rule.validator!(ctx.value) : null)
  if (!fn) return null
  const result = fn(ctx)
  if (result === true) return null
  return typeof result === 'string' ? result : (rule.message || '校验失败')
}

function validateField(value: any, rules: V1FormRule[], path: string, model: Record<string, any>) {
  const ctx: FormValidateContext = { value, model, path }
  for (const rule of rules) {
    if (rule.required && isEmpty(value)) return rule.message || '必填'
    if (rule.pattern && !isEmpty(value) && !rule.pattern.test(String(value))) return rule.message || '格式错误'
    if (rule.min !== undefined && !isEmpty(value) && String(value).length < rule.min) return rule.message || `最少${rule.min}个字符`
    if (rule.max !== undefined && !isEmpty(value) && String(value).length > rule.max) return rule.message || `最多${rule.max}个字符`
    const msg = runRule(rule, ctx)
    if (msg) return msg
  }
  return null
}

function rulesToSchema(rules: V1FormRules): FormSchema {
  return {
    validate(model) {
      const issues: { path: Array<string | number>; message: string }[] = []
      for (const [path, fieldRules] of Object.entries(rules)) {
        const message = validateField(getByPath(model, path), fieldRules, path, model)
        if (message) issues.push({ path: path.split('.'), message })
      }
      return issues
    },
    isRequired(path) {
      return rules[path]?.some(r => r.required) ?? false
    },
  }
}

function normalizeFormValidatorResult(result: ReturnType<FormFormValidator>): FormSchemaIssue[] {
  if (result === true || result === false || result == null) return []
  if (typeof result === 'string') return [{ path: '', message: result }]
  return Array.isArray(result) ? result : [result]
}

function runFormValidators(model: Record<string, any>, validators: FormFormValidator[]) {
  const issues: { path: Array<string | number>; message: string }[] = []
  for (const validator of validators) {
    for (const issue of normalizeFormValidatorResult(validator(model))) {
      if (!issue.path) continue
      issues.push({ path: issue.path.split('.'), message: issue.message })
    }
  }
  return issues
}

// -----------------------------------------------------------------------------
// validationType + required
// -----------------------------------------------------------------------------

function arrayRequired(v: any) {
  return Array.isArray(v) && v.length > 0 && v.every(item => item != null && String(item).trim() !== '')
}

function idCardOk(value: any) {
  if (!value) return true
  if (!/^[1-9]\d{5}(18|19|20)\d{2}((0[1-9])|(1[0-2]))(([0-2][1-9])|10|20|30|31)\d{3}[0-9Xx]$/.test(value)) return false
  const factors = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  const codes = ['1', '0', 'X', '9', '8', '7', '6', '5', '4', '3', '2']
  let sum = 0
  for (let i = 0; i < 17; i++) sum += Number.parseInt(value[i]) * factors[i]
  return value[17].toUpperCase() === codes[sum % 11]
}

function bankCardOk(value: any) {
  if (!value) return true
  if (!/^\d{13,19}$/.test(value)) return false
  let sum = 0
  let even = false
  for (let i = value.length - 1; i >= 0; i--) {
    let d = Number.parseInt(value[i])
    if (even) {
      d *= 2
      if (d > 9) d -= 9
    }
    sum += d
    even = !even
  }
  return sum % 10 === 0
}

const PRESETS: Record<string, { label: string; message: string; test: (v: any) => boolean }> = {
  phone: { label: '手机号', message: '请输入正确的手机号码', test: v => !v || /^1[3-9]\d{9}$/.test(v) },
  idCard: { label: '身份证号', message: '请输入正确的身份证号码', test: idCardOk },
  email: { label: '邮箱', message: '请输入正确的邮箱地址', test: v => !v || /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(v) },
  tel: { label: '固定电话', message: '请输入正确的固定电话', test: v => !v || /^(\d{3,4}-?)?\d{7,8}$/.test(v) },
  number: { label: '数字', message: '请输入正确的数字', test: v => (v || v === 0) ? !Number.isNaN(Number(v)) : true },
  positiveInteger: {
    label: '正整数',
    message: '请输入正整数',
    test: v => !v && v !== 0 ? true : Number.isInteger(Number(v)) && Number(v) > 0,
  },
  nonNegative: {
    label: '非负数',
    message: '请输入非负数',
    test: v => !v && v !== 0 ? true : !Number.isNaN(Number(v)) && Number(v) >= 0,
  },
  creditCode: {
    label: '统一社会信用代码',
    message: '请输入正确的统一社会信用代码',
    test: v => !v || /^[0-9A-HJ-NPQRTUWXY]{2}\d{6}[0-9A-HJ-NPQRTUWXY]{10}$/.test(v),
  },
  bankCard: { label: '银行卡号', message: '请输入正确的银行卡号', test: bankCardOk },
}

function resolveValidationType(type: string): V1FormRule[] {
  const required = type.endsWith('Required')
  const preset = PRESETS[required ? type.slice(0, -8) : type]
  if (!preset) return []
  const rules: V1FormRule[] = []
  if (required) rules.push({ required: true, message: `请输入${preset.label}` })
  rules.push({ validator: preset.test, message: preset.message })
  return rules
}

const ARRAY_TYPES = new Set(['multi-input', 'matrix-input', 'checkbox'])

export function defaultPlaceholder(item: FormConfigItem) {
  const select = new Set(['select', 'radio', 'checkbox', 'date', 'tree', 'picker-date', 'switch', 'upload', 'chunk-upload'])
  const t = item.compType || ''
  const prefix = !select.has(t) ? '请输入' : (t === 'upload' || t === 'chunk-upload' ? '请上传' : '请选择')
  return prefix + ((item.label || item.title) || '').replace(/^\d+\./, '').trim()
}

function defaultRequiredValidator(item: FormConfigItem) {
  if (item.multiple || ARRAY_TYPES.has(item.compType || '')) return (v: any) => arrayRequired(v)

  switch (item.compType) {
    case 'sign': {
      const limit = item.limit ?? 1
      item.limit = limit
      return limit > 1
        ? (v: any) => arrayRequired(v)
        : (v: any) => (Array.isArray(v) ? arrayRequired(v) : !!v?.filePath)
    }
    case 'upload':
    case 'chunk-upload': {
      const limit = item.limit || 9
      item.limit = limit
      return limit > 1 ? (v: any) => arrayRequired(v) : (v: any) => v?.filePath
    }
    case 'select':
    case 'tree':
      return item.multiple ? (v: any) => arrayRequired(v) : null
    case 'date':
      return (item.type === 'daterange' || item.type === 'datetimerange') ? (v: any) => arrayRequired(v) : null
    default:
      return null
  }
}

function processItem(item: FormConfigItem, options: ProcessFormConfigOptions = {}): FormConfigItem {
  const { basePath = '', disabled = false } = options
  const next = { ...item }

  if (!next.prop && next.label) next.prop = next.label
  if (basePath && next.prop) next.prop = `${basePath}${next.prop.replace(/^(\d+\.)+/, '')}`

  if (!next.placeholder) {
    const off = item.disabled !== undefined ? item.disabled : disabled
    next.placeholder = off ? '' : defaultPlaceholder(next)
  }

  const hasRequired = (rules?: V1FormRule[]) => !!rules?.some(r => r.required)
  if (!next.rules?.length) {
    next.rules = next.required
      ? [{
          required: true,
          message: next.placeholder || defaultPlaceholder(next),
          validator: defaultRequiredValidator(next) || undefined,
        }]
      : []
  }
  else if (next.required && !hasRequired(next.rules)) {
    next.rules.unshift({ required: true, message: next.placeholder || defaultPlaceholder(next) })
  }

  if (next.extendRules?.length) next.rules = [...next.rules!, ...next.extendRules]
  if (next.customValidators?.length) next.rules = [...next.rules!, ...modelRules(...next.customValidators)]
  if (next.validationType) {
    next.rules = [
      ...next.rules!,
      ...resolveValidationType(next.validationType).filter(r => !(r.required && hasRequired(next.rules))),
    ]
  }

  return next
}

function itemToRules(item: FormConfigItem, options: ProcessFormConfigOptions = {}): V1FormRules {
  const processed = processItem(item, options)
  if (!processed.prop || processed.hidden || processed.compType?.startsWith('slot')) return {}
  if (!processed.rules?.length) return {}
  return { [processed.prop]: processed.rules }
}

// -----------------------------------------------------------------------------
// loop
// -----------------------------------------------------------------------------

export function loopCtx(model: Record<string, any>, arrayPath: string, index: number): LoopFieldContext | null {
  const list = getByPath(model, arrayPath)
  if (!Array.isArray(list) || !list[index]) return null
  return { item: list[index], index, model }
}

export function resolveLoopFields(config: LoopFieldConfig, ctx: LoopFieldContext): FormConfigItem[] {
  const raw = typeof config.fields === 'function' ? config.fields(ctx) : config.fields
  return raw ? raw.filter(f => !f.hidden) : []
}

function loopFieldToRules(config: LoopFieldConfig, model: Record<string, any>): V1FormRules {
  const rules: V1FormRules = {}
  const list = getByPath(model, config.arrayPath)
  if (!Array.isArray(list) || !list.length) return rules

  for (let index = 0; index < list.length; index++) {
    const ctx = loopCtx(model, config.arrayPath, index)
    if (!ctx || (config.itemVisible && !config.itemVisible(ctx))) continue

    const basePath = `${config.arrayPath}.${index}.`
    for (const field of resolveLoopFields(config, ctx)) {
      for (const [prop, fieldRules] of Object.entries(itemToRules(field, { ...config.options, basePath }))) {
        rules[prop] = fieldRules.map(rule => ({
          ...rule,
          message: rule.message && config.itemPrefix
            ? `${config.itemPrefix(ctx)}：${rule.message}`
            : rule.message,
        }))
      }
    }
  }
  return rules
}

function isLoopFieldRequired(loop: LoopFieldConfig, path: string, model: Record<string, any>) {
  const prefix = `${loop.arrayPath}.`
  if (!path.startsWith(prefix)) return false
  const segments = path.slice(prefix.length).split('.')
  const index = Number.parseInt(segments[0], 10)
  if (Number.isNaN(index)) return false
  const fieldProp = segments.slice(1).join('.')
  if (!fieldProp) return false

  const ctx = loopCtx(model, loop.arrayPath, index)
  if (!ctx || (loop.itemVisible && !loop.itemVisible(ctx))) return false
  return !!resolveLoopFields(loop, ctx).find(item => item.prop === fieldProp)?.required
}
