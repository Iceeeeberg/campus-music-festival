/**
 * AFTER HOURS · 夜幕后场 — 活动倒计时模块
 *
 * 当前页面检查结论（重要）：
 * - index.html 中没有任何倒计时容器、数字元素或状态元素（不存在 countdown、
 *   data-countdown-* 等结构）。
 * - js/config.js 只包含 site、demoMode、registration、navigation、motion，
 *   没有活动开始日期配置。
 * - css/sections.css 中没有倒计时布局或数字样式（只有 tokens.css 的注释里
 *   提到等宽数字可用于倒计时）。
 *
 * 因此本模块不会创建任何倒计时区块、不会向页面注入新的 HTML，也不会
 * 编造或写死活动日期。在当前页面中调用 initCountdown() 会安全返回 null。
 * 它只会在页面之后真正提供下列结构时自动生效：
 *
 *   <div class="countdown" data-countdown data-countdown-target="活动开始时间">
 *     <span data-countdown-unit="days">00</span>
 *     <span data-countdown-unit="hours">00</span>
 *     <span data-countdown-unit="minutes">00</span>
 *     <span data-countdown-unit="seconds">00</span>
 *     <p data-countdown-status role="status" aria-live="polite"></p>
 *   </div>
 *
 * 约定：
 * - 容器：.countdown 或 [data-countdown]；不会新建容器。
 * - 活动开始时间（二选一，优先前者）：
 *   1. 容器上的 data-countdown-target 属性；
 *   2. 容器内已有的 <time datetime="..."> 元素。
 *   日期字符串必须能被 Date.parse() 解析，并建议带时区偏移；本模块不推断、
 *   不补全、不修改日期，也不请求网络时间。
 * - 数字：容器内已有的四个 [data-countdown-unit="days|hours|minutes|seconds"]；
 *   缺少任意一个或容器时安全退出，不设置定时器。
 * - 状态文字：可选的 [data-countdown-status]；活动开始或日期无效时更新其文本。
 * - data-countdown-state 会同步为 running / started / invalid，便于 CSS 或调试使用。
 *
 * 动效说明：倒计时仅每秒更新文本，不添加动画、跳动或平滑滚动效果，
 * 不影响 prefers-reduced-motion 用户。
 */

const CONTAINER_SELECTOR = '[data-countdown], .countdown';
const STATUS_SELECTOR = '[data-countdown-status]';
const UNIT_NAMES = ['days', 'hours', 'minutes', 'seconds'];

const STATE_RUNNING = 'running';
const STATE_STARTED = 'started';
const STATE_INVALID = 'invalid';

const MESSAGE_STARTED = '活动已开始，倒计时结束。';
const MESSAGE_INVALID = '活动时间无效，倒计时暂不可用。';

/* 已经初始化过的倒计时容器：同一容器只保留一个控制器和一个定时器 */
const countdownInstances = new WeakMap();

/**
 * 把剩余毫秒数拆分为天、小时、分钟、秒。
 * 使用向下取整：显示的是完整剩余秒数，活动开始后由调用方展示 started 状态。
 *
 * @param {number} remainingMs 距离目标时间的毫秒数（必须为正数）
 * @returns {{ days: number, hours: number, minutes: number, seconds: number }}
 */
function splitRemainingTime(remainingMs) {
  const totalSeconds = Math.floor(remainingMs / 1000);
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return { days, hours, minutes, seconds };
}

/**
 * 将数字格式化为至少两位的数字字符串（例如 3 → "03"，123 → "123"）。
 *
 * @param {number} value
 * @returns {string}
 */
function formatUnit(value) {
  return String(value).padStart(2, '0');
}

/**
 * 从已有容器读取活动开始时间文本。
 * 只读取页面提供的属性或 <time datetime>，绝不在此处硬编码日期。
 *
 * @param {Element} container
 * @returns {string} 原始日期字符串；找不到时返回空字符串
 */
function readTargetText(container) {
  const dataTarget = container.getAttribute('data-countdown-target');
  if (typeof dataTarget === 'string' && dataTarget.trim() !== '') {
    return dataTarget.trim();
  }

  const timeElement = container.querySelector('time[datetime]');
  if (!timeElement) {
    return '';
  }

  return (timeElement.getAttribute('datetime') || '').trim();
}

/**
 * 初始化已有倒计时区域。
 *
 * @param {Document|Element|null} [root] 查找倒计时容器的根节点，默认为当前 document；
 *   也可以直接传入 .countdown / [data-countdown] 元素。
 * @returns {Readonly<{
 *   container: Element,
 *   units: Readonly<{ days: Element, hours: Element, minutes: Element, seconds: Element }>,
 *   statusElement: Element|null,
 *   update: () => void,
 *   destroy: () => void,
 *   isRunning: () => boolean
 * }> | null} 初始化成功返回控制器；缺少容器、缺少数字元素或日期无效时返回 null。
 */
export function initCountdown(
  root = typeof document !== 'undefined' ? document : null,
) {
  // 根节点不可用时安全退出，不抛出错误
  if (!root || typeof root.querySelector !== 'function') {
    return null;
  }

  // 允许传入 document，也允许直接传入倒计时容器
  const container = root.matches?.(CONTAINER_SELECTOR)
    ? root
    : root.querySelector(CONTAINER_SELECTOR);

  if (!container) {
    // 当前 AFTER HOURS 页面会走到这里：没有现成容器，直接退出，不创建区块
    return null;
  }

  // 幂等保护：同一个容器重复调用直接返回已有控制器，不重复设置定时器
  const existingController = countdownInstances.get(container);
  if (existingController) {
    return existingController;
  }

  // 只使用页面中已经存在的四个数字元素，不创建新的 DOM 节点
  const unitElements = {};
  for (const unit of UNIT_NAMES) {
    const element = container.querySelector(`[data-countdown-unit="${unit}"]`);
    if (!element) {
      // 显示结构不完整时安全退出，不残留定时器或监听器
      return null;
    }
    unitElements[unit] = element;
  }
  const units = Object.freeze(unitElements);

  const statusElement = container.querySelector(STATUS_SELECTOR);
  const doc = container.ownerDocument ?? root.ownerDocument ?? null;
  if (!doc) {
    return null;
  }
  const view = doc.defaultView ?? null;

  // 时钟与定时器：优先使用容器所属窗口，方便在 iframe 等环境中正确清理
  const timers = {
    setInterval: typeof view?.setInterval === 'function'
      ? view.setInterval.bind(view)
      : globalThis.setInterval.bind(globalThis),
    clearInterval: typeof view?.clearInterval === 'function'
      ? view.clearInterval.bind(view)
      : globalThis.clearInterval.bind(globalThis),
  };

  const targetText = readTargetText(container);
  const targetTime = targetText === '' ? Number.NaN : Date.parse(targetText);

  /**
   * 显示“日期无效”状态，然后保持无定时器。
   * 不改动容器之外的任何页面内容。
   */
  function showInvalidState() {
    container.setAttribute('data-countdown-state', STATE_INVALID);
    for (const unit of UNIT_NAMES) {
      units[unit].textContent = '--';
    }
    if (statusElement) {
      statusElement.textContent = MESSAGE_INVALID;
    }
  }

  // 目标日期无效（缺失或无法解析）：显示错误状态（若存在状态元素），安全退出
  if (!Number.isFinite(targetTime)) {
    showInvalidState();
    return null;
  }

  let destroyed = false;
  let state = STATE_RUNNING;
  let intervalId = null;

  /**
   * 根据当前状态、页面可见性与是否销毁来启动或停止定时器。
   * 这是唯一定时器入口，保证不会同时存在多个 interval。
   */
  function syncTimer() {
    const shouldTick = !destroyed && state === STATE_RUNNING && !doc.hidden;

    if (shouldTick && intervalId === null) {
      intervalId = timers.setInterval(updateCountdown, 1000);
      return;
    }

    if (!shouldTick && intervalId !== null) {
      timers.clearInterval(intervalId);
      intervalId = null;
    }
  }

  /**
   * 立即计算并刷新显示。
   *
   * - 剩余时间大于 0：写入天/小时/分钟/秒，保持 running 并在页面可见时确保定时器存在；
   * - 剩余时间小于等于 0：写入 00，切换为 started，显示明确状态并停止定时器。
   */
  function updateCountdown() {
    if (destroyed) {
      return;
    }

    const remainingMs = targetTime - Date.now();

    if (remainingMs <= 0) {
      state = STATE_STARTED;
      container.setAttribute('data-countdown-state', STATE_STARTED);

      for (const unit of UNIT_NAMES) {
        units[unit].textContent = '00';
      }

      if (statusElement) {
        statusElement.textContent = MESSAGE_STARTED;
      }

      // started 状态会让 syncTimer() 清理唯一的活动定时器
      syncTimer();
      return;
    }

    const remaining = splitRemainingTime(remainingMs);
    state = STATE_RUNNING;
    container.setAttribute('data-countdown-state', STATE_RUNNING);

    for (const unit of UNIT_NAMES) {
      units[unit].textContent = formatUnit(remaining[unit]);
    }

    // 若页面当前可见且尚未设置定时器，则立即启动；已存在时不会重复创建
    syncTimer();
  }

  /**
   * 监听页面可见性：
   * - 隐藏时停止定时器，避免后台每秒无意义更新；
   * - 可见时立即刷新一次（可能已经跨过开始时间），再按需恢复每秒更新。
   */
  function handleVisibilityChange() {
    if (destroyed) {
      return;
    }

    if (doc.hidden) {
      syncTimer();
    } else {
      updateCountdown();
    }
  }

  /**
   * 清理函数：移除定时器与所有由本模块绑定的事件监听器。
   * 由控制器.destroy() 或页面 pagehide 时自动调用，多次调用安全。
   */
  function destroy() {
    if (destroyed) {
      return;
    }

    destroyed = true;

    // destroyed 为 true 时，syncTimer() 会清理唯一的活动定时器
    syncTimer();

    if (typeof doc?.removeEventListener === 'function') {
      doc.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    if (typeof view?.removeEventListener === 'function') {
      view.removeEventListener('pagehide', destroy);
    }

    // 允许清理后再次初始化（例如从离开页面后的缓存恢复时重新调用）
    countdownInstances.delete(container);
  }

  const controller = Object.freeze({
    container,
    units,
    statusElement,
    update: updateCountdown,
    destroy,
    isRunning: () => !destroyed && state === STATE_RUNNING,
  });

  // 先登记控制器，再启动首次渲染与定时器
  countdownInstances.set(container, controller);

  if (typeof doc?.addEventListener === 'function') {
    doc.addEventListener('visibilitychange', handleVisibilityChange);
  }
  if (typeof view?.addEventListener === 'function') {
    view.addEventListener('pagehide', destroy);
  }

  // 初始化时立即更新一次，不等第一秒；若已开始/页面不可见，syncTimer 会正确停止定时器
  updateCountdown();

  return controller;
}

export default initCountdown;
