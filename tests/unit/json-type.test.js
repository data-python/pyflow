import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it } from 'vitest'
import ts from 'typescript'
import Ajv from 'ajv'
import { generate, inferType, JsonTypeError, LIMITS, parseJson, toJsonSchema, toTypeScript } from '../../src/pages/jsonType'

/** 用真实编译器跑 strict 检查：既看语法，也看样本能不能赋给生成的类型 */
const checkTs = (source) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pyflow-jtg-'))
  const file = path.join(dir, 'sample.ts')
  fs.writeFileSync(file, source, 'utf8')
  const program = ts.createProgram([file], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2020,
    module: ts.ModuleKind.ESNext,
  })
  const diagnostics = ts.getPreEmitDiagnostics(program)
  fs.rmSync(dir, { recursive: true, force: true })
  return diagnostics.map((item) => ts.flattenDiagnosticMessageText(item.messageText, '\n'))
}

const build = (text, target = 'ts', options = {}) => generate(text, target, options)

describe('JSON → TypeScript', () => {
  it('基本形态各归各位', () => {
    const { output } = build('{"id":1,"name":"张三","active":true,"score":98.5}')
    expect(output).toContain('export interface Root {')
    expect(output).toContain('id: number')
    expect(output).toContain('name: string')
    expect(output).toContain('active: boolean')
    expect(output).toContain('score: number')
  })

  it('嵌套对象单独出接口，数组元素跟着套', () => {
    const { output } = build('{"profile":{"city":"北京"},"tags":["a","b"]}')
    expect(output).toContain('profile: Profile')
    expect(output).toContain('export interface Profile {')
    expect(output).toContain('city: string')
    expect(output).toContain('tags: string[]')
  })

  it('空数组给 unknown[]，不伪造元素结构', () => {
    const { output } = build('{"list":[]}')
    expect(output).toContain('list: unknown[]')
    expect(toJsonSchema(inferType(JSON.parse('{"list":[]}'))).properties.list).toEqual({ type: 'array', items: {} })
  })

  it('空对象是开放对象，不写成 {}', () => {
    const { output } = build('{"meta":{}}')
    expect(output).toContain('meta: Record<string, unknown>')
    expect(toJsonSchema(inferType(JSON.parse('{"meta":{}}'))).properties.meta).toEqual({ type: 'object' })
  })

  it('异构数组收敛成联合类型，并加括号避免读成 A 或 B[]', () => {
    const { output } = build('{"mix":[1,"a",true]}')
    expect(output).toContain('mix: (number | string | boolean)[]')
  })

  it('对象数组的异构样本合并成一个接口，缺的字段标 optional', () => {
    const { output } = build('{"mix":[{"a":1},{"b":2}]}')
    expect(output).toContain('mix: MixItem[]')
    expect(output).toContain('a?: number')
    expect(output).toContain('b?: number')
  })

  it('缺字段是 optional，显式 null 是 nullable，两者不混', () => {
    const value = JSON.parse('[{"a":1},{"a":2,"b":null},{"a":3,"b":3}]')
    const node = inferType(value)
    const output = toTypeScript(node)
    expect(output).toContain('b?: number | null')
    const schema = toJsonSchema(node)
    expect(schema.items.required).toEqual(['a'])
    // 3 是整数，所以这里是 integer；null 固定排在最后
    expect(schema.items.properties.b).toEqual({ anyOf: [{ type: 'integer' }, { type: 'null' }] })
  })

  it('样本里全是 null 时只能推出 null', () => {
    const { output } = build('{"deleted_at":null}')
    expect(output).toContain('deleted_at: null')
  })

  it('保留原 key，非法标识符按语法转义', () => {
    const { output } = build('{"foo-bar":1,"中文":2,"1x":3,"normal":4}')
    expect(output).toContain('"foo-bar": number')
    expect(output).toContain('"中文": number')
    expect(output).toContain('"1x": number')
    expect(output).toContain('normal: number')
  })

  it('同名嵌套类型加稳定后缀，不会撞名', () => {
    const { output } = build('{"a":{"item":{"x":1}},"b":{"item":{"y":2}}}')
    const names = output.match(/export interface (\w+)/g) || []
    expect(new Set(names).size).toBe(names.length)
    expect(checkTs(`${output}\nconst ok = true\n`)).toEqual([])
  })

  it('根不是对象时出 type 别名', () => {
    expect(build('[{"a":1}]').output).toContain('export type Root = RootItem[]')
    expect(build('"just a string"').output).toContain('export type Root = string')
  })

  it('超出安全整数范围直接拒绝，不输出失真结果', () => {
    expect(() => build('{"big":9007199254740993}')).toThrowError(/安全整数/)
    try {
      build('{"big":9007199254740993}')
    } catch (ex) {
      expect(ex.code).toBe('PRECISION')
    }
  })

  it('深度与节点上限都硬拦', () => {
    let deep = '1'
    for (let i = 0; i < LIMITS.depth + 2; i += 1) deep = `{"a":${deep}}`
    expect(() => build(deep)).toThrowError(/嵌套超过/)
    const many = JSON.stringify(Array.from({ length: LIMITS.nodes + 10 }, (_, i) => i))
    expect(() => build(many)).toThrowError(/节点数超过/)
  })

  it('超过 5 MiB 拒收，短输入照常', () => {
    const huge = `{"a":"${'x'.repeat(LIMITS.bytes)}"}`
    expect(() => build(huge)).toThrowError(/超过 5 MiB/)
    expect(() => parseJson('')).toThrowError(/先粘贴/)
    expect(() => parseJson('{bad json}')).toThrowError(/不是合法 JSON/)
  })

  it('同一输入两次输出逐字节一致', () => {
    const text = '{"b":1,"a":[{"x":null}],"c":{}}'
    expect(build(text).output).toBe(build(text).output)
    expect(build(text, 'schema').output).toBe(build(text, 'schema').output)
  })
})

describe('生成的 TypeScript 能过 strict 编译，样本值可赋值', () => {
  const cases = {
    扁平对象: '{"id":1,"name":"张三","active":true,"score":98.5}',
    嵌套与数组: '{"profile":{"city":"北京","tags":["a"]},"history":[{"at":1,"action":"login"}]}',
    缺失与null: '[{"a":1},{"a":2,"b":null}]',
    转义key: '{"foo-bar":1,"中文":2,"1x":3}',
    空集合: '{"list":[],"meta":{}}',
    异构数组: '{"mix":[1,"a",true],"objs":[{"x":1},{"y":"s"}]}',
  }

  for (const [name, text] of Object.entries(cases)) {
    it(name, () => {
      const value = JSON.parse(text)
      const source = `${toTypeScript(inferType(value), { name: 'Root' })}\nconst sample: Root = ${JSON.stringify(value)}\n`
      expect(checkTs(source)).toEqual([])
    })
  }

  it('可选/nullable 的样本也能赋值', () => {
    const value = JSON.parse('[{"a":1},{"a":2,"b":null},{"a":3,"b":4}]')
    const source = `${toTypeScript(inferType(value))}\nconst sample: Root = ${JSON.stringify(value)}\n`
    expect(checkTs(source)).toEqual([])
  })

  it('自定义根名有效', () => {
    const { output } = build('{"a":1}', 'ts', { name: 'userInfo' })
    expect(output).toContain('export interface UserInfo {')
    expect(checkTs(`${output}\nconst sample: UserInfo = { a: 1 }\n`)).toEqual([])
  })
})

describe('JSON Schema（draft-07）能校验原始样本', () => {
  const ajv = new Ajv({ strict: false, allErrors: true })
  const validate = (text) => {
    const value = JSON.parse(text)
    const schema = toJsonSchema(inferType(value))
    return { value, check: ajv.compile(schema), schema }
  }

  it('原始样本通过校验', () => {
    const text = '{"id":1,"name":"张三","tags":["a"],"profile":{"city":"北京"},"deleted_at":null}'
    const { value, check } = validate(text)
    expect(check(value)).toBe(true)
  })

  it('required 只列每次都出现的字段，缺了就报错', () => {
    const text = '[{"a":1},{"a":2,"b":3}]'
    const { check } = validate(text)
    expect(check([{ a: 1 }, { a: 2, b: 3 }])).toBe(true)
    expect(check([{ b: 1 }])).toBe(false)
  })

  it('nullable 字段收 null，但类型不对仍然拒绝', () => {
    // b 两条样本都有 → required；一次 null 一次数字 → number | null，字段本身不可省
    const { check } = validate('[{"a":1,"b":null},{"a":2,"b":3}]')
    expect(check([{ a: 1, b: null }, { a: 2, b: 3 }])).toBe(true)
    expect(check([{ a: 1, b: 'x' }])).toBe(false)
    expect(check([{ a: 1 }])).toBe(false)
  })

  it('只在部分样本出现的字段收成 optional', () => {
    const { check } = validate('[{"a":1},{"a":2,"b":3}]')
    expect(check([{ a: 1 }, { a: 2, b: 3 }])).toBe(true)
    expect(check([{ a: 1, b: null }])).toBe(false)
  })

  it('只出现一次的对象字段算 required，缺了不通过', () => {
    const { check } = validate('{"a":1,"b":null}')
    expect(check({ a: 1, b: null })).toBe(true)
    expect(check({ a: 1 })).toBe(false)
  })

  it('数组 items 类型不符时失败', () => {
    const { check } = validate('{"tags":["a"]}')
    expect(check({ tags: ['b'] })).toBe(true)
    expect(check({ tags: [1] })).toBe(false)
  })

  it('整数与小数区分 integer / number', () => {
    expect(toJsonSchema(inferType({ a: 1 })).properties.a).toEqual({ type: 'integer' })
    expect(toJsonSchema(inferType({ a: 1.5 })).properties.a).toEqual({ type: 'number' })
  })

  it('带 $schema 与自定义标题，输出可解析', () => {
    const text = toJsonSchema(inferType({ a: 1 }), { title: 'User' })
    expect(text.$schema).toBe('http://json-schema.org/draft-07/schema#')
    expect(text.title).toBe('User')
    expect(() => JSON.parse(`${JSON.stringify(text)}`)).not.toThrow()
  })
})

describe('generate 是唯一入口', () => {
  it('ts 与 schema 两种目标都返回 ok 与文本', () => {
    const tsOut = build('{"a":1}')
    expect(tsOut.ok).toBe(true)
    expect(tsOut.output.endsWith('\n')).toBe(true)
    const schemaOut = build('{"a":1}', 'schema')
    expect(schemaOut.ok).toBe(true)
    expect(JSON.parse(schemaOut.output).type).toBe('object')
  })

  it('错误类型带 code，页面据此展示', () => {
    try {
      build('{"a":1,}')
    } catch (ex) {
      expect(ex).toBeInstanceOf(JsonTypeError)
      expect(ex.code).toBe('BAD_JSON')
    }
  })
})
