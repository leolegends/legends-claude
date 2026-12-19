import { describe, expect, test } from 'claude-code/testing'

import { DEFAULT_COLOR, packCells, unpackCells } from './blocks'
import type { Cell } from './blocks'
import type { Shape } from './canvas'
import { rgbOf } from './color'
import { CELL_H, CELL_W, hdScene } from './hd'
import type { Part } from './parts'
import { CRACKED_PAINT, KIND_PAINT } from './palette'
import { EMPTY_SIM, MAIN, geometry } from './sim'
import type { Geo, Sim, Worker } from './sim'
import { SPINNER } from './effects'
import { sparkAt } from './power'
import type { Tier } from './power'
import { IMAGE_SCALE, PROBE_PNG, alphaOf, backendOf, codeOf, isPixelRefusal, paintEvery, rasterCells, stageImage, stageSvg, stepsDue, zoomOf } from './stage'
import type { Abilities } from './stage'

const geo = geometry(80) as Geo
const worker = (id: string, x: number, change: Partial<Worker> = {}): Worker => ({ id, x, act: 'idle', t: 0, load: '', queue: '', busy: 0, tool: null, thinking: 0, phase: 'think', draft: null, isAsleep: false, shout: 0, ...change })
const still = (workers: Worker[], change: Partial<Sim> = {}): Sim => ({ ...EMPTY_SIM, isOn: true, tick: 8, workers, ...change })
const thinking = still([worker(MAIN, 40, { thinking: 1 })])
const CLAUDE = 0xd97757

const ALL: Abilities = { hasImage: true, hasRaster: true, hasSvg: false, pixels: 'yes' }
const DESKTOP: Abilities = { hasImage: false, hasRaster: false, hasSvg: true, pixels: 'unknown' }

describe('em que o palco é desenhado', () => {
  test('clássica é sempre texto, em qualquer tela', () => {
    expect(backendOf('classica', 'terminal', ALL)).toBe('text')
    expect(backendOf('classica', 'desktop', DESKTOP)).toBe('text')
  })

  test('automática no terminal: pixels onde o terminal os desenha, blocos onde não', () => {
    expect(backendOf('auto', 'terminal', ALL)).toBe('image')
    expect(backendOf('auto', 'terminal', { ...ALL, pixels: 'no' })).toBe('raster')
  })

  test('enquanto não se sabe se o terminal desenha pixels, blocos', () => {
    expect(backendOf('auto', 'terminal', { ...ALL, pixels: 'unknown' })).toBe('raster')
  })

  test('blocos é blocos mesmo onde há pixels', () => {
    expect(backendOf('blocos', 'terminal', ALL)).toBe('raster')
  })

  test('numa versão do Claude Code sem os elementos novos, texto', () => {
    const old: Abilities = { hasImage: false, hasRaster: false, hasSvg: false, pixels: 'unknown' }
    expect(backendOf('auto', 'terminal', old)).toBe('text')
    expect(backendOf('blocos', 'terminal', old)).toBe('text')
    expect(backendOf('auto', 'terminal', { ...ALL, hasRaster: false, pixels: 'no' })).toBe('text')
  })

  test('fora do terminal, vetor onde a tela desenha SVG; senão, texto', () => {
    expect(backendOf('auto', 'desktop', DESKTOP)).toBe('svg')
    expect(backendOf('blocos', 'desktop', DESKTOP)).toBe('svg')
    expect(backendOf('auto', 'mobile', { ...DESKTOP, hasSvg: false })).toBe('text')
  })
})

describe('o tamanho do palco', () => {
  test('o dobro só quando foi pedido', () => {
    expect(zoomOf(false, 200, 30)).toBe(1)
    expect(zoomOf(true, 200, 30)).toBe(2)
  })

  test('e só quando o mundo ainda cabe na metade das colunas', () => {
    expect(zoomOf(true, 112, 30)).toBe(2) // 56 colunas de mundo: o mínimo
    expect(zoomOf(true, 111, 30)).toBe(1)
    expect(zoomOf(true, 100, 30)).toBe(1)
  })

  test('e quando a barra tem altura para oito linhas de palco, a régua, o cabeçalho e uma folga', () => {
    expect(zoomOf(true, 200, 11)).toBe(2)
    expect(zoomOf(true, 200, 10)).toBe(1)
  })
})

describe('os passos da cena pelo relógio', () => {
  test('um quadro na hora dá um passo, e o instante anda um quadro', () => {
    expect(stepsDue(1_080, 1_000, 80)).toEqual({ steps: 1, at: 1_080 })
  })

  test('um quadro atrasado dá os passos que faltaram, sem perder o resto do atraso', () => {
    // com o engine ocupado o quadro chegou 230 ms depois: quase três quadros de 80 ms
    expect(stepsDue(1_230, 1_000, 80)).toEqual({ steps: 3, at: 1_240 })
    expect(stepsDue(1_180, 1_000, 80)).toEqual({ steps: 2, at: 1_160 })
  })

  test('um quadro adiantado não anda a cena; um pouco antes da hora já conta', () => {
    expect(stepsDue(1_030, 1_000, 80)).toEqual({ steps: 0, at: 1_000 })
    expect(stepsDue(1_065, 1_000, 80)).toEqual({ steps: 1, at: 1_080 })
  })

  test('muito atrás, a cena dá no máximo quatro passos e larga o atraso', () => {
    expect(stepsDue(9_000, 1_000, 80)).toEqual({ steps: 4, at: 9_000 })
  })

  test('sem passo anterior, ou com números estragados, um passo agora', () => {
    expect(stepsDue(5_000, 0, 80)).toEqual({ steps: 1, at: 5_000 })
    expect(stepsDue(5_000, 1_000, 0)).toEqual({ steps: 1, at: 5_000 })
  })

  test('pelo relógio, a velocidade é a mesma com quadros na hora e com quadros atrasados', () => {
    const walk = (every: number, until: number) => {
      let at = 0
      let steps = 0
      for (let now = 1_000; now <= until; now += every) {
        const due = stepsDue(now, at, 80)
        steps += due.steps
        at = due.at
      }
      return steps
    }
    // dez segundos a 80 ms: 125 passos, quer os quadros cheguem a cada 80 ms, quer a cada 230
    expect(walk(80, 11_000)).toBe(126)
    expect(Math.abs(walk(230, 11_000) - 126)).toBeLessThanOrEqual(2)
  })
})

describe('o caminho entre dois quadros', () => {
  test('vai de 0, no instante do passo, a 1, um quadro depois', () => {
    expect(alphaOf(1_000, 1_000, 125)).toBe(0)
    expect(alphaOf(1_050, 1_000, 125)).toBe(0.4)
    expect(alphaOf(1_125, 1_000, 125)).toBe(1)
  })

  test('não passa de 1 nem volta de 0, e um número estragado vale o fim do caminho', () => {
    expect(alphaOf(9_000, 1_000, 125)).toBe(1)
    expect(alphaOf(900, 1_000, 125)).toBe(0)
    expect(alphaOf(Number.NaN, 1_000, 125)).toBe(1)
    expect(alphaOf(1_050, 1_000, 0)).toBe(1)
  })

  test('o palco é repintado perto de 25 vezes por segundo, um número inteiro de vezes por quadro', () => {
    expect(paintEvery(125)).toBe(42)
    expect(paintEvery(200)).toBe(40)
    expect(paintEvery(80)).toBe(40)
    expect(paintEvery(1_000)).toBe(40)
    expect(paintEvery(30)).toBe(30)
  })
})

describe('a recusa de um pedido de pintura', () => {
  test('só a que diz que a imagem não é desenhada ali fala do terminal', () => {
    expect(isPixelRefusal({ deny: 'the Image draws its alt here: the terminal draws neither kitty placeholder images (probe: no) nor iTerm2 inline images (probe: no)' })).toBe(true)
    expect(isPixelRefusal({ deny: 'tmux holds it back', fix: 'tmux-passthrough' })).toBe(true)
    expect(isPixelRefusal({ deny: 'the mounted Image is 80x4, not 100x4; a resize is a redraw (ui.invalidate)' })).toBe(false)
    expect(isPixelRefusal({})).toBe(false)
  })
})

describe('o caractere de uma célula de texto', () => {
  const kept = (text: string) => String.fromCodePoint(codeOf(text))

  test('letras, números, acentos e pontuação comum passam como são', () => {
    for (const ch of ['a', 'Z', '7', ' ', '·', 'é', 'ç', 'Ã', '+', '!', '…']) expect(kept(ch)).toBe(ch)
  })

  test('os traços do chão, os blocos e os sinais do palco passam', () => {
    for (const ch of ['─', '═', '╪', '▀', '▟', '▶', '✓', '✗', '✦']) expect(kept(ch)).toBe(ch)
  })

  test('a faísca de toda classe, em todo quadro do pulso, passa', () => {
    const sparks = [0, 1, 2, 3].flatMap(tier => Array.from({ length: 12 }, (_, frame) => sparkAt(tier as Tier, frame)))
    for (const ch of [...sparks, ...SPINNER]) expect(kept(ch)).toBe(ch)
  })

  test('o que o terminal recusaria numa célula vira "?": controle, acento solto, largura zero, largo, fora do plano básico', () => {
    for (const ch of ['\u0007', '\u0301', '\u00ad', '\u200b', '\ufe0f', '日', '✨', '😀', '\u2028']) expect(kept(ch)).toBe('?')
  })

  test('um nome de ferramenta com acento decomposto não derruba a barra: o acento solto vira "?"', () => {
    const fiery = still([worker(MAIN, 40, { busy: 1, tool: 'cafe\u0301' })])
    const cells = rasterCells(hdScene({ prev: fiery, cur: fiery, alpha: 0, geo, hud: [], trace: 'blocks' }), { isLight: false, accent: 'claude' })
    const row = cells.slice(0, geo.width).map(c => String.fromCodePoint(c.code)).join('')
    expect(row).toContain('cafe?')
    expect(cells.every(c => c.code !== 0x301)).toBe(true)
  })
})

describe('o palco em blocos', () => {
  const scene = (sim: Sim, accent: string, hud: Part[] = [{ text: '12s' }]) => hdScene({ prev: sim, cur: sim, alpha: 0, geo, hud, accent, trace: 'blocks' })
  const cells = (sim: Sim, accent = 'claude', hud?: Part[]) => rasterCells(scene(sim, accent, hud), { isLight: false, accent })
  const rowOf = (list: Cell[], row: number) => list.slice(row * geo.width, (row + 1) * geo.width)
  const textOf = (list: Cell[]) => list.map(c => String.fromCodePoint(c.code)).join('')

  test('uma célula por célula do palco, linha a linha', () => {
    expect(cells(thinking).length).toBe(geo.width * 4)
  })

  test('o mascote sai em blocos, na cor de destaque', () => {
    expect(cells(thinking).filter(c => c.fg === CLAUDE || c.bg === CLAUDE).length).toBeGreaterThan(10)
  })

  test('o placar fica no canto de cima à direita, como texto', () => {
    expect(textOf(rowOf(cells(thinking), 0)).endsWith('12s')).toBe(true)
  })

  test('quem pensa tem a faísca sobre a cabeça, na cor de destaque', () => {
    // a faísca é um dos sinais ✢✳✶✻✽ (ou o ponto do começo do pulso), sobre o meio do mascote
    const above = rowOf(cells(thinking), 0).filter(c => c.fg === CLAUDE && c.code !== 0x20)
    expect(above.length).toBe(1)
    expect('·✢✳✶✻✽').toContain(String.fromCodePoint(above[0]?.code ?? 0))
  })

  test('o chão é a linha de sempre: a pista à esquerda e a esteira à direita', () => {
    const floor = textOf(rowOf(cells(thinking), 3))
    expect(floor).toContain('─')
    expect(floor).toContain('═')
  })

  test('a cor de destaque dos ajustes pinta o mascote e a faísca dele', () => {
    const blue = cells(thinking, '#5FA8FF')
    expect(blue.some(c => c.fg === 0x5fa8ff || c.bg === 0x5fa8ff)).toBe(true)
    expect(blue.some(c => c.fg === CLAUDE || c.bg === CLAUDE)).toBe(false)
  })

  test('um texto sem cor fica na cor do terminal; apagado, esmaece; e o que não é um caractere simples vira ?', () => {
    // "日" ocupa duas colunas: o placar reserva as duas, e a letra vira um "?" na primeira
    const tail = rowOf(cells(thinking, 'claude', [{ text: 'a', dim: true }, { text: '日' }, { text: 'b' }]), 0).slice(-4)
    expect(textOf(tail)).toBe('a?b ')
    expect(tail[0]?.fg).not.toBe(DEFAULT_COLOR)
    expect(tail[2]?.fg).toBe(DEFAULT_COLOR)
  })

  test('um texto sobre o clarão fica com o clarão de fundo, não num buraco', () => {
    // um mascote com aura, e o placar posto bem em cima dele
    const fiery = still([worker(MAIN, geo.width * 2 - 30, { thinking: 1 })])
    const lit = rasterCells(hdScene({ prev: fiery, cur: fiery, alpha: 0, geo, hud: [{ text: 'XXXXXXXXXXXX' }], trace: 'blocks', powers: new Map([[MAIN, { tier: 3, level: 4 }]]) }), { isLight: false, accent: 'claude' })
    const letters = rowOf(lit, 0).filter(c => c.code === 'X'.codePointAt(0))
    expect(letters.length).toBe(12)
    expect(letters.some(c => c.bg !== DEFAULT_COLOR)).toBe(true)
  })

  test('empacotado para o terminal e lido de volta, é a mesma lista', () => {
    const list = cells(thinking)
    expect(unpackCells(packCells(list))).toEqual(list)
  })
})

describe('o palco em pixels e em vetor', () => {
  const fine = hdScene({ prev: thinking, cur: thinking, alpha: 0, geo, hud: [], trace: 'pixels' })

  test('a imagem é um PNG ampliado, em base64', () => {
    expect(stageImage(fine).startsWith('iVBORw0KGgo')).toBe(true) // a assinatura do PNG
    expect(IMAGE_SCALE).toBe(2)
    expect([fine.width, fine.height]).toEqual([geo.width * CELL_W, 4 * CELL_H])
  })

  test('a imagem de sondagem é um PNG mínimo', () => {
    expect(PROBE_PNG.startsWith('iVBORw0KGgo')).toBe(true)
    expect(PROBE_PNG.length).toBeLessThan(120)
  })

  test('o vetor é um documento SVG do tamanho do quadro, dentro do limite do elemento', () => {
    const svg = stageSvg(fine)
    expect(svg?.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${fine.width} ${fine.height}"`)).toBe(true)
    expect((svg ?? '').length).toBeLessThan(131_072)
  })

  test('um documento que passaria do limite não sai: quem chama cai no texto', () => {
    const huge = { ...fine, shapes: Array.from({ length: 20_000 }, (_, i) => ({ x: i % 600, y: i % 60, w: 1, h: 1, rgb: (i * 7919) & 0xffffff, a: 1 })) }
    expect(stageSvg(huge)).toBeNull()
  })
})

describe('o palco no tamanho dobrado', () => {
  const small = geometry(60) as Geo // o mundo de uma barra de 120 colunas no tamanho dobrado
  const big = (trace: 'pixels' | 'blocks', hud: Part[] = [{ text: '12s' }]) => hdScene({ prev: thinking, cur: thinking, alpha: 0, geo: small, hud, trace, zoom: 2 })
  const normal = hdScene({ prev: thinking, cur: thinking, alpha: 0, geo: small, hud: [{ text: '12s' }], trace: 'blocks' })

  test('ocupa o dobro das colunas e das linhas do mundo dele', () => {
    const scene = big('blocks')
    expect([scene.columns, scene.rows]).toEqual([small.width * 2, 8])
    expect([scene.width, scene.height]).toEqual([small.width * 2 * CELL_W, 8 * CELL_H])
    expect([normal.columns, normal.rows]).toEqual([small.width, 4])
  })

  test('o mascote ocupa mais que o dobro das células (no tamanho de sempre, uma célula pela metade já conta)', () => {
    // a cor de destaque e os tons dela (no tamanho dobrado o topo do corpo clareia e a base escurece)
    const isWarm = (rgb: number) => rgb <= 0xffffff && (rgb >> 16) > 170 && ((rgb >> 8) & 0xff) > 80 && ((rgb >> 8) & 0xff) < 190 && (rgb & 0xff) < 140
    const painted = (scene: typeof normal) => rasterCells(scene, { isLight: false, accent: 'claude' }).filter(c => isWarm(c.fg) || isWarm(c.bg)).length
    expect(painted(big('blocks'))).toBeGreaterThan(painted(normal) * 2)
  })

  test('o placar segue encostado no canto, e o sinal de quem pensa fica na linha logo acima da cabeça', () => {
    const scene = big('blocks')
    const hud = scene.labels.find(l => l.parts.some(part => part.text === '12s'))
    expect([hud?.row, hud?.cell]).toEqual([0, small.width * 2 - 3])
    const spark = scene.labels.find(l => l.parts.some(part => part.color === 'claude'))
    expect(spark?.row).toBe(1)
    expect(spark?.cell).toBe((normal.labels.find(l => l.parts.some(part => part.color === 'claude'))?.cell ?? 0) * 2)
  })

  test('o chão vem desenhado em blocos, não em caracteres; as estrelas seguem como texto, cada uma na sua célula', () => {
    const scene = big('blocks')
    const cells = rasterCells(scene, { isLight: false, accent: 'claude' })
    const floorRow = cells.slice(7 * scene.columns, 8 * scene.columns)
    expect(floorRow.some(c => c.code === '─'.codePointAt(0) || c.code === '═'.codePointAt(0))).toBe(false)
    expect(floorRow.filter(c => c.code >= 0x2580 && c.code <= 0x259f).length).toBeGreaterThan(scene.columns / 2)
    const stars = Array.from({ length: scene.columns * 6 }, (_, i) => [i % scene.columns, Math.floor(i / scene.columns)] as const).filter(([cell, row]) => scene.under(cell, row) !== undefined)
    expect(stars.length).toBeGreaterThan(0)
    expect(stars.every(([cell, row]) => cell % 2 === 0 && row % 2 === 0)).toBe(true)
  })

  test('em pixels, a imagem e o vetor dobram junto', () => {
    const scene = big('pixels')
    expect(stageSvg(scene)?.startsWith(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${small.width * 2 * CELL_W} ${8 * CELL_H}"`)).toBe(true)
    expect(stageImage(scene).startsWith('iVBORw0KGgo')).toBe(true)
    expect(scene.labels).toEqual([])
  })
})

describe('os sinais de um pedido em curso, fora do palco de texto', () => {
  const sceneOf = (change: Partial<Worker>, tick = 8, trace: 'pixels' | 'blocks' = 'pixels', zoom: 1 | 2 = 1) => {
    const sim = still([worker(MAIN, 40, change)], { tick })
    return hdScene({ prev: sim, cur: sim, alpha: 0, geo, hud: [], trace, zoom })
  }
  const keyOf = (s: Shape) => [s.x, s.y, s.w, s.h, s.rgb, s.a].join()
  // O que o sinal acrescenta à cena de quem só espera, de olhos para a frente: os retângulos dele.
  const signOf = (change: Partial<Worker>, tick = 8, zoom: 1 | 2 = 1) => {
    const plain = new Set(sceneOf({}, tick, 'pixels', zoom).shapes.map(keyOf))
    return sceneOf(change, tick, 'pixels', zoom).shapes.filter(s => !plain.has(keyOf(s)))
  }
  const NIGHT = 0x0b0b10 // o contorno dos sinais é da cor do fundo
  const inked = (shapes: Shape[]) => shapes.filter(s => s.rgb !== NIGHT)
  const NONE: Shape = { x: 0, y: 0, w: 0, h: 0, rgb: 0, a: 0 }
  const pick = (shapes: Shape[], i = 0) => shapes[i] ?? NONE
  const upperHalf = sceneOf({}).height / 2 // os sinais ficam na metade de cima do quadro, sobre a cabeça
  const writing = { thinking: 1, phase: 'write' } as const
  const drafting = (draft: string) => ({ thinking: 1, phase: 'draft', draft }) as const

  test('em pixels, quem escreve tem três pontinhos sobre a cabeça, cada um com o seu contorno', () => {
    const sign = signOf(writing)
    const dots = inked(sign).sort((a, b) => a.x - b.x)
    expect(dots.length).toBe(3)
    expect(sign.length).toBe(6)
    expect(dots.every(s => s.y + s.h <= upperHalf)).toBe(true)
    // lado a lado, sem se tocar, à mesma distância um do outro
    const gap = pick(dots, 1).x - pick(dots, 0).x
    expect(pick(dots, 2).x - pick(dots, 1).x).toBe(gap)
    expect(gap).toBeGreaterThan(pick(dots).w)
  })

  test('o pontinho aceso sobe e clareia, e anda da esquerda para a direita', () => {
    const litAt = (tick: number) => {
      const dots = inked(signOf(writing, tick)).sort((a, b) => a.x - b.x)
      const top = Math.min(...dots.map(s => s.y))
      const raised = dots.filter(s => s.y === top)
      const lit = pick(raised)
      expect(raised.length).toBe(1)
      expect(lit.a).toBe(1)
      expect(dots.filter(s => s !== lit).every(s => s.a < 1 && s.rgb !== lit.rgb)).toBe(true)
      return dots.indexOf(lit)
    }
    expect([8, 10, 12, 14].map(litAt)).toEqual([1, 2, 0, 1])
  })

  test('em pixels, quem monta uma chamada tem o ícone da família da ferramenta, na cor do tijolo dela, acendendo e apagando', () => {
    const iconAt = (tick: number) => inked(signOf(drafting('Bash'), tick))
    const amber = rgbOf(KIND_PAINT.b)
    expect(iconAt(8).length).toBeGreaterThan(3)
    expect(iconAt(8).every(s => s.rgb === amber && s.y + s.h <= upperHalf)).toBe(true)
    const alphas = new Set([8, 9, 10, 11, 12, 13].map(tick => pick(iconAt(tick)).a))
    expect(alphas.size).toBeGreaterThan(2) // a opacidade pulsa
    expect([...alphas].every(a => a > 0.2 && a <= 1)).toBe(true)
    // parado no lugar: quem balança é o ícone da ferramenta que já roda, e esse é opaco
    expect(new Set([8, 9, 10, 11].map(tick => pick(iconAt(tick)).y)).size).toBe(1)
    expect(inked(signOf({ busy: 1, tool: 'Bash' }, 8)).every(s => s.a === 1)).toBe(true)
  })

  test('a ferramenta montada de outra família tem outro ícone e outra cor', () => {
    const read = inked(signOf(drafting('Read')))
    const bash = inked(signOf(drafting('Bash')))
    expect(pick(read).rgb).toBe(rgbOf(KIND_PAINT.r))
    expect(read.map(s => [s.x, s.y, s.w].join())).not.toEqual(bash.map(s => [s.x, s.y, s.w].join()))
  })

  test('no tamanho dobrado os sinais dobram com o resto', () => {
    const small = inked(signOf(writing, 8, 1))
    const large = inked(signOf(writing, 8, 2))
    expect(large.length).toBe(3)
    expect(pick(large).w).toBe(pick(small).w * 2)
  })

  test('em blocos os sinais são texto, os mesmos do palco clássico', () => {
    const labelsOf = (change: Partial<Worker>, tick = 8) => sceneOf(change, tick, 'blocks').labels.map(l => l.parts.map(p => p.text).join('')).join('|')
    expect(labelsOf(writing)).toContain('·●·')
    expect(labelsOf(writing, 10)).toContain('··●')
    expect(labelsOf(drafting('Bash'))).toContain('Bash▁')
    expect(sceneOf(writing, 8, 'blocks').shapes.length).toBe(sceneOf({}, 8, 'blocks').shapes.length) // nenhum retângulo a mais
  })

  test('em blocos, cada caractere desses sinais chega à célula dele como é: o terminal aceita todos', () => {
    // Um caractere fora da lista do que uma célula aceita com certeza viraria "?" no palco.
    const airOf = (change: Partial<Worker>, tick = 8) => {
      const cells = rasterCells(sceneOf(change, tick, 'blocks'), { isLight: false, accent: 'claude' })
      return cells.slice(0, geo.width).map(c => String.fromCodePoint(c.code)).join('')
    }
    expect(airOf(writing)).toContain('·●·')
    expect(airOf(writing, 12)).toContain('●··')
    expect(airOf(drafting('Bash'))).toContain('Bash▁')
    for (const air of [airOf(writing), airOf(drafting('Bash'))]) expect(air).not.toContain('?')
  })

  test('o vetor leva os sinais: o documento cresce com eles', () => {
    const size = (change: Partial<Worker>) => (stageSvg(sceneOf(change, 9)) ?? '').length
    expect(size(writing)).toBeGreaterThan(size({}))
    expect(size(drafting('Bash'))).toBeGreaterThan(size({}))
  })
})

describe('a falha no palco em pixels e em blocos', () => {
  const draw = (sim: Sim, trace: 'pixels' | 'blocks') => hdScene({ prev: sim, cur: sim, alpha: 0, geo, hud: [], trace })

  test('um tijolo rachado sai na cor apagada da família e, onde há detalhe, com a rachadura por cima', () => {
    const tones = (wall: string, trace: 'pixels' | 'blocks') => new Set(draw(still([], { wall }), trace).shapes.map(s => s.rgb))
    const whole = tones('b', 'pixels')
    const broken = tones('B', 'pixels')
    expect(broken.has(rgbOf(CRACKED_PAINT.b))).toBe(true)
    expect(broken.has(rgbOf(KIND_PAINT.b))).toBe(false)
    expect(broken.size).toBe(whole.size + 1) // o relevo de sempre, mais o tom da rachadura
    // em blocos, no tamanho de sempre, é só a cor
    expect([...tones('B', 'blocks')]).toEqual([rgbOf(CRACKED_PAINT.b)])
  })
})
