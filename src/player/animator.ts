import { FillMode } from '../types'

const WORKER = `onmessage = function () {
  setTimeout(function() {postMessage(null)}, 1 / 60)
}`

const noop = () => {}
const now = () =>
  typeof performance !== 'undefined' ? performance.now() : Date.now()

export default class Animator {
  public useWorkerTimer = false
  public startValue = 0
  public endValue = 0
  public duration = 0
  public repeatNumber = 1
  public loop = false
  public fillMode: FillMode = 'forwards'
  public onUpdate: (frame: number) => unknown = noop
  public onEnd: () => unknown = noop
  private isRunning = false
  private startTimestamp = 0
  private rafId: number | null = null
  private timeoutWorker: Worker | null = null
  private workerUrl: string | null = null

  public start(initialFrame: number): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.isRunning = true
    this.startTimestamp = now()
    const range = this.endValue - this.startValue
    if (range !== 0 && this.duration > 0 && initialFrame !== this.startValue) {
      const ratio = (initialFrame - this.startValue) / range
      if (ratio > 0 && ratio < 1) {
        this.startTimestamp -= ratio * this.duration
      }
    }
    if (this.useWorkerTimer && this.timeoutWorker === null) {
      this.workerUrl = URL.createObjectURL(new Blob([WORKER]))
      this.timeoutWorker = new Worker(this.workerUrl)
    }
    this.doFrame()
  }

  public stop(): void {
    this.isRunning = false
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId)
      this.rafId = null
    }
    this.terminateWorker()
  }

  private terminateWorker(): void {
    this.timeoutWorker?.terminate()
    this.timeoutWorker = null
    if (this.workerUrl !== null) {
      URL.revokeObjectURL(this.workerUrl)
      this.workerUrl = null
    }
  }

  private readonly doFrame = () => {
    this.rafId = null
    if (!this.isRunning) return

    const deltaTime = now() - this.startTimestamp
    let fraction: number
    if (
      this.duration <= 0 ||
      (!this.loop && deltaTime >= this.duration * this.repeatNumber)
    ) {
      fraction = this.fillMode === 'backwards' ? 0.0 : 1.0
      this.isRunning = false
    } else {
      fraction = (deltaTime % this.duration) / this.duration
    }
    this.onUpdate(
      (this.endValue - this.startValue) * fraction + this.startValue,
    )

    if (this.isRunning) {
      if (this.timeoutWorker) {
        this.timeoutWorker.onmessage = this.doFrame
        this.timeoutWorker.postMessage(null)
      } else {
        this.rafId = window.requestAnimationFrame(this.doFrame)
      }
    } else {
      this.terminateWorker()
      this.onEnd()
    }
  }
}
