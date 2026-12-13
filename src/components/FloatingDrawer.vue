<template>
  <ElDrawerV2
    ref="drawerRef"
    v-bind="$attrs"
    class="pyflow-floating-drawer"
    :title="title"
    :size="width"
    :direction="direction"
    :cancel-props="hiddenFooter"
    :sure-props="hiddenFooter"
    @open="onDrawerOpen"
    @close="onDrawerClose"
    @closed="onDrawerClosed"
  >
    <template #trigger>
      <button
        ref="floatButtonRef"
        v-show="!isOpen"
        type="button"
        class="pyflow-float-button"
        :class="{ 'is-dragging': isDragging }"
        :style="buttonStyle"
        :aria-label="buttonLabel"
        :aria-expanded="isOpen"
        @pointerdown="onPointerDown"
        @pointerup="onButtonPointerUp"
        @click.stop="onButtonClick"
        @keydown.enter.prevent="openDrawer"
        @keydown.space.prevent="openDrawer"
      >
        <svg
          class="pyflow-float-button__icon"
          viewBox="0 0 24 24"
          aria-hidden="true"
          focusable="false"
        >
          <path
            fill="currentColor"
            d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-3 12H7v-2h10v2zm0-4H7V8h10v2z"
          />
        </svg>
      </button>
    </template>

    <div class="pyflow-floating-drawer__content">
      <slot />
    </div>

    <template #footer>
      <slot name="footer" />
    </template>
  </ElDrawerV2>
</template>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { ElDrawerV2 } from 'element-plus-x/es/components/drawer-v2/index.mjs'

// 只引入用到的 Element Plus 样式，避免把整包 CSS 带进产物。
import 'element-plus/theme-chalk/base.css'
import 'element-plus/theme-chalk/el-overlay.css'
import 'element-plus/theme-chalk/el-drawer.css'
import 'element-plus/theme-chalk/el-button.css'
import 'element-plus/theme-chalk/el-icon.css'
import 'element-plus-x/theme-chalk/el-drawer-v2.css'

defineOptions({ inheritAttrs: false })

const props = defineProps({
  title: { type: String, default: '助手' },
  buttonLabel: { type: String, default: '打开助手' },
  width: { type: [String, Number], default: '420px' },
  direction: { type: String, default: 'rtl' },
  draggable: { type: Boolean, default: true },
})

const emit = defineEmits(['open', 'close'])

const drawerRef = ref(null)
const floatButtonRef = ref(null)
const isOpen = ref(false)
const isDragging = ref(false)

// 位置一旦被拖动过就改成 left/top 定位；没拖过时交给 CSS 的 right/bottom。
const position = ref(null)
const buttonStyle = computed(() => {
  if (!position.value) return {}
  return {
    left: `${position.value.left}px`,
    top: `${position.value.top}px`,
    right: 'auto',
    bottom: 'auto',
  }
})

const hiddenFooter = { hidden: true }

const DRAG_THRESHOLD = 4

const drag = {
  active: false,
  moved: false,
  pointerId: null,
  startX: 0,
  startY: 0,
  originLeft: 0,
  originTop: 0,
}

const clamp = (value, min, max) => Math.min(Math.max(value, min), max)

function moveTo(left, top) {
  const button = floatButtonRef.value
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

function onPointerDown(event) {
  if (!props.draggable) return
  if (event.button !== undefined && event.button !== 0) return

  const button = floatButtonRef.value
  if (!button) return
  const rect = button.getBoundingClientRect()

  drag.active = true
  drag.moved = false
  drag.pointerId = event.pointerId
  drag.startX = event.clientX
  drag.startY = event.clientY
  drag.originLeft = rect.left
  drag.originTop = rect.top

  window.addEventListener('pointermove', onPointerMove, { passive: false })
  window.addEventListener('pointerup', onPointerUp)
  window.addEventListener('pointercancel', onPointerUp)
}

function onPointerMove(event) {
  if (!drag.active) return
  if (drag.pointerId !== null && event.pointerId !== undefined && event.pointerId !== drag.pointerId) return

  const dx = event.clientX - drag.startX
  const dy = event.clientY - drag.startY

  if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD && Math.abs(dy) < DRAG_THRESHOLD) return

  drag.moved = true
  isDragging.value = true
  event.preventDefault()
  moveTo(drag.originLeft + dx, drag.originTop + dy)
}

function stopDrag() {
  drag.active = false
  drag.pointerId = null
  isDragging.value = false
  window.removeEventListener('pointermove', onPointerMove)
  window.removeEventListener('pointerup', onPointerUp)
  window.removeEventListener('pointercancel', onPointerUp)
}

function onPointerUp(event) {
  if (!drag.active) return

  stopDrag()
  if (floatButtonRef.value) {
    try {
      floatButtonRef.value.releasePointerCapture?.(event.pointerId)
    } catch {
      // 某些环境（jsdom / 旧浏览器）没有 pointer capture，忽略即可。
    }
  }
}

function onButtonPointerUp() {
  // 拖拽结束不在按钮上松开时，这里不会触发；没有发生拖动才按点击处理。
  if (drag.active && drag.moved) return
  if (drag.active || !props.draggable) openDrawer()
}

function onButtonClick(event) {
  // 鼠标/触摸的实际开合由 pointerup 负责；这里只兜底键盘和程序化点击，
  // 同时阻止事件冒泡到 ElDrawerV2 自带的 trigger 点击处理器。
  if (event.detail === 0) openDrawer()
}

function openDrawer() {
  drawerRef.value?.open()
}

function closeDrawer() {
  if (isOpen.value) {
    isOpen.value = false
    emit('close')
  }
  drawerRef.value?.close()
}

function onDrawerOpen() {
  isOpen.value = true
  emit('open')
}

function onDrawerClose() {
  if (isOpen.value) {
    isOpen.value = false
    emit('close')
  }
}

function onDrawerClosed() {
  isOpen.value = false
}

function onViewportResize() {
  if (position.value) moveTo(position.value.left, position.value.top)
}

onMounted(() => {
  window.addEventListener('resize', onViewportResize)
})

onBeforeUnmount(() => {
  stopDrag()
  window.removeEventListener('resize', onViewportResize)
})

defineExpose({ open: openDrawer, close: closeDrawer })
</script>

<style scoped>
.pyflow-float-button {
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

.pyflow-float-button:hover {
  transform: translateY(-1px);
  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.24);
}

.pyflow-float-button:active,
.pyflow-float-button.is-dragging {
  cursor: grabbing;
}

.pyflow-float-button.is-dragging {
  transform: scale(1.04);
  transition: none;
}

.pyflow-float-button:focus-visible {
  outline: 3px solid rgb(var(--primary-3, 148, 191, 255));
  outline-offset: 3px;
}

.pyflow-float-button__icon {
  width: 24px;
  height: 24px;
  pointer-events: none;
}
</style>

<style>
.pyflow-floating-drawer.el-drawer {
  color: var(--color-text-1, #1d2129);
  background-color: var(--color-bg-2, #fff);
}

.pyflow-floating-drawer .el-drawer-v2-header {
  border-bottom-color: var(--color-border-2, #e5e6eb);
}

.pyflow-floating-drawer .el-drawer-v2-header .title {
  color: var(--color-text-1, #1d2129);
}

.pyflow-floating-drawer__content {
  box-sizing: border-box;
  height: 100%;
  padding: 20px 24px;
  overflow: auto;
}
</style>
