// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { describe, expect, it } from "vitest";
import { commandLineArgs, formatMetric, getByteUnit, getCoreAxis } from "./procmon-format";

describe("procmon formatting", () => {
    it("draws bytes in a unit that leaves round numbers on the axis", () => {
        expect(getByteUnit(900 * 1024).suffix).toBe("KB");
        expect(getByteUnit(500 * 1024 * 1024).suffix).toBe("MB");
        expect(getByteUnit(3 * 1024 * 1024 * 1024).suffix).toBe("GB");
    });

    it("formats each kind of metric", () => {
        expect(formatMetric("percent", 3.14159)).toBe("3.1%");
        expect(formatMetric("percent", 42.6)).toBe("43%");
        expect(formatMetric("bytes", 1536 * 1024 * 1024)).toBe("1536 MB");
        expect(formatMetric("bytes", 123.4 * 1024 * 1024)).toBe("123 MB");
        expect(formatMetric("bytes", 5.25 * 1024 * 1024 * 1024)).toBe("5.3 GB");
        expect(formatMetric("count", 12345)).toBe("12,345");
        expect(formatMetric("count", NaN)).toBe("");
    });

    it("draws CPU counted in cores on an axis of whole cores", () => {
        // an idle process still gets one whole core to be compared with
        expect(getCoreAxis(0.5, 32, 6)).toEqual({ max: 100, ticks: [0, 50, 100] });
        // a full core, with the jitter of a one second sample, stays below the top
        expect(getCoreAxis(100.7, 32, 6)).toEqual({ max: 112.5, ticks: [0, 50, 100] });
        expect(getCoreAxis(300, 32, 6)).toEqual({ max: 350, ticks: [0, 100, 200, 300] });
        // more cores than there is room for lines
        expect(getCoreAxis(1600, 32, 6)).toEqual({ max: 1800, ticks: [0, 400, 800, 1200, 1600] });
    });

    it("ends that axis at what the machine has", () => {
        expect(getCoreAxis(3205, 32, 6)).toEqual({ max: 3200, ticks: [0, 800, 1600, 2400, 3200] });
        expect(getCoreAxis(100, 1, 6)).toEqual({ max: 100, ticks: [0, 50, 100] });
    });

    it("takes the program off a command line", () => {
        expect(commandLineArgs('"C:\\Program Files\\dotnet\\dotnet.exe" run --project app')).toBe("run --project app");
        expect(commandLineArgs("node.exe server.js")).toBe("server.js");
        expect(commandLineArgs("pwsh.exe")).toBe("");
        expect(commandLineArgs('"unterminated')).toBe("");
        expect(commandLineArgs(null)).toBe("");
    });
});
