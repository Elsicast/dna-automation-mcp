// All regions use the decoded video, normalized to 1280 x 720, not the CSS viewport.
class GameScreen {
  constructor(regions) {
    this.marks = {}
    for (const [name, [x, y, width, height, step, data]] of Object.entries(regions)) {
      const values = Float32Array.from(atob(data), ch => ch.charCodeAt(0))
      const mean = values.reduce((sum, v) => sum + v, 0) / values.length
      let square = 0
      for (let i = 0; i < values.length; i++) {
        values[i] -= mean
        square += values[i] ** 2
      }
      this.marks[name] = { x, y, width, height, step, values, square }
    }
    this.gray = new Uint8Array(1280 * 720)
  }

  read(pixels) {
    this.pixels = pixels
    this.prompt = null
    this.turnScore = undefined
    for (let i = 0, j = 0; i < this.gray.length; i++, j += 4) {
      this.gray[i] = (77 * pixels[j] + 150 * pixels[j + 1] + 29 * pixels[j + 2] + 128) >> 8
    }
    return this
  }

  // Centered correlation tolerates different stream brightness and moderate compression.
  score(name, x = this.marks[name].x, y = this.marks[name].y) {
    const { width, height, step, values, square } = this.marks[name]
    if (x < 0 || y < 0 || x + width > 1280 || y + height > 720) return -1
    let sum = 0, sum2 = 0, dot = 0, n = 0
    for (let row = y; row + step <= y + height; row += step) {
      for (let col = x; col + step <= x + width; col += step) {
        let sample = 0
        for (let dy = 0; dy < step; dy++) {
          const index = (row + dy) * 1280 + col
          for (let dx = 0; dx < step; dx++) sample += this.gray[index + dx]
        }
        sample /= step * step
        sum += sample
        sum2 += sample * sample
        dot += sample * values[n++]
      }
    }
    const energy = sum2 - sum * sum / n
    return energy > n * 8 ? dot / Math.sqrt(energy * square) : 0
  }

  has(name, min = 0.72) {
    if(name==='auto')return this.autoOffset(min)!==null
    return this.score(name) >= min
  }

  // The compact auto panel moves the heading down 22 px and the track
  // down 11 px. Both layouts use the same switch and slider artwork.
  autoOffset(min=.72) {
    const {x,y}=this.marks.auto
    const normal=this.score('auto',x,y),compact=this.score('auto',x,y+22)
    if(Math.max(normal,compact)<min)return null
    return compact>normal?22:0
  }

  find(name, x0, y0, x1, y1, threshold = 0.72) {
    let best = null
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const score = this.score(name, x, y)
        if (score > threshold) {
          best = { x, y, score }
          threshold = score
        }
      }
    }
    return best
  }

  count(x, y, w, h, test) {
    const p = this.pixels
    let total = 0
    for (let row = y; row < y + h; row++) {
      for (let i = (row * 1280 + x) * 4; i < (row * 1280 + x + w) * 4; i += 4) {
        if (test(p[i], p[i + 1], p[i + 2])) total++
      }
    }
    return total
  }

  light(x, y, w = 8, h = 8) {
    return this.count(x, y, w, h, (r, g, b) => r > 170 && g > 170 && b > 155) / (w * h)
  }

  screen() {
    if (this.marks.letterRewardTitle && this.has('letterRewardTitle', 0.8) &&
        this.has('letterRewardOK', 0.8)) return 'letterReward'
    if (this.has('reward') && this.has('closeReward', 0.56)) return 'reward'
    if (this.has('selection') && this.has('startSolo')) return 'bonus'
    if (this.has('nextSelection') && this.has('nextAccept')) return 'nextBonus'
    if (this.has('pet') && this.has('puzzle', 0.55) &&
        this.has('petKey',.68) && this.light(1088,653,7,9)>.06) return 'puzzle'
    if (this.has('vote') && this.has('leave', 0.55)) return 'vote'
    if (this.has('finish', 0.57) && this.has('exit', 0.57)) return 'result'
    if (this.has('score') && this.has('memoBottom', 0.52)) return 'daily'
    if (this.has('questBar') && this.has('orders', 0.62) && this.has('questTab')) return 'commissions'
    if (this.has('journey') && this.has('memo')) return 'guide'
    if (this.has('shop') && this.has('training')) return 'menu'
    if (this.has('auto') || this.has('autoOff')) {
      if (this.has('banish')) return '驱离'
      if (this.has('defense')) return '扼守'
      if (this.has('expo')) return '探险'
    }
    if (this.has('gear', 0.55) && (this.has('matchTitle', 0.5) || this.has('enter', 0.42))) return 'title'
    if (this.has('battle', 0.52)) {
      // The first line of both endless modes includes the same round counter.
      const tasks = {
        banishField: 'banishing', protect: 'defending', serum: 'exploring', serumAlt: 'exploring',
        toward: 'defenseStart', investigate: 'exploreStart'
      }
      const [best, confidence] = Object.keys(tasks)
        .map(name => [name, this.score(name)])
        .sort((a, b) => b[1] - a[1])[0]
      if (confidence > 0.67) return tasks[best]
    }
    if (this.has('world', 0.64) && this.light(193, 19, 18, 17) > 0.26) return 'world'
    return 'unknown'
  }

  letterRewardState() {
    // The thin outline of an empty circle often vanishes in the cloud stream.
    // Look for the positive tick and the broad selected bar independently.
    const checks=[],bars=[]
    for (const x of [456,640,823]) {
      const tick=this.find('letterRewardCheck',x-20,486,x-12,494,0)
      checks.push(Math.round((tick?.score??0)*100))
      let sum=0
      for(let y=494;y<514;y++)for(let dx=22;dx<50;dx++)
        sum+=this.gray[y*1280+x-dx]+this.gray[y*1280+x+dx]
      bars.push(Math.round(sum/(20*28*2)))
    }
    const selected=checks.findIndex((score,i)=>score>=73 && bars[i]>=155 &&
      bars.every((b,j)=>i===j || b<90 && checks[j]<60))
    return {selected,checks,bars}
  }

  dailyState() {
    const rings = [[267, 184], [239, 239], [236, 303], [261, 373], [234, 438]]
    const available = rings.filter(([x, y]) =>
      this.count(x + 6, y - 27, 18, 20, (r, g, b) => r > 162 && r > g * 1.6 && r > b * 1.4) > 13)
    const check = this.has('scoreCheck', 0.70) && this.light(236, 438, 16, 14) > 0.065
    return {
      complete: check && !available.length,
      claim: this.has('claimAll', 0.62) && this.light(646, 576, 22, 24) > 0.65,
      available: available.at(-1)
    }
  }

  card(mode) {
    const label = { '驱离': 'banishLabel', '探险': 'exploreLabel', '扼守': 'defenseLabel' }[mode]
    const found = this.find(label, 67, 463, 812, 465, 0.7)
    if (!found) return null
    if (mode === '驱离' && !this.find('banishMaterial', found.x - 19, 447, found.x - 15, 449, 0.60)) return null
    return { x: found.x + 30, y: 429 }
  }

  selected(tier) {
    return this.light(80, 180 + (tier - 1) * 38, 40, 10) > 0.86
  }

  repeats() {
    const dy=this.autoOffset()
    if (dy===null) return this.has('autoOff')?0:null
    if (this.light(1168, 451+dy, 25, 11) < 0.85) return null
    const slider = this.find('autoMin', 843, 486+dy/2, 1134, 488+dy/2, 0.75)
    if (!slider) return null
    const steps = (slider.x - 847) * 98 / 281
    if (Math.abs(steps - Math.round(steps)) > 0.38 || steps < -0.38 || steps > 98.38) return null
    return 1 + Math.round(steps)
  }

  free() {
    return this.has('freeChoice') && this.has('noBoost') && this.has('stillFree')
  }

  loginPanel() {
    // The in-game announcement and attendance panels have different close positions.
    return !!(this.find('dismiss', 1059, 152, 1079, 172, 0.64) ||
      this.find('dismiss', 1025, 166, 1045, 186, 0.64))
  }

  remaining() {
    const task = this.find('any3', 324, 175, 326, 598, 0.65)
    if (!task) return null
    const y = task.y - 14
    const zero = this.score('mark0', 759, y)
    const two = this.score('mark2', 759, y)
    if (zero > 0.78 && zero > two + 0.06) return 3
    if (two > 0.78 && two > zero + 0.06) return 1
    return null
  }

  // Search relative to the key icon. A stray F or a gear in another row is insufficient.
  operation() {
    if (this.prompt) return this.prompt
    const key = this.marks.interact, text = this.marks.operate
    let best = {key:0, text:0, ok:false}
    for (let dy = -56; dy <= 56; dy++) {
      for (let dx = -36; dx <= 36; dx++) {
        const x = key.x + dx, y = key.y + dy
        // Bright vertical stroke against the dark inside of the F keycap.
        const i = (y + 11) * 1280 + x + 9
        if (this.gray[i] - this.gray[i + 8] < 38) continue
        const score = this.score('interact', x, y)
        if (score < 0.45 || score <= best.key && best.ok) continue
        const tx = text.x + dx, ty = text.y + dy
        const row = this.find('operate', tx - 2, ty - 2, tx + 2, ty + 2, 0)
        // The gear can match other interactions. Verify the word 操作 separately.
        const value = row ? Math.max(0,this.score('operateWord', row.x + 26, row.y + 3)) : 0
        const ok = score >= 0.62 && row?.score >= 0.58 && value >= 0.58
        // A bright background can wash out the keycap. Verify the key
        // against the exact offset of a strong gear and 操作 match.
        if(!ok&&value>.9&&row?.score>.83){
          const fx=row.x-text.x,fy=row.y-text.y
          const aligned=this.find('interact',key.x+fx-3,key.y+fy-2,key.x+fx+3,key.y+fy+2,.45)
          if(aligned&&!best.ok)best={key:aligned.score,text:value,dx:fx,dy:fy,ok:aligned.score>=.62,weak:true}
        }
        if (ok || !best.ok && !best.weak && score > best.key) best = {key:score, text:value, dx, dy, ok}
      }
    }
    return this.prompt = best
  }

  get interact() { return this.operation().ok }

  // The emblem on the plinth is visible straight ahead at the end of the bridge.
  // It also appears on the side wall after turning, outside this search area.
  atTurn() {
    // Walking speed and latency change the apparent size at the stopping point.
    // Sample the same template at three distances, with no canvas allocations.
    const {width,height,values,step,square} = this.marks.turnPlinth
    const n = values.length, offsets = new Int32Array(n)
    this.turnScore = 0
    for (const scale of [1, 0.82, 1.2]) {
      let k = 0
      for (let y = 0; y < height; y += step) {
        for (let x = 0; x < width; x += step) {
          offsets[k++] = Math.round((y + 0.5) * scale) * 1280 + Math.round((x + 0.5) * scale)
        }
      }
      for (let y = 64; y <= 222; y += 3) {
        for (let x = 448; x <= 672; x += 3) {
          const start = y * 1280 + x
          let sum = 0, sum2 = 0, dot = 0
          for (let j = 0; j < n; j++) {
            const v = this.gray[start + offsets[j]]
            sum += v
            sum2 += v * v
            dot += v * values[j]
          }
          const energy = sum2 - sum * sum / n
          if (energy > n * 8) this.turnScore = Math.max(this.turnScore, dot / Math.sqrt(energy * square))
        }
      }
      if (this.turnScore > 0.74) return true
    }
    return false
  }

  // Match the four white characters above the marker even if the diamond is
  // washed out. Use an edge of each glyph to reject background before full NCC.
  objectiveLabel(name) {
    const {width, height, values} = this.marks[name]
    const edges = []
    for (let col = 0; col < width; col += 11) {
      let contrast = 0, pair
      for (let y = 1; y < height - 1; y++) {
        for (let x = col + 1; x < col + 10; x++) {
          const i = y * width + x
          for (const step of [-1, 1, -width, width]) {
            const delta = values[i] - values[i + step]
            if (delta <= contrast) continue
            contrast = delta
            const start = y * 1280 + x
            pair = [start, start + (Math.abs(step) === 1 ? step : Math.sign(step) * 1280)]
          }
        }
      }
      if (!pair) return null
      edges.push(pair)
    }
    const gray = this.gray
    let best = null
    for (let y = 38; y < 605; y++) {
      for (let x = 14; x <= 1266 - width; x++) {
        if (x < 185 && y < 260 || x < 210 && y > 535 || x > 1010 && y > 505) continue
        const i = y * 1280 + x
        if (gray[i + edges[0][0]] - gray[i + edges[0][1]] < 55 ||
            gray[i + edges[1][0]] - gray[i + edges[1][1]] < 55 ||
            gray[i + edges[2][0]] - gray[i + edges[2][1]] < 55 ||
            gray[i + edges[3][0]] - gray[i + edges[3][1]] < 55) continue
        const score = this.score(name, x, y)
        if (score > (best?.score ?? 0.71)) best = {x:x + 22, y:y + 26, score, source:'label'}
      }
    }
    return best
  }

  marker(minimap = false, mode) {
    if (!minimap && mode) {
      const label = this.objectiveLabel(mode === '探险' ? 'deviceLabel' : 'guardLabel')
      if (label) return label
    }
    // The camera cone can turn a gold minimap icon almost white. Check the
    // full diamond silhouette, requiring a closer match when colour is weak.
    const gray = this.gray, pixels = this.pixels
    const name = minimap ? 'objectiveMap' : 'goal'
    const [x0,y0,x1,y1] = minimap ? [26,31,166,171] : [36,64,1244,630]
    const size = this.marks[name].width / 2
    const stride = minimap ? 1 : 2
    let best = null
    for (let y = y0; y <= y1; y += stride) {
      for (let x = x0; x <= x1; x += stride) {
        if (minimap) {
          const r2 = (x - 96) ** 2 + (y - 101) ** 2
          if (r2 < 100 || r2 > 70 ** 2) continue
        } else if (x < 205 && y < 286 || x < 232 && y > 561 || x > 1032 && y > 531) continue
        const i = y * 1280 + x, at = i * 4
        if (gray[i] < 135 || pixels[at] < pixels[at+2] + 10 || pixels[at+1] < pixels[at+2] + 5) continue
        const gold = pixels[at] - pixels[at+2] > 42 && pixels[at+1] - pixels[at+2] > 22
        const left = x - size, top = y - size
        const min = Math.max(best?.score ?? 0, gold ? 0.65 : 0.76)
        if (minimap) {
          const score = this.score(name, left, top)
          if (score > min) best = {x, y, score, source:'map'}
        } else {
          const d = 8 * 1280
          if (gray[i]*4 - gray[i-d-8] - gray[i-d+8] - gray[i+d-8] - gray[i+d+8] < 120) continue
          const hit = this.find(name, left - 1, top - 1, left + 1, top + 1, min)
          if (hit) best = {x:hit.x + size, y:hit.y + size, score:hit.score, source:'diamond'}
        }
      }
    }
    return best
  }

  // The map is north-up. W follows the translucent camera fan, which can
  // face a different direction on each map. Ignore coloured icons and text.
  camera() {
    const rays = []
    for (let n = 0; n < 16; n++) {
      let sum = 0, count = 0
      for (let k = -2; k <= 2; k++) {
        const angle = (n + k / 5) * Math.PI / 8
        for (let r = 14; r <= 31; r += 2) {
          const x = Math.round(96 + r * Math.cos(angle)), y = Math.round(101 + r * Math.sin(angle))
          const i = y * 1280 + x, j = i * 4
          const red = this.pixels[j], green = this.pixels[j+1], blue = this.pixels[j+2]
          if (Math.max(red,green,blue) - Math.min(red,green,blue) > 40 || this.gray[i] > 180) continue
          sum += this.gray[i]
          count++
        }
      }
      rays.push(count > 5 ? sum / count : 0)
    }
    const ray = n => rays[(n + 16) % 16]
    const sectors = rays.map((_, n) => (ray(n - 1) + ray(n) + ray(n + 1)) / 3)
    const peak = Math.max(...sectors), n = sectors.indexOf(peak)
    if (peak < 64 || Math.min(ray(n-1), ray(n), ray(n+1)) < 46 ||
        sectors.some((s,i) => Math.abs(i-n) >= 3 && Math.abs(i-n) <= 13 && s > peak - 18)) return null
    return {x:Math.cos(n * Math.PI / 8), y:Math.sin(n * Math.PI / 8)}
  }
}
