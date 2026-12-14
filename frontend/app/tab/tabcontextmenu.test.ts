// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { assert, test } from "vitest";
import { describeBlock } from "./tabcontextmenu";

function makeBlock(meta: MetaType): Block {
    return { otype: "block", oid: "b1", version: 1, meta } as Block;
}

test("a block is described by its kind of view and what it shows", () => {
    assert.equal(describeBlock(makeBlock({ view: "term", "cmd:cwd": "E:/work" })), "Terminal  E:/work");
    assert.equal(describeBlock(makeBlock({ view: "term" })), "Terminal");
    assert.equal(describeBlock(makeBlock({ view: "term", controller: "cmd", cmd: "htop" })), "Terminal  htop");
    assert.equal(describeBlock(makeBlock({ view: "web", url: "https://example.com/a" })), "Web  https://example.com/a");
    assert.equal(describeBlock(makeBlock({ view: "sysinfo" })), "sysinfo");
    assert.equal(describeBlock(makeBlock({ view: "preview", file: "~", "frame:title": "Notes" })), "Notes  ~");
});

test("a long path keeps its end, which is where the file name is", () => {
    const file = "C:\\Users\\someone\\AppData\\Local\\Temp\\a-rather-long-directory-name\\another-one\\clip.mp4";
    const text = describeBlock(makeBlock({ view: "preview", file }));
    assert.isTrue(text.startsWith("Preview  \u2026"));
    assert.isTrue(text.endsWith("\\another-one\\clip.mp4"));
    assert.isAtMost(text.length, 66);
});
