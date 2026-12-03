# 动态表单组件使用说明

基于 `wot-ui`：`config` → `configToSchema` → `wd-form :schema` + `com-form :config`

- 校验：主包 `src/utils/formConfig.ts`（`configToSchema` / `loopField` / `modelRules`）
- 渲染展开：分包 `com-form/formRender.ts`

## 快速对照

| 场景 | 写法 |
|------|------|
| 必填 / 手机号等 | `required: true` / `validationType: 'phone'` |
| 单字段多条规则 | `extendRules: [{ validator, message }, ...]` |
| 跨字段 | `customValidators: [({ value, model }) => ...]` |
| 跨字段简写 | `extendRules: modelRules(...)` |
| 条件 / slot rules | `configToSchema(config, { extraRules: model => ({...}) })` |
| 表单级校验 | `configToSchema(config, { formValidators: [...] })` |
| 循环列表 | config 里写 `loopField(...)`，再 `configToSchema(..., membersConfig)` |
| 多个 com-form | `configToSchema(blockA, blockB, ...)` |

## 基本用法

```vue
<script setup>
import { configToSchema } from '@/utils/formConfig'
import { useForm } from '@/composables/useForm'

const formModel = reactive({ name: '', phone: '' })

const formConfig = [
  { prop: 'name', label: '姓名', compType: 'input', required: true },
  { prop: 'phone', label: '手机号', compType: 'input', required: true, validationType: 'phone' },
]

const schema = computed(() => configToSchema(formConfig))
const { scrollTop, formRef, validate } = useForm()
</script>

<template>
  <scroll-view class="container" scroll-y :scroll-top="scrollTop" scroll-with-animation>
    <wd-form ref="formRef" :model="formModel" :schema="schema" layout="horizontal" title-width="auto">
      <com-form :config="formConfig" :form="formModel" embedded />
    </wd-form>
    <wd-button type="primary" block @click="async () => await validate() && console.log(formModel)">
      提交
    </wd-button>
  </scroll-view>
</template>
```

> `scroll-view` 需 `:scroll-top="scrollTop"` 且 `class="container"`，校验失败才会滚到首个错误字段。

## 校验示例

### required + validationType

```javascript
{ prop: 'phone', label: '手机号', compType: 'input', required: true, validationType: 'phone' }
```

### extendRules / customValidators / modelRules

```javascript
{
  prop: 'password',
  label: '密码',
  compType: 'input',
  required: true,
  extendRules: [
    { min: 6, message: '密码至少6位' },
    { validator: v => !v || /[A-Z]/.test(v), message: '须包含大写字母' },
  ],
},
{
  prop: 'confirmPassword',
  label: '确认密码',
  compType: 'input',
  required: true,
  customValidators: [
    ({ value, model }) => value === model.password || '两次密码不一致',
  ],
},
{
  prop: 'endDate',
  label: '结束日期',
  compType: 'input',
  required: true,
  extendRules: modelRules(
    ({ value, model }) => !value || !model.startDate || value >= model.startDate || '不能早于开始日期',
  ),
}
```

### extraRules / formValidators

```javascript
const schema = computed(() => configToSchema(formConfig, {
  extraRules: (model) => ({
    ...(model.serviceMode === 'offline'
      ? { address: [{ required: true, message: '线下服务请输入地址' }] }
      : {}),
  }),
  formValidators: [
    (model) => {
      if (model.startTime && model.endTime && model.endTime < model.startTime)
        return { path: 'endTime', message: '结束时间不能早于开始时间' }
      return true
    },
  ],
}))
```

slot 字段不进自动 rules，需用 `extraRules` 补，并手写 `wd-form-item`。

### loopField（config 与 schema 共用一份）

```javascript
const membersFormConfig = computed(() => [
  loopField({
    arrayPath: 'members',
    itemPrefix: ({ index }) => `第${index + 1}位成员`,
    fields: [
      { prop: 'name', label: '姓名', compType: 'input', required: true },
      { prop: 'phone', label: '电话', compType: 'input', required: true, validationType: 'phone' },
    ],
  }),
])

// loopField 写在 config 里即可，无需再传 loops
const schema = computed(() => configToSchema(baseConfig, () => membersFormConfig.value))
```

```vue
<com-form :config="membersFormConfig" :form="formModel" embedded>
  <template #loop-head="{ loopIndex, title }">
    <text>{{ title }}</text>
    <wd-button size="small" type="danger" variant="plain" @click="removeMember(loopIndex)">删除</wd-button>
  </template>
</com-form>
```

## 配置项

| 属性 | 说明 |
|------|------|
| prop / label / compType | 字段名、标签、组件类型 |
| required | 必填 |
| placeholder | 不传则按类型自动生成 |
| validationType | 见下方快捷校验 |
| extendRules / customValidators | 扩展 / 跨字段校验 |

### compType

`input` `textarea` `select` `radio` `checkbox` `switch` `number` `date` `picker-date` `upload` `chunk-upload` `tree` `sign` `slot1`~`slot5`

```vue
<com-form :config="[{ prop: 'extra', label: '扩展', compType: 'slot1' }]" :form="formModel">
  <template #slot1="{ item }"><!-- 自定义 --></template>
</com-form>
```

### validationType

`phone` `idCard` `email` `tel` `number` `positiveInteger` `nonNegative` `creditCode` `bankCard`  
加 `Required` 后缀可同时生成必填（如 `phoneRequired`）。

## com-form Props

| 属性 | 默认 | 说明 |
|------|------|------|
| config | `[]` | 字段配置（可含 `loopField`） |
| form | `{}` | 表单 model |
| disabled | `false` | 本块强制禁用 |
| vertical | `false` | 垂直布局 |
| embedded | `false` | 嵌入 wd-form 时去外边距 |
| border | `true` | 边框 |
| titleWidth | `auto` | 标题宽度 |
| basePath | `''` | 嵌套路径前缀 |

## 注意事项

1. 校验挂在 `wd-form :schema`，`com-form` 只渲染
2. `useForm` 失败滚动需 `scroll-view` + `:scroll-top`
3. 多个块：`configToSchema(blockA, blockB, membersConfig)`
4. `loopField` 只需在 config 写一次，传给 `com-form` 和 `configToSchema` 即可
