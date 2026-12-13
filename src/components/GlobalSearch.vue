<template>
  <Teleport to="body">
    <div v-if="open" class="gs" @click.self="close">
      <div class="gs__panel" role="dialog" aria-label="搜索功能与插件">
        <input
          ref="inputRef"
          v-model="query"
          class="gs__input"
          type="text"
          placeholder="搜功能或插件…"
          autocomplete="off"
          @keydown="onKeydown"
        />

        <ul v-if="entries.length" class="gs__list">
          <li
            v-for="(entry, index) in entries"
            :key="entry.key"
            class="gs__item"
            :class="{ 'is-active': index === active }"
            @click="run(entry)"
            @mouseenter="active = index"
          >
            <span class="gs__kind" :class="`is-${entry.kind}`">{{ entry.kind === 'menu' ? '功能' : '插件' }}</span>
            <span class="gs__title">{{ entry.title }}</span>
            <span class="gs__sub">{{ entry.subtitle }}</span>
          </li>
        </ul>

        <p v-else class="gs__empty">
          {{ query.trim() ? `没有匹配「${query.trim()}」的结果` : '输入关键词开始搜' }}
        </p>

        <p class="gs__foot">
          <span>↑↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span>
        </p>
      </div>
    </div>
  </Teleport>
</template>

<script setup>
/**
 * 全局搜索。
 *
 * 两段合并：本机菜单 + 远程插件清单。搜到插件就直接跳到插件页并选中它，
 * 不做"安装" —— 插件本来就在远程，点开即用，加了安装步骤反而多一层状态要维护。
 *
 * 插件清单拉失败不影响菜单搜索：网络断了也得能找本机功能。
 */
import { computed, nextTick, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import menu from '../menu'
import { useFavorites } from '../store/favorites'
import { defaultEntries, flattenMenuWithGroup, searchAll } from '../store/search'
import { loadPluginIndex } from '../plugins/index'

const props = defineProps({
  open: { type: Boolean, default: false },
})

const emit = defineEmits(['update:open'])

const router = useRouter()
const { favorites } = useFavorites()

const inputRef = ref(null)
const query = ref('')
const active = ref(0)
const plugins = ref([])

const menuLeaves = flattenMenuWithGroup(menu)

const entries = computed(() => {
  if (!query.value.trim()) {
    return defaultEntries({ menuLeaves, plugins: plugins.value, favorites: favorites.value })
  }
  return searchAll({ menuLeaves, plugins: plugins.value, query: query.value })
})

// 结果变了就把选中项拉回第一条，否则会出现"光标停在不存在的第 5 条"
watch(entries, () => {
  active.value = 0
})

watch(
  () => props.open,
  async (open) => {
    if (!open) return

    query.value = ''
    active.value = 0
    await nextTick()
    inputRef.value?.focus()

    // 清单已经在缓存里就是同步返回，不会闪
    try {
      plugins.value = await loadPluginIndex()
    } catch {
      // 拉不到就只搜菜单，不打断用户
      plugins.value = []
    }
  },
)

function close() {
  emit('update:open', false)
}

function onKeydown(event) {
  if (event.key === 'Escape') {
    event.preventDefault()
    close()
    return
  }

  if (event.key === 'ArrowDown') {
    event.preventDefault()
    if (entries.value.length) active.value = (active.value + 1) % entries.value.length
    return
  }

  if (event.key === 'ArrowUp') {
    event.preventDefault()
    if (entries.value.length) active.value = (active.value - 1 + entries.value.length) % entries.value.length
    return
  }

  if (event.key === 'Enter') {
    event.preventDefault()
    run(entries.value[active.value])
  }
}

function run(entry) {
  if (!entry) return

  if (entry.kind === 'menu') {
    router.push(entry.payload.name)
  } else {
    // 带 id 进去，宿主页照着选；不带的话会落到第一个插件
    router.push({ path: '/PluginHost', query: { id: entry.payload.id } })
  }

  close()
}
</script>

<style scoped>
.gs {
  position: fixed;
  inset: 0;
  z-index: 2000;
  display: flex;
  align-items: flex-start;
  justify-content: center;
  padding-top: 12vh;
  background: rgba(0, 0, 0, 0.35);
}

.gs__panel {
  width: min(560px, calc(100vw - 32px));
  max-height: 68vh;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: 10px;
  background: var(--color-bg-2, #fff);
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.18);
}

.gs__input {
  width: 100%;
  padding: 15px 18px;
  border: 0;
  border-bottom: 1px solid var(--color-border-2, #e5e6eb);
  background: transparent;
  color: inherit;
  font-size: 15px;
  outline: none;
}

.gs__list {
  margin: 0;
  padding: 6px;
  overflow-y: auto;
  list-style: none;
}

.gs__item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  cursor: pointer;
}

.gs__item.is-active {
  background: var(--color-fill-2, #f2f3f5);
}

.gs__kind {
  flex: 0 0 auto;
  padding: 1px 6px;
  border-radius: 4px;
  font-size: 11px;
  line-height: 16px;
}

.gs__kind.is-menu {
  background: rgba(22, 93, 255, 0.1);
  color: #165dff;
}

.gs__kind.is-plugin {
  background: rgba(0, 180, 42, 0.12);
  color: #00b42a;
}

.gs__title {
  flex: 0 1 auto;
  overflow: hidden;
  font-size: 14px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.gs__sub {
  flex: 1 1 auto;
  overflow: hidden;
  color: var(--color-text-3, #86909c);
  font-size: 12px;
  white-space: nowrap;
  text-overflow: ellipsis;
}

.gs__empty {
  margin: 0;
  padding: 28px 18px;
  color: var(--color-text-3, #86909c);
  font-size: 13px;
  text-align: center;
}

.gs__foot {
  display: flex;
  gap: 14px;
  margin: 0;
  padding: 8px 18px 10px;
  border-top: 1px solid var(--color-border-2, #e5e6eb);
  color: var(--color-text-3, #86909c);
  font-size: 11px;
}
</style>
