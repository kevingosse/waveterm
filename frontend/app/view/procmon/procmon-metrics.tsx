// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { cn } from "@/util/util";
import {
    autoUpdate,
    flip,
    FloatingPortal,
    offset,
    shift,
    useDismiss,
    useFloating,
    useInteractions,
} from "@floating-ui/react";
import { useAtomValue } from "jotai";
import { ProcMonMetrics, type ProcMonViewModel } from "./procmon";

// The metrics as checkboxes that stay open while they are ticked, which a native menu does not: it closes on every
// click.
function MetricsPopover({ model }: { model: ProcMonViewModel }) {
    const anchor = useAtomValue(model.metricsAnchorAtom);
    const metrics = useAtomValue(model.metrics);
    const { refs, floatingStyles, context } = useFloating({
        open: anchor != null,
        onOpenChange: (open) => {
            if (!open) {
                model.closeMetricsPopover();
            }
        },
        elements: { reference: anchor },
        placement: "bottom-end",
        middleware: [offset(4), flip(), shift({ padding: 8 })],
        whileElementsMounted: autoUpdate,
    });
    const dismiss = useDismiss(context, {
        // the header button toggles the popover itself; closing it here as well would reopen it on the same click
        outsidePress: (event) => !anchor?.contains(event.target as Node),
    });
    const { getFloatingProps } = useInteractions([dismiss]);
    if (anchor == null) {
        return null;
    }
    return (
        <FloatingPortal>
            <div
                ref={refs.setFloating}
                style={floatingStyles}
                {...getFloatingProps()}
                className="z-[1000] min-w-[170px] py-1 rounded border border-border bg-modalbg shadow-lg text-xs"
            >
                <div className="px-3 pt-1 pb-1.5 text-[10px] font-semibold uppercase tracking-wide text-muted select-none">
                    Metrics
                </div>
                {ProcMonMetrics.map((def) => {
                    const checked = metrics.includes(def.key);
                    const isOnlyOne = checked && metrics.length == 1;
                    return (
                        <div
                            key={def.key}
                            role="menuitemcheckbox"
                            aria-checked={checked}
                            className={cn(
                                "flex items-center gap-2 px-3 py-1 select-none transition-colors",
                                !isOnlyOne && "cursor-pointer hover:bg-hoverbg"
                            )}
                            title={isOnlyOne ? "At least one metric is shown" : undefined}
                            onClick={() => model.toggleMetric(def.key)}
                        >
                            <i
                                className={cn(
                                    "fa-sharp w-3.5",
                                    checked ? "fa-solid fa-square-check text-accent" : "fa-regular fa-square text-muted"
                                )}
                            />
                            <span className="w-2 h-2 rounded-full shrink-0" style={{ background: def.color }} />
                            <span className={checked ? "text-primary" : "text-secondary"}>{def.label}</span>
                        </div>
                    );
                })}
            </div>
        </FloatingPortal>
    );
}

export { MetricsPopover };
