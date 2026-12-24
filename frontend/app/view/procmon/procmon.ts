// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { BlockModel } from "@/app/block/block-model";
import type { BlockNodeModel } from "@/app/block/blocktypes";
import { globalStore } from "@/app/store/jotaiStore";
import { waveEventSubscribeSingle } from "@/app/store/wps";
import { makeORef } from "@/app/store/wos";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import type { MetaKeyAtomFnType, WaveEnv, WaveEnvSubset } from "@/app/waveenv/waveenv";
import { getLayoutModelForStaticTab } from "@/layout/index";
import * as jotai from "jotai";
import * as React from "react";

export type ProcMonEnv = WaveEnvSubset<{
    rpc: {
        ProcMonWatchCommand: WaveEnv["rpc"]["ProcMonWatchCommand"];
        ProcMonListCommand: WaveEnv["rpc"]["ProcMonListCommand"];
        EventReadHistoryCommand: WaveEnv["rpc"]["EventReadHistoryCommand"];
        SetMetaCommand: WaveEnv["rpc"]["SetMetaCommand"];
    };
    wos: WaveEnv["wos"];
    getBlockMetaKeyAtom: MetaKeyAtomFnType<
        | "procmon:pid"
        | "procmon:createtime"
        | "procmon:name"
        | "procmon:termblockid"
        | "procmon:metrics"
        | "procmon:cpuscale"
        | "graph:numpoints"
    >;
}>;

// Loaded with the first process monitor block: the view brings the chart library with it.
const ProcMonView = React.lazy(async () => ({ default: (await import("./procmon-view")).ProcMonView }));

export type MetricKey = "cpu" | "privatebytes" | "workingset" | "threads" | "handles";

export type MetricDef = {
    key: MetricKey;
    label: string;
    kind: "percent" | "bytes" | "count";
    color: string;
};

export const ProcMonMetrics: MetricDef[] = [
    { key: "cpu", label: "CPU", kind: "percent", color: "var(--sysinfo-cpu-color)" },
    { key: "privatebytes", label: "Private Bytes", kind: "bytes", color: "var(--sysinfo-mem-color)" },
    { key: "workingset", label: "Working Set", kind: "bytes", color: "#9C7BEA" },
    { key: "threads", label: "Threads", kind: "count", color: "#FFC107" },
    { key: "handles", label: "Handles", kind: "count", color: "#FF8A65" },
];

const DefaultMetrics: MetricKey[] = ["cpu", "privatebytes"];

// What 100% CPU stands for: every processor of the machine in use, or one of them.
export type CpuScale = "machine" | "core";

const DefaultNumPoints = 300;

const TimeWindows: { label: string; numPoints: number }[] = [
    { label: "1 minute", numPoints: 60 },
    { label: "5 minutes", numPoints: 300 },
    { label: "15 minutes", numPoints: 900 },
    { label: "1 hour", numPoints: 3600 },
];

const PickerRefreshMs = 2000;

export type ProcMonDataItem = {
    ts: number;
    cpu: number;
    privatebytes: number;
    workingset: number;
    threads: number;
    handles: number;
};

export type ProcMonState = "none" | "loading" | "running" | "exited" | "error";

export type PickerTerm = {
    blockId: string;
    blockNum: number;
    cwd: string;
    error: string;
    processes: ProcMonProcess[];
};

export type PickerData = {
    terms: PickerTerm[];
    processes: ProcMonProcess[];
};

function sampleToDataItem(sample: ProcMonSample): ProcMonDataItem {
    return {
        ts: sample.ts,
        cpu: sample.cpu,
        privatebytes: sample.privatebytes,
        workingset: sample.workingset,
        threads: sample.threads,
        handles: sample.handles,
    };
}

export class ProcMonViewModel implements ViewModel {
    viewType = "procmon";
    blockId: string;
    nodeModel: BlockNodeModel;
    env: ProcMonEnv;

    viewIcon = jotai.atom<string>("monitor-waveform");
    viewName = jotai.atom<string>("Process");
    viewText: jotai.Atom<HeaderElem[]>;
    endIconButtons: jotai.Atom<IconButtonDecl[]>;

    pid: jotai.Atom<number>;
    createTime: jotai.Atom<number>;
    procName: jotai.Atom<string>;
    termBlockId: jotai.Atom<string>;
    metrics: jotai.Atom<MetricKey[]>;
    cpuScale: jotai.Atom<CpuScale>;
    numPoints: jotai.Atom<number>;
    targetKey: jotai.Atom<string>;
    showPicker: jotai.Atom<boolean>;

    dataAtom = jotai.atom<ProcMonDataItem[]>([]) as jotai.PrimitiveAtom<ProcMonDataItem[]>;
    stateAtom = jotai.atom<ProcMonState>("loading") as jotai.PrimitiveAtom<ProcMonState>;
    errorAtom = jotai.atom(null) as jotai.PrimitiveAtom<string>;
    exitedTsAtom = jotai.atom(null) as jotai.PrimitiveAtom<number>;
    // the number of processors that a sample's CPU percentage is relative to
    numCpuAtom = jotai.atom(1) as jotai.PrimitiveAtom<number>;
    pickerOpenAtom = jotai.atom(false) as jotai.PrimitiveAtom<boolean>;
    pickerDataAtom = jotai.atom(null) as jotai.PrimitiveAtom<PickerData>;
    pickerErrorAtom = jotai.atom(null) as jotai.PrimitiveAtom<string>;
    pickerFilterAtom = jotai.atom("") as jotai.PrimitiveAtom<string>;
    pickerInputRef = React.createRef<HTMLInputElement>();
    // the header button the metrics popover hangs from, while it is open
    metricsAnchorAtom = jotai.atom(null) as jotai.PrimitiveAtom<HTMLElement>;

    disposed = false;
    watchEpoch = 0;
    // samples that arrive while the history is being read, merged in once it has been
    pendingSamples: ProcMonSample[] = [];
    pickerTimer: ReturnType<typeof setTimeout> = null;
    unsubFns: (() => void)[] = [];

    constructor({ blockId, nodeModel, waveEnv }: ViewModelInitType) {
        this.blockId = blockId;
        this.nodeModel = nodeModel;
        this.env = waveEnv;
        this.pid = jotai.atom((get) => get(this.env.getBlockMetaKeyAtom(blockId, "procmon:pid")));
        this.createTime = jotai.atom((get) => get(this.env.getBlockMetaKeyAtom(blockId, "procmon:createtime")));
        this.procName = jotai.atom((get) => get(this.env.getBlockMetaKeyAtom(blockId, "procmon:name")));
        this.termBlockId = jotai.atom((get) => get(this.env.getBlockMetaKeyAtom(blockId, "procmon:termblockid")));
        this.metrics = jotai.atom((get) => {
            const metrics = get(this.env.getBlockMetaKeyAtom(blockId, "procmon:metrics"));
            const known = (metrics ?? []).filter((key) =>
                ProcMonMetrics.some((def) => def.key == key)
            ) as MetricKey[];
            return known.length > 0 ? known : DefaultMetrics;
        });
        this.cpuScale = jotai.atom((get) =>
            get(this.env.getBlockMetaKeyAtom(blockId, "procmon:cpuscale")) == "core" ? "core" : "machine"
        );
        this.numPoints = jotai.atom((get) => {
            const numPoints = get(this.env.getBlockMetaKeyAtom(blockId, "graph:numpoints"));
            return numPoints == null || numPoints <= 0 ? DefaultNumPoints : numPoints;
        });
        this.targetKey = jotai.atom((get) => `${get(this.pid) ?? 0}:${get(this.createTime) ?? 0}`);
        this.showPicker = jotai.atom((get) => get(this.pickerOpenAtom) || !(get(this.pid) > 0));
        this.viewText = jotai.atom((get) => {
            const pid = get(this.pid);
            if (!(pid > 0)) {
                return [];
            }
            const rtn: HeaderElem[] = [
                { elemtype: "text", text: get(this.procName) ?? "", noGrow: true },
                { elemtype: "text", text: `PID ${pid}`, className: "text-muted", noGrow: true },
            ];
            if (get(this.stateAtom) == "exited") {
                rtn.push({ elemtype: "text", text: "exited", className: "text-warning", noGrow: true });
            }
            return rtn;
        });
        this.endIconButtons = jotai.atom((get) => {
            if (!(get(this.pid) > 0)) {
                return [];
            }
            const pickerOpen = get(this.pickerOpenAtom);
            const buttons: IconButtonDecl[] = [];
            if (!pickerOpen) {
                buttons.push({
                    elemtype: "iconbutton",
                    icon: "list-check",
                    title: "Metrics",
                    click: (e) => this.toggleMetricsPopover(e.currentTarget as HTMLElement),
                });
            }
            buttons.push({
                elemtype: "iconbutton",
                icon: "crosshairs",
                title: pickerOpen ? "Back to the charts" : "Choose another process",
                click: () => (pickerOpen ? this.closePicker() : this.openPicker()),
            });
            return buttons;
        });

        this.unsubFns.push(
            waveEventSubscribeSingle({
                eventType: "procmon",
                scope: makeORef("block", blockId),
                handler: (event) => this.handleSample(event.data),
            })
        );
        this.unsubFns.push(globalStore.sub(this.targetKey, () => this.startWatch()));
        this.unsubFns.push(globalStore.sub(this.numPoints, () => this.startWatch()));
        this.unsubFns.push(globalStore.sub(this.showPicker, () => this.updatePickerPolling()));
        this.startWatch();
        this.updatePickerPolling();
    }

    get viewComponent(): ViewComponent {
        return ProcMonView;
    }

    async startWatch() {
        const epoch = ++this.watchEpoch;
        const pid = globalStore.get(this.pid);
        const createTime = globalStore.get(this.createTime) ?? 0;
        this.pendingSamples = [];
        globalStore.set(this.dataAtom, []);
        globalStore.set(this.exitedTsAtom, null);
        globalStore.set(this.errorAtom, null);
        if (!(pid > 0)) {
            globalStore.set(this.stateAtom, "none");
            return;
        }
        globalStore.set(this.stateAtom, "loading");
        try {
            const status = await this.env.rpc.ProcMonWatchCommand(TabRpcClient, {
                blockid: this.blockId,
                pid,
                createtime: createTime,
            });
            if (this.disposed || epoch != this.watchEpoch) {
                return;
            }
            globalStore.set(this.numCpuAtom, status.numcpu);
            if (createTime == 0 && status.createtime > 0) {
                // set by hand (wsh setmeta procmon:pid=...): pin it to the process that has the pid now
                await this.env.rpc.SetMetaCommand(TabRpcClient, {
                    oref: makeORef("block", this.blockId),
                    meta: { "procmon:createtime": status.createtime, "procmon:name": status.name },
                });
                return;
            }
            const events = await this.env.rpc.EventReadHistoryCommand(TabRpcClient, {
                event: "procmon",
                scope: makeORef("block", this.blockId),
                maxitems: globalStore.get(this.numPoints) + 1,
            });
            if (this.disposed || epoch != this.watchEpoch) {
                return;
            }
            const samples = (events ?? []).map((event) => event.data as ProcMonSample);
            for (const sample of this.pendingSamples) {
                if (sample.ts > (samples[samples.length - 1]?.ts ?? 0)) {
                    samples.push(sample);
                }
            }
            this.pendingSamples = [];
            const mine = samples.filter((sample) => sample?.pid == pid && sample.createtime == status.createtime);
            const exitSample = mine.find((sample) => sample.exited);
            globalStore.set(
                this.dataAtom,
                mine.filter((sample) => !sample.exited).map(sampleToDataItem)
            );
            if (status.exited || exitSample != null) {
                globalStore.set(this.exitedTsAtom, exitSample?.ts ?? null);
                globalStore.set(this.stateAtom, "exited");
            } else {
                globalStore.set(this.stateAtom, "running");
            }
        } catch (e) {
            if (this.disposed || epoch != this.watchEpoch) {
                return;
            }
            globalStore.set(this.errorAtom, String(e));
            globalStore.set(this.stateAtom, "error");
        }
    }

    handleSample(sample: ProcMonSample) {
        if (sample == null || sample.pid != globalStore.get(this.pid)) {
            return;
        }
        const createTime = globalStore.get(this.createTime);
        if (createTime > 0 && sample.createtime != createTime) {
            return;
        }
        const state = globalStore.get(this.stateAtom);
        if (state == "loading") {
            this.pendingSamples.push(sample);
            return;
        }
        if (state != "running") {
            return;
        }
        if (sample.exited) {
            globalStore.set(this.exitedTsAtom, sample.ts);
            globalStore.set(this.stateAtom, "exited");
            return;
        }
        const cutoff = sample.ts - (globalStore.get(this.numPoints) + 1) * 1000;
        const data = globalStore.get(this.dataAtom).filter((item) => item.ts >= cutoff);
        data.push(sampleToDataItem(sample));
        globalStore.set(this.dataAtom, data);
    }

    openPicker() {
        this.closeMetricsPopover();
        globalStore.set(this.pickerFilterAtom, "");
        globalStore.set(this.pickerOpenAtom, true);
    }

    closePicker() {
        globalStore.set(this.pickerOpenAtom, false);
        this.setTermHighlight(null);
    }

    updatePickerPolling() {
        const show = !this.disposed && globalStore.get(this.showPicker);
        if (!show) {
            clearTimeout(this.pickerTimer);
            this.pickerTimer = null;
            return;
        }
        if (this.pickerTimer == null) {
            this.refreshPicker();
        }
    }

    async refreshPicker() {
        clearTimeout(this.pickerTimer);
        this.pickerTimer = null;
        const terms = this.getTabTerminals();
        try {
            const resp = await this.env.rpc.ProcMonListCommand(TabRpcClient, {
                blockids: terms.map((term) => term.blockId),
            });
            if (this.disposed) {
                return;
            }
            const termProcs = new Map((resp.terms ?? []).map((term) => [term.blockid, term]));
            for (const term of terms) {
                const procs = termProcs.get(term.blockId);
                term.error = procs?.error;
                term.processes = procs?.processes ?? [];
            }
            globalStore.set(this.pickerDataAtom, { terms, processes: resp.processes ?? [] });
            globalStore.set(this.pickerErrorAtom, null);
        } catch (e) {
            if (this.disposed) {
                return;
            }
            globalStore.set(this.pickerErrorAtom, String(e));
        }
        if (!this.disposed && globalStore.get(this.showPicker)) {
            this.pickerTimer = setTimeout(() => this.refreshPicker(), PickerRefreshMs);
        }
    }

    getTabTerminals(): PickerTerm[] {
        const layoutModel = getLayoutModelForStaticTab();
        const leafOrder = layoutModel == null ? [] : globalStore.get(layoutModel.leafOrder);
        const terms: PickerTerm[] = [];
        leafOrder.forEach((leaf, idx) => {
            const block = globalStore.get(this.env.wos.getWaveObjectAtom<Block>(makeORef("block", leaf.blockid)));
            if (block?.meta?.view != "term") {
                return;
            }
            terms.push({
                blockId: leaf.blockid,
                blockNum: idx + 1,
                cwd: block.meta["cmd:cwd"] ?? "",
                error: null,
                processes: [],
            });
        });
        return terms;
    }

    setTermHighlight(blockId: string) {
        const blockModel = BlockModel.getInstance();
        if (blockId != null) {
            blockModel.setBlockHighlight({ blockId, icon: "monitor-waveform" });
            return;
        }
        // leave a highlight set by anything else alone
        if (globalStore.get(blockModel.blockHighlightAtom)?.icon == "monitor-waveform") {
            blockModel.setBlockHighlight(null);
        }
    }

    async selectProcess(proc: ProcMonProcess, termBlockId: string) {
        this.closePicker();
        await this.env.rpc.SetMetaCommand(TabRpcClient, {
            oref: makeORef("block", this.blockId),
            meta: {
                "procmon:pid": proc.pid,
                "procmon:createtime": proc.createtime,
                "procmon:name": proc.name,
                "procmon:termblockid": termBlockId,
            },
        });
    }

    toggleMetricsPopover(anchor: HTMLElement) {
        const isOpen = globalStore.get(this.metricsAnchorAtom) != null;
        globalStore.set(this.metricsAnchorAtom, isOpen ? null : anchor);
    }

    closeMetricsPopover() {
        globalStore.set(this.metricsAnchorAtom, null);
    }

    async setMetrics(metrics: MetricKey[]) {
        await this.env.rpc.SetMetaCommand(TabRpcClient, {
            oref: makeORef("block", this.blockId),
            meta: { "procmon:metrics": metrics },
        });
    }

    toggleMetric(key: MetricKey) {
        const current = globalStore.get(this.metrics);
        const enabled = current.includes(key)
            ? current.filter((metric) => metric != key)
            : ProcMonMetrics.map((def) => def.key).filter((metric) => metric == key || current.includes(metric));
        if (enabled.length == 0) {
            return;
        }
        this.setMetrics(enabled);
    }

    async setCpuScale(cpuScale: CpuScale) {
        await this.env.rpc.SetMetaCommand(TabRpcClient, {
            oref: makeORef("block", this.blockId),
            meta: { "procmon:cpuscale": cpuScale == "core" ? "core" : null },
        });
    }

    getSettingsMenuItems(): ContextMenuItem[] {
        const metrics = globalStore.get(this.metrics);
        const cpuScale = globalStore.get(this.cpuScale);
        const numPoints = globalStore.get(this.numPoints);
        return [
            { label: "Choose Process...", click: () => this.openPicker() },
            {
                label: "Metrics",
                submenu: ProcMonMetrics.map((def) => ({
                    label: def.label,
                    type: "checkbox",
                    checked: metrics.includes(def.key),
                    enabled: !(metrics.length == 1 && metrics[0] == def.key),
                    click: () => this.toggleMetric(def.key),
                })),
            },
            {
                label: "CPU Scale",
                submenu: [
                    {
                        label: "100% = Whole Machine",
                        type: "radio",
                        checked: cpuScale == "machine",
                        click: () => this.setCpuScale("machine"),
                    },
                    {
                        label: "100% = One Core",
                        type: "radio",
                        checked: cpuScale == "core",
                        click: () => this.setCpuScale("core"),
                    },
                ],
            },
            {
                label: "Time Window",
                submenu: TimeWindows.map((window) => ({
                    label: window.label,
                    type: "radio",
                    checked: numPoints == window.numPoints,
                    click: () =>
                        this.env.rpc.SetMetaCommand(TabRpcClient, {
                            oref: makeORef("block", this.blockId),
                            meta: { "graph:numpoints": window.numPoints },
                        }),
                })),
            },
            { type: "separator" },
        ];
    }

    giveFocus(): boolean {
        if (!globalStore.get(this.showPicker) || this.pickerInputRef.current == null) {
            return false;
        }
        this.pickerInputRef.current.focus();
        return true;
    }

    // for a picker that has just been shown: it takes the focus only if its block has it, not from another block
    focusPickerIfBlockFocused() {
        if (globalStore.get(this.nodeModel.isFocused)) {
            this.giveFocus();
        }
    }

    dispose() {
        this.disposed = true;
        for (const unsub of this.unsubFns) {
            unsub();
        }
        this.unsubFns = [];
        clearTimeout(this.pickerTimer);
        this.pickerTimer = null;
        this.setTermHighlight(null);
        this.closeMetricsPopover();
    }
}
