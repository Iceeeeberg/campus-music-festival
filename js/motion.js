/**
 * AFTER HOURS · 夜幕后场 — 页面动效与滚动体验
 *
 * 开始前检查结论：
 * - css/sections.css 与 components.css 已负责按钮、链接、卡片、FAQ、导航菜单等
 *   悬停/聚焦/按压过渡，并且已经有 .site-header--scrolled 的玻璃吸顶样式，
 *   但现有脚本中还没有任何地方真正切换这个类。
 * - sections.css 没有任何滚动显现样式、隐藏状态类或关键帧动画，因此本模块
 *   只新增两类现有 CSS 尚未完成的行为：
 *   1. 用 IntersectionObserver 驱动的一次性轻量滚动显现；
 *   2. 用 requestAnimationFrame 节流的滚动状态，为吸顶导航切换
 *      .site-header--scrolled（不与 navigation.js 的 .site-header--open 冲突）。
 *
 * 设计原则：
 * - 内容默认始终可见。本模块绝不预先隐藏内容、不注入 <style>、不改 CSS 文件；
 *   滚动显现使用 Web Animations API 的临时动画，动画结束或取消后自动回到
 *   元素原本的可见样式。因此脚本失败、IntersectionObserver 不可用或动画 API
 *   不可用时，页面内容仍完整可读。
 * - 首屏中已经位于视口内或视口上方的元素不参与显现动画，初始化后立即保持
 *   原样可见，不等待动画。
 * - 只为位于首屏以下的合适内容块添加一次性的淡入 + 轻微上移，不循环播放。
 * - 无第三方库，不发起网络请求，不弹出系统对话框。
 *
 * 使用方式（由 js/main.js 在 DOM 就绪后调用）：
 *   import { initMotion } from './motion.js';
 *   initMotion();
 */

import { SITE_CONFIG } from './config.js';

/* 适合做滚动进入效果的内容块（不包含首屏 Hero、导航与页脚） */
const REVEAL_SELECTOR = [
  '.section-heading',
  '.about__item',
  '.artist-card',
  '.schedule__item',
  '.venue__details',
  '.venue__map-placeholder',
  '.registration__panel',
  '.faq__item',
].join(', ');

/* 导航吸顶状态类，与 sections.css 中的 .site-header--scrolled 对应 */
const HEADER_SELECTOR = '.site-header';
const SCROLLED_CLASS = 'site-header--scrolled';
const HEADER_SCROLL_THRESHOLD = 24; // 页面向下滚动超过 24px 后启用玻璃吸顶背景

/* 同一组相邻元素依次进入时的最大错开间隔（毫秒），最多累计 4 个步长 */
const STAGGER_STEP_MS = 55;
const MAX_STAGGER_STEPS = 4;

/* 滚动进入显现的回退动效参数；正常情况下优先读取 tokens.css 中的变量值 */
const FALLBACK_DURATION_MS = 720;
const FALLBACK_EASING = 'cubic-bezier(0.16, 1, 0.3, 1)';
const FALLBACK_DISTANCE = '1.5rem';

/* 已初始化的根节点：键为传入的 root，值为返回的控制器 */
const motionInstances = new WeakMap();

/**
 * 解析 CSS 时间值（毫秒或秒）为毫秒数字。
 * 例如 "720ms" → 720，"0.48s" → 480；无法解析时返回回退值。
 *
 * @param {string} value
 * @param {number} fallback
 * @returns {number}
 */
function parseTimeToMs(value, fallback) {
  if (typeof value !== 'string') {
    return fallback;
  }

  const match = value.trim().match(/^((?:\d+\.?\d*)|(?:\.\d+))(ms|s)$/i);
  if (!match) {
    return fallback;
  }

  const amount = Number.parseFloat(match[1]);
  const milliseconds = match[2].toLowerCase() === 's' ? amount * 1000 : amount;

  return Number.isFinite(milliseconds) && milliseconds > 0 ? milliseconds : fallback;
}

/**
 * 从 tokens.css 的根元素自定义属性读取显现动效所需的时长、缓动与位移。
 * 读取不到时使用与 tokens.css 一致的默认值，不向页面写入任何新变量。
 *
 * @param {Document} doc
 * @param {Window} view
 * @returns {{ duration: number, easing: string, distance: string }}
 */
function readMotionTokens(doc, view) {
  const fallback = {
    duration: FALLBACK_DURATION_MS,
    easing: FALLBACK_EASING,
    distance: FALLBACK_DISTANCE,
  };

  if (typeof view.getComputedStyle !== 'function') {
    return fallback;
  }

  const rootStyle = view.getComputedStyle(doc.documentElement);
  const rawDuration = rootStyle.getPropertyValue('--duration-reveal');
  const rawEasing = rootStyle.getPropertyValue('--ease-out').trim();
  const rawDistance = rootStyle.getPropertyValue('--motion-reveal-distance').trim();

  return {
    duration: parseTimeToMs(rawDuration, FALLBACK_DURATION_MS),
    easing: rawEasing || FALLBACK_EASING,
    distance: rawDistance || FALLBACK_DISTANCE,
  };
}

/**
 * 收集需要滚动显现的目标，并排除被另一个显现目标包含的子元素。
 * 例如 .registration__panel 里的 .section-heading 会被排除，避免同一内容
 * 叠加两层透明度动画。不移动任何 DOM 节点。
 *
 * @param {Document|Element} root
 * @returns {Element[]}
 */
function collectRevealTargets(root) {
  if (typeof root.querySelectorAll !== 'function') {
    return [];
  }

  const candidates = Array.from(root.querySelectorAll(REVEAL_SELECTOR));
  const candidateSet = new Set(candidates);

  return candidates.filter((element) => {
    let parent = element.parentElement;

    while (parent) {
      if (candidateSet.has(parent)) {
        return false;
      }
      parent = parent.parentElement;
    }

    return true;
  });
}

/**
 * 初始化页面动效与滚动状态增强。
 *
 * @param {Document|Element|null} [root] 查找区块的根节点，默认为当前 document。
 * @returns {Readonly<{
 *   destroy: () => void,
 *   refreshHeader: () => void
 * }> | null} 成功时返回控制器；根节点无效或页面既无导航也无显现目标时返回 null。
 */
export function initMotion(
  root = typeof document !== 'undefined' ? document : null,
) {
  if (!root || typeof root.querySelector !== 'function') {
    return null;
  }

  // 幂等保护：同一根节点重复调用时直接返回已有控制器
  const existingController = motionInstances.get(root);
  if (existingController) {
    return existingController;
  }

  const doc = root.nodeType === 9 ? root : root.ownerDocument;
  const view = doc?.defaultView ?? null;

  // 没有可用的文档视图时无法观察布局，安全退出，内容保持可见
  if (!doc || !view) {
    return null;
  }

  const header = root.querySelector(HEADER_SELECTOR);
  const revealTargets = collectRevealTargets(root);

  // 页面没有导航，也没有可显现的区块：不做任何事
  if (!header && revealTargets.length === 0) {
    return null;
  }

  const {
    enableDecorativeMotion = false,
    respectReducedMotion = true,
  } = SITE_CONFIG.motion ?? {};

  const motionTokens = readMotionTokens(doc, view);
  const motionPreference = typeof view.matchMedia === 'function'
    ? view.matchMedia('(prefers-reduced-motion: reduce)')
    : null;

  let prefersReducedMotion = Boolean(respectReducedMotion && motionPreference?.matches);
  let destroyed = false;

  /* ---------- 1. 滚动进入显现：IntersectionObserver + Web Animations API ---------- */

  const revealedTargets = new WeakSet();
  const staggerDelays = new WeakMap();
  const observedTargets = new Set();
  const activeAnimations = new Set();

  /**
   * 计算同一父元素下相邻显现目标的错开延迟。
   * 只记录 WeakMap 中的延迟数字，不修改目标元素的任何属性。
   */
  const countersByParent = new WeakMap();
  for (const target of revealTargets) {
    const parent = target.parentElement ?? root;
    const index = countersByParent.get(parent) ?? 0;
    countersByParent.set(parent, index + 1);
    staggerDelays.set(target, Math.min(index, MAX_STAGGER_STEPS) * STAGGER_STEP_MS);
  }

  /**
   * 读取浏览器视口高度，用于判断哪些元素在初始化时已经在首屏内。
   * @returns {number}
   */
  function getViewportHeight() {
    return Number.isFinite(view.innerHeight) ? view.innerHeight : 0;
  }

  /**
   * 只保留初始化时位于视口下方、尚未出现在首屏的显现目标。
   * 已在视口内或上方的元素永远不进入显现队列，初始化后立即可见。
   */
  const viewportHeightAtInit = getViewportHeight();
  const eligibleTargets = revealTargets.filter((target) => {
    if (typeof target.getBoundingClientRect !== 'function') {
      return false;
    }
    return target.getBoundingClientRect().top >= viewportHeightAtInit;
  });

  let revealObserver = null;

  /**
   * 当前配置与用户偏好是否允许播放装饰性显现动画。
   * @returns {boolean}
   */
  function isRevealAllowed() {
    return !destroyed && enableDecorativeMotion === true && !prefersReducedMotion;
  }

  /**
   * 仅断开显现观察器，不影响已经启动的动画。
   */
  function disconnectRevealObserver() {
    if (revealObserver) {
      revealObserver.disconnect();
      revealObserver = null;
    }
    observedTargets.clear();
  }

  /**
   * 取消所有仍在播放的显现动画。
   * WAAPI 使用 fill: 'backwards'，取消后元素会立即回到原本的可见样式，
   * 不会出现半透明或位移残留。
   */
  function cancelActiveAnimations() {
    for (const animation of Array.from(activeAnimations)) {
      try {
        animation.cancel();
      } catch {
        // 动画可能已经结束或被浏览器回收，忽略即可
      }
    }
    activeAnimations.clear();
  }

  /**
   * 停止显现流程；需要时同时取消进行中的动画（用于用户切换“减少动效”）。
   * @param {boolean} cancelAnimations
   */
  function stopReveal(cancelAnimations) {
    disconnectRevealObserver();
    if (cancelAnimations) {
      cancelActiveAnimations();
    }
  }

  /**
   * 对单个目标播放一次性的淡入 + 轻微上移动画。
   * 使用 Web Animations API，不写入内联样式、不添加 CSS 类；
   * fill: 'backwards' 保证延迟期间保持起始帧，结束后自动回到自然样式。
   *
   * @param {Element} target
   * @param {number} delay
   */
  function animateTarget(target, delay) {
    if (!isRevealAllowed() || revealedTargets.has(target) || typeof target.animate !== 'function') {
      return;
    }

    // 先记录为已显现，任何后续交叉回调都不会重复播放
    revealedTargets.add(target);

    const keyframes = [
      { opacity: 0, transform: `translate3d(0, ${motionTokens.distance}, 0)` },
      { opacity: 1, transform: 'translate3d(0, 0, 0)' },
    ];

    let animation;
    try {
      animation = target.animate(keyframes, {
        duration: motionTokens.duration,
        delay,
        easing: motionTokens.easing,
        fill: 'backwards',
        iterations: 1,
      });
    } catch {
      // 动画失败时内容仍保持原本可见状态
      return;
    }

    if (!animation) {
      return;
    }

    activeAnimations.add(animation);
    const removeFromActive = () => activeAnimations.delete(animation);
    animation.onfinish = removeFromActive;
    animation.oncancel = removeFromActive;
  }

  /**
   * IntersectionObserver 回调：元素进入视口附近时取消观察并播放一次显现。
   *
   * @param {IntersectionObserverEntry[]} entries
   */
  function handleIntersection(entries) {
    for (const entry of entries) {
      if (!entry.isIntersecting) {
        continue;
      }

      const target = entry.target;
      if (revealObserver) {
        revealObserver.unobserve(target);
      }
      observedTargets.delete(target);

      if (revealedTargets.has(target) || !isRevealAllowed()) {
        continue;
      }

      animateTarget(target, staggerDelays.get(target) ?? 0);
    }

    // 所有目标都已处理完时释放观察器
    if (revealObserver && observedTargets.size === 0) {
      revealObserver.disconnect();
      revealObserver = null;
    }
  }

  /**
   * 创建观察器并观察尚未处理的、位于首屏以下的目标。
   * 若 IntersectionObserver 或元素动画 API 不可用，则静默退出、内容保持显示。
   */
  function startReveal() {
    if (revealObserver || !isRevealAllowed()) {
      return;
    }

    const Observer = view.IntersectionObserver ?? globalThis.IntersectionObserver;
    if (typeof Observer !== 'function') {
      // 浏览器不支持 IntersectionObserver：所有内容已经可见，无需降级隐藏
      return;
    }

    const pendingTargets = eligibleTargets.filter((target) => !revealedTargets.has(target));
    if (pendingTargets.length === 0) {
      return;
    }

    // 旧浏览器没有元素动画 API 时同样直接不播放，内容保持可见
    if (typeof pendingTargets[0].animate !== 'function') {
      return;
    }

    try {
      revealObserver = new Observer(handleIntersection, {
        root: null,
        // 提前约 10% 视口高度开始显现，进入时过渡已在进行，减少突然出现的感觉
        rootMargin: '0px 0px 10% 0px',
        threshold: 0,
      });
    } catch {
      revealObserver = null;
      return;
    }

    const currentViewportHeight = getViewportHeight();

    for (const target of pendingTargets) {
      // 用户可能在初始化后已经滚动：此刻已进入视口的元素直接视为可见，不再补动画
      const rect = target.getBoundingClientRect();
      if (rect.top < currentViewportHeight) {
        revealedTargets.add(target);
        continue;
      }

      observedTargets.add(target);
      revealObserver.observe(target);
    }

    if (observedTargets.size === 0) {
      revealObserver.disconnect();
      revealObserver = null;
    }
  }

  /**
   * 响应系统“减少动态效果”偏好的实时变化：
   * - 开启时立刻取消显现观察器与正在播放的动画，回到完全静态；
   * - 关闭时重新观察尚未显现的首屏以下目标。
   *
   * @param {MediaQueryListEvent} event
   */
  function handleMotionPreferenceChange(event) {
    prefersReducedMotion = Boolean(event.matches);

    if (!enableDecorativeMotion) {
      return;
    }

    if (prefersReducedMotion) {
      stopReveal(true);
    } else {
      startReveal();
    }
  }

  /* ---------- 2. 吸顶导航滚动状态增强 ---------- */

  let initialHeaderScrolled = false;
  let headerFrameId = null;
  let headerFrameScheduled = false;
  let headerFrameUsesRaf = false;

  if (header) {
    initialHeaderScrolled = header.classList.contains(SCROLLED_CLASS);
  }

  /**
   * 根据当前滚动位置切换 .site-header--scrolled。
   * 只操作这个类名，不触碰 navigation.js 负责的 .site-header--open、
   * aria-expanded 或按钮文字；两者同时存在时由 CSS 决定视觉优先级。
   */
  function updateHeaderState() {
    if (!header || destroyed) {
      return;
    }

    const scrollTop = typeof view.scrollY === 'number'
      ? view.scrollY
      : (typeof view.pageYOffset === 'number' ? view.pageYOffset : 0);

    header.classList.toggle(SCROLLED_CLASS, scrollTop > HEADER_SCROLL_THRESHOLD);
  }

  /**
   * 滚动事件只负责预约一帧；真正的类名切换在 requestAnimationFrame 中执行，
   * 避免每个滚动事件都读写 DOM 造成抖动。
   */
  function handleScroll() {
    if (headerFrameScheduled) {
      return;
    }

    headerFrameScheduled = true;

    if (typeof view.requestAnimationFrame === 'function') {
      headerFrameUsesRaf = true;
      headerFrameId = view.requestAnimationFrame(() => {
        headerFrameId = null;
        headerFrameScheduled = false;
        headerFrameUsesRaf = false;
        updateHeaderState();
      });
    } else {
      // 极旧环境的回退：仍按帧合并更新，不增加额外的高频定时器
      headerFrameUsesRaf = false;
      headerFrameId = setTimeout(() => {
        headerFrameId = null;
        headerFrameScheduled = false;
        updateHeaderState();
      }, 16);
    }
  }

  /**
   * 清理控制器：断开观察器、取消动画、移除全部事件监听器、取消预约的帧，
   * 并把导航类名恢复到初始化前的状态。可重复调用。
   */
  function destroy() {
    if (destroyed) {
      return;
    }

    destroyed = true;

    stopReveal(true);

    if (motionPreference && typeof motionPreference.removeEventListener === 'function') {
      motionPreference.removeEventListener('change', handleMotionPreferenceChange);
    }

    if (header) {
      view.removeEventListener('scroll', handleScroll);

      if (headerFrameId !== null) {
        if (headerFrameUsesRaf && typeof view.cancelAnimationFrame === 'function') {
          view.cancelAnimationFrame(headerFrameId);
        } else {
          clearTimeout(headerFrameId);
        }
        headerFrameId = null;
        headerFrameScheduled = false;
        headerFrameUsesRaf = false;
      }

      header.classList.toggle(SCROLLED_CLASS, initialHeaderScrolled);
    }

    motionInstances.delete(root);
  }

  const controller = Object.freeze({
    destroy,
    refreshHeader: updateHeaderState,
  });

  motionInstances.set(root, controller);

  // 初始化：先注册偏好变化监听，再启动显现与导航滚动状态
  if (enableDecorativeMotion && respectReducedMotion && motionPreference
    && typeof motionPreference.addEventListener === 'function') {
    motionPreference.addEventListener('change', handleMotionPreferenceChange);
  }

  startReveal();

  if (header) {
    view.addEventListener('scroll', handleScroll, { passive: true });
    updateHeaderState();
  }

  return controller;
}

export default initMotion;
