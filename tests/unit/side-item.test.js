import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/vue'
import ArcoVue from '@arco-design/web-vue'
import SideItem from '../../src/components/SideItem.vue'

const menu = [
  { name: 'SysInfo', title: '系统信息' },
  { name: 'Decode', title: '编解码', isOk: false },
  {
    name: 'Design',
    title: '设计素材',
    children: [
      { name: 'IconPick', title: '图标选择' },
      { name: 'PicDesign', title: '图片设计', children: [{ name: 'PicTiler', title: '图片像素化' }] },
    ],
  },
]

const renderSideItem = (data = menu) =>
  render(
    {
      components: { SideItem },
      data: () => ({ data }),
      template: '<Menu><SideItem :menu="data" /></Menu>',
    },
    { global: { plugins: [[ArcoVue, { componentPrefix: '' }]] } }
  )

describe('SideItem', () => {
  it('渲染叶子菜单项', () => {
    renderSideItem()
    expect(screen.getByText('系统信息')).toBeInTheDocument()
  })

  it('隐藏 isOk: false 的菜单项', () => {
    renderSideItem()
    expect(screen.queryByText('编解码')).not.toBeInTheDocument()
  })

  it('递归渲染子菜单', () => {
    renderSideItem()
    expect(screen.getByText('设计素材')).toBeInTheDocument()
    expect(screen.getByText('图标选择')).toBeInTheDocument()
    expect(screen.getByText('图片像素化')).toBeInTheDocument()
  })

  it('分组下全是隐藏项时不渲染分组', () => {
    renderSideItem([{ name: 'Empty', title: '空分组', children: [{ name: 'Off', title: '关闭项', isOk: false }] }])
    expect(screen.queryByText('空分组')).not.toBeInTheDocument()
    expect(screen.queryByText('关闭项')).not.toBeInTheDocument()
  })
})
