// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { useDimensionsWithExistingRef } from "@/app/hook/useDimensions";
import { cn } from "@/util/util";
import * as Plot from "@observablehq/plot";
import dayjs from "dayjs";
import * as htl from "htl";
import { useAtomValue } from "jotai";
import * as React from "react";
import { ProcMonMetrics, type MetricDef, type ProcMonDataItem, type ProcMonViewModel } from "./procmon";
import { formatMetric, getByteUnit, getCoreAxis } from "./procmon-format";
import { MetricsPopover } from "./procmon-metrics";
import { ProcMonPicker } from "./procmon-picker";

type ProcMonViewProps = {
    blockId: string;
    model: ProcMonViewModel;
};

// the lowest top of the y axis, so that a nearly idle process does not fill its chart with noise
const MinAxisMax: Record<MetricDef["kind"], number> = {
    percent: 1,
    bytes: 16 * 1024 * 1024,
    count: 10,
};

function ProcMonView({ model, blockId }: ProcMonViewProps) {
    const showPicker = useAtomValue(model.showPicker);
    if (showPicker) {
        return <ProcMonPicker model={model} />;
    }
    return <ProcMonCharts model={model} blockId={blockId} />;
}

function ProcMonCharts({ model, blockId }: ProcMonViewProps) {
    const state = useAtomValue(model.stateAtom);
    const error = useAtomValue(model.errorAtom);
    const exitedTs = useAtomValue(model.exitedTsAtom);
    const data = useAtomValue(model.dataAtom);
    const metrics = useAtomValue(model.metrics);
    const numPoints = useAtomValue(model.numPoints);
    const procName = useAtomValue(model.procName);
    const cpuScale = useAtomValue(model.cpuScale);
    const numCpu = useAtomValue(model.numCpuAtom);
    const defs = ProcMonMetrics.filter((def) => metrics.includes(def.key));
    return (
        <div className="flex flex-col w-full h-full min-h-0 overflow-hidden">
            <MetricsPopover model={model} />
            {state == "exited" && (
                <div className="shrink-0 flex items-center gap-3 px-2 py-1.5 mb-1 text-xs rounded bg-warning/10 border border-warning/30">
                    <i className="fa-sharp fa-solid fa-circle-stop text-warning" />
                    <span className="flex-1 min-w-0 truncate">
                        {procName ?? "The process"} exited
                        {exitedTs != null ? ` at ${dayjs(exitedTs).format("HH:mm:ss")}` : ""}
                    </span>
                    <button
                        className="shrink-0 px-2 py-0.5 bg-accent/80 text-primary rounded hover:bg-accent transition-colors cursor-pointer"
                        onClick={() => model.openPicker()}
                    >
                        Choose a process
                    </button>
                </div>
            )}
            {state == "error" && (
                <div className="shrink-0 px-2 py-1.5 mb-1 text-xs text-error break-words">{error}</div>
            )}
            <div
                className={cn("flex-1 min-h-0 grid gap-2.5 grid-rows-[repeat(auto-fit,minmax(90px,1fr))]", {
                    "grid-cols-2": defs.length > 2,
                })}
            >
                {defs.map((def) => (
                    <MetricChart
                        key={def.key}
                        def={def}
                        data={data}
                        numPoints={numPoints}
                        blockId={blockId}
                        numCores={def.key == "cpu" && cpuScale == "core" ? numCpu : null}
                        caption={def.key == "cpu" ? <CpuScaleToggle model={model} /> : null}
                    />
                ))}
            </div>
        </div>
    );
}

// Says what the CPU percentage next to it is a percentage of, and switches that when clicked.
function CpuScaleToggle({ model }: { model: ProcMonViewModel }) {
    const cpuScale = useAtomValue(model.cpuScale);
    const numCpu = useAtomValue(model.numCpuAtom);
    const isPerCore = cpuScale == "core";
    return (
        <button
            className="min-w-0 truncate text-muted underline decoration-dotted underline-offset-2 hover:text-primary transition-colors cursor-pointer"
            title={
                isPerCore
                    ? `100% is one logical processor fully used, ${numCpu * 100}% all ${numCpu}. Click for the share of the whole machine.`
                    : `100% is all ${numCpu} logical processors fully used. Click to count one of them as 100%.`
            }
            onClick={() => model.setCpuScale(isPerCore ? "machine" : "core")}
        >
            {isPerCore ? "of one core" : "of the machine"}
        </button>
    );
}

type MetricChartProps = {
    def: MetricDef;
    data: ProcMonDataItem[];
    numPoints: number;
    blockId: string;
    // set to draw a share of the machine as a share of one of its cores
    numCores: number;
    caption: React.ReactNode;
};

function MetricChart({ def, data, numPoints, blockId, numCores, caption }: MetricChartProps) {
    const containerRef = React.useRef<HTMLDivElement>(null);
    const domRect = useDimensionsWithExistingRef(containerRef, 100);
    const width = domRect?.width ?? 0;
    const height = domRect?.height ?? 0;
    const last = data[data.length - 1];
    const maxX = last?.ts ?? Date.now();
    const minX = maxX - numPoints * 1000;
    const visible = data.filter((item) => item.ts >= minX);
    const valueOf = (item: ProcMonDataItem) => item[def.key] * (numCores ?? 1);
    let maxValue = 0;
    for (const item of visible) {
        maxValue = Math.max(maxValue, valueOf(item));
    }
    const axisMax = Math.max(maxValue * 1.1, MinAxisMax[def.kind]);
    // bytes are drawn in one unit for the whole chart, so that the axis gets round numbers of it
    const unit = def.kind == "bytes" ? getByteUnit(axisMax) : { divisor: 1, suffix: "" };
    const yOf = (item: ProcMonDataItem) => valueOf(item) / unit.divisor;
    const gradientId = `procmon-gradient-${blockId}-${def.key}`;

    React.useEffect(() => {
        const container = containerRef.current;
        if (container == null || width <= 0 || height <= 0) {
            return;
        }
        const coreAxis =
            numCores == null ? null : getCoreAxis(maxValue, numCores, Math.max(2, Math.floor(height / 40)));
        const plot = Plot.plot({
            width,
            height,
            // the same for every metric, so that stacked charts share their time axis
            marginLeft: 60,
            marginRight: 12,
            marginTop: 8,
            marginBottom: 22,
            x: {
                domain: [minX, maxX],
                grid: true,
                label: null,
                ticks: Math.max(2, Math.floor(width / 100)),
                tickFormat: (d) => dayjs(d).format("HH:mm:ss"),
            },
            y: {
                domain: [0, coreAxis?.max ?? axisMax / unit.divisor],
                nice: coreAxis == null,
                grid: true,
                label: null,
                ticks: coreAxis?.ticks ?? Math.max(2, Math.floor(height / 70)),
                tickFormat: (d) => (def.kind == "bytes" ? `${d} ${unit.suffix}` : def.kind == "percent" ? `${d}%` : `${d}`),
            },
            marks: [
                () => htl.svg`<defs>
                    <linearGradient id="${gradientId}" gradientTransform="rotate(90)">
                        <stop offset="0%" stop-color="${def.color}" stop-opacity="0.6" />
                        <stop offset="100%" stop-color="${def.color}" stop-opacity="0" />
                    </linearGradient>
                </defs>`,
                Plot.areaY(visible, { x: "ts", y: yOf, fill: `url(#${gradientId})` }),
                Plot.lineY(visible, { x: "ts", y: yOf, stroke: def.color, strokeWidth: 2 }),
                Plot.ruleX(
                    visible,
                    Plot.pointerX({ x: "ts", stroke: "var(--grey-text-color)", strokeWidth: 1, strokeDasharray: 2 })
                ),
                Plot.dot(
                    visible,
                    Plot.pointerX({ x: "ts", y: yOf, fill: def.color, r: 3, stroke: "var(--main-text-color)" })
                ),
                Plot.tip(
                    visible,
                    Plot.pointerX({
                        x: "ts",
                        y: yOf,
                        fill: "var(--main-bg-color)",
                        // above the point, unless it would be cut off there: the newest sample is at the right edge
                        preferredAnchor: "bottom",
                        dy: -8,
                        textPadding: 3,
                        title: (item: ProcMonDataItem) =>
                            `${dayjs(item.ts).format("HH:mm:ss")}  ${formatMetric(def.kind, valueOf(item))}`,
                    })
                ),
            ],
        });
        // out of the layout, so that the chart cannot change the size it is drawn at
        plot.style.position = "absolute";
        plot.style.inset = "0";
        container.append(plot);
        return () => {
            plot.remove();
        };
    });

    return (
        <div className="flex flex-col min-h-0 min-w-0">
            <div className="shrink-0 flex items-baseline gap-2 px-1 text-xs">
                <span className="text-secondary">{def.label}</span>
                <span className="font-mono" style={{ color: def.color }}>
                    {last == null ? "" : formatMetric(def.kind, valueOf(last))}
                </span>
                {last != null && caption}
            </div>
            <div ref={containerRef} className="relative flex-1 min-h-0 overflow-hidden" />
        </div>
    );
}

export { ProcMonView };
