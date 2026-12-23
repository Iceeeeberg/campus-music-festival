/**
 * AFTER HOURS · 夜幕后场 — 报名表演示交互
 *
 * 职责：
 * - 拦截报名表的提交事件，始终阻止浏览器默认提交与页面刷新。
 * - 使用浏览器原生的 checkValidity() / reportValidity() 校验必填项与邮箱格式。
 * - 在表单内用已有的 .registration__notice 样式增加一个可被读屏感知的状态区域，
 *   显示演示说明、校验失败提示或演示提交成功反馈。
 *
 * 安全边界（与 SITE_CONFIG 保持一致）：
 * - 仅在 demoMode === true、报名已启用、mode === 'demo'、endpoint === null
 *   且 allowRealSubmission === false 时初始化；任何一项不满足就安全退出，
 *   绝不切换到真实报名模式。
 * - 不发起任何网络请求，不向任何地址发送数据。
 * - 不读取、不保存、不上传姓名、邮箱、学校等填写内容，也不把它们写回页面。
 * - 不读写浏览器本地存储或会话存储，不设置任何浏览器凭据。
 * - 只通过 textContent 写入固定的演示提示文本，不注入任何 HTML 字符串。
 * - 不使用系统弹窗；校验提示完全使用表单原生能力与页面内状态文本。
 * - 本模块不添加动画或平滑滚动，页面动效继续由 CSS 的
 *   prefers-reduced-motion 规则统一处理。
 *
 * 使用方式（由 js/main.js 在 DOM 就绪后调用）：
 *   import { initRegistration } from './registration.js';
 *   initRegistration();
 */

import { SITE_CONFIG } from './config.js';

const REGISTRATION_SELECTOR = '.registration';
const FORM_SELECTOR = '.registration__form';
const NOTICE_SELECTOR = '.registration__notice';

/* 动态创建的状态反馈元素 id 与固定提示文案 */
const STATUS_ELEMENT_ID = 'registration-status';
const MESSAGE_INVALID = '还差一点：请先补全必填项并检查邮箱格式。这只是演示，不会提交或保存任何信息。';
const MESSAGE_SUCCESS = '演示提交成功：这是演示报名表，当前不会提交或保存任何个人信息。';

/**
 * 记录已经初始化过的表单，避免重复绑定提交事件或重复插入状态区域。
 * 键为表单元素，值为返回给调用方的控制器。
 */
const registrationInstances = new WeakMap();

/**
 * 判断当前配置是否完整满足“纯演示报名”的安全条件。
 * 采用严格相等判断：宁可退出，也不在配置异常时继续处理表单。
 *
 * @returns {boolean}
 */
function isSafeDemoRegistration() {
  const { demoMode, registration } = SITE_CONFIG;

  return (
    demoMode === true
    && registration.enabled === true
    && registration.mode === 'demo'
    && registration.endpoint === null
    && registration.allowRealSubmission === false
  );
}

/**
 * 将反馈元素的 id 追加到表单的 aria-describedby 中，
 * 保留原有“演示表单”说明（registration-notice）并去重。
 *
 * @param {HTMLFormElement} form
 * @param {string} statusId
 */
function connectStatusDescription(form, statusId) {
  const describedBy = (form.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter(Boolean);

  if (!describedBy.includes(statusId)) {
    describedBy.push(statusId);
    form.setAttribute('aria-describedby', describedBy.join(' '));
  }
}

/**
 * 初始化报名表的演示交互。
 *
 * @param {Document|Element|null} [root] 查找报名区域的根节点，默认为当前 document。
 *   也可以直接传入 .registration 元素。
 * @returns {Readonly<{
 *   form: HTMLFormElement,
 *   statusElement: HTMLElement,
 *   notice: HTMLElement|null
 * }> | null} 初始化成功返回只读控制器；表单缺失或配置不满足演示条件时返回 null。
 */
export function initRegistration(
  root = typeof document !== 'undefined' ? document : null,
) {
  // 配置不是严格的安全演示模式：不初始化、不绑定事件，直接退出
  if (!isSafeDemoRegistration()) {
    return null;
  }

  // 根节点不可用时安全退出
  if (!root || typeof root.querySelector !== 'function') {
    return null;
  }

  // 允许传入 document，也允许直接传入 .registration 区域
  const registration = root.matches?.(REGISTRATION_SELECTOR)
    ? root
    : root.querySelector(REGISTRATION_SELECTOR);

  if (!registration) {
    return null;
  }

  const form = registration.querySelector(FORM_SELECTOR);
  if (!form) {
    return null;
  }

  // 幂等保护：同一张表单已经初始化过，直接返回已有控制器
  const existingController = registrationInstances.get(form);
  if (existingController) {
    return existingController;
  }

  const doc = form.ownerDocument ?? root.ownerDocument ?? null;
  if (!doc || typeof doc.createElement !== 'function') {
    return null;
  }

  // 记录页面原有的演示说明，仅用于返回给调用方参考，不改写其内容
  const notice = form.querySelector(NOTICE_SELECTOR);

  // 创建持久存在的状态区域：先插入空元素，提交后再更新文本，
  // 这样读屏软件能把它当作 live region 并播报状态变化。
  const statusElement = doc.createElement('p');
  statusElement.className = 'registration__notice';
  statusElement.id = STATUS_ELEMENT_ID;
  statusElement.setAttribute('role', 'status');
  statusElement.setAttribute('aria-live', 'polite');
  statusElement.setAttribute('aria-atomic', 'true');
  statusElement.dataset.state = 'idle';

  form.appendChild(statusElement);
  connectStatusDescription(form, STATUS_ELEMENT_ID);

  /**
   * 更新状态区域文本。
   * 只写入代码中固定的提示文案，不读取、不回显任何用户输入。
   *
   * @param {'invalid'|'success'} state
   * @param {string} message
   */
  function showStatus(state, message) {
    statusElement.dataset.state = state;
    statusElement.textContent = message;
  }

  /**
   * 表单提交处理器。
   * - 无论校验是否通过，第一步都阻止默认提交，页面不会刷新，也不会发出请求；
   * - 校验失败：调用原生 reportValidity() 显示浏览器提示并聚焦首个问题字段；
   * - 校验通过：只展示演示成功文案，不处理、不发送、不存储任何表单内容。
   *
   * @param {SubmitEvent} event
   */
  function handleSubmit(event) {
    event.preventDefault();

    if (!form.checkValidity()) {
      showStatus('invalid', MESSAGE_INVALID);
      form.reportValidity();
      return;
    }

    showStatus('success', MESSAGE_SUCCESS);
  }

  form.addEventListener('submit', handleSubmit);

  const controller = Object.freeze({
    form,
    statusElement,
    notice,
  });

  registrationInstances.set(form, controller);
  return controller;
}

export default initRegistration;
