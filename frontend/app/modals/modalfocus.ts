// Copyright 2026, Wavelet contributors
// SPDX-License-Identifier: Apache-2.0

import { useEffect, useState } from "react";

// A modal that takes the focus, so that Enter answers it rather than reaching the terminal that opened it, uses this
// to hand the focus back when it closes, however it is closed.
export function useReturnFocus() {
    const [previousFocus] = useState(() => document.activeElement as HTMLElement);
    useEffect(() => () => previousFocus?.focus?.(), [previousFocus]);
}
