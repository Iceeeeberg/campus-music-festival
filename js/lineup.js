/**
 * AFTER HOURS · 夜幕后场 — 演出阵容交互模块
 *
 * 当前页面结构检查结论（重要）：
 * 1. .lineup__grid 中有 5 张 <article class="artist-card">，每张只包含
 *    音乐风格、艺人名称和演出时间，没有任何链接、按钮或详情容器。
 * 2. css/sections.css 中 .artist-card 只有静态视觉样式，没有定义
 *    :hover、:focus-visible 或 :focus-within 等卡片交互状态。
 * 3. 当前也没有可以在不虚构信息的前提下展开的详情内容。
 *
 * 因此本模块采用“尊重语义、按需增强”的做法：
 * - 找出演出阵容容器与全部卡片，供初始化流程确认结构；
 * - 纯展示卡片保持为不可聚焦的 <article>：不添加 tabindex、role="button"、
 *   点击监听或弹窗，也不使用 JS 内联样式制造“看起来能点”的悬停/按压效果；
 * - 键盘与读屏用户按正常阅读顺序即可读到全部演出资料，阅读顺序不被改变；
 * - 如果将来在卡片内加入真实的详情链接或按钮（例如“查看详情”），
 *   模块会自动把这些控件与对应艺人名称关联起来，补充无障碍描述，
 *   其余悬停/聚焦视觉反馈由 base.css 的 :focus-visible、a:hover 与
 *   components.css 的 .btn 状态负责，无需伪造样式。
 *
 * 说明：当前 HTML 没有真实交互控件，因此本模块不会给任何卡片绑定事件，
 * 也不会有重复绑定的问题；重复调用 initLineup() 会返回同一个控制器。
 */

/* 只把这些真正可操作的 HTML 元素视为交互控件 */
const INTERACTIVE_CONTROL_SELECTOR = 'a[href], button:not([disabled]), [role="button"], summary';

/**
 * 记录已经初始化过的阵容网格。
 * 键为 .lineup__grid，值为返回给调用方的只读控制器。
 */
const lineupInstances = new WeakMap();

/**
 * 取卡片中用于表示艺人名称的标题元素。
 * 当前模板中为 <h3 class="artist-card__name" id="artist-...">。
 *
 * @param {Element} card
 * @returns {Element|null}
 */
function findArtistHeading(card) {
  return card.querySelector('.artist-card__name');
}

/**
 * 为卡片内已有的真实交互控件补充“艺人名称”无障碍描述。
 *
 * 只把艺人标题的 id 追加到 aria-describedby，不修改控件文字、
 * 可访问名称、角色或 tabindex，也不新增任何视觉样式。
 * 当前 HTML 没有交互控件，此函数只在未来模板加入链接/按钮时才会生效。
 *
 * @param {Element} control 卡片内已有的链接、按钮等真实控件
 * @param {Element|null} heading 对应艺人名称标题
 */
function addArtistDescription(control, heading) {
  if (!heading || !heading.id) {
    return;
  }

  const describedBy = (control.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter(Boolean);

  if (!describedBy.includes(heading.id)) {
    describedBy.push(heading.id);
    control.setAttribute('aria-describedby', describedBy.join(' '));
  }
}

/**
 * 初始化演出阵容区域。
 *
 * 特点：
 * - 只读取与校验结构，不修改名称、风格、时间等任何演出资料；
 * - 不移动、复制或重排 DOM 节点，不改变键盘阅读顺序；
 * - 不绑定任何会改变卡片语义的点击事件，也不创建详情弹窗；
 * - 对同一个阵容网格重复调用时直接返回已有控制器，避免重复初始化。
 *
 * @param {Document|Element|null} [root] 查找阵容的根节点，默认为当前 document。
 *   也可以直接传入 .lineup 元素。
 * @returns {Readonly<{
 *   cards: readonly Element[],
 *   staticCards: readonly Element[],
 *   interactiveCards: readonly Element[],
 *   interactiveControls: readonly Element[]
 * }> | null} 初始化成功返回只读控制器；缺少区块或卡片时返回 null。
 */
export function initLineup(
  root = typeof document !== 'undefined' ? document : null,
) {
  // 缺少可查询的根节点：安全退出，不抛出错误
  if (!root || typeof root.querySelector !== 'function') {
    return null;
  }

  // 允许传入整个 document，也允许直接传入 .lineup 容器
  const lineup = root.matches?.('.lineup')
    ? root
    : root.querySelector('.lineup');

  if (!lineup) {
    return null;
  }

  const grid = lineup.querySelector('.lineup__grid');
  if (!grid) {
    return null;
  }

  // 幂等保护：同一个网格第二次初始化直接返回原控制器
  const existingController = lineupInstances.get(grid);
  if (existingController) {
    return existingController;
  }

  const cards = Array.from(grid.querySelectorAll('.artist-card'));

  // 没有卡片时不标记为已初始化，便于之后内容补充后再次尝试
  if (cards.length === 0) {
    return null;
  }

  const staticCards = [];
  const interactiveCards = [];
  const interactiveControls = [];

  for (const card of cards) {
    // 只查找卡片内部真实存在的交互控件；当前页面中结果为空
    const controls = Array.from(card.querySelectorAll(INTERACTIVE_CONTROL_SELECTOR));

    if (controls.length === 0) {
      // 纯展示卡片：保持原有 <article> 语义与不可聚焦状态，不做任何修改
      staticCards.push(card);
      continue;
    }

    // 未来若模板加入详情链接或按钮，为它们补充艺人名称作为无障碍描述
    const heading = findArtistHeading(card);
    interactiveCards.push(card);

    for (const control of controls) {
      addArtistDescription(control, heading);
      interactiveControls.push(control);
    }
  }

  // 冻结控制器与数组，避免调用方意外改写阵容数据
  const controller = Object.freeze({
    cards: Object.freeze(cards),
    staticCards: Object.freeze(staticCards),
    interactiveCards: Object.freeze(interactiveCards),
    interactiveControls: Object.freeze(interactiveControls),
  });

  lineupInstances.set(grid, controller);
  return controller;
}

export default initLineup;
