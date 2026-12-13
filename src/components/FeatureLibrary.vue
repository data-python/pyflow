<template>
  <div v-if="open" class="lib">
    <div class="lib__mask" @click="close" />
    <aside class="lib__panel" role="dialog" aria-label="功能库">
      <header class="lib__head">
        <div>
          <h2 class="lib__title">功能库</h2>
          <p class="lib__hint">
            勾上就出现在左侧导航。共 {{ total }} 项，已收藏 {{ picked.length }} 项。
          </p>
        </div>
        <button class="lib__close" aria-label="关闭" @click="close">×</button>
      </header>

      <div class="lib__body">
        <section v-for="group in groups" :key="group.name" class="lib__group">
          <div class="lib__group-head">
            <span class="lib__group-title">{{ group.title }}</span>
            <button class="lib__all" type="button" @click="toggleGroup(group)">
              {{ groupPicked(group) ? '全不选' : '全选' }}
            </button>
          </div>

          <label v-for="item in group.leaves" :key="item.name" class="lib__item">
            <input
              type="checkbox"
              :checked="isFavorite(item.name)"
              @change="toggle(item.name)"
            />
            <span class="lib__name">{{ item.title }}</span>
            <code class="lib__id">{{ item.name }}</code>
          </label>
        </section>

        <p v-if="!groups.length" class="lib__empty">菜单是空的。</p>
      </div>

      <footer class="lib__foot">
        <button class="lib__reset" type="button" @click="reset">恢复默认</button>
      </footer>
    </aside>
  </div>
</template>

<script setup>
/**
 * 功能库：从全部菜单里挑要显示在侧栏的。
 *
 * 用原生控件而不是某套 UI 库的 Drawer，是因为这个项目四套 UI 库共存、
 * 构建时按需选一套。这一层要保证不管最后选中哪套都能跑。
 */
import { computed, onBeforeUnmount, watch } from 'vue'
import { flattenLeaves, useFavorites } from '../store/favorites'

const props = defineProps({
  open: { type: Boolean, default: false },
  menu: { type: Array, default: () => [] },
})

const emit = defineEmits(['update:open'])

const { favorites: picked, isFavorite, toggle, reset } = useFavorites()

/**
 * 菜单是「顶级组 + 组内叶子和子组」的混合，这里只分两层给界面用：
 * 一个顶级组一段，段里列出它下面所有叶子（子组拍平进去）。
 * 再深的嵌套对"挑功能"这件事没有帮助。
 */
const groups = computed(() =>
  props.menu
    .map((group) => ({
      name: group.name,
      title: group.title,
      leaves: group.children?.length ? flattenLeaves(group.children) : group.isOk === false ? [] : [group],
    }))
    .filter((group) => group.leaves.length > 0),
)

const total = computed(() => groups.value.reduce((sum, group) => sum + group.leaves.length, 0))

const groupPicked = (group) => group.leaves.every((leaf) => isFavorite(leaf.name))

function toggleGroup(group) {
  const all = groupPicked(group)
  for (const leaf of group.leaves) {
    if (all === isFavorite(leaf.name)) toggle(leaf.name)
  }
}

function close() {
  emit('update:open', false)
}

/**
 * Esc 关抽屉。只在自己开着的时候挂监听 —— 常驻监听会让每个页面都多一层
 * keydown 处理，而且别处按 Esc 也会误触发。
 */
function onKeydown(event) {
  if (event.key === 'Escape') close()
}

watch(
  () => props.open,
  (open) => {
    if (open) window.addEventListener('keydown', onKeydown)
    else window.removeEventListener('keydown', onKeydown)
  },
)

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown))
</script>

<style scoped>
.lib {
  position: fixed;
  inset: 0;
  z-index: 1000;
}
.lib__mask {
  position: absolute;
  inset: 0;
  background: rgba(0, 0, 0, 0.35);
}
.lib__panel {
  position: absolute;
  top: 0;
  right: 0;
  bottom: 0;
  width: 380px;
  max-width: 90vw;
  display: flex;
  flex-direction: column;
  background: var(--color-bg-2, #fff);
  color: var(--color-text-1, #1d2129);
  box-shadow: -4px 0 16px rgba(0, 0, 0, 0.12);
}
.lib__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--color-border-2, #e5e6eb);
}
.lib__title {
  margin: 0;
  font-size: 15px;
  font-weight: 600;
}
.lib__hint {
  margin: 4px 0 0;
  font-size: 12px;
  color: var(--color-text-3, #86909c);
}
.lib__close {
  border: 0;
  background: transparent;
  color: var(--color-text-3, #86909c);
  font-size: 20px;
  line-height: 1;
  cursor: pointer;
}
.lib__body {
  flex: 1;
  overflow: auto;
  padding: 8px 16px 16px;
}
.lib__group {
  margin-top: 12px;
}
.lib__group-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 4px 0;
}
.lib__group-title {
  font-size: 12px;
  font-weight: 600;
  color: var(--color-text-2, #4e5969);
}
.lib__all {
  border: 0;
  background: transparent;
  color: var(--color-text-3, #86909c);
  font-size: 11px;
  cursor: pointer;
}
.lib__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 4px;
  border-radius: 4px;
  font-size: 13px;
  cursor: pointer;
}
.lib__item:hover {
  background: var(--color-fill-2, #f2f3f5);
}
.lib__name {
  flex: 1;
}
.lib__id {
  font-size: 11px;
  color: var(--color-text-3, #86909c);
}
.lib__empty {
  margin-top: 24px;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #86909c);
}
.lib__foot {
  padding: 12px 16px;
  border-top: 1px solid var(--color-border-2, #e5e6eb);
}
.lib__reset {
  border: 1px solid var(--color-border-2, #e5e6eb);
  background: transparent;
  color: inherit;
  padding: 4px 12px;
  border-radius: 4px;
  font-size: 12px;
  cursor: pointer;
}
</style>
