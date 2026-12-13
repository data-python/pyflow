import { describe, expect, it, vi } from 'vitest'
import { RENAME_ACTIONS, createRenameHandlers } from '../../src/core/renameActions.js'

const paths = ['/tmp/a.txt', '/tmp/b.txt', '/tmp/c.txt']

const plan = (overrides = {}) => ({
  ok: true,
  planId: 'p1',
  changed: 3,
  entries: [
    { name: 'a.txt', targetName: '01-a.txt', changed: true },
    { name: 'b.txt', targetName: '02-b.txt', changed: true },
    { name: 'c.txt', targetName: '03-c.txt', changed: true },
  ],
  errors: [],
  ...overrides,
})

const parse = (result) => JSON.parse(result.content)

describe('rename 能力 handler', () => {
  it('声明了两个桌面动作', () => {
    expect(RENAME_ACTIONS).toEqual(['rename_collect', 'rename_apply'])
  })

  it('没有路径时回 INVALID_INPUT', async () => {
    const handlers = createRenameHandlers({ askRename: vi.fn() })
    const result = await handlers.rename_collect({ paths: [] })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('INVALID_INPUT')
  })

  it('没有弹框时回 NO_UI，且不假装改过', async () => {
    const handlers = createRenameHandlers({})
    const result = await handlers.rename_collect({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NO_UI')
    expect(parse(result).message).toContain('未做任何改动')
  })

  it('用户在弹框里取消时回 declined', async () => {
    const handlers = createRenameHandlers({ askRename: vi.fn(async () => null) })
    const result = await handlers.rename_collect({ paths })
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('预览成功时回 planId、条数与前后对照', async () => {
    const askRename = vi.fn(async () => plan())
    const handlers = createRenameHandlers({ askRename })
    const result = await handlers.rename_collect({ paths, template: '{seq:2}-{name}', purpose: '统一加序号' })

    expect(askRename).toHaveBeenCalledWith({
      mode: 'preview',
      paths,
      template: '{seq:2}-{name}',
      purpose: '统一加序号',
      planId: '',
    })
    const body = parse(result)
    expect(result.ok).toBe(true)
    expect(body.planId).toBe('p1')
    expect(body.total).toBe(3)
    expect(body.changed).toBe(3)
    expect(body.rows[0]).toEqual({ name: 'a.txt', targetName: '01-a.txt', changed: true })
  })

  it('预览有冲突时把 errors 带回给模型', async () => {
    const handlers = createRenameHandlers({
      askRename: vi.fn(async () => plan({
        ok: false,
        changed: 0,
        entries: [{ name: 'a.txt', targetName: 'a.txt', changed: false }],
        errors: [{ kind: 'conflict', message: '目标已存在且不属于本批：a.txt', path: '/tmp/a.txt' }],
      })),
    })
    const result = await handlers.rename_collect({ paths })
    const body = parse(result)
    expect(result.ok).toBe(false)
    expect(body.errors[0].kind).toBe('conflict')
    expect(body.errors[0].message).toContain('目标已存在')
  })

  it('文件很多时只回前若干条，并交代省略数量', async () => {
    const many = Array.from({ length: 200 }, (_, index) => ({
      name: `f${index}.txt`,
      targetName: `n${String(index).padStart(3, '0')}.txt`,
      changed: true,
    }))
    const handlers = createRenameHandlers({
      askRename: vi.fn(async () => plan({ entries: many, changed: 200 })),
    })
    const result = await handlers.rename_collect({ paths })
    const body = parse(result)
    expect(body.total).toBe(200)
    expect(body.rows.length).toBeLessThan(200)
    expect(body.rows.length + body.rowsOmitted).toBe(200)
    expect(result.content.length).toBeLessThan(3000)
  })

  it('执行成功时回 batchId 与条数', async () => {
    const askRename = vi.fn(async () => ({ ok: true, batchId: 'b1', total: 3, errors: [] }))
    const handlers = createRenameHandlers({ askRename })
    const result = await handlers.rename_apply({ planId: 'p1' })

    expect(askRename).toHaveBeenCalledWith({
      mode: 'apply',
      paths: [],
      template: '',
      purpose: '',
      planId: 'p1',
    })
    expect(result.ok).toBe(true)
    expect(parse(result)).toMatchObject({ batchId: 'b1', total: 3 })
  })

  it('执行时用户取消回 declined', async () => {
    const handlers = createRenameHandlers({ askRename: vi.fn(async () => null) })
    const result = await handlers.rename_apply({ planId: 'p1' })
    expect(result.declined).toBe(true)
    expect(parse(result).code).toBe('DECLINED')
  })

  it('弹框没走完确认就回结果时坚决不认', async () => {
    const handlers = createRenameHandlers({ askRename: vi.fn(async () => ({ needConfirm: true })) })
    const result = await handlers.rename_apply({ planId: 'p1' })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('NEED_CONFIRM')
  })

  it('弹框抛错时回 UI_ERROR，不把异常抛给模型', async () => {
    const handlers = createRenameHandlers({
      askRename: vi.fn(async () => {
        throw new Error('抽屉炸了')
      }),
    })
    const result = await handlers.rename_collect({ paths })
    expect(result.ok).toBe(false)
    expect(parse(result).code).toBe('UI_ERROR')
    expect(parse(result).message).toContain('抽屉炸了')
  })

  it('执行部分失败时保留错误明细', async () => {
    const handlers = createRenameHandlers({
      askRename: vi.fn(async () => ({
        ok: false,
        batchId: 'b2',
        total: 3,
        errors: [{ kind: 'stage2', message: '目标被占用', path: '/tmp/c.txt' }],
      })),
    })
    const result = await handlers.rename_apply({})
    const body = parse(result)
    expect(body.ok).toBe(false)
    expect(body.errors[0].message).toBe('目标被占用')
  })
})
