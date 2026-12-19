import { eventBus } from '../core/EventSystem'
import type { GameFlowState } from '../core/EventSystem'
import { keysOf, keysOfAll } from './keyLabels'

/**
 * The slice of `GameSession` the manual drives; `GameSession` satisfies it
 * structurally, and tests can pass a stub.
 */
export interface ManualController {
  readonly state: GameFlowState
  openManual(): void
  closeManual(): void
}

/** One line of the manual: prose, or a control row naming the keys it describes. */
interface ManualLine {
  /** The keys in display form ('Q / E', 'WASD'); absent on a prose line. */
  readonly keys?: string
  readonly text: string
}

interface ManualSection {
  readonly title: string
  readonly lines: readonly ManualLine[]
}

/**
 * The manual's content: how the game is played, rules only, no tuning
 * numbers. Bound keys are looked up here, so the text follows `ACTIONS`.
 */
function manualSections(): ManualSection[] {
  return [
    {
      title: '目标',
      lines: [
        { text: '每一关从起点出发，走进终点那根发光的信标柱即过关。' },
        { text: '关卡里没有检查点：死亡后本关从头再来，积木、探照灯和血蓝都恢复原状。' },
      ],
    },
    {
      title: '角色',
      lines: [
        { keys: keysOfAll('moveForward', 'moveLeft', 'moveBackward', 'moveRight'), text: '移动' },
        { keys: keysOf('jump'), text: '跳跃' },
        { keys: '右键拖拽', text: '转动视角' },
        { keys: keysOf('toggleViewMode'), text: '切换第一 / 第三人称' },
        { keys: keysOf('toggleLevelMenu'), text: '暂停并打开选关菜单，再按一次继续' },
        { text: '角色不会上台阶：顶面比脚下高的积木都是墙，要跳上去。' },
      ],
    },
    {
      title: '积木',
      lines: [
        {
          text: '场景由积木搭成。只有顶上没有压着别的积木、并且离角色不远的积木才能操作：鼠标指上去时，绿框表示可以选，红框表示不行。',
        },
        { keys: '左键单击', text: '选中 / 松开积木' },
        { text: '选中后积木悬在空中不再下落，直到松开；角色离它太远会自动松手。' },
        {
          keys: '滚轮',
          text: '沿当前轴拉伸或缩短（水平方向从中间向两端伸缩，竖直方向底面不动）',
        },
        {
          keys: keysOf('cycleStretchAxis'),
          text: '切换拉伸轴（一条水平轴，到另一条，再到竖直轴，循环）',
        },
        {
          keys: `${keysOf('rotateBlockLeft')} / ${keysOf('rotateBlockRight')}`,
          text: '逆时针 / 顺时针旋转（按住连续转）',
        },
        {
          keys: keysOfAll(
            'moveBlockForward',
            'moveBlockBackward',
            'moveBlockLeft',
            'moveBlockRight',
          ),
          text: '按角色的朝向前后左右移动积木',
        },
        { keys: `${keysOf('raiseBlock')} / ${keysOf('lowerBlock')}`, text: '升高 / 降低' },
        {
          text: '积木不会穿进别的积木或角色：被挡住就停在原地，先挪开或换个方向；也推不到离角色太远的地方。',
        },
        { text: '松手后没有支撑的积木会下落，落稳后可以踩上去，用积木搭台阶、架桥、砌墙。' },
      ],
    },
    {
      title: '法力（蓝条）',
      lines: [
        { text: '选中积木期间持续消耗法力；拉伸、旋转、移动另外计费，积木越大越费。' },
        { text: '法力耗尽时积木自动松手；见底之后选不了新的积木，要等它恢复一些。' },
        { text: '没有选中积木时法力才会恢复。' },
      ],
    },
    {
      title: '生命（红条）',
      lines: [
        { text: '血量不会自己恢复，只有重开本关或死亡重来时回满。' },
        {
          text: '探照灯：光柱绕着灯不停旋转，扫到角色就持续掉血。积木会挡光，站进积木的影子里就安全；也可以挪动积木，给自己挡出一条路。',
        },
        { text: '跌落：从太高的地方落地会受伤。' },
        { text: '砸头：下落的积木砸到头顶会受伤，别站在悬空积木的正下方。' },
        { text: '掉出关卡（落到地图底下）直接死亡。' },
      ],
    },
  ]
}

/**
 * The user manual: a 用户手册 button in the bottom-right corner (where the
 * key hints used to be) and a full-screen sheet with the whole gameplay on
 * it, driven by `game:stateChanged`.
 *
 * - `menu` / `playing`: the corner button shows. Clicking it asks the
 *   controller to open the manual, which pauses the game.
 * - `manual`: the sheet covers the screen, including the level select it can
 *   be opened from. Its 返回 button asks the controller to close it again, so
 *   the game continues where it was left.
 * - `cleared`: neither shows; the dialog already offers what comes next.
 *
 * The root ignores pointer events; only the button and the sheet take clicks,
 * and those never reach the scene because `InputManager` drops mouse events
 * whose target is not the canvas.
 */
export class Manual {
  private readonly controller: ManualController
  private readonly root: HTMLDivElement
  private readonly openButton: HTMLButtonElement
  private readonly panel: HTMLDivElement
  private readonly unsubscribeStateChanged: () => void
  private isDisposed = false

  /**
   * Create the manual overlay and mount it into `container`.
   * @param controller The flow state machine this manual reads and drives.
   * @param container DOM element that hosts the overlay (defaults to `document.body`).
   */
  constructor(controller: ManualController, container: HTMLElement = document.body) {
    this.controller = controller

    this.root = document.createElement('div')
    this.root.className = 'manual'

    this.openButton = document.createElement('button')
    this.openButton.className = 'manual__open'
    this.openButton.textContent = '用户手册'
    this.openButton.addEventListener('click', () => this.controller.openManual())

    this.panel = document.createElement('div')
    this.panel.className = 'manual__panel'

    const sheet = document.createElement('div')
    sheet.className = 'manual__sheet'

    const title = document.createElement('div')
    title.className = 'manual__title'
    title.textContent = '用户手册'

    const content = document.createElement('div')
    content.className = 'manual__content'
    for (const section of manualSections()) {
      content.appendChild(this.addSection(section))
    }

    const backButton = document.createElement('button')
    backButton.className = 'manual__back'
    backButton.textContent = '返回'
    backButton.addEventListener('click', () => this.controller.closeManual())

    sheet.append(title, content, backButton)
    this.panel.appendChild(sheet)

    this.root.append(this.openButton, this.panel)
    container.appendChild(this.root)

    this.unsubscribeStateChanged = eventBus.on('game:stateChanged', () => this.syncState())
    // Match the session's state at construction time (startup = menu).
    this.syncState()
  }

  /** Unsubscribe from state changes and remove the overlay. */
  dispose(): void {
    if (this.isDisposed) return

    this.unsubscribeStateChanged()
    this.root.remove()
    this.isDisposed = true
  }

  /** Show the sheet while the manual is open, and the button only where it can be used. */
  private syncState(): void {
    if (this.isDisposed) return

    const { state } = this.controller
    this.panel.classList.toggle('manual__panel--visible', state === 'manual')
    this.openButton.classList.toggle(
      'manual__open--hidden',
      state !== 'menu' && state !== 'playing',
    )
  }

  /** Add one titled section: a heading over its lines of prose and controls. */
  private addSection(section: ManualSection): HTMLDivElement {
    const element = document.createElement('div')
    element.className = 'manual__section'

    const heading = document.createElement('div')
    heading.className = 'manual__heading'
    heading.textContent = section.title

    const list = document.createElement('ul')
    list.className = 'manual__list'
    for (const { keys, text } of section.lines) {
      const item = document.createElement('li')
      item.className = 'manual__item'
      if (keys !== undefined) {
        // A control row lines its keys up in a column of their own.
        item.classList.add('manual__item--control')
        const keyCell = document.createElement('span')
        keyCell.className = 'manual__keys'
        keyCell.textContent = keys
        item.appendChild(keyCell)
      }
      item.appendChild(document.createTextNode(text))
      list.appendChild(item)
    }

    element.append(heading, list)
    return element
  }
}
