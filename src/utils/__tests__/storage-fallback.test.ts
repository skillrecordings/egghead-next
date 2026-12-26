/** @jest-environment jsdom */
import {STORAGE_FALLBACK_SCRIPT} from '@/utils/storage-fallback'

const NAMES = ['localStorage', 'sessionStorage'] as const
const real = NAMES.map((name) => Object.getOwnPropertyDescriptor(window, name)!)

afterEach(() => {
  NAMES.forEach((name, index) =>
    Object.defineProperty(window, name, real[index]),
  )
})

const refuse = (get: () => unknown) =>
  NAMES.forEach((name) =>
    Object.defineProperty(window, name, {get, configurable: true}),
  )

describe.each(NAMES)('%s', (name) => {
  test("stays the browser's own if it has one", () => {
    const own = window[name]
    own.setItem('a', '1')
    window.eval(STORAGE_FALLBACK_SCRIPT)
    expect(window[name]).toBe(own)
    expect(window[name].getItem('a')).toBe('1')
    own.clear()
  })

  test.each([
    [
      'refused',
      () => {
        throw new Error('Access is denied for this document.')
      },
    ],
    ['missing', () => null],
  ])('lasts as long as the page if it is %s', (_, get) => {
    refuse(get)
    window.eval(STORAGE_FALLBACK_SCRIPT)
    const storage = window[name]
    expect(storage.getItem('a')).toBeNull()
    expect(storage.getItem('toString')).toBeNull()
    storage.setItem('a', 1 as any)
    storage.setItem('b', '')
    expect(storage.getItem('a')).toBe('1')
    expect(storage.getItem('b')).toBe('')
    expect(storage).toHaveLength(2)
    expect([storage.key(0), storage.key(1), storage.key(2)]).toEqual([
      'a',
      'b',
      null,
    ])
    // Some read it as an object.
    expect(storage.a).toBe('1')
    expect(Object.keys(storage)).toEqual(['a', 'b'])
    expect('c' in storage).toBe(false)
    // These would break it.
    storage.setItem('getItem', 'x')
    storage.setItem('length', '9')
    storage.removeItem('a')
    expect(storage.getItem('a')).toBeNull()
    storage.clear()
    expect(storage).toHaveLength(0)
  })

  test('stays if it is only full', () => {
    const own = window[name]
    own.setItem('a', '1')
    const set = jest
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('QuotaExceededError')
      })
    window.eval(STORAGE_FALLBACK_SCRIPT)
    set.mockRestore()
    expect(window[name]).toBe(own)
    expect(window[name].getItem('a')).toBe('1')
    own.clear()
  })

  test('is left alone if it cannot be replaced', () => {
    refuse(() => {
      throw new Error('Access is denied for this document.')
    })
    const define = jest
      .spyOn(Object, 'defineProperty')
      .mockImplementation(() => {
        throw new TypeError('Cannot redefine property')
      })
    const run = () => window.eval(STORAGE_FALLBACK_SCRIPT)
    try {
      expect(run).not.toThrow()
    } finally {
      define.mockRestore()
    }
    expect(() => window[name]).toThrow('Access is denied')
  })

  test('is not shared with the other one', () => {
    refuse(() => null)
    window.eval(STORAGE_FALLBACK_SCRIPT)
    window.localStorage.setItem('a', '1')
    expect(window.sessionStorage.getItem('a')).toBeNull()
  })
})
