import "fake-indexeddb/auto";
import { it, expect } from "vitest";
import { loadLibrary, saveLibrary } from "./storage";
import { instantiate } from "../types";
import { buildTimeline } from "../audio/timeline";
import { removeRoutine, updateRoutineItem, upsertRoutine } from "./libraryMutations";
import { LEGATO_ARTICULATION, STACCATO_ARTICULATION } from "../music/timing";
it("persiste rutinas, ejercicios, favoritos y ajustes sin mutar sus copias", async () => {
  const library = await loadLibrary();
  const original = library.exercises[0];
  const instance = instantiate(original);
  instance.bpm = 140;
  instance.vocalization = "RO";
  library.routines.push({
    id: "test",
    name: "Rutina local",
    items: [instance],
    updatedAt: 1,
  });
  library.exercises[0].favorite = true;
  library.settings.theme = "dark";
  library.settings.volumePercent = 250;
  await saveLibrary(library);
  const loaded = await loadLibrary();
  expect(loaded.routines[0].items[0].bpm).toBe(140);
  expect(loaded.exercises[0].bpm).toBe(85);
  expect(loaded.settings.theme).toBe("dark");
  expect(loaded.settings.volumePercent).toBe(250);
  expect(loaded.exercises[0].favorite).toBe(true);
  loaded.exercises[0].bpm = 180;
  await saveLibrary(loaded);
  expect((await loadLibrary()).routines[0].items[0].bpm).toBe(140);
});

it("añade volumen a una biblioteca antigua sin perder rutinas ni ejercicios personalizados", async () => {
  const { openDB } = await import("idb");
  const { initialLibrary } = await import("./catalog");
  const legacy = initialLibrary();
  legacy.settings.theme = "dark";
  delete (legacy.settings as Partial<typeof legacy.settings>).volumePercent;
  legacy.exercises[0].favorite = true;
  legacy.exercises.push({
    ...structuredClone(legacy.exercises[0]),
    id: "personal",
    name: "Mi patrón",
    bpm: 93,
    builtin: false,
  });
  const item = instantiate(legacy.exercises.at(-1)!);
  item.bpm = 77;
  item.pauseBeats = 3.5;
  legacy.routines = [
    { id: "old-routine", name: "Mi rutina", items: [item], updatedAt: 42 },
  ];
  const db = await openDB("vocalia", 1);
  await db.put("library", legacy, "state");
  await db.put("library", 2, "catalogVersion");
  const migrated = await loadLibrary();
  expect(migrated.routines).toEqual(legacy.routines);
  expect(migrated.exercises).toEqual(legacy.exercises);
  expect(migrated.settings).toEqual({
    theme: "dark",
    volumePercent: 140,
    markKeyChanges: true,
    metronomeEnabled: false,
  });
  expect(await db.get("library", "state")).toEqual(migrated);
  db.close();
});
it("añade el ajuste global a datos antiguos sin modificar rutinas ni favoritos", async () => {
  const { openDB } = await import("idb");
  const { initialLibrary } = await import("./catalog");
  const old = initialLibrary();
  delete (old.settings as Partial<typeof old.settings>).markKeyChanges;
  old.settings.volumePercent = 250;
  old.exercises[0].favorite = true;
  old.exercises.push({
    ...old.exercises[0],
    id: "custom-mark",
    builtin: false,
  });
  old.routines.push({
    id: "routine-mark",
    name: "Guardada",
    items: [instantiate(old.exercises.at(-1)!)],
    updatedAt: 4,
  });
  const before = structuredClone(old);
  const db = await openDB("vocalia", 1);
  await db.put("library", old, "state");
  await db.put("library", 2, "catalogVersion");
  const loaded = await loadLibrary();
  expect(loaded.settings).toEqual({ ...before.settings, markKeyChanges: true });
  expect(loaded.routines).toEqual(before.routines);
  expect(loaded.exercises).toEqual(before.exercises);
  loaded.settings.markKeyChanges = false;
  await saveLibrary(loaded);
  expect((await loadLibrary()).settings.markKeyChanges).toBe(false);
  db.close();
});

it("añade metrónomo apagado a datos antiguos y persiste el cambio sin tocar la biblioteca", async () => {
  const { openDB } = await import("idb");
  const { initialLibrary } = await import("./catalog");
  const old = initialLibrary();
  delete (old.settings as Partial<typeof old.settings>).metronomeEnabled;
  old.settings.volumePercent = 217;
  old.settings.markKeyChanges = false;
  old.exercises[0].favorite = true;
  old.exercises.push({ ...old.exercises[0], id: "custom-metro", builtin: false });
  old.routines.push({
    id: "routine-metro",
    name: "Conservar",
    items: [instantiate(old.exercises.at(-1)!)],
    updatedAt: 42,
  });
  const before = structuredClone(old);
  const db = await openDB("vocalia", 1);
  await db.put("library", old, "state");
  await db.put("library", 2, "catalogVersion");
  const loaded = await loadLibrary();
  expect(loaded.settings).toEqual({ ...before.settings, metronomeEnabled: false });
  expect(loaded.exercises).toEqual(before.exercises);
  expect(loaded.routines).toEqual(before.routines);
  loaded.settings.metronomeEnabled = true;
  await saveLibrary(loaded);
  const reopened = await loadLibrary();
  expect(reopened.settings.metronomeEnabled).toBe(true);
  expect(reopened.exercises).toEqual(before.exercises);
  expect(reopened.routines).toEqual(before.routines);
  db.close();
});

it("migra una vez los seeds a tempos lentos sin tocar datos personalizados", async () => {
  const { openDB } = await import("idb");
  const { initialLibrary } = await import("./catalog");
  const legacy = initialLibrary();
  legacy.exercises.forEach((e) => (e.bpm = 100));
  legacy.exercises[0].favorite = true;
  legacy.exercises[1].bpm = 112;
  const custom = {
    ...structuredClone(legacy.exercises[2]),
    id: "custom",
    builtin: false,
    name: "Mi ejercicio",
  };
  legacy.exercises.push(custom);
  const instance = instantiate(legacy.exercises[0]);
  legacy.routines = [
    {
      id: "legacy-routine",
      name: "Conservar",
      items: [instance],
      updatedAt: 123,
    },
  ];
  legacy.settings.theme = "dark";
  const before = structuredClone(legacy);
  const db = await openDB("vocalia", 1);
  await db.put("library", legacy, "state");
  await db.delete("library", "catalogVersion");
  const migrated = await loadLibrary();
  const defaults = initialLibrary();
  expect(migrated.exercises[0]).toEqual({ ...before.exercises[0], bpm: 85 });
  expect(migrated.exercises[1]).toEqual(before.exercises[1]);
  for (let i = 2; i < 14; i++)
    expect(migrated.exercises[i]).toEqual({
      ...before.exercises[i],
      bpm: defaults.exercises[i].bpm,
    });
  expect(migrated.exercises.at(-1)).toEqual(custom);
  expect(migrated.routines).toEqual(before.routines);
  expect(migrated.settings).toEqual(before.settings);
  expect(await db.get("library", "catalogVersion")).toBe(2);
  expect(await db.get("library", "state")).toEqual(migrated);
  // A tempo chosen after migration must not be treated as an old default again.
  migrated.exercises[0].bpm = 100;
  await saveLibrary(migrated);
  expect(await loadLibrary()).toEqual(migrated);
  db.close();
});

it("incluye 14 tempos de 70 a 90 BPM con escalas y arpegios diferenciados", async () => {
  const { initialLibrary } = await import("./catalog");
  const { exercises } = initialLibrary();
  expect(exercises).toHaveLength(14);
  for (const e of exercises) {
    expect(e.bpm).toBeGreaterThanOrEqual(70);
    expect(e.bpm).toBeLessThanOrEqual(90);
  }
  expect(exercises[1].bpm).toBe(80);
  expect(exercises[3].bpm).toBe(75);
});

it("conserva reproducción de rutina antigua y volumen previamente elegido", async () => {
  const { initialLibrary } = await import("./catalog");
  const legacy = initialLibrary();
  const item = instantiate(legacy.exercises[2]);
  item.start = 48;
  item.lower = 48;
  item.upper = 72;
  legacy.routines = [
    { id: "antes-v2", name: "Rutina anterior", items: [item], updatedAt: 7 },
  ];
  legacy.settings.volumePercent = 200;
  legacy.routines[0].items[0].articulation = 0.88;
  const expected = buildTimeline(legacy.routines[0].items);
  await saveLibrary(legacy);
  const loaded = await loadLibrary();
  expect(loaded.routines).toEqual(legacy.routines);
  expect(loaded.routines[0].items[0].articulation).toBe(0.88);
  expect(
    expected.events.find((event) => event.phase === "note")!.gate,
  ).toBeCloseTo(
    expected.events.find((event) => event.phase === "note")!.duration *
      LEGATO_ARTICULATION,
  );
  expect(loaded.settings.volumePercent).toBe(200);
  expect(buildTimeline(loaded.routines[0].items)).toEqual(expected);
  expect(expected.events.find((event) => event.phase === "note")?.midi).toBe(
    55,
  );
});

it("guarda y reabre la articulación de una instancia sin cambiar el ejercicio original", async () => {
  const { initialLibrary } = await import("./catalog");
  const library = initialLibrary();
  const source = library.exercises[1];
  const instance = instantiate(source);
  instance.articulation = STACCATO_ARTICULATION;
  library.routines = [
    {
      id: "articulation-routine",
      name: "Articulada",
      items: [instance],
      updatedAt: 1,
    },
  ];
  await saveLibrary(library);
  const loaded = await loadLibrary();
  expect(loaded.routines[0].items[0].articulation).toBe(STACCATO_ARTICULATION);
  expect(loaded.exercises[1].articulation).toBe(LEGATO_ARTICULATION);
});

it("guarda cambios consecutivos en dos instancias de una rutina existente tras otra escritura", async () => {
  const { initialLibrary } = await import("./catalog");
  const { openDB } = await import("idb");
  const original = initialLibrary();
  const customExercise = {
    ...structuredClone(original.exercises[1]),
    id: "custom-exercise",
    name: "Mi ejercicio",
    builtin: false,
  };
  original.exercises.push(customExercise);
  const first = instantiate(original.exercises[1]);
  const second = instantiate(original.exercises[3]);
  original.routines = [
    {
      id: "existing-routine",
      name: "Rutina existente",
      items: [first, second],
      updatedAt: 1,
    },
    {
      id: "untouched-routine",
      name: "Otra rutina",
      items: [instantiate(original.exercises[2])],
      updatedAt: 1,
    },
  ];
  await saveLibrary(original);

  let draft = structuredClone((await loadLibrary()).routines[0]);
  draft = updateRoutineItem(draft, first.id, (item) => ({
    ...item,
    vocalization: "TEST",
  }));
  draft = updateRoutineItem(draft, first.id, (item) => ({
    ...item,
    bpm: 137,
  }));
  draft = updateRoutineItem(draft, first.id, (item) => ({
    ...item,
    pauseBeats: 2.5,
  }));
  draft = updateRoutineItem(draft, second.id, (item) => ({
    ...item,
    vocalization: "MA",
    bpm: 91,
    step: 2,
  }));

  const latest = await loadLibrary();
  latest.settings.volumePercent = 200;
  latest.exercises[0].favorite = true;
  await saveLibrary(latest);
  await saveLibrary(upsertRoutine(latest, { ...draft, updatedAt: 2 }));

  const db = await openDB("vocalia", 1);
  const stored = await db.get("library", "state");
  expect(stored.routines[0].items[0]).toMatchObject({
    vocalization: "TEST",
    bpm: 137,
    pauseBeats: 2.5,
  });
  expect(stored.routines[0].items[1]).toMatchObject({
    vocalization: "MA",
    bpm: 91,
    step: 2,
  });
  expect(stored.settings.volumePercent).toBe(200);
  expect(stored.exercises[0].favorite).toBe(true);
  expect(stored.exercises.at(-1)).toEqual(customExercise);
  expect(stored.routines[1]).toEqual(original.routines[1]);
  db.close();

  const reopened = (await loadLibrary()).routines[0];
  expect(reopened).toEqual(stored.routines[0]);
  expect(reopened.items[0].id).toBe(first.id);
  expect(reopened.items[1].id).toBe(second.id);
});

it("elimina solo la rutina elegida y conserva las demás tras recargar", async () => {
  const { initialLibrary } = await import("./catalog");
  const library = initialLibrary();
  const first = {
    id: "delete-one",
    name: "Una",
    items: [instantiate(library.exercises[0])],
    updatedAt: 1,
  };
  const second = {
    id: "keep-two",
    name: "Dos",
    items: [instantiate(library.exercises[1])],
    updatedAt: 2,
  };
  library.routines = [first, second];
  library.exercises[0].favorite = true;
  library.settings.theme = "dark";
  await saveLibrary(library);
  const updated = removeRoutine(await loadLibrary(), first.id);
  expect(updated.routines).toEqual([second]);
  await saveLibrary(updated);
  const reloaded = await loadLibrary();
  expect(reloaded.routines).toEqual([second]);
  expect(reloaded.exercises).toEqual(library.exercises);
  expect(reloaded.settings).toEqual(library.settings);
});
