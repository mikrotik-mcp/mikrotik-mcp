import { useState } from "react";
import type { ReactNode } from "react";
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import type { CollisionDetection, Modifier } from "@dnd-kit/core";
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { useHotkeys, defineHotkey } from "@tanstack/react-hotkeys";
import { GripVertical } from "lucide-react";
import { VIEWS } from "../../routing/navigation";
import type { ViewId } from "../../routing/navigation";

const digits = [1, 2, 3, 4, 5, 6, 7, 8, 9] as const;

/** Keep number keys tied to physical positions, including on Persian keyboards. */
export function usePinShortcuts(pins: ViewId[], choose: (id: ViewId) => void) {
  useHotkeys(
    digits.slice(0, pins.length).map((digit) =>
      defineHotkey({
        hotkey: { default: `[Digit${digit}]`, alternates: [`[Numpad${digit}]`] },
        callback: (event) => {
          const id = pins[digit - 1];
          const focused = document.activeElement as HTMLElement | null;
          if (
            !id ||
            event.repeat ||
            event.defaultPrevented ||
            focused?.isContentEditable ||
            focused?.closest(
              "input,textarea,select,[contenteditable=true],[role=textbox],[role=combobox]",
            ) ||
            document.querySelector(
              "[role=dialog][data-state=open], [role=alertdialog], [role=menu], [role=listbox], [data-reordering=true]",
            )
          )
            return;
          event.preventDefault();
          choose(id);
        },
      }),
    ),
    { target: window, ignoreInputs: true, preventDefault: false, stopPropagation: false },
  );
}

const vertical: Modifier = ({ transform }) => ({ ...transform, x: 0 });
const modifiers = [vertical];

/** Releasing outside the board cancels a pointer move. Arrow keys use the nearest row. */
const withinBoard: CollisionDetection = (args) => {
  const pointer = args.pointerCoordinates;
  if (
    pointer &&
    !Array.from(args.droppableRects.values()).some(
      (rect) =>
        pointer.x >= rect.left &&
        pointer.x <= rect.right &&
        pointer.y >= rect.top - 3 &&
        pointer.y <= rect.bottom + 3,
    )
  )
    return [];
  return closestCenter(args);
};

function SortablePin({
  id,
  children,
  disabled,
}: {
  id: ViewId;
  children: ReactNode;
  disabled: boolean;
}) {
  const {
    setNodeRef,
    setActivatorNodeRef,
    attributes,
    listeners,
    transform,
    transition,
    isDragging,
  } = useSortable({ id, disabled });
  const label = VIEWS.find((item) => item.id === id)!.label;
  return (
    <div
      ref={setNodeRef}
      className="shell-nav-row shell-pin-row"
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {!disabled && (
        <button
          type="button"
          className="shell-grip"
          ref={setActivatorNodeRef}
          {...attributes}
          {...listeners}
          aria-label={`Reorder ${label}`}
          title="Drag to reorder · Space to pick up, ↑ ↓ to move, Enter to drop, Esc to cancel"
        >
          <GripVertical size={15} aria-hidden="true" />
        </button>
      )}
      {children}
    </div>
  );
}

/** Persist only completed drops, keeping shortcuts stable throughout the gesture. */
export function PinBoard({
  pins,
  move,
  renderRow,
}: {
  pins: ViewId[];
  move: (from: number, to: number) => void;
  renderRow: (id: ViewId, index: number) => ReactNode;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    // Measure the next row after scrolling finishes, even during key repeat.
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
      scrollBehavior: "auto",
    }),
  );
  const [dragging, setDragging] = useState(false);
  const position = (id: string | number) => pins.findIndex((pin) => pin === id);
  const name = (id: string | number) => VIEWS.find((item) => item.id === id)?.label ?? "Page";
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={withinBoard}
      modifiers={modifiers}
      autoScroll={{ canScroll: (element) => !!element.closest(".shell-nav-scroll") }}
      accessibility={{
        screenReaderInstructions: {
          draggable:
            "Press Space to pick up a pinned page. Use Up and Down to move, Enter or Space to drop, Escape to cancel.",
        },
        announcements: {
          onDragStart: ({ active }) =>
            `Picked up ${name(active.id)}, position ${position(active.id) + 1} of ${pins.length}.`,
          onDragOver: ({ over }) =>
            over ? `Position ${position(over.id) + 1} of ${pins.length}.` : "Outside pinned pages.",
          onDragEnd: ({ over }) => (over ? "Dropped." : "Move cancelled."),
          onDragCancel: () => "Move cancelled.",
        },
      }}
      onDragStart={() => setDragging(true)}
      onDragCancel={() => setDragging(false)}
      onDragEnd={({ active, over }) => {
        setDragging(false);
        if (!over || over.id === active.id) return;
        const from = position(active.id),
          to = position(over.id);
        if (from >= 0 && to >= 0) move(from, to);
      }}
    >
      <SortableContext items={pins} strategy={verticalListSortingStrategy}>
        <div className="nav" data-reordering={dragging || undefined}>
          {pins.map((id, index) => (
            <SortablePin id={id} key={id} disabled={pins.length < 2}>
              {renderRow(id, index)}
            </SortablePin>
          ))}
        </div>
      </SortableContext>
    </DndContext>
  );
}
