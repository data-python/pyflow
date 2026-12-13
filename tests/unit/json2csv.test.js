import { describe, expect, it } from 'vitest'
import { jsonToCsv, MAX_ROWS } from '../../src/core/json2csv.js'

describe('jsonToCsv：纯转换', () => {
  it('对象数组按出现顺序做表头，字段缺失留空', () => {
    const result = jsonToCsv('[{"a":1,"b":2},{"b":3,"c":4}]')
    expect(result.ok).toBe(true)
    expect(result.columns).toEqual(['a', 'b', 'c'])
    expect(result.rowCount).toBe(2)
    expect(result.csv).toBe('a,b,c\r\n1,2,\r\n,3,4')
  })

  it('单个对象当成一行', () => {
    const result = jsonToCsv('{"id":1,"name":"张三"}')
    expect(result.ok).toBe(true)
    expect(result.columns).toEqual(['id', 'name'])
    expect(result.csv).toBe('id,name\r\n1,张三')
  })

  it('标量数组按 value 一列', () => {
    const result = jsonToCsv('[1,2,3]')
    expect(result.ok).toBe(true)
    expect(result.columns).toEqual(['value'])
    expect(result.csv).toBe('value\r\n1\r\n2\r\n3')
  })

  it('含逗号、引号、换行的单元格按 RFC 4180 转义', () => {
    const result = jsonToCsv('[{"name":"张,三","note":"say \\"hi\\""},{"name":"换\\n行","note":""}]')
    expect(result.ok).toBe(true)
    expect(result.csv.split('\r\n')[1]).toBe('"张,三","say ""hi"""')
    expect(result.csv.split('\r\n')[2]).toBe('"换\n行",')
  })

  it('嵌套对象与数组转成 JSON 字符串塞进单元格（含引号要再套一层转义）', () => {
    const result = jsonToCsv('[{"tags":["a","b"],"meta":{"x":1}}]')
    expect(result.ok).toBe(true)
    const row = result.csv.split('\r\n')[1]
    expect(row).toBe('"[""a"",""b""]","{""x"":1}"')
  })

  it('null 写成空串，布尔和数字原样输出', () => {
    const result = jsonToCsv('[{"a":null,"b":true,"c":1.5}]')
    expect(result.csv.split('\r\n')[1]).toBe(',true,1.5')
  })

  it('空输入、坏 JSON、空数组、全标量对象都给出明确错误码', () => {
    expect(jsonToCsv('').errors[0].code).toBe('EMPTY')
    expect(jsonToCsv('   ').errors[0].code).toBe('EMPTY')
    expect(jsonToCsv('{bad}').errors[0].code).toBe('INVALID_JSON')
    expect(jsonToCsv('[]').errors[0].code).toBe('EMPTY_ARRAY')
    expect(jsonToCsv('null').errors[0].code).toBe('EMPTY')
    expect(jsonToCsv('[{},{}]').errors[0].code).toBe('NO_COLUMNS')
  })

  it('支持制表符与分号分隔符', () => {
    expect(jsonToCsv('[{"a":1,"b":2}]', { delimiter: '\t' }).csv.split('\r\n')[0]).toBe('a\tb')
    expect(jsonToCsv('[{"a":1,"b":2}]', { delimiter: ';' }).csv.split('\r\n')[0]).toBe('a;b')
  })

  it('超过上限只转前 5000 行并标记 truncated', () => {
    const rows = Array.from({ length: MAX_ROWS + 20 }, (_, index) => ({ id: index }))
    const result = jsonToCsv(JSON.stringify(rows))
    expect(result.ok).toBe(true)
    expect(result.rowCount).toBe(MAX_ROWS)
    expect(result.total).toBe(MAX_ROWS + 20)
    expect(result.truncated).toBe(true)
  })

  it('带 BOM 时首行前加 \\uFEFF，方便 Excel 直接打开不乱码', () => {
    const result = jsonToCsv('[{"a":1}]', { withBom: true })
    expect(result.csv.startsWith('\uFEFF')).toBe(true)
  })
})
