/**
 * com-form 渲染专用（分包）：将 config（含 loopField）展开为可渲染行。
 * 页面侧 schema / rules 请用主包 @/utils/formConfig。
 */
import {
  defaultPlaceholder,
  getByPath,
  isLoop,
  loopCtx,
  resolveLoopFields,
  type FormConfigEntry,
  type FormConfigItem,
  type LoopFieldConfig,
  type LoopFieldContext,
  type ProcessFormConfigOptions,
} from '@/utils/formConfig'

export interface FormRenderRow {
  key: string
  kind: 'field' | 'loop-header'
  item?: FormConfigItem
  fieldIndex: number
  arrayItem?: Record<string, any>
  loopConfig?: LoopFieldConfig
  loopIndex?: number
  loopContext?: LoopFieldContext
  title?: string
}

/** 渲染态处理：prop / key / placeholder / bordered / uuid（不生成 rules） */
function processFormItemForRender(item: FormConfigItem, options: ProcessFormConfigOptions = {}): FormConfigItem {
  const { basePath = '', disabled = false } = options
  const next = { ...item }

  if (!next.prop && next.label) next.prop = next.label
  if (basePath && next.prop)
    next.prop = `${basePath}${next.prop.replace(/^(\d+\.)+/, '')}`
  if (!next.key && next.prop)
    next.key = next.prop.split('.').at(-1) as string
  if (!next.uuid)
    next.uuid = `${next.prop || next.label || 'field'}_${Date.now()}_${Math.random()}`
  if (!next.placeholder) {
    const off = item.disabled !== undefined ? item.disabled : disabled
    next.placeholder = off ? '' : defaultPlaceholder(next)
  }
  if (next.bordered === undefined && ['input', 'textarea'].includes(next.compType || ''))
    next.bordered = true

  return next
}

function pushField(
  rows: FormRenderRow[],
  item: FormConfigItem,
  fieldIndex: number,
  extra: Partial<FormRenderRow> = {},
) {
  rows.push({
    key: item.uuid || item.prop || `field_${fieldIndex}`,
    kind: 'field',
    item,
    fieldIndex,
    ...extra,
  })
}

/** 将 config（含 loopField）展开为 com-form 可渲染的行列表 */
export function buildFormRenderRows(
  config: FormConfigEntry[],
  model: Record<string, any>,
  options: ProcessFormConfigOptions = {},
): FormRenderRow[] {
  const rows: FormRenderRow[] = []
  let fieldIndex = 0

  for (const entry of config) {
    if (isLoop(entry)) {
      const list = getByPath(model, entry.arrayPath)
      if (!Array.isArray(list) || !list.length) continue

      for (let loopIndex = 0; loopIndex < list.length; loopIndex++) {
        const ctx = loopCtx(model, entry.arrayPath, loopIndex)
        if (!ctx || (entry.itemVisible && !entry.itemVisible(ctx))) continue

        rows.push({
          key: `${entry.arrayPath}_${loopIndex}_header`,
          kind: 'loop-header',
          fieldIndex,
          arrayItem: ctx.item,
          loopConfig: entry,
          loopIndex,
          loopContext: ctx,
          title: entry.itemPrefix?.(ctx)?.replace(/：$/, '') ?? `第${loopIndex + 1}项`,
        })

        const basePath = `${entry.arrayPath}.${loopIndex}.`
        const loopExtra = {
          arrayItem: ctx.item,
          loopConfig: entry,
          loopIndex,
          loopContext: ctx,
        }
        for (const field of resolveLoopFields(entry, ctx)) {
          const item = processFormItemForRender(field, { ...entry.options, ...options, basePath })
          if (item.hidden) continue
          pushField(rows, item, fieldIndex, loopExtra)
          fieldIndex++
        }
      }
      continue
    }

    const item = processFormItemForRender(entry as FormConfigItem, options)
    if (item.hidden) continue
    pushField(rows, item, fieldIndex)
    fieldIndex++
  }

  return rows
}
