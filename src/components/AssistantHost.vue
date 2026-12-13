<template>
  <!-- 没打开时只剩这个可拖动的圆钮 -->
  <button
    v-show="!host.open"
    ref="fabRef"
    type="button"
    class="assistant-fab"
    :class="{ 'is-dragging': dragging }"
    :style="fabStyle"
    :aria-label="buttonLabel"
    @pointerdown="onFabDown"
    @pointerup="onFabUp"
    @click.stop="onFabClick"
    @keydown.enter.prevent="openHost"
    @keydown.space.prevent="openHost"
  >
    <svg class="assistant-fab__icon" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <path
        fill="currentColor"
        d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-3 12H7v-2h10v2zm0-4H7V8h10v2z"
      />
    </svg>
  </button>

  <!--
    同一个节点两种形态：常驻时是布局里的一列，浮动时是 fixed 浮层。
    切换只改 class，不换父节点、不重建——对话历史和滚动位置都留住。
  -->
  <section
    v-show="host.open"
    class="assistant-host"
    :class="{ 'is-docked': host.pinned, 'is-wide': !host.pinned && host.wide }"
    :style="hostStyle"
    role="dialog"
    aria-modal="false"
    :aria-label="title"
    data-testid="assistant-host"
  >
    <div
      v-if="host.pinned"
      class="assistant-host__split"
      role="separator"
      aria-orientation="vertical"
      aria-label="拖动调整助手宽度"
      data-testid="assistant-split"
      @pointerdown="onSplitDown"
    />

    <header class="assistant-host__head">
      <span class="assistant-host__title">{{ title }}</span>
      <button
        type="button"
        class="assistant-host__act"
        :class="{ 'is-on': host.pinned }"
        :aria-pressed="host.pinned"
        :title="host.pinned ? '取消常驻，回到浮层抽屉' : '常驻在布局里，可拖左边缘调宽度'"
        data-testid="assistant-pin"
        @click="togglePin"
      >
        {{ host.pinned ? '取消常驻' : '常驻' }}
      </button>
      <button
        type="button"
        class="assistant-host__act"
        aria-label="关闭助手"
        data-testid="assistant-close"
        @click="closeHost"
      >
        关闭
      </button>
    </header>

    <div class="assistant-host__body">
      <slot />
    </div>
  </section>
</template>

<script setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import {
  clampWidth,
  closeHost,
  host,
  openHost,
  setHostWidth,
  togglePin,
} from '../store/assistantHost.js'

defineProps({
  title: { type: String, default: 'PyFlow 助手' },
  buttonLabel: { type: String, default: '打开助手' },
})

const fabRef = ref(null)
const dragging = ref(false)

// 位置一旦被拖动过就改成 left/top 定位；没拖过时交给 CSS 的 right/bottom
const position = ref(null)
const fabStyle = computed(() => {
  if (!position.value) return {}
  return {
    left: `${position.value.left}px`,
    top: `${position.value.top}px`,
    right: 'auto',
    bottom: 'auto',
  }
})

const hostStyle = computed(() => (host.pinned ? { width: `${host.width}px` } : {}))

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

const moveTo = (left, top) => {
  const button = fabRef.value
  if (!button) return
  const rect = button.getBoundingClientRect()
  const margin = 8
  const maxLeft = Math.max(margin, window.innerWidth - rect.width - margin)
  const maxTop = Math.max(margin, window.innerHeight - rect.height - margin)
  position.value = {
    left: clamp(left, margin, maxLeft),
    top: clamp(top, margin, maxTop),
  }
}

// ---- 圆钮拖动：和原来一样，拖过才有位置，没拖过贴右下角 ----
const DRAG_THRESHOLD = 4
const drag = { active: false, moved: false, pointerId: null, startX: 0, startY: 0, originLeft: 0, originTop: 0 }

function onFabDown(event) {
  if (event.button !== undefined && event.button !== 0) return
  const button = fabRef.value
  if (!button) return
  const rect = button.getBoundingClientRect()
  drag.active = true
  drag.moved = false
  drag.pointerId = event.pointerId
  drag.startX = event.clientX
  drag.startY = event.clientY
  drag.originLeft = rect.left
  drag.originTop = rect.top
  window.addEventListener('pointermove', onFabMove, { passive: false })
  window.addEventListener('pointerup', onFabUp)
  window.addEventListener('pointercancel', onFabUp)
}

function onFabMove(event) {
  if (!drag.active) return
  if (drag.pointerId !== null && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return
  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY
  if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return
  drag.moved = true
  dragging.value = true
  event.preventDefault()
  moveTo(drag.originLeft + dx, drag.originTop + dy)
}

function stopFabDrag() {
  drag.active = false
  drag.pointerId = null
  dragging.value = false
  window.removeEventListener('pointermove', onFabMove)
  window.removeEventListener('pointerup', onFabUp)
  window.removeEventListener('pointercancel', onFabUp)
}

function onFabUp() {
  if (!drag.active) return
  // 没有发生拖动才按点击处理
  if (!drag.moved) openHost()
  stopFabDrag()
}

function onFabClick(event) {
  // 鼠标/触摸的开合交给 pointerup；这里只兜键盘和程序化点击
  if (event.detail === 0) openHost()
}

// ---- 常驻形态：拖左边缘改宽度 ----
let splitCleanup = null

function onSplitDown(event) {
  if (event.button !== undefined && event.button !== 0) return
  event.preventDefault()
  const startX = event.clientX
  const startWidth = host.width
  const root = document.documentElement
  const prevCursor = root.style.cursor
  const prevSelect = root.style.userSelect
  root.style.cursor = 'col-resize'
  root.style.userSelect = 'none'

  const onMove = (ev) => {
    // 往左拖变宽，往右拖变窄
    setHostWidth(startWidth - (ev.clientX - startX))
  }
  const onUp = () => {
    root.style.cursor = prevCursor
    root.style.userSelect = prevSelect
    window.removeEventListener('pointermove', onMove)
    window.removeEventListener('pointerup', onUp)
    window.removeEventListener('pointercancel', onUp)
    splitCleanup = null
  }

  splitCleanup = onUp
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onUp)
  window.addEventListener('pointercancel', onUp)
}

// 兜底：拖到一半组件被卸载，别把 resize 监听留在 window 上
onBeforeUnmount(() => {
  stopFabDrag()
  splitCleanup?.()
})

const onViewportResize = () => {
  if (position.value) moveTo(position.value.left, position.value.top)
  if (host.pinned) setHostWidth(clampWidth(host.width))
}

window.addEventListener('resize', onViewportResize)
onBeforeUnmount(() => window.removeEventListener('resize', onViewportResize))
</script>

<style scoped>
.assistant-fab {
  position: fixed;
  right: 24px;
  bottom: 24px;
  z-index: 2001;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 52px;
  height: 52px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: rgb(var(--primary-6, 22, 93, 255));
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.2);
  cursor: grab;
  touch-action: none;
  user-select: none;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease;
}

.assistant-fab:hover {
  transform: translateY(-1px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
}

.assistant-fab.is-dragging {
  cursor: grabbing;
  transform: scale(1.04);
  transition: none;
}

.assistant-fab:focus-visible {
  outline: 3px solid rgb(var(--primary-3, 148, 191, 255));
  outline-offset: 3px;
}

.assistant-fab__icon {
  width: 24px;
  height: 24px;
  pointer-events: none;
}

/* —— 面板本体：默认浮层，常驻时变成布局里的一列 —— */
.assistant-host {
  position: fixed;
  top: 0;
  right: 0;
  bottom: 0;
  z-index: 2002;
  display: flex;
  flex-direction: column;
  width: 420px;
  min-height: 0;
  background: var(--color-bg-2);
  border-left: 1px solid var(--color-border-2);
  box-shadow: -8px 0 28px rgba(0, 0, 0, 0.08);
}

.assistant-host.is-wide {
  width: 100%;
}

.assistant-host.is-docked {
  position: relative;
  flex: none;
  top: auto;
  right: auto;
  bottom: auto;
  z-index: auto;
  height: 100%;
  box-shadow: none;
}

/* 拖动条压在面板左边缘外侧，不吃掉内容宽度 */
.assistant-host__split {
  position: absolute;
  left: -3px;
  top: 0;
  bottom: 0;
  width: 8px;
  z-index: 2;
  cursor: col-resize;
  touch-action: none;
}

.assistant-host__split::after {
  content: '';
  position: absolute;
  left: 3px;
  top: 0;
  bottom: 0;
  width: 1px;
  background: transparent;
  transition: background 0.15s ease;
}

.assistant-host__split:hover::after,
.assistant-host__split:active::after {
  background: rgb(var(--primary-6, 22, 93, 255));
}

.assistant-host__head {
  display: flex;
  flex: none;
  align-items: center;
  gap: 8px;
  padding: 12px 16px;
  border-bottom: 1px solid var(--color-border-2);
}

.assistant-host__title {
  margin-right: auto;
  color: var(--color-text-1);
  font-size: 14px;
  font-weight: 600;
}

.assistant-host__act {
  padding: 2px 8px;
  color: var(--color-text-3);
  font-size: 12px;
  line-height: 1.6;
  background: transparent;
  border: 1px solid var(--color-border-2);
  border-radius: 4px;
  cursor: pointer;
}

.assistant-host__act:hover {
  color: var(--color-text-1);
}

.assistant-host__act.is-on {
  color: rgb(var(--primary-6, 22, 93, 255));
  border-color: rgb(var(--primary-5, 22, 93, 255));
  background: rgb(var(--primary-1, 232, 243, 255));
}

.assistant-host__body {
  display: flex;
  flex: 1;
  min-height: 0;
  padding: 16px;
  overflow: hidden;
}

/* 对话本体撑满可用高度，滚动交给它自己的消息区 */
.assistant-host__body :deep(.assistant-chat) {
  flex: 1;
  min-width: 0;
  min-height: 0;
}
</style>
