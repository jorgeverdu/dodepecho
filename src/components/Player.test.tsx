import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { initialLibrary } from "../data/catalog";
import { instantiate } from "../types";
import { Player } from "./Player";

it("deshabilita Ejercicio anterior en el primer ejercicio", () => {
  const markup = renderToStaticMarkup(
    <Player
      items={[instantiate(initialLibrary().exercises[0])]}
      title="Prueba"
      onClose={vi.fn()}
      volumePercent={140}
      onVolumeChange={vi.fn()}
      markKeyChanges={true}
      onMarkKeyChangesChange={vi.fn()}
      metronomeEnabled={false}
      onMetronomeEnabledChange={vi.fn()}
    />,
  );
  expect(markup).toMatch(
    /<button(?=[^>]*aria-label="Ejercicio anterior")(?=[^>]*disabled)[^>]*>/,
  );
  expect(markup).toContain("Reiniciar ejercicio");
  expect(markup).toContain("Siguiente ejercicio");
});
