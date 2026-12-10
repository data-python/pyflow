<template>
  <div class="home">
    <header class="home__head">
      <h1 class="home__title">PyFlow</h1>
      <p class="home__lead">
        Web 界面 + Python 脚本的桌面工具底座。下面是你收藏的入口，其余的
        <button class="home__link" type="button" @click="emit('open-library')">去功能库挑</button>。
      </p>
    </header>

    <div v-if="entrances.length" class="home__grid">
      <button
        v-for="item in entrances"
        :key="item.name"
        class="card"
        type="button"
        @click="router.push('/' + item.name)"
      >
        <span class="card__title">{{ item.title }}</span>
        <span class="card__id">{{ item.name }}</span>
      </button>
    </div>

    <p v-else class="home__empty">还没收藏任何功能，点左上角「功能库」挑几个。</p>
  </div>
</template>

<script setup>
/**
 * 首页 = 收藏的快捷入口。
 *
 * 原来这里是「Hello Vue3 + pywebview」的占位。换成入口页的理由很简单：
 * 默认精简之后，用户第一眼该看到自己常用的那几个，而不是一句欢迎语。
 */
import { computed } from 'vue'
import { useRouter } from 'vue-router'
import menu from '../menu'
import { filterMenu, flattenLeaves, useFavorites } from '../store/favorites'

const emit = defineEmits(['open-library'])
const router = useRouter()
const { favorites } = useFavorites()

/**
 * 收藏项可能是分组，拍平成叶子更适合做成按钮网格。
 * 顺序沿用菜单里的顺序，不按收藏时间排 —— 用户找东西是按位置找的。
 */
const entrances = computed(() => flattenLeaves(filterMenu(menu, favorites.value)))
</script>

<style scoped>
.home {
  padding: 8px 4px;
}
.home__head {
  margin-bottom: 20px;
}
.home__title {
  margin: 0;
  font-size: 20px;
  font-weight: 600;
}
.home__lead {
  margin: 6px 0 0;
  max-width: 620px;
  font-size: 13px;
  line-height: 1.7;
  color: var(--color-text-3, #86909c);
}
.home__link {
  border: 0;
  padding: 0;
  background: transparent;
  color: rgb(var(--primary-6, 22 93 255));
  font-size: inherit;
  cursor: pointer;
}
.home__grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(180px, 1fr));
  gap: 10px;
}
.card {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 14px 16px;
  border: 1px solid var(--color-border-2, #e5e6eb);
  border-radius: 8px;
  background: var(--color-bg-2, #fff);
  color: inherit;
  text-align: left;
  cursor: pointer;
}
.card:hover {
  border-color: rgb(var(--primary-6, 22 93 255));
}
.card__title {
  font-size: 14px;
}
.card__id {
  font-size: 11px;
  color: var(--color-text-3, #86909c);
}
.home__empty {
  padding: 40px 0;
  text-align: center;
  font-size: 13px;
  color: var(--color-text-3, #86909c);
}
</style>
