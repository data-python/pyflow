import { ref } from 'vue'

/**
 * 全局 UI 开关。
 *
 * 功能库（收藏抽屉）本来挂在 App 上、用 router-view 的事件打开，
 * 结果每换一个页面 Vue 都报 "Extraneous non-emits event listeners" ——
 * 因为只有首页声明了这个 emit，别的页面没有。
 *
 * 抽屉归属整个外壳，不属于某一页，就不该靠某一页往外发事件。
 * 放一个 ref 在这儿，谁想开谁写，App 只负责渲染。
 */

/** 功能库抽屉是否打开 */
export const libraryOpen = ref(false)

/** 打开功能库 */
export function openLibrary() {
  libraryOpen.value = true
}

/** 关掉功能库 */
export function closeLibrary() {
  libraryOpen.value = false
}
