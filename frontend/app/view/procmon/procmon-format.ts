// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

const KiB = 1024;
const MiB = 1024 * KiB;
const GiB = 1024 * MiB;

export type ByteUnit = { divisor: number; suffix: string };

// Binary units with the short names Task Manager uses for them.
export function getByteUnit(maxBytes: number): ByteUnit {
    if (maxBytes >= 2 * GiB) {
        return { divisor: GiB, suffix: "GB" };
    }
    if (maxBytes >= 2 * MiB) {
        return { divisor: MiB, suffix: "MB" };
    }
    return { divisor: KiB, suffix: "KB" };
}

export function formatBytes(bytes: number): string {
    const unit = getByteUnit(bytes);
    const value = bytes / unit.divisor;
    const decimals = value >= 100 ? 0 : 1;
    return `${value.toFixed(decimals)} ${unit.suffix}`;
}

export function formatMetric(kind: "percent" | "bytes" | "count", value: number): string {
    if (value == null || Number.isNaN(value)) {
        return "";
    }
    if (kind == "percent") {
        return `${value.toFixed(value >= 10 ? 0 : 1)}%`;
    }
    if (kind == "bytes") {
        return formatBytes(value);
    }
    return Math.round(value).toLocaleString("en-US");
}

// The arguments of a command line, without the program, whose name is shown next to it.
export function commandLineArgs(cmdLine: string): string {
    if (cmdLine == null) {
        return "";
    }
    const trimmed = cmdLine.trimStart();
    let end: number;
    if (trimmed.startsWith('"')) {
        end = trimmed.indexOf('"', 1);
        end = end < 0 ? trimmed.length : end + 1;
    } else {
        end = trimmed.search(/\s/);
        end = end < 0 ? trimmed.length : end;
    }
    return trimmed.substring(end).trim();
}
