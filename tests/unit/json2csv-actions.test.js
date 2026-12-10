import { describe, expect, it } from 'vitest'
import { createDispatcher } from '../../src/core/capabilityAgent.js'
import { createJson2csvHandlers, JSON2CSV_ACTIONS } from '../../src/core/json2csvActions.js'

const parse = (result) => JSON.parse(result.content)

describe('json2csvActions：无弹框、纯转换', () => {
  it('键名与常量一致，能被分派器命中', async () => {
    const handlers = createJson2csvHandlers()
    expect(Object.keys(handlers)).toEqual(JSON2CSV_ACTIONS)
    expect(JSON2CSV_ACTIONS).toEqual(['json2csv_convert'])

    const result = await createDispatcher(handlers)('json2csv_convert', { json: '[{"a":1}]' })
    expect(result.ok).toBe(true)
  })

  it('缺少 json 时报 INVALID_INPUT', async () => {
    const body = parse(await createJson2csvHandlers().json2csv_convert({}))
    expect(body.ok).toBe(false)
    expect(body.code).toBe('INVALID_INPUT')
  })

  it('转换成功时回 csv、列名与行数', async () => {
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json: '[{"a":1,"b":2},{"a":3}]' }))
    expect(body.ok).toBe(true)
    expect(body.csv).toBe('a,b\r\n1,2\r\n3,')
    expect(body.columns).toEqual(['a', 'b'])
    expect(body.rowCount).toBe(2)
    expect(body.csvTruncated).toBe(false)
  })

  it('只接受逗号、制表符、分号三种分隔符，其他直接拒绝', async () => {
    const handlers = createJson2csvHandlers()
    const tab = parse(await handlers.json2csv_convert({ json: '[{"a":1,"b":2}]', delimiter: '\\t' }))
    expect(tab.ok).toBe(true)
    expect(tab.csv.split('\r\n')[0]).toBe('a\tb')

    const bad = parse(await handlers.json2csv_convert({ json: '[{"a":1}]', delimiter: '|' }))
    expect(bad.code).toBe('INVALID_INPUT')
  })

  it('坏 JSON 把解析错误如实带回，不抛异常', async () => {
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json: '{bad}' }))
    expect(body.ok).toBe(false)
    expect(body.errors[0].code).toBe('INVALID_JSON')
  })

  it('CSV 超长时截断并标记，避免把上下文打爆', async () => {
    const rows = Array.from({ length: 200 }, (_, index) => ({ id: index, text: 'x'.repeat(20) }))
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json: JSON.stringify(rows) }))
    expect(body.csvTruncated).toBe(true)
    expect(body.csvChars).toBeGreaterThan(2400)
    expect(body.csv.length).toBe(2401)
  })
})

describe('json2csvActions：截断与脏输入', () => {
  it('CSV 超过 2400 字时只回前 2400 字并标 csvTruncated', async () => {
    const json = JSON.stringify([{ text: 'x'.repeat(3000) }])
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json }))
    expect(body.ok).toBe(true)
    expect(body.csvTruncated).toBe(true)
    expect(body.csv.length).toBe(2401)
    expect(body.csvChars).toBeGreaterThan(2400)
  })

  it('JSON 语法错误时回 ok=false 和 INVALID_JSON，不让异常冒出来', async () => {
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json: '[{"a":1}' }))
    expect(body.ok).toBe(false)
    expect(body.errors[0].code).toBe('INVALID_JSON')
  })

  it('空数组报 EMPTY_ARRAY，空对象报 NO_COLUMNS', async () => {
    const empty = parse(await createJson2csvHandlers().json2csv_convert({ json: '[]' }))
    expect(empty.errors[0].code).toBe('EMPTY_ARRAY')

    const noColumns = parse(await createJson2csvHandlers().json2csv_convert({ json: '[{}]' }))
    expect(noColumns.errors[0].code).toBe('NO_COLUMNS')
  })

  it('JSON 不是字符串（传了对象）时按缺参拒绝，不尝试猜测', async () => {
    const body = parse(await createJson2csvHandlers().json2csv_convert({ json: [{ a: 1 }] }))
    expect(body.code).toBe('INVALID_INPUT')
  })
})
