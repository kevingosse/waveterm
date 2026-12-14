// Copyright 2026, Command Line Inc.
// SPDX-License-Identifier: Apache-2.0
// Modified by the Wavelet fork; modifications Copyright 2026, Wavelet contributors.

import { blockViewToName } from "@/app/block/blockutil";
import { getOrefMetaKeyAtom, globalStore } from "@/app/store/global";
import { makeTabRouteId } from "@/app/store/wshrouter";
import { TabRpcClient } from "@/app/store/wshrpcutil";
import { getLayoutModelForStaticTab } from "@/layout/index";
import { fireAndForget, isBlank } from "@/util/util";
import { makeORef } from "../store/wos";
import type { TabEnv } from "./tab";

const MaxBlockLabelLength = 64;
// a menu that is waiting for the list of blocks must still open
const BlockListTimeoutMs = 300;
const FocusRetryCount = 20;
const FocusRetryDelayMs = 150;

const FlagColors: { label: string; value: string }[] = [
    { label: "Green", value: "#58C142" },
    { label: "Teal", value: "#00FFDB" },
    { label: "Blue", value: "#429DFF" },
    { label: "Purple", value: "#BF55EC" },
    { label: "Red", value: "#FF453A" },
    { label: "Orange", value: "#FF9500" },
    { label: "Yellow", value: "#FFE900" },
];

export function buildTabBarContextMenu(env: TabEnv): ContextMenuItem[] {
    const currentTabBar = globalStore.get(env.getSettingsKeyAtom("app:tabbar")) ?? "top";
    const tabBarSubmenu: ContextMenuItem[] = [
        {
            label: "Top",
            type: "checkbox",
            checked: currentTabBar === "top",
            click: () => fireAndForget(() => env.rpc.SetConfigCommand(TabRpcClient, { "app:tabbar": "top" })),
        },
        {
            label: "Left",
            type: "checkbox",
            checked: currentTabBar === "left",
            click: () => fireAndForget(() => env.rpc.SetConfigCommand(TabRpcClient, { "app:tabbar": "left" })),
        },
    ];
    return [{ label: "Tab Bar Position", type: "submenu", submenu: tabBarSubmenu }];
}

// the end of a path or an address says more than its beginning
function shortenFromStart(text: string, maxLength: number): string {
    if (text.length <= maxLength) {
        return text;
    }
    return "\u2026" + text.slice(text.length - Math.max(maxLength, 8) + 1);
}

/**
 * What a block is, in a line: the kind of view and what it shows.
 */
export function describeBlock(block: Block): string {
    const meta = block?.meta ?? {};
    const name = meta["frame:title"] ?? blockViewToName(meta.view);
    let detail: string = null;
    if (meta.view === "term") {
        detail = meta.controller === "cmd" ? meta.cmd : meta["cmd:cwd"];
    } else if (meta.view === "preview") {
        detail = meta.file;
    } else if (meta.view === "web") {
        detail = meta.url;
    }
    if (isBlank(detail)) {
        return name;
    }
    return `${name}  ${shortenFromStart(detail, MaxBlockLabelLength - name.length)}`;
}

// The tab may be one that is not showing, or that has not been loaded since the app started. Then it has to come
// forward first, and it can only be told which block to focus once its page is there to listen.
function focusBlockInTab(tabId: string, blockId: string, env: TabEnv) {
    if (globalStore.get(env.atoms.staticTabId) === tabId) {
        const layoutModel = getLayoutModelForStaticTab();
        const node = layoutModel?.getNodeByBlockId(blockId);
        if (node != null) {
            layoutModel.focusNode(node.id);
        }
        return;
    }
    fireAndForget(async () => {
        env.electron.setActiveTab(tabId);
        for (let attempt = 0; attempt < FocusRetryCount; attempt++) {
            try {
                await env.rpc.SetBlockFocusCommand(TabRpcClient, blockId, {
                    route: makeTabRouteId(tabId),
                    timeout: 500,
                });
                return;
            } catch (_) {
                await new Promise((resolve) => setTimeout(resolve, FocusRetryDelayMs));
            }
        }
    });
}

/**
 * The blocks of a tab, in the order of their numbers, each bringing its block forward: a floating block that is
 * covered by another has no other handle. For the tab that is showing, the ways to put its floating blocks back in
 * order follow.
 */
async function buildTabBlocksMenu(tabId: string, env: TabEnv): Promise<ContextMenuItem[]> {
    const tab = globalStore.get(env.wos.getWaveObjectAtom<Tab>(makeORef("tab", tabId)));
    if (tab == null || isBlank(tab.layoutstate)) {
        return [];
    }
    const objectService = env.services.object;
    const layout = (await objectService.GetObject(makeORef("layout", tab.layoutstate))) as LayoutState;
    const order: LeafOrderEntry[] =
        layout?.leaforder ?? (tab.blockids ?? []).map((blockid) => ({ nodeid: null, blockid }));
    if (order.length == 0) {
        return [];
    }
    const blocks = (await objectService.GetObjects(order.map((entry) => makeORef("block", entry.blockid)))) as Block[];
    const blocksById = new Map((blocks ?? []).filter((block) => block != null).map((block) => [block.oid, block]));
    const floatingBlockIds = new Set((layout?.floatingnodes ?? []).map((float) => float.blockid));
    const menu: ContextMenuItem[] = [];
    order.forEach((entry, idx) => {
        const block = blocksById.get(entry.blockid);
        if (block == null) {
            return;
        }
        const blockNum = idx + 1;
        // an ampersand marks the key that picks the item: the block's number, for the blocks that have a shortcut
        const text = describeBlock(block).replace(/&/g, "&&");
        const floating = floatingBlockIds.has(entry.blockid) ? "  (floating)" : "";
        menu.push({
            label: `${blockNum <= 9 ? "&" : ""}${blockNum}  ${text}${floating}`,
            type: "checkbox",
            checked: entry.nodeid != null && entry.nodeid === layout?.focusednodeid,
            click: () => focusBlockInTab(tabId, entry.blockid, env),
        });
    });
    if (menu.length == 0) {
        return [];
    }
    if (globalStore.get(env.atoms.staticTabId) === tabId) {
        const hasFloating = floatingBlockIds.size > 0;
        menu.push(
            { type: "separator" },
            {
                label: "Cascade Floating Blocks",
                enabled: hasFloating,
                click: () => getLayoutModelForStaticTab()?.arrangeFloatingNodes("cascade"),
            },
            {
                label: "Floating Blocks Side by Side",
                enabled: hasFloating,
                click: () => getLayoutModelForStaticTab()?.arrangeFloatingNodes("sidebyside"),
            }
        );
    }
    menu.push({ type: "separator" });
    return menu;
}

async function buildTabBlocksMenuInTime(tabId: string, env: TabEnv): Promise<ContextMenuItem[]> {
    const timeout = new Promise<ContextMenuItem[]>((resolve) => setTimeout(() => resolve([]), BlockListTimeoutMs));
    const blocksMenu = buildTabBlocksMenu(tabId, env).catch((e) => {
        console.log("cannot list the blocks of tab", tabId, e);
        return [] as ContextMenuItem[];
    });
    return Promise.race([blocksMenu, timeout]);
}

export async function buildTabContextMenu(
    id: string,
    renameRef: React.RefObject<(() => void) | null>,
    onClose: (event: React.MouseEvent<HTMLButtonElement, MouseEvent> | null) => void,
    env: TabEnv
): Promise<ContextMenuItem[]> {
    const blocksMenu = await buildTabBlocksMenuInTime(id, env);
    const menu: ContextMenuItem[] = [];
    menu.push(
        { label: "Rename Tab", click: () => renameRef.current?.() },
        {
            label: "Copy TabId",
            click: () => fireAndForget(() => navigator.clipboard.writeText(id)),
        },
        { type: "separator" }
    );
    const tabORef = makeORef("tab", id);
    const currentFlagColor = globalStore.get(getOrefMetaKeyAtom(tabORef, "tab:flagcolor")) ?? null;
    const flagSubmenu: ContextMenuItem[] = [
        {
            label: "None",
            type: "checkbox",
            checked: currentFlagColor == null,
            click: () =>
                fireAndForget(() =>
                    env.rpc.SetMetaCommand(TabRpcClient, { oref: tabORef, meta: { "tab:flagcolor": null } })
                ),
        },
        ...FlagColors.map((fc) => ({
            label: fc.label,
            type: "checkbox" as const,
            checked: currentFlagColor === fc.value,
            click: () =>
                fireAndForget(() =>
                    env.rpc.SetMetaCommand(TabRpcClient, { oref: tabORef, meta: { "tab:flagcolor": fc.value } })
                ),
        })),
    ];
    menu.push({ label: "Flag Tab", type: "submenu", submenu: flagSubmenu }, { type: "separator" });
    const fullConfig = globalStore.get(env.atoms.fullConfigAtom);
    const backgrounds = fullConfig?.backgrounds ?? {};
    const bgKeys = Object.keys(backgrounds).filter((k) => backgrounds[k] != null);
    bgKeys.sort((a, b) => {
        const aOrder = backgrounds[a]["display:order"] ?? 0;
        const bOrder = backgrounds[b]["display:order"] ?? 0;
        return aOrder - bOrder;
    });
    if (bgKeys.length > 0) {
        const submenu: ContextMenuItem[] = [];
        const oref = makeORef("tab", id);
        submenu.push({
            label: "Default",
            click: () =>
                fireAndForget(() =>
                    env.rpc.SetMetaCommand(TabRpcClient, {
                        oref,
                        meta: { "bg:*": true, "tab:background": null },
                    })
                ),
        });
        for (const bgKey of bgKeys) {
            const bg = backgrounds[bgKey];
            submenu.push({
                label: bg["display:name"] ?? bgKey,
                click: () =>
                    fireAndForget(() =>
                        env.rpc.SetMetaCommand(TabRpcClient, {
                            oref,
                            meta: { "bg:*": true, "tab:background": bgKey },
                        })
                    ),
            });
        }
        menu.push({ label: "Backgrounds", type: "submenu", submenu }, { type: "separator" });
    }
    menu.push(...buildTabBarContextMenu(env), { type: "separator" });
    menu.push(...blocksMenu);
    menu.push({ label: "Close Tab", click: () => onClose(null) });
    return menu;
}
