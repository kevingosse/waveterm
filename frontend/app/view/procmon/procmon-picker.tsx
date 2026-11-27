// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { cn } from "@/util/util";
import { useAtom, useAtomValue } from "jotai";
import * as React from "react";
import type { PickerTerm, ProcMonViewModel } from "./procmon";
import { commandLineArgs } from "./procmon-format";

type ProcMonPickerProps = {
    model: ProcMonViewModel;
};

function matchesFilter(proc: ProcMonProcess, filter: string): boolean {
    if (filter == "") {
        return true;
    }
    return (
        proc.name.toLowerCase().includes(filter) ||
        String(proc.pid).startsWith(filter) ||
        (proc.cmdline ?? "").toLowerCase().includes(filter)
    );
}

function ProcMonPicker({ model }: ProcMonPickerProps) {
    const data = useAtomValue(model.pickerDataAtom);
    const error = useAtomValue(model.pickerErrorAtom);
    const [filterText, setFilterText] = useAtom(model.pickerFilterAtom);
    const pid = useAtomValue(model.pid);
    const createTime = useAtomValue(model.createTime);
    const filter = filterText.trim().toLowerCase();
    const isSelected = (proc: ProcMonProcess) => proc.pid == pid && proc.createtime == createTime;

    React.useEffect(() => {
        model.focusPickerIfBlockFocused();
    }, []);

    // terminals that run something besides their shell first: that is where the process to watch was started
    const terms = [...(data?.terms ?? [])].sort((a, b) => {
        const busyA = a.processes.length > 1 ? 0 : 1;
        const busyB = b.processes.length > 1 ? 0 : 1;
        return busyA - busyB || a.blockNum - b.blockNum;
    });
    const shownTerms = terms
        .map((term) => ({ term, procs: term.processes.filter((proc) => matchesFilter(proc, filter)) }))
        .filter(({ procs }) => filter == "" || procs.length > 0);
    const allProcs = (data?.processes ?? [])
        .filter((proc) => proc.pid > 0 && matchesFilter(proc, filter))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }) || a.pid - b.pid);

    const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (e.key == "Escape" && pid > 0) {
            e.preventDefault();
            model.closePicker();
        }
    };

    return (
        <div className="flex flex-col w-full h-full min-h-0 overflow-hidden text-xs">
            <div className="shrink-0 flex items-center gap-2 px-2 py-1.5 border-b border-border">
                <i className="fa-sharp fa-solid fa-magnifying-glass text-muted" />
                <input
                    ref={model.pickerInputRef}
                    className="flex-1 min-w-0 bg-transparent outline-none text-primary placeholder:text-muted"
                    placeholder="Filter by name, PID or command line"
                    value={filterText}
                    onChange={(e) => setFilterText(e.target.value)}
                    onKeyDown={onKeyDown}
                    spellCheck={false}
                />
                {pid > 0 && (
                    <button
                        className="shrink-0 px-2 py-0.5 rounded text-secondary hover:bg-hoverbg hover:text-primary transition-colors cursor-pointer"
                        onClick={() => model.closePicker()}
                    >
                        Cancel
                    </button>
                )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto py-1">
                {error != null && <div className="px-2 py-1 text-error break-words">{error}</div>}
                {data == null && error == null && <div className="px-2 py-1 text-muted">Loading processes...</div>}
                {data != null && (
                    <>
                        <SectionTitle text="Terminals in this tab" />
                        {shownTerms.length == 0 && (
                            <div className="px-3 py-1 text-muted italic">
                                {filter == "" ? "No terminals in this tab" : "No match"}
                            </div>
                        )}
                        {shownTerms.map(({ term, procs }) => (
                            <TermGroup
                                key={term.blockId}
                                model={model}
                                term={term}
                                procs={procs}
                                isSelected={isSelected}
                            />
                        ))}
                        <SectionTitle text={`All processes (${allProcs.length})`} />
                        {allProcs.map((proc) => (
                            <ProcRow
                                key={`${proc.pid}:${proc.createtime}`}
                                proc={proc}
                                depth={0}
                                selected={isSelected(proc)}
                                onClick={() => model.selectProcess(proc, null)}
                            />
                        ))}
                    </>
                )}
            </div>
        </div>
    );
}

function SectionTitle({ text }: { text: string }) {
    return (
        <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted select-none">
            {text}
        </div>
    );
}

type TermGroupProps = {
    model: ProcMonViewModel;
    term: PickerTerm;
    procs: ProcMonProcess[];
    isSelected: (proc: ProcMonProcess) => boolean;
};

function TermGroup({ model, term, procs, isSelected }: TermGroupProps) {
    return (
        <div
            className="mx-1 mb-1 py-0.5 rounded border border-transparent hover:border-border"
            onMouseEnter={() => model.setTermHighlight(term.blockId)}
            onMouseLeave={() => model.setTermHighlight(null)}
        >
            <div className="flex items-center gap-2 px-2 py-0.5 text-secondary select-none">
                <span className="shrink-0 min-w-[18px] px-1 text-center font-mono text-[11px] rounded bg-white/10">
                    {term.blockNum}
                </span>
                <i className="fa-sharp fa-solid fa-terminal text-[10px] text-muted" />
                <span className="truncate" title={term.cwd}>
                    {term.cwd || "Terminal"}
                </span>
            </div>
            {term.error != null && <div className="pl-9 pr-2 py-0.5 text-muted italic">{term.error}</div>}
            {procs.map((proc) => (
                <ProcRow
                    key={`${proc.pid}:${proc.createtime}`}
                    proc={proc}
                    depth={proc.depth ?? 0}
                    selected={isSelected(proc)}
                    onClick={() => model.selectProcess(proc, term.blockId)}
                />
            ))}
        </div>
    );
}

type ProcRowProps = {
    proc: ProcMonProcess;
    depth: number;
    selected: boolean;
    onClick: () => void;
};

function ProcRow({ proc, depth, selected, onClick }: ProcRowProps) {
    const args = commandLineArgs(proc.cmdline);
    return (
        <div
            className={cn(
                "flex items-center gap-2 pr-2 py-0.5 rounded cursor-pointer transition-colors",
                selected ? "bg-accentbg" : "hover:bg-hoverbg"
            )}
            style={{ paddingLeft: 12 + depth * 14 }}
            title={proc.cmdline || proc.name}
            onClick={onClick}
        >
            <span className="shrink-0 text-primary">{proc.name}</span>
            <span className="shrink-0 font-mono text-[11px] text-muted">{proc.pid}</span>
            {args != "" && <span className="min-w-0 truncate font-mono text-[11px] text-muted">{args}</span>}
        </div>
    );
}

export { ProcMonPicker };
