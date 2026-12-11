import { expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { initialLibrary } from "../data/catalog";
import { instantiate } from "../types";
import { confirmRoutineDeletion, RoutineCard } from "./RoutineCard";

it("muestra Eliminar y cancela el borrado sin invocar la acción", () => {
  const routine = {
    id: "routine",
    name: "Mi rutina",
    items: [instantiate(initialLibrary().exercises[0])],
    updatedAt: 1,
  };
  const onDelete = vi.fn();
  const markup = renderToStaticMarkup(
    <RoutineCard
      routine={routine}
      onEdit={vi.fn()}
      onPlay={vi.fn()}
      onDelete={onDelete}
    />,
  );
  expect(markup).toContain("Eliminar");
  const confirm = vi.fn(() => false);
  if (confirmRoutineDeletion(routine.name, confirm)) onDelete();
  expect(confirm).toHaveBeenCalledWith(
    '¿Eliminar "Mi rutina"?\nEsta acción no se puede deshacer.',
  );
  expect(onDelete).not.toHaveBeenCalled();
});
