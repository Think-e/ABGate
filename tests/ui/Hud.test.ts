// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ACTIONS, type ActionName } from '../../src/core/InputManager'
import type { Manipulation } from '../../src/entities/Manipulation'
import { PlayerVitals } from '../../src/entities/PlayerVitals'
import { Hud } from '../../src/ui/Hud'
import { FakeLoopHost } from '../helpers/FakeLoopHost'

let host: FakeLoopHost
let vitals: PlayerVitals
let hud: Hud
let container: HTMLElement

beforeEach(() => {
  vi.useFakeTimers()
  host = new FakeLoopHost()
  vitals = new PlayerVitals()
  container = document.createElement('div')
  document.body.appendChild(container)
  hud = new Hud(host.asEngine(), vitals, undefined, container)
})

afterEach(() => {
  hud.dispose()
  container.remove()
  vi.useRealTimers()
})

describe('Hud', () => {
  it('starts with full red and blue bars', () => {
    const fills = container.querySelectorAll<HTMLDivElement>('.hud__fill')
    const values = container.querySelectorAll<HTMLSpanElement>('.hud__value')

    expect(fills).toHaveLength(2)
    expect(fills[0].style.width).toBe('100%')
    expect(fills[1].style.width).toBe('100%')
    expect(values[0].textContent).toBe('100 / 100')
    expect(values[1].textContent).toBe('100 / 100')
  })

  it('shrinks the bars as health and mana drop', () => {
    vitals.damage(30, 'fall')
    vitals.spend(50)
    host.render()

    const fills = container.querySelectorAll<HTMLDivElement>('.hud__fill')
    const values = container.querySelectorAll<HTMLSpanElement>('.hud__value')
    expect(fills[0].style.width).toBe('70%')
    expect(values[0].textContent).toBe('70 / 100')
    expect(fills[1].style.width).toBe('50%')
    expect(values[1].textContent).toBe('50 / 100')
  })

  it('rounds partial values up so a sliver of health still reads as 1', () => {
    vitals.damage(99.5, 'fall')
    host.render()

    const values = container.querySelectorAll<HTMLSpanElement>('.hud__value')
    expect(values[0].textContent).toBe('1 / 100')
  })

  it('clamps the bars at the caps', () => {
    vitals.damage(100, 'fall') // health 0
    vitals.deplete()
    host.render()

    const fills = container.querySelectorAll<HTMLDivElement>('.hud__fill')
    expect(fills[0].style.width).toBe('0%')
    expect(fills[1].style.width).toBe('0%')
  })

  it('flashes the damage vignette on damage and fades it out', () => {
    vitals.damage(10, 'headImpact')

    const vignette = container.querySelector<HTMLDivElement>('.hud__vignette')
    expect(vignette?.classList.contains('hud__vignette--active')).toBe(true)

    vi.advanceTimersByTime(200)
    expect(vignette?.classList.contains('hud__vignette--active')).toBe(false)
  })

  it('restarts the flash instead of stacking timers on rapid damage', () => {
    const vignette = container.querySelector<HTMLDivElement>('.hud__vignette')

    vitals.damage(5, 'fall')
    vi.advanceTimersByTime(100)
    vitals.damage(5, 'fall') // second hit before the first flash ended
    vi.advanceTimersByTime(100) // only 100 ms after the second hit

    expect(vignette?.classList.contains('hud__vignette--active')).toBe(true)
    vi.advanceTimersByTime(100)
    expect(vignette?.classList.contains('hud__vignette--active')).toBe(false)
  })

  it('keeps the axis hint hidden without a manipulation system', () => {
    host.render()

    const axis = container.querySelector<HTMLDivElement>('.hud__axis')
    expect(axis?.classList.contains('hud__axis--visible')).toBe(false)
  })

  it('builds the key hints from the ACTIONS binding table', () => {
    const hints = container.querySelector<HTMLDivElement>('.hud__hints')?.textContent ?? ''
    // Labels read back out of ACTIONS: rebinding an action changes the hint.
    const letter = (action: ActionName) => ACTIONS[action][0].slice(3) // 'KeyX' -> 'X'
    expect(hints).toContain(`${letter('cycleStretchAxis')} 切换轴`)
    expect(hints).toContain(`${letter('rotateBlockLeft')} / ${letter('rotateBlockRight')} 旋转`)
    expect(hints).toContain(`${letter('raiseBlock')} / ${letter('lowerBlock')} 升降`)
    expect(hints).toContain(
      letter('moveForward') +
        letter('moveLeft') +
        letter('moveBackward') +
        letter('moveRight') +
        ' 移动',
    )
    expect(hints).toContain(`${ACTIONS.jump[0]} 跳跃`)
    expect(hints).toContain(`${ACTIONS.toggleViewMode[0]} 切换人称`)
    // The arrow glyphs are display-only labels, asserted as-is.
    expect(hints).toContain('↑↓←→ 移动')
  })

  it('names the bound stretch-axis key in the axis hint', () => {
    // Hud only reads selectedBlock and axis; a structural stub keeps this
    // display-only instead of wiring a real Manipulation.
    const manipulation = { selectedBlock: {}, axis: 'x' } as unknown as Manipulation
    hud.dispose()
    hud = new Hud(host.asEngine(), vitals, manipulation, container)
    host.render()

    const axis = container.querySelector<HTMLDivElement>('.hud__axis')!
    expect(axis.classList.contains('hud__axis--visible')).toBe(true)
    expect(axis.textContent).toContain(`${ACTIONS.cycleStretchAxis[0].slice(3)} 键切换`)
  })

  it('stops updating and removes itself on dispose()', () => {
    hud.dispose()

    expect(container.querySelector('.hud')).toBeNull()
    // A damage event after dispose must not reach the removed vignette.
    expect(() => {
      vitals.damage(10, 'fall')
    }).not.toThrow()
  })
})
