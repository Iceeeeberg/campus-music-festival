/**
 * AFTER HOURS · 夜幕后场 — JavaScript 统一入口
 *
 * 职责：
 * - 按页面实际需要初始化各独立模块：导航、演出阵容、报名表、倒计时、页面动效。
 * - 对每个模块单独隔离错误：某个模块抛出异常或返回 null，不影响其余模块继续初始化。
 * - 统一保存各模块返回的控制器，提供可重复调用的 destroyApp() 清理能力。
 * - 防止重复初始化。
 *
 * 模块接口核对（未修改任何模块）：
 * - js/config.js：命名导出 SITE_CONFIG，同时默认导出同一个冻结对象；本入口不重新定义配置。
 * - navigation.js：initNavigation(root) → 控制器或 null；控制器没有 destroy()，提供 closeMenu()。
 * - lineup.js：initLineup(root) → 只读控制器或 null；没有 destroy()。
 * - registration.js：initRegistration(root) → 控制器或 null；没有 destroy()。
 * - countdown.js：initCountdown(root) → 控制器或 null；提供 destroy()。当前 HTML 没有倒计时容器，会返回 null。
 * - motion.js：initMotion(root) → 控制器或 null；提供 destroy()。
 *
 * 当前限制：
 * - index.html 尚未通过 <script type="module"> 引入本文件，因此当前打开页面时
 *   这些模块还不会执行；接入页面需要在 HTML 中添加脚本入口（不在本步修改范围）。
 * - 只有 countdown.js 与 motion.js 提供完整 destroy()。destroyApp() 会对它们调用 destroy()；
 *   对 navigation 控制器会额外调用 closeMenu() 收起可能打开的移动菜单；
 *   其余没有 destroy() 的模块在销毁结果中列为 skipped，这是既有模块接口的限制。
 *
 * 本文件只负责编排，不重复实现各模块的内部逻辑，不使用第三方库、
 * 不发起网络请求、不保存任何业务数据。
 */

import { initNavigation } from './navigation.js';
import { initLineup } from './lineup.js';
import { initRegistration } from './registration.js';
import { initCountdown } from './countdown.js';
import { initMotion } from './motion.js';

/**
 * 默认模块初始化顺序：
 * 1. navigation：先恢复导航交互；
 * 2. lineup：读取纯展示阵容结构；
 * 3. registration：初始化报名表并插入状态反馈元素；
 * 4. countdown：若页面提供倒计时结构则启动它（当前页面不存在时返回 null）；
 * 5. motion：最后观察最终稳定的页面结构并处理滚动显现与吸顶导航状态。
 *
 * 每个模块相互独立，但将 motion 放在最后可以确保它观察到的 DOM 已经是
 * 其他模块初始化后的结果。使用 Object.freeze 防止初始化列表被意外改写。
 */
const DEFAULT_MODULE_INITIALIZERS = Object.freeze([
  Object.freeze({ name: 'navigation', init: initNavigation }),
  Object.freeze({ name: 'lineup', init: initLineup }),
  Object.freeze({ name: 'registration', init: initRegistration }),
  Object.freeze({ name: 'countdown', init: initCountdown }),
  Object.freeze({ name: 'motion', init: initMotion }),
]);

const STATUS_IDLE = 'idle';
const STATUS_INITIALIZING = 'initializing';
const STATUS_ACTIVE = 'active';
const STATUS_DESTROYING = 'destroying';

/** 入口脚本的运行时状态；控制器按模块名保存在 Map 中 */
const appState = {
  status: STATUS_IDLE,
  root: null,
  controllers: new Map(),
  failures: new Map(),
};

/**
 * 取得当前入口状态的只读快照。
 * 返回的控制器对象仍是原模块返回的引用，本身不应被看作可变副本。
 *
 * @returns {Readonly<{
 *   status: string,
 *   controllers: Readonly<Record<string, unknown>>,
 *   failedModules: readonly string[]
 * }>}
 */
export function getAppStatus() {
  const controllers = Object.fromEntries(appState.controllers);

  return Object.freeze({
    status: appState.status,
    controllers: Object.freeze(controllers),
    failedModules: Object.freeze(Array.from(appState.failures.keys())),
  });
}

/**
 * 初始化全站 JavaScript 模块。
 *
 * - 默认使用 document 作为根节点；也可以显式传入根节点用于测试或局部页面。
 * - 第二个参数仅用于测试或高级场景替换初始化器，正常使用只需调用 initApp()。
 * - 已经处于初始化中、运行中或销毁中的状态时直接返回当前快照，避免重复初始化。
 * - 每个模块独立 try/catch，任何一个模块失败都不会中断后续模块。
 * - 模块返回 null 属于正常情况（例如没有对应页面元素或当前没有倒计时结构），
 *   不视为失败，也不会被保存到控制器集合。
 *
 * @param {Document|Element|null} [root] 模块查找元素使用的根节点
 * @param {ReadonlyArray<{ name: string, init: (root: Document|Element|null) => unknown }>} [moduleInitializers]
 * @returns {Readonly<{ status: string, controllers: Readonly<Record<string, unknown>>, failedModules: readonly string[] }>}
 */
export function initApp(
  root = typeof document !== 'undefined' ? document : null,
  moduleInitializers = DEFAULT_MODULE_INITIALIZERS,
) {
  // 防止入口脚本被重复调用（包括 DOMContentLoaded 后再次手动调用）
  if (appState.status !== STATUS_IDLE) {
    return getAppStatus();
  }

  appState.status = STATUS_INITIALIZING;
  appState.root = root ?? null;
  appState.controllers = new Map();
  appState.failures = new Map();

  const initializers = Array.isArray(moduleInitializers)
    ? moduleInitializers
    : DEFAULT_MODULE_INITIALIZERS;

  for (let index = 0; index < initializers.length; index += 1) {
    const initializer = initializers[index];
    const fallbackName = `module-${index + 1}`;
    const name = initializer && typeof initializer.name === 'string'
      ? initializer.name
      : fallbackName;

    try {
      if (!initializer || typeof initializer.init !== 'function') {
        throw new TypeError(`模块 ${name} 缺少可调用的初始化函数`);
      }

      const controller = initializer.init(root);

      // null / undefined 表示没有对应元素或无需初始化，属于正常结果
      if (controller !== null && controller !== undefined) {
        appState.controllers.set(name, controller);
      }
    } catch (error) {
      // 记录失败但继续初始化其余模块，避免某一个模块的异常拖垮整个页面
      appState.failures.set(name, error);
    }
  }

  appState.status = STATUS_ACTIVE;
  return getAppStatus();
}

/**
 * 统一销毁所有已成功初始化、且返回了控制器的模块。
 *
 * - 按保存顺序逐个调用：有 destroy() 的控制器执行 destroy()；
 * - navigation 控制器没有 destroy()，额外尝试调用 closeMenu() 关闭可能展开的菜单；
 * - 某个控制器的清理函数抛出异常时只记录错误并继续清理其余控制器；
 * - 清理完成后回到 idle 状态，可重复调用；再次调用 initApp() 可重新初始化。
 *
 * @returns {Readonly<{
 *   destroyed: readonly string[],
 *   skipped: readonly string[],
 *   errors: ReadonlyArray<{ name: string, error: unknown }>
 * }>}
 */
export function destroyApp() {
  // 重复销毁或尚未初始化时直接返回空结果，不抛异常
  if (appState.status !== STATUS_ACTIVE) {
    return Object.freeze({
      destroyed: Object.freeze([]),
      skipped: Object.freeze([]),
      errors: Object.freeze([]),
    });
  }

  appState.status = STATUS_DESTROYING;

  const destroyed = [];
  const skipped = [];
  const errors = [];

  // 复制一份条目再遍历，防止销毁过程中修改 Map 影响后续控制器
  for (const [name, controller] of Array.from(appState.controllers.entries())) {
    try {
      if (controller && typeof controller.destroy === 'function') {
        controller.destroy();
        destroyed.push(name);
      } else {
        // 没有完整清理接口的控制器：navigation 尽量关闭菜单，其余如实报告为 skipped
        if (name === 'navigation' && controller && typeof controller.closeMenu === 'function') {
          controller.closeMenu();
        }
        skipped.push(name);
      }
    } catch (error) {
      // 单个模块清理失败不能阻止其他模块继续清理
      errors.push(Object.freeze({ name, error }));
    }
  }

  appState.controllers.clear();
  appState.failures.clear();
  appState.root = null;
  appState.status = STATUS_IDLE;

  return Object.freeze({
    destroyed: Object.freeze(destroyed),
    skipped: Object.freeze(skipped),
    errors: Object.freeze(errors),
  });
}

/** 供默认导入使用的只读入口 API */
const mainApi = Object.freeze({
  initApp,
  destroyApp,
  getAppStatus,
});

export default mainApi;

/**
 * 自动启动：
 * - main.js 通过 <script type="module"> 引入时，模块脚本默认在 DOM 解析完成后执行；
 * - 如果它在 document 仍为 loading 时被更早引入，会等待 DOMContentLoaded 后再初始化；
 * - 在 Node 等没有 document 的环境中导入本模块时不会自动初始化，方便测试。
 */
function autoStartWhenReady() {
  if (typeof document === 'undefined') {
    return;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', () => {
      initApp(document);
    }, { once: true });
  } else {
    initApp(document);
  }
}

autoStartWhenReady();
