/**
 * AFTER HOURS · 夜幕后场 — 移动端导航交互
 *
 * 职责：
 * - 控制小于 1024px 时的汉堡菜单与全屏导航。
 * - 同步 .site-header--open、aria-expanded 与按钮提示文字。
 * - 处理链接点击、点击菜单外部、Escape 关闭、断点变化与页面滚动锁定。
 *
 * 本模块只负责交互逻辑，不修改 HTML 结构、CSS 类名或其他文件。
 * 由 js/main.js 在 DOM 就绪后调用一次 initNavigation() 即可。
 *
 * 使用示例：
 *   import { initNavigation } from './navigation.js';
 *   initNavigation();
 */

import { SITE_CONFIG } from './config.js';

const HEADER_SELECTOR = '.site-header';
const TOGGLE_SELECTOR = '.site-header__toggle';
const NAV_SELECTOR = '.site-nav';
const LINK_SELECTOR = 'a[href]';

/* 与 css/sections.css 对应的菜单打开状态类名 */
const OPEN_CLASS = 'site-header--open';

/* 汉堡按钮在打开与关闭状态下的无障碍名称 */
const LABEL_OPEN = '打开导航菜单';
const LABEL_CLOSE = '关闭导航菜单';

/**
 * 记录已经初始化过的菜单按钮。
 * 同一个按钮再次调用 initNavigation() 时直接返回已有控制器，
 * 从而避免重复绑定事件监听器。
 */
const navigationInstances = new WeakMap();

/**
 * 判断一个值是否是可用于 DOM contains() 的节点。
 * @param {unknown} value
 * @returns {boolean}
 */
function isDomNode(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.nodeType === 'number';
}

/**
 * 初始化移动端导航交互。
 *
 * @param {Document|Element|null} [root] 查找导航的根节点，默认为当前 document。
 *   传入具体的 .site-header 元素也可以单独初始化。
 * @returns {{ openMenu: () => void, closeMenu: (options?: { restoreFocus?: boolean }) => void, isOpen: () => boolean } | null}
 *   初始化成功时返回菜单控制器；页面缺少必要元素或环境不可用时返回 null。
 */
export function initNavigation(
  root = typeof document !== 'undefined' ? document : null,
) {
  // 缺少可查询的根节点时安全退出，不产生报错
  if (!root || typeof root.querySelector !== 'function') {
    return null;
  }

  // 允许传入 document，也允许直接传入 .site-header 元素
  const header = root.matches?.(HEADER_SELECTOR) ? root : root.querySelector(HEADER_SELECTOR);
  if (!header) {
    return null;
  }

  const toggle = header.querySelector(TOGGLE_SELECTOR);
  const nav = header.querySelector(NAV_SELECTOR);

  // 必要的按钮或菜单不存在时，不绑定任何监听器
  if (!toggle || !nav) {
    return null;
  }

  // 重复初始化保护：同一个按钮只绑定一次事件
  const existingController = navigationInstances.get(toggle);
  if (existingController) {
    return existingController;
  }

  const doc = header.ownerDocument ?? root.ownerDocument ?? null;
  const view = doc?.defaultView ?? null;

  // 缺少文档或窗口对象时无法安全绑定事件，直接退出
  if (!doc || !view) {
    return null;
  }

  // aria-controls 必须始终指向真实的菜单元素
  if (!nav.id) {
    return null;
  }
  if (toggle.getAttribute('aria-controls') !== nav.id) {
    toggle.setAttribute('aria-controls', nav.id);
  }

  const { mobileBreakpoint, closeMenuOnLinkClick } = SITE_CONFIG.navigation;
  const body = doc.body;
  const rootElement = doc.documentElement;

  // 保存打开菜单前的按钮文字，关闭时原样恢复
  const openLabel = toggle.getAttribute('aria-label') || LABEL_OPEN;

  let menuOpen = false;

  /* 锁定前的 body 内联样式；为 null 表示当前没有由本模块锁定滚动 */
  let savedBodyStyles = null;

  /**
   * 判断窗口是否已达到桌面端断点。
   * 达到或超过断点时，页面使用横向导航，不应再打开移动菜单。
   */
  function isDesktopViewport() {
    return Number.isFinite(view.innerWidth) && view.innerWidth >= mobileBreakpoint;
  }

  /**
   * 锁定 body 滚动，防止菜单打开时背景页面跟着滑动。
   * 会为桌面滚动条预留等宽内边距，避免锁定瞬间画面左右跳动。
   */
  function lockBodyScroll() {
    if (!body || savedBodyStyles) {
      return;
    }

    savedBodyStyles = {
      overflow: body.style.overflow,
      overflowX: body.style.overflowX,
      overflowY: body.style.overflowY,
      paddingRight: body.style.paddingRight,
    };

    // 必须在设置 overflow: hidden 之前测量：一旦滚动条消失，
    // 页面可视宽度就会立刻变宽，测得的滚动条宽度会变成 0。
    const viewportWidth = Number.isFinite(view.innerWidth) ? view.innerWidth : 0;
    const clientWidth = rootElement ? rootElement.clientWidth : viewportWidth;
    const scrollbarWidth = Math.max(0, viewportWidth - clientWidth);

    body.style.overflow = 'hidden';

    if (scrollbarWidth > 0) {
      const computedPadding = typeof view.getComputedStyle === 'function'
        ? Number.parseFloat(view.getComputedStyle(body).paddingRight) || 0
        : Number.parseFloat(body.style.paddingRight) || 0;
      body.style.paddingRight = `${computedPadding + scrollbarWidth}px`;
    }
  }

  /**
   * 解除滚动锁定，并逐项还原菜单打开前保存的 body 内联样式。
   */
  function unlockBodyScroll() {
    if (!body || !savedBodyStyles) {
      return;
    }

    const previousStyles = savedBodyStyles;
    savedBodyStyles = null;

    body.style.overflow = previousStyles.overflow;
    body.style.overflowX = previousStyles.overflowX;
    body.style.overflowY = previousStyles.overflowY;
    body.style.paddingRight = previousStyles.paddingRight;
  }

  /**
   * 将键盘焦点移回汉堡菜单按钮。
   * preventScroll 防止聚焦吸顶按钮时把正在滚动的页面拉回顶部。
   */
  function focusToggle() {
    toggle.focus({ preventScroll: true });
  }

  /**
   * 打开移动菜单。
   * - 在桌面断点及以上不允许打开；
   * - 同步 CSS 状态类、aria-expanded 与无障碍名称；
   * - 锁定背景滚动。
   */
  function openMenu() {
    if (menuOpen || isDesktopViewport()) {
      return;
    }

    menuOpen = true;
    header.classList.add(OPEN_CLASS);
    toggle.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-label', LABEL_CLOSE);
    lockBodyScroll();
  }

  /**
   * 关闭移动菜单。
   *
   * @param {{ restoreFocus?: boolean }} [options]
   *   restoreFocus 为 true 时（Escape 关闭），无论焦点在哪里都把焦点还给按钮；
   *   其余情况下，如果焦点仍留在即将隐藏的菜单内，也会移回按钮。
   */
  function closeMenu({ restoreFocus = false } = {}) {
    // 已经关闭时直接返回，避免重复还原样式或抢走焦点
    if (!menuOpen) {
      return;
    }

    menuOpen = false;
    header.classList.remove(OPEN_CLASS);
    toggle.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-label', openLabel);
    unlockBodyScroll();

    const activeElement = doc.activeElement;
    const focusIsInsideMenu = isDomNode(activeElement) && nav.contains(activeElement);

    // 窗口已变为桌面宽度时，导航链接重新可见、按钮被隐藏，
    // 此时不应把焦点移到不可见的按钮上。
    if (restoreFocus || (focusIsInsideMenu && !isDesktopViewport())) {
      focusToggle();
    }
  }

  /**
   * 汉堡按钮点击：已打开则关闭，否则打开（随后点击事件冒泡到 document，
   * 外部点击处理器会识别目标位于按钮内，不会立即再次关闭）。
   */
  function handleToggleClick() {
    if (menuOpen) {
      closeMenu();
    } else {
      openMenu();
    }
  }

  /**
   * 菜单内链接点击：使用事件委托，由导航容器统一处理。
   * 是否关闭严格遵守 SITE_CONFIG.navigation.closeMenuOnLinkClick。
   */
  function handleNavClick(event) {
    if (!closeMenuOnLinkClick) {
      return;
    }

    const target = event.target;
    const link = target && typeof target.closest === 'function'
      ? target.closest(LINK_SELECTOR)
      : null;

    if (!link || !nav.contains(link)) {
      return;
    }

    // 链接位于菜单内，若菜单尚未打开则 closeMenu 会自动忽略
    closeMenu();
  }

  /**
   * 点击菜单外部区域时关闭菜单。
   * 按钮本身用于切换开关，菜单内部用于点击链接或滚动，都不算“外部”。
   */
  function handleDocumentClick(event) {
    if (!menuOpen) {
      return;
    }

    const target = event.target;
    if (
      isDomNode(target)
      && (toggle.contains(target) || nav.contains(target))
    ) {
      return;
    }

    closeMenu();
  }

  /**
   * 键盘按下 Escape 时关闭菜单，并把焦点明确还给汉堡按钮。
   * 输入法正在组合文字时（isComposing）不拦截，避免影响输入。
   */
  function handleKeydown(event) {
    if (event.key !== 'Escape' && event.key !== 'Esc') {
      return;
    }
    if (event.isComposing || !menuOpen) {
      return;
    }

    event.preventDefault();
    closeMenu({ restoreFocus: true });
  }

  /**
   * 窗口尺寸变化：
   * - 达到或超过桌面断点时，自动关闭移动菜单并恢复关闭状态；
   * - 从桌面缩回移动端时，如果焦点原本在即将隐藏的桌面导航链接上，
   *   则把焦点移到已显示的汉堡按钮，避免焦点留在不可见元素上。
   */
  function handleResize() {
    if (isDesktopViewport()) {
      closeMenu();
      return;
    }

    if (!menuOpen) {
      const activeElement = doc.activeElement;
      const focusIsInsideNav = isDomNode(activeElement) && nav.contains(activeElement);
      if (focusIsInsideNav) {
        focusToggle();
      }
    }
  }

  // 初始状态统一为关闭，保证按钮 ARIA 与菜单真实状态一致
  header.classList.remove(OPEN_CLASS);
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-label', openLabel);

  toggle.addEventListener('click', handleToggleClick);
  nav.addEventListener('click', handleNavClick);
  doc.addEventListener('click', handleDocumentClick);
  doc.addEventListener('keydown', handleKeydown);
  view.addEventListener('resize', handleResize, { passive: true });

  const controller = {
    openMenu,
    closeMenu,
    isOpen: () => menuOpen,
  };

  navigationInstances.set(toggle, controller);
  return controller;
}

export default initNavigation;
