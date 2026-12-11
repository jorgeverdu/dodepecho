import { afterEach, describe, it, expect, vi } from "vitest";
import { PlaybackEngine, type AudioDriver } from "./engine";
import { buildTimeline } from "./timeline";
import { initialLibrary } from "../data/catalog";
import { instantiate, type RoutineItem } from "../types";
import { makePattern } from "../music/notes";
afterEach(() => vi.useRealTimers());
function fixture(overrides: Partial<RoutineItem> = {}) {
  vi.useFakeTimers();
  const active: number[] = [];
  const driver: AudioDriver = {
    now: () => Date.now() / 1000,
    ready: async () => {},
    play: vi.fn((m) => active.push(m)),
    click: vi.fn(() => active.push(-1)),
    metronomeClick: vi.fn(() => active.push(-2)),
    stopMetronome: vi.fn(() => {
      for (let i = active.length - 1; i >= 0; i--)
        if (active[i] === -2) active.splice(i, 1);
    }),
    stopAll: vi.fn(() => active.splice(0)),
    close: vi.fn(() => active.splice(0)),
  };
  const item = {
    ...instantiate(initialLibrary().exercises[0]),
    upper: 53,
    ...overrides,
  };
  const timeline = buildTimeline([item]);
  return {
    engine: new PlaybackEngine(timeline, driver, vi.fn()),
    driver,
    active,
    timeline,
  };
}
function twoExerciseFixture() {
  const result = fixture();
  const items = [
    result.timeline.items[0],
    instantiate(initialLibrary().exercises[0]),
  ];
  items[1].upper = 52;
  const timeline = buildTimeline(items);
  return {
    timeline,
    driver: result.driver,
    engine: new PlaybackEngine(timeline, result.driver, vi.fn()),
  };
}
describe("Reproducción", () => {
  it("cuenta 3-2-1 y usa transición de base anterior a nueva", () => {
    const { timeline } = fixture();
    expect(timeline.events.slice(0, 3).map((e) => e.count)).toEqual([3, 2, 1]);
    expect(
      timeline.events
        .filter((e) => e.phase === "transition")
        .map((e) => e.midi),
    ).toEqual([48, 49]);
  });
  it("pausa elimina audio pendiente y reanuda coherentemente", async () => {
    const { engine, driver, active } = fixture();
    await engine.play();
    await vi.advanceTimersByTimeAsync(3200);
    expect(active.length).toBeGreaterThan(0);
    engine.pause();
    expect(active).toHaveLength(0);
    const calls = vi.mocked(driver.play).mock.calls.length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(vi.mocked(driver.play).mock.calls.length).toBe(calls);
    await engine.play();
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.snapshot().status).toBe("playing");
    expect(active.length).toBeGreaterThan(0);
    engine.dispose();
    expect(active).toHaveLength(0);
  });
  it("saltar cancela eventos anteriores", async () => {
    const { engine, driver } = fixture();
    await engine.play();
    await vi.advanceTimersByTimeAsync(3200);
    await engine.seek(0, 1);
    expect(driver.stopAll).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.snapshot().event.base).toBe(49);
    engine.dispose();
  });
  it("una pausa invalida un inicio pendiente", async () => {
    const { engine, driver } = fixture();
    let resolve!: () => void;
    driver.ready = () => new Promise<void>((r) => (resolve = r));
    const pending = engine.play();
    engine.pause();
    resolve();
    await pending;
    expect(engine.snapshot().status).toBe("paused");
    expect(driver.play).not.toHaveBeenCalled();
    engine.dispose();
  });
  it("espera a que el piano esté cargado antes de iniciar la cuenta atrás", async () => {
    const { engine, driver } = fixture();
    let resolve!: () => void;
    driver.ready = () => new Promise<void>((r) => (resolve = r));
    const pending = engine.play();
    await vi.advanceTimersByTimeAsync(5000);
    expect(engine.snapshot().status).toBe("ready");
    expect(engine.snapshot().event.count).toBe(3);
    expect(driver.play).not.toHaveBeenCalled();
    resolve();
    await pending;
    expect(engine.snapshot().status).toBe("playing");
    expect(engine.snapshot().event.count).toBe(3);
    engine.dispose();
  });
  it("termina sin temporizadores ni audio residual", async () => {
    const { engine, active } = fixture();
    await engine.play();
    await vi.advanceTimersByTimeAsync(20000);
    expect(engine.snapshot().status).toBe("complete");
    expect(active).toHaveLength(0);
    expect(vi.getTimerCount()).toBe(0);
    engine.dispose();
  });
  it("programa tres clicks sincronizados con 3-2-1 antes de ambos ejercicios", async () => {
    const { engine, driver, timeline } = twoExerciseFixture();
    const countdowns = timeline.events.filter((e) => e.phase === "countdown");
    expect(countdowns.map((e) => [e.exercise, e.count])).toEqual([
      [0, 3],
      [0, 2],
      [0, 1],
      [1, 3],
      [1, 2],
      [1, 1],
    ]);
    const origin = driver.now() + 0.06;
    await engine.play();
    await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
    expect(
      vi.mocked(driver.click).mock.calls.map(([at]) => at - origin),
    ).toEqual(countdowns.map((event) => expect.closeTo(event.at, 5)));
    engine.dispose();
  });
  it("reiniciar y siguiente ejercicio vuelven a 3; saltar sucesiones no", async () => {
    const { engine, driver } = twoExerciseFixture();
    await engine.play();
    await vi.advanceTimersByTimeAsync(3200);
    vi.mocked(driver.click).mockClear();
    await engine.seek(0, 1);
    await vi.advanceTimersByTimeAsync(100);
    expect(driver.click).not.toHaveBeenCalled();
    await engine.seek(0, 0);
    await vi.advanceTimersByTimeAsync(100);
    expect(driver.click).not.toHaveBeenCalled();
    await engine.seekExercise(0);
    expect(engine.snapshot().event.count).toBe(3);
    await vi.advanceTimersByTimeAsync(100);
    expect(driver.click).toHaveBeenCalledTimes(1);
    vi.mocked(driver.click).mockClear();
    await engine.seekExercise(1);
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.snapshot().event.count).toBe(3);
    expect(driver.click).toHaveBeenCalledTimes(1);
    engine.pause();
    vi.mocked(driver.click).mockClear();
    await engine.play();
    await vi.advanceTimersByTimeAsync(100);
    expect(engine.snapshot().event.count).toBe(3);
    expect(driver.click).not.toHaveBeenCalled();
    engine.dispose();
  });
  it("marca con piano el 1 al iniciar, reiniciar y pasar a un ejercicio descendente", async () => {
    const { driver } = fixture();
    const first = { ...instantiate(initialLibrary().exercises[0]), upper: 53, bpm: 80 };
    const second = {
      ...instantiate(initialLibrary().exercises[0]),
      pattern: makePattern(["5", "4", "3", "2", "1"]),
      direction: "down" as const,
      start: 53,
      lower: 52,
      upper: 60,
      bpm: 120,
    };
    const timeline = buildTimeline([first, second]);
    const engine = new PlaybackEngine(timeline, driver, vi.fn());
    const reference = (exercise: number) => timeline.events.find((event) =>
      event.exercise === exercise && event.count === 1,
    )!;
    const expectReference = (exercise: number) => {
      const event = reference(exercise);
      expect(vi.mocked(driver.play).mock.calls).toHaveLength(1);
      expect(vi.mocked(driver.play).mock.calls[0][0]).toBe(event.reference!.midi);
      expect(vi.mocked(driver.play).mock.calls[0][2]).toBeCloseTo(event.reference!.gate, 8);
      expect(driver.click).toHaveBeenCalledTimes(3);
    };
    await engine.play();
    await vi.advanceTimersByTimeAsync(2 * 60 / first.bpm * 1000 + 100);
    expectReference(0);
    vi.mocked(driver.play).mockClear();
    vi.mocked(driver.click).mockClear();
    await engine.seekExercise(0);
    await vi.advanceTimersByTimeAsync(2 * 60 / first.bpm * 1000 + 100);
    expectReference(0);
    vi.mocked(driver.play).mockClear();
    vi.mocked(driver.click).mockClear();
    await engine.seekExercise(1);
    await vi.advanceTimersByTimeAsync(2 * 60 / second.bpm * 1000 + 100);
    expectReference(1);
    expect(reference(1).reference!.midi).toBe(60);
    engine.dispose();
  });
  it("Ejercicio anterior vuelve desde el tercero y el segundo al 3–2–1 con su nota de ataque", async () => {
    const { driver } = fixture();
    const items = [48, 50, 52].map((start) => ({
      ...instantiate(initialLibrary().exercises[0]),
      start,
      lower: 48,
      upper: 60,
      bpm: 80,
    }));
    const timeline = buildTimeline(items);
    const engine = new PlaybackEngine(timeline, driver, vi.fn());
    await engine.play();
    const checkDestination = async (exercise: number) => {
      vi.mocked(driver.play).mockClear();
      vi.mocked(driver.click).mockClear();
      await engine.seekExercise(exercise);
      await vi.advanceTimersByTimeAsync(100);
      expect(engine.snapshot().event).toMatchObject({
        exercise,
        phase: "countdown",
        count: 3,
      });
      await vi.advanceTimersByTimeAsync(2 * 60 / items[exercise].bpm * 1000);
      const countOne = timeline.events.find((event) =>
        event.exercise === exercise && event.count === 1,
      )!;
      expect(engine.snapshot().event).toMatchObject({ exercise, count: 1 });
      expect(vi.mocked(driver.click).mock.calls).toHaveLength(3);
      expect(vi.mocked(driver.play).mock.calls).toHaveLength(1);
      expect(vi.mocked(driver.play).mock.calls[0][0]).toBe(
        countOne.reference?.midi,
      );
      expect(vi.mocked(driver.play).mock.calls[0][2]).toBeCloseTo(
        countOne.reference!.gate,
      );
    };
    await checkDestination(2);
    await checkDestination(1);
    await checkDestination(0);
    await checkDestination(1); // Siguiente ejercicio sigue usando su countdown.
    await checkDestination(1); // Reiniciar ejercicio vuelve a producirlo.
    vi.mocked(driver.click).mockClear();
    await engine.seek(1, 1);
    await vi.advanceTimersByTimeAsync(100);
    expect(driver.click).not.toHaveBeenCalled();
    engine.dispose();
  });
});

describe("Metrónomo en el scheduler", () => {
  it("está apagado por defecto y programa la rejilla absoluta del ejercicio", async () => {
    const { engine, driver, timeline } = fixture({ upper: 54, bpm: 80 });
    const origin = driver.now() + 0.06;
    await engine.play();
    await vi.advanceTimersByTimeAsync(3500);
    expect(driver.metronomeClick).not.toHaveBeenCalled();
    engine.dispose();

    const enabled = new PlaybackEngine(timeline, driver, vi.fn(), true);
    await enabled.play();
    const enabledOrigin = driver.now() + 0.06;
    await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
    expect(vi.mocked(driver.metronomeClick).mock.calls.map(([at, level]) => ({
      at: at - enabledOrigin,
      level,
    }))).toEqual(timeline.metronomeBeats.map(({ at, level }) => ({
      at: expect.closeTo(at, 5),
      level,
    })));
    expect(origin).toBeLessThan(enabledOrigin);
    enabled.dispose();
  });

  it("programa clicks también durante transición y pausa sin desplazar las notas", async () => {
    const { driver } = fixture();
    const item = {
      ...instantiate(initialLibrary().exercises[0]),
      bpm: 120,
      noteBeats: 0.5,
      pauseBeats: 0.5,
      upper: 54,
    };
    const timeline = buildTimeline([item]);
    const engine = new PlaybackEngine(timeline, driver, vi.fn(), true);
    const origin = driver.now() + 0.06;
    await engine.play();
    await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
    const clicks = vi.mocked(driver.metronomeClick).mock.calls.map(([at]) => at - origin);
    const transition = timeline.events.find((event) => event.phase === "transition")!;
    const afterTransition = timeline.events.find((event, index) =>
      event.phase === "rest" && timeline.events[index - 1]?.phase === "transition",
    )!;
    expect(clicks.some((at) => Math.abs(at - transition.at) < 1e-8)).toBe(true);
    expect(clicks.some((at) => Math.abs(at - afterTransition.at) < 1e-8)).toBe(true);
    const firstPattern = timeline.events.find((event) => event.phase === "note")!;
    expect(clicks.every((at) => at >= firstPattern.at - 1e-8)).toBe(true);
    const playedTransition = vi.mocked(driver.play).mock.calls.filter(
      ([midi]) => midi === transition.midi,
    );
    expect(playedTransition.some(([, at]) => Math.abs(at - origin - transition.at) < 1e-8)).toBe(true);
    engine.dispose();
  });

  it("activa y desactiva en marcha sin mover el patrón y cancela clicks futuros", async () => {
    const { engine, driver, timeline } = fixture({ upper: 54, bpm: 80 });
    await engine.play();
    await vi.advanceTimersByTimeAsync(3200);
    const before = engine.snapshot().elapsed;
    engine.setMetronomeEnabled(true);
    expect(engine.snapshot().elapsed).toBe(before);
    await vi.advanceTimersByTimeAsync(750);
    expect(driver.metronomeClick).toHaveBeenCalled();
    const count = vi.mocked(driver.metronomeClick).mock.calls.length;
    engine.setMetronomeEnabled(false);
    expect(driver.stopMetronome).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(900);
    expect(driver.metronomeClick).toHaveBeenCalledTimes(count);
    engine.setMetronomeEnabled(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(vi.mocked(driver.metronomeClick).mock.calls.length).toBeGreaterThan(count);
    expect(engine.snapshot().elapsed).toBeGreaterThan(before);
    engine.dispose();
    expect(timeline.metronomeBeats.length).toBeGreaterThan(count);
  });

  it("pausa cancela clicks y al continuar conserva el pulso de la sucesión", async () => {
    const { engine, driver, timeline } = fixture({ upper: 54, bpm: 80 });
    engine.setMetronomeEnabled(true);
    await engine.play();
    await vi.advanceTimersByTimeAsync(3600);
    engine.pause();
    const count = vi.mocked(driver.metronomeClick).mock.calls.length;
    expect(driver.stopAll).toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1000);
    expect(driver.metronomeClick).toHaveBeenCalledTimes(count);
    vi.mocked(driver.metronomeClick).mockClear();
    const origin = driver.now() + 0.06 - engine.snapshot().elapsed;
    await engine.play();
    await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
    const resumed = vi.mocked(driver.metronomeClick).mock.calls;
    expect(resumed.length).toBeGreaterThan(0);
    for (const [at] of resumed)
      expect(timeline.metronomeBeats.some((beat) =>
        Math.abs(at - origin - beat.at) < 0.00001,
      )).toBe(true);
    engine.dispose();
  });
});

describe("Scheduler con pausa–transición–pausa", () => {
  it.each(["up", "down", "up-down"] as const)(
    "programa el audio con ambas pausas en %s",
    async (direction) => {
      const { engine, driver, timeline } = fixture({
        bpm: 80,
        upper: 54,
        start: direction === "down" ? 50 : 48,
        direction,
      });
      const origin = driver.now() + 0.06;
      await engine.play();
      await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
      const audible = timeline.events.flatMap((e) => [
        ...(e.reference ? [{ midi: e.reference.midi, at: e.at, gate: e.reference.gate }] : []),
        ...(e.midi !== null ? [{ midi: e.midi, at: e.at, gate: e.gate }] : []),
      ]);
      const calls = vi.mocked(driver.play).mock.calls;
      expect(calls).toHaveLength(audible.length);
      audible.forEach((e, i) => {
        expect(calls[i][0]).toBe(e.midi);
        expect(calls[i][1] - origin).toBeCloseTo(e.at, 5);
        expect(calls[i][2]).toBeCloseTo(e.gate, 5);
      });
      expect(engine.snapshot().status).toBe("complete");
      expect(vi.getTimerCount()).toBe(0);
      engine.dispose();
    },
  );

  it.each(["antes", "durante", "después"] as const)(
    "pausar %s de la transición cancela incluso notas futuras",
    async (position) => {
      const { engine, driver, active, timeline } = fixture({
        bpm: 80,
        upper: 54,
      });
      const firstTransition = timeline.events.findIndex(
        (e) => e.phase === "transition",
      );
      const afterTransition = timeline.events.findIndex(
        (event, index) => index > firstTransition && event.phase === "note",
      ) - 1;
      const target = timeline.events[
        position === "antes" ? firstTransition - 1 :
          position === "durante" ? firstTransition : afterTransition
      ];
      await engine.play();
      await vi.advanceTimersByTimeAsync(
        (0.06 + target.at + target.duration - 0.05) * 1000,
      );
      expect(engine.snapshot().event).toEqual(target);
      expect(
        vi
          .mocked(driver.play)
          .mock.calls.some((call) => call[1] > driver.now()),
      ).toBe(true);
      engine.pause();
      expect(active).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
      const calls = vi.mocked(driver.play).mock.calls.length;
      await vi.advanceTimersByTimeAsync(3000);
      expect(vi.mocked(driver.play).mock.calls).toHaveLength(calls);
      await engine.play();
      await vi.advanceTimersByTimeAsync(100);
      expect(engine.snapshot().event).toEqual(target);
      expect(vi.getTimerCount()).toBe(1);
      await vi.advanceTimersByTimeAsync((timeline.duration + 1) * 1000);
      expect(engine.snapshot().status).toBe("complete");
      expect(active).toHaveLength(0);
      expect(vi.getTimerCount()).toBe(0);
      engine.dispose();
    },
  );

  for (const direction of ["up", "down", "up-down"] as const) {
    it.each([0, 1])(
      `mantiene el timing después de saltar a sucesión %i en ${direction}`,
      async (target) => {
        const { engine, driver, timeline } = fixture({
          bpm: 80,
          upper: 54,
          start: direction === "down" ? 50 : 48,
          direction,
        });
        await engine.play();
        await engine.seek(0, target === 0 ? 1 : 0);
        vi.mocked(driver.play).mockClear();
        const origin = driver.now() + 0.06;
        await engine.seek(0, target);
        const first = timeline.events.find(
          (e) => e.succession === target && e.phase === "note",
        )!;
        await vi.advanceTimersByTimeAsync(100);
        expect(engine.snapshot().event).toEqual(first);
        await vi.advanceTimersByTimeAsync((timeline.duration + 0.2) * 1000);
        const audible = timeline.events.filter(
          (e) => e.midi !== null && e.at >= first.at,
        );
        const calls = vi.mocked(driver.play).mock.calls;
        expect(calls).toHaveLength(audible.length);
        audible.forEach((e, i) => {
          expect(calls[i][0]).toBe(e.midi);
          expect(calls[i][1] - origin).toBeCloseTo(e.at - first.at, 5);
        });
        expect(driver.stopAll).toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
        engine.dispose();
      },
    );
  }
});
