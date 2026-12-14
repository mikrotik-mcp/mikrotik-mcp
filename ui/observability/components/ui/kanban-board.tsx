/** Adapted from @cult-ui/kanban-board. See cult-ui.LICENSE. */

import { useCallback, useState } from "react";
import type { ReactNode, DragEvent } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ScrollArea } from "./scroll-area";
import { RollingNumber } from "./rolling-number";

type CardData = { id: number };
type ColumnProps<T extends CardData, S extends string> = {
  column: { id: S; title: string; cards: T[] };
  controls: ReactNode;
  empty: ReactNode;
  icon: ReactNode;
  dropHint: ReactNode;
  draggingIds: number[];
  onDrop: (ids: number[], target: S) => void;
  renderCard: (card: T) => ReactNode;
};

const springTransition = {
  type: "spring" as const,
  stiffness: 500,
  damping: 30,
};
export const gentleSpring = {
  type: "spring" as const,
  stiffness: 300,
  damping: 26,
};

const cardVariants = {
  initial: { opacity: 0, y: 8, scale: 0.97, filter: "blur(4px)" },
  animate: { opacity: 1, y: 0, scale: 1, filter: "blur(0px)" },
  exit: { opacity: 0, y: -6, scale: 0.98, filter: "blur(3px)" },
};

function DropIndicator({ isActive }: { isActive: boolean }) {
  const reduce = useReducedMotion();
  return (
    <motion.div
      aria-hidden="true"
      className="fb-drop-indicator"
      initial={false}
      animate={{ opacity: isActive ? 1 : 0, scaleX: isActive ? 1 : 0.3 }}
      transition={reduce ? { duration: 0 } : { type: "spring", stiffness: 500, damping: 28 }}
    />
  );
}

/** Controlled columns keep server filtering and multi-card selection in the parent. */
export function Column<T extends CardData, S extends string>({
  column,
  controls,
  icon,
  empty,
  dropHint,
  draggingIds,
  onDrop,
  renderCard,
}: ColumnProps<T, S>) {
  const [dragOver, setDragOver] = useState(false);
  const reduce = useReducedMotion();
  const active = dragOver && draggingIds.length > 0;
  const handleDragOver = useCallback(
    (e: DragEvent<HTMLElement>) => {
      if (!draggingIds.length) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setDragOver(true);
    },
    [draggingIds],
  );
  const handleDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (draggingIds.length) onDrop(draggingIds, column.id);
  };
  return (
    <section
      className="fb-lane"
      data-status={column.id}
      data-populated={column.cards.length > 0}
      aria-label={`${column.title} column (${column.cards.length} issues)`}
      data-drop-active={active || undefined}
      onDragOver={handleDragOver}
      onDrop={handleDrop}
      onDragLeave={(e) => {
        if (!(e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)))
          setDragOver(false);
      }}
    >
      <motion.header
        className="fb-lane-head"
        initial={reduce ? false : { opacity: 0, y: -4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={gentleSpring}
      >
        {icon}
        <strong>{column.title}</strong>
        <motion.span
          className="fb-count"
          initial={reduce ? false : { scale: 0.6, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={springTransition}
        >
          <RollingNumber value={column.cards.length} />
        </motion.span>
        {controls}
      </motion.header>
      <DropIndicator isActive={active} />
      {active && <div className="fb-drop-hint">{dropHint}</div>}
      {column.cards.length === 0 ? (
        empty
      ) : (
        <ScrollArea
          className="fb-lane-scroll"
          viewportProps={{ "aria-label": `${column.title} reports` }}
        >
          <motion.div className="fb-lane-body" layoutScroll>
            <AnimatePresence initial={false} mode="popLayout">
              {column.cards.map((card, index) => (
                <motion.div
                  key={card.id}
                  className="fb-card-slot"
                  animate="animate"
                  exit={reduce ? undefined : "exit"}
                  initial={reduce ? false : "initial"}
                  layout={reduce ? false : "position"}
                  layoutId={reduce ? undefined : `feedback-${card.id}`}
                  variants={cardVariants}
                  transition={{
                    ...gentleSpring,
                    // A spring can overshoot zero, which is invalid for CSS blur.
                    filter: { type: "tween", duration: reduce ? 0 : 0.18 },
                    delay: reduce ? 0 : Math.min(index, 4) * 0.03,
                    layout: springTransition,
                  }}
                  whileHover={
                    reduce
                      ? undefined
                      : { y: -2, transition: { type: "spring", stiffness: 400, damping: 20 } }
                  }
                  whileTap={reduce ? undefined : { scale: 0.985 }}
                >
                  {renderCard(card)}
                </motion.div>
              ))}
            </AnimatePresence>
          </motion.div>
        </ScrollArea>
      )}
    </section>
  );
}
