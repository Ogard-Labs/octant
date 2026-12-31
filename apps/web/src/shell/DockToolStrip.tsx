import { ChevronDown, GripVertical, X } from "../ui/icons";
import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { useDismissOnOutsidePointer } from "../lib/useDismissOnOutsidePointer";
import { DockToolIcon } from "./dockToolIcons";
import { partitionDockTools } from "./dockToolStripModel";
import { IconButton } from "./IconButton";
import { OctantButton } from "../ui/base/OctantButton";
import { OctantContextMenu } from "../ui/base/OctantContextMenu";
import type { OctantMenuItem } from "../ui/base/OctantMenu";
import type {
  RightUtilityDockSurfaceDescriptor,
  RightUtilityDockSurfaceId,
  RightUtilityDockTabDescriptor,
} from "./rightUtilityDockModel";

const UNMEASURED_TOOL_WIDTH = 192;
const OVERFLOW_SLOT_WIDTH = 40;

export interface DockToolStripProps {
  readonly active?: string;
  readonly capacity?: number;
  readonly onClose: (tabId: string) => void;
  /** What a tab's context menu offers; no items means the tab has no menu. */
  readonly menuFor?: (tabId: string) => ReadonlyArray<OctantMenuItem>;
  readonly onMenuAction?: (tabId: string, value: string) => void;
  readonly onSelect: (tabId: string) => void;
  /** A tab was picked up to be dropped on the dock body, and the drag ended. */
  readonly onTabDragEnd?: () => void;
  readonly onTabDragStart?: (tabId: string) => void;
  /** Tabs whose tool is on screen in a tile, the focused one included. */
  readonly shown?: ReadonlySet<string>;
  readonly tabs: ReadonlyArray<RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor>;
  /** By tab: what the mark of a Terminal whose shell runs a program says. */
  readonly busy?: ReadonlyMap<string, string>;
}

export const DockToolStrip = memo(function DockToolStrip(props: DockToolStripProps) {
  const [measuredCapacity, setMeasuredCapacity] = useState(props.tabs.length);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const strip = useRef<HTMLDivElement>(null);
  const tabWidths = useRef(new Map<string, number>());
  const overflowId = useId();
  const overflowTrigger = useRef<HTMLButtonElement>(null);
  const overflowRegion = useRef<HTMLSpanElement>(null);
  const capacity = props.capacity ?? measuredCapacity;
  const { visible, overflow } = useMemo(
    () => partitionDockTools(props.tabs, props.active, capacity),
    [props.tabs, props.active, capacity],
  );

  useLayoutEffect(() => {
    if (props.capacity !== undefined) return;
    const node = strip.current;
    if (node === null) return;
    const cluster = node.parentElement;
    const measure = () => {
      const width = cluster === null ? node.clientWidth : cluster.clientWidth;
      if (width === 0) {
        // Without layout, retain every tab until there is a measurable cluster.
        if (measuredCapacity !== props.tabs.length) setMeasuredCapacity(props.tabs.length);
        return;
      }
      const style = getComputedStyle(cluster ?? node);
      const padding =
        (Number.parseFloat(style.paddingLeft) || 0) + (Number.parseFloat(style.paddingRight) || 0);
      const gap = Number.parseFloat(style.columnGap) || Number.parseFloat(style.gap) || 0;
      let siblings = 0;
      if (cluster !== null) {
        for (const child of cluster.children) {
          if (
            child !== node &&
            child instanceof HTMLElement &&
            getComputedStyle(child).display !== "none"
          )
            siblings += child.offsetWidth + gap;
        }
      }
      const mountedTabs = node.querySelectorAll<HTMLElement>(".dock-tool-strip__tab");
      mountedTabs.forEach((element, index) => {
        const tool = visible[index];
        if (tool !== undefined) {
          const label = element.querySelector<HTMLElement>(".dock-tool-strip__select > span");
          // Overflow can clip the tab before its buttons shrink. Measure the
          // contents so switching into overflow cannot create apparent space.
          const clippedWidth =
            label === null ? 0 : Math.max(0, label.scrollWidth - label.clientWidth);
          const tabStyle = getComputedStyle(element);
          const inset =
            (Number.parseFloat(tabStyle.paddingLeft) || 0) +
            (Number.parseFloat(tabStyle.paddingRight) || 0) +
            (Number.parseFloat(tabStyle.borderLeftWidth) || 0) +
            (Number.parseFloat(tabStyle.borderRightWidth) || 0);
          const childGap = Number.parseFloat(tabStyle.columnGap) || 0;
          const contentWidth = [...element.children].reduce(
            (sum, child) => sum + child.getBoundingClientRect().width,
            inset + Math.max(0, element.children.length - 1) * childGap,
          );
          tabWidths.current.set(
            tool.id,
            Math.min(
              UNMEASURED_TOOL_WIDTH,
              Math.max(element.getBoundingClientRect().width, contentWidth) + clippedWidth,
            ),
          );
        }
      });
      const currentIds = new Set(props.tabs.map((tab) => tab.id));
      for (const id of tabWidths.current.keys())
        if (!currentIds.has(id)) tabWidths.current.delete(id);
      const available = Math.max(0, width - padding - siblings);
      const tabGap = Number.parseFloat(getComputedStyle(node).gap) || 0;
      let next = props.tabs.length;
      while (next > 1) {
        const partition = partitionDockTools(props.tabs, props.active, next);
        const used =
          partition.visible.reduce(
            (sum, tab) => sum + (tabWidths.current.get(tab.id) ?? UNMEASURED_TOOL_WIDTH),
            0,
          ) +
          Math.max(0, partition.visible.length - 1) * tabGap +
          (partition.overflow.length > 0 ? OVERFLOW_SLOT_WIDTH + tabGap : 0);
        if (used <= available) break;
        next -= 1;
      }
      if (next !== measuredCapacity) setMeasuredCapacity(next);
    };
    // Measure the actual labels and exclude the padding reserved for native
    // window controls. Counting that padding as tab space caused real click
    // targets to sit underneath the bottom-panel and sidebar controls.
    measure();
    if (typeof ResizeObserver === "undefined") return;
    let frameId: number | undefined;
    const scheduleMeasure = () => {
      if (typeof requestAnimationFrame !== "function") {
        measure();
        return;
      }
      if (frameId !== undefined) return;
      frameId = requestAnimationFrame(() => {
        frameId = undefined;
        measure();
      });
    };
    const observer = new ResizeObserver(scheduleMeasure);
    observer.observe(cluster ?? node);
    for (const element of node.querySelectorAll(".dock-tool-strip__tab")) observer.observe(element);
    return () => {
      if (frameId !== undefined && typeof cancelAnimationFrame === "function") {
        cancelAnimationFrame(frameId);
      }
      observer.disconnect();
    };
  }, [props.capacity, props.tabs, props.active, measuredCapacity, visible]);

  useEffect(() => {
    if (overflow.length === 0) setOverflowOpen(false);
  }, [overflow.length]);

  const dismissOverflow = useCallback(() => setOverflowOpen(false), []);
  useDismissOnOutsidePointer(overflowOpen, dismissOverflow, overflowRegion);

  function onStripKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (props.tabs.length === 0) return;
    const index = props.tabs.findIndex((tool) => tool.id === props.active);
    const current = index < 0 ? 0 : index;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      event.preventDefault();
      const next = props.tabs[(current + 1) % props.tabs.length];
      if (next !== undefined) props.onSelect(next.id);
      return;
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = props.tabs[(current - 1 + props.tabs.length) % props.tabs.length];
      if (next !== undefined) props.onSelect(next.id);
      return;
    }
    if (event.key === "Home") {
      event.preventDefault();
      const next = props.tabs[0];
      if (next !== undefined) props.onSelect(next.id);
      return;
    }
    if (event.key === "End") {
      event.preventDefault();
      const next = props.tabs[props.tabs.length - 1];
      if (next !== undefined) props.onSelect(next.id);
    }
  }

  return (
    <div className="dock-tool-strip" ref={strip}>
      <div
        aria-label="Open tools"
        className="dock-tool-strip__tabs"
        onKeyDown={onStripKeyDown}
        role="tablist"
      >
        {visible.map((tool) => {
          const items = props.menuFor?.(tool.id) ?? [];
          const tab = (
            <>
              <OctantButton
                aria-description={
                  props.shown?.has(tool.id) === true && tool.id !== props.active
                    ? "Shown"
                    : undefined
                }
                aria-selected={tool.id === props.active}
                className="dock-tool-strip__select content-tab__select border-0 bg-transparent text-inherit hover:bg-transparent active:bg-transparent focus-visible:bg-transparent aria-expanded:bg-transparent window-no-drag"
                data-dock-tab={tool.id}
                data-shown={props.shown?.has(tool.id) === true ? "true" : undefined}
                draggable={props.onTabDragStart === undefined ? undefined : true}
                onClick={() => props.onSelect(tool.id)}
                onDragEnd={() => props.onTabDragEnd?.()}
                onAuxClick={(event) => {
                  if (event.button !== 1) return;
                  event.preventDefault();
                  props.onClose(tool.id);
                }}
                onMouseDown={(event) => {
                  // A middle press would otherwise start the platform's autoscroll.
                  if (event.button === 1) event.preventDefault();
                }}
                onKeyDown={(event) => {
                  const closeKey =
                    event.key === "Delete" ||
                    event.key === "Backspace" ||
                    (event.key.toLowerCase() === "w" && event.metaKey && !event.shiftKey);
                  if (closeKey) {
                    event.preventDefault();
                    props.onClose(tool.id);
                    return;
                  }
                  // The menu key is the only keyboard route the browser turns into
                  // a context menu, and a Mac has none: Shift+F10 asks for it too.
                  if (event.key !== "F10" || !event.shiftKey) return;
                  event.preventDefault();
                  const bounds = event.currentTarget.getBoundingClientRect();
                  event.currentTarget.dispatchEvent(
                    new MouseEvent("contextmenu", {
                      bubbles: true,
                      cancelable: true,
                      clientX: bounds.left,
                      clientY: bounds.bottom,
                    }),
                  );
                }}
                onDragStart={(event) => {
                  // Some engines refuse to start a drag that carries no data.
                  event.dataTransfer.setData("text/plain", tool.label);
                  event.dataTransfer.effectAllowed = "move";
                  props.onTabDragStart?.(tool.id);
                }}
                role="tab"
                title={tool.label}
                size="sm"
                tabIndex={
                  tool.id ===
                  (props.tabs.some((tab) => tab.id === props.active)
                    ? props.active
                    : props.tabs[0]?.id)
                    ? 0
                    : -1
                }
                type="button"
                variant="ghost"
              >
                {props.onTabDragStart === undefined ? (
                  <DockToolIcon surface={dockToolSurface(tool)} />
                ) : (
                  <i aria-hidden="true" className="content-tab__glyph">
                    <span className="content-tab__icon">
                      <DockToolIcon surface={dockToolSurface(tool)} />
                    </span>
                    <GripVertical aria-hidden="true" className="content-tab__grip" size={16} />
                  </i>
                )}
                <span className="content-tab__label">{tool.label}</span>
                {props.busy?.get(tool.id) === undefined ? null : (
                  <span
                    aria-label={props.busy.get(tool.id)}
                    className="content-tab__busy"
                    role="img"
                  />
                )}
              </OctantButton>
              <IconButton
                className="dock-tool-strip__close content-tab__close text-muted-foreground"
                icon={X}
                label={`Hide ${tool.label}`}
                onClick={() => props.onClose(tool.id)}
              />
            </>
          );
          // One wrapper whatever the menu holds: swapping it when a tab gained
          // or lost its items remounted the button, which dropped keyboard focus
          // and the source of a drag in flight.
          return (
            <OctantContextMenu
              items={items}
              key={tool.id}
              onValueChange={(value) => props.onMenuAction?.(tool.id, value)}
              triggerClassName="dock-tool-strip__tab content-tab content-tab--tool"
            >
              {tab}
            </OctantContextMenu>
          );
        })}
      </div>
      {overflow.length === 0 ? null : (
        <span
          className="dock-tool-strip__overflow"
          onKeyDown={(event) => {
            if (!overflowOpen || event.key !== "Escape") return;
            event.preventDefault();
            setOverflowOpen(false);
            overflowTrigger.current?.focus();
          }}
          ref={overflowRegion}
        >
          {/* The tabs that did not fit, counted. A "…" labelled "More tools"
              read as a second way to add a tool beside the plus; these are
              tabs already open, so the control says how many. */}
          <OctantButton
            aria-controls={overflowId}
            aria-expanded={overflowOpen}
            aria-label={
              overflow.length === 1 ? "1 more open tab" : `${overflow.length} more open tabs`
            }
            className="dock-tool-strip__more window-no-drag"
            onClick={() => setOverflowOpen((open) => !open)}
            ref={overflowTrigger}
            size="sm"
            {...(overflowOpen ? {} : { title: "Open tabs that don't fit" })}
            type="button"
            variant="ghost"
          >
            <span>{overflow.length}</span>
            <ChevronDown aria-hidden="true" size={12} />
          </OctantButton>
          {overflowOpen ? (
            <span className="workspace-disclosure dock-tool-strip__overflow-menu" id={overflowId}>
              <span className="workspace-disclosure__caption">Also open</span>
              {overflow.map((tool) => (
                <span className="dock-tool-strip__overflow-row" key={tool.id}>
                  <OctantButton
                    className="workspace-disclosure__action window-no-drag"
                    onClick={() => {
                      props.onSelect(tool.id);
                      setOverflowOpen(false);
                    }}
                    type="button"
                    variant="bare"
                  >
                    <DockToolIcon surface={dockToolSurface(tool)} />
                    <span>{tool.label}</span>
                  </OctantButton>
                  <IconButton
                    className="dock-tool-strip__close dock-tool-strip__close--overflow"
                    icon={X}
                    label={`Hide ${tool.label}`}
                    onClick={() => props.onClose(tool.id)}
                  />
                </span>
              ))}
            </span>
          ) : null}
        </span>
      )}
    </div>
  );
});

function dockToolSurface(
  tool: RightUtilityDockSurfaceDescriptor | RightUtilityDockTabDescriptor,
): RightUtilityDockSurfaceId {
  return "surface" in tool ? tool.surface.id : tool.id;
}
